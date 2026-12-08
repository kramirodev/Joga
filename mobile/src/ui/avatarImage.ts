/**
 * Carrega a foto de avatar autenticada pelo `fetch` do app e devolve um data URI.
 *
 * O `Image` nativo manda o token em `source.headers`; em alguns ambientes de
 * desenvolvimento (Expo Go já inicializa o Fresco antes do React Native) esse
 * cabeçalho é perdido e a rota autenticada responde 401/404. O `fetch` é o
 * mesmo caminho usado pelo upload e sempre envia o `Authorization`, então ele
 * é o plano B para a foto aparecer no perfil. O resultado fica em cache em
 * memória por URL (a URL já leva `?v=`), limitado para não crescer sem fim.
 */

const MAX_CACHED_AVATARS = 40;
const cache = new Map<string, string>();

function base64Chars(): string {
  return 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
}

/** Base64 sem depender de `btoa` (nem todo runtime do app expõe). */
export function bytesToBase64(bytes: Uint8Array): string {
  const table = base64Chars();
  let out = '';
  let index = 0;
  for (; index + 2 < bytes.length; index += 3) {
    const chunk = (bytes[index] << 16) | (bytes[index + 1] << 8) | bytes[index + 2];
    out +=
      table[(chunk >> 18) & 63] +
      table[(chunk >> 12) & 63] +
      table[(chunk >> 6) & 63] +
      table[chunk & 63];
  }
  const remaining = bytes.length - index;
  if (remaining === 1) {
    const chunk = bytes[index] << 16;
    out += `${table[(chunk >> 18) & 63]}${table[(chunk >> 12) & 63]}==`;
  } else if (remaining === 2) {
    const chunk = (bytes[index] << 16) | (bytes[index + 1] << 8);
    out += `${table[(chunk >> 18) & 63]}${table[(chunk >> 12) & 63]}${table[(chunk >> 6) & 63]}=`;
  }
  return out;
}

/** Data URI só para `image/*`; conteúdo inesperado não vira imagem na tela. */
export function avatarDataUri(contentType: string | null | undefined, bytes: Uint8Array): string {
  const declared = contentType?.trim().toLowerCase() ?? '';
  const type = declared.startsWith('image/') ? declared : 'image/jpeg';
  return `data:${type};base64,${bytesToBase64(bytes)}`;
}

/** Esvazia o cache em memória (troca de conta / teste). */
export function clearAvatarImageCache(): void {
  cache.clear();
}

/**
 * Busca a foto com o token e devolve o data URI. `fetcher` é injetável para o
 * teste em Node provar o cabeçalho e o cache sem aparelho.
 */
export async function fetchAvatarDataUri(
  uri: string,
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const cached = cache.get(uri);
  if (cached) {
    return cached;
  }
  const response = await fetcher(uri, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) {
    throw new Error(`avatar_image_${response.status}`);
  }
  const contentType = response.headers.get('content-type');
  if (!contentType?.trim().toLowerCase().startsWith('image/')) {
    throw new Error('avatar_image_type');
  }
  const buffer = await response.arrayBuffer();
  const dataUri = avatarDataUri(contentType, new Uint8Array(buffer));
  cache.set(uri, dataUri);
  while (cache.size > MAX_CACHED_AVATARS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    cache.delete(oldest);
  }
  return dataUri;
}
