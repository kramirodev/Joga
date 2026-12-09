import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "../../components/ui/Toast";
import { AuthContext } from "../../lib/auth-context";
import type { AdminAuditEvent, AdminUserDetail, AdminUserSummary } from "../../types";
import { AdminUsersPage } from "./AdminUsersPage";

const summary: AdminUserSummary = {
  id: "user-1",
  tag: "E38C69F5",
  email: "ana@example.com",
  display_name: "Ana Silva",
  status: "active",
  suspended_until: null,
  created_at: "2026-11-01T12:00:00Z",
};

const detail: AdminUserDetail = {
  ...summary,
  cpf_masked: "***.***.***-**",
  email_verified: false,
};

const auditEvent: AdminAuditEvent = {
  id: "audit-1",
  actor_user_id: "admin-1",
  action: "admin.user.suspend",
  reason: "Abuso confirmado",
  details: null,
  created_at: "2026-11-12T12:00:00Z",
};

interface StubOptions {
  users?: AdminUserSummary[];
  detail?: AdminUserDetail;
  total?: number;
  pageSize?: number;
  audit?: AdminAuditEvent[];
  listError?: { status: number; code: string };
  emailConflict?: boolean;
  passwordError?: { status: number; code: string };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type FetchMock = ReturnType<typeof vi.fn>;

interface Call {
  path: string;
  method: string;
  search: URLSearchParams;
  body: Record<string, unknown> | null;
}

function calls(fetchMock: FetchMock): Call[] {
  return fetchMock.mock.calls.map((raw) => {
    const [input, init] = raw as [RequestInfo | URL, RequestInit | undefined];
    const url = new URL(String(input), "http://joga.local");
    return {
      path: url.pathname,
      method: (init?.method ?? "GET").toUpperCase(),
      search: url.searchParams,
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
    };
  });
}

/**
 * Devolve um valor de `datetime-local` N dias no futuro, no fuso local — o mesmo
 * fuso que `new Date(value)` usa no componente — e o ISO equivalente ao payload.
 */
function futureUntil(daysAhead: number): { value: string; iso: string } {
  const target = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const pad = (part: number) => String(part).padStart(2, "0");
  const value = `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`;
  return { value, iso: new Date(value).toISOString() };
}

function findCall(fetchMock: FetchMock, method: string, path: string): Call | undefined {
  return calls(fetchMock).find((call) => call.method === method && call.path === path);
}

async function waitForCall(fetchMock: FetchMock, method: string, path: string): Promise<Call> {
  let match: Call | undefined;
  await waitFor(() => {
    match = findCall(fetchMock, method, path);
    expect(match).toBeTruthy();
  });
  if (!match) throw new Error(`Chamada ${method} ${path} não encontrada`);
  return match;
}

function stubApi(options: StubOptions = {}): FetchMock {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://joga.local");
    const method = (init?.method ?? "GET").toUpperCase();
    const path = url.pathname;

    if (path === "/api/v1/admin/users" && method === "GET") {
      if (options.listError) {
        return jsonResponse({ detail: { code: options.listError.code } }, options.listError.status);
      }
      return jsonResponse({
        users: options.users ?? [summary],
        total: options.total ?? (options.users ?? [summary]).length,
        page: Number(url.searchParams.get("page") ?? "1"),
        page_size: options.pageSize ?? 20,
      });
    }

    if (path === "/api/v1/admin/users" && method === "POST") {
      return jsonResponse(options.detail ?? detail);
    }

    if (path === "/api/v1/admin/users/user-1/audit" && method === "GET") {
      return jsonResponse({ events: options.audit ?? [] });
    }

    if (path === "/api/v1/admin/users/user-1" && method === "GET") {
      return jsonResponse(options.detail ?? detail);
    }

    if (path === "/api/v1/admin/users/user-1/email" && method === "PATCH") {
      if (options.emailConflict) {
        return jsonResponse({ detail: { code: "email_already_registered" } }, 409);
      }
      return jsonResponse(options.detail ?? detail);
    }

    if (path === "/api/v1/admin/users/user-1/password" && method === "PUT") {
      if (options.passwordError) {
        return jsonResponse(
          { detail: { code: options.passwordError.code } },
          options.passwordError.status,
        );
      }
      return new Response(null, { status: 204 });
    }

    if (path === "/api/v1/admin/users/user-1/suspend" && method === "POST") {
      return jsonResponse({ ...(options.detail ?? detail), status: "suspended" });
    }

    if (path === "/api/v1/admin/users/user-1/reactivate" && method === "POST") {
      return jsonResponse({ ...(options.detail ?? detail), status: "active" });
    }

    if (path === "/api/v1/admin/users/user-1/sessions/revoke" && method === "POST") {
      return jsonResponse({ revoked: 2 });
    }

    return jsonResponse({ detail: { code: "not_found" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/admin/users"]}>
          <AuthContext.Provider
            value={{
              user: { id: "admin-1", status: "active" },
              capabilities: ["platform.admin"],
              loading: false,
              sessionExpired: false,
              signIn: vi.fn(),
              signOut: vi.fn(),
            }}
          >
            <AdminUsersPage />
          </AuthContext.Provider>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

async function openDetail(user: ReturnType<typeof userEvent.setup>) {
  const row = await screen.findByRole("button", { name: /Ana Silva/ });
  await user.click(row);
  await screen.findByText("***.***.***-**");
}

async function fillReason(user: ReturnType<typeof userEvent.setup>, value = "Motivo auditável") {
  await user.type(screen.getByLabelText("Motivo"), value);
}

describe("AdminUsersPage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("lista, busca e filtra por status", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("Ana Silva")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Buscar"), "ana");
    await user.click(screen.getByRole("button", { name: "Buscar" }));
    await waitFor(() =>
      expect(
        calls(fetchMock).some(
          (call) => call.path === "/api/v1/admin/users" && call.search.get("query") === "ana",
        ),
      ).toBe(true),
    );

    await user.selectOptions(screen.getByLabelText("Status"), "suspended");
    await waitFor(() =>
      expect(
        calls(fetchMock).some(
          (call) =>
            call.path === "/api/v1/admin/users" && call.search.get("status") === "suspended",
        ),
      ).toBe(true),
    );
  });

  it("mostra a tag pública na lista", async () => {
    stubApi();
    renderPage();

    expect(await screen.findByText("#E38C69F5")).toBeInTheDocument();
    expect(screen.getByText("Ana Silva")).toBeInTheDocument();
  });

  it("busca por tag enviando o q com #TAG", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("Ana Silva");
    await user.type(screen.getByLabelText("Buscar"), "#E38C69F5");
    await user.click(screen.getByRole("button", { name: "Buscar" }));

    await waitFor(() =>
      expect(
        calls(fetchMock).some(
          (call) => call.path === "/api/v1/admin/users" && call.search.get("q") === "#E38C69F5",
        ),
      ).toBe(true),
    );
  });

  it("mostra a tag e copia no detalhe", async () => {
    stubApi();
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    renderPage();

    await openDetail(user);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("#E38C69F5")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Copiar tag" }));
    expect(writeText).toHaveBeenCalledWith("#E38C69F5");
    expect(await screen.findByRole("button", { name: "Copiado" })).toBeInTheDocument();
  });

  it("não duplica a busca ao clicar duas vezes em Buscar", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("Ana Silva")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Buscar"), "ana");
    await user.dblClick(screen.getByRole("button", { name: "Buscar" }));

    await waitFor(() =>
      expect(
        calls(fetchMock).filter(
          (call) => call.path === "/api/v1/admin/users" && call.search.get("query") === "ana",
        ),
      ).toHaveLength(1),
    );
  });

  it("pagina a lista com o parâmetro page", async () => {
    const fetchMock = stubApi({ total: 45, pageSize: 20 });
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("Mostrando 1–20 de 45")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Próxima" }));

    await waitFor(() =>
      expect(
        calls(fetchMock).some(
          (call) => call.path === "/api/v1/admin/users" && call.search.get("page") === "2",
        ),
      ).toBe(true),
    );
  });

  it("mostra estado vazio quando não há usuários", async () => {
    stubApi({ users: [] });
    renderPage();

    expect(await screen.findByText("Nenhum usuário encontrado")).toBeInTheDocument();
  });

  it("abre o detalhe com CPF mascarado e auditoria sem paginação", async () => {
    const fetchMock = stubApi({ audit: [auditEvent] });
    const user = userEvent.setup();
    renderPage();

    await openDetail(user);
    expect(await screen.findByText("Usuário suspenso")).toBeInTheDocument();
    expect(screen.getByText("Motivo: Abuso confirmado")).toBeInTheDocument();
    expect(findCall(fetchMock, "GET", "/api/v1/admin/users/user-1")).toBeTruthy();
    expect(screen.getAllByRole("navigation", { name: "Paginação" })).toHaveLength(1);
  });

  it("cria usuário com verify_email=false e sem senha temporária", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    renderPage();

    await screen.findByText("Ana Silva");
    await user.click(screen.getByRole("button", { name: "Novo usuário" }));
    await user.type(screen.getByLabelText("E-mail"), "novo@example.com");
    await user.type(screen.getByLabelText("Nome de exibição"), "Novo Operador");
    await user.type(screen.getByLabelText("Senha inicial"), "senha-segura-123");
    await user.type(screen.getByLabelText("Motivo"), "Cadastro operacional");
    await user.click(screen.getByRole("button", { name: "Criar usuário" }));

    expect(await screen.findByText("Usuário criado")).toBeInTheDocument();
    expect(screen.getByText("A conta foi criada com e-mail não verificado.")).toBeInTheDocument();
    const createCall = await waitForCall(fetchMock, "POST", "/api/v1/admin/users");
    expect(createCall.body).toEqual({
      email: "novo@example.com",
      password: "senha-segura-123",
      display_name: "Novo Operador",
      verify_email: false,
      reason: "Cadastro operacional",
    });
    expect(screen.queryByText(/senha temporária/i)).not.toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(logSpy.mock.calls.some((args) => String(args[0]).includes("senha-segura-123"))).toBe(
      false,
    );
  });

  it("permite marcar e-mail como verificado como exceção explícita", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("Ana Silva");
    await user.click(screen.getByRole("button", { name: "Novo usuário" }));
    await user.type(screen.getByLabelText("E-mail"), "verificado@example.com");
    await user.type(screen.getByLabelText("Nome de exibição"), "Conta Verificada");
    await user.type(screen.getByLabelText("Senha inicial"), "senha-segura-123");
    await user.type(screen.getByLabelText("Motivo"), "Identidade confirmada");
    await user.click(screen.getByRole("checkbox", { name: /Marcar e-mail como verificado/ }));
    await user.click(screen.getByRole("button", { name: "Criar usuário" }));

    const createCall = await waitForCall(fetchMock, "POST", "/api/v1/admin/users");
    expect(createCall.body?.verify_email).toBe(true);
  });

  it("altera o e-mail com motivo", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    await openDetail(user);
    await user.click(screen.getByRole("button", { name: "Alterar e-mail" }));
    await user.clear(screen.getByLabelText("Novo e-mail"));
    await user.type(screen.getByLabelText("Novo e-mail"), "nova@example.com");
    await fillReason(user, "Pedido da usuária");
    await user.click(screen.getByRole("button", { name: "Salvar novo e-mail" }));

    expect(await screen.findByText("E-mail atualizado")).toBeInTheDocument();
    const call = await waitForCall(fetchMock, "PATCH", "/api/v1/admin/users/user-1/email");
    expect(call.body).toEqual({ email: "nova@example.com", reason: "Pedido da usuária" });
  });

  it("mostra o 409 de e-mail duplicado sem fechar a ação", async () => {
    stubApi({ emailConflict: true });
    const user = userEvent.setup();
    renderPage();

    await openDetail(user);
    await user.click(screen.getByRole("button", { name: "Alterar e-mail" }));
    await user.clear(screen.getByLabelText("Novo e-mail"));
    await user.type(screen.getByLabelText("Novo e-mail"), "existente@example.com");
    await fillReason(user, "Pedido da usuária");
    await user.click(screen.getByRole("button", { name: "Salvar novo e-mail" }));

    expect(
      await screen.findByText("Esse e-mail já está vinculado a outra conta. Use outro endereço."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Novo e-mail")).toBeInTheDocument();
  });

  it("define a nova senha pelo painel, com mostrar/ocultar e body correto", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    await openDetail(user);
    expect(screen.queryByRole("button", { name: "Redefinir senha" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Definir nova senha" }));
    const dialog = await screen.findByRole("dialog", { name: "Definir nova senha" });
    const passwordInput = within(dialog).getByLabelText("Nova senha");
    const confirmationInput = within(dialog).getByLabelText("Confirmar nova senha");
    expect(passwordInput).toHaveFocus();
    expect(passwordInput).toHaveAttribute("type", "password");

    await user.click(within(dialog).getByRole("checkbox", { name: /Mostrar senhas/ }));
    expect(passwordInput).toHaveAttribute("type", "text");
    expect(confirmationInput).toHaveAttribute("type", "text");

    await user.type(passwordInput, "nova-senha-123");
    await user.type(confirmationInput, "nova-senha-123");
    await user.click(within(dialog).getByRole("button", { name: "Definir senha" }));

    expect(await screen.findByText("Senha definida")).toBeInTheDocument();
    expect(
      screen.getByText(
        "As sessões do usuário foram encerradas. Avise a pessoa para trocá-la no app.",
      ),
    ).toBeInTheDocument();

    const call = await waitForCall(fetchMock, "PUT", "/api/v1/admin/users/user-1/password");
    expect(call.body).toEqual({ password: "nova-senha-123" });
    expect(calls(fetchMock).some((item) => item.path.endsWith("/password-reset"))).toBe(false);
    expect(screen.queryByText("nova-senha-123")).not.toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("valida senha curta e confirmação diferente antes de chamar a API", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    await openDetail(user);
    await user.click(screen.getByRole("button", { name: "Definir nova senha" }));
    const dialog = await screen.findByRole("dialog", { name: "Definir nova senha" });

    await user.type(within(dialog).getByLabelText("Nova senha"), "curta");
    await user.type(within(dialog).getByLabelText("Confirmar nova senha"), "outra");
    await user.click(within(dialog).getByRole("button", { name: "Definir senha" }));

    expect(screen.getByText("A senha deve ter pelo menos 10 caracteres.")).toBeInTheDocument();
    expect(screen.getByText("As senhas não coincidem.")).toBeInTheDocument();
    expect(
      calls(fetchMock).some(
        (item) => item.method === "PUT" && item.path === "/api/v1/admin/users/user-1/password",
      ),
    ).toBe(false);
    expect(screen.getByRole("dialog", { name: "Definir nova senha" })).toBeInTheDocument();
  });

  it("mantém o diálogo aberto e explica weak_password", async () => {
    stubApi({ passwordError: { status: 400, code: "weak_password" } });
    const user = userEvent.setup();
    renderPage();

    await openDetail(user);
    await user.click(screen.getByRole("button", { name: "Definir nova senha" }));
    const dialog = await screen.findByRole("dialog", { name: "Definir nova senha" });
    await user.type(within(dialog).getByLabelText("Nova senha"), "senha-comum-123");
    await user.type(within(dialog).getByLabelText("Confirmar nova senha"), "senha-comum-123");
    await user.click(within(dialog).getByRole("button", { name: "Definir senha" }));

    expect(
      await screen.findByText(
        "A senha não atende à política: use de 10 a 128 caracteres, evite senhas comuns e não repita o e-mail.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Nova senha")).toBeInTheDocument();
  });

  it("traduz usuário ausente ao definir a senha", async () => {
    stubApi({ passwordError: { status: 404, code: "user_not_found" } });
    const user = userEvent.setup();
    renderPage();

    await openDetail(user);
    await user.click(screen.getByRole("button", { name: "Definir nova senha" }));
    const dialog = await screen.findByRole("dialog", { name: "Definir nova senha" });
    await user.type(within(dialog).getByLabelText("Nova senha"), "nova-senha-123");
    await user.type(within(dialog).getByLabelText("Confirmar nova senha"), "nova-senha-123");
    await user.click(within(dialog).getByRole("button", { name: "Definir senha" }));

    expect(
      await screen.findByText("Usuário não encontrado. Ele pode ter sido removido."),
    ).toBeInTheDocument();
  });

  it("traduz falta de permissão ao definir a senha", async () => {
    stubApi({ passwordError: { status: 403, code: "forbidden" } });
    const user = userEvent.setup();
    renderPage();

    await openDetail(user);
    await user.click(screen.getByRole("button", { name: "Definir nova senha" }));
    const dialog = await screen.findByRole("dialog", { name: "Definir nova senha" });
    await user.type(within(dialog).getByLabelText("Nova senha"), "nova-senha-123");
    await user.type(within(dialog).getByLabelText("Confirmar nova senha"), "nova-senha-123");
    await user.click(within(dialog).getByRole("button", { name: "Definir senha" }));

    expect(
      await screen.findByText("Sua conta não tem permissão para definir esta senha."),
    ).toBeInTheDocument();
  });

  it("abre a suspensão em Cancelar e devolve o foco ao fechar", async () => {
    stubApi();
    const user = userEvent.setup();
    renderPage();

    await openDetail(user);
    await user.click(screen.getByRole("button", { name: "Suspender" }));

    const cancel = screen.getByRole("button", { name: "Cancelar" });
    expect(cancel).toHaveFocus();

    await user.click(cancel);
    expect(screen.queryByLabelText("Suspender até (opcional)")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Suspender" })).toHaveFocus();
  });

  it("suspende com motivo e prazo opcional", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    await openDetail(user);
    await user.click(screen.getByRole("button", { name: "Suspender" }));
    await fillReason(user, "Fraude confirmada");
    const until = futureUntil(14);
    fireEvent.change(screen.getByLabelText("Suspender até (opcional)"), {
      target: { value: until.value },
    });
    await user.click(screen.getByRole("button", { name: "Suspender conta" }));

    expect(await screen.findByText("Usuário suspenso")).toBeInTheDocument();
    const call = await waitForCall(fetchMock, "POST", "/api/v1/admin/users/user-1/suspend");
    expect(call.body?.reason).toBe("Fraude confirmada");
    expect(call.body?.until).toBe(until.iso);
  });

  it("reativa uma conta suspensa com motivo", async () => {
    const suspended: AdminUserDetail = { ...detail, status: "suspended", suspended_until: null };
    const fetchMock = stubApi({ detail: suspended, users: [{ ...summary, status: "suspended" }] });
    const user = userEvent.setup();
    renderPage();

    await openDetail(user);
    await user.click(screen.getByRole("button", { name: "Reativar" }));
    await fillReason(user, "Recurso aceito");
    await user.click(screen.getByRole("button", { name: "Reativar conta" }));

    expect(await screen.findByText("Usuário reativado")).toBeInTheDocument();
    const call = await waitForCall(fetchMock, "POST", "/api/v1/admin/users/user-1/reactivate");
    expect(call.body).toEqual({ reason: "Recurso aceito" });
  });

  it("revoga as sessões com motivo", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    await openDetail(user);
    await user.click(screen.getByRole("button", { name: "Revogar sessões" }));
    await fillReason(user, "Dispositivo perdido");
    await user.click(screen.getByRole("button", { name: "Revogar sessões agora" }));

    expect(await screen.findByText("Sessões revogadas")).toBeInTheDocument();
    const call = await waitForCall(fetchMock, "POST", "/api/v1/admin/users/user-1/sessions/revoke");
    expect(call.body).toEqual({ reason: "Dispositivo perdido" });
  });

  it("mostra 403 com mensagem própria", async () => {
    stubApi({ listError: { status: 403, code: "forbidden" } });
    renderPage();

    expect(await screen.findByText("Acesso restrito")).toBeInTheDocument();
    expect(
      screen.getByText("Sua conta não tem permissão de administração da plataforma."),
    ).toBeInTheDocument();
  });
});
