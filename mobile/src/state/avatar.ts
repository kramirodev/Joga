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
export function avatarErrorCopy(code: string | null | undefined): string {
  switch (code) {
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
    default:
      return 'Não foi possível importar a foto agora.';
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
