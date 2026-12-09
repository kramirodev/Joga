import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PROFILE_CARD_ASPECT_RATIO,
  profileCardBadgeSummary,
  profileCardChrome,
  profileCardHeightForWidth,
  profileCardMetrics,
  profileCardSeasonBadge,
  profileCardThemeLabel,
} from './profileCardModel.ts';

const ownInput = {
  badgeSummary: 'Nenhuma insígnia equipada',
  presence: '92%',
  walletLine: '0 ingressos na carteira',
};

test('card shared não renderiza os três textos privados; own renderiza', () => {
  const shared = profileCardChrome('shared', ownInput);
  assert.deepEqual(shared, {
    badgeSummary: null,
    checkin: null,
    wallet: null,
    seeAll: null,
  });
  const sharedText = Object.values(shared).filter(Boolean).join(' | ');
  for (const label of ['Nenhuma insígnia equipada', 'Check-in', 'Ver todas']) {
    assert.equal(sharedText.includes(label), false, `shared não pode mostrar "${label}"`);
  }

  const own = profileCardChrome('own', ownInput);
  assert.equal(own.badgeSummary, 'Nenhuma insígnia equipada');
  assert.equal(own.checkin, 'Check-in 92%');
  assert.equal(own.wallet, '0 ingressos na carteira');
  assert.equal(own.seeAll, 'Ver todas →');
  const ownText = Object.values(own).filter(Boolean).join(' | ');
  for (const label of ['Nenhuma insígnia equipada', 'Check-in', 'Ver todas']) {
    assert.equal(ownText.includes(label), true, `own deve manter "${label}"`);
  }
});

test('card mantém 4:5 em 1080 e em telas pequenas', () => {
  assert.equal(PROFILE_CARD_ASPECT_RATIO, 4 / 5);
  assert.equal(profileCardHeightForWidth(1080), 1350);
  assert.equal(profileCardHeightForWidth(360), 450);
  assert.equal(profileCardHeightForWidth(320), 400);
});

test('rodapé do card usa o nome do tema atual, inclusive sem-arte', () => {
  assert.equal(profileCardThemeLabel('noite-quadra'), 'NOITE NA QUADRA');
  assert.equal(profileCardThemeLabel('sem-arte'), 'SEM ARTE');
  assert.equal(profileCardThemeLabel(null), 'NOITE NA QUADRA');
});

test('topo mostra TEMPORADA N sem inventar temporada', () => {
  assert.equal(profileCardSeasonBadge('T4 2026'), 'TEMPORADA 4');
  assert.equal(profileCardSeasonBadge('T12'), 'TEMPORADA 12');
  assert.equal(profileCardSeasonBadge(null), 'TEMPORADA');
});

test('colunas usam valor real ou Vazio, nunca número inventado', () => {
  assert.deepEqual(profileCardMetrics({ record: null, wins: null, presence: null }), [
    { label: 'Partidas', value: 'Vazio' },
    { label: 'Presença', value: 'Vazio' },
    { label: 'Vitórias', value: 'Vazio' },
  ]);
  assert.deepEqual(profileCardMetrics({ record: 42, wins: 21, presence: '92%' }), [
    { label: 'Partidas', value: '42' },
    { label: 'Presença', value: '92%' },
    { label: 'Vitórias', value: '50%' },
  ]);
});

test('resumo de insígnias vazio tem o texto privado exato', () => {
  assert.equal(profileCardBadgeSummary(0, 0), 'Nenhuma insígnia equipada');
  assert.equal(profileCardBadgeSummary(1, 1), '1 insígnia conquistada');
  assert.equal(profileCardBadgeSummary(null, 2), '2 insígnias equipadas');
});
