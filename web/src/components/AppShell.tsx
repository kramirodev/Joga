import type { ReactNode } from "react";

import { AppHeader } from "./AppHeader";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#conteudo">
        Pular para o conteúdo
      </a>
      <AppHeader />
      <main id="conteudo" className="page" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
