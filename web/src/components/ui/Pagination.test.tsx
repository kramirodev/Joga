import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Pagination } from "./Pagination";

describe("Pagination", () => {
  it("mostra o intervalo e navega por offset", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<Pagination total={120} limit={50} offset={50} onChange={onChange} />);

    expect(screen.getByText("Mostrando 51–100 de 120")).toBeInTheDocument();
    expect(screen.getByText("Página 2 de 3")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Anterior" }));
    expect(onChange).toHaveBeenCalledWith(0);

    await user.click(screen.getByRole("button", { name: "Próxima" }));
    expect(onChange).toHaveBeenCalledWith(100);
  });

  it("desabilita os botões nos limites", () => {
    const { rerender } = render(<Pagination total={10} limit={50} offset={0} onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Anterior" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Próxima" })).toBeDisabled();

    rerender(<Pagination total={0} limit={50} offset={0} onChange={vi.fn()} />);
    expect(screen.queryByRole("navigation", { name: "Paginação" })).not.toBeInTheDocument();
  });

  it("devolve o foco à lista e rola ao topo sem animação", async () => {
    const user = userEvent.setup();
    const listRef = createRef<HTMLDivElement>();
    render(
      <>
        <div ref={listRef} data-testid="lista" tabIndex={-1} />
        <Pagination total={120} limit={50} offset={0} onChange={vi.fn()} focusTargetRef={listRef} />
      </>,
    );

    const list = screen.getByTestId("lista");
    const scrollIntoView = vi.fn();
    list.scrollIntoView = scrollIntoView;

    await user.click(screen.getByRole("button", { name: "Próxima" }));

    expect(list).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "instant" });
    expect(screen.getByRole("status")).toHaveTextContent("Página 1 de 3");
  });
});
