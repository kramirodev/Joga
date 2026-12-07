import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link } from "react-router-dom";

import { EmptyState, InfoNotice, SkeletonList } from "../../components/Feedback";
import { SectionHeading } from "../../components/ui/PageHeader";
import { api } from "../../lib/api";
import {
  bookingStatusLabel,
  cnpjStatusLabel,
  formatDate,
  formatDateRange,
  formatMoney,
  organizationStatusLabel,
  verificationStatusLabel,
} from "../../lib/format";
import { queryKeys } from "../../lib/query";
import { formatCnpj } from "../../lib/validation";
import type { Organization } from "../../types";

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

export function OverviewPanel({
  organization,
  canVerify,
  onVerify,
  onOpenTab,
}: {
  organization: Organization;
  canVerify: boolean;
  onVerify: () => void;
  onOpenTab: (tab: OverviewTab) => void;
}) {
  const { windowStart, windowEnd, monthStart, monthEnd } = useMemo(() => {
    const current = new Date();
    return {
      windowStart: current.toISOString(),
      windowEnd: new Date(current.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      monthStart: startOfMonthIso(current),
      monthEnd: endOfMonthIso(current),
    };
  }, []);

  const requestedQuery = useQuery({
    queryKey: [...queryKeys.bookings(organization.id), { status: "REQUESTED", limit: 3 }],
    queryFn: () => api.listOrganizationBookings(organization.id, { status: "REQUESTED", limit: 3 }),
  });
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
  const venuesQuery = useQuery({
    queryKey: queryKeys.venues(organization.id),
    queryFn: async () => (await api.listVenues(organization.id)).venues,
    enabled: Boolean(organization),
  });

  const requestedTotal = requestedQuery.data?.total ?? 0;
  const requestedItems = requestedQuery.data?.bookings ?? [];
  const upcoming = [...(upcomingQuery.data?.bookings ?? [])]
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
    .slice(0, 5);
  const summary = summaryQuery.data;
  const venues = venuesQuery.data ?? [];
  const verified = organization.verification_status === "verified";
  const payoutPending = organization.payout_ready === false;
  const cnpjPending = !verified;
  const attentionCount =
    (requestedItems.length > 0 ? 1 : 0) + (payoutPending ? 1 : 0) + (cnpjPending ? 1 : 0);

  function openCompliance() {
    const details = document.getElementById("organization-compliance");
    if (details instanceof HTMLDetailsElement) {
      details.open = true;
      details.scrollIntoView({ block: "start" });
    }
  }

  return (
    <div className="overview">
      <div className="kpi-grid">
        <button
          type="button"
          className="kpi-card"
          onClick={() => onOpenTab("bookings")}
          disabled={requestedQuery.isPending}
        >
          <span className="kpi-card__label">Solicitações para responder</span>
          <strong className="kpi-card__value tabular-nums">
            {requestedQuery.error ? "—" : requestedTotal}
          </strong>
          <span className="kpi-card__context">Reservas aguardando a sua resposta</span>
          <span className="kpi-card__action">Abrir reservas</span>
        </button>

        <button
          type="button"
          className="kpi-card"
          onClick={() => onOpenTab("bookings")}
          disabled={upcomingQuery.isPending}
        >
          <span className="kpi-card__label">Reservas confirmadas (7 dias)</span>
          <strong className="kpi-card__value tabular-nums">
            {upcomingQuery.error ? "—" : (upcomingQuery.data?.total ?? 0)}
          </strong>
          <span className="kpi-card__context">Compromissos já confirmados</span>
          <span className="kpi-card__action">Ver agenda</span>
        </button>

        <button
          type="button"
          className="kpi-card"
          onClick={() => onOpenTab("financial")}
          disabled={commissionQuery.isPending}
        >
          <span className="kpi-card__label">Sua receita no mês</span>
          <strong className="kpi-card__value tabular-nums">
            {commissionQuery.error
              ? "—"
              : commissionQuery.isPending
                ? "…"
                : formatMoney(commissionQuery.data?.totals.venue_price_cents ?? 0)}
          </strong>
          <span className="kpi-card__context">Valor do espaço confirmado no mês</span>
          <span className="kpi-card__action">Abrir financeiro</span>
        </button>

        <button
          type="button"
          className="kpi-card"
          onClick={() => onOpenTab("financial")}
          disabled={summaryQuery.isPending}
        >
          <span className="kpi-card__label">Repasses pendentes</span>
          <strong className="kpi-card__value tabular-nums">
            {moneyOrDash(
              summary?.pending_release_cents,
              summaryQuery.isPending,
              !!summaryQuery.error,
            )}
          </strong>
          <span className="kpi-card__context">Liberados após a conclusão da reserva</span>
          <span className="kpi-card__action">Abrir financeiro</span>
        </button>
      </div>

      <section className="card">
        <SectionHeading
          title="Precisa da sua atenção"
          description={
            attentionCount > 0
              ? "Pendências que dependem de uma ação sua nesta organização."
              : "Nada pendente agora."
          }
        />
        {requestedQuery.isPending && summaryQuery.isPending ? (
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
            {requestedItems.map((booking) => (
              <li key={booking.id}>
                <span className="attention-list__mark" aria-hidden="true">
                  !
                </span>
                <span>
                  <strong>Solicitação de reserva aguardando resposta</strong>
                  <small>
                    {formatDateRange(booking.starts_at, booking.ends_at, booking.timezone)} ·{" "}
                    {booking.organization_venue_name ?? "Estabelecimento"} ·{" "}
                    {booking.venue_space_name ?? "Quadra"}
                  </small>
                </span>
                <button
                  type="button"
                  className="button button--small button--ghost"
                  onClick={() => onOpenTab("bookings")}
                >
                  Responder
                </button>
              </li>
            ))}
            {requestedTotal > requestedItems.length ? (
              <li>
                <span className="attention-list__mark" aria-hidden="true">
                  +{requestedTotal - requestedItems.length}
                </span>
                <span>
                  <strong>
                    {requestedTotal - requestedItems.length === 1
                      ? "1 outra solicitação aguardando resposta"
                      : `${requestedTotal - requestedItems.length} outras solicitações aguardando resposta`}
                  </strong>
                  <small>Abra as reservas para responder todas.</small>
                </span>
                <button
                  type="button"
                  className="button button--small button--ghost"
                  onClick={() => onOpenTab("bookings")}
                >
                  Ver todas
                </button>
              </li>
            ) : null}
            {payoutPending ? (
              <li>
                <span
                  className="attention-list__mark attention-list__mark--warn"
                  aria-hidden="true"
                >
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
                <span
                  className="attention-list__mark attention-list__mark--warn"
                  aria-hidden="true"
                >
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

      <section className="card">
        <SectionHeading
          title="Próximas reservas"
          description="Reservas confirmadas nos próximos sete dias."
          actions={
            <button
              type="button"
              className="button button--small button--ghost"
              onClick={() => onOpenTab("bookings")}
            >
              Ver todas
            </button>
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
            <table className="data-table">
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
                  <tr key={booking.id}>
                    <td className="tabular-nums">
                      {formatDateRange(booking.starts_at, booking.ends_at, booking.timezone)}
                    </td>
                    <td>
                      {booking.organization_venue_name ?? "Estabelecimento"} ·{" "}
                      {booking.venue_space_name ?? "Quadra"}
                    </td>
                    <td>
                      <span className="badge badge--success">
                        {bookingStatusLabel(booking.status)}
                      </span>
                    </td>
                    <td className="is-numeric tabular-nums">{formatMoney(booking.price_cents)}</td>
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
            <button
              type="button"
              className="button button--small button--ghost"
              onClick={() => onOpenTab("venues")}
            >
              Gerenciar
            </button>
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
          description="O que a quadra recebe. A taxa de intermediação do JOGA é cobrada do jogador."
          actions={
            <button
              type="button"
              className="button button--small button--ghost"
              onClick={() => onOpenTab("financial")}
            >
              Abrir financeiro
            </button>
          }
        />
        {summaryQuery.error ? (
          <p className="hint">Não foi possível carregar o resumo financeiro.</p>
        ) : (
          <dl className="overview-finance">
            <div>
              <dt>A receber</dt>
              <dd className="tabular-nums">
                {moneyOrDash(summary?.pending_release_cents, summaryQuery.isPending, false)}
              </dd>
            </div>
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
