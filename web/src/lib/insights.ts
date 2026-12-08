import { ApiError } from "./api";
import { formatMoney } from "./format";
import type { InsightsCard, InsightsOverviewFilters, InsightsSource, InsightsUnit } from "../types";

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

/** A URL preserva o período e os filtros opcionais aplicados. */
export function writeInsightFilters(filters: InsightFilterDraft): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  const sport = filters.sport.trim();
  const city = filters.city.trim();
  const mode = filters.mode.trim();
  if (sport) params.set("sport", sport);
  if (city) params.set("city", city);
  if (mode) params.set("mode", mode);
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
