import type { RefObject } from "react";

/**
 * Paginação compartilhada.
 *
 * `focusTargetRef` aponta para o cabeçalho/lista da coleção paginada. Ao mudar
 * de página, o foco vai para esse alvo (com `tabIndex={-1}`) e a rolagem
 * retorna ao topo da lista sem animação — o botão de paginação não deixa o
 * foco cair no `body` e o teclado consegue paginar de novo.
 */
export function Pagination({
  total,
  limit,
  offset,
  onChange,
  disabled = false,
  focusTargetRef,
}: {
  total: number;
  limit: number;
  offset: number;
  onChange: (offset: number) => void;
  disabled?: boolean;
  focusTargetRef?: RefObject<HTMLElement | null>;
}) {
  const pageCount = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.min(pageCount, Math.floor(offset / limit) + 1);
  const first = total === 0 ? 0 : offset + 1;
  const last = Math.min(offset + limit, total);
  const canGoBack = offset > 0;
  const canGoForward = offset + limit < total;

  if (total === 0) return null;

  function go(nextOffset: number) {
    onChange(nextOffset);
    const target = focusTargetRef?.current;
    if (!target) return;
    if (typeof target.focus === "function") target.focus({ preventScroll: true });
    if (typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }

  return (
    <nav className="pagination" aria-label="Paginação" aria-busy={disabled || undefined}>
      <span className="pagination__info">{`Mostrando ${first}–${last} de ${total}`}</span>
      <div className="pagination__actions">
        <button
          type="button"
          className="button button--small button--ghost"
          onClick={() => go(Math.max(0, offset - limit))}
          disabled={disabled || !canGoBack}
        >
          Anterior
        </button>
        <span className="pagination__page" role="status" aria-live="polite">
          Página {currentPage} de {pageCount}
        </span>
        <button
          type="button"
          className="button button--small button--ghost"
          onClick={() => go(offset + limit)}
          disabled={disabled || !canGoForward}
        >
          Próxima
        </button>
      </div>
    </nav>
  );
}
