import { isCardThemeId, type CardThemeId } from '../ui/themes.ts';
import { resolveCardTheme } from './themeMapping.ts';

/**
 * Decisão de sincronização do card entre o cache local (`joga.cardTheme`) e o
 * `theme_id` de `GET /me/profile`. Função pura: `app.tsx` executa o efeito
 * (aplicar sem PUT ou enviar com PUT), o que evita loop de sincronização.
 */
export type CardThemeSyncDecision =
  | { kind: 'apply'; cardThemeId: CardThemeId }
  | { kind: 'upload'; cardThemeId: CardThemeId }
  | { kind: 'keep' };

export type CardThemeSyncInput = {
  /** `theme_id` do perfil; `undefined` = o servidor ainda não respondeu. */
  serverThemeId: string | null | undefined;
  /** Card em cache no aparelho, já validado ou não. */
  localCardThemeId: string | null | undefined;
  /** PUT anterior falhou e a escolha local ainda não chegou ao servidor. */
  pendingUpload?: boolean;
};

/**
 * Política:
 * - escolha local pendente é reenviada (senão a próxima abertura a perderia);
 * - servidor é a fonte depois que responde: arte conhecida, `sem-arte`, `null`
 *   (padrão) ou id desconhecido (fallback) são aplicados sem PUT;
 * - sem resposta do servidor, mantém o cache local.
 */
export function decideCardThemeSync({
  serverThemeId,
  localCardThemeId,
  pendingUpload = false,
}: CardThemeSyncInput): CardThemeSyncDecision {
  const local = isCardThemeId(localCardThemeId) ? localCardThemeId : null;

  if (pendingUpload && local) {
    return { kind: 'upload', cardThemeId: local };
  }

  if (serverThemeId === undefined) {
    return { kind: 'keep' };
  }

  return { kind: 'apply', cardThemeId: resolveCardTheme({ serverThemeId }) };
}
