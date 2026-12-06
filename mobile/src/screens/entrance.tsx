import { useEffect, useMemo, useRef, useState, type ElementRef } from 'react';
import {
  Platform,
  Image,
  Linking,
  Pressable,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { api, ApiError } from '../api/client';
import type { TermsVersion } from '../api/types';
import { authConfig } from '../auth/config';
import { createPasskey, getPasskey, passkeyAvailable } from '../passkey';
import { useApp } from '../state/app';
import { useNav, useTheme } from '../state/context';
import { AddWindowSheet } from '../ui/AddWindowSheet';
import { IdentityBadge } from '../ui/IdentityBadge';
import { catalogVersionOf, visualItems } from '../ui/identity';
import {
  Badge,
  Btn,
  Card,
  CardList,
  Check,
  Chip,
  ChipRow,
  Field,
  IconBtn,
  Input,
  InputPrefix,
  ListIcon,
  ListRow,
  Notice,
  Page,
  Pill,
  Progress,
  Row,
  Seg,
  SegBtn,
  StateScreen,
  TextBtn,
  Txt,
} from '../ui/kit';
import { courtFromLabel, levelFromLabel } from '../ui/datetime';
import { Text } from '../ui/text';
import { AuthHead, BottomScrim, Muted, SectionTitle } from '../ui/editorial';
import { authPhoto, displayFamily } from '../ui/theme';
import type { ScreenDef } from './types';

function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    const messages: Record<string, string> = {
      network_unavailable: 'Sem conexão. Tente novamente.',
      request_timeout: 'A conexão demorou demais. Tente novamente.',
      invalid_phone: 'Telefone inválido.',
      rate_limited: 'Muitas tentativas. Aguarde um pouco.',
      invalid_code_or_challenge: 'Código inválido ou expirado.',
      invalid_receipt: 'Verificação expirada. Recomece o cadastro.',
      phone_already_registered: 'Este telefone já tem conta.',
      account_not_found: 'Conta não encontrada.',
      invalid_email: 'Informe um e-mail válido.',
      invalid_email_login: 'Esta credencial não serve para entrar.',
      invalid_email_change: 'Código inválido ou expirado.',
      email_already_registered: 'Este e-mail já está vinculado a uma conta.',
      email_domain_not_allowed: 'Este domínio de e-mail não é aceito.',
      email_unchanged: 'O novo e-mail é igual ao atual.',
      signup_closed: 'O cadastro está fechado neste beta.',
      email_registration_disabled: 'O cadastro por e-mail está indisponível nesta versão.',
      phone_registration_disabled: 'O cadastro por telefone está indisponível nesta versão.',
      phone_required: 'Esta ação exige telefone verificado no lançamento.',
      email_auth_disabled: 'O login por e-mail está indisponível nesta versão.',
      phone_auth_disabled: 'O login por telefone está indisponível nesta versão.',
      invalid_passkey: 'Não foi possível validar a passkey. Tente novamente.',
      passkey_already_registered: 'Esta passkey já está cadastrada.',
    };
    return messages[error.code] ?? 'Não foi possível concluir a ação.';
  }
  return 'Não foi possível concluir a ação.';
}

function phoneE164(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length >= 12) {
    return `+${digits}`;
  }
  return `+55${digits}`;
}

function maskPhone(input: string): string {
  const digits = input.replace(/\D/g, '').slice(-11);
  if (digits.length < 11) {
    return '+55 (11) 9****-1234';
  }
  return `+55 (${digits.slice(0, 2)}) ${digits[2]}****-${digits.slice(7)}`;
}

function PhoneMethodUnavailable() {
  return (
    <Page title="Telefone indisponível">
      <StateScreen
        icon="lock"
        title="Telefone indisponível nesta versão"
        text="O beta usa e-mail para entrar. O acesso por telefone volta no lançamento."
        actions={
          <>
            <Btn tone="primary" go="login">
              Voltar para entrar
            </Btn>
            <Btn tone="ghost" go="welcome">
              Início
            </Btn>
          </>
        }
      />
    </Page>
  );
}

function Welcome() {
  const nav = useNav();
  const { setAuth } = useApp();
  const insets = useSafeAreaInsets();
  const { palette, dark } = useTheme();
  const bottomInset = insets.bottom || 24;
  const { width, height } = useWindowDimensions();
  // Recorte "cover" com object-center explícito. O RN não expõe
  // object-position; calcular a escala evita o recorte agressivo que cortava
  // a composição JOGA + silhueta em telas altas.
  const artRatio = 1376 / 768;
  const artWidth = Math.max(width, height / artRatio);
  const artHeight = artWidth * artRatio;
  const scrimColor = dark ? palette.bg : authPhoto.scrim;
  const authArt = require('../../assets/editorial/auth.png');
  const startSignup = (method: 'signup-email' | 'signup-phone') => {
    setAuth({ purpose: 'registration' });
    nav.go(method);
  };
  const emailPrimary = authConfig.signupMethod !== 'phone';
  return (
    <View style={{ flex: 1, backgroundColor: scrimColor, overflow: 'hidden' }}>
      <Image
        source={authArt}
        resizeMode="cover"
        accessibilityIgnoresInvertColors
        style={{
          position: 'absolute',
          left: (width - artWidth) / 2,
          top: (height - artHeight) / 2,
          width: artWidth,
          height: artHeight,
        }}
      />
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 130,
          backgroundColor: dark ? 'rgba(14,14,16,0.7)' : 'rgba(17,17,17,0.55)',
        }}
      />
      <BottomScrim height={Math.round(height * 0.58)} color={scrimColor} />
      <View
        style={{
          flex: 1,
          justifyContent: 'space-between',
          paddingHorizontal: 24,
          paddingTop: insets.top + 18,
          paddingBottom: bottomInset + 16,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <Text
            maxFontSizeMultiplier={1.2}
            style={{
              fontFamily: displayFamily,
              fontSize: 30,
              lineHeight: 32,
              letterSpacing: 0.8,
              textTransform: 'uppercase',
              color: authPhoto.ink,
              includeFontPadding: false,
            }}
          >
            JOGA
          </Text>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: palette.lime }} />
        </View>

        <View style={{ gap: 20 }}>
          <View style={{ gap: 8 }}>
            <Text
              maxFontSizeMultiplier={1.1}
              style={{
                fontFamily: displayFamily,
                fontSize: 48,
                lineHeight: 44,
                letterSpacing: -0.8,
                textTransform: 'uppercase',
                color: authPhoto.ink,
                includeFontPadding: false,
              }}
            >
              Crie sua conta
            </Text>
            <Text style={{ fontSize: 15, lineHeight: 22, color: authPhoto.muted }}>
              Escolha como começar no JOGA e entre em quadra.
            </Text>
          </View>

          <View style={{ gap: 12 }}>
            <Pressable
              onPress={() => startSignup(emailPrimary ? 'signup-email' : 'signup-phone')}
              accessibilityRole="button"
              style={({ pressed }) => ({
                minHeight: 52,
                borderRadius: 999,
                backgroundColor: palette.lime,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: pressed ? 0.88 : 1,
              })}
            >
              <Text
                style={{ fontSize: 15, lineHeight: 20, fontWeight: '800', color: palette.brandInk }}
              >
                {emailPrimary ? 'Criar conta com e-mail' : 'Criar conta com telefone'}
              </Text>
            </Pressable>

            {authConfig.emailEnabled && authConfig.phoneEnabled ? (
              <Pressable
                onPress={() => startSignup(emailPrimary ? 'signup-phone' : 'signup-email')}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  minHeight: 50,
                  borderRadius: 999,
                  backgroundColor: 'rgba(245,245,247,0.14)',
                  borderWidth: 1,
                  borderColor: 'rgba(245,245,247,0.25)',
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: pressed ? 0.82 : 1,
                })}
              >
                <Text
                  style={{ fontSize: 15, lineHeight: 20, fontWeight: '700', color: authPhoto.ink }}
                >
                  {emailPrimary ? 'Criar conta com telefone' : 'Criar conta com e-mail'}
                </Text>
              </Pressable>
            ) : null}
          </View>

          <Pressable onPress={() => nav.go('terms')} accessibilityRole="link">
            <Text
              style={{
                fontSize: 12,
                lineHeight: 18,
                color: 'rgba(212,212,216,0.9)',
                textAlign: 'center',
              }}
            >
              Ao continuar, você concorda com os{' '}
              <Text style={{ color: authPhoto.ink, textDecorationLine: 'underline' }}>
                Termos de uso
              </Text>{' '}
              e a{' '}
              <Text style={{ color: authPhoto.ink, textDecorationLine: 'underline' }}>
                Política de privacidade
              </Text>
              .
            </Text>
          </Pressable>

          <View style={{ alignItems: 'center', gap: 4 }}>
            <Pressable
              onPress={() => {
                setAuth({ purpose: 'login' });
                nav.go('login');
              }}
              accessibilityRole="button"
              style={({ pressed }) => ({ paddingVertical: 6, opacity: pressed ? 0.7 : 1 })}
            >
              <Text
                style={{
                  fontSize: 13.5,
                  lineHeight: 18,
                  fontWeight: '700',
                  color: authPhoto.ink,
                  textDecorationLine: 'underline',
                  textAlign: 'center',
                }}
              >
                Já tem uma conta? Entrar aqui
              </Text>
            </Pressable>
            <Pressable
              onPress={() => nav.go('login')}
              accessibilityRole="button"
              style={({ pressed }) => ({ paddingVertical: 4, opacity: pressed ? 0.7 : 1 })}
            >
              <Text style={{ fontSize: 12, lineHeight: 16, color: 'rgba(212,212,216,0.85)' }}>
                Entrar com passkey
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

function OnboardingOne() {
  const { setOnboarding } = useApp();
  const [selected, setSelected] = useState<string[]>(['Futebol 5x5']);
  const [level, setLevel] = useState('Intermediário');
  const [court, setCourt] = useState('Tanto faz');
  const { palette } = useTheme();
  const nav = useNav();
  const options = ['Futebol 5x5', 'Vôlei 6x6', 'Basquete 3x3', 'Tênis'];
  const toggle = (item: string) => {
    setSelected((current) =>
      current.includes(item) ? current.filter((value) => value !== item) : [...current, item],
    );
  };
  return (
    <Page
      brandHeader
      back={false}
      footer={
        <Btn
          tone="primary"
          onPress={() => {
            setOnboarding({
              formats: selected,
              level: levelFromLabel(level),
              courtPreference: courtFromLabel(court),
            });
            nav.go('onboarding-2');
          }}
        >
          Continuar
        </Btn>
      }
    >
      <AuthHead
        step="Passo 1 de 3 · esporte"
        title="O que você joga?"
        subtitle="Escolha seus esportes. O nível e a quadra abaixo valem para o primeiro formato."
      />
      <Progress value={33} />
      <ChipRow>
        {options.map((item) => (
          <Chip
            key={item}
            on={selected.includes(item)}
            icon={item === 'Futebol 5x5' ? 'bolt' : undefined}
            onPress={() => toggle(item)}
          >
            {item}
          </Chip>
        ))}
      </ChipRow>
      <Card>
        <Txt variant="h3">Seu nível no futebol 5x5</Txt>
        <Txt variant="tiny" style={{ marginTop: 4, marginBottom: 10 }}>
          Nível autodeclarado para partidas casuais.
        </Txt>
        <Seg>
          {['Iniciante', 'Intermediário', 'Avançado'].map((item) => (
            <SegBtn key={item} on={level === item} onPress={() => setLevel(item)}>
              {item}
            </SegBtn>
          ))}
        </Seg>
      </Card>
      <Card>
        <Txt variant="h3">Onde prefere jogar?</Txt>
        <Txt variant="tiny" style={{ marginTop: 4, marginBottom: 10 }}>
          É um filtro de compatibilidade, não uma fila separada.
        </Txt>
        <Seg>
          {['Públicas', 'Particulares', 'Tanto faz'].map((item) => (
            <SegBtn key={item} on={court === item} onPress={() => setCourt(item)}>
              {item}
            </SegBtn>
          ))}
        </Seg>
      </Card>
      <Notice tone="blue" icon="info">
        Você pode mudar tudo depois em{' '}
        <Text style={{ fontWeight: '800', color: palette.ink }}>
          Perfil → Modalidades e formatos
        </Text>
        .
      </Notice>
    </Page>
  );
}

function OnboardingTwo() {
  const { onboarding, setOnboarding } = useApp();
  const { palette } = useTheme();
  const rows: { day: string; weekday: number; label: string }[] = [
    { day: 'Terça', weekday: 2, label: 'onb-0' },
    { day: 'Quarta', weekday: 3, label: 'onb-1' },
    { day: 'Sábado', weekday: 6, label: 'onb-2' },
  ];
  const windowsFor = (weekday: number) =>
    onboarding.windows.filter((window) => window.weekday === weekday);
  const [editorDay, setEditorDay] = useState<number | null>(null);
  return (
    <>
      <Page
        brandHeader
        footer={
          <Btn tone="primary" go="onboarding-3">
            Continuar
          </Btn>
        }
      >
        <AuthHead
          step="Passo 2 de 3 · disponibilidade"
          title="Quando você joga?"
          subtitle="Horários da semana ajudam o matching a encontrar partidas no seu tempo."
        />
        <Progress value={66} />
        <Card>
          <Txt variant="h3">Seus horários</Txt>
          <Txt variant="tiny" style={{ marginTop: 4, marginBottom: 8 }}>
            Você pode adicionar mais de um horário no mesmo dia.
          </Txt>
          <View>
            {rows.map((row, index) => {
              const windows = windowsFor(row.weekday);
              return (
                <View
                  key={row.label}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingVertical: 11,
                    borderBottomWidth: index === rows.length - 1 ? 0 : 1,
                    borderBottomColor: palette.line,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 14,
                        lineHeight: 17,
                        fontWeight: '800',
                        color: palette.ink,
                      }}
                    >
                      {row.day}
                    </Text>
                    <Text
                      style={{ fontSize: 13, lineHeight: 18, color: palette.muted, marginTop: 2 }}
                    >
                      {windows.length === 0
                        ? '—'
                        : windows
                            .map(
                              (window) =>
                                `${window.start_time.slice(0, 5)}–${window.end_time.slice(0, 5)}`,
                            )
                            .join('\n')}
                    </Text>
                  </View>
                  <IconBtn
                    icon="plus"
                    label={`Adicionar horário de ${row.day.toLowerCase()}`}
                    onPress={() => setEditorDay(row.weekday)}
                  />
                </View>
              );
            })}
          </View>
        </Card>
        <Card tone="flat">
          <Row between>
            <Txt variant="h3">Fuso</Txt>
            <Pill icon="globe">America/Sao_Paulo</Pill>
          </Row>
        </Card>
      </Page>
      <AddWindowSheet
        key={editorDay ?? 'closed'}
        visible={editorDay !== null}
        initialWeekday={editorDay ?? 1}
        onClose={() => setEditorDay(null)}
        onAdd={(window) => setOnboarding({ windows: [...onboarding.windows, window] })}
      />
    </>
  );
}

function OnboardingThree() {
  const nav = useNav();
  const { palette } = useTheme();
  const {
    onboarding,
    setOnboarding,
    session,
    profile,
    catalog,
    setProfile,
    refreshCore,
    visualCatalog,
    saveVisual,
  } = useApp();
  const [name, setName] = useState(onboarding.displayName);
  const [busy, setBusy] = useState(false);

  const locate = async () => {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        nav.toast('Localização não autorizada.');
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      if (session) {
        const updated = await api.profile.setRegionLocation(
          session.accessToken,
          position.coords.latitude,
          position.coords.longitude,
          8,
        );
        setProfile(updated);
      }
      nav.toast('Localização aproximada ativada.');
    } catch {
      nav.toast('Não foi possível obter a localização.');
    }
  };

  const finish = async () => {
    setBusy(true);
    try {
      if (session) {
        await api.profile.update(session.accessToken, name, null);
        const selected = onboarding.formats
          .map((item) => {
            const format = catalog
              .flatMap((sport) => sport.formats)
              .find((candidate) => candidate.name === item);
            return format
              ? {
                  format_id: format.id,
                  level: onboarding.level,
                  court_preference: onboarding.courtPreference,
                }
              : null;
          })
          .filter(
            (item): item is { format_id: string; level: string; court_preference: string } =>
              !!item,
          );
        if (selected.length > 0) {
          await api.profile.replaceSports(session.accessToken, selected);
        }
        await api.profile.replaceAvailability(session.accessToken, onboarding.windows);
        await saveVisual(onboarding.visual);
        await refreshCore();
      }
    } catch {
      nav.toast('Não foi possível salvar o perfil agora.');
    } finally {
      setBusy(false);
      nav.reset('home');
    }
  };

  return (
    <Page
      brandHeader
      footer={
        <Btn tone="primary" onPress={finish} disabled={busy}>
          {busy ? 'Salvando…' : 'Começar a jogar'}
        </Btn>
      }
    >
      <AuthHead
        step="Passo 3 de 3 · região e identidade"
        title="Onde e como você aparece?"
        subtitle="Sua região aproximada e seu ícone entram no cartão e nos convites."
      />
      <Progress value={100} />
      <Card>
        <Row between>
          <Txt variant="h3">Região</Txt>
          <Badge tone="green">GPS livre</Badge>
        </Row>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 }}>
          <IconBtn icon="pin" label="Usar localização" ink onPress={locate} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14, lineHeight: 17, fontWeight: '800', color: palette.ink }}>
              Usar localização do aparelho
            </Text>
            <Text style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}>
              {profile?.region
                ? `${profile.region.city ?? 'Região'} · raio de ${profile.region.radius_km} km`
                : 'Sem região definida'}
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }}>
          <IconBtn icon="search" label="Buscar por CEP" toast="Busca por CEP é do passe" />
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={{ fontSize: 14, lineHeight: 17, fontWeight: '800', color: palette.ink }}>
                Buscar por CEP
              </Text>
              <Badge tone="blue">PASSE</Badge>
            </View>
            <Text style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}>
              Disponível no plano gratuito apenas com GPS
            </Text>
          </View>
        </View>
      </Card>
      <Card>
        <Row between>
          <Txt variant="h3">Sua identidade</Txt>
          <Badge>catálogo de ícones</Badge>
        </Row>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 12 }}>
          <IdentityBadge
            size={112}
            identity={onboarding.visual}
            catalog={visualCatalog}
            palette={palette}
          />
          <View style={{ flex: 1 }}>
            <Text
              style={{
                fontSize: 14,
                lineHeight: 17,
                fontWeight: '800',
                color: name ? palette.ink : palette.muted,
              }}
            >
              {name || 'Seu nome'}
            </Text>
            <Text style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}>
              Escolha um ícone do catálogo. Sem boneco e sem upload de foto.
            </Text>
          </View>
        </View>
        <ChipRow style={{ marginTop: 12 }}>
          {visualItems(visualCatalog, 'icon')
            .slice(0, 8)
            .map((item) => (
              <Chip
                key={item.key}
                on={onboarding.visual.icon_key === item.key}
                onPress={() =>
                  setOnboarding({
                    visual: {
                      ...onboarding.visual,
                      icon_key: item.key,
                      catalog_version: catalogVersionOf(visualCatalog),
                    },
                  })
                }
              >
                {item.name}
              </Chip>
            ))}
        </ChipRow>
      </Card>
      <Field label="Nome de exibição">
        <Input
          value={name}
          onChangeText={setName}
          maxLength={60}
          placeholder="Como os outros te veem"
        />
      </Field>
      <Notice tone="blue" icon="shield">
        Sua credencial de login verifica a conta, mas nunca aparece no perfil.
      </Notice>
    </Page>
  );
}

function SignupPhone() {
  const nav = useNav();
  const { palette } = useTheme();
  const { auth, setAuth } = useApp();
  const [phone, setPhone] = useState('');
  // Consentimento começa desmarcado: o app não aceita termos pelo jogador.
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);

  const request = async () => {
    if (!accepted) {
      nav.toast('Aceite os termos para continuar.');
      return;
    }
    setBusy(true);
    try {
      const challenge = await api.auth.requestChallenge(
        phoneE164(phone),
        auth.purpose === 'login' ? 'login' : 'registration',
      );
      setAuth({ phone, challengeId: challenge.challenge_id });
      nav.go('otp');
    } catch (error) {
      nav.toast(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  if (!authConfig.phoneEnabled) {
    return <PhoneMethodUnavailable />;
  }

  return (
    <Page title="Qual é o seu telefone?">
      <Txt variant="lead">
        Vamos enviar um código de 6 dígitos. Seu número não vira identidade pública.
      </Txt>{' '}
      <Field label="Telefone">
        <InputPrefix
          input={
            <Input
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              maxLength={15}
              placeholder="(11) 90000-0000"
              style={{ borderWidth: 0, borderRadius: 0, minHeight: 50 }}
            />
          }
        >
          +55
        </InputPrefix>
      </Field>
      <Check checked={accepted} onChange={setAccepted}>
        Aceito os <Text style={{ fontWeight: '800', color: palette.ink }}>Termos de uso</Text> e a{' '}
        <Text style={{ fontWeight: '800', color: palette.ink }}>Política de privacidade</Text>.
      </Check>
      <TextBtn go="terms" muted>
        Ler termos de uso e política de privacidade
      </TextBtn>
      <Btn tone="primary" onPress={request} disabled={busy}>
        {busy ? 'Enviando…' : 'Receber código'}
      </Btn>
      <TextBtn
        muted
        onPress={() => {
          setAuth({ purpose: 'login' });
          nav.go('login');
        }}
      >
        Já tenho conta
      </TextBtn>
      <Notice icon="lock">Código de uso único, com prazo e limite de tentativas.</Notice>
    </Page>
  );
}

function Otp() {
  const nav = useNav();
  const { auth, setAuth, setSession, loadProfile, session, signOut } = useApp();
  const { palette, dark } = useTheme();
  const params = nav.params;
  const phoneChange = params.phoneChange === 1;
  const challengeParam = typeof params.challengeId === 'string' ? params.challengeId : null;
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<ElementRef<typeof TextInput>>(null);
  const effectiveChallenge = challengeParam ?? auth.challengeId;
  const masked = useMemo(() => maskPhone(auth.phone), [auth.phone]);

  if (!authConfig.phoneEnabled) {
    return <PhoneMethodUnavailable />;
  }

  const verify = async () => {
    if (!effectiveChallenge) {
      nav.toast('Solicite um novo código para continuar.');
      nav.go('signup-phone');
      return;
    }
    if (code.length !== 6) {
      nav.toast('Digite os 6 dígitos.');
      return;
    }
    setBusy(true);
    try {
      if (phoneChange) {
        if (session) {
          await api.auth.phoneChangeConfirm(session.accessToken, effectiveChallenge, code);
          await signOut();
          nav.toast('Telefone alterado. Entre novamente.');
          nav.reset('session-expired');
        }
        return;
      }
      await api.auth.verifyChallenge(effectiveChallenge, code);
      if (auth.purpose === 'login') {
        const tokens = await api.auth.login(effectiveChallenge, {
          name: Platform.OS === 'ios' ? 'iPhone' : 'Android',
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
        });
        await setSession(tokens);
        await loadProfile();
        nav.reset('home');
      } else {
        setAuth({ verifiedChallengeId: effectiveChallenge });
        nav.go('passkey');
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === 'invalid_code_or_challenge') {
        nav.go('otp-error');
      } else {
        nav.toast(errorText(error));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page
      brandHeader
      footer={
        <Btn tone="primary" onPress={verify} disabled={busy || code.length !== 6}>
          {busy ? 'Verificando…' : 'Verificar'}
        </Btn>
      }
    >
      <AuthHead
        step="Verificação por telefone"
        title="Digite o código"
        subtitle={`Enviamos seis dígitos para ${masked}.`}
      />
      <View style={{ position: 'relative' }}>
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8 }}>
          {Array.from({ length: 6 }, (_, index) => {
            const digit = code[index] ?? '';
            const active = focused && index === Math.min(code.length, 5);
            return (
              <View
                key={index}
                style={{
                  flex: 1,
                  maxWidth: 52,
                  height: 56,
                  borderRadius: 12,
                  borderWidth: active ? 2 : 1.5,
                  borderColor: active ? (dark ? palette.focus : palette.ink) : palette.lineStrong,
                  backgroundColor: palette.surface,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text
                  maxFontSizeMultiplier={1.2}
                  style={{
                    fontSize: 24,
                    lineHeight: 28,
                    fontWeight: '900',
                    color: digit ? palette.ink : palette.muted,
                  }}
                >
                  {digit || '·'}
                </Text>
              </View>
            );
          })}
        </View>
        <TextInput
          ref={inputRef}
          value={code}
          onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          caretHidden
          accessibilityLabel="Código de verificação de 6 dígitos"
          returnKeyType="done"
          onSubmitEditing={verify}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            opacity: 0.02,
            color: 'transparent',
            fontSize: 1,
          }}
        />
      </View>
      <Row between>
        <Txt variant="tiny">
          Expira em <Text style={{ fontWeight: '800', color: palette.ink }}>04:58</Text>
        </Txt>
        <TextBtn muted toast="Novo código em 42 s">
          Reenviar em 42 s
        </TextBtn>
      </Row>
      <TextBtn muted onPress={() => nav.go('signup-phone')}>
        Trocar número
      </TextBtn>
    </Page>
  );
}

function Passkey() {
  const nav = useNav();
  const { auth, setSession, loadProfile } = useApp();
  const [busy, setBusy] = useState(false);

  const complete = async () => {
    if (!auth.verifiedChallengeId) {
      nav.reset('onboarding-1');
      return;
    }
    setBusy(true);
    try {
      const tokens = await api.auth.register(auth.verifiedChallengeId, {
        name: Platform.OS === 'ios' ? 'iPhone' : 'Android',
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
      });
      await setSession(tokens);
      try {
        if (!passkeyAvailable()) {
          throw new Error('passkey_unavailable');
        }
        const options = await api.auth.passkeyRegistrationOptions(tokens.access_token);
        const credential = await createPasskey(options.public_key);
        await api.auth.passkeyRegistrationVerify(
          tokens.access_token,
          options.challenge_id,
          credential,
          Platform.OS === 'ios' ? 'iPhone' : 'Android',
        );
      } catch {
        nav.toast(
          'Conta criada. A passkey pode ser adicionada depois em Configurações › Segurança.',
        );
      }
      await loadProfile();
      nav.reset('onboarding-1');
    } catch (error) {
      nav.toast(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page
      brandHeader
      footer={
        <Btn tone="primary" icon="shield" onPress={complete} disabled={busy}>
          {busy ? 'Criando…' : 'Criar passkey'}
        </Btn>
      }
    >
      <AuthHead
        step="Segurança da conta"
        title="Crie sua passkey"
        subtitle="Entre com biometria ou bloqueio do aparelho, sem esperar código."
      />
      <Card>
        <Txt variant="h3">Sem digitar código</Txt>
        <Txt variant="sub" style={{ marginTop: 5 }}>
          A passkey fica no dispositivo, é mais rápida nas próximas vezes e pode ser revogada depois
          em Configurações › Segurança.
        </Txt>
      </Card>
      <Notice tone="blue" icon="info">
        {authConfig.phoneEnabled
          ? 'Você pode usar o telefone como alternativa, mas SMS sozinho não recupera a conta.'
          : 'Você pode entrar também pelo código enviado ao seu e-mail.'}
      </Notice>
      <Btn tone="ghost" onPress={complete} disabled={busy}>
        Agora não
      </Btn>
      <TextBtn go="passkey-unsupported" muted>
        Não consigo usar passkey neste aparelho
      </TextBtn>
    </Page>
  );
}

function Login() {
  const nav = useNav();
  const { setAuth, setSession, loadProfile } = useApp();
  const [busy, setBusy] = useState(false);
  const webUrl = process.env.EXPO_PUBLIC_WEB_URL?.trim() ?? '';

  const openVenuePanel = async () => {
    if (!webUrl) {
      nav.toast('O painel das quadras estará disponível em breve.');
      return;
    }
    try {
      await Linking.openURL(webUrl);
    } catch {
      nav.toast('Não foi possível abrir o painel agora.');
    }
  };

  const enterWithPasskey = async () => {
    if (busy) {
      return;
    }
    if (!passkeyAvailable()) {
      nav.toast('A passkey exige o development build Android; o módulo iOS ainda não existe.');
      return;
    }
    setBusy(true);
    try {
      const options = await api.auth.passkeyAuthenticationOptions();
      const credential = await getPasskey(options.public_key);
      const tokens = await api.auth.passkeyAuthenticationVerify(options.challenge_id, credential, {
        name: Platform.OS === 'ios' ? 'iPhone' : 'Android',
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
      });
      await setSession(tokens);
      await loadProfile();
      nav.reset('home');
    } catch (error) {
      nav.toast(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page brandHeader>
      <AuthHead
        step="Acesso à conta"
        title="Entrar"
        subtitle="Use sua passkey ou outro método. A passkey é mais rápida nas próximas vezes."
      />
      <Btn tone="primary" icon="shield" onPress={enterWithPasskey} disabled={busy}>
        {busy ? 'Abrindo…' : 'Usar passkey'}
      </Btn>
      <SectionTitle right={<Muted>ou</Muted>}>Outros acessos</SectionTitle>
      {authConfig.emailEnabled ? (
        <Btn
          tone="ghost"
          icon="mail"
          onPress={() => {
            setAuth({ purpose: 'login' });
            nav.go('login-email');
          }}
        >
          Entrar com e-mail
        </Btn>
      ) : null}
      {authConfig.phoneEnabled ? (
        <Btn
          tone="ghost"
          icon="user"
          onPress={() => {
            setAuth({ purpose: 'login' });
            nav.go('signup-phone');
          }}
        >
          Entrar com telefone
        </Btn>
      ) : null}
      <TextBtn
        muted
        onPress={() => void openVenuePanel()}
        accessibilityRole="link"
        accessibilityLabel="Abrir o painel das quadras no navegador"
      >
        Você é uma quadra? Entrar por aqui.
      </TextBtn>
      <TextBtn go="forgot-password" muted>
        Esqueci minha senha
      </TextBtn>
      <TextBtn go="recovery" muted>
        Recuperar conta
      </TextBtn>
    </Page>
  );
}

function Recovery() {
  const nav = useNav();
  const { palette } = useTheme();
  const items = [
    {
      icon: 'shield' as const,
      title: 'Usar passkey de outro dispositivo',
      sub: 'Recomendado',
      go: 'login',
    },
    ...(authConfig.emailEnabled
      ? [
          {
            icon: 'mail' as const,
            title: 'Redefinir senha por e-mail',
            sub: 'Código no endereço principal',
            go: 'forgot-password',
          },
        ]
      : []),
    ...(authConfig.phoneEnabled
      ? [
          {
            icon: 'user' as const,
            title: 'Receber código no telefone',
            sub: 'Só não basta sozinho',
            go: 'otp',
          },
        ]
      : []),
    {
      icon: 'chat' as const,
      title: 'Falar com suporte',
      sub: 'Análise de risco e auditoria',
      go: 'support',
    },
  ];
  return (
    <Page title="Recuperar conta">
      <Txt variant="lead">Se você perdeu o aparelho, ainda dá para voltar com segurança.</Txt>
      <CardList>
        {items.map((item, index) => (
          <ListRow
            key={item.title}
            onPress={() => nav.go(item.go)}
            last={index === items.length - 1}
          >
            <View style={{ width: 46, alignItems: 'center' }}>
              <ListIcon icon={item.icon} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                {item.title}
              </Text>
              <Text style={{ fontSize: 13, color: palette.muted, marginTop: 2 }}>{item.sub}</Text>
            </View>
            <Text style={{ color: palette.muted }}>›</Text>
          </ListRow>
        ))}
      </CardList>
      <Notice tone="red" icon="alert">
        Nunca pedimos código por telefone, chat ou e-mail fora do fluxo do app.
      </Notice>
    </Page>
  );
}

function Terms() {
  const nav = useNav();
  const { setAuth } = useApp();
  const { palette } = useTheme();
  const readOnly = nav.params.readOnly === 1;
  const [terms, setTerms] = useState<TermsVersion | null>(null);
  const [termsReady, setTermsReady] = useState(!readOnly);
  // Aceite explícito: os dois consentimentos obrigatórios começam desmarcados.
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);
  useEffect(() => {
    if (!readOnly) {
      return;
    }
    let active = true;
    api.legal
      .currentTerms()
      .then((result) => {
        if (active) {
          setTerms(result.terms);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) {
          setTermsReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, [readOnly]);
  const items = [
    ['O JOGA intermedeia a reserva', 'A quadra é a fornecedora; o ingresso é crédito de serviço.'],
    [
      'Cancelamento tem prazo',
      'Antes do prazo, o valor volta em ingressos; depois, falta sem aviso.',
    ],
    [
      'Devolução é em ingressos',
      'O saldo volta para seus ingressos quando a reserva não se completa.',
    ],
    ['Sem fotos de pessoas', 'Identidade por ícones; fotos só de quadras.'],
  ];
  return (
    <Page
      brandHeader
      footer={
        readOnly ? undefined : (
          <Btn
            tone="primary"
            disabled={!acceptedTerms || !acceptedPrivacy}
            onPress={() => {
              setAuth({ purpose: 'registration' });
              nav.replace(authConfig.signupMethod === 'phone' ? 'signup-phone' : 'signup-email');
            }}
          >
            Aceitar e continuar
          </Btn>
        )
      }
    >
      <AuthHead
        step={readOnly ? 'Documento vigente' : 'Antes de começar'}
        title={readOnly ? 'Termos e privacidade' : 'Termos de uso'}
        subtitle={
          readOnly
            ? 'Texto publicado pela plataforma e aceito na criação da conta.'
            : 'Leia o resumo e aceite os dois consentimentos obrigatórios para continuar.'
        }
      />
      {readOnly && termsReady ? (
        terms ? (
          <Card>
            <Row between>
              <Txt variant="h3">Termos de uso</Txt>
              <Badge tone="blue">v{terms.version}</Badge>
            </Row>
            <Text
              style={{
                marginTop: 8,
                fontSize: 13,
                lineHeight: 20,
                color: palette.ink,
              }}
            >
              {terms.content}
            </Text>
          </Card>
        ) : (
          <Notice tone="orange" icon="info">
            Nenhuma versão dos Termos foi publicada ainda. Quando existir, o texto vigente aparece
            aqui e a compra de crédito exige o aceite.
          </Notice>
        )
      ) : null}
      <Card>
        <Txt variant="h3">O que você precisa saber</Txt>
        <View style={{ marginTop: 6 }}>
          {items.map(([title, sub], index) => (
            <View
              key={title}
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 10,
                paddingVertical: 11,
                borderBottomWidth: index === items.length - 1 ? 0 : 1,
                borderBottomColor: palette.line,
              }}
            >
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: palette.green,
                  marginTop: 6,
                }}
              />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>{title}</Text>
                <Text style={{ fontSize: 13, color: palette.muted, marginTop: 2 }}>{sub}</Text>
              </View>
            </View>
          ))}
        </View>
      </Card>
      {readOnly ? (
        <Btn tone="primary" back>
          Entendi
        </Btn>
      ) : (
        <>
          <Check checked={acceptedTerms} onChange={setAcceptedTerms}>
            Li e aceito os Termos de uso.
          </Check>
          <Check checked={acceptedPrivacy} onChange={setAcceptedPrivacy}>
            Li a Política de privacidade e o tratamento de localização.
          </Check>
          <Check>Aceito receber notificações de prazos e partidas.</Check>
          <TextBtn go="terms-privacy" muted>
            Ler termos completos
          </TextBtn>
        </>
      )}
    </Page>
  );
}

function PhoneChange() {
  const nav = useNav();
  const { session } = useApp();
  const { palette } = useTheme();
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const request = async () => {
    if (!session) {
      nav.go('otp');
      return;
    }
    setBusy(true);
    try {
      const challenge = await api.auth.phoneChangeChallenge(session.accessToken, phoneE164(phone));
      nav.go('otp', { phoneChange: 1, challengeId: challenge.challenge_id });
    } catch (error) {
      nav.toast(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  if (!authConfig.phoneEnabled) {
    return <PhoneMethodUnavailable />;
  }

  return (
    <Page title="Trocar telefone">
      <Card tone="flat">
        <Row between>
          <Txt variant="tiny">Telefone atual</Txt>
          <Text style={{ fontWeight: '900', color: palette.ink, fontVariant: ['tabular-nums'] }}>
            +55 (11) 9****-1234
          </Text>
        </Row>
      </Card>
      <Field label="Novo telefone">
        <InputPrefix
          input={
            <Input
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              maxLength={15}
              placeholder="(11) 90000-0000"
              style={{ borderWidth: 0, borderRadius: 0, minHeight: 50 }}
            />
          }
        >
          +55
        </InputPrefix>
      </Field>
      <Notice tone="orange" icon="alert">
        Depois da confirmação, todas as sessões serão encerradas, inclusive esta.
      </Notice>
      <Btn tone="primary" onPress={request} disabled={busy}>
        {busy ? 'Enviando…' : 'Enviar código ao novo número'}
      </Btn>
    </Page>
  );
}

function SessionExpired() {
  return (
    <Page title="Sessão" back={false}>
      <StateScreen
        icon="lock"
        title="Sessão encerrada"
        text={
          authConfig.emailEnabled
            ? 'Por segurança, sua sessão expirou. Entre novamente com passkey ou e-mail.'
            : 'Por segurança, sua sessão expirou. Entre novamente com passkey.'
        }
        actions={
          <>
            <Btn tone="primary" go="login">
              Entrar novamente
            </Btn>
            <Btn tone="ghost" go="welcome">
              Voltar ao início
            </Btn>
          </>
        }
      />
    </Page>
  );
}

function PasskeyUnsupported() {
  return (
    <Page title="Passkey">
      <StateScreen
        icon="shield"
        title="Este aparelho não suporta passkey"
        text={
          authConfig.emailEnabled
            ? 'Você pode entrar com o e-mail e configurar uma passkey em outro dispositivo depois.'
            : 'Você pode entrar com o telefone e configurar uma passkey em outro dispositivo depois.'
        }
        actions={
          <>
            <Btn tone="primary" go={authConfig.emailEnabled ? 'login-email' : 'login'}>
              {authConfig.emailEnabled ? 'Entrar com e-mail' : 'Entrar'}
            </Btn>
            <Btn tone="ghost" go="support">
              Falar com suporte
            </Btn>
          </>
        }
      />
    </Page>
  );
}

function OtpError() {
  return (
    <Page title="Código">
      <StateScreen
        icon="alert"
        title="Código expirado"
        text="O código anterior não vale mais. Peça um novo código. Não pedimos código por telefone ou chat."
        actions={
          <>
            <Btn tone="primary" go="signup-phone">
              Pedir novo código
            </Btn>
            <Btn tone="ghost" go="login">
              Voltar para entrar
            </Btn>
          </>
        }
      />
    </Page>
  );
}

export const entranceScreens: ScreenDef[] = [
  { id: 'welcome', render: () => <Welcome /> },
  { id: 'onboarding-1', render: () => <OnboardingOne /> },
  { id: 'onboarding-2', render: () => <OnboardingTwo /> },
  { id: 'onboarding-3', render: () => <OnboardingThree /> },
  { id: 'signup-phone', render: () => <SignupPhone /> },
  { id: 'otp', render: () => <Otp /> },
  { id: 'passkey', render: () => <Passkey /> },
  { id: 'login', render: () => <Login /> },
  { id: 'recovery', render: () => <Recovery /> },
  { id: 'terms', render: () => <Terms /> },
  { id: 'phone-change', render: () => <PhoneChange /> },
  { id: 'session-expired', render: () => <SessionExpired /> },
  { id: 'passkey-unsupported', render: () => <PasskeyUnsupported /> },
  { id: 'otp-error', render: () => <OtpError /> },
];
