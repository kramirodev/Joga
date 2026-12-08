import assert from 'node:assert/strict';
import test from 'node:test';

import {
  advanceFriendChatCursor,
  friendChatErrorCopy,
  friendChatMessageFromEvent,
  friendChatPreview,
  friendChatRowsFromMessages,
  initialFriendChatCursor,
  insertFriendChatRow,
  markFriendChatSendFailed,
  markFriendChatSendRetrying,
  mergeFriendChatPage,
  mergeFriendChatRows,
  reconcileFriendChatSend,
} from './friendChat.ts';

const CHAT = 'chat-1';
const FRIEND = 'friend-1';
const ME = 'me-1';

function message(id, body, createdAt, extra = {}) {
  return {
    id,
    chat_id: CHAT,
    sender_id: FRIEND,
    body,
    created_at: createdAt,
    ...extra,
  };
}

function localRow(overrides = {}) {
  return {
    key: 'local-1',
    serverId: null,
    senderId: ME,
    body: 'oi',
    createdAt: '2026-12-08T12:00:02.000Z',
    status: 'sending',
    idempotencyKey: 'key-1',
    ...overrides,
  };
}

test('merge junta páginas fora de ordem sem duplicar id do servidor', () => {
  const rows = friendChatRowsFromMessages([
    message('m2', 'depois', '2026-12-08T12:00:02.000Z'),
    message('m1', 'antes', '2026-12-08T12:00:01.000Z'),
  ]);
  assert.deepEqual(
    rows.map((row) => row.key),
    ['m1', 'm2'],
  );

  const merged = mergeFriendChatRows(rows, [
    friendChatRowsFromMessages([message('m2', 'depois', '2026-12-08T12:00:02.000Z')])[0],
    friendChatRowsFromMessages([message('m3', 'mais nova', '2026-12-08T12:00:03.000Z')])[0],
  ]);
  assert.deepEqual(
    merged.map((row) => row.key),
    ['m1', 'm2', 'm3'],
  );
});

test('evento repetido do WS e polling não duplicam a mesma mensagem', () => {
  const saved = message('m1', 'oi', '2026-12-08T12:00:01.000Z');
  const once = friendChatRowsFromMessages([saved]);
  const twice = mergeFriendChatRows(once, friendChatRowsFromMessages([saved]));
  assert.equal(twice.length, 1);
  assert.equal(twice[0].status, 'sent');
});

test('otimista entra no fim e é reconciliada pelo id devolvido no POST', () => {
  const saved = message('m1', 'antes', '2026-12-08T12:00:01.000Z');
  const local = localRow();
  const pending = insertFriendChatRow(friendChatRowsFromMessages([saved]), local);
  assert.deepEqual(
    pending.map((row) => row.key),
    ['m1', 'local-1'],
  );
  assert.equal(pending[1].status, 'sending');

  const confirmed = message('server-1', 'oi', '2026-12-08T12:00:02.000Z', { sender_id: ME });
  const reconciled = reconcileFriendChatSend(pending, 'local-1', confirmed);
  assert.deepEqual(
    reconciled.map((row) => row.key),
    ['m1', 'server-1'],
  );
  assert.equal(
    reconciled.some((row) => row.key === 'local-1'),
    false,
  );
  assert.equal(reconciled[1].status, 'sent');
});

test('WS chega antes da resposta do POST e a reconciliação remove a duplicata', () => {
  const local = localRow();
  const saved = message('server-1', 'oi', '2026-12-08T12:00:02.000Z', { sender_id: ME });
  const withEcho = mergeFriendChatRows([local], friendChatRowsFromMessages([saved]));
  assert.equal(withEcho.length, 2);

  const reconciled = reconcileFriendChatSend(withEcho, 'local-1', saved);
  assert.equal(reconciled.length, 1);
  assert.equal(reconciled[0].key, 'server-1');
});

test('falha mantém a bolha e a repetição conserva a Idempotency-Key', () => {
  const local = localRow();
  const failed = markFriendChatSendFailed([local], 'local-1', 'Sem conexão.');
  assert.equal(failed[0].status, 'failed');
  assert.equal(failed[0].errorText, 'Sem conexão.');
  assert.equal(failed[0].idempotencyKey, 'key-1');

  const retrying = markFriendChatSendRetrying(failed, 'local-1');
  assert.equal(retrying[0].status, 'sending');
  assert.equal(retrying[0].errorText, undefined);
  assert.equal(retrying[0].idempotencyKey, 'key-1');
});

test('mesmo instante ordena pelo id, sem depender da ordem de chegada', () => {
  const rows = friendChatRowsFromMessages([
    message('b', 'segunda', '2026-12-08T12:00:00.000Z'),
    message('a', 'primeira', '2026-12-08T12:00:00.000Z'),
  ]);
  assert.deepEqual(
    rows.map((row) => row.key),
    ['a', 'b'],
  );
});

test('cursor inicial usa next_cursor e para quando a página vem vazia', () => {
  assert.equal(
    initialFriendChatCursor({
      messages: [message('m1', 'oi', '2026-12-08T12:00:00.000Z')],
      next_cursor: 'm1',
    }),
    'm1',
  );
  assert.equal(initialFriendChatCursor({ messages: [], next_cursor: null }), null);
  assert.equal(initialFriendChatCursor({ messages: [], next_cursor: 'x' }), null);
});

test('cursor antigo avança uma vez e para em nulo, vazio ou repetido', () => {
  const older = message('m0', 'antes', '2026-12-08T11:59:59.000Z');
  assert.equal(advanceFriendChatCursor('m1', { messages: [older], next_cursor: 'm0' }), 'm0');
  assert.equal(advanceFriendChatCursor('m1', { messages: [older], next_cursor: null }), null);
  assert.equal(advanceFriendChatCursor('m1', { messages: [older], next_cursor: 'm1' }), null);
  assert.equal(advanceFriendChatCursor('m1', { messages: [], next_cursor: 'm0' }), null);
});

test('página antiga é prependada sem duplicar o que já estava na tela', () => {
  const current = friendChatRowsFromMessages([
    message('m2', 'depois', '2026-12-08T12:00:02.000Z'),
    message('m3', 'agora', '2026-12-08T12:00:03.000Z'),
  ]);
  const page = {
    messages: [
      message('m1', 'antes', '2026-12-08T12:00:01.000Z'),
      message('m2', 'depois', '2026-12-08T12:00:02.000Z'),
    ],
    next_cursor: 'm1',
  };
  const merged = mergeFriendChatPage(current, page);
  assert.deepEqual(
    merged.map((row) => row.key),
    ['m1', 'm2', 'm3'],
  );
  assert.equal(advanceFriendChatCursor('m3', page), 'm1');
});

test('evento do WS só passa com o contrato mínimo da mensagem', () => {
  const valid = message('m1', 'oi', '2026-12-08T12:00:00.000Z');
  assert.deepEqual(friendChatMessageFromEvent(valid), valid);
  assert.equal(friendChatMessageFromEvent({ ...valid, id: 3 }), null);
  assert.equal(friendChatMessageFromEvent({ ...valid, body: null }), null);
  assert.equal(friendChatMessageFromEvent(null), null);
  assert.equal(friendChatMessageFromEvent('m1'), null);
});

test('prévia da conversa identifica a própria mensagem e encurta o corpo', () => {
  assert.equal(friendChatPreview(null), 'Nenhuma mensagem ainda.');
  assert.equal(
    friendChatPreview(message('m1', '  oi\n  tudo bem?  ', '2026-12-08T12:00:00.000Z'), ME),
    'oi tudo bem?',
  );
  assert.equal(
    friendChatPreview(message('m2', 'oi', '2026-12-08T12:00:00.000Z', { sender_id: ME }), ME),
    'Você: oi',
  );
  const preview = friendChatPreview(
    message('m3', 'a'.repeat(100), '2026-12-08T12:00:00.000Z'),
    ME,
    10,
  );
  assert.equal(preview.length, 10);
  assert.equal(preview.endsWith('…'), true);
});

test('erros do chat viram texto curto e nunca vazam o código cru', () => {
  assert.match(friendChatErrorCopy('friend_chat_not_found'), /não está disponível/);
  assert.match(friendChatErrorCopy('rate_limited'), /Muitas mensagens/);
  assert.match(friendChatErrorCopy('network_unavailable'), /Sem conexão/);
  assert.equal(friendChatErrorCopy(''), 'Não foi possível agora. Tente de novo.');
  const unknown = friendChatErrorCopy('codigo_novo');
  assert.doesNotMatch(unknown, /codigo_novo/);
});
