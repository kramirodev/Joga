export const BETA_COURT_NOTICE = 'Na versão beta, a fila busca apenas quadra pública.';

export type BetaCourtPreference = 'PUBLIC_ONLY' | 'PRIVATE_ONLY' | 'ANY';

/** Beta: privada e "tanto faz" ficam visíveis, mas não podem ser escolhidas. */
export function betaCourtBlocked(court: string): boolean {
  return court === 'PRIVATE_ONLY' || court === 'ANY';
}

/** Toda busca da beta sai com quadra pública, mesmo que o perfil diga outra coisa. */
export function betaCourtForSearch(): BetaCourtPreference {
  return 'PUBLIC_ONLY';
}
