import { useQuery } from "@tanstack/react-query";
import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { EmptyState, InfoNotice, SkeletonList } from "../../components/Feedback";
import { DataFreshness } from "../../components/ui/DataFreshness";
import { SectionHeading } from "../../components/ui/PageHeader";
import { api } from "../../lib/api";
import {
  bookingStatusLabel,
  cnpjStatusLabel,
  formatDate,
  formatMoney,
  organizationStatusLabel,
  verificationStatusLabel,
} from "../../lib/format";
import { oldestUpdateAt, queryKeys } from "../../lib/query";
import { useCompactLayout } from "../../lib/useCompactLayout";
import { nextReleaseLabel, useNextRelease } from "../../lib/useNextRelease";
import { usePendingBookingRequests } from "../../lib/usePendingBookingRequests";
import { formatCnpj } from "../../lib/validation";
import type { Organization } from "../../types";
import { BookingWhen } from "./BookingWhen";

function startOfMonthIso(now: Date): string {
  return new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).toISOString();
}

function endOfMonthIso(now: Date): string {
  return new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999).toISOString();
}

function moneyOrDash(cents: number | undefined, loading: boolean, failed: boolean): string {
  if (failed) return "—";
  if (loading || cents === undefined) return "…";
  return formatMoney(cents);
}

type OverviewTab = "bookings" | "venues" | "financial";
type OverviewTabParams = Record<string, string>;

/**
 * KPI acionável da visão geral.
 *
 * O nome acessível é o rótulo + o número (o que é e quanto), e a definição do
 * indicador fica em `aria-describedby`. Isso evita que o leitor de tela anuncie
 * o texto de apoio e o chamado de ação como se fossem parte do indicador.
 */
function KpiCard({
  id,
  label,
  value,
  context,
  action,
  disabled,
  onOpen,
}: {
  id: string;
  label: string;
  value: ReactNode;
  context: string;
  action: string;
  disabled: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="kpi-card"
      onClick={onOpen}
      disabled={disabled}
      aria-labelledby={`${id}-label ${id}-value`}
      aria-describedby={`${id}-context`}
    >
      <span id={`${id}-label`} className="kpi-card__label">
        {label}
      </span>
      <strong id={`${id}-value`} className="kpi-card__value tabular-nums">
        {value}
      </strong>
      <span id={`${id}-context`} className="kpi-card__context">
        {context}
      </span>
      <span className="kpi-card__action">{action}</span>
    </button>
  );
}

export function OverviewPanel({
  organization,
  canVerify,
  onVerify,
  onOpenTab,
}: {
  organization: Organization;
  canVerify: boolean;
  onVerify: () => void;
  onOpenTab: (tab: OverviewTab, params?: OverviewTabParams) => void;
}) {
  const compact = useCompactLayout();
  const { windowStart, windowEnd, monthStart, monthEnd, monthLabel } = useMemo(() => {
    const current = new Date();
    return {
      windowStart: current.toISOString(),
      windowEnd: new Date(current.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      monthStart: startOfMonthIso(current),
      monthEnd: endOfMonthIso(current),
      monthLabel: new Intl.DateTimeFormat("pt-BR", { month: "long" }).format(current),
    };
  }, []);

  const pendingRequests = usePendingBookingRequests(organization.id);
  const upcomingQuery = useQuery({
    queryKey: [
      ...queryKeys.bookings(organization.id),
      { status: "CONFIRMED", from: windowStart, to: windowEnd, limit: 50 },
    ],
    queryFn: () =>
      api.listOrganizationBookings(organization.id, {
        status: "CONFIRMED",
        from: windowStart,
        to: windowEnd,
        limit: 50,
      }),
  });
  const commissionQuery = useQuery({
    queryKey: [...queryKeys.commission(organization.id, monthStart, monthEnd), 1],
    queryFn: () =>
      api.getFinancialCommission(organization.id, {
        from: monthStart,
        to: monthEnd,
        limit: 1,
        offset: 0,
      }),
  });
  const summaryQuery = useQuery({
    queryKey: queryKeys.financialSummary(organization.id),
    queryFn: () => api.getOrganizationFinancialSummary(organization.id),
  });
  const nextReleaseQuery = useNextRelease(organization.id);
  const venuesQuery = useQuery({
    queryKey: queryKeys.venues(organization.id),
    queryFn: async () => (await api.listVenues(organization.id)).venues,
    enabled: Boolean(organization),
  });

  const pendingTotal = pendingRequests.isError ? 0 : (pendingRequests.data?.total ?? 0);
  const upcoming = [...(upcomingQuery.data?.bookings ?? [])]
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
    .slice(0, 5);
  const summary = summaryQuery.data;
  const venues = venuesQuery.data ?? [];
  const verified = organization.verification_status === "verified";
  const payoutPending = organization.payout_ready === false;
  const cnpjPending = !verified;
  const failedReleaseCents = summary?.failed_cents ?? 0;
  const failedReleasePending = failedReleaseCents > 0;
  const pendingReleaseCents = summary?.pending_release_cents ?? 0;
  const nextRelease = nextReleaseQuery.data ?? null;
  const nextReleaseText = nextReleaseLabel(
    nextRelease,
    pendingReleaseCents,
    nextReleaseQuery.isError
      ? "error"
      : nextReleaseQuery.isPending || (summaryQuery.isPending && !nextRelease)
        ? "loading"
        : "ready",
  );
  const payoutContext =
    nextRelease || pendingReleaseCents > 0
      ? `${nextReleaseText}; contestações suspendem a liberação`
      : nextReleaseText;
  const attentionCount =
    (pendingTotal > 0 ? 1 : 0) +
    (failedReleasePending ? 1 : 0) +
    (payoutPending ? 1 : 0) +
    (cnpjPending ? 1 : 0);
  // O polling de solicitações tem atualização própria (30 s) e não alimenta o
  // frescor: o horário não deve mudar nem anunciar refetch a cada ciclo.
  // O bloco de KPIs agrega três consultas; o carimbo exibido é o mais antigo
  // delas, para nunca parecer mais novo do que um número visível. A data do
  // próximo repasse tem estado próprio (consultando/indisponível) e não apaga
  // o horário dos valores quando falha.
  const kpiUpdatedAt = oldestUpdateAt(
    upcomingQuery.dataUpdatedAt,
    commissionQuery.dataUpdatedAt,
    summaryQuery.dataUpdatedAt,
  );
  const kpiFetching =
    upcomingQuery.isFetching || commissionQuery.isFetching || summaryQuery.isFetching;

  function openCompliance() {
    const details = document.getElementById("organization-compliance");
    if (details instanceof HTMLDetailsElement) {
      details.open = true;
      details.scrollIntoView({ block: "start" });
    }
  }

  const kpiSection = (
    <div className="overview-kpis">
      <div className="kpi-grid">
        <KpiCard
          id="kpi-requests"
          label="Solicitações para responder"
          value={pendingRequests.isError ? "—" : pendingTotal}
          context="Reservas aguardando a sua resposta"
          action="Abrir reservas"
          disabled={pendingRequests.isPending}
          onOpen={() => onOpenTab("bookings", { status: "REQUESTED" })}
        />

        <KpiCard
          id="kpi-confirmed"
          label="Reservas confirmadas (7 dias)"
          value={upcomingQuery.error ? "—" : (upcomingQuery.data?.total ?? 0)}
          context="Compromissos já confirmados"
          action="Ver agenda"
          disabled={upcomingQuery.isPending}
          onOpen={() =>
            onOpenTab("bookings", {
              status: "CONFIRMED",
              from: windowStart,
              to: windowEnd,
            })
          }
        />

        <KpiCard
          id="kpi-revenue"
          label={`Valor do espaço confirmado em ${monthLabel}`}
          value={
            commissionQuery.error
              ? "—"
              : commissionQuery.isPending
                ? "…"
                : formatMoney(commissionQuery.data?.totals.venue_price_cents ?? 0)
          }
          context="Valor do espaço confirmado no mês"
          action="Abrir financeiro"
          disabled={commissionQuery.isPending}
          onOpen={() => onOpenTab("financial")}
        />

        <KpiCard
          id="kpi-payouts"
          label="Repasses a liberar"
          value={moneyOrDash(
            summary?.pending_release_cents,
            summaryQuery.isPending,
            !!summaryQuery.error,
          )}
          context={payoutContext}
          action="Ver datas de liberação"
          disabled={summaryQuery.isPending}
          onOpen={() =>
            onOpenTab("financial", { receivableStatus: "PENDING", receivableFocus: "1" })
          }
        />
      </div>
      <DataFreshness updatedAt={kpiUpdatedAt} fetching={kpiFetching} />
    </div>
  );

  const attentionSection = (
    <section className="card overview-attention">
      <SectionHeading
        title="Precisa da sua atenção"
        description={
          attentionCount > 0
            ? "Pendências que dependem de uma ação sua nesta organização."
            : "Nada pendente agora."
        }
      />
      {pendingRequests.isPending || summaryQuery.isPending ? (
        <SkeletonList rows={2} label="Verificando pendências..." />
      ) : attentionCount === 0 ? (
        <p className="overview-empty">
          <span className="material-symbols-outlined" aria-hidden="true">
            check_circle
          </span>
          Tudo em dia. Nenhuma solicitação, verificação ou repasse esperando você.
        </p>
      ) : (
        <ul className="attention-list">
          {pendingTotal > 0 ? (
            <li>
              <span className="attention-list__mark" aria-hidden="true">
                {pendingTotal}
              </span>
              <span>
                <strong>
                  {pendingTotal === 1
                    ? "1 solicitação aguardando resposta"
                    : `${pendingTotal} solicitações aguardando resposta`}
                </strong>
                <small>Responder a tempo mantém a agenda e os jogadores alinhados.</small>
              </span>
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={() => onOpenTab("bookings", { status: "REQUESTED" })}
              >
                Responder
              </button>
            </li>
          ) : null}
          {failedReleasePending ? (
            <li>
              <span className="attention-list__mark attention-list__mark--warn" aria-hidden="true">
                !
              </span>
              <span>
                <strong>{formatMoney(failedReleaseCents)} em repasse com falha</strong>
                <small>Exige conferência antes de uma nova tentativa de repasse.</small>
              </span>
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={() => onOpenTab("financial", { receivableStatus: "FAILED" })}
              >
                Conferir no financeiro
              </button>
            </li>
          ) : null}
          {payoutPending ? (
            <li>
              <span className="attention-list__mark attention-list__mark--warn" aria-hidden="true">
                !
              </span>
              <span>
                <strong>Destino de repasse não configurado</strong>
                <small>Sem o destino, os repasses da quadra não podem ser liberados.</small>
              </span>
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={() => onOpenTab("financial")}
              >
                Configurar
              </button>
            </li>
          ) : null}
          {cnpjPending ? (
            <li>
              <span className="attention-list__mark attention-list__mark--warn" aria-hidden="true">
                !
              </span>
              <span>
                <strong>
                  {organization.verification_status === "invalid"
                    ? "Verificação do CNPJ inválida"
                    : "CNPJ ainda não verificado"}
                </strong>
                <small>Estabelecimentos ficam fora da descoberta até a regularização.</small>
              </span>
              {canVerify ? (
                <button
                  type="button"
                  className="button button--small button--ghost"
                  onClick={onVerify}
                >
                  Verificar CNPJ
                </button>
              ) : (
                <button
                  type="button"
                  className="button button--small button--ghost"
                  onClick={openCompliance}
                >
                  Ver cadastro
                </button>
              )}
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );

  return (
    <div className="overview">
      {/* No celular a fila de atenção vem antes dos cartões de resumo: a
          pergunta do dia é "o que exige ação", não "quanto eu tenho". */}
      {compact ? attentionSection : kpiSection}
      {compact ? kpiSection : attentionSection}

      <section className="card">
        <SectionHeading
          title="Próximas reservas"
          description="Reservas confirmadas nos próximos sete dias."
          actions={
            <>
              <DataFreshness
                updatedAt={upcomingQuery.dataUpdatedAt}
                fetching={upcomingQuery.isFetching}
              />
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={() =>
                  onOpenTab("bookings", {
                    status: "CONFIRMED",
                    from: windowStart,
                    to: windowEnd,
                  })
                }
              >
                Ver todas
              </button>
            </>
          }
        />
        {upcomingQuery.isPending ? (
          <SkeletonList rows={2} label="Carregando próximas reservas..." />
        ) : upcomingQuery.error ? (
          <p className="hint">Não foi possível carregar as próximas reservas.</p>
        ) : upcoming.length === 0 ? (
          <EmptyState title="Sem reservas nos próximos 7 dias">
            As reservas confirmadas aparecem aqui com data, quadra e valor.
          </EmptyState>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table bookings-table bookings-table--compact">
              <caption className="sr-only">
                Próximas reservas confirmadas nos próximos sete dias
              </caption>
              <thead>
                <tr>
                  <th scope="col">Data e hora</th>
                  <th scope="col">Estabelecimento · Quadra</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="is-numeric">
                    Valor
                  </th>
                </tr>
              </thead>
              <tbody>
                {upcoming.map((booking) => (
                  <tr key={booking.id} className="bookings-table__row">
                    <td data-label="Data e hora" className="bookings-table__when tabular-nums">
                      <strong>
                        <BookingWhen
                          startsAt={booking.starts_at}
                          endsAt={booking.ends_at}
                          timeZone={booking.timezone}
                        />
                      </strong>
                    </td>
                    <td data-label="Estabelecimento · Quadra" className="bookings-table__place">
                      <strong>{booking.organization_venue_name ?? "Estabelecimento"}</strong>
                      <small className="muted">{booking.venue_space_name ?? "Quadra"}</small>
                    </td>
                    <td data-label="Status" className="bookings-table__status">
                      <span className="badge badge--success">
                        {bookingStatusLabel(booking.status)}
                      </span>
                    </td>
                    <td
                      data-label="Valor"
                      className="is-numeric tabular-nums bookings-table__value"
                    >
                      <strong>{formatMoney(booking.price_cents)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <SectionHeading
          title="Estabelecimentos"
          description="Espaços desta organização e a situação de publicação."
          actions={
            <>
              <DataFreshness
                updatedAt={venuesQuery.dataUpdatedAt}
                fetching={venuesQuery.isFetching}
              />
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={() => onOpenTab("venues")}
              >
                Gerenciar
              </button>
            </>
          }
        />
        {venuesQuery.isPending ? (
          <SkeletonList rows={2} label="Carregando estabelecimentos..." />
        ) : venuesQuery.error ? (
          <p className="hint">Não foi possível carregar os estabelecimentos.</p>
        ) : venues.length === 0 ? (
          <EmptyState title="Nenhum estabelecimento">
            Cadastre o primeiro espaço para começar a receber reservas.
          </EmptyState>
        ) : (
          <ul className="venue-list venue-list--compact">
            {venues.map((venue) => (
              <li key={venue.id} className="venue-row">
                <span className="venue-row__identity">
                  <strong>{venue.name}</strong>
                  <small>
                    {venue.city ?? "Cidade não informada"}
                    {venue.state ? ` / ${venue.state}` : ""}
                  </small>
                </span>
                <span
                  className={
                    venue.status === "active" ? "badge badge--success" : "badge badge--muted"
                  }
                >
                  {venue.status === "active" ? "Ativo" : "Inativo"}
                </span>
                <Link
                  className="button button--small button--ghost"
                  to={`/organizations/${organization.id}/venues/${venue.id}`}
                >
                  Abrir
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <SectionHeading
          title="Resumo financeiro da quadra"
          description="O que a quadra recebe pelas reservas confirmadas."
          actions={
            <>
              <DataFreshness
                updatedAt={summaryQuery.dataUpdatedAt}
                fetching={summaryQuery.isFetching}
              />
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={() => onOpenTab("financial")}
              >
                Abrir financeiro
              </button>
            </>
          }
        />
        {summaryQuery.error ? (
          <p className="hint">Não foi possível carregar o resumo financeiro.</p>
        ) : (
          <>
            <dl className="overview-finance">
              <div>
                <dt>Repassado</dt>
                <dd className="tabular-nums">
                  {moneyOrDash(summary?.released_cents, summaryQuery.isPending, false)}
                </dd>
              </div>
              <div>
                <dt>Em contestação</dt>
                <dd className="tabular-nums">
                  {moneyOrDash(summary?.disputed_cents, summaryQuery.isPending, false)}
                </dd>
              </div>
            </dl>
            <p className="hint">
              O saldo em contestação continua contado nos repasses a liberar até a decisão da equipe
              JOGA.
            </p>
            <p className="overview-links">
              <button
                type="button"
                className="button button--link"
                onClick={() => onOpenTab("financial", { disputeStatus: "OPEN" })}
              >
                Ver contestações
              </button>
            </p>
          </>
        )}
      </section>

      <details id="organization-compliance" className="card compliance" open={!verified}>
        <summary>
          <span>
            <strong>Cadastro e conformidade</strong>
            <small>
              {formatOrganizationVerification(organization)} ·{" "}
              {formatOrganizationCnpj(organization)}
            </small>
          </span>
          <span className="material-symbols-outlined" aria-hidden="true">
            expand_more
          </span>
        </summary>
        <div className="compliance__body">
          <SectionHeading
            title="Cadastro empresarial"
            description="O CNPJ é verificado na Receita Federal e reconferido periodicamente. Quadras só podem ser publicadas com o cadastro regular."
          />
          <dl className="admin-meta">
            <div>
              <dt>CNPJ</dt>
              <dd>{formatOrganizationCnpj(organization)}</dd>
            </div>
            <div>
              <dt>Situação na Receita</dt>
              <dd>{cnpjStatusLabel(organization.cnpj_status)}</dd>
            </div>
            <div>
              <dt>Verificação</dt>
              <dd>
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
              </dd>
            </div>
            <div>
              <dt>Verificado em</dt>
              <dd>
                {organization.cnpj_verified_at ? formatDate(organization.cnpj_verified_at) : "—"}
              </dd>
            </div>
            <div>
              <dt>Próxima conferência</dt>
              <dd>
                {organization.cnpj_next_check_at
                  ? formatDate(organization.cnpj_next_check_at)
                  : "—"}
              </dd>
            </div>
          </dl>
          {!verified ? (
            <InfoNotice>
              {organization.verification_status === "invalid"
                ? "A verificação do CNPJ não está válida. As quadras desta organização ficam fora da descoberta até a regularização."
                : "Esta organização ainda não teve o CNPJ verificado. Cadastrar quadras e publicar continuam bloqueados até a aprovação."}
            </InfoNotice>
          ) : null}
        </div>
      </details>
    </div>
  );
}

function formatOrganizationCnpj(organization: Organization): string {
  return organization.cnpj ? formatCnpj(organization.cnpj) : "CNPJ não informado";
}

function formatOrganizationVerification(organization: Organization): string {
  return `${verificationStatusLabel(organization.verification_status)} · ${organizationStatusLabel(
    organization.status,
  )}`;
}
