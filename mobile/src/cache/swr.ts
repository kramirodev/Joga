/**
 * Cache stale-while-revalidate, sem React e sem dependências.
 *
 * `load` devolve o último snapshot bem-sucedido na hora e, quando o TTL
 * venceu (ou `force`), dispara uma revalidação em segundo plano. A falha da
 * revalidação nunca apaga o snapshot: o chamador recebe `onRevalidateError`
 * para marcar o dado como desatualizado e oferecer nova tentativa.
 *
 * A persistência é injetada (`CacheStorage`) para o app usar SecureStore e o
 * teste usar armazenamento em memória. O engine também mantém uma cópia em
 * memória: depois do primeiro acesso, um hit não toca no armazenamento.
 */

export type CacheStorage = {
  read: (key: string) => Promise<string | null>;
  write: (key: string, raw: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
  clear?: () => Promise<void>;
};

export type CacheEntry<T> = {
  value: T;
  storedAt: number;
  ttlMs: number;
};

export type CacheRead<T> = CacheEntry<T> & {
  ageMs: number;
  stale: boolean;
};

export type CacheLoadResult<T> = {
  data: T;
  source: 'cache' | 'network';
  stale: boolean;
  storedAt: number;
  ageMs: number;
  /** Resolve com o valor novo, ou `null` se a revalidação falhar. */
  revalidated: Promise<T | null>;
};

export type CacheLoadOptions<T> = {
  ttlMs: number;
  /** Ignora o TTL e tenta o servidor (ainda devolve o cache primeiro). */
  force?: boolean;
  /** Falso depois de sair da tela/logout: a resposta é ignorada. */
  shouldApply?: () => boolean;
  onUpdate?: (data: T, meta: { storedAt: number }) => void;
  onRevalidateError?: (error: unknown) => void;
};

export type CacheEvent =
  | { type: 'hit'; key: string; stale: boolean; ageMs: number }
  | { type: 'miss'; key: string }
  | { type: 'network'; key: string; durationMs: number }
  | { type: 'error'; key: string; durationMs: number }
  | { type: 'persist_error'; key: string };

export type Cache = {
  getCached: <T>(key: string, ttlMs?: number) => Promise<CacheRead<T> | null>;
  /** Leitura em memória; `null` significa que o armazenamento ainda não foi lido. */
  peek: <T>(key: string) => CacheRead<T> | null;
  load: <T>(
    key: string,
    fetcher: () => Promise<T>,
    options: CacheLoadOptions<T>,
  ) => Promise<CacheLoadResult<T>>;
  /** Sempre vai à rede e espera; a falha sobe e o cache continua intacto. */
  refresh: <T>(
    key: string,
    fetcher: () => Promise<T>,
    options: Pick<CacheLoadOptions<T>, 'ttlMs' | 'shouldApply' | 'onUpdate'>,
  ) => Promise<T>;
  seed: <T>(key: string, value: T, ttlMs: number) => Promise<void>;
  invalidate: (key: string) => Promise<void>;
  clearAll: () => Promise<void>;
  /** Quantidade de chaves em memória; usado em diagnóstico/teste. */
  size: () => number;
};

function parseEntry<T>(raw: string): CacheEntry<T> | null {
  try {
    const parsed = JSON.parse(raw) as Partial<CacheEntry<T>> | null;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    if (typeof parsed.storedAt !== 'number' || !Number.isFinite(parsed.storedAt)) {
      return null;
    }
    if (!('value' in parsed)) {
      return null;
    }
    return {
      value: parsed.value as T,
      storedAt: parsed.storedAt,
      ttlMs: typeof parsed.ttlMs === 'number' && parsed.ttlMs >= 0 ? parsed.ttlMs : 0,
    };
  } catch {
    return null;
  }
}

export function createSwrCache({
  storage,
  now = Date.now,
  onEvent,
}: {
  storage?: CacheStorage;
  now?: () => number;
  onEvent?: (event: CacheEvent) => void;
} = {}): Cache {
  const memory = new Map<string, CacheEntry<unknown>>();
  const inFlight = new Map<string, Promise<CacheEntry<unknown>>>();
  /** Invalida respostas iniciadas antes de um `clearAll` (ex.: mutação). */
  let generation = 0;
  let clearing: Promise<void> | null = null;

  const readEntry = async <T>(key: string): Promise<CacheEntry<T> | null> => {
    if (clearing) {
      // Uma leitura disparada depois de uma mutação espera a limpeza terminar
      // para não reler o snapshot antigo do armazenamento.
      await clearing.catch(() => undefined);
    }
    const memo = memory.get(key);
    if (memo) {
      return memo as CacheEntry<T>;
    }
    if (!storage) {
      return null;
    }
    try {
      const raw = await storage.read(key);
      if (!raw) {
        return null;
      }
      const parsed = parseEntry<T>(raw);
      if (!parsed) {
        return null;
      }
      memory.set(key, parsed);
      return parsed;
    } catch {
      // SecureStore indisponível não impede a camada de funcionar em memória.
      return null;
    }
  };

  const toRead = <T>(entry: CacheEntry<T>, ttlMs: number): CacheRead<T> => {
    const ageMs = Math.max(0, now() - entry.storedAt);
    return { ...entry, ttlMs, ageMs, stale: ageMs >= ttlMs };
  };

  const persist = async (key: string, entry: CacheEntry<unknown>): Promise<void> => {
    if (!storage) {
      return;
    }
    try {
      await storage.write(key, JSON.stringify(entry));
    } catch {
      // Memória continua válida mesmo sem persistência (ex.: payload grande).
      onEvent?.({ type: 'persist_error', key });
    }
  };

  const fetchAndStore = <T>(
    key: string,
    fetcher: () => Promise<T>,
    ttlMs: number,
  ): Promise<CacheEntry<T>> => {
    const running = inFlight.get(key) as Promise<CacheEntry<T>> | undefined;
    if (running) {
      return running;
    }
    const startedAt = now();
    const startedGeneration = generation;
    const task = (async () => {
      const value = await fetcher();
      const entry: CacheEntry<T> = { value, storedAt: now(), ttlMs };
      // Uma mutação durante a requisição invalida este resultado: ele pode ser
      // anterior ao POST/PUT e não deve voltar para memória ou armazenamento.
      if (startedGeneration === generation) {
        memory.set(key, entry);
        onEvent?.({ type: 'network', key, durationMs: Math.max(0, now() - startedAt) });
        await persist(key, entry);
      }
      return entry;
    })();
    const tracked = task.catch((error) => {
      onEvent?.({ type: 'error', key, durationMs: Math.max(0, now() - startedAt) });
      throw error;
    });
    inFlight.set(key, tracked);
    void tracked
      .finally(() => {
        if (inFlight.get(key) === tracked) {
          inFlight.delete(key);
        }
      })
      .catch(() => undefined);
    return tracked;
  };

  return {
    async getCached<T>(key: string, ttlMs?: number) {
      const entry = await readEntry<T>(key);
      if (!entry) {
        onEvent?.({ type: 'miss', key });
        return null;
      }
      return toRead(entry, ttlMs ?? entry.ttlMs);
    },

    peek<T>(key: string) {
      const entry = memory.get(key) as CacheEntry<T> | undefined;
      return entry ? toRead(entry, entry.ttlMs) : null;
    },

    async load<T>(key: string, fetcher: () => Promise<T>, options: CacheLoadOptions<T>) {
      const entry = await readEntry<T>(key);
      if (entry) {
        const read = toRead(entry, options.ttlMs);
        onEvent?.({ type: 'hit', key, stale: read.stale, ageMs: read.ageMs });
        if (!options.force && !read.stale) {
          return {
            data: entry.value,
            source: 'cache' as const,
            stale: false,
            storedAt: entry.storedAt,
            ageMs: read.ageMs,
            revalidated: Promise.resolve(entry.value),
          };
        }
        const revalidated = fetchAndStore(key, fetcher, options.ttlMs)
          .then((fresh) => {
            if (options.shouldApply?.() !== false) {
              options.onUpdate?.(fresh.value, { storedAt: fresh.storedAt });
            }
            return fresh.value;
          })
          .catch((error) => {
            options.onRevalidateError?.(error);
            return null;
          });
        return {
          data: entry.value,
          source: 'cache' as const,
          stale: true,
          storedAt: entry.storedAt,
          ageMs: read.ageMs,
          revalidated,
        };
      }

      onEvent?.({ type: 'miss', key });
      const fresh = await fetchAndStore(key, fetcher, options.ttlMs);
      if (options.shouldApply?.() !== false) {
        options.onUpdate?.(fresh.value, { storedAt: fresh.storedAt });
      }
      return {
        data: fresh.value,
        source: 'network' as const,
        stale: false,
        storedAt: fresh.storedAt,
        ageMs: 0,
        revalidated: Promise.resolve(fresh.value),
      };
    },

    async refresh<T>(
      key: string,
      fetcher: () => Promise<T>,
      options: Pick<CacheLoadOptions<T>, 'ttlMs' | 'shouldApply' | 'onUpdate'>,
    ) {
      const fresh = await fetchAndStore(key, fetcher, options.ttlMs);
      if (options.shouldApply?.() !== false) {
        options.onUpdate?.(fresh.value, { storedAt: fresh.storedAt });
      }
      return fresh.value;
    },

    async seed<T>(key: string, value: T, ttlMs: number) {
      const entry: CacheEntry<T> = { value, storedAt: now(), ttlMs };
      memory.set(key, entry);
      await persist(key, entry);
    },

    async invalidate(key: string) {
      memory.delete(key);
      if (!storage) {
        return;
      }
      try {
        await storage.remove(key);
      } catch {
        // Sem armazenamento a entrada em memória já foi removida.
      }
    },

    async clearAll() {
      generation += 1;
      memory.clear();
      inFlight.clear();
      if (!storage?.clear) {
        return;
      }
      const run = storage.clear().catch(() => undefined);
      let tracked: Promise<void>;
      tracked = run.finally(() => {
        if (clearing === tracked) {
          clearing = null;
        }
      });
      clearing = tracked;
      await tracked;
    },

    size() {
      return memory.size;
    },
  };
}
