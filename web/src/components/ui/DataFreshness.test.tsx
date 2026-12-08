import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DataFreshness } from "./DataFreshness";

const nineOhFive = new Date(2026, 11, 8, 9, 5).getTime();

describe("DataFreshness", () => {
  it("mostra o horário local da última resposta bem-sucedida", () => {
    render(<DataFreshness updatedAt={nineOhFive} fetching={false} />);

    expect(screen.getByText("Atualizado às 09:05")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("anuncia a atualização em andamento sem perder o último horário", () => {
    render(<DataFreshness updatedAt={nineOhFive} fetching />);

    expect(screen.getByText("Atualizado às 09:05")).toBeInTheDocument();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Atualizando…");
    expect(status).toHaveAttribute("aria-live", "polite");
  });

  it("não inventa horário antes da primeira resposta", () => {
    const { container, rerender } = render(<DataFreshness updatedAt={0} fetching={false} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<DataFreshness updatedAt={0} fetching />);
    expect(screen.getByRole("status")).toHaveTextContent("Atualizando…");
    expect(screen.queryByText(/Atualizado às/)).not.toBeInTheDocument();
  });
});
