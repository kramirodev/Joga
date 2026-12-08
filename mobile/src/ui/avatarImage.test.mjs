import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';

import {
  avatarDataUri,
  bytesToBase64,
  clearAvatarImageCache,
  fetchAvatarDataUri,
} from './avatarImage.ts';

test('base64 dos bytes do avatar é igual ao do Buffer', () => {
  for (const length of [0, 1, 2, 3, 4, 5, 17]) {
    const bytes = Uint8Array.from({ length }, (_, index) => (index * 37 + 11) % 256);
    assert.equal(bytesToBase64(bytes), Buffer.from(bytes).toString('base64'), `len=${length}`);
  }
});

test('data URI só aceita image/* e cai em JPEG no resto', () => {
  const bytes = Uint8Array.from([0xff, 0xd8, 0xff]);
  assert.equal(
    avatarDataUri('image/jpeg', bytes),
    `data:image/jpeg;base64,${bytesToBase64(bytes)}`,
  );
  assert.equal(
    avatarDataUri('IMAGE/PNG', bytes),
    `data:image/png;base64,${bytesToBase64(bytes)}`,
    'MIME é normalizado',
  );
  assert.equal(avatarDataUri('text/html', bytes), `data:image/jpeg;base64,${bytesToBase64(bytes)}`);
  assert.equal(avatarDataUri(null, bytes), `data:image/jpeg;base64,${bytesToBase64(bytes)}`);
});

test('busca a foto com o token e reaproveita o cache por URL', async () => {
  clearAvatarImageCache();
  const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
  const calls = [];
  const fetcher = async (input, init) => {
    calls.push({ input, init });
    return new Response(bytes, { status: 200, headers: { 'content-type': 'image/jpeg' } });
  };
  const uri = 'http://127.0.0.1:8000/api/v1/me/avatar/content?v=123';
  const first = await fetchAvatarDataUri(uri, 'token-1', fetcher);
  assert.equal(first, `data:image/jpeg;base64,${bytesToBase64(bytes)}`);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].input, uri);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer token-1');

  const second = await fetchAvatarDataUri(uri, 'token-1', fetcher);
  assert.equal(second, first);
  assert.equal(calls.length, 1, 'a segunda chamada não repete a rede');
});

test('conteúdo que não é imagem ou status de erro não vira avatar', async () => {
  clearAvatarImageCache();
  const html = async () =>
    new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  await assert.rejects(fetchAvatarDataUri('http://x/avatar?v=1', 't', html), /avatar_image_type/);

  const unauthorized = async () => new Response('', { status: 401 });
  await assert.rejects(
    fetchAvatarDataUri('http://x/avatar?v=2', 't', unauthorized),
    /avatar_image_401/,
  );
});
