import assert from 'node:assert/strict';
import test from 'node:test';

import { eloFromPoints, eloFromProgress, rankingEntryDisplay } from './elo.ts';

test('elo: 90 + 16 = 106 sobe de IV para III e fica com 6 pontos', () => {
  const before = eloFromPoints('GOLD', 90);
  assert.equal(before.label, 'CAMPEÃO IV');
  assert.equal(before.pointsInSubdivision, 90);
  const after = eloFromPoints('GOLD', 106);
  assert.equal(after.label, 'CAMPEÃO III');
  assert.equal(after.pointsInSubdivision, 6);
  assert.equal(after.barPercent, 6);
});

test('elo: 390 + 16 = 406 vira o elo seguinte na subdivisão IV', () => {
  const atTop = eloFromPoints('GOLD', 390);
  assert.equal(atTop.label, 'CAMPEÃO I');
  assert.equal(atTop.pointsInSubdivision, 90);
  const next = eloFromPoints('GOLD', 406);
  assert.equal(next.label, 'COROADO IV');
  assert.equal(next.pointsInSubdivision, 6);
});

test('elo: progress 0..1 usa 400 pontos e não mostra MMR', () => {
  const display = eloFromProgress('PLATINUM', 0.265);
  assert.equal(display.label, 'COROADO III');
  assert.equal(display.points, 106);
  assert.equal(display.pointsInSubdivision, 6);
  assert.equal(display.barPercent, 6);
});

test('elo: provisional fica EM COLOCAÇÃO sem subdivisão', () => {
  const display = eloFromProgress('BRONZE', 0.5, true);
  assert.equal(display.label, 'EM COLOCAÇÃO');
  assert.equal(display.subdivision, null);
  assert.equal(display.points, null);
  assert.equal(display.barPercent, null);
});

test('elo: rótulo público em pt-BR e nome novo do elo caem na mesma faixa', () => {
  const fromPublicLabel = eloFromProgress('PRATA', 0.265);
  assert.equal(fromPublicLabel.elo, 'competidor');
  assert.equal(fromPublicLabel.label, 'COMPETIDOR III');
  assert.equal(fromPublicLabel.points, 106);

  const fromEloName = eloFromProgress('CAMPEÃO', 0.5);
  assert.equal(fromEloName.elo, 'campeao');
  assert.equal(fromEloName.label, 'CAMPEÃO II');
});

test('elo: sem progress mostra só o elo, sem inventar pontos', () => {
  const display = eloFromProgress('DIAMOND', null);
  assert.equal(display.label, 'LENDA');
  assert.equal(display.points, null);
  assert.equal(display.barPercent, null);
});

test('elo: topo não transborda para um elo inexistente', () => {
  const display = eloFromPoints('DIAMOND', 400);
  assert.equal(display.label, 'LENDA I');
  assert.equal(display.barPercent, 100);
});

test('ranking: elo + subdivisão e OP vêm do servidor', () => {
  assert.deepEqual(
    rankingEntryDisplay({ op: 0, elo: 'INICIADO', subdivision: 4, inLegend: false }),
    { eloLabel: 'INICIADO IV', opLabel: '0 OP', legacy: false },
  );
  assert.deepEqual(
    rankingEntryDisplay({ op: 45, elo: 'COROADO', subdivision: 1, inLegend: false }),
    { eloLabel: 'COROADO I', opLabel: '45 OP', legacy: false },
  );
});

test('ranking: in_legend mostra LENDA e o OP da disputa', () => {
  assert.deepEqual(
    rankingEntryDisplay({ op: 130, elo: 'LENDA', subdivision: null, inLegend: true }),
    { eloLabel: 'LENDA', opLabel: '130 OP', legacy: false },
  );
  assert.equal(
    rankingEntryDisplay({ op: 130, elo: null, subdivision: null, inLegend: true }).eloLabel,
    'LENDA',
  );
});

test('ranking: op=0 e elo=null mantém a leitura legada por divisão', () => {
  assert.deepEqual(rankingEntryDisplay({ op: 0, elo: null, subdivision: null, inLegend: false }), {
    eloLabel: null,
    opLabel: null,
    legacy: true,
  });
  assert.equal(rankingEntryDisplay({ op: null, elo: null, inLegend: null }).legacy, true);
});

test('ranking: sem OP mas com elo não inventa pontos', () => {
  assert.deepEqual(
    rankingEntryDisplay({ op: null, elo: 'COMPETIDOR', subdivision: 3, inLegend: false }),
    { eloLabel: 'COMPETIDOR III', opLabel: null, legacy: false },
  );
});
