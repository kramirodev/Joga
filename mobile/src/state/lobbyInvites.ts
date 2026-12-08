/**
 * Seleção e textos dos convites de lobby.
 *
 * O servidor continua sendo a autoridade: só ele decide amizade, bloqueio,
 * vagas e TTL. Aqui apenas filtramos o que o estado global já recebeu para a
 * tela do lobby não misturar convites de outros lobbies nem inventar status.
 */

import type { LobbyInvite, MatchSummary } from '../api/types';
import { friendErrorCopy } from './socialState.ts';

const TERMINAL_MATCH_STATES = new Set(['CANCELLED', 'EXPIRED', 'FINALIZED', 'VOIDED']);

export function lobbyInviteStatusLabel(status: string | null | undefined): string {
  switch ((status ?? '').toUpperCase()) {
    case 'PENDING':
      return 'Convite pendente';
    case 'ACCEPTED':
      return 'Convite aceito';
    case 'DECLINED':
      return 'Convite recusado';
    case 'EXPIRED':
      return 'Convite expirado';
    case 'CANCELLED':
      return 'Convite cancelado';
    default:
      return 'Convite';
  }
}

export function isLobbyInvitePending(
  invite: Pick<LobbyInvite, 'status'> | null | undefined,
): boolean {
  return (invite?.status ?? '').toUpperCase() === 'PENDING';
}

/** Só os convites daquele lobby; lista vazia ou lobby sem id devolve `[]`. */
export function invitesForLobby(
  invites: readonly LobbyInvite[] | null | undefined,
  lobbyId: string | null | undefined,
): LobbyInvite[] {
  const id = lobbyId?.trim();
  if (!id) {
    return [];
  }
  return (invites ?? []).filter((invite) => invite.lobby_id === id);
}

export function pendingInvitesForLobby(
  invites: readonly LobbyInvite[] | null | undefined,
  lobbyId: string | null | undefined,
): LobbyInvite[] {
  return invitesForLobby(invites, lobbyId).filter((invite) => isLobbyInvitePending(invite));
}

/**
 * Lobby ativo onde o jogador convidado ainda não está. `matches` já pertence ao
 * usuário atual; partidas encerradas/canceladas e lobbies onde o alvo já
 * participa não servem para um convite novo.
 */
export function activeLobbyIdForInvite(
  matches: readonly MatchSummary[] | null | undefined,
  targetUserId: string | null | undefined,
): string | null {
  if (!targetUserId) {
    return null;
  }
  for (const match of matches ?? []) {
    if (!match.lobby_id || TERMINAL_MATCH_STATES.has(match.state)) {
      continue;
    }
    if (match.participants?.some((person) => person.user_id === targetUserId)) {
      continue;
    }
    return match.lobby_id;
  }
  return null;
}

/** Textos de erro estáveis, sem status HTTP nem código cru na tela. */
export function lobbyInviteErrorCopy(code: string | null | undefined): string {
  switch (code) {
    case 'cannot_target_self':
      return 'Você não pode convidar você mesmo.';
    case 'blocked_relationship':
      return 'Não é possível convidar este jogador.';
    case 'invite_already_exists':
      return 'Este jogador já tem um convite para o lobby.';
    case 'invite_not_pending':
      return 'Este convite já foi respondido.';
    case 'invite_expired':
      return 'Este convite expirou.';
    case 'invite_not_found':
      return 'Este convite não está mais disponível.';
    case 'lobby_full':
      return 'O lobby já está cheio.';
    case 'lobby_unavailable':
      return 'Este lobby não está mais disponível para convites.';
    case 'rate_limited':
      return 'Muitos convites em pouco tempo. Aguarde um pouco e tente de novo.';
    case 'social_error':
      return 'Não foi possível concluir o convite. Tente de novo.';
    default:
      return friendErrorCopy(code);
  }
}
