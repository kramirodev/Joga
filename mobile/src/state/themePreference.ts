import * as SecureStore from 'expo-secure-store';

import { isCardThemeId, isThemeId, type CardThemeId, type ThemeId } from '../ui/themes';

export const THEME_KEY = 'joga.theme';
/** Cache local do card do perfil; a fonte é `theme_id` do servidor. */
export const CARD_THEME_KEY = 'joga.cardTheme';

/**
 * Marca que o último PUT `/me/theme` (card) falhou. Sem ela, a próxima carga
 * do perfil aplicaria o valor antigo do servidor e descartaria a troca feita
 * offline.
 */
export const CARD_THEME_PENDING_KEY = 'joga.cardTheme.pending';

/** Leitura tolerante: aparelho sem SecureStore ou valor inválido cai no sistema. */
export async function loadThemeId(): Promise<ThemeId | null> {
  try {
    const raw = await SecureStore.getItemAsync(THEME_KEY);
    return raw && isThemeId(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** Falha ao gravar não bloqueia a troca: o tema continua válido em memória. */
export async function saveThemeId(themeId: ThemeId): Promise<void> {
  try {
    await SecureStore.setItemAsync(THEME_KEY, themeId);
  } catch {
    // Preferência local apenas; a troca de tema não depende de persistência.
  }
}

export async function loadCardThemeId(): Promise<CardThemeId | null> {
  try {
    const raw = await SecureStore.getItemAsync(CARD_THEME_KEY);
    return raw && isCardThemeId(raw) ? raw : null;
  } catch {
    return null;
  }
}

export async function saveCardThemeId(themeId: CardThemeId): Promise<void> {
  try {
    await SecureStore.setItemAsync(CARD_THEME_KEY, themeId);
  } catch {
    // Sem cache local o servidor ainda é a fonte; falha não bloqueia a UI.
  }
}

/** O card é da conta: sair limpa o cache para não vazar a escolha anterior. */
export async function clearCardThemeId(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(CARD_THEME_KEY);
  } catch {
    // Sem persistência o próximo login ainda recebe o card do servidor.
  }
}

/** Leitura tolerante da pendência de envio; ausência da chave significa sincronizado. */
export async function loadCardThemeUploadPending(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(CARD_THEME_PENDING_KEY)) === '1';
  } catch {
    return false;
  }
}

/** Gravação best-effort: sem a marca, a próxima carga ainda envia o card local. */
export async function saveCardThemeUploadPending(pending: boolean): Promise<void> {
  try {
    if (pending) {
      await SecureStore.setItemAsync(CARD_THEME_PENDING_KEY, '1');
    } else {
      await SecureStore.deleteItemAsync(CARD_THEME_PENDING_KEY);
    }
  } catch {
    // Sem persistência a sincronização continua tentando na próxima carga.
  }
}
