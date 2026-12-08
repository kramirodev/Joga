export type ThemePreference = "system" | "light" | "dark";
export type EffectiveTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "joga.web.theme";

const THEME_VALUES: ThemePreference[] = ["system", "light", "dark"];

let preference: ThemePreference = "system";
let mediaQuery: MediaQueryList | null = null;
const listeners = new Set<() => void>();

function isThemePreference(value: string | null): value is ThemePreference {
  return value !== null && THEME_VALUES.includes(value as ThemePreference);
}

function readStoredPreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

function systemMedia(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  if (!mediaQuery) mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  return mediaQuery;
}

function notify() {
  for (const listener of listeners) listener();
}

/** Aplica a preferência atual no <html>, sem reescrever o estado. */
export function syncDocumentTheme() {
  const root = document.documentElement;
  if (preference === "system") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", preference);
  }
}

/**
 * Lê a preferência persistida e aplica antes do primeiro render.
 * Chamada em `main.tsx`, sem script inline (a CSP é `self`).
 */
export function initTheme() {
  preference = readStoredPreference();
  mediaQuery = null;
  syncDocumentTheme();
}

export function getThemePreference(): ThemePreference {
  return preference;
}

export function getEffectiveTheme(): EffectiveTheme {
  if (preference !== "system") return preference;
  const media = systemMedia();
  return media?.matches ? "dark" : "light";
}

export function applyThemePreference(next: ThemePreference) {
  preference = next;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Armazenamento indisponível: a preferência vale apenas nesta sessão.
  }
  syncDocumentTheme();
  notify();
}

/** Alterna entre claro e escuro explícitos, partindo do tema efetivo atual. */
export function toggleThemePreference() {
  applyThemePreference(getEffectiveTheme() === "dark" ? "light" : "dark");
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  const media = systemMedia();
  media?.addEventListener("change", listener);
  return () => {
    listeners.delete(listener);
    media?.removeEventListener("change", listener);
  };
}
