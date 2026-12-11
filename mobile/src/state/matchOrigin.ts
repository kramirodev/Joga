import type { ClosedLobbySummary, MatchSummary } from '../api/types';

/**
 * Origem da partida no contrato atual: `lobby_id` é o lobby de matchmaking e
 * `closed_lobby_id` é o lobby fechado (casual, sem MMR/OP). Os dois são
 * exclusivos; o app nunca assume que `lobby_id` existe.
 */
export type MatchOrigin = 'closed_lobby' | 'matchmaking' | 'unknown';

type MatchLobbyRef = Pick<MatchSummary, 'lobby_id' | 'closed_lobby_id'> | null | undefined;

export function matchOrigin(match: MatchLobbyRef): MatchOrigin {
  if (match?.closed_lobby_id) {
    return 'closed_lobby';
  }
  if (match?.lobby_id) {
    return 'matchmaking';
  }
  return 'unknown';
}

/** Nome legível do lobby fechado, sem inventar rótulo quando o contrato não veio. */
export function closedLobbyDisplayName(
  lobby: Pick<ClosedLobbySummary, 'sport' | 'format'> | null | undefined,
): string | null {
  const sport = lobby?.sport?.name?.trim();
  const format = lobby?.format?.name?.trim();
  if (sport && format) {
    return `${sport} · ${format}`;
  }
  return sport || format || null;
}

/**
 * Origem curta para listas/histórico. Lobby fechado usa o nome real quando a
 * tela já carregou o lobby; sem ele, mostra só a origem, nunca "Ranqueado".
 */
export function matchOriginLabel(match: MatchLobbyRef, closedLobbyName?: string | null): string {
  if (matchOrigin(match) === 'closed_lobby') {
    const name = closedLobbyName?.trim();
    return name ? `Lobby fechado · ${name}` : 'Lobby fechado';
  }
  return 'Partida';
}

/**
 * Origem no detalhe: preserva o rótulo de matchmaking atual e troca apenas a
 * partida de lobby fechado, que é casual e não pode aparecer como ranqueada.
 */
export function matchOriginDetailLabel(
  match: MatchLobbyRef,
  closedLobbyName?: string | null,
): string {
  if (matchOrigin(match) === 'closed_lobby') {
    return matchOriginLabel(match, closedLobbyName);
  }
  return matchOrigin(match) === 'matchmaking' ? 'Ranqueado' : 'Partida';
}
