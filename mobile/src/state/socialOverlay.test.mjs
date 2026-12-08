import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EMPTY_SOCIAL_OVERLAY,
  acceptRequestOverlay,
  handleIncomingOverlay,
  handleOutgoingOverlay,
  reconcileOverlay,
  removeFriendOverlay,
  visibleFriends,
  visibleIncoming,
  visibleOutgoing,
} from './socialOverlay.ts';

function request(overrides = {}) {
  return {
    id: 'req-1',
    counterpart_id: 'user-1',
    counterpart_name: 'SUSAN',
    counterpart_tag: 'AB12',
    direction: 'incoming',
    status: 'PENDING',
    created_at: '2026-12-08T12:00:00Z',
    responded_at: null,
    ...overrides,
  };
}

function friend(userId = 'user-1') {
  return { user_id: userId, display_name: 'SUSAN', tag: 'AB12', online: true };
}

test('aceitar remove o pedido e adiciona o amigo imediatamente', () => {
  const incoming = [request()];
  const overlay = acceptRequestOverlay(EMPTY_SOCIAL_OVERLAY, incoming[0]);
  assert.deepEqual(visibleIncoming(incoming, overlay), []);
  assert.deepEqual(visibleFriends([], overlay), [
    { user_id: 'user-1', display_name: 'SUSAN', tag: 'AB12', avatar_url: null },
  ]);

  const twice = acceptRequestOverlay(overlay, incoming[0]);
  assert.equal(visibleFriends([], twice).length, 1, 'segundo aceite não duplica o amigo');
});

test('recusar remove da entrada, cancelar remove da saída e remover tira o amigo', () => {
  const declined = handleIncomingOverlay(EMPTY_SOCIAL_OVERLAY, 'req-1');
  assert.deepEqual(visibleIncoming([request()], declined), []);
  assert.deepEqual(visibleFriends([], declined), []);

  const cancelled = handleOutgoingOverlay(EMPTY_SOCIAL_OVERLAY, 'req-2');
  assert.deepEqual(
    visibleOutgoing([request({ id: 'req-2', direction: 'outgoing' })], cancelled),
    [],
  );

  const removed = removeFriendOverlay(EMPTY_SOCIAL_OVERLAY, 'user-1');
  assert.deepEqual(visibleFriends([friend()], removed), []);
});

test('resposta antiga com o pedido não reaparece quando o overlay está ativo', () => {
  const overlay = acceptRequestOverlay(EMPTY_SOCIAL_OVERLAY, request());
  const staleServerList = [request()];
  assert.deepEqual(visibleIncoming(staleServerList, overlay), []);
});

test('reconcile limpa o overlay quando o GET já refletiu a mutação', () => {
  const accepted = acceptRequestOverlay(EMPTY_SOCIAL_OVERLAY, request());
  const reconciled = reconcileOverlay(accepted, {
    friends: [friend()],
    incoming: [],
    outgoing: [],
  });
  assert.deepEqual(reconciled, EMPTY_SOCIAL_OVERLAY);
});

test('reconcile mantém o overlay enquanto o servidor ainda está stale', () => {
  const accepted = acceptRequestOverlay(EMPTY_SOCIAL_OVERLAY, request());
  const reconciled = reconcileOverlay(accepted, {
    friends: [],
    incoming: [request()],
    outgoing: [],
  });
  assert.deepEqual(reconciled, accepted);
});
