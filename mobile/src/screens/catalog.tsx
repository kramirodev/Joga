import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { api, ApiError, newIdempotencyKey } from '../api/client';
import type {
  BillingCatalog,
  CatalogPayment,
  CatalogReceipt,
  CatalogRefund,
  CatalogRefundQuote,
  CatalogSeasonPass,
  CatalogSubscription,
  TermsVersion,
} from '../api/types';
import { useApp } from '../state/app';
import {
  BETA_SUBSCRIPTION_BADGE,
  BETA_SUBSCRIPTION_CTA,
  BETA_SUBSCRIPTION_DETAIL,
  BETA_SUBSCRIPTION_NOTICE,
  BETA_SUBSCRIPTION_TITLE,
} from '../state/betaMoney';
import { useNav, useTheme } from '../state/context';
import { useScreenFocus } from '../state/useScreenFocus';
import { cycleStatusLabel } from '../ui/billing';
import {
  availableCardInstallments,
  catalogPixParts,
  catalogPlanPrice,
  catalogProductTitle,
  catalogStatusLabel,
  entitlementLabel,
  installmentValuesLabel,
  normalizeSeasonPassDetail,
  normalizeSubscriptionDetail,
  paymentMethodLabel,
  refundNetLabel,
  refundQuoteCanRequest,
  refundQuoteStatusLabel,
  refundUnavailableLabel,
  refundWindowCopy,
  seasonPassInstallmentValues,
  seasonPassPrice,
  type CatalogPaymentMethod,
  type CatalogProductKind,
} from '../ui/catalog';
import { cents, dateOnly, shortDateTime } from '../ui/datetime';
import { Icon } from '../ui/icons';
import {
  Badge,
  Btn,
  Card,
  CardList,
  Check,
  Chip,
  ChipRow,
  EmptyState,
  Field,
  InlineNotice,
  Input,
  Kv,
  ListIcon,
  ListRow,
  LoadingState,
  Notice,
  Page,
  Row,
  StateScreen,
  TextBtn,
  Txt,
} from '../ui/kit';
import { PaymentPix, paymentState, paymentStateLabel } from '../ui/PaymentPix';
import { useBetaMoneyGate } from '../ui/betaMoney';
import { seasonPassEntryLabel, seasonPassEntryTone } from '../ui/seasonPass';
import { Text } from '../ui/text';
import type { ScreenDef } from './types';
import { SeasonPassScreen } from './seasonPass';

const ORDER_KEY_PREFIX = 'joga.catalog.order';
const KEY_PREFIX = 'joga.catalog.key';

function productKey(kind: CatalogProductKind, code: string): string {
  return kind === 'subscription' ? `subscription.${code}` : 'season-pass';
}

function orderStoreKey(kind: CatalogProductKind, code: string): string {
  return `${ORDER_KEY_PREFIX}.${productKey(kind, code)}`;
}

function idempotencyStoreKey(
  kind: CatalogProductKind,
  code: string,
  method: CatalogPaymentMethod,
  installments: number,
): string {
  return `${KEY_PREFIX}.${productKey(kind, code)}.${method}.${installments}`;
}

async function clearIdempotencyKeys(kind: CatalogProductKind, code: string): Promise<void> {
  const options: { method: CatalogPaymentMethod; installments: number }[] =
    kind === 'season_pass'
      ? [
          { method: 'pix', installments: 1 },
          { method: 'card', installments: 1 },
          { method: 'card', installments: 3 },
        ]
      : [
          { method: 'pix', installments: 1 },
          { method: 'card', installments: 1 },
        ];
  await Promise.all(
    options.map((option) =>
      SecureStore.deleteItemAsync(
        idempotencyStoreKey(kind, code, option.method, option.installments),
      ).catch(() => undefined),
    ),
  );
}

function friendlyError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) {
    return fallback;
  }
  if (error.code === 'payer_email_required') {
    return 'Informe um e-mail para receber a cobrança.';
  }
  if (error.code === 'pass_already_active' || error.code === 'subscription_already_active') {
    return 'Você já tem uma assinatura em vigor. Gerencie a assinatura atual.';
  }
  if (error.code === 'season_pass_already_active') {
    return 'Você já tem o Passe de Elite desta temporada.';
  }
  if (error.code === 'idempotency_conflict') {
    return 'A compra anterior tinha outra escolha. Tente novamente.';
  }
  if (error.code === 'psp_unavailable') {
    return 'O pagamento está indisponível agora. Nenhuma cobrança foi aberta.';
  }
  if (error.code === 'refund_not_allowed') {
    return 'Este pagamento não pode ser reembolsado agora.';
  }
  return fallback;
}

function isPaid(status: string | null | undefined): boolean {
  return paymentState(status) === 'paid';
}

type CheckoutOrder =
  | { kind: 'subscription'; subscription: CatalogSubscription; payment: CatalogPayment }
  | { kind: 'season_pass'; seasonPass: CatalogSeasonPass; payment: CatalogPayment };

function orderId(order: CheckoutOrder): string {
  return order.kind === 'subscription' ? order.subscription.id : order.seasonPass.id;
}

function orderStatus(order: CheckoutOrder): string {
  return order.kind === 'subscription' ? order.subscription.status : order.seasonPass.status;
}

function orderAmount(order: CheckoutOrder): number {
  return order.payment.amount_cents;
}

function placeholderPayment(status: string, amountCents: number): CatalogPayment {
  return {
    status,
    amount_cents: amountCents,
    pix: null,
    checkout_url: null,
  };
}

function orderMethod(order: CheckoutOrder): { method: string; installments: number } {
  return order.kind === 'subscription'
    ? {
        method: order.subscription.payment_method,
        installments: order.subscription.installments,
      }
    : {
        method: order.seasonPass.payment_method,
        installments: order.seasonPass.installments,
      };
}

function CatalogHeader({ catalog }: { catalog: BillingCatalog | null }) {
  const cheapest =
    catalog && catalog.plans.length
      ? Math.min(...catalog.plans.map((plan) => plan.pix_cents))
      : null;
  return (
    <Card tone="ink">
      <Badge tone="lime">ASSINATURA JOGA</Badge>
      <Txt variant="display" color="onInk" style={{ fontSize: 30, marginTop: 10, marginBottom: 4 }}>
        Sua franquia{'\n'}todo mês.
      </Txt>
      <Txt variant="tiny" color="softOnInk">
        A franquia cai no início de cada mês e expira no fim dele.
      </Txt>
      {cheapest != null ? (
        <Txt variant="tiny" color="softOnInk" style={{ marginTop: 6 }}>
          Pix a partir de {cents(cheapest)}
        </Txt>
      ) : null}
    </Card>
  );
}

function CurrentSubscriptionCard({
  subscription,
  onManage,
}: {
  subscription: CatalogSubscription;
  onManage: () => void;
}) {
  const active = isPaid(subscription.status);
  return (
    <Card tone={active ? 'lime' : 'surface'}>
      <Row between>
        <Txt variant="h3">Sua assinatura</Txt>
        <Badge tone={active ? 'lime' : 'orange'}>{catalogStatusLabel(subscription.status)}</Badge>
      </Row>
      <Txt variant="tiny" style={{ marginTop: 4 }}>
        {subscription.plan_label} · {subscription.tickets_per_month} ingressos/mês ·{' '}
        {paymentMethodLabel(subscription.payment_method, subscription.installments)}
      </Txt>
      {subscription.ends_at ? (
        <Txt variant="tiny" style={{ marginTop: 3 }}>
          Vai até {dateOnly(subscription.ends_at)}.
        </Txt>
      ) : null}
      <View style={{ marginTop: 12 }}>
        <Btn tone="ghost" onPress={onManage}>
          {active ? 'Gerenciar assinatura' : BETA_SUBSCRIPTION_CTA}
        </Btn>
      </View>
    </Card>
  );
}

/** Catálogo v2 usado pela carteira e pela rota `pass` quando a flag está ligada. */
export function CatalogSubscriptionScreen() {
  const nav = useNav();
  const gate = useBetaMoneyGate();
  const { palette } = useTheme();
  const { billingCatalog, loadBillingCatalog, seasonPass, seasonPassUnavailable, loadSeasonPass } =
    useApp();
  const [loading, setLoading] = useState(!billingCatalog);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (billingCatalog) {
      return;
    }
    let active = true;
    loadBillingCatalog()
      .then(() => {
        if (active) {
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [billingCatalog, loadBillingCatalog]);

  // O bootstrap traz só o entitlement (sem `offer`/`benefits`). A loja precisa
  // da oferta completa para exibir preço e liberar a compra: busca sob demanda.
  useEffect(() => {
    if (seasonPass?.offer || seasonPassUnavailable) {
      return;
    }
    void loadSeasonPass().catch(() => undefined);
  }, [loadSeasonPass, seasonPass?.offer, seasonPassUnavailable]);

  const retry = () => {
    setLoading(true);
    setFailed(false);
    loadBillingCatalog()
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  };

  if (loading) {
    return (
      <Page title="Assinatura">
        <LoadingState label="Buscando os planos do JOGA." variant="heroList" />
      </Page>
    );
  }
  if (failed || !billingCatalog) {
    return (
      <Page title="Assinatura">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar os planos"
          text="Verifique a conexão e tente novamente. Nenhuma cobrança foi feita."
          actions={
            <Btn tone="primary" onPress={retry}>
              Tentar novamente
            </Btn>
          }
        />
      </Page>
    );
  }

  const catalog = billingCatalog;
  const current = catalog.current_subscription;
  const plans = [...catalog.plans].sort(
    (left, right) => left.tickets_per_month - right.tickets_per_month,
  );
  const active = current ? isPaid(current.status) : false;
  const eliteLoading = !seasonPass && !seasonPassUnavailable;
  const eliteAvailable = Boolean(seasonPass?.purchase_available && seasonPass?.offer);
  const eliteEntryLabel = seasonPassEntryLabel({
    loading: eliteLoading,
    active: seasonPass?.active,
    status: catalog.current_season_pass?.status,
    available: seasonPassUnavailable ? Boolean(catalog.season_pass) : eliteAvailable,
  });
  const openPlan = (code: string) => {
    if (current && !active) {
      if (gate('catalog-manage')) {
        return;
      }
      nav.go('catalog-manage', { kind: 'subscription', id: current.id });
      return;
    }
    if (active) {
      nav.toast('Sua assinatura atual segue até o fim do mês. Gerencie a assinatura para mudar.');
      return;
    }
    if (gate('catalog-checkout')) {
      return;
    }
    nav.go('catalog-checkout', { kind: 'subscription', code });
  };

  return (
    <Page title="Assinatura">
      <CatalogHeader catalog={catalog} />
      <Notice tone="blue" icon="lock">
        {BETA_SUBSCRIPTION_NOTICE} {BETA_SUBSCRIPTION_DETAIL}
      </Notice>
      {current ? (
        <CurrentSubscriptionCard
          subscription={current}
          onManage={() => {
            if (!gate('catalog-manage')) {
              nav.go('catalog-manage', { kind: 'subscription', id: current.id });
            }
          }}
        />
      ) : null}
      <Row between>
        <Txt variant="h3">Planos</Txt>
        <Txt variant="tiny">{plans.length} planos mensais</Txt>
      </Row>
      {plans.length ? (
        plans.map((plan) => {
          const isCurrent = current?.plan_code === plan.code && active;
          return (
            <Card
              key={plan.code}
              onPress={() => openPlan(plan.code)}
              accessibilityLabel={`${plan.label}, ${cents(plan.pix_cents)} no Pix`}
            >
              <Row between>
                <Txt variant="h3">{plan.tickets_per_month} ingressos por mês</Txt>
                <Badge tone={isCurrent ? 'lime' : 'default'}>
                  {isCurrent ? 'ATUAL' : BETA_SUBSCRIPTION_BADGE}
                </Badge>
              </Row>
              <View style={{ marginTop: 8 }}>
                <Row between>
                  <Text style={{ fontSize: 13, color: palette.muted }}>Pix</Text>
                  <Txt variant="num" style={{ fontSize: 20 }}>
                    {cents(plan.pix_cents)}
                  </Txt>
                </Row>
                <Row between style={{ marginTop: 2 }}>
                  <Text style={{ fontSize: 13, color: palette.muted }}>Cartão 1x</Text>
                  <Txt variant="num" style={{ fontSize: 16 }}>
                    {cents(plan.card_1x_cents)}
                  </Txt>
                </Row>
              </View>
              <Txt variant="tiny" style={{ marginTop: 6 }}>
                Ingressos pessoais, entregues mês a mês, sem acumular.
              </Txt>
            </Card>
          );
        })
      ) : (
        <EmptyState
          title="Nenhum plano disponível"
          text="Os planos aparecem aqui quando estiverem à venda."
        />
      )}
      {active ? (
        <Notice tone="blue" icon="info">
          Um novo plano só pode ser aberto quando o atual terminar.
        </Notice>
      ) : null}
      {!seasonPassUnavailable || catalog.season_pass ? (
        <Card tone="blue" onPress={() => nav.go('season-pass')}>
          <Row between>
            <Txt variant="h3">Passe de Elite</Txt>
            <Badge tone={seasonPassEntryTone(eliteEntryLabel)}>{eliteEntryLabel}</Badge>
          </Row>
          <Txt variant="tiny" style={{ marginTop: 4 }}>
            {eliteLoading
              ? 'Buscando o Passe de Elite.'
              : seasonPass?.active
                ? `Ativo${seasonPass.expires_at ? ` até ${dateOnly(seasonPass.expires_at)}` : ''}.`
                : 'Recompensas e benefícios da temporada, em um pagamento só.'}
          </Txt>
          {seasonPass?.offer ? (
            <Txt variant="tiny" style={{ marginTop: 3 }}>
              Pix {cents(seasonPass.offer.pix_cents)} · cartão a partir de{' '}
              {cents(seasonPass.offer.card_1x_cents)}
            </Txt>
          ) : seasonPassUnavailable && catalog.season_pass ? (
            <Txt variant="tiny" style={{ marginTop: 3 }}>
              Pix {cents(catalog.season_pass.pix_cents)} · cartão a partir de{' '}
              {cents(catalog.season_pass.card_1x_cents)}
            </Txt>
          ) : null}
        </Card>
      ) : null}
      <Notice tone="blue" icon="lock">
        A franquia de cada mês é pessoal e não vira crédito. O crédito antigo continua válido.
      </Notice>
      <TextBtn go="wallet">Voltar aos ingressos</TextBtn>
    </Page>
  );
}

const SEASON_BENEFIT_ICONS = ['trophy', 'globe', 'lock', 'shield'] as const;

export function LegacySeasonPassScreen() {
  const nav = useNav();
  const gate = useBetaMoneyGate();
  const { palette } = useTheme();
  const { billingCatalog, loadBillingCatalog } = useApp();
  const [loading, setLoading] = useState(!billingCatalog);
  const [failed, setFailed] = useState(false);
  const [method, setMethod] = useState<CatalogPaymentMethod>('pix');
  const [installments, setInstallments] = useState(1);

  useEffect(() => {
    if (billingCatalog) {
      return;
    }
    let active = true;
    loadBillingCatalog()
      .then(() => {
        if (active) {
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [billingCatalog, loadBillingCatalog]);

  const retry = () => {
    setLoading(true);
    setFailed(false);
    loadBillingCatalog()
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  };

  if (loading) {
    return (
      <Page title="Passe de Elite">
        <LoadingState label="Buscando o Passe de Elite." variant="season" />
      </Page>
    );
  }
  if (failed || !billingCatalog) {
    return (
      <Page title="Passe de Elite">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar o Passe de Elite"
          text="Verifique a conexão e tente novamente. Nenhuma cobrança foi feita."
          actions={
            <Btn tone="primary" onPress={retry}>
              Tentar novamente
            </Btn>
          }
        />
      </Page>
    );
  }

  const catalog = billingCatalog;
  const product = catalog.season_pass;
  if (!product) {
    return (
      <Page title="Passe de Elite">
        <EmptyState
          title="Passe indisponível"
          text="O Passe de Elite desta temporada aparece aqui quando estiver à venda."
          actions={
            <Btn
              tone="primary"
              onPress={() => {
                if (!gate('pass-subscribe')) {
                  nav.go('pass');
                }
              }}
            >
              Ver assinatura
            </Btn>
          }
        />
      </Page>
    );
  }

  const current = catalog.current_season_pass;
  const cardOptions = availableCardInstallments(catalog, 'season_pass');
  const safeInstallments = method === 'pix' ? 1 : installments;
  const total = seasonPassPrice(product, method, safeInstallments);
  const parts = seasonPassInstallmentValues(product, method, safeInstallments);
  const choose = (nextMethod: CatalogPaymentMethod, nextInstallments = 1) => {
    setMethod(nextMethod);
    setInstallments(nextInstallments);
  };
  const buy = () => {
    nav.go('catalog-checkout', {
      kind: 'season_pass',
      method: safeInstallments > 1 ? 'card' : method,
      installments: safeInstallments,
    });
  };

  return (
    <Page title="Passe de Elite">
      <Card tone="ink">
        <Row between>
          <Badge tone="lime">TEMPORADA INTEIRA</Badge>
          <Badge>{product.months} MESES</Badge>
        </Row>
        <Txt
          variant="display"
          color="onInk"
          style={{ fontSize: 30, marginTop: 10, marginBottom: 4 }}
        >
          Sua temporada{'\n'}completa.
        </Txt>
        <Txt variant="tiny" color="softOnInk">
          Um pagamento só. Recompensas da temporada e benefícios do Passe de Elite.
        </Txt>
        <Txt variant="num" color="onInk" style={{ fontSize: 26, marginTop: 10 }}>
          {cents(product.pix_cents)}
        </Txt>
        <Txt variant="tiny" color="softOnInk">
          no Pix
        </Txt>
      </Card>
      <TextBtn onPress={() => nav.go('season-track')}>Ver recompensas da temporada</TextBtn>
      {current ? (
        <Card tone={isPaid(current.status) ? 'lime' : 'surface'}>
          <Row between>
            <Txt variant="h3">Seu passe</Txt>
            <Badge tone={seasonPassEntryTone(seasonPassEntryLabel({ status: current.status }))}>
              {seasonPassEntryLabel({ status: current.status })}
            </Badge>
          </Row>
          <Txt variant="tiny" style={{ marginTop: 4 }}>
            Ingressos usados: {current.tickets_redeemed}
          </Txt>
          {current.ends_at ? (
            <Txt variant="tiny" style={{ marginTop: 3 }}>
              Vale até {dateOnly(current.ends_at)}.
            </Txt>
          ) : null}
          <View style={{ marginTop: 12 }}>
            <Btn
              tone="ghost"
              onPress={() => nav.go('catalog-manage', { kind: 'season_pass', id: current.id })}
            >
              Gerenciar passe
            </Btn>
          </View>
        </Card>
      ) : null}
      <Card>
        <Txt variant="h3">O que vem junto</Txt>
        <View style={{ marginTop: 6 }}>
          {product.entitlements.map((code, index) => (
            <View
              key={`${code}-${index}`}
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 10,
                paddingVertical: 10,
                borderBottomWidth: index === product.entitlements.length - 1 ? 0 : 1,
                borderBottomColor: palette.line,
              }}
            >
              <Icon
                name={SEASON_BENEFIT_ICONS[index % SEASON_BENEFIT_ICONS.length]}
                size={16}
                color={palette.ink}
              />
              <Text style={{ flex: 1, fontSize: 14, fontWeight: '800', color: palette.ink }}>
                {entitlementLabel(code)}
              </Text>
            </View>
          ))}
          {product.entitlements.length === 0 ? (
            <Txt variant="tiny">Recompensas da temporada e benefícios do Passe de Elite.</Txt>
          ) : null}
        </View>
      </Card>
      <Card>
        <Txt variant="h3">Formas de pagamento</Txt>
        <ChipRow style={{ marginTop: 8 }}>
          <Chip on={method === 'pix'} tone="lime" onPress={() => choose('pix')}>
            Pix {cents(product.pix_cents)}
          </Chip>
          {cardOptions.map((option) => {
            const selected = method === 'card' && installments === option;
            const price = option === 1 ? product.card_1x_cents : product.card_3x_cents;
            return (
              <Chip key={option} on={selected} tone="lime" onPress={() => choose('card', option)}>
                Cartão {option}x {cents(price)}
              </Chip>
            );
          })}
        </ChipRow>
        <Txt variant="tiny" style={{ marginTop: 6 }}>
          {method === 'card' && safeInstallments > 1
            ? installmentValuesLabel(parts)
            : `Você paga ${cents(total)}.`}
        </Txt>
      </Card>
      {current && !isPaid(current.status) ? (
        <Btn
          tone="primary"
          onPress={() => nav.go('catalog-manage', { kind: 'season_pass', id: current.id })}
        >
          Continuar pagamento
        </Btn>
      ) : isPaid(current?.status) ? (
        <Notice tone="green" icon="check">
          O Passe de Elite desta temporada já está ativo. Aproveite até o fim dela.
        </Notice>
      ) : (
        <>
          <Btn tone="primary" onPress={buy}>
            Quero o Passe de Elite
          </Btn>
          <Notice tone="blue" icon="trophy">
            As recompensas do Passe de Elite são entregues na temporada. O Passe de Elite não
            substitui a assinatura mensal.
          </Notice>
        </>
      )}
      <TextBtn go="season">Voltar à temporada</TextBtn>
    </Page>
  );
}

function PaymentStatusBadge({ order }: { order: CheckoutOrder }) {
  const state = paymentState(orderStatus(order), order.payment.status);
  return (
    <Badge tone={state === 'paid' ? 'green' : state === 'pending' ? 'orange' : 'red'}>
      {paymentStateLabel(state)}
    </Badge>
  );
}

function OrderSummary({ order }: { order: CheckoutOrder }) {
  const title =
    order.kind === 'subscription'
      ? order.subscription.plan_label
      : catalogProductTitle('season_pass');
  const method = orderMethod(order);
  return (
    <Card>
      <Row between>
        <Txt variant="h3">{title}</Txt>
        <PaymentStatusBadge order={order} />
      </Row>
      <Row between style={{ marginTop: 10 }}>
        <Txt variant="tiny">{paymentMethodLabel(method.method, method.installments)}</Txt>
        <Txt variant="num" style={{ fontSize: 26 }}>
          {cents(orderAmount(order))}
        </Txt>
      </Row>
      {order.kind === 'subscription' ? (
        <Txt variant="tiny">
          {order.subscription.tickets_per_month} ingressos por mês, entregues mês a mês.
        </Txt>
      ) : (
        <Txt variant="tiny">Recompensas da temporada e benefícios do Passe de Elite.</Txt>
      )}
    </Card>
  );
}

function BetaSubscriptionCheckoutBlocked() {
  const nav = useNav();
  return (
    <Page title="Assinatura">
      <StateScreen
        icon="lock"
        title={BETA_SUBSCRIPTION_TITLE}
        text={`${BETA_SUBSCRIPTION_NOTICE} ${BETA_SUBSCRIPTION_DETAIL}`}
        actions={
          <Btn tone="primary" onPress={() => nav.go('wallet')}>
            Voltar aos ingressos
          </Btn>
        }
      />
    </Page>
  );
}

export function CatalogCheckoutScreen() {
  const nav = useNav();
  const { session, billingCatalog, loadBillingCatalog, loadWallet } = useApp();
  const kind: CatalogProductKind =
    nav.params.kind === 'season_pass' ? 'season_pass' : 'subscription';
  const subscriptionBlocked = kind === 'subscription';
  const code = typeof nav.params.code === 'string' ? nav.params.code : '';
  const initialMethod: CatalogPaymentMethod = nav.params.method === 'card' ? 'card' : 'pix';
  const initialInstallments =
    typeof nav.params.installments === 'number' && nav.params.installments > 1
      ? nav.params.installments
      : 1;
  const [method, setMethod] = useState<CatalogPaymentMethod>(initialMethod);
  const [installments, setInstallments] = useState(initialInstallments);
  const [order, setOrder] = useState<CheckoutOrder | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(!billingCatalog);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [buying, setBuying] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [terms, setTerms] = useState<TermsVersion | null>(null);
  const [termsReady, setTermsReady] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const orderRef = useRef<CheckoutOrder | null>(null);

  useEffect(() => {
    orderRef.current = order;
  }, [order]);

  const storedOrderKey = orderStoreKey(kind, code);
  const planProduct = billingCatalog?.plans.find((plan) => plan.code === code) ?? null;
  const seasonProduct = billingCatalog?.season_pass ?? null;
  const product = kind === 'subscription' ? planProduct : seasonProduct;

  const loadCatalog = useCallback(async () => {
    try {
      await loadBillingCatalog();
      setCatalogFailed(false);
    } catch {
      setCatalogFailed(true);
    } finally {
      setLoadingCatalog(false);
    }
  }, [loadBillingCatalog]);

  useEffect(() => {
    if (billingCatalog || !session) {
      return;
    }
    // Busca externa; o estado só muda no finally do helper, não neste corpo.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadCatalog();
  }, [billingCatalog, loadCatalog, session]);

  useEffect(() => {
    let active = true;
    api.legal
      .currentTerms()
      .then((result) => {
        if (active) {
          setTerms(result.terms);
        }
      })
      .catch(() => {
        if (active) {
          setTerms(null);
        }
      })
      .finally(() => {
        if (active) {
          setTermsReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!session) {
      return;
    }
    let active = true;
    (async () => {
      const storedId = await SecureStore.getItemAsync(storedOrderKey);
      if (!storedId) {
        if (active) {
          setRestoring(false);
        }
        return;
      }
      try {
        if (kind === 'subscription') {
          const raw = await api.billing.subscription(session.accessToken, storedId);
          const normalized = normalizeSubscriptionDetail(raw);
          const next: CheckoutOrder = {
            kind: 'subscription',
            subscription: normalized.subscription,
            payment: normalized.payment ?? {
              status: normalized.subscription.status,
              amount_cents: normalized.subscription.amount_cents,
              pix: null,
              checkout_url: null,
            },
          };
          const state = paymentState(next.subscription.status, next.payment.status);
          if (active && (state === 'pending' || state === 'paid')) {
            setMethod(next.subscription.payment_method === 'card' ? 'card' : 'pix');
            setInstallments(next.subscription.installments === 3 ? 3 : 1);
            setOrder(next);
          } else {
            await SecureStore.deleteItemAsync(storedOrderKey);
          }
        } else {
          const raw = await api.billing.seasonPass(session.accessToken, storedId);
          const normalized = normalizeSeasonPassDetail(raw);
          const next: CheckoutOrder = {
            kind: 'season_pass',
            seasonPass: normalized.seasonPass,
            payment: normalized.payment ?? {
              status: normalized.seasonPass.status,
              amount_cents: normalized.seasonPass.amount_cents,
              pix: null,
              checkout_url: null,
            },
          };
          const state = paymentState(next.seasonPass.status, next.payment.status);
          if (active && (state === 'pending' || state === 'paid')) {
            setMethod(next.seasonPass.payment_method === 'card' ? 'card' : 'pix');
            setInstallments(next.seasonPass.installments === 3 ? 3 : 1);
            setOrder(next);
          } else {
            await SecureStore.deleteItemAsync(storedOrderKey);
          }
        }
      } catch {
        await SecureStore.deleteItemAsync(storedOrderKey).catch(() => undefined);
      } finally {
        if (active) {
          setRestoring(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [kind, session, storedOrderKey]);

  const finishPaid = useCallback(async () => {
    await Promise.all([
      SecureStore.deleteItemAsync(storedOrderKey).catch(() => undefined),
      clearIdempotencyKeys(kind, code),
      loadBillingCatalog().catch(() => null),
      loadWallet().catch(() => null),
    ]);
  }, [code, kind, loadBillingCatalog, loadWallet, storedOrderKey]);

  const applyDetail = useCallback(
    (next: CheckoutOrder) => {
      orderRef.current = next;
      setOrder(next);
      if (paymentState(orderStatus(next), next.payment.status) === 'paid') {
        void finishPaid();
      }
    },
    [finishPaid],
  );

  const syncOrder = useCallback(async (): Promise<CheckoutOrder | null> => {
    const current = orderRef.current;
    if (!session || !current) {
      return null;
    }
    if (paymentState(orderStatus(current), current.payment.status) !== 'pending') {
      return current;
    }
    setRefreshing(true);
    try {
      if (current.kind === 'subscription') {
        const raw = await api.billing.syncSubscription(
          session.accessToken,
          current.subscription.id,
        );
        const normalized = normalizeSubscriptionDetail(raw, current.payment);
        const next: CheckoutOrder = {
          kind: 'subscription',
          subscription: normalized.subscription,
          payment: normalized.payment ?? current.payment,
        };
        applyDetail(next);
        return next;
      }
      const raw = await api.billing.syncSeasonPass(session.accessToken, current.seasonPass.id);
      const normalized = normalizeSeasonPassDetail(raw, current.payment);
      const next: CheckoutOrder = {
        kind: 'season_pass',
        seasonPass: normalized.seasonPass,
        payment: normalized.payment ?? current.payment,
      };
      applyDetail(next);
      return next;
    } catch {
      nav.toast('Não foi possível consultar o pagamento agora.');
      return null;
    } finally {
      setRefreshing(false);
    }
  }, [applyDetail, nav, session]);

  const syncRef = useRef(syncOrder);
  useEffect(() => {
    syncRef.current = syncOrder;
  }, [syncOrder]);

  useEffect(() => {
    if (!order || paymentState(orderStatus(order), order.payment.status) !== 'pending') {
      return;
    }
    const timer = setInterval(() => {
      void syncRef.current();
    }, 8000);
    return () => clearInterval(timer);
  }, [order]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void syncRef.current();
      }
    });
    return () => subscription.remove();
  }, []);

  const safeInstallments =
    method === 'pix'
      ? 1
      : availableCardInstallments(billingCatalog, kind).includes(installments)
        ? installments
        : 1;

  const currentPrice = (() => {
    if (kind === 'subscription') {
      return planProduct ? catalogPlanPrice(planProduct, method) : 0;
    }
    return seasonProduct ? seasonPassPrice(seasonProduct, method, safeInstallments) : 0;
  })();

  const create = async () => {
    if (!session || !product || buying) {
      return;
    }
    setBuying(true);
    setError(null);
    const requestKey = idempotencyStoreKey(kind, code, method, safeInstallments);
    try {
      let key = await SecureStore.getItemAsync(requestKey);
      if (!key) {
        key = newIdempotencyKey();
        await SecureStore.setItemAsync(requestKey, key);
      }
      if (kind === 'subscription') {
        const result = await api.billing.subscribe(
          session.accessToken,
          {
            product_code: code,
            payment_method: method,
            installments: 1,
            terms_version_id: terms?.id,
          },
          key,
        );
        await SecureStore.setItemAsync(storedOrderKey, result.subscription.id);
        const next: CheckoutOrder = {
          kind: 'subscription',
          subscription: result.subscription,
          payment:
            result.payment ??
            placeholderPayment(result.subscription.status, result.subscription.amount_cents),
        };
        applyDetail(next);
      } else {
        const result = await api.billing.buySeasonPass(
          session.accessToken,
          {
            product_code: seasonProduct?.code ?? code,
            payment_method: method,
            installments: safeInstallments,
            terms_version_id: terms?.id,
          },
          key,
        );
        await SecureStore.setItemAsync(storedOrderKey, result.season_pass.id);
        const next: CheckoutOrder = {
          kind: 'season_pass',
          seasonPass: result.season_pass,
          payment:
            result.payment ??
            placeholderPayment(result.season_pass.status, result.season_pass.amount_cents),
        };
        applyDetail(next);
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'payer_email_required') {
        nav.replace('payment-email');
        return;
      }
      if (cause instanceof ApiError && cause.code === 'idempotency_conflict') {
        await SecureStore.deleteItemAsync(
          idempotencyStoreKey(kind, code, method, safeInstallments),
        ).catch(() => undefined);
      }
      if (cause instanceof ApiError && cause.code === 'terms_not_accepted') {
        const refreshed = await api.legal.currentTerms().catch(() => null);
        if (refreshed) {
          setTerms(refreshed.terms);
        }
        setTermsAccepted(false);
        setError('Aceite a versão vigente dos Termos de uso para continuar.');
        return;
      }
      setError(friendlyError(cause, 'Não foi possível abrir a cobrança agora. Tente novamente.'));
    } finally {
      setBuying(false);
    }
  };

  const retryNewCharge = async () => {
    await SecureStore.deleteItemAsync(storedOrderKey).catch(() => undefined);
    await clearIdempotencyKeys(kind, code);
    orderRef.current = null;
    setOrder(null);
    setError(null);
  };

  const openCheckout = async (url: string | null) => {
    if (!url || !/^https?:\/\//i.test(url)) {
      nav.toast('O link de pagamento ainda não está pronto.');
      return;
    }
    try {
      await Linking.openURL(url);
    } catch {
      nav.toast('Não foi possível abrir o pagamento.');
    }
  };

  if (subscriptionBlocked) {
    return <BetaSubscriptionCheckoutBlocked />;
  }

  if ((loadingCatalog && !billingCatalog && session) || (restoring && session)) {
    return (
      <Page title={catalogProductTitle(kind)}>
        <LoadingState label="Preparando a cobrança." variant="cards" />
      </Page>
    );
  }
  if (catalogFailed) {
    return (
      <Page title={catalogProductTitle(kind)}>
        <StateScreen
          icon="wifi-off"
          title="Não foi possível abrir a cobrança"
          text="Verifique a conexão e tente novamente. Nenhuma cobrança foi feita."
          actions={
            <Btn
              tone="primary"
              onPress={() => {
                setLoadingCatalog(true);
                void loadCatalog();
              }}
            >
              Tentar novamente
            </Btn>
          }
        />
      </Page>
    );
  }
  if (!product) {
    return (
      <Page title={catalogProductTitle(kind)}>
        <EmptyState
          title="Oferta indisponível"
          text="Esta oferta não está à venda agora."
          actions={
            <Btn tone="primary" go={kind === 'season_pass' ? 'season-pass' : 'pass'}>
              Voltar
            </Btn>
          }
        />
      </Page>
    );
  }

  const state = order ? paymentState(orderStatus(order), order.payment.status) : 'pending';
  const orderPayment = order ? orderMethod(order) : null;
  const pix = order ? catalogPixParts(order.payment.pix) : null;
  const cardOptions = availableCardInstallments(billingCatalog, kind);
  const cardUrl =
    order?.payment.checkout_url && /^https?:\/\//i.test(order.payment.checkout_url)
      ? order.payment.checkout_url
      : null;
  const backTarget = kind === 'season_pass' ? 'season-pass' : 'pass';

  if (order) {
    return (
      <Page title={catalogProductTitle(kind)}>
        <OrderSummary order={order} />
        {state === 'pending' && orderPayment?.method === 'pix' ? (
          <PaymentPix
            payment={null}
            purchaseStatus={order.payment.status}
            amountCents={order.payment.amount_cents}
            onRefresh={() => void syncOrder()}
            refreshing={refreshing}
            copyPaste={pix?.copyPaste}
            qrImageBase64={pix?.qrImageBase64}
            qrImageUri={pix?.qrImageUri}
            expiresAt={order.payment.pix?.expires_at ?? null}
          />
        ) : null}
        {state === 'pending' && orderPayment?.method !== 'pix' ? (
          <Card>
            <Row between>
              <Txt variant="h3">Pagamento no cartão</Txt>
              <PaymentStatusBadge order={order} />
            </Row>
            <Txt variant="tiny" style={{ marginTop: 6 }}>
              Você finaliza no ambiente seguro do parceiro. O JOGA não pede nem guarda os dados do
              seu cartão.
            </Txt>
            {cardUrl ? (
              <Btn tone="primary" icon="wallet" onPress={() => void openCheckout(cardUrl)}>
                Abrir pagamento
              </Btn>
            ) : (
              <InlineNotice tone="orange" icon="alert" style={{ marginVertical: 8 }}>
                O link de pagamento ainda não está pronto. Tente novamente em instantes.
              </InlineNotice>
            )}
            <Btn tone="ghost" onPress={() => void syncOrder()} disabled={refreshing}>
              {refreshing ? 'Verificando…' : 'Já paguei'}
            </Btn>
          </Card>
        ) : null}
        {state === 'paid' ? (
          <>
            <Notice tone="green" icon="check">
              Pagamento confirmado. O Passe de Elite e as recompensas da temporada já estão na sua
              conta.
            </Notice>
            <Btn
              tone="primary"
              onPress={() => nav.replace('catalog-manage', { kind, id: orderId(order) })}
            >
              Ver meu Passe de Elite
            </Btn>
            <Btn
              tone="ghost"
              onPress={() => nav.go('catalog-receipt', { kind, id: orderId(order) })}
            >
              Ver recibo
            </Btn>
          </>
        ) : null}
        {state === 'expired' || state === 'failed' ? (
          <>
            <Notice tone="orange" icon="alert">
              O pagamento não foi concluído. Nenhuma cobrança foi ativada.
            </Notice>
            <Btn tone="primary" onPress={() => void retryNewCharge()}>
              Tentar novamente
            </Btn>
          </>
        ) : null}
        {state === 'pending' && orderPayment?.method === 'pix' ? (
          <Notice tone="blue" icon="lock">
            A tela atualiza sozinha. Se você pagar em outro aparelho, toque em Atualizar status.
          </Notice>
        ) : null}
        <Btn tone="ghost" go={backTarget}>
          Voltar
        </Btn>
      </Page>
    );
  }

  const productTitle = seasonProduct?.label ?? 'Passe de Elite';
  const productDescription = 'Recompensas da temporada e benefícios do Passe de Elite.';

  return (
    <Page title={catalogProductTitle(kind)}>
      <Card>
        <Row between>
          <Txt variant="h3">{productTitle}</Txt>
          <Badge tone="blue">TEMPORADA</Badge>
        </Row>
        <Row between style={{ marginTop: 10 }}>
          <Txt variant="tiny">Total</Txt>
          <Txt variant="num" style={{ fontSize: 28 }}>
            {cents(currentPrice)}
          </Txt>
        </Row>
        <Txt variant="tiny">{productDescription}</Txt>
      </Card>
      <Card>
        <Txt variant="h3">Como quer pagar</Txt>
        <ChipRow style={{ marginTop: 8 }}>
          <Chip on={method === 'pix'} tone="lime" onPress={() => setMethod('pix')}>
            Pix
          </Chip>
          {cardOptions.map((option) => {
            const selected = method === 'card' && safeInstallments === option;
            const price =
              kind === 'season_pass' && seasonProduct
                ? option === 1
                  ? seasonProduct.card_1x_cents
                  : seasonProduct.card_3x_cents
                : planProduct
                  ? catalogPlanPrice(planProduct, 'card')
                  : 0;
            return (
              <Chip
                key={option}
                on={selected}
                tone="lime"
                onPress={() => {
                  setMethod('card');
                  setInstallments(option);
                }}
              >
                Cartão {option}x {cents(price)}
              </Chip>
            );
          })}
        </ChipRow>
        {kind === 'season_pass' && method === 'card' && safeInstallments > 1 ? (
          <Txt variant="tiny" style={{ marginTop: 6 }}>
            {seasonProduct
              ? installmentValuesLabel(
                  seasonPassInstallmentValues(seasonProduct, method, safeInstallments),
                )
              : ''}
          </Txt>
        ) : (
          <Txt variant="tiny" style={{ marginTop: 6 }}>
            {method === 'pix'
              ? 'No Pix, você paga o valor cheio uma vez.'
              : 'No cartão, a cobrança é feita pelo parceiro de pagamento.'}
          </Txt>
        )}
      </Card>
      {terms ? (
        <Card>
          <Row between>
            <Txt variant="h3">Termos de uso</Txt>
            <Badge tone="blue">v{terms.version}</Badge>
          </Row>
          <Txt variant="tiny" style={{ marginTop: 6 }}>
            {terms.content}
          </Txt>
          <Check checked={termsAccepted} onChange={setTermsAccepted}>
            Li e aceito a versão vigente dos Termos de uso para esta compra.
          </Check>
        </Card>
      ) : null}
      {error ? (
        <Notice tone="orange" icon="alert">
          {error}
        </Notice>
      ) : null}
      <Btn
        tone="primary"
        onPress={() => void create()}
        disabled={buying || !termsReady || (!!terms && !termsAccepted)}
      >
        {buying
          ? 'Abrindo cobrança…'
          : `Continuar com ${paymentMethodLabel(method, safeInstallments)}`}
      </Btn>
      <Notice tone="blue" icon="lock">
        O Passe de Elite vale pela temporada inteira. As recompensas são entregues na temporada.
      </Notice>
      <Btn tone="ghost" go={backTarget}>
        Voltar
      </Btn>
    </Page>
  );
}

function DetailRows({ order }: { order: CheckoutOrder }) {
  if (order.kind === 'subscription') {
    return (
      <>
        <Kv label="Plano" value={order.subscription.plan_label} />
        <Kv label="Franquia" value={`${order.subscription.tickets_per_month} ingressos/mês`} />
        <Kv
          label="Forma"
          value={paymentMethodLabel(
            order.subscription.payment_method,
            order.subscription.installments,
          )}
        />
        <Kv
          label="Início"
          value={order.subscription.starts_at ? dateOnly(order.subscription.starts_at) : '—'}
        />
        <Kv
          label="Fim"
          value={order.subscription.ends_at ? dateOnly(order.subscription.ends_at) : '—'}
        />
        <Kv
          label="Pago em"
          value={order.subscription.paid_at ? shortDateTime(order.subscription.paid_at) : '—'}
        />
      </>
    );
  }
  return (
    <>
      <Kv label="Passe" value="Passe de Elite" />
      <Kv label="Ingressos usados" value={String(order.seasonPass.tickets_redeemed)} />
      <Kv
        label="Forma"
        value={paymentMethodLabel(order.seasonPass.payment_method, order.seasonPass.installments)}
      />
      <Kv
        label="Início"
        value={order.seasonPass.starts_at ? dateOnly(order.seasonPass.starts_at) : '—'}
      />
      <Kv label="Fim" value={order.seasonPass.ends_at ? dateOnly(order.seasonPass.ends_at) : '—'} />
      <Kv
        label="Pago em"
        value={order.seasonPass.paid_at ? shortDateTime(order.seasonPass.paid_at) : '—'}
      />
    </>
  );
}

function RefundValues({
  gross,
  fee,
  deduction,
  net,
  netLabel,
}: {
  gross: number;
  fee: number;
  deduction: number;
  net: number;
  netLabel: string;
}) {
  return (
    <View style={{ marginTop: 6 }}>
      <Kv label="Valor pago" value={cents(gross)} />
      <Kv label="Custos do pagamento" value={cents(fee)} />
      <Kv label="Descontos pelo uso" value={cents(deduction)} />
      <Kv label={netLabel} value={cents(net)} />
    </View>
  );
}

function RefundResultCard({ refund }: { refund: CatalogRefund }) {
  return (
    <Card tone="green">
      <Row between>
        <Txt variant="h3">Reembolso registrado</Txt>
        <Badge tone="green">{catalogStatusLabel(refund.status)}</Badge>
      </Row>
      <RefundValues
        gross={refund.gross_cents}
        fee={refund.fee_cents}
        deduction={refund.deduction_cents}
        net={refund.net_cents}
        netLabel="Valor devolvido"
      />
      {refund.refunded_at ? <Kv label="Quando" value={shortDateTime(refund.refunded_at)} /> : null}
      <Txt variant="tiny" style={{ marginTop: 6 }}>
        {refund.net_cents > 0
          ? 'O valor volta para o mesmo meio de pagamento.'
          : 'Não sobrou valor a devolver: o que foi usado consumiu o pagamento.'}
      </Txt>
    </Card>
  );
}

function RefundPanel({
  kind,
  id,
  hasResult,
  onRefunded,
}: {
  kind: CatalogProductKind;
  id: string;
  /** Já existe o resultado do POST; evita repetir os mesmos números. */
  hasResult?: boolean;
  onRefunded: (refund: CatalogRefund) => void;
}) {
  const { session } = useApp();
  const nav = useNav();
  const gate = useBetaMoneyGate();
  const [quote, setQuote] = useState<CatalogRefundQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(true);
  const [quoteError, setQuoteError] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [reason, setReason] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadQuote = useCallback(async () => {
    if (!session) {
      setQuoteLoading(false);
      return;
    }
    try {
      const next =
        kind === 'season_pass'
          ? await api.billing.seasonPassRefundQuote(session.accessToken, id)
          : await api.billing.subscriptionRefundQuote(session.accessToken, id);
      setQuote(next);
      setQuoteError(false);
    } catch {
      setQuoteError(true);
    } finally {
      setQuoteLoading(false);
    }
  }, [id, kind, session]);

  useEffect(() => {
    // Cotação sem efeitos colaterais; o estado muda só depois da resposta.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadQuote();
  }, [loadQuote]);

  useScreenFocus('catalog-manage', () => {
    void loadQuote();
  });

  const request = async () => {
    if (!session || busy) {
      return;
    }
    if (gate('catalog-refund')) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const refund =
        kind === 'season_pass'
          ? await api.billing.refundSeasonPass(
              session.accessToken,
              id,
              reason.trim() || 'pedido_do_jogador',
            )
          : await api.billing.refundSubscription(
              session.accessToken,
              id,
              reason.trim() || 'pedido_do_jogador',
            );
      setSubmitted(true);
      onRefunded(refund);
      await loadQuote();
    } catch (cause) {
      setError(
        friendlyError(cause, 'Não foi possível pedir o reembolso agora. Nada foi alterado.'),
      );
    } finally {
      setBusy(false);
    }
  };

  if (quoteLoading) {
    return (
      <Card>
        <Row between>
          <Txt variant="h3">Pedir reembolso</Txt>
          <Badge>CONFERINDO</Badge>
        </Row>
        <Txt variant="tiny" style={{ marginTop: 6 }}>
          Calculando o valor que volta para você.
        </Txt>
        <Btn tone="danger" disabled>
          Calculando…
        </Btn>
      </Card>
    );
  }

  if (quoteError || !quote) {
    return (
      <Card>
        <Row between>
          <Txt variant="h3">Pedir reembolso</Txt>
          <Badge tone="orange">INDISPONÍVEL</Badge>
        </Row>
        <Txt variant="tiny" style={{ marginTop: 6 }}>
          {submitted
            ? 'Reembolso registrado. Não foi possível atualizar o valor agora.'
            : 'Não foi possível consultar o valor agora. Nada foi alterado.'}
        </Txt>
        <Btn
          tone="ghost"
          onPress={() => {
            setQuoteLoading(true);
            setQuoteError(false);
            void loadQuote();
          }}
        >
          Tentar novamente
        </Btn>
        <TextBtn muted onPress={() => nav.go('support')}>
          Prefiro falar com o suporte
        </TextBtn>
      </Card>
    );
  }

  if (quote.status !== 'quoted') {
    const tone =
      quote.status === 'processed' ? 'green' : quote.status === 'failed' ? 'orange' : 'surface';
    const badgeTone =
      quote.status === 'processed' ? 'green' : quote.status === 'failed' ? 'red' : 'orange';
    const note =
      quote.status === 'processed'
        ? 'O reembolso já foi registrado.'
        : quote.status === 'pending'
          ? 'O reembolso está em andamento.'
          : 'O reembolso não foi concluído. Fale com o suporte.';
    return (
      <Card tone={tone}>
        <Row between>
          <Txt variant="h3">Reembolso</Txt>
          <Badge tone={badgeTone}>{refundQuoteStatusLabel(quote.status)}</Badge>
        </Row>
        {hasResult ? (
          <Txt variant="tiny" style={{ marginTop: 6 }}>
            O valor acima já foi atualizado.
          </Txt>
        ) : (
          <RefundValues
            gross={quote.gross_cents}
            fee={quote.fee_cents}
            deduction={quote.deduction_cents}
            net={quote.net_cents}
            netLabel={refundNetLabel(quote.status)}
          />
        )}
        <Txt variant="tiny" style={{ marginTop: 6 }}>
          {note}
        </Txt>
        <TextBtn muted onPress={() => nav.go('support')}>
          Falar com o suporte
        </TextBtn>
      </Card>
    );
  }

  const canRequest = refundQuoteCanRequest(quote);
  const unavailable = quote.refund_enabled
    ? refundUnavailableLabel(quote.unavailable_reason)
    : refundUnavailableLabel('refund_disabled');

  return (
    <Card>
      <Row between>
        <Txt variant="h3">Pedir reembolso</Txt>
        <Badge tone={canRequest ? 'orange' : 'default'}>
          {canRequest ? 'SÓ O NÃO USADO' : 'INDISPONÍVEL'}
        </Badge>
      </Row>
      <Txt variant="tiny" style={{ marginTop: 6 }}>
        O valor é calculado pelo JOGA de acordo com o que você já usou. O que foi usado continua
        cobrado.
      </Txt>
      {quote.window_ends_at || canRequest ? (
        <Txt variant="tiny" style={{ marginTop: 4 }}>
          {refundWindowCopy(quote.window_ends_at)}
        </Txt>
      ) : null}
      <RefundValues
        gross={quote.gross_cents}
        fee={quote.fee_cents}
        deduction={quote.deduction_cents}
        net={quote.net_cents}
        netLabel={refundNetLabel(quote.status)}
      />
      {!canRequest ? (
        <InlineNotice tone="orange" icon="info" style={{ marginTop: 10 }}>
          {unavailable}
        </InlineNotice>
      ) : submitted ? (
        <InlineNotice tone="green" icon="check" style={{ marginTop: 10 }}>
          Reembolso registrado. Atualizando o valor.
        </InlineNotice>
      ) : (
        <>
          <Field label="Motivo (opcional)">
            <Input
              value={reason}
              onChangeText={setReason}
              maxLength={280}
              placeholder="Conte o que aconteceu"
            />
          </Field>
          <Check checked={consent} onChange={setConsent}>
            Entendi que o valor acima considera o que já foi usado e que o pedido não pode ser
            desfeito.
          </Check>
          {error ? (
            <InlineNotice tone="orange" icon="alert" style={{ marginTop: 8 }}>
              {error}
            </InlineNotice>
          ) : null}
          <Btn tone="danger" onPress={() => void request()} disabled={!consent || busy}>
            {busy ? 'Pedindo…' : 'Pedir reembolso'}
          </Btn>
        </>
      )}
      <TextBtn muted onPress={() => nav.go('support')}>
        Prefiro falar com o suporte
      </TextBtn>
    </Card>
  );
}

export function CatalogManageScreen() {
  const nav = useNav();
  const { session, billingCatalog, loadBillingCatalog } = useApp();
  const kind: CatalogProductKind =
    nav.params.kind === 'season_pass' ? 'season_pass' : 'subscription';
  const id = typeof nav.params.id === 'string' ? nav.params.id : '';
  const [order, setOrder] = useState<CheckoutOrder | null>(null);
  const [loading, setLoading] = useState(Boolean(session && id));
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState<string | null>(
    session && id ? null : 'Registro indisponível.',
  );

  const load = useCallback(async () => {
    if (!session || !id) {
      return null;
    }
    if (kind === 'subscription') {
      const raw = await api.billing.subscription(session.accessToken, id);
      const normalized = normalizeSubscriptionDetail(raw);
      const next: CheckoutOrder = {
        kind: 'subscription',
        subscription: normalized.subscription,
        payment: normalized.payment ?? {
          status: normalized.subscription.status,
          amount_cents: normalized.subscription.amount_cents,
          pix: null,
          checkout_url: null,
        },
      };
      setOrder(next);
      return next;
    }
    const raw = await api.billing.seasonPass(session.accessToken, id);
    const normalized = normalizeSeasonPassDetail(raw);
    const next: CheckoutOrder = {
      kind: 'season_pass',
      seasonPass: normalized.seasonPass,
      payment: normalized.payment ?? {
        status: normalized.seasonPass.status,
        amount_cents: normalized.seasonPass.amount_cents,
        pix: null,
        checkout_url: null,
      },
    };
    setOrder(next);
    return next;
  }, [id, kind, session]);

  useEffect(() => {
    let active = true;
    // O carregamento é a sincronização com o serviço; o estado só muda depois
    // da resposta, mas a regra não distingue o await interno.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
      .then(() => {
        if (active) {
          setFailure(null);
        }
      })
      .catch(() => {
        if (active) {
          setFailure('Não foi possível carregar os detalhes. Tente novamente.');
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [load]);

  useEffect(() => {
    if (!billingCatalog) {
      loadBillingCatalog().catch(() => undefined);
    }
  }, [billingCatalog, loadBillingCatalog]);

  useScreenFocus('catalog-manage', () => {
    void load().catch(() => undefined);
  });

  const sync = async () => {
    if (!session || !order || refreshing) {
      return;
    }
    setRefreshing(true);
    try {
      if (order.kind === 'subscription') {
        const raw = await api.billing.syncSubscription(session.accessToken, order.subscription.id);
        const normalized = normalizeSubscriptionDetail(raw, order.payment);
        const next: CheckoutOrder = {
          kind: 'subscription',
          subscription: normalized.subscription,
          payment: normalized.payment ?? order.payment,
        };
        setOrder(next);
        if (isPaid(orderStatus(next))) {
          void loadBillingCatalog().catch(() => undefined);
        }
        return;
      }
      const raw = await api.billing.syncSeasonPass(session.accessToken, order.seasonPass.id);
      const normalized = normalizeSeasonPassDetail(raw, order.payment);
      const next: CheckoutOrder = {
        kind: 'season_pass',
        seasonPass: normalized.seasonPass,
        payment: normalized.payment ?? order.payment,
      };
      setOrder(next);
      if (isPaid(orderStatus(next))) {
        void loadBillingCatalog().catch(() => undefined);
      }
    } catch {
      nav.toast('Não foi possível atualizar o status agora.');
    } finally {
      setRefreshing(false);
    }
  };

  if (loading) {
    return (
      <Page title={catalogProductTitle(kind)}>
        <LoadingState label="Buscando os detalhes." variant="cards" />
      </Page>
    );
  }
  if (failure || !order) {
    return (
      <Page title={catalogProductTitle(kind)}>
        <StateScreen
          icon="wifi-off"
          title="Detalhes indisponíveis"
          text={failure ?? 'Não foi possível carregar os detalhes.'}
          actions={
            <>
              <Btn
                tone="primary"
                onPress={() => {
                  setLoading(true);
                  setFailure(null);
                  load()
                    .catch(() =>
                      setFailure('Não foi possível carregar os detalhes. Tente novamente.'),
                    )
                    .finally(() => setLoading(false));
                }}
              >
                Tentar novamente
              </Btn>
              <Btn tone="ghost" go="wallet">
                Voltar aos ingressos
              </Btn>
            </>
          }
        />
      </Page>
    );
  }

  const state = paymentState(orderStatus(order), order.payment.status);
  return (
    <Page title={catalogProductTitle(kind)}>
      <Card tone={state === 'paid' ? 'lime' : 'surface'}>
        <Row between>
          <Txt variant="h3">
            {order.kind === 'subscription' ? order.subscription.plan_label : 'Passe de Elite'}
          </Txt>
          <Badge tone={state === 'paid' ? 'lime' : state === 'pending' ? 'orange' : 'red'}>
            {catalogStatusLabel(orderStatus(order))}
          </Badge>
        </Row>
        <View style={{ marginTop: 6 }}>
          <DetailRows order={order} />
          <Kv label="Total" value={cents(orderAmount(order))} />
        </View>
        {state === 'pending' ? (
          <Btn tone="ghost" onPress={() => void sync()} disabled={refreshing}>
            {refreshing ? 'Verificando…' : 'Verificar pagamento'}
          </Btn>
        ) : null}
      </Card>
      {order.kind === 'subscription' && order.subscription.cycles?.length ? (
        <Card>
          <Txt variant="h3">Meses</Txt>
          {order.subscription.cycles?.map((cycle) => (
            <Kv
              key={`${cycle.month_index}-${cycle.period}`}
              label={`Mês ${cycle.month_index} · ${cycle.period}`}
              value={`${cycle.tickets} ingressos · ${cycleStatusLabel(cycle.status)}${
                cycle.delivered_at ? ` · ${dateOnly(cycle.delivered_at)}` : ''
              }`}
            />
          ))}
        </Card>
      ) : null}
      {state === 'paid' ? (
        <Btn tone="ghost" onPress={() => nav.go('catalog-receipt', { kind, id: orderId(order) })}>
          Ver recibo
        </Btn>
      ) : null}
      <Notice tone="blue" icon="info">
        {kind === 'subscription'
          ? 'A franquia é mensal e não acumula. O crédito antigo continua válido.'
          : 'As recompensas do Passe de Elite são entregues na temporada.'}
      </Notice>
      <Btn tone="ghost" go={kind === 'season_pass' ? 'season-pass' : 'pass'}>
        Voltar
      </Btn>
    </Page>
  );
}

export function CatalogReceiptScreen() {
  const nav = useNav();
  const { session } = useApp();
  const kind: CatalogProductKind =
    nav.params.kind === 'season_pass' ? 'season_pass' : 'subscription';
  const id = typeof nav.params.id === 'string' ? nav.params.id : '';
  const [receipt, setReceipt] = useState<CatalogReceipt | null>(null);
  const [loading, setLoading] = useState(Boolean(session && id));
  const [failure, setFailure] = useState<string | null>(
    session && id ? null : 'Recibo indisponível.',
  );

  useEffect(() => {
    if (!session || !id) {
      return;
    }
    let active = true;
    const request =
      kind === 'season_pass'
        ? api.billing.seasonPassReceipt(session.accessToken, id)
        : api.billing.subscriptionReceipt(session.accessToken, id);
    request
      .then((result) => {
        if (active) {
          setReceipt(result);
          setFailure(null);
        }
      })
      .catch((cause) => {
        if (!active) {
          return;
        }
        setFailure(
          cause instanceof ApiError && cause.code === 'receipt_not_available'
            ? 'O recibo aparece depois da confirmação do pagamento.'
            : 'Não foi possível carregar o recibo. Tente novamente.',
        );
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [id, kind, session]);

  if (loading) {
    return (
      <Page title="Recibo">
        <LoadingState label="Buscando o recibo." variant="cards" />
      </Page>
    );
  }
  if (!receipt) {
    return (
      <Page title="Recibo">
        <StateScreen
          icon="wallet"
          title="Recibo indisponível"
          text={failure ?? 'Não foi possível carregar o recibo.'}
          actions={
            <>
              <Btn tone="primary" onPress={() => nav.go('catalog-manage', { kind, id })}>
                Voltar à compra
              </Btn>
              <Btn tone="ghost" back>
                Voltar
              </Btn>
            </>
          }
        />
      </Page>
    );
  }

  const title = receipt.plan_label ?? receipt.product_label ?? receipt.description ?? 'Compra JOGA';
  return (
    <Page title="Recibo">
      <Card tone="ink">
        <Badge tone="lime">RECIBO INTERNO</Badge>
        {receipt.amount_cents != null ? (
          <Txt
            variant="display"
            color="onInk"
            style={{ fontSize: 28, marginTop: 10, marginBottom: 4 }}
          >
            {cents(receipt.amount_cents)}
          </Txt>
        ) : null}
        <Txt variant="tiny" color="softOnInk">
          {title}
          {receipt.paid_at ? ` · pago em ${shortDateTime(receipt.paid_at)}` : ''}
        </Txt>
      </Card>
      <Card>
        <Kv label="Item" value={title} />
        {receipt.payment_method ? (
          <Kv
            label="Forma"
            value={paymentMethodLabel(receipt.payment_method, receipt.installments ?? 1)}
          />
        ) : null}
        {kind === 'subscription' && receipt.tickets_per_month != null ? (
          <Kv label="Franquia" value={`${receipt.tickets_per_month} ingressos/mês`} />
        ) : null}
        {kind === 'subscription' && receipt.tickets != null ? (
          <Kv label="Ingressos" value={String(receipt.tickets)} />
        ) : null}
        {receipt.amount_cents != null ? (
          <Kv label="Valor pago" value={cents(receipt.amount_cents)} />
        ) : null}
        {receipt.starts_at ? <Kv label="Início" value={dateOnly(receipt.starts_at)} /> : null}
        {receipt.ends_at ? <Kv label="Fim" value={dateOnly(receipt.ends_at)} /> : null}
        {receipt.paid_at ? (
          <Kv label="Data do pagamento" value={shortDateTime(receipt.paid_at)} />
        ) : null}
        {receipt.issued_at ? <Kv label="Emissão" value={shortDateTime(receipt.issued_at)} /> : null}
        {receipt.receipt_id ? <Kv label="Identificador" value={receipt.receipt_id} /> : null}
        {receipt.status ? <Kv label="Situação" value={catalogStatusLabel(receipt.status)} /> : null}
      </Card>
      <Notice tone="blue" icon="info">
        Recibo interno, sem documento fiscal. Comprova a compra no JOGA.
      </Notice>
      <Btn tone="ghost" onPress={() => nav.go('catalog-manage', { kind, id })}>
        Voltar
      </Btn>
    </Page>
  );
}

export function MonetizationScreen() {
  const nav = useNav();
  const { palette } = useTheme();
  return (
    <Page title="Monetização">
      <Row between>
        <Txt variant="h3">Requisições</Txt>
        <Badge>1</Badge>
      </Row>
      <CardList>
        <ListRow last onPress={() => nav.go('refunds')}>
          <ListIcon icon="wallet" />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>Reembolso</Text>
            <Text style={{ fontSize: 13, color: palette.muted }}>
              Pedir devolução do que não foi usado
            </Text>
          </View>
          <Text style={{ color: palette.muted }}>›</Text>
        </ListRow>
      </CardList>
      <Notice tone="blue" icon="info">
        O valor é calculado conforme o que já foi usado. Nada é estimado no app.
      </Notice>
    </Page>
  );
}

function refundEligible(status: string, paidAt: string | null): boolean {
  const value = status.toUpperCase();
  return Boolean(paidAt) || value === 'ACTIVE' || value === 'PAID' || value === 'APPROVED';
}

export function RefundsScreen() {
  const { billingCatalog, loadBillingCatalog } = useApp();
  const [loading, setLoading] = useState(!billingCatalog);
  const [failed, setFailed] = useState(false);
  const [results, setResults] = useState<Record<string, CatalogRefund>>({});

  useEffect(() => {
    if (billingCatalog) {
      return;
    }
    let active = true;
    loadBillingCatalog()
      .then(() => {
        if (active) {
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [billingCatalog, loadBillingCatalog]);

  if (loading && !billingCatalog) {
    return (
      <Page title="Reembolso">
        <LoadingState label="Buscando suas compras." variant="cards" />
      </Page>
    );
  }
  if (failed || !billingCatalog) {
    return (
      <Page title="Reembolso">
        <StateScreen
          icon="wifi-off"
          title="Compras indisponíveis"
          text="Não foi possível carregar suas compras agora. Nada foi alterado."
          actions={
            <Btn
              tone="primary"
              onPress={() => {
                setLoading(true);
                setFailed(false);
                loadBillingCatalog()
                  .catch(() => setFailed(true))
                  .finally(() => setLoading(false));
              }}
            >
              Tentar novamente
            </Btn>
          }
        />
      </Page>
    );
  }

  const entries: {
    kind: CatalogProductKind;
    id: string;
    title: string;
    sub: string;
  }[] = [];
  const subscription = billingCatalog.current_subscription;
  if (subscription && refundEligible(subscription.status, subscription.paid_at)) {
    entries.push({
      kind: 'subscription',
      id: subscription.id,
      title: subscription.plan_label,
      sub: 'Assinatura atual',
    });
  }
  const seasonPass = billingCatalog.current_season_pass;
  if (seasonPass && refundEligible(seasonPass.status, seasonPass.paid_at)) {
    entries.push({
      kind: 'season_pass',
      id: seasonPass.id,
      title: 'Passe de Elite',
      sub: 'Passe de Elite atual',
    });
  }

  if (!entries.length) {
    return (
      <Page title="Reembolso">
        <EmptyState
          title="Nenhuma compra para reembolso"
          text="Quando houver uma compra paga, ela aparece aqui com o valor calculado pelo JOGA."
        />
      </Page>
    );
  }

  return (
    <Page title="Reembolso">
      <Notice tone="blue" icon="info">
        Você pode pedir reembolso em até 7 dias úteis após o pagamento. O valor aparece antes do
        consentimento.
      </Notice>
      {entries.map((entry) => (
        <View key={`${entry.kind}-${entry.id}`} style={{ gap: 10 }}>
          <Card>
            <Row between>
              <Txt variant="h3">{entry.title}</Txt>
              <Badge tone="green">PAGO</Badge>
            </Row>
            <Txt variant="tiny" style={{ marginTop: 4 }}>
              {entry.sub}
            </Txt>
          </Card>
          {results[entry.id] ? <RefundResultCard refund={results[entry.id]} /> : null}
          <RefundPanel
            kind={entry.kind}
            id={entry.id}
            hasResult={Boolean(results[entry.id])}
            onRefunded={(result) => {
              setResults((previous) => ({ ...previous, [entry.id]: result }));
              void loadBillingCatalog().catch(() => undefined);
            }}
          />
        </View>
      ))}
      <TextBtn go="monetization">Voltar</TextBtn>
    </Page>
  );
}

function SeasonPassRoute() {
  const { seasonPassUnavailable } = useApp();
  // Demo atrás da main: sem `/me/season-pass`, mantém a tela legada sem erro técnico.
  return seasonPassUnavailable ? <LegacySeasonPassScreen /> : <SeasonPassScreen />;
}

export const catalogScreens: ScreenDef[] = [
  { id: 'season-pass', tab: 'jogar', parent: 'season', render: () => <SeasonPassRoute /> },
  { id: 'catalog-checkout', tab: 'perfil', render: () => <CatalogCheckoutScreen /> },
  { id: 'catalog-manage', tab: 'perfil', render: () => <CatalogManageScreen /> },
  { id: 'catalog-receipt', tab: 'perfil', render: () => <CatalogReceiptScreen /> },
  { id: 'monetization', tab: 'perfil', render: () => <MonetizationScreen /> },
  { id: 'refunds', tab: 'perfil', render: () => <RefundsScreen /> },
];
