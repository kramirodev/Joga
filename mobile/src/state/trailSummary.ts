import type { Track, TrackLevel } from '../api/types';

/** Resumo da trilha para o bloco de Jogar/Perfil, sem request própria. */
export type TrailSummary = {
  /** Nível atual; `0` é um nível real do servidor (conta nova). */
  level: number | null;
  /** XP total; `null` quando não há dado confiável. */
  xp: number | null;
  /** XP absoluto que abre o próximo nível; `null` no nível máximo/sem dado. */
  nextXp: number | null;
  /** XP que falta para abrir o próximo nível. */
  xpToNext: number | null;
  /** Número do próximo nível; `null` no nível máximo/sem dado. */
  nextLevel: number | null;
  /** XP já conquistado dentro do nível atual (XP do servidor menos o piso). */
  levelXp: number | null;
  /** Faixa de XP do nível atual; `null` no nível máximo/sem dado. */
  levelSpan: number | null;
  /** Texto curto da próxima recompensa conhecida. */
  reward: string | null;
  /** Nível da recompensa exibida, quando conhecido. */
  rewardLevel: number | null;
  /** A recompensa do nível atual já pode ser resgatada. */
  rewardAvailable: boolean;
  /** A trilha carregou e todos os níveis estão resgatados. */
  complete: boolean;
};

function rewardLabel(level: TrackLevel): string | null {
  const name = level.item_name?.trim();
  if (name) {
    return name;
  }
  if (level.free_tickets > 0) {
    return level.free_tickets === 1 ? '1 ingresso' : `${level.free_tickets} ingressos`;
  }
  return null;
}

/**
 * Nível válido para exibição: `0` é o nível de uma conta nova no servidor
 * (`level = xp_total / xp_por_nível`) e precisa ser mostrado como 0, nunca como
 * ausência de dado. Só `null`/`undefined`/negativo/NaN significam "sem dado".
 */
function usableLevel(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value >= 0 ? value : null;
}

function usableXp(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value >= 0 ? value : null;
}

function usableThreshold(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Progresso dentro do nível, derivado só de números do servidor:
 *
 * - piso = maior `xp_required` já alcançado (ou 0 no nível 0);
 * - alvo = menor `xp_required` acima do XP atual (ou `next_level_xp` do
 *   progresso quando a trilha ainda não chegou);
 * - `levelXp`/`levelSpan` alimentam a barra "0/150 XP".
 *
 * Não inventa XP por nível: sem trilha e sem `next_level_xp`, devolve `null`.
 */
function levelProgress(
  levels: TrackLevel[],
  xp: number | null,
  nextLevelXp: number | null | undefined,
  currentLevel: number | null,
): Pick<TrailSummary, 'nextXp' | 'xpToNext' | 'nextLevel' | 'levelXp' | 'levelSpan'> {
  if (xp == null) {
    return {
      nextXp: null,
      xpToNext: null,
      nextLevel: null,
      levelXp: null,
      levelSpan: null,
    };
  }
  const ordered = [...levels].sort((left, right) => left.level - right.level);
  const upcoming = ordered.find((item) => item.xp_required > xp);
  const fallbackNext = usableThreshold(nextLevelXp);
  const nextXp =
    upcoming?.xp_required ?? (fallbackNext != null && fallbackNext > xp ? fallbackNext : null);
  const floorBase = ordered.reduce(
    (best, item) => (item.xp_required <= xp ? item.xp_required : best),
    0,
  );
  // Sem a lista de níveis (só o progresso chegou), o piso do nível sai da
  // própria regra do servidor: a temporada usa o mesmo XP por nível, e
  // `next_level_xp` é o limiar do próximo. Continua sendo aritmética sobre
  // números do servidor, nunca um nível inventado.
  let floor = floorBase;
  let span = nextXp != null ? nextXp - floorBase : null;
  if (ordered.length === 0 && nextXp != null && currentLevel != null && currentLevel >= 0) {
    const perLevel = nextXp / (currentLevel + 1);
    if (Number.isInteger(perLevel) && perLevel > 0 && perLevel <= nextXp) {
      floor = currentLevel * perLevel;
      span = perLevel;
    }
  }
  const levelXp = Math.max(0, xp - floor);
  const levelSpan = span != null ? Math.max(1, span) : null;
  return {
    nextXp,
    xpToNext: nextXp != null ? Math.max(0, nextXp - xp) : null,
    // Sem trilha completa, o próximo nível é o atual + 1 (a trilha é sequencial).
    nextLevel:
      upcoming?.level ?? (currentLevel != null && nextXp != null ? currentLevel + 1 : null),
    levelXp,
    levelSpan,
  };
}

/**
 * Resolve o texto do bloco sem inventar número: usa só `Track`/`Progress`
 * recebidos. Sem trilha, devolve nível/XP se existirem e recompensa `null`.
 */
export function trailSummary(
  track: Pick<Track, 'levels' | 'level' | 'xp_total'> | null | undefined,
  level?: number | null,
  xp?: number | null,
  nextLevelXp?: number | null,
): TrailSummary {
  const levels = track?.levels ?? [];
  const currentLevel = usableLevel(level) ?? usableLevel(track?.level);
  const currentXp = usableXp(xp) ?? usableXp(track?.xp_total);
  const available = levels
    .filter(
      (item) =>
        (item.available || (currentXp != null && currentXp >= item.xp_required)) &&
        !item.claimed &&
        rewardLabel(item),
    )
    .sort((left, right) => left.level - right.level)[0];

  const progress = levelProgress(levels, currentXp, nextLevelXp, currentLevel);

  if (available) {
    return {
      level: currentLevel,
      xp: currentXp,
      ...progress,
      reward: rewardLabel(available),
      rewardLevel: available.level,
      rewardAvailable: true,
      complete: false,
    };
  }

  const afterCurrent = levels
    .filter(
      (item) =>
        (currentLevel == null || item.level > currentLevel) && !item.claimed && rewardLabel(item),
    )
    .sort((left, right) => left.level - right.level)[0];
  const fallback = levels
    .filter((item) => !item.claimed && rewardLabel(item))
    .sort((left, right) => left.level - right.level)[0];
  const next = afterCurrent ?? fallback;

  return {
    level: currentLevel,
    xp: currentXp,
    ...progress,
    reward: next ? rewardLabel(next) : null,
    rewardLevel: next?.level ?? null,
    rewardAvailable: false,
    complete: !next && levels.length > 0 && levels.every((item) => item.claimed),
  };
}

/**
 * Texto único do progresso atual, usado por Home, Temporada, Trilha e Passe:
 * "Nível 0 · 0/150 XP". No nível máximo, "Nível 30 · máximo". Sem dado,
 * "Nível —" (a tela decide se mostra "carregando" antes disso).
 */
export function levelProgressLabel(
  trail: Pick<TrailSummary, 'level' | 'levelXp' | 'levelSpan'>,
  format: (value: number) => string = String,
): string {
  if (trail.level == null) {
    return 'Nível —';
  }
  if (trail.levelXp == null || trail.levelSpan == null) {
    return `Nível ${trail.level}`;
  }
  return `Nível ${trail.level} · ${format(trail.levelXp)}/${format(trail.levelSpan)} XP`;
}

/** Percentual 0..100 dentro do nível atual (para a barra do próximo nível). */
export function levelPercent(trail: Pick<TrailSummary, 'levelXp' | 'levelSpan'>): number | null {
  if (trail.levelXp == null || trail.levelSpan == null || trail.levelSpan <= 0) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round((trail.levelXp / trail.levelSpan) * 100)));
}

export type SeasonSnapshot = {
  level: number | null;
  xp: number | null;
  nextXp: number | null;
};

type ProgressLike = {
  level: number;
  xp_total: number;
  next_level_xp: number | null;
};

/**
 * Um único par nível/XP vindo da mesma leitura.
 *
 * `progress` e `track` chegam por requisições separadas; uma pode revalidar
 * antes da outra. Misturar nível de uma com XP da outra produzia "Nível 0 ·
 * 100/150 XP". Como o XP da temporada nunca diminui, a leitura com maior XP é
 * a mais recente; nível e XP saem juntos dela, sem inferir nada.
 */
export function seasonSnapshot(
  track: Pick<Track, 'levels' | 'level' | 'xp_total'> | null | undefined,
  progress: ProgressLike | null | undefined,
): SeasonSnapshot {
  const trackXp = usableXp(track?.xp_total);
  const progressXp = usableXp(progress?.xp_total);
  // Trilha sem níveis não tem limiar próprio; nesse caso o progresso (que traz
  // `next_level_xp`) é a melhor leitura, mesmo com o mesmo XP.
  const trackHasLevels = (track?.levels.length ?? 0) > 0;
  const preferTrack =
    track != null &&
    trackHasLevels &&
    trackXp != null &&
    (progress == null || trackXp >= (progressXp ?? -1));

  if (preferTrack) {
    const levels = [...(track?.levels ?? [])].sort((left, right) => left.level - right.level);
    const nextXp = levels.find((item) => item.xp_required > (trackXp ?? 0))?.xp_required ?? null;
    return { level: usableLevel(track?.level), xp: trackXp, nextXp };
  }
  if (progress != null) {
    return {
      level: usableLevel(progress.level),
      xp: progressXp,
      nextXp: usableThreshold(progress.next_level_xp),
    };
  }
  return {
    level: usableLevel(track?.level),
    xp: trackXp,
    nextXp: null,
  };
}
