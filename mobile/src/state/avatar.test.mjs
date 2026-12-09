import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AVATAR_PERSON_BACKGROUND,
  AVATAR_PERSON_ICON,
  avatarCacheVersion,
  avatarCooldownDays,
  avatarDisplayMode,
  avatarErrorCopy,
  avatarErrorIsRecoverable,
  avatarFileExtension,
  avatarFormData,
  avatarMergeMetadata,
  avatarNormalizedUploadFile,
  avatarResizeTarget,
  avatarRetryAt,
  avatarRetryWaitSeconds,
  avatarUpdatedAtMs,
  avatarUploadDiagnostic,
  avatarUploadErrorCode,
  avatarUploadFile,
  avatarUploadMetadata,
  avatarUrlForUser,
  avatarUri,
  avatarUriScheme,
  avatarVersionedMetadata,
  avatarVersionedUrl,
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

test('avatar tem dois estados: foto ou pessoa no disco vermelho da marca', () => {
  assert.equal(avatarDisplayMode('https://cdn.example/avatar.jpg'), 'photo');
  assert.equal(avatarDisplayMode('/api/v1/me/avatar/content'), 'photo');
  assert.equal(avatarDisplayMode(null), 'person');
  assert.equal(avatarDisplayMode(undefined), 'person');
  assert.equal(avatarDisplayMode('   '), 'person');
  assert.equal(AVATAR_PERSON_ICON, 'user');
  assert.equal(AVATAR_PERSON_BACKGROUND, '#C62828');
});

test('presença ausente é offline (backend antigo)', () => {
  assert.equal(friendIsOnline(true), true);
  assert.equal(friendIsOnline(false), false);
  assert.equal(friendIsOnline(undefined), false);
  assert.equal(friendIsOnline(null), false);
});

test('erros de upload têm copy específica e sem jargão', () => {
  assert.match(avatarErrorCopy('avatar_rejected'), /outra imagem/i);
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

test('reencode do avatar sempre sai JPEG com nome estável', () => {
  assert.deepEqual(avatarNormalizedUploadFile(' file:///cache/avatar-1.jpg '), {
    uri: 'file:///cache/avatar-1.jpg',
    name: 'avatar.jpg',
    type: 'image/jpeg',
  });
});

test('fallback da cópia preserva MIME/extensão e nunca fica sem extensão', () => {
  assert.equal(avatarFileExtension({ uri: 'content://media/1', mimeType: 'image/png' }), 'png');
  assert.equal(avatarFileExtension({ fileName: 'IMG.HEIC', uri: 'content://x' }), 'heic');
  assert.equal(avatarFileExtension({ uri: 'content://x/y.webp' }), 'webp');
  assert.equal(avatarFileExtension({ uri: 'content://x', mimeType: 'image/jpeg' }), 'jpg');
  assert.equal(avatarFileExtension({}), 'jpg');
  assert.deepEqual(avatarUploadFile({ uri: 'content://media/1', mimeType: 'image/png' }), {
    uri: 'content://media/1',
    name: 'avatar.png',
    type: 'image/png',
  });
});

test('resize limita o maior lado a 1024 sem upscale', () => {
  assert.deepEqual(avatarResizeTarget(2048, 1536), { width: 1024, height: 768 });
  assert.deepEqual(avatarResizeTarget(1536, 2048), { width: 768, height: 1024 });
  assert.deepEqual(avatarResizeTarget(3000, 3000), { width: 1024, height: 1024 });
  assert.equal(avatarResizeTarget(800, 600), null);
  assert.equal(avatarResizeTarget(1024, 1024), null);
  assert.equal(avatarResizeTarget(undefined, 600), null);
  assert.equal(avatarResizeTarget(0, 600), null);
});

test('status HTTP vira código estável mesmo sem corpo', () => {
  assert.equal(
    avatarUploadErrorCode({ status: 404, code: 'request_failed' }),
    'avatar_upload_disabled',
  );
  assert.equal(avatarUploadErrorCode({ status: 413 }), 'avatar_too_large');
  assert.equal(avatarUploadErrorCode({ status: 415 }), 'invalid_avatar_image');
  assert.equal(avatarUploadErrorCode({ status: 429 }), 'rate_limited');
  assert.equal(avatarUploadErrorCode({ status: 500 }), 'avatar_storage_unavailable');
  assert.equal(
    avatarUploadErrorCode({ status: 503, code: 'request_failed' }),
    'avatar_storage_unavailable',
  );
  assert.equal(avatarUploadErrorCode({ status: 400 }), 'request_failed');
  assert.equal(avatarUploadErrorCode({ status: 0, code: 'request_timeout' }), 'request_timeout');
  assert.equal(avatarUploadErrorCode({ status: 0 }), 'network_unavailable');
  assert.equal(avatarUploadErrorCode({ status: null }), 'request_failed');
});

test('código do servidor tem prioridade sobre o status', () => {
  assert.equal(
    avatarUploadErrorCode({ status: 429, code: 'avatar_change_cooldown' }),
    'avatar_change_cooldown',
  );
  assert.equal(
    avatarUploadErrorCode({ status: 413, code: 'invalid_avatar_image' }),
    'invalid_avatar_image',
  );
  assert.equal(
    avatarUploadErrorCode({ status: 404, code: 'avatar_upload_disabled' }),
    'avatar_upload_disabled',
  );
  assert.equal(avatarUploadErrorCode({ status: 400, code: 'avatar_rejected' }), 'avatar_rejected');
});

test('erro recuperável mantém a foto; recusa limpa a escolha', () => {
  for (const code of [
    'network_unavailable',
    'request_timeout',
    'avatar_storage_unavailable',
    'avatar_moderation_unavailable',
    'rate_limited',
    'request_failed',
  ]) {
    assert.equal(avatarErrorIsRecoverable(code), true, code);
  }
  for (const code of [
    'invalid_avatar_image',
    'avatar_rejected',
    'avatar_too_large',
    'avatar_upload_disabled',
    'avatar_change_cooldown',
    'avatar_not_found',
    null,
  ]) {
    assert.equal(avatarErrorIsRecoverable(code), false, String(code));
  }
});

test('429 respeita Retry-After na copy', () => {
  assert.equal(avatarRetryWaitSeconds({ retryAfterSeconds: 30.2 }), 31);
  assert.equal(avatarRetryWaitSeconds({ retryAfterSeconds: 0 }), null);
  assert.equal(avatarRetryWaitSeconds({}), null);
  assert.match(avatarErrorCopy('rate_limited', { retryAfterSeconds: 30 }), /30 segundos/);
  assert.match(avatarErrorCopy('rate_limited', { retryAfterSeconds: 90 }), /2 minutos/);
  assert.match(avatarErrorCopy('rate_limited'), /Aguarde/);
});

test('copy de erro nunca cita servidor ou infraestrutura', () => {
  for (const code of [
    'network_unavailable',
    'request_timeout',
    'avatar_storage_unavailable',
    'avatar_upload_disabled',
    'avatar_too_large',
    'invalid_avatar_image',
    'avatar_rejected',
    'avatar_moderation_unavailable',
    'avatar_change_cooldown',
    'rate_limited',
    'request_failed',
  ]) {
    assert.doesNotMatch(
      avatarErrorCopy(code),
      /servidor|backend|infraestrutura|storage|proxy|api/i,
      code,
    );
  }
});

test('diagnóstico de __DEV__ não expõe caminho, token nem URL', () => {
  const diagnostic = avatarUploadDiagnostic({
    originalUri: 'content://media/external/images/42?token=secret',
    normalizedUri: 'file:///data/user/0/com.jogaapp.mobile/cache/avatar-1.jpg',
    sizeBytes: 1234,
    mimeType: 'image/jpeg',
    status: 413,
  });
  assert.deepEqual(diagnostic, {
    originalScheme: 'content',
    normalizedScheme: 'file',
    sizeBytes: 1234,
    mimeType: 'image/jpeg',
    status: 413,
  });
  const serialized = JSON.stringify(diagnostic);
  assert.doesNotMatch(serialized, /secret|token|data\/user|com\.jogaapp|media\/external/i);
  assert.equal(avatarUriScheme(null), '');
  assert.equal(avatarUriScheme('file:///x'), 'file');
  assert.equal(avatarUriScheme('HTTPS://example'), 'https');
});

test('multipart do avatar envia Blob/File, não o objeto {uri}', () => {
  const file = avatarNormalizedUploadFile('file:///data/cache/avatar-1.jpg');
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  let builtFor = null;
  const form = avatarFormData(file, (uri) => {
    builtFor = uri;
    // Emula a `File` do expo-file-system: o nome vem do path e o MIME do arquivo.
    return new File([bytes], uri.slice(uri.lastIndexOf('/') + 1), { type: 'image/jpeg' });
  });

  assert.equal(builtFor, file.uri, 'a fábrica recebe o file:// normalizado');
  const part = form.get('file');
  assert.ok(part instanceof Blob, 'a parte do multipart tem de ser Blob/File');
  assert.equal(typeof part.bytes, 'function', 'expo/fetch converte via bytes()');
  assert.equal(typeof part.uri, 'undefined', 'não pode ser o objeto {uri, name, type} do RN');
  assert.match(part.name, /\.jpg$/, 'o arquivo enviado termina em .jpg');
  assert.equal(part.type, 'image/jpeg');
  assert.equal(part.size, bytes.length, 'os bytes do arquivo viajam, não só metadados');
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

test('versão do avatar vem do updated_at e a URL com ?v= é idempotente', () => {
  const meta = {
    source: 'upload',
    avatar_url: '/api/v1/me/avatar/content',
    width: 512,
    height: 512,
    size_bytes: 6722,
    updated_at: '2026-12-08T21:12:22.291704Z',
  };
  const version = avatarCacheVersion(meta);
  assert.equal(version, String(Date.parse(meta.updated_at)));
  assert.equal(avatarUpdatedAtMs(meta), Date.parse(meta.updated_at));
  assert.equal(avatarUpdatedAtMs({ updated_at: null }), null);

  const once = avatarVersionedUrl(meta.avatar_url, version);
  assert.equal(once, `/api/v1/me/avatar/content?v=${version}`);
  assert.equal(avatarVersionedUrl(once, version), once, 'aplicar de novo não duplica ?v=');
  assert.equal(
    avatarVersionedUrl('/api/v1/users/1/avatar/content?x=1', 42),
    '/api/v1/users/1/avatar/content?x=1&v=42',
    'query existente é preservada',
  );
  assert.equal(avatarVersionedUrl(null, 42), null);
  assert.equal(avatarVersionedUrl(meta.avatar_url, null), meta.avatar_url);
  assert.equal(avatarVersionedMetadata(meta)?.avatar_url, `/api/v1/me/avatar/content?v=${version}`);
});

test('upload já sai versionado para o Image não servir a foto antiga', () => {
  const uploaded = {
    source: 'upload',
    avatar_url: '/api/v1/users/59c6/avatar/content',
    width: 512,
    height: 512,
    size_bytes: 6722,
  };
  const now = Date.parse('2026-12-08T21:12:24.000Z');
  const meta = avatarUploadMetadata(uploaded, now);
  assert.equal(meta.avatar_url, `/api/v1/users/59c6/avatar/content?v=${now}`);
  assert.equal(meta.updated_at, '2026-12-08T21:12:24.000Z');
  assert.equal(meta.source, 'upload');
  assert.equal(meta.width, 512);
});

test('leitura antiga do servidor não apaga a foto recém-enviada', () => {
  const uploaded = avatarUploadMetadata(
    {
      source: 'upload',
      avatar_url: '/api/v1/users/59c6/avatar/content',
      width: 512,
      height: 512,
      size_bytes: 6722,
    },
    Date.parse('2026-12-08T21:12:24.000Z'),
  );
  // A leitura que já estava em voo antes do upload volta com "sem foto".
  const stale = {
    source: null,
    avatar_url: null,
    width: null,
    height: null,
    size_bytes: null,
    updated_at: null,
  };
  assert.deepEqual(avatarMergeMetadata(uploaded, stale), uploaded);
  assert.deepEqual(avatarMergeMetadata(uploaded, null), uploaded);

  const older = { ...uploaded, updated_at: '2026-12-08T21:00:00.000Z' };
  assert.deepEqual(avatarMergeMetadata(uploaded, older), uploaded, 'updated_at mais velho perde');

  const newer = {
    ...uploaded,
    avatar_url: '/api/v1/me/avatar/content',
    updated_at: '2026-12-08T21:30:00.000Z',
  };
  const merged = avatarMergeMetadata(uploaded, newer);
  assert.equal(merged.avatar_url, `/api/v1/me/avatar/content?v=${Date.parse(newer.updated_at)}`);
  assert.equal(merged.updated_at, newer.updated_at);
});

test('linha do próprio jogador usa a foto global versionada', () => {
  const self = '/api/v1/me/avatar/content?v=123';
  assert.equal(
    avatarUrlForUser({
      userId: 'me',
      avatarUrl: '/api/v1/users/me/avatar/content',
      selfUserId: 'me',
      selfAvatarUrl: self,
    }),
    self,
  );
  assert.equal(
    avatarUrlForUser({ userId: 'me', avatarUrl: '/api/v1/me/avatar/content' }),
    '/api/v1/me/avatar/content',
    'sem self explícito mantém a URL da linha',
  );
  assert.equal(
    avatarUrlForUser({
      userId: 'outro',
      avatarUrl: '/api/v1/users/outro/avatar/content',
      selfUserId: 'me',
      selfAvatarUrl: self,
    }),
    '/api/v1/users/outro/avatar/content',
  );
});
