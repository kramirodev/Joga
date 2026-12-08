import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthContext } from "../lib/auth-context";
import { initTheme, THEME_STORAGE_KEY } from "../lib/theme";
import { pendingBookingRequestsKey } from "../lib/usePendingBookingRequests";
import type { BookingListResponse } from "../types";
import { ToastProvider } from "./ui/Toast";
import { AppHeader } from "./AppHeader";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderHeader(
  capabilities: string[],
  path = "/",
  options: { bookingsTotal?: number; bookingsError?: boolean } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://joga.local");
    if (url.pathname.endsWith("/bookings")) {
      if (options.bookingsError) return jsonResponse({ detail: { code: "boom" } }, 500);
      return jsonResponse({
        bookings: [],
        total: options.bookingsTotal ?? 0,
        limit: 1,
        offset: 0,
      });
    }
    return jsonResponse({ unread_count: 0 });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <AuthContext.Provider
            value={{
              user: { id: "user-1", status: "active" },
              capabilities,
              loading: false,
              sessionExpired: false,
              signIn: vi.fn(),
              signOut: vi.fn(),
            }}
          >
            <AppHeader />
          </AuthContext.Provider>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { client, fetchMock };
}

function resetTheme() {
  window.localStorage.removeItem(THEME_STORAGE_KEY);
  document.documentElement.removeAttribute("data-theme");
  initTheme();
}

describe("AppHeader — moderação por capability", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetTheme();
  });

  it("jogador vê o sino, mas não moderação nem administração", () => {
    renderHeader([]);
    expect(screen.queryByRole("link", { name: "Moderação" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Notificações/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Usuários" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Esportes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Quadras" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Inteligência" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Monitoramento" })).not.toBeInTheDocument();
  });

  it("mostra moderação e sino com moderation.read", () => {
    renderHeader(["moderation.read"]);
    expect(screen.getByRole("link", { name: "Moderação" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Notificações" })).toBeInTheDocument();
  });

  it("mostra moderação para platform.admin mesmo sem moderation.read", () => {
    renderHeader(["platform.admin"]);
    expect(screen.getByRole("link", { name: "Moderação" })).toBeInTheDocument();
    // O sino usa a central do usuário e aparece para qualquer conta logada.
    expect(screen.getByRole("button", { name: /Notificações/ })).toBeInTheDocument();
  });

  it("não duplica o link de moderação quando as duas capabilities existem", () => {
    renderHeader(["platform.admin", "moderation.read"]);
    expect(screen.getAllByRole("link", { name: "Moderação" })).toHaveLength(1);
  });

  it("esconde a administração sem platform.admin", () => {
    renderHeader(["moderation.read"]);
    expect(screen.getByRole("link", { name: "Moderação" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Usuários" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Esportes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Quadras" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Monitoramento" })).not.toBeInTheDocument();
  });

  it("administrador da plataforma vê moderação e administração", () => {
    renderHeader(["platform.admin", "moderation.read", "moderation.manage"]);
    expect(screen.getByRole("link", { name: "Moderação" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Usuários" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Esportes" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Quadras" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Monitoramento" })).toBeInTheDocument();
  });

  it("mostra a administração com platform.admin", () => {
    renderHeader(["platform.admin"]);
    expect(screen.getByRole("link", { name: "Usuários" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Esportes" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Quadras" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Monitoramento" })).toBeInTheDocument();
  });

  it("troca a senha autenticada com senha atual e nova", async () => {
    const user = userEvent.setup();
    renderHeader([]);
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await user.click(screen.getByRole("button", { name: "Alterar senha" }));
    await user.type(screen.getByLabelText("Senha atual"), "senha-atual-123");
    await user.type(screen.getByLabelText("Nova senha"), "nova-senha-123");
    await user.type(screen.getByLabelText("Confirmar nova senha"), "nova-senha-123");
    await user.click(screen.getByRole("button", { name: "Salvar nova senha" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URL(url, "http://joga.local").pathname).toBe("/api/v1/me/password");
    expect(JSON.parse(String(init.body))).toEqual({
      current_password: "senha-atual-123",
      new_password: "nova-senha-123",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("não envia a troca quando a confirmação diverge", async () => {
    const user = userEvent.setup();
    renderHeader([]);
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await user.click(screen.getByRole("button", { name: "Alterar senha" }));
    await user.type(screen.getByLabelText("Senha atual"), "senha-atual-123");
    await user.type(screen.getByLabelText("Nova senha"), "nova-senha-123");
    await user.type(screen.getByLabelText("Confirmar nova senha"), "nova-senha-124");
    await user.click(screen.getByRole("button", { name: "Salvar nova senha" }));

    expect(await screen.findByText("As senhas não coincidem.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("aponta a senha atual incorreta sem repetir o erro genérico de login", async () => {
    const user = userEvent.setup();
    renderHeader([]);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ detail: { code: "invalid_credentials" } }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );

    await user.click(screen.getByRole("button", { name: "Alterar senha" }));
    await user.type(screen.getByLabelText("Senha atual"), "senha-errada-123");
    await user.type(screen.getByLabelText("Nova senha"), "nova-senha-123");
    await user.type(screen.getByLabelText("Confirmar nova senha"), "nova-senha-123");
    await user.click(screen.getByRole("button", { name: "Salvar nova senha" }));

    expect(await screen.findByText("A senha atual está incorreta.")).toBeInTheDocument();
    expect(screen.queryByText("E-mail ou senha inválidos.")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("AppHeader — hierarquia da organização e da plataforma", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetTheme();
  });

  it("distingue o financeiro contextual do financeiro da plataforma", () => {
    renderHeader(["platform.admin"], "/organizations/org-1");

    expect(screen.getByRole("link", { name: "Financeiro" })).toHaveAttribute(
      "href",
      "/organizations/org-1?tab=financial",
    );
    expect(screen.getByRole("link", { name: "Financeiro da plataforma" })).toHaveAttribute(
      "href",
      "/admin/finance",
    );
    expect(screen.getByRole("link", { name: "Painel" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reservas" })).toBeInTheDocument();
  });

  it("não repete a trilha genérica dentro da organização", () => {
    renderHeader(["platform.admin"], "/organizations/org-1");

    expect(
      screen.queryByRole("navigation", { name: "Trilha de navegação" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Gestão")).toBeInTheDocument();
  });

  it("mantém a trilha do topbar nas áreas de administração", () => {
    renderHeader(["platform.admin"], "/admin/finance");

    const trail = screen.getByRole("navigation", { name: "Trilha de navegação" });
    expect(within(trail).getByText("Administração")).toBeInTheDocument();
    expect(within(trail).getByText("Financeiro da plataforma")).toBeInTheDocument();
  });

  it("aponta a inteligência na navegação e na trilha", () => {
    renderHeader(["platform.admin"], "/admin/insights");

    expect(screen.getByRole("link", { name: "Inteligência" })).toHaveAttribute(
      "href",
      "/admin/insights",
    );
    const trail = screen.getByRole("navigation", { name: "Trilha de navegação" });
    expect(within(trail).getByText("Administração")).toBeInTheDocument();
    expect(within(trail).getByText("Inteligência")).toBeInTheDocument();
  });

  it("anuncia apenas o item atual da navegação", () => {
    renderHeader(["platform.admin"], "/admin/users");

    const nav = screen.getByRole("navigation", { name: "Navegação principal" });
    const current = within(nav)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");

    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAccessibleName(/Usuários/);
    expect(screen.getByRole("link", { name: "Organizações" })).not.toHaveAttribute("aria-current");
  });

  it("anuncia a aba da organização como item atual, sem marcar o painel junto", () => {
    renderHeader([], "/organizations/org-1?tab=bookings", { bookingsTotal: 2 });

    const nav = screen.getByRole("navigation", { name: "Navegação principal" });
    const current = within(nav)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");

    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAccessibleName(/Reservas/);
    expect(screen.getByRole("link", { name: "Painel" })).not.toHaveAttribute("aria-current");
  });

  it("move o foco entre os links da navegação com setas, Home e End", async () => {
    const user = userEvent.setup();
    renderHeader(["platform.admin"]);

    const organizacoes = screen.getByRole("link", { name: "Organizações" });
    organizacoes.focus();

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("link", { name: "Moderação" })).toHaveFocus();

    await user.keyboard("{End}");
    expect(screen.getByRole("link", { name: "Monitoramento" })).toHaveFocus();

    await user.keyboard("{Home}");
    expect(organizacoes).toHaveFocus();

    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("link", { name: "Monitoramento" })).toHaveFocus();
  });
});

describe("AppHeader — tema e solicitações de reserva", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetTheme();
  });

  it("mostra Configurações na sidebar para qualquer conta", () => {
    renderHeader([]);

    expect(screen.getByRole("link", { name: "Configurações" })).toHaveAttribute(
      "href",
      "/settings",
    );
  });

  it("alterna o tema pelo topbar e persiste a preferência", async () => {
    const user = userEvent.setup();
    renderHeader([]);

    await user.click(screen.getByRole("button", { name: "Mudar para tema escuro" }));

    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(screen.getByRole("button", { name: "Mudar para tema claro" })).toBeInTheDocument();
  });

  it("mostra o badge de Reservas quando há solicitações pendentes", async () => {
    renderHeader([], "/organizations/org-1", { bookingsTotal: 2 });

    const reservas = await screen.findByRole("link", { name: /Reservas/ });
    await waitFor(() =>
      expect(
        within(reservas).getByLabelText("2 solicitações aguardando resposta"),
      ).toBeInTheDocument(),
    );
  });

  it("não mostra badge sem solicitações", async () => {
    const { fetchMock } = renderHeader([], "/organizations/org-1", { bookingsTotal: 0 });

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByLabelText(/solicitações aguardando resposta/)).not.toBeInTheDocument();
  });

  it("não quebra nem mostra badge quando a consulta falha", async () => {
    const { fetchMock } = renderHeader([], "/organizations/org-1", { bookingsError: true });

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "Reservas" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/solicitações aguardando resposta/)).not.toBeInTheDocument();
  });

  it("dispara o toast uma vez no aumento, sem avisar no carregamento inicial", async () => {
    const { client } = renderHeader([], "/organizations/org-1", { bookingsTotal: 1 });

    const reservas = await screen.findByRole("link", { name: /Reservas/ });
    await waitFor(() => expect(within(reservas).getByText("1")).toBeInTheDocument());
    expect(screen.queryByText("Nova solicitação de reserva")).not.toBeInTheDocument();

    const updated: BookingListResponse = { bookings: [], total: 2, limit: 1, offset: 0 };
    act(() => client.setQueryData(pendingBookingRequestsKey("org-1"), updated));
    expect(await screen.findByText("Nova solicitação de reserva")).toBeInTheDocument();

    act(() => client.setQueryData(pendingBookingRequestsKey("org-1"), { ...updated, total: 3 }));
    expect(screen.getAllByText("Nova solicitação de reserva")).toHaveLength(1);
  });
});
