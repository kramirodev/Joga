import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, View } from 'react-native';

import { api, ApiError } from '../api/client';
import type { PostalCode } from '../api/types';
import { useApp } from '../state/app';
import {
  canUseCepRegion,
  cepApplyError,
  cepDigits,
  cepLookupError,
  cityStateLabel,
  formatCep,
  isCepComplete,
  mergeCepHistory,
  precisionLabel,
  sourceLabel,
  type CepErrorCopy,
  type CepFailureInput,
  type CepHistoryEntry,
} from '../state/cep';
import { clearCepHistory, loadCepHistory, saveCepHistory } from '../state/cepHistory';
import { useNav, useTheme } from '../state/context';
import { useActiveInterval } from '../state/useActiveInterval';
import { Icon } from '../ui/icons';
import {
  Badge,
  Btn,
  Card,
  CardHeader,
  CardList,
  Field,
  Input,
  InlineNotice,
  Kv,
  ListRow,
  LoadingState,
  Notice,
  Page,
  StateScreen,
  TextBtn,
  Txt,
} from '../ui/kit';
import { Text } from '../ui/text';

const FALLBACK_RADIUS_KM = 8;

type GateState = 'checking' | 'active' | 'locked' | 'error';

function failureInput(error: unknown): CepFailureInput {
  if (error instanceof ApiError) {
    return {
      status: error.status,
      code: error.code,
      retryAfterSeconds: error.retryAfterSeconds,
    };
  }
  return {};
}

function announce(message: string) {
  AccessibilityInfo.announceForAccessibility(message);
}

/**
 * Busca por CEP do Passe de Elite.
 *
 * O entitlement vem de `GET /me/season-pass`; sem `active = true` a tela fica
 * bloqueada e nenhum resultado é exibido. A resolução do endereço, o cache e o
 * rate limit são do servidor (`GET /geo/postal-codes/{cep}`), e a aplicação da
 * região usa o `PUT /me/region` já existente antes de abrir a fila.
 */
export function RegionCep() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, profile, seasonPass, seasonPassUnavailable, loadSeasonPass, applyProfile } =
    useApp();

  const [gateError, setGateError] = useState(false);
  const [serverDenied, setServerDenied] = useState(false);
  const [cep, setCep] = useState('');
  const [result, setResult] = useState<PostalCode | null>(null);
  const [lookupError, setLookupError] = useState<CepErrorCopy | null>(null);
  const [applyError, setApplyError] = useState<CepErrorCopy | null>(null);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [history, setHistory] = useState<CepHistoryEntry[]>([]);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const historyRef = useRef<CepHistoryEntry[]>([]);
  const searchSeq = useRef(0);

  const gate: GateState =
    serverDenied || !session
      ? 'locked'
      : seasonPass
        ? seasonPass.active
          ? 'active'
          : 'locked'
        : seasonPassUnavailable
          ? 'locked'
          : gateError
            ? 'error'
            : 'checking';

  // Só consulta o servidor quando o estado ainda não chegou ao app. O passe
  // carregado no boot é a resposta do servidor; nada é inferido localmente.
  useEffect(() => {
    if (!session || seasonPass || seasonPassUnavailable || gateError) {
      return;
    }
    let active = true;
    loadSeasonPass().catch(() => {
      if (active) {
        setGateError(true);
      }
    });
    return () => {
      active = false;
    };
  }, [gateError, loadSeasonPass, seasonPass, seasonPassUnavailable, session]);

  useEffect(() => {
    let active = true;
    void loadCepHistory().then((entries) => {
      if (active) {
        historyRef.current = entries;
        setHistory(entries);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const cooldownSeconds = cooldownUntil > now ? Math.ceil((cooldownUntil - now) / 1000) : 0;
  useActiveInterval(() => setNow(Date.now()), 1000, cooldownSeconds > 0);

  const runSearch = useCallback(
    async (override?: string) => {
      const digits = cepDigits(override ?? cep);
      const seq = ++searchSeq.current;
      setApplyError(null);
      setLookupError(null);

      if (!isCepComplete(digits)) {
        setResult(null);
        setBusy(false);
        const copy = cepLookupError({ status: 400, code: 'invalid_postal_code' });
        setLookupError(copy);
        announce(`${copy.title}. ${copy.message}`);
        return;
      }

      if (!session || gate !== 'active' || serverDenied) {
        setResult(null);
        setBusy(false);
        setServerDenied(true);
        const copy = cepLookupError({ status: 403, code: 'season_pass_required' });
        setLookupError(copy);
        announce(`${copy.title}. ${copy.message}`);
        return;
      }

      setBusy(true);
      setResult(null);
      setCooldownUntil(0);
      setNow(Date.now());
      announce('Consultando o CEP.');
      try {
        const found = await api.geo.postalCode(session.accessToken, digits);
        if (seq !== searchSeq.current) {
          return;
        }
        setResult(found);
        setCep(formatCep(digits));
        const entry: CepHistoryEntry = {
          postal_code: found.postal_code,
          city: found.city,
          state: found.state,
        };
        const nextHistory = mergeCepHistory(historyRef.current, entry);
        historyRef.current = nextHistory;
        setHistory(nextHistory);
        void saveCepHistory(nextHistory);
        announce(
          `CEP encontrado. ${cityStateLabel(found.city, found.state)}${
            found.neighborhood ? `, bairro ${found.neighborhood}` : ''
          }${found.street ? `, ${found.street}` : ''}.`,
        );
      } catch (error) {
        if (seq !== searchSeq.current) {
          return;
        }
        const copy = cepLookupError(failureInput(error));
        if (copy.kind === 'locked') {
          setServerDenied(true);
          setResult(null);
        }
        setLookupError(copy);
        if (copy.retryAfterSeconds) {
          setNow(Date.now());
          setCooldownUntil(Date.now() + copy.retryAfterSeconds * 1000);
        }
        announce(`${copy.title}. ${copy.message}`);
      } finally {
        if (seq === searchSeq.current) {
          setBusy(false);
        }
      }
    },
    [cep, gate, serverDenied, session],
  );

  const applyRegion = useCallback(async () => {
    if (!result || !session || applying) {
      return;
    }
    setApplyError(null);
    if (gate !== 'active' || serverDenied) {
      setServerDenied(true);
      return;
    }
    setApplying(true);
    const radius = profile?.region?.radius_km ?? FALLBACK_RADIUS_KM;
    try {
      const updated = await api.profile.setRegionCep(
        session.accessToken,
        result.postal_code,
        radius,
      );
      applyProfile(updated);
      const label = cityStateLabel(result.city, result.state);
      announce(`Região atualizada para ${label}. Abrindo a fila.`);
      nav.toast(`Região atualizada para ${label}.`);
      nav.go('queue', { mode: 'casual' });
    } catch (error) {
      const copy = cepApplyError(failureInput(error));
      if (copy.kind === 'locked') {
        setServerDenied(true);
        setResult(null);
      }
      setApplyError(copy);
      announce(`${copy.title}. ${copy.message}`);
    } finally {
      setApplying(false);
    }
  }, [
    applying,
    gate,
    nav,
    profile?.region?.radius_km,
    result,
    serverDenied,
    session,
    applyProfile,
  ]);

  const searchAgain = (entry: CepHistoryEntry) => {
    setCep(formatCep(entry.postal_code));
    void runSearch(entry.postal_code);
  };

  const clearHistory = () => {
    historyRef.current = [];
    setHistory([]);
    void clearCepHistory();
    announce('Histórico de CEPs apagado.');
  };

  const retryLookup = () => {
    setCooldownUntil(0);
    setLookupError(null);
    void runSearch();
  };

  const retryGate = () => {
    setGateError(false);
  };

  if (gate === 'checking') {
    return (
      <Page brandHeader title="Busca por CEP">
        <LoadingState label="Confirmando seu Passe de Elite." variant="cards" />
      </Page>
    );
  }

  if (gate === 'error') {
    return (
      <Page brandHeader title="Busca por CEP">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível confirmar seu Passe"
          text="Verifique a conexão e tente de novo. A busca só abre com o Passe de Elite ativo."
          actions={
            <>
              <Btn tone="primary" onPress={retryGate}>
                Tentar novamente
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

  if (gate === 'locked') {
    return (
      <Page brandHeader title="Busca por CEP">
        <StateScreen
          icon="lock"
          title="CEP é do Passe de Elite"
          text={
            serverDenied
              ? 'A busca por CEP não está liberada agora. Confira seu Passe de Elite e tente de novo.'
              : 'O plano gratuito usa a localização do aparelho. O Passe de Elite libera a busca por outra região.'
          }
          actions={
            <>
              <Btn tone="primary" onPress={() => nav.go('season-pass')}>
                Conhecer o Passe de Elite
              </Btn>
              <Btn tone="ghost" go="region">
                Usar localização
              </Btn>
            </>
          }
        />
      </Page>
    );
  }

  const radius = profile?.region?.radius_km ?? FALLBACK_RADIUS_KM;
  const usableResult = canUseCepRegion(result);
  const retryBlocked = cooldownSeconds > 0;

  return (
    <Page brandHeader title="Busca por CEP" sub={`Passe de Elite · raio de ${radius} km`}>
      <Card>
        <CardHeader title="Consultar CEP" badge={<Badge tone="blue">ELITE</Badge>} />
        <Txt variant="tiny" style={{ marginTop: 6 }}>
          Busque partidas em outra cidade pelo CEP. A quadra e o raio continuam sendo definidos na
          fila.
        </Txt>
        <View style={{ marginTop: 12 }}>
          <Field label="CEP">
            <Input
              value={cep}
              onChangeText={(value) => {
                // Editar invalida a busca em voo: o resultado antigo não pode
                // continuar visível para um CEP diferente.
                searchSeq.current += 1;
                setCep(formatCep(value));
                setBusy(false);
                setResult(null);
                setLookupError(null);
                setApplyError(null);
              }}
              keyboardType="number-pad"
              inputMode="numeric"
              autoComplete="postal-code"
              textContentType="postalCode"
              maxLength={9}
              placeholder="00000-000"
              returnKeyType="search"
              onSubmitEditing={() => void runSearch()}
              accessibilityLabel="CEP"
              accessibilityHint="Digite os 8 números do CEP. A máscara é aplicada automaticamente."
            />
          </Field>
        </View>
        <View style={{ marginTop: 12 }}>
          <Btn
            tone="primary"
            icon="search"
            onPress={() => void runSearch()}
            disabled={busy || retryBlocked}
          >
            {busy ? 'Buscando…' : 'Buscar CEP'}
          </Btn>
        </View>
        {busy ? (
          <View
            accessibilityLiveRegion="polite"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 9,
              marginTop: 12,
            }}
          >
            <ActivityIndicator color={palette.ink} />
            <Text style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}>
              Consultando a base de CEP…
            </Text>
          </View>
        ) : null}
      </Card>

      {lookupError ? (
        <View accessibilityLiveRegion="assertive" style={{ gap: 8 }}>
          <Notice tone="orange" icon={lookupError.kind === 'network' ? 'wifi-off' : 'alert'}>
            <Text style={{ fontWeight: '800' }}>{lookupError.title}</Text>
            {`\n${lookupError.message}`}
          </Notice>
          {lookupError.canRetry ? (
            <Btn tone="ghost" onPress={retryLookup} disabled={busy || retryBlocked}>
              {retryBlocked ? `Tentar novamente em ${cooldownSeconds}s` : 'Tentar novamente'}
            </Btn>
          ) : null}
        </View>
      ) : null}

      {result ? (
        <Card>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt variant="tiny">CEP {formatCep(result.postal_code)}</Txt>
              <Text
                accessibilityRole="header"
                style={{
                  fontSize: 28,
                  lineHeight: 28,
                  fontWeight: '900',
                  letterSpacing: -0.5,
                  color: palette.ink,
                  marginTop: 2,
                }}
              >
                {cityStateLabel(result.city, result.state)}
              </Text>
            </View>
            <Badge tone={usableResult ? 'green' : 'orange'}>
              {usableResult ? 'LOCALIZADO' : 'SEM MAPA'}
            </Badge>
          </View>

          <View style={{ gap: 2, marginTop: 12 }}>
            {result.neighborhood ? <Kv label="Bairro" value={result.neighborhood} /> : null}
            {result.street ? <Kv label="Logradouro" value={result.street} /> : null}
            <Kv label="Precisão" value={precisionLabel(result)} />
            <Kv label="Fonte" value={sourceLabel(result.source)} />
          </View>

          {!usableResult ? (
            <View style={{ marginTop: 10 }}>
              <InlineNotice tone="orange" icon="alert">
                O CEP existe, mas não tem localização suficiente para posicionar a fila. Escolha
                outro CEP.
              </InlineNotice>
            </View>
          ) : null}

          {applyError ? (
            <View accessibilityLiveRegion="assertive" style={{ marginTop: 10, gap: 8 }}>
              <InlineNotice tone="orange" icon="alert">
                <Text style={{ fontWeight: '800' }}>{applyError.title}</Text>
                {`\n${applyError.message}`}
              </InlineNotice>
              {applyError.canRetry ? (
                <Btn tone="ghost" onPress={() => void applyRegion()} disabled={applying}>
                  {applying ? 'Abrindo a fila…' : 'Tentar novamente'}
                </Btn>
              ) : null}
            </View>
          ) : null}

          <View style={{ marginTop: 12 }}>
            <Btn
              tone="primary"
              icon="pin"
              onPress={() => void applyRegion()}
              disabled={applying || !usableResult}
            >
              {applying ? 'Abrindo a fila…' : 'Buscar partidas nesta região'}
            </Btn>
          </View>
          {usableResult ? (
            <Txt variant="tiny" style={{ marginTop: 8 }}>
              A região do perfil passa a ser {cityStateLabel(result.city, result.state)} · {radius}{' '}
              km.
            </Txt>
          ) : null}
        </Card>
      ) : null}

      {history.length > 0 ? (
        <Card>
          <CardHeader title="Buscas recentes" badge={<Badge>{`${history.length} de 3`}</Badge>} />
          <View style={{ marginTop: 10 }}>
            <CardList>
              {history.map((entry, index) => (
                <ListRow
                  key={entry.postal_code}
                  last={index === history.length - 1}
                  onPress={() => searchAgain(entry)}
                >
                  <Icon name="pin" size={18} color={palette.muted} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      style={{
                        fontSize: 14,
                        lineHeight: 19,
                        fontWeight: '800',
                        color: palette.ink,
                      }}
                    >
                      {formatCep(entry.postal_code)}
                    </Text>
                    <Text style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}>
                      {cityStateLabel(entry.city, entry.state)}
                    </Text>
                  </View>
                  <Icon name="search" size={17} color={palette.muted} />
                </ListRow>
              ))}
            </CardList>
          </View>
          <View style={{ marginTop: 4 }}>
            <TextBtn muted onPress={clearHistory}>
              Limpar buscas recentes
            </TextBtn>
          </View>
        </Card>
      ) : null}

      <Notice tone="blue" icon="info">
        A busca usa uma base pública de CEP. Nenhuma localização exata do aparelho é enviada.
      </Notice>
    </Page>
  );
}
