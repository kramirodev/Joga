import type { AvatarMetadata, AvatarUploadFile, AvatarUploadResult } from '../api/types';

/**
 * Avatar em dois estados: a foto enviada ou o ícone padrão de pessoa. Não há
 * catálogo de ícones/presets no perfil.
 */
export const AVATAR_PERSON_ICON = 'user' as const;

/** Vermelho da marca no disco do avatar sem foto. */
export const AVATAR_PERSON_BACKGROUND = '#C62828';

/** `person` quando não há foto; `photo` quando o contrato trouxe uma URL. */
export function avatarDisplayMode(avatarUrl: string | null | undefined): 'photo' | 'person' {
  return avatarUrl?.trim() ? 'photo' : 'person';
}

/** URL absoluta do avatar autenticado; aceita relativo do contrato. */
export function avatarUri(avatarUrl: string | null | undefined, origin = ''): string | null {
  const value = avatarUrl?.trim();
  if (!value) {
    return null;
  }
  if (/^https?:\/\//i.test(value)) {
    return value;
  }
  return `${origin}${value.startsWith('/') ? value : `/${value}`}`;
}

/** Copy curta para os códigos estáveis do backend de avatar. */
export type AvatarRetryHint = {
  retryAfterSeconds?: number;
  /** `detail.retry_at` do servidor; ISO-8601. */
  retryAt?: string | null;
};

/** Dias restantes até liberar a troca; `null` quando o servidor não informou. */
export function avatarCooldownDays(hint: AvatarRetryHint, now: Date = new Date()): number | null {
  const at = hint.retryAt ? new Date(hint.retryAt) : null;
  if (at && !Number.isNaN(at.getTime())) {
    const diff = at.getTime() - now.getTime();
    if (diff <= 0) {
      return null;
    }
    return Math.max(1, Math.ceil(diff / 86_400_000));
  }
  if (
    hint.retryAfterSeconds != null &&
    Number.isFinite(hint.retryAfterSeconds) &&
    hint.retryAfterSeconds >= 0
  ) {
    return Math.max(1, Math.ceil(hint.retryAfterSeconds / 86_400));
  }
  return null;
}

/** Lê `detail.retry_at` sem assumir formato além de string ISO. */
export function avatarRetryAt(body: unknown): string | null {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (!detail || typeof detail !== 'object') {
    return null;
  }
  const value = (detail as { retry_at?: unknown }).retry_at;
  return typeof value === 'string' ? value : null;
}

/** Segundos de espera do `Retry-After` para o 429; `null` quando não informado. */
export function avatarRetryWaitSeconds(hint: AvatarRetryHint): number | null {
  if (
    hint.retryAfterSeconds != null &&
    Number.isFinite(hint.retryAfterSeconds) &&
    hint.retryAfterSeconds > 0
  ) {
    return Math.ceil(hint.retryAfterSeconds);
  }
  return null;
}

function waitLabel(seconds: number): string {
  if (seconds >= 60) {
    const minutes = Math.ceil(seconds / 60);
    return `${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`;
  }
  return `${seconds} ${seconds === 1 ? 'segundo' : 'segundos'}`;
}

export function avatarErrorCopy(
  code: string | null | undefined,
  hint: AvatarRetryHint = {},
): string {
  switch (code) {
    case 'avatar_change_cooldown': {
      const days = avatarCooldownDays(hint);
      if (days != null) {
        return `Você poderá trocar a foto novamente em ${days} ${days === 1 ? 'dia' : 'dias'}.`;
      }
      return 'Você poderá trocar a foto novamente em alguns dias.';
    }
    case 'avatar_upload_disabled':
      return 'O envio de foto está indisponível nesta versão.';
    case 'avatar_too_large':
      return 'A foto é grande demais. Escolha uma imagem menor.';
    case 'invalid_avatar_image':
      return 'Não foi possível ler essa imagem. Escolha uma foto JPG, PNG ou WebP.';
    case 'avatar_rejected':
      return 'Essa foto não foi aceita. Escolha outra imagem.';
    case 'avatar_moderation_unavailable':
      return 'Não foi possível verificar a foto agora. Tente de novo mais tarde.';
    case 'avatar_storage_unavailable':
      return 'Não foi possível salvar a foto agora. Tente de novo em instantes.';
    case 'rate_limited': {
      const seconds = avatarRetryWaitSeconds(hint);
      if (seconds != null) {
        return `Muitas tentativas. Aguarde ${waitLabel(seconds)} antes de tentar de novo.`;
      }
      return 'Muitas tentativas. Aguarde um pouco antes de tentar de novo.';
    }
    case 'avatar_not_found':
      return 'Esta foto não está mais disponível.';
    case 'network_unavailable':
      return 'Sem conexão. Verifique a rede e tente de novo.';
    case 'request_timeout':
      return 'O envio demorou demais. Tente de novo.';
    default:
      return 'Não foi possível atualizar a foto agora.';
  }
}

/** Códigos estáveis que a tela de avatar já sabe explicar. */
const AVATAR_ERROR_CODES = new Set([
  'avatar_change_cooldown',
  'avatar_upload_disabled',
  'avatar_too_large',
  'invalid_avatar_image',
  'avatar_rejected',
  'avatar_moderation_unavailable',
  'avatar_storage_unavailable',
  'avatar_not_found',
  'network_unavailable',
  'request_timeout',
  'rate_limited',
]);

/**
 * Traduz a resposta do upload para um código estável. O corpo do erro manda
 * quando traz um código conhecido; sem ele, o status decide (proxy pode
 * responder 404/413/429/5xx sem JSON). `status: null` é falha local.
 */
export function avatarUploadErrorCode(input: {
  status?: number | null;
  code?: string | null;
}): string {
  const code = input.code?.trim() ?? '';
  if (AVATAR_ERROR_CODES.has(code)) {
    return code;
  }
  const status = input.status;
  if (status == null) {
    return 'request_failed';
  }
  if (status === 0) {
    return 'network_unavailable';
  }
  if (status === 404) {
    return 'avatar_upload_disabled';
  }
  if (status === 413) {
    return 'avatar_too_large';
  }
  if (status === 415) {
    return 'invalid_avatar_image';
  }
  if (status === 429) {
    return 'rate_limited';
  }
  if (status >= 500) {
    return 'avatar_storage_unavailable';
  }
  return 'request_failed';
}

/**
 * Erro que vale a pena repetir com a mesma foto: rede, tempo, indisponibilidade
 * temporária e limite de tentativas. Arquivo/imagem recusada exige nova escolha.
 */
export function avatarErrorIsRecoverable(code: string | null | undefined): boolean {
  switch (code) {
    case 'network_unavailable':
    case 'request_timeout':
    case 'avatar_storage_unavailable':
    case 'avatar_moderation_unavailable':
    case 'rate_limited':
    case 'request_failed':
      return true;
    default:
      return false;
  }
}

/** Maior lado da foto enviada; o servidor ainda reencoda em 512×512. */
export const AVATAR_MAX_DIMENSION = 1024;

/**
 * Dimensões do resize para caber em `max` no maior lado, preservando proporção.
 * `null` quando a imagem já cabe (não faz upscale) ou não informou dimensões.
 */
export function avatarResizeTarget(
  width: number | null | undefined,
  height: number | null | undefined,
  max: number = AVATAR_MAX_DIMENSION,
): { width: number; height: number } | null {
  if (
    width == null ||
    height == null ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    max <= 0
  ) {
    return null;
  }
  const longest = Math.max(width, height);
  if (longest <= max) {
    return null;
  }
  const scale = max / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** O reencode sempre termina em JPEG no cache; esse é o arquivo do multipart. */
export function avatarNormalizedUploadFile(uri: string): AvatarUploadFile {
  return { uri: uri.trim(), name: 'avatar.jpg', type: 'image/jpeg' };
}

/**
 * Versão de cache derivada do `updated_at` do servidor. É estável entre
 * remontagens (a URL com `?v=` não muda a cada render) e muda quando a foto
 * muda, então o `Image` do aparelho sempre busca a imagem nova.
 */
export function avatarCacheVersion(
  meta: Pick<AvatarMetadata, 'updated_at'> | null | undefined,
): string | null {
  const raw = meta?.updated_at?.trim();
  if (!raw) {
    return null;
  }
  const ms = Date.parse(raw);
  if (Number.isFinite(ms)) {
    return String(ms);
  }
  const clean = raw.replace(/[^0-9A-Za-z]/g, '').slice(0, 32);
  return clean || null;
}

/**
 * Aplica `?v=` na rota de conteúdo sem duplicar o parâmetro e sem perder a
 * query existente. Idempotente: a mesma versão devolve a mesma URL.
 */
export function avatarVersionedUrl(
  url: string | null | undefined,
  version: string | number | null | undefined,
): string | null {
  const value = url?.trim();
  if (!value) {
    return null;
  }
  const v = version == null ? '' : String(version).trim();
  if (!v) {
    return value;
  }
  const hashAt = value.indexOf('#');
  const head = hashAt === -1 ? value : value.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : value.slice(hashAt);
  const queryAt = head.indexOf('?');
  const base = queryAt === -1 ? head : head.slice(0, queryAt);
  const params = new URLSearchParams(queryAt === -1 ? '' : head.slice(queryAt + 1));
  params.set('v', v);
  return `${base}?${params.toString()}${hash}`;
}

/**
 * Metadados com a URL versionada. Sem `updated_at` a URL fica como veio; a
 * foto nunca é apagada por falta de versão.
 */
export function avatarVersionedMetadata(
  meta: AvatarMetadata | null,
  version?: string | null,
): AvatarMetadata | null {
  if (!meta) {
    return null;
  }
  return {
    ...meta,
    avatar_url: avatarVersionedUrl(meta.avatar_url, version ?? avatarCacheVersion(meta)),
  };
}

/** Metadados do upload: a URL já sai com `?v=` para o `Image` não servir a antiga. */
export function avatarUploadMetadata(
  uploaded: AvatarUploadResult,
  now: number = Date.now(),
): AvatarMetadata {
  const updatedAt = new Date(now).toISOString();
  return {
    source: uploaded.source,
    avatar_url: avatarVersionedUrl(uploaded.avatar_url, now),
    width: uploaded.width,
    height: uploaded.height,
    size_bytes: uploaded.size_bytes,
    updated_at: updatedAt,
  };
}

/** `updated_at` em ms; `null` quando o servidor não informou uma data válida. */
export function avatarUpdatedAtMs(
  meta: Pick<AvatarMetadata, 'updated_at'> | null | undefined,
): number | null {
  const raw = meta?.updated_at?.trim();
  if (!raw) {
    return null;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Mescla a leitura do servidor com o que já está na memória. Uma resposta
 * antiga (ou uma leitura sem data que veio antes do upload) não pode apagar a
 * foto recém-enviada; uma leitura mais nova continua valendo.
 */
export function avatarMergeMetadata(
  current: AvatarMetadata | null,
  incoming: AvatarMetadata | null,
): AvatarMetadata | null {
  const next = avatarVersionedMetadata(incoming);
  if (!next) {
    return current;
  }
  const currentMs = avatarUpdatedAtMs(current);
  const nextMs = avatarUpdatedAtMs(next);
  if (currentMs != null && nextMs != null && nextMs < currentMs) {
    return current;
  }
  // 200 sem foto e sem data é o estado inicial/ambíguo, não prova de remoção.
  if (!next.avatar_url && nextMs == null && current?.avatar_url) {
    return current;
  }
  return next;
}

/**
 * URL do avatar de uma linha de lista (chat, ranking, time). Quando a linha é
 * do próprio jogador, usa a foto global já versionada em vez da cópia que veio
 * no payload com a rota estável e sem `?v=`.
 */
export function avatarUrlForUser(input: {
  userId?: string | null;
  avatarUrl?: string | null;
  selfUserId?: string | null;
  selfAvatarUrl?: string | null;
}): string | null {
  const own =
    input.userId != null &&
    input.selfUserId != null &&
    input.userId !== '' &&
    input.userId === input.selfUserId;
  if (own) {
    return input.selfAvatarUrl ?? input.avatarUrl ?? null;
  }
  return input.avatarUrl ?? null;
}

/** Cria a parte multipart a partir do `file://`; em produção é a `File` do expo-file-system. */
export type AvatarFileFactory = (uri: string) => Blob;

/**
 * Monta o multipart do avatar com uma parte `Blob`/`File`.
 *
 * O `fetch` global do Expo SDK 58 é o `expo/fetch`, que converte cada parte
 * lendo `name`/`type` e chamando `bytes()` — só aceita `Blob` ou `File`
 * (`node_modules/expo/src/winter/fetch/convertFormData.ts:71-77`). O objeto
 * `{uri, name, type}` do `FormData` do React Native cai no `else` da linha 77
 * (`Unsupported FormDataPart implementation`) antes de sair para a rede, e a
 * tela mostra "sem conexão". `makeFile` é injetável para o teste em Node não
 * depender do módulo nativo.
 */
export function avatarFormData(file: AvatarUploadFile, makeFile: AvatarFileFactory): FormData {
  const form = new FormData();
  // Nome e MIME da parte vêm do próprio arquivo (`File.name`/`File.type`),
  // que sempre casam com a extensão gravada no cache; o terceiro argumento é
  // o nome que o fetcher usa quando a parte não traz um (Blob puro).
  form.append('file', makeFile(file.uri), file.name);
  return form;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
};

function extensionOf(value: string): string {
  const clean = value.split(/[?#]/)[0] ?? '';
  const match = clean.match(/\.([A-Za-z0-9]+)$/);
  return match?.[1]?.toLowerCase() ?? '';
}

/** Extensão para o arquivo copiado no cache; nunca vazia. */
export function avatarFileExtension(input: {
  uri?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
}): string {
  const fromName = extensionOf(input.fileName?.trim() ?? '');
  if (fromName) {
    return fromName;
  }
  const fromUri = extensionOf(input.uri?.trim() ?? '');
  if (fromUri) {
    return fromUri;
  }
  const mime = input.mimeType?.trim().toLowerCase() ?? '';
  const byMime = Object.entries(MIME_BY_EXTENSION).find(([, value]) => value === mime)?.[0];
  if (byMime === 'jpeg') {
    return 'jpg';
  }
  return byMime ?? 'jpg';
}

/**
 * Normaliza o arquivo escolhido no aparelho para o multipart do React Native.
 * Usado no fallback (cópia para o cache): mantém nome/MIME originais e só
 * completa o que o seletor omitiu. O servidor continua sendo a autoridade.
 */
export function avatarUploadFile(input: {
  uri: string;
  fileName?: string | null;
  mimeType?: string | null;
}): AvatarUploadFile {
  const uri = input.uri.trim();
  const fileName = input.fileName?.trim() ?? '';
  const declared = input.mimeType?.trim().toLowerCase() ?? '';
  const extension = avatarFileExtension(input);
  const type = declared.startsWith('image/')
    ? declared
    : (MIME_BY_EXTENSION[extension] ?? 'image/jpeg');
  return { uri, name: fileName || `avatar.${extension}`, type };
}

/** Esquema do URI sem expor caminho, host ou credencial. */
export function avatarUriScheme(uri: string | null | undefined): string {
  const match = uri?.trim().match(/^([a-z][a-z0-9+.-]*):/i);
  return match?.[1]?.toLowerCase() ?? '';
}

/**
 * Dados seguros para o log de `__DEV__`: esquemas, tamanho, MIME e status.
 * Nunca inclui token, URL completa, nome de arquivo nem conteúdo do aparelho.
 */
export function avatarUploadDiagnostic(input: {
  originalUri?: string | null;
  normalizedUri?: string | null;
  sizeBytes?: number | null;
  mimeType?: string | null;
  status?: number | null;
}): {
  originalScheme: string;
  normalizedScheme: string;
  sizeBytes: number | null;
  mimeType: string | null;
  status: number | null;
} {
  return {
    originalScheme: avatarUriScheme(input.originalUri),
    normalizedScheme: avatarUriScheme(input.normalizedUri),
    sizeBytes: input.sizeBytes ?? null,
    mimeType: input.mimeType ?? null,
    status: input.status ?? null,
  };
}

/** Presença: o backend antigo omite `online`; isso significa offline. */
export function friendIsOnline(online: boolean | null | undefined): boolean {
  return online === true;
}
