import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyBootstrapHome,
  bootstrapErrorReason,
  bootstrapPatch,
  bootstrapQueue,
  emptyBootstrapHomeState,
  mergeBadges,
  mergeSeasonPass,
  mergeTrack,
  mergeWallet,
  resolveBootstrap,
} from './bootstrap.ts';

function entry(overrides = {}) {
  return {
    id: 'entry-1',
    format_id: 'format-1',
    mode: 'competitive',
    court_preference: 'ANY',
    level: 'intermediate',
    status: 'matched',
    radius_km: 10,
    created_at: '2026-12-08T10:00:00Z',
    expires_at: '2026-12-08T11:00:00Z',
    lobby: null,
    ...overrides,
  };
}

function view(overrides = {}) {
  return {
    schema_version: 1,
    generated_at: '2026-12-08T12:00:00Z',
    partial: false,
    profile: {
      available: true,
      error: null,
      data: {
        user_id: 'user-1',
        display_name: 'Ana',
        tag: '#AB12',
        bio: null,
        theme_id: 'noite-quadra',
        sports: [],
        availability: [],
        region: null,
      },
    },
    wallet: {
      available: true,
      error: null,
      data: {
        balance: 42,
        source: 'ledger',
        active_lots: 2,
        next_expiry_at: '2027-01-01T00:00:00Z',
      },
    },
    lobby_keys: { available: true, error: null, data: { balance: 3 } },
    progress: {
      available: true,
      error: null,
      data: {
        season: {
          code: 'T4-2026',
          starts_at: '2026-10-01T00:00:00Z',
          ends_at: '2026-12-31T00:00:00Z',
        },
        xp_total: 1200,
        level: 7,
        tier: 'Prata',
        next_level_xp: 1500,
        streak: { current: 3, best: 9 },
        equipped_badges: [
          { badge_id: 'badge-1', code: 'founder', name: 'Fundadora', kind: 'founder', slot: 1 },
        ],
      },
    },
    season_pass: {
      available: true,
      error: null,
      data: {
        active: true,
        source: 'subscription',
        status: 'active',
        expires_at: '2027-01-01T00:00:00Z',
        season_pass_id: 'pass-1',
        purchase_available: false,
      },
    },
    queue: {
      available: true,
      error: null,
      data: {
        state: 'matched',
        waiting_count: 0,
        matched_count: 1,
        current_match: entry(),
      },
    },
    notifications: { available: true, error: null, data: { unread_count: 5 } },
    ...overrides,
  };
}

test('schema_version é obrigatório: versão desconhecida cai no fallback sem quebrar', () => {
  assert.deepEqual(resolveBootstrap({ schema_version: 2 }), {
    kind: 'fallback',
    reason: 'schema_version',
  });
  assert.deepEqual(resolveBootstrap({}), { kind: 'fallback', reason: 'schema_version' });
  assert.deepEqual(resolveBootstrap(null), { kind: 'fallback', reason: 'invalid_payload' });
  assert.equal(resolveBootstrap(view()).kind, 'apply');
});

test('payload sem bloco completo é inválido e não aplica meia resposta', () => {
  assert.deepEqual(resolveBootstrap({ schema_version: 1, profile: {} }), {
    kind: 'fallback',
    reason: 'invalid_payload',
  });
});

test('todos os blocos indisponíveis acionam o caminho antigo', () => {
  const unavailable = view({
    profile: { available: false, error: 'unavailable', data: null },
    wallet: { available: false, error: 'unavailable', data: null },
    lobby_keys: { available: false, error: 'unavailable', data: null },
    progress: { available: false, error: 'season_not_found', data: null },
    season_pass: { available: false, error: 'unavailable', data: null },
    queue: { available: false, error: 'unavailable', data: null },
    notifications: { available: false, error: 'unavailable', data: null },
  });
  assert.deepEqual(resolveBootstrap(unavailable), { kind: 'fallback', reason: 'no_blocks' });
});

test('404 é o fallback de compatibilidade com o backend antigo', () => {
  assert.equal(bootstrapErrorReason(404), 'http_404');
  assert.equal(bootstrapErrorReason(500), 'request_failed');
  assert.equal(bootstrapErrorReason(0), 'request_failed');
  assert.equal(bootstrapErrorReason(undefined), 'request_failed');
});

test('bootstrap mapeia perfil, carteira, chaves, progresso, passe e contador', () => {
  const patch = bootstrapPatch(view());
  assert.equal(patch.profile.display_name, 'Ana');
  assert.deepEqual(patch.wallet, {
    balance: 42,
    source: 'ledger',
    active_lots: 2,
    next_expiry_at: '2027-01-01T00:00:00Z',
  });
  assert.equal(patch.lobbyKeysBalance, 3);
  assert.equal(patch.progress.level, 7);
  assert.equal(patch.progress.streak.current, 3);
  assert.deepEqual(patch.track, {
    season: patch.progress.season,
    xp_total: 1200,
    level: 7,
  });
  assert.deepEqual(patch.equippedBadges, [
    {
      badge_id: 'badge-1',
      code: 'founder',
      name: 'Fundadora',
      kind: 'founder',
      equipped_slot: 1,
      awarded_at: '',
    },
  ]);
  assert.equal(patch.seasonPass.active, true);
  assert.equal(patch.unreadNotifications, 5);
});

test('bloco indisponível não entra no patch e preserva o estado anterior', () => {
  const previous = {
    profile: { display_name: 'Anterior' },
    wallet: { balance: 9, source: 'ledger', lots: [{ id: 'lot-1' }], entries: [{ id: 'e1' }] },
    lobbyKeysBalance: 1,
    progress: { level: 2, season: { code: 'OLD' } },
    track: { season: { code: 'OLD' }, xp_total: 100, level: 2, has_pass: true, levels: [1, 2] },
    badges: [
      {
        badge_id: 'badge-1',
        code: 'founder',
        name: 'Fundadora',
        kind: 'founder',
        equipped_slot: 1,
        awarded_at: '2026-01-01T00:00:00Z',
      },
    ],
    seasonPass: {
      active: true,
      source: 'season_pass',
      status: 'active',
      expires_at: null,
      season_pass_id: 'old-pass',
      benefits: ['benefit'],
      purchase_available: true,
      offer: { product_code: 'offer' },
    },
    unreadNotifications: 2,
  };

  const partial = view({
    profile: { available: false, error: 'unavailable', data: null },
    wallet: { available: false, error: 'unavailable', data: null },
    lobby_keys: { available: false, error: 'unavailable', data: null },
    progress: { available: false, error: 'season_not_found', data: null },
    season_pass: { available: false, error: 'unavailable', data: null },
    notifications: { available: false, error: 'unavailable', data: null },
    queue: { available: false, error: 'unavailable', data: null },
  });
  const patch = bootstrapPatch(partial);
  assert.equal('profile' in patch, false);
  assert.equal('wallet' in patch, false);
  assert.equal('lobbyKeysBalance' in patch, false);
  assert.equal('progress' in patch, false);
  assert.equal('track' in patch, false);
  assert.equal('equippedBadges' in patch, false);
  assert.equal('seasonPass' in patch, false);
  assert.equal('unreadNotifications' in patch, false);

  const next = applyBootstrapHome(previous, partial);
  assert.deepEqual(next.profile, previous.profile);
  assert.deepEqual(next.wallet, previous.wallet);
  assert.equal(next.lobbyKeysBalance, previous.lobbyKeysBalance);
  assert.deepEqual(next.progress, previous.progress);
  assert.deepEqual(next.track, previous.track);
  assert.deepEqual(next.badges, previous.badges);
  assert.deepEqual(next.seasonPass, previous.seasonPass);
  assert.equal(next.unreadNotifications, previous.unreadNotifications);
});

test('fila mapeia idle, waiting e matched com a partida atual', () => {
  assert.deepEqual(bootstrapQueue(view()), {
    state: 'matched',
    waitingCount: 0,
    matchedCount: 1,
    currentMatch: entry(),
  });
  assert.deepEqual(
    bootstrapQueue(
      view({
        queue: {
          available: true,
          error: null,
          data: { state: 'waiting', waiting_count: 2, matched_count: 0, current_match: null },
        },
      }),
    ),
    { state: 'waiting', waitingCount: 2, matchedCount: 0, currentMatch: null },
  );
  assert.deepEqual(
    bootstrapQueue(
      view({
        queue: {
          available: true,
          error: null,
          data: { state: 'idle', waiting_count: 0, matched_count: 0, current_match: null },
        },
      }),
    ),
    { state: 'idle', waitingCount: 0, matchedCount: 0, currentMatch: null },
  );
  assert.equal(
    bootstrapQueue(
      view({
        queue: { available: false, error: 'unavailable', data: null },
      }),
    ),
    null,
  );
});

test('resumo da carteira preserva lotes e extrato já carregados', () => {
  const previous = {
    balance: 1,
    source: 'ledger',
    lots: [{ id: 'lot-1', remaining: 1 }],
    entries: [{ id: 'entry-1', amount: 1 }],
  };
  const merged = mergeWallet(previous, {
    balance: 42,
    source: 'ledger',
    active_lots: 1,
    next_expiry_at: null,
  });
  assert.equal(merged.balance, 42);
  assert.equal(merged.lots.length, 1);
  assert.equal(merged.entries.length, 1);
});

test('progresso preserva níveis da trilha e o entitlement já carregado', () => {
  const previousTrack = {
    season: { code: 'OLD' },
    xp_total: 100,
    level: 2,
    has_pass: true,
    levels: [{ level: 1 }, { level: 2 }],
  };
  const track = mergeTrack(
    previousTrack,
    {
      season: { code: 'T4-2026' },
      xp_total: 1200,
      level: 7,
    },
    false,
  );
  assert.equal(track.level, 7);
  assert.equal(track.has_pass, true);
  assert.equal(track.levels.length, 2);

  const previousPass = {
    active: true,
    source: 'season_pass',
    status: 'active',
    expires_at: null,
    season_pass_id: 'old-pass',
    benefits: ['benefit'],
    purchase_available: true,
    offer: { product_code: 'offer' },
  };
  const pass = mergeSeasonPass(previousPass, {
    active: false,
    source: null,
    status: 'none',
    expires_at: null,
    season_pass_id: null,
    purchase_available: true,
  });
  assert.equal(pass.active, false);
  assert.deepEqual(pass.benefits, ['benefit']);
  assert.deepEqual(pass.offer, { product_code: 'offer' });
});

test('insígnias equipadas atualizam slots sem apagar a coleção completa', () => {
  const previous = [
    {
      badge_id: 'badge-1',
      code: 'founder',
      name: 'Fundadora',
      kind: 'founder',
      equipped_slot: 1,
      awarded_at: '2026-01-01T00:00:00Z',
    },
    {
      badge_id: 'badge-2',
      code: 'first-win',
      name: 'Primeira vitória',
      kind: 'match',
      equipped_slot: 2,
      awarded_at: '2026-02-01T00:00:00Z',
    },
  ];
  const merged = mergeBadges(previous, [
    {
      badge_id: 'badge-2',
      code: 'first-win',
      name: 'Primeira vitória',
      kind: 'match',
      equipped_slot: 1,
      awarded_at: '',
    },
    {
      badge_id: 'badge-3',
      code: 'clan',
      name: 'Clã',
      kind: 'clan',
      equipped_slot: 2,
      awarded_at: '',
    },
  ]);
  assert.equal(merged.length, 3);
  assert.equal(merged.find((badge) => badge.badge_id === 'badge-1').equipped_slot, null);
  assert.equal(merged.find((badge) => badge.badge_id === 'badge-2').equipped_slot, 1);
  assert.equal(
    merged.find((badge) => badge.badge_id === 'badge-2').awarded_at,
    '2026-02-01T00:00:00Z',
  );
  assert.equal(merged.find((badge) => badge.badge_id === 'badge-3').equipped_slot, 2);
});

test('estado vazio é só o ponto de partida, não um snapshot inventado', () => {
  assert.deepEqual(emptyBootstrapHomeState(), {
    profile: null,
    wallet: null,
    lobbyKeysBalance: null,
    progress: null,
    track: null,
    badges: [],
    seasonPass: null,
    unreadNotifications: 0,
    privacy: null,
  });
});

test('bootstrap: bloco privacy ausente não vira restrição', () => {
  assert.equal(bootstrapPatch(view()).privacy, undefined);
  assert.equal(applyBootstrapHome(emptyBootstrapHomeState(), view()).privacy, null);
});

test('bootstrap: atalho de privacy vence e bloco indisponível vira null', () => {
  assert.deepEqual(
    bootstrapPatch({
      ...view(),
      privacy: {
        available: true,
        error: null,
        can_delete_account: false,
        data: { can_delete_account: true },
      },
    }).privacy,
    { can_delete_account: false },
  );
  assert.deepEqual(
    bootstrapPatch({
      ...view(),
      privacy: {
        available: true,
        error: null,
        data: { can_delete_account: true },
      },
    }).privacy,
    { can_delete_account: true },
  );
  assert.equal(
    bootstrapPatch({
      ...view(),
      privacy: { available: false, error: 'unavailable', data: null },
    }).privacy,
    null,
  );
});
