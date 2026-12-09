import type { SeasonPassState } from '../api/types';

/** Regras de apresentação do Passe de Elite. O servidor decide o benefício. */

export type SeasonPassAvailability = 'active' | 'available' | 'unavailable';

export const SEASON_PASS_UNAVAILABLE_COPY = 'A compra do Passe de Elite está indisponível agora.';

export const SEASON_PASS_PURCHASE_ERROR_COPY =
  'Não foi possível abrir a compra do Passe de Elite agora. Nenhuma cobrança foi feita.';

/**
 * Rótulos de status. "Tier gratuito" é o estado normal de quem joga sem o
 * passe — nunca "indisponível": o jogador não deve ler a própria conta como
 * erro. Estados reais (pendente, expirado, reembolsado) continuam explícitos.
 */
export const SEASON_PASS_FREE_TIER_LABEL = 'TIER GRATUITO';
export const SEASON_PASS_ACTIVE_LABEL = 'PASSE ATIVO';
export const SEASON_PASS_PENDING_LABEL = 'PAGAMENTO PENDENTE';
export const SEASON_PASS_OFFER_LABEL = 'OFERTA ABERTA';

const ACTIVE_STATUS = ['ACTIVE', 'PAID', 'APPROVED'];
const PENDING_STATUS = ['PENDING', 'PROCESSING', 'WAITING_PAYMENT'];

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

function statusValue(status: string | null | undefined): string {
  return (status ?? '').trim().toUpperCase();
}

/**
 * Rótulo do status da tela do passe. Sem registro não é erro: é o tier
 * gratuito. Nenhum código cru em inglês chega à UI.
 */
export function seasonPassStatusLabel(state: SeasonPassState | null): string {
  if (!state) return SEASON_PASS_FREE_TIER_LABEL;
  if (state.active) return SEASON_PASS_ACTIVE_LABEL;
  const value = statusValue(state.status);
  if (ACTIVE_STATUS.includes(value)) return SEASON_PASS_ACTIVE_LABEL;
  if (PENDING_STATUS.includes(value)) return SEASON_PASS_PENDING_LABEL;
  if (value === 'EXPIRED') return 'EXPIRADO';
  if (['FAILED', 'REJECTED'].includes(value)) return 'NÃO CONCLUÍDO';
  if (value === 'REFUNDED') return 'REEMBOLSADO';
  if (['CANCELLED', 'CANCELED'].includes(value)) return 'CANCELADO';
  return SEASON_PASS_FREE_TIER_LABEL;
}

/**
 * Rótulo dos cartões de entrada (temporada, carteira e assinatura). Aceita o
 * estado do entitlement, o status bruto do catálogo legado e os dois sinais de
 * carregamento/oferta para que os quatro pontos digam a mesma coisa.
 */
export function seasonPassEntryLabel({
  loading,
  active,
  status,
  available,
}: {
  loading?: boolean;
  active?: boolean;
  status?: string | null;
  available?: boolean;
}): string {
  if (loading) return 'CARREGANDO';
  if (active) return SEASON_PASS_ACTIVE_LABEL;
  const value = statusValue(status);
  if (ACTIVE_STATUS.includes(value)) return SEASON_PASS_ACTIVE_LABEL;
  if (PENDING_STATUS.includes(value)) return SEASON_PASS_PENDING_LABEL;
  if (value === 'EXPIRED') return 'EXPIRADO';
  if (['FAILED', 'REJECTED'].includes(value)) return 'NÃO CONCLUÍDO';
  if (value === 'REFUNDED') return 'REEMBOLSADO';
  if (['CANCELLED', 'CANCELED'].includes(value)) return 'CANCELADO';
  if (available) return SEASON_PASS_OFFER_LABEL;
  return SEASON_PASS_FREE_TIER_LABEL;
}

/** Cor do badge de entrada: espelha o rótulo, para os quatro cartões baterem. */
export type SeasonPassEntryTone = 'default' | 'lime' | 'blue' | 'orange' | 'red';

export function seasonPassEntryTone(label: string): SeasonPassEntryTone {
  if (label === SEASON_PASS_ACTIVE_LABEL) return 'lime';
  if (label === SEASON_PASS_OFFER_LABEL) return 'blue';
  if (label === SEASON_PASS_PENDING_LABEL) return 'orange';
  if (['EXPIRADO', 'NÃO CONCLUÍDO', 'CANCELADO', 'REEMBOLSADO'].includes(label)) return 'red';
  return 'default';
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
