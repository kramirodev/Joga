import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ActivityEvent, ActivityEventListResponse } from "../../types";
import { AdminEventsPage } from "./AdminEventsPage";

const firstEvent: ActivityEvent = {
  id: "booking:b1:cancelled",
  source: "booking",
  type: "booking.cancelled",
  occurred_at: "2026-11-20T14:30:00Z",
  summary: "Cancelamento registrado",
  entity_ids: ["b1234567-aaaa-bbbb-cccc-1234567890ab"],
  properties: {
    from_status: "confirmed",
    to_status: "cancelled",
    reason: "player_request",
  },
};

const secondEvent: ActivityEvent = {
  id: "match:m1:finalized",
  source: "match",
  type: "match.finalized",
  occurred_at: "2026-11-19T09:00:00Z",
  summary: "Fim de partida registrado",
  entity_ids: ["a7654321-aaaa-bbbb-cccc-1234567890ab"],
  properties: {},
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type FetchMock = ReturnType<typeof vi.fn>;

function calls(fetchMock: FetchMock): URL[] {
  return fetchMock.mock.calls.map(
    (raw) => new URL(String((raw as [RequestInfo | URL])[0]), "http://joga.local"),
  );
}

function stubFetch(
  handler: (url: URL, init?: RequestInit) => Response | Promise<Response>,
): FetchMock {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(new URL(String(input), "http://joga.local"), init),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function listResponse(
  events: ActivityEvent[],
  nextCursor: string | null = null,
): ActivityEventListResponse {
  return { events, next_cursor: nextCursor };
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderPage(initialEntry = "/admin/events") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/admin/events" element={<AdminEventsPage />} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("AdminEventsPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lista eventos com rótulos em português, data legível e detalhe expansível", async () => {
    stubFetch(() => jsonResponse(listResponse([firstEvent, secondEvent])));
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("Cancelamento registrado")).toBeInTheDocument();
    const item = screen.getByText("Cancelamento registrado").closest("li") as HTMLElement;
    expect(item).not.toBeNull();

    expect(within(item).getByText("Reservas")).toBeInTheDocument();
    expect(within(item).getByText("Reserva cancelada")).toBeInTheDocument();
    expect(within(item).getByText("b1234567")).toBeInTheDocument();
    expect(within(item).getByText("b1234567").closest("code")).toHaveAttribute(
      "title",
      "b1234567-aaaa-bbbb-cccc-1234567890ab",
    );

    const time = item.querySelector("time");
    expect(time).not.toBeNull();
    expect(time?.getAttribute("datetime")).toBe("2026-11-20T14:30:00Z");
    expect(time?.textContent).toMatch(/\d{2}\/\d{2}\/\d{4}/);
    expect(time?.textContent).not.toBe("2026-11-20T14:30:00Z");

    const details = within(item).getByText("Detalhes do evento").closest("details");
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    await user.click(within(item).getByText("Detalhes do evento"));
    expect(details?.open).toBe(true);
    expect(within(item).getByText("Situação anterior")).toBeInTheDocument();
    expect(within(item).getByText("Confirmada")).toBeInTheDocument();
    expect(within(item).getByText("Nova situação")).toBeInTheDocument();
    expect(within(item).getByText("Cancelada")).toBeInTheDocument();
    expect(within(item).getByText("Player request")).toBeInTheDocument();
    expect(within(item).queryByText(/"from_status"/)).not.toBeInTheDocument();

    const second = screen.getByText("Fim de partida registrado").closest("li") as HTMLElement;
    expect(within(second).getByText("Partidas")).toBeInTheDocument();
    expect(within(second).getByText("Sem detalhes adicionais.")).toBeInTheDocument();
  });

  it("aplica filtros na URL e em uma única consulta", async () => {
    const fetchMock = stubFetch(() => jsonResponse(listResponse([firstEvent], "cursor-2")));
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("Cancelamento registrado");

    await user.selectOptions(screen.getByLabelText("Fonte"), "booking");
    const typeSelect = screen.getByLabelText("Tipo de evento");
    expect(
      within(typeSelect).queryByRole("option", { name: "Partida finalizada" }),
    ).not.toBeInTheDocument();
    expect(
      within(typeSelect).getByRole("option", { name: "Reserva cancelada" }),
    ).toBeInTheDocument();

    await user.selectOptions(typeSelect, "booking.cancelled");
    const fromInput = "2026-11-01T10:00";
    const toInput = "2026-11-30T18:30";
    fireEvent.change(screen.getByLabelText("De"), { target: { value: fromInput } });
    fireEvent.change(screen.getByLabelText("Até"), { target: { value: toInput } });
    await user.type(
      screen.getByLabelText("Recurso relacionado"),
      "b1234567-aaaa-bbbb-cccc-1234567890ab",
    );
    await user.click(screen.getByRole("button", { name: "Buscar" }));

    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toContain("source=booking"),
    );
    expect(screen.getByTestId("location").textContent).toContain("type=booking.cancelled");
    expect(screen.getByTestId("location").textContent).toContain("entity_id=");

    await waitFor(() =>
      expect(
        calls(fetchMock).some(
          (url) =>
            url.pathname === "/api/v1/admin/events" &&
            url.searchParams.get("source") === "booking" &&
            url.searchParams.get("type") === "booking.cancelled" &&
            url.searchParams.get("entity_id") === "b1234567-aaaa-bbbb-cccc-1234567890ab" &&
            url.searchParams.get("from") === new Date(fromInput).toISOString() &&
            url.searchParams.get("to") === new Date(toInput).toISOString() &&
            url.searchParams.get("limit") === "50" &&
            !url.searchParams.has("cursor"),
        ),
      ).toBe(true),
    );

    const filtered = calls(fetchMock).filter(
      (url) => url.pathname === "/api/v1/admin/events" && url.searchParams.has("source"),
    );
    expect(filtered).toHaveLength(1);
  });

  it("lê os filtros da URL ao abrir", async () => {
    const fetchMock = stubFetch(() => jsonResponse(listResponse([firstEvent])));
    renderPage(
      "/admin/events?source=booking&type=booking.cancelled&entity_id=b1234567-aaaa-bbbb-cccc-1234567890ab",
    );

    await screen.findByText("Cancelamento registrado");
    expect(screen.getByLabelText("Fonte")).toHaveValue("booking");
    expect(screen.getByLabelText("Tipo de evento")).toHaveValue("booking.cancelled");
    expect(screen.getByLabelText("Recurso relacionado")).toHaveValue(
      "b1234567-aaaa-bbbb-cccc-1234567890ab",
    );

    const call = calls(fetchMock).find((url) => url.pathname === "/api/v1/admin/events");
    expect(call?.searchParams.get("source")).toBe("booking");
    expect(call?.searchParams.get("type")).toBe("booking.cancelled");
    expect(call?.searchParams.get("entity_id")).toBe("b1234567-aaaa-bbbb-cccc-1234567890ab");
  });

  it("avança e volta a paginação por cursor", async () => {
    const fetchMock = stubFetch((url) => {
      const cursor = url.searchParams.get("cursor");
      if (!cursor) return jsonResponse(listResponse([firstEvent], "cursor-2"));
      return jsonResponse(listResponse([secondEvent], null));
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("Cancelamento registrado");
    await user.click(screen.getByRole("button", { name: "Próxima" }));

    expect(await screen.findByText("Fim de partida registrado")).toBeInTheDocument();
    expect(screen.getByText(/Página 2 · fim da lista/)).toBeInTheDocument();
    expect(
      calls(fetchMock).some(
        (url) =>
          url.pathname === "/api/v1/admin/events" && url.searchParams.get("cursor") === "cursor-2",
      ),
    ).toBe(true);

    await user.click(screen.getByRole("button", { name: "Anterior" }));
    expect(await screen.findByText("Cancelamento registrado")).toBeInTheDocument();
    expect(screen.getByText("Página 1")).toBeInTheDocument();
  });

  it("mantém a lista anterior quando a próxima página falha e permite tentar de novo", async () => {
    let failNext = true;
    const fetchMock = stubFetch((url) => {
      const cursor = url.searchParams.get("cursor");
      if (!cursor) return jsonResponse(listResponse([firstEvent], "cursor-2"));
      if (failNext) {
        failNext = false;
        return jsonResponse(
          { detail: { code: "internal_error", message: "Falha ao carregar eventos" } },
          500,
        );
      }
      return jsonResponse(listResponse([secondEvent], null));
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("Cancelamento registrado");
    await user.click(screen.getByRole("button", { name: "Próxima" }));

    expect(await screen.findByText("Falha ao carregar eventos")).toBeInTheDocument();
    expect(screen.getByText("Cancelamento registrado")).toBeInTheDocument();
    expect(
      screen.getByText("A lista abaixo é a última carregada com sucesso."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Tentar novamente/ }));
    expect(await screen.findByText("Fim de partida registrado")).toBeInTheDocument();
    expect(
      calls(fetchMock).filter(
        (url) => url.pathname === "/api/v1/admin/events" && url.searchParams.has("cursor"),
      ),
    ).toHaveLength(2);
  });

  it("mostra estado vazio com o filtro aplicado", async () => {
    stubFetch(() => jsonResponse(listResponse([], null)));
    renderPage("/admin/events?source=presence");

    expect(await screen.findByText("Nenhum evento neste filtro")).toBeInTheDocument();
    expect(
      screen.getByText("Ajuste a fonte, o tipo ou o período para consultar outros eventos."),
    ).toBeInTheDocument();
  });

  it("mostra skeleton durante o carregamento", () => {
    stubFetch(() => new Promise<Response>(() => {}));
    renderPage();

    expect(screen.getByText("Carregando eventos...")).toBeInTheDocument();
  });

  it("mostra acesso restrito para 403", async () => {
    stubFetch(() => jsonResponse({ detail: { code: "forbidden" } }, 403));
    renderPage();

    expect(await screen.findByText("Acesso restrito")).toBeInTheDocument();
    expect(
      screen.getByText("Sua conta não tem permissão de administração da plataforma."),
    ).toBeInTheDocument();
  });
});
