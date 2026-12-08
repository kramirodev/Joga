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

export type LobbyFailureKind =
  'unavailable' | 'network' | 'validation' | 'conflict' | 'auth' | 'unknown';

export type LobbyCreateFailure = {
  /** Código estável do servidor; nunca é exibido ao usuário. */
  code: string;
  kind: LobbyFailureKind;
  message: string;
  /** Vale a pena repetir a mesma requisição sem mudar o formulário. */
  retry: boolean;
  cta?: 'keys' | 'lobbies';
};

const LOBBY_CREATE_UNAVAILABLE =
  'Criar lobby não está disponível nesta versão. Tente de novo mais tarde.';
const LOBBY_CREATE_NETWORK = 'Sem conexão com o serviço agora. Verifique a rede e tente de novo.';
const LOBBY_CREATE_VALIDATION = 'Revise data, horário, duração e formato e tente de novo.';
const LOBBY_CREATE_UNKNOWN = 'Não foi possível criar o lobby. Tente de novo em instantes.';

const LOBBY_CREATE_ERRORS: Record<
  string,
  { kind: LobbyFailureKind; message: string; retry: boolean; cta?: 'keys' | 'lobbies' }
> = {
  lobby_key_required: {
    kind: 'conflict',
    message:
      'Sem Chave de Lobby para abrir à fila. Crie só de convidados (grátis) ou ganhe uma chave no passe.',
    retry: false,
    cta: 'keys',
  },
  active_lobby_exists: {
    kind: 'conflict',
    message: 'Você já tem um lobby ativo. Cancele o atual para criar outro.',
    retry: false,
    cta: 'lobbies',
  },
  invalid_start_time: {
    kind: 'validation',
    message: 'Data ou horário inválidos. Escolha um horário futuro, em slots de 30 min.',
    retry: true,
  },
  invalid_duration: {
    kind: 'validation',
    message: 'A duração precisa ficar entre 1 e 240 minutos.',
    retry: true,
  },
  insufficient_tickets: {
    kind: 'conflict',
    message: 'Saldo de ingressos insuficiente para a quadra privada.',
    retry: false,
  },
  lobby_full: {
    kind: 'conflict',
    message: 'Este lobby já encheu. Atualize a lista para ver outras vagas.',
    retry: false,
  },
  invalid_format: {
    kind: 'validation',
    message: 'Este formato não aceita lobby. Escolha outro esporte ou formato.',
    retry: true,
  },
  format_not_found: {
    kind: 'validation',
    message: 'O formato escolhido saiu do catálogo. Volte e escolha outro.',
    retry: false,
  },
  invalid_level: {
    kind: 'validation',
    message: 'Nível inválido para este formato. Escolha outro nível.',
    retry: true,
  },
  invalid_court_type: {
    kind: 'validation',
    message: 'Quadra privada ainda não está disponível no JOGA. Escolha quadra pública.',
    retry: false,
  },
  private_court_unavailable: {
    kind: 'validation',
    message: 'Quadra privada ainda não está disponível no JOGA. Escolha quadra pública.',
    retry: false,
  },
  invalid_queue_join_mode: {
    kind: 'validation',
    message: 'Modo de entrada inválido. Escolha convidados, entrada direta ou aprovação.',
    retry: true,
  },
  invalid_payment_split: {
    kind: 'validation',
    message: 'Divisão de pagamento inválida. Na beta, quadra pública não tem cobrança.',
    retry: false,
  },
  lobby_creation_disabled: {
    kind: 'unavailable',
    message: LOBBY_CREATE_UNAVAILABLE,
    retry: false,
  },
  closed_lobbies_disabled: {
    kind: 'unavailable',
    message: LOBBY_CREATE_UNAVAILABLE,
    retry: false,
  },
  feature_disabled: {
    kind: 'unavailable',
    message: LOBBY_CREATE_UNAVAILABLE,
    retry: false,
  },
  endpoint_unavailable: {
    kind: 'unavailable',
    message: LOBBY_CREATE_UNAVAILABLE,
    retry: false,
  },
  not_implemented: {
    kind: 'unavailable',
    message: LOBBY_CREATE_UNAVAILABLE,
    retry: false,
  },
  rate_limited: {
    kind: 'network',
    message: 'Muitas tentativas em pouco tempo. Espere alguns segundos e tente de novo.',
    retry: true,
  },
  too_many_requests: {
    kind: 'network',
    message: 'Muitas tentativas em pouco tempo. Espere alguns segundos e tente de novo.',
    retry: true,
  },
  validation_error: {
    kind: 'validation',
    message: LOBBY_CREATE_VALIDATION,
    retry: true,
  },
  invalid_request: {
    kind: 'validation',
    message: LOBBY_CREATE_VALIDATION,
    retry: true,
  },
  unprocessable_entity: {
    kind: 'validation',
    message: LOBBY_CREATE_VALIDATION,
    retry: true,
  },
  unauthorized: {
    kind: 'auth',
    message: 'Sua sessão expirou. Entre de novo para criar o lobby.',
    retry: false,
  },
  session_expired: {
    kind: 'auth',
    message: 'Sua sessão expirou. Entre de novo para criar o lobby.',
    retry: false,
  },
  account_suspended: {
    kind: 'auth',
    message: 'Sua conta está suspensa e não pode criar lobbies agora.',
    retry: false,
  },
  forbidden: {
    kind: 'auth',
    message: 'Sua conta não pode criar lobbies agora.',
    retry: false,
  },
  network_unavailable: {
    kind: 'network',
    message: LOBBY_CREATE_NETWORK,
    retry: true,
  },
  request_timeout: {
    kind: 'network',
    message: LOBBY_CREATE_NETWORK,
    retry: true,
  },
};

/**
 * Traduz a falha de criação de lobby em copy + próxima ação.
 *
 * A ordem importa: código estável do servidor primeiro; depois o status HTTP
 * (404/405/501 = recurso que não existe nesta versão, não erro de rede); depois
 * rede/limite/5xx e, por fim, validação genérica e desconhecido. Nunca expõe o
 * código cru e nunca "conserta" no cliente uma decisão do servidor.
 */
export function lobbyCreateFailure(code: string, status = 0): LobbyCreateFailure {
  const known = LOBBY_CREATE_ERRORS[code];
  if (known) {
    return { code, ...known };
  }
  if (status === 404 || status === 405 || status === 410 || status === 501) {
    return { code, kind: 'unavailable', message: LOBBY_CREATE_UNAVAILABLE, retry: false };
  }
  if (status === 401 || status === 403) {
    return {
      code,
      kind: 'auth',
      message: 'Sua sessão expirou. Entre de novo para criar o lobby.',
      retry: false,
    };
  }
  if (status === 0 || status === 429 || status >= 500) {
    return { code, kind: 'network', message: LOBBY_CREATE_NETWORK, retry: true };
  }
  if (status === 400 || status === 409 || status === 422) {
    return { code, kind: 'validation', message: LOBBY_CREATE_VALIDATION, retry: true };
  }
  return { code, kind: 'unknown', message: LOBBY_CREATE_UNKNOWN, retry: true };
}
