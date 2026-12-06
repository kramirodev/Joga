import assert from 'node:assert/strict';
import test from 'node:test';

import {
  QUEUE_JOIN_OPTIONS,
  canEditQueueJoinMode,
  casualSuggestionFormats,
  closedLobbyErrorCopy,
  courtTypeLabel,
  joinActionLabel,
  joinRequestItems,
  joinRequestPerson,
  localDateTime,
  queueJoinBadge,
  queueJoinMode,
  queueJoinOption,
  spotsLeft,
  suggestionItems,
  ticketRequirementCopy,
} from './closedLobby.ts';

function queueEntry(overrides = {}) {
  return {
    id: 'entry-1',
    format_id: 'format-1',
    mode: 'casual',
    court_preference: 'ANY',
    level: 'intermediate',
    status: 'waiting',
    radius_km: 8,
    created_at: '2026-11-20T11:58:00Z',
    expires_at: '2026-11-20T13:00:00Z',
    lobby: null,
    ...overrides,
  };
}

test('modo desconhecido nunca abre o lobby', () => {
  assert.equal(queueJoinMode(undefined), 'CLOSED');
  assert.equal(queueJoinMode('auto'), 'CLOSED');
  assert.equal(queueJoinMode('AUTO'), 'AUTO');
  assert.equal(queueJoinMode('APPROVAL'), 'APPROVAL');
});

test('copy do seletor segue os três modos aprovados', () => {
  assert.deepEqual(
    QUEUE_JOIN_OPTIONS.map((option) => [option.value, option.label, option.description]),
    [
      ['CLOSED', 'Não', 'Só quem você convidar.'],
      ['AUTO', 'Entrar direto', 'Jogadores da fila casual ocupam vaga na hora.'],
      ['APPROVAL', 'Aprovar', 'Você recebe pedidos e decide.'],
    ],
  );
  assert.equal(queueJoinOption('AUTO').label, 'Entrar direto');
  assert.equal(queueJoinOption(null).label, 'Não');
});

test('badges de lista e detalhe', () => {
  assert.deepEqual(queueJoinBadge('AUTO'), { label: 'ABERTO À FILA', tone: 'lime' });
  assert.deepEqual(queueJoinBadge('APPROVAL'), { label: 'SOB APROVAÇÃO', tone: 'blue' });
  assert.deepEqual(queueJoinBadge('CLOSED'), { label: 'SÓ CONVIDADOS', tone: 'default' });
});

test('quadra e ingressos continuam visíveis', () => {
  assert.equal(courtTypeLabel('PUBLIC'), 'Quadra pública');
  assert.equal(courtTypeLabel('PRIVATE'), 'Quadra privada');
  assert.equal(
    ticketRequirementCopy({ court_type: 'PUBLIC', tickets_required_min: 99 }),
    'Quadra pública · sem ingressos',
  );
  assert.equal(
    ticketRequirementCopy({ court_type: 'PRIVATE', tickets_required_min: 2 }),
    'Quadra privada · mínimo de 2 ingressos',
  );
  assert.equal(
    ticketRequirementCopy({ court_type: 'PRIVATE', tickets_required_min: 1 }),
    'Quadra privada · mínimo de 1 ingresso',
  );
});

test('sugestão só considera fila casual sem lobby', () => {
  const entries = [
    queueEntry({ id: 'a', format_id: 'f1' }),
    queueEntry({ id: 'b', format_id: 'f1' }),
    queueEntry({ id: 'c', format_id: 'f2', mode: 'ranked' }),
    queueEntry({ id: 'd', format_id: 'f3', lobby: { id: 'lobby' } }),
    queueEntry({
      id: 'e',
      format_id: 'f4',
      status: 'matched',
      closed_lobby: { id: 'closed-lobby', status: 'OPEN' },
    }),
  ];
  assert.deepEqual(casualSuggestionFormats(entries), ['f1']);
});

test('lista de sugestões aceita array ou envelopes', () => {
  const first = { id: 'lobby-1', scheduled_start_at: '2026-11-20T20:00:00Z' };
  const second = { id: 'lobby-2', scheduled_start_at: '2026-11-20T21:00:00Z' };
  assert.deepEqual(suggestionItems([first, { nope: true }]), [first]);
  assert.deepEqual(suggestionItems({ items: [first] }), [first]);
  assert.deepEqual(suggestionItems({ suggestions: [second] }), [second]);
  assert.deepEqual(suggestionItems({ lobbies: [first, second] }), [first, second]);
  assert.deepEqual(suggestionItems(null), []);
});

test('pedidos exigem id e descartam linha sem usuário', () => {
  const request = { id: 'req-1', user_id: 'user-1', display_name: 'Ana' };
  assert.deepEqual(joinRequestItems([request, { display_name: 'sem id' }]), [request]);
  assert.deepEqual(joinRequestItems({ requests: [request] }), [request]);
  assert.deepEqual(joinRequestItems({ join_requests: [request] }), [request]);
  assert.deepEqual(joinRequestItems({ items: [request] }), [request]);
  assert.deepEqual(
    joinRequestItems({
      requests: [{ id: 'req-2', person: { user_id: 'user-2' } }],
    }),
    [{ id: 'req-2', user_id: 'user-2', person: { user_id: 'user-2' } }],
  );
  // Sem `id` não há como aprovar/recusar: a linha é descartada.
  assert.deepEqual(joinRequestItems([{ user_id: 'user-3' }]), []);
  assert.deepEqual(joinRequestItems([{ id: '', user_id: 'user-3' }]), []);
});

test('pessoa do pedido usa person, user ou campos raiz', () => {
  assert.deepEqual(
    joinRequestPerson({
      id: 'req-1',
      user_id: 'u1',
      person: { user_id: 'u1', display_name: 'Ana', tag: '#A1', avatar_url: null },
    }),
    { userId: 'u1', name: 'Ana', tag: '#A1' },
  );
  assert.deepEqual(
    joinRequestPerson({ id: 'req-2', user_id: 'u2', display_name: 'Bia', tag: '#B2' }),
    {
      userId: 'u2',
      name: 'Bia',
      tag: '#B2',
    },
  );
  assert.deepEqual(joinRequestPerson({ id: 'req-3', user_id: 'u3' }), {
    userId: 'u3',
    name: 'Jogador',
    tag: '',
  });
});

test('erros de entrada têm copy sem jargão', () => {
  assert.equal(closedLobbyErrorCopy('already_joined'), 'Você já está neste lobby.');
  assert.equal(closedLobbyErrorCopy('lobby_full'), 'As vagas deste lobby acabaram.');
  assert.match(closedLobbyErrorCopy('insufficient_tickets'), /quadra privada/);
  assert.match(closedLobbyErrorCopy('duplicate_join_request'), /pedido já está/);
  assert.match(closedLobbyErrorCopy('not_lobby_owner'), /Só o dono/);
  assert.equal(closedLobbyErrorCopy('unknown', 403), 'Você não tem permissão para esta ação.');
  assert.equal(
    closedLobbyErrorCopy('unknown', 0),
    'Não foi possível concluir a ação. Tente novamente.',
  );
});

test('erros reais do contrato de pedidos têm copy própria', () => {
  assert.match(closedLobbyErrorCopy('join_request_already_pending'), /pedido já está/);
  assert.match(closedLobbyErrorCopy('join_request_not_pending'), /já foi decidido/);
  assert.match(closedLobbyErrorCopy('join_request_not_found'), /não existe mais/);
  assert.match(closedLobbyErrorCopy('approval_required'), /exige aprovação/);
  assert.match(closedLobbyErrorCopy('join_mode_not_approval'), /não está mais sob aprovação/);
  assert.match(closedLobbyErrorCopy('invalid_queue_join_mode'), /regra de entrada válida/);
  // Códigos antigos continuam mapeados por compatibilidade.
  assert.match(closedLobbyErrorCopy('join_request_exists'), /pedido já está/);
  assert.match(closedLobbyErrorCopy('already_requested'), /pedido já está/);
});

test('vagas e ação da fila', () => {
  assert.equal(spotsLeft({ spots_left: 2, max_players: 10, participant_count: 8 }), 2);
  assert.equal(spotsLeft({ max_players: 10, participant_count: 11 }), 0);
  assert.equal(joinActionLabel('AUTO'), 'Entrar');
  assert.equal(joinActionLabel('APPROVAL'), 'Pedir para entrar');
});

test('dono só troca a regra de entrada com lobby OPEN/FULL', () => {
  const owner = { is_owner: true };
  assert.equal(canEditQueueJoinMode({ status: 'OPEN', viewer: owner }), true);
  assert.equal(canEditQueueJoinMode({ status: 'FULL', viewer: owner }), true);
  assert.equal(canEditQueueJoinMode({ status: 'CANCELLED', viewer: owner }), false);
  assert.equal(canEditQueueJoinMode({ status: 'FINISHED', viewer: owner }), false);
  assert.equal(canEditQueueJoinMode({ status: 'OPEN', viewer: { is_owner: false } }), false);
  assert.equal(canEditQueueJoinMode({ status: 'OPEN' }), false);
  assert.equal(canEditQueueJoinMode(null), false);
});

test('data/hora local válida', () => {
  const value = localDateTime('2026-11-20', '20:30');
  assert.ok(value instanceof Date);
  assert.equal(value.getFullYear(), 2026);
  assert.equal(value.getMonth(), 10);
  assert.equal(value.getDate(), 20);
  assert.equal(value.getHours(), 20);
  assert.equal(value.getMinutes(), 30);
  assert.equal(localDateTime('20/11/2026', '20:30'), null);
});
