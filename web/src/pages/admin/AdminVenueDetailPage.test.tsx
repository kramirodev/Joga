import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { ToastProvider } from "../../components/ui/Toast";
import type { AdminVenueDetail, AdminVenueTrust } from "../../types";
import { AdminVenueDetailPage } from "./AdminVenueDetailPage";

const venue: AdminVenueDetail = {
  id: "venue-1",
  organization_id: "org-platform",
  organization_name: "JOGA Público",
  organization_is_platform: true,
  organization_status: "active",
  name: "Arena Pública",
  city: "Rio de Janeiro",
  state: "RJ",
  address_line: "Rua das Quadras, 10",
  postal_code: "20000000",
  latitude: -22.9068,
  longitude: -43.1729,
  is_public: true,
  status: "active",
  spaces_count: 1,
  active_spaces_count: 1,
  created_at: "2026-11-01T12:00:00Z",
  updated_at: "2026-11-02T12:00:00Z",
  spaces: [
    {
      id: "space-1",
      venue_id: "venue-1",
      name: "Quadra 1",
      description: null,
      is_covered: true,
      sport_id: "sport-1",
      format_id: "format-1",
      price_cents: 12000,
      status: "active",
      created_at: "2026-11-01T12:00:00Z",
      updated_at: "2026-11-01T12:00:00Z",
    },
  ],
};

const sports = {
  sports: [
    {
      id: "sport-1",
      slug: "futebol",
      name: "Futebol",
      formats: [{ id: "format-1", slug: "futebol-5x5", name: "Futebol 5x5" }],
    },
  ],
};

const bands = {
  bands: [
    { id: "band-1", code: "economica", label: "Econômica", max_price_cents: 50000, version: 1 },
  ],
};

const trustHistory: AdminVenueTrust = {
  venue_space_id: "space-1",
  score: 64.5,
  qualifying_events: 7,
  status: "active",
  algorithm_version: "venue_trust_v1",
  computed_at: "2026-12-08T21:00:00Z",
  total_events: 45,
  page: 1,
  page_size: 20,
  events: [
    {
      id: "trust-event-1",
      event_type: "venue_cancel_after_confirmation",
      label: "Cancelamento pela quadra após confirmação",
      base_delta: -8,
      multiplier: 1,
      effective_delta: -8,
      booking_id: "12345678-90ab-cdef-1234-567890abcdef",
      ref: "booking:12345678-90ab-cdef-1234-567890abcdef:venue_cancel",
      occurred_at: "2026-12-01T15:00:00Z",
      created_at: "2026-12-01T15:00:01Z",
      reversed_at: null,
      source: "booking",
    },
    {
      id: "trust-event-2",
      event_type: "booking_completed_clean",
      label: "Conclusão sem incidente",
      base_delta: 1,
      multiplier: 1,
      effective_delta: 0.75,
      booking_id: "booking-2",
      ref: "booking:booking-2:completed_clean",
      occurred_at: "2026-11-20T12:00:00Z",
      created_at: "2026-11-20T12:00:01Z",
      reversed_at: null,
      source: "booking",
    },
    {
      id: "trust-event-3",
      event_type: "venue_decline",
      label: "Recusa da quadra",
      base_delta: -4,
      multiplier: 1,
      effective_delta: -4,
      booking_id: "booking-3",
      ref: "booking:booking-3:venue_decline",
      occurred_at: "2026-11-18T10:00:00Z",
      created_at: "2026-11-18T10:00:01Z",
      reversed_at: "2026-11-19T10:00:00Z",
      source: "booking",
    },
  ],
};

interface StubApiOptions {
  trust?: (url: URL) => Response | Promise<Response>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface Call {
  path: string;
  method: string;
  body: Record<string, unknown> | null;
  url: URL;
}

function calls(fetchMock: ReturnType<typeof vi.fn>): Call[] {
  return fetchMock.mock.calls.map((raw) => {
    const [input, init] = raw as [RequestInfo | URL, RequestInit | undefined];
    const url = new URL(String(input), "http://joga.local");
    return {
      path: url.pathname,
      method: (init?.method ?? "GET").toUpperCase(),
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
      url,
    };
  });
}

function stubApi(options: StubApiOptions = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://joga.local");
    const path = url.pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    if (path === "/api/v1/admin/venues/venue-1" && method === "GET") {
      return jsonResponse(venue);
    }
    if (path === "/api/v1/sports") return jsonResponse(sports);
    if (path === "/api/v1/pricing/bands") return jsonResponse(bands);
    if (path === "/api/v1/admin/venues/space-1/trust" && method === "GET") {
      return options.trust ? options.trust(url) : jsonResponse(trustHistory);
    }
    if (path === "/api/v1/admin/venues/venue-1/availability" && method === "GET") {
      return jsonResponse([]);
    }
    if (path === "/api/v1/admin/venues/venue-1/availability" && method === "POST") {
      return jsonResponse(
        {
          id: "availability-1",
          space_id: "space-1",
          weekday: 1,
          start_time: "08:00:00",
          end_time: "22:00:00",
          price_cents: 12000,
          slot_minutes: 60,
        },
        201,
      );
    }
    if (path === "/api/v1/admin/venues/venue-1/business-hours" && method === "GET") {
      return jsonResponse([]);
    }
    if (path === "/api/v1/admin/venues/venue-1/business-hours" && method === "POST") {
      return jsonResponse(
        { id: "hours-1", weekday: 1, opens_at: "06:00:00", closes_at: "23:00:00" },
        201,
      );
    }
    if (path === "/api/v1/admin/venues/venue-1/spaces/space-1" && method === "PATCH") {
      return jsonResponse({ ...venue.spaces[0], name: "Quadra Central" });
    }
    if (path === "/api/v1/organizations/org-platform/venues/venue-1/photos") {
      return jsonResponse({ photos: [], can_review: true });
    }
    return jsonResponse({ detail: { code: "not_found" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPage(initialEntry = "/admin/venues/venue-1") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/admin/venues/:venueId" element={<AdminVenueDetailPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("AdminVenueDetailPage", () => {
  it("lista os espaços e salva a edição com motivo", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByRole("heading", { name: "Arena Pública" })).toBeInTheDocument();
    expect(screen.getByText("Rua das Quadras, 10")).toBeInTheDocument();
    expect(screen.getByText("20000-000")).toBeInTheDocument();
    expect(screen.getByText("Pública")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Editar espaço Quadra 1" }));

    const name = screen.getByLabelText("Nome do espaço");
    await user.clear(name);
    await user.type(name, "Quadra Central");
    await user.type(screen.getByLabelText("Motivo"), "Ajuste de nome do espaço");
    await user.click(screen.getByRole("button", { name: "Salvar espaço" }));

    expect(await screen.findByText("Espaço salvo")).toBeInTheDocument();
    await waitFor(() => {
      const call = calls(fetchMock).find(
        (item) =>
          item.method === "PATCH" && item.path === "/api/v1/admin/venues/venue-1/spaces/space-1",
      );
      expect(call).toBeTruthy();
      expect(call?.body).toMatchObject({
        name: "Quadra Central",
        sport_id: "sport-1",
        format_id: "format-1",
        price_cents: 12000,
        status: "active",
        reason: "Ajuste de nome do espaço",
      });
    });
  });

  it("cria janela de agenda para o espaço selecionado", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("heading", { name: "Arena Pública" });
    await user.click(screen.getByRole("tab", { name: "Agenda" }));

    expect(await screen.findByText("Disponibilidade semanal")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Preço da janela"), "120,00");
    const reasons = screen.getAllByLabelText("Motivo");
    await user.type(reasons[0] as HTMLElement, "Abertura da agenda");
    await user.click(screen.getByRole("button", { name: "Adicionar janela" }));

    expect(await screen.findByText("Janela salva")).toBeInTheDocument();
    await waitFor(() => {
      const call = calls(fetchMock).find(
        (item) =>
          item.method === "POST" && item.path === "/api/v1/admin/venues/venue-1/availability",
      );
      expect(call?.body).toMatchObject({
        space_id: "space-1",
        weekday: 1,
        start_time: "08:00:00",
        end_time: "22:00:00",
        price_cents: 12000,
        slot_minutes: 60,
        reason: "Abertura da agenda",
      });
    });
  });

  it("mostra janela e expediente com horários por extenso", async () => {
    stubApi();
    const base = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), "http://joga.local").pathname;
      const method = (init?.method ?? "GET").toUpperCase();
      if (path === "/api/v1/admin/venues/venue-1/availability" && method === "GET") {
        return jsonResponse([
          {
            id: "availability-1",
            space_id: "space-1",
            weekday: 1,
            start_time: "08:00:00",
            end_time: "22:00:00",
            price_cents: 12000,
            slot_minutes: 60,
          },
        ]);
      }
      if (path === "/api/v1/admin/venues/venue-1/business-hours" && method === "GET") {
        return jsonResponse([
          { id: "hours-1", weekday: 1, opens_at: "06:00:00", closes_at: "23:00:00" },
        ]);
      }
      if (!base) throw new Error("fetch sem implementação base");
      return base(input, init);
    });

    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("heading", { name: "Arena Pública" });
    await user.click(screen.getByRole("tab", { name: "Agenda" }));

    expect(await screen.findByText("06:00 às 23:00")).toBeInTheDocument();
    expect(screen.getByText(/08:00 às 22:00/)).toBeInTheDocument();
    expect(screen.getByText(/vaga de 60 min/)).toBeInTheDocument();
  });

  it("abre as fotos da quadra da plataforma", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("heading", { name: "Arena Pública" });
    await user.click(screen.getByRole("tab", { name: /Fotos/ }));

    expect(await screen.findByText("Nenhuma foto")).toBeInTheDocument();
    expect(
      calls(fetchMock).some(
        (item) =>
          item.method === "GET" &&
          item.path === "/api/v1/organizations/org-platform/venues/venue-1/photos",
      ),
    ).toBe(true);
  });

  it("mostra a quadra sem oferecer fotos de organização parceira", async () => {
    stubApi();
    const partner = {
      ...venue,
      organization_id: "org-partner",
      organization_name: "Arena Tijuca",
      organization_is_platform: false,
      spaces: [],
    };
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), "http://joga.local").pathname;
      if (path === "/api/v1/admin/venues/venue-1") return jsonResponse(partner);
      if (path === "/api/v1/sports") return jsonResponse(sports);
      if (path === "/api/v1/pricing/bands") return jsonResponse(bands);
      if (path.endsWith("/availability")) return jsonResponse([]);
      if (path.endsWith("/business-hours")) return jsonResponse([]);
      return jsonResponse({ detail: { code: "not_found" } }, 404);
    });

    renderPage();
    await screen.findByRole("heading", { name: "Arena Pública" });
    expect(screen.queryByRole("tab", { name: /Fotos/ })).not.toBeInTheDocument();
    expect(screen.getByText("Nenhum espaço")).toBeInTheDocument();
  });

  it("mostra score, status, versão e histórico interno da confiabilidade", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("heading", { name: "Arena Pública" });
    await user.click(screen.getByRole("tab", { name: "Confiabilidade" }));

    expect(
      await screen.findByRole("heading", { name: "Confiabilidade da quadra" }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(await screen.findByText("64,5", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getAllByText("Amostra qualificada").length).toBeGreaterThan(0);
    expect(screen.getByText("venue_trust_v1")).toBeInTheDocument();
    expect(screen.getByText("45")).toBeInTheDocument();
    expect(screen.getByText(/Indicador interno/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Histórico de eventos" })).toBeInTheDocument();
    expect(
      screen.getByRole("rowheader", { name: /Cancelamento pela quadra após confirmação/ }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("-8")).toHaveLength(2);
    expect(screen.getByText("+1")).toBeInTheDocument();
    expect(screen.getAllByText("1×")).toHaveLength(3);
    expect(screen.getByText("Reserva 12345678")).toBeInTheDocument();
    expect(
      screen.getByText("booking:12345678-90ab-cdef-1234-567890abcdef:venue_cancel"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Revertido").length).toBeGreaterThan(0);

    const table = screen.getByRole("table", {
      name: "Histórico de eventos do índice de confiabilidade da quadra",
    });
    const cells = within(table).getAllByRole("cell");
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.every((cell) => cell.getAttribute("data-label"))).toBe(true);

    const trustCall = calls(fetchMock).find(
      (call) => call.path === "/api/v1/admin/venues/space-1/trust",
    );
    expect(trustCall?.url.searchParams.get("page")).toBe("1");
    expect(trustCall?.url.searchParams.get("page_size")).toBe("20");
  });

  it("mostra o 404 específico de espaço sem índice", async () => {
    stubApi({
      trust: () => jsonResponse({ detail: { code: "venue_space_not_found" } }, 404),
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("heading", { name: "Arena Pública" });
    await user.click(screen.getByRole("tab", { name: "Confiabilidade" }));

    expect(
      await screen.findByText(
        /Espaço não encontrado no índice de confiabilidade/,
        {},
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
    expect(screen.queryByText(/Falha na requisição/)).not.toBeInTheDocument();
  });

  it("pagina o histórico por page e page_size", async () => {
    const fetchMock = stubApi({
      trust: (url) => {
        const page = Number(url.searchParams.get("page") ?? "1");
        if (page === 1) return jsonResponse(trustHistory);
        return jsonResponse({
          ...trustHistory,
          page: 2,
          events: [
            {
              ...trustHistory.events[0],
              id: "trust-event-4",
              event_type: "availability_failure",
              label: "Falha de disponibilidade sobre reserva",
              booking_id: "booking-4",
              ref: "booking:booking-4:availability_failure",
            },
          ],
        });
      },
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("heading", { name: "Arena Pública" });
    await user.click(screen.getByRole("tab", { name: "Confiabilidade" }));
    await screen.findByText("64,5", {}, { timeout: 5000 });

    await user.click(screen.getByRole("button", { name: "Próxima" }));
    expect(
      await screen.findByRole(
        "rowheader",
        { name: /Falha de disponibilidade sobre reserva/ },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();

    const lastCall = calls(fetchMock)
      .filter((call) => call.path === "/api/v1/admin/venues/space-1/trust")
      .at(-1);
    expect(lastCall?.url.searchParams.get("page")).toBe("2");
    expect(lastCall?.url.searchParams.get("page_size")).toBe("20");
  });

  it("mantém o histórico quando a atualização da confiabilidade falha", async () => {
    let trustCalls = 0;
    stubApi({
      trust: () => {
        trustCalls += 1;
        if (trustCalls === 1) return jsonResponse(trustHistory);
        return jsonResponse({ detail: { code: "request_failed" } }, 500);
      },
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("heading", { name: "Arena Pública" });
    await user.click(screen.getByRole("tab", { name: "Confiabilidade" }));
    await screen.findByText("64,5", {}, { timeout: 5000 });

    await user.click(screen.getByRole("button", { name: /Atualizar confiabilidade/ }));
    expect(
      await screen.findByText(
        /O servidor encontrou um erro ao processar a operação/,
        {},
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("64,5")).toBeInTheDocument();
    expect(
      screen.getByRole("rowheader", { name: /Cancelamento pela quadra após confirmação/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
  });

  it("sinaliza amostra insuficiente e histórico vazio", async () => {
    stubApi({
      trust: () =>
        jsonResponse({
          ...trustHistory,
          score: 70,
          qualifying_events: 1,
          status: "insufficient_sample",
          total_events: 0,
          events: [],
        }),
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("heading", { name: "Arena Pública" });
    await user.click(screen.getByRole("tab", { name: "Confiabilidade" }));

    expect(await screen.findByText("70", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getAllByText("Amostra insuficiente").length).toBeGreaterThan(0);
    expect(screen.getByText(/A amostra ainda é pequena/)).toBeInTheDocument();
    expect(screen.getByText("Nenhum evento registrado para este espaço.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
