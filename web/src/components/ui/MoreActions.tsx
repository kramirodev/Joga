import type { ReactNode } from "react";

/**
 * Agrupa ações secundárias em "Mais ações" no arranjo compacto. No desktop
 * (ou quando `compact` é falso) as ações continuam soltas, na mesma linha.
 *
 * É um `<details>` nativo: teclado e Enter/Espaço funcionam sem JS extra; o
 * conteúdo só fica recolhido no celular.
 */
export function MoreActions({
  compact,
  label = "Mais ações",
  children,
}: {
  compact: boolean;
  label?: string;
  children: ReactNode;
}) {
  if (!compact) return <>{children}</>;

  return (
    <details className="more-actions">
      <summary className="button button--small button--ghost more-actions__summary">
        {label}
        <span className="material-symbols-outlined" aria-hidden="true">
          expand_more
        </span>
      </summary>
      <div className="more-actions__menu">{children}</div>
    </details>
  );
}
