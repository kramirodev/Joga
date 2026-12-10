import assert from 'node:assert/strict';
import test from 'node:test';

import {
  TUTORIAL_HOME_ROUTE,
  TUTORIAL_STEPS,
  TUTORIAL_VERSION,
  isTutorialDone,
  readTutorialSeen,
  shouldAutoStartTutorial,
  tutorialSeenKey,
  writeTutorialSeen,
} from './tutorial.ts';
import { tutorialHoleRect } from '../ui/tutorialGeometry.ts';

const baseGate = {
  ready: true,
  signedIn: true,
  hydrated: true,
  route: TUTORIAL_HOME_ROUTE,
  seenVersion: null,
  active: false,
  blocked: false,
  transitioning: false,
};

test('roteiro tem 9 passos, ids únicos e rotas conhecidas', () => {
  assert.equal(TUTORIAL_STEPS.length, 9);
  assert.equal(new Set(TUTORIAL_STEPS.map((step) => step.id)).size, TUTORIAL_STEPS.length);
  const routes = new Set(TUTORIAL_STEPS.map((step) => step.route));
  assert.deepEqual(
    [...routes].sort(),
    ['explore', 'friends', 'home', 'profile-me', 'queue', 'season', 'wallet'].sort(),
  );
  for (const step of TUTORIAL_STEPS) {
    assert.ok(step.anchors.length > 0, `passo ${step.id} sem âncora`);
    assert.ok(step.title.length > 0);
  }
});

test('busca aponta para as quatro etapas no layout atual', () => {
  const queueSteps = TUTORIAL_STEPS.filter((step) => step.route === 'queue');
  assert.deepEqual(
    queueSteps.map((step) => step.id),
    ['queue-search', 'queue-start'],
  );
  assert.deepEqual(queueSteps[0].anchors, ['queue-steps', 'queue-overview']);
  assert.deepEqual(queueSteps[1].anchors, ['queue-search-form', 'queue-edit', 'queue-steps']);
  for (const step of queueSteps) {
    assert.match(step.body, /esporte/i);
  }
  assert.ok(!TUTORIAL_STEPS.some((step) => step.id === 'queue-how'));
});

test('copy não fala de servidor/infraestrutura, cabe em 90 e não tem emoji', () => {
  for (const step of TUTORIAL_STEPS) {
    assert.ok(step.body.length <= 90, `${step.id}: ${step.body.length} caracteres`);
    assert.ok(!/servidor|infraestrutura|backend|api/i.test(step.body), step.id);
    assert.ok(!/\p{Extended_Pictographic}/u.test(step.body), `${step.id} tem emoji`);
  }
});

test('chave do tutorial é por conta e segura para o SecureStore', () => {
  const first = tutorialSeenKey('6a2f5d0e-0000-4000-8000-000000000001');
  const second = tutorialSeenKey('6a2f5d0e-0000-4000-8000-000000000002');
  assert.notEqual(first, second);
  assert.match(first, /^[A-Za-z0-9._-]+$/);
  assert.ok(first.includes('6a2f5d0e'));
});

test('versão vista bloqueia novo auto-início; versão antiga rearma', () => {
  assert.equal(isTutorialDone(null), false);
  assert.equal(isTutorialDone(TUTORIAL_VERSION - 1), false);
  assert.equal(isTutorialDone(TUTORIAL_VERSION), true);
  assert.equal(isTutorialDone(TUTORIAL_VERSION + 1), true);
});

test('auto-início só na Home com sessão pronta e chave ausente', () => {
  assert.equal(shouldAutoStartTutorial(baseGate), true);
  assert.equal(shouldAutoStartTutorial({ ...baseGate, route: 'queue' }), false);
  assert.equal(shouldAutoStartTutorial({ ...baseGate, ready: false }), false);
  assert.equal(shouldAutoStartTutorial({ ...baseGate, signedIn: false }), false);
  assert.equal(shouldAutoStartTutorial({ ...baseGate, hydrated: false }), false);
  assert.equal(shouldAutoStartTutorial({ ...baseGate, transitioning: true }), false);
  assert.equal(shouldAutoStartTutorial({ ...baseGate, blocked: true }), false);
  assert.equal(shouldAutoStartTutorial({ ...baseGate, active: true }), false);
  assert.equal(shouldAutoStartTutorial({ ...baseGate, seenVersion: undefined }), false);
  assert.equal(shouldAutoStartTutorial({ ...baseGate, seenVersion: TUTORIAL_VERSION }), false);
});

test('pular grava a versão e não reabre na mesma sessão', () => {
  const afterSkip = TUTORIAL_VERSION;
  assert.equal(isTutorialDone(afterSkip), true);
  assert.equal(shouldAutoStartTutorial({ ...baseGate, seenVersion: afterSkip }), false);
});

test('pular grava por conta e a leitura seguinte reconhece o visto', async () => {
  const memory = new Map();
  const store = {
    getItemAsync: async (key) => memory.get(key) ?? null,
    setItemAsync: async (key, value) => {
      memory.set(key, value);
    },
  };
  assert.equal(await readTutorialSeen(store, 'u-1'), null);
  assert.equal(await writeTutorialSeen(store, 'u-1'), true);
  assert.equal(await readTutorialSeen(store, 'u-1'), TUTORIAL_VERSION);
  assert.equal(await readTutorialSeen(store, 'u-2'), null);
  assert.equal(
    shouldAutoStartTutorial({
      ...baseGate,
      seenVersion: await readTutorialSeen(store, 'u-1'),
    }),
    false,
  );
});

test('armazenamento com valor inválido ou com erro conta como não visto', async () => {
  const broken = {
    getItemAsync: async () => 'nada',
    setItemAsync: async () => undefined,
  };
  assert.equal(await readTutorialSeen(broken, 'u-1'), null);
  const failing = {
    getItemAsync: async () => {
      throw new Error('keychain');
    },
    setItemAsync: async () => {
      throw new Error('keychain');
    },
  };
  assert.equal(await readTutorialSeen(failing, 'u-1'), null);
  assert.equal(await writeTutorialSeen(failing, 'u-1'), false);
});

test('converte âncora de janela para o furo local do overlay', () => {
  const overlay = { x: 10, y: 20, width: 400, height: 700 };
  const anchor = { x: 30, y: 120, width: 100, height: 40 };
  assert.deepEqual(tutorialHoleRect(overlay, anchor, 600, 6), {
    left: 14,
    top: 94,
    right: 126,
    bottom: 146,
  });
  assert.deepEqual(tutorialHoleRect(overlay, anchor, 600, 0), {
    left: 20,
    top: 100,
    right: 120,
    bottom: 140,
  });
});

test('furo é recortado nas bordas do overlay e da área útil', () => {
  const overlay = { x: 0, y: 0, width: 400, height: 700 };
  assert.deepEqual(tutorialHoleRect(overlay, { x: 0, y: 0, width: 50, height: 30 }, 600, 6), {
    left: 0,
    top: 0,
    right: 56,
    bottom: 36,
  });
  // Alvo ultrapassa a tab bar: o furo para no limite útil.
  assert.deepEqual(tutorialHoleRect(overlay, { x: 100, y: 590, width: 100, height: 40 }, 600, 6), {
    left: 94,
    top: 584,
    right: 206,
    bottom: 600,
  });
});

test('alvo fora da janela, atrás da tab bar ou sem área não vira furo', () => {
  const overlay = { x: 10, y: 20, width: 400, height: 700 };
  // Fora à direita.
  assert.equal(tutorialHoleRect(overlay, { x: 500, y: 100, width: 50, height: 50 }, 600, 6), null);
  // Inteiro abaixo da área útil (tab bar).
  assert.equal(tutorialHoleRect(overlay, { x: 100, y: 650, width: 50, height: 40 }, 600, 6), null);
  // Acima da janela (rolado para fora).
  assert.equal(tutorialHoleRect(overlay, { x: 100, y: -100, width: 50, height: 40 }, 600, 6), null);
  // Sem largura/altura.
  assert.equal(tutorialHoleRect(overlay, { x: 100, y: 100, width: 0, height: 40 }, 600, 6), null);
  assert.equal(tutorialHoleRect(overlay, { x: 100, y: 100, width: 40, height: 0 }, 600, 6), null);
});
