import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '../api/client';
import type { NetworkSummary, NetworkWindowDays } from '../api/types';
import { useApp } from './app';

/**
 * Busca o resumo da rede para a janela/região pedidas. A tela só decide o que
 * mostrar depois de ler `available` e `reason`; o hook nunca completa números.
 */
export function useNetworkSummary(windowDays: NetworkWindowDays = 7, region?: string) {
  const { session } = useApp();
  const [summary, setSummary] = useState<NetworkSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  const load = useCallback(async () => {
    if (!session) {
      if (mounted.current) {
        setLoading(false);
      }
      return;
    }
    if (mounted.current) {
      setLoading(true);
    }
    try {
      const result = await api.network.summary(session.accessToken, { region, windowDays });
      if (!mounted.current) {
        return;
      }
      setSummary(result);
      setFailed(false);
    } catch {
      if (!mounted.current) {
        return;
      }
      setFailed(true);
    } finally {
      if (mounted.current) {
        setLoading(false);
      }
    }
  }, [region, session, windowDays]);

  useEffect(() => {
    // Carga de dados do servidor; o estado só muda no callback da chamada.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [attempt, load]);

  return { summary, loading, failed, reload };
}
