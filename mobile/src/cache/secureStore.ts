import * as SecureStore from 'expo-secure-store';

import {
  CACHE_KEY_PREFIX,
  MAX_PERSIST_BYTES,
  chunkKey,
  encodeChunked,
  metaKey,
  parseChunkMeta,
  utf8ByteLength,
} from './chunkedStore';
import type { CacheStorage } from './swr';

/**
 * Persistência do cache no Keychain/Keystore via `expo-secure-store`.
 *
 * Cada snapshot vira vários itens pequenos + um manifesto. O manifesto é
 * gravado por último e aponta para o `stamp` da versão; assim uma leitura
 * concorrente nunca junta pedaços de duas gravações.
 *
 * O namespace `joga.cache.v1.` é exclusivo do cache: `clear()` só apaga o que
 * o índice do próprio cache registrou, sem tocar em tokens, tema ou install id.
 */

const INDEX_KEY = `${CACHE_KEY_PREFIX}index`;

let queue: Promise<unknown> = Promise.resolve();

function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function newStamp(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

async function readIndex(): Promise<string[]> {
  try {
    const raw = await SecureStore.getItemAsync(INDEX_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((value): value is string => typeof value === 'string');
  } catch {
    return [];
  }
}

async function writeIndex(keys: string[]): Promise<void> {
  if (keys.length === 0) {
    await SecureStore.deleteItemAsync(INDEX_KEY);
    return;
  }
  await SecureStore.setItemAsync(INDEX_KEY, JSON.stringify([...new Set(keys)]));
}

async function removeInternal(fullKey: string): Promise<void> {
  const metaRaw = await SecureStore.getItemAsync(metaKey(fullKey));
  const meta = parseChunkMeta(metaRaw);
  if (meta) {
    for (let index = 0; index < meta.chunks; index += 1) {
      await SecureStore.deleteItemAsync(chunkKey(fullKey, meta.stamp, index));
    }
  }
  await SecureStore.deleteItemAsync(metaKey(fullKey));
}

export function createSecureStoreCacheStorage(): CacheStorage {
  return {
    async read(key) {
      const fullKey = `${CACHE_KEY_PREFIX}${key}`;
      const meta = parseChunkMeta(await SecureStore.getItemAsync(metaKey(fullKey)));
      if (!meta) {
        return null;
      }
      const parts = await Promise.all(
        Array.from({ length: meta.chunks }, (_, index) =>
          SecureStore.getItemAsync(chunkKey(fullKey, meta.stamp, index)),
        ),
      );
      if (parts.some((part) => part == null)) {
        return null;
      }
      return parts.join('');
    },

    async write(key, raw) {
      if (utf8ByteLength(raw) > MAX_PERSIST_BYTES) {
        throw new Error('cache_value_too_large');
      }
      const fullKey = `${CACHE_KEY_PREFIX}${key}`;
      await serialized(async () => {
        const previous = parseChunkMeta(await SecureStore.getItemAsync(metaKey(fullKey)));
        const stamp = newStamp();
        const encoded = encodeChunked(fullKey, raw, stamp);
        for (const chunk of encoded.chunks) {
          await SecureStore.setItemAsync(chunk.key, chunk.value);
        }
        await SecureStore.setItemAsync(encoded.metaKey, encoded.meta);
        const index = await readIndex();
        if (!index.includes(fullKey)) {
          await writeIndex([...index, fullKey]);
        }
        if (previous && previous.stamp !== stamp) {
          for (let index = 0; index < previous.chunks; index += 1) {
            await SecureStore.deleteItemAsync(chunkKey(fullKey, previous.stamp, index)).catch(
              () => undefined,
            );
          }
        }
      });
    },

    async remove(key) {
      const fullKey = `${CACHE_KEY_PREFIX}${key}`;
      await serialized(async () => {
        await removeInternal(fullKey);
        const index = await readIndex();
        if (index.includes(fullKey)) {
          await writeIndex(index.filter((item) => item !== fullKey));
        }
      });
    },

    async clear() {
      await serialized(async () => {
        const index = await readIndex();
        for (const fullKey of index) {
          await removeInternal(fullKey);
        }
        await SecureStore.deleteItemAsync(INDEX_KEY);
      });
    },
  };
}
