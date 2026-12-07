import assert from 'node:assert/strict';
import test from 'node:test';

import {
  HONOR_MAX,
  HONOR_WINDOW_HOURS,
  honorRecordFor,
  honorWindowStatus,
  saveHonorRecord,
  toggleHonorSelection,
} from './honor.ts';

test('honra: janela de 48h só abre em partida finalizada', () => {
  const end = '2026-12-07T20:00:00Z';
  const base = { state: 'FINALIZED', scheduled_end_at: end };
  const at = Date.parse(end);
  assert.equal(honorWindowStatus(base, at), 'open');
  assert.equal(honorWindowStatus(base, at + HONOR_WINDOW_HOURS * 3_600_000), 'open');
  assert.equal(honorWindowStatus(base, at + HONOR_WINDOW_HOURS * 3_600_000 + 1), 'expired');
  assert.equal(honorWindowStatus({ ...base, state: 'CANCELLED' }, at), 'unavailable');
});

test('honra: seleção limita a 2, não inclui você e alterna', () => {
  assert.deepEqual(toggleHonorSelection([], 'u1', 'me'), ['u1']);
  assert.deepEqual(toggleHonorSelection(['u1'], 'u1', 'me'), []);
  assert.deepEqual(toggleHonorSelection(['u1', 'u2'], 'u3', 'me'), ['u1', 'u2']);
  assert.deepEqual(toggleHonorSelection([], 'me', 'me'), []);
  assert.equal(HONOR_MAX, 2);
});

test('honra: registro local guarda envio/pulo sem inventar contagem pública', () => {
  const sent = saveHonorRecord('m1', ['u1', 'u2', 'u3'], 'sent');
  assert.deepEqual(sent.playerIds, ['u1', 'u2']);
  assert.equal(honorRecordFor('m1')?.status, 'sent');
  saveHonorRecord('m2', [], 'skipped');
  assert.equal(honorRecordFor('m2')?.status, 'skipped');
});
