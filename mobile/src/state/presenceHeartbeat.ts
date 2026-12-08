/**
 * Heartbeat de presença: o servidor deriva online de `last_seen_at` (janela de
 * 3 min). Este controlador envia ao iniciar, a cada 60 s, pausa em background e
 * reenvia ao voltar. Falha é silenciosa; nada de banner para o jogador.
 *
 * Fora do React para poder ser testado com fake timers.
 */
export const PRESENCE_HEARTBEAT_MS = 60_000;

type TimerHandle = ReturnType<typeof setInterval>;

export type PresenceHeartbeat = {
  start: () => void;
  stop: () => void;
  isRunning: () => boolean;
  handleAppState: (state: string) => void;
};

export function createPresenceHeartbeat({
  send,
  intervalMs = PRESENCE_HEARTBEAT_MS,
  setTimer = setInterval,
  clearTimer = clearInterval,
}: {
  send: () => Promise<unknown> | unknown;
  intervalMs?: number;
  setTimer?: (handler: () => void, ms: number) => TimerHandle;
  clearTimer?: (handle: TimerHandle) => void;
}): PresenceHeartbeat {
  let timer: TimerHandle | null = null;

  const tick = () => {
    try {
      void Promise.resolve(send()).catch(() => undefined);
    } catch {
      // Falha de rede/404 do demo nunca vira erro de UI.
    }
  };

  return {
    start() {
      if (timer !== null) {
        return;
      }
      tick();
      timer = setTimer(tick, intervalMs);
    },
    stop() {
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
    },
    isRunning() {
      return timer !== null;
    },
    handleAppState(state: string) {
      if (state === 'active') {
        this.start();
      } else {
        this.stop();
      }
    },
  };
}
