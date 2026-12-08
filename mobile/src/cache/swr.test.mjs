import assert from 'node:assert/strict';
import test from 'node:test';

import { createSwrCache } from './swr.ts';

function memoryStorage() {
  const items = new Map();
  return {
    items,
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

function clock(start = 1_000) {
  let value = start;
  return {
    now: () => value,
    advance: (ms) => {
      value += ms;
    },
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((ok) => {
    resolve = ok;
  });
  return { promise, resolve };
}

test('miss vai à rede e hit dentro do TTL não repete a requisição', async () => {
  const time = clock();
  const storage = memoryStorage();
  const cache = createSwrCache({ storage, now: time.now });
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return { name: 'perfil' };
  };

  const first = await cache.load('profile.u1', fetcher, { ttlMs: 60_000 });
  assert.equal(first.source, 'network');
  assert.deepEqual(first.data, { name: 'perfil' });
  assert.equal(calls, 1);

  time.advance(1_000);
  const second = await cache.load('profile.u1', fetcher, { ttlMs: 60_000 });
  assert.equal(second.source, 'cache');
  assert.equal(second.stale, false);
  assert.deepEqual(second.data, { name: 'perfil' });
  assert.equal(calls, 1);
});

test('TTL vencido devolve o snapshot na hora e revalida em segundo plano', async () => {
  const time = clock();
  const cache = createSwrCache({ storage: memoryStorage(), now: time.now });
  let calls = 0;
  const updates = [];
  const fetcher = async () => {
    calls += 1;
    return calls === 1 ? 'antigo' : 'novo';
  };

  await cache.load('season.u1', fetcher, { ttlMs: 1_000 });
  time.advance(1_000);

  const stale = await cache.load('season.u1', fetcher, {
    ttlMs: 1_000,
    onUpdate: (value) => updates.push(value),
  });
  assert.equal(stale.source, 'cache');
  assert.equal(stale.stale, true);
  assert.equal(stale.data, 'antigo');
  assert.equal(calls, 2, 'a revalidação foi disparada');
  assert.deepEqual(await stale.revalidated, 'novo');
  assert.deepEqual(updates, ['novo']);

  const fresh = await cache.load('season.u1', fetcher, { ttlMs: 1_000 });
  assert.equal(fresh.stale, false);
  assert.equal(fresh.data, 'novo');
  assert.equal(calls, 2);
});

test('force ignora o TTL e ainda entrega o cache primeiro', async () => {
  const time = clock();
  const cache = createSwrCache({ storage: memoryStorage(), now: time.now });
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return calls;
  };

  await cache.load('wallet.u1', fetcher, { ttlMs: 60_000 });
  const forced = await cache.load('wallet.u1', fetcher, { ttlMs: 60_000, force: true });
  assert.equal(forced.source, 'cache');
  assert.equal(forced.stale, true);
  assert.equal(forced.data, 1);
  assert.equal(calls, 2);
  assert.equal(await forced.revalidated, 2);
});

test('falha na revalidação mantém o snapshot e avisa o chamador', async () => {
  const time = clock();
  const cache = createSwrCache({ storage: memoryStorage(), now: time.now });
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    if (calls === 1) {
      return 'salvo';
    }
    throw new Error('network_unavailable');
  };
  const errors = [];

  await cache.load('stats.u1', fetcher, { ttlMs: 1_000 });
  time.advance(1_000);
  const stale = await cache.load('stats.u1', fetcher, {
    ttlMs: 1_000,
    onRevalidateError: (error) => errors.push(error.message),
  });
  assert.equal(stale.data, 'salvo');
  assert.equal(await stale.revalidated, null);
  assert.deepEqual(errors, ['network_unavailable']);

  const again = await cache.load('stats.u1', fetcher, { ttlMs: 1_000 });
  assert.equal(again.data, 'salvo', 'o dado antigo não foi apagado');
  assert.equal(again.stale, true);
});

test('sem cache, falha de rede rejeita e uma nova tentativa funciona', async () => {
  const cache = createSwrCache({ storage: memoryStorage(), now: clock().now });
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    if (calls === 1) {
      throw new Error('offline');
    }
    return 'ok';
  };

  await assert.rejects(cache.load('matches.u1', fetcher, { ttlMs: 1_000 }), /offline/);
  const recovered = await cache.load('matches.u1', fetcher, { ttlMs: 1_000 });
  assert.equal(recovered.data, 'ok');
  assert.equal(calls, 2);
});

test('persistência sobrevive a uma nova instância do cache', async () => {
  const time = clock();
  const storage = memoryStorage();
  const first = createSwrCache({ storage, now: time.now });
  let networkCalls = 0;
  await first.load(
    'catalog',
    async () => {
      networkCalls += 1;
      return ['futebol'];
    },
    { ttlMs: 300_000 },
  );

  const second = createSwrCache({ storage, now: time.now });
  let secondCalls = 0;
  const loaded = await second.load(
    'catalog',
    async () => {
      secondCalls += 1;
      return ['outro'];
    },
    { ttlMs: 300_000 },
  );

  assert.equal(networkCalls, 1);
  assert.equal(secondCalls, 0);
  assert.deepEqual(loaded.data, ['futebol']);
  assert.equal(loaded.source, 'cache');
});

test('duas revalidações concorrentes da mesma chave usam uma requisição', async () => {
  const time = clock();
  const cache = createSwrCache({ storage: memoryStorage(), now: time.now });
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const fetcher = async () => {
    calls += 1;
    await gate;
    return 'novo';
  };

  await cache.seed('queue.u1', 'antigo', 1_000);
  time.advance(1_000);
  const first = await cache.load('queue.u1', fetcher, { ttlMs: 1_000 });
  const second = await cache.load('queue.u1', fetcher, { ttlMs: 1_000 });
  assert.equal(calls, 1);
  release();
  assert.deepEqual(await Promise.all([first.revalidated, second.revalidated]), ['novo', 'novo']);
  assert.equal(calls, 1);
});

test('refresh sempre vai à rede, atualiza o cache e falha sem apagar o antigo', async () => {
  const time = clock();
  const cache = createSwrCache({ storage: memoryStorage(), now: time.now });
  let calls = 0;
  const updates = [];
  const fetcher = async () => {
    calls += 1;
    if (calls === 2) {
      throw new Error('timeout');
    }
    return calls === 1 ? 'v1' : 'v2';
  };

  await cache.refresh('queue.u1', fetcher, {
    ttlMs: 15_000,
    onUpdate: (value) => updates.push(value),
  });
  assert.deepEqual(updates, ['v1']);
  await assert.rejects(cache.refresh('queue.u1', fetcher, { ttlMs: 15_000 }), /timeout/);
  const cached = await cache.getCached('queue.u1');
  assert.equal(cached.value, 'v1');
  assert.equal(calls, 2);
});

test('seed, invalidate e clearAll controlam memória e armazenamento', async () => {
  const storage = memoryStorage();
  const cache = createSwrCache({ storage, now: clock().now });
  await cache.seed('keys.u1', { balance: 3 }, 60_000);
  assert.equal((await cache.getCached('keys.u1')).value.balance, 3);
  assert.equal(storage.items.size, 1);

  await cache.invalidate('keys.u1');
  assert.equal(await cache.getCached('keys.u1'), null);
  assert.equal(storage.items.size, 0);

  await cache.seed('a.u1', 1, 1_000);
  await cache.seed('b.u1', 2, 1_000);
  await cache.clearAll();
  assert.equal(cache.size(), 0);
  assert.equal(storage.items.size, 0);
});

test('getCached respeita TTL explícito e shouldApply falso não atualiza a UI', async () => {
  const time = clock();
  const cache = createSwrCache({ storage: memoryStorage(), now: time.now });
  await cache.seed('notifications.u1', ['a'], 1_000);
  time.advance(500);
  assert.equal((await cache.getCached('notifications.u1', 1_000)).stale, false);
  time.advance(500);
  assert.equal((await cache.getCached('notifications.u1', 1_000)).stale, true);

  let updates = 0;
  const stale = await cache.load('notifications.u1', async () => ['b'], {
    ttlMs: 1_000,
    shouldApply: () => false,
    onUpdate: () => {
      updates += 1;
    },
  });
  await stale.revalidated;
  assert.equal(updates, 0);
  const stored = await cache.getCached('notifications.u1', 1_000);
  assert.deepEqual(stored.value, ['b']);
});

test('clearAll durante uma requisição em voo não deixa o valor antigo voltar', async () => {
  const cache = createSwrCache({ storage: memoryStorage(), now: clock().now });
  const gate = deferred();
  const started = deferred();
  let calls = 0;
  const slow = cache.load(
    'profile.u1',
    async () => {
      calls += 1;
      started.resolve();
      await gate.promise;
      return 'antes-da-mutacao';
    },
    { ttlMs: 60_000 },
  );

  await started.promise;
  await cache.clearAll();
  gate.resolve();
  assert.equal((await slow).data, 'antes-da-mutacao');
  assert.equal(await cache.getCached('profile.u1'), null);
  assert.equal(calls, 1);
});
