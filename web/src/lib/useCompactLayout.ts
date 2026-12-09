import { useEffect, useState } from "react";

/** Largura em que o painel troca para o arranjo de celular (cartões/ações). */
export const COMPACT_LAYOUT_QUERY = "(max-width: 640px)";

function matches(query: string): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(query).matches;
}

/**
 * Arranjo compacto do painel. O valor inicial já sai correto no primeiro
 * render (sem piscar o layout de desktop no celular) e acompanha a rotação de
 * tela/redimensionamento. Sem `matchMedia` (SSR/testes simples), assume desktop.
 */
export function useCompactLayout(query: string = COMPACT_LAYOUT_QUERY): boolean {
  const [compact, setCompact] = useState(() => matches(query));

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setCompact(media.matches);
    update();
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    }
    media.addListener(update);
    return () => media.removeListener(update);
  }, [query]);

  return compact;
}
