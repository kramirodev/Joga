import type { Track, TrackLevel } from '../api/types';

/** Resumo da trilha para o bloco de Jogar/Perfil, sem request própria. */
export type TrailSummary = {
  /** Nível atual; `null` quando progresso e trilha ainda não chegaram. */
  level: number | null;
  /** XP total; `null` quando não há dado confiável. */
  xp: number | null;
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
 * Nível válido para exibição: 0/negativo é ausência de dado (a trilha começa
 * no nível 1), nunca um número para mostrar.
 */
function usableLevel(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Resolve o texto do bloco sem inventar número: usa só `Track`/`Progress`
 * recebidos. Sem trilha, devolve nível/XP se existirem e recompensa `null`.
 */
export function trailSummary(
  track: Pick<Track, 'levels' | 'level' | 'xp_total'> | null | undefined,
  level?: number | null,
  xp?: number | null,
): TrailSummary {
  const levels = track?.levels ?? [];
  const currentLevel = usableLevel(level) ?? usableLevel(track?.level);
  const currentXp = xp ?? track?.xp_total ?? null;
  const available = levels
    .filter((item) => item.available && rewardLabel(item))
    .sort((left, right) => left.level - right.level)[0];

  if (available) {
    return {
      level: currentLevel,
      xp: currentXp,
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
    reward: next ? rewardLabel(next) : null,
    rewardLevel: next?.level ?? null,
    rewardAvailable: false,
    complete: !next && levels.length > 0 && levels.every((item) => item.claimed),
  };
}
