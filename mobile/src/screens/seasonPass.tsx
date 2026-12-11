import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { api, ApiError, newIdempotencyKey } from '../api/client';
import type { CatalogPayment, SeasonPassOffer, TermsVersion } from '../api/types';
import { useApp } from '../state/app';
import { useNav, useTheme } from '../state/context';
import { useScreenFocus } from '../state/useScreenFocus';
import {
  levelPercent,
  levelProgressLabel,
  seasonSnapshot,
  trailSummary,
} from '../state/trailSummary';
import {
  catalogPixParts,
  installmentValuesLabel,
  paymentMethodLabel,
  seasonPassInstallmentValues,
  seasonPassPrice,
} from '../ui/catalog';
import { cents, dateOnly, number } from '../ui/datetime';
import { Muted, ScreenHero, SectionTitle } from '../ui/editorial';
import {
  Badge,
  Btn,
  Card,
  Check,
  Chip,
  ChipRow,
  InlineNotice,
  Kv,
  LoadingState,
  Notice,
  Page,
  Progress,
  Row,
  StateScreen,
  TextBtn,
  Txt,
} from '../ui/kit';
import { PaymentPix, paymentState, paymentStateLabel } from '../ui/PaymentPix';
import { PassBenefitList } from '../ui/PassBenefitList';
import {
  seasonPassAvailability,
  seasonPassEntryTone,
  seasonPassPurchaseErrorCopy,
  seasonPassSourceLabel,
  seasonPassStatusLabel,
  SEASON_PASS_UNAVAILABLE_COPY,
} from '../ui/seasonPass';
import { Text } from '../ui/text';

const KEY_PREFIX = 'joga.elite.key';

function purchaseKey(method: 'pix' | 'card', installments: number): string {
  return `${KEY_PREFIX}.${method}.${installments}`;
}

/** Passe ativo encerra a compra; a próxima temporada começa com chave nova. */
async function clearPurchaseKeys(): Promise<void> {
  await Promise.all(
    [
      SecureStore.deleteItemAsync(purchaseKey('pix', 1)),
      SecureStore.deleteItemAsync(purchaseKey('card', 1)),
      SecureStore.deleteItemAsync(purchaseKey('card', 3)),
    ].map((task) => task.catch(() => undefined)),
  );
}

type EliteOrder = {
  payment: CatalogPayment;
  status: string;
  method: 'pix' | 'card';
  installments: number;
};

function OfferCard({
  offer,
  method,
  installments,
  onChoose,
}: {
  offer: SeasonPassOffer;
  method: 'pix' | 'card';
  installments: number;
  onChoose: (method: 'pix' | 'card', installments?: number) => void;
}) {
  const safeInstallments = method === 'card' ? installments : 1;
  const total = seasonPassPrice(offer, method, safeInstallments);
  const parts = seasonPassInstallmentValues(offer, method, safeInstallments);
  const pieces =
    offer.months > 0
      ? `${offer.label} · ${offer.months} ${offer.months === 1 ? 'mês' : 'meses'}${
          offer.tickets_included > 0 ? ` · ${offer.tickets_included} ingressos inclusos` : ''
        }`
      : offer.label;
  return (
    <Card>
      <Row between>
        <Txt variant="h3">Comprar o Passe de Elite</Txt>
        <Badge tone="blue">TEMPORADA</Badge>
      </Row>
      <Txt variant="tiny" style={{ marginTop: 4 }}>
        {pieces}
      </Txt>
      <ChipRow style={{ marginTop: 12 }}>
        <Chip on={method === 'pix'} tone="lime" onPress={() => onChoose('pix')}>
          Pix {cents(offer.pix_cents)}
        </Chip>
        <Chip
          on={method === 'card' && safeInstallments === 1}
          tone="lime"
          onPress={() => onChoose('card', 1)}
        >
          Cartão 1x {cents(offer.card_1x_cents)}
        </Chip>
        {offer.card_3x_cents > 0 ? (
          <Chip
            on={method === 'card' && safeInstallments === 3}
            tone="lime"
            onPress={() => onChoose('card', 3)}
          >
            Cartão 3x {cents(offer.card_3x_cents)}
          </Chip>
        ) : null}
      </ChipRow>
      <Txt variant="tiny" style={{ marginTop: 6 }}>
        {method === 'card' && safeInstallments > 1
          ? installmentValuesLabel(parts)
          : `Você paga ${cents(total)}.`}
      </Txt>
    </Card>
  );
}

function OrderCard({
  order,
  refreshing,
  onRefresh,
  onRetry,
}: {
  order: EliteOrder;
  refreshing: boolean;
  onRefresh: () => void;
  onRetry: () => void;
}) {
  const state = paymentState(order.status, order.payment.status);
  const pix = catalogPixParts(order.payment.pix);
  const cardUrl =
    order.payment.checkout_url && /^https?:\/\//i.test(order.payment.checkout_url)
      ? order.payment.checkout_url
      : null;

  const openCheckout = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      // O botão continua visível; o jogador pode tentar de novo.
    }
  };

  if (state === 'pending' && order.method === 'pix') {
    return (
      <>
        <PaymentPix
          payment={null}
          purchaseStatus={order.payment.status}
          amountCents={order.payment.amount_cents}
          onRefresh={onRefresh}
          refreshing={refreshing}
          copyPaste={pix.copyPaste}
          qrImageBase64={pix.qrImageBase64}
          qrImageUri={pix.qrImageUri}
          expiresAt={order.payment.pix?.expires_at ?? null}
        />
        <Notice tone="blue" icon="lock">
          A tela atualiza sozinha. Se você pagar em outro aparelho, toque em Atualizar status.
        </Notice>
      </>
    );
  }

  if (state === 'pending') {
    return (
      <Card>
        <Row between>
          <Txt variant="h3">Pagamento no cartão</Txt>
          <Badge tone="orange">{paymentStateLabel(state)}</Badge>
        </Row>
        <Txt variant="tiny" style={{ marginTop: 6 }}>
          Você finaliza no ambiente seguro do parceiro. O JOGA não pede nem guarda os dados do seu
          cartão.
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
        <Btn tone="ghost" onPress={onRefresh} disabled={refreshing}>
          {refreshing ? 'Verificando…' : 'Já paguei'}
        </Btn>
      </Card>
    );
  }

  if (state === 'paid') {
    return (
      <Notice tone="green" icon="check">
        Pagamento confirmado. Estamos liberando o Passe de Elite na sua conta.
      </Notice>
    );
  }

  return (
    <>
      <Notice tone="orange" icon="alert">
        O pagamento não foi concluído. Nenhuma cobrança foi ativada.
      </Notice>
      <Btn tone="primary" onPress={onRetry}>
        Tentar novamente
      </Btn>
    </>
  );
}

export function SeasonPassScreen() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, progress, seasonPass, track, loadSeasonPass, loadWallet } = useApp();
  const [loading, setLoading] = useState(!seasonPass);
  const [failed, setFailed] = useState(false);
  const [method, setMethod] = useState<'pix' | 'card'>('pix');
  const [installments, setInstallments] = useState(1);
  const [order, setOrder] = useState<EliteOrder | null>(null);
  const [buying, setBuying] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [terms, setTerms] = useState<TermsVersion | null>(null);
  const [termsReady, setTermsReady] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);

  const refreshPass = useCallback(
    async (silent: boolean) => {
      setRefreshing(true);
      try {
        const next = await loadSeasonPass();
        if (next?.active) {
          setOrder(null);
          setError(null);
          void clearPurchaseKeys();
          void loadWallet().catch(() => null);
          return;
        }
        if (next) {
          setOrder((current) => (current ? { ...current, status: next.status } : current));
        }
        if (!silent) {
          nav.toast('O pagamento ainda não foi confirmado.');
        }
      } catch {
        if (!silent) {
          nav.toast('Não foi possível consultar o pagamento agora.');
        }
      } finally {
        setRefreshing(false);
      }
    },
    [loadSeasonPass, loadWallet, nav],
  );

  const retry = () => {
    setLoading(true);
    setFailed(false);
    loadSeasonPass()
      .then(() => setFailed(false))
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  };

  const detailRequested = useRef(false);

  useEffect(() => {
    // O bootstrap hidrata o entitlement sem `offer`/`benefits`. O detalhe
    // completo (preço e benefícios) é buscado uma vez ao abrir a tela.
    if (detailRequested.current || seasonPass?.offer || (seasonPass?.benefits?.length ?? 0) > 0) {
      return;
    }
    detailRequested.current = true;
    let active = true;
    loadSeasonPass()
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
  }, [loadSeasonPass, seasonPass]);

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

  const refreshRef = useRef(refreshPass);
  useEffect(() => {
    refreshRef.current = refreshPass;
  }, [refreshPass]);

  useEffect(() => {
    if (!order || paymentState(order.status, order.payment.status) !== 'pending') {
      return;
    }
    const timer = setInterval(() => {
      void refreshRef.current(true);
    }, 8000);
    return () => clearInterval(timer);
  }, [order]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void refreshRef.current(true);
      }
    });
    return () => subscription.remove();
  }, []);

  useScreenFocus('season-pass', () => {
    void loadSeasonPass().catch(() => undefined);
  });

  const buy = async (offer: SeasonPassOffer) => {
    if (!session || buying) {
      return;
    }
    const safeInstallments = method === 'card' ? installments : 1;
    setBuying(true);
    setError(null);
    const requestKey = purchaseKey(method, safeInstallments);
    try {
      let key = await SecureStore.getItemAsync(requestKey);
      if (!key) {
        key = newIdempotencyKey();
        await SecureStore.setItemAsync(requestKey, key);
      }
      const result = await api.billing.buySeasonPass(
        session.accessToken,
        {
          product_code: offer.product_code,
          payment_method: method,
          installments: safeInstallments,
          terms_version_id: terms?.id,
        },
        key,
      );
      const payment: CatalogPayment = result.payment ?? {
        status: result.season_pass.status,
        amount_cents: result.season_pass.amount_cents,
        pix: null,
        checkout_url: null,
      };
      setOrder({
        payment,
        status: result.season_pass.status,
        method,
        installments: safeInstallments,
      });
      void refreshPass(true);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'payer_email_required') {
        nav.replace('payment-email');
        return;
      }
      if (cause instanceof ApiError && cause.code === 'idempotency_conflict') {
        await SecureStore.deleteItemAsync(requestKey).catch(() => undefined);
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
      const copy = seasonPassPurchaseErrorCopy(
        cause instanceof ApiError ? { status: cause.status, code: cause.code } : {},
      );
      setError(copy);
      if (copy === SEASON_PASS_UNAVAILABLE_COPY) {
        void loadSeasonPass().catch(() => undefined);
      }
    } finally {
      setBuying(false);
    }
  };

  const retryNewCharge = async () => {
    const target = order
      ? purchaseKey(order.method, order.installments)
      : purchaseKey(method, installments);
    setOrder(null);
    setError(null);
    await SecureStore.deleteItemAsync(target).catch(() => undefined);
  };

  if (loading) {
    return (
      <Page brandHeader>
        <LoadingState label="Buscando seu Passe de Elite." variant="season" />
      </Page>
    );
  }

  if (failed) {
    return (
      <Page brandHeader>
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

  const availability = seasonPassAvailability(seasonPass);
  const active = availability === 'active';
  const offer = seasonPass?.offer ?? null;
  const benefits = seasonPass?.benefits ?? [];
  const statusValue = (seasonPass?.status ?? '').toUpperCase();
  const statusPending = ['PENDING', 'PROCESSING', 'WAITING_PAYMENT'].includes(statusValue);
  const statusFailed = ['FAILED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'CANCELED'].includes(
    statusValue,
  );
  const safeInstallments = method === 'card' ? installments : 1;
  const orderPending = order
    ? paymentState(order.status, order.payment.status) === 'pending'
    : false;
  // Resumo da trilha sem request nova: o payload já hidratado pelo app.
  const levels = track?.levels ?? [];
  const trackLevels = levels.length;
  const passLevels = levels.filter((item) => item.track === 'pass').length;
  const snapshot = seasonSnapshot(track, progress);
  const trail = trailSummary(track, snapshot.level, snapshot.xp, snapshot.nextXp);
  const nextPercent = levelPercent(trail);

  return (
    <Page
      brandHeader
      rightNode={<Muted>{`Temporada ${progress?.season.code?.slice(-2) ?? '26'}`}</Muted>}
      footer={
        <Btn tone={active ? 'primary' : 'ghost'} onPress={() => nav.go('season-track')}>
          {active ? 'Abrir a trilha' : 'Ver a trilha'}
        </Btn>
      }
    >
      <ScreenHero
        art="pass"
        artWidth={200}
        artHeight={185}
        artRight={-30}
        titleWidth="60%"
        title={'PASSE DE\nELITE'}
        titleSize={54}
        kicker="Passe de Elite"
        subtitle="Trilha inteira, cosméticos da temporada, CEP e rede em um passe só."
      />

      <Card
        tone={active ? 'lime' : 'surface'}
        style={active ? undefined : { borderColor: palette.lineStrong }}
      >
        <Row between>
          <Txt variant="h3">{active ? 'Passe de Elite ativo' : 'Seu Passe de Elite'}</Txt>
          <Badge
            tone={active ? 'lime' : statusPending ? 'orange' : statusFailed ? 'red' : 'default'}
          >
            {seasonPassStatusLabel(seasonPass)}
          </Badge>
        </Row>
        {active ? (
          <>
            <Txt variant="tiny" style={{ marginTop: 4 }}>
              {seasonPass?.source === 'subscription'
                ? 'Benefícios incluídos na sua assinatura.'
                : 'Benefícios liberados pelo Passe de Elite.'}
            </Txt>
            <View style={{ marginTop: 6 }}>
              <Kv label="Origem" value={seasonPassSourceLabel(seasonPass?.source ?? null)} />
              <Kv
                label="Vai até"
                value={
                  seasonPass?.expires_at ? dateOnly(seasonPass.expires_at) : 'Fim da temporada'
                }
              />
            </View>
          </>
        ) : (
          <Txt variant="tiny" style={{ marginTop: 4 }}>
            {statusPending
              ? 'Pagamento em processamento. O passe libera assim que o pagamento for confirmado.'
              : 'Você está no tier gratuito. A trilha gratuita e o XP continuam valendo.'}
          </Txt>
        )}
        <View
          style={{
            marginTop: 12,
            paddingTop: 10,
            borderTopWidth: 1,
            borderTopColor: active ? palette.lineStrong : palette.line,
            gap: 6,
          }}
        >
          <Row between>
            <Text
              style={{
                fontSize: 13,
                lineHeight: 18,
                fontWeight: '800',
                color: palette.ink,
                fontVariant: ['tabular-nums'],
              }}
            >
              {levelProgressLabel(trail, number)}
            </Text>
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                color: palette.muted,
                fontVariant: ['tabular-nums'],
              }}
            >
              {trail.nextLevel != null && trail.xpToNext != null
                ? `Faltam ${number(trail.xpToNext)} XP`
                : trail.nextLevel == null
                  ? 'Nível máximo'
                  : ''}
            </Text>
          </Row>
          <Progress
            value={nextPercent ?? (trail.nextLevel == null && trail.level != null ? 100 : 0)}
            height={4}
            trackColor={palette.lineStrong}
          />
        </View>
      </Card>

      {!active && order ? (
        <OrderCard
          order={order}
          refreshing={refreshing}
          onRefresh={() => void refreshPass(false)}
          onRetry={() => void retryNewCharge()}
        />
      ) : null}

      <View style={{ gap: 10 }}>
        <SectionTitle right={<Muted>{`${benefits.length} benefícios`}</Muted>}>
          {active ? 'O que está liberado' : 'O que você recebe'}
        </SectionTitle>
        <Card style={{ borderColor: palette.lineStrong }}>
          {benefits.length ? (
            <PassBenefitList codes={benefits} />
          ) : (
            <Txt variant="tiny">Os benefícios confirmados aparecem aqui.</Txt>
          )}
          <View
            style={{
              marginTop: benefits.length ? 12 : 0,
              paddingTop: benefits.length ? 12 : 0,
              borderTopWidth: benefits.length ? 1 : 0,
              borderTopColor: palette.lineStrong,
              gap: 4,
            }}
          >
            <Text style={{ fontSize: 12.5, lineHeight: 18, color: palette.muted }}>
              Quadras e horários são grátis. Densidade, quadras mais fortes e ocupação são do Passe
              de Elite — nenhum jogador é identificado.
            </Text>
            {trackLevels > 0 ? (
              <Text style={{ fontSize: 12.5, lineHeight: 18, color: palette.muted }}>
                {`${trackLevels} recompensas na trilha · ${passLevels} exclusivas do Passe de Elite.`}
              </Text>
            ) : null}
            <TextBtn onPress={() => nav.go('season-track')}>Ver a trilha completa</TextBtn>
            <TextBtn onPress={() => nav.go('network')}>Ver a Rede</TextBtn>
          </View>
        </Card>
      </View>

      {!active && !order ? (
        availability === 'available' && offer ? (
          <>
            <SectionTitle right={<Muted>{`${offer.months} meses`}</Muted>}>
              Comprar o Passe de Elite
            </SectionTitle>
            <OfferCard
              offer={offer}
              method={method}
              installments={safeInstallments}
              onChoose={(nextMethod, nextInstallments = 1) => {
                setMethod(nextMethod);
                setInstallments(nextInstallments);
              }}
            />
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
              onPress={() => void buy(offer)}
              disabled={buying || !termsReady || (!!terms && !termsAccepted) || orderPending}
            >
              {buying
                ? 'Abrindo cobrança…'
                : `Pagar com ${paymentMethodLabel(method, safeInstallments)} · ${cents(
                    seasonPassPrice(offer, method, safeInstallments),
                  )}`}
            </Btn>
            <Notice tone="blue" icon="lock">
              O pagamento é processado pelo parceiro do JOGA. O passe vale pela temporada inteira.
            </Notice>
          </>
        ) : (
          <Card style={{ borderColor: palette.lineStrong }}>
            <Row between>
              <Txt variant="h3">Passe de Elite</Txt>
              <Badge tone={seasonPassEntryTone(seasonPassStatusLabel(seasonPass))}>
                {seasonPassStatusLabel(seasonPass)}
              </Badge>
            </Row>
            <Txt variant="tiny" style={{ marginTop: 4 }}>
              {statusPending
                ? 'Seu pagamento está em processamento. O passe aparece aqui assim que o pagamento for confirmado.'
                : statusFailed
                  ? 'A compra anterior não foi concluída. A ativação do Passe de Elite está fechada agora.'
                  : 'A ativação do Passe de Elite não está aberta nesta temporada. A trilha gratuita e o XP continuam valendo.'}
            </Txt>
            <Txt variant="tiny" style={{ marginTop: 3 }}>
              Nenhuma cobrança foi aberta. Seus benefícios e a trilha gratuita continuam valendo.
            </Txt>
            <View style={{ marginTop: 12 }}>
              <Btn tone="ghost" onPress={() => void refreshPass(false)} disabled={refreshing}>
                {refreshing ? 'Verificando…' : 'Verificar novamente'}
              </Btn>
            </View>
          </Card>
        )
      ) : null}

      <Notice tone="blue" icon="trophy">
        O Passe de Elite não substitui a assinatura mensal. Os dois podem ficar ativos ao mesmo
        tempo.
      </Notice>
    </Page>
  );
}
