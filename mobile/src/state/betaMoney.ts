/**
 * Beta sem dinheiro: a compra/assinatura continua visível, mas nenhum ponto de
 * entrada de pagamento chama a API. A decisão é pura para poder ser testada.
 */
export const BETA_MONEY_NOTICE =
  'A versão beta do JOGA não envolve dinheiro por enquanto. Seus ingressos e créditos continuam válidos.';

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
