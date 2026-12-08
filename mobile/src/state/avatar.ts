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

/** Copy curta para os códigos do backend de importação. */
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
    case 'instagram_import_disabled':
      return 'Importação do Instagram indisponível agora.';
    case 'invalid_instagram_url':
      return 'Use um link válido de perfil do Instagram.';
    case 'instagram_profile_not_found':
      return 'Perfil do Instagram não encontrado.';
    case 'instagram_profile_private':
      return 'O perfil precisa ser público para importar a foto.';
    case 'invalid_instagram_image':
      return 'A foto desse perfil não pôde ser usada.';
    case 'instagram_unavailable':
      return 'O Instagram não respondeu. Tente de novo em instantes.';
    case 'rate_limited':
      return 'Muitas tentativas. Aguarde um pouco antes de tentar de novo.';
    case 'avatar_not_found':
      return 'Este avatar não está mais disponível.';
    case 'upload_disabled':
      return 'Envio de foto indisponível nesta versão.';
    case 'image_too_large':
      return 'A foto é grande demais. Escolha uma imagem menor.';
    case 'invalid_image':
      return 'Essa imagem não pôde ser usada.';
    case 'moderation_rejected':
      return 'Essa foto não pode ser usada como avatar.';
    case 'moderation_unavailable':
      return 'Não foi possível verificar a foto agora; tente de novo.';
    default:
      return 'Não foi possível atualizar a foto agora.';
  }
}

/** Aceita @usuario, usuario ou link do Instagram e devolve handle + URL canônica. */
export function instagramHandleInput(
  input: string | null | undefined,
): { handle: string; url: string } | null {
  let value = (input ?? '').trim();
  if (!value) {
    return null;
  }
  value = value.split(/[?#]/)[0] ?? '';
  const linkMatch = value.match(/instagram\.com\/([^/]+)/i);
  if (linkMatch?.[1]) {
    value = linkMatch[1];
  }
  value = value.replace(/^@+/, '').replace(/\/+$/, '').trim();
  if (!/^[A-Za-z0-9._]{1,30}$/.test(value)) {
    return null;
  }
  return { handle: value, url: `https://www.instagram.com/${value}/` };
}

/** Presença: o backend antigo omite `online`; isso significa offline. */
export function friendIsOnline(online: boolean | null | undefined): boolean {
  return online === true;
}
