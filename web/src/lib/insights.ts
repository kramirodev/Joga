import { ApiError } from "./api";
import { formatMoney } from "./format";
import type {
  InsightsBreakdownRow,
  InsightsCard,
  InsightsFamilyBreakdown,
  InsightsFamilyDetail,
  InsightsFamilyKey,
  InsightsFamilyMetric,
  InsightsFamilyRequestFilters,
  InsightsFamilySummary,
  InsightsOverviewFilters,
  InsightsSource,
  InsightsUnit,
} from "../types";

/** Catálogo dos 12 cartões da visão geral, na ordem do contrato. */
export interface InsightsCardCatalogEntry {
  key: string;
  label: string;
  unit: InsightsUnit;
  source: InsightsSource;
  definition: string;
}

export const INSIGHTS_CARD_CATALOG: InsightsCardCatalogEntry[] = [
  {
    key: "matches_played",
    label: "Partidas realizadas",
    unit: "count",
    source: "postgres",
    definition: "Partidas finalizadas com presença confirmada no período.",
  },
  {
    key: "unique_players",
    label: "Jogadores únicos que jogaram",
    unit: "count",
    source: "postgres",
    definition: "Usuários distintos com presença em partida finalizada no período.",
  },
  {
    key: "new_accounts",
    label: "Novas contas",
    unit: "count",
    source: "postgres",
    definition: "Usuários criados no período.",
  },
  {
    key: "activated_users",
    label: "Usuários ativados",
    unit: "count",
    source: "postgres",
    definition:
      "Perfil pronto e primeira fila ou reserva no período. Se a definição não for derivável com segurança, o cartão fica sem número.",
  },
  {
    key: "confirmed_bookings",
    label: "Reservas confirmadas",
    unit: "count",
    source: "postgres",
    definition: "Reservas confirmadas no período.",
  },
  {
    key: "cancellation_rate",
    label: "Taxa de cancelamento",
    unit: "percent",
    source: "postgres",
    definition: "Reservas canceladas divididas pelas reservas criadas no período.",
  },
  {
    key: "queue_match_rate",
    label: "Taxa de match da fila",
    unit: "percent",
    source: "postgres",
    definition: "Entradas da fila que viraram lobby divididas pelas entradas no período.",
  },
  {
    key: "queue_wait_p90",
    label: "Espera p90 na fila",
    unit: "seconds",
    source: "postgres",
    definition: "Percentil 90 do tempo entre entrar na fila e casar, em segundos.",
  },
  {
    key: "no_show_rate",
    label: "No-show",
    unit: "percent",
    source: "postgres",
    definition: "Faltas divididas pelas partidas com presença esperada no período.",
  },
  {
    key: "gmv_cents",
    label: "GMV",
    unit: "cents",
    source: "postgres",
    definition:
      "Soma do valor das reservas confirmadas no período. Não inclui a comissão da plataforma.",
  },
  {
    key: "joga_revenue_cents",
    label: "Receita da plataforma",
    unit: "cents",
    source: "postgres",
    definition:
      "Soma da taxa da plataforma no período. É uma leitura separada do GMV e nunca deve ser somada a ele.",
  },
  {
    key: "tickets_passes",
    label: "Tickets e passes",
    unit: "count",
    source: "postgres",
    definition: "Tickets e passes vendidos, ativos e consumidos no período.",
  },
];

const CATALOG_BY_KEY = new Map(INSIGHTS_CARD_CATALOG.map((entry) => [entry.key, entry]));

export const INSIGHTS_MODE_OPTIONS = [
  { value: "", label: "Todos os modos" },
  { value: "casual", label: "Casual" },
  { value: "ranked", label: "Ranqueado" },
];

const SOURCE_LABELS: Record<string, string> = {
  postgres: "PostgreSQL",
  posthog: "PostHog",
};

const REASON_LABELS: Record<string, string> = {
  instrumentation_pending: "Instrumentação ainda não publicada.",
  not_instrumented: "Instrumentação ainda não publicada.",
  not_derivable: "A definição ainda não pode ser derivada com segurança.",
  source_unavailable: "A fonte de dados está temporariamente indisponível.",
  metric_unavailable: "A métrica não pôde ser calculada nesta consulta.",
  no_data: "Não há dados para o período selecionado.",
};

export function insightSourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source ?? "Fonte não informada";
}

export function insightSourceBadgeClass(source: string): string {
  return source === "posthog" ? "badge badge--info" : "badge badge--muted";
}

/**
 * Rótulo do motivo de indisponibilidade. Códigos desconhecidos não são
 * despejados na tela; o cartão já explica o estado principal.
 */
export function insightReasonLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return REASON_LABELS[reason] ?? null;
}

function formatCount(value: number): string {
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 }).format(value);
}

function formatPercent(value: number): string {
  return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(value)}%`;
}

function formatSeconds(value: number): string {
  if (value < 60) {
    return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(value)} s`;
  }
  const totalSeconds = Math.round(value);
  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalMinutes < 60) {
    return seconds === 0 ? `${totalMinutes} min` : `${totalMinutes} min ${seconds} s`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}

/**
 * Formata o valor conforme a unidade do contrato. Percentuais são expressos em
 * pontos percentuais (0–100), como o backend devolve. Qualquer valor não
 * numérico vira "—" e não derruba os demais cartões.
 */
export function insightValueLabel(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value)) return "—";
  switch (unit) {
    case "count":
      return formatCount(value);
    case "percent":
      return formatPercent(value);
    case "cents":
      return formatMoney(value);
    case "seconds":
      return formatSeconds(value);
    default:
      return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(value);
  }
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Normaliza a resposta do servidor: campos ausentes ou inválidos caem no
 * catálogo local, e um cartão problemático não impede os outros de renderizar.
 */
export function normalizeInsightCards(cards: InsightsCard[] | null | undefined): InsightsCard[] {
  if (!Array.isArray(cards)) return [];
  return cards.map((card, index) => {
    const key = typeof card.key === "string" && card.key ? card.key : `card-${index}`;
    const known = CATALOG_BY_KEY.get(key);
    const label =
      typeof card.label === "string" && card.label.trim() ? card.label : (known?.label ?? key);
    const definition =
      typeof card.definition === "string" && card.definition.trim()
        ? card.definition
        : (known?.definition ?? "Definição não informada pelo servidor.");
    const unit = typeof card.unit === "string" && card.unit ? card.unit : (known?.unit ?? "count");
    const source =
      typeof card.source === "string" && card.source ? card.source : (known?.source ?? "postgres");
    return {
      key,
      label,
      value: toFiniteNumber(card.value),
      unit,
      source,
      available: card.available !== false,
      definition,
      reason: typeof card.reason === "string" ? card.reason : null,
    };
  });
}

/** O backend desta rodada pode ainda não existir no ambiente: 404 é "indisponível". */
export function isInsightsUnavailable(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

export interface InsightFilterDraft {
  from: string;
  to: string;
  sport: string;
  city: string;
  mode: string;
}

const DEFAULT_PERIOD_DAYS = 30;

/** Período inicial: últimos 30 dias, com o fim no minuto atual. */
export function defaultInsightsPeriod(now: Date = new Date()): { from: string; to: string } {
  const to = new Date(now);
  to.setSeconds(0, 0);
  const from = new Date(to.getTime() - DEFAULT_PERIOD_DAYS * 24 * 60 * 60 * 1000);
  return { from: from.toISOString(), to: to.toISOString() };
}

/** Catálogo local das seis famílias; preserva ordem, rótulo e suporte a filtros. */
export interface InsightsFamilyCatalogEntry {
  key: InsightsFamilyKey;
  label: string;
  definition: string;
  supportsOrganization: boolean;
}

export const INSIGHTS_FAMILY_CATALOG: InsightsFamilyCatalogEntry[] = [
  {
    key: "liquidity",
    label: "Liquidez",
    definition: "Fila, lobbies e partidas no período; ocupação aguarda denominador de agenda.",
    supportsOrganization: false,
  },
  {
    key: "reservations_finance",
    label: "Reservas e financeiro",
    definition: "Reservas confirmadas, GMV, taxa JOGA, reembolsos e disputas no período.",
    supportsOrganization: true,
  },
  {
    key: "users_retention",
    label: "Usuários e retenção",
    definition: "Contas novas, usuários ativos e retenção da coorte anterior.",
    supportsOrganization: false,
  },
  {
    key: "quality",
    label: "Qualidade",
    definition:
      "No-show, disputas, denúncias e cancelamentos de reserva; avaliações ainda sem fonte.",
    supportsOrganization: false,
  },
  {
    key: "notifications",
    label: "Notificações",
    definition:
      "Notificações criadas, abertura na central e despacho de push; recibo do provedor falta.",
    supportsOrganization: false,
  },
  {
    key: "venues_b2b",
    label: "Quadras B2B",
    definition: "Organizações, quadras, espaços e reservas por organização no período.",
    supportsOrganization: true,
  },
];

const FAMILY_BY_KEY = new Map(INSIGHTS_FAMILY_CATALOG.map((entry) => [entry.key, entry]));

export const INSIGHTS_FAMILY_KEYS: InsightsFamilyKey[] = INSIGHTS_FAMILY_CATALOG.map(
  (entry) => entry.key,
);

export const DEFAULT_INSIGHTS_FAMILY: InsightsFamilyKey = "liquidity";

export function isInsightsFamilyKey(value: string | null | undefined): value is InsightsFamilyKey {
  return typeof value === "string" && FAMILY_BY_KEY.has(value as InsightsFamilyKey);
}

/** Só reservas/financeiro e quadras B2B aceitam `organization_id` no contrato. */
export function insightFamilySupportsOrganization(family: string | null | undefined): boolean {
  if (!family) return false;
  return FAMILY_BY_KEY.get(family as InsightsFamilyKey)?.supportsOrganization ?? false;
}

const FAMILY_REASON_LABELS: Record<string, string> = {
  definition_pending: "A definição deste indicador ainda não foi fechada.",
  source_not_available: "A fonte deste indicador ainda não está disponível.",
  instrumentation_pending: "Instrumentação ainda não publicada.",
  filter_not_supported: "Esta família não aceita filtro por organização.",
};

/**
 * Motivo de indisponibilidade de uma métrica/família em pt-BR.
 *
 * Códigos desconhecidos não vazam para a tela; caem em um texto genérico que
 * ainda explica que o número não está disponível nesta consulta.
 */
export function insightFamilyReasonLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return FAMILY_REASON_LABELS[reason] ?? "Indicador indisponível nesta consulta.";
}

const FAMILY_DIMENSION_LABELS: Record<string, string> = {
  day: "Dia",
  organization: "Organização",
  notification_kind: "Tipo de notificação",
};

export function insightBreakdownDimensionLabel(dimension: string): string {
  return FAMILY_DIMENSION_LABELS[dimension] ?? "Detalhamento";
}

/** Rótulo do bucket do detalhamento; dias ISO não passam por fuso do navegador. */
export function insightBreakdownBucketLabel(
  dimension: string,
  bucket: string,
  label: string | null,
): string {
  if (label && label.trim()) return label;
  if (dimension === "day") {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(bucket);
    if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  }
  return bucket || "—";
}

export interface InsightsFamilySelection {
  family: InsightsFamilyKey;
  organizationId: string;
}

/** Lê a família e a organização da URL; organização só sobrevive onde é suportada. */
export function readInsightsFamilySelection(
  params: URLSearchParams,
  fallback: InsightsFamilyKey = DEFAULT_INSIGHTS_FAMILY,
): InsightsFamilySelection {
  const rawFamily = params.get("family");
  const family = isInsightsFamilyKey(rawFamily) ? rawFamily : fallback;
  const organizationId = (params.get("organization_id") ?? "").trim();
  return {
    family,
    organizationId: insightFamilySupportsOrganization(family) ? organizationId : "",
  };
}

export interface InsightFilterExtras {
  family?: string;
  organizationId?: string;
}

export function readInsightFilters(
  params: URLSearchParams,
  defaults: { from: string; to: string } = defaultInsightsPeriod(),
): InsightFilterDraft {
  return {
    from: params.get("from") || defaults.from,
    to: params.get("to") || defaults.to,
    sport: params.get("sport") ?? "",
    city: params.get("city") ?? "",
    mode: params.get("mode") ?? "",
  };
}

/** A URL preserva o período, os filtros opcionais, a família e a organização. */
export function writeInsightFilters(
  filters: InsightFilterDraft,
  extras: InsightFilterExtras = {},
): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  const sport = filters.sport.trim();
  const city = filters.city.trim();
  const mode = filters.mode.trim();
  if (sport) params.set("sport", sport);
  if (city) params.set("city", city);
  if (mode) params.set("mode", mode);
  const family = extras.family?.trim() || DEFAULT_INSIGHTS_FAMILY;
  params.set("family", family);
  const organizationId = extras.organizationId?.trim();
  if (organizationId && insightFamilySupportsOrganization(family)) {
    params.set("organization_id", organizationId);
  }
  return params;
}

export function toInsightApiFilters(filters: InsightFilterDraft): InsightsOverviewFilters {
  return {
    from: filters.from || undefined,
    to: filters.to || undefined,
    sport: filters.sport.trim() || undefined,
    city: filters.city.trim() || undefined,
    mode: filters.mode.trim() || undefined,
  };
}

export function insightFilterKey(filters: InsightsOverviewFilters): string {
  return JSON.stringify({
    from: filters.from ?? "",
    to: filters.to ?? "",
    sport: filters.sport ?? "",
    city: filters.city ?? "",
    mode: filters.mode ?? "",
  });
}

export function insightPeriodError(filters: InsightFilterDraft): string | null {
  if (!filters.from || !filters.to) return "Informe o início e o fim do período.";
  const from = new Date(filters.from);
  const to = new Date(filters.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return "Informe um período válido.";
  }
  return from.getTime() >= to.getTime() ? "O fim do período deve ser depois do início." : null;
}

/** Filtros do endpoint de uma família; `organization_id` só vai onde é suportado. */
export function toInsightsFamilyApiFilters(
  family: string,
  filters: {
    from?: string;
    to?: string;
    organizationId?: string;
    limit?: number;
    offset?: number;
  },
): InsightsFamilyRequestFilters {
  return {
    from: filters.from || undefined,
    to: filters.to || undefined,
    organizationId: insightFamilySupportsOrganization(family)
      ? filters.organizationId?.trim() || undefined
      : undefined,
    limit: filters.limit,
    offset: filters.offset,
  };
}

export function insightFamilyRequestKey(filters: InsightsFamilyRequestFilters): string {
  return JSON.stringify({
    from: filters.from ?? "",
    to: filters.to ?? "",
    organizationId: filters.organizationId ?? "",
    limit: filters.limit ?? "",
    offset: filters.offset ?? 0,
  });
}

function toNonNegativeInt(value: unknown): number | null {
  const parsed = toFiniteNumber(value);
  if (parsed === null) return null;
  return Math.max(0, Math.trunc(parsed));
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Normaliza o índice: mantém apenas famílias catalogadas, na ordem do catálogo.
 * Assim uma resposta parcial não vira aba inventada e o painel continua estável.
 */
export function normalizeFamilySummaries(
  families: InsightsFamilySummary[] | null | undefined,
): InsightsFamilySummary[] {
  if (!Array.isArray(families)) return [];
  const byKey = new Map<string, InsightsFamilySummary>();
  for (const item of families) {
    if (!item || typeof item !== "object") continue;
    if (isInsightsFamilyKey(item.family)) byKey.set(item.family, item);
  }

  return INSIGHTS_FAMILY_CATALOG.flatMap((entry) => {
    const item = byKey.get(entry.key);
    if (!item) return [];
    const total = toNonNegativeInt(item.metrics_total) ?? 0;
    const available = Math.min(total, toNonNegativeInt(item.metrics_available) ?? 0);
    return [
      {
        family: entry.key,
        label: typeof item.label === "string" && item.label.trim() ? item.label : entry.label,
        available: item.available === true,
        reason: typeof item.reason === "string" && item.reason ? item.reason : null,
        source: typeof item.source === "string" && item.source ? item.source : "postgres",
        definition:
          typeof item.definition === "string" && item.definition.trim()
            ? item.definition
            : entry.definition,
        metrics_total: total,
        metrics_available: available,
      },
    ];
  });
}

function normalizeFamilyMetric(
  metric: InsightsFamilyMetric | null | undefined,
  index: number,
): InsightsFamilyMetric {
  const key =
    metric && typeof metric.key === "string" && metric.key ? metric.key : `metric-${index}`;
  const available = metric?.available === true;
  return {
    key,
    label: metric && typeof metric.label === "string" && metric.label.trim() ? metric.label : key,
    value: available ? toFiniteNumber(metric?.value) : null,
    unit: metric && typeof metric.unit === "string" && metric.unit ? metric.unit : "count",
    source:
      metric && typeof metric.source === "string" && metric.source ? metric.source : "postgres",
    available,
    definition:
      metric && typeof metric.definition === "string" && metric.definition.trim()
        ? metric.definition
        : "Definição não informada pelo servidor.",
    reason: metric && typeof metric.reason === "string" && metric.reason ? metric.reason : null,
  };
}

function normalizeBreakdownRow(
  row: InsightsBreakdownRow | null | undefined,
  index: number,
): InsightsBreakdownRow {
  const values = toRecord(row?.values);
  return {
    bucket: row && typeof row.bucket === "string" && row.bucket ? row.bucket : `row-${index}`,
    label: row && typeof row.label === "string" && row.label.trim() ? row.label : null,
    values: Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, toFiniteNumber(value)]),
    ),
  };
}

function normalizeFamilyBreakdown(
  breakdown: InsightsFamilyBreakdown | null | undefined,
): InsightsFamilyBreakdown {
  const rows = Array.isArray(breakdown?.rows)
    ? breakdown.rows.map((row, index) => normalizeBreakdownRow(row, index))
    : [];
  const total = toNonNegativeInt(breakdown?.total) ?? rows.length;
  const limit = toNonNegativeInt(breakdown?.limit) ?? Math.max(rows.length, 1);
  const offset = toNonNegativeInt(breakdown?.offset) ?? 0;
  return {
    dimension:
      breakdown && typeof breakdown.dimension === "string" && breakdown.dimension
        ? breakdown.dimension
        : "day",
    rows,
    total,
    limit: limit > 0 ? limit : Math.max(rows.length, 1),
    offset,
  };
}

/**
 * Normaliza a resposta de uma família sem transformar ausência de valor em zero.
 * Métricas indisponíveis sempre saem com `value: null`, qualquer que seja o
 * payload do servidor.
 */
export function normalizeInsightsFamily(
  data: InsightsFamilyDetail | null | undefined,
  fallback: { family: InsightsFamilyKey; from: string; to: string },
): InsightsFamilyDetail | null {
  if (!data || typeof data !== "object") return null;
  const entry = FAMILY_BY_KEY.get(fallback.family);
  const metrics = Array.isArray(data.metrics)
    ? data.metrics.map((metric, index) => normalizeFamilyMetric(metric, index))
    : [];
  const periodFrom =
    data.period && typeof data.period.from === "string" && data.period.from
      ? data.period.from
      : fallback.from;
  const periodTo =
    data.period && typeof data.period.to === "string" && data.period.to
      ? data.period.to
      : fallback.to;

  return {
    family: isInsightsFamilyKey(data.family) ? data.family : fallback.family,
    label:
      typeof data.label === "string" && data.label.trim()
        ? data.label
        : (entry?.label ?? fallback.family),
    available: data.available === true,
    reason: typeof data.reason === "string" && data.reason ? data.reason : null,
    source: typeof data.source === "string" && data.source ? data.source : "postgres",
    definition:
      typeof data.definition === "string" && data.definition.trim()
        ? data.definition
        : (entry?.definition ?? "Definição não informada pelo servidor."),
    period: { from: periodFrom, to: periodTo },
    generated_at:
      typeof data.generated_at === "string" && data.generated_at ? data.generated_at : "",
    filters: {
      organization_id:
        data.filters && typeof data.filters.organization_id === "string"
          ? data.filters.organization_id
          : null,
    },
    metrics,
    breakdown: normalizeFamilyBreakdown(data.breakdown),
  };
}
