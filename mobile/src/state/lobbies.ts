import type { Availability, ClosedLobbySummary } from '../api/types';

/**
 * Estado puro dos lobbies. O servidor aceita esporte, formato, tipo de quadra,
 * nível, modo e janela (`starts_after`/`starts_before`); cidade/região e local
 * não existem no contrato de `GET /closed-lobbies`, então a tela não inventa
 * esses filtros.
 *
 * O horário tem duas formas: uma janela própria (dia + início/fim) ou as
 * janelas de disponibilidade que já estão no perfil do jogador. As duas viram
 * um par `starts_after`/`starts_before`; o perfil vira o envelope da semana e
 * a tela confere cada lobby contra cada janela para não mostrar falso positivo.
 */

export type LobbyTimeFilter =
  | { mode: 'off' }
  | { mode: 'custom'; date: string; start: string; end: string }
  | { mode: 'profile' };

export type LobbyCourtFilter = 'any' | 'PUBLIC' | 'PRIVATE';
export type LobbyLevelFilter = 'any' | 'beginner' | 'intermediate' | 'advanced';
export type LobbyModeFilter = 'all' | 'AUTO' | 'APPROVAL';

export type LobbyFilters = {
  sportId: string | null;
  time: LobbyTimeFilter;
  courtType: LobbyCourtFilter;
  level: LobbyLevelFilter;
  mode: LobbyModeFilter;
};

export const DEFAULT_LOBBY_FILTERS: LobbyFilters = {
  sportId: null,
  time: { mode: 'off' },
  courtType: 'any',
  level: 'any',
  mode: 'all',
};

/** Fuso usado pela disponibilidade e pela janela própria do lobby. */
export const LOBBY_TIME_ZONE = 'America/Sao_Paulo';

/** Horizonte do filtro "horário do perfil": a semana corrente, em dias. */
export const LOBBY_PROFILE_HORIZON_DAYS = 7;

export const LOBBY_TIME_FILTERS: { id: 'custom' | 'profile'; label: string }[] = [
  { id: 'custom', label: 'Janela própria' },
  { id: 'profile', label: 'Horário do perfil' },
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

export type LobbyTimeRange = { after: Date; before: Date };

type DateParts = { year: number; month: number; day: number };
type WallClock = { hours: number; minutes: number };

function parseDateKey(value: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function parseWallClock(value: string): WallClock | null {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) {
    return null;
  }
  return { hours, minutes };
}

function clockMinutes(clock: WallClock): number {
  return clock.hours * 60 + clock.minutes;
}

function shiftDateKey(dateKey: string, days: number): string | null {
  const date = parseDateKey(dateKey);
  if (!date) {
    return null;
  }
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(
    shifted.getUTCDate(),
  ).padStart(2, '0')}`;
}

/** Dia da semana ISO de uma data de calendário: segunda = 1 … domingo = 7. */
function isoWeekday(dateKey: string): number | null {
  const date = parseDateKey(dateKey);
  if (!date) {
    return null;
  }
  const day = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
  return ((day + 6) % 7) + 1;
}

/**
 * Deslocamento do fuso no instante informado, em ms. Lido do `Intl`, a mesma
 * fonte que o resto do app usa para exibir horário — nunca de uma tabela fixa.
 */
function timeZoneOffsetMs(instant: Date, timeZone: string): number | null {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const values: Record<string, string> = {};
    for (const part of formatter.formatToParts(instant)) {
      if (part.type !== 'literal') {
        values[part.type] = part.value;
      }
    }
    const wall = Date.UTC(
      Number(values.year),
      Number(values.month) - 1,
      Number(values.day),
      Number(values.hour) % 24,
      Number(values.minute),
      Number(values.second),
    );
    if (!Number.isFinite(wall)) {
      return null;
    }
    return wall - Math.floor(instant.getTime() / 1000) * 1000;
  } catch {
    return null;
  }
}

/**
 * Converte `AAAA-MM-DD` + `HH:MM` no fuso informado para o instante UTC.
 *
 * Faz duas passadas no deslocamento para acertar a virada de horário de verão:
 * o primeiro palpite pode cair no lado errado da troca. Texto ou fuso inválido
 * devolve `null` em vez de inventar data.
 */
export function zonedWallClockToInstant(
  dateKey: string,
  clock: string,
  timeZone: string = LOBBY_TIME_ZONE,
): Date | null {
  const date = parseDateKey(dateKey);
  const time = parseWallClock(clock);
  if (!date || !time) {
    return null;
  }
  const wall = Date.UTC(date.year, date.month - 1, date.day, time.hours, time.minutes, 0, 0);
  const offset = timeZoneOffsetMs(new Date(wall), timeZone);
  if (offset === null) {
    return null;
  }
  let instant = wall - offset;
  const corrected = timeZoneOffsetMs(new Date(instant), timeZone);
  if (corrected !== null && corrected !== offset) {
    instant = wall - corrected;
  }
  return new Date(instant);
}

/** Data de hoje (`AAAA-MM-DD`) no fuso informado; `null` se o fuso for inválido. */
export function todayKeyInZone(
  timeZone: string = LOBBY_TIME_ZONE,
  now: Date = new Date(),
): string | null {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const values: Record<string, string> = {};
    for (const part of formatter.formatToParts(now)) {
      if (part.type !== 'literal') {
        values[part.type] = part.value;
      }
    }
    const key = `${values.year}-${values.month}-${values.day}`;
    return parseDateKey(key) ? key : null;
  } catch {
    return null;
  }
}

/** Fim antes do início vale para o dia seguinte (ex.: 22:00–02:00). */
function windowRange(
  dateKey: string,
  start: string,
  end: string,
  timeZone: string,
): LobbyTimeRange | null {
  const startClock = parseWallClock(start);
  const endClock = parseWallClock(end);
  if (!startClock || !endClock) {
    return null;
  }
  const after = zonedWallClockToInstant(dateKey, start, timeZone);
  if (!after) {
    return null;
  }
  let before: Date | null;
  if (clockMinutes(endClock) > clockMinutes(startClock)) {
    before = zonedWallClockToInstant(dateKey, end, timeZone);
  } else {
    const nextDay = shiftDateKey(dateKey, 1);
    before = nextDay ? zonedWallClockToInstant(nextDay, end, timeZone) : null;
  }
  if (!before || before.getTime() <= after.getTime()) {
    return null;
  }
  return { after, before };
}

/** Janela própria escolhida na tela; `null` enquanto dia/horários não fecharem. */
export function lobbyCustomRange(time: {
  date: string;
  start: string;
  end: string;
}): LobbyTimeRange | null {
  return windowRange(time.date, time.start, time.end, LOBBY_TIME_ZONE);
}

/**
 * Próximas ocorrências das janelas do perfil, uma por dia compatível dentro do
 * horizonte. Serve para o envelope enviado ao servidor e para conferir cada
 * lobby; janelas que já terminaram ficam de fora.
 */
export function profileWindowRanges(
  availability: Availability[],
  now: Date = new Date(),
): LobbyTimeRange[] {
  const ranges: LobbyTimeRange[] = [];
  for (const window of availability) {
    const timeZone = window.timezone || LOBBY_TIME_ZONE;
    const today = todayKeyInZone(timeZone, now);
    if (!today) {
      continue;
    }
    for (let offset = 0; offset < LOBBY_PROFILE_HORIZON_DAYS; offset += 1) {
      const dateKey = shiftDateKey(today, offset);
      if (!dateKey || isoWeekday(dateKey) !== window.weekday) {
        continue;
      }
      const range = windowRange(dateKey, window.start_time, window.end_time, timeZone);
      if (range && range.before.getTime() > now.getTime()) {
        ranges.push(range);
      }
    }
  }
  return ranges;
}

/** Envelope da disponibilidade do perfil; uma única faixa para o servidor. */
export function lobbyProfileRange(
  availability: Availability[],
  now: Date = new Date(),
): LobbyTimeRange | null {
  const ranges = profileWindowRanges(availability, now);
  if (ranges.length === 0) {
    return null;
  }
  let after = ranges[0].after;
  let before = ranges[0].before;
  for (const range of ranges.slice(1)) {
    if (range.after.getTime() < after.getTime()) {
      after = range.after;
    }
    if (range.before.getTime() > before.getTime()) {
      before = range.before;
    }
  }
  const from = Math.max(after.getTime(), now.getTime());
  return { after: new Date(from), before };
}

export type LobbyListParams = {
  sport_id?: string;
  court_type?: 'PUBLIC' | 'PRIVATE';
  level?: 'beginner' | 'intermediate' | 'advanced';
  starts_after?: string;
  starts_before?: string;
};

/** Faixa de horário efetiva dos filtros; "sem filtro" não inventa data. */
export function lobbyTimeRange(
  time: LobbyTimeFilter,
  now: Date = new Date(),
  availability: Availability[] = [],
): LobbyTimeRange | null {
  if (time.mode === 'off') {
    return null;
  }
  if (time.mode === 'custom') {
    return lobbyCustomRange(time);
  }
  return lobbyProfileRange(availability, now);
}

/** Janela real enviada ao servidor; "horário livre" não inventa data. */
export function lobbyTimeParams(
  time: LobbyTimeFilter,
  now: Date = new Date(),
  availability: Availability[] = [],
): { starts_after?: string; starts_before?: string } {
  const range = lobbyTimeRange(time, now, availability);
  if (!range) {
    return {};
  }
  return {
    starts_after: range.after.toISOString(),
    starts_before: range.before.toISOString(),
  };
}

/** Parâmetros reais aceitos por `GET /closed-lobbies`; nada fora do contrato. */
export function lobbyFilterParams(
  filters: LobbyFilters,
  now: Date = new Date(),
  availability: Availability[] = [],
): LobbyListParams {
  return {
    ...(filters.sportId ? { sport_id: filters.sportId } : {}),
    ...(filters.courtType === 'any' ? {} : { court_type: filters.courtType }),
    ...(filters.level === 'any' ? {} : { level: filters.level }),
    ...lobbyTimeParams(filters.time, now, availability),
  };
}

/**
 * O servidor recebe o envelope da semana; esta conferência impede que um lobby
 * fora das janelas do perfil apareça só por cair entre a primeira e a última.
 */
export function lobbyInTimeRanges(startsAt: string, ranges: LobbyTimeRange[]): boolean {
  const start = new Date(startsAt).getTime();
  if (!Number.isFinite(start)) {
    return false;
  }
  return ranges.some((range) => start >= range.after.getTime() && start < range.before.getTime());
}

export function lobbyMatchesTime(
  time: LobbyTimeFilter,
  startsAt: string,
  availability: Availability[],
  now: Date = new Date(),
): boolean {
  if (time.mode !== 'profile') {
    return true;
  }
  return lobbyInTimeRanges(startsAt, profileWindowRanges(availability, now));
}

/** Um filtro de horário só conta quando produz uma faixa válida. */
export function lobbyTimeFilterActive(time: LobbyTimeFilter): boolean {
  if (time.mode === 'off') {
    return false;
  }
  if (time.mode === 'profile') {
    return true;
  }
  return lobbyCustomRange(time) !== null;
}

/** Quantos filtros estão ativos; alimenta o contador da linha "Filtros". */
export function lobbyActiveFilterCount(filters: LobbyFilters): number {
  let count = 0;
  if (filters.sportId !== null) {
    count += 1;
  }
  if (lobbyTimeFilterActive(filters.time)) {
    count += 1;
  }
  if (filters.courtType !== 'any') {
    count += 1;
  }
  if (filters.level !== 'any') {
    count += 1;
  }
  if (filters.mode !== 'all') {
    count += 1;
  }
  return count;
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
    return 'Sem conexão. Tente de novo.';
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
