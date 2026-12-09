import assert from 'node:assert/strict';
import test from 'node:test';

import {
  QUEUE_WIZARD_STEPS,
  clampWizardStep,
  defaultCasualLevel,
  mergeSelectedSports,
  nextWizardStep,
  previousWizardStep,
  wizardProgress,
} from './queueWizard.ts';

test('wizard fica sempre entre 1 e 4 e avança/volta sem sair da faixa', () => {
  assert.equal(QUEUE_WIZARD_STEPS, 4);
  assert.equal(clampWizardStep(0), 1);
  assert.equal(clampWizardStep(2), 2);
  assert.equal(clampWizardStep(9), 4);
  assert.equal(nextWizardStep(1), 2);
  assert.equal(nextWizardStep(4), 4);
  assert.equal(previousWizardStep(3), 2);
  assert.equal(previousWizardStep(1), 1);
  assert.equal(wizardProgress(1), 25);
  assert.equal(wizardProgress(4), 100);
});

test('nível casual único: primeiro válido, ignora vazio e cai em intermediate', () => {
  assert.equal(defaultCasualLevel(['advanced', 'beginner']), 'advanced');
  assert.equal(defaultCasualLevel([null, undefined, 'pro', 'beginner']), 'beginner');
  assert.equal(defaultCasualLevel([null, undefined]), 'intermediate');
  assert.equal(defaultCasualLevel([]), 'intermediate');
});

test('perfil vazio + seleção cria um perfil esportivo por formato', () => {
  assert.deepEqual(mergeSelectedSports([], ['f1', 'f2'], 'beginner', 'PUBLIC_ONLY'), [
    { format_id: 'f1', level: 'beginner', court_preference: 'PUBLIC_ONLY' },
    { format_id: 'f2', level: 'beginner', court_preference: 'PUBLIC_ONLY' },
  ]);
});

test('a fila vence o perfil: atualiza selecionados e preserva os demais', () => {
  const profile = [
    { format_id: 'f1', level: 'advanced', court_preference: 'PRIVATE_ONLY' },
    { format_id: 'f3', level: 'intermediate', court_preference: 'ANY' },
  ];
  assert.deepEqual(mergeSelectedSports(profile, ['f1', 'f2'], 'beginner', 'PUBLIC_ONLY'), [
    { format_id: 'f1', level: 'beginner', court_preference: 'PUBLIC_ONLY' },
    { format_id: 'f3', level: 'intermediate', court_preference: 'ANY' },
    { format_id: 'f2', level: 'beginner', court_preference: 'PUBLIC_ONLY' },
  ]);
});
