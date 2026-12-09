import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { EmptyState, ErrorNotice, InfoNotice, SkeletonList } from "../../components/Feedback";
import { DataFreshness } from "../../components/ui/DataFreshness";
import { SelectField, TextField } from "../../components/ui/Field";
import { RefreshIcon, SearchIcon, SparkIcon } from "../../components/ui/Icons";
import { PageHeader, SectionHeading } from "../../components/ui/PageHeader";
import { Pagination } from "../../components/ui/Pagination";
import { Tabs } from "../../components/ui/Tabs";
import { tabId, tabPanelId } from "../../components/ui/tab-ids";
import { adminErrorMessage, isForbidden } from "../../lib/admin";
import { api } from "../../lib/api";
import { formatDate, formatDateRange, requestIdOf } from "../../lib/format";
import {
  INSIGHTS_MODE_OPTIONS,
  defaultInsightsPeriod,
  insightBreakdownBucketLabel,
  insightBreakdownDimensionLabel,
  insightFamilyReasonLabel,
  insightFamilyRequestKey,
  insightFilterKey,
  insightFamilySupportsOrganization,
  insightPeriodError,
  insightReasonLabel,
  insightSourceBadgeClass,
  insightSourceLabel,
  insightValueLabel,
  isInsightsFamilyKey,
  isInsightsUnavailable,
  normalizeFamilySummaries,
  normalizeInsightCards,
  normalizeInsightsFamily,
  readInsightFilters,
  readInsightsFamilySelection,
  toInsightApiFilters,
  toInsightsFamilyApiFilters,
  writeInsightFilters,
  type InsightFilterDraft,
} from "../../lib/insights";
import { isoToLocalInput, localInputToIso } from "../../lib/observability";
import { queryKeys } from "../../lib/query";
import { useDocumentTitle } from "../../lib/useDocumentTitle";
import type { InsightsCard, InsightsFamilyDetail, InsightsFamilyMetric } from "../../types";
import { AdminForbiddenState } from "./AdminShared";

const FAMILY_BREAKDOWN_LIMIT = 20;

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

function FamilyMetricCard({ metric, index }: { metric: InsightsFamilyMetric; index: number }) {
  const labelId = `insights-family-metric-${index}-label`;
  const definitionId = `insights-family-metric-${index}-definition`;
  const missingValue = metric.value === null || !Number.isFinite(metric.value);
  const reason = !metric.available
    ? (insightFamilyReasonLabel(metric.reason) ?? "Indicador indisponível nesta consulta.")
    : null;

  return (
    <article
      className={metric.available ? "insights-card" : "insights-card insights-card--unavailable"}
      aria-labelledby={labelId}
      aria-describedby={definitionId}
      data-source={metric.source}
      data-available={metric.available ? "true" : "false"}
    >
      <div className="insights-card__top">
        <h4 className="insights-card__label" id={labelId}>
          {metric.label}
        </h4>
        <span className={insightSourceBadgeClass(metric.source)}>
          <span className="sr-only">Fonte: </span>
          {insightSourceLabel(metric.source)}
        </span>
      </div>

      {metric.available ? (
        <p className="insights-card__value">
          {missingValue ? (
            <>
              <span aria-hidden="true">—</span>
              <span className="sr-only">Sem valor disponível</span>
            </>
          ) : (
            insightValueLabel(metric.value, metric.unit)
          )}
        </p>
      ) : (
        <p className="insights-card__value insights-card__value--pending">
          Aguardando instrumentação
        </p>
      )}

      {reason ? <p className="insights-card__reason">{reason}</p> : null}
      {metric.available && missingValue ? (
        <p className="insights-card__reason">Sem valor nesta consulta.</p>
      ) : null}

      <p className="insights-card__definition" id={definitionId}>
        {metric.definition}
      </p>
    </article>
  );
}

function FamilyBreakdown({
  detail,
  offset,
  onOffsetChange,
  busy,
}: {
  detail: InsightsFamilyDetail;
  offset: number;
  onOffsetChange: (offset: number) => void;
  busy: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const dimensionLabel = insightBreakdownDimensionLabel(detail.breakdown.dimension);
  const valueMetrics = detail.metrics.filter((metric) => metric.available);
  const rows = detail.breakdown.rows;

  return (
    <div className="insights-family__breakdown">
      <h4 className="insights-family__breakdown-title" ref={headingRef} tabIndex={-1}>
        Detalhamento por {dimensionLabel.toLowerCase()}
      </h4>

      {rows.length === 0 ? (
        <p className="muted">Nenhuma linha de detalhamento foi devolvida para este período.</p>
      ) : valueMetrics.length === 0 ? (
        <p className="muted">
          As métricas desta família ainda não estão instrumentadas; não há valores para detalhar.
        </p>
      ) : (
        <>
          <div className="admin-table-wrap insights-breakdown__wrap">
            <table className="admin-table insights-breakdown">
              <caption className="sr-only">
                Detalhamento por {dimensionLabel.toLowerCase()}, com os valores de cada métrica
                disponível
              </caption>
              <thead>
                <tr>
                  <th scope="col">{dimensionLabel}</th>
                  {valueMetrics.map((metric) => (
                    <th key={metric.key} scope="col" className="insights-breakdown__value">
                      {metric.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={`${row.bucket}-${index}`}>
                    <th scope="row" data-label={dimensionLabel}>
                      {insightBreakdownBucketLabel(
                        detail.breakdown.dimension,
                        row.bucket,
                        row.label,
                      )}
                    </th>
                    {valueMetrics.map((metric) => (
                      <td
                        key={metric.key}
                        data-label={metric.label}
                        className="insights-breakdown__value"
                      >
                        {insightValueLabel(row.values[metric.key] ?? null, metric.unit)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            total={detail.breakdown.total}
            limit={detail.breakdown.limit}
            offset={offset}
            onChange={onOffsetChange}
            disabled={busy}
            focusTargetRef={headingRef}
          />
        </>
      )}
    </div>
  );
}

function FamilyIndexError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const message = isInsightsUnavailable(error)
    ? "As famílias de insights ainda não estão disponíveis neste ambiente. A tela não inventa números; assim que o backend publicar o índice, as abas aparecem aqui."
    : adminErrorMessage(error);
  const requestId = requestIdOf(error);

  return (
    <div className="notice notice--error" role="alert">
      <span className="notice__icon" aria-hidden="true">
        <SparkIcon size={19} />
      </span>
      <div className="notice__body">
        <p>{message}</p>
        {requestId ? (
          <p className="notice__reference">
            Referência para suporte: <code>{requestId}</code>
          </p>
        ) : null}
      </div>
      <button type="button" className="button button--small button--ghost" onClick={onRetry}>
        <RefreshIcon size={15} />
        Recarregar famílias
      </button>
    </div>
  );
}

function FamilyPanel({
  family,
  summaryLabel,
  metricsAvailable,
  metricsTotal,
  detail,
  error,
  pending,
  fetching,
  updatedAt,
  onRetry,
  offset,
  onOffsetChange,
}: {
  family: string;
  summaryLabel: string;
  metricsAvailable: number;
  metricsTotal: number;
  detail: InsightsFamilyDetail | null;
  error: unknown;
  pending: boolean;
  fetching: boolean;
  updatedAt: number;
  onRetry: () => void;
  offset: number;
  onOffsetChange: (offset: number) => void;
}) {
  const panelId = tabPanelId("insights-family", family);
  const tabIdValue = tabId("insights-family", family);
  const familyReason =
    detail && !detail.available
      ? (insightFamilyReasonLabel(detail.reason) ?? "Indicador indisponível nesta consulta.")
      : null;

  return (
    <div
      id={panelId}
      role="tabpanel"
      aria-labelledby={tabIdValue}
      tabIndex={0}
      className="insights-family"
    >
      <div className="insights-family__toolbar">
        <div>
          <h3 className="insights-family__title">{summaryLabel}</h3>
          <p className="hint">
            {metricsAvailable} de {metricsTotal} métricas disponíveis
            {detail ? ` · Período: ${formatDateRange(detail.period.from, detail.period.to)}` : ""}
          </p>
        </div>
        <div className="insights-family__actions">
          <DataFreshness updatedAt={updatedAt} fetching={fetching} />
          <button
            type="button"
            className="button button--small"
            onClick={onRetry}
            disabled={fetching}
            aria-busy={fetching || undefined}
            aria-label={`Atualizar ${summaryLabel}`}
          >
            <RefreshIcon size={16} />
            Atualizar
          </button>
        </div>
      </div>

      {error ? (
        isForbidden(error) ? (
          <AdminForbiddenState />
        ) : (
          <ErrorNotice
            message={
              isInsightsUnavailable(error)
                ? "Esta família ainda não está disponível neste ambiente."
                : adminErrorMessage(error)
            }
            requestId={requestIdOf(error)}
            onRetry={onRetry}
          />
        )
      ) : null}

      {detail ? (
        <>
          <p className="insights-family__definition">{detail.definition}</p>
          <p className="hint">
            Fonte: {insightSourceLabel(detail.source)}
            {detail.generated_at ? ` · Gerado em ${formatDate(detail.generated_at)}` : ""}
          </p>

          {familyReason ? (
            <InfoNotice>
              <p>
                <strong>Família indisponível.</strong> {familyReason} As métricas abaixo continuam
                visíveis com o motivo de cada uma.
              </p>
            </InfoNotice>
          ) : null}

          {detail.metrics.length > 0 ? (
            <div className="insights-grid insights-family__metrics">
              {detail.metrics.map((metric, index) => (
                <FamilyMetricCard key={`${metric.key}-${index}`} metric={metric} index={index} />
              ))}
            </div>
          ) : (
            <p className="muted">O servidor não devolveu métricas para esta família.</p>
          )}

          <FamilyBreakdown
            detail={detail}
            offset={offset}
            onOffsetChange={onOffsetChange}
            busy={fetching}
          />
        </>
      ) : pending ? (
        <SkeletonList rows={4} label="Carregando indicadores da família..." />
      ) : error ? null : (
        <p className="muted">Nenhum dado foi devolvido para esta família.</p>
      )}
    </div>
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
  const familySelection = readInsightsFamilySelection(searchParams);
  const familySupportsOrganization = insightFamilySupportsOrganization(familySelection.family);
  const rawFamily = searchParams.get("family");
  const familyNeedsWrite = rawFamily !== familySelection.family;
  const organizationNeedsRemoval =
    searchParams.has("organization_id") && !familySupportsOrganization;

  const [draft, setDraft] = useState<InsightFilterDraft>(appliedFilters);
  const [organizationDraft, setOrganizationDraft] = useState(familySelection.organizationId);
  const [draftSignature, setDraftSignature] = useState(filterSignature);
  if (draftSignature !== filterSignature) {
    setDraftSignature(filterSignature);
    setDraft(readInsightFilters(searchParams, defaults));
    setOrganizationDraft(familySelection.organizationId);
  }

  // A URL sempre carrega o período e a família; ao abrir sem filtros, grava o
  // padrão para a leitura ficar reproduzível em outro navegador.
  useEffect(() => {
    const missingPeriod = !searchParams.has("from") || !searchParams.has("to");
    if (missingPeriod || familyNeedsWrite || organizationNeedsRemoval) {
      setSearchParams(
        writeInsightFilters(readInsightFilters(searchParams, defaults), {
          family: familySelection.family,
          organizationId: familySelection.organizationId,
        }),
        { replace: true },
      );
    }
  }, [
    defaults,
    familyNeedsWrite,
    familySelection.family,
    familySelection.organizationId,
    organizationNeedsRemoval,
    searchParams,
    setSearchParams,
  ]);

  const apiFilters = toInsightApiFilters(appliedFilters);
  const filterKey = insightFilterKey(apiFilters);
  const periodError = insightPeriodError(draft);

  const overviewQuery = useQuery({
    queryKey: queryKeys.adminInsightsOverview(filterKey),
    queryFn: () => api.getAdminInsightsOverview(apiFilters),
  });

  // Índice das seis famílias: é estático por sessão; as abas não refazem a
  // consulta a cada troca. A família selecionada vem da URL.
  const familyIndexQuery = useQuery({
    queryKey: queryKeys.adminInsightsFamilies,
    queryFn: () => api.getAdminInsightsFamilies(),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const familySummaries = normalizeFamilySummaries(familyIndexQuery.data?.families);
  const hasFamilyIndex = familySummaries.length > 0;
  const activeFamily = familySummaries.some((summary) => summary.family === familySelection.family)
    ? familySelection.family
    : (familySummaries[0]?.family ?? familySelection.family);
  const activeSummary =
    familySummaries.find((summary) => summary.family === activeFamily) ?? familySummaries[0];
  const familyOrganizationId = insightFamilySupportsOrganization(activeFamily)
    ? familySelection.organizationId.trim()
    : "";

  // Trocar família, período ou organização zera a página do detalhamento.
  const breakdownSignature = `${activeFamily}|${appliedFilters.from}|${appliedFilters.to}|${familyOrganizationId}`;
  const [breakdownState, setBreakdownState] = useState({
    signature: breakdownSignature,
    offset: 0,
  });
  if (breakdownState.signature !== breakdownSignature) {
    setBreakdownState({ signature: breakdownSignature, offset: 0 });
  }
  const breakdownOffset =
    breakdownState.signature === breakdownSignature ? breakdownState.offset : 0;

  const familyApiFilters = toInsightsFamilyApiFilters(activeFamily, {
    from: appliedFilters.from,
    to: appliedFilters.to,
    organizationId: familyOrganizationId,
    limit: FAMILY_BREAKDOWN_LIMIT,
    offset: breakdownOffset,
  });
  const familyFilterKey = insightFamilyRequestKey(familyApiFilters);

  const familyQuery = useQuery({
    queryKey: queryKeys.adminInsightsFamily(activeFamily, familyFilterKey),
    queryFn: () => api.getAdminInsightsFamily(activeFamily, familyApiFilters),
    enabled: hasFamilyIndex,
    placeholderData: keepPreviousData,
  });
  const normalizedFamily = normalizeInsightsFamily(familyQuery.data, {
    family: activeFamily,
    from: appliedFilters.from,
    to: appliedFilters.to,
  });
  const familyDetail =
    normalizedFamily && normalizedFamily.family === activeFamily ? normalizedFamily : null;
  const familyLoading =
    !familyDetail && (familyQuery.isPending || familyQuery.isPlaceholderData) && !familyQuery.error;

  const cards = normalizeInsightCards(overviewQuery.data?.cards);
  const serverPeriod = overviewQuery.data?.period;
  const period =
    serverPeriod?.from && serverPeriod?.to
      ? serverPeriod
      : { from: appliedFilters.from, to: appliedFilters.to };
  const optionalFilterCount = [draft.sport, draft.city, draft.mode].filter((value) =>
    value.trim(),
  ).length;
  const organizationAppliedObserved =
    familySupportsOrganization && familySelection.organizationId.trim() !== "";
  const isDefaultFilters =
    draft.from === defaults.from &&
    draft.to === defaults.to &&
    optionalFilterCount === 0 &&
    !organizationDraft.trim() &&
    !organizationAppliedObserved;

  function applyFilters() {
    if (periodError) return;
    setSearchParams(
      writeInsightFilters(draft, {
        family: familySelection.family,
        organizationId: familySupportsOrganization ? organizationDraft : "",
      }),
    );
  }

  function clearFilters() {
    const reset: InsightFilterDraft = { ...defaults, sport: "", city: "", mode: "" };
    setDraft(reset);
    setOrganizationDraft("");
    setSearchParams(
      writeInsightFilters(reset, {
        family: familySelection.family,
        organizationId: "",
      }),
    );
  }

  function selectFamily(family: string) {
    if (!isInsightsFamilyKey(family)) return;
    const nextOrganizationId = insightFamilySupportsOrganization(family)
      ? familySelection.organizationId
      : "";
    setSearchParams(
      writeInsightFilters(appliedFilters, {
        family,
        organizationId: nextOrganizationId,
      }),
    );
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
          description="O período é sempre aplicado. Esporte, cidade e modo são opcionais; a organização só aparece nas famílias que aceitam esse filtro. Tudo fica na URL para compartilhar a mesma leitura."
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
          {familySupportsOrganization ? (
            <TextField
              id="insights-filter-organization"
              label="Organização (ID)"
              value={organizationDraft}
              placeholder="UUID da organização"
              hint="Opcional; só reservas/financeiro e quadras B2B aceitam este filtro."
              onChange={(event) => setOrganizationDraft(event.target.value)}
            />
          ) : null}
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
      <section className="card admin-insights admin-insights__families">
        <SectionHeading
          title="Famílias de insights"
          description="Seis recortes do produto, no período acima e, quando suportado, por organização. Esporte, cidade e modo ficam restritos à visão geral. Quando a instrumentação não existe, o valor não é inventado e o motivo fica visível."
        />

        {familyIndexQuery.error && !hasFamilyIndex ? (
          isForbidden(familyIndexQuery.error) ? (
            <AdminForbiddenState />
          ) : (
            <FamilyIndexError
              error={familyIndexQuery.error}
              onRetry={() => void familyIndexQuery.refetch()}
            />
          )
        ) : null}

        {familyIndexQuery.isPending && !hasFamilyIndex ? (
          <SkeletonList rows={2} label="Carregando famílias de insights..." />
        ) : null}

        {hasFamilyIndex ? (
          <>
            {familyIndexQuery.error ? (
              <FamilyIndexError
                error={familyIndexQuery.error}
                onRetry={() => void familyIndexQuery.refetch()}
              />
            ) : null}

            <Tabs
              items={familySummaries.map((summary) => ({
                id: summary.family,
                label: summary.label,
              }))}
              active={activeFamily}
              onChange={selectFamily}
              idBase="insights-family"
              ariaLabel="Famílias de insights"
            />

            {activeSummary ? (
              <FamilyPanel
                family={activeFamily}
                summaryLabel={activeSummary.label}
                metricsAvailable={activeSummary.metrics_available}
                metricsTotal={activeSummary.metrics_total}
                detail={familyDetail}
                error={familyQuery.error}
                pending={familyLoading}
                fetching={familyQuery.isFetching}
                updatedAt={familyDetail ? familyQuery.dataUpdatedAt : 0}
                onRetry={() => void familyQuery.refetch()}
                offset={breakdownOffset}
                onOffsetChange={(offset) =>
                  setBreakdownState({ signature: breakdownSignature, offset })
                }
              />
            ) : null}
          </>
        ) : !familyIndexQuery.error && !familyIndexQuery.isPending ? (
          <InfoNotice>
            <p>
              O servidor não devolveu famílias de insights. A tela não inventa indicadores; tente
              recarregar o índice.
            </p>
            <div className="insights-inline-action">
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={() => void familyIndexQuery.refetch()}
              >
                <RefreshIcon size={15} />
                Recarregar famílias
              </button>
            </div>
          </InfoNotice>
        ) : null}
      </section>
    </>
  );
}
