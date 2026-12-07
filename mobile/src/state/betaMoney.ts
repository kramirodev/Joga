/**
 * Beta sem dinheiro: a compra/assinatura continua visível, mas nenhum ponto de
 * entrada de pagamento chama a API. A decisão é pura para poder ser testada.
 */
export const BETA_MONEY_NOTICE =
  'A versão beta do JOGA não envolve dinheiro por enquanto. Seus ingressos e créditos continuam válidos.';

/** Faixa persistente das telas de dinheiro. */
export const BETA_MONEY_BANNER = 'Versão beta: funções com dinheiro estão desabilitadas.';

/** Explicação única de ingressos como crédito (Carteira/custo). */
export const BETA_TICKETS_NOTICE =
  'Ingressos são créditos: quadra pública não consome; quadra privada consome ingressos.';

/** Telas que exibem a faixa persistente, mesmo sem ação de checkout. */
export const BETA_MONEY_SCREEN_IDS = [
  'wallet',
  'wallet-breakdown',
  'match-cost',
  'payment-email',
  'insufficient-tickets',
] as const;

export function betaMoneyScreen(id: string): boolean {
  return (BETA_MONEY_SCREEN_IDS as readonly string[]).includes(id) || betaMoneyBlockedRoute(id);
}

export function betaTicketsScreen(id: string): boolean {
  return ['wallet', 'wallet-breakdown', 'match-cost', 'insufficient-tickets'].includes(id);
}

export const BETA_MONEY_ACTIONS = [
  'tickets-purchase',
  'checkout-pix',
  'checkout-card',
  'pass-subscribe',
  'pass-manage',
  'pass-renew',
  'pass-receipt',
  'catalog-checkout',
  'catalog-refund',
  'catalog-manage',
] as const;

export type BetaMoneyAction = (typeof BETA_MONEY_ACTIONS)[number];

export function betaMoneyBlocked(action: string): boolean {
  return (BETA_MONEY_ACTIONS as readonly string[]).includes(action);
}

/** Rotas que abrem catálogo/checkout/gestão de dinheiro. */
export const BETA_MONEY_ROUTES = [
  'pass',
  'checkout-pass',
  'pass-manage',
  'pass-receipt',
  'pass-past-due',
  'refund-tickets',
  'season-pass',
  'catalog-checkout',
  'catalog-manage',
  'catalog-receipt',
  'monetization',
  'refunds',
] as const;

export function betaMoneyBlockedRoute(id: string): boolean {
  return (BETA_MONEY_ROUTES as readonly string[]).includes(id);
}
