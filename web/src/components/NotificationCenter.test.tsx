import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { UserNotification, UserNotificationListResponse } from "../types";
import { NotificationCenter } from "./NotificationCenter";

function notification(overrides: Partial<UserNotification>): UserNotification {
  return {
    id: "notification-1",
    kind: "booking_requested",
    title: "Nova solicitação",
    body: "Uma quadra foi solicitada.",
    data: {},
    created_at: "2026-12-07T12:00:00Z",
    read_at: null,
    ...overrides,
  };
}

const bookingWithOrg = notification({
  id: "notification-org",
  kind: "booking_requested",
  title: "Solicitação na Arena Tijuca",
  data: { organization_id: "org-1" },
});

const bookingLegacy = notification({
  id: "notification-legacy",
  kind: "booking_cancelled",
  title: "Reserva de sábado cancelada",
  data: {},
});

const moderationReport = notification({
  id: "notification-report",
  kind: "moderation_report",
  title: "Nova denúncia",
  data: { report_id: "report-9" },
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubApi(items: UserNotification[] = [bookingWithOrg]) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://joga.local");
    if (url.pathname === "/api/v1/me/notifications/unread-count") {
      return jsonResponse({ unread_count: items.filter((item) => !item.read_at).length });
    }
    if (url.pathname === "/api/v1/me/notifications/read-all" && init?.method === "POST") {
      return jsonResponse({ marked: items.length, unread_count: 0 });
    }
    if (url.pathname.endsWith("/read") && init?.method === "POST") {
      const id = url.pathname.split("/").at(-2);
      return jsonResponse({
        ...(items.find((item) => item.id === id) ?? items[0]),
        read_at: "now",
      });
    }
    if (url.pathname === "/api/v1/me/notifications") {
      const unreadOnly = url.searchParams.get("unread_only") === "true";
      const notifications = unreadOnly ? items.filter((item) => !item.read_at) : items;
      const response: UserNotificationListResponse = {
        notifications,
        unread_count: items.filter((item) => !item.read_at).length,
        limit: 30,
        offset: 0,
      };
      return jsonResponse(response);
    }
    return jsonResponse({ detail: { code: "not_found" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderCenter() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/"]}>
        <NotificationCenter />
        <Routes>
          <Route path="/" element={<div>Lista de organizações</div>} />
          <Route path="/organizations/:organizationId" element={<div>Painel da organização</div>} />
          <Route path="/moderation" element={<div>Área de moderação</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

describe("NotificationCenter — central do usuário", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("mostra a contagem de não lidas e abre o drawer com os kinds", async () => {
    stubApi([bookingWithOrg, bookingLegacy, moderationReport]);
    const user = userEvent.setup();
    renderCenter();

    const bell = await screen.findByRole("button", { name: "Notificações, 3 não lidas" });
    expect(within(bell).getByText("3")).toBeInTheDocument();

    await user.click(bell);
    expect(await screen.findByRole("dialog", { name: "Notificações" })).toBeInTheDocument();
    expect(await screen.findByText("Nova solicitação de reserva")).toBeInTheDocument();
    expect(screen.getByText("Reserva cancelada")).toBeInTheDocument();
    expect(screen.getByText("Denúncia")).toBeInTheDocument();
  });

  it("abre a organização da reserva e marca a notificação como lida", async () => {
    const fetchMock = stubApi([bookingWithOrg]);
    const user = userEvent.setup();
    renderCenter();

    await user.click(screen.getByRole("button", { name: /Notificações/ }));
    await user.click(await screen.findByRole("button", { name: /Solicitação na Arena Tijuca/ }));

    expect(await screen.findByText("Painel da organização")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).includes("/me/notifications/notification-org/read") &&
            (init as RequestInit | undefined)?.method === "POST",
        ),
      ).toBe(true),
    );
  });

  it("cai na lista de organizações quando o backend antigo não traz organization_id", async () => {
    stubApi([bookingLegacy]);
    const user = userEvent.setup();
    renderCenter();

    await user.click(screen.getByRole("button", { name: /Notificações/ }));
    await user.click(await screen.findByRole("button", { name: /Reserva cancelada/ }));

    expect(await screen.findByText("Lista de organizações")).toBeInTheDocument();
  });

  it("mantém o deep link de moderação", async () => {
    stubApi([moderationReport]);
    const user = userEvent.setup();
    renderCenter();

    await user.click(screen.getByRole("button", { name: /Notificações/ }));
    await user.click(await screen.findByRole("button", { name: /Nova denúncia/ }));

    expect(await screen.findByText("Área de moderação")).toBeInTheDocument();
  });

  it("filtra não lidas e marca todas como lidas pelos endpoints do usuário", async () => {
    const fetchMock = stubApi([bookingWithOrg, moderationReport]);
    const user = userEvent.setup();
    renderCenter();

    await user.click(screen.getByRole("button", { name: /Notificações/ }));
    await user.click(await screen.findByRole("button", { name: /Não lidas/ }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).includes("/me/notifications?unread_only=true"),
        ),
      ).toBe(true),
    );

    await user.click(screen.getByRole("button", { name: "Marcar todas como lidas" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).includes("/me/notifications/read-all") &&
            (init as RequestInit | undefined)?.method === "POST",
        ),
      ).toBe(true),
    );
  });
});
