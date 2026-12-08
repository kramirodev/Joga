import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "../../components/ui/Toast";
import type { Member, Organization } from "../../types";
import { MembersPanel } from "./MembersPanel";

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

const owner: Member = {
  user_id: "user-owner",
  display_name: "Ana Souza",
  role: "OWNER",
  created_at: "2026-11-01T12:00:00Z",
};

const operator: Member = {
  user_id: "user-operator",
  display_name: "Bruno Lima",
  role: "OPERATOR",
  created_at: "2026-11-02T12:00:00Z",
};

function stubApi() {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    return new Response(JSON.stringify({ detail: { code: "not_found" } }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPanel(members: Member[] = [owner, operator]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter>
          <MembersPanel
            organization={organization}
            members={members}
            currentUserId={owner.user_id}
            loading={false}
            error={null}
            onRetry={() => {}}
          />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MembersPanel — papéis e foco", () => {
  it("descreve cada papel pelo efeito na organização, não pela permissão técnica", () => {
    renderPanel();

    expect(screen.getByText(/Controla a organização, os membros/)).toBeInTheDocument();
    expect(screen.getByText(/Opera reservas e quadras, sem alterar papéis/)).toBeInTheDocument();
    expect(screen.queryByText(/organization\./)).not.toBeInTheDocument();
  });

  it("abre a confirmação com o foco na ação segura de cancelar", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole("button", { name: "Remover" }));

    const dialog = await screen.findByRole("dialog");
    expect(await screen.findByRole("button", { name: "Cancelar" })).toHaveFocus();
    expect(dialog).toBeInTheDocument();
  });

  it("devolve o foco para a região de membros depois de remover", async () => {
    const fetchMock = stubApi();
    const user = userEvent.setup();
    renderPanel([operator]);

    await user.click(screen.getByRole("button", { name: "Remover" }));
    await user.click(await screen.findByRole("button", { name: "Remover membro" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/organizations/org-1/members/user-operator"),
        expect.objectContaining({ method: "DELETE" }),
      ),
    );
    const region = screen.getByRole("region", { name: "Membros e permissões" });
    // O diálogo sai antes do foco voltar: a limpeza do Modal não pode roubar
    // o foco de volta para o botão que abriu a confirmação.
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(region).toHaveFocus());
  });
});
