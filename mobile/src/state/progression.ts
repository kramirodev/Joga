import type { Mission, TrackLevel } from '../api/types';

/**
 * Sinais de progressão derivados de leitura do servidor.
 *
 * Regra única: o app nunca infere nível/missão por XP ou por cache antigo.
 * Só há sinal quando uma leitura aplicada devolve valor maior que o último
 * aplicado na sessão (nível) ou uma missão que passou a concluída (missão).
 */

export type LevelUpSignal = { from: number; to: number };

/**
 * `previous` nulo é a primeira leitura da sessão: semeia sem celebrar.
 * Nível 0/negativo é ausência de dado, nunca um evento.
 */
export function levelUpSignal(previous: number | null, next: number): LevelUpSignal | null {
  if (previous == null || !Number.isFinite(next) || next <= 0) {
    return null;
  }
  // Nível 0 é ausência de dado; 0 → 23 é chegada de dado, não level up.
  if (!Number.isFinite(previous) || previous <= 0 || next <= previous) {
    return null;
  }
  return { from: previous, to: next };
}

export type MissionSignal = { code: string; xp: number };

/** Semeia a memória no primeiro contato com a lista da sessão, sem celebrar. */
export function seedMissionCodes(missions: Pick<Mission, 'code' | 'completed'>[]): Set<string> {
  return new Set(missions.filter((mission) => mission.completed).map((mission) => mission.code));
}

/**
 * Missões que passaram a concluídas desde a última leitura. Missão que voltou a
 * `false` (reset semanal) sai do conjunto, permitindo celebrar a semana seguinte.
 */
export function missionSignals(
  seen: ReadonlySet<string>,
  missions: Pick<Mission, 'code' | 'completed' | 'xp_reward'>[],
): { seen: Set<string>; events: MissionSignal[] } {
  const next = new Set(seen);
  const events: MissionSignal[] = [];
  for (const mission of missions) {
    if (mission.completed) {
      if (!next.has(mission.code)) {
        next.add(mission.code);
        events.push({ code: mission.code, xp: mission.xp_reward });
      }
    } else {
      next.delete(mission.code);
    }
  }
  return { seen: next, events };
}

export type RewardClaimPayload = {
  level: number;
  itemName: string;
  itemCode: string | null;
  track: string;
  freeTickets: number;
};

/**
 * Payload local da cerimônia a partir do `TrackLevel` devolvido pelo POST.
 * O `fallback` cobre servidor antigo/sem item; nunca inventa um item novo.
 */
export function rewardClaimPayload(
  claimed: TrackLevel,
  fallback: { level: number; itemName: string; track: string },
): RewardClaimPayload {
  return {
    level: claimed.level,
    itemName: claimed.item_name ?? fallback.itemName,
    itemCode: claimed.item_code,
    track: claimed.track || fallback.track,
    freeTickets: Math.max(0, claimed.free_tickets ?? 0),
  };
}
