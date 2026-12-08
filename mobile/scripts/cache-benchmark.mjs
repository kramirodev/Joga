/* eslint-disable no-console */
/**
 * Medição local da camada de cache. Não simula o backend como se fosse real:
 * o `fetchMs` é declaradamente artificial (800 ms, perto do 0,5–1,5 s medido
 * nas telas). O objetivo é comparar os caminhos de código na mesma máquina:
 *
 *   - cadeia em série vs `Promise.all` (sem cache);
 *   - entrada com snapshot salvo (hit fresco);
 *   - entrada com snapshot vencido (stale: volta na hora, revalida depois).
 *
 * Rode em `mobile/`: `pnpm perf:cache`.
 */
import { performance } from 'node:perf_hooks';

import { createSwrCache } from '../src/cache/swr.ts';

const FETCH_MS = 800;

function memoryStorage() {
  const items = new Map();
  return {
    async read(key) {
      return items.has(key) ? items.get(key) : null;
    },
    async write(key, raw) {
      items.set(key, raw);
    },
    async remove(key) {
      items.delete(key);
    },
    async clear() {
      items.clear();
    },
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function measured(label, task) {
  const started = performance.now();
  const detail = await task();
  const elapsed = performance.now() - started;
  console.log(`${label.padEnd(46)} ${elapsed.toFixed(1)} ms${detail ? ` · ${detail}` : ''}`);
  return elapsed;
}

async function fetchResource() {
  await sleep(FETCH_MS);
  return { ok: true };
}

async function main() {
  console.log(`simulação: cada recurso leva ${FETCH_MS} ms de rede`);
  console.log('');

  await measured('6 recursos em série (antes)', async () => {
    for (let index = 0; index < 6; index += 1) {
      await fetchResource();
    }
    return '6 requisições';
  });

  await measured('6 recursos em Promise.all (sem cache)', async () => {
    await Promise.all(Array.from({ length: 6 }, () => fetchResource()));
    return '6 requisições';
  });

  const storage = memoryStorage();
  let clock = 1_000;
  const cache = createSwrCache({ storage, now: () => clock });
  const keys = Array.from({ length: 6 }, (_, index) => `recurso.${index}`);

  await measured('primeira carga com cache vazio', async () => {
    await Promise.all(keys.map((key) => cache.load(key, fetchResource, { ttlMs: 60_000 })));
    return '6 requisições';
  });

  // Avança 1 s: ainda dentro do TTL de 60 s.
  clock += 1_000;
  await measured('entrada de tela com cache fresco', async () => {
    await Promise.all(keys.map((key) => cache.load(key, fetchResource, { ttlMs: 60_000 })));
    return '0 requisições';
  });

  // Vence o TTL: deve devolver o snapshot na hora e revalidar em background.
  clock += 61_000;
  let stale;
  await measured('entrada de tela com cache vencido (retorno)', async () => {
    stale = await Promise.all(keys.map((key) => cache.load(key, fetchResource, { ttlMs: 60_000 })));
    return 'retorno imediato';
  });
  await measured('revalidação em background terminando', async () => {
    await Promise.all(stale.map((result) => result.revalidated));
    return '6 requisições em paralelo';
  });

  console.log('');
  console.log('Leitura: o cache não reduz a primeira carga sem snapshot.');
  console.log('O ganho é não bloquear a tela no TTL e revalidar em paralelo.');
}

await main();
