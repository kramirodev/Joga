import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { EmptyState, ErrorNotice, InfoNotice, SkeletonList } from "../../components/Feedback";
import { DataFreshness } from "../../components/ui/DataFreshness";
import { SelectField, TextField } from "../../components/ui/Field";
import { RefreshIcon, SearchIcon, WalletIcon } from "../../components/ui/Icons";
import { PageHeader, SectionHeading } from "../../components/ui/PageHeader";
import { Pagination } from "../../components/ui/Pagination";
import { adminErrorMessage, isForbidden } from "../../lib/admin";
import { api } from "../../lib/api";
import {
  FINANCE_EVENT_TYPES,
  financeAmountLabel,
  financeEventLabel,
  financeFilterKey,
  financeSourceLabel,
} from "../../lib/finance";
import { formatDate, requestIdOf, shortId } from "../../lib/format";
import { isoToLocalInput, localInputToIso } from "../../lib/observability";
import { queryKeys } from "../../lib/query";
import { useDocumentTitle } from "../../lib/useDocumentTitle";
import type { FinanceEvent, FinanceEventFilters, FinanceExportFile } from "../../types";
import { AdminForbiddenState } from "./AdminShared";

const PAGE_SIZE = 50;

interface FilterDraft {
  from: string;
  to: string;
  eventType: string;
}

const EMPTY_DRAFT: FilterDraft = { from: "", to: "", eventType: "" };

function saveFile(file: FinanceExportFile) {
  const url = URL.createObjectURL(file.blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function FinanceTable({ events }: { events: FinanceEvent[] }) {
  return (
    <div className="admin-table-wrap">
      <table className="admin-table finance-table">
        <caption className="sr-only">
          Eventos do extrato financeiro, do mais recente para o mais antigo
        </caption>
        <thead>
          <tr>
            <th scope="col">Evento</th>
            <th scope="col">Quando</th>
            <th scope="col">Referência</th>
            <th scope="col" className="finance-table__amount">
              Valor
            </th>
            <th scope="col">Moeda</th>
            <th scope="col">Origem</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr key={event.id}>
              <th scope="row" data-label="Evento">
                <span className="admin-table__cell">
                  <strong>{financeEventLabel(event.event_type)}</strong>
                  <small className="mono">{event.event_type}</small>
                </span>
              </th>
              <td data-label="Quando">{formatDate(event.occurred_at)}</td>
              <td data-label="Referência">
                {event.ref_type || event.ref_id ? (
                  <span className="admin-table__cell">
                    <strong className="mono">{event.ref_type ?? "—"}</strong>
                    {event.ref_id ? (
                      <small className="mono" title={event.ref_id}>
                        {shortId(event.ref_id)}
                      </small>
                    ) : null}
                  </span>
                ) : (
                  <span className="muted">—</span>
                )}
              </td>
              <td className="finance-table__amount" data-label="Valor">
                {financeAmountLabel(event.amount_cents, event.currency)}
              </td>
              <td data-label="Moeda">
                <span className="mono">{event.currency}</span>
              </td>
              <td data-label="Origem">{financeSourceLabel(event.source)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Leitura do extrato financeiro (`GET /admin/finance/events`).
 *
 * Pendência registrada: ainda não existe a capability `finance_read`. Até ela
 * ser definida no backend, a rota usa o mesmo guard de platform admin
 * (`AdminRoute` + `require_platform_admin` no servidor) das demais telas.
 */
export function AdminFinancePage() {
  useDocumentTitle("Financeiro da plataforma");

  const [draft, setDraft] = useState<FilterDraft>(EMPTY_DRAFT);
  const [applied, setApplied] = useState<FinanceEventFilters>({});
  const [offset, setOffset] = useState(0);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);
  const [exportedFile, setExportedFile] = useState<FinanceExportFile | null>(null);

  const filterKey = financeFilterKey(applied);
  const activeFilterCount = Object.values(applied).filter(
    (value) => value !== undefined && value !== "",
  ).length;

  const eventsQuery = useQuery({
    queryKey: queryKeys.adminFinanceEvents(filterKey, offset),
    queryFn: () => api.listAdminFinanceEvents({ ...applied, limit: PAGE_SIZE, offset }),
    placeholderData: keepPreviousData,
  });

  const events = eventsQuery.data?.items ?? [];
  const total = eventsQuery.data?.total ?? 0;
  const limit = eventsQuery.data?.limit ?? PAGE_SIZE;

  function applyFilters() {
    setApplied({
      from: draft.from || undefined,
      to: draft.to || undefined,
      eventType: draft.eventType || undefined,
    });
    setOffset(0);
  }

  function clearFilters() {
    setDraft(EMPTY_DRAFT);
    setApplied({});
    setOffset(0);
  }

  async function downloadCsv() {
    setExporting(true);
    setExportError(null);
    setExportedFile(null);
    try {
      const file = await api.exportAdminFinanceEvents(applied);
      saveFile(file);
      setExportedFile(file);
    } catch (caught) {
      setExportError(caught);
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="JOGA y ADMINISTRAÇÃO"
        title="Financeiro da plataforma"
        description="Extrato de eventos financeiros da plataforma. A receita de intermediação só é exibida quando houver agregado calculado pelo servidor."
        actions={
          <>
            <DataFreshness
              updatedAt={eventsQuery.dataUpdatedAt}
              fetching={eventsQuery.isFetching}
            />
            <button
              type="button"
              className="button button--small"
              onClick={() => void eventsQuery.refetch()}
              disabled={eventsQuery.isFetching}
              aria-busy={eventsQuery.isFetching || undefined}
            >
              <RefreshIcon size={16} />
              Atualizar
            </button>
          </>
        }
      />

      <section className="card">
        <SectionHeading
          title="Extrato de eventos"
          description="Combine período e tipo de evento para encontrar lançamentos específicos."
        />

        <form
          className="filters-form"
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters();
          }}
          noValidate
        >
          <TextField
            id="finance-filter-from"
            label="De"
            type="datetime-local"
            value={isoToLocalInput(draft.from)}
            onChange={(event) =>
              setDraft((current) => ({ ...current, from: localInputToIso(event.target.value) }))
            }
          />
          <TextField
            id="finance-filter-to"
            label="Até"
            type="datetime-local"
            value={isoToLocalInput(draft.to)}
            onChange={(event) =>
              setDraft((current) => ({ ...current, to: localInputToIso(event.target.value) }))
            }
          />
          <SelectField
            id="finance-filter-event-type"
            label="Tipo de evento"
            value={draft.eventType}
            onChange={(event) =>
              setDraft((current) => ({ ...current, eventType: event.target.value }))
            }
          >
            <option value="">Todos</option>
            {FINANCE_EVENT_TYPES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <div className="filters-form__actions">
            <button
              type="submit"
              className="button button--small"
              disabled={eventsQuery.isFetching}
            >
              <SearchIcon size={15} />
              Buscar
            </button>
            <button
              type="button"
              className="button button--small button--ghost"
              onClick={clearFilters}
              disabled={activeFilterCount === 0 && !draft.from && !draft.to && !draft.eventType}
            >
              Limpar filtros
            </button>
          </div>
        </form>

        {eventsQuery.error ? (
          isForbidden(eventsQuery.error) ? (
            <AdminForbiddenState />
          ) : (
            <ErrorNotice
              message={adminErrorMessage(eventsQuery.error)}
              requestId={requestIdOf(eventsQuery.error)}
              onRetry={() => void eventsQuery.refetch()}
            />
          )
        ) : eventsQuery.isPending ? (
          <SkeletonList rows={5} label="Carregando eventos financeiros..." />
        ) : events.length === 0 ? (
          <EmptyState title="Nenhum evento encontrado" icon={<WalletIcon size={28} />}>
            {activeFilterCount > 0
              ? "Ajuste o período ou o tipo de evento para consultar outros lançamentos."
              : "Ainda não há eventos financeiros registrados no extrato."}
          </EmptyState>
        ) : (
          <>
            <FinanceTable events={events} />
            <Pagination
              total={total}
              limit={limit}
              offset={offset}
              onChange={setOffset}
              disabled={eventsQuery.isFetching}
            />
          </>
        )}
      </section>

      {eventsQuery.isSuccess ? (
        <section className="card">
          <SectionHeading
            title="Exportar"
            description="O CSV é gerado pelo servidor com os filtros aplicados. O endpoint limita o download a 200 eventos."
            level={3}
          />
          <div className="obs-export__actions">
            <button
              type="button"
              className="button button--small"
              onClick={() => void downloadCsv()}
              disabled={exporting}
              aria-busy={exporting || undefined}
            >
              {exporting ? "Gerando CSV..." : "Baixar CSV"}
            </button>
          </div>
          {exportError ? (
            isForbidden(exportError) ? (
              <AdminForbiddenState />
            ) : (
              <ErrorNotice
                message={adminErrorMessage(exportError)}
                requestId={requestIdOf(exportError)}
                onRetry={() => void downloadCsv()}
              />
            )
          ) : null}
          {exportedFile ? (
            <InfoNotice>
              <p>Arquivo {exportedFile.filename} gerado com os filtros aplicados.</p>
            </InfoNotice>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
