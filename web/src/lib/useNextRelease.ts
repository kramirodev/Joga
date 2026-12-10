import { useQuery } from "@tanstack/react-query";

import type { Receivable } from "../types";
import { api } from "./api";
import { formatDate } from "./format";
import { queryKeys } from "./query";

/**
 * Próximo repasse pendente da organização.
 *
 * A API de repasses devolve `eligible_at` (a data de liberação) e ordena por
 * `eligible_at` decrescente. Por isso o repasse mais próximo é o último item
 * da lista: a primeira consulta lê apenas o total e a segunda busca essa
 * posição. Nenhuma data é inventada — o valor exibido vem do servidor.
 */
export function useNextRelease(organizationId: string) {
  return useQuery({
    queryKey: queryKeys.nextRelease(organizationId),
    queryFn: async (): Promise<Receivable | null> => {
      const first = await api.listReceivables(organizationId, {
        status: "PENDING",
        limit: 1,
        offset: 0,
      });
      if (first.total === 0) return null;
      if (first.total === 1) return first.receivables[0] ?? null;
      const oldest = await api.listReceivables(organizationId, {
        status: "PENDING",
        limit: 1,
        offset: first.total - 1,
      });
      return oldest.receivables[0] ?? null;
    },
  });
}

/** Texto curto da data de liberação, no fuso do estabelecimento quando houver. */
export function nextReleaseDateLabel(release: Receivable, now = Date.now()): string {
  const eligibleAt = new Date(release.eligible_at).getTime();
  if (Number.isNaN(eligibleAt)) return "Data do próximo repasse indisponível";
  const when = formatDate(release.eligible_at, release.timezone);
  return eligibleAt <= now ? `Elegível desde ${when}` : `Próximo em ${when}`;
}

/**
 * Texto do agendamento para o KPI/resumo.
 *
 * `pendingCents` vem do resumo do servidor: se há saldo pendente mas a lista
 * não devolveu um repasse, o painel diz que a data está indisponível em vez de
 * afirmar que não há repasse agendado.
 */
export function nextReleaseLabel(
  release: Receivable | null | undefined,
  pendingCents: number,
  state: "loading" | "error" | "ready",
  now = Date.now(),
): string {
  if (state === "error") return "Data do próximo repasse indisponível";
  if (state === "loading") return "Consultando a data do próximo repasse";
  if (release) return nextReleaseDateLabel(release, now);
  return pendingCents > 0 ? "Data do próximo repasse indisponível" : "Sem repasse agendado";
}
