import { describe, expect, it } from "vitest";

import { ApiError } from "./api";
import {
  formatTrustDelta,
  formatTrustMultiplier,
  formatTrustScore,
  isVenueTrustNotFound,
  trustEventLabel,
  trustStatusDescription,
  trustStatusLabel,
  trustStatusTone,
} from "./venue-trust";
import type { AdminVenueTrustEvent } from "../types";

const event: AdminVenueTrustEvent = {
  id: "event-1",
  event_type: "venue_decline",
  label: "",
  base_delta: -4,
  multiplier: 1,
  effective_delta: -4,
  booking_id: "booking-1",
  ref: "booking:booking-1:venue_decline",
  occurred_at: "2026-12-01T15:00:00Z",
  created_at: "2026-12-01T15:00:01Z",
  reversed_at: null,
  source: "booking",
};

describe("venue trust helpers", () => {
  it("formata score, deltas e multiplicador sem inventar valor", () => {
    expect(formatTrustScore(64.55)).toBe("64,6");
    expect(formatTrustScore(120)).toBe("100");
    expect(formatTrustScore(-5)).toBe("0");
    expect(formatTrustScore(Number.NaN)).toBe("—");
    expect(formatTrustDelta(-8)).toBe("-8");
    expect(formatTrustDelta(0)).toBe("0");
    expect(formatTrustDelta(0.75)).toBe("+0,75");
    expect(formatTrustDelta(1)).toBe("+1");
    expect(formatTrustMultiplier(1)).toBe("1×");
    expect(formatTrustMultiplier(1.25)).toBe("1,25×");
  });

  it("nomeia os status do contrato", () => {
    expect(trustStatusLabel("active")).toBe("Amostra qualificada");
    expect(trustStatusLabel("insufficient_sample")).toBe("Amostra insuficiente");
    expect(trustStatusTone("active")).toBe("success");
    expect(trustStatusTone("insufficient_sample")).toBe("warning");
    expect(trustStatusDescription("insufficient_sample")).toMatch(/amostra ainda é pequena/);
  });

  it("usa o rótulo do servidor e cai para o catálogo local", () => {
    expect(trustEventLabel(event)).toBe("Recusa da quadra");
    expect(trustEventLabel({ ...event, label: "Rótulo do servidor" })).toBe("Rótulo do servidor");
    expect(trustEventLabel({ ...event, event_type: "desconhecido", label: "" })).toBe(
      "Evento de confiabilidade",
    );
  });

  it("reconhece somente o 404 específico do contrato", () => {
    expect(isVenueTrustNotFound(new ApiError(404, "venue_space_not_found"))).toBe(true);
    expect(isVenueTrustNotFound(new ApiError(404, "not_found"))).toBe(false);
    expect(isVenueTrustNotFound(new ApiError(500, "venue_space_not_found"))).toBe(false);
    expect(isVenueTrustNotFound(new Error("boom"))).toBe(false);
  });
});
