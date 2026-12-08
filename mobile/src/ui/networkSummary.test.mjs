import assert from 'node:assert/strict';
import test from 'node:test';

import {
  networkBandLabel,
  networkDateLabel,
  networkLocationLabel,
  networkMovementTotals,
  networkOccupancyPercent,
  networkPassState,
  networkSampleCopy,
  networkStrongestLead,
} from './networkSummary.ts';

const base = {
  generated_at: '2026-12-08T12:00:00Z',
  updated_on: '2026-12-08',
  window_days: 7,
  region: null,
  sample_size: 0,
  minimum_sample: 5,
  available: false,
  reason: 'insufficient_sample',
  courts: [],
  movement: [],
  pass_only: {
    available: false,
    reason: 'insufficient_sample',
    density: null,
    strongest_courts: null,
    occupancy: null,
  },
};

test('data do resumo não desloca de fuso', () => {
  assert.equal(networkDateLabel('2026-12-08'), '8 dez');
  assert.equal(networkDateLabel(null), '—');
  assert.equal(networkDateLabel('08/12/2026'), '—');
});

test('região e faixa usam só o que veio do servidor', () => {
  assert.equal(networkLocationLabel('São Paulo', 'SP'), 'São Paulo · SP');
  assert.equal(networkLocationLabel(null, 'SP'), 'SP');
  assert.equal(networkLocationLabel(null, null), null);
  assert.equal(networkBandLabel('manhã'), 'Manhã');
  assert.equal(networkBandLabel(''), 'Faixa');
});

test('estado do bloco pago distingue passe de amostra', () => {
  assert.equal(networkPassState(null), 'unavailable');
  assert.equal(networkPassState({ ...base.pass_only, reason: 'pass_required' }), 'pass_required');
  assert.equal(networkPassState(base.pass_only), 'insufficient_sample');
  assert.equal(
    networkPassState({
      available: true,
      reason: null,
      density: [],
      strongest_courts: [],
      occupancy: [],
    }),
    'available',
  );
});

test('amostra insuficiente não vira zero nem número de quadra', () => {
  assert.match(networkSampleCopy({ ...base, sample_size: 2 }), /2 registros/);
  assert.match(networkSampleCopy({ ...base, sample_size: 2 }), /mínimo de 5/);
  assert.match(
    networkSampleCopy({ ...base, available: true, reason: null, sample_size: 8 }),
    /8 registros na amostra de 7 dias/,
  );
});

test('ocupação é fração 0–1 e valor inválido não inventa percentual', () => {
  assert.equal(networkOccupancyPercent(0.6), 60);
  assert.equal(networkOccupancyPercent(1.4), 100);
  assert.equal(networkOccupancyPercent(-0.2), 0);
  assert.equal(networkOccupancyPercent(Number.NaN), null);
});

test('movimento soma partidas e lobbies da janela', () => {
  assert.deepEqual(
    networkMovementTotals([
      { matches: 2, lobbies: 3 },
      { matches: 1, lobbies: 0 },
    ]),
    { matches: 3, lobbies: 3 },
  );
});

test('quadra mais forte só aparece quando o bloco pago está liberado', () => {
  const summary = {
    ...base,
    available: true,
    sample_size: 8,
    pass_only: {
      available: true,
      reason: null,
      density: [],
      strongest_courts: [
        {
          court_id: 'c1',
          name: 'Arena Centro',
          city: 'São Paulo',
          state: 'SP',
          matches: 8,
          level: 'média',
        },
      ],
      occupancy: [],
    },
  };
  assert.equal(networkStrongestLead(summary), 'Arena Centro');
  assert.equal(
    networkStrongestLead({
      ...summary,
      pass_only: { ...summary.pass_only, available: false, reason: 'pass_required' },
    }),
    null,
  );
});
