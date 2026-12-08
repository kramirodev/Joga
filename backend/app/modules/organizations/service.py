"""Casos de uso de organizações, membros, estabelecimentos e auditoria."""

from __future__ import annotations

import re
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.text import UnsafeText, reject_control_characters
from app.modules.identity.audit import record_audit
from app.modules.identity.clock import utcnow
from app.modules.identity.models import AuditLog, User
from app.modules.organizations.cnpj import (
    InvalidCnpj,
    address_matches,
    mask_cnpj,
    normalize_cnpj,
)
from app.modules.organizations.models import (
    Organization,
    OrganizationMembership,
    OrganizationVenue,
)
from app.modules.organizations.permissions import (
    Capability,
    Role,
    capabilities_for,
)
from app.modules.organizations.verification import (
    VERIFICATION_PENDING,
    VERIFICATION_VERIFIED,
    CnpjAddressMismatch,
    CnpjVerification,
    validate_venue_address,
)
from app.modules.profile.models import UserProfile
from app.modules.profile.models import Venue as DiscoveryVenue


class OrganizationError(Exception):
    """Erro base do domínio de organizações."""


class OrganizationNotFound(OrganizationError):
    """Organização inexistente ou fora do escopo do usuário."""


class VenueNotFound(OrganizationError):
    """Estabelecimento inexistente ou fora do escopo do usuário."""


class MemberNotFound(OrganizationError):
    """Vínculo inexistente."""


class UserNotFound(OrganizationError):
    """Usuário alvo inexistente."""


class UserNotActive(OrganizationError):
    """Usuário alvo não está apto a receber vínculo."""


class AlreadyMember(OrganizationError):
    """Usuário já possui vínculo com a organização."""


class Forbidden(OrganizationError):
    """Papel sem a capacidade exigida."""


class CannotManageRole(OrganizationError):
    """Papel do ator não permite gerenciar o papel alvo."""


class LastOwner(OrganizationError):
    """A organização não pode ficar sem proprietário."""


class InvalidInput(OrganizationError):
    """Dados inválidos para a operação."""


class CnpjAlreadyRegistered(OrganizationError):
    """O CNPJ já pertence a outra organização."""


class OrganizationNotVerified(OrganizationError):
    """A organização ainda não teve o CNPJ aprovado para operar quadras."""


class OrganizationNotVerifiable(OrganizationError):
    """A organização da plataforma não passa pela verificação de fornecedor."""


class CnpjChangeNotAllowed(OrganizationError):
    """O CNPJ já aprovado não pode ser trocado por outro documento."""


@dataclass(frozen=True)
class OrganizationAccess:
    """Organização e o papel do usuário nela."""

    organization: Organization
    role: Role


@dataclass(frozen=True)
class MemberRecord:
    """Vínculo com dados mínimos de apresentação."""

    membership: OrganizationMembership
    user: User
    display_name: str | None


class OrganizationService:
    """Operações multi-tenant com autorização por objeto."""

    def __init__(
        self,
        session: Session,
        *,
        platform_admin_ids: frozenset[str] | None = None,
        platform_org_slug: str = "joga-publico",
    ) -> None:
        self.session = session
        self._platform_admin_ids = platform_admin_ids or frozenset()
        self._platform_org_slug = platform_org_slug

    def create(self, actor_user_id: uuid.UUID, name: str) -> Organization:
        """Cria a organização e o vínculo de proprietário na mesma transação."""

        self._require_active_user(actor_user_id)
        organization = Organization(
            name=_clean_organization_name(name),
            verification_status=VERIFICATION_PENDING,
        )
        self.session.add(organization)
        self.session.flush()

        self.session.add(
            OrganizationMembership(
                organization_id=organization.id,
                user_id=actor_user_id,
                role=Role.OWNER.value,
            )
        )
        record_audit(
            self.session,
            actor_user_id=actor_user_id,
            organization_id=organization.id,
            action="organization.created",
            resource_type="organization",
            resource_id=organization.id,
            details={"name": organization.name, "verification_status": VERIFICATION_PENDING},
        )
        self.session.flush()
        return organization

    def create_verified(
        self,
        actor_user_id: uuid.UUID,
        name: str,
        verification: CnpjVerification,
        *,
        recheck_days: int = 7,
    ) -> Organization:
        """Cria organização com CNPJ já aprovado e vínculo de proprietário.

        A verificação em si acontece fora do serviço, porque depende do provedor
        HTTP. Aqui só persistimos o resultado aprovado na mesma transação do
        vínculo e da auditoria.
        """

        if recheck_days < 1:
            raise InvalidInput
        self._require_active_user(actor_user_id)
        now = utcnow()
        organization = Organization(
            name=_clean_organization_name(name),
            cnpj=verification.cnpj,
            cnpj_status=verification.status,
            cnpj_verified_at=now,
            # Sete dias contados do cadastro; o relógio é por organização.
            cnpj_next_check_at=now + timedelta(days=recheck_days),
            cnpj_snapshot=verification.snapshot,
            verification_status=VERIFICATION_VERIFIED,
            created_at=now,
        )
        try:
            with self.session.begin_nested():
                self.session.add(organization)
                self.session.flush()
        except IntegrityError as exc:
            raise CnpjAlreadyRegistered from exc

        self.session.add(
            OrganizationMembership(
                organization_id=organization.id,
                user_id=actor_user_id,
                role=Role.OWNER.value,
            )
        )
        record_audit(
            self.session,
            actor_user_id=actor_user_id,
            organization_id=organization.id,
            action="organization.created",
            resource_type="organization",
            resource_id=organization.id,
            details={
                "name": organization.name,
                "verification_status": VERIFICATION_VERIFIED,
                "cnpj_masked": mask_cnpj(verification.cnpj),
            },
        )
        record_audit(
            self.session,
            actor_user_id=actor_user_id,
            organization_id=organization.id,
            action="organization.cnpj_verified",
            resource_type="organization",
            resource_id=organization.id,
            details=verification.audit_details(),
        )
        self.session.flush()
        return organization

    def apply_verification(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        verification: CnpjVerification,
        *,
        recheck_days: int = 7,
    ) -> Organization:
        """Aprova o CNPJ de uma organização existente (onboarding/retry).

        Organizações anteriores ao marco nascem ``pending`` e usam este caminho
        para se regularizar. O CNPJ aprovado não pode ser trocado depois; para
        trocar de empresa é necessário um novo cadastro.
        """

        if recheck_days < 1:
            raise InvalidInput
        organization = self._lock_organization(organization_id)
        self._require_capability(actor_user_id, organization_id, Capability.ORGANIZATION_UPDATE)
        if organization.is_platform:
            raise OrganizationNotVerifiable
        if organization.cnpj is not None and organization.cnpj != verification.cnpj:
            raise CnpjChangeNotAllowed

        active_venues = self.session.scalars(
            select(OrganizationVenue).where(
                OrganizationVenue.organization_id == organization_id,
                OrganizationVenue.status == "active",
            )
        ).all()
        for venue in active_venues:
            if not address_matches(
                verification.snapshot,
                city=venue.city,
                state=venue.state,
                postal_code=venue.postal_code,
            ):
                raise CnpjAddressMismatch(
                    "address_mismatch",
                    details={
                        "cnpj_masked": mask_cnpj(verification.cnpj),
                        "venue_id": str(venue.id),
                    },
                )

        now = utcnow()
        organization.cnpj = verification.cnpj
        organization.cnpj_status = verification.status
        organization.cnpj_verified_at = now
        organization.cnpj_next_check_at = now + timedelta(days=recheck_days)
        organization.cnpj_snapshot = verification.snapshot
        organization.verification_status = VERIFICATION_VERIFIED
        try:
            self.session.flush()
        except IntegrityError as exc:
            raise CnpjAlreadyRegistered from exc
        record_audit(
            self.session,
            actor_user_id=actor_user_id,
            organization_id=organization_id,
            action="organization.cnpj_verified",
            resource_type="organization",
            resource_id=organization_id,
            details={**verification.audit_details(), "source": "resubmission"},
        )
        self.session.flush()
        return organization

    def list_for_user(self, actor_user_id: uuid.UUID) -> list[OrganizationAccess]:
        """Lista apenas organizações das quais o usuário é membro."""

        rows = self.session.execute(
            select(Organization, OrganizationMembership.role)
            .join(
                OrganizationMembership,
                OrganizationMembership.organization_id == Organization.id,
            )
            .where(OrganizationMembership.user_id == actor_user_id)
            .order_by(Organization.name, Organization.id)
        ).all()
        return [OrganizationAccess(organization=row[0], role=Role(row[1])) for row in rows]

    def get(self, actor_user_id: uuid.UUID, organization_id: uuid.UUID) -> OrganizationAccess:
        """Retorna a organização somente se o usuário for membro."""

        membership = self._require_membership(actor_user_id, organization_id)
        organization = self.session.get(Organization, organization_id)
        if organization is None:
            raise OrganizationNotFound
        return OrganizationAccess(organization=organization, role=Role(membership.role))

    def require_capability(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        capability: Capability,
    ) -> OrganizationMembership:
        """Expõe a verificação de capacidade para outros domínios da organização."""

        return self._require_capability(actor_user_id, organization_id, capability)

    def update(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        name: str,
    ) -> Organization:
        """Atualiza o nome da organização e registra a alteração."""

        organization = self._lock_organization(organization_id)
        self._require_capability(actor_user_id, organization_id, Capability.ORGANIZATION_UPDATE)
        normalized = _clean_organization_name(name)
        previous = organization.name
        organization.name = normalized
        record_audit(
            self.session,
            actor_user_id=actor_user_id,
            organization_id=organization_id,
            action="organization.updated",
            resource_type="organization",
            resource_id=organization_id,
            details={"name": {"from": previous, "to": normalized}},
        )
        self.session.flush()
        return organization

    def set_payout(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        *,
        legal_document: str,
        pix_key_type: str,
        pix_key: str,
    ) -> Organization:
        """Define o destino de repasse do estabelecimento (Fase 14D.2).

        O estabelecimento é fornecedor, não recebedor de marketplace: o JOGA paga
        por Pix a uma chave de titularidade do próprio CNPJ.
        """

        organization = self._lock_organization(organization_id)
        self._require_capability(actor_user_id, organization_id, Capability.FINANCIAL_MANAGE)
        try:
            document = normalize_cnpj(legal_document)
        except InvalidCnpj as exc:
            raise InvalidInput from exc
        if (
            not organization.is_platform
            and organization.cnpj is not None
            and document != organization.cnpj
        ):
            # O repasse sai para o mesmo CNPJ que foi verificado no cadastro.
            raise InvalidInput
        key_type, key = normalize_pix_key(pix_key_type, pix_key)

        previous_type = organization.pix_key_type
        organization.legal_document = document
        organization.pix_key_type = key_type
        organization.pix_key = key
        organization.payout_status = "active"
        organization.payout_verified_at = utcnow()
        record_audit(
            self.session,
            actor_user_id=actor_user_id,
            organization_id=organization_id,
            action="organization.payout_updated",
            resource_type="organization",
            resource_id=organization_id,
            details={
                "pix_key_type": {"from": previous_type, "to": key_type},
                "pix_key": {"from": None, "to": mask_pix_key(key_type, key)},
            },
        )
        self.session.flush()
        return organization

    def list_members(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
    ) -> list[MemberRecord]:
        """Lista membros; operadores podem consultar, mas não alterar."""

        self._require_capability(actor_user_id, organization_id, Capability.MEMBERS_READ)
        rows = self.session.execute(
            select(OrganizationMembership, User, UserProfile.display_name)
            .join(User, User.id == OrganizationMembership.user_id)
            .outerjoin(UserProfile, UserProfile.user_id == User.id)
            .where(OrganizationMembership.organization_id == organization_id)
            .order_by(OrganizationMembership.created_at, OrganizationMembership.user_id)
        ).all()
        return [MemberRecord(membership=row[0], user=row[1], display_name=row[2]) for row in rows]

    def _member_record(
        self,
        organization_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> MemberRecord:
        row = self.session.execute(
            select(OrganizationMembership, User, UserProfile.display_name)
            .join(User, User.id == OrganizationMembership.user_id)
            .outerjoin(UserProfile, UserProfile.user_id == User.id)
            .where(
                OrganizationMembership.organization_id == organization_id,
                OrganizationMembership.user_id == user_id,
            )
        ).one_or_none()
        if row is None:
            raise MemberNotFound
        return MemberRecord(membership=row[0], user=row[1], display_name=row[2])

    def add_member(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        user_id: uuid.UUID,
        role: Role,
    ) -> MemberRecord:
        """Adiciona um membro respeitando a hierarquia de papéis."""

        self._lock_organization(organization_id)
        actor_membership = self._require_capability(
            actor_user_id, organization_id, Capability.MEMBERS_MANAGE
        )
        actor_role = Role(actor_membership.role)
        _ensure_can_assign(actor_role, role)
        self._require_active_user(user_id)

        if self._membership(organization_id, user_id) is not None:
            raise AlreadyMember

        membership = OrganizationMembership(
            organization_id=organization_id,
            user_id=user_id,
            role=role.value,
        )
        try:
            with self.session.begin_nested():
                self.session.add(membership)
                self.session.flush()
        except IntegrityError as exc:
            raise AlreadyMember from exc

        record_audit(
            self.session,
            actor_user_id=actor_user_id,
            organization_id=organization_id,
            action="membership.added",
            resource_type="organization_membership",
            resource_id=membership.id,
            details={"target_user_id": str(user_id), "role": role.value},
        )
        self.session.flush()
        return self._member_record(organization_id, user_id)

    def change_member_role(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        user_id: uuid.UUID,
        role: Role,
    ) -> MemberRecord:
        """Altera o papel de um membro, sem permitir escalada indevida."""

        self._lock_organization(organization_id)
        actor_membership = self._require_capability(
            actor_user_id, organization_id, Capability.MEMBERS_MANAGE
        )
        actor_role = Role(actor_membership.role)
        target = self._membership(organization_id, user_id)
        if target is None:
            raise MemberNotFound

        target_role = Role(target.role)
        if target.user_id != actor_user_id:
            _ensure_can_manage_target(actor_role, target_role)
        _ensure_can_assign(actor_role, role)

        if target_role == Role.OWNER and role != Role.OWNER:
            self._ensure_not_last_owner(organization_id, target)
        if target_role == role:
            return self._member_record(organization_id, user_id)

        target.role = role.value
        record_audit(
            self.session,
            actor_user_id=actor_user_id,
            organization_id=organization_id,
            action="membership.role_changed",
            resource_type="organization_membership",
            resource_id=target.id,
            details={
                "target_user_id": str(user_id),
                "from": target_role.value,
                "to": role.value,
            },
        )
        self.session.flush()
        return self._member_record(organization_id, user_id)

    def remove_member(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> None:
        """Remove um vínculo; o último proprietário não pode ser removido."""

        self._lock_organization(organization_id)
        actor_membership = self._require_capability(
            actor_user_id, organization_id, Capability.MEMBERS_MANAGE
        )
        actor_role = Role(actor_membership.role)
        target = self._membership(organization_id, user_id)
        if target is None:
            raise MemberNotFound

        target_role = Role(target.role)
        if target.user_id != actor_user_id:
            _ensure_can_manage_target(actor_role, target_role)
        if target_role == Role.OWNER:
            self._ensure_not_last_owner(organization_id, target)

        membership_id = target.id
        self.session.delete(target)
        record_audit(
            self.session,
            actor_user_id=actor_user_id,
            organization_id=organization_id,
            action="membership.removed",
            resource_type="organization_membership",
            resource_id=membership_id,
            details={"target_user_id": str(user_id), "role": target_role.value},
        )
        self.session.flush()

    def create_venue(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        *,
        name: str,
        city: str | None = None,
        state: str | None = None,
        address_line: str | None = None,
        latitude: float | None = None,
        longitude: float | None = None,
        postal_code: str | None = None,
        geocoding_source: str | None = None,
        geocoding_precision: str | None = None,
        timezone: str | None = None,
        venue_id: uuid.UUID | None = None,
        is_public: bool = False,
        allow_missing_coordinates: bool = False,
    ) -> OrganizationVenue:
        """Cria um estabelecimento vinculado à organização.

        A quadra só nasce em organização com CNPJ aprovado. O endereço informado
        precisa ficar no município/CEP do CNPJ; quando não há endereço, a
        validação falha fechada.
        """

        organization = self._lock_organization(organization_id)
        self._require_capability(actor_user_id, organization_id, Capability.VENUES_MANAGE)
        self._ensure_verified(organization)
        validate_venue_address(
            organization,
            city=city,
            state=state,
            postal_code=postal_code,
        )
        clean_latitude: float | None
        clean_longitude: float | None
        if allow_missing_coordinates and latitude is None and longitude is None:
            clean_latitude, clean_longitude = None, None
        else:
            clean_latitude, clean_longitude = _clean_coordinates(latitude, longitude)
        clean_source, clean_precision = _clean_geocoding(
            geocoding_source,
            geocoding_precision,
        )
        if clean_precision is None:
            # Coordenada sem proveniência declarada é digitada ou ajustada à mão.
            clean_precision = "manual"
        geocoded_at = utcnow() if clean_precision in RESOLVED_GEOCODING_PRECISIONS else None
        venue = OrganizationVenue(
            organization_id=organization_id,
            venue_id=self._validate_discovery_venue(venue_id),
            name=_clean_venue_name(name),
            city=_clean_optional(city, max_length=120),
            state=_clean_state(state),
            address_line=_clean_optional(address_line, max_length=200),
            latitude=clean_latitude,
            longitude=clean_longitude,
            postal_code=_clean_postal_code(postal_code),
            geocoding_source=clean_source,
            geocoding_precision=clean_precision,
            geocoded_at=geocoded_at,
            timezone=_clean_timezone(timezone),
            is_public=bool(is_public),
        )
        try:
            with self.session.begin_nested():
                self.session.add(venue)
                self.session.flush()
        except IntegrityError as exc:
            raise InvalidInput from exc
        record_audit(
            self.session,
            actor_user_id=actor_user_id,
            organization_id=organization_id,
            action="venue.created",
            resource_type="venue",
            resource_id=venue.id,
            details={"name": venue.name},
        )
        self.session.flush()
        return venue

    def list_venues(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
    ) -> Sequence[OrganizationVenue]:
        """Lista estabelecimentos da organização autorizada."""

        self._require_capability(actor_user_id, organization_id, Capability.VENUES_READ)
        return self.session.scalars(
            select(OrganizationVenue)
            .where(OrganizationVenue.organization_id == organization_id)
            .order_by(OrganizationVenue.name, OrganizationVenue.id)
        ).all()

    def get_venue(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        venue_id: uuid.UUID,
    ) -> OrganizationVenue:
        """Busca o estabelecimento sempre no escopo da organização."""

        self._require_capability(actor_user_id, organization_id, Capability.VENUES_READ)
        venue = self.session.scalar(
            select(OrganizationVenue).where(
                OrganizationVenue.id == venue_id,
                OrganizationVenue.organization_id == organization_id,
            )
        )
        if venue is None:
            raise VenueNotFound
        return venue

    def update_venue(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        venue_id: uuid.UUID,
        *,
        changes: Mapping[str, Any],
    ) -> OrganizationVenue:
        """Atualiza apenas campos permitidos do estabelecimento."""

        organization = self._lock_organization(organization_id)
        self._require_capability(actor_user_id, organization_id, Capability.VENUES_MANAGE)
        venue = self.session.scalar(
            select(OrganizationVenue).where(
                OrganizationVenue.id == venue_id,
                OrganizationVenue.organization_id == organization_id,
            )
        )
        if venue is None:
            raise VenueNotFound

        if changes.get("is_public") is True or changes.get("status") == "active":
            self._ensure_verified(organization)
        if {"city", "state", "postal_code"} & changes.keys():
            validate_venue_address(
                organization,
                city=changes.get("city", venue.city),
                state=changes.get("state", venue.state),
                postal_code=changes.get("postal_code", venue.postal_code),
            )

        applied: dict[str, Any] = {}
        changes = dict(changes)
        provenance_supplied = "geocoding_precision" in changes
        source_raw = changes.pop("geocoding_source", None)
        precision_raw = changes.pop("geocoding_precision", None)
        if source_raw is not None and not provenance_supplied:
            raise InvalidInput
        address_or_coordinate_changed = bool(
            {"latitude", "longitude", "postal_code"} & changes.keys()
        )
        if "latitude" in changes or "longitude" in changes:
            clean_latitude, clean_longitude = _clean_coordinates(
                changes.pop("latitude", venue.latitude),
                changes.pop("longitude", venue.longitude),
            )
            for field, coordinate in (
                ("latitude", clean_latitude),
                ("longitude", clean_longitude),
            ):
                previous = getattr(venue, field)
                if previous != coordinate:
                    setattr(venue, field, coordinate)
                    applied[field] = {
                        "from": _audit_value(previous),
                        "to": _audit_value(coordinate),
                    }
        if "postal_code" in changes:
            clean_postal_code = _clean_postal_code(changes.pop("postal_code"))
            previous_postal_code = venue.postal_code
            if previous_postal_code != clean_postal_code:
                venue.postal_code = clean_postal_code
                applied["postal_code"] = {
                    "from": _audit_value(previous_postal_code),
                    "to": _audit_value(clean_postal_code),
                }
        if provenance_supplied:
            clean_source, clean_precision = _clean_geocoding(source_raw, precision_raw)
            clean_precision = clean_precision or "manual"
            clean_geocoded_at = (
                utcnow() if clean_precision in RESOLVED_GEOCODING_PRECISIONS else None
            )
            for field, provenance in (
                ("geocoding_source", clean_source),
                ("geocoding_precision", clean_precision),
                ("geocoded_at", clean_geocoded_at),
            ):
                previous_provenance = getattr(venue, field)
                if previous_provenance != provenance:
                    setattr(venue, field, provenance)
                    applied[field] = {
                        "from": _audit_value(previous_provenance),
                        "to": _audit_value(provenance),
                    }
        elif address_or_coordinate_changed:
            # Sem proveniência explícita, a coordenada deixou de ser automática.
            for field, manual_value in (
                ("geocoding_source", None),
                ("geocoding_precision", "manual"),
                ("geocoded_at", None),
            ):
                previous_provenance = getattr(venue, field)
                if previous_provenance != manual_value:
                    setattr(venue, field, manual_value)
                    applied[field] = {
                        "from": _audit_value(previous_provenance),
                        "to": _audit_value(manual_value),
                    }
        for field, value in changes.items():
            cleaned: Any
            if field == "name":
                if value is None:
                    raise InvalidInput
                cleaned = _clean_venue_name(value)
            elif field in {"city", "address_line"}:
                cleaned = _clean_optional(value, max_length=120 if field == "city" else 200)
            elif field == "state":
                cleaned = _clean_state(value)
            elif field == "timezone":
                if value is None:
                    raise InvalidInput
                cleaned = _clean_timezone(value)
            elif field == "venue_id":
                cleaned = self._validate_discovery_venue(value)
            elif field == "is_public":
                cleaned = bool(value)
            elif field == "status":
                if value not in {"active", "inactive"}:
                    raise InvalidInput
                cleaned = value
            else:
                raise InvalidInput

            previous = getattr(venue, field)
            if previous != cleaned:
                setattr(venue, field, cleaned)
                applied[field] = {
                    "from": _audit_value(previous),
                    "to": _audit_value(cleaned),
                }

        if applied:
            record_audit(
                self.session,
                actor_user_id=actor_user_id,
                organization_id=organization_id,
                action="venue.updated",
                resource_type="venue",
                resource_id=venue.id,
                details={"changes": applied},
            )
            try:
                self.session.flush()
            except IntegrityError as exc:
                raise InvalidInput from exc
        return venue

    def list_audit(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        *,
        limit: int,
        offset: int,
    ) -> Sequence[AuditLog]:
        """Lista a trilha append-only da organização."""

        self._require_capability(actor_user_id, organization_id, Capability.AUDIT_READ)
        return self.session.scalars(
            select(AuditLog)
            .where(AuditLog.organization_id == organization_id)
            .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
            .limit(limit)
            .offset(offset)
        ).all()

    def count_audit(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
    ) -> int:
        """Conta a trilha da organização com a mesma autorização da listagem."""

        self._require_capability(actor_user_id, organization_id, Capability.AUDIT_READ)
        return int(
            self.session.scalar(
                select(func.count())
                .select_from(AuditLog)
                .where(AuditLog.organization_id == organization_id)
            )
            or 0
        )

    def _lock_organization(self, organization_id: uuid.UUID) -> Organization:
        """Serializa alterações de vínculo por organização no PostgreSQL."""

        organization = self.session.scalar(
            select(Organization).where(Organization.id == organization_id).with_for_update()
        )
        if organization is None:
            raise OrganizationNotFound
        return organization

    def _membership(
        self,
        organization_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> OrganizationMembership | None:
        return self.session.scalar(
            select(OrganizationMembership).where(
                OrganizationMembership.organization_id == organization_id,
                OrganizationMembership.user_id == user_id,
            )
        )

    def _require_membership(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
    ) -> OrganizationMembership:
        membership = self._membership(organization_id, actor_user_id)
        if membership is not None:
            return membership
        # Platform admins operam a organização da plataforma sem vínculo
        # persistido; as demais organizações continuam invisíveis.
        if str(actor_user_id) in self._platform_admin_ids:
            platform = self.session.scalar(
                select(Organization).where(
                    Organization.id == organization_id,
                    Organization.slug == self._platform_org_slug,
                    Organization.is_platform.is_(True),
                )
            )
            if platform is not None:
                return OrganizationMembership(
                    organization_id=organization_id,
                    user_id=actor_user_id,
                    role=Role.OWNER.value,
                )
        # 404 evita revelar a existência de organizações de terceiros.
        raise OrganizationNotFound

    def _require_capability(
        self,
        actor_user_id: uuid.UUID,
        organization_id: uuid.UUID,
        capability: Capability,
    ) -> OrganizationMembership:
        membership = self._require_membership(actor_user_id, organization_id)
        if capability not in capabilities_for(membership.role):
            raise Forbidden
        return membership

    def _require_active_user(self, user_id: uuid.UUID) -> User:
        user = self.session.get(User, user_id)
        if user is None:
            raise UserNotFound
        if user.status != "active":
            raise UserNotActive
        return user

    @staticmethod
    def _ensure_verified(organization: Organization) -> None:
        """A plataforma opera as quadras públicas sem CNPJ próprio."""
        if organization.is_platform:
            return
        if organization.verification_status != VERIFICATION_VERIFIED:
            raise OrganizationNotVerified

    def _validate_discovery_venue(self, venue_id: object | None) -> uuid.UUID | None:
        """Valida o vínculo com um local privado do catálogo de descoberta."""

        if venue_id is None:
            return None
        if not isinstance(venue_id, uuid.UUID):
            raise InvalidInput
        venue = self.session.get(DiscoveryVenue, venue_id)
        if venue is None or not venue.active or venue.kind != "private":
            raise InvalidInput
        return venue.id

    def _ensure_not_last_owner(
        self,
        organization_id: uuid.UUID,
        membership: OrganizationMembership,
    ) -> None:
        if Role(membership.role) != Role.OWNER:
            return
        owners = self.session.scalar(
            select(func.count())
            .select_from(OrganizationMembership)
            .where(
                OrganizationMembership.organization_id == organization_id,
                OrganizationMembership.role == Role.OWNER.value,
            )
        )
        if (owners or 0) <= 1:
            raise LastOwner


def _ensure_can_assign(actor_role: Role, target_role: Role) -> None:
    """Somente o proprietário concede papéis administrativos."""

    if target_role in {Role.OWNER, Role.ADMIN} and actor_role != Role.OWNER:
        raise CannotManageRole


def _ensure_can_manage_target(actor_role: Role, target_role: Role) -> None:
    """Administrador gerencia papéis operacionais, nunca pares ou o dono."""

    if actor_role == Role.ADMIN and target_role not in {Role.OPERATOR, Role.FINANCE}:
        raise CannotManageRole


def _clean_organization_name(value: str) -> str:
    _reject_control(value)
    normalized = " ".join(value.split())
    if not 2 <= len(normalized) <= 120:
        raise InvalidInput
    return normalized


def _clean_venue_name(value: str) -> str:
    _reject_control(value)
    normalized = " ".join(value.split())
    if not 2 <= len(normalized) <= 120:
        raise InvalidInput
    return normalized


def _clean_coordinates(
    latitude: float | None,
    longitude: float | None,
) -> tuple[float, float]:
    if latitude is None or longitude is None:
        raise InvalidInput
    if not -90 <= latitude <= 90 or not -180 <= longitude <= 180:
        raise InvalidInput
    return float(latitude), float(longitude)


GEOCODING_PRECISIONS = ("street", "venue", "approximate", "manual")
RESOLVED_GEOCODING_PRECISIONS = frozenset({"street", "venue", "approximate"})


def _clean_postal_code(value: str | None) -> str | None:
    """Aceita CEP com hífen e grava apenas os oito dígitos."""

    if value is None:
        return None
    digits = re.sub(r"\D", "", value)
    if not re.fullmatch(r"[0-9]{8}", digits) or digits == "00000000":
        raise InvalidInput
    return digits


def _clean_geocoding(
    source: str | None,
    precision: str | None,
) -> tuple[str | None, str | None]:
    """Valida a proveniência da coordenada; ``manual`` não guarda provedor."""

    clean_precision = (precision or "").strip() or None
    if clean_precision is not None and clean_precision not in GEOCODING_PRECISIONS:
        raise InvalidInput
    clean_source = (source or "").strip() or None
    if clean_source is not None and not re.fullmatch(r"[a-z0-9+._-]{1,40}", clean_source):
        raise InvalidInput
    if clean_precision in RESOLVED_GEOCODING_PRECISIONS:
        if clean_source is None:
            raise InvalidInput
        return clean_source, clean_precision
    if clean_precision == "manual":
        return None, "manual"
    if clean_source is not None:
        raise InvalidInput
    return None, None


def _clean_optional(value: str | None, *, max_length: int) -> str | None:
    if value is None:
        return None
    _reject_control(value)
    normalized = " ".join(value.split())
    if len(normalized) > max_length:
        raise InvalidInput
    return normalized or None


def _reject_control(value: str) -> None:
    try:
        reject_control_characters(value)
    except UnsafeText as exc:
        raise InvalidInput from exc


def _clean_state(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = value.strip().upper()
    if len(normalized) != 2 or not normalized.isalpha():
        raise InvalidInput
    return normalized


def _clean_timezone(value: str | None) -> str:
    normalized = (value or "America/Sao_Paulo").strip()
    if not 1 <= len(normalized) <= 64:
        raise InvalidInput
    try:
        ZoneInfo(normalized)
    except ZoneInfoNotFoundError as exc:
        raise InvalidInput from exc
    return normalized


def _audit_value(value: Any) -> Any:
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    return value


PIX_KEY_TYPES = ("cnpj", "email", "phone", "random")


def normalize_pix_key(key_type: str, value: str) -> tuple[str, str]:
    """Valida a chave Pix conforme o tipo e devolve o par normalizado."""

    if key_type not in PIX_KEY_TYPES:
        raise InvalidInput
    raw = (value or "").strip()
    if not raw:
        raise InvalidInput
    if key_type == "cnpj":
        try:
            return key_type, normalize_cnpj(raw)
        except InvalidCnpj as exc:
            raise InvalidInput from exc
    if key_type == "email":
        normalized = raw.lower()
        if len(normalized) > 77 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", normalized):
            raise InvalidInput
        return key_type, normalized
    if key_type == "phone":
        digits = re.sub(r"\D", "", raw)
        if not digits.startswith("55") or not 12 <= len(digits) <= 13:
            raise InvalidInput
        return key_type, f"+{digits}"
    try:
        return key_type, str(uuid.UUID(raw))
    except ValueError as exc:
        raise InvalidInput from exc


def mask_pix_key(key_type: str, value: str) -> str:
    """Versão segura para exibição: mostra apenas o final da chave."""

    if key_type == "email":
        local, _, domain = value.partition("@")
        return f"{local[:1]}***@{domain}"
    if key_type == "phone":
        return f"+{value[1:3]} ** *****-{value[-4:]}"
    return f"****{value[-4:]}"


def payout_ready(organization: Organization) -> bool:
    """O estabelecimento pode receber repasse?

    A organização da plataforma não recebe repasse de terceiro; a quadra
    pública é operada pelo próprio JOGA e não depende de chave Pix/CNPJ.
    """

    if organization.is_platform:
        return True
    return bool(
        organization.payout_status == "active"
        and organization.pix_key
        and organization.legal_document
    )
