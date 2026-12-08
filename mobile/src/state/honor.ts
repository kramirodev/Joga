/**
 * Honra pós-partida (ADR 0084, PLANNED). O backend ainda não existe; este
 * módulo guarda apenas o estado local do fluxo e nunca inventa honras públicas.
 */
export const HONOR_MAX = 2;
export const HONOR_WINDOW_HOURS = 48;

export type HonorStatus = 'open' | 'expired' | 'unavailable';

export type HonorRecord = {
  matchId: string;
  playerIds: string[];
  status: 'sent' | 'skipped';
  at: number;
};

const records = new Map<string, HonorRecord>();

export function honorWindowStatus(
  match: { state?: string | null; scheduled_end_at?: string | null } | null | undefined,
  now = Date.now(),
): HonorStatus {
  if (!match || match.state !== 'FINALIZED') {
    return 'unavailable';
  }
  const end = match.scheduled_end_at ? Date.parse(match.scheduled_end_at) : NaN;
  if (!Number.isFinite(end)) {
    return 'unavailable';
  }
  return now <= end + HONOR_WINDOW_HOURS * 3_600_000 ? 'open' : 'expired';
}

export function honorRecordFor(matchId: string | null | undefined): HonorRecord | null {
  return matchId ? (records.get(matchId) ?? null) : null;
}

export function toggleHonorSelection(
  selected: readonly string[],
  userId: string,
  selfUserId: string | null | undefined,
): string[] {
  if (!userId || userId === selfUserId) {
    return [...selected];
  }
  if (selected.includes(userId)) {
    return selected.filter((id) => id !== userId);
  }
  if (selected.length >= HONOR_MAX) {
    return [...selected];
  }
  return [...selected, userId];
}

export function saveHonorRecord(
  matchId: string,
  playerIds: readonly string[],
  status: 'sent' | 'skipped',
): HonorRecord {
  const record: HonorRecord = {
    matchId,
    playerIds: [...playerIds].slice(0, HONOR_MAX),
    status,
    at: Date.now(),
  };
  records.set(matchId, record);
  return record;
}
