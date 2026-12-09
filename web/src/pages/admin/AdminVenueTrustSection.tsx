import { useRef } from "react";

import { ErrorNotice, InfoNotice, SkeletonList } from "../../components/Feedback";
import { DataFreshness } from "../../components/ui/DataFreshness";
import { SelectField } from "../../components/ui/Field";
import { RefreshIcon } from "../../components/ui/Icons";
import { SectionHeading } from "../../components/ui/PageHeader";
import { Pagination } from "../../components/ui/Pagination";
import { adminErrorMessage, isForbidden } from "../../lib/admin";
import { formatDate, requestIdOf, shortId } from "../../lib/format";
import {
  VENUE_TRUST_PAGE_SIZE,
  formatTrustDelta,
  formatTrustMultiplier,
  formatTrustScore,
  isVenueTrustNotFound,
  trustEventLabel,
  trustStatusDescription,
  trustStatusLabel,
  trustStatusTone,
} from "../../lib/venue-trust";
import type { AdminPublicVenueSpace, AdminVenueTrust } from "../../types";
import { AdminForbiddenState } from "./AdminShared";

function deltaClass(delta: number): string {
  if (delta < 0) return "trust-delta trust-delta--negative";
  if (delta > 0) return "trust-delta trust-delta--positive";
  return "trust-delta";
}

function TrustError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (isForbidden(error)) return <AdminForbiddenState />;
  return (
    <ErrorNotice
      message={
        isVenueTrustNotFound(error)
          ? "Espaço não encontrado no índice de confiabilidade. Ele pode ter sido removido ou ainda não possuir histórico."
          : adminErrorMessage(error)
      }
      requestId={requestIdOf(error)}
      onRetry={onRetry}
    />
  );
}

export function AdminVenueTrustSection({
  spaces,
  selectedSpaceId,
  onSelectSpace,
  data,
  error,
  loading,
  fetching,
  updatedAt,
  onRetry,
  page,
  onPageChange,
}: {
  spaces: AdminPublicVenueSpace[];
  selectedSpaceId: string | null;
  onSelectSpace: (spaceId: string) => void;
  data: AdminVenueTrust | null;
  error: unknown;
  loading: boolean;
  fetching: boolean;
  updatedAt: number;
  onRetry: () => void;
  page: number;
  onPageChange: (offset: number) => void;
}) {
  const historyHeadingRef = useRef<HTMLHeadingElement>(null);
  const selectedSpace = spaces.find((space) => space.id === selectedSpaceId) ?? null;
  const pageSize =
    data && Number.isFinite(data.page_size) && data.page_size > 0
      ? data.page_size
      : VENUE_TRUST_PAGE_SIZE;
  const offset = data ? Math.max(0, (page - 1) * pageSize) : 0;
  const hasEvents = Boolean(data && data.events.length > 0);

  return (
    <section className="card admin-venue-trust">
      <SectionHeading
        title="Confiabilidade da quadra"
        description="Índice interno da plataforma para acompanhar o histórico comercial da quadra. O score e os eventos não aparecem no catálogo público nem para o fornecedor."
        actions={
          <div className="trust-actions">
            <DataFreshness updatedAt={updatedAt} fetching={fetching} />
            <button
              type="button"
              className="button button--small"
              onClick={onRetry}
              disabled={fetching || !selectedSpaceId}
              aria-busy={fetching || undefined}
              aria-label={`Atualizar confiabilidade de ${selectedSpace?.name ?? "espaço"}`}
            >
              <RefreshIcon size={16} />
              Atualizar
            </button>
          </div>
        }
      />

      <InfoNotice>
        <p>
          <strong>Indicador interno.</strong> Use este score para moderação e acompanhamento da
          plataforma. Ele não é exibido ao jogador nem substitui uma decisão humana sobre a quadra.
        </p>
      </InfoNotice>

      {spaces.length > 0 ? (
        <SelectField
          id="admin-trust-space"
          label="Espaço"
          value={selectedSpaceId ?? ""}
          onChange={(event) => onSelectSpace(event.target.value)}
          hint="O índice é calculado por espaço da quadra."
        >
          {spaces.map((space) => (
            <option key={space.id} value={space.id}>
              {space.name}
            </option>
          ))}
        </SelectField>
      ) : (
        <p className="muted">Crie um espaço para acompanhar o índice de confiabilidade.</p>
      )}

      {error ? <TrustError error={error} onRetry={onRetry} /> : null}

      {data ? (
        <>
          <div className="trust-summary">
            <div
              className="trust-score"
              role="group"
              aria-label={`Score interno ${formatTrustScore(data.score)} de 100`}
            >
              <p className="trust-score__label">Score interno</p>
              <p className="trust-score__value">
                <strong>{formatTrustScore(data.score)}</strong>
                <span>/100</span>
              </p>
              <span className={`badge badge--${trustStatusTone(data.status)}`}>
                {trustStatusLabel(data.status)}
              </span>
            </div>

            <dl className="admin-meta trust-meta" aria-label="Resumo do índice de confiabilidade">
              <div>
                <dt>Status</dt>
                <dd>{trustStatusLabel(data.status)}</dd>
              </div>
              <div>
                <dt>Eventos qualificados</dt>
                <dd>{data.qualifying_events}</dd>
              </div>
              <div>
                <dt>Eventos no histórico</dt>
                <dd>{data.total_events}</dd>
              </div>
              <div>
                <dt>Versão do algoritmo</dt>
                <dd>
                  <code>{data.algorithm_version}</code>
                </dd>
              </div>
              <div>
                <dt>Calculado em</dt>
                <dd>
                  <time dateTime={data.computed_at}>{formatDate(data.computed_at)}</time>
                </dd>
              </div>
            </dl>
          </div>

          <p className="trust-status-note">{trustStatusDescription(data.status)}</p>

          <div className="trust-history">
            <h3 className="trust-history__title" ref={historyHeadingRef} tabIndex={-1}>
              Histórico de eventos
            </h3>
            <p className="hint">
              {data.total_events === 0
                ? "Nenhum evento registrado para este espaço."
                : `${data.total_events} ${
                    data.total_events === 1 ? "evento registrado" : "eventos registrados"
                  } no histórico.`}
            </p>

            {!hasEvents ? (
              <p className="muted">
                {data.total_events === 0
                  ? "O score parte da base e ainda não há fatos para detalhar."
                  : "Nenhum evento nesta página. Volte para a página anterior."}
              </p>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table admin-table--trust">
                  <caption className="sr-only">
                    Histórico de eventos do índice de confiabilidade da quadra
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Evento</th>
                      <th scope="col" className="trust-table__numeric">
                        Delta base
                      </th>
                      <th scope="col" className="trust-table__numeric">
                        Multiplicador
                      </th>
                      <th scope="col" className="trust-table__numeric">
                        Delta efetivo
                      </th>
                      <th scope="col">Ocorrido em</th>
                      <th scope="col">Reserva / ref</th>
                      <th scope="col">Revertido</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.events.map((event) => (
                      <tr key={event.id}>
                        <th scope="row" data-label="Evento" className="trust-event__cell">
                          <span className="trust-event__label">{trustEventLabel(event)}</span>
                          <small className="trust-event__type">
                            {event.event_type} · {event.source}
                          </small>
                        </th>
                        <td
                          data-label="Delta base"
                          className={`trust-table__numeric ${deltaClass(event.base_delta)}`}
                        >
                          {formatTrustDelta(event.base_delta)}
                        </td>
                        <td data-label="Multiplicador" className="trust-table__numeric">
                          {formatTrustMultiplier(event.multiplier)}
                        </td>
                        <td
                          data-label="Delta efetivo"
                          className={`trust-table__numeric ${deltaClass(event.effective_delta)}`}
                        >
                          {formatTrustDelta(event.effective_delta)}
                        </td>
                        <td data-label="Ocorrido em">
                          <time dateTime={event.occurred_at}>{formatDate(event.occurred_at)}</time>
                        </td>
                        <td data-label="Reserva / ref">
                          <span className="trust-event__ref">
                            <span>
                              {event.booking_id
                                ? `Reserva ${shortId(event.booking_id)}`
                                : "Sem reserva"}
                            </span>
                            <code>{event.ref}</code>
                          </span>
                        </td>
                        <td data-label="Revertido">
                          {event.reversed_at ? (
                            <span className="trust-event__reversed">
                              <span className="badge badge--warning">Revertido</span>
                              <small>{formatDate(event.reversed_at)}</small>
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.total_events > 0 ? (
              <Pagination
                total={data.total_events}
                limit={pageSize}
                offset={offset}
                onChange={onPageChange}
                disabled={fetching}
                focusTargetRef={historyHeadingRef}
              />
            ) : null}
          </div>
        </>
      ) : loading ? (
        <SkeletonList rows={4} label="Carregando confiabilidade da quadra..." />
      ) : !error ? (
        <InfoNotice>
          <p>Nenhum dado de confiabilidade foi devolvido para este espaço.</p>
        </InfoNotice>
      ) : null}
    </section>
  );
}
