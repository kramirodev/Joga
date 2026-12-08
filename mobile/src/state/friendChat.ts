import type { FriendChatMessage, FriendChatMessagesPage } from '../api/types';

/**
 * Regras puras do chat 1:1 entre amigos.
 *
 * A tela mistura três fontes da mesma mensagem: a página da API, o evento do
 * WebSocket e a bolha otimista ainda sem id. Nada aqui decide autorização; só
 * junta, deduplica e ordena por id do servidor e cuida do cursor de paginação.
 */

export type FriendChatRowStatus = 'sent' | 'sending' | 'failed';

export type FriendChatRow = {
  /** Chave estável da lista: id do servidor ou id temporário do envio. */
  key: string;
  serverId: string | null;
  senderId: string;
  body: string;
  createdAt: string;
  status: FriendChatRowStatus;
  /** Mantida entre tentativas para o servidor devolver o mesmo resultado. */
  idempotencyKey?: string;
  errorText?: string;
};

/** Intervalo do polling de segurança enquanto a conversa está focada. */
export const FRIEND_CHAT_POLL_MS = 8_000;

export function isFriendChatMessage(value: unknown): value is FriendChatMessage {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.chat_id === 'string' &&
    typeof candidate.sender_id === 'string' &&
    typeof candidate.body === 'string' &&
    typeof candidate.created_at === 'string'
  );
}

/** Lê `event.data` do WS sem confiar no formato além do contrato. */
export function friendChatMessageFromEvent(value: unknown): FriendChatMessage | null {
  return isFriendChatMessage(value) ? value : null;
}

export function friendChatRowFromMessage(message: FriendChatMessage): FriendChatRow {
  return {
    key: message.id,
    serverId: message.id,
    senderId: message.sender_id,
    body: message.body,
    createdAt: message.created_at,
    status: 'sent',
  };
}

export function friendChatRowsFromMessages(
  messages: readonly FriendChatMessage[],
): FriendChatRow[] {
  return messages.map(friendChatRowFromMessage).sort(compareFriendChatRows);
}

/**
 * Ordem cronológica com desempate estável. Datas inválidas não derrubam a
 * lista: vão para o começo e o id decide a posição relativa.
 */
export function compareFriendChatRows(left: FriendChatRow, right: FriendChatRow): number {
  const leftTime = Date.parse(left.createdAt);
  const rightTime = Date.parse(right.createdAt);
  const leftValue = Number.isNaN(leftTime) ? 0 : leftTime;
  const rightValue = Number.isNaN(rightTime) ? 0 : rightTime;
  if (leftValue !== rightValue) {
    return leftValue - rightValue;
  }
  return left.key.localeCompare(right.key);
}

function rowKey(row: FriendChatRow): string {
  return row.serverId ?? row.key;
}

/**
 * Une mensagens confirmadas, do WS e bolhas otimistas. O mesmo `id` do servidor
 * nunca duplica; uma confirmação sempre substitui a versão local equivalente.
 */
export function mergeFriendChatRows(
  existing: readonly FriendChatRow[],
  incoming: readonly FriendChatRow[],
): FriendChatRow[] {
  const merged = new Map<string, FriendChatRow>();
  const add = (row: FriendChatRow) => {
    const id = rowKey(row);
    const current = merged.get(id);
    if (!current) {
      merged.set(id, row);
      return;
    }
    // Nunca rebaixa uma mensagem confirmada para "enviando" por causa de uma
    // resposta antiga; a confirmação mais recente vence.
    if (current.serverId !== null && row.serverId === null) {
      return;
    }
    merged.set(id, row);
  };
  for (const row of existing) {
    add(row);
  }
  for (const row of incoming) {
    add(row);
  }
  return [...merged.values()].sort(compareFriendChatRows);
}

export function mergeFriendChatMessages(
  existing: readonly FriendChatRow[],
  messages: readonly FriendChatMessage[],
): FriendChatRow[] {
  return mergeFriendChatRows(existing, friendChatRowsFromMessages(messages));
}

/** Insere ou substitui uma bolha local sem duplicar pela chave. */
export function insertFriendChatRow(
  rows: readonly FriendChatRow[],
  row: FriendChatRow,
): FriendChatRow[] {
  return mergeFriendChatRows(
    rows.filter((item) => item.key !== row.key),
    [row],
  );
}

/**
 * O POST voltou com a mensagem real. A bolha local sai mesmo que o WS já tenha
 * entregado a confirmação antes da resposta.
 */
export function reconcileFriendChatSend(
  rows: readonly FriendChatRow[],
  localKey: string,
  saved: FriendChatMessage,
): FriendChatRow[] {
  return mergeFriendChatMessages(
    rows.filter((row) => row.key !== localKey && row.serverId !== saved.id),
    [saved],
  );
}

export function markFriendChatSendFailed(
  rows: readonly FriendChatRow[],
  localKey: string,
  errorText: string,
): FriendChatRow[] {
  return rows.map((row) => (row.key === localKey ? { ...row, status: 'failed', errorText } : row));
}

/** Repetição usa a mesma `Idempotency-Key`, então o servidor não duplica. */
export function markFriendChatSendRetrying(
  rows: readonly FriendChatRow[],
  localKey: string,
): FriendChatRow[] {
  return rows.map((row) =>
    row.key === localKey ? { ...row, status: 'sending', errorText: undefined } : row,
  );
}

/** Primeira página: o cursor já vem pronto do servidor (ou nulo no fim). */
export function initialFriendChatCursor(page: FriendChatMessagesPage): string | null {
  if (page.messages.length === 0) {
    return null;
  }
  return page.next_cursor ?? null;
}

/**
 * Cursor da próxima página antiga. Para quando não há mais mensagens, quando o
 * servidor repete o mesmo cursor (evita laço) ou quando a página veio vazia.
 */
export function advanceFriendChatCursor(
  previous: string | null,
  page: FriendChatMessagesPage,
): string | null {
  if (page.messages.length === 0) {
    return null;
  }
  const next = page.next_cursor ?? null;
  if (!next || next === previous) {
    return null;
  }
  return next;
}

/** Junta uma página antiga preservando o que já está na tela. */
export function mergeFriendChatPage(
  rows: readonly FriendChatRow[],
  page: FriendChatMessagesPage,
): FriendChatRow[] {
  return mergeFriendChatMessages(rows, page.messages);
}

/** Uma linha da lista de conversas, com o prefixo de quem enviou. */
export function friendChatPreview(
  message: FriendChatMessage | null,
  selfUserId?: string | null,
  max = 80,
): string {
  if (!message) {
    return 'Nenhuma mensagem ainda.';
  }
  const text = message.body.replace(/\s+/g, ' ').trim() || 'Mensagem';
  const prefix = selfUserId && message.sender_id === selfUserId ? 'Você: ' : '';
  const limit = Math.max(1, Math.floor(max));
  const chars = [...text];
  const clipped = chars.length > limit ? `${chars.slice(0, limit - 1).join('')}…` : text;
  return `${prefix}${clipped}`;
}

const FRIEND_CHAT_ERROR_COPY: Record<string, string> = {
  friend_chat_not_found:
    'Esta conversa não está disponível. A amizade pode ter mudado ou há um bloqueio.',
  invalid_message: 'A mensagem precisa ter de 1 a 2.000 caracteres.',
  invalid_cursor: 'Não foi possível carregar mensagens anteriores agora.',
  rate_limited: 'Muitas mensagens em pouco tempo. Aguarde um pouco e tente de novo.',
  idempotency_conflict: 'Não foi possível confirmar o envio. Tente de novo.',
  idempotency_in_progress: 'Sua mensagem ainda está sendo enviada.',
  missing_idempotency_key: 'Não foi possível enviar agora. Tente de novo.',
  invalid_idempotency_key: 'Não foi possível enviar agora. Tente de novo.',
  network_unavailable: 'Sem conexão. Verifique sua internet e tente de novo.',
  request_timeout: 'O envio demorou demais. Tente de novo.',
};

const FRIEND_CHAT_ERROR_FALLBACK = 'Não foi possível agora. Tente de novo.';

export function friendChatErrorCopy(code: string | null | undefined): string {
  if (!code) {
    return FRIEND_CHAT_ERROR_FALLBACK;
  }
  return FRIEND_CHAT_ERROR_COPY[code] ?? FRIEND_CHAT_ERROR_FALLBACK;
}
