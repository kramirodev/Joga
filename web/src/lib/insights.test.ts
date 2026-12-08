import { describe, expect, it } from "vitest";

import { ApiError } from "./api";
import {
  defaultInsightsPeriod,
  insightFilterKey,
  insightPeriodError,
  insightReasonLabel,
  insightSourceLabel,
  insightValueLabel,
  isInsightsUnavailable,
  normalizeInsightCards,
  readInsightFilters,
  writeInsightFilters,
} from "./insights";

describe("insights helpers", () => {
  it("formata cada unidade do contrato sem inventar número", () => {
    expect(insightValueLabel(12345, "count")).toBe("12.345");
    expect(insightValueLabel(12.34, "percent")).toBe("12,3%");
    expect(insightValueLabel(123456, "cents")).toMatch(/1\.234,56/);
    expect(insightValueLabel(42.5, "seconds")).toBe("42,5 s");
    expect(insightValueLabel(95, "seconds")).toBe("1 min 35 s");
    expect(insightValueLabel(3600, "seconds")).toBe("1 h");
    expect(insightValueLabel(null, "count")).toBe("—");
    expect(insightValueLabel(Number.NaN, "count")).toBe("—");
  });

  it("nomeia as duas fontes e traduz motivos conhecidos", () => {
    expect(insightSourceLabel("postgres")).toBe("PostgreSQL");
    expect(insightSourceLabel("posthog")).toBe("PostHog");
    expect(insightReasonLabel("instrumentation_pending")).toBe(
      "Instrumentação ainda não publicada.",
    );
    expect(insightReasonLabel("not_derivable")).toMatch(/derivada/);
    expect(insightReasonLabel("codigo_desconhecido")).toBeNull();
  });

  it("preserva período e filtros opcionais na URL, sem espaços sobrando", () => {
    const params = writeInsightFilters({
      from: "2026-11-01T00:00:00.000Z",
      to: "2026-12-01T00:00:00.000Z",
      sport: " futebol-5x5 ",
      city: " Recife ",
      mode: "casual",
    });
    expect(params.get("from")).toBe("2026-11-01T00:00:00.000Z");
    expect(params.get("sport")).toBe("futebol-5x5");
    expect(params.get("city")).toBe("Recife");
    expect(params.get("mode")).toBe("casual");

    const read = readInsightFilters(params);
    expect(read.sport).toBe("futebol-5x5");
    expect(read.city).toBe("Recife");
    expect(read.mode).toBe("casual");
    expect(insightFilterKey({ from: read.from, to: read.to, city: read.city })).toBe(
      insightFilterKey({ from: read.from, to: read.to, city: read.city }),
    );
  });

  it("calcula o período padrão e valida a ordem", () => {
    const period = defaultInsightsPeriod(new Date("2026-12-08T12:34:00Z"));
    expect(new Date(period.from).getTime()).toBeLessThan(new Date(period.to).getTime());
    expect(
      insightPeriodError({
        ...period,
        sport: "",
        city: "",
        mode: "",
        from: "2026-12-10T10:00:00Z",
        to: "2026-12-01T10:00:00Z",
      }),
    ).toBe("O fim do período deve ser depois do início.");
    expect(insightPeriodError({ ...period, sport: "", city: "", mode: "" })).toBeNull();
    expect(insightPeriodError({ ...period, sport: "", city: "", mode: "", from: "" })).toBe(
      "Informe o início e o fim do período.",
    );
  });

  it("normaliza cartões incompletos sem derrubar os demais", () => {
    const cards = normalizeInsightCards([
      {
        key: "gmv_cents",
        label: "",
        value: "123456" as unknown as number,
        unit: "",
        source: "",
        available: true,
        definition: "",
      },
      {
        key: "unique_players",
        label: "Jogadores",
        value: null,
        unit: "count",
        source: "postgres",
        available: false,
        definition: "Definição própria.",
        reason: "source_unavailable",
      },
    ]);

    expect(cards[0]).toMatchObject({
      label: "GMV",
      value: 123456,
      unit: "cents",
      source: "postgres",
      available: true,
      definition: expect.stringContaining("comissão"),
    });
    expect(cards[1]).toMatchObject({
      available: false,
      value: null,
      reason: "source_unavailable",
    });
  });

  it("reconhece 404 como endpoint indisponível", () => {
    expect(isInsightsUnavailable(new ApiError(404, "not_found"))).toBe(true);
    expect(isInsightsUnavailable(new ApiError(500, "request_failed"))).toBe(false);
    expect(isInsightsUnavailable(new Error("boom"))).toBe(false);
  });
});
