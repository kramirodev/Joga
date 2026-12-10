import assert from 'node:assert/strict';
import test from 'node:test';

import { insigniaCopy, insigniaSheetSections, insigniaStory } from './insigniaCopy.ts';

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

const STORY_CODES = [
  'trono',
  'estandarte',
  'cacador-de-gigantes',
  'coringa',
  'palavra-dada',
  'fundador',
  'o-honrado',
];

test('mini-história existe para as sete insígnias e cabe em duas linhas', () => {
  for (const code of STORY_CODES) {
    const story = insigniaStory(code, null);
    assert.ok(story.length <= 100, `${code}: ${story.length} caracteres`);
    assert.ok(!/\p{Extended_Pictographic}/u.test(story), `${code} tem emoji`);
    assert.doesNotMatch(story, /servidor|infraestrutura/i);
  }
});

test('mini-história resolve pelo nome e cai no tema quando não há texto específico', () => {
  assert.equal(insigniaStory('fundador', null), insigniaStory(null, 'Fundador'));
  assert.match(insigniaStory('custom-2026', 'Pioneiro da Areia'), /Pioneiro da Areia/);
  assert.match(insigniaStory(null, null), /Este símbolo/);
});

test('sheet ordena história, Sobre e Como conquistar', () => {
  const sections = insigniaSheetSections({
    code: 'trono',
    name: 'Trono',
    description: 'Descrição real.',
    criteria: 'Critério real.',
  });
  assert.deepEqual(
    sections.map((section) => section.key),
    ['story', 'about', 'criteria'],
  );
  assert.equal(sections[0].text, insigniaStory('trono', 'Trono'));
  assert.equal(sections[1].text, 'Descrição real.');
  assert.equal(sections[2].text, 'Critério real.');
});

test('sheet sem descrição/critério mantém a história e não duplica texto igual', () => {
  assert.deepEqual(
    insigniaSheetSections({ code: 'lenda' }).map((section) => section.key),
    ['story'],
  );
  assert.deepEqual(
    insigniaSheetSections({
      code: 'fundador',
      description: 'Mesmo texto.',
      criteria: 'mesmo TEXTO.',
    }).map((section) => section.key),
    ['story', 'about'],
  );
});
