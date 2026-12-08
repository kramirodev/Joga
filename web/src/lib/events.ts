import { ApiError } from "./api";
import { adminErrorMessage } from "./admin";
import type { ActivityEventFilters } from "../types";

export interface EventOption {
  value: string;
  label: string;
}

/** Fontes do read model de eventos de negócio, na ordem em que aparecem no filtro. */
export const EVENT_SOURCE_OPTIONS: EventOption[] = [
  { value: "match", label: "Partidas" },
  { value: "booking", label: "Reservas" },
  { value: "queue", label: "Fila" },
  { value: "lobby", label: "Lobby" },
  { value: "closed_lobby", label: "Lobby fechado" },
  { value: "participant", label: "Participantes" },
  { value: "presence", label: "Presença" },
  { value: "dispute", label: "Disputas" },
  { value: "result", label: "Resultados" },
  { value: "review", label: "Revisões" },
];

/**
 * Catálogo local dos tipos aceitos pela API, agrupados pela fonte.
 *
 * `participant.confirmed` existe nas duas leituras (reserva e partida), como no
 * contrato do servidor; por isso aparece em ambos os grupos.
 */
export const EVENT_TYPES_BY_SOURCE: Record<string, EventOption[]> = {
  match: [
    { value: "match.pending_confirmation", label: "Partida criada" },
    { value: "match.ready", label: "Partida pronta para começar" },
    { value: "match.in_progress", label: "Partida iniciada" },
    { value: "match.result_pending", label: "Partida aguardando resultado" },
    { value: "match.finalized", label: "Partida finalizada" },
    { value: "match.disputed", label: "Partida em disputa" },
    { value: "match.voided", label: "Partida anulada" },
    { value: "match.cancelled", label: "Partida cancelada" },
    { value: "match.expired", label: "Partida expirada" },
  ],
  booking: [
    { value: "booking.created", label: "Reserva criada" },
    { value: "booking.requested", label: "Reserva solicitada" },
    { value: "booking.accepted", label: "Reserva aceita pelo estabelecimento" },
    { value: "booking.payment_opened", label: "Pagamento da reserva aberto" },
    { value: "booking.confirmed", label: "Reserva confirmada" },
    { value: "booking.declined", label: "Reserva recusada pelo estabelecimento" },
    { value: "booking.cancelled", label: "Reserva cancelada" },
    { value: "booking.completed", label: "Reserva concluída" },
    { value: "booking.substituting", label: "Reserva em substituição" },
    { value: "booking.substitution_applied", label: "Substituição aplicada à reserva" },
    { value: "booking.participant_substituted", label: "Participante substituído na reserva" },
    { value: "participant.confirmed", label: "Participante confirmou presença" },
    { value: "participant.declined", label: "Participante recusou a participação" },
    { value: "participant.left", label: "Participante desistiu" },
    { value: "participant.no_show", label: "Participante não compareceu" },
    { value: "participant.replaced", label: "Participante substituído" },
    { value: "participant.removed", label: "Participante removido" },
    { value: "participant.waived", label: "Cobrança do participante dispensada" },
    { value: "participant.settled_with_tickets", label: "Participante pagou com tickets" },
    { value: "payment.simulated", label: "Pagamento simulado" },
    { value: "payment.confirmed", label: "Pagamento confirmado" },
    { value: "payment.refunded", label: "Pagamento reembolsado" },
    { value: "payment.failed", label: "Pagamento falhou" },
    { value: "substitution.assigned", label: "Substituto designado" },
    { value: "t1.expired", label: "Confirmação de participantes expirada" },
    { value: "t2.expired", label: "Solicitação de reserva expirada" },
    { value: "t3.expired", label: "Reserva cancelada por falta de pagamento" },
  ],
  queue: [
    { value: "queue.entry_created", label: "Entrada na fila criada" },
    { value: "queue.entry_matched", label: "Entrada na fila encontrou partida" },
    { value: "queue.entry_cancelled", label: "Entrada na fila cancelada" },
    { value: "queue.entry_expired", label: "Entrada na fila expirada" },
  ],
  lobby: [
    { value: "lobby.created", label: "Lobby criado" },
    { value: "lobby.participant_joined", label: "Participante entrou no lobby" },
  ],
  closed_lobby: [
    { value: "closed_lobby.created", label: "Lobby fechado criado" },
    { value: "closed_lobby.cancelled", label: "Lobby fechado cancelado" },
  ],
  participant: [
    { value: "participant.invited", label: "Participante convidado" },
    { value: "participant.confirmed", label: "Participante confirmou presença" },
    { value: "participant.checked_in", label: "Check-in do participante realizado" },
  ],
  presence: [
    { value: "presence.checked_in", label: "Pré-check-in do participante realizado" },
    { value: "presence.confirmed", label: "Presença do participante confirmada" },
  ],
  dispute: [
    { value: "dispute.opened", label: "Disputa de resultado aberta" },
    { value: "dispute.closed", label: "Disputa de resultado encerrada" },
  ],
  result: [{ value: "result.decision", label: "Decisão de resultado registrada" }],
  review: [
    { value: "review.opened", label: "Revisão de resultado aberta" },
    { value: "review.resolved", label: "Revisão de resultado resolvida" },
  ],
};

const SOURCE_LABELS = new Map(EVENT_SOURCE_OPTIONS.map((option) => [option.value, option.label]));

const TYPE_LABELS = new Map<string, string>();
for (const options of Object.values(EVENT_TYPES_BY_SOURCE)) {
  for (const option of options) TYPE_LABELS.set(option.value, option.label);
}

export function eventSourceLabel(source: string): string {
  return SOURCE_LABELS.get(source) ?? "Fonte não identificada";
}

export function eventTypeLabel(type: string): string {
  return TYPE_LABELS.get(type) ?? "Tipo não identificado";
}

/** Tipos disponíveis para a fonte escolhida; sem fonte, todos os grupos. */
export function eventTypeGroups(source: string): Array<{
  source: string;
  label: string;
  options: EventOption[];
}> {
  const groups = EVENT_SOURCE_OPTIONS.filter((option) => !source || option.value === source);
  const seen = new Set<string>();
  return groups.map((group) => ({
    source: group.value,
    label: group.label,
    options: (EVENT_TYPES_BY_SOURCE[group.value] ?? []).filter((option) => {
      if (seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    }),
  }));
}

function typeBelongsToSource(type: string, source: string): boolean {
  return (EVENT_TYPES_BY_SOURCE[source] ?? []).some((option) => option.value === type);
}

export interface EventFilterDraft {
  source: string;
  type: string;
  from: string;
  to: string;
  entityId: string;
}

export const EMPTY_EVENT_FILTERS: EventFilterDraft = {
  source: "",
  type: "",
  from: "",
  to: "",
  entityId: "",
};

/**
 * Lê os filtros da URL. Um par fonte/tipo incoerente é descartado localmente
 * para não gastar uma chamada com `invalid_type`; o valor de `type` continua
 * válido sozinho quando só ele foi informado.
 */
export function readEventFilters(params: URLSearchParams): EventFilterDraft {
  const source = params.get("source") ?? "";
  const rawType = params.get("type") ?? "";
  const type = source && rawType && !typeBelongsToSource(rawType, source) ? "" : rawType;
  return {
    source,
    type,
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
    entityId: params.get("entity_id") ?? "",
  };
}

/** A URL preserva só os filtros aplicados; o cursor é opaco e fica na tela. */
export function writeEventFilters(filters: EventFilterDraft): URLSearchParams {
  const params = new URLSearchParams();
  const entries: Array<[string, string]> = [
    ["source", filters.source],
    ["type", filters.type],
    ["from", filters.from],
    ["to", filters.to],
    ["entity_id", filters.entityId],
  ];
  for (const [key, raw] of entries) {
    const value = raw.trim();
    if (value) params.set(key, value);
  }
  return params;
}

export function toEventApiFilters(filters: EventFilterDraft): ActivityEventFilters {
  return {
    source: filters.source.trim() || undefined,
    type: filters.type.trim() || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    entityId: filters.entityId.trim() || undefined,
  };
}

export function eventFilterKey(filters: ActivityEventFilters): string {
  return JSON.stringify({
    source: filters.source ?? "",
    type: filters.type ?? "",
    from: filters.from ?? "",
    to: filters.to ?? "",
    entityId: filters.entityId ?? "",
  });
}

export function eventPeriodError(filters: EventFilterDraft): string | null {
  if (!filters.from || !filters.to) return null;
  const from = new Date(filters.from);
  const to = new Date(filters.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return "Informe um período válido.";
  }
  return from.getTime() > to.getTime() ? "O fim do período deve ser depois do início." : null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function eventEntityIdError(value: string): string | null {
  const clean = value.trim();
  if (!clean) return null;
  return UUID_PATTERN.test(clean) ? null : "Informe um identificador válido (UUID).";
}

const PROPERTY_KEY_LABELS: Record<string, string> = {
  from_state: "Estado anterior",
  to_state: "Novo estado",
  reason_code: "Motivo",
  from_status: "Situação anterior",
  to_status: "Nova situação",
  reason: "Motivo",
  mode: "Modo",
  status: "Situação",
  origin: "Origem",
  team: "Equipe",
  level: "Nível",
  court_type: "Tipo de quadra",
  payment_split: "Divisão do pagamento",
  is_substitute: "Substituto",
  decision: "Decisão",
  outcome: "Resultado",
};

const PROPERTY_VALUE_LABELS: Record<string, string> = {
  casual: "Casual",
  ranked: "Ranqueado",
  beginner: "Iniciante",
  intermediate: "Intermediário",
  advanced: "Avançado",
  cancelled: "Cancelada",
  expired: "Expirada",
  matched: "Encontrada",
  waiting: "Aguardando",
  open: "Aberta",
  closed: "Encerrada",
  resolved: "Resolvida",
  confirmed: "Confirmada",
  pending: "Pendente",
  accepted: "Aceita",
  declined: "Recusada",
  completed: "Concluída",
  voided: "Anulada",
  true: "Sim",
  false: "Não",
};

function humanizeCode(value: string): string {
  const words = value.replace(/[_.:-]+/g, " ").trim();
  if (!words) return value;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function propertyKeyLabel(key: string): string {
  return PROPERTY_KEY_LABELS[key] ?? humanizeCode(key);
}

/**
 * Rótulo de um valor de `properties`. O servidor só envia códigos estáveis;
 * códigos desconhecidos aparecem legíveis, nunca como um bloco de JSON.
 */
export function propertyValueLabel(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (typeof value === "number") {
    return Number.isFinite(value)
      ? new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(value)
      : "—";
  }
  if (typeof value === "string") {
    const clean = value.trim();
    if (!clean) return "—";
    return PROPERTY_VALUE_LABELS[clean] ?? humanizeCode(clean);
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? "—" : value.map(propertyValueLabel).join(", ");
  }
  return "—";
}

const EVENT_ERRORS: Record<string, string> = {
  invalid_source: "A fonte escolhida não é reconhecida.",
  invalid_type: "O tipo escolhido não pertence à fonte selecionada.",
  invalid_time_range: "A data inicial não pode ser posterior à data final.",
  invalid_cursor: "A paginação expirou. Recomece a partir da primeira página.",
  forbidden: "Sua conta não tem permissão de administração da plataforma.",
};

export function eventErrorMessage(error: unknown): string {
  if (error instanceof ApiError && EVENT_ERRORS[error.code]) {
    return EVENT_ERRORS[error.code];
  }
  return adminErrorMessage(error);
}
