import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FinanceEvent, FinanceEventListResponse } from "../../types";
import { AdminFinancePage } from "./AdminFinancePage";

const firstEvent: FinanceEvent = {
  id: "fin-1",
  event_type: "payment.approved",
  occurred_at: "2026-11-20T14:30:00Z",
  recorded_at: "2026-11-20T14:30:00Z",
  user_id: "user-secret-123",
  ref_type: "booking",
  ref_id: "b1234567-aaaa-bbbb-cccc-1234567890ab",
  amount_cents: 12990,
  currency: "BRL",
  metadata: { email: "ana@example.com", card_last4: "4242" },
  source: "webhook",
  dedupe_key: "payment.approved:booking-1",
  created_at: "2026-11-20T14:30:01Z",
};

const secondEvent: FinanceEvent = {
  ...firstEvent,
  id: "fin-2",
  event_type: "venue.released",
  occurred_at: "2026-11-21T09:00:00Z",
  user_id: null,
  ref_type: null,
  ref_id: null,
  amount_cents: null,
  metadata: {},
  source: "worker",
  dedupe_key: null,
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

type FetchMock = ReturnType<typeof vi.fn>;

interface Call {
  path: string;
  method: string;
  search: URLSearchParams;
}

function calls(fetchMock: FetchMock): Call[] {
  return fetchMock.mock.calls.map((raw) => {
    const [input, init] = raw as [RequestInfo | URL, RequestInit | undefined];
    const url = new URL(String(input), "http://joga.local");
    return {
      path: url.pathname,
      method: (init?.method ?? "GET").toUpperCase(),
      search: url.searchParams,
    };
  });
}

type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>;

function stubFetch(handler: Handler): FetchMock {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(new URL(String(input), "http://joga.local"), init),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function listResponse(
  url: URL,
  items: FinanceEvent[],
  total = items.length,
): FinanceEventListResponse {
  return {
    items,
    total,
    limit: Number(url.searchParams.get("limit") ?? "50"),
    offset: Number(url.searchParams.get("offset") ?? "0"),
  };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/admin/finance"]}>
        <Routes>
          <Route path="/admin/finance" element={<AdminFinancePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("AdminFinancePage", () => {
  const createObjectURL = vi.fn(() => "blob:finance");

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    createObjectURL.mockClear();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("lista o extrato sem expor dados pessoais nem metadados", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.pathname === "/api/v1/admin/finance/events") {
        return jsonResponse(listResponse(url, [firstEvent, secondEvent], 2));
      }
      return jsonResponse({ detail: { code: "not_found" } }, 404);
    });
    renderPage();

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Pagamento aprovado")).toBeInTheDocument();
    expect(within(table).getByText("payment.approved")).toBeInTheDocument();
    expect(within(table).getByText(/129,90/)).toBeInTheDocument();
    expect(within(table).getByText("booking")).toBeInTheDocument();
    expect(within(table).getByText("b1234567")).toBeInTheDocument();
    expect(within(table).getByText("Webhook")).toBeInTheDocument();
    expect(within(table).getByText("Repasse liberado")).toBeInTheDocument();
    expect(within(table).getByText("Processamento assíncrono")).toBeInTheDocument();

    for (const leaked of [
      "ana@example.com",
      "user-secret-123",
      "4242",
      "payment.approved:booking-1",
    ]) {
      expect(screen.queryByText(leaked)).not.toBeInTheDocument();
    }

    const call = calls(fetchMock).find((item) => item.path === "/api/v1/admin/finance/events");
    expect(call?.search.get("limit")).toBe("50");
    expect(call?.search.get("offset")).toBe("0");

    const heading = screen.getByRole("heading", { name: "Extrato de eventos" });
    const actions = heading
      .closest(".section-heading")
      ?.querySelector(".section-heading__actions") as HTMLElement;
    expect(within(actions).getByText(/Atualizado às \d{2}:\d{2}/)).toBeInTheDocument();
    expect(document.querySelector(".page-heading .data-freshness")).toBeNull();
  });

  it("separa GMV, repasse e receita da plataforma", async () => {
    stubFetch((url) => {
      if (url.pathname === "/api/v1/admin/finance/events") {
        return jsonResponse(listResponse(url, [firstEvent, secondEvent], 2));
      }
      return jsonResponse({ detail: { code: "not_found" } }, 404);
    });
    renderPage();

    const table = await screen.findByRole("table");
    expect(
      within(table).getByRole("columnheader", { name: "Valor do evento" }),
    ).toBeInTheDocument();

    const gmv = within(table).getByText("GMV");
    const transfer = within(table).getByText("Repasse");
    expect(gmv).toHaveClass("badge--info");
    expect(transfer).toHaveClass("badge--muted");

    expect(screen.getByText(/Comissão calculada pelo servidor/)).toBeInTheDocument();
    expect(within(table).getByText("Pagamento aprovado").closest("th")).toHaveAttribute(
      "data-label",
      "Evento",
    );
    expect(
      within(table)
        .getByText(/129,90/)
        .closest("span"),
    ).toHaveClass("finance-table__amount-cell");
  });

  it("aplica filtros de período e tipo de evento", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.pathname === "/api/v1/admin/finance/events") {
        return jsonResponse(listResponse(url, [firstEvent], 1));
      }
      return jsonResponse({ detail: { code: "not_found" } }, 404);
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("table");

    const fromInput = "2026-11-01T10:00";
    const toInput = "2026-11-30T18:30";
    fireEvent.change(screen.getByLabelText("De"), { target: { value: fromInput } });
    fireEvent.change(screen.getByLabelText("Até"), { target: { value: toInput } });
    await user.selectOptions(screen.getByLabelText("Tipo de evento"), "payment.approved");
    await user.click(screen.getByRole("button", { name: "Buscar" }));

    await waitFor(() =>
      expect(
        calls(fetchMock).some(
          (call) =>
            call.path === "/api/v1/admin/finance/events" &&
            call.search.get("event_type") === "payment.approved" &&
            call.search.get("from") === new Date(fromInput).toISOString() &&
            call.search.get("to") === new Date(toInput).toISOString() &&
            call.search.get("offset") === "0",
        ),
      ).toBe(true),
    );

    const filteredCalls = calls(fetchMock);
    const filteredIndex = filteredCalls.findIndex(
      (call) => call.search.get("event_type") === "payment.approved",
    );
    await user.click(screen.getByRole("button", { name: "Limpar filtros" }));
    await waitFor(() =>
      expect(
        calls(fetchMock)
          .slice(filteredIndex + 1)
          .some(
            (call) =>
              call.path === "/api/v1/admin/finance/events" &&
              !call.search.has("event_type") &&
              !call.search.has("from") &&
              !call.search.has("to"),
          ),
      ).toBe(true),
    );
  });

  it("pagina por offset mantendo o total", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.pathname !== "/api/v1/admin/finance/events") {
        return jsonResponse({ detail: { code: "not_found" } }, 404);
      }
      const offset = Number(url.searchParams.get("offset") ?? "0");
      const items = offset === 0 ? [firstEvent] : [secondEvent];
      return jsonResponse(listResponse(url, items, 120));
    });
    const user = userEvent.setup();
    renderPage();

    const firstTable = await screen.findByRole("table");
    expect(within(firstTable).getByText("Pagamento aprovado")).toBeInTheDocument();
    expect(screen.getByText("Mostrando 1–50 de 120")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Próxima" }));

    const secondTable = await screen.findByRole("table");
    expect(within(secondTable).getByText("Repasse liberado")).toBeInTheDocument();
    expect(screen.getByText("Mostrando 51–100 de 120")).toBeInTheDocument();
    expect(
      calls(fetchMock).some(
        (call) =>
          call.path === "/api/v1/admin/finance/events" && call.search.get("offset") === "50",
      ),
    ).toBe(true);
  });

  it("mostra estado vazio quando o período não tem eventos", async () => {
    stubFetch((url) => jsonResponse(listResponse(url, [], 0)));
    renderPage();

    expect(await screen.findByText("Nenhum evento encontrado")).toBeInTheDocument();
    expect(
      screen.getByText("Ainda não há eventos financeiros registrados no extrato."),
    ).toBeInTheDocument();
  });

  it("mostra estado de carregamento antes da resposta", () => {
    stubFetch(() => new Promise<Response>(() => {}));
    renderPage();

    expect(screen.getByText("Carregando eventos financeiros...")).toBeInTheDocument();
  });

  it("mostra erro com possibilidade de tentar novamente", async () => {
    stubFetch(() =>
      jsonResponse({ detail: { code: "internal_error", message: "Falha no extrato" } }, 500),
    );
    renderPage();

    expect(await screen.findByText("Falha no extrato")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Tentar novamente/ })).toBeInTheDocument();
  });

  it("mostra mensagem própria para 403", async () => {
    stubFetch(() => jsonResponse({ detail: { code: "forbidden" } }, 403));
    renderPage();

    expect((await screen.findAllByText("Acesso restrito")).length).toBeGreaterThan(0);
  });

  it("baixa o CSV do endpoint com os filtros aplicados", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.pathname !== "/api/v1/admin/finance/events") {
        return jsonResponse({ detail: { code: "not_found" } }, 404);
      }
      if (url.searchParams.get("format") === "csv") {
        return new Response("id,event_type\nfin-1,payment.approved\n", {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="finance-events.csv"',
          },
        });
      }
      return jsonResponse(listResponse(url, [firstEvent], 1));
    });
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderPage();

    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Baixar CSV" }));

    expect(
      await screen.findByText("Arquivo finance-events.csv gerado com os filtros aplicados."),
    ).toBeInTheDocument();
    expect(click).toHaveBeenCalled();
    const exportCall = calls(fetchMock).find(
      (call) => call.path === "/api/v1/admin/finance/events" && call.search.get("format") === "csv",
    );
    expect(exportCall?.search.get("limit")).toBe("200");
    expect(exportCall?.search.get("offset")).toBe("0");
    expect(createObjectURL).toHaveBeenCalled();
  });
});
