import type {
  BillingCatalog,
  CatalogPayment,
  CatalogPaymentPix,
  CatalogPlan,
  CatalogRefundQuote,
  CatalogSeasonPass,
  CatalogSeasonPassDetail,
  CatalogSeasonPassProduct,
  CatalogSubscription,
  CatalogSubscriptionDetail,
} from '../api/types';
import { cents, shortDateTime } from './datetime.ts';

/** Regras de apresentação do catálogo v2 (ADR 0079). */

export type CatalogProductKind = 'subscription' | 'season_pass';
export type CatalogPaymentMethod = 'pix' | 'card';

export function paymentMethodLabel(method: string, installments = 1): string {
  if (method === 'pix') return 'Pix';
  if (method === 'card') return installments > 1 ? `Cartão ${installments}x` : 'Cartão 1x';
  return method === 'card' ? 'Cartão' : method;
}

/** Assinatura nunca parcela; o passe aceita somente 1x e 3x. */
export function availableCardInstallments(
  catalog: BillingCatalog | null,
  kind: CatalogProductKind,
): number[] {
  if (!catalog) {
    return kind === 'season_pass' ? [1, 3] : [1];
  }
  const raw =
    kind === 'season_pass'
      ? catalog.payment_methods.card.season_pass
      : catalog.payment_methods.card.subscription;
  const allowed = raw.filter((value) =>
    kind === 'season_pass' ? value === 1 || value === 3 : value === 1,
  );
  return allowed.length ? allowed : [1];
}

export function catalogPlanPrice(plan: CatalogPlan, method: CatalogPaymentMethod): number {
  return method === 'pix' ? plan.pix_cents : plan.card_1x_cents;
}

/** Preço do Passe de Elite; aceita a oferta de `/me/season-pass` ou o produto do catálogo. */
type SeasonPassPricing = Pick<
  CatalogSeasonPassProduct,
  'pix_cents' | 'card_1x_cents' | 'card_3x_cents' | 'card_3x_installments_cents'
>;

export function seasonPassPrice(
  product: SeasonPassPricing,
  method: CatalogPaymentMethod,
  installments: number,
): number {
  if (method === 'pix' || installments <= 1) {
    return method === 'pix' ? product.pix_cents : product.card_1x_cents;
  }
  return product.card_3x_cents;
}

/** Parcelas exatas informadas pelo serviço; nunca recalculadas no app. */
export function seasonPassInstallmentValues(
  product: SeasonPassPricing,
  method: CatalogPaymentMethod,
  installments: number,
): number[] {
  if (method === 'pix' || installments <= 1) {
    return [seasonPassPrice(product, method, installments)];
  }
  return product.card_3x_installments_cents.length
    ? product.card_3x_installments_cents
    : [product.card_3x_cents];
}

export function installmentValuesLabel(values: number[]): string {
  if (values.length <= 1) {
    return cents(values[0] ?? 0);
  }
  return `${values.length}x de ${values.map((value) => cents(value)).join(' + ')}`;
}

export function catalogProductTitle(kind: CatalogProductKind): string {
  return kind === 'season_pass' ? 'Passe de Elite' : 'Assinatura';
}

const ENTITLEMENT_LABELS: Record<string, string> = {
  season_track: 'Trilha do Passe de Elite',
  pass_track: 'Trilha do Passe de Elite',
  track: 'Trilha do Passe de Elite',
  cosmetics: 'Cosméticos e itens da temporada',
  cosmetic: 'Cosméticos e itens da temporada',
  advanced_stats: 'Estatísticas avançadas',
  stats: 'Estatísticas avançadas',
  private_lobby: 'Lobby privado',
  lobby: 'Lobby privado',
  cep_search: 'Busca por CEP',
  cep: 'Busca por CEP',
  tickets: 'Ingressos de recompensa do Passe de Elite',
  free_tickets: 'Ingressos de recompensa do Passe de Elite',
};

export function entitlementLabel(code: string): string {
  const normalized = code.trim().toLowerCase();
  if (ENTITLEMENT_LABELS[normalized]) {
    return ENTITLEMENT_LABELS[normalized];
  }
  const words = normalized.replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Benefício da temporada';
}

export function catalogStatusLabel(status: string | null | undefined): string {
  const value = (status ?? '').toUpperCase();
  if (value === 'ACTIVE' || value === 'PAID' || value === 'APPROVED') return 'ATIVO';
  if (value === 'PENDING' || value === 'PROCESSING') return 'AGUARDANDO PAGAMENTO';
  if (value === 'EXPIRED') return 'EXPIRADO';
  if (value === 'FAILED' || value === 'REJECTED') return 'NÃO CONCLUÍDO';
  if (value === 'REFUNDED') return 'REEMBOLSADO';
  if (value === 'CANCELLED' || value === 'CANCELED') return 'CANCELADO';
  return value || 'SEM REGISTRO';
}

/** A cotação só oferece o pedido quando o serviço diz que pode e a flag está ligada. */
export function refundQuoteCanRequest(quote: CatalogRefundQuote | null | undefined): boolean {
  return Boolean(quote && quote.status === 'quoted' && quote.eligible && quote.refund_enabled);
}

const REFUND_UNAVAILABLE: Record<string, string> = {
  refund_disabled: 'Pedidos de reembolso estão indisponíveis agora.',
  not_eligible: 'Este pagamento não pode ser reembolsado agora.',
  outside_window: 'O prazo para pedir este reembolso terminou.',
  refund_window_expired: 'O prazo de 7 dias úteis terminou.',
  already_refunded: 'Este pagamento já foi reembolsado.',
  pending_payment: 'O reembolso fica disponível depois da confirmação do pagamento.',
  not_paid: 'Este pagamento ainda não foi concluído.',
  no_value: 'Não há valor a devolver para este pagamento.',
  insufficient_value: 'Não há valor a devolver para este pagamento.',
};

export function refundUnavailableLabel(reason: string | null | undefined): string {
  const value = (reason ?? '').trim().toLowerCase();
  return REFUND_UNAVAILABLE[value] ?? 'Este pagamento não pode ser reembolsado agora.';
}

export function refundQuoteStatusLabel(status: CatalogRefundQuote['status']): string {
  if (status === 'processed') return 'REEMBOLSADO';
  if (status === 'pending') return 'EM ANDAMENTO';
  if (status === 'failed') return 'NÃO CONCLUÍDO';
  return 'VALOR CALCULADO';
}

export function refundNetLabel(status: CatalogRefundQuote['status']): string {
  return status === 'processed' ? 'Valor devolvido' : 'Valor a devolver';
}

/** O prazo vem do servidor; o app só formata a data no padrão local. */
export function refundWindowCopy(windowEndsAt: string | null | undefined): string {
  if (windowEndsAt) {
    return `Prazo: até ${shortDateTime(windowEndsAt)}`;
  }
  return 'Você pode pedir reembolso em até 7 dias úteis após o pagamento.';
}

/**
 * O QR pode chegar como imagem em base64, URL ou como o próprio código
 * copia-e-cola. Nada é inventado: cada campo só é preenchido quando reconhecido.
 */
export function catalogPixParts(pix: CatalogPaymentPix | null | undefined): {
  copyPaste: string | null;
  qrImageBase64: string | null;
  qrImageUri: string | null;
} {
  const raw = pix?.qr_code?.trim() ?? '';
  const copy = pix?.copy_paste?.trim() ?? '';
  const image = isBase64Image(raw)
    ? raw
    : /^https?:\/\//i.test(raw) && !looksLikePixPayload(raw)
      ? raw
      : null;
  return {
    copyPaste: copy || (raw && !image ? raw : null),
    qrImageBase64: image && !/^https?:\/\//i.test(image) ? image : null,
    qrImageUri: image && /^https?:\/\//i.test(image) ? image : null,
  };
}

export function looksLikePixPayload(value: string): boolean {
  return value.trim().startsWith('000201');
}

export function isBase64Image(value: string): boolean {
  const clean = value.trim();
  if (clean.length < 200) {
    return false;
  }
  return (
    !looksLikePixPayload(clean) &&
    !/^https?:\/\//i.test(clean) &&
    /^[A-Za-z0-9+/=\r\n]+$/.test(clean)
  );
}

export function normalizeSubscriptionDetail(
  raw: CatalogSubscriptionDetail,
  fallbackPayment?: CatalogPayment | null,
): { subscription: CatalogSubscription; payment: CatalogPayment | null } {
  if ('subscription' in raw) {
    return { subscription: raw.subscription, payment: raw.payment ?? fallbackPayment ?? null };
  }
  return { subscription: raw, payment: fallbackPayment ?? null };
}

export function normalizeSeasonPassDetail(
  raw: CatalogSeasonPassDetail,
  fallbackPayment?: CatalogPayment | null,
): { seasonPass: CatalogSeasonPass; payment: CatalogPayment | null } {
  if ('season_pass' in raw) {
    return { seasonPass: raw.season_pass, payment: raw.payment ?? fallbackPayment ?? null };
  }
  return { seasonPass: raw, payment: fallbackPayment ?? null };
}
