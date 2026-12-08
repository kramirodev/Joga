import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyThemePreference,
  getEffectiveTheme,
  getThemePreference,
  initTheme,
  subscribeTheme,
  THEME_STORAGE_KEY,
} from "./theme";

let systemPrefersDark = false;
let mediaListeners: Array<() => void> = [];

function stubMatchMedia() {
  mediaListeners = [];
  window.matchMedia = vi.fn().mockImplementation(
    (query: string) =>
      ({
        media: query,
        onchange: null,
        get matches() {
          return systemPrefersDark;
        },
        addEventListener: (_event: string, listener: () => void) => {
          mediaListeners.push(listener);
        },
        removeEventListener: (_event: string, listener: () => void) => {
          mediaListeners = mediaListeners.filter((item) => item !== listener);
        },
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  );
}

function reset() {
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  systemPrefersDark = false;
  stubMatchMedia();
  initTheme();
}

describe("tema — preferência persistida", () => {
  beforeEach(reset);

  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.removeAttribute("data-theme");
    window.localStorage.clear();
  });

  it("restaura a preferência salva antes do render", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");

    initTheme();

    expect(getThemePreference()).toBe("dark");
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
  });

  it("ignora valor inválido e usa o sistema", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "sepia");

    initTheme();

    expect(getThemePreference()).toBe("system");
    expect(document.documentElement).not.toHaveAttribute("data-theme");
  });

  it("aplica claro e escuro explícitos e persiste", () => {
    applyThemePreference("light");
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");

    applyThemePreference("dark");
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("em system remove o atributo e segue prefers-color-scheme", () => {
    systemPrefersDark = true;
    initTheme();
    const unsubscribe = subscribeTheme(() => undefined);

    applyThemePreference("system");
    expect(document.documentElement).not.toHaveAttribute("data-theme");
    expect(getEffectiveTheme()).toBe("dark");

    systemPrefersDark = false;
    for (const listener of mediaListeners) listener();
    expect(getEffectiveTheme()).toBe("light");
    unsubscribe();
  });

  it("alterna a partir do tema efetivo do sistema", () => {
    systemPrefersDark = true;
    initTheme();

    applyThemePreference(getEffectiveTheme() === "dark" ? "light" : "dark");

    expect(getThemePreference()).toBe("light");
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
  });
});
