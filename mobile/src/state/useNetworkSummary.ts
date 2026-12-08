import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '../api/client';
import type { NetworkSummary, NetworkWindowDays } from '../api/types';
import { cache, CACHE_TTL, userCacheKey } from '../cache';
import { useApp } from './app';

/**
 * Busca o resumo da rede para a janela/região pedidas. A tela só decide o que
 * mostrar depois de ler `available` e `reason`; o hook nunca completa números.
 *
 * O snapshot fica em cache por janela/região. O foco da tela chama `reload()`
 * sem força: dentro do TTL não há rede; depois dele o valor salvo aparece na
 * hora e a revalidação acontece em segundo plano. `reload(true)` é o botão de
 * nova tentativa.
 */
export function useNetworkSummary(windowDays: NetworkWindowDays = 7, region?: string) {
  const { session } = useApp();
  const [summary, setSummary] = useState<NetworkSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState({ count: 0, force: false });
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback((force = false) => {
    setAttempt((current) => ({ count: current.count + 1, force }));
  }, []);

  const load = useCallback(async () => {
    if (!session) {
      if (mounted.current) {
        setLoading(false);
      }
      return;
    }
    const key = userCacheKey(`network.summary.${windowDays}.${region ?? 'all'}`, session.userId);
    if (!key) {
      if (mounted.current) {
        setLoading(false);
      }
      return;
    }
    if (mounted.current) {
      setLoading(true);
    }
    try {
      const result = await cache.load(
        key,
        () => api.network.summary(session.accessToken, { region, windowDays }),
        {
          ttlMs: CACHE_TTL.network,
          force: attempt.force,
          shouldApply: () => mounted.current,
          onUpdate: (data) => {
            if (!mounted.current) {
              return;
            }
            setSummary(data);
            setFailed(false);
          },
          onRevalidateError: () => {
            if (!mounted.current) {
              return;
            }
            setFailed(true);
          },
        },
      );
      if (!mounted.current) {
        return;
      }
      setSummary(result.data);
      if (!result.stale) {
        setFailed(false);
      }
    } catch {
      if (!mounted.current) {
        return;
      }
      // Sem cache, a tela mostra o estado de erro atual (sem números).
      setFailed(true);
    } finally {
      if (mounted.current) {
        setLoading(false);
      }
    }
  }, [attempt, region, session, windowDays]);

  useEffect(() => {
    // Carga de dados do servidor; o estado só muda no callback da chamada.
    void load();
  }, [load]);

  return { summary, loading, failed, reload };
}
