import { describe, expect, it } from "vitest";

import {
  EMPTY_EVENT_FILTERS,
  EVENT_SOURCE_OPTIONS,
  EVENT_TYPES_BY_SOURCE,
  eventEntityIdError,
  eventErrorMessage,
  eventFilterKey,
  eventPeriodError,
  eventSourceLabel,
  eventTypeGroups,
  eventTypeLabel,
  propertyKeyLabel,
  propertyValueLabel,
  readEventFilters,
  toEventApiFilters,
  writeEventFilters,
} from "./events";
import { ApiError } from "./api";

describe("catálogo da central de eventos", () => {
  it("rotula fontes e tipos em português", () => {
    expect(eventSourceLabel("booking")).toBe("Reservas");
    expect(eventSourceLabel("closed_lobby")).toBe("Lobby fechado");
    expect(eventTypeLabel("match.finalized")).toBe("Partida finalizada");
    expect(eventTypeLabel("booking.cancelled")).toBe("Reserva cancelada");
    expect(eventTypeLabel("queue.entry_cancelled")).toBe("Entrada na fila cancelada");
  });

  it("não despeja códigos desconhecidos como se fossem rótulos", () => {
    expect(eventSourceLabel("unknown")).toBe("Fonte não identificada");
    expect(eventTypeLabel("unknown.event")).toBe("Tipo não identificado");
  });

  it("filtra os tipos pela fonte escolhida", () => {
    const booking = eventTypeGroups("booking");
    expect(booking).toHaveLength(1);
    expect(booking[0]?.label).toBe("Reservas");
    expect(booking[0]?.options.some((option) => option.value === "booking.confirmed")).toBe(true);
    expect(booking[0]?.options.some((option) => option.value === "match.finalized")).toBe(false);

    const all = eventTypeGroups("");
    expect(all).toHaveLength(EVENT_SOURCE_OPTIONS.length);
    expect(all[0]?.source).toBe("match");
    expect(all.at(-1)?.source).toBe("review");

    // `participant.confirmed` aparece nas duas fontes no contrato; a lista sem
    // fonte não repete o mesmo valor.
    const values = all.flatMap((group) => group.options.map((option) => option.value));
    expect(new Set(values).size).toBe(values.length);
    expect(Object.keys(EVENT_TYPES_BY_SOURCE)).toHaveLength(EVENT_SOURCE_OPTIONS.length);
  });
});

describe("filtros da central de eventos", () => {
  it("grava somente os filtros preenchidos na URL e lê de volta", () => {
    const params = writeEventFilters({
      source: "booking",
      type: "booking.cancelled",
      from: "2026-11-01T10:00:00.000Z",
      to: "",
      entityId: " b1234567-aaaa-bbbb-cccc-1234567890ab ",
    });
    expect(params.toString()).toContain("source=booking");
    expect(params.toString()).toContain("type=booking.cancelled");
    expect(params.toString()).not.toContain("to=");
    expect(params.get("entity_id")).toBe("b1234567-aaaa-bbbb-cccc-1234567890ab");

    const read = readEventFilters(params);
    expect(read.source).toBe("booking");
    expect(read.type).toBe("booking.cancelled");
    expect(read.to).toBe("");
    expect(read.entityId).toBe("b1234567-aaaa-bbbb-cccc-1234567890ab");
  });

  it("descarta um tipo que não pertence à fonte informada", () => {
    const read = readEventFilters(
      new URLSearchParams({ source: "booking", type: "match.finalized" }),
    );
    expect(read.source).toBe("booking");
    expect(read.type).toBe("");
  });

  it("converte para o contrato da API e gera chave estável", () => {
    const filters = toEventApiFilters({
      ...EMPTY_EVENT_FILTERS,
      source: " booking ",
      entityId: " b1234567-aaaa-bbbb-cccc-1234567890ab ",
    });
    expect(filters).toEqual({
      source: "booking",
      type: undefined,
      from: undefined,
      to: undefined,
      entityId: "b1234567-aaaa-bbbb-cccc-1234567890ab",
    });
    expect(eventFilterKey(filters)).toBe(
      eventFilterKey({ ...filters, source: "booking", entityId: filters.entityId }),
    );
  });

  it("valida período e UUID antes do envio", () => {
    expect(
      eventPeriodError({
        ...EMPTY_EVENT_FILTERS,
        from: "2026-12-10T10:00:00.000Z",
        to: "2026-12-01T10:00:00.000Z",
      }),
    ).toBe("O fim do período deve ser depois do início.");
    expect(
      eventPeriodError({
        ...EMPTY_EVENT_FILTERS,
        from: "2026-12-01T10:00:00.000Z",
        to: "2026-12-10T10:00:00.000Z",
      }),
    ).toBeNull();
    expect(eventEntityIdError("")).toBeNull();
    expect(eventEntityIdError("abc")).toBe("Informe um identificador válido (UUID).");
    expect(eventEntityIdError("b1234567-aaaa-bbbb-cccc-1234567890ab")).toBeNull();
  });
});

describe("detalhes do evento", () => {
  it("traduz chaves e valores conhecidos sem despejar JSON", () => {
    expect(propertyKeyLabel("from_status")).toBe("Situação anterior");
    expect(propertyKeyLabel("unknown_key")).toBe("Unknown key");
    expect(propertyValueLabel("confirmed")).toBe("Confirmada");
    expect(propertyValueLabel("player_request")).toBe("Player request");
    expect(propertyValueLabel(true)).toBe("Sim");
    expect(propertyValueLabel(null)).toBe("—");
  });

  it("explica os erros do contrato", () => {
    expect(eventErrorMessage(new ApiError(400, "invalid_type"))).toBe(
      "O tipo escolhido não pertence à fonte selecionada.",
    );
    expect(eventErrorMessage(new ApiError(403, "forbidden"))).toBe(
      "Sua conta não tem permissão de administração da plataforma.",
    );
  });
});
