import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BETA_MONEY_ACTIONS,
  BETA_MONEY_DETAIL,
  BETA_MONEY_MODAL_ID,
  BETA_MONEY_NOTICE,
  BETA_MONEY_ROUTES,
  BETA_MONEY_TITLE,
  BETA_SUBSCRIPTION_BADGE,
  BETA_SUBSCRIPTION_CTA,
  BETA_SUBSCRIPTION_DETAIL,
  BETA_SUBSCRIPTION_NOTICE,
  BETA_SUBSCRIPTION_TITLE,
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
  assert.equal(BETA_MONEY_TITLE, 'Em breve');
  assert.match(BETA_MONEY_NOTICE, /chega em breve/i);
  assert.doesNotMatch(BETA_MONEY_NOTICE, /dinheiro/i);
  assert.match(BETA_MONEY_DETAIL, /ingressos e créditos continuam válidos/i);
});

test('assinatura mensal tem estado próprio de beta, sem "indisponível" genérico', () => {
  assert.equal(BETA_SUBSCRIPTION_BADGE, 'EM BREVE');
  assert.match(BETA_SUBSCRIPTION_TITLE, /em breve/i);
  assert.match(BETA_SUBSCRIPTION_NOTICE, /depois do beta/i);
  assert.match(BETA_SUBSCRIPTION_DETAIL, /bloqueada nesta versão/i);
  assert.match(BETA_SUBSCRIPTION_DETAIL, /ingressos e o crédito antigo continuam valendo/i);
  assert.equal(BETA_SUBSCRIPTION_CTA, 'Entender');
  assert.doesNotMatch(BETA_SUBSCRIPTION_NOTICE, /indispon/i);
  assert.doesNotMatch(BETA_SUBSCRIPTION_DETAIL, /indispon/i);
  assert.equal(betaMoneyBlockedRoute('pass'), true);
  assert.equal(betaMoneyBlockedRoute('checkout-pass'), true);
});
