import assert from 'node:assert/strict';
import test from 'node:test';

import { canEditProfileCard, selectedCardThemeId } from './profileEdit.ts';

test('só o card do próprio perfil abre a edição', () => {
  assert.equal(canEditProfileCard('own'), true);
  assert.equal(canEditProfileCard('shared'), false);
});

test('tema do card usa o atual quando existe e cai no fallback quando não', () => {
  const choices = [{ id: 'noite-quadra' }, { id: 'sem-arte' }];
  assert.equal(selectedCardThemeId('noite-quadra', choices, 'sem-arte'), 'noite-quadra');
  assert.equal(selectedCardThemeId('tema-removido', choices, 'sem-arte'), 'sem-arte');
  assert.equal(selectedCardThemeId(null, choices, 'sem-arte'), 'sem-arte');
  assert.equal(selectedCardThemeId(undefined, [], 'sem-arte'), 'sem-arte');
});
