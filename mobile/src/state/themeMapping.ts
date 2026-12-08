import {
  DEFAULT_CARD_THEME_ID,
  isCardThemeId,
  isThemeId,
  SOLID_CARD_THEME_ID,
  themeById,
  type CardThemeId,
} from '../ui/themes.ts';

/**
 * `theme_id` do perfil → card do aparelho. Só arte do catálogo ou `sem-arte`
 * viram card; `claro`/`escuro` são legado do tema do app e valores fora do
 * catálogo retornam `null` (o chamador escolhe o fallback).
 */
export function cardThemeIdFor(stored: string | null | undefined): CardThemeId | null {
  if (stored === SOLID_CARD_THEME_ID) {
    return stored;
  }
  if (isThemeId(stored) && stored !== 'claro' && stored !== 'escuro') {
    return stored;
  }
  return null;
}

export type CardThemeSource = {
  /** `theme_id` do último `GET /me`; `undefined` = servidor ainda não respondeu. */
  serverThemeId?: string | null;
  /** Cache local (`joga.cardTheme`), usado só enquanto o servidor não respondeu. */
  cachedCardThemeId?: string | null;
};

/**
 * Fonte do card renderizado: servidor > cache.
 * - servidor ainda sem resposta: o cache acelera a abertura offline;
 * - `null`: o jogador não escolheu card → padrão;
 * - arte conhecida/`sem-arte`: a escolha do servidor;
 * - id desconhecido (build novo ou valor legado): fallback do catálogo, sem
 *   sobrescrever o valor guardado no servidor.
 */
export function resolveCardTheme({
  serverThemeId,
  cachedCardThemeId,
}: CardThemeSource): CardThemeId {
  if (serverThemeId === undefined) {
    return isCardThemeId(cachedCardThemeId) ? cachedCardThemeId : DEFAULT_CARD_THEME_ID;
  }

  const serverCard = cardThemeIdFor(serverThemeId);
  if (serverCard) {
    return serverCard;
  }
  if (serverThemeId === null) {
    return DEFAULT_CARD_THEME_ID;
  }
  // `themeById` é tolerante: id fora do catálogo cai no primeiro tema (claro).
  return themeById(serverThemeId).id;
}
