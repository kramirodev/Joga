import { describe, expect, it } from "vitest";

import { ApiError } from "./api";
import { latestUpdateAt, oldestUpdateAt, queryClient } from "./query";

function retryDecision(failureCount: number, error: Error): boolean {
  const retry = queryClient.getDefaultOptions().queries?.retry;
  if (typeof retry !== "function") {
    throw new Error("A política de retry deveria ser uma função.");
  }
  return retry(failureCount, error);
}

describe("política de retry do React Query", () => {
  it("não repete 401 nem 403", () => {
    expect(retryDecision(0, new ApiError(401, "invalid_token"))).toBe(false);
    expect(retryDecision(0, new ApiError(403, "platform_admin_required"))).toBe(false);
  });

  it("repete um erro transitório apenas uma vez", () => {
    expect(retryDecision(0, new ApiError(503, "request_failed"))).toBe(true);
    expect(retryDecision(1, new ApiError(503, "request_failed"))).toBe(false);
  });
});

describe("frescor agregado", () => {
  it("usa a resposta bem-sucedida mais recente", () => {
    expect(latestUpdateAt(0, 100, 250, 120)).toBe(250);
  });

  it("devolve 0 quando nenhuma consulta concluiu", () => {
    expect(latestUpdateAt()).toBe(0);
    expect(latestUpdateAt(0, 0)).toBe(0);
  });
});

describe("frescor de um bloco com várias consultas", () => {
  it("usa o carimbo mais antigo das consultas visíveis", () => {
    expect(oldestUpdateAt(100, 250, 120)).toBe(100);
    expect(oldestUpdateAt(250, 100, 120)).toBe(100);
  });

  it("não inventa horário enquanto alguma consulta não respondeu", () => {
    expect(oldestUpdateAt()).toBe(0);
    expect(oldestUpdateAt(0, 250)).toBe(0);
    expect(oldestUpdateAt(250, 0)).toBe(0);
  });
});
