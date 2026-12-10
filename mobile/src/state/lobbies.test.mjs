import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_LOBBY_FILTERS,
  discoverableLobby,
  forgetLobbyForUser,
  lobbyActiveFilterCount,
  lobbyCourtLabel,
  lobbyCreateFailure,
  lobbyErrorCopy,
  lobbyFilterParams,
  lobbyMatchesTime,
  lobbyModesForFilter,
  lobbyModeLabel,
  lobbyRequestStatusLabel,
  lobbySpotsLabel,
  lobbyStatusLabel,
  lobbyTimeParams,
  mergeLobbies,
  profileWindowRanges,
  rememberLobbyForUser,
  rememberedLobbiesForUser,
  todayKeyInZone,
  zonedWallClockToInstant,
} from './lobbies.ts';

const NOW = new Date('2026-12-08T12:00:00.000Z');

function lobby(overrides = {}) {
  return {
    id: 'lobby-1',
    type: 'closed',
    court_type: 'PUBLIC',
    payment_split: 'OWNER_100',
    status: 'OPEN',
    queue_join_mode: 'AUTO',
    level: 'intermediate',
    scheduled_start_at: '2026-12-08T18:00:00.000Z',
    scheduled_end_at: '2026-12-08T19:00:00.000Z',
    duration_minutes: 60,
    min_players: 2,
    max_players: 10,
    participant_count: 4,
    spots_left: 6,
    tickets_required_min: null,
    sport: { id: 'sport-1', slug: 'futebol', name: 'Futebol' },
    format: {
      id: 'format-1',
      slug: 'futebol-5',
      name: '5x5',
      team_size: 5,
      total_participants: 10,
    },
    owner: { user_id: 'owner-1', display_name: 'Ana', tag: '#AB12', avatar_url: null },
    ...overrides,
  };
}

test('filtros usam só parâmetros que o servidor aceita', () => {
  assert.deepEqual(lobbyFilterParams(DEFAULT_LOBBY_FILTERS, NOW), {});
  assert.deepEqual(
    lobbyFilterParams(
      {
        sportId: 'sport-1',
        time: { mode: 'custom', date: '2026-12-08', start: '18:00', end: '22:00' },
        courtType: 'PRIVATE',
        level: 'beginner',
        mode: 'AUTO',
      },
      NOW,
    ),
    {
      sport_id: 'sport-1',
      court_type: 'PRIVATE',
      level: 'beginner',
      // 18:00–22:00 em America/Sao_Paulo (UTC-3).
      starts_after: '2026-12-08T21:00:00.000Z',
      starts_before: '2026-12-09T01:00:00.000Z',
    },
  );
});

test('janela própria não inventa limite quando está desligada ou incompleta', () => {
  assert.deepEqual(lobbyTimeParams({ mode: 'off' }, NOW), {});
  assert.deepEqual(
    lobbyTimeParams({ mode: 'custom', date: '2026-12-08', start: '18:00', end: '' }, NOW),
    {},
  );
  assert.deepEqual(
    lobbyTimeParams({ mode: 'custom', date: '2026-12-99', start: '18:00', end: '22:00' }, NOW),
    {},
  );
});

test('janela própria que vira o dia termina no dia seguinte', () => {
  assert.deepEqual(
    lobbyTimeParams({ mode: 'custom', date: '2026-12-08', start: '22:00', end: '02:00' }, NOW),
    {
      // 22:00 do dia 8 até 02:00 do dia 9, no fuso de São Paulo.
      starts_after: '2026-12-09T01:00:00.000Z',
      starts_before: '2026-12-09T05:00:00.000Z',
    },
  );
});

test('horário do perfil usa o envelope das janelas da semana', () => {
  const availability = [
    {
      weekday: 2,
      start_time: '18:00:00',
      end_time: '22:00:00',
      timezone: 'America/Sao_Paulo',
    },
  ];
  const ranges = profileWindowRanges(availability, NOW);
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0].after.toISOString(), '2026-12-08T21:00:00.000Z');
  assert.equal(ranges[0].before.toISOString(), '2026-12-09T01:00:00.000Z');
  assert.deepEqual(lobbyTimeParams({ mode: 'profile' }, NOW, availability), {
    starts_after: '2026-12-08T21:00:00.000Z',
    starts_before: '2026-12-09T01:00:00.000Z',
  });

  const twoDays = [
    ...availability,
    {
      weekday: 4,
      start_time: '07:00:00',
      end_time: '09:00:00',
      timezone: 'America/Sao_Paulo',
    },
  ];
  assert.deepEqual(lobbyTimeParams({ mode: 'profile' }, NOW, twoDays), {
    starts_after: '2026-12-08T21:00:00.000Z',
    starts_before: '2026-12-10T12:00:00.000Z',
  });
});

test('horário do perfil sem janelas não vira consulta com data inventada', () => {
  assert.deepEqual(lobbyTimeParams({ mode: 'profile' }, NOW, []), {});
  assert.deepEqual(profileWindowRanges([], NOW), []);
});

test('lobby fora das janelas do perfil não passa na conferência local', () => {
  const availability = [
    {
      weekday: 2,
      start_time: '18:00:00',
      end_time: '22:00:00',
      timezone: 'America/Sao_Paulo',
    },
  ];
  assert.equal(
    lobbyMatchesTime({ mode: 'profile' }, '2026-12-08T23:00:00.000Z', availability, NOW),
    true,
  );
  assert.equal(
    lobbyMatchesTime({ mode: 'profile' }, '2026-12-09T02:00:00.000Z', availability, NOW),
    false,
  );
  assert.equal(
    lobbyMatchesTime(
      { mode: 'custom', date: '2026-12-08', start: '18:00', end: '22:00' },
      '2026-12-09T02:00:00.000Z',
      availability,
      NOW,
    ),
    true,
  );
  assert.equal(lobbyMatchesTime({ mode: 'off' }, 'sem-data', [], NOW), true);
});

test('dia local respeita a virada de data do fuso', () => {
  assert.equal(
    todayKeyInZone('America/Sao_Paulo', new Date('2026-12-09T02:00:00.000Z')),
    '2026-12-08',
  );
  assert.equal(
    todayKeyInZone('America/Sao_Paulo', new Date('2026-12-09T03:00:00.000Z')),
    '2026-12-09',
  );
});

test('conversão de relógio local acerta o horário de verão', () => {
  assert.equal(
    zonedWallClockToInstant('2026-03-08', '01:30', 'America/New_York').toISOString(),
    '2026-03-08T06:30:00.000Z',
  );
  assert.equal(
    zonedWallClockToInstant('2026-03-08', '03:30', 'America/New_York').toISOString(),
    '2026-03-08T07:30:00.000Z',
  );
  assert.equal(zonedWallClockToInstant('2026-12-99', '18:00'), null);
});

test('contador de filtros só conta o que está válido', () => {
  assert.equal(lobbyActiveFilterCount(DEFAULT_LOBBY_FILTERS), 0);
  assert.equal(
    lobbyActiveFilterCount({
      sportId: 'sport-1',
      time: { mode: 'custom', date: '2026-12-08', start: '18:00', end: '' },
      courtType: 'PRIVATE',
      level: 'any',
      mode: 'all',
    }),
    2,
  );
  assert.equal(
    lobbyActiveFilterCount({
      sportId: 'sport-1',
      time: { mode: 'profile' },
      courtType: 'PRIVATE',
      level: 'beginner',
      mode: 'AUTO',
    }),
    5,
  );
});

test('modo "todos" consulta as duas listas; modo específico consulta uma', () => {
  assert.deepEqual(lobbyModesForFilter('all'), ['AUTO', 'APPROVAL']);
  assert.deepEqual(lobbyModesForFilter('AUTO'), ['AUTO']);
  assert.deepEqual(lobbyModesForFilter('APPROVAL'), ['APPROVAL']);
});

test('só AUTO/APPROVAL abertos com vaga são descobríveis', () => {
  assert.equal(discoverableLobby(lobby()), true);
  assert.equal(discoverableLobby(lobby({ queue_join_mode: 'CLOSED' })), false);
  assert.equal(discoverableLobby(lobby({ status: 'FULL' })), false);
  assert.equal(discoverableLobby(lobby({ spots_left: 0 })), false);
});

test('rótulos de modo, status, quadra e pedido são pt-BR', () => {
  assert.equal(lobbyModeLabel('AUTO'), 'Entrar direto');
  assert.equal(lobbyModeLabel('APPROVAL'), 'Pedir entrada');
  assert.equal(lobbyModeLabel('CLOSED'), 'Só convidados');
  assert.equal(lobbyModeLabel('outro'), 'Lobby');
  assert.equal(lobbyStatusLabel('OPEN'), 'Aberto');
  assert.equal(lobbyStatusLabel('FULL'), 'Cheio');
  assert.equal(lobbyStatusLabel('CONFIRMED'), 'Confirmado');
  assert.equal(lobbyStatusLabel('CANCELLED'), 'Cancelado');
  assert.equal(lobbyCourtLabel('PUBLIC'), 'Quadra pública');
  assert.equal(lobbyCourtLabel('PRIVATE'), 'Quadra privada');
  assert.equal(lobbyRequestStatusLabel('PENDING'), 'Pedido pendente');
  assert.equal(lobbyRequestStatusLabel('DECLINED'), 'Pedido recusado');
  assert.equal(lobbySpotsLabel(lobby({ spots_left: 1 })), '1 vaga');
  assert.equal(lobbySpotsLabel(lobby({ spots_left: 0 })), 'Sem vagas');
});

test('mergeLobbies deduplica e ordena pelo início', () => {
  const merged = mergeLobbies([
    [lobby({ id: 'b', scheduled_start_at: '2026-12-08T20:00:00.000Z' })],
    [
      lobby({ id: 'a', scheduled_start_at: '2026-12-08T18:00:00.000Z' }),
      lobby({ id: 'b', scheduled_start_at: '2026-12-08T20:00:00.000Z' }),
    ],
  ]);
  assert.deepEqual(
    merged.map((item) => item.id),
    ['a', 'b'],
  );
});

test('erros de lobby viram texto curto sem código cru', () => {
  assert.match(lobbyErrorCopy('lobby_key_required'), /Chave de Lobby/);
  assert.match(lobbyErrorCopy('active_lobby_exists'), /já tem um lobby ativo/);
  assert.match(lobbyErrorCopy('lobby_full'), /encheu/);
  assert.match(lobbyErrorCopy('approval_required'), /aprova pedidos/);
  assert.match(lobbyErrorCopy('already_joined'), /já está/);
  assert.match(lobbyErrorCopy('insufficient_tickets'), /ingressos/);
  assert.equal(lobbyErrorCopy('codigo_novo'), 'Não foi possível agora. Tente de novo.');
  assert.doesNotMatch(lobbyErrorCopy('codigo_novo'), /codigo_novo/);
});

test('criar lobby distingue indisponível, rede, validação e conflito', () => {
  const unavailable = lobbyCreateFailure('', 404);
  assert.equal(unavailable.kind, 'unavailable');
  assert.equal(unavailable.retry, false);
  assert.match(unavailable.message, /não está disponível nesta versão/i);

  const offline = lobbyCreateFailure('network_unavailable', 0);
  assert.equal(offline.kind, 'network');
  assert.equal(offline.retry, true);
  assert.match(offline.message, /conexão/i);

  const validation = lobbyCreateFailure('invalid_start_time', 400);
  assert.equal(validation.kind, 'validation');
  assert.equal(validation.retry, true);
  assert.match(validation.message, /30 min/);

  const key = lobbyCreateFailure('lobby_key_required', 409);
  assert.equal(key.kind, 'conflict');
  assert.equal(key.retry, false);
  assert.equal(key.cta, 'keys');
  assert.match(key.message, /Chave de Lobby/);

  const active = lobbyCreateFailure('active_lobby_exists', 409);
  assert.equal(active.cta, 'lobbies');
  assert.match(active.message, /já tem um lobby ativo/);

  const unknown = lobbyCreateFailure('codigo_novo', 418);
  assert.equal(unknown.kind, 'unknown');
  assert.equal(unknown.retry, true);
  assert.doesNotMatch(unknown.message, /codigo_novo/);
  assert.match(unknown.message, /criar o lobby/i);
});

test('status 404 vira indisponível mesmo sem código conhecido', () => {
  assert.equal(lobbyCreateFailure('request_failed', 404).kind, 'unavailable');
  assert.equal(lobbyCreateFailure('request_failed', 405).kind, 'unavailable');
  assert.equal(lobbyCreateFailure('request_failed', 501).kind, 'unavailable');
  assert.equal(lobbyCreateFailure('request_failed', 422).kind, 'validation');
  assert.equal(lobbyCreateFailure('request_failed', 500).kind, 'network');
});

test('memória de lobbies é por conta e não duplica ids', () => {
  rememberLobbyForUser('user-a', 'lobby-1');
  rememberLobbyForUser('user-a', 'lobby-1');
  rememberLobbyForUser('user-a', 'lobby-2');
  rememberLobbyForUser('user-b', 'lobby-3');
  assert.deepEqual(rememberedLobbiesForUser('user-a'), ['lobby-1', 'lobby-2']);
  assert.deepEqual(rememberedLobbiesForUser('user-b'), ['lobby-3']);
  forgetLobbyForUser('user-a', 'lobby-1');
  assert.deepEqual(rememberedLobbiesForUser('user-a'), ['lobby-2']);
  assert.deepEqual(rememberedLobbiesForUser('user-c'), []);
});
