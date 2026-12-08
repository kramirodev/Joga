import assert from 'node:assert/strict';
import test from 'node:test';

import {
  activeLobbyIdForInvite,
  invitesForLobby,
  isLobbyInvitePending,
  lobbyInviteErrorCopy,
  lobbyInviteStatusLabel,
  pendingInvitesForLobby,
} from './lobbyInvites.ts';

function invite(overrides = {}) {
  return {
    id: 'invite-1',
    lobby_id: 'lobby-1',
    inviter_id: 'owner-1',
    invitee_id: 'guest-1',
    status: 'PENDING',
    created_at: '2026-12-08T12:00:00.000Z',
    expires_at: '2026-12-15T12:00:00.000Z',
    responded_at: null,
    ...overrides,
  };
}

function match(overrides = {}) {
  return {
    id: 'match-1',
    lobby_id: 'lobby-1',
    state: 'READY',
    scheduled_start_at: '2026-12-08T18:00:00.000Z',
    scheduled_end_at: '2026-12-08T19:00:00.000Z',
    confirmation_deadline: '2026-12-08T17:00:00.000Z',
    check_in_opens_at: '2026-12-08T17:30:00.000Z',
    check_in_deadline: '2026-12-08T17:50:00.000Z',
    substitution_deadline: '2026-12-08T17:55:00.000Z',
    cancelled_reason: null,
    my_status: 'CONFIRMED',
    participants: [],
    ...overrides,
  };
}

test('filtra os convites pelo lobby e ignora outros lobbies', () => {
  const invites = [
    invite({ id: 'invite-a', lobby_id: 'lobby-1' }),
    invite({ id: 'invite-b', lobby_id: 'lobby-2' }),
    invite({ id: 'invite-c', lobby_id: 'lobby-1' }),
  ];

  assert.deepEqual(
    invitesForLobby(invites, 'lobby-1').map((item) => item.id),
    ['invite-a', 'invite-c'],
  );
  assert.deepEqual(
    invitesForLobby(invites, 'lobby-2').map((item) => item.id),
    ['invite-b'],
  );
  assert.deepEqual(invitesForLobby(invites, 'lobby-3'), []);
});

test('lista vazia ou sem lobby devolve lista vazia', () => {
  assert.deepEqual(invitesForLobby([], 'lobby-1'), []);
  assert.deepEqual(invitesForLobby(undefined, 'lobby-1'), []);
  assert.deepEqual(invitesForLobby([invite()], ''), []);
  assert.deepEqual(invitesForLobby([invite()], null), []);
});

test('separar pendentes ignora convites aceitos e recusados', () => {
  const invites = [
    invite({ id: 'pending', status: 'PENDING' }),
    invite({ id: 'accepted', status: 'ACCEPTED' }),
    invite({ id: 'declined', status: 'DECLINED' }),
    invite({ id: 'other-lobby', lobby_id: 'lobby-2', status: 'PENDING' }),
  ];

  assert.deepEqual(
    pendingInvitesForLobby(invites, 'lobby-1').map((item) => item.id),
    ['pending'],
  );
  assert.equal(isLobbyInvitePending(invites[0]), true);
  assert.equal(isLobbyInvitePending(invites[1]), false);
  assert.equal(isLobbyInvitePending(undefined), false);
});

test('status vira texto de produto, inclusive pendente e aceito', () => {
  assert.equal(lobbyInviteStatusLabel('PENDING'), 'Convite pendente');
  assert.equal(lobbyInviteStatusLabel('ACCEPTED'), 'Convite aceito');
  assert.equal(lobbyInviteStatusLabel('DECLINED'), 'Convite recusado');
  assert.equal(lobbyInviteStatusLabel('EXPIRED'), 'Convite expirado');
  assert.equal(lobbyInviteStatusLabel('CANCELLED'), 'Convite cancelado');
  assert.equal(lobbyInviteStatusLabel(undefined), 'Convite');
});

test('lobby ativo para convite ignora partidas encerradas e quem já está no lobby', () => {
  const matches = [
    match({ id: 'done', lobby_id: 'lobby-done', state: 'FINALIZED' }),
    match({
      id: 'target-inside',
      lobby_id: 'lobby-inside',
      participants: [{ user_id: 'guest-1' }],
    }),
    match({ id: 'active', lobby_id: 'lobby-active' }),
  ];

  assert.equal(activeLobbyIdForInvite(matches, 'guest-1'), 'lobby-active');
  assert.equal(activeLobbyIdForInvite(matches, ''), null);
  assert.equal(activeLobbyIdForInvite([], 'guest-1'), null);
});

test('erros de convite usam copy curta sem código ou status cru', () => {
  assert.equal(lobbyInviteErrorCopy('cannot_target_self'), 'Você não pode convidar você mesmo.');
  assert.equal(lobbyInviteErrorCopy('invite_expired'), 'Este convite expirou.');
  assert.equal(
    lobbyInviteErrorCopy('rate_limited'),
    'Muitos convites em pouco tempo. Aguarde um pouco e tente de novo.',
  );
  assert.equal(lobbyInviteErrorCopy('desconhecido'), 'Não foi possível agora. Tente de novo.');
  assert.equal(lobbyInviteErrorCopy(''), 'Não foi possível agora. Tente de novo.');
});
