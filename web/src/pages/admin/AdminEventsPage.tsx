import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { EmptyState, ErrorNotice, SkeletonList } from "../../components/Feedback";
import { DataFreshness } from "../../components/ui/DataFreshness";
import { SelectField, TextField } from "../../components/ui/Field";
import { ClockIcon, RefreshIcon, SearchIcon } from "../../components/ui/Icons";
import { PageHeader, SectionHeading } from "../../components/ui/PageHeader";
import { isForbidden } from "../../lib/admin";
import { api } from "../../lib/api";
import {
  EMPTY_EVENT_FILTERS,
  EVENT_SOURCE_OPTIONS,
  eventEntityIdError,
  eventErrorMessage,
  eventFilterKey,
  eventPeriodError,
  eventSourceLabel,
  eventTypeGroups,
  eventTypeLabel,
  propertyKeyLabel,
  propertyValueLabel,
  readEventFilters,
  toEventApiFilters,
  writeEventFilters,
  type EventFilterDraft,
} from "../../lib/events";
import { formatDate, requestIdOf, shortId } from "../../lib/format";
import { isoToLocalInput, localInputToIso } from "../../lib/observability";
import { queryKeys } from "../../lib/query";
import { useDocumentTitle } from "../../lib/useDocumentTitle";
import type { ActivityEvent, ActivityEventListResponse } from "../../types";
import { AdminForbiddenState } from "./AdminShared";

const PAGE_SIZE = 50;

function EventItem({ event }: { event: ActivityEvent }) {
  const properties = Object.entries(event.properties ?? {});
  const time = formatDate(event.occurred_at);

  return (
    <li className="admin-events__item">
      <div className="admin-events__row">
        <time className="admin-events__time" dateTime={event.occurred_at}>
          {time}
        </time>
        <div className="admin-events__main">
          <p className="admin-events__summary">{event.summary}</p>
          <p className="admin-events__tags">
            <span className="badge badge--muted">{eventSourceLabel(event.source)}</span>
            <span className="admin-events__type">{eventTypeLabel(event.type)}</span>
          </p>
        </div>
      </div>

      <div className="admin-events__details">
        <p className="admin-events__label" id={`event-entities-${event.id}`}>
          Referências
        </p>
        {event.entity_ids.length > 0 ? (
          <ul className="admin-events__entities" aria-labelledby={`event-entities-${event.id}`}>
            {event.entity_ids.map((entityId) => (
              <li key={entityId}>
                <code title={entityId}>{shortId(entityId)}</code>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Sem referência de recurso.</p>
        )}

        {properties.length > 0 ? (
          <details className="admin-events__properties">
            <summary>Detalhes do evento</summary>
            <dl>
              {properties.map(([key, value]) => (
                <div key={key}>
                  <dt>{propertyKeyLabel(key)}</dt>
                  <dd>{propertyValueLabel(value)}</dd>
                </div>
              ))}
            </dl>
          </details>
        ) : (
          <p className="muted admin-events__no-properties">Sem detalhes adicionais.</p>
        )}
      </div>
    </li>
  );
}

/**
 * Central de eventos (`GET /admin/events`).
 *
 * Eventos de negócio de partidas, reservas, filas, lobbies e disputas. A rota
 * usa o guard de plataforma (`AdminRoute` + `require_platform_admin` no
 * servidor). Os filtros ficam na URL; o cursor opaco fica na tela porque nao e
 * reproduzivel entre consultas.
 */
export function AdminEventsPage() {
  useDocumentTitle("Central de eventos");

  const [searchParams, setSearchParams] = useSearchParams();
  const applied = readEventFilters(searchParams);
  const filterSignature = searchParams.toString();

  const [draft, setDraft] = useState<EventFilterDraft>(applied);
  const [draftSignature, setDraftSignature] = useState(filterSignature);
  if (draftSignature !== filterSignature) {
    setDraftSignature(filterSignature);
    setDraft(readEventFilters(searchParams));
  }

  const [cursors, setCursors] = useState<Array<string | undefined>>([undefined]);
  const [pageIndex, setPageIndex] = useState(0);
  const [paginationSignature, setPaginationSignature] = useState(filterSignature);
  if (paginationSignature !== filterSignature) {
    setPaginationSignature(filterSignature);
    setCursors([undefined]);
    setPageIndex(0);
  }

  const apiFilters = toEventApiFilters(applied);
  const filterKey = eventFilterKey(apiFilters);
  const cursor = cursors[pageIndex] ?? "";
  const activeFilterCount = Object.values(apiFilters).filter(
    (value) => value !== undefined && value !== "",
  ).length;
  const periodError = eventPeriodError(draft);
  const entityError = eventEntityIdError(draft.entityId);

  const eventsQuery = useQuery({
    queryKey: queryKeys.adminEvents(filterKey, cursor),
    queryFn: () =>
      api.listAdminEvents({ ...apiFilters, cursor: cursor || undefined, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });

  // A resposta da última página carregada com sucesso fica no cache. Quando a
  // tentativa seguinte falha (por exemplo, ao avançar de página), a lista
  // anterior continua visível em vez de sumir; trocar o filtro volta à
  // primeira página, então não há cache anterior para reter.
  const queryClient = useQueryClient();
  const previousCursor = pageIndex > 0 ? (cursors[pageIndex - 1] ?? "") : null;
  const previousPage =
    previousCursor === null
      ? undefined
      : queryClient.getQueryData<ActivityEventListResponse>(
          queryKeys.adminEvents(filterKey, previousCursor),
        );
  const data = eventsQuery.data ?? previousPage;
  const events = data?.events ?? [];
  const nextCursor = eventsQuery.data?.next_cursor ?? null;
  const resultsRef = useRef<HTMLDivElement | null>(null);

  function focusResults() {
    const target = resultsRef.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "start", behavior: "instant" });
  }

  function applyFilters() {
    if (periodError || entityError) return;
    setSearchParams(writeEventFilters(draft));
  }

  function clearFilters() {
    setDraft(EMPTY_EVENT_FILTERS);
    setSearchParams(new URLSearchParams());
  }

  function updateSource(source: string) {
    setDraft((current) => {
      if (!source || !current.type) return { ...current, source };
      const belongs = eventTypeGroups(source).some((group) =>
        group.options.some((option) => option.value === current.type),
      );
      return { ...current, source, type: belongs ? current.type : "" };
    });
  }

  function goNextPage() {
    if (!nextCursor) return;
    setCursors((current) => [...current.slice(0, pageIndex + 1), nextCursor]);
    setPageIndex(pageIndex + 1);
    focusResults();
  }

  function goPreviousPage() {
    if (pageIndex === 0) return;
    setPageIndex(pageIndex - 1);
    focusResults();
  }

  const typeGroups = eventTypeGroups(draft.source);
  const isFetching = eventsQuery.isFetching;
  const isPaging = isFetching && pageIndex > 0;
  const errorNotice = eventsQuery.error ? (
    isForbidden(eventsQuery.error) ? (
      <AdminForbiddenState />
    ) : (
      <ErrorNotice
        message={eventErrorMessage(eventsQuery.error)}
        requestId={requestIdOf(eventsQuery.error)}
        onRetry={() => void eventsQuery.refetch()}
      />
    )
  ) : null;

  const statusMessage = isFetching
    ? "Atualizando eventos…"
    : eventsQuery.error
      ? "Não foi possível atualizar os eventos."
      : events.length > 0
        ? `${events.length} ${events.length === 1 ? "evento exibido" : "eventos exibidos"}.`
        : "";

  return (
    <>
      <PageHeader
        className="admin-events__header"
        eyebrow="JOGA y ADMINISTRAÇÃO"
        title="Central de eventos"
        description="Cronologia dos eventos de negócio da plataforma: partidas, reservas, filas, lobbies, presença, disputas e resultados. A leitura não inclui dados pessoais e vai do mais recente para o mais antigo."
        actions={
          <>
            <DataFreshness updatedAt={eventsQuery.dataUpdatedAt} fetching={isFetching} />
            <button
              type="button"
              className="button button--small"
              onClick={() => void eventsQuery.refetch()}
              disabled={isFetching}
              aria-busy={isFetching || undefined}
            >
              <RefreshIcon size={16} />
              Atualizar
            </button>
          </>
        }
      />

      <section className="card admin-events">
        <SectionHeading
          title="Filtros"
          description="Combine fonte, tipo, período e recurso. Os filtros ficam na URL para repetir a mesma leitura."
        />

        <form
          className="admin-events__filters"
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters();
          }}
          noValidate
        >
          <SelectField
            id="events-filter-source"
            label="Fonte"
            value={draft.source}
            onChange={(event) => updateSource(event.target.value)}
          >
            <option value="">Todas as fontes</option>
            {EVENT_SOURCE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>

          <SelectField
            id="events-filter-type"
            label="Tipo de evento"
            value={draft.type}
            onChange={(event) => setDraft((current) => ({ ...current, type: event.target.value }))}
          >
            <option value="">Todos os tipos</option>
            {typeGroups.map((group) => (
              <optgroup key={group.source} label={group.label}>
                {group.options.map((option) => (
                  <option key={`${group.source}-${option.value}`} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </SelectField>

          <TextField
            id="events-filter-from"
            label="De"
            type="datetime-local"
            value={isoToLocalInput(draft.from)}
            onChange={(event) =>
              setDraft((current) => ({ ...current, from: localInputToIso(event.target.value) }))
            }
          />
          <TextField
            id="events-filter-to"
            label="Até"
            type="datetime-local"
            value={isoToLocalInput(draft.to)}
            error={periodError}
            onChange={(event) =>
              setDraft((current) => ({ ...current, to: localInputToIso(event.target.value) }))
            }
          />
          <TextField
            id="events-filter-entity"
            label="Recurso relacionado"
            value={draft.entityId}
            placeholder="UUID do recurso"
            hint="Opcional; aceita apenas UUID."
            error={entityError}
            maxLength={36}
            onChange={(event) =>
              setDraft((current) => ({ ...current, entityId: event.target.value }))
            }
          />

          <div className="admin-events__actions">
            <button
              type="submit"
              className="button button--small"
              disabled={isFetching || Boolean(periodError) || Boolean(entityError)}
            >
              <SearchIcon size={15} />
              Buscar
            </button>
            <button
              type="button"
              className="button button--small button--ghost"
              onClick={clearFilters}
              disabled={activeFilterCount === 0 && !hasDraftFilter(draft)}
            >
              Limpar filtros
            </button>
          </div>
        </form>
      </section>

      <section className="card admin-events">
        <SectionHeading
          title="Eventos"
          description="Cada linha traz o horário local, o resumo em português, a fonte e as referências do recurso."
          actions={
            <span className="hint">
              {events.length > 0
                ? `${events.length} ${events.length === 1 ? "evento" : "eventos"} nesta página`
                : null}
            </span>
          }
        />

        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {statusMessage}
        </p>

        {isForbidden(eventsQuery.error) && events.length === 0 ? (
          <AdminForbiddenState />
        ) : eventsQuery.isPending ? (
          <SkeletonList rows={5} label="Carregando eventos..." />
        ) : events.length === 0 ? (
          eventsQuery.error ? (
            errorNotice
          ) : (
            <EmptyState title="Nenhum evento neste filtro" icon={<ClockIcon size={28} />}>
              {activeFilterCount > 0
                ? "Ajuste a fonte, o tipo ou o período para consultar outros eventos."
                : "Ainda não há eventos de negócio registrados no período consultado."}
            </EmptyState>
          )
        ) : (
          <div
            className="admin-events__results"
            ref={resultsRef}
            tabIndex={-1}
            role="region"
            aria-label="Eventos encontrados"
            aria-busy={isPaging || undefined}
          >
            {errorNotice ? (
              <div className="admin-events__stale">
                {errorNotice}
                <p className="hint">A lista abaixo é a última carregada com sucesso.</p>
              </div>
            ) : null}

            <ol className="admin-events__list">
              {events.map((event) => (
                <EventItem key={event.id} event={event} />
              ))}
            </ol>

            <nav className="admin-events__pager" aria-label="Paginação dos eventos">
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={goPreviousPage}
                disabled={isFetching || pageIndex === 0}
              >
                Anterior
              </button>
              <span className="admin-events__page" role="status" aria-live="polite">
                Página {pageIndex + 1}
                {nextCursor ? null : " · fim da lista"}
              </span>
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={goNextPage}
                disabled={isFetching || !nextCursor}
              >
                Próxima
              </button>
            </nav>
          </div>
        )}
      </section>
    </>
  );
}

function hasDraftFilter(draft: EventFilterDraft): boolean {
  return Boolean(draft.source || draft.type || draft.from || draft.to || draft.entityId);
}
