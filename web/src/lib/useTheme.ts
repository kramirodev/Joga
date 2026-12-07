import { useSyncExternalStore } from "react";

import {
  getEffectiveTheme,
  getThemePreference,
  subscribeTheme,
  type EffectiveTheme,
  type ThemePreference,
} from "./theme";

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribeTheme, getThemePreference, getThemePreference);
}

export function useEffectiveTheme(): EffectiveTheme {
  return useSyncExternalStore(subscribeTheme, getEffectiveTheme, getEffectiveTheme);
}
