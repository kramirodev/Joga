/**
 * Refresh leve enquanto uma tela está focada. O foco imediato fica a cargo de
 * `useScreenFocus` (que ignora o primeiro mount); aqui controlamos o intervalo
 * de 60 s e paramos ao sair. Fora do React para testar com fake timers.
 */
export const FOCUS_POLL_MS = 60_000;

type TimerHandle = ReturnType<typeof setInterval>;

export type FocusPoll = {
  focus: () => void;
  blur: () => void;
  isActive: () => boolean;
};

export function createFocusPoll({
  refresh,
  intervalMs = FOCUS_POLL_MS,
  immediate = false,
  setTimer = setInterval,
  clearTimer = clearInterval,
}: {
  refresh: () => Promise<unknown> | unknown;
  intervalMs?: number;
  immediate?: boolean;
  setTimer?: (handler: () => void, ms: number) => TimerHandle;
  clearTimer?: (handle: TimerHandle) => void;
}): FocusPoll {
  let timer: TimerHandle | null = null;

  const tick = () => {
    try {
      void Promise.resolve(refresh()).catch(() => undefined);
    } catch {
      // O refresh falha em silêncio; a tela já tem seus estados de erro.
    }
  };

  return {
    focus() {
      if (timer !== null) {
        return;
      }
      if (immediate) {
        tick();
      }
      timer = setTimer(tick, intervalMs);
    },
    blur() {
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
    },
    isActive() {
      return timer !== null;
    },
  };
}
