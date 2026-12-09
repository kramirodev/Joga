import { ApiError } from "./api";
import type { AdminVenueTrustEvent } from "../types";

/** Página padrão do histórico; o contrato aceita de 1 a 100. */
export const VENUE_TRUST_PAGE_SIZE = 20;

const EVENT_LABELS: Record<string, string> = {
  venue_cancel_after_confirmation: "Cancelamento pela quadra após confirmação",
  venue_decline: "Recusa da quadra",
  availability_failure: "Falha de disponibilidade sobre reserva",
  t2_sla_breach: "Resposta T2 fora do SLA",
  booking_completed_clean: "Conclusão sem incidente",
  contest_upheld: "Contestação procedente",
};

const EVENT_LABEL_FALLBACK = "Evento de confiabilidade";

/**
 * Rótulo interno do evento. O backend já envia `label`; o mapa local cobre
 * respostas antigas/parciais sem exibir o código cru na tela.
 */
export function trustEventLabel(event: AdminVenueTrustEvent | null | undefined): string {
  if (!event) return EVENT_LABEL_FALLBACK;
  if (typeof event.label === "string" && event.label.trim()) return event.label;
  return EVENT_LABELS[event.event_type] ?? EVENT_LABEL_FALLBACK;
}

export function trustStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "active":
      return "Amostra qualificada";
    case "insufficient_sample":
      return "Amostra insuficiente";
    default:
      return "Status não informado";
  }
}

export function trustStatusTone(status: string | null | undefined): string {
  switch (status) {
    case "active":
      return "success";
    case "insufficient_sample":
      return "warning";
    default:
      return "muted";
  }
}

/** Explica o status sem transformar amostra pequena em julgamento definitivo. */
export function trustStatusDescription(status: string | null | undefined): string {
  if (status === "insufficient_sample") {
    return "Status: amostra insuficiente. A amostra ainda é pequena; use o score como referência interna, não como conclusão sobre a quadra.";
  }
  return "Score calculado com os eventos qualificados da janela do índice.";
}

/** Score interno sempre limitado a 0–100 e com no máximo uma casa decimal. */
export function formatTrustScore(score: number | null | undefined): string {
  if (score === null || score === undefined || !Number.isFinite(score)) return "—";
  const clamped = Math.min(100, Math.max(0, score));
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(clamped);
}

/** Delta com sinal explícito; zero continua "0", nunca vira valor inventado. */
export function formatTrustDelta(delta: number | null | undefined): string {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return "—";
  const formatted = new Intl.NumberFormat("pt-BR", {
    maximumFractionDigits: 2,
  }).format(delta);
  return delta > 0 ? `+${formatted}` : formatted;
}

export function formatTrustMultiplier(multiplier: number | null | undefined): string {
  if (multiplier === null || multiplier === undefined || !Number.isFinite(multiplier)) {
    return "—";
  }
  return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(multiplier)}×`;
}

/** 404 específico do contrato; outros 404 seguem o tratamento genérico. */
export function isVenueTrustNotFound(error: unknown): boolean {
  return (
    error instanceof ApiError && error.status === 404 && error.code === "venue_space_not_found"
  );
}
