import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Appearance,
  AppState,
  BackHandler,
  NativeModules,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { fontScaleFactor } from './src/accessibility';
import { authConfig } from './src/auth/config';
import { AppProvider, useApp } from './src/state/app';
import { queueMatchDestination } from './src/state/queueRouting';
import { TUTORIAL_STEPS, TUTORIAL_VERSION, shouldAutoStartTutorial } from './src/state/tutorial';
import { loadTutorialSeen, saveTutorialSeen } from './src/state/tutorialStorage';
import { TutorialOverlay } from './src/ui/TutorialOverlay';
import {
  createStackEntry,
  parentChain,
  sameParams,
  shouldPush,
  type StackEntry,
} from './src/state/navigationStack';
import { Text } from './src/ui/text';
import {
  NavContext,
  ThemeContext,
  useTheme,
  type NavValue,
  type Params,
  type TabKey,
} from './src/state/context';
import { entranceScreens } from './src/screens/entrance';
import { emailScreens } from './src/screens/email';
import { coreScreens } from './src/screens/core';
import { exploreScreens } from './src/screens/explore';
import { venueScreens } from './src/screens/venues';
import { walletScreens } from './src/screens/wallet';
import { catalogScreens } from './src/screens/catalog';
import { seasonScreens } from './src/screens/season';
import { statsScreens } from './src/screens/stats';
import { socialScreens } from './src/screens/social';
import { friendChatScreens } from './src/screens/friendChat';
import { lobbyScreens } from './src/screens/lobbies';
import { systemScreens } from './src/screens/system';
import type { ScreenDef } from './src/screens/types';
import { api, ApiError } from './src/api/client';
import {
  BETA_MONEY_DETAIL,
  BETA_MONEY_MODAL_ID,
  BETA_MONEY_NOTICE,
  BETA_MONEY_TITLE,
  betaMoneyBlockedRoute,
} from './src/state/betaMoney';
import {
  BETA_COURT_DETAIL,
  BETA_COURT_MODAL_ID,
  BETA_COURT_NOTICE_LONG,
  BETA_COURT_TITLE,
} from './src/state/betaCourt';
import { BottomScrim } from './src/ui/editorial';
import {
  Badge,
  Btn,
  BtnRow,
  Card,
  Field,
  Kv,
  Notice,
  Page,
  Row,
  StateScreen,
  Textarea,
  Txt,
} from './src/ui/kit';
import { shortDateTime } from './src/ui/datetime';
import { BrandLoader } from './src/ui/BrandLoader';
import { BottomSheetFrame, useSheetClose } from './src/ui/BottomSheetFrame';
import { QueueIndicator } from './src/ui/QueueIndicator';
import {
  combineReducedMotion,
  distance,
  duration,
  dwell,
  easing,
  motionDuration,
  scale,
  spring,
  useReducedMotion,
  useSystemReducedMotion,
} from './src/ui/motion';
import { dark as baseDark, light as baseLight } from './src/ui/theme';
import { Icon } from './src/ui/icons';

// Mantém o splash nativo até fontes e sessão estarem prontas, para não haver
// flash branco entre o splash e o loader.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

const ALL_SCREENS: ScreenDef[] = [
  ...entranceScreens,
  ...emailScreens,
  ...coreScreens,
  ...exploreScreens,
  ...venueScreens,
  ...walletScreens,
  ...catalogScreens,
  ...seasonScreens,
  ...statsScreens,
  ...socialScreens,
  ...friendChatScreens,
  ...lobbyScreens,
  ...systemScreens,
].filter((screen) => !screen.hidden);

const REGISTRY: Record<string, ScreenDef> = Object.fromEntries(
  ALL_SCREENS.map((screen) => [screen.id, screen]),
);

/** Telas que nunca mostram a tab bar inferior, inclusive em navegação por id. */
const IMMERSIVE_ROUTE_IDS = new Set(
  ALL_SCREENS.filter((screen) => screen.immersive).map((screen) => screen.id),
);

const TABS: {
  key: TabKey;
  label: string;
  icon: 'home' | 'cal' | 'globe' | 'users' | 'user';
}[] = [
  { key: 'jogar', label: 'Jogar', icon: 'home' },
  { key: 'partidas', label: 'Partidas', icon: 'cal' },
  { key: 'explorar', label: 'Explorar', icon: 'globe' },
  { key: 'social', label: 'Comunidade', icon: 'users' },
  { key: 'perfil', label: 'Perfil', icon: 'user' },
];

const TAB_ROOT: Record<TabKey, string> = {
  jogar: 'home',
  partidas: 'matches',
  explorar: 'explore',
  social: 'friends',
  perfil: 'profile-me',
};

/**
 * Pilha de uma rota aberta fora da navegação normal (deep link, notificação ou
 * tutorial). Sobe a cadeia de `parent` do registro para o voltar do header ter
 * destino; sem pai, fica só a rota, como antes.
 */
function stackForRoute(id: string, params?: Params): StackEntry[] {
  const parentOf = (route: string) => {
    const parent = REGISTRY[route]?.parent;
    return parent && REGISTRY[parent] ? parent : undefined;
  };
  return [
    ...parentChain(id, parentOf).map((screen) => createStackEntry(screen)),
    createStackEntry(id, params),
  ];
}

const FALLBACK_ENTRIES: Record<'home' | 'welcome', StackEntry> = {
  home: { uid: 'fallback-home', id: 'home', params: {} },
  welcome: { uid: 'fallback-welcome', id: 'welcome', params: {} },
};

// Altura da tab bar fixa no chão (linha superior + respiro + corpo), sem a
// safe area. Fonte única para o conteúdo, o toast e o tutorial não ficarem
// atrás da barra.
const TAB_BAR_HEIGHT = 65;
const TAB_BAR_CONTENT_GAP = 13;

function TabButton({
  active,
  label,
  icon,
  onPress,
}: {
  active: boolean;
  label: string;
  icon: 'home' | 'cal' | 'globe' | 'users' | 'user';
  onPress: () => void;
}) {
  const { palette, largeTargets } = useTheme();
  const reduceMotion = useReducedMotion();
  const [focus] = useState(() => new Animated.Value(active ? 1 : 0));

  useEffect(() => {
    if (reduceMotion) {
      focus.stopAnimation();
      focus.setValue(active ? 1 : 0);
      return;
    }
    const animation = Animated.spring(focus, {
      toValue: active ? 1 : 0,
      useNativeDriver: true,
      ...spring,
    });
    animation.start();
    return () => animation.stop();
  }, [active, focus, reduceMotion]);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: largeTargets ? 56 : 46,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        opacity: pressed ? 0.86 : 1,
        transform: pressed ? [{ scale: scale.press }] : [],
      })}
    >
      <Animated.View
        style={{
          transform: [
            {
              scale: focus.interpolate({ inputRange: [0, 1], outputRange: [1, scale.tabIcon] }),
            },
          ],
        }}
      >
        <Icon
          name={icon}
          size={23}
          strokeWidth={active ? 2.3 : 1.8}
          color={active ? palette.lime : palette.muted}
        />
      </Animated.View>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.92}
        maxFontSizeMultiplier={1.09}
        style={{
          fontSize: 11,
          lineHeight: 14,
          fontWeight: active ? '800' : '500',
          letterSpacing: 0,
          color: active ? palette.ink : palette.muted,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function TabBar({
  tab,
  onSelect,
  bottomInset,
}: {
  tab: TabKey;
  onSelect: (tab: TabKey) => void;
  bottomInset: number;
}) {
  const { palette } = useTheme();
  const paddingBottom = Math.max(bottomInset, 6);
  return (
    <View
      style={{
        flexShrink: 0,
        backgroundColor: palette.surface,
        borderTopWidth: 1,
        borderTopColor: palette.line,
        paddingTop: 6,
        paddingBottom,
      }}
    >
      <View
        style={{
          minHeight: 58,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 2,
          paddingHorizontal: 12,
          paddingVertical: 6,
        }}
      >
        {TABS.map((item) => (
          <TabButton
            key={item.key}
            active={item.key === tab}
            label={item.label}
            icon={item.icon}
            onPress={() => onSelect(item.key)}
          />
        ))}
      </View>
    </View>
  );
}

function Sheet({
  id,
  onClose,
  onConfirm,
}: {
  id: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { palette } = useAppTheme();
  const content: Record<
    string,
    { title: string; text: string; cancel: string; confirm: string; danger?: boolean }
  > = {
    confirm: {
      title: 'Confirmar ação?',
      text: 'Esta ação não pode ser desfeita.',
      cancel: 'Voltar',
      confirm: 'Confirmar',
      danger: true,
    },
    'cancel-booking': {
      title: 'Cancelar reserva?',
      text: 'A política de cancelamento da quadra será aplicada. Vagas já pagas podem virar crédito, conforme a antecedência.',
      cancel: 'Manter reserva',
      confirm: 'Cancelar reserva',
      danger: true,
    },
    cancel: {
      title: 'Cancelar participação?',
      text: 'Você recusa a participação. Se a reserva já existe, o prazo decide: antes dele há devolução integral em ingressos; depois dele não há devolução e um substituto pode ocupar a vaga.',
      cancel: 'Manter vaga',
      confirm: 'Cancelar participação',
      danger: true,
    },
    logout: {
      title: 'Sair da conta?',
      text: authConfig.emailEnabled
        ? 'Você precisará da passkey ou do e-mail para entrar de novo.'
        : 'Você precisará da passkey ou do telefone para entrar de novo.',
      cancel: 'Ficar',
      confirm: 'Sair',
      danger: true,
    },
    block: {
      title: 'Bloquear jogador?',
      text: 'Amizade, convites e eventos sociais serão cortados. O outro jogador não vê o motivo.',
      cancel: 'Voltar',
      confirm: 'Bloquear',
      danger: true,
    },
    share: {
      title: 'Compartilhar',
      text: 'Envie a referência de partida, quadra ou lobby para quem você quiser.',
      cancel: 'Voltar',
      confirm: 'Copiar link do JOGA',
    },
  };
  const item = content[id] ?? content.confirm;

  const routeDef = REGISTRY[id];
  if (routeDef?.overlay) {
    return <OverlaySheet def={routeDef} onClose={onClose} />;
  }

  if (id === BETA_MONEY_MODAL_ID) {
    return <BetaMoneySheet onClose={onClose} />;
  }

  if (id === BETA_COURT_MODAL_ID) {
    return <BetaCourtSheet onClose={onClose} />;
  }

  return (
    <BottomSheetFrame
      visible
      onClose={onClose}
      title={item.title}
      subtitle={item.text}
      accessibilityLabel={item.title}
      footer={<SheetActions item={item} onConfirm={onConfirm} />}
    >
      {id === 'share' ? (
        <Card tone="flat">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="cal" size={16} color={palette.ink} />
            <Txt variant="tiny">Partida, quadra ou referência do JOGA</Txt>
          </View>
        </Card>
      ) : null}
    </BottomSheetFrame>
  );
}

/**
 * Overlay global declarado no registro (hoje: central de notificações).
 * A tela recebe `closeOverlay` para fechar o sheet antes de navegar.
 */
function OverlaySheet({ def, onClose }: { def: ScreenDef; onClose: () => void }) {
  const title = def.overlay?.title ?? 'Notificações';
  return (
    <BottomSheetFrame
      visible
      onClose={onClose}
      title={title}
      accessibilityLabel={title}
      footer={<OverlayFooter />}
    >
      <OverlayContent def={def} />
    </BottomSheetFrame>
  );
}

function OverlayFooter() {
  const close = useSheetClose();
  return (
    <Btn tone="ghost" onPress={() => close()}>
      Fechar
    </Btn>
  );
}

function OverlayContent({ def }: { def: ScreenDef }) {
  const close = useSheetClose();
  return def.render({ params: {}, closeOverlay: close });
}

/** Modal único do beta para funções que chegam em breve, aberto por qualquer CTA financeiro. */
function BetaMoneySheet({ onClose }: { onClose: () => void }) {
  return (
    <BottomSheetFrame
      visible
      onClose={onClose}
      title={BETA_MONEY_TITLE}
      subtitle={BETA_MONEY_NOTICE}
      accessibilityLabel={`${BETA_MONEY_TITLE}. ${BETA_MONEY_NOTICE}`}
      footer={<BetaMoneyActions />}
    >
      <Txt variant="tiny">{BETA_MONEY_DETAIL}</Txt>
    </BottomSheetFrame>
  );
}

function BetaMoneyActions() {
  const close = useSheetClose();
  return (
    <Btn tone="primary" onPress={() => close()}>
      Entendi
    </Btn>
  );
}

/** Explica por que quadra privada e "tanto faz" não podem ser escolhidas. */
function BetaCourtSheet({ onClose }: { onClose: () => void }) {
  return (
    <BottomSheetFrame
      visible
      onClose={onClose}
      title={BETA_COURT_TITLE}
      subtitle={BETA_COURT_NOTICE_LONG}
      accessibilityLabel={`${BETA_COURT_TITLE}. ${BETA_COURT_NOTICE_LONG}`}
      footer={<BetaCourtActions />}
    >
      <Txt variant="tiny">{BETA_COURT_DETAIL}</Txt>
    </BottomSheetFrame>
  );
}

function BetaCourtActions() {
  const close = useSheetClose();
  return (
    <Btn tone="primary" onPress={() => close()}>
      Entendi
    </Btn>
  );
}

/** Botões do sheet compartilhado; usam o fechamento animado do frame. */
function SheetActions({
  item,
  onConfirm,
}: {
  item: { cancel: string; confirm: string; danger?: boolean };
  onConfirm: () => void;
}) {
  const close = useSheetClose();
  return (
    <BtnRow>
      <Btn tone="ghost" onPress={() => close()}>
        {item.cancel}
      </Btn>
      <Btn tone={item.danger ? 'danger' : 'primary'} onPress={() => close(onConfirm)}>
        {item.confirm}
      </Btn>
    </BtnRow>
  );
}

function useAppTheme() {
  const app = useApp();
  return { palette: app.dark ? baseDark : baseLight, dark: app.dark };
}

type TabStacks = Record<TabKey, StackEntry[]>;
type ScreenPhase = 'idle' | 'enter' | 'exit';
type ScreenMotion = 'push' | 'pop' | 'tab';

function createStacks(signedIn: boolean): TabStacks {
  return {
    jogar: [createStackEntry(signedIn ? 'home' : 'welcome')],
    partidas: [createStackEntry('matches')],
    explorar: [createStackEntry('explore')],
    social: [createStackEntry('friends')],
    perfil: [createStackEntry('profile-me')],
  };
}

/** Telas que não devem aparecer duas vezes na mesma pilha com os mesmos params. */
const SINGLETON_ROUTES = new Set(['queue-search', 'queue', 'venues', 'lobby-detail']);

/**
 * Onde o level up pode abrir sozinho. Fora daqui o evento fica pendente até a
 * Home/trilha aparecer — e nunca interrompe o resgate (`reward-claim*`).
 */
const LEVEL_UP_ROUTES = new Set(['home', 'season', 'season-track', 'missions']);

function ScreenLayer({ entry }: { entry: StackEntry }) {
  const def = REGISTRY[entry.id] ?? REGISTRY.welcome;
  return <View style={{ flex: 1 }}>{def.render({ params: entry.params })}</View>;
}

function Toast({
  message,
  tone = 'info',
  onHide,
  bottom,
}: {
  message: string;
  tone?: 'info' | 'success' | 'error';
  onHide: () => void;
  bottom: number;
}) {
  const { palette, dark } = useTheme();
  const reduceMotion = useReducedMotion();
  const [anim] = useState(() => new Animated.Value(0));
  const hideRef = useRef(onHide);

  useEffect(() => {
    hideRef.current = onHide;
  }, [onHide]);

  useEffect(() => {
    Animated.timing(anim, {
      toValue: 1,
      duration: motionDuration(duration.base, reduceMotion),
      easing: easing.enter,
      useNativeDriver: true,
    }).start();
    const timer = setTimeout(() => {
      Animated.timing(anim, {
        toValue: 0,
        duration: motionDuration(duration.fast, reduceMotion),
        easing: easing.exit,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) {
          hideRef.current();
        }
      });
    }, dwell.toast);
    return () => clearTimeout(timer);
  }, [anim, reduceMotion]);

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: 20,
        right: 20,
        bottom,
        alignItems: 'center',
        opacity: anim,
        transform: reduceMotion
          ? undefined
          : [
              {
                translateY: anim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [distance.toast, 0],
                }),
              },
            ],
      }}
    >
      <View
        accessibilityLiveRegion={tone === 'error' ? 'assertive' : 'polite'}
        style={{
          backgroundColor: dark ? palette.surface3 : palette.ink,
          borderWidth: 1.5,
          borderColor: dark ? palette.lineStrong : 'transparent',
          borderRadius: 10,
          // padding + border somam o mesmo nos dois temas.
          paddingHorizontal: 14.5,
          paddingVertical: 9.5,
          maxWidth: '100%',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {tone !== 'info' ? (
          <Icon
            name={tone === 'success' ? 'check' : 'alert'}
            size={15}
            color={tone === 'success' ? palette.green : palette.red}
          />
        ) : null}
        <Text
          maxFontSizeMultiplier={1.3}
          style={{
            flexShrink: 1,
            fontSize: 13,
            fontWeight: '700',
            color: dark ? palette.ink : palette.onInk,
            textAlign: 'center',
          }}
        >
          {message}
        </Text>
      </View>
    </Animated.View>
  );
}

function appealBadge(status: string): {
  label: string;
  tone: 'blue' | 'green' | 'orange' | 'red';
} {
  if (status === 'ACCEPTED') {
    return { label: 'ACEITO', tone: 'green' };
  }
  if (status === 'REJECTED') {
    return { label: 'REJEITADO', tone: 'red' };
  }
  return { label: 'EM ANÁLISE', tone: 'orange' };
}

function UpdateRequiredScreen() {
  return (
    <Page title="Atualize o JOGA" back={false}>
      <StateScreen
        icon="download"
        title="Atualização obrigatória"
        text="Esta versão do JOGA não é mais suportada. Atualize pelo canal de distribuição para continuar usando o aplicativo."
      />
    </Page>
  );
}

function SuspendedScreen() {
  const app = useApp();
  const { palette } = useTheme();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; tone: 'green' | 'orange' } | null>(null);
  const attempted = useRef(false);
  const suspension =
    app.moderationActions.find(
      (action) => action.action_type === 'SUSPEND_TEMP' && action.status === 'ACTIVE',
    ) ?? app.moderationActions.find((action) => action.action_type === 'SUSPEND_TEMP');
  const appeal = suspension
    ? (app.moderationAppeals.find((item) => item.action_id === suspension.id) ?? null)
    : null;
  const appealState = appeal ? appealBadge(appeal.status) : null;

  useEffect(() => {
    if (attempted.current) {
      return;
    }
    attempted.current = true;
    // Revalida a suspensão ao abrir a tela: a conta pode ter sido reativada
    // enquanto o app estava fechado ou em segundo plano.
    void app.recheckSuspension();
  }, [app]);

  const reloadModeration = () =>
    Promise.allSettled([app.loadModerationActions(), app.loadModerationAppeals()]);

  const submit = async () => {
    if (!app.session || !suspension || busy) {
      return;
    }
    if (!text.trim()) {
      setFeedback({ text: 'Explique o motivo do recurso.', tone: 'orange' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await api.moderation.appeal(app.session.accessToken, suspension.id, text.trim());
      setFeedback({ text: 'Recurso enviado. A análise é interna.', tone: 'green' });
      setText('');
      await reloadModeration();
    } catch (error) {
      const messages: Record<string, string> = {
        account_suspended:
          'O recurso não pôde ser enviado enquanto a suspensão está ativa. Fale com o suporte.',
        appeal_already_exists: 'Você já enviou um recurso para esta medida.',
        action_not_active: 'Esta medida não está mais ativa.',
        not_found: 'Medida não encontrada.',
        forbidden: 'Você não pode recorrer desta medida.',
      };
      setFeedback({
        text:
          error instanceof ApiError
            ? (messages[error.code] ?? 'Não foi possível enviar o recurso.')
            : 'Não foi possível enviar o recurso.',
        tone: 'orange',
      });
      if (
        error instanceof ApiError &&
        (error.code === 'appeal_already_exists' || error.code === 'action_not_active')
      ) {
        await reloadModeration();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="Conta suspensa" back={false}>
      <StateScreen
        icon="lock"
        title="Conta temporariamente suspensa"
        text="Seu acesso a partidas e recursos está pausado, mas sua conta, histórico e saldo continuam preservados."
      />
      {suspension ? (
        <Card tone="orange">
          <Row between>
            <Badge tone="orange">MEDIDA ATIVA</Badge>
            <Badge>ATIVA</Badge>
          </Row>
          <Txt variant="h3" style={{ marginTop: 10 }}>
            Suspensão temporária
          </Txt>
          <View
            style={{
              marginTop: 6,
              paddingTop: 9,
              paddingBottom: 9,
              borderBottomWidth: 1,
              borderBottomColor: palette.line,
            }}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: '800',
                letterSpacing: 0.4,
                textTransform: 'uppercase',
                color: palette.muted,
              }}
            >
              Motivo
            </Text>
            <Text style={{ fontSize: 14, lineHeight: 20, color: palette.ink, marginTop: 2 }}>
              {suspension.reason}
            </Text>
          </View>
          <Kv label="Início" value={shortDateTime(suspension.starts_at)} />
          <Kv
            label="Fim previsto"
            value={suspension.ends_at ? shortDateTime(suspension.ends_at) : 'Sem prazo'}
          />
        </Card>
      ) : (
        <Notice tone="orange" icon="alert">
          O motivo detalhado aparece aqui quando a medida estiver sincronizada. Enquanto isso, use o
          suporte para contestar.
        </Notice>
      )}
      {appeal ? (
        <Card>
          <Row between>
            <Txt variant="h3">Seu recurso</Txt>
            <Badge tone={appealState?.tone}>{appealState?.label}</Badge>
          </Row>
          <Text style={{ fontSize: 14, lineHeight: 20, color: palette.ink, marginTop: 8 }}>
            {appeal.reason}
          </Text>
          <Kv label="Enviado em" value={shortDateTime(appeal.created_at)} />
          {appeal.decided_at ? (
            <Kv label="Decidido em" value={shortDateTime(appeal.decided_at)} />
          ) : null}
          {appeal.status === 'OPEN' ? (
            <Notice tone="blue" icon="info">
              Recurso em análise. A decisão aparecerá aqui.
            </Notice>
          ) : null}
          {appeal.status === 'ACCEPTED' ? (
            <Notice tone="green" icon="shield">
              Recurso aceito. A medida foi revista.
            </Notice>
          ) : null}
          {appeal.status === 'REJECTED' ? (
            <>
              <Notice tone="orange" icon="alert">
                A medida foi mantida.
              </Notice>
              {appeal.decision_reason ? (
                <View style={{ marginTop: 10 }}>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '800',
                      letterSpacing: 0.4,
                      textTransform: 'uppercase',
                      color: palette.muted,
                    }}
                  >
                    Justificativa
                  </Text>
                  <Text style={{ fontSize: 14, lineHeight: 20, color: palette.ink, marginTop: 2 }}>
                    {appeal.decision_reason}
                  </Text>
                </View>
              ) : null}
            </>
          ) : null}
        </Card>
      ) : suspension ? (
        <>
          <Field label="Recurso">
            <Textarea
              value={text}
              onChangeText={setText}
              maxLength={1000}
              placeholder="Explique por que a medida deve ser revista."
            />
          </Field>
          <Btn tone="primary" onPress={submit} disabled={busy || !text.trim()}>
            {busy ? 'Enviando…' : 'Enviar recurso'}
          </Btn>
        </>
      ) : null}
      {feedback ? (
        <Notice tone={feedback.tone} icon="info">
          {feedback.text}
        </Notice>
      ) : null}
      <Notice tone="blue" icon="shield">
        A triagem é interna. O alvo não vê quem denunciou e a severidade não é exposta.
      </Notice>
      <Btn tone="primary" onPress={() => app.recheckSuspension()}>
        Tentar novamente
      </Btn>
      <Btn tone="ghost" onPress={() => app.signOut()}>
        Sair da conta
      </Btn>
    </Page>
  );
}

function Shell() {
  const app = useApp();
  const signedIn = !!app.session;
  const userId = app.session?.userId ?? null;
  const [tabStacks, setTabStacks] = useState<TabStacks>(() => createStacks(signedIn));
  const [tab, setTab] = useState<TabKey>('jogar');
  const [modal, setModal] = useState<{ id: string; onConfirm?: () => void } | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    id: number;
    tone: 'info' | 'success' | 'error';
  } | null>(null);
  const toastSeq = useRef(0);
  const [tutorialRun, setTutorialRun] = useState<{ userId: string; index: number } | null>(null);
  /** Chave lida por conta; `version: null` = nunca viu. */
  const [tutorialSeenState, setTutorialSeenState] = useState<{
    userId: string | null;
    version: number | null;
  }>({ userId: null, version: null });
  /** Evita reabrir na mesma sessão mesmo se a gravação local falhar. */
  const tutorialDoneRef = useRef(false);
  const showToast = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    toastSeq.current += 1;
    setToast({ message, tone, id: toastSeq.current });
  }, []);
  const signedInRef = useRef(signedIn);
  const tabRef = useRef<TabKey>(tab);
  const phaseRef = useRef<ScreenPhase>('idle');
  /** Voltar tocado durante uma transição: roda uma vez quando ela termina. */
  const pendingBackRef = useRef(false);
  const transitionId = useRef(0);
  /** Lobby já levado ao usuário pela precedência global; nunca repete. */
  const handledMatchLobby = useRef<string | null>(null);
  const notificationsRef = useRef<typeof import('./src/notifications') | null>(null);
  const notificationNavigator = useRef<
    ((route: import('./src/notifications').NotificationRoute) => void) | null
  >(null);
  const [phase, setPhase] = useState<ScreenPhase>('idle');
  const [motion, setMotion] = useState<ScreenMotion>('push');
  const palette = app.dark ? baseDark : baseLight;
  const systemReducedMotion = useSystemReducedMotion();
  const reducedMotion = combineReducedMotion(app.accessibility.reducedMotion, systemReducedMotion);
  const { width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const statusInset = insets.top;

  const stack = tabStacks[tab];
  const current = useMemo(
    () => stack[stack.length - 1] ?? FALLBACK_ENTRIES[signedIn ? 'home' : 'welcome'],
    [stack, signedIn],
  );
  const tutorialIndex = tutorialRun?.userId === userId ? tutorialRun.index : null;
  const tutorialSeen =
    tutorialSeenState.userId === userId
      ? userId === null
        ? null
        : tutorialSeenState.version
      : undefined;
  const screen = REGISTRY[current.id] ?? REGISTRY.welcome;
  const showTabBar =
    !app.suspended &&
    signedIn &&
    !!screen.tab &&
    !screen.immersive &&
    !IMMERSIVE_ROUTE_IDS.has(current.id);
  const canGoBack = stack.length > 1 && !app.suspended;
  // Regra única do indicador: aparece sempre que há sessão ativa, nenhuma
  // suspensão e alguma busca/aviso — inclusive em `queue` e `queue-search`,
  // onde o próprio indicador usa a versão compacta (uma linha) para não
  // duplicar o conteúdo da tela.
  const showQueueIndicator =
    !app.suspended &&
    signedIn &&
    (app.queue.length > 0 || app.matchedEntry !== null || app.queueNotice !== null);
  const compactQueueIndicator = current.id === 'queue' || current.id === 'queue-search';
  const toastBottom = (showTabBar ? TAB_BAR_HEIGHT + 15 : 20) + insets.bottom;
  // Fonte única do inset inferior da tab bar/sistema. O indicador da fila é
  // um irmão da pilha de telas: quando ele aparece, a pilha já encolhe na
  // altura dele. Somar o mesmo inset dentro do `Page` criava uma faixa vazia
  // alta acima do rodapé (o caso do "Gerenciar passe" na fila).
  const systemContentBottomInset = showTabBar
    ? TAB_BAR_HEIGHT + TAB_BAR_CONTENT_GAP + insets.bottom
    : insets.bottom;
  const contentBottomInset = showQueueIndicator ? 0 : systemContentBottomInset;

  const [anim] = useState(() => new Animated.Value(1));

  useEffect(() => {
    tabRef.current = tab;
  }, [tab]);

  useEffect(() => {
    Appearance.setColorScheme(app.dark ? 'dark' : 'light');
  }, [app.dark]);

  const splashHidden = useRef(false);
  useEffect(() => {
    const hideSplash = () => {
      if (splashHidden.current) {
        return;
      }
      splashHidden.current = true;
      SplashScreen.hideAsync().catch(() => undefined);
    };
    if (app.ready) {
      hideSplash();
    }
    // Guarda contra refresh/sessão pendurados: o splash nunca fica eterno.
    // O loader escuro continua por baixo enquanto o app termina de hidratar.
    const guard = setTimeout(() => {
      if (!splashHidden.current && __DEV__) {
        console.warn('[brand] splash liberado pelo guarda de 9 s sem app.ready.');
      }
      hideSplash();
    }, 9_000);
    return () => clearTimeout(guard);
  }, [app.ready]);

  useLayoutEffect(() => {
    if (!app.ready || signedInRef.current === signedIn) {
      return;
    }
    signedInRef.current = signedIn;
    transitionId.current += 1;
    phaseRef.current = 'idle';
    setPhase('idle');
    anim.setValue(1);
    setTab('jogar');
    setTabStacks(createStacks(signedIn));
  }, [app.ready, signedIn, anim]);

  const beginTransition = useCallback(
    (nextPhase: ScreenPhase, nextMotion: ScreenMotion, onComplete?: () => void) => {
      transitionId.current += 1;
      const id = transitionId.current;
      phaseRef.current = nextPhase;
      setPhase(nextPhase);
      setMotion(nextMotion);
      anim.setValue(0);
      requestAnimationFrame(() => {
        if (id !== transitionId.current) {
          return;
        }
        const run = Animated.timing(anim, {
          toValue: 1,
          duration: reducedMotion
            ? motionDuration(duration.exit, true)
            : nextMotion === 'tab'
              ? duration.fast
              : nextMotion === 'pop'
                ? duration.exit
                : duration.medium,
          easing: nextMotion === 'pop' ? easing.exit : easing.enter,
          useNativeDriver: true,
        });
        run.start(({ finished }) => {
          if (!finished || id !== transitionId.current) {
            return;
          }
          phaseRef.current = 'idle';
          setPhase('idle');
          anim.setValue(1);
          onComplete?.();
        });
      });
    },
    [anim, reducedMotion],
  );

  // Tutorial guiado: a chave é por conta. Logout limpa só a memória; a chave
  // da conta continua no aparelho para não repetir ao entrar de novo.
  useEffect(() => {
    tutorialDoneRef.current = false;
    if (!userId) {
      return;
    }
    let active = true;
    void loadTutorialSeen(userId).then((version) => {
      if (!active) {
        return;
      }
      setTutorialSeenState({ userId, version });
      // Tour concluído em outra sessão não reabre; um tour em andamento
      // iniciado pelo "Rever" continua válido.
      if (version !== null && version >= TUTORIAL_VERSION) {
        setTutorialRun((current) => (current && current.userId === userId ? null : current));
      }
    });
    return () => {
      active = false;
    };
  }, [userId]);

  /** Navegação do tour: reset determinístico na tab da tela do passo. */
  const openTutorialRoute = useCallback(
    (route: string) => {
      if (current.id === route) {
        return;
      }
      const nextTab = REGISTRY[route]?.tab ?? tab;
      setTab(nextTab);
      setTabStacks((previous) => ({
        ...previous,
        [nextTab]: stackForRoute(route),
      }));
      beginTransition('enter', 'tab');
    },
    [beginTransition, current.id, tab],
  );

  const finishTutorial = useCallback(() => {
    if (!userId) {
      return;
    }
    tutorialDoneRef.current = true;
    setTutorialRun(null);
    setTutorialSeenState({ userId, version: TUTORIAL_VERSION });
    AccessibilityInfo.announceForAccessibility('Tutorial encerrado.');
    void saveTutorialSeen(userId);
  }, [userId]);

  const startTutorial = useCallback(() => {
    if (!userId) {
      return;
    }
    tutorialDoneRef.current = false;
    setTutorialRun({ userId, index: 0 });
    openTutorialRoute(TUTORIAL_STEPS[0].route);
  }, [openTutorialRoute, userId]);

  const nextTutorialStep = useCallback(() => {
    if (!userId || tutorialIndex === null) {
      return;
    }
    const next = tutorialIndex + 1;
    if (next >= TUTORIAL_STEPS.length) {
      finishTutorial();
      return;
    }
    openTutorialRoute(TUTORIAL_STEPS[next].route);
    setTutorialRun({ userId, index: next });
  }, [finishTutorial, openTutorialRoute, tutorialIndex, userId]);

  useEffect(() => {
    if (tutorialDoneRef.current || !userId) {
      return;
    }
    if (
      !shouldAutoStartTutorial({
        ready: app.ready,
        signedIn,
        hydrated: app.hydrated,
        route: current.id,
        seenVersion: tutorialSeen,
        active: tutorialIndex !== null,
        blocked: app.suspended || app.updateRequired || modal !== null || !!app.matchedEntry,
        transitioning: phase !== 'idle',
      })
    ) {
      return;
    }
    // Adia um tick para a Home terminar de medir; o cleanup cancela se algo
    // mudar (modal, partida encontrada, troca de conta) antes do disparo.
    const timer = setTimeout(() => setTutorialRun({ userId, index: 0 }), 0);
    return () => clearTimeout(timer);
  }, [
    app.hydrated,
    app.matchedEntry,
    app.ready,
    app.suspended,
    app.updateRequired,
    current.id,
    modal,
    phase,
    signedIn,
    tutorialIndex,
    tutorialSeen,
    userId,
  ]);

  const nav = useMemo<NavValue>(
    () => ({
      id: current.id,
      tab: screen.tab ?? tab,
      params: current.params,
      canGoBack,
      go: (id, params) => {
        if (REGISTRY[id]?.overlay) {
          setModal({ id });
          return;
        }
        if (betaMoneyBlockedRoute(id)) {
          setModal({ id: BETA_MONEY_MODAL_ID });
          return;
        }
        const nextParams = params ?? {};
        // Tocar de novo na mesma tela/params não empilha outra camada.
        if (!shouldPush(current, id, nextParams)) {
          return;
        }
        // Se a tela já existe mais abaixo (ex.: voltar para `queue-search` a
        // partir de `queue`), volta até ela em vez de empilhar uma duplicata.
        const existingIndex = SINGLETON_ROUTES.has(id)
          ? stack.findIndex((entry) => entry.id === id && sameParams(entry.params, nextParams))
          : -1;
        if (existingIndex >= 0) {
          const activeTab = tab;
          beginTransition('exit', 'pop', () => {
            if (tabRef.current !== activeTab) {
              return;
            }
            setTabStacks((previous) => {
              const active = previous[activeTab];
              const index = active.findIndex(
                (entry) => entry.id === id && sameParams(entry.params, nextParams),
              );
              if (index < 0) {
                return previous;
              }
              return { ...previous, [activeTab]: active.slice(0, index + 1) };
            });
          });
          return;
        }
        setTabStacks((previous) => ({
          ...previous,
          [tab]: [...previous[tab], createStackEntry(id, nextParams)],
        }));
        beginTransition('enter', 'push');
      },
      replace: (id, params) => {
        if (REGISTRY[id]?.overlay) {
          setModal({ id });
          return;
        }
        if (betaMoneyBlockedRoute(id)) {
          setModal({ id: BETA_MONEY_MODAL_ID });
          return;
        }
        const nextParams = params ?? {};
        if (!shouldPush(current, id, nextParams)) {
          return;
        }
        const existingIndex = SINGLETON_ROUTES.has(id)
          ? stack.findIndex((entry) => entry.id === id && sameParams(entry.params, nextParams))
          : -1;
        if (existingIndex >= 0) {
          const activeTab = tab;
          beginTransition('exit', 'pop', () => {
            if (tabRef.current !== activeTab) {
              return;
            }
            setTabStacks((previous) => {
              const active = previous[activeTab];
              const index = active.findIndex(
                (entry) => entry.id === id && sameParams(entry.params, nextParams),
              );
              if (index < 0) {
                return previous;
              }
              return { ...previous, [activeTab]: active.slice(0, index + 1) };
            });
          });
          return;
        }
        setTabStacks((previous) => ({
          ...previous,
          [tab]: [...previous[tab].slice(0, -1), createStackEntry(id, nextParams)],
        }));
        beginTransition('enter', 'push');
      },
      reset: (id, params) => {
        // Overlay global (deep link de notificação): abre sobre a aba atual,
        // sem empilhar nem trocar de aba.
        if (REGISTRY[id]?.overlay) {
          setModal({ id });
          return;
        }
        const nextTab = REGISTRY[id]?.tab ?? tab;
        setTab(nextTab);
        setTabStacks((previous) => ({
          ...previous,
          [nextTab]: stackForRoute(id, params),
        }));
        beginTransition('enter', 'tab');
      },
      back: () => {
        if (stack.length <= 1) {
          return;
        }
        // Nunca descarta o toque: se uma transição está em curso, o voltar
        // espera ela terminar e roda uma vez (o último toque vale).
        if (phaseRef.current !== 'idle') {
          pendingBackRef.current = true;
          return;
        }
        pendingBackRef.current = false;
        const activeTab = tab;
        beginTransition('exit', 'pop', () => {
          if (tabRef.current !== activeTab) {
            return;
          }
          setTabStacks((previous) => {
            const active = previous[activeTab];
            if (active.length <= 1) {
              return previous;
            }
            return { ...previous, [activeTab]: active.slice(0, -1) };
          });
        });
      },
      tabTo: (next) => {
        if (next === tab) {
          setTabStacks((previous) => ({
            ...previous,
            [tab]: [createStackEntry(TAB_ROOT[tab])],
          }));
          beginTransition('enter', 'tab');
          return;
        }
        setTab(next);
        beginTransition('enter', 'tab');
      },
      openModal: (id, onConfirm) => setModal({ id, onConfirm }),
      toast: (message, tone) => {
        showToast(message, tone);
      },
      startTutorial,
    }),
    [current, tab, canGoBack, screen.tab, stack, beginTransition, showToast, startTutorial],
  );

  // Voltar enfileirado: a transição terminou, então o toque perdido acontece.
  useEffect(() => {
    if (phase !== 'idle' || !pendingBackRef.current) {
      return;
    }
    if (stack.length <= 1) {
      pendingBackRef.current = false;
      return;
    }
    pendingBackRef.current = false;
    nav.back();
  }, [nav, phase, stack.length]);

  // Level up: uma cerimônia por leitura confirmada, com o intervalo real do
  // servidor. Só abre em telas de progressão e nunca durante o resgate/tutorial.
  const levelUpEvent = app.levelUp;
  const dismissLevelUp = app.dismissLevelUp;
  useEffect(() => {
    if (
      !levelUpEvent ||
      !app.ready ||
      !signedIn ||
      app.suspended ||
      app.updateRequired ||
      tutorialIndex !== null ||
      modal ||
      phase !== 'idle' ||
      !LEVEL_UP_ROUTES.has(current.id)
    ) {
      return;
    }
    dismissLevelUp();
    nav.go('level-up', { from: levelUpEvent.from, to: levelUpEvent.to });
  }, [
    app.ready,
    app.suspended,
    app.updateRequired,
    current.id,
    dismissLevelUp,
    levelUpEvent,
    modal,
    nav,
    phase,
    signedIn,
    tutorialIndex,
  ]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // Durante o tutorial o voltar é consumido: a única saída é "Pular".
      if (tutorialIndex !== null) {
        return true;
      }
      if (modal) {
        setModal(null);
        return true;
      }
      if (canGoBack) {
        nav.back();
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [modal, canGoBack, nav, tutorialIndex]);

  // Presença global: um heartbeat a cada 60 s e ao voltar do background.
  // Erros são ignorados (backend antigo pode não ter a rota).
  useEffect(() => {
    const token = app.session?.accessToken;
    if (!token) {
      return;
    }
    let active = true;
    const beat = () => {
      if (active) {
        void api.presence.heartbeat(token).catch(() => undefined);
      }
    };
    beat();
    const timer = setInterval(beat, 60_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        beat();
      }
    });
    return () => {
      active = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [app.session?.accessToken]);

  // Notificações: carregadas só depois do boot. Assim um dev build sem o
  // módulo nativo ainda abre o app; quando o módulo existe, o comportamento é
  // o mesmo (handler, canal, token, listener e cold start).
  useEffect(() => {
    // Dev builds antigos podem não ter o módulo nativo; não tente importar.
    if (!NativeModules.ExpoPushTokenManager) {
      return;
    }
    let active = true;
    let subscription: { remove: () => void } | null = null;
    import('./src/notifications')
      .then((mod) => {
        if (!active) {
          return;
        }
        notificationsRef.current = mod;
        mod.configureNotifications();
        void mod.registerForPushNotificationsAsync();
        void mod.scheduleLocalTestNotification().catch(() => undefined);
        mod.setNotificationNavigator(notificationNavigator.current);
        subscription = mod.subscribeToNotificationResponses();
      })
      .catch(() => {
        // Build/dev client sem o módulo nativo: notificações ficam desligadas.
      });
    return () => {
      active = false;
      subscription?.remove();
      notificationsRef.current?.setNotificationNavigator(null);
      notificationsRef.current = null;
    };
  }, []);

  // Ponto único de navegação do toque na notificação. `reset` porque o destino
  // pode viver em outra aba (ex.: `friends`); sem sessão, nada acontece.
  useEffect(() => {
    notificationNavigator.current =
      app.ready && signedIn
        ? (route) => {
            nav.reset(route.screen, route.params);
          }
        : null;
    notificationsRef.current?.setNotificationNavigator(notificationNavigator.current);
    return () => {
      notificationNavigator.current = null;
      notificationsRef.current?.setNotificationNavigator(null);
    };
  }, [app.ready, nav, signedIn]);

  // Toque que abriu o app (cold start): a resposta já foi capturada antes do
  // listener ao vivo e é entregue uma única vez, quando sessão e navegação
  // existem. Sem resposta pendente, não navega.
  useEffect(() => {
    if (!app.ready || !signedIn) {
      return;
    }
    notificationsRef.current?.routeColdStartNotification();
  }, [app.ready, signedIn]);

  // Precedência global da fila: uma partida encontrada tira o usuário de
  // qualquer tela de perfil (próprio, público/"olhinho" ou edição) uma única
  // vez. `nav.replace` preserva o match e não empilha navegação dupla; o
  // `QueueIndicator` continua sendo a saída manual nas demais telas.
  useEffect(() => {
    if (!app.ready || !signedIn || app.suspended || app.updateRequired) {
      return;
    }
    const target = queueMatchDestination(current.id, app.matchedEntry, handledMatchLobby.current);
    if (!target) {
      return;
    }
    handledMatchLobby.current = target.params.lobbyId;
    AccessibilityInfo.announceForAccessibility('Partida encontrada.');
    nav.replace(target.screen, target.params);
  }, [app.matchedEntry, app.ready, app.suspended, app.updateRequired, current.id, nav, signedIn]);

  const theme = useMemo(
    () => ({
      themeId: app.themeId,
      setTheme: app.setTheme,
      cardThemeId: app.cardThemeId,
      setCardTheme: app.setCardTheme,
      palette,
      dark: app.dark,
      setDark: app.setDark,
      fontScale: fontScaleFactor(app.accessibility.fontScale),
      largeTargets: app.accessibility.largeTargets,
      reducedMotion,
      contentBottomInset,
    }),
    [
      palette,
      app.themeId,
      app.cardThemeId,
      app.setTheme,
      app.setCardTheme,
      app.dark,
      app.setDark,
      app.accessibility,
      reducedMotion,
      contentBottomInset,
    ],
  );

  const confirmModal = () => {
    const active = modal;
    if (!active) {
      return;
    }
    setModal(null);
    if (active.id === 'logout') {
      app.signOut().then(() => {
        setTab('jogar');
        setTabStacks(createStacks(false));
      });
      return;
    }
    if (active.onConfirm) {
      active.onConfirm();
      return;
    }
    const messages: Record<string, string> = {
      cancel: 'Participação cancelada.',
      block: 'Bloqueio ainda não disponível no app.',
      share: 'Compartilhamento ainda não disponível no app.',
      confirm: 'Ação ainda não disponível no app.',
    };
    nav.toast(messages[active.id] ?? 'Ação ainda não disponível no app.');
  };

  const screenTransform =
    reducedMotion || phase === 'idle' || motion === 'tab'
      ? undefined
      : phase === 'exit'
        ? [
            {
              translateX: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [0, screenWidth],
              }),
            },
          ]
        : [
            {
              translateX: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [screenWidth, 0],
              }),
            },
          ];

  const screenOpacity =
    phase === 'idle'
      ? undefined
      : phase === 'exit'
        ? anim.interpolate({ inputRange: [0, 1], outputRange: [1, 0] })
        : motion === 'tab'
          ? anim.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] })
          : anim.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1] });

  const topStyle =
    phase === 'idle' ? undefined : { opacity: screenOpacity, transform: screenTransform };

  if (!app.ready) {
    return (
      <ThemeContext.Provider value={theme}>
        <ExpoStatusBar style="light" />
        <BrandLoader />
      </ThemeContext.Provider>
    );
  }

  return (
    <ThemeContext.Provider value={theme}>
      <NavContext.Provider value={nav}>
        <ExpoStatusBar style={app.dark ? 'light' : 'dark'} />
        <View
          style={{
            flex: 1,
            backgroundColor: palette.bg,
            paddingTop: statusInset,
          }}
        >
          <View
            style={{ flex: 1, position: 'relative' }}
            accessibilityElementsHidden={tutorialIndex !== null}
            importantForAccessibility={tutorialIndex !== null ? 'no-hide-descendants' : 'auto'}
          >
            <View style={{ flex: 1, overflow: 'hidden', backgroundColor: palette.bg }}>
              {app.updateRequired ? (
                <UpdateRequiredScreen />
              ) : app.suspended ? (
                <SuspendedScreen />
              ) : (
                stack.map((entry, index) => {
                  const isTop = index === stack.length - 1;
                  return (
                    <Animated.View
                      key={entry.uid}
                      pointerEvents={isTop && phase !== 'exit' ? 'auto' : 'none'}
                      style={[
                        StyleSheet.absoluteFill,
                        { zIndex: index + 1 },
                        isTop ? topStyle : null,
                      ]}
                    >
                      <ScreenLayer entry={entry} />
                    </Animated.View>
                  );
                })
              )}
            </View>
            {showQueueIndicator ? (
              <QueueIndicator
                compact={compactQueueIndicator}
                bottomInset={systemContentBottomInset}
              />
            ) : null}
            {showTabBar ? (
              <View
                pointerEvents="box-none"
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  zIndex: 20,
                  elevation: 20,
                }}
              >
                <BottomScrim height={96 + insets.bottom} color={palette.bg} />
                <TabBar tab={tab} onSelect={nav.tabTo} bottomInset={insets.bottom} />
              </View>
            ) : null}
          </View>
          {toast ? (
            <Toast
              key={toast.id}
              message={toast.message}
              tone={toast.tone}
              bottom={toastBottom}
              onHide={() =>
                setToast((currentToast) => (currentToast?.id === toast.id ? null : currentToast))
              }
            />
          ) : null}
          {tutorialIndex !== null ? (
            <TutorialOverlay
              step={TUTORIAL_STEPS[tutorialIndex] ?? TUTORIAL_STEPS[0]}
              index={tutorialIndex}
              total={TUTORIAL_STEPS.length}
              bottomInset={showTabBar ? TAB_BAR_HEIGHT + insets.bottom : insets.bottom}
              safeBottom={insets.bottom}
              routeActive={
                current.id === (TUTORIAL_STEPS[tutorialIndex] ?? TUTORIAL_STEPS[0]).route
              }
              transitioning={phase !== 'idle'}
              onNext={nextTutorialStep}
              onFinish={finishTutorial}
              onSkip={finishTutorial}
            />
          ) : null}
        </View>
        {modal ? (
          <Sheet id={modal.id} onClose={() => setModal(null)} onConfirm={confirmModal} />
        ) : null}
      </NavContext.Provider>
    </ThemeContext.Provider>
  );
}

export default function App() {
  const [fontsLoaded] = useFonts({
    Anton_400Regular: require('./assets/fonts/Anton-Regular.ttf'),
    Jakarta_400Regular: require('./assets/fonts/PlusJakartaSans-Regular.ttf'),
    Jakarta_500Medium: require('./assets/fonts/PlusJakartaSans-Medium.ttf'),
    Jakarta_600SemiBold: require('./assets/fonts/PlusJakartaSans-SemiBold.ttf'),
    Jakarta_700Bold: require('./assets/fonts/PlusJakartaSans-Bold.ttf'),
    Jakarta_800ExtraBold: require('./assets/fonts/PlusJakartaSans-ExtraBold.ttf'),
  });
  if (!fontsLoaded) {
    return (
      <SafeAreaProvider>
        <BrandLoader />
      </SafeAreaProvider>
    );
  }
  return (
    <SafeAreaProvider>
      <AppProvider>
        <Shell />
      </AppProvider>
    </SafeAreaProvider>
  );
}
