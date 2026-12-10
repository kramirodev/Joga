import assert from 'node:assert/strict';
import test from 'node:test';

import { trailSummary } from './trailSummary.ts';

function level(overrides = {}) {
  return {
    level: 1,
    xp_required: 150,
    item_code: null,
    item_name: null,
    free_tickets: 0,
    track: 'free',
    claimed: false,
    available: false,
    ...overrides,
  };
}

function track(levels, overrides = {}) {
  return {
    season: { code: '2026-Q4', starts_at: '2026-10-01', ends_at: '2026-12-31' },
    xp_total: 320,
    level: 7,
    has_pass: false,
    levels,
    ...overrides,
  };
}

test('usa a recompensa disponível no nível atual', () => {
  const summary = trailSummary(
    track([
      level({ level: 7, item_name: 'Ingresso bônus', available: true }),
      level({ level: 8, item_name: 'Efeito de perfil' }),
    ]),
    7,
  );
  assert.equal(summary.level, 7);
  assert.equal(summary.xp, 320);
  assert.equal(summary.reward, 'Ingresso bônus');
  assert.equal(summary.rewardLevel, 7);
  assert.equal(summary.rewardAvailable, true);
  assert.equal(summary.complete, false);
});

test('sem recompensa disponível, mostra a próxima acima do nível atual', () => {
  const summary = trailSummary(
    track([
      level({ level: 7, item_name: 'Ingresso bônus', claimed: true }),
      level({ level: 8, item_name: 'Efeito de perfil' }),
      level({ level: 9, item_name: 'Moldura' }),
    ]),
    7,
  );
  assert.equal(summary.reward, 'Efeito de perfil');
  assert.equal(summary.rewardLevel, 8);
  assert.equal(summary.rewardAvailable, false);
});

test('usa ingressos quando o item não tem nome', () => {
  const summary = trailSummary(track([level({ level: 8, free_tickets: 2 })]), 7);
  assert.equal(summary.reward, '2 ingressos');
  assert.equal(summary.rewardLevel, 8);
});

test('sem track mantém nível/XP quando existem e não inventa recompensa', () => {
  const summary = trailSummary(null, 7, 320);
  assert.deepEqual(summary, {
    level: 7,
    xp: 320,
    reward: null,
    rewardLevel: null,
    rewardAvailable: false,
    complete: false,
  });
});

test('sem nível, XP ou trilha não inventa nenhum número', () => {
  const summary = trailSummary(null);
  assert.equal(summary.level, null);
  assert.equal(summary.xp, null);
  assert.equal(summary.reward, null);
  assert.equal(summary.rewardLevel, null);
  assert.equal(summary.complete, false);
});

test('nível 0 nunca aparece: cai para o nível da trilha ou fica nulo', () => {
  const fromTrack = trailSummary(track([level({ level: 7, item_name: 'Ingresso' })]), 0);
  assert.equal(fromTrack.level, 7);

  const absolutelyUnknown = trailSummary(
    track([level({ level: 1, item_name: 'Ingresso' })], { level: 0 }),
    0,
  );
  assert.equal(absolutelyUnknown.level, null);
});

test('trilha inteira resgatada vira temporada completa', () => {
  const summary = trailSummary(
    track([
      level({ level: 1, item_name: 'Ingresso', claimed: true }),
      level({ level: 2, item_name: 'Moldura', claimed: true }),
    ]),
    2,
  );
  assert.equal(summary.reward, null);
  assert.equal(summary.complete, true);
});
