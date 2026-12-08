export const BETA_COURT_NOTICE = 'Na versão beta, a fila busca apenas quadra pública.';

export const BETA_COURT_MODAL_ID = 'beta-court';

export const BETA_COURT_TITLE = 'Quadra privada indisponível';

export const BETA_COURT_NOTICE_LONG =
  'Funções com dinheiro e quadras privadas estão desabilitadas nesta versão.';

export const BETA_COURT_DETAIL =
  'O JOGA ainda não tem quadras privadas. Por enquanto, todo lobby e toda busca usam quadra pública, sem cobrança.';

export type BetaCourtPreference = 'PUBLIC_ONLY' | 'PRIVATE_ONLY' | 'ANY';

/** Beta: privada e "tanto faz" ficam visíveis, mas não podem ser escolhidas. */
export function betaCourtBlocked(court: string): boolean {
  return court === 'PRIVATE_ONLY' || court === 'ANY';
}

/** Toda busca da beta sai com quadra pública, mesmo que o perfil diga outra coisa. */
export function betaCourtForSearch(): BetaCourtPreference {
  return 'PUBLIC_ONLY';
}
