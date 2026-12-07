import assert from 'node:assert/strict';
import test from 'node:test';

import { appThemeIdFor, cardThemeIdFor } from './themeMapping.ts';

test('backend theme_id separa tema do app e card', () => {
  assert.equal(appThemeIdFor('claro'), 'claro');
  assert.equal(appThemeIdFor('escuro'), 'escuro');
  assert.equal(appThemeIdFor('noite-quadra'), 'escuro');
  assert.equal(appThemeIdFor('ceu-claro'), 'claro');
  assert.equal(appThemeIdFor('desconhecido'), null);

  assert.equal(cardThemeIdFor('claro'), null);
  assert.equal(cardThemeIdFor('escuro'), null);
  assert.equal(cardThemeIdFor('noite-quadra'), 'noite-quadra');
  assert.equal(cardThemeIdFor('desconhecido'), null);
});
