import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ToastProvider } from "../components/ui/Toast";
import { initTheme, THEME_STORAGE_KEY } from "../lib/theme";
import { SettingsPage } from "./SettingsPage";

function resetTheme() {
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  initTheme();
}

function renderSettings() {
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={["/settings"]}>
        <SettingsPage />
      </MemoryRouter>
    </ToastProvider>,
  );
}

describe("SettingsPage — aparência", () => {
  beforeEach(resetTheme);

  afterEach(() => {
    document.documentElement.removeAttribute("data-theme");
    window.localStorage.clear();
  });

  it("aplica e persiste claro e escuro", async () => {
    const user = userEvent.setup();
    renderSettings();

    expect(screen.getByRole("radio", { name: /Sistema/ })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: /Escuro/ }));
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    await user.click(screen.getByRole("radio", { name: /Claro/ }));
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
  });

  it("volta ao sistema e remove o atributo do html", async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    initTheme();
    const user = userEvent.setup();
    renderSettings();

    expect(screen.getByRole("radio", { name: /Escuro/ })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: /Sistema/ }));

    expect(document.documentElement).not.toHaveAttribute("data-theme");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("system");
  });

  it("abre o fluxo existente de alteração de senha", async () => {
    const user = userEvent.setup();
    renderSettings();

    await user.click(screen.getByRole("button", { name: "Alterar senha" }));

    expect(screen.getByRole("dialog", { name: "Alterar senha" })).toBeInTheDocument();
    expect(screen.getByLabelText("Senha atual")).toBeInTheDocument();
  });
});
