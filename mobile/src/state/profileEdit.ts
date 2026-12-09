/**
 * Regras puras da edição do perfil (Q-26).
 *
 * O card compartilhável é somente leitura; só a variante `own` do perfil
 * próprio pode abrir a edição. O seletor de card usa o tema atual quando ele
 * ainda existe no catálogo e cai em "sem arte" quando o id ficou obsoleto.
 */

export type ProfileCardSurface = 'own' | 'shared';

export function canEditProfileCard(surface: ProfileCardSurface): boolean {
  return surface === 'own';
}

export type CardThemeChoice = { id: string };

/**
 * Tema selecionado no picker: o atual, se ainda estiver no catálogo; senão o
 * fallback (hoje, `SOLID_CARD_THEME_ID`). Evita uma lista sem nenhum marcado
 * quando o servidor devolve um id que o app não conhece mais.
 */
export function selectedCardThemeId(
  current: string | null | undefined,
  choices: readonly CardThemeChoice[],
  fallback: string,
): string {
  if (current && choices.some((choice) => choice.id === current)) {
    return current;
  }
  return fallback;
}
