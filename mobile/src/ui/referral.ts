/**
 * Código de indicação: normalização, exibição e textos do resgate no cadastro.
 *
 * O servidor é a única autoridade sobre validade, convite e crédito. Estas
 * funções só padronizam o que o jogador digita e o que a tela mostra.
 */

const REFERRAL_CODE_LENGTH = 8;

/** Maiúsculas, sem espaços/hífens/símbolos; o contrato usa 8 caracteres. */
export function normalizeReferralCode(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, REFERRAL_CODE_LENGTH);
}

/** Máscara do campo: `ABCDEFGH` vira `ABCD-EFGH`; hífen não é enviado. */
export function maskReferralCodeInput(value: string): string {
  const normalized = normalizeReferralCode(value);
  return normalized.length > 4 ? `${normalized.slice(0, 4)}-${normalized.slice(4)}` : normalized;
}

/** Exibição canônica com separador visual; o envio continua sem hífen. */
export function formatReferralCode(value: string): string {
  return maskReferralCodeInput(value);
}

export function isCompleteReferralCode(value: string): boolean {
  return normalizeReferralCode(value).length === REFERRAL_CODE_LENGTH;
}

/**
 * Texto curto do share sheet do sistema. Sem link, sem URL e sem prometer
 * chave imediata: a chave dos dois lados cai na primeira partida realizada.
 */
export function referralShareMessage(code: string): string {
  const formatted = formatReferralCode(code);
  if (!formatted) {
    return 'Joga comigo no JOGA.';
  }
  return `Joga comigo no JOGA. Meu código de convite é ${formatted}. Você ganha 1 Chave de Lobby depois da sua primeira partida realizada.`;
}

/**
 * Erros que impedem o cadastro com convite. Devolve `null` para qualquer
 * outro código, que segue o mapa geral da tela de e-mail.
 */
export function referralErrorMessage(code: string): string | null {
  switch (code) {
    case 'invalid_referral_code':
      return 'Código de convite não encontrado. Confira os 8 caracteres ou continue sem indicação.';
    case 'referral_expired':
      return 'Este código de convite venceu. Peça outro ao seu amigo ou continue sem indicação.';
    case 'referral_already_used':
      return 'Este cadastro já tem um código de convite registrado. Continue sem indicação.';
    default:
      return null;
  }
}

export function isReferralErrorCode(code: string): boolean {
  return referralErrorMessage(code) !== null;
}
