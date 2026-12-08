import assert from 'node:assert/strict';
import test from 'node:test';

import {
  avatarCooldownDays,
  avatarErrorCopy,
  avatarRetryAt,
  avatarUploadFile,
  avatarUri,
  friendIsOnline,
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

test('erros de upload têm copy específica e sem jargão', () => {
  assert.match(avatarErrorCopy('avatar_rejected'), /moderação/i);
  assert.match(avatarErrorCopy('avatar_rejected'), /outra imagem/i);
  assert.match(avatarErrorCopy('avatar_moderation_unavailable'), /mais tarde/i);
  assert.match(avatarErrorCopy('avatar_too_large'), /menor/i);
  assert.match(avatarErrorCopy('invalid_avatar_image'), /JPG, PNG ou WebP/);
  assert.match(avatarErrorCopy('avatar_upload_disabled'), /indisponível/i);
  assert.match(avatarErrorCopy('network_unavailable'), /conexão/i);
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

test('normaliza o arquivo escolhido para o multipart', () => {
  assert.deepEqual(
    avatarUploadFile({ uri: 'file:///foto.jpg', fileName: 'foto.jpg', mimeType: 'image/jpeg' }),
    { uri: 'file:///foto.jpg', name: 'foto.jpg', type: 'image/jpeg' },
  );
  assert.deepEqual(avatarUploadFile({ uri: 'file:///foto.PNG' }), {
    uri: 'file:///foto.PNG',
    name: 'avatar.png',
    type: 'image/png',
  });
  assert.deepEqual(avatarUploadFile({ uri: 'file:///sem-extensao' }), {
    uri: 'file:///sem-extensao',
    name: 'avatar.jpg',
    type: 'image/jpeg',
  });
  assert.deepEqual(
    avatarUploadFile({ uri: 'file:///x', fileName: 'sem-extensao', mimeType: 'image/webp' }),
    { uri: 'file:///x', name: 'sem-extensao', type: 'image/webp' },
  );
});
