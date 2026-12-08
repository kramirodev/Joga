import assert from 'node:assert/strict';
import test from 'node:test';

import {
  avatarCooldownDays,
  avatarErrorCopy,
  avatarRetryAt,
  avatarUri,
  friendIsOnline,
  instagramHandleInput,
} from './avatar.ts';

test('avatar relativo vira absoluto no origin da API', () => {
  const origin = 'http://127.0.0.1:8000';
  assert.equal(
    avatarUri('/api/v1/me/avatar/content', origin),
    'http://127.0.0.1:8000/api/v1/me/avatar/content',
  );
  assert.equal(avatarUri('https://cdn.example/x.png', origin), 'https://cdn.example/x.png');
  assert.equal(avatarUri(null, origin), null);
  assert.equal(avatarUri('', origin), null);
});

test('presença ausente é offline (backend antigo)', () => {
  assert.equal(friendIsOnline(true), true);
  assert.equal(friendIsOnline(false), false);
  assert.equal(friendIsOnline(undefined), false);
  assert.equal(friendIsOnline(null), false);
});

test('erros do Instagram têm copy específica', () => {
  assert.match(avatarErrorCopy('instagram_profile_private'), /público/i);
  assert.match(avatarErrorCopy('rate_limited'), /Aguarde/i);
  assert.match(avatarErrorCopy('desconhecido'), /Não foi possível/i);
});

test('cooldown de avatar usa retry_at e Retry-After sem inventar data', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  assert.equal(avatarCooldownDays({ retryAt: '2026-12-11T12:00:00Z' }, now), 3);
  assert.equal(avatarCooldownDays({ retryAfterSeconds: 5 * 86_400 }, now), 5);
  assert.equal(avatarCooldownDays({}, now), null);
  assert.equal(avatarCooldownDays({ retryAt: '2026-12-01T12:00:00Z' }, now), null);

  assert.equal(
    avatarErrorCopy('avatar_change_cooldown', { retryAfterSeconds: 3 * 86_400 }),
    'Você poderá trocar a foto novamente em 3 dias.',
  );
  assert.equal(
    avatarErrorCopy('avatar_change_cooldown', { retryAfterSeconds: 86_400 }),
    'Você poderá trocar a foto novamente em 1 dia.',
  );
  assert.equal(
    avatarErrorCopy('avatar_change_cooldown'),
    'Você poderá trocar a foto novamente em alguns dias.',
  );
  assert.equal(
    avatarRetryAt({ detail: { code: 'avatar_change_cooldown', retry_at: '2026-12-11T12:00:00Z' } }),
    '2026-12-11T12:00:00Z',
  );
  assert.equal(avatarRetryAt({ detail: { code: 'avatar_change_cooldown' } }), null);
});

test('normaliza @, usuário puro e link do Instagram', () => {
  for (const input of [
    '@jogador.demo',
    'jogador.demo',
    'instagram.com/jogador.demo',
    'https://www.instagram.com/jogador.demo/',
    'https://www.instagram.com/jogador.demo/?hl=pt-br',
  ]) {
    assert.deepEqual(instagramHandleInput(input), {
      handle: 'jogador.demo',
      url: 'https://www.instagram.com/jogador.demo/',
    });
  }
  for (const input of ['', ' ', '@', 'nome com espaço', 'a'.repeat(31), 'nome!']) {
    assert.equal(instagramHandleInput(input), null);
  }
});
