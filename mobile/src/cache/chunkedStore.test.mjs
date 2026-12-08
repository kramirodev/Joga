import assert from 'node:assert/strict';
import test from 'node:test';

import {
  chunkKey,
  encodeChunked,
  metaKey,
  parseChunkMeta,
  splitUtf8,
  utf8ByteLength,
} from './chunkedStore.ts';

test('conta bytes UTF-8 como o SecureStore conta', () => {
  assert.equal(utf8ByteLength('abc'), 3);
  assert.equal(utf8ByteLength('á'), 2);
  assert.equal(utf8ByteLength('ç'), 2);
  assert.equal(utf8ByteLength('😀'), 4);
  assert.equal(utf8ByteLength('a😀ç'), 7);
});

test('divide sem quebrar emoji nem estourar o limite', () => {
  const text = 'a😀bçd';
  const chunks = splitUtf8(text, 5);
  assert.deepEqual(chunks, ['a😀', 'bçd']);
  for (const chunk of chunks) {
    assert.ok(utf8ByteLength(chunk) <= 5);
  }
  assert.equal(chunks.join(''), text);
});

test('string vazia não gera chunk', () => {
  assert.deepEqual(splitUtf8('', 10), []);
});

test('manifesto aponta para o stamp e as chaves dos pedaços', () => {
  const raw = 'x'.repeat(4_000);
  const encoded = encodeChunked('joga.cache.v1.stats.u1', raw, 'abc123', 1_800);
  assert.ok(encoded.chunks.length >= 3);
  assert.equal(encoded.metaKey, metaKey('joga.cache.v1.stats.u1'));
  assert.equal(encoded.chunks[0].key, chunkKey('joga.cache.v1.stats.u1', 'abc123', 0));

  const meta = parseChunkMeta(encoded.meta);
  assert.equal(meta.version, 1);
  assert.equal(meta.stamp, 'abc123');
  assert.equal(meta.chunks, encoded.chunks.length);
  assert.equal(meta.bytes, raw.length);
  assert.equal(encoded.chunks.map((chunk) => chunk.value).join(''), raw);
});

test('manifesto inválido é descartado em vez de virar leitura parcial', () => {
  assert.equal(parseChunkMeta(null), null);
  assert.equal(parseChunkMeta(''), null);
  assert.equal(parseChunkMeta('{'), null);
  assert.equal(parseChunkMeta('{"version":1,"chunks":2}'), null);
  assert.equal(parseChunkMeta('{"version":1,"stamp":"a","chunks":0}'), null);
  assert.equal(parseChunkMeta('{"version":1,"stamp":"a","chunks":1.5}'), null);
  assert.deepEqual(parseChunkMeta('{"version":1,"stamp":"a","chunks":2}'), {
    version: 1,
    stamp: 'a',
    chunks: 2,
    bytes: 0,
  });
});
