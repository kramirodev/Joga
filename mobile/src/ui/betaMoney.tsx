import { useCallback } from 'react';

import { useNav } from '../state/context';
import { BETA_MONEY_NOTICE, betaMoneyBlocked } from '../state/betaMoney';

/**
 * Guard de UX da beta: bloqueia o ponto de entrada de dinheiro sem esconder o
 * botão. Retorna `true` quando bloqueou (o chamador deve parar).
 */
export function useBetaMoneyGate(): (action: string) => boolean {
  const nav = useNav();
  return useCallback(
    (action: string) => {
      if (!betaMoneyBlocked(action)) {
        return false;
      }
      nav.toast(BETA_MONEY_NOTICE);
      return true;
    },
    [nav],
  );
}
