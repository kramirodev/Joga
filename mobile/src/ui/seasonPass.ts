import type { SeasonPassState } from '../api/types';
import { entitlementLabel } from './catalog.ts';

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
 * Erros de compra do Elite não usam o aviso de "Em breve" da assinatura:
 * 403/404 e flag desligada viram indisponibilidade honesta.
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

/** Detalhe de um benefício. Copy local; preço e disponibilidade vêm do servidor. */
export type SeasonPassBenefitDetail = {
  title: string;
  /** O que o benefício libera, em uma frase. */
  summary: string;
  /** Exemplo curto de uso ou onde encontrá-lo. `null` quando o código é novo. */
  example: string | null;
  /** Atalho para a função, só quando a rota existe no app. */
  action: { label: string; route: string } | null;
};

type BenefitCopy = Pick<SeasonPassBenefitDetail, 'summary' | 'example' | 'action'>;

const TRACK_BENEFIT: BenefitCopy = {
  summary:
    'Abre todas as recompensas da trilha da temporada, inclusive as linhas exclusivas do Passe de Elite.',
  example:
    'Na trilha, cada nível entrega uma recompensa; o Passe abre as exclusivas sem mudar o XP.',
  action: { label: 'Abrir a trilha', route: 'season-track' },
};

const COSMETICS_BENEFIT: BenefitCopy = {
  summary: 'Libera os cosméticos e itens da temporada para usar no seu card e no perfil.',
  example: 'Os itens da temporada ficam disponíveis para equipar enquanto ela durar.',
  action: { label: 'Ver recompensas', route: 'season-track' },
};

const ADVANCED_STATS_BENEFIT: BenefitCopy = {
  summary: 'Libera a leitura paga da Rede: densidade por faixa, quadras mais fortes e ocupação.',
  example:
    'Em Explorar > Rede, comparar as faixas de 7 ou 30 dias — sempre agregado, sem identificar jogadores.',
  action: { label: 'Abrir a Rede', route: 'network' },
};

const PRIVATE_LOBBY_BENEFIT: BenefitCopy = {
  summary: 'Permite criar um lobby privado e reunir o grupo antes da partida.',
  example: 'Criar o lobby, enviar o convite e combinar horário e quadra com quem você chamou.',
  action: { label: 'Criar lobby', route: 'lobby-create' },
};

const CEP_BENEFIT: BenefitCopy = {
  summary: 'Libera a busca por CEP para filtrar quadras pela sua região, sem usar sua localização.',
  example: 'Informar o CEP e ver as quadras da região na busca e no perfil.',
  action: { label: 'Buscar por CEP', route: 'region-cep' },
};

const TICKETS_BENEFIT: BenefitCopy = {
  summary: 'São os ingressos de recompensa entregues pela trilha do Passe de Elite.',
  example: 'Os ingressos caem na carteira e valem como crédito em quadra privada.',
  action: { label: 'Abrir a carteira', route: 'wallet' },
};

const FALLBACK_BENEFIT: BenefitCopy = {
  summary: 'Benefício confirmado pelo servidor para esta temporada.',
  example: null,
  action: null,
};

/** Um código novo do servidor nunca some: ganha um detalhe mínimo, sem inventar função. */
const BENEFIT_DETAILS: Record<string, BenefitCopy> = {
  season_track: TRACK_BENEFIT,
  pass_track: TRACK_BENEFIT,
  track: TRACK_BENEFIT,
  cosmetics: COSMETICS_BENEFIT,
  cosmetic: COSMETICS_BENEFIT,
  advanced_stats: ADVANCED_STATS_BENEFIT,
  stats: ADVANCED_STATS_BENEFIT,
  private_lobby: PRIVATE_LOBBY_BENEFIT,
  lobby: PRIVATE_LOBBY_BENEFIT,
  cep_search: CEP_BENEFIT,
  cep: CEP_BENEFIT,
  tickets: TICKETS_BENEFIT,
  free_tickets: TICKETS_BENEFIT,
};

export function entitlementDetail(code: string): SeasonPassBenefitDetail {
  const copy = BENEFIT_DETAILS[code.trim().toLowerCase()] ?? FALLBACK_BENEFIT;
  return { title: entitlementLabel(code), ...copy };
}
