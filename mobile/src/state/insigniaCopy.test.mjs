import assert from 'node:assert/strict';
import test from 'node:test';

import { insigniaCopy } from './insigniaCopy.ts';

test('insígnias: descrição e critério diferentes viram dois blocos', () => {
  const copy = insigniaCopy('Conquiste o trono da temporada.', 'Vença 10 partidas ranqueadas.');
  assert.equal(copy.about, 'Conquiste o trono da temporada.');
  assert.equal(copy.criteria, 'Vença 10 partidas ranqueadas.');
});

test('insígnias: textos iguais (caixa/espaços) aparecem uma única vez', () => {
  const copy = insigniaCopy('  Vença  10 partidas  ', 'vença 10 PARTIDAS');
  assert.equal(copy.about, 'Vença  10 partidas');
  assert.equal(copy.criteria, null);
});

test('insígnias: descrição vazia mostra só o critério', () => {
  assert.deepEqual(insigniaCopy('   ', 'Vença 10 partidas.'), {
    about: null,
    criteria: 'Vença 10 partidas.',
  });
});

test('insígnias: critério vazio mostra só a descrição', () => {
  assert.deepEqual(insigniaCopy('Conquiste o trono.', ''), {
    about: 'Conquiste o trono.',
    criteria: null,
  });
});

test('insígnias: campos ausentes ou vazios não criam bloco', () => {
  assert.deepEqual(insigniaCopy(null, undefined), { about: null, criteria: null });
  assert.deepEqual(insigniaCopy(undefined, '  '), { about: null, criteria: null });
});
