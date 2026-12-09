import { describe, expect, it } from "vitest";

import { ApiError } from "./api";
import type { InsightsFamilyDetail, InsightsFamilySummary } from "../types";
import {
  INSIGHTS_FAMILY_KEYS,
  defaultInsightsPeriod,
  insightBreakdownBucketLabel,
  insightFamilyReasonLabel,
  insightFamilySupportsOrganization,
  insightFilterKey,
  insightPeriodError,
  insightReasonLabel,
  insightSourceLabel,
  insightValueLabel,
  isInsightsUnavailable,
  normalizeFamilySummaries,
  normalizeInsightCards,
  normalizeInsightsFamily,
  readInsightFilters,
  readInsightsFamilySelection,
  toInsightsFamilyApiFilters,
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

  it("normaliza o índice com as seis famílias na ordem do catálogo", () => {
    const summaries: InsightsFamilySummary[] = INSIGHTS_FAMILY_KEYS.map((family, index) => ({
      family,
      label: `Família ${index}`,
      available: true,
      reason: null,
      source: "postgres",
      definition: `Definição ${index}.`,
      metrics_total: 3,
      metrics_available: 2,
    })).reverse();

    const normalized = normalizeFamilySummaries(summaries);
    expect(normalized).toHaveLength(6);
    expect(normalized.map((summary) => summary.family)).toEqual(INSIGHTS_FAMILY_KEYS);
    expect(normalized[0]).toMatchObject({
      family: "liquidity",
      label: "Família 0",
      metrics_total: 3,
      metrics_available: 2,
    });
    expect(normalizeFamilySummaries(null)).toEqual([]);
  });

  it("traduz os quatro motivos de indisponibilidade sem vazar código desconhecido", () => {
    expect(insightFamilyReasonLabel("definition_pending")).toMatch(/definição/);
    expect(insightFamilyReasonLabel("source_not_available")).toMatch(/fonte/);
    expect(insightFamilyReasonLabel("instrumentation_pending")).toMatch(/Instrumentação/);
    expect(insightFamilyReasonLabel("filter_not_supported")).toMatch(/organização/);
    expect(insightFamilyReasonLabel("codigo_desconhecido")).toBe(
      "Indicador indisponível nesta consulta.",
    );
    expect(insightFamilyReasonLabel(null)).toBeNull();
  });

  it("aceita organização apenas nas famílias suportadas, inclusive na URL", () => {
    expect(insightFamilySupportsOrganization("reservations_finance")).toBe(true);
    expect(insightFamilySupportsOrganization("venues_b2b")).toBe(true);
    expect(insightFamilySupportsOrganization("liquidity")).toBe(false);

    const base = {
      from: "2026-11-08T00:00:00.000Z",
      to: "2026-12-08T00:00:00.000Z",
      sport: "",
      city: "",
      mode: "",
    };
    const unsupported = writeInsightFilters(base, {
      family: "liquidity",
      organizationId: "org-1",
    });
    expect(unsupported.get("family")).toBe("liquidity");
    expect(unsupported.has("organization_id")).toBe(false);
    expect(readInsightsFamilySelection(unsupported)).toEqual({
      family: "liquidity",
      organizationId: "",
    });

    const supported = writeInsightFilters(base, {
      family: "venues_b2b",
      organizationId: " org-1 ",
    });
    expect(supported.get("organization_id")).toBe("org-1");
    expect(readInsightsFamilySelection(supported)).toEqual({
      family: "venues_b2b",
      organizationId: "org-1",
    });

    expect(
      toInsightsFamilyApiFilters("liquidity", { ...base, organizationId: "org-1" }).organizationId,
    ).toBeUndefined();
    expect(
      toInsightsFamilyApiFilters("reservations_finance", { ...base, organizationId: "org-1" })
        .organizationId,
    ).toBe("org-1");
  });

  it("nunca transforma métrica indisponível em zero, mas preserva zero real", () => {
    const detail: InsightsFamilyDetail = {
      family: "quality",
      label: "Qualidade",
      available: false,
      reason: "source_not_available",
      source: "postgres",
      definition: "Definição da família.",
      period: { from: "2026-11-08T00:00:00Z", to: "2026-12-08T00:00:00Z" },
      generated_at: "2026-12-08T12:00:00Z",
      filters: { organization_id: null },
      metrics: [
        {
          key: "no_show_rate",
          label: "No-show",
          value: 0,
          unit: "percent",
          source: "postgres",
          available: false,
          definition: "Definição.",
          reason: "source_not_available",
        },
        {
          key: "disputed_matches",
          label: "Partidas disputadas",
          value: 0,
          unit: "count",
          source: "postgres",
          available: true,
          definition: "Definição.",
          reason: null,
        },
      ],
      breakdown: { dimension: "day", rows: [], total: 0, limit: 20, offset: 0 },
    };

    const normalized = normalizeInsightsFamily(detail, {
      family: "quality",
      from: "2026-11-08T00:00:00Z",
      to: "2026-12-08T00:00:00Z",
    });
    expect(normalized?.metrics[0]).toMatchObject({ available: false, value: null });
    expect(normalized?.metrics[1]).toMatchObject({ available: true, value: 0 });
  });

  it("formata buckets de dia sem deslocar o fuso do navegador", () => {
    expect(insightBreakdownBucketLabel("day", "2026-12-01", null)).toBe("01/12/2026");
    expect(insightBreakdownBucketLabel("organization", "org-1", "Quadra Centro")).toBe(
      "Quadra Centro",
    );
    expect(insightBreakdownBucketLabel("notification_kind", "lobby_invite", null)).toBe(
      "lobby_invite",
    );
  });
});
