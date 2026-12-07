import { isThemeId, themeById, type ThemeId } from '../ui/themes.ts';

/** O backend guarda um `theme_id`: claro/escuro viram tema do app. */
export function appThemeIdFor(stored: string | null | undefined): 'claro' | 'escuro' | null {
  if (stored === 'claro' || stored === 'escuro') {
    return stored;
  }
  if (stored && isThemeId(stored)) {
    return themeById(stored).dark ? 'escuro' : 'claro';
  }
  return null;
}

/** Ids decorativos do backend legado viram arte do card, nunca tema do app. */
export function cardThemeIdFor(stored: string | null | undefined): ThemeId | null {
  if (!stored || !isThemeId(stored)) {
    return null;
  }
  return stored === 'claro' || stored === 'escuro' ? null : stored;
}
