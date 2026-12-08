import type { AvatarUploadFile } from '../api/types';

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
      return 'A moderação não liberou esta foto. Escolha outra imagem para o perfil.';
    case 'avatar_moderation_unavailable':
      return 'A verificação de fotos está fora do ar. Tente de novo mais tarde.';
    case 'avatar_storage_unavailable':
      return 'Não foi possível salvar a foto agora. Tente de novo em instantes.';
    case 'rate_limited':
      return 'Muitas tentativas. Aguarde um pouco antes de tentar de novo.';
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

/**
 * Normaliza o arquivo escolhido no aparelho para o multipart do React Native.
 * O servidor continua sendo a autoridade: aqui só completamos nome e MIME que
 * o seletor pode omitir.
 */
export function avatarUploadFile(input: {
  uri: string;
  fileName?: string | null;
  mimeType?: string | null;
}): AvatarUploadFile {
  const uri = input.uri.trim();
  const fileName = input.fileName?.trim() ?? '';
  const declared = input.mimeType?.trim().toLowerCase() ?? '';
  const extension = extensionOf(fileName) || extensionOf(uri) || 'jpg';
  const type = declared.startsWith('image/')
    ? declared
    : (MIME_BY_EXTENSION[extension] ?? 'image/jpeg');
  return { uri, name: fileName || `avatar.${extension}`, type };
}

/** Presença: o backend antigo omite `online`; isso significa offline. */
export function friendIsOnline(online: boolean | null | undefined): boolean {
  return online === true;
}
