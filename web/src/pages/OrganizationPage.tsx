import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import { ErrorNotice, SkeletonList } from "../components/Feedback";
import { TextField } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { MoreActions } from "../components/ui/MoreActions";
import { Breadcrumbs, PageHeader } from "../components/ui/PageHeader";
import { Tabs } from "../components/ui/Tabs";
import { tabId, tabPanelId } from "../components/ui/tab-ids";
import { useToast } from "../components/ui/toast-context";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { BOOKING_STATUS_OPTIONS } from "../lib/booking-status";
import {
  formatError,
  organizationStatusLabel,
  requestIdOf,
  roleLabel,
  verificationStatusLabel,
} from "../lib/format";
import { queryKeys } from "../lib/query";
import { useCompactLayout } from "../lib/useCompactLayout";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { usePendingBookingRequests } from "../lib/usePendingBookingRequests";
import {
  cnpjError,
  cpfError,
  formatCnpj,
  formatCpf,
  normalizeCnpj,
  normalizeCpf,
  normalizeWhitespace,
  textError,
} from "../lib/validation";
import type { BookingListParams, Organization } from "../types";
import { AuditPanel } from "./organization/AuditPanel";
import { BookingsPanel } from "./organization/BookingsPanel";
import { FinancialPanel } from "./organization/FinancialPanel";
import { MembersPanel } from "./organization/MembersPanel";
import { OverviewPanel } from "./organization/OverviewPanel";
import { VenuesPanel } from "./organization/VenuesPanel";

type Tab = "overview" | "bookings" | "venues" | "members" | "financial" | "audit";
const TABS: Tab[] = ["overview", "bookings", "venues", "members", "financial", "audit"];
const BOOKING_PAGE_SIZE = 50;

function canReadAudit(role: Organization["role"]): boolean {
  return role === "OWNER" || role === "ADMIN";
}

function parsePage(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

function parseIsoDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Altura das barras fixas que cobrem o topo da viewport na coluna do painel,
 * mais a faixa de abas que fica logo acima dele. No desktop a barra fixa é o
 * header; no celular é a barra lateral compacta. A barra lateral do desktop é
 * uma coluna à esquerda, então não entra na conta (não sobrepõe o painel).
 */
function stickyTopOffset(panel: HTMLElement): number {
  const panelRect = panel.getBoundingClientRect();
  let offset = 0;
  for (const selector of [".app-header", ".app-sidebar"]) {
    const bar = document.querySelector(selector);
    if (!(bar instanceof HTMLElement)) continue;
    const position = window.getComputedStyle(bar).position;
    if (position !== "sticky" && position !== "fixed") continue;
    const rect = bar.getBoundingClientRect();
    if (rect.height <= 0 || rect.top > 1) continue;
    if (rect.right <= panelRect.left || rect.left >= panelRect.right) continue;
    offset = Math.max(offset, rect.height);
  }
  const tabs = panel.closest(".page")?.querySelector(".tabs");
  if (tabs instanceof HTMLElement) offset += tabs.getBoundingClientRect().height;
  return offset;
}

/**
 * Troca de aba começa no topo do painel, abaixo das barras fixas. O `behavior`
 * "instant" ignora o `scroll-behavior: smooth` global: a troca é imediata e o
 * foco continua no botão da aba (não movemos o foco para o painel).
 */
function scrollTabPanelToTop(panel: HTMLElement | null) {
  if (!panel || typeof panel.scrollIntoView !== "function") return;
  panel.scrollIntoView({ block: "start", behavior: "instant" });
  const offset = stickyTopOffset(panel);
  if (offset > 0 && typeof window.scrollBy === "function") {
    window.scrollBy({ top: -offset, left: 0, behavior: "instant" });
  }
}

function bookingParamsFrom(searchParams: URLSearchParams): BookingListParams {
  const status = searchParams.get("status");
  return {
    status: status && BOOKING_STATUS_OPTIONS.includes(status) ? status : null,
    from: parseIsoDate(searchParams.get("from")),
    to: parseIsoDate(searchParams.get("to")),
    limit: BOOKING_PAGE_SIZE,
    offset: (parsePage(searchParams.get("page")) - 1) * BOOKING_PAGE_SIZE,
  };
}

export function OrganizationPage() {
  const { organizationId = "" } = useParams<{ organizationId: string }>();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const compact = useCompactLayout();
  const tabPanelRef = useRef<HTMLDivElement>(null);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyDraft, setVerifyDraft] = useState({ cnpj: "", cpf: "" });
  const [verifyErrors, setVerifyErrors] = useState<Record<string, string>>({});
  const bookingParams = useMemo(() => bookingParamsFrom(searchParams), [searchParams]);

  const organizationQuery = useQuery({
    queryKey: queryKeys.organization(organizationId),
    queryFn: () => api.getOrganization(organizationId),
    enabled: organizationId.length > 0,
  });
  const organization = organizationQuery.data;

  const membersQuery = useQuery({
    queryKey: queryKeys.members(organizationId),
    queryFn: async () => (await api.listMembers(organizationId)).members,
    enabled: Boolean(organization),
  });
  const venuesQuery = useQuery({
    queryKey: queryKeys.venues(organizationId),
    queryFn: async () => (await api.listVenues(organizationId)).venues,
    enabled: Boolean(organization),
  });
  const bookingsQuery = useQuery({
    queryKey: [...queryKeys.bookings(organizationId), bookingParams],
    queryFn: () => api.listOrganizationBookings(organizationId, bookingParams),
    enabled: Boolean(organization),
    placeholderData: keepPreviousData,
  });

  const members = membersQuery.data ?? [];
  const venues = venuesQuery.data ?? [];
  const bookingsPage = bookingsQuery.data;
  const pendingRequests = usePendingBookingRequests(organizationId);
  const pendingCount = pendingRequests.isError ? 0 : (pendingRequests.data?.total ?? 0);
  const bookings = bookingsPage?.bookings ?? [];
  const bookingsTotal = bookingsPage?.total ?? 0;
  const bookingsLimit = bookingsPage?.limit ?? bookingParams.limit ?? 50;
  const bookingsOffset = bookingsPage?.offset ?? bookingParams.offset ?? 0;
  const showAudit = organization ? canReadAudit(organization.role) : false;

  const requestedTab = searchParams.get("tab") as Tab | null;
  const activeTab: Tab =
    requestedTab && TABS.includes(requestedTab) && (requestedTab !== "audit" || showAudit)
      ? requestedTab
      : "overview";

  useDocumentTitle(organization?.name ?? "Organização");

  const renameMutation = useMutation({
    mutationFn: (name: string) => api.updateOrganization(organizationId, name),
    onSuccess: (updated: Organization) => {
      queryClient.setQueryData(queryKeys.organization(organizationId), updated);
      setEditingName(false);
      setNameError(null);
      toast.push({
        title: "Nome atualizado",
        description: "A alteração foi registrada na auditoria.",
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.audit(organizationId) });
    },
    onError: (caught) => setNameError(formatError(caught)),
  });

  const verifyMutation = useMutation({
    mutationFn: () =>
      api.verifyOrganization(organizationId, {
        cnpj: normalizeCnpj(verifyDraft.cnpj),
        cpf: normalizeCpf(verifyDraft.cpf),
      }),
    onSuccess: (updated: Organization) => {
      queryClient.setQueryData(queryKeys.organization(organizationId), updated);
      setVerifyOpen(false);
      setVerifyDraft({ cnpj: "", cpf: "" });
      setVerifyErrors({});
      toast.push({
        title: "CNPJ verificado",
        description: "A organização está regularizada e já pode cadastrar e publicar quadras.",
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.organizations });
      void queryClient.invalidateQueries({ queryKey: queryKeys.venues(organizationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.audit(organizationId) });
    },
  });

  function openVerification() {
    if (!organization) return;
    verifyMutation.reset();
    setVerifyDraft({ cnpj: organization.cnpj ? formatCnpj(organization.cnpj) : "", cpf: "" });
    setVerifyErrors({});
    setVerifyOpen(true);
  }

  function closeVerification() {
    if (verifyMutation.isPending) return;
    setVerifyOpen(false);
    setVerifyDraft({ cnpj: "", cpf: "" });
    setVerifyErrors({});
    verifyMutation.reset();
  }

  function submitVerification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (verifyMutation.isPending) return;
    const next: Record<string, string> = {};
    const cnpjValidation = cnpjError(verifyDraft.cnpj);
    if (cnpjValidation) next.cnpj = cnpjValidation;
    const cpfValidation = cpfError(verifyDraft.cpf);
    if (cpfValidation) next.cpf = cpfValidation;
    if (Object.keys(next).length > 0) {
      setVerifyErrors(next);
      document.getElementById(next.cnpj ? "org-verify-cnpj" : "org-verify-cpf")?.focus();
      return;
    }
    setVerifyErrors({});
    verifyMutation.mutate();
  }

  function setTab(next: Tab, extraParams?: Record<string, string>) {
    const params = new URLSearchParams(searchParams);
    params.set("tab", next);
    if (extraParams) {
      for (const [key, value] of Object.entries(extraParams)) params.set(key, value);
      // Um filtro novo começa na primeira página.
      params.delete("page");
    }
    setSearchParams(params);
    scrollTabPanelToTop(tabPanelRef.current);
  }

  function changeBookingParams(next: BookingListParams) {
    const params = new URLSearchParams(searchParams);
    if (next.status) params.set("status", next.status);
    else params.delete("status");
    if (next.from) params.set("from", next.from);
    else params.delete("from");
    if (next.to) params.set("to", next.to);
    else params.delete("to");
    const page = Math.floor((next.offset ?? 0) / BOOKING_PAGE_SIZE) + 1;
    if (page > 1) params.set("page", String(page));
    else params.delete("page");
    setSearchParams(params);
  }

  function beginRename() {
    if (!organization) return;
    setNameDraft(organization.name);
    setNameError(null);
    setEditingName(true);
    window.setTimeout(() => document.getElementById("organization-name")?.focus(), 0);
  }

  function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = textError(nameDraft, {
      label: "o nome da organização",
      min: 2,
      max: 120,
    });
    if (validation) {
      setNameError(validation);
      document.getElementById("organization-name")?.focus();
      return;
    }
    renameMutation.mutate(normalizeWhitespace(nameDraft));
  }

  if (organizationQuery.isPending) {
    return <SkeletonList rows={4} label="Carregando organização..." />;
  }

  if (organizationQuery.error || !organization) {
    return (
      <>
        <ErrorNotice
          message={
            organizationQuery.error
              ? formatError(organizationQuery.error)
              : "Organização não encontrada."
          }
          requestId={requestIdOf(organizationQuery.error)}
          onRetry={() => void organizationQuery.refetch()}
        />
        <Link className="button button--link" to="/">
          Voltar para organizações
        </Link>
      </>
    );
  }

  const canUpdateOrganization = organization.role !== "OPERATOR";
  const verified = organization.verification_status === "verified";
  const tabItems = [
    { id: "overview", label: "Visão geral" },
    {
      id: "bookings",
      label: "Reservas",
      count: pendingCount > 0 ? pendingCount : undefined,
      countLabel:
        pendingCount === 1
          ? "1 solicitação aguardando resposta"
          : `${pendingCount} solicitações aguardando resposta`,
    },
    { id: "venues", label: "Estabelecimentos", count: venues.length },
    { id: "members", label: "Membros", count: members.length },
    { id: "financial", label: "Financeiro" },
    ...(showAudit ? [{ id: "audit", label: "Auditoria" }] : []),
  ];

  return (
    <>
      <Breadcrumbs items={[{ label: "Organizações", to: "/" }, { label: organization.name }]} />

      <PageHeader
        eyebrow={roleLabel(organization.role)}
        title={organization.name}
        meta={
          <>
            <span
              className={
                organization.status === "active" ? "badge badge--success" : "badge badge--muted"
              }
            >
              {organizationStatusLabel(organization.status)}
            </span>
            <span
              className={
                verified
                  ? "badge badge--success"
                  : organization.verification_status === "invalid"
                    ? "badge badge--danger"
                    : "badge badge--warning"
              }
            >
              {verificationStatusLabel(organization.verification_status)}
            </span>
            {organization.cnpj ? (
              <span className="badge badge--muted tabular-nums">
                {formatCnpj(organization.cnpj)}
              </span>
            ) : null}
          </>
        }
        actions={
          <>
            {!verified && canUpdateOrganization ? (
              <button type="button" className="button button--primary" onClick={openVerification}>
                Verificar CNPJ
              </button>
            ) : null}
            {canUpdateOrganization ? (
              <MoreActions compact={compact} label="Mais ações">
                <button
                  type="button"
                  className={editingName ? "button button--ghost" : "button"}
                  onClick={() => {
                    if (editingName) {
                      setEditingName(false);
                      setNameError(null);
                    } else {
                      beginRename();
                    }
                  }}
                >
                  {editingName ? "Cancelar edição" : "Editar nome"}
                </button>
              </MoreActions>
            ) : null}
          </>
        }
      />

      {editingName ? (
        <div className="card card--form">
          <form className="inline-form" onSubmit={saveName} noValidate>
            <TextField
              id="organization-name"
              label="Nome da organização"
              className="field--inline"
              value={nameDraft}
              onChange={(event) => {
                setNameDraft(event.target.value);
                if (nameError) setNameError(null);
              }}
              error={nameError}
              hint="De 2 a 120 caracteres."
              minLength={2}
              maxLength={120}
              required
            />
            <button
              type="submit"
              className="button button--primary"
              disabled={renameMutation.isPending}
              aria-busy={renameMutation.isPending || undefined}
            >
              {renameMutation.isPending ? "Salvando..." : "Salvar nome"}
            </button>
          </form>
        </div>
      ) : null}

      <Tabs
        items={tabItems}
        active={activeTab}
        onChange={(id) => setTab(id as Tab)}
        idBase="organization"
        ariaLabel="Seções da organização"
      />

      <div
        ref={tabPanelRef}
        key={activeTab}
        role="tabpanel"
        id={tabPanelId("organization", activeTab)}
        aria-labelledby={tabId("organization", activeTab)}
        tabIndex={0}
        className="tab-panel"
      >
        {activeTab === "overview" ? (
          <OverviewPanel
            organization={organization}
            canVerify={!verified && canUpdateOrganization}
            onVerify={openVerification}
            onOpenTab={setTab}
          />
        ) : null}

        {activeTab === "members" ? (
          <MembersPanel
            organization={organization}
            members={members}
            currentUserId={user?.id ?? null}
            loading={membersQuery.isPending}
            error={membersQuery.error}
            onRetry={() => void membersQuery.refetch()}
          />
        ) : null}

        {activeTab === "venues" ? (
          <VenuesPanel
            organization={organization}
            venues={venues}
            loading={venuesQuery.isPending}
            error={venuesQuery.error}
            onRetry={() => void venuesQuery.refetch()}
          />
        ) : null}

        {activeTab === "bookings" ? (
          <BookingsPanel
            organization={organization}
            bookings={bookings}
            total={bookingsTotal}
            limit={bookingsLimit}
            offset={bookingsOffset}
            filters={bookingParams}
            onParamsChange={changeBookingParams}
            loading={bookingsQuery.isPending}
            fetching={bookingsQuery.isFetching}
            error={bookingsQuery.error}
            onRetry={() => void bookingsQuery.refetch()}
          />
        ) : null}

        {activeTab === "financial" ? <FinancialPanel organization={organization} /> : null}

        {activeTab === "audit" && showAudit ? (
          <AuditPanel organizationId={organization.id} />
        ) : null}
      </div>

      <Modal
        open={verifyOpen}
        title="Verificar CNPJ"
        description="Confirme o CNPJ ativo e o CPF de um responsável no QSA. O CPF é enviado apenas nesta etapa e não fica visível no painel."
        onClose={closeVerification}
        footer={
          <>
            <button
              type="button"
              className="button button--ghost"
              onClick={closeVerification}
              disabled={verifyMutation.isPending}
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="organization-verification-form"
              className="button button--primary"
              disabled={verifyMutation.isPending}
              aria-busy={verifyMutation.isPending || undefined}
            >
              {verifyMutation.isPending ? "Verificando..." : "Verificar CNPJ"}
            </button>
          </>
        }
      >
        <form
          id="organization-verification-form"
          className="form"
          onSubmit={submitVerification}
          noValidate
        >
          {verifyMutation.error ? (
            <ErrorNotice
              message={formatError(verifyMutation.error)}
              requestId={requestIdOf(verifyMutation.error)}
            />
          ) : null}
          <TextField
            id="org-verify-cnpj"
            label="CNPJ"
            value={verifyDraft.cnpj}
            onChange={(event) => {
              setVerifyDraft((current) => ({
                ...current,
                cnpj: formatCnpj(event.target.value),
              }));
              if (verifyErrors.cnpj) setVerifyErrors((current) => ({ ...current, cnpj: "" }));
            }}
            error={verifyErrors.cnpj}
            hint="O CNPJ aprovado não pode ser trocado depois."
            maxLength={18}
            inputMode="numeric"
            autoComplete="off"
            required
            data-autofocus
          />
          <TextField
            id="org-verify-cpf"
            label="CPF do responsável"
            value={verifyDraft.cpf}
            onChange={(event) => {
              setVerifyDraft((current) => ({
                ...current,
                cpf: formatCpf(event.target.value),
              }));
              if (verifyErrors.cpf) setVerifyErrors((current) => ({ ...current, cpf: "" }));
            }}
            error={verifyErrors.cpf}
            hint="Precisa constar no QSA do CNPJ. Não reexibimos este valor."
            maxLength={14}
            inputMode="numeric"
            autoComplete="off"
            required
          />
        </form>
      </Modal>
    </>
  );
}
