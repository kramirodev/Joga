import { useEffect, useState } from "react";

/**
 * Mantém um painel montado durante a animação CSS de fechamento.
 *
 * A animação em si continua sendo CSS (`modal-out`, `drawer-out`); o hook só
 * segura o portal pelo tempo do token `--duration-exit` para que o navegador
 * consiga pintar a saída. Com `prefers-reduced-motion`, o painel desmonta no
 * mesmo frame.
 */
export function usePresence(open: boolean, exitDuration = 150) {
  const [keptOpen, setKeptOpen] = useState(open);

  // Ajuste de estado derivado da prop (padrão do React): ao abrir, memoriza
  // que o painel já esteve montado para permitir a saída animada depois.
  if (open && !keptOpen) {
    setKeptOpen(true);
  }

  useEffect(() => {
    if (open || !keptOpen) return;

    const reduceMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const timer = window.setTimeout(() => setKeptOpen(false), reduceMotion ? 0 : exitDuration);
    return () => window.clearTimeout(timer);
  }, [exitDuration, keptOpen, open]);

  return { mounted: open || keptOpen, closing: !open && keptOpen };
}
