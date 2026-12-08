import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BETA_MONEY_ACTIONS,
  BETA_MONEY_DETAIL,
  BETA_MONEY_MODAL_ID,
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

test('beta bloqueia rotas de catálogo, reserva e reembolso', () => {
  for (const route of BETA_MONEY_ROUTES) {
    assert.equal(betaMoneyBlockedRoute(route), true, `${route} deveria estar bloqueada`);
  }
  for (const route of [
    'home',
    'wallet',
    'wallet-breakdown',
    'season',
    'profile-me',
    'season-pass',
    'catalog-checkout',
  ]) {
    assert.equal(betaMoneyBlockedRoute(route), false, `${route} não é dinheiro`);
  }
});

test('beta não bloqueia navegação nem leitura de saldo', () => {
  for (const action of ['wallet', 'wallet-breakdown', 'match-cost', 'pass-receipt-view']) {
    assert.equal(betaMoneyBlocked(action), false, `${action} não é pagamento`);
  }
});

test('modal da beta tem id, texto principal e linha de créditos', () => {
  assert.equal(BETA_MONEY_MODAL_ID, 'beta-money');
  assert.match(BETA_MONEY_NOTICE, /funções com dinheiro estão desabilitadas/i);
  assert.match(BETA_MONEY_NOTICE, /por enquanto/i);
  assert.match(BETA_MONEY_DETAIL, /ingressos e créditos continuam válidos/i);
});
