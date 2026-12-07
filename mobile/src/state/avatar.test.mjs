import assert from 'node:assert/strict';
import test from 'node:test';

import { avatarErrorCopy, avatarUri, friendIsOnline, instagramHandleInput } from './avatar.ts';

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
