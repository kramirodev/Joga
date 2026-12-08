import { useCallback } from 'react';

import { useNav } from '../state/context';
import { BETA_MONEY_MODAL_ID, betaMoneyBlocked } from '../state/betaMoney';

/**
 * Guard de UX da beta: bloqueia o ponto de entrada de dinheiro sem esconder o
 * botão. O CTA continua tocável e abre o mesmo modal explicativo. Retorna
 * `true` quando bloqueou (o chamador deve parar).
 */
export function useBetaMoneyGate(): (action: string) => boolean {
  const nav = useNav();
  return useCallback(
    (action: string) => {
      if (!betaMoneyBlocked(action)) {
        return false;
      }
      nav.openModal(BETA_MONEY_MODAL_ID);
      return true;
    },
    [nav],
  );
}
