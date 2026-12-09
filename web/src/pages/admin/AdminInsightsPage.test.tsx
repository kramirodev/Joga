import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  InsightsCard,
  InsightsFamilyDetail,
  InsightsFamilyIndex,
  InsightsFamilyMetric,
  InsightsFamilySummary,
  InsightsOverviewResponse,
} from "../../types";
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

const FAMILY_PERIOD = {
  from: "2026-11-08T00:00:00.000Z",
  to: "2026-12-08T00:00:00.000Z",
};
const FAMILY_FILTER_URL = `from=${encodeURIComponent(FAMILY_PERIOD.from)}&to=${encodeURIComponent(
  FAMILY_PERIOD.to,
)}`;
const ORGANIZATION_ID = "11111111-2222-4333-8444-555555555555";

const familySummary = (
  family: InsightsFamilySummary["family"],
  label: string,
  metricsTotal: number,
  metricsAvailable: number,
  overrides: Partial<InsightsFamilySummary> = {},
): InsightsFamilySummary => ({
  family,
  label,
  available: true,
  reason: null,
  source: "postgres",
  definition: `Definição de ${label}.`,
  metrics_total: metricsTotal,
  metrics_available: metricsAvailable,
  ...overrides,
});

const familyIndex: InsightsFamilyIndex = {
  generated_at: "2026-12-08T12:00:00Z",
  families: [
    familySummary("liquidity", "Liquidez", 4, 3),
    familySummary("reservations_finance", "Reservas e financeiro", 3, 3),
    familySummary("users_retention", "Usuários e retenção", 2, 2),
    familySummary("quality", "Qualidade", 2, 2),
    familySummary("notifications", "Notificações", 2, 1),
    familySummary("venues_b2b", "Quadras B2B", 2, 2),
  ],
};

const familyMetric = (
  key: string,
  label: string,
  value: number | null,
  unit: string,
  overrides: Partial<InsightsFamilyMetric> = {},
): InsightsFamilyMetric => ({
  key,
  label,
  value,
  unit,
  source: "postgres",
  available: true,
  definition: `Definição de ${label}.`,
  reason: null,
  ...overrides,
});

const liquidityDetail: InsightsFamilyDetail = {
  family: "liquidity",
  label: "Liquidez",
  available: true,
  reason: null,
  source: "postgres",
  definition: "Fila, lobbies e partidas no período.",
  period: FAMILY_PERIOD,
  generated_at: "2026-12-08T12:00:00Z",
  filters: { organization_id: null },
  metrics: [
    familyMetric("queue_entries_created", "Entradas na fila", 120, "count"),
    familyMetric("queue_matched_rate", "Taxa de match da fila", 64.2, "percent"),
    familyMetric("queue_wait_p90_seconds", "Espera p90", 95, "seconds"),
    familyMetric("occupancy_rate", "Ocupação das quadras", null, "percent", {
      available: false,
      reason: "definition_pending",
    }),
  ],
  breakdown: {
    dimension: "day",
    rows: [
      {
        bucket: "2026-12-01",
        label: null,
        values: {
          queue_entries_created: 40,
          queue_matched_rate: 70,
          queue_wait_p90_seconds: 80,
          occupancy_rate: null,
        },
      },
      {
        bucket: "2026-12-02",
        label: null,
        values: {
          queue_entries_created: 35,
          queue_matched_rate: 62.5,
          queue_wait_p90_seconds: 95,
          occupancy_rate: null,
        },
      },
    ],
    total: 45,
    limit: 20,
    offset: 0,
  },
};

const reservationsDetail: InsightsFamilyDetail = {
  family: "reservations_finance",
  label: "Reservas e financeiro",
  available: true,
  reason: null,
  source: "postgres",
  definition: "Reservas confirmadas, GMV, comissão e reembolsos no período.",
  period: FAMILY_PERIOD,
  generated_at: "2026-12-08T12:00:00Z",
  filters: { organization_id: null },
  metrics: [
    familyMetric("confirmed_bookings", "Reservas confirmadas", 56, "count"),
    familyMetric("gmv_cents", "GMV", 123456, "cents"),
    familyMetric("joga_revenue_cents", "Comissão/receita realizada", 12345, "cents"),
  ],
  breakdown: {
    dimension: "day",
    rows: [
      {
        bucket: "2026-12-01",
        label: null,
        values: { confirmed_bookings: 20, gmv_cents: 45678, joga_revenue_cents: 4567 },
      },
    ],
    total: 1,
    limit: 20,
    offset: 0,
  },
};

const qualityUnavailableDetail: InsightsFamilyDetail = {
  family: "quality",
  label: "Qualidade",
  available: false,
  reason: "source_not_available",
  source: "postgres",
  definition: "No-show, disputas e denúncias no período.",
  period: FAMILY_PERIOD,
  generated_at: "2026-12-08T12:00:00Z",
  filters: { organization_id: null },
  metrics: [
    familyMetric("no_show_rate", "No-show", null, "percent", {
      available: false,
      reason: "source_not_available",
    }),
    familyMetric("average_rating", "Avaliação média", null, "score", {
      available: false,
      reason: "source_not_available",
    }),
  ],
  breakdown: {
    dimension: "day",
    rows: [],
    total: 0,
    limit: 20,
    offset: 0,
  },
};

function familyHandler(): (url: URL) => Response {
  return (url) => {
    if (url.pathname === "/api/v1/admin/insights/overview") return jsonResponse(overview);
    if (url.pathname === "/api/v1/admin/insights/families") return jsonResponse(familyIndex);
    if (url.pathname.startsWith("/api/v1/admin/insights/families/")) {
      const family = decodeURIComponent(url.pathname.split("/").at(-1) ?? "");
      const offset = Number(url.searchParams.get("offset") ?? "0");
      const organizationId = url.searchParams.get("organization_id");
      if (family === "reservations_finance") {
        return jsonResponse({
          ...reservationsDetail,
          filters: { organization_id: organizationId },
          breakdown: { ...reservationsDetail.breakdown, offset },
        });
      }
      if (family === "quality") return jsonResponse(qualityUnavailableDetail);
      if (family === "users_retention") {
        return jsonResponse({
          ...liquidityDetail,
          family: "users_retention",
          label: "Usuários e retenção",
        });
      }
      if (family === "notifications") {
        return jsonResponse({
          ...liquidityDetail,
          family: "notifications",
          label: "Notificações",
        });
      }
      if (family === "venues_b2b") {
        return jsonResponse({
          ...liquidityDetail,
          family: "venues_b2b",
          label: "Quadras B2B",
        });
      }
      return jsonResponse({
        ...liquidityDetail,
        breakdown: { ...liquidityDetail.breakdown, offset },
      });
    }
    return jsonResponse({ detail: { code: "not_found" } }, 404);
  };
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

  it("lista as seis famílias e busca o índice uma única vez", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch(familyHandler());
    renderPage(`/admin/insights?${FAMILY_FILTER_URL}&family=liquidity`);

    const tablist = await screen.findByRole(
      "tablist",
      { name: "Famílias de insights" },
      { timeout: 5000 },
    );
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs).toHaveLength(6);
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Liquidez",
      "Reservas e financeiro",
      "Usuários e retenção",
      "Qualidade",
      "Notificações",
      "Quadras B2B",
    ]);

    await screen.findByRole("heading", { name: "Entradas na fila" }, { timeout: 5000 });
    await user.click(within(tablist).getByRole("tab", { name: "Qualidade" }));
    await screen.findByRole("heading", { name: "Qualidade" }, { timeout: 5000 });

    const indexCalls = calls(fetchMock).filter(
      (url) => url.pathname === "/api/v1/admin/insights/families",
    );
    expect(indexCalls).toHaveLength(1);

    const familyCall = calls(fetchMock)
      .filter((url) => url.pathname === "/api/v1/admin/insights/families/liquidity")
      .at(-1);
    expect(familyCall?.searchParams.get("from")).toBe(FAMILY_PERIOD.from);
    expect(familyCall?.searchParams.get("to")).toBe(FAMILY_PERIOD.to);
  });

  it("renderiza métricas disponíveis, fonte, definição e detalhamento paginado", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch(familyHandler());
    renderPage(`/admin/insights?${FAMILY_FILTER_URL}&family=liquidity`);

    const heading = await screen.findByRole(
      "heading",
      { name: "Entradas na fila" },
      { timeout: 5000 },
    );
    const article = heading.closest("article") as HTMLElement;
    expect(within(article).getByText("120")).toBeInTheDocument();
    expect(within(article).getByText(/PostgreSQL/)).toBeInTheDocument();
    expect(within(article).getByText("Definição de Entradas na fila.")).toBeInTheDocument();
    expect(screen.getByText("64,2%")).toBeInTheDocument();
    const waitArticle = screen
      .getByRole("heading", { name: "Espera p90" })
      .closest("article") as HTMLElement;
    expect(within(waitArticle).getByText("1 min 35 s")).toBeInTheDocument();

    const table = screen.getByRole("table", { name: /Detalhamento por dia/ });
    expect(within(table).getByRole("rowheader", { name: "01/12/2026" })).toBeInTheDocument();
    expect(within(table).getByText("40")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Próxima" }));
    await waitFor(() => {
      const last = calls(fetchMock)
        .filter((url) => url.pathname === "/api/v1/admin/insights/families/liquidity")
        .at(-1);
      expect(last?.searchParams.get("offset")).toBe("20");
      expect(last?.searchParams.get("limit")).toBe("20");
    });
  });

  it("explica a família indisponível sem exibir zero como dado real", async () => {
    const unavailableIndex: InsightsFamilyIndex = {
      ...familyIndex,
      families: familyIndex.families.map((summary) =>
        summary.family === "quality"
          ? {
              ...summary,
              available: false,
              reason: "source_not_available",
              metrics_available: 0,
            }
          : summary,
      ),
    };
    stubFetch((url) => {
      if (url.pathname === "/api/v1/admin/insights/overview") return jsonResponse(overview);
      if (url.pathname === "/api/v1/admin/insights/families") {
        return jsonResponse(unavailableIndex);
      }
      if (url.pathname === "/api/v1/admin/insights/families/quality") {
        return jsonResponse(qualityUnavailableDetail);
      }
      return jsonResponse({ detail: { code: "not_found" } }, 404);
    });
    renderPage(`/admin/insights?${FAMILY_FILTER_URL}&family=quality`);

    await screen.findByRole("heading", { name: "Qualidade" }, { timeout: 5000 });
    expect(
      await screen.findByText("Família indisponível.", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getAllByText("Aguardando instrumentação")).toHaveLength(2);
    expect(
      within(panel).getAllByText("A fonte deste indicador ainda não está disponível.").length,
    ).toBeGreaterThanOrEqual(2);

    const noShow = within(panel)
      .getByRole("heading", { name: "No-show" })
      .closest("article") as HTMLElement;
    expect(within(noShow).queryByText("0")).not.toBeInTheDocument();
    expect(screen.getByText(/Nenhuma linha de detalhamento/)).toBeInTheDocument();
  });

  it("mostra o filtro de organização apenas nas famílias que o suportam", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch(familyHandler());
    renderPage(`/admin/insights?${FAMILY_FILTER_URL}&family=liquidity`);

    await screen.findByRole("heading", { name: "Entradas na fila" }, { timeout: 5000 });
    expect(screen.queryByLabelText("Organização (ID)")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Reservas e financeiro" }));
    const organizationField = await screen.findByLabelText(
      "Organização (ID)",
      {},
      { timeout: 5000 },
    );
    await user.type(organizationField, ORGANIZATION_ID);
    await user.click(screen.getByRole("button", { name: "Buscar" }));

    await waitFor(() => {
      const location = new URLSearchParams(screen.getByTestId("location").textContent ?? "");
      expect(location.get("family")).toBe("reservations_finance");
      expect(location.get("organization_id")).toBe(ORGANIZATION_ID);
      expect(location.get("from")).toBe(FAMILY_PERIOD.from);
      expect(location.get("to")).toBe(FAMILY_PERIOD.to);
    });

    await waitFor(() => {
      const last = calls(fetchMock)
        .filter((url) => url.pathname === "/api/v1/admin/insights/families/reservations_finance")
        .at(-1);
      expect(last?.searchParams.get("organization_id")).toBe(ORGANIZATION_ID);
    });

    await user.click(screen.getByRole("tab", { name: "Qualidade" }));
    await waitFor(() =>
      expect(screen.queryByLabelText("Organização (ID)")).not.toBeInTheDocument(),
    );
    const location = new URLSearchParams(screen.getByTestId("location").textContent ?? "");
    expect(location.get("family")).toBe("quality");
    expect(location.get("organization_id")).toBeNull();
  });

  it("mantém os dados anteriores quando a atualização da família falha", async () => {
    const user = userEvent.setup();
    let familyCalls = 0;
    stubFetch((url) => {
      if (url.pathname === "/api/v1/admin/insights/overview") return jsonResponse(overview);
      if (url.pathname === "/api/v1/admin/insights/families") return jsonResponse(familyIndex);
      if (url.pathname.startsWith("/api/v1/admin/insights/families/")) {
        familyCalls += 1;
        if (familyCalls === 1) return jsonResponse(liquidityDetail);
        return jsonResponse({ detail: { code: "request_failed" } }, 500);
      }
      return jsonResponse({ detail: { code: "not_found" } }, 404);
    });
    renderPage(`/admin/insights?${FAMILY_FILTER_URL}&family=liquidity`);

    await screen.findByRole("heading", { name: "Entradas na fila" }, { timeout: 5000 });
    const panel = screen.getByRole("tabpanel");
    await user.click(within(panel).getByRole("button", { name: /Atualizar/ }));

    expect(
      await within(panel).findByText(
        /O servidor encontrou um erro ao processar a operação/,
        {},
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(within(panel).getByRole("heading", { name: "Entradas na fila" })).toBeInTheDocument();
    expect(within(panel).getByText("120")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
  });
});
