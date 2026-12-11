import assert from 'node:assert/strict';
import test from 'node:test';

import { levelPercent, levelProgressLabel, seasonSnapshot, trailSummary } from './trailSummary.ts';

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
      level({ level: 7, xp_required: 1050, item_name: 'Ingresso bônus', claimed: true }),
      level({ level: 8, xp_required: 1200, item_name: 'Efeito de perfil' }),
      level({ level: 9, xp_required: 1350, item_name: 'Moldura' }),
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
  const summary = trailSummary(null, 7, 320, 1200);
  assert.deepEqual(summary, {
    level: 7,
    xp: 320,
    nextXp: 1200,
    xpToNext: 880,
    nextLevel: 8,
    levelXp: 0,
    levelSpan: 150,
    reward: null,
    rewardLevel: null,
    rewardAvailable: false,
    complete: false,
  });
});

test('sem trilha, o progresso sozinho mantém a mesma fração de nível', () => {
  const level4 = trailSummary(null, 4, 700, 750);
  assert.equal(level4.levelXp, 100);
  assert.equal(level4.levelSpan, 150);
  assert.equal(levelProgressLabel(level4), 'Nível 4 · 100/150 XP');
  assert.equal(levelPercent(level4), 67);

  const level0 = trailSummary(null, 0, 0, 150);
  assert.equal(level0.levelXp, 0);
  assert.equal(level0.levelSpan, 150);
  assert.equal(levelProgressLabel(level0), 'Nível 0 · 0/150 XP');
});

test('sem nível, XP ou trilha não inventa nenhum número', () => {
  const summary = trailSummary(null);
  assert.equal(summary.level, null);
  assert.equal(summary.xp, null);
  assert.equal(summary.nextXp, null);
  assert.equal(summary.xpToNext, null);
  assert.equal(summary.nextLevel, null);
  assert.equal(summary.levelXp, null);
  assert.equal(summary.levelSpan, null);
  assert.equal(summary.reward, null);
  assert.equal(summary.rewardLevel, null);
  assert.equal(summary.complete, false);
});

test('conta nova mostra nível 0 e 0/150 XP, nunca "—"', () => {
  const summary = trailSummary(
    track([level({ level: 1 }), level({ level: 2, xp_required: 300 })], {
      xp_total: 0,
      level: 0,
    }),
    0,
    0,
    150,
  );
  assert.equal(summary.level, 0);
  assert.equal(summary.xp, 0);
  assert.equal(summary.nextXp, 150);
  assert.equal(summary.xpToNext, 150);
  assert.equal(summary.nextLevel, 1);
  assert.equal(summary.levelXp, 0);
  assert.equal(summary.levelSpan, 150);
});

test('XP dentro do nível vira 0/150 no piso e 100/150 no meio', () => {
  const levels = [
    level({ level: 1, xp_required: 150 }),
    level({ level: 2, xp_required: 300 }),
    level({ level: 3, xp_required: 450 }),
  ];
  const atFloor = trailSummary(track(levels, { xp_total: 150, level: 1 }), 1, 150, 300);
  assert.equal(atFloor.levelXp, 0);
  assert.equal(atFloor.levelSpan, 150);
  assert.equal(atFloor.xpToNext, 150);

  const inMiddle = trailSummary(track(levels, { xp_total: 250, level: 1 }), 1, 250, 300);
  assert.equal(inMiddle.levelXp, 100);
  assert.equal(inMiddle.levelSpan, 150);
  assert.equal(inMiddle.nextLevel, 2);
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

test('uma leitura só: a fonte com mais XP alimenta nível e XP juntos', () => {
  const trackData = track(
    [
      level({ level: 1 }),
      level({ level: 4, xp_required: 600 }),
      level({ level: 5, xp_required: 750 }),
    ],
    { xp_total: 700, level: 4 },
  );
  const progress = { level: 0, xp_total: 0, next_level_xp: 150 };

  const snapshot = seasonSnapshot(trackData, progress);
  assert.deepEqual(snapshot, { level: 4, xp: 700, nextXp: 750 });

  const summary = trailSummary(trackData, snapshot.level, snapshot.xp, snapshot.nextXp);
  assert.equal(summary.level, 4);
  assert.equal(summary.xp, 700);
  assert.equal(summary.levelXp, 100);
  assert.equal(summary.levelSpan, 150);
  assert.equal(levelProgressLabel(summary, String), 'Nível 4 · 100/150 XP');
  assert.equal(levelPercent(summary), 67);
});

test('uma leitura só: progresso mais novo vence a trilha em cache', () => {
  const staleTrack = track([level({ level: 1 })], { xp_total: 0, level: 0 });
  const snapshot = seasonSnapshot(staleTrack, { level: 4, xp_total: 700, next_level_xp: 750 });
  assert.deepEqual(snapshot, { level: 4, xp: 700, nextXp: 750 });
});

test('uma leitura só: sem nenhum dado não inventa nível/XP', () => {
  assert.deepEqual(seasonSnapshot(null, null), { level: null, xp: null, nextXp: null });
});

test('uma leitura só: trilha sem níveis (bootstrap) usa o next_level_xp do progresso', () => {
  const bootstrapTrack = track([], { xp_total: 700, level: 4 });
  const snapshot = seasonSnapshot(bootstrapTrack, {
    level: 4,
    xp_total: 700,
    next_level_xp: 750,
  });
  assert.deepEqual(snapshot, { level: 4, xp: 700, nextXp: 750 });
});
