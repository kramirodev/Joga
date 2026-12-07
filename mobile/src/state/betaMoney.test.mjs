import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BETA_MONEY_ACTIONS,
  BETA_MONEY_NOTICE,
  BETA_MONEY_ROUTES,
  betaMoneyBlocked,
  betaMoneyBlockedRoute,
} from './betaMoney.ts';

test('beta bloqueia todos os pontos de entrada de dinheiro', () => {
  for (const action of BETA_MONEY_ACTIONS) {
    assert.equal(betaMoneyBlocked(action), true, `${action} deveria estar bloqueado`);
  }
});

test('beta bloqueia todas as rotas de catálogo/checkout/gestão', () => {
  for (const route of BETA_MONEY_ROUTES) {
    assert.equal(betaMoneyBlockedRoute(route), true, `${route} deveria estar bloqueada`);
  }
  for (const route of ['home', 'wallet', 'wallet-breakdown', 'season', 'profile-me']) {
    assert.equal(betaMoneyBlockedRoute(route), false, `${route} não é dinheiro`);
  }
});

test('beta não bloqueia navegação nem leitura de saldo', () => {
  for (const action of ['wallet', 'wallet-breakdown', 'match-cost', 'pass-receipt-view']) {
    assert.equal(betaMoneyBlocked(action), false, `${action} não é pagamento`);
  }
});

test('aviso da beta é explícito e curto', () => {
  assert.match(BETA_MONEY_NOTICE, /beta/i);
  assert.match(BETA_MONEY_NOTICE, /não envolve dinheiro/i);
});
