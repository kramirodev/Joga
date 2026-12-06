import { useCallback, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Pressable, View } from 'react-native';

import { api, ApiError, describeApiError } from '../api/client';
import type {
  ClosedLobbyDetail,
  ClosedLobbyJoinRequest,
  ClosedLobbyQueueJoinMode,
  ClosedLobbySummary,
} from '../api/types';
import { useApp } from '../state/app';
import {
  QUEUE_JOIN_OPTIONS,
  canEditQueueJoinMode,
  casualSuggestionFormats,
  closedLobbyErrorCopy,
  courtTypeLabel,
  joinActionLabel,
  joinRequestItems,
  joinRequestPerson,
  localDateTime,
  queueJoinBadge,
  queueJoinHint,
  queueJoinMode,
  spotsLeft,
  suggestionItems,
  ticketRequirementCopy,
} from '../state/closedLobby';
import { useNav, useTheme } from '../state/context';
import { useActiveInterval } from '../state/useActiveInterval';
import { useScreenFocus } from '../state/useScreenFocus';
import { IdentityBadge } from '../ui/IdentityBadge';
import {
  Badge,
  Btn,
  BtnRow,
  Card,
  CardHeader,
  CardList,
  Chip,
  ChipRow,
  EmptyState,
  Field,
  Input,
  Kv,
  ListRow,
  LoadingState,
  Notice,
  Page,
  Row,
  Seg,
  SegBtn,
  Txt,
} from '../ui/kit';
import { shortDate, timeOnly } from '../ui/datetime';
import { identityFromSeed } from '../ui/identity';
import { Text } from '../ui/text';
import type { ScreenDef } from './types';

function errorCopy(error: unknown): string {
  if (error instanceof ApiError) {
    return closedLobbyErrorCopy(error.code, error.status);
  }
  return 'Não foi possível concluir a ação. Tente novamente.';
}

function dateInputValue(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function timeInputValue(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function nextHour(): Date {
  const value = new Date();
  value.setSeconds(0, 0);
  value.setMinutes(0);
  value.setHours(value.getHours() + 1);
  return value;
}

function QueueModeChoice({
  selected,
  onSelect,
}: {
  selected: ClosedLobbyQueueJoinMode;
  onSelect: (mode: ClosedLobbyQueueJoinMode) => void;
}) {
  const { palette, dark } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      {QUEUE_JOIN_OPTIONS.map((option) => {
        const active = selected === option.value;
        return (
          <Pressable
            key={option.value}
            onPress={() => onSelect(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            style={({ pressed }) => ({
              borderWidth: 1.5,
              borderColor: active ? (dark ? palette.lime : palette.ink) : palette.lineStrong,
              backgroundColor: active ? palette.limeSoft : palette.surface,
              borderRadius: 14,
              paddingHorizontal: 14,
              paddingVertical: 12,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              opacity: pressed ? 0.9 : 1,
            })}
          >
            <View
              style={{
                width: 22,
                height: 22,
                borderRadius: 11,
                borderWidth: 2,
                borderColor: active ? (dark ? palette.lime : palette.ink) : palette.lineStrong,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {active ? (
                <View
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 5,
                    backgroundColor: dark ? palette.lime : palette.ink,
                  }}
                />
              ) : null}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 15, fontWeight: '800', color: palette.ink }}>
                {option.label}
              </Text>
              <Text style={{ fontSize: 12.5, lineHeight: 18, color: palette.muted }}>
                {option.description}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function LobbyStatusBadges({ mode }: { mode: unknown }) {
  const badge = queueJoinBadge(mode);
  return <Badge tone={badge.tone}>{badge.label}</Badge>;
}

function LobbySummaryCard({ lobby, onPress }: { lobby: ClosedLobbySummary; onPress: () => void }) {
  const { palette } = useTheme();
  const start = new Date(lobby.scheduled_start_at);
  const free = spotsLeft(lobby);
  return (
    <Card onPress={onPress}>
      <Row between wrap style={{ rowGap: 6 }}>
        <LobbyStatusBadges mode={lobby.queue_join_mode} />
        <Txt variant="tiny">
          {shortDate(start)} · {timeOnly(start)}
        </Txt>
      </Row>
      <Txt variant="h2" style={{ marginTop: 6, marginBottom: 2 }}>
        {lobby.format?.name ?? 'Lobby'}
      </Txt>
      <Text style={{ fontSize: 13, lineHeight: 19, color: palette.muted }}>
        {courtTypeLabel(lobby.court_type)} · {free} {free === 1 ? 'vaga' : 'vagas'}
      </Text>
      <Txt variant="tiny" style={{ marginTop: 4 }}>
        {ticketRequirementCopy(lobby)}
      </Txt>
      <Row between style={{ marginTop: 12 }}>
        <Txt variant="tiny">Dono: {lobby.owner?.display_name ?? 'Jogador'}</Txt>
        <Text style={{ color: palette.muted }}>›</Text>
      </Row>
    </Card>
  );
}

export function LobbyOpen() {
  const nav = useNav();
  const { session } = useApp();
  const [items, setItems] = useState<ClosedLobbySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session) {
      setLoading(false);
      return;
    }
    try {
      const result = await api.closedLobbies.list(session.accessToken, { limit: 30 });
      setItems(Array.isArray(result.items) ? result.items : []);
      setError(null);
    } catch (cause) {
      setError(errorCopy(cause));
      if (__DEV__) {
        console.warn('GET /closed-lobbies falhou', describeApiError(cause));
      }
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useScreenFocus('lobby-open', () => {
    void load();
  });

  return (
    <Page title="Lobbies">
      <Txt variant="lead">
        Veja quem já marcou partida. Lobbies abertos à fila aceitam jogadores do casual; os demais
        entram só por convite.
      </Txt>
      {loading ? <LoadingState label="Carregando lobbies." variant="list" /> : null}
      {error ? (
        <>
          <Notice tone="orange" icon="alert">
            {error}
          </Notice>
          <Btn tone="ghost" onPress={() => void load()}>
            Tentar de novo
          </Btn>
        </>
      ) : null}
      {!loading && !error && items.length === 0 ? (
        <EmptyState
          title="Nenhum lobby aberto"
          text="Quando alguém marcar uma partida, ela aparece aqui. Você também pode criar seu próprio lobby."
          actions={
            <Btn tone="primary" go="lobby-create">
              Criar lobby
            </Btn>
          }
        />
      ) : null}
      {items.map((lobby) => (
        <LobbySummaryCard
          key={lobby.id}
          lobby={lobby}
          onPress={() => nav.go('closed-lobby-detail', { lobbyId: lobby.id })}
        />
      ))}
      <Btn tone="primary" icon="plus" go="lobby-create">
        Criar lobby
      </Btn>
    </Page>
  );
}

export function LobbyCreate() {
  const nav = useNav();
  const { catalog, session, primaryFormatId } = useApp();
  const initial = useMemo(() => nextHour(), []);
  const formats = useMemo(
    () =>
      catalog.flatMap((sport) =>
        sport.formats.map((format) => ({
          id: format.id,
          name: format.name,
          sport: sport.name,
        })),
      ),
    [catalog],
  );
  const [formatId, setFormatId] = useState(primaryFormatId ?? '');
  const selectedFormat = formats.find((format) => format.id === formatId) ?? formats[0] ?? null;
  const [courtType, setCourtType] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC');
  const [paymentSplit, setPaymentSplit] = useState<'OWNER_100' | 'OWNER_50' | 'ALL'>('OWNER_100');
  const [queueMode, setQueueMode] = useState<ClosedLobbyQueueJoinMode>('CLOSED');
  const [date, setDate] = useState(dateInputValue(initial));
  const [time, setTime] = useState(timeInputValue(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    if (busy) {
      return;
    }
    if (!session) {
      setError('Entre para criar um lobby.');
      return;
    }
    const targetFormat = formatId || selectedFormat?.id || '';
    if (!targetFormat) {
      setError('Escolha um esporte para o lobby.');
      return;
    }
    const start = localDateTime(date, time);
    if (!start || start.getTime() <= Date.now()) {
      setError('Escolha uma data e um horário no futuro.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const lobby = await api.closedLobbies.create(session.accessToken, {
        format_id: targetFormat,
        court_type: courtType,
        payment_split: courtType === 'PRIVATE' ? paymentSplit : undefined,
        scheduled_start_at: start.toISOString(),
        queue_join_mode: queueMode,
      });
      AccessibilityInfo.announceForAccessibility('Lobby criado.');
      nav.toast('Lobby criado.');
      nav.replace('closed-lobby-detail', { lobbyId: lobby.id });
    } catch (cause) {
      setError(errorCopy(cause));
      if (__DEV__) {
        console.warn('POST /closed-lobbies falhou', describeApiError(cause));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="Criar lobby">
      <Txt variant="lead">Marque o jogo e escolha quem pode completar a sua vaga.</Txt>
      <Field label="Esporte">
        <ChipRow>
          {formats.map((format) => (
            <Chip
              key={format.id}
              on={format.id === (formatId || selectedFormat?.id)}
              onPress={() => setFormatId(format.id)}
            >
              {format.name}
            </Chip>
          ))}
        </ChipRow>
      </Field>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Field label="Data">
            <Input value={date} onChangeText={setDate} maxLength={10} placeholder="AAAA-MM-DD" />
          </Field>
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Horário">
            <Input value={time} onChangeText={setTime} maxLength={5} placeholder="HH:MM" />
          </Field>
        </View>
      </View>
      <Field label="Quadra">
        <Seg>
          <SegBtn on={courtType === 'PUBLIC'} onPress={() => setCourtType('PUBLIC')}>
            Pública
          </SegBtn>
          <SegBtn on={courtType === 'PRIVATE'} onPress={() => setCourtType('PRIVATE')}>
            Privada
          </SegBtn>
        </Seg>
      </Field>
      {courtType === 'PRIVATE' ? (
        <Field label="Como dividir a quadra">
          <Seg>
            <SegBtn on={paymentSplit === 'OWNER_100'} onPress={() => setPaymentSplit('OWNER_100')}>
              Eu pago
            </SegBtn>
            <SegBtn on={paymentSplit === 'OWNER_50'} onPress={() => setPaymentSplit('OWNER_50')}>
              Metade
            </SegBtn>
            <SegBtn on={paymentSplit === 'ALL'} onPress={() => setPaymentSplit('ALL')}>
              Todos
            </SegBtn>
          </Seg>
        </Field>
      ) : null}
      <Field label="Aceitar jogadores da fila?">
        <QueueModeChoice selected={queueMode} onSelect={setQueueMode} />
      </Field>
      <Notice tone="blue" icon="info">
        {queueMode === 'CLOSED'
          ? 'Só quem você convidar entra neste lobby.'
          : queueMode === 'AUTO'
            ? 'A vaga é ocupada na hora por quem está na fila casual. Não há cobrança de ingressos ao entrar.'
            : 'Você recebe os pedidos e decide quem entra, um por vez.'}
      </Notice>
      {courtType === 'PRIVATE' ? (
        <Notice icon="wallet">
          Quadra privada pede saldo mínimo de ingressos para entrar. O saldo é conferido, não
          consumido na entrada.
        </Notice>
      ) : null}
      {error ? (
        <Notice tone="orange" icon="alert">
          {error}
        </Notice>
      ) : null}
      <Btn tone="primary" onPress={() => void create()} disabled={busy || !session}>
        {busy ? 'Criando…' : 'Criar lobby'}
      </Btn>
      <Btn tone="ghost" go="lobby-open">
        Ver lobbies
      </Btn>
    </Page>
  );
}

export function ClosedLobbyDetailScreen() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session } = useApp();
  const lobbyId = typeof nav.params.lobbyId === 'string' ? nav.params.lobbyId : null;
  const [lobby, setLobby] = useState<ClosedLobbyDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [requests, setRequests] = useState<ClosedLobbyJoinRequest[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [modeBusy, setModeBusy] = useState(false);
  const [modeError, setModeError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session || !lobbyId) {
      setLoading(false);
      return;
    }
    try {
      const result = await api.closedLobbies.get(session.accessToken, lobbyId);
      setLobby(result);
      setError(null);
    } catch (cause) {
      setError(errorCopy(cause));
      if (__DEV__) {
        console.warn('GET /closed-lobbies/{id} falhou', describeApiError(cause));
      }
    } finally {
      setLoading(false);
    }
  }, [lobbyId, session]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useScreenFocus('closed-lobby-detail', () => {
    void load();
  });

  const owner = !!lobby?.viewer?.is_owner;
  const member = !!lobby?.viewer?.is_member;
  const mode = queueJoinMode(lobby?.queue_join_mode);
  const canSeeRequests = owner && mode === 'APPROVAL';

  const loadRequests = useCallback(async () => {
    if (!session || !lobbyId || !canSeeRequests) {
      setRequests([]);
      return;
    }
    setRequestsLoading(true);
    setRequestsError(null);
    try {
      const result = await api.closedLobbies.listJoinRequests(session.accessToken, lobbyId);
      setRequests(joinRequestItems(result));
    } catch (cause) {
      setRequestsError(errorCopy(cause));
      if (__DEV__) {
        console.warn('GET join-requests falhou', describeApiError(cause));
      }
    } finally {
      setRequestsLoading(false);
    }
  }, [canSeeRequests, lobbyId, session]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadRequests();
  }, [loadRequests]);

  useActiveInterval(() => void load(), 20_000, !!session && !!lobbyId);
  useActiveInterval(() => void loadRequests(), 20_000, canSeeRequests);

  const join = async () => {
    if (!session || !lobbyId || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (mode === 'APPROVAL') {
        await api.closedLobbies.requestJoin(session.accessToken, lobbyId);
        setRequested(true);
        AccessibilityInfo.announceForAccessibility('Pedido enviado ao dono do lobby.');
        nav.toast('Pedido enviado. O dono do lobby decide.');
      } else {
        const updated = await api.closedLobbies.join(session.accessToken, lobbyId);
        setLobby(updated);
        AccessibilityInfo.announceForAccessibility('Você entrou no lobby.');
        nav.toast('Você entrou no lobby.');
      }
    } catch (cause) {
      setError(errorCopy(cause));
      if (__DEV__) {
        console.warn('Entrada em lobby falhou', describeApiError(cause));
      }
    } finally {
      setBusy(false);
    }
  };

  const decide = async (request: ClosedLobbyJoinRequest, decision: 'approve' | 'decline') => {
    if (!session || !lobbyId || decidingId) {
      return;
    }
    setDecidingId(request.id);
    setRequestsError(null);
    try {
      if (decision === 'approve') {
        const updated = await api.closedLobbies.approveJoinRequest(
          session.accessToken,
          lobbyId,
          request.id,
        );
        if (updated && updated.id) {
          setLobby(updated);
        } else {
          await load();
        }
      } else {
        await api.closedLobbies.declineJoinRequest(session.accessToken, lobbyId, request.id);
      }
      setRequests((current) => current.filter((item) => item.id !== request.id));
      nav.toast(decision === 'approve' ? 'Pedido aprovado.' : 'Pedido recusado.');
    } catch (cause) {
      setRequestsError(errorCopy(cause));
      if (__DEV__) {
        console.warn('Decisão de pedido falhou', describeApiError(cause));
      }
    } finally {
      setDecidingId(null);
    }
  };

  const changeQueueMode = async (next: ClosedLobbyQueueJoinMode) => {
    if (!session || !lobbyId || modeBusy || next === mode) {
      return;
    }
    setModeBusy(true);
    setModeError(null);
    try {
      const updated = await api.closedLobbies.setQueueJoinMode(session.accessToken, lobbyId, next);
      setLobby(updated);
      nav.toast('Regra de entrada atualizada.');
    } catch (cause) {
      setModeError(errorCopy(cause));
      if (__DEV__) {
        console.warn('PATCH queue_join_mode falhou', describeApiError(cause));
      }
    } finally {
      setModeBusy(false);
    }
  };

  if (loading) {
    return (
      <Page title="Lobby">
        <LoadingState label="Carregando lobby." variant="cards" />
      </Page>
    );
  }

  if (!lobbyId) {
    return (
      <Page title="Lobby">
        <EmptyState
          title="Escolha um lobby"
          text="Abra um lobby pela lista para ver horário, quadra e vagas."
          actions={
            <Btn tone="primary" go="lobby-open">
              Ver lobbies
            </Btn>
          }
        />
      </Page>
    );
  }

  if (!lobby) {
    return (
      <Page title="Lobby">
        <EmptyState
          title="Lobby indisponível"
          text={error ?? 'Este lobby não existe mais ou não pôde ser carregado.'}
          actions={
            <>
              <Btn tone="ghost" onPress={() => void load()}>
                Tentar de novo
              </Btn>
              <Btn tone="ghost" go="lobby-open">
                Ver lobbies
              </Btn>
            </>
          }
        />
      </Page>
    );
  }

  const start = new Date(lobby.scheduled_start_at);
  const free = spotsLeft(lobby);
  const canEditMode = canEditQueueJoinMode(lobby);

  return (
    <Page title={lobby.format?.name ?? 'Lobby'}>
      <Card tone="ink">
        <Row between wrap style={{ rowGap: 8 }}>
          <LobbyStatusBadges mode={lobby.queue_join_mode} />
          <Badge>
            {lobby.status === 'FULL' ? 'CHEIO' : `${free} ${free === 1 ? 'vaga' : 'vagas'}`}
          </Badge>
        </Row>
        <Text
          style={{
            fontSize: 30,
            lineHeight: 30,
            fontWeight: '900',
            letterSpacing: -0.8,
            textTransform: 'uppercase',
            color: palette.onInk,
            marginTop: 12,
            marginBottom: 4,
          }}
        >
          {shortDate(start)}
          {'\n'}
          {timeOnly(start)}
        </Text>
        <Txt variant="tiny" color="softOnInk">
          {queueJoinHint(lobby.queue_join_mode)}
        </Txt>
      </Card>

      <Card>
        <Kv label="Quadra" value={courtTypeLabel(lobby.court_type)} />
        <Kv label="Ingressos" value={ticketRequirementCopy(lobby)} />
        {lobby.court_type === 'PRIVATE' ? (
          <Kv
            label="Seu saldo"
            value={
              typeof lobby.tickets_balance === 'number'
                ? `${lobby.tickets_balance} ingressos`
                : 'Indisponível agora'
            }
          />
        ) : null}
        <Kv
          label="Participantes"
          value={`${lobby.participant_count ?? 0} de ${lobby.max_players ?? 0}`}
        />
        <Kv label="Dono" value={lobby.owner?.display_name ?? 'Jogador'} />
      </Card>

      {canEditMode ? (
        <Card>
          <Field label="Aceitar jogadores da fila?">
            <Seg>
              {QUEUE_JOIN_OPTIONS.map((option) => (
                <SegBtn
                  key={option.value}
                  on={mode === option.value}
                  onPress={() => void changeQueueMode(option.value)}
                >
                  {option.label}
                </SegBtn>
              ))}
            </Seg>
          </Field>
          <Txt variant="tiny">{modeBusy ? 'Salvando…' : queueJoinHint(mode)}</Txt>
          {modeError ? (
            <Notice tone="orange" icon="alert">
              {modeError}
            </Notice>
          ) : null}
        </Card>
      ) : null}

      <CardHeader
        title="Quem está dentro"
        badge={<Badge>{lobby.participants?.length ?? 0} jogadores</Badge>}
      />
      {lobby.participants?.length ? (
        <CardList>
          {lobby.participants.map((person, index) => (
            <ListRow key={person.user_id} last={index === (lobby.participants?.length ?? 0) - 1}>
              <IdentityBadge
                size={34}
                identity={identityFromSeed(person.user_id)}
                palette={palette}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                  {person.display_name ?? 'Jogador'}
                  {person.tag ? (
                    <Text style={{ color: palette.muted, fontWeight: '400' }}> {person.tag}</Text>
                  ) : null}
                </Text>
                {person.user_id === lobby.owner?.user_id ? (
                  <Txt variant="tiny">Dono do lobby</Txt>
                ) : null}
              </View>
            </ListRow>
          ))}
        </CardList>
      ) : (
        <Notice icon="users">
          Ninguém entrou ainda. Os participantes aparecem aqui quando alguém entra.
        </Notice>
      )}

      {canSeeRequests ? (
        <>
          <CardHeader
            title="Pedidos para entrar"
            badge={<Badge tone={requests.length > 0 ? 'blue' : 'default'}>{requests.length}</Badge>}
          />
          {requestsLoading ? <LoadingState label="Carregando pedidos." variant="list" /> : null}
          {requestsError ? (
            <>
              <Notice tone="orange" icon="alert">
                {requestsError}
              </Notice>
              <Btn tone="ghost" onPress={() => void loadRequests()}>
                Reler pedidos
              </Btn>
            </>
          ) : null}
          {!requestsLoading && !requestsError && requests.length === 0 ? (
            <Card tone="flat">
              <Txt variant="tiny">
                Nenhum pedido no momento. Quando alguém da fila casual pedir para entrar, aparece
                aqui.
              </Txt>
            </Card>
          ) : null}
          {requests.map((request) => {
            const person = joinRequestPerson(request);
            const deciding = decidingId === request.id;
            return (
              <Card key={request.id} padding={12}>
                <Row between wrap style={{ rowGap: 8 }}>
                  <Row style={{ flexShrink: 1 }}>
                    <IdentityBadge
                      size={34}
                      identity={identityFromSeed(person.userId)}
                      palette={palette}
                    />
                    <View style={{ flexShrink: 1 }}>
                      <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                        {person.name}
                        {person.tag ? (
                          <Text style={{ color: palette.muted, fontWeight: '400' }}>
                            {' '}
                            {person.tag}
                          </Text>
                        ) : null}
                      </Text>
                      <Txt variant="tiny">Quer entrar neste lobby</Txt>
                    </View>
                  </Row>
                  <BtnRow>
                    <Btn
                      tone="primary"
                      small
                      onPress={() => void decide(request, 'approve')}
                      disabled={!!decidingId}
                    >
                      {deciding ? 'Aprovando…' : 'Aprovar'}
                    </Btn>
                    <Btn
                      tone="ghost"
                      small
                      onPress={() => void decide(request, 'decline')}
                      disabled={!!decidingId}
                    >
                      Recusar
                    </Btn>
                  </BtnRow>
                </Row>
              </Card>
            );
          })}
        </>
      ) : null}

      {error ? (
        <Notice tone="orange" icon="alert">
          {error}
        </Notice>
      ) : null}

      {owner ? (
        <Notice icon="lock">
          Você é o dono. A regra de entrada vale para todos os jogadores da fila.
        </Notice>
      ) : member ? (
        <Notice tone="lime" icon="check">
          Você está neste lobby.
        </Notice>
      ) : requested ? (
        <Notice tone="blue" icon="clock">
          Pedido enviado. O dono decide se aceita.
        </Notice>
      ) : mode === 'CLOSED' ? (
        <Btn tone="default" icon="lock" disabled>
          Lobby só por convite
        </Btn>
      ) : (
        <Btn
          tone="primary"
          icon={mode === 'APPROVAL' ? 'clock' : 'check'}
          onPress={() => void join()}
          disabled={busy || free === 0 || lobby.status !== 'OPEN'}
        >
          {busy
            ? 'Enviando…'
            : free === 0
              ? 'Sem vagas'
              : mode === 'APPROVAL'
                ? 'Pedir para entrar'
                : joinActionLabel(mode)}
        </Btn>
      )}
      <Btn tone="ghost" go="lobby-open">
        Ver outros lobbies
      </Btn>
    </Page>
  );
}

/**
 * Card da fila casual. Só renderiza quando existe busca casual ativa e o
 * servidor devolve lobby com vaga aberto à fila. Nunca aparece em ranqueada.
 */
export function QueueLobbySuggestions() {
  const nav = useNav();
  const { palette } = useTheme();
  const { queue, session } = useApp();
  const formats = useMemo(() => casualSuggestionFormats(queue), [queue]);
  const [items, setItems] = useState<ClosedLobbySummary[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [requestedIds, setRequestedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session || formats.length === 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setItems([]);
      return;
    }
    let active = true;
    Promise.all(
      formats.map((formatId) =>
        api.matchmaking
          .lobbySuggestions(session.accessToken, formatId)
          .then(suggestionItems)
          .catch(() => [] as ClosedLobbySummary[]),
      ),
    ).then((groups) => {
      if (!active) {
        return;
      }
      const seen = new Set<string>();
      const merged: ClosedLobbySummary[] = [];
      for (const group of groups) {
        for (const item of group) {
          if (
            seen.has(item.id) ||
            spotsLeft(item) <= 0 ||
            queueJoinMode(item.queue_join_mode) === 'CLOSED'
          ) {
            continue;
          }
          seen.add(item.id);
          merged.push(item);
        }
      }
      setItems(merged.slice(0, 3));
    });
    return () => {
      active = false;
    };
  }, [formats, session]);

  const act = async (lobby: ClosedLobbySummary) => {
    if (!session || busyId) {
      return;
    }
    const mode = queueJoinMode(lobby.queue_join_mode);
    if (mode === 'CLOSED') {
      nav.go('closed-lobby-detail', { lobbyId: lobby.id });
      return;
    }
    setBusyId(lobby.id);
    setError(null);
    try {
      if (mode === 'APPROVAL') {
        await api.closedLobbies.requestJoin(session.accessToken, lobby.id);
        setRequestedIds((current) => [...current, lobby.id]);
        nav.toast('Pedido enviado. O dono do lobby decide.');
      } else {
        await api.closedLobbies.join(session.accessToken, lobby.id);
        nav.toast('Você entrou no lobby.');
        nav.go('closed-lobby-detail', { lobbyId: lobby.id });
      }
    } catch (cause) {
      setError(errorCopy(cause));
      if (__DEV__) {
        console.warn('Entrada pela sugestão falhou', describeApiError(cause));
      }
    } finally {
      setBusyId(null);
    }
  };

  if (items.length === 0) {
    return null;
  }

  return (
    <>
      <CardHeader title="Lobby disponível" badge={<Badge tone="lime">fila casual</Badge>} />
      {items.map((lobby) => {
        const start = new Date(lobby.scheduled_start_at);
        const mode = queueJoinMode(lobby.queue_join_mode);
        const requested = requestedIds.includes(lobby.id);
        const busy = busyId === lobby.id;
        const free = spotsLeft(lobby);
        return (
          <Card key={lobby.id} tone="blue">
            <Row between wrap style={{ rowGap: 6 }}>
              <LobbyStatusBadges mode={lobby.queue_join_mode} />
              <Txt variant="tiny">
                {shortDate(start)} · {timeOnly(start)}
              </Txt>
            </Row>
            <Txt variant="h2" style={{ marginTop: 6, marginBottom: 2 }}>
              {lobby.format?.name ?? 'Lobby'}
            </Txt>
            <Text style={{ fontSize: 13, lineHeight: 19, color: palette.muted }}>
              {free} {free === 1 ? 'vaga' : 'vagas'} · {courtTypeLabel(lobby.court_type)}
            </Text>
            <Txt variant="tiny" style={{ marginTop: 3 }}>
              {ticketRequirementCopy(lobby)}
            </Txt>
            <Row between style={{ marginTop: 10 }}>
              <Btn
                tone="primary"
                small
                block={false}
                onPress={() => void act(lobby)}
                disabled={busy || requested}
              >
                {busy
                  ? 'Enviando…'
                  : requested
                    ? 'Pedido enviado'
                    : mode === 'APPROVAL'
                      ? 'Pedir para entrar'
                      : 'Entrar'}
              </Btn>
              <Btn
                tone="ghost"
                small
                block={false}
                onPress={() => nav.go('closed-lobby-detail', { lobbyId: lobby.id })}
              >
                Ver lobby
              </Btn>
            </Row>
          </Card>
        );
      })}
      {error ? (
        <Notice tone="orange" icon="alert">
          {error}
        </Notice>
      ) : null}
    </>
  );
}

export const closedLobbyScreens: ScreenDef[] = [
  { id: 'lobby-open', tab: 'jogar', render: () => <LobbyOpen /> },
  { id: 'lobby-create', tab: 'jogar', render: () => <LobbyCreate /> },
  { id: 'closed-lobby-detail', tab: 'jogar', render: () => <ClosedLobbyDetailScreen /> },
];
