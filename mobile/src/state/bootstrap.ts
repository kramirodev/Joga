/**
 * Mapeamento puro de `GET /me/bootstrap` para o estado da home.
 *
 * O contrato é versionado (`schema_version=1`) e tolerante por bloco. Aqui não
 * há I/O: traduzimos a resposta para um patch e mostramos como cada bloco
 * indisponível preserva o estado anterior em vez de zerar dado bom.
 *
 * O bootstrap é um snapshot, não a fonte detalhada: extrato da carteira, lotes,
 * tickets, lista paginada de notificações, níveis da trilha e missões continuam
 * vindo das rotas específicas sob demanda.
 */

import type {
  Badge,
  BootstrapEquippedBadge,
  BootstrapPrivacySummary,
  BootstrapProgressSummary,
  BootstrapSeasonPassSummary,
  BootstrapView,
  BootstrapWalletSummary,
  Profile,
  Progress,
  QueueEntry,
  SeasonPassState,
  Track,
  Wallet,
} from '../api/types';

export type BootstrapFallbackReason =
  'schema_version' | 'invalid_payload' | 'no_blocks' | 'http_404' | 'request_failed';

export type BootstrapResolution =
  { kind: 'apply'; view: BootstrapView } | { kind: 'fallback'; reason: BootstrapFallbackReason };

export type BootstrapTrackSummary = Pick<Track, 'season' | 'xp_total' | 'level'>;

export type BootstrapQueueSnapshot = {
  state: 'idle' | 'waiting' | 'matched';
  waitingCount: number;
  matchedCount: number;
  currentMatch: QueueEntry | null;
};

export type BootstrapPatch = {
  profile?: Profile;
  wallet?: BootstrapWalletSummary;
  lobbyKeysBalance?: number;
  progress?: Progress;
  track?: BootstrapTrackSummary;
  equippedBadges?: Badge[];
  seasonPass?: BootstrapSeasonPassSummary;
  unreadNotifications?: number;
  privacy?: BootstrapPrivacySummary | null;
};

/** Estado mínimo da home que o bootstrap cobre. */
export type BootstrapHomeState = {
  profile: Profile | null;
  wallet: Wallet | null;
  lobbyKeysBalance: number | null;
  progress: Progress | null;
  track: Track | null;
  badges: Badge[];
  seasonPass: SeasonPassState | null;
  unreadNotifications: number;
  privacy: BootstrapPrivacySummary | null;
};

const BLOCK_KEYS = [
  'profile',
  'wallet',
  'lobby_keys',
  'progress',
  'season_pass',
  'queue',
  'notifications',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Status HTTP que não fala o contrato novo cai no caminho antigo. */
export function bootstrapErrorReason(status: number | null | undefined): BootstrapFallbackReason {
  return status === 404 ? 'http_404' : 'request_failed';
}

/**
 * Decide entre aplicar o snapshot e cair no caminho antigo.
 *
 * - `schema_version` diferente de 1 (ou ausente) é desconhecido: fallback.
 * - Bloco faltando/inválido é payload inesperado: fallback.
 * - Nenhum bloco utilizável (todos `available=false`) equivale a falhar antes
 *   de qualquer bloco: fallback para não abrir a home vazia.
 */
export function resolveBootstrap(payload: unknown): BootstrapResolution {
  if (!isRecord(payload)) {
    return { kind: 'fallback', reason: 'invalid_payload' };
  }
  if (payload.schema_version !== 1) {
    return { kind: 'fallback', reason: 'schema_version' };
  }

  const blocks = BLOCK_KEYS.map((key) => payload[key]);
  const valid = blocks.every((block) => isRecord(block) && typeof block.available === 'boolean');
  if (!valid) {
    return { kind: 'fallback', reason: 'invalid_payload' };
  }

  const anyAvailable = blocks.some(
    (block) => isRecord(block) && block.available === true && block.data != null,
  );
  if (!anyAvailable) {
    return { kind: 'fallback', reason: 'no_blocks' };
  }

  return { kind: 'apply', view: payload as unknown as BootstrapView };
}

function blockData<T>(block: { available: boolean; data: T | null } | undefined): T | null {
  if (!block || block.available !== true || block.data == null) {
    return null;
  }
  return block.data;
}

function toProgress(summary: BootstrapProgressSummary): Progress {
  return {
    season: summary.season,
    xp_total: summary.xp_total,
    level: summary.level,
    tier: summary.tier,
    next_level_xp: summary.next_level_xp,
    streak: summary.streak,
  };
}

function toTrackSummary(summary: BootstrapProgressSummary): BootstrapTrackSummary {
  return {
    season: summary.season,
    xp_total: summary.xp_total,
    level: summary.level,
  };
}

function toBadges(equipped: BootstrapEquippedBadge[]): Badge[] {
  return equipped.map((badge) => ({
    badge_id: badge.badge_id,
    code: badge.code,
    name: badge.name,
    kind: badge.kind,
    equipped_slot: badge.slot,
    awarded_at: '',
  }));
}

/**
 * Campos disponíveis no snapshot, sem inventar o que o contrato não manda.
 * Chave ausente significa "mantenha o estado anterior".
 */
export function bootstrapPatch(view: BootstrapView): BootstrapPatch {
  const patch: BootstrapPatch = {};

  const profile = blockData(view.profile);
  if (profile) {
    patch.profile = profile;
  }
  const wallet = blockData(view.wallet);
  if (wallet) {
    patch.wallet = wallet;
  }
  const keys = blockData(view.lobby_keys);
  if (keys) {
    patch.lobbyKeysBalance = keys.balance;
  }
  const progress = blockData(view.progress);
  if (progress) {
    patch.progress = toProgress(progress);
    patch.track = toTrackSummary(progress);
    patch.equippedBadges = toBadges(progress.equipped_badges ?? []);
  }
  const seasonPass = blockData(view.season_pass);
  if (seasonPass) {
    patch.seasonPass = seasonPass;
  }
  const notifications = blockData(view.notifications);
  if (notifications) {
    patch.unreadNotifications = notifications.unread_count;
  }
  // Bloco opcional: ausente (backend antigo) mantém o estado anterior; presente
  // e indisponível vira `null` (default seguro: não restrito).
  if (view.privacy !== undefined) {
    const privacy = view.privacy;
    if (!privacy || privacy.available !== true) {
      patch.privacy = null;
    } else {
      const shortcut = privacy.can_delete_account;
      const nested = privacy.data?.can_delete_account;
      patch.privacy = {
        can_delete_account:
          typeof shortcut === 'boolean' ? shortcut : typeof nested === 'boolean' ? nested : null,
      };
    }
  }

  return patch;
}

/** Fila/partida atual. `waiting` não traz entradas; a lista fica preservada. */
export function bootstrapQueue(view: BootstrapView): BootstrapQueueSnapshot | null {
  const queue = blockData(view.queue);
  if (!queue) {
    return null;
  }
  if (queue.state !== 'idle' && queue.state !== 'waiting' && queue.state !== 'matched') {
    return null;
  }
  return {
    state: queue.state,
    waitingCount: queue.waiting_count,
    matchedCount: queue.matched_count,
    currentMatch: queue.current_match ?? null,
  };
}

/**
 * Mescla o resumo na carteira existente. `lots`/`entries` pertencem ao detalhe
 * (`/me/tickets`) e nunca são apagados por um resumo da home.
 */
export function mergeWallet(previous: Wallet | null, summary: BootstrapWalletSummary): Wallet {
  return {
    balance: summary.balance,
    source: summary.source || previous?.source || 'ledger',
    lots: previous?.lots ?? [],
    entries: previous?.entries ?? [],
  };
}

/**
 * Mescla o progresso na trilha existente. O bootstrap não manda `levels` nem
 * `has_pass`; os níveis já carregados são mantidos e a tela de temporada
 * continua buscando a trilha completa sob demanda.
 */
export function mergeTrack(
  previous: Track | null,
  summary: BootstrapTrackSummary,
  hasPass = false,
): Track {
  return {
    season: summary.season,
    xp_total: summary.xp_total,
    level: summary.level,
    has_pass: previous?.has_pass ?? hasPass,
    levels: previous?.levels ?? [],
  };
}

/**
 * Atualiza as insígnias equipadas sem perder a coleção completa já carregada.
 * Insígnias que deixaram de aparecer como equipadas perdem o slot.
 */
export function mergeBadges(previous: Badge[], equipped: Badge[]): Badge[] {
  const equippedIds = new Set(equipped.map((badge) => badge.badge_id));
  const byId = new Map<string, Badge>();
  const order: string[] = [];

  for (const badge of previous) {
    const next = equippedIds.has(badge.badge_id)
      ? badge
      : badge.equipped_slot === null
        ? badge
        : { ...badge, equipped_slot: null };
    byId.set(badge.badge_id, next);
    order.push(badge.badge_id);
  }

  for (const badge of equipped) {
    const current = byId.get(badge.badge_id);
    byId.set(badge.badge_id, {
      ...(current ?? badge),
      ...badge,
      equipped_slot: badge.equipped_slot,
      awarded_at: current?.awarded_at ?? badge.awarded_at,
    });
    if (!current) {
      order.push(badge.badge_id);
    }
  }

  return order.map((id) => byId.get(id)).filter((badge): badge is Badge => Boolean(badge));
}

/**
 * Mescla o entitlement do Passe de Elite. `benefits` e `offer` só existem em
 * `/me/season-pass`; um snapshot não pode apagar os já carregados.
 */
export function mergeSeasonPass(
  previous: SeasonPassState | null,
  summary: BootstrapSeasonPassSummary,
): SeasonPassState {
  return {
    active: summary.active,
    source: summary.source,
    status: summary.status,
    expires_at: summary.expires_at,
    season_pass_id: summary.season_pass_id,
    purchase_available: summary.purchase_available,
    benefits: previous?.benefits ?? [],
    offer: previous?.offer ?? null,
  };
}

export function emptyBootstrapHomeState(): BootstrapHomeState {
  return {
    profile: null,
    wallet: null,
    lobbyKeysBalance: null,
    progress: null,
    track: null,
    badges: [],
    seasonPass: null,
    unreadNotifications: 0,
    privacy: null,
  };
}

/**
 * Aplica o snapshot sobre o estado anterior. Usado pelos testes e como
 * referência de semântica: bloco indisponível mantém exatamente o valor antigo.
 */
export function applyBootstrapHome(
  previous: BootstrapHomeState,
  view: BootstrapView,
): BootstrapHomeState {
  const patch = bootstrapPatch(view);
  return {
    profile: patch.profile ?? previous.profile,
    wallet: patch.wallet ? mergeWallet(previous.wallet, patch.wallet) : previous.wallet,
    lobbyKeysBalance: patch.lobbyKeysBalance ?? previous.lobbyKeysBalance,
    progress: patch.progress ?? previous.progress,
    track: patch.track
      ? mergeTrack(
          previous.track,
          patch.track,
          patch.seasonPass?.active ?? previous.seasonPass?.active ?? false,
        )
      : previous.track,
    badges: patch.equippedBadges
      ? mergeBadges(previous.badges, patch.equippedBadges)
      : previous.badges,
    seasonPass: patch.seasonPass
      ? mergeSeasonPass(previous.seasonPass, patch.seasonPass)
      : previous.seasonPass,
    unreadNotifications: patch.unreadNotifications ?? previous.unreadNotifications,
    privacy: patch.privacy !== undefined ? patch.privacy : previous.privacy,
  };
}
