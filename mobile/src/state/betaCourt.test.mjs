import assert from 'node:assert/strict';
import test from 'node:test';

import { BETA_COURT_NOTICE, betaCourtBlocked, betaCourtForSearch } from './betaCourt.ts';

test('beta só permite quadra pública na fila', () => {
  assert.equal(betaCourtBlocked('PUBLIC_ONLY'), false);
  assert.equal(betaCourtBlocked('PRIVATE_ONLY'), true);
  assert.equal(betaCourtBlocked('ANY'), true);
  assert.equal(betaCourtForSearch(), 'PUBLIC_ONLY');
});

test('aviso da quadra explica a beta', () => {
  assert.match(BETA_COURT_NOTICE, /beta/i);
  assert.match(BETA_COURT_NOTICE, /quadra pública/i);
});
