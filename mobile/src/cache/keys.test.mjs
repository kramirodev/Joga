import assert from 'node:assert/strict';
import test from 'node:test';

import { safeCacheKey, userCacheKey } from './keys.ts';

const SAFE = /^[A-Za-z0-9._-]+$/;

test('chave simples passa intacta', () => {
  assert.equal(safeCacheKey('profile.u-1'), 'profile.u-1');
  assert.equal(safeCacheKey('queue.state.abc'), 'queue.state.abc');
});

test('chave com JSON de filtro vira chave segura para o SecureStore', () => {
  const key = safeCacheKey('lobbies.list.{"sport":"futebol 5","mode":"all"}.AUTO');
  assert.match(key, SAFE);
  assert.ok(key.length <= 120 + 12);
});

test('filtros diferentes não colidem depois da normalização', () => {
  const first = safeCacheKey('lobbies.list.{"sport":"futebol"}');
  const second = safeCacheKey('lobbies.list.{"sport":"volei"}');
  assert.notEqual(first, second);
  assert.match(first, SAFE);
  assert.match(second, SAFE);
});

test('região com acento e espaço continua segura e distinta', () => {
  const saoPaulo = safeCacheKey('network.summary.7.São Paulo');
  const rio = safeCacheKey('network.summary.7.Rio de Janeiro');
  assert.match(saoPaulo, SAFE);
  assert.match(rio, SAFE);
  assert.notEqual(saoPaulo, rio);
});

test('chave de usuário exige userId', () => {
  assert.equal(userCacheKey('profile', null), null);
  assert.equal(userCacheKey('profile', ''), null);
  assert.equal(userCacheKey('profile', 'u-1'), 'profile.u-1');
});
