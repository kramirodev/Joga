import assert from 'node:assert/strict';
import test from 'node:test';

import {
  availableCardInstallments,
  catalogPixParts,
  catalogPlanPrice,
  catalogProductTitle,
  catalogStatusLabel,
  entitlementLabel,
  isBase64Image,
  looksLikePixPayload,
  normalizeSeasonPassDetail,
  normalizeSubscriptionDetail,
  paymentMethodLabel,
  refundNetLabel,
  refundQuoteCanRequest,
  refundQuoteStatusLabel,
  refundUnavailableLabel,
  refundWindowCopy,
  seasonPassInstallmentValues,
  seasonPassPrice,
} from './catalog.ts';

const catalog = {
  catalog_version: 1,
  plans: [],
  season_pass: null,
  payment_methods: {
    pix: { installments: [1] },
    card: { subscription: [1, 3], season_pass: [1, 3, 6] },
  },
  refund_enabled: true,
  current_subscription: null,
  current_season_pass: null,
};

const seasonPass = {
  code: 'passe_temporada',
  label: 'Passe de temporada',
  months: 3,
  tickets_included: 6,
  pix_cents: 4250,
  card_1x_cents: 4497,
  card_3x_cents: 4699,
  card_3x_installments_cents: [1566, 1566, 1567],
  entitlements: ['season_track', 'private_lobby'],
};

test('assinatura nunca parcela e passe aceita só 1x e 3x', () => {
  assert.deepEqual(availableCardInstallments(catalog, 'subscription'), [1]);
  assert.deepEqual(availableCardInstallments(catalog, 'season_pass'), [1, 3]);
  assert.deepEqual(availableCardInstallments(null, 'subscription'), [1]);
  assert.deepEqual(availableCardInstallments(null, 'season_pass'), [1, 3]);
});

test('preço de tabela vem do produto, por meio e parcelamento', () => {
  const plan = {
    code: 'joga-20',
    label: '20 ingressos',
    tickets_per_month: 20,
    months: 1,
    pix_cents: 6800,
    card_1x_cents: 7200,
    entitlements: [],
  };
  assert.equal(catalogPlanPrice(plan, 'pix'), 6800);
  assert.equal(catalogPlanPrice(plan, 'card'), 7200);
  assert.equal(seasonPassPrice(seasonPass, 'pix', 1), 4250);
  assert.equal(seasonPassPrice(seasonPass, 'card', 1), 4497);
  assert.equal(seasonPassPrice(seasonPass, 'card', 3), 4699);
  assert.deepEqual(seasonPassInstallmentValues(seasonPass, 'card', 3), [1566, 1566, 1567]);
  assert.deepEqual(seasonPassInstallmentValues(seasonPass, 'pix', 1), [4250]);
});

test('rótulos de meio, produto, status e benefícios', () => {
  assert.equal(paymentMethodLabel('pix'), 'Pix');
  assert.equal(paymentMethodLabel('card', 1), 'Cartão 1x');
  assert.equal(paymentMethodLabel('card', 3), 'Cartão 3x');
  assert.equal(catalogProductTitle('subscription'), 'Assinatura');
  assert.equal(catalogProductTitle('season_pass'), 'Passe de temporada');
  assert.equal(catalogStatusLabel('active'), 'ATIVO');
  assert.equal(catalogStatusLabel('pending'), 'AGUARDANDO PAGAMENTO');
  assert.equal(catalogStatusLabel('refunded'), 'REEMBOLSADO');
  assert.equal(entitlementLabel('advanced_stats'), 'Estatísticas avançadas');
  assert.equal(entitlementLabel('novo_beneficio'), 'Novo beneficio');
});

test('QR é reconhecido sem confundir código Pix com imagem', () => {
  const payload = `00020126${'x'.repeat(240)}`;
  assert.equal(looksLikePixPayload(payload), true);
  assert.equal(isBase64Image(payload), false);
  assert.equal(isBase64Image(`iVBORw0KGgo${'A'.repeat(240)}`), true);
  assert.deepEqual(catalogPixParts({ qr_code: payload, copy_paste: 'copia', expires_at: null }), {
    copyPaste: 'copia',
    qrImageBase64: null,
    qrImageUri: null,
  });
  assert.deepEqual(
    catalogPixParts({
      qr_code: `iVBORw0KGgo${'A'.repeat(240)}`,
      copy_paste: null,
      expires_at: null,
    }),
    {
      copyPaste: null,
      qrImageBase64: `iVBORw0KGgo${'A'.repeat(240)}`,
      qrImageUri: null,
    },
  );
});

test('detalhe aceita produto puro ou envelope com pagamento', () => {
  const subscription = {
    id: 'sub-1',
    plan_code: 'joga-20',
    plan_label: '20 ingressos',
    status: 'pending',
    tickets_per_month: 20,
    amount_cents: 6800,
    payment_method: 'pix',
    installments: 1,
    starts_at: null,
    ends_at: null,
    paid_at: null,
  };
  const payment = {
    status: 'pending',
    amount_cents: 6800,
    pix: null,
    checkout_url: null,
  };
  assert.deepEqual(normalizeSubscriptionDetail(subscription), {
    subscription,
    payment: null,
  });
  assert.deepEqual(normalizeSubscriptionDetail({ subscription, payment }), {
    subscription,
    payment,
  });
  const pass = {
    id: 'pass-1',
    status: 'pending',
    tickets_included: 6,
    tickets_granted: 0,
    tickets_redeemed: 0,
    amount_cents: 4250,
    payment_method: 'pix',
    installments: 1,
    starts_at: null,
    ends_at: null,
    paid_at: null,
  };
  assert.deepEqual(normalizeSeasonPassDetail({ season_pass: pass, payment }), {
    seasonPass: pass,
    payment,
  });
  assert.deepEqual(normalizeSeasonPassDetail(pass), { seasonPass: pass, payment: null });
});

test('cotação libera o pedido só quando elegível e com a flag ligada', () => {
  const quoted = {
    status: 'quoted',
    eligible: true,
    refund_enabled: true,
    gross_cents: 6800,
    fee_cents: 67,
    deduction_cents: 2040,
    net_cents: 4693,
    unavailable_reason: null,
  };
  assert.equal(refundQuoteCanRequest(quoted), true);
  assert.equal(refundQuoteCanRequest({ ...quoted, eligible: false }), false);
  assert.equal(refundQuoteCanRequest({ ...quoted, refund_enabled: false }), false);
  assert.equal(refundQuoteCanRequest({ ...quoted, status: 'processed' }), false);
  assert.equal(refundQuoteCanRequest(null), false);
});

test('cotação desligada e status real têm rótulo de produto', () => {
  assert.equal(
    refundUnavailableLabel('refund_disabled'),
    'Pedidos de reembolso estão indisponíveis agora.',
  );
  assert.equal(
    refundUnavailableLabel('outside_window'),
    'O prazo para pedir este reembolso terminou.',
  );
  assert.equal(
    refundUnavailableLabel('refund_window_expired'),
    'O prazo de 7 dias úteis terminou.',
  );
  assert.equal(
    refundUnavailableLabel('codigo_desconhecido'),
    'Este pagamento não pode ser reembolsado agora.',
  );
  assert.match(refundWindowCopy(null), /7 dias úteis após o pagamento/);
  assert.match(refundWindowCopy('2026-12-05T23:59:00Z'), /^Prazo: até /);
  assert.equal(refundQuoteStatusLabel('quoted'), 'VALOR CALCULADO');
  assert.equal(refundQuoteStatusLabel('processed'), 'REEMBOLSADO');
  assert.equal(refundQuoteStatusLabel('pending'), 'EM ANDAMENTO');
  assert.equal(refundQuoteStatusLabel('failed'), 'NÃO CONCLUÍDO');
  assert.equal(refundNetLabel('quoted'), 'Valor a devolver');
  assert.equal(refundNetLabel('processed'), 'Valor devolvido');
});
