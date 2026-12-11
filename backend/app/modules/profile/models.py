"""Modelos de perfil esportivo, disponibilidade, região e locais."""

import uuid
from datetime import datetime, time

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    Time,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database.base import Base
from app.modules.identity.clock import utcnow

LEVELS = ("beginner", "intermediate", "advanced")
COURT_PREFERENCES = ("PUBLIC_ONLY", "PRIVATE_ONLY", "ANY")
REGION_SOURCES = ("gps", "cep")
VENUE_KINDS = ("public", "private")
# Uma modalidade tem um único tipo nesta rodada; esportes híbridos usam o tipo
# mais específico (ex.: beach tennis como ``racket``).
SPORT_CATEGORIES = ("collective", "individual", "racket", "beach")


class Sport(Base):
    """Modalidade esportiva do catálogo administrável."""

    __tablename__ = "sports"
    __table_args__ = (
        CheckConstraint("sort_order >= 0", name="sort_order_non_negative"),
        CheckConstraint(
            "category IN ('collective', 'individual', 'racket', 'beach')",
            name="category_valid",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(40), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    category: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="collective",
        server_default=text("'collective'"),
    )
    icon_key: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        default="icon-app-escudo",
        server_default=text("'icon-app-escudo'"),
    )
    sort_order: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )


class SportFormat(Base):
    """Configuração versionada de um formato (duração, equipes e participantes)."""

    __tablename__ = "sport_formats"
    __table_args__ = (
        CheckConstraint("team_size > 0", name="team_size_positive"),
        CheckConstraint(
            "total_participants = team_size * 2",
            name="participants_match_teams",
        ),
        CheckConstraint("play_minutes > 0", name="play_minutes_positive"),
        CheckConstraint("break_minutes >= 0", name="break_minutes_non_negative"),
        CheckConstraint(
            "duration_minutes = play_minutes + break_minutes",
            name="duration_matches_parts",
        ),
        CheckConstraint("players_per_team > 0", name="players_per_team_positive"),
        CheckConstraint("period_count > 0", name="period_count_positive"),
        CheckConstraint(
            "score_model IN ('sets_points', 'goals')",
            name="score_model_valid",
        ),
        UniqueConstraint("slug", "version", name="uq_sport_formats_slug_version"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    sport_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sports.id", ondelete="CASCADE"), nullable=False, index=True
    )
    slug: Mapped[str] = mapped_column(String(40), nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    team_size: Mapped[int] = mapped_column(Integer, nullable=False)
    players_per_team: Mapped[int] = mapped_column(
        Integer, nullable=False, default=5, server_default=text("5")
    )
    total_participants: Mapped[int] = mapped_column(Integer, nullable=False)
    play_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    break_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    duration_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    period_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default=text("1")
    )
    score_model: Mapped[str] = mapped_column(
        String(20), nullable=False, default="sets_points", server_default=text("'sets_points'")
    )
    positions: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list, server_default=text("'[]'")
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )


class UserProfile(Base):
    """Dados básicos do perfil do jogador e CPF protegido (ADR 0049 §9.3, 0065)."""

    __tablename__ = "user_profiles"
    __table_args__ = (
        CheckConstraint(
            "(cpf_ciphertext IS NULL AND cpf_key_id IS NULL AND cpf_last2 IS NULL "
            "AND cpf_hash IS NULL) "
            "OR (cpf_ciphertext IS NOT NULL AND cpf_key_id IS NOT NULL "
            "AND cpf_last2 IS NOT NULL AND cpf_hash IS NOT NULL)",
            name="cpf_present_consistent",
        ),
        Index(
            "uq_user_profiles_cpf_hash",
            "cpf_hash",
            unique=True,
            postgresql_where=text("cpf_hash IS NOT NULL"),
            sqlite_where=text("cpf_hash IS NOT NULL"),
        ),
        CheckConstraint(
            "theme_id IS NULL OR "
            "(length(theme_id) BETWEEN 1 AND 40 AND theme_id = lower(theme_id))",
            name="theme_id_valid",
        ),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    display_name: Mapped[str | None] = mapped_column(String(60), nullable=True)
    bio: Mapped[str | None] = mapped_column(String(280), nullable=True)
    # Tema do cartão de perfil (cosmético). O pattern completo é validado na
    # escrita; o banco garante limite e caixa baixa.
    theme_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    # Esporte/elo principal exibido no perfil. Nulo em contas antigas; a leitura
    # usa o primeiro formato do jogador como fallback determinístico.
    main_format_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("sport_formats.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # nonce(12) || ciphertext || tag(16). O texto claro nunca é persistido.
    cpf_ciphertext: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    cpf_key_id: Mapped[str | None] = mapped_column(String(20), nullable=True)
    cpf_last2: Mapped[str | None] = mapped_column(String(2), nullable=True)
    # HMAC-SHA256 do CPF normalizado; nunca devolvido ou logado (ADR 0065).
    cpf_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    cpf_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
        server_default=func.now(),
    )


class UserSportProfile(Base):
    """Nível e preferência de quadra por formato esportivo."""

    __tablename__ = "user_sport_profiles"
    __table_args__ = (
        CheckConstraint(
            "level IN ('beginner', 'intermediate', 'advanced')",
            name="level_valid",
        ),
        CheckConstraint(
            "court_preference IN ('PUBLIC_ONLY', 'PRIVATE_ONLY', 'ANY')",
            name="court_preference_valid",
        ),
        UniqueConstraint("user_id", "format_id", name="uq_user_sport_profiles_user_format"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    format_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sport_formats.id", ondelete="CASCADE"), nullable=False, index=True
    )
    level: Mapped[str] = mapped_column(String(20), nullable=False)
    court_preference: Mapped[str] = mapped_column(String(20), nullable=False, default="ANY")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
        server_default=func.now(),
    )


class Availability(Base):
    """Janela semanal recorrente de disponibilidade."""

    __tablename__ = "availabilities"
    __table_args__ = (
        CheckConstraint("weekday BETWEEN 1 AND 7", name="weekday_valid"),
        CheckConstraint("start_time < end_time", name="time_order_valid"),
        UniqueConstraint(
            "user_id",
            "weekday",
            "start_time",
            "end_time",
            name="uq_availability_window",
        ),
        Index("ix_availabilities_user_weekday", "user_id", "weekday"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    weekday: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    start_time: Mapped[time] = mapped_column(Time, nullable=False)
    end_time: Mapped[time] = mapped_column(Time, nullable=False)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )


class UserRegion(Base):
    """Centro aproximado de busca; nunca a coordenada residencial exata."""

    __tablename__ = "user_regions"
    __table_args__ = (
        CheckConstraint("source IN ('gps', 'cep')", name="source_valid"),
        CheckConstraint("radius_km BETWEEN 1 AND 200", name="radius_valid"),
        CheckConstraint("center_lat BETWEEN -90 AND 90", name="lat_valid"),
        CheckConstraint("center_lng BETWEEN -180 AND 180", name="lng_valid"),
        CheckConstraint(
            "source = 'gps' OR (cep IS NOT NULL AND city IS NOT NULL AND state IS NOT NULL)",
            name="cep_fields_required",
        ),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    source: Mapped[str] = mapped_column(String(10), nullable=False)
    cep: Mapped[str | None] = mapped_column(String(8), nullable=True)
    city: Mapped[str | None] = mapped_column(String(120), nullable=True)
    state: Mapped[str | None] = mapped_column(String(2), nullable=True)
    radius_km: Mapped[int] = mapped_column(Integer, nullable=False)
    center_lat: Mapped[float] = mapped_column(Float, nullable=False)
    center_lng: Mapped[float] = mapped_column(Float, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
        server_default=func.now(),
    )


class Venue(Base):
    """Local esportivo descoberto; catálogo vazio nesta fase."""

    __tablename__ = "venues"
    __table_args__ = (
        CheckConstraint("kind IN ('public', 'private')", name="kind_valid"),
        CheckConstraint("lat BETWEEN -90 AND 90", name="lat_valid"),
        CheckConstraint("lng BETWEEN -180 AND 180", name="lng_valid"),
        Index("ix_venues_city_state", "city", "state"),
        Index(
            "ix_venues_location_gist",
            text("(ST_SetSRID(ST_MakePoint(lng, lat), 4326))"),
            postgresql_using="gist",
        ).ddl_if(dialect="postgresql"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    city: Mapped[str] = mapped_column(String(120), nullable=False)
    state: Mapped[str] = mapped_column(String(2), nullable=False)
    cep: Mapped[str | None] = mapped_column(String(8), nullable=True)
    address: Mapped[str | None] = mapped_column(String(200), nullable=True)
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lng: Mapped[float] = mapped_column(Float, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, server_default=func.now()
    )
