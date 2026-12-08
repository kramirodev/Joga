import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { EmptyState, ErrorNotice, SkeletonList } from "../../components/Feedback";
import { DataFreshness } from "../../components/ui/DataFreshness";
import { SelectField, TextField } from "../../components/ui/Field";
import { RefreshIcon, SearchIcon, SparkIcon } from "../../components/ui/Icons";
import { PageHeader, SectionHeading } from "../../components/ui/PageHeader";
import { adminErrorMessage, isForbidden } from "../../lib/admin";
import { api } from "../../lib/api";
import { formatDate, formatDateRange, requestIdOf } from "../../lib/format";
import {
  INSIGHTS_MODE_OPTIONS,
  defaultInsightsPeriod,
  insightFilterKey,
  insightPeriodError,
  insightReasonLabel,
  insightSourceBadgeClass,
  insightSourceLabel,
  insightValueLabel,
  isInsightsUnavailable,
  normalizeInsightCards,
  readInsightFilters,
  toInsightApiFilters,
  writeInsightFilters,
  type InsightFilterDraft,
} from "../../lib/insights";
import { isoToLocalInput, localInputToIso } from "../../lib/observability";
import { queryKeys } from "../../lib/query";
import { useDocumentTitle } from "../../lib/useDocumentTitle";
import type { InsightsCard } from "../../types";
import { AdminForbiddenState } from "./AdminShared";

function InsightsUnavailableState({ onRetry }: { onRetry: () => void }) {
  return (
    <EmptyState
      title="Visão geral indisponível"
      icon={<SparkIcon size={28} />}
      action={
        <button type="button" className="button button--small" onClick={onRetry}>
          <RefreshIcon size={15} />
          Tentar novamente
        </button>
      }
    >
      O endpoint de inteligência ainda não está disponível neste ambiente. A tela não inventa
      números: assim que o backend publicar a agregação, os indicadores aparecem aqui.
    </EmptyState>
  );
}

function InsightCard({ card, index }: { card: InsightsCard; index: number }) {
  const labelId = `insights-card-${index}-label`;
  const definitionId = `insights-card-${index}-definition`;
  const reason = !card.available ? insightReasonLabel(card.reason) : null;
  const missingValue = card.value === null || !Number.isFinite(card.value);
  const valueLabel = insightValueLabel(card.value, card.unit);

  return (
    <article
      className={card.available ? "insights-card" : "insights-card insights-card--unavailable"}
      aria-labelledby={labelId}
      aria-describedby={definitionId}
      data-source={card.source}
    >
      <div className="insights-card__top">
        <h3 className="insights-card__label" id={labelId}>
          {card.label}
        </h3>
        <span className={insightSourceBadgeClass(card.source)}>
          <span className="sr-only">Fonte: </span>
          {insightSourceLabel(card.source)}
        </span>
      </div>

      {card.available ? (
        <p className="insights-card__value">
          {missingValue ? (
            <>
              <span aria-hidden="true">{valueLabel}</span>
              <span className="sr-only">Sem valor disponível</span>
            </>
          ) : (
            valueLabel
          )}
        </p>
      ) : (
        <p className="insights-card__value insights-card__value--pending">
          Aguardando instrumentação
        </p>
      )}

      {reason ? <p className="insights-card__reason">{reason}</p> : null}
      {card.available && missingValue ? (
        <p className="insights-card__reason">Sem valor nesta consulta.</p>
      ) : null}

      <p className="insights-card__definition" id={definitionId}>
        {card.definition}
      </p>
    </article>
  );
}

/**
 * Visão geral do painel de inteligência (`GET /admin/insights/overview`).
 *
 * A rota usa o mesmo guard de platform admin das demais telas de administração
 * (`AdminRoute` + `require_platform_admin` no servidor). A URL preserva o
 * período e os filtros opcionais; o endpoint pode ainda não existir no
 * ambiente, caso em que o 404 vira um estado "indisponível" honesto.
 */
export function AdminInsightsPage() {
  useDocumentTitle("Visão geral · Inteligência");

  const defaults = useMemo(() => defaultInsightsPeriod(), []);
  const [searchParams, setSearchParams] = useSearchParams();
  const filterSignature = searchParams.toString();
  const appliedFilters = readInsightFilters(searchParams, defaults);

  const [draft, setDraft] = useState<InsightFilterDraft>(appliedFilters);
  const [draftSignature, setDraftSignature] = useState(filterSignature);
  if (draftSignature !== filterSignature) {
    setDraftSignature(filterSignature);
    setDraft(readInsightFilters(searchParams, defaults));
  }

  // A URL sempre carrega o período; ao abrir sem filtros, grava o padrão para a
  // leitura ficar reproduzível em outro navegador.
  useEffect(() => {
    if (!searchParams.has("from") || !searchParams.has("to")) {
      setSearchParams(writeInsightFilters(readInsightFilters(searchParams, defaults)), {
        replace: true,
      });
    }
  }, [defaults, searchParams, setSearchParams]);

  const apiFilters = toInsightApiFilters(appliedFilters);
  const filterKey = insightFilterKey(apiFilters);
  const periodError = insightPeriodError(draft);

  const overviewQuery = useQuery({
    queryKey: queryKeys.adminInsightsOverview(filterKey),
    queryFn: () => api.getAdminInsightsOverview(apiFilters),
  });

  const cards = normalizeInsightCards(overviewQuery.data?.cards);
  const serverPeriod = overviewQuery.data?.period;
  const period =
    serverPeriod?.from && serverPeriod?.to
      ? serverPeriod
      : { from: appliedFilters.from, to: appliedFilters.to };
  const optionalFilterCount = [draft.sport, draft.city, draft.mode].filter((value) =>
    value.trim(),
  ).length;
  const isDefaultFilters =
    draft.from === defaults.from && draft.to === defaults.to && optionalFilterCount === 0;

  function applyFilters() {
    if (periodError) return;
    setSearchParams(writeInsightFilters(draft));
  }

  function clearFilters() {
    const reset: InsightFilterDraft = { ...defaults, sport: "", city: "", mode: "" };
    setDraft(reset);
    setSearchParams(writeInsightFilters(reset));
  }

  return (
    <>
      <PageHeader
        className="admin-insights__header"
        eyebrow="JOGA y ADMINISTRAÇÃO"
        title="Visão geral"
        description="Indicadores de produto em duas fontes explícitas: PostgreSQL para fatos transacionais e PostHog para comportamento. GMV e receita da plataforma são leituras separadas e nunca somadas."
        meta={
          <span className="hint">
            Período consultado: {formatDateRange(period.from, period.to)}
          </span>
        }
        actions={
          <>
            <DataFreshness
              updatedAt={overviewQuery.dataUpdatedAt}
              fetching={overviewQuery.isFetching}
            />
            <button
              type="button"
              className="button button--small"
              onClick={() => void overviewQuery.refetch()}
              disabled={overviewQuery.isFetching}
              aria-busy={overviewQuery.isFetching || undefined}
            >
              <RefreshIcon size={16} />
              Atualizar
            </button>
          </>
        }
      />

      <section className="card admin-insights">
        <SectionHeading
          title="Filtros"
          description="O período é sempre aplicado. Esporte, cidade e modo são opcionais; os filtros ficam na URL para compartilhar a mesma leitura."
        />

        <form
          className="insights-filters"
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters();
          }}
          noValidate
        >
          <TextField
            id="insights-filter-from"
            label="De"
            type="datetime-local"
            value={isoToLocalInput(draft.from)}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                from: localInputToIso(event.target.value),
              }))
            }
          />
          <TextField
            id="insights-filter-to"
            label="Até"
            type="datetime-local"
            value={isoToLocalInput(draft.to)}
            error={periodError}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                to: localInputToIso(event.target.value),
              }))
            }
          />
          <TextField
            id="insights-filter-sport"
            label="Esporte"
            value={draft.sport}
            placeholder="ex.: futebol-5x5"
            hint="Opcional; use o slug da modalidade."
            onChange={(event) => setDraft((current) => ({ ...current, sport: event.target.value }))}
          />
          <TextField
            id="insights-filter-city"
            label="Cidade"
            value={draft.city}
            placeholder="ex.: São Paulo"
            onChange={(event) => setDraft((current) => ({ ...current, city: event.target.value }))}
          />
          <SelectField
            id="insights-filter-mode"
            label="Modo"
            value={draft.mode}
            onChange={(event) => setDraft((current) => ({ ...current, mode: event.target.value }))}
          >
            {INSIGHTS_MODE_OPTIONS.map((option) => (
              <option key={option.value || "all"} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <div className="insights-filters__actions">
            <button
              type="submit"
              className="button button--small"
              disabled={overviewQuery.isFetching || Boolean(periodError)}
            >
              <SearchIcon size={15} />
              Buscar
            </button>
            <button
              type="button"
              className="button button--small button--ghost"
              onClick={clearFilters}
              disabled={isDefaultFilters}
            >
              Limpar filtros
            </button>
          </div>
        </form>
      </section>

      <section className="card admin-insights">
        <SectionHeading
          title="Indicadores do período"
          description="Cartões sem fonte disponível continuam visíveis, sem número, e informam o motivo. Uma métrica com falha isolada aparece como “—” sem derrubar as demais."
          actions={
            overviewQuery.data?.generated_at ? (
              <span className="hint">Gerado em {formatDate(overviewQuery.data.generated_at)}</span>
            ) : undefined
          }
        />

        {overviewQuery.error ? (
          isInsightsUnavailable(overviewQuery.error) ? (
            <InsightsUnavailableState onRetry={() => void overviewQuery.refetch()} />
          ) : isForbidden(overviewQuery.error) ? (
            <AdminForbiddenState />
          ) : (
            <ErrorNotice
              message={adminErrorMessage(overviewQuery.error)}
              requestId={requestIdOf(overviewQuery.error)}
              onRetry={() => void overviewQuery.refetch()}
            />
          )
        ) : overviewQuery.isPending ? (
          <SkeletonList rows={4} label="Carregando indicadores do período..." />
        ) : cards.length === 0 ? (
          <EmptyState title="Nenhum indicador retornado" icon={<SparkIcon size={28} />}>
            O servidor não devolveu cartões para este período. Ajuste o período ou os filtros e
            tente novamente.
          </EmptyState>
        ) : (
          <div className="insights-grid">
            {cards.map((card, index) => (
              <InsightCard key={`${card.key}-${index}`} card={card} index={index} />
            ))}
          </div>
        )}
      </section>
    </>
  );
}
