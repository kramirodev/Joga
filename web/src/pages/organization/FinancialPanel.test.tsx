import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { ToastProvider } from "../../components/ui/Toast";
import { formatMoney } from "../../lib/format";
import { queryKeys } from "../../lib/query";
import type {
  BookingFinancialResponse,
  CommissionResponse,
  FinancialDispute,
  FinancialStatementEntry,
  Organization,
  OrganizationFinancialSummary,
  Receivable,
} from "../../types";
import { FinancialPanel } from "./FinancialPanel";

const money = (cents: number) =>
  new RegExp(
    formatMoney(cents)
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\s/g, "\\s*"),
  );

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

const summary: OrganizationFinancialSummary = {
  charged_cents: 48000,
  paid_cents: 48000,
  refunded_cents: 0,
  pending_cents: 0,
  released_cents: 0,
  pending_release_cents: 40000,
  reversed_cents: 0,
  failed_cents: 500,
  disputed_cents: 0,
  venue_price_cents: 40000,
  payments: 1,
  refunds: 0,
};

const pendingReceivable: Receivable = {
  booking_id: "booking-1",
  release_id: "release-1",
  amount_cents: 40000,
  status: "PENDING",
  eligible_at: "2026-12-16T19:00:00Z",
  released_at: null,
  starts_at: "2026-12-15T18:00:00Z",
  ends_at: "2026-12-15T19:00:00Z",
  has_open_dispute: false,
  dispute_id: null,
  venue_price_cents: 40000,
  fee_cents: 8000,
  total_cents: 48000,
  receipt_reference: null,
  dispute_deadline: "2099-12-19T19:00:00Z",
  reason: null,
};

const releasedReceivable: Receivable = {
  ...pendingReceivable,
  booking_id: "booking-2",
  release_id: "release-2",
  status: "RELEASED",
  released_at: "2026-12-16T19:05:00Z",
  receipt_reference: "simulated:release-2",
  starts_at: "2026-12-17T18:00:00Z",
  ends_at: "2026-12-17T19:00:00Z",
};

const statementEntry: FinancialStatementEntry = {
  id: "ledger-1",
  booking_id: "booking-1",
  booking_payment_id: null,
  release_id: null,
  entry_type: "PAYMENT_CONFIRMED",
  direction: "CREDIT",
  amount_cents: 40000,
  venue_price_cents: 40000,
  fee_cents: 8000,
  total_cents: 48000,
  status: "POSTED",
  details: { kind: "booking", idempotency_key: "k1" },
  created_at: "2026-12-01T12:00:00Z",
};

const releaseEntry: FinancialStatementEntry = {
  ...statementEntry,
  id: "ledger-2",
  release_id: "release-1",
  entry_type: "VENUE_RELEASE",
  direction: "DEBIT",
  amount_cents: 40000,
  created_at: "2026-12-16T19:00:00Z",
};

const commission: CommissionResponse = {
  rows: [
    {
      booking_id: "booking-1",
      starts_at: "2026-12-15T18:00:00Z",
      confirmed_at: "2026-12-01T12:00:00Z",
      venue_price_cents: 40000,
      fee_cents: 8000,
      total_cents: 48000,
      release_status: "PENDING",
    },
  ],
  totals: {
    bookings: 1,
    venue_price_cents: 40000,
    total_cents: 48000,
  },
  limit: 50,
  offset: 0,
};

const dispute: FinancialDispute = {
  id: "dispute-1",
  organization_id: "org-1",
  booking_id: "booking-1",
  release_id: "release-1",
  amount_cents: 40000,
  status: "OPEN",
  deadline_at: "2026-12-19T19:00:00Z",
  reason: "Valor divergente",
  evidence: "Comprovante interno",
  decision_reason: null,
  decided_by: null,
  decided_at: null,
  created_by: "user-1",
  created_at: "2026-12-16T20:00:00Z",
  updated_at: "2026-12-16T20:00:00Z",
};

const bookingFinancial: BookingFinancialResponse = {
  booking_id: "booking-1",
  pricing: {
    venue_price_cents: 40000,
    fee_cents: 8000,
    fee_percent_applied: 2000,
    total_cents: 48000,
    pricing_version: "adr0049_v1",
  },
  release: pendingReceivable,
  dispute,
  fiscal_document: {
    id: "fiscal-1",
    status: "pending_manual",
    amount_cents: 40000,
    number: null,
    provider_ref: null,
    issued_at: null,
  },
  ledger: [statementEntry],
  refunds: [],
};

function jsonResponse(body: unknown, status = 200, requestId?: string): Response {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (requestId) headers["X-Request-ID"] = requestId;
  return new Response(JSON.stringify(body), { status, headers });
}

function stubApi(
  options: {
    summary?: OrganizationFinancialSummary;
    receivables?: Receivable[];
    statement?: FinancialStatementEntry[];
    commission?: CommissionResponse;
    disputes?: FinancialDispute[];
    receivablesError?: { status: number; code: string };
    receivablesErrorAfterFirst?: boolean;
    receivablesDelay?: () => Promise<void> | null;
  } = {},
) {
  let receivablesCalls = 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/financial/summary")) {
      return jsonResponse(options.summary ?? summary);
    }
    if (url.includes("/financial/receivables")) {
      const requested = new URL(url, "http://joga.local");
      const status = requested.searchParams.get("status");
      const limit = Number(requested.searchParams.get("limit") ?? 50);
      const offset = Number(requested.searchParams.get("offset") ?? 0);
      // A consulta dedicada do próximo repasse usa `limit=1` e não entra na
      // contagem que simula a falha da lista principal.
      const isNextReleaseQuery = status === "PENDING" && limit === 1;
      if (!isNextReleaseQuery) receivablesCalls += 1;
      const delay = options.receivablesDelay?.();
      if (delay) await delay;
      const shouldFail =
        options.receivablesError && (!options.receivablesErrorAfterFirst || receivablesCalls > 1);
      if (shouldFail) {
        return jsonResponse(
          { detail: { code: options.receivablesError!.code } },
          options.receivablesError!.status,
          "req-auth-1",
        );
      }
      const all = options.receivables ?? [pendingReceivable, releasedReceivable];
      const filtered = status ? all.filter((item) => item.status === status) : all;
      return jsonResponse({
        receivables: filtered.slice(offset, offset + limit),
        total: filtered.length,
        limit,
        offset,
      });
    }
    if (url.includes("/financial/commission")) {
      return jsonResponse(options.commission ?? commission);
    }
    if (url.includes("/financial/statement")) {
      const entries = options.statement ?? [statementEntry, releaseEntry];
      return jsonResponse({ entries, total: entries.length, limit: 50, offset: 0 });
    }
    if (url.includes("/financial/disputes")) {
      const disputes = options.disputes ?? [dispute];
      return jsonResponse({ disputes, total: disputes.length, limit: 50, offset: 0 });
    }
    if (url.includes("/bookings/booking-1/financial")) {
      return jsonResponse(bookingFinancial);
    }
    return jsonResponse({ detail: { code: "not_found" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPanel(
  org: Organization = organization,
  initialEntry = "/organizations/org-1",
  seed?: (client: QueryClient) => void,
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  seed?.(queryClient);
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <FinancialPanel organization={org} />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}

describe("FinancialPanel — ledger em reais", () => {
  it("mostra o valor do espaço sem expor comissão ou margem do JOGA", async () => {
    stubApi();
    renderPanel();

    expect(
      await screen.findByRole("heading", { name: "Valor do espaço no mês" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Valor do espaço").length).toBeGreaterThan(0);
    expect(screen.getAllByText(money(40000)).length).toBeGreaterThan(0);
    expect(screen.queryByText("Cobrança total")).not.toBeInTheDocument();
    expect(screen.queryByText(money(8000))).not.toBeInTheDocument();
    // O fornecedor não vê a receita/margem interna da plataforma; o payload da
    // organização nem carrega mais `joga_fee_cents`.
    expect(screen.queryByText(/comissão/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/margem/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/joga_fee_cents/i)).not.toBeInTheDocument();
  });

  it("mostra o resumo, com o mês explícito, antes de configurar o repasse", async () => {
    stubApi();
    renderPanel();

    const summary = await screen.findByRole("heading", { name: "Resumo financeiro" });
    const config = screen.getByRole("heading", { name: "Configurar destino de repasse" });
    expect(summary.compareDocumentPosition(config) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/Confirmado em .+/)).toBeInTheDocument();
    expect(screen.getByText("Repasses a liberar")).toBeInTheDocument();
    expect(screen.queryByText("A receber")).not.toBeInTheDocument();
    expect((await screen.findAllByText(/Atualizado às \d{2}:\d{2}/)).length).toBeGreaterThan(0);
  });

  it("mostra a data do próximo repasse junto ao valor agregado", async () => {
    stubApi({
      receivables: [
        {
          ...pendingReceivable,
          eligible_at: "2099-12-12T18:00:00Z",
          timezone: "America/Sao_Paulo",
        },
      ],
    });
    renderPanel();

    const pendingLabel = await screen.findByText("Repasses a liberar");
    await waitFor(() =>
      expect(pendingLabel.parentElement).toHaveTextContent(/Próximo em .*12\/12\/2099/),
    );
    expect(screen.getAllByText(money(40000)).length).toBeGreaterThan(0);
  });

  it("rola até a lista de repasses quando aberto pelo KPI da visão geral", async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    });
    stubApi();
    renderPanel(
      organization,
      "/organizations/org-1?tab=financial&receivableStatus=PENDING&receivableFocus=1",
    );

    await screen.findByRole("heading", { name: "Repasses ao fornecedor" });
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("mostra comprovante simulado e prazo de contestação no repasse", async () => {
    stubApi();
    renderPanel();

    expect(
      await screen.findByText("simulated:release-2 (comprovante simulado)"),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Contestação até/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Espaço/)).not.toBeInTheDocument();
  });

  it("envia o filtro de status dos repasses ao servidor", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPanel();

    await screen.findByText("simulated:release-2 (comprovante simulado)");
    await user.click(screen.getByRole("button", { name: "Repassados" }));

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("status=RELEASED"))).toBe(
        true,
      ),
    );
  });

  it("restaura o filtro de repasse a partir da URL", async () => {
    const fetchMock = stubApi();
    renderPanel(organization, "/organizations/org-1?tab=financial&receivableStatus=RELEASED");

    const released = await screen.findByRole("button", { name: "Repassados" });
    expect(released).toHaveAttribute("aria-pressed", "true");
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("status=RELEASED"))).toBe(
        true,
      ),
    );
  });

  it("oferece atalho para configurar quando o repasse ainda não está pronto", async () => {
    stubApi();
    renderPanel({ ...organization, payout_ready: false });

    expect(await screen.findByRole("button", { name: "Configurar agora" })).toBeInTheDocument();
  });

  it("exibe apenas os tipos de lançamento do contrato, sem CHARGE_CREATED", async () => {
    stubApi();
    renderPanel();

    expect(await screen.findByText("Pagamento confirmado — parte da quadra")).toBeInTheDocument();
    expect(screen.getByText("Repasse ao fornecedor")).toBeInTheDocument();
    expect(screen.queryByText("Cobrança criada")).not.toBeInTheDocument();
    expect(screen.queryByText("payment-1")).not.toBeInTheDocument();
  });

  it("consulta o valor do espaço do mês com from/to ISO sem expor a taxa", async () => {
    const fetchMock = stubApi();
    renderPanel();

    await screen.findByRole("heading", { name: "Valor do espaço no mês" });
    const call = await waitFor(() => {
      const found = fetchMock.mock.calls.find(([url]) =>
        new URL(String(url), "http://localhost").pathname.includes("/financial/commission"),
      );
      expect(found).toBeDefined();
      return found as unknown as [RequestInfo | URL, RequestInit | undefined];
    });
    const params = new URL(String(call[0]), "http://localhost").searchParams;
    expect(params.get("from")).not.toBeNull();
    expect(params.get("to")).not.toBeNull();
    expect(params.get("limit")).toBe("1");
    expect(screen.queryByText(money(8000))).not.toBeInTheDocument();
  });

  it("mostra prazo e decisão auditável da contestação", async () => {
    stubApi({
      disputes: [
        {
          ...dispute,
          status: "REJECTED",
          decided_by: "operator-1",
          decided_at: "2026-12-17T12:00:00Z",
          decision_reason: "Valores conferem com o ledger",
        },
      ],
    });
    renderPanel();

    expect(await screen.findByText(/prazo/)).toBeInTheDocument();
    expect(screen.getByText(/Valores conferem com o ledger/)).toBeInTheDocument();
  });
  it("abre o detalhe financeiro da reserva com NFS-e placeholder", async () => {
    stubApi();
    const user = userEvent.setup();
    renderPanel();

    const buttons = await screen.findAllByRole("button", { name: "Ver detalhe financeiro" });
    await user.click(buttons[0]);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Valores da reserva")).toBeInTheDocument();
    expect(within(dialog).getAllByText(money(40000)).length).toBeGreaterThan(0);
    expect(within(dialog).queryByText("Valor do JOGA")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Percentual de referência")).not.toBeInTheDocument();
    expect(within(dialog).queryByText(money(8000))).not.toBeInTheDocument();
    expect(within(dialog).getAllByText(money(48000)).length).toBeGreaterThan(0);
    expect(within(dialog).getByText("Intenção registrada — sem emissão")).toBeInTheDocument();
    expect(within(dialog).getByText("Sem comprovante enquanto pendente")).toBeInTheDocument();
  });

  it("mostra erro de isolamento por organização sem exibir repasses", async () => {
    stubApi({ receivablesError: { status: 404, code: "organization_not_found" } });
    renderPanel();

    expect(
      (await screen.findAllByText("Organização não encontrada ou fora do seu acesso.")).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("req-auth-1").length).toBeGreaterThan(0);
    expect(
      screen.queryByText("simulated:release-2 (comprovante simulado)"),
    ).not.toBeInTheDocument();
  });

  it("busca o financeiro de outra organização ao trocar o escopo", async () => {
    const fetchMock = stubApi();
    const { rerender, queryClient } = renderPanel();
    await screen.findByRole("heading", { name: "Valor do espaço no mês" });

    const other = { ...organization, id: "org-2", name: "Arena Copacabana" };
    rerender(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={["/organizations/org-2?tab=financial"]}>
            <FinancialPanel organization={other} />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).includes("/organizations/org-2/financial/summary"),
        ),
      ).toBe(true),
    );
  });

  it("mantém os repasses e mostra um único aviso quando a consulta falha", async () => {
    stubApi({
      receivablesError: { status: 500, code: "boom" },
      receivablesErrorAfterFirst: true,
    });
    const user = userEvent.setup();
    renderPanel();

    expect(
      await screen.findByText("simulated:release-2 (comprovante simulado)"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Repassados" }));

    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    // A lista anterior continua na tela em vez de virar uma tela vazia.
    expect(screen.getByText("simulated:release-2 (comprovante simulado)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
    expect(screen.getAllByRole("navigation", { name: "Paginação" })).toHaveLength(3);
  });

  it("anuncia a atualização local sem apagar a lista durante o refetch", async () => {
    let blockNext = false;
    let release: (() => void) | undefined;
    stubApi({
      receivablesDelay: () => {
        if (!blockNext) return null;
        blockNext = false;
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    });
    const { queryClient } = renderPanel();

    expect(
      await screen.findByText("simulated:release-2 (comprovante simulado)"),
    ).toBeInTheDocument();

    blockNext = true;
    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = queryClient.refetchQueries({ queryKey: queryKeys.receivables("org-1") });
    });

    expect(await screen.findByText("Atualizando…")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Repasses ao fornecedor" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(screen.getByText("simulated:release-2 (comprovante simulado)")).toBeInTheDocument();

    await act(async () => {
      release?.();
      await pending;
    });
  });

  it("mostra o frescor da consulta de cada bloco, não o maior carimbo global", async () => {
    const at = (hour: number, minute: number) => new Date(2020, 0, 1, hour, minute).getTime();
    const now = new Date();
    const monthFrom = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).toISOString();
    const monthTo = new Date(
      now.getFullYear(),
      now.getMonth() + 1,
      0,
      23,
      59,
      59,
      999,
    ).toISOString();

    renderPanel(organization, "/organizations/org-1", (client) => {
      client.setQueryData(queryKeys.financialSummary("org-1"), summary, {
        updatedAt: at(9, 2),
      });
      client.setQueryData([...queryKeys.commission("org-1", monthFrom, monthTo), 1], commission, {
        updatedAt: at(9, 0),
      });
      client.setQueryData(
        [...queryKeys.receivables("org-1"), null, 50, 0],
        { receivables: [pendingReceivable, releasedReceivable], total: 2, limit: 50, offset: 0 },
        { updatedAt: at(9, 1) },
      );
      client.setQueryData(queryKeys.nextRelease("org-1"), pendingReceivable, {
        updatedAt: at(9, 1),
      });
      client.setQueryData(
        [...queryKeys.statement("org-1"), 50, 0],
        { entries: [statementEntry, releaseEntry], total: 2, limit: 50, offset: 0 },
        { updatedAt: at(9, 3) },
      );
      client.setQueryData(
        [...queryKeys.disputes("org-1"), null, 50, 0],
        { disputes: [dispute], total: 1, limit: 50, offset: 0 },
        { updatedAt: at(9, 4) },
      );
    });

    const sectionActions = (name: string) => {
      const heading = screen.getByRole("heading", { name });
      return heading
        .closest(".section-heading")
        ?.querySelector(".section-heading__actions") as HTMLElement;
    };

    // O cabeçalho cobre summary + comissão: vale o mais antigo (09:00), e não a
    // lista de contestações, que é a resposta mais recente da tela (09:04).
    const headerActions = sectionActions("Financeiro");
    expect(within(headerActions).getByText("Atualizado às 09:00")).toBeInTheDocument();
    expect(within(headerActions).queryByText("Atualizado às 09:04")).not.toBeInTheDocument();

    expect(
      within(sectionActions("Repasses ao fornecedor")).getByText("Atualizado às 09:01"),
    ).toBeInTheDocument();
    expect(
      within(sectionActions("Extrato do fornecedor")).getByText("Atualizado às 09:03"),
    ).toBeInTheDocument();
    expect(
      within(sectionActions("Contestações")).getByText("Atualizado às 09:04"),
    ).toBeInTheDocument();
  });

  it("exibe as datas do repasse no fuso informado pelo payload", async () => {
    const tokyo = "Asia/Tokyo";
    stubApi({
      receivables: [
        {
          ...pendingReceivable,
          timezone: tokyo,
          starts_at: "2026-12-17T01:30:00Z",
          ends_at: "2026-12-17T02:30:00Z",
          eligible_at: "2026-12-17T03:30:00Z",
        },
      ],
    });
    renderPanel();

    // 01:30Z é 10:30 do dia 17 em Tóquio; em UTC ou no fuso do navegador o
    // horário/data exibidos seriam outros.
    expect(await screen.findByText(/17 de dez\. de 2026.*10:30/)).toBeInTheDocument();
    expect(screen.getAllByText(/17\/12\/2026.*12:30/).length).toBeGreaterThan(0);
  });
});
