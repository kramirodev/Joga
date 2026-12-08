import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ToastProvider } from "../../components/ui/Toast";
import { formatDateRange, formatDeadline, formatMoney } from "../../lib/format";
import type { Booking, Organization } from "../../types";
import { BookingsPanel } from "./BookingsPanel";

const organization: Organization = {
  id: "org-1",
  name: "Arena Tijuca",
  status: "active",
  role: "OWNER",
  cnpj: "11222333000181",
  cnpj_status: "ATIVA",
  verification_status: "verified",
  cnpj_verified_at: "2026-11-01T12:00:00Z",
  cnpj_next_check_at: "2026-11-08T12:00:00Z",
  payout_ready: true,
  payout_status: "active",
  pix_key_type: "cnpj",
  pix_key_masked: "****0001",
  created_at: "2026-11-01T12:00:00Z",
  updated_at: "2026-11-01T12:00:00Z",
};

const booking: Booking = {
  id: "booking-1",
  lobby_id: "lobby-1",
  organization_id: "org-1",
  organization_venue_id: "venue-1",
  venue_space_id: "space-1",
  organization_venue_name: "Quadra Central",
  venue_space_name: "Quadra 1",
  format_id: "format-1",
  format_name: "Futebol 2x2",
  band_code: "economica_dia",
  band_label: "Econômica dia",
  tickets_per_seat: 6,
  status: "CONFIRMED",
  starts_at: "2026-12-15T18:00:00Z",
  ends_at: "2026-12-15T19:00:00Z",
  price_cents: 40000,
  currency: "BRL",
  seats: 4,
  policy_version: "v1",
  cancellation_policy: "full_refund_until_confirmed",
  response_due_at: "2026-12-15T17:30:00Z",
  payment_due_at: null,
  hold_expires_at: null,
  accepted_at: null,
  confirmed_at: "2026-12-01T12:05:00Z",
  cancelled_at: null,
  expired_at: null,
  completed_at: null,
  presence_closed_at: null,
  players_per_team: 2,
  formation_note: null,
  cancellation_reason: null,
  created_at: "2026-12-01T12:00:00Z",
  updated_at: "2026-12-01T12:00:00Z",
  participants: [],
  timers: [],
  hold: null,
  payments: [
    {
      id: "payment-1",
      participant_id: "participant-1",
      version: 1,
      amount_cents: 4000,
      status: "PAID",
      paid_at: "2026-12-01T12:10:00Z",
    },
  ],
  timezone: "America/Sao_Paulo",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubRefund(status: "PROCESSED" | "FAILED" | "PENDING") {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/refund") && init?.method === "POST") {
      return jsonResponse({ refunded: 1 });
    }
    if (url.endsWith("/financial")) {
      return jsonResponse({
        booking_id: "booking-1",
        ledger: [],
        refunds: [
          {
            id: "refund-1",
            booking_payment_id: "payment-1",
            amount_cents: 4000,
            status,
            reason: "Teste",
            provider_reference: "mp-1",
            processed_at: status === "PROCESSED" ? "2026-12-01T12:20:00Z" : null,
            created_at: "2026-12-01T12:20:00Z",
          },
        ],
      });
    }
    return jsonResponse({ detail: { code: "not_found" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPanel(panelBooking: Booking = booking) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BookingsPanel
          organization={organization}
          bookings={[panelBooking]}
          total={1}
          limit={50}
          offset={0}
          filters={{ limit: 50, offset: 0 }}
          onParamsChange={vi.fn()}
          loading={false}
          fetching={false}
          error={null}
          onRetry={vi.fn()}
        />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

async function requestRefund() {
  const user = userEvent.setup();
  renderPanel();
  await user.click(await screen.findByRole("button", { name: "Reembolsar" }));
  const dialog = await screen.findByRole("dialog");
  await user.type(within(dialog).getByLabelText("Motivo do reembolso"), "Cancelamento");
  await user.click(within(dialog).getByRole("button", { name: "Reembolsar" }));
}

describe("BookingsPanel — reembolso", () => {
  it("mostra reembolso processado quando o provedor confirma", async () => {
    stubRefund("PROCESSED");
    await requestRefund();

    expect(await screen.findByText("Reembolso processado")).toBeInTheDocument();
    expect(screen.getByText(/estornada\(s\) pelo Mercado Pago/)).toBeInTheDocument();
  });

  it("não mostra sucesso quando o provedor recusa", async () => {
    stubRefund("FAILED");
    await requestRefund();

    expect(await screen.findByText("Reembolso não concluído")).toBeInTheDocument();
    expect(screen.queryByText("Reembolso processado")).not.toBeInTheDocument();
    expect(screen.getByText(/não foram estornadas/)).toBeInTheDocument();
  });
});

describe("BookingsPanel — ações destrutivas mostram qual reserva", () => {
  const requestedBooking: Booking = { ...booking, id: "booking-requested", status: "REQUESTED" };
  const money = (cents: number) =>
    new RegExp(
      formatMoney(cents)
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\s/g, "\\s*"),
    );

  it("mostra data, quadra e valor ao recusar uma solicitação", async () => {
    const user = userEvent.setup();
    renderPanel(requestedBooking);

    await user.click(await screen.findByRole("button", { name: "Recusar" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(
        formatDateRange(requestedBooking.starts_at, requestedBooking.ends_at),
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Quadra Central · Quadra 1/)).toBeInTheDocument();
    expect(within(dialog).getByText(money(requestedBooking.price_cents))).toBeInTheDocument();
  });

  it("agrupa as ações secundárias em Mais ações no celular", () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
    renderPanel(requestedBooking);

    const maisAcoes = document.querySelector<HTMLDetailsElement>("details.more-actions");
    expect(maisAcoes).not.toBeNull();
    expect(maisAcoes!.querySelector("summary")).toHaveTextContent("Mais ações");
    expect(
      within(maisAcoes as HTMLElement).getByRole("button", { name: "Recusar" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aceitar solicitação" })).toBeInTheDocument();
  });

  it("mostra data, quadra e valor ao cancelar pela quadra", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "Cancelar pela quadra" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(formatDateRange(booking.starts_at, booking.ends_at)),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Quadra Central · Quadra 1/)).toBeInTheDocument();
    expect(within(dialog).getByText(money(booking.price_cents))).toBeInTheDocument();
  });

  it("mostra a reserva e o valor pago antes de reembolsar", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "Reembolsar" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(formatDateRange(booking.starts_at, booking.ends_at)),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Quadra Central · Quadra 1/)).toBeInTheDocument();
    expect(within(dialog).getByText(money(4000))).toBeInTheDocument();
    expect(within(dialog).getByText(/1 cobrança\(s\) paga\(s\)/)).toBeInTheDocument();
  });
});

describe("BookingsPanel — prazo na linha", () => {
  function deadlineText(label: string, at: string, timeZone?: string | null) {
    return `${label} ${formatDeadline(at, timeZone)}`;
  }

  it("mostra o prazo de resposta na linha da solicitação", () => {
    const requested: Booking = { ...booking, status: "REQUESTED" };
    renderPanel(requested);

    expect(
      screen.getByText(
        deadlineText("Responder até", requested.response_due_at!, requested.timezone),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Detalhes da reserva/)).toBeInTheDocument();
  });

  it("mostra o prazo de pagamento quando a reserva aguarda pagamento", () => {
    const paying: Booking = {
      ...booking,
      status: "PAYMENT_PENDING",
      response_due_at: null,
      payment_due_at: "2026-12-15T18:45:00Z",
    };
    renderPanel(paying);

    expect(
      screen.getByText(deadlineText("Pagamento até", paying.payment_due_at!, paying.timezone)),
    ).toBeInTheDocument();
  });

  it("mostra a expiração do bloqueio quando o bloqueio está confirmado", () => {
    const held: Booking = {
      ...booking,
      status: "HOLD_CONFIRMED",
      response_due_at: null,
      hold_expires_at: "2026-12-15T18:20:00Z",
    };
    renderPanel(held);

    expect(
      screen.getByText(deadlineText("Bloqueio expira", held.hold_expires_at!, held.timezone)),
    ).toBeInTheDocument();
  });

  it("usa o prazo do timer quando o campo dedicado vem nulo", () => {
    const requested: Booking = {
      ...booking,
      status: "REQUESTED",
      response_due_at: null,
      timers: [
        {
          timer_type: "T2",
          status: "RUNNING",
          started_at: "2026-12-01T12:00:00Z",
          deadline_at: "2026-12-01T12:30:00Z",
          ended_at: null,
        },
      ],
    };
    renderPanel(requested);

    expect(
      screen.getByText(deadlineText("Responder até", "2026-12-01T12:30:00Z", requested.timezone)),
    ).toBeInTheDocument();
  });

  it("não inventa prazo quando nenhum campo ou timer existe", () => {
    const requested: Booking = {
      ...booking,
      status: "REQUESTED",
      response_due_at: null,
      payment_due_at: null,
      hold_expires_at: null,
      timers: [],
    };
    renderPanel(requested);

    expect(screen.queryByText(/Responder até/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Pagamento até/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Bloqueio expira/)).not.toBeInTheDocument();
  });
});
