/**
 * Contadores de diagnóstico em memória: requisições HTTP e eventos do cache.
 *
 * Não há envio para servidor nem registro de payload. O objetivo é medir a
 * entrada de uma tela em desenvolvimento (requisições e duração) e comparar o
 * caminho com/sem cache sem inventar números. `logPerfSummary` usa `warn`, que
 * é o único console permitido pelo lint do projeto.
 */

export type RequestMetric = {
  method: string;
  path: string;
  count: number;
  failures: number;
  totalMs: number;
  maxMs: number;
  lastAt: number;
};

export type CacheMetric = {
  hits: number;
  misses: number;
  networks: number;
  errors: number;
  persistErrors: number;
  totalNetworkMs: number;
};

export type CacheEventInput =
  | { type: 'hit'; key: string; stale: boolean; ageMs: number }
  | { type: 'miss'; key: string }
  | { type: 'network'; key: string; durationMs: number }
  | { type: 'error'; key: string; durationMs: number }
  | { type: 'persist_error'; key: string };

const requests = new Map<string, RequestMetric>();
const cacheMetrics = new Map<string, CacheMetric>();
let requestCount = 0;
let requestTotalMs = 0;

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi;

/** Agrupa ids para o relatório não criar uma linha por recurso. */
export function normalizePath(path: string): string {
  return path
    .replace(UUID_PATTERN, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .replace(/\?.*$/, '');
}

function baseRequest(method: string, path: string): RequestMetric {
  return {
    method,
    path,
    count: 0,
    failures: 0,
    totalMs: 0,
    maxMs: 0,
    lastAt: 0,
  };
}

export function recordRequest({
  method,
  path,
  durationMs,
  ok,
  at = Date.now(),
}: {
  method: string;
  path: string;
  durationMs: number;
  ok: boolean;
  at?: number;
}): void {
  const normalized = normalizePath(path);
  const id = `${method.toUpperCase()} ${normalized}`;
  const metric = requests.get(id) ?? baseRequest(method.toUpperCase(), normalized);
  metric.count += 1;
  metric.failures += ok ? 0 : 1;
  metric.totalMs += durationMs;
  metric.maxMs = Math.max(metric.maxMs, durationMs);
  metric.lastAt = at;
  requests.set(id, metric);
  requestCount += 1;
  requestTotalMs += durationMs;
}

export function recordCacheEvent(event: CacheEventInput): void {
  const metric = cacheMetrics.get(event.key) ?? {
    hits: 0,
    misses: 0,
    networks: 0,
    errors: 0,
    persistErrors: 0,
    totalNetworkMs: 0,
  };
  if (event.type === 'hit') {
    metric.hits += 1;
  } else if (event.type === 'miss') {
    metric.misses += 1;
  } else if (event.type === 'network') {
    metric.networks += 1;
    metric.totalNetworkMs += event.durationMs;
  } else if (event.type === 'error') {
    metric.errors += 1;
  } else {
    metric.persistErrors += 1;
  }
  cacheMetrics.set(event.key, metric);
}

export function requestMetricsSnapshot(): RequestMetric[] {
  return [...requests.values()].sort((a, b) => b.count - a.count);
}

export function cacheMetricsSnapshot(): { key: string; metric: CacheMetric }[] {
  return [...cacheMetrics.entries()].map(([key, metric]) => ({ key, metric }));
}

export function perfTotals(): { requests: number; totalMs: number } {
  return { requests: requestCount, totalMs: requestTotalMs };
}

export function resetPerfMetrics(): void {
  requests.clear();
  cacheMetrics.clear();
  requestCount = 0;
  requestTotalMs = 0;
}

export function formatPerfSummary(): string {
  const lines = [`requisições: ${requestCount} em ${Math.round(requestTotalMs)}ms`];
  for (const metric of requestMetricsSnapshot().slice(0, 20)) {
    const average = metric.count ? Math.round(metric.totalMs / metric.count) : 0;
    lines.push(
      `${metric.method} ${metric.path} · ${metric.count}x · média ${average}ms · máx ${Math.round(
        metric.maxMs,
      )}ms${metric.failures ? ` · ${metric.failures} falha(s)` : ''}`,
    );
  }
  const cacheLines = cacheMetricsSnapshot()
    .slice(0, 20)
    .map(
      ({ key, metric }) =>
        `${key} · hit ${metric.hits} · miss ${metric.misses} · rede ${metric.networks} · erro ${metric.errors}`,
    );
  if (cacheLines.length > 0) {
    lines.push('cache:', ...cacheLines);
  }
  return lines.join('\n');
}

/** Chamado por telas em `__DEV__`; em produção o bundle elimina a chamada. */
export function logPerfSummary(label: string): void {
  console.warn(`[perf] ${label}\n${formatPerfSummary()}`);
}
