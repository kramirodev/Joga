/**
 * Beta sem dinheiro: a compra/assinatura comum continua visível, mas abre um
 * modal explicativo em vez de chamar a API. A decisão é pura para poder ser
 * testada. A única exceção é o Passe de Elite (`season-pass`, compra real da
 * demo). As assinaturas mensais continuam bloqueadas.
 */
export const BETA_MONEY_MODAL_ID = 'beta-money';

export const BETA_MONEY_TITLE = 'Dinheiro desativado';

export const BETA_MONEY_NOTICE = 'Funções com dinheiro estão desabilitadas por enquanto.';

export const BETA_MONEY_DETAIL = 'Seus ingressos e créditos continuam válidos.';

/** Assinatura mensal: continua visível, mas bloqueada no beta. */
export const BETA_SUBSCRIPTION_BADGE = 'EM BREVE';

export const BETA_SUBSCRIPTION_TITLE = 'Assinatura mensal em breve';

export const BETA_SUBSCRIPTION_NOTICE = 'A assinatura mensal chega depois do beta.';

export const BETA_SUBSCRIPTION_DETAIL =
  'Ela está bloqueada nesta versão; seus ingressos e o crédito antigo continuam valendo.';

export const BETA_SUBSCRIPTION_CTA = 'Entender';

/** Explicação única de ingressos como crédito (Carteira/custo). */
export const BETA_TICKETS_NOTICE =
  'Ingressos são créditos: quadra pública não consome; quadra privada consome ingressos.';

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
  'private-booking',
  'booking-payment',
] as const;

export type BetaMoneyAction = (typeof BETA_MONEY_ACTIONS)[number];

export function betaMoneyBlocked(action: string): boolean {
  return (BETA_MONEY_ACTIONS as readonly string[]).includes(action);
}

/**
 * Rotas de dinheiro que não abrem na beta: assinatura, gestão/recibo do
 * catálogo, reserva paga e reembolso. O Elite (`season-pass`) e o checkout
 * compartilhado (`catalog-checkout`) ficam de fora porque o Passe de Elite é a
 * compra real da demo.
 */
export const BETA_MONEY_ROUTES = [
  'pass',
  'checkout-pass',
  'pass-manage',
  'pass-receipt',
  'pass-past-due',
  'catalog-manage',
  'catalog-receipt',
  'booking-payment',
  'monetization',
  'refunds',
  'refund-tickets',
] as const;

export function betaMoneyBlockedRoute(id: string): boolean {
  return (BETA_MONEY_ROUTES as readonly string[]).includes(id);
}
