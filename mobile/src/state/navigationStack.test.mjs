import assert from 'node:assert/strict';
import test from 'node:test';

import { createStackEntry, parentChain, sameParams, shouldPush } from './navigationStack.ts';

test('cada entrada da pilha recebe uid próprio, mesmo com id/params iguais', () => {
  const first = createStackEntry('queue-search');
  const second = createStackEntry('queue-search');
  assert.notEqual(first.uid, second.uid);
  assert.equal(first.id, second.id);
  assert.deepEqual(first.params, second.params);
});

test('go para o mesmo topo não empilha', () => {
  const top = createStackEntry('queue-search', {});
  assert.equal(shouldPush(top, 'queue-search', {}), false);
  assert.equal(shouldPush(top, 'queue-search', { from: 'queue' }), true);
  assert.equal(shouldPush(top, 'queue', {}), true);
});

test('comparação de params não depende da ordem das chaves', () => {
  assert.equal(sameParams({ a: '1', b: 2 }, { b: 2, a: '1' }), true);
  assert.equal(sameParams({ a: '1' }, { a: '2' }), false);
  assert.equal(sameParams({ a: '1' }, { a: '1', b: null }), false);
  assert.equal(sameParams({}, {}), true);
});

test('pilha vazia sempre permite a primeira entrada', () => {
  assert.equal(shouldPush(null, 'home'), true);
  assert.equal(shouldPush(undefined, 'home'), true);
});

test('rota global empilha a origem, da raiz até a tela', () => {
  const parents = {
    'season-track': 'season',
    season: 'home',
  };
  const parentOf = (route) => parents[route];
  assert.deepEqual(parentChain('season-track', parentOf), ['home', 'season']);
  assert.deepEqual(parentChain('season', parentOf), ['home']);
  assert.deepEqual(parentChain('home', parentOf), []);
});

test('cadeia de parent ignora ciclo e pai fora do registro', () => {
  const cyclic = { a: 'b', b: 'a' };
  assert.deepEqual(
    parentChain('a', (route) => cyclic[route]),
    ['b'],
  );

  const registered = new Set(['explore', 'network']);
  const parents = { network: 'explore', explore: 'sumiu' };
  const parentOf = (route) =>
    registered.has(route) && parents[route] && registered.has(parents[route])
      ? parents[route]
      : undefined;
  assert.deepEqual(parentChain('network', parentOf), ['explore']);
  assert.deepEqual(parentChain('explore', parentOf), []);
});
