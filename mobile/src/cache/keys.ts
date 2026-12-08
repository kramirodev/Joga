/**
 * TTL curto por recurso. "Curto" aqui é a janela em que o snapshot é
 * considerado fresco: dentro dela nem o foco da tela nem o `refreshCore`
 * tocam na rede; fora dela o snapshot aparece na hora e revalida em segundo
 * plano.
 */
export const CACHE_TTL = {
  /** Perfil e carteira mudam por ação do jogador; revalida com frequência. */
  profile: 60_000,
  wallet: 60_000,
  /** Catálogo e preços são estáveis. */
  catalog: 300_000,
  queue: 15_000,
  matches: 30_000,
  notifications: 30_000,
  /** Temporada/progresso: missões e XP não mudam a cada segundo. */
  season: 120_000,
  seasonPass: 60_000,
  passPlans: 300_000,
  pass: 60_000,
  billingCatalog: 300_000,
  social: 30_000,
  clan: 60_000,
  clanDetails: 60_000,
  stats: 60_000,
  /** A rede é agregada diária; revalidar a cada 5 min já é folgado. */
  network: 300_000,
  venues: 300_000,
  bookings: 60_000,
  moderation: 300_000,
  email: 300_000,
  visualCatalog: 300_000,
  visual: 60_000,
  rating: 60_000,
  keys: 60_000,
  lobbies: 30_000,
  statsExtras: 300_000,
} as const;

const SAFE_KEY = /^[A-Za-z0-9._-]{1,120}$/;

/**
 * SecureStore aceita apenas `[A-Za-z0-9._-]` na chave. Filtros/regiões entram
 * no nome do recurso, então normalizamos e acrescentamos um hash estável para
 * não colidir entre filtros diferentes (`{` e `}` virariam o mesmo `_`).
 */
export function safeCacheKey(key: string): string {
  if (SAFE_KEY.test(key)) {
    return key;
  }
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const readable = key.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80);
  return `${readable}.h${(hash >>> 0).toString(36)}`;
}

/**
 * Chave com escopo de conta. Sem o `userId`, um logout/login de outra conta
 * mostraria o snapshot da conta anterior antes da revalidação.
 */
export function userCacheKey(name: string, userId: string | null | undefined): string | null {
  if (!userId) {
    return null;
  }
  return safeCacheKey(`${name}.${userId}`);
}
