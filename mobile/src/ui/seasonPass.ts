import type { SeasonPassState } from '../api/types';

/** Regras de apresentação do Passe de Elite. O servidor decide o benefício. */

export type SeasonPassAvailability = 'active' | 'available' | 'unavailable';

export const SEASON_PASS_UNAVAILABLE_COPY = 'A compra do Passe de Elite está indisponível agora.';

export const SEASON_PASS_PURCHASE_ERROR_COPY =
  'Não foi possível abrir a compra do Passe de Elite agora. Nenhuma cobrança foi feita.';

/**
 * `active` vence sempre. A compra só aparece quando o servidor confirma
 * `purchase_available` e manda uma oferta completa; sem isso, o estado é
 * "indisponível agora" — sem preço inventado.
 */
export function seasonPassAvailability(state: SeasonPassState | null): SeasonPassAvailability {
  if (!state) {
    return 'unavailable';
  }
  if (state.active) {
    return 'active';
  }
  if (state.purchase_available && state.offer) {
    return 'available';
  }
  return 'unavailable';
}

/** Origem do benefício, como o servidor devolveu. */
export function seasonPassSourceLabel(source: SeasonPassState['source']): string {
  if (source === 'subscription') return 'Assinatura';
  if (source === 'season_pass') return 'Passe de Elite';
  return '—';
}

/** Rótulo do status sem deixar código cru em inglês na UI. */
export function seasonPassStatusLabel(state: SeasonPassState | null): string {
  if (!state) return 'INDISPONÍVEL';
  if (state.active) return 'ATIVO';
  const value = (state.status ?? '').toUpperCase();
  if (!value || ['INACTIVE', 'NONE', 'INATIVO'].includes(value)) return 'INATIVO';
  if (['PENDING', 'PROCESSING', 'WAITING_PAYMENT'].includes(value)) return 'AGUARDANDO PAGAMENTO';
  if (value === 'EXPIRED') return 'EXPIRADO';
  if (['FAILED', 'REJECTED'].includes(value)) return 'NÃO CONCLUÍDO';
  if (value === 'REFUNDED') return 'REEMBOLSADO';
  if (['CANCELLED', 'CANCELED'].includes(value)) return 'CANCELADO';
  return 'INATIVO';
}

/**
 * Erros de compra do Elite não usam o aviso de "dinheiro desabilitado" da
 * assinatura: 403/404 e flag desligada viram indisponibilidade honesta.
 */
export function seasonPassPurchaseErrorCopy(error: {
  status?: number | null;
  code?: string | null;
}): string {
  const code = (error.code ?? '').trim().toLowerCase();
  if (error.status === 403 || error.status === 404) {
    return SEASON_PASS_UNAVAILABLE_COPY;
  }
  if (
    [
      'season_pass_purchase_disabled',
      'season_pass_unavailable',
      'purchase_disabled',
      'feature_disabled',
      'feature_flag_disabled',
      'not_found',
    ].includes(code)
  ) {
    return SEASON_PASS_UNAVAILABLE_COPY;
  }
  if (code === 'season_pass_already_active') {
    return 'Você já tem o Passe de Elite desta temporada.';
  }
  if (code === 'idempotency_conflict') {
    return 'A compra anterior tinha outra escolha. Tente novamente.';
  }
  if (code === 'payer_email_required') {
    return 'Informe um e-mail para receber a cobrança.';
  }
  if (code === 'psp_unavailable') {
    return 'O pagamento está indisponível agora. Nenhuma cobrança foi aberta.';
  }
  return SEASON_PASS_PURCHASE_ERROR_COPY;
}
