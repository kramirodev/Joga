import assert from 'node:assert/strict';
import test from 'node:test';

import { cardThemeIdFor, resolveCardTheme } from './themeMapping.ts';

test('theme_id do servidor vira card apenas para arte conhecida ou sem-arte', () => {
  assert.equal(cardThemeIdFor('noite-quadra'), 'noite-quadra');
  assert.equal(cardThemeIdFor('ceu-claro'), 'ceu-claro');
  assert.equal(cardThemeIdFor('sem-arte'), 'sem-arte');
  assert.equal(cardThemeIdFor(null), null);
  assert.equal(cardThemeIdFor(undefined), null);
  assert.equal(cardThemeIdFor('desconhecido'), null);
  assert.equal(cardThemeIdFor('claro'), null);
  assert.equal(cardThemeIdFor('escuro'), null);
});

test('servidor respondeu: a escolha dele vence o cache', () => {
  assert.equal(
    resolveCardTheme({ serverThemeId: 'golden-hour', cachedCardThemeId: 'sem-arte' }),
    'golden-hour',
  );
  assert.equal(
    resolveCardTheme({ serverThemeId: 'sem-arte', cachedCardThemeId: 'dia-de-jogo' }),
    'sem-arte',
  );
});

test('null no servidor cai no padrão mesmo com cache diferente', () => {
  assert.equal(
    resolveCardTheme({ serverThemeId: null, cachedCardThemeId: 'ceu-vermelho' }),
    'noite-quadra',
  );
});

test('arte desconhecida usa o fallback atual do catálogo', () => {
  assert.equal(resolveCardTheme({ serverThemeId: 'arte-do-futuro' }), 'claro');
});

test('servidor sem resposta: cache acelera a abertura', () => {
  assert.equal(resolveCardTheme({ cachedCardThemeId: 'ceu-vermelho' }), 'ceu-vermelho');
  assert.equal(resolveCardTheme({ cachedCardThemeId: null }), 'noite-quadra');
  assert.equal(resolveCardTheme({ cachedCardThemeId: 'nao-existe' }), 'noite-quadra');
});
