import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { EmptyState, ErrorNotice, InfoNotice, SkeletonList } from "../../components/Feedback";
import { SelectField, TextField } from "../../components/ui/Field";
import { BuildingIcon, MapPinIcon, PlusIcon, SearchIcon } from "../../components/ui/Icons";
import { ConfirmDialog, Modal } from "../../components/ui/Modal";
import { SectionHeading } from "../../components/ui/PageHeader";
import { useToast } from "../../components/ui/toast-context";
import { api } from "../../lib/api";
import { cepError, formatCep, normalizeCep } from "../../lib/cep";
import { formatError, precisionLabel, requestIdOf } from "../../lib/format";
import { queryKeys } from "../../lib/query";
import { useCepLookup } from "../../lib/use-cep-lookup";
import { coordinateError, normalizeWhitespace, textError } from "../../lib/validation";
import type { GeocodingPrecision, Organization, Venue } from "../../types";

const TIMEZONES = [
  { value: "America/Sao_Paulo", label: "Brasília / Sudeste (GMT-3)" },
  { value: "America/Manaus", label: "Manaus (GMT-4)" },
  { value: "America/Cuiaba", label: "Cuiabá (GMT-4)" },
  { value: "America/Campo_Grande", label: "Campo Grande (GMT-4)" },
  { value: "America/Belem", label: "Belém (GMT-3)" },
  { value: "America/Fortaleza", label: "Fortaleza (GMT-3)" },
  { value: "America/Recife", label: "Recife (GMT-3)" },
  { value: "America/Bahia", label: "Salvador (GMT-3)" },
  { value: "America/Rio_Branco", label: "Rio Branco (GMT-5)" },
  { value: "America/Noronha", label: "Fernando de Noronha (GMT-2)" },
];

const initialForm = {
  name: "",
  cep: "",
  number: "",
  city: "",
  state: "",
  address: "",
  latitude: "",
  longitude: "",
  timezone: "America/Sao_Paulo",
};

export function VenuesPanel({
  organization,
  venues,
  loading,
  error,
  onRetry,
}: {
  organization: Organization;
  venues: Venue[];
  loading: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const verified = organization.verification_status === "verified";
  const [form, setForm] = useState(initialForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<unknown>(null);
  const [statusTarget, setStatusTarget] = useState<Venue | null>(null);
  const [editTarget, setEditTarget] = useState<Venue | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    city: "",
    state: "",
    address: "",
    latitude: "",
    longitude: "",
    timezone: "America/Sao_Paulo",
  });
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const [appliedLookup, setAppliedLookup] = useState<{
    postalCode: string;
    latitude: string;
    longitude: string;
    source: string;
    precision: Exclude<GeocodingPrecision, "unresolved">;
  } | null>(null);
  const [manualCoordinatesOpen, setManualCoordinatesOpen] = useState(false);
  const [coordinateFocus, setCoordinateFocus] = useState(0);
  const [cepNotice, setCepNotice] = useState<string | null>(null);
  const coordinateFocusTarget = useRef<string | null>(null);

  function openManualCoordinates(focus = true) {
    setManualCoordinatesOpen(true);
    coordinateFocusTarget.current = null;
    if (!focus) return;
    const active = document.activeElement;
    const typingElsewhere =
      active instanceof HTMLElement &&
      active !== document.body &&
      active.id !== "venue-cep" &&
      active.tagName !== "BUTTON";
    if (typingElsewhere) return;
    coordinateFocusTarget.current = form.latitude.trim()
      ? form.longitude.trim()
        ? null
        : "venue-longitude"
      : "venue-latitude";
    setCoordinateFocus((value) => value + 1);
  }

  useEffect(() => {
    if (!manualCoordinatesOpen || coordinateFocus === 0) return;
    const target = coordinateFocusTarget.current;
    if (target) document.getElementById(target)?.focus();
  }, [coordinateFocus, manualCoordinatesOpen]);

  const cepLookup = useCepLookup({
    cep: form.cep,
    number: form.number,
    enabled: verified,
    onResolved: (result, postalCode) => {
      const street = result.street?.trim() ?? "";
      const number = form.number.trim();
      const address = street ? [street, number].filter(Boolean).join(", ") : "";
      const latitude = result.latitude === null ? null : String(result.latitude);
      const longitude = result.longitude === null ? null : String(result.longitude);
      const hasCoordinates = latitude !== null && longitude !== null;
      const precision = result.precision;
      const resolved = hasCoordinates && precision !== "unresolved";
      setForm((current) => ({
        ...current,
        city: result.city || current.city,
        state: result.state || current.state,
        address: address || current.address,
        // Sem coordenadas no retorno, preserva o que o usuário já digitou.
        ...(hasCoordinates ? { latitude, longitude } : {}),
      }));
      if (resolved) {
        setAppliedLookup({
          postalCode,
          latitude,
          longitude,
          source: result.source,
          precision,
        });
        setManualCoordinatesOpen(false);
      } else {
        setAppliedLookup(null);
        openManualCoordinates();
      }
      setCepNotice(null);
      setErrors((current) => ({
        ...current,
        cep: "",
        city: "",
        state: "",
        latitude: "",
        longitude: "",
      }));
    },
    onFailed: () => {
      setAppliedLookup(null);
      openManualCoordinates();
    },
  });

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.venues(organization.id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.audit(organization.id) }),
    ]);
  };

  const createVenueMutation = useMutation({
    mutationFn: () => {
      const postalCode = normalizeCep(form.cep) ? formatCep(form.cep) : null;
      const unchangedLookup =
        appliedLookup !== null &&
        appliedLookup.postalCode === normalizeCep(form.cep) &&
        appliedLookup.latitude === form.latitude.trim() &&
        appliedLookup.longitude === form.longitude.trim();
      return api.createVenue(organization.id, {
        name: normalizeWhitespace(form.name),
        city: form.city.trim() ? normalizeWhitespace(form.city) : null,
        state: form.state.trim() ? form.state.trim().toUpperCase() : null,
        address_line: form.address.trim() ? normalizeWhitespace(form.address) : null,
        latitude: Number(form.latitude.replace(",", ".")),
        longitude: Number(form.longitude.replace(",", ".")),
        postal_code: postalCode,
        ...(unchangedLookup && appliedLookup
          ? {
              geocoding_source: appliedLookup.source,
              geocoding_precision: appliedLookup.precision,
            }
          : {}),
        timezone: form.timezone,
      });
    },
    onSuccess: async () => {
      setForm(initialForm);
      setErrors({});
      setActionError(null);
      setAppliedLookup(null);
      setManualCoordinatesOpen(false);
      setCepNotice(null);
      cepLookup.reset();
      toast.push({
        title: "Estabelecimento cadastrado",
        description: "Agora cadastre quadras, modalidades, preços e expediente.",
      });
      await invalidate();
    },
    onError: (caught) => setActionError(caught),
  });

  const updateVenueMutation = useMutation({
    mutationFn: () => {
      if (!editTarget) throw new Error("Estabelecimento não selecionado");
      return api.updateVenue(organization.id, editTarget.id, {
        name: normalizeWhitespace(editForm.name),
        city: editForm.city.trim() ? normalizeWhitespace(editForm.city) : null,
        state: editForm.state.trim() ? editForm.state.trim().toUpperCase() : null,
        address_line: editForm.address.trim() ? normalizeWhitespace(editForm.address) : null,
        latitude: Number(editForm.latitude.replace(",", ".")),
        longitude: Number(editForm.longitude.replace(",", ".")),
        timezone: editForm.timezone,
      });
    },
    onSuccess: async () => {
      setEditTarget(null);
      setEditErrors({});
      setActionError(null);
      toast.push({ title: "Estabelecimento atualizado" });
      await invalidate();
    },
    onError: (caught) => setActionError(caught),
  });

  const toggleVenueMutation = useMutation({
    mutationFn: (venue: Venue) =>
      api.updateVenue(organization.id, venue.id, {
        status: venue.status === "active" ? "inactive" : "active",
      }),
    onSuccess: async (_result, venue) => {
      setStatusTarget(null);
      toast.push({
        title: venue.status === "active" ? "Estabelecimento desativado" : "Estabelecimento ativado",
        description:
          venue.status === "active"
            ? "Ele deixa de aparecer como opção ativa na descoberta do JOGA."
            : "Ele volta a ficar disponível para as operações do JOGA.",
      });
      await invalidate();
    },
    onError: (caught) => {
      setActionError(caught);
      setStatusTarget(null);
      toast.push({
        title: "Não foi possível alterar o estabelecimento",
        description: formatError(caught),
        tone: "error",
        requestId: requestIdOf(caught),
      });
    },
  });

  function update(field: keyof typeof form, value: string) {
    if (field === "cep" || field === "number") setCepNotice(null);
    if (field === "cep") {
      const nextCep = normalizeCep(value);
      if (nextCep !== normalizeCep(form.cep) && appliedLookup) {
        setForm((current) => ({ ...current, cep: nextCep, latitude: "", longitude: "" }));
        setAppliedLookup(null);
        setManualCoordinatesOpen(false);
        setErrors((current) => ({ ...current, cep: "" }));
        return;
      }
    }
    setForm((current) => ({ ...current, [field]: value }));
    if (errors[field]) setErrors((current) => ({ ...current, [field]: "" }));
  }

  function lookupCep() {
    const validation = cepError(form.cep);
    if (validation) {
      setErrors((current) => ({ ...current, cep: validation }));
      document.getElementById("venue-cep")?.focus();
      return;
    }
    setCepNotice(null);
    cepLookup.run();
  }

  function updateEdit(field: keyof typeof editForm, value: string) {
    setEditForm((current) => ({ ...current, [field]: value }));
    if (editErrors[field]) setEditErrors((current) => ({ ...current, [field]: "" }));
  }

  function openEdit(venue: Venue) {
    setEditTarget(venue);
    setEditForm({
      name: venue.name,
      city: venue.city ?? "",
      state: venue.state ?? "",
      address: venue.address_line ?? "",
      latitude: venue.latitude === null ? "" : String(venue.latitude),
      longitude: venue.longitude === null ? "" : String(venue.longitude),
      timezone: venue.timezone,
    });
    setEditErrors({});
    setActionError(null);
  }

  function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: Record<string, string> = {};
    const name = textError(editForm.name, {
      label: "o nome do estabelecimento",
      min: 2,
      max: 120,
    });
    if (name) next.name = name;
    if (editForm.city.trim().length > 120) {
      next.city = "A cidade deve ter no máximo 120 caracteres.";
    }
    if (editForm.state.trim() && !/^[A-Za-z]{2}$/.test(editForm.state.trim())) {
      next.state = "Informe a UF com duas letras. Ex.: RJ.";
    }
    if (editForm.address.trim().length > 200) {
      next.address = "O endereço deve ter no máximo 200 caracteres.";
    }
    const coordinates = coordinateError(editForm.latitude, editForm.longitude);
    if (coordinates.latitude) next.latitude = coordinates.latitude;
    if (coordinates.longitude) next.longitude = coordinates.longitude;
    if (Object.keys(next).length > 0) {
      setEditErrors(next);
      const first = ["name", "city", "state", "address", "latitude", "longitude"].find(
        (field) => next[field],
      );
      if (first) document.getElementById(`venue-edit-${first}`)?.focus();
      return;
    }
    updateVenueMutation.mutate();
  }

  function createVenue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: Record<string, string> = {};
    const name = textError(form.name, { label: "o nome do estabelecimento", min: 2, max: 120 });
    if (name) next.name = name;
    if (form.city.trim().length > 120) next.city = "A cidade deve ter no máximo 120 caracteres.";
    if (form.state.trim() && !/^[A-Za-z]{2}$/.test(form.state.trim())) {
      next.state = "Informe a UF com duas letras. Ex.: RJ.";
    }
    if (form.address.trim().length > 200) {
      next.address = "O endereço deve ter no máximo 200 caracteres.";
    }
    if (form.cep.trim()) {
      const cep = cepError(form.cep);
      if (cep) next.cep = cep;
    }
    if (form.number.trim().length > 20) {
      next.number = "O número deve ter no máximo 20 caracteres.";
    }
    const coordinatesFilled = form.latitude.trim() !== "" && form.longitude.trim() !== "";
    if (!coordinatesFilled && normalizeCep(form.cep).length === 8) {
      if (cepLookup.pending) {
        setCepNotice("Aguarde a consulta do CEP terminar para preencher as coordenadas.");
        return;
      }
      if (!cepLookup.searched) {
        setCepNotice("Consultando o CEP para preencher as coordenadas. Aguarde um instante.");
        cepLookup.run();
        return;
      }
    }
    const coordinates = coordinateError(form.latitude, form.longitude);
    if (coordinates.latitude) next.latitude = coordinates.latitude;
    if (coordinates.longitude) next.longitude = coordinates.longitude;
    if (Object.keys(next).length > 0) {
      setErrors(next);
      const first = [
        "name",
        "cep",
        "number",
        "city",
        "state",
        "address",
        "latitude",
        "longitude",
      ].find((field) => next[field]);
      if (first) document.getElementById(`venue-${first}`)?.focus();
      return;
    }
    createVenueMutation.mutate();
  }

  const displayError = error ?? actionError;
  const lookup = cepLookup.data;
  const lookupAddress = lookup
    ? [lookup.street, lookup.neighborhood, [lookup.city, lookup.state].filter(Boolean).join("/")]
        .filter(Boolean)
        .join(" · ")
    : "";

  return (
    <section className="stack venues-panel">
      <div className="card">
        <SectionHeading
          title="Estabelecimentos"
          description="Perfil comercial vinculado a esta organização. Quadras, agenda, preços e cobertura são geridos na página de cada estabelecimento."
        />
        {!verified ? (
          <InfoNotice>
            O CNPJ desta organização precisa estar verificado antes de cadastrar quadras ou publicar
            um estabelecimento. Use “Verificar CNPJ” no topo desta página. Estabelecimentos já
            existentes podem ser desativados, mas não reativados enquanto o cadastro estiver
            pendente.
          </InfoNotice>
        ) : null}
        {displayError ? (
          <ErrorNotice
            message={formatError(displayError)}
            requestId={requestIdOf(displayError)}
            onRetry={onRetry}
          />
        ) : null}
        {loading ? (
          <SkeletonList rows={2} label="Carregando estabelecimentos..." />
        ) : venues.length === 0 ? (
          <EmptyState
            title="Nenhum estabelecimento"
            icon={<BuildingIcon size={28} />}
            action={
              <button
                type="button"
                className="button button--ghost"
                onClick={() => document.getElementById("venue-name")?.focus()}
                disabled={!verified}
              >
                <PlusIcon size={16} />
                Cadastrar primeiro estabelecimento
              </button>
            }
          >
            Cadastre o primeiro perfil comercial para abrir quadras, agenda e reservas.
          </EmptyState>
        ) : (
          <ul className="venue-list">
            {venues.map((venue) => {
              const active = venue.status === "active";
              return (
                <li key={venue.id} className="venue-row">
                  <div className="venue-row__identity">
                    <span className="venue-row__icon" aria-hidden="true">
                      <BuildingIcon size={19} />
                    </span>
                    <div className="venue-row__text">
                      <span className="venue-row__title">
                        <strong>{venue.name}</strong>
                        <span className={active ? "badge badge--success" : "badge badge--muted"}>
                          {active ? "Ativo" : "Inativo"}
                        </span>
                      </span>
                      <small>
                        <MapPinIcon size={13} />
                        <span>
                          {[venue.city, venue.state].filter(Boolean).join(" · ") ||
                            "Local não informado"}
                          {venue.address_line ? ` · ${venue.address_line}` : ""}
                        </span>
                      </small>
                      {venue.postal_code ? (
                        <small className="tabular-nums">
                          CEP {formatCep(venue.postal_code)}
                          {venue.geocoding_precision
                            ? ` · ${precisionLabel(venue.geocoding_precision)}`
                            : ""}
                        </small>
                      ) : null}
                      <small>Fuso {venue.timezone}</small>
                    </div>
                  </div>
                  <div
                    className="venue-row__actions"
                    role="group"
                    aria-label={`Ações de ${venue.name}`}
                  >
                    <button
                      type="button"
                      className="button button--small"
                      onClick={() => openEdit(venue)}
                    >
                      Editar
                    </button>
                    <Link
                      className="button button--small"
                      to={`/organizations/${organization.id}/venues/${venue.id}`}
                    >
                      Quadras e agenda
                    </Link>
                    <button
                      type="button"
                      className="button button--small"
                      onClick={() => {
                        if (active) setStatusTarget(venue);
                        else toggleVenueMutation.mutate(venue);
                      }}
                      disabled={toggleVenueMutation.isPending || (!verified && !active)}
                      title={
                        !verified && !active
                          ? "Verifique o CNPJ da organização antes de reativar o estabelecimento."
                          : undefined
                      }
                    >
                      {active ? "Desativar" : "Ativar"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="card card--form">
        <SectionHeading
          title="Novo estabelecimento"
          description="Informe o CEP para preencher endereço e coordenadas automaticamente. A precisão do CEP é de logradouro, então confira o ponto antes de salvar."
        />
        <form className="form" onSubmit={createVenue} noValidate>
          <fieldset className="fieldset" disabled={!verified}>
            <TextField
              id="venue-name"
              label="Nome"
              value={form.name}
              onChange={(event) => update("name", event.target.value)}
              error={errors.name}
              hint="De 2 a 120 caracteres. Ex.: Arena Tijuca."
              maxLength={120}
              placeholder="Ex.: Arena Tijuca"
              autoComplete="organization"
              required
            />
            <div className="form-row">
              <TextField
                id="venue-cep"
                label="CEP"
                value={formatCep(form.cep)}
                onChange={(event) => update("cep", normalizeCep(event.target.value))}
                error={errors.cep}
                hint="Opcional. Preenche endereço e coordenadas."
                maxLength={9}
                inputMode="numeric"
                autoComplete="postal-code"
                placeholder="20541-004"
              />
              <TextField
                id="venue-number"
                label="Número"
                value={form.number}
                onChange={(event) => update("number", event.target.value)}
                error={errors.number}
                hint="Opcional. Ajuda a precisar o ponto."
                maxLength={20}
                placeholder="1200"
                inputClassName="input--short"
              />
            </div>
            <div className="form-actions">
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={lookupCep}
                disabled={cepLookup.pending}
                aria-busy={cepLookup.pending || undefined}
              >
                <SearchIcon size={16} />
                {cepLookup.pending ? "Consultando..." : "Consultar CEP"}
              </button>
              <span className="field__hint">
                Preenche cidade, UF, endereço e coordenadas a partir do CEP.
              </span>
            </div>

            {cepNotice ? <InfoNotice>{cepNotice}</InfoNotice> : null}

            {lookup ? (
              <InfoNotice>
                <p>
                  <strong>{lookupAddress || "Endereço localizado pelo CEP."}</strong>
                </p>
                <p>
                  Precisão: {precisionLabel(lookup.precision)}.
                  {lookup.latitude === null || lookup.longitude === null
                    ? " Não foi possível obter as coordenadas deste CEP. Informe o ponto manualmente."
                    : " Endereço e coordenadas preenchidos pelo CEP. Confira o ponto antes de salvar."}
                </p>
              </InfoNotice>
            ) : null}

            {cepLookup.error ? (
              <ErrorNotice
                message={formatError(cepLookup.error)}
                requestId={requestIdOf(cepLookup.error)}
                onRetry={() => cepLookup.run()}
              />
            ) : null}

            <div className="form-row">
              <TextField
                id="venue-city"
                label="Cidade"
                value={form.city}
                onChange={(event) => update("city", event.target.value)}
                error={errors.city}
                hint="Opcional."
                maxLength={120}
                placeholder="Rio de Janeiro"
                autoComplete="address-level2"
              />
              <TextField
                id="venue-state"
                label="UF"
                value={form.state}
                onChange={(event) =>
                  update("state", event.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase())
                }
                error={errors.state}
                hint="Opcional. Duas letras."
                maxLength={2}
                placeholder="RJ"
                autoComplete="address-level1"
                inputClassName="input--short"
              />
            </div>
            <TextField
              id="venue-address"
              label="Endereço"
              value={form.address}
              onChange={(event) => update("address", event.target.value)}
              error={errors.address}
              hint="Rua, número e complemento. Opcional, mas recomendado."
              maxLength={200}
              placeholder="Rua das Laranjeiras, 123"
              autoComplete="street-address"
            />
            <div>
              <button
                type="button"
                className="button button--small button--ghost"
                aria-expanded={manualCoordinatesOpen}
                aria-controls="venue-coordinates-manual"
                onClick={() => {
                  if (manualCoordinatesOpen) setManualCoordinatesOpen(false);
                  else openManualCoordinates();
                }}
              >
                {manualCoordinatesOpen
                  ? "Ocultar ajuste manual"
                  : "Ajustar coordenadas manualmente"}
              </button>
            </div>
            {manualCoordinatesOpen ? (
              <div id="venue-coordinates-manual" className="stack">
                <div className="form-row">
                  <TextField
                    id="venue-latitude"
                    label="Latitude"
                    value={form.latitude}
                    onChange={(event) => update("latitude", event.target.value)}
                    error={errors.latitude}
                    hint="Entre -90 e 90."
                    inputMode="decimal"
                    placeholder="-22.934"
                    required
                  />
                  <TextField
                    id="venue-longitude"
                    label="Longitude"
                    value={form.longitude}
                    onChange={(event) => update("longitude", event.target.value)}
                    error={errors.longitude}
                    hint="Entre -180 e 180."
                    inputMode="decimal"
                    placeholder="-43.201"
                    required
                  />
                </div>
                <p className="field__hint">
                  Copie as coordenadas do ponto exato em um mapa. Elas são usadas na descoberta de
                  quadras do aplicativo.
                </p>
              </div>
            ) : (
              <p className="field__hint">
                {form.latitude.trim() && form.longitude.trim()
                  ? `Coordenadas: ${form.latitude}, ${form.longitude}.`
                  : "As coordenadas serão preenchidas ao consultar o CEP."}
              </p>
            )}
            <SelectField
              id="venue-timezone"
              label="Fuso horário"
              value={form.timezone}
              onChange={(event) => update("timezone", event.target.value)}
              hint="Usado para prazos, agenda e horários exibidos aos jogadores."
            >
              {TIMEZONES.map((timezone) => (
                <option key={timezone.value} value={timezone.value}>
                  {timezone.label}
                </option>
              ))}
            </SelectField>
            <button
              type="submit"
              className="button button--primary"
              disabled={createVenueMutation.isPending || cepLookup.pending || !verified}
              aria-busy={createVenueMutation.isPending || undefined}
            >
              {createVenueMutation.isPending ? "Cadastrando..." : "Cadastrar estabelecimento"}
            </button>
          </fieldset>
        </form>
      </div>

      <ConfirmDialog
        open={Boolean(statusTarget)}
        title="Desativar estabelecimento?"
        description={
          statusTarget
            ? `${statusTarget.name} deixa de aparecer como opção ativa na descoberta. Reservas já confirmadas não são canceladas por esta ação.`
            : undefined
        }
        tone="danger"
        confirmLabel="Desativar"
        busy={toggleVenueMutation.isPending}
        onConfirm={() => {
          if (statusTarget) toggleVenueMutation.mutate(statusTarget);
        }}
        onClose={() => setStatusTarget(null)}
      >
        {toggleVenueMutation.error ? (
          <ErrorNotice
            message={formatError(toggleVenueMutation.error)}
            requestId={requestIdOf(toggleVenueMutation.error)}
          />
        ) : null}
      </ConfirmDialog>

      <Modal
        open={Boolean(editTarget)}
        title="Editar estabelecimento"
        description="As alterações refletem na descoberta de quadras do aplicativo."
        onClose={() => {
          if (!updateVenueMutation.isPending) {
            setEditTarget(null);
            setEditErrors({});
          }
        }}
        footer={
          <>
            <button
              type="button"
              className="button button--ghost"
              onClick={() => {
                setEditTarget(null);
                setEditErrors({});
              }}
              disabled={updateVenueMutation.isPending}
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="venue-edit-form"
              className="button button--primary"
              disabled={updateVenueMutation.isPending}
              aria-busy={updateVenueMutation.isPending || undefined}
            >
              {updateVenueMutation.isPending ? "Salvando..." : "Salvar alterações"}
            </button>
          </>
        }
      >
        <form id="venue-edit-form" className="form" onSubmit={saveEdit} noValidate>
          <TextField
            id="venue-edit-name"
            label="Nome"
            value={editForm.name}
            onChange={(event) => updateEdit("name", event.target.value)}
            error={editErrors.name}
            hint="De 2 a 120 caracteres."
            maxLength={120}
            required
          />
          <div className="form-row">
            <TextField
              id="venue-edit-city"
              label="Cidade"
              value={editForm.city}
              onChange={(event) => updateEdit("city", event.target.value)}
              error={editErrors.city}
              hint="Opcional."
              maxLength={120}
            />
            <TextField
              id="venue-edit-state"
              label="UF"
              value={editForm.state}
              onChange={(event) =>
                updateEdit("state", event.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase())
              }
              error={editErrors.state}
              hint="Opcional. Duas letras."
              maxLength={2}
              inputClassName="input--short"
            />
          </div>
          <TextField
            id="venue-edit-address"
            label="Endereço"
            value={editForm.address}
            onChange={(event) => updateEdit("address", event.target.value)}
            error={editErrors.address}
            hint="Rua, número e complemento."
            maxLength={200}
          />
          <div className="form-row">
            <TextField
              id="venue-edit-latitude"
              label="Latitude"
              value={editForm.latitude}
              onChange={(event) => updateEdit("latitude", event.target.value)}
              error={editErrors.latitude}
              hint="Preenchida pelo CEP. Ajuste se necessário."
              inputMode="decimal"
              required
            />
            <TextField
              id="venue-edit-longitude"
              label="Longitude"
              value={editForm.longitude}
              onChange={(event) => updateEdit("longitude", event.target.value)}
              error={editErrors.longitude}
              hint="Preenchida pelo CEP. Ajuste se necessário."
              inputMode="decimal"
              required
            />
          </div>
          <SelectField
            id="venue-edit-timezone"
            label="Fuso horário"
            value={editForm.timezone}
            onChange={(event) => updateEdit("timezone", event.target.value)}
            hint="Usado para prazos, agenda e horários exibidos aos jogadores."
          >
            {TIMEZONES.map((timezone) => (
              <option key={timezone.value} value={timezone.value}>
                {timezone.label}
              </option>
            ))}
          </SelectField>
        </form>
      </Modal>
    </section>
  );
}
