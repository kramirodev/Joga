import type { ClosedLobbySummary } from '../api/types';

/**
 * Estado puro dos lobbies. O servidor aceita esporte, formato, tipo de quadra,
 * nível, modo e janela (`starts_after`/`starts_before`); cidade/região e local
 * não existem no contrato de `GET /closed-lobbies`, então a tela não inventa
 * esses filtros.
 */

export type LobbyTimeWindow = 'any' | '24h' | '7d';
export type LobbyCourtFilter = 'any' | 'PUBLIC' | 'PRIVATE';
export type LobbyLevelFilter = 'any' | 'beginner' | 'intermediate' | 'advanced';
export type LobbyModeFilter = 'all' | 'AUTO' | 'APPROVAL';

export type LobbyFilters = {
  sportId: string | null;
  window: LobbyTimeWindow;
  courtType: LobbyCourtFilter;
  level: LobbyLevelFilter;
  mode: LobbyModeFilter;
};

export const DEFAULT_LOBBY_FILTERS: LobbyFilters = {
  sportId: null,
  window: 'any',
  courtType: 'any',
  level: 'any',
  mode: 'all',
};

export const LOBBY_TIME_WINDOWS: { id: LobbyTimeWindow; label: string }[] = [
  { id: 'any', label: 'Qualquer horário' },
  { id: '24h', label: 'Próximas 24h' },
  { id: '7d', label: 'Próximos 7 dias' },
];

export const LOBBY_COURT_FILTERS: { id: LobbyCourtFilter; label: string }[] = [
  { id: 'any', label: 'Todas as quadras' },
  { id: 'PUBLIC', label: 'Pública' },
  { id: 'PRIVATE', label: 'Privada' },
];

export const LOBBY_LEVEL_FILTERS: { id: LobbyLevelFilter; label: string }[] = [
  { id: 'any', label: 'Todos os níveis' },
  { id: 'beginner', label: 'Iniciante' },
  { id: 'intermediate', label: 'Intermediário' },
  { id: 'advanced', label: 'Avançado' },
];

export const LOBBY_MODE_FILTERS: { id: LobbyModeFilter; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'AUTO', label: 'Entrar direto' },
  { id: 'APPROVAL', label: 'Pedir entrada' },
];

export type LobbyListParams = {
  sport_id?: string;
  court_type?: 'PUBLIC' | 'PRIVATE';
  level?: 'beginner' | 'intermediate' | 'advanced';
  starts_after?: string;
  starts_before?: string;
};

/** Janela real enviada ao servidor; "qualquer" não inventa data. */
export function lobbyWindowParams(
  window: LobbyTimeWindow,
  now: Date = new Date(),
): { starts_after?: string; starts_before?: string } {
  if (window === 'any') {
    return {};
  }
  const hours = window === '24h' ? 24 : 24 * 7;
  return {
    starts_after: now.toISOString(),
    starts_before: new Date(now.getTime() + hours * 3_600_000).toISOString(),
  };
}

/** Parâmetros reais aceitos por `GET /closed-lobbies`; nada fora do contrato. */
export function lobbyFilterParams(filters: LobbyFilters, now: Date = new Date()): LobbyListParams {
  return {
    ...(filters.sportId ? { sport_id: filters.sportId } : {}),
    ...(filters.courtType === 'any' ? {} : { court_type: filters.courtType }),
    ...(filters.level === 'any' ? {} : { level: filters.level }),
    ...lobbyWindowParams(filters.window, now),
  };
}

/** O modo é consultado no servidor; "todos" pede as duas listas paginadas. */
export function lobbyModesForFilter(mode: LobbyModeFilter): ('AUTO' | 'APPROVAL')[] {
  return mode === 'all' ? ['AUTO', 'APPROVAL'] : [mode];
}

export function lobbyModeLabel(mode: string): string {
  if (mode === 'AUTO') {
    return 'Entrar direto';
  }
  if (mode === 'APPROVAL') {
    return 'Pedir entrada';
  }
  if (mode === 'CLOSED') {
    return 'Só convidados';
  }
  return 'Lobby';
}

export function lobbyStatusLabel(status: string): string {
  if (status === 'OPEN') {
    return 'Aberto';
  }
  if (status === 'FULL') {
    return 'Cheio';
  }
  if (status === 'COURT_PENDING') {
    return 'Quadra em escolha';
  }
  if (status === 'CONFIRMED') {
    return 'Confirmado';
  }
  if (status === 'CANCELLED') {
    return 'Cancelado';
  }
  return status;
}

export function lobbyStatusTone(
  status: string,
): 'default' | 'lime' | 'blue' | 'green' | 'orange' | 'red' {
  if (status === 'OPEN') {
    return 'lime';
  }
  if (status === 'FULL') {
    return 'orange';
  }
  if (status === 'CONFIRMED') {
    return 'green';
  }
  if (status === 'CANCELLED') {
    return 'red';
  }
  return 'default';
}

export function lobbyLevelLabel(level: string): string {
  if (level === 'beginner') {
    return 'Iniciante';
  }
  if (level === 'advanced') {
    return 'Avançado';
  }
  if (level === 'intermediate') {
    return 'Intermediário';
  }
  return level;
}

export function lobbyCourtLabel(courtType: string): string {
  if (courtType === 'PUBLIC') {
    return 'Quadra pública';
  }
  if (courtType === 'PRIVATE') {
    return 'Quadra privada';
  }
  return 'Quadra';
}

export function lobbySplitLabel(split: string): string {
  if (split === 'OWNER_100') {
    return 'Dono paga 100%';
  }
  if (split === 'OWNER_50') {
    return 'Dono paga 50%';
  }
  if (split === 'ALL') {
    return 'Rateio entre todos';
  }
  return 'Divisão a combinar';
}

export function lobbyRequestStatusLabel(status: string): string {
  if (status === 'PENDING') {
    return 'Pedido pendente';
  }
  if (status === 'APPROVED') {
    return 'Pedido aprovado';
  }
  if (status === 'DECLINED') {
    return 'Pedido recusado';
  }
  if (status === 'CANCELLED') {
    return 'Pedido retirado';
  }
  return status;
}

/**
 * Memória local por conta dos lobbies que o servidor já devolveu para o
 * jogador. Não é fonte de verdade: serve só para reconsultar por id um lobby
 * que saiu da lista de sugestões (cheio, fechado ou já iniciado). O detalhe
 * atualizado continua vindo do servidor.
 */
const rememberedByUser = new Map<string, Set<string>>();

export function rememberLobbyForUser(userId: string, lobbyId: string): void {
  const current = rememberedByUser.get(userId) ?? new Set<string>();
  current.add(lobbyId);
  rememberedByUser.set(userId, current);
}

export function forgetLobbyForUser(userId: string, lobbyId: string): void {
  rememberedByUser.get(userId)?.delete(lobbyId);
}

export function rememberedLobbiesForUser(userId: string): string[] {
  return [...(rememberedByUser.get(userId) ?? [])];
}

/** Só estes lobbies podem ser descobertos e entrar pela fila casual. */
export function discoverableLobby(lobby: ClosedLobbySummary): boolean {
  return (
    (lobby.queue_join_mode === 'AUTO' || lobby.queue_join_mode === 'APPROVAL') &&
    lobby.status === 'OPEN' &&
    lobby.spots_left > 0
  );
}

export function lobbySpotsLabel(lobby: ClosedLobbySummary): string {
  if (lobby.spots_left <= 0) {
    return 'Sem vagas';
  }
  return lobby.spots_left === 1 ? '1 vaga' : `${lobby.spots_left} vagas`;
}

/** Junta páginas de modos diferentes sem duplicar e ordena pelo início. */
export function mergeLobbies(pages: ClosedLobbySummary[][]): ClosedLobbySummary[] {
  const byId = new Map<string, ClosedLobbySummary>();
  for (const page of pages) {
    for (const lobby of page) {
      if (!byId.has(lobby.id)) {
        byId.set(lobby.id, lobby);
      }
    }
  }
  return [...byId.values()].sort((left, right) => {
    const leftAt = new Date(left.scheduled_start_at).getTime();
    const rightAt = new Date(right.scheduled_start_at).getTime();
    if (leftAt !== rightAt) {
      return leftAt - rightAt;
    }
    return left.id.localeCompare(right.id);
  });
}

/** Texto curto e acionável para os erros estáveis do backend. */
export function lobbyErrorCopy(code: string): string {
  if (code === 'lobby_key_required') {
    return 'Sem Chave de Lobby para abrir à fila. Crie só de convidados (grátis) ou ganhe uma chave no passe.';
  }
  if (code === 'active_lobby_exists') {
    return 'Você já tem um lobby ativo. Cancele o atual para criar outro.';
  }
  if (code === 'lobby_full') {
    return 'O lobby encheu. Atualize a lista para ver outras vagas.';
  }
  if (code === 'approval_required') {
    return 'Este lobby aprova pedidos. Peça entrada e aguarde o dono.';
  }
  if (code === 'already_joined') {
    return 'Você já está neste lobby.';
  }
  if (code === 'insufficient_tickets') {
    return 'Saldo de ingressos insuficiente para a quadra privada.';
  }
  if (code === 'invalid_start_time') {
    return 'Data ou horário inválidos. Escolha um horário futuro.';
  }
  if (code === 'invalid_format') {
    return 'Este formato não aceita lobby. Escolha outro esporte ou formato.';
  }
  if (code === 'lobby_cancelled') {
    return 'Este lobby foi cancelado.';
  }
  if (code === 'lobby_not_open') {
    return 'Este lobby não aceita mais entrada.';
  }
  if (code === 'not_member') {
    return 'Você não está mais neste lobby.';
  }
  if (code === 'owner_cannot_leave') {
    return 'O dono não pode sair. Cancele o lobby para encerrá-lo.';
  }
  if (code === 'not_lobby_owner') {
    return 'Só o dono do lobby pode fazer isso.';
  }
  if (code === 'confirmed_lobby') {
    return 'Este lobby já foi confirmado e não pode ser cancelado por aqui.';
  }
  if (code === 'join_request_already_pending') {
    return 'Seu pedido já está pendente. Aguarde a resposta do dono.';
  }
  if (code === 'join_request_not_pending') {
    return 'Este pedido não está mais pendente.';
  }
  if (code === 'join_request_not_found') {
    return 'Este pedido não existe mais.';
  }
  if (code === 'join_mode_not_approval') {
    return 'Este lobby não usa aprovação de pedidos.';
  }
  if (code === 'closed_lobby_not_found') {
    return 'Este lobby não existe mais.';
  }
  if (code === 'tickets_rule_unavailable') {
    return 'O preço em ingressos deste formato está indisponível agora.';
  }
  if (code === 'network_unavailable' || code === 'request_timeout') {
    return 'Sem conexão com o servidor. Tente de novo.';
  }
  return 'Não foi possível agora. Tente de novo.';
}
