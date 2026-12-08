import type { FinanceEventFilters } from "../types";

import { formatMoney } from "./format";

/**
 * Tipos de evento aceitos por `finance_events` (migration fa1e2d3c4b5a).
 * A lista é fechada no banco; mantemos um rótulo em pt-BR para leitura.
 */
export const FINANCE_EVENT_TYPES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "payment.created", label: "Pagamento criado" },
  { value: "payment.approved", label: "Pagamento aprovado" },
  { value: "payment.failed", label: "Pagamento falhou" },
  { value: "payment.refunded", label: "Pagamento reembolsado" },
  { value: "chargeback.opened", label: "Chargeback aberto" },
  { value: "chargeback.decided", label: "Chargeback decidido" },
  { value: "ticket_lot.issued", label: "Lote de ingressos emitido" },
  { value: "ticket.consumed", label: "Ingresso utilizado" },
  { value: "pass.subscribed", label: "Passe assinado" },
  { value: "pass.renewed", label: "Passe renovado" },
  { value: "pass.canceled", label: "Passe cancelado" },
  { value: "pass.refunded", label: "Passe reembolsado" },
  { value: "claim.granted", label: "Benefício concedido" },
  { value: "xp.capped", label: "XP limitado" },
  { value: "venue.released", label: "Repasse liberado" },
  { value: "season.closed", label: "Temporada encerrada" },
];

const EVENT_TYPE_LABELS = new Map(FINANCE_EVENT_TYPES.map((item) => [item.value, item.label]));

export function financeEventLabel(value: string): string {
  return EVENT_TYPE_LABELS.get(value) ?? value;
}

/**
 * Natureza do valor quando o evento tem um significado financeiro inequívoco:
 * `payment.approved` é venda bruta (GMV) e `venue.released` é repasse ao
 * estabelecimento. Demais eventos mantêm o valor apenas como registro do
 * evento, sem rótulo de GMV/repasse — a comissão da plataforma é calculada no
 * servidor e não aparece neste extrato.
 */
export type FinanceValueKind = "gmv" | "transfer";

export function financeValueKind(eventType: string): FinanceValueKind | null {
  if (eventType === "payment.approved") return "gmv";
  if (eventType === "venue.released") return "transfer";
  return null;
}

export function financeValueKindLabel(kind: FinanceValueKind): string {
  return kind === "gmv" ? "GMV" : "Repasse";
}

const SOURCE_LABELS: Record<string, string> = {
  api: "API",
  webhook: "Webhook",
  worker: "Processamento assíncrono",
  admin: "Ação administrativa",
};

export function financeSourceLabel(value: string): string {
  return SOURCE_LABELS[value] ?? value;
}

/** Valores chegam em centavos; a exibição segue pt-BR e a moeda informada. */
export function financeAmountLabel(amountCents: number | null, currency: string): string {
  if (amountCents === null) return "—";
  if (currency === "BRL") return formatMoney(amountCents);
  try {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency,
    }).format(amountCents / 100);
  } catch {
    return `${currency} ${(amountCents / 100).toFixed(2)}`;
  }
}

/** Chave estável para o cache do React Query, ignorando filtros vazios. */
export function financeFilterKey(filters: FinanceEventFilters): string {
  return JSON.stringify(
    Object.entries(filters)
      .filter(([, value]) => value !== undefined && value !== null && value !== "")
      .sort(([left], [right]) => left.localeCompare(right)),
  );
}
