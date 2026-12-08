import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { InsightsCard, InsightsOverviewResponse } from "../../types";
import { AdminInsightsPage } from "./AdminInsightsPage";

const card = (
  key: string,
  label: string,
  value: number | null,
  unit: string,
  overrides: Partial<InsightsCard> = {},
): InsightsCard => ({
  key,
  label,
  value,
  unit,
  source: "postgres",
  available: true,
  definition: `Definição de ${label}.`,
  ...overrides,
});

const overview: InsightsOverviewResponse = {
  period: { from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z" },
  generated_at: "2026-12-01T12:00:00Z",
  filters: { sport: "futebol-5x5", city: "São Paulo", mode: "casual" },
  cards: [
    card("matches_played", "Partidas realizadas", 123, "count", {
      definition: "Partidas finalizadas com presença confirmada no período.",
    }),
    card("unique_players", "Jogadores únicos que jogaram", 87, "count"),
    card("new_accounts", "Novas contas", 45, "count"),
    card("activated_users", "Usuários ativados", null, "count", {
      available: false,
      reason: "instrumentation_pending",
      definition: "Perfil pronto e primeira fila ou reserva; ainda não derivável.",
    }),
    card("confirmed_bookings", "Reservas confirmadas", 56, "count"),
    card("cancellation_rate", "Taxa de cancelamento", 12.5, "percent"),
    card("queue_match_rate", "Taxa de match da fila", 63.4, "percent"),
    card("queue_wait_p90", "Espera p90 na fila", 95, "seconds"),
    card("no_show_rate", "No-show", null, "percent"),
    card("gmv_cents", "GMV", 123456, "cents", {
      definition: "Valor bruto das reservas confirmadas; não inclui a comissão.",
    }),
    card("joga_revenue_cents", "Receita da plataforma", 12345, "cents", {
      definition: "Taxa da plataforma, separada do GMV.",
    }),
    card("tickets_passes", "Tickets e passes", 78, "count"),
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type FetchMock = ReturnType<typeof vi.fn>;

function stubFetch(
  handler: (url: URL, init?: RequestInit) => Response | Promise<Response>,
): FetchMock {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(new URL(String(input), "http://joga.local"), init),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function calls(fetchMock: FetchMock): URL[] {
  return fetchMock.mock.calls.map(
    (raw) => new URL(String((raw as [RequestInfo | URL])[0]), "http://joga.local"),
  );
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderPage(initialEntry = "/admin/insights") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/admin/insights" element={<AdminInsightsPage />} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("AdminInsightsPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renderiza os 12 cartões com fonte, definição e unidades distintas", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.pathname === "/api/v1/admin/insights/overview") return jsonResponse(overview);
      return jsonResponse({ detail: { code: "not_found" } }, 404);
    });

    renderPage(
      "/admin/insights?from=2026-11-01T00%3A00%3A00.000Z&to=2026-12-01T00%3A00%3A00.000Z&sport=futebol-5x5&city=S%C3%A3o%20Paulo&mode=casual",
    );

    expect(await screen.findByRole("heading", { name: "Partidas realizadas" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(12);

    expect(screen.getByText("123")).toBeInTheDocument();
    expect(screen.getByText("12,5%")).toBeInTheDocument();
    expect(screen.getByText("63,4%")).toBeInTheDocument();
    expect(screen.getByText("1 min 35 s")).toBeInTheDocument();
    expect(screen.getByText(/1\.234,56/)).toBeInTheDocument();
    expect(screen.getByText(/123,45/)).toBeInTheDocument();
    const indicators = screen
      .getByRole("heading", { name: "Indicadores do período" })
      .closest("section") as HTMLElement;
    expect(within(indicators).getAllByText(/PostgreSQL/)).toHaveLength(12);

    // GMV e receita são cartões separados; a soma dos dois nunca aparece.
    expect(screen.queryByText(/1\.358,01/)).not.toBeInTheDocument();

    // Definição fica visível e ligada ao cartão por aria-describedby.
    expect(
      screen.getByText("Partidas finalizadas com presença confirmada no período."),
    ).toBeInTheDocument();

    const call = calls(fetchMock).find((url) => url.pathname === "/api/v1/admin/insights/overview");
    expect(call?.searchParams.get("from")).toBe("2026-11-01T00:00:00.000Z");
    expect(call?.searchParams.get("to")).toBe("2026-12-01T00:00:00.000Z");
    expect(call?.searchParams.get("sport")).toBe("futebol-5x5");
    expect(call?.searchParams.get("city")).toBe("São Paulo");
    expect(call?.searchParams.get("mode")).toBe("casual");
  });

  it("identifica a fonte PostHog quando o cartão vem dela", async () => {
    const posthogOverview: InsightsOverviewResponse = {
      ...overview,
      cards: overview.cards.map((item) =>
        item.key === "activated_users"
          ? { ...item, source: "posthog", available: false, reason: "instrumentation_pending" }
          : item,
      ),
    };
    stubFetch(() => jsonResponse(posthogOverview));
    renderPage();

    const article = (await screen.findByRole("heading", { name: "Usuários ativados" })).closest(
      "article",
    ) as HTMLElement;
    expect(within(article).getByText(/PostHog/)).toBeInTheDocument();
    expect(within(article).queryByText(/PostgreSQL/)).not.toBeInTheDocument();
  });

  it("mostra 'Aguardando instrumentação' sem número em cartão indisponível", async () => {
    stubFetch(() => jsonResponse(overview));
    renderPage();

    const heading = await screen.findByRole("heading", { name: "Usuários ativados" });
    const article = heading.closest("article");
    expect(article).not.toBeNull();
    expect(
      within(article as HTMLElement).getByText("Aguardando instrumentação"),
    ).toBeInTheDocument();
    expect(within(article as HTMLElement).queryByText(/^\d/)).not.toBeInTheDocument();
    expect(
      within(article as HTMLElement).getByText(/Instrumentação ainda não publicada/),
    ).toBeInTheDocument();
    expect(article).toHaveAttribute("aria-describedby");
  });

  it("isola uma métrica sem valor: mostra '—' e mantém os demais cartões", async () => {
    stubFetch(() => jsonResponse(overview));
    renderPage();

    const heading = await screen.findByRole("heading", { name: "No-show" });
    const article = heading.closest("article") as HTMLElement;
    expect(within(article).getByText("—")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Partidas realizadas" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "GMV" })).toBeInTheDocument();
  });

  it("trata 404 como visão indisponível, sem erro genérico", async () => {
    stubFetch(() => jsonResponse({ detail: { code: "not_found" } }, 404));
    renderPage();

    expect(await screen.findByText("Visão geral indisponível")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.queryByText(/Não foi possível concluir a operação/)).not.toBeInTheDocument();
  });

  it("preserva os filtros aplicados na URL e na consulta", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch(() => jsonResponse(overview));
    renderPage();

    await screen.findByRole("heading", { name: "Partidas realizadas" });

    await user.type(screen.getByLabelText("Cidade"), "Recife");
    await user.selectOptions(screen.getByLabelText("Modo"), "ranked");
    await user.click(screen.getByRole("button", { name: "Buscar" }));

    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toContain("city=Recife"),
    );
    expect(screen.getByTestId("location").textContent).toContain("mode=ranked");

    await waitFor(() => {
      const last = calls(fetchMock)
        .filter((url) => url.pathname === "/api/v1/admin/insights/overview")
        .at(-1);
      expect(last?.searchParams.get("city")).toBe("Recife");
      expect(last?.searchParams.get("mode")).toBe("ranked");
    });
  });

  it("bloqueia período invertido e explica o motivo", async () => {
    const fetchMock = stubFetch(() => jsonResponse(overview));
    renderPage();

    await screen.findByRole("heading", { name: "Partidas realizadas" });
    fireEvent.change(screen.getByLabelText("De"), { target: { value: "2026-12-10T10:00" } });
    fireEvent.change(screen.getByLabelText("Até"), { target: { value: "2026-12-01T10:00" } });

    expect(screen.getByText("O fim do período deve ser depois do início.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buscar" })).toBeDisabled();
    expect(
      calls(fetchMock).filter((url) => url.pathname === "/api/v1/admin/insights/overview"),
    ).toHaveLength(1);
  });
});
