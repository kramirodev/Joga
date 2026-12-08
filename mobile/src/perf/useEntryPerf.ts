import { useEffect, useRef } from 'react';

import { perfTotals } from './metrics';

/**
 * Medição de entrada de tela em desenvolvimento.
 *
 * Marca no primeiro efeito o instante e o contador global de requisições; quando
 * `ready` vira verdadeiro, loga quanto tempo a tela levou e quantas requisições
 * saíram nesse intervalo. Não mede só a tela: inclui o que já estava em voo no
 * boot, então os números são úteis para comparar a mesma tela antes/depois.
 * Em produção `__DEV__` é falso e a chamada é eliminada pelo bundler.
 */
export function useEntryPerf(label: string, ready = true): void {
  const start = useRef<{ at: number; requests: number } | null>(null);
  const logged = useRef(false);

  useEffect(() => {
    if (start.current === null) {
      const totals = perfTotals();
      start.current = { at: Date.now(), requests: totals.requests };
    }
  }, []);

  useEffect(() => {
    if (!ready || logged.current) {
      return;
    }
    logged.current = true;
    if (!__DEV__) {
      return;
    }
    const started = start.current;
    if (!started) {
      return;
    }
    const totals = perfTotals();
    console.warn(
      `[perf] ${label}: ${Date.now() - started.at}ms · ${
        totals.requests - started.requests
      } requisição(ões)`,
    );
  }, [label, ready]);
}
