import type {
  ClosedLobbyJoinRequest,
  ClosedLobbyQueueJoinMode,
  ClosedLobbySummary,
  ClosedLobbySuggestionsResponse,
  QueueEntry,
} from '../api/types';

/**
 * Regras de apresentação da fila casual em lobbies fechados. Nada aqui fala
 * com React ou rede: os testes de `node --test` cobrem o texto e a leitura
 * tolerante do contrato.
 */

export type QueueJoinOption = {
  value: ClosedLobbyQueueJoinMode;
  label: string;
  description: string;
};

/** Ordem e copy aprovadas para o seletor "Aceitar jogadores da fila?". */
export const QUEUE_JOIN_OPTIONS: readonly QueueJoinOption[] = [
  {
    value: 'CLOSED',
    label: 'Não',
    description: 'Só quem você convidar.',
  },
  {
    value: 'AUTO',
    label: 'Entrar direto',
    description: 'Jogadores da fila casual ocupam vaga na hora.',
  },
  {
    value: 'APPROVAL',
    label: 'Aprovar',
    description: 'Você recebe pedidos e decide.',
  },
] as const;

export function queueJoinMode(value: unknown): ClosedLobbyQueueJoinMode {
  return value === 'AUTO' || value === 'APPROVAL' ? value : 'CLOSED';
}

export function queueJoinOption(mode: unknown): QueueJoinOption {
  const normalized = queueJoinMode(mode);
  return QUEUE_JOIN_OPTIONS.find((option) => option.value === normalized) ?? QUEUE_JOIN_OPTIONS[0];
}

export function queueJoinBadge(mode: unknown): {
  label: string;
  tone: 'default' | 'lime' | 'blue';
} {
  const normalized = queueJoinMode(mode);
  if (normalized === 'AUTO') {
    return { label: 'ABERTO À FILA', tone: 'lime' };
  }
  if (normalized === 'APPROVAL') {
    return { label: 'SOB APROVAÇÃO', tone: 'blue' };
  }
  return { label: 'SÓ CONVIDADOS', tone: 'default' };
}

export function queueJoinHint(mode: unknown): string {
  return queueJoinOption(mode).description;
}

/** Rótulo curto da quadra, sempre visível no detalhe. */
export function courtTypeLabel(courtType: unknown): string {
  return courtType === 'PRIVATE' ? 'Quadra privada' : 'Quadra pública';
}

/**
 * Exigência de ingressos do lobby. A quadra pública nunca pede ingressos; a
 * privada mostra o mínimo sem prometer quantos ingressos o passe rende.
 */
export function ticketRequirementCopy(lobby: {
  court_type?: unknown;
  tickets_required_min?: number | null;
}): string {
  if (lobby.court_type !== 'PRIVATE') {
    return 'Quadra pública · sem ingressos';
  }
  if (typeof lobby.tickets_required_min === 'number' && lobby.tickets_required_min > 0) {
    return `Quadra privada · mínimo de ${lobby.tickets_required_min} ${lobby.tickets_required_min === 1 ? 'ingresso' : 'ingressos'}`;
  }
  return 'Quadra privada · saldo mínimo exigido';
}

export function spotsLeft(lobby: {
  spots_left?: number;
  max_players?: number;
  participant_count?: number;
}): number {
  if (typeof lobby.spots_left === 'number') {
    return Math.max(0, lobby.spots_left);
  }
  const max = typeof lobby.max_players === 'number' ? lobby.max_players : 0;
  const count = typeof lobby.participant_count === 'number' ? lobby.participant_count : 0;
  return Math.max(0, max - count);
}

export function joinActionLabel(mode: unknown): string {
  return queueJoinMode(mode) === 'APPROVAL' ? 'Pedir para entrar' : 'Entrar';
}

/**
 * O dono só pode trocar a regra de entrada enquanto o lobby está `OPEN`/`FULL`
 * (`PATCH /closed-lobbies/{id}` no backend). Depois disso o controle não aparece.
 */
export function canEditQueueJoinMode(
  lobby:
    | {
        status?: unknown;
        viewer?: { is_owner?: boolean } | null;
      }
    | null
    | undefined,
): boolean {
  if (!lobby || lobby.viewer?.is_owner !== true) {
    return false;
  }
  return lobby.status === 'OPEN' || lobby.status === 'FULL';
}

/** Formatos com fila casual ativa; a sugestão nunca aparece para ranqueada. */
export function casualSuggestionFormats(entries: readonly QueueEntry[]): string[] {
  const formats: string[] = [];
  for (const entry of entries) {
    if (entry.mode !== 'casual' || entry.lobby || entry.closed_lobby) {
      continue;
    }
    if (typeof entry.format_id !== 'string' || entry.format_id.length === 0) {
      continue;
    }
    if (!formats.includes(entry.format_id)) {
      formats.push(entry.format_id);
    }
  }
  return formats;
}

function validSuggestion(value: unknown): value is ClosedLobbySummary {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const item = value as { id?: unknown; scheduled_start_at?: unknown };
  return typeof item.id === 'string' && typeof item.scheduled_start_at === 'string';
}

/** Lista tolerante: array puro ou `items`/`suggestions`/`lobbies`. */
export function suggestionItems(value: unknown): ClosedLobbySummary[] {
  const raw = value as ClosedLobbySuggestionsResponse | null | undefined;
  if (Array.isArray(raw)) {
    return raw.filter(validSuggestion);
  }
  if (!raw || typeof raw !== 'object') {
    return [];
  }
  const candidates = raw.items ?? raw.suggestions ?? raw.lobbies ?? [];
  return Array.isArray(candidates) ? candidates.filter(validSuggestion) : [];
}

function normalizeJoinRequest(item: unknown): ClosedLobbyJoinRequest | null {
  if (!item || typeof item !== 'object') {
    return null;
  }
  const row = item as ClosedLobbyJoinRequest & {
    person?: { user_id?: string } | null;
    user?: { user_id?: string } | null;
  };
  // O id do pedido é a chave de approve/decline: sem ele a linha é inútil.
  if (typeof row.id !== 'string' || row.id.length === 0) {
    return null;
  }
  const userId = row.user_id ?? row.person?.user_id ?? row.user?.user_id;
  return typeof userId === 'string' && userId.length > 0 ? { ...row, user_id: userId } : null;
}

export function joinRequestItems(value: unknown): ClosedLobbyJoinRequest[] {
  const raw = value as
    | unknown[]
    | {
        items?: unknown[];
        requests?: unknown[];
        join_requests?: unknown[];
      }
    | null
    | undefined;
  const candidates = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? (raw.items ?? raw.requests ?? raw.join_requests ?? [])
      : [];
  if (!Array.isArray(candidates)) {
    return [];
  }
  return candidates
    .map(normalizeJoinRequest)
    .filter((item): item is ClosedLobbyJoinRequest => item !== null);
}

export function joinRequestPerson(request: ClosedLobbyJoinRequest): {
  userId: string;
  name: string;
  tag: string;
} {
  const person = request.person ?? request.user ?? null;
  return {
    userId: request.user_id,
    name: person?.display_name ?? request.display_name ?? 'Jogador',
    tag: person?.tag ?? request.tag ?? '',
  };
}

export function closedLobbyErrorCopy(code: string | null | undefined, status?: number): string {
  switch (code) {
    case 'already_joined':
      return 'Você já está neste lobby.';
    case 'lobby_full':
      return 'As vagas deste lobby acabaram.';
    case 'insufficient_tickets':
      return 'Seu saldo de ingressos não cobre o mínimo desta quadra privada.';
    case 'already_requested':
    case 'join_request_exists':
    case 'duplicate_join_request':
    case 'join_request_already_pending':
      return 'Seu pedido já está com o dono do lobby.';
    case 'join_request_not_pending':
      return 'Este pedido já foi decidido.';
    case 'join_request_not_found':
      return 'Este pedido não existe mais.';
    case 'approval_required':
      return 'Este lobby exige aprovação do dono. Envie um pedido.';
    case 'join_mode_not_approval':
      return 'Este lobby não está mais sob aprovação.';
    case 'invalid_queue_join_mode':
      return 'Escolha uma regra de entrada válida para a fila.';
    case 'not_lobby_owner':
    case 'forbidden':
      return 'Só o dono do lobby pode fazer isso.';
    case 'lobby_not_open':
      return 'Este lobby não está mais aberto.';
    case 'lobby_cancelled':
      return 'Este lobby foi cancelado.';
    case 'closed_lobby_not_found':
      return 'Este lobby não existe mais.';
    case 'private_lobby_required':
      return 'Criar lobby fechado é benefício do passe.';
    case 'invalid_start_time':
      return 'Escolha um horário no futuro.';
    case 'invalid_format':
      return 'Este formato não está disponível.';
    case 'tickets_rule_unavailable':
      return 'A regra de ingressos desta quadra não está disponível agora.';
    case 'network_unavailable':
    case 'request_timeout':
      return 'Sem conexão. Tente novamente.';
    default:
      break;
  }
  if (status === 403) {
    return 'Você não tem permissão para esta ação.';
  }
  if (status === 409) {
    return 'O lobby mudou enquanto você decidia. Releia e tente novamente.';
  }
  return 'Não foi possível concluir a ação. Tente novamente.';
}

/** Data/hora local digitada no formulário; `null` quando inválida. */
export function localDateTime(date: string, time: string): Date | null {
  const value = new Date(`${date.trim()}T${time.trim()}:00`);
  return Number.isFinite(value.getTime()) ? value : null;
}
