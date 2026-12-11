import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PROFILE_CARD_ASPECT_RATIO,
  profileCardBadgeSummary,
  profileCardChrome,
  profileCardEloBlock,
  profileCardHeightForWidth,
  profileCardMetrics,
  profileCardPositionLabel,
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

test('rodapé mostra a posição geral só quando o servidor devolve', () => {
  assert.equal(profileCardPositionLabel({ position: 123, inPlacement: false }), '#123 GERAL');
  assert.equal(profileCardPositionLabel({ position: 0, inPlacement: false }), '#0 GERAL');
  assert.equal(profileCardPositionLabel({ position: null, inPlacement: true }), 'EM COLOCAÇÃO');
  assert.equal(profileCardPositionLabel({ position: null, inPlacement: false }), null);
  assert.equal(profileCardPositionLabel({ position: undefined, inPlacement: null }), null);
});

test('colunas usam valor real ou — para ausência, nunca número inventado', () => {
  assert.deepEqual(profileCardMetrics({ record: null, wins: null, presence: null }), [
    { label: 'Partidas', value: '—' },
    { label: 'Presença', value: '—' },
    { label: 'Vitórias', value: '—' },
  ]);
  assert.deepEqual(profileCardMetrics({ record: 0, wins: 0, presence: '0%' }), [
    { label: 'Partidas', value: '0' },
    { label: 'Presença', value: '0%' },
    { label: 'Vitórias', value: '—' },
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

test('bloco do elo usa o estado do servidor: elo + subdivisão e OP', () => {
  const base = {
    fallbackLabel: 'SEM COLOCAÇÃO',
    inPlacement: false,
    placementMatchesPlayed: 0,
    inLegend: false,
  };
  assert.deepEqual(profileCardEloBlock({ ...base, elo: 'INICIADO', subdivision: 4, op: 0 }), {
    title: 'INICIADO IV',
    op: '0',
  });
  assert.deepEqual(profileCardEloBlock({ ...base, elo: 'COMPETIDOR', subdivision: 3, op: 45 }), {
    title: 'COMPETIDOR III',
    op: '45',
  });
  assert.deepEqual(profileCardEloBlock({ ...base, elo: 'COROADO', subdivision: 1, op: 100 }), {
    title: 'COROADO I',
    op: '100',
  });
  assert.deepEqual(profileCardEloBlock({ ...base, elo: 'LENDA', subdivision: null, op: 130 }), {
    title: 'LENDA',
    op: '130',
  });
  assert.deepEqual(
    profileCardEloBlock({ ...base, elo: 'COROADO', subdivision: 1, op: 130, inLegend: true }),
    { title: 'LENDA', op: '130' },
  );
});

test('colocação mostra N/5 e não inventa OP', () => {
  const base = {
    fallbackLabel: 'SEM COLOCAÇÃO',
    elo: null,
    subdivision: null,
    op: 0,
    inPlacement: true,
    inLegend: false,
  };
  assert.deepEqual(profileCardEloBlock({ ...base, placementMatchesPlayed: 2 }), {
    title: 'EM COLOCAÇÃO (2/5)',
    op: '—',
  });
  assert.deepEqual(profileCardEloBlock({ ...base, placementMatchesPlayed: null }), {
    title: 'EM COLOCAÇÃO',
    op: '—',
  });
  assert.deepEqual(profileCardEloBlock({ ...base, placementMatchesPlayed: 9 }), {
    title: 'EM COLOCAÇÃO (5/5)',
    op: '—',
  });
});

test('sem estado novo cai no rótulo legado e não mostra OP', () => {
  const base = {
    elo: null,
    subdivision: null,
    op: null,
    inPlacement: false,
    placementMatchesPlayed: null,
    inLegend: null,
  };
  assert.deepEqual(profileCardEloBlock({ ...base, fallbackLabel: 'COMPETIDOR II' }), {
    title: 'COMPETIDOR II',
    op: null,
  });
  assert.deepEqual(profileCardEloBlock({ ...base, fallbackLabel: '' }), {
    title: 'SEM COLOCAÇÃO',
    op: null,
  });
});
