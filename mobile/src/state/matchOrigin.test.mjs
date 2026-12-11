import assert from 'node:assert/strict';
import test from 'node:test';

import {
  closedLobbyDisplayName,
  matchOrigin,
  matchOriginDetailLabel,
  matchOriginLabel,
} from './matchOrigin.ts';

test('origem escolhe closed_lobby_id quando lobby_id é nulo', () => {
  assert.equal(matchOrigin({ lobby_id: null, closed_lobby_id: 'closed-1' }), 'closed_lobby');
  assert.equal(matchOrigin({ lobby_id: 'lobby-1', closed_lobby_id: null }), 'matchmaking');
  assert.equal(matchOrigin({ lobby_id: null, closed_lobby_id: null }), 'unknown');
  assert.equal(matchOrigin(null), 'unknown');
});

test('lista/histórico mostra a origem real e não inventa nome', () => {
  const closed = { lobby_id: null, closed_lobby_id: 'closed-1' };
  assert.equal(matchOriginLabel(closed), 'Lobby fechado');
  assert.equal(matchOriginLabel(closed, 'Basquete · 3x3'), 'Lobby fechado · Basquete · 3x3');
  assert.equal(matchOriginLabel({ lobby_id: 'lobby-1', closed_lobby_id: null }), 'Partida');
  assert.equal(matchOriginLabel({ lobby_id: null, closed_lobby_id: null }), 'Partida');
});

test('detalhe não chama partida de lobby fechado de ranqueada', () => {
  const closed = { lobby_id: null, closed_lobby_id: 'closed-1' };
  assert.equal(matchOriginDetailLabel(closed), 'Lobby fechado');
  assert.equal(matchOriginDetailLabel(closed, 'Futebol · 5x5'), 'Lobby fechado · Futebol · 5x5');
  assert.equal(matchOriginDetailLabel({ lobby_id: 'lobby-1', closed_lobby_id: null }), 'Ranqueado');
  assert.equal(matchOriginDetailLabel({ lobby_id: null, closed_lobby_id: null }), 'Partida');
});

test('nome do lobby fechado usa esporte e formato reais', () => {
  assert.equal(
    closedLobbyDisplayName({
      sport: { name: 'Basquete' },
      format: { name: '3x3' },
    }),
    'Basquete · 3x3',
  );
  assert.equal(closedLobbyDisplayName({ sport: { name: ' ' }, format: { name: '5x5' } }), '5x5');
  assert.equal(closedLobbyDisplayName(null), null);
});
