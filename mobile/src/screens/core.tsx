import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  AppState,
  BackHandler,
  FlatList,
  Image,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Location from 'expo-location';

import { api, ApiError, describeApiError } from '../api/client';
import { subscribeLobby, subscribeRealtime } from '../api/realtime';
import { cache, CACHE_TTL, userCacheKey } from '../cache';
import { useEntryPerf } from '../perf/useEntryPerf';
import type { MatchSummary, PublicPlayer, VisualIdentity, VisualItem } from '../api/types';
import { useApp } from '../state/app';
import { avatarUrlForUser } from '../state/avatar';
import { eloFromProgress } from '../state/elo';
import { useNav, useTheme } from '../state/context';
import {
  avatarTargetFor,
  canRequestFriendship,
  equippedBadgeNames,
  equippedBadges,
  friendSearchPrefill,
  profileClanName,
  profileTagForCard,
  profileTagLabel,
  publicCardFields,
  publicProfileStatus,
  publicProfileStatusLabel,
} from '../state/profileState';
import { consumePendingQueueIntent } from '../state/queueIntent';
import { friendErrorCopy } from '../state/socialState';
import {
  lobbyCreateFailure,
  rememberLobbyForUser,
  type LobbyCreateFailure,
} from '../state/lobbies';
import { activeLobbyIdForInvite, lobbyInviteErrorCopy } from '../state/lobbyInvites';
import { BETA_COURT_MODAL_ID } from '../state/betaCourt';
import { useActiveInterval } from '../state/useActiveInterval';
import { IdentityBadge } from '../ui/IdentityBadge';
import { ChatEmoteBody, ChatEmotePicker } from '../ui/ChatEmotePicker';
import { chatEmoteOptions, emoteToken } from '../ui/emote';
import {
  catalogVersionOf,
  identityFromSeed,
  isLocalVisualCatalog,
  visualItems,
} from '../ui/identity';
import { AddWindowSheet } from '../ui/AddWindowSheet';
import { DateField } from '../ui/DateField';
import { TimeField } from '../ui/TimeField';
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
  IconBtn,
  Input,
  Kv,
  ListIcon,
  ListRow,
  LoadingState,
  Notice,
  Page,
  Photo,
  PhotoCap,
  Pill,
  Progress,
  Range,
  Row,
  Seg,
  SegBtn,
  SegContent,
  StateScreen,
  SystemNotice,
  TeamCard,
  TextBtn,
  TimerCard,
  Txt,
} from '../ui/kit';
import { Kicker, ScreenHero, SectionTitle } from '../ui/editorial';
import { displayFamily } from '../ui/theme';
import {
  countdown,
  dateKeyToLocalDate,
  dateOnly,
  divisionLabel,
  formatSeasonCountdown,
  localDateToKey,
  number,
  roundUpTimeSlot,
  shortDate,
  timeOnly,
  WEEKDAY_NAMES,
} from '../ui/datetime';
import { Text } from '../ui/text';
import { tierLabel } from '../ui/TierEmblem';
import { ELO_ART, eloKeyForTier } from '../ui/tierArt';
import { CardShareSheet, StoryShareCard } from '../ui/CardShareSheet';
import { ProfileCard, type ProfileCardData } from '../ui/ProfileCard';
import { PlayerAvatar } from '../ui/PlayerAvatar';
import { InsigniaMark } from '../ui/InsigniaMark';
import { AvatarSheet } from '../ui/AvatarSheet';
import type { ScreenDef } from './types';
import { QueueScreen, QueueSearch, SportsSearch } from './queue';
import { LobbyKeysScreen, lobbyKeyBalance } from './keys';
import { RegionCep } from './regionCep';
import { Icon } from '../ui/icons';

const TICKET_PURCHASE_DISABLED_TEXT =
  'A compra de pacotes está desativada. A assinatura do Passe JOGA substitui os pacotes de ingressos; seus ingressos e o crédito legado continuam válidos.';

function toastError(nav: { toast: (message: string) => void }, error: unknown) {
  if (error instanceof ApiError) {
    const map: Record<string, string> = {
      network_unavailable: 'Sem conexão. Tente novamente.',
      request_timeout: 'A conexão demorou demais. Tente novamente.',
      region_required: 'Defina sua região antes de entrar na fila.',
      sport_profile_required: 'Escolha uma modalidade no seu perfil.',
      already_queued: 'Você já está em uma fila.',
      ranked_restricted: 'Ranqueada indisponível no momento.',
      invalid_format: 'Formato indisponível.',
      forbidden: 'Ação não permitida.',
      ticket_purchase_disabled: TICKET_PURCHASE_DISABLED_TEXT,
    };
    if (map[error.code]) {
      nav.toast(map[error.code]);
      return;
    }
    if (error.status === 0) {
      nav.toast('Sem conexão. Tente novamente.');
      return;
    }
    // Não mascara respostas inesperadas: status, código e corpo ficam no relatório.
    if (__DEV__) {
      console.warn('Resposta inesperada da API', describeApiError(error));
    }
    nav.toast(`Falha inesperada (${error.status} · ${error.code}).`);
  } else {
    nav.toast('Não foi possível concluir a ação.');
  }
}

function errorDetail(error: unknown): string {
  if (error instanceof ApiError) {
    const map: Record<string, string> = {
      network_unavailable: 'Sem conexão. Tente novamente.',
      request_timeout: 'A conexão demorou demais. Tente novamente.',
      invalid_visual_item: 'Item de identidade inválido.',
      visual_item_locked: 'Este item ainda não está liberado.',
      ticket_purchase_disabled: TICKET_PURCHASE_DISABLED_TEXT,
    };
    if (map[error.code]) {
      return map[error.code];
    }
    if (error.status === 0) {
      return 'Sem conexão. Tente novamente.';
    }
    return `Falha inesperada (${describeApiError(error)}).`;
  }
  return 'Não foi possível concluir a ação.';
}

function Home() {
  const nav = useNav();
  const { palette } = useTheme();
  const {
    wallet,
    progress,
    track,
    matches,
    missions,
    hydrated,
    session,
    unreadNotifications,
    queue,
    catalog,
    cacheFailed,
    lobbyKeysBalance,
    refreshCore,
  } = useApp();
  const [now, setNow] = useState(() => Date.now());
  const [fallbackKeyBalance, setFallbackKeyBalance] = useState<number | null>(null);
  const [keysUnavailable, setKeysUnavailable] = useState(false);
  const keyBalance = lobbyKeysBalance ?? fallbackKeyBalance;
  useActiveInterval(() => setNow(Date.now()), 60_000);
  useEntryPerf('home', !session || hydrated);
  useEffect(() => {
    if (!session || !hydrated) {
      return;
    }
    // O bootstrap já trouxe o saldo no mesmo round trip da home. Só cai na
    // rota detalhada quando o bloco veio indisponível (ou o backend é antigo).
    if (lobbyKeysBalance !== null) {
      return;
    }
    const key = userCacheKey('lobbyKeys', session.userId);
    if (!key) {
      return;
    }
    let active = true;
    const apply = (value: Parameters<typeof lobbyKeyBalance>[0]) => {
      if (!active) {
        return;
      }
      setFallbackKeyBalance(lobbyKeyBalance(value));
      setKeysUnavailable(false);
    };
    cache
      .load(key, () => api.lobbyKeys.get(session.accessToken), {
        ttlMs: CACHE_TTL.keys,
        onUpdate: apply,
        onRevalidateError: () => {
          // Mantém o saldo salvo; o aviso de conexão fica no topo da Home.
        },
      })
      .then((result) => apply(result.data))
      .catch(() => {
        if (active) {
          setKeysUnavailable(true);
        }
      });
    return () => {
      active = false;
    };
  }, [session, hydrated, lobbyKeysBalance]);
  const coreCacheFailed = ['profile', 'wallet', 'season', 'matches', 'notifications', 'queue'].some(
    (name) => cacheFailed[name],
  );
  const nextMatch = matches.find(
    (match) => !['CANCELLED', 'EXPIRED', 'FINALIZED', 'VOIDED'].includes(match.state),
  );
  const start = nextMatch ? new Date(nextMatch.scheduled_start_at) : null;
  const level = progress?.level ?? 0;
  const tier = progress?.tier ?? 'Bronze';
  const xp = progress?.xp_total ?? 0;
  const maxLevelXp = track?.levels[track.levels.length - 1]?.xp_required ?? 4500;
  const percent = Math.min(100, Math.round((xp / Math.max(1, maxLevelXp)) * 100));
  const daysLeft = progress
    ? Math.max(0, Math.ceil((new Date(progress.season.ends_at).getTime() - now) / 86_400_000))
    : 0;
  const mission = missions[0];
  const missionLabel =
    mission?.code === 'play_one'
      ? 'Jogar 1 partida'
      : mission?.code === 'new_venue'
        ? 'Jogar em uma quadra nova'
        : mission?.code === 'on_time_checkin'
          ? 'Check-in até o horário de início'
          : 'Missão da semana';
  const queueEntry = queue[0];
  const formatLabelFor = (formatId?: string) => {
    if (!formatId) {
      return null;
    }
    for (const sport of catalog) {
      const format = sport.formats.find((item) => item.id === formatId);
      if (format) {
        return format.name;
      }
    }
    return null;
  };
  const stateLabel = nextMatch
    ? nextMatch.state === 'PENDING_CONFIRMATION'
      ? 'Confirmar presença'
      : nextMatch.state === 'RESULT_PENDING' || nextMatch.state === 'DISPUTED'
        ? 'Resultado pendente'
        : 'Aguardando presença'
    : 'Sem partida agendada';
  const confirmedCount =
    nextMatch?.participants?.filter((item) => item.confirmed_at || item.checked_in_at).length ?? 0;
  const totalCount = nextMatch?.participants?.length ?? 0;
  const queueMinutes = queueEntry
    ? Math.max(0, Math.floor((now - new Date(queueEntry.created_at).getTime()) / 60_000))
    : 0;
  const keyLabel =
    keysUnavailable || keyBalance == null
      ? 'Chaves'
      : keyBalance === 1
        ? '1 chave'
        : `${keyBalance} chaves`;
  const bellNode = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Pressable
        onPress={() => nav.go('wallet')}
        accessibilityRole="button"
        accessibilityLabel="Ingressos e carteira"
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 999,
          backgroundColor: palette.surface2,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <Icon name="wallet" size={14} color={palette.limeDeep} />
        <Text style={{ fontSize: 12, lineHeight: 14, fontWeight: '800', color: palette.ink }}>
          {wallet ? `${wallet.balance} ingressos` : 'Carteira'}
        </Text>
      </Pressable>
      <Pressable
        onPress={() => nav.go('lobby-keys')}
        accessibilityRole="button"
        accessibilityLabel={
          keyBalance == null ? 'Chaves de lobby' : `Chaves de lobby: ${keyBalance}`
        }
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 5,
          paddingHorizontal: 10,
          paddingVertical: 8,
          borderRadius: 999,
          backgroundColor: palette.surface2,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <Icon name="key" size={14} color={palette.limeDeep} />
        <Text
          numberOfLines={1}
          style={{ fontSize: 12, lineHeight: 14, fontWeight: '800', color: palette.ink }}
        >
          {keyLabel}
        </Text>
      </Pressable>
      <View>
        <IconBtn icon="bell" label="Notificações" go="notifications" />
        {unreadNotifications > 0 ? (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: -3,
              right: -3,
              minWidth: 18,
              height: 18,
              borderRadius: 9,
              paddingHorizontal: 4,
              backgroundColor: palette.lime,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text
              style={{
                color: palette.brandInk,
                fontSize: 10,
                fontWeight: '900',
                fontVariant: ['tabular-nums'],
              }}
            >
              {unreadNotifications > 9 ? '9+' : unreadNotifications}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
  if (session && !hydrated) {
    return (
      <Page brandHeader rightNode={bellNode}>
        <LoadingState label="Buscando sua próxima partida." variant="home" />
      </Page>
    );
  }
  return (
    <Page brandHeader rightNode={bellNode}>
      {coreCacheFailed ? (
        <View style={{ gap: 8 }}>
          <Notice tone="orange" icon="wifi-off">
            Sem conexão agora. Mostrando os dados salvos neste aparelho; alguns números podem estar
            desatualizados.
          </Notice>
          <Btn small block={false} tone="ghost" onPress={() => void refreshCore({ force: true })}>
            Tentar atualizar
          </Btn>
        </View>
      ) : null}
      <ScreenHero
        art="home"
        artWidth={225}
        artHeight={238}
        title={nextMatch ? 'PRÓXIMA\nPARTIDA' : 'CHAMA,\nJOGA.'}
        titleLines={2}
        titleWidth="60%"
        titleSize={62}
        kickerTone={queueEntry ? 'brand' : 'muted'}
        kicker={
          queueEntry
            ? `Fila ativa · ${formatLabelFor(queueEntry.format_id) ?? 'Partida'} · ${queueMinutes} min`
            : start
              ? `Agenda · ${shortDate(start)} ${timeOnly(start)}`
              : 'Agenda · livre'
        }
        actions={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 }}>
            <Btn
              small
              block={false}
              onPress={() => {
                if (!nextMatch) {
                  nav.go('queue', { mode: 'casual' });
                  return;
                }
                if (nextMatch.state === 'PENDING_CONFIRMATION') {
                  nav.go('lobby-t1', { matchId: nextMatch.id });
                  return;
                }
                nav.go('checkin-pre', { matchId: nextMatch.id });
              }}
            >
              {nextMatch ? 'Confirmar' : 'Buscar partida'}
            </Btn>
            {nextMatch ? (
              <Btn
                small
                block={false}
                tone="ghost"
                onPress={() => nav.go('lobby-detail', { matchId: nextMatch.id })}
              >
                Detalhes
              </Btn>
            ) : null}
          </View>
        }
      />

      {nextMatch ? (
        <View style={{ gap: 12 }}>
          <SectionTitle right={<Badge tone="lime">{stateLabel}</Badge>}>
            Sua próxima partida
          </SectionTitle>
          <Card padding={16} onPress={() => nav.go('lobby-detail', { matchId: nextMatch.id })}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text
                  style={{
                    fontSize: 11,
                    lineHeight: 15,
                    fontWeight: '800',
                    letterSpacing: 0.4,
                    textTransform: 'uppercase',
                    color: palette.limeDeep,
                  }}
                >
                  {queueEntry ? (formatLabelFor(queueEntry.format_id) ?? 'Partida') : 'Partida'}
                </Text>
                <Text
                  numberOfLines={1}
                  style={{ fontSize: 15, lineHeight: 21, fontWeight: '800', color: palette.ink }}
                >
                  {start ? `${shortDate(start)} · ${timeOnly(start)}` : 'Partida agendada'}
                </Text>
                <Text style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}>
                  {`Check-in ${countdown(nextMatch.check_in_opens_at)}`}
                </Text>
              </View>
              <View
                style={{
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  borderRadius: 999,
                  backgroundColor: palette.surface,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 14,
                    fontWeight: '800',
                    color: palette.ink,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {`${totalCount} jogadores`}
                </Text>
              </View>
            </View>
            <View
              style={{
                marginTop: 12,
                paddingTop: 10,
                borderTopWidth: 1,
                borderTopColor: palette.line,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: '700',
                  color: palette.ink,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {`${confirmedCount} / ${totalCount} confirmados`}
              </Text>
              <Text style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}>
                {`Check-in às ${timeOnly(nextMatch.check_in_opens_at)}`}
              </Text>
            </View>
          </Card>
        </View>
      ) : (
        <Card padding={20} style={{ gap: 10 }}>
          <Badge>Sem partida agendada</Badge>
          <Text style={{ fontSize: 15, lineHeight: 21, fontWeight: '800', color: palette.ink }}>
            Nenhuma partida marcada para hoje.
          </Text>
          <Text style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}>
            Entre na fila ou escolha uma quadra aberta perto de você.
          </Text>
        </Card>
      )}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginHorizontal: -20 }}
        contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}
      >
        {[
          { icon: 'cal' as const, label: 'Partidas', go: 'matches' },
          { icon: 'search' as const, label: 'Esportes', go: 'sports-search' },
          { icon: 'pin' as const, label: 'Quadras', go: 'venues' },
          { icon: 'clan' as const, label: 'Clã', go: 'clan' },
          { icon: 'trophy' as const, label: 'Ranking', go: 'ranking' },
        ].map((item) => (
          <Pressable
            key={item.label}
            onPress={() => nav.go(item.go)}
            accessibilityRole="button"
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 7,
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderRadius: 999,
              backgroundColor: palette.surface2,
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <Icon name={item.icon} size={15} color={palette.limeDeep} />
            <Text style={{ fontSize: 13, lineHeight: 15, fontWeight: '600', color: palette.ink }}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      <View style={{ borderTopWidth: 1, borderTopColor: palette.line }}>
        <Pressable
          onPress={() => nav.go('missions')}
          accessibilityRole="button"
          style={({ pressed }) => ({
            paddingVertical: 14,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text
              style={{
                fontSize: 11,
                lineHeight: 15,
                fontWeight: '800',
                letterSpacing: 0.4,
                textTransform: 'uppercase',
                color: palette.limeDeep,
              }}
            >
              Missão semanal
            </Text>
            <Text
              numberOfLines={1}
              style={{ fontSize: 15, lineHeight: 21, fontWeight: '700', color: palette.ink }}
            >
              {mission ? missionLabel : 'Nenhuma missão ativa'}
            </Text>
          </View>
          {mission ? (
            <View style={{ alignItems: 'flex-end' }}>
              <Text
                style={{
                  fontSize: 13,
                  lineHeight: 17,
                  fontWeight: '800',
                  color: palette.ink,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {`${Math.min(mission.progress, mission.target)} / ${mission.target}`}
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}>
                {`+${mission.xp_reward} XP`}
              </Text>
            </View>
          ) : null}
        </Pressable>
        <Pressable
          onPress={() => nav.go('season')}
          accessibilityRole="button"
          style={({ pressed }) => ({
            paddingVertical: 14,
            borderTopWidth: 1,
            borderTopColor: palette.line,
            gap: 8,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <Text style={{ fontSize: 14, lineHeight: 19, fontWeight: '800', color: palette.ink }}>
              {`Temporada ${progress?.season.code?.slice(-2) ?? '04'} · Nível ${level}`}
            </Text>
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                color: palette.muted,
                fontVariant: ['tabular-nums'],
              }}
            >
              {`${number(xp)} / ${number(maxLevelXp)} XP`}
            </Text>
          </View>
          <Progress value={percent} />
        </Pressable>
      </View>

      <Kicker tone="muted">{`${daysLeft} dias restantes · ${tier}`}</Kicker>
    </Page>
  );
}

function QueueEmpty() {
  return (
    <Page brandHeader title="Fila">
      <EmptyState
        title="Nenhuma partida agora"
        text="Não há lobby compatível na sua região e janela. Você pode ampliar o raio, mudar o horário ou entrar na espera."
        actions={
          <>
            <Btn tone="primary" go="queue-search">
              Ampliar para 20 km
            </Btn>
            <Btn tone="ghost" go="availability">
              Mudar horário
            </Btn>
            <Btn tone="ghost" disabled>
              Fila de espera em implantação
            </Btn>
          </>
        }
      />
      <Notice icon="info">A espera não garante partida e não cobra ingresso.</Notice>
    </Page>
  );
}

function QueueRestricted() {
  const nav = useNav();
  return (
    <Page brandHeader title="Fila ranqueada">
      <StateScreen
        icon="lock"
        title="Ranqueada indisponível por 7 dias"
        text="Duas faltas sem aviso em 30 dias acionaram uma restrição temporária. O casual continua liberado."
        actions={
          <>
            <Btn tone="primary" onPress={() => nav.go('queue', { mode: 'casual' })}>
              Jogar casual
            </Btn>
            <Btn tone="ghost" go="support">
              Entender a regra
            </Btn>
          </>
        }
      />
    </Page>
  );
}

function LobbyFound() {
  return (
    <Page brandHeader>
      <StateScreen
        icon="check"
        title={'Partida\nencontrada'}
        text="10 jogadores compatíveis. Confirme sua participação para o JOGA solicitar a quadra."
      />
      <Card>
        <Kv label="Formato" value="Futebol 5x5" />
        <Kv label="Horário" value="Ter, 17 nov · 20:00" />
        <Kv label="Região" value="Centro · até 8 km" />
        <Kv label="Modo" value="Casual" />
      </Card>
      <Notice tone="blue" icon="clock">
        A quadra ainda não foi acionada.
      </Notice>
      <Btn tone="primary" go="lobby-t1">
        Confirmar participação
      </Btn>
      <Btn tone="ghost" go="lobby-detail">
        Ver detalhes
      </Btn>
    </Page>
  );
}

function teams(match: MatchSummary | null) {
  if (!match?.participants?.length) {
    return null;
  }
  const active = match.participants.filter((item) => !item.is_substitute);
  const a = active.filter((item) => item.team === 1);
  const b = active.filter((item) => item.team === 2);
  return { a, b };
}

function LobbyDetail() {
  const nav = useNav();
  const { palette } = useTheme();
  const { matches, session, avatar } = useApp();
  const [match, setMatch] = useState<MatchSummary | null>(null);
  const matchId = typeof nav.params.matchId === 'string' ? nav.params.matchId : null;
  useEffect(() => {
    if (matchId && session) {
      api.matches
        .get(session.accessToken, matchId)
        .then(setMatch)
        .catch(() => undefined);
    }
  }, [matchId, session]);
  const current = match ?? matches.find((item) => item.id === matchId) ?? null;
  const grouped = teams(current);
  const lobbyId = typeof nav.params.lobbyId === 'string' ? nav.params.lobbyId : current?.lobby_id;
  const start = current ? new Date(current.scheduled_start_at) : null;
  const cancel = async () => {
    if (session && current) {
      try {
        await api.matches.decline(session.accessToken, current.id);
        nav.replace('lobby-canceled');
      } catch (error) {
        toastError(nav, error);
      }
    } else {
      nav.toast('Escolha uma partida para cancelar a participação.');
    }
  };
  return (
    <Page brandHeader>
      <Kicker>Partida · futebol 5x5</Kicker>
      <Card tone="ink">
        <Row between>
          <Badge tone="lime">CONFIRMADA</Badge>
          <Badge>{current?.state === 'PENDING_CONFIRMATION' ? 'PENDENTE' : 'CASUAL'}</Badge>
        </Row>
        <Text
          style={{
            fontSize: 28,
            lineHeight: 27,
            fontWeight: '900',
            letterSpacing: -0.8,
            textTransform: 'uppercase',
            color: palette.onInk,
            marginTop: 10,
            marginBottom: 4,
          }}
        >
          {start ? `${shortDate(start)} · ${timeOnly(start)}` : 'Horário a confirmar'}
        </Text>
        <Txt variant="tiny" color="softOnInk">
          {current?.state ?? 'Partida'} · local definido na reserva
        </Txt>
      </Card>
      <View style={{ flexDirection: 'row', gap: 7 }}>
        <TimerCard label="Participação" value="ok" note="confirmada" tone="done" />
        <TimerCard label="Quadra" value="ok" note="reserva aceita" tone="done" />
      </View>
      <Card tone="lime">
        <Row between wrap style={{ rowGap: 8 }}>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: '60%', minWidth: 0 }}>
            <Txt variant="label">Ingressos</Txt>
            <Txt variant="h3">Consumo definido na reserva</Txt>
          </View>
          <Badge tone="lime">CONGELADO</Badge>
        </Row>
      </Card>
      <CardHeader
        title="Times"
        badge={<Badge>{current?.participants?.length ?? 10} jogadores</Badge>}
      />
      <View style={{ gap: 8 }}>
        {grouped ? (
          <>
            <TeamCard
              name="Time A"
              badge={<Badge>{grouped.a.length}/5</Badge>}
              players={grouped.a.map((item, index) => ({
                name: item.display_name ?? `Jogador ${index + 1}`,
                role: item.level,
                identity: identityFromSeed(item.user_id),
                avatarUrl: avatarUrlForUser({
                  userId: item.user_id,
                  avatarUrl: item.avatar_url,
                  selfUserId: session?.userId,
                  selfAvatarUrl: avatar?.avatar_url,
                }),
              }))}
            />
            <TeamCard
              name="Time B"
              badge={<Badge>{grouped.b.length}/5</Badge>}
              players={grouped.b.map((item, index) => ({
                name: item.display_name ?? `Jogador ${index + 1}`,
                role: item.level,
                identity: identityFromSeed(item.user_id),
                avatarUrl: avatarUrlForUser({
                  userId: item.user_id,
                  avatarUrl: item.avatar_url,
                  selfUserId: session?.userId,
                  selfAvatarUrl: avatar?.avatar_url,
                }),
              }))}
            />
          </>
        ) : (
          <Notice tone="blue" icon="users">
            Os participantes aparecem quando a partida carregar.
          </Notice>
        )}
      </View>
      <BtnRow>
        <Btn
          tone="primary"
          icon="check"
          onPress={() => nav.go('checkin-pre', { matchId: matchId ?? '' })}
        >
          Check-in
        </Btn>
        <Btn
          tone="ghost"
          onPress={() =>
            nav.go(
              current?.state === 'RESULT_PENDING' || current?.state === 'DISPUTED'
                ? 'result-review'
                : 'report-result',
              { matchId: matchId ?? '' },
            )
          }
        >
          {current?.state === 'RESULT_PENDING' || current?.state === 'DISPUTED'
            ? 'Ver resultado'
            : 'Relatar resultado'}
        </Btn>
      </BtnRow>
      <BtnRow>
        <Btn
          tone="ghost"
          icon="chat"
          onPress={() => nav.go('lobby-chat', { lobbyId: lobbyId ?? '' })}
        >
          Chat
        </Btn>
        <Btn tone="ghost" go="support">
          Suporte
        </Btn>
      </BtnRow>
      <Btn tone="ghost" onPress={() => nav.openModal('cancel', cancel)}>
        Cancelar participação
      </Btn>
    </Page>
  );
}

function LobbyT1() {
  const nav = useNav();
  const { session, matches } = useApp();
  const matchId = typeof nav.params.matchId === 'string' ? nav.params.matchId : matches[0]?.id;
  const match = matches.find((item) => item.id === matchId) ?? null;
  const confirm = async () => {
    if (session && matchId) {
      try {
        await api.matches.confirm(session.accessToken, matchId);
      } catch (error) {
        toastError(nav, error);
        return;
      }
    }
    nav.replace('lobby-detail', { matchId });
  };
  return (
    <Page brandHeader>
      <Kicker>Confirmação de presença</Kicker>
      <TimerCard
        label="Prazo de confirmação"
        value={match ? countdown(match.confirmation_deadline) : '--'}
        note={match ? `até ${timeOnly(match.confirmation_deadline)}` : 'aguardando partida'}
        tone="on"
      />
      <Card>
        <Kv label="Partida" value={match ? `Partida ${match.id.slice(0, 4).toUpperCase()}` : '—'} />
        <Kv
          label="Horário"
          value={
            match
              ? `${shortDate(match.scheduled_start_at)} · ${timeOnly(match.scheduled_start_at)}`
              : '—'
          }
        />
        <Kv label="Local" value="Definido na reserva da quadra" />
        <Kv label="Ingressos" value="Definidos pela faixa e formato" />
      </Card>
      <Notice tone="lime" icon="wallet">
        Ao confirmar, os ingressos da reserva são consumidos.
      </Notice>
      <Btn tone="primary" onPress={confirm}>
        Confirmar participação
      </Btn>
      <Btn tone="ghost" go="lobby-canceled">
        Recusar
      </Btn>
    </Page>
  );
}

function LobbyChat() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, matches, visualCatalog, loadVisual, seasonPass, avatar } = useApp();
  const lobbyId =
    typeof nav.params.lobbyId === 'string' ? nav.params.lobbyId : matches[0]?.lobby_id;
  const [messages, setMessages] = useState<
    {
      id: string;
      senderId: string;
      sender: string;
      body: string;
      time: string;
      mine: boolean;
      avatarUrl?: string | null;
    }[]
  >([]);
  const [input, setInput] = useState('');
  const [emoteOpen, setEmoteOpen] = useState(false);
  const [emoteBusyKey, setEmoteBusyKey] = useState<string | null>(null);
  const [emoteRetrying, setEmoteRetrying] = useState(false);
  const emoteLock = useRef<string | null>(null);
  const loadMessages = useCallback(async () => {
    if (!lobbyId || !session) {
      return;
    }
    try {
      const result = await api.chat.list(session.accessToken, lobbyId);
      setMessages(
        result.messages.map((message) => ({
          id: message.id,
          senderId: message.sender_id,
          sender: message.sender_id === session.userId ? 'Você' : 'Jogador',
          body: message.body,
          time: timeOnly(message.created_at),
          mine: message.sender_id === session.userId,
          avatarUrl: avatarUrlForUser({
            userId: message.sender_id,
            avatarUrl: message.sender_avatar_url,
            selfUserId: session.userId,
            selfAvatarUrl: avatar?.avatar_url,
          }),
        })),
      );
    } catch {
      // Mantém o histórico já carregado; o polling/WebSocket tenta de novo.
    }
  }, [lobbyId, session, avatar?.avatar_url]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadMessages();
  }, [loadMessages]);
  useEffect(() => {
    if (!lobbyId || !session) {
      return;
    }
    const unsubscribeLobby = subscribeLobby(lobbyId);
    const unsubscribe = subscribeRealtime((event) => {
      if (event.type === 'lobby.message.created') {
        void loadMessages();
      }
    });
    return () => {
      unsubscribe();
      unsubscribeLobby();
    };
  }, [lobbyId, session, loadMessages]);
  // Fallback de 15 s caso o WebSocket esteja indisponível na rede; pausa em background.
  useActiveInterval(() => void loadMessages(), 15_000, !!lobbyId && !!session);
  const visible = messages;
  const emotes = useMemo(
    () => chatEmoteOptions(visualCatalog, seasonPass?.active === true),
    [seasonPass?.active, visualCatalog],
  );
  const emoteUnavailable = isLocalVisualCatalog(visualCatalog);
  const sendBody = async (body: string) => {
    if (!body) {
      return false;
    }
    if (lobbyId && session) {
      try {
        await api.chat.send(session.accessToken, lobbyId, body);
      } catch (error) {
        toastError(nav, error);
        return false;
      }
    }
    setMessages((current) => [
      ...current,
      {
        id: String(Date.now()),
        senderId: session?.userId ?? 'me',
        sender: 'Você',
        body,
        time: timeOnly(new Date()),
        mine: true,
        avatarUrl: avatar?.avatar_url ?? null,
      },
    ]);
    return true;
  };
  const send = async () => {
    const body = input.trim();
    if (!body) {
      return;
    }
    if (await sendBody(body)) {
      setInput('');
    }
  };
  const sendEmote = async (item: VisualItem) => {
    if (emoteLock.current) {
      return;
    }
    emoteLock.current = item.key;
    setEmoteBusyKey(item.key);
    try {
      const sent = await sendBody(emoteToken(item.key));
      AccessibilityInfo.announceForAccessibility(
        sent ? `Emote ${item.name} enviado.` : 'Não foi possível enviar o emote.',
      );
    } finally {
      emoteLock.current = null;
      setEmoteBusyKey(null);
    }
  };
  const retryEmotes = async () => {
    if (emoteRetrying) {
      return;
    }
    setEmoteRetrying(true);
    try {
      await loadVisual();
    } finally {
      setEmoteRetrying(false);
    }
  };
  useEffect(() => {
    if (!emoteOpen || nav.id !== 'lobby-chat') {
      return;
    }
    let subscription: { remove: () => void } | null = null;
    const timer = setTimeout(() => {
      subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        setEmoteOpen(false);
        return true;
      });
    }, 0);
    return () => {
      clearTimeout(timer);
      subscription?.remove();
    };
  }, [emoteOpen, nav.id]);
  return (
    <Page brandHeader scroll={false}>
      <Kicker>Chat do lobby</Kicker>
      <Card tone="flat" padding={9}>
        <CardHeader
          variant="tiny"
          title="Mensagens deste lobby"
          badge={<Badge tone="green">só participantes</Badge>}
        />
      </Card>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 10, paddingBottom: 4 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        {visible.length === 0 ? (
          <Card tone="flat" padding={12}>
            <Txt variant="tiny">Nenhuma mensagem ainda. Comece a conversa.</Txt>
          </Card>
        ) : null}
        {visible.map((message) =>
          message.sender === 'SISTEMA' ? (
            <SystemNotice key={message.id}>{message.body}</SystemNotice>
          ) : (
            <View
              key={message.id}
              style={[
                {
                  alignSelf: message.mine ? 'flex-end' : 'flex-start',
                  maxWidth: '88%',
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderRadius: 18,
                  borderWidth: 1.5,
                  borderColor: palette.line,
                  backgroundColor: message.mine ? palette.limeSoft : palette.surface,
                },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <PlayerAvatar
                  size={24}
                  avatarUrl={message.avatarUrl}
                  identity={identityFromSeed(message.senderId)}
                  catalog={visualCatalog}
                />
                <Txt variant="tiny" style={{ flexShrink: 1 }}>
                  <Text style={{ fontWeight: '800', color: palette.ink }}>{message.sender}</Text>
                  {message.time ? ` · ${message.time}` : ''}
                </Txt>
              </View>
              <ChatEmoteBody body={message.body} catalog={visualCatalog} />
            </View>
          ),
        )}
        <Card tone="flat" padding={10}>
          <Row between>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
              <Text style={{ color: palette.muted }}>◉</Text>
              <Txt variant="tiny" style={{ flexShrink: 1 }}>
                O histórico fica disponível para os participantes.
              </Txt>
            </View>
          </Row>
        </Card>
      </ScrollView>
      {emoteOpen ? (
        <ChatEmotePicker
          items={emotes}
          catalog={visualCatalog}
          onPick={(item) => void sendEmote(item)}
          busyKeys={emoteBusyKey ? [emoteBusyKey] : []}
          unavailable={emoteUnavailable}
          retrying={emoteRetrying}
          onRetry={() => void retryEmotes()}
          onOpenTrack={() => nav.go('season-track')}
          onClose={() => setEmoteOpen(false)}
        />
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <IconBtn icon="plus" label="Referência" modal="share" />
        <Input
          value={input}
          onChangeText={setInput}
          placeholder="Mensagem para o lobby"
          maxLength={2000}
          style={{ flex: 1 }}
          onSubmitEditing={send}
          returnKeyType="send"
        />
        <IconBtn
          icon="chat"
          label="Emotes"
          expanded={emoteOpen}
          onPress={() => setEmoteOpen((open) => !open)}
        />
        <IconBtn icon="send" label="Enviar" ink onPress={() => void send()} />
      </View>
      <Row between>
        <Txt variant="tiny" style={{ flexShrink: 1 }}>
          Texto apenas · 1–2.000 caracteres
        </Txt>
        <TextBtn go="report-message" muted>
          Denunciar
        </TextBtn>
      </Row>
    </Page>
  );
}

function LobbyInvite() {
  const nav = useNav();
  const { palette, dark } = useTheme();
  const { blocks, friends, session, loadSocial } = useApp();
  const lobbyId = typeof nav.params.lobbyId === 'string' ? nav.params.lobbyId : null;
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  useEffect(() => {
    loadSocial().catch(() => undefined);
  }, [loadSocial]);
  const blockedIds = useMemo(() => new Set(blocks.map((person) => person.user_id)), [blocks]);
  const eligibleFriends = friends.filter(
    (friend) => friend.user_id !== session?.userId && !blockedIds.has(friend.user_id),
  );
  const eligibleIds = new Set(eligibleFriends.map((friend) => friend.user_id));
  const list = eligibleFriends
    .filter((friend) =>
      (friend.display_name ?? 'Jogador').toLowerCase().includes(query.trim().toLowerCase()),
    )
    .map((friend) => ({
      id: friend.user_id,
      name: friend.display_name ?? 'Jogador',
      tag: friend.tag ? `#${friend.tag.replace(/#/g, '')}` : '',
    }));
  const send = async () => {
    if (!lobbyId || !session) {
      return;
    }
    // A lista já nasce só com amigos aceitos e sem bloqueio; o filtro de novo
    // evita enviar um id que ficou selecionado quando os dados mudaram.
    const targets = selected.filter((id) => id !== session.userId && eligibleIds.has(id));
    if (!targets.length) {
      nav.toast('Escolha pelo menos um amigo para convidar.');
      return;
    }
    try {
      await Promise.all(
        targets.map((userId) => api.social.inviteToLobby(session.accessToken, lobbyId, userId)),
      );
      nav.toast('Convites enviados.');
      nav.back();
    } catch (error) {
      nav.toast(lobbyInviteErrorCopy(error instanceof ApiError ? error.code : ''));
    }
  };
  if (!lobbyId) {
    return (
      <Page brandHeader title="Convidar para a partida">
        <StateScreen
          icon="users"
          title="Abra um lobby primeiro"
          text="Os convites saem da tela de um lobby em que você participa."
          actions={
            <Btn tone="primary" back>
              Voltar
            </Btn>
          }
        />
      </Page>
    );
  }
  return (
    <Page brandHeader title="Convidar para a partida">
      <Txt variant="lead">Convide amigos para este lobby. Só quem participa pode entrar.</Txt>
      <Input
        placeholder="Buscar amigo por nome"
        maxLength={60}
        value={query}
        onChangeText={setQuery}
      />
      {list.length === 0 ? (
        <Notice tone="blue" icon="users">
          Nenhum amigo disponível para convidar.
        </Notice>
      ) : null}
      <CardList>
        {list.map((friend, index) => {
          const checked = selected.includes(friend.id);
          return (
            <ListRow key={friend.id} last={index === list.length - 1}>
              <IdentityBadge size={34} identity={identityFromSeed(friend.id)} palette={palette} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                  {friend.name}{' '}
                  {friend.tag ? (
                    <Text style={{ color: palette.muted, fontWeight: '400' }}>{friend.tag}</Text>
                  ) : null}
                </Text>
                <Text style={{ fontSize: 13, color: palette.muted, marginTop: 2 }}>
                  Amizade aceita
                </Text>
              </View>
              <View
                onTouchEnd={() => {
                  setSelected((current) =>
                    current.includes(friend.id)
                      ? current.filter((value) => value !== friend.id)
                      : [...current, friend.id],
                  );
                }}
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 3,
                  borderWidth: 2,
                  borderColor: checked ? (dark ? palette.brand : palette.ink) : palette.lineStrong,
                  backgroundColor: checked ? (dark ? palette.brand : palette.ink) : palette.surface,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {checked ? (
                  <Text
                    style={{
                      color: dark ? palette.brandInk : palette.onInk,
                      fontSize: 13,
                    }}
                  >
                    ✓
                  </Text>
                ) : null}
              </View>
            </ListRow>
          );
        })}
      </CardList>
      <Notice tone="blue" icon="info">
        Convite não garante vaga.
      </Notice>
      <Btn tone="primary" onPress={send} disabled={selected.length === 0}>
        Enviar convites
      </Btn>
    </Page>
  );
}

function LobbyInviteReceived() {
  const nav = useNav();
  const { invites, session, loadSocial } = useApp();
  const [busy, setBusy] = useState(false);
  const inviteId = typeof nav.params.inviteId === 'string' ? nav.params.inviteId : null;
  const invite = invites.find((item) => item.id === inviteId) ?? invites[0] ?? null;
  const decide = async (decision: 'accept' | 'decline') => {
    if (!session || !invite || busy) {
      return;
    }
    setBusy(true);
    try {
      if (decision === 'accept') {
        const updated = await api.social.acceptInvite(session.accessToken, invite.id);
        await loadSocial();
        nav.replace('lobby-detail', { lobbyId: updated.lobby_id });
      } else {
        await api.social.declineInvite(session.accessToken, invite.id);
        await loadSocial();
        nav.back();
      }
    } catch (error) {
      nav.toast(lobbyInviteErrorCopy(error instanceof ApiError ? error.code : ''));
    } finally {
      setBusy(false);
    }
  };
  if (!invite) {
    return (
      <Page brandHeader title="Convite de partida">
        <EmptyState
          title="Nenhum convite ativo"
          text="Convites de lobby aparecem aqui e nas notificações enquanto não expiram."
          actions={
            <Btn tone="primary" go="notifications">
              Ver notificações
            </Btn>
          }
        />
      </Page>
    );
  }
  return (
    <Page brandHeader title="Convite de partida">
      <Card>
        <Row between>
          <Badge tone="lime">CONVITE</Badge>
          <Txt variant="tiny">expira em {dateOnly(invite.expires_at)}</Txt>
        </Row>
        <Txt variant="display" style={{ fontSize: 26, marginTop: 14, marginBottom: 4 }}>
          Convite para{'\n'}um lobby
        </Txt>
        <Txt variant="tiny">Remetente: {invite.inviter_id.slice(0, 8)}…</Txt>
      </Card>
      <Card tone="flat">
        <Kv label="Status" value={invite.status} />
        <Kv label="Recebido em" value={dateOnly(invite.created_at)} />
      </Card>
      <Notice tone="blue" icon="info">
        Aceitar não garante vaga.
      </Notice>
      <Btn tone="primary" onPress={() => decide('accept')} disabled={busy}>
        {busy ? 'Respondendo…' : 'Aceitar convite'}
      </Btn>
      <Btn tone="ghost" onPress={() => decide('decline')} disabled={busy}>
        Recusar
      </Btn>
    </Page>
  );
}

function LobbyOpen() {
  const nav = useNav();
  const { palette } = useTheme();
  return (
    <Page brandHeader title="Lobbies abertos">
      <ChipRow>
        <Chip on>Futebol 5x5</Chip>
        <Chip on>Hoje</Chip>
        <Chip>Até 10 km</Chip>
      </ChipRow>
      <Card onPress={() => nav.go('lobby-detail')}>
        <Row between>
          <Badge tone="lime">2 VAGAS</Badge>
          <Txt variant="tiny">20:00</Txt>
        </Row>
        <Txt variant="h2" style={{ marginTop: 6, marginBottom: 2 }}>
          Arena Sul · 5x5
        </Txt>
        <Txt variant="tiny">Centro · 4,2 km · casual · 7 ingressos</Txt>
        <Row between style={{ marginTop: 12 }}>
          <View style={{ flexDirection: 'row' }}>
            <IdentityBadge size={34} identity={identityFromSeed('lobby-a')} palette={palette} />
            <IdentityBadge size={34} identity={identityFromSeed('lobby-b')} palette={palette} />
            <IdentityBadge size={34} identity={identityFromSeed('lobby-c')} palette={palette} />
          </View>
          <Btn tone="primary" small block={false} onPress={() => nav.go('lobby-detail')}>
            Entrar
          </Btn>
        </Row>
      </Card>
      <Card>
        <Row between>
          <Badge>CHEIO</Badge>
          <Txt variant="tiny">21:00</Txt>
        </Row>
        <Txt variant="h2" style={{ marginTop: 6, marginBottom: 2 }}>
          Arena Norte · 5x5
        </Txt>
        <Txt variant="tiny">Zona Norte · 8,1 km · casual · 6 ingressos</Txt>
        <Row between style={{ marginTop: 12 }}>
          <Txt variant="tiny">Fila de espera disponível</Txt>
          <Btn tone="ghost" small block={false} go="lobby-full">
            Esperar
          </Btn>
        </Row>
      </Card>
      <Btn tone="ghost" icon="plus" go="lobby-create">
        Criar lobby manual
      </Btn>
    </Page>
  );
}

function nextLobbySlot(): { date: string; time: string } {
  const slot = new Date(Date.now() + 2 * 3_600_000);
  slot.setMinutes(Math.ceil(slot.getMinutes() / 30) * 30, 0, 0);
  return { date: localDateToKey(slot), time: timeOnly(slot) };
}

function LobbyCreate() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, profile, catalog } = useApp();
  const initialSlot = useMemo(() => nextLobbySlot(), []);
  const [sportId, setSportId] = useState('');
  const [formatId, setFormatId] = useState('');
  const [date, setDate] = useState(initialSlot.date);
  const [time, setTime] = useState(initialSlot.time);
  const [duration, setDuration] = useState('');
  const [level, setLevel] = useState<'' | 'beginner' | 'intermediate' | 'advanced'>('');
  const [entry, setEntry] = useState<'invited' | 'direct' | 'approval'>('invited');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<LobbyCreateFailure | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  /** `null` = saldo desconhecido (estado normal); a UI não explica o servidor. */
  const [keyBalance, setKeyBalance] = useState<number | null>(null);
  const [activeLobbyId, setActiveLobbyId] = useState<string | null>(null);
  /** Chaves/catálogo são carregados uma vez por conta, nunca a cada toque. */
  const keysLoadedFor = useRef<string | null>(null);
  const sports = useMemo(() => catalog.filter((sport) => sport.formats.length > 0), [catalog]);
  const activeSportId = sportId || sports[0]?.id || '';
  const activeSport = sports.find((sport) => sport.id === activeSportId) ?? sports[0];
  const formats = activeSport?.formats ?? [];
  const activeFormat = formats.find((format) => format.id === formatId) ?? formats[0];
  const activeFormatId = activeFormat?.id ?? '';

  useEffect(() => {
    if (!session || keysLoadedFor.current === session.userId) {
      return;
    }
    keysLoadedFor.current = session.userId;
    let active = true;
    api.lobbyKeys
      .get(session.accessToken)
      .then((value) => {
        if (!active) {
          return;
        }
        const balance =
          value.balance ??
          value.available ??
          (Array.isArray(value.keys)
            ? value.keys.filter((key) => key.status === 'available').length
            : 0);
        setKeyBalance(typeof balance === 'number' && Number.isFinite(balance) ? balance : 0);
        const lobby = value.active_lobby;
        setActiveLobbyId(lobby?.lobby_id ?? lobby?.id ?? null);
      })
      .catch(() => {
        if (!active) {
          return;
        }
        // Saldo desconhecido é estado normal: sem selo, sem aviso, sem retry
        // automático a cada toque. A criação continua e o servidor decide.
        setKeyBalance(null);
      });
    return () => {
      active = false;
    };
  }, [session]);

  const hasActiveLobby = !!activeLobbyId;
  const keyBalanceKnown = keyBalance !== null;
  const hasKeys = (keyBalance ?? 0) > 0;
  const requiresKey = entry !== 'invited';
  // Só bloqueia quando o saldo é conhecido e é zero. Saldo desconhecido não
  // vira "sem chaves": o servidor responde com lobby_key_required se precisar.
  const keyLocked = keyBalanceKnown && !hasKeys;
  const entryCards: {
    id: 'invited' | 'direct' | 'approval';
    title: string;
    description: string;
    key: boolean;
  }[] = [
    {
      id: 'invited',
      title: 'Só convidados',
      description: 'Time fechado, só quem você convidar. Não aparece na fila.',
      key: false,
    },
    {
      id: 'direct',
      title: 'Entrar direto',
      description: 'Jogadores da fila casual ocupam vaga na hora.',
      key: true,
    },
    {
      id: 'approval',
      title: 'Aprovar pedidos',
      description: 'Você recebe pedidos de entrada e decide.',
      key: true,
    },
  ];
  const timeSlot = roundUpTimeSlot(time);

  const submit = async () => {
    if (busy) {
      return;
    }
    setCreatedId(null);
    if (!session) {
      setFailure({
        code: 'unauthorized',
        kind: 'auth',
        message: 'Sua sessão expirou. Entre de novo para criar o lobby.',
        retry: false,
      });
      return;
    }
    if (hasActiveLobby) {
      setFailure(lobbyCreateFailure('active_lobby_exists'));
      return;
    }
    if (!activeFormat) {
      setFailure({
        code: 'invalid_format',
        kind: 'validation',
        message: 'Escolha o formato do lobby.',
        retry: false,
      });
      return;
    }
    if (requiresKey && keyLocked) {
      setFailure(lobbyCreateFailure('lobby_key_required'));
      return;
    }
    // O horário enviado é sempre o slot de 30 min arredondado para cima.
    const normalizedTime = roundUpTimeSlot(time);
    if (!normalizedTime) {
      setFailure({
        code: 'invalid_start_time',
        kind: 'validation',
        message: 'Escolha um horário entre 00:00 e 23:30.',
        retry: true,
      });
      return;
    }
    const day = dateKeyToLocalDate(date);
    if (!day) {
      setFailure(lobbyCreateFailure('invalid_start_time'));
      return;
    }
    if (normalizedTime !== time) {
      setTime(normalizedTime);
    }
    const [hours, minutesOfHour] = normalizedTime.split(':').map(Number);
    const startsAt = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate(),
      hours,
      minutesOfHour,
      0,
      0,
    );
    if (startsAt.getTime() <= Date.now()) {
      setFailure({
        code: 'invalid_start_time',
        kind: 'validation',
        message: 'Escolha uma data e um horário futuros.',
        retry: true,
      });
      return;
    }
    const minutes = Number(duration || activeFormat.duration_minutes);
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 240) {
      setFailure(lobbyCreateFailure('invalid_duration'));
      return;
    }
    const profileLevel = profile?.sports.find((sport) => sport.format_id === activeFormatId)?.level;
    const chosenLevel =
      level ||
      (profileLevel === 'beginner' || profileLevel === 'intermediate' || profileLevel === 'advanced'
        ? profileLevel
        : undefined);
    setBusy(true);
    setFailure(null);
    try {
      const created = await api.closedLobbies.create(session.accessToken, {
        format_id: activeFormatId,
        // Quadra privada não existe no JOGA: o payload nunca carrega PRIVATE.
        court_type: 'PUBLIC',
        ...(chosenLevel ? { level: chosenLevel } : {}),
        scheduled_start_at: startsAt.toISOString(),
        duration_minutes: minutes,
        queue_join_mode: entry === 'direct' ? 'AUTO' : entry === 'approval' ? 'APPROVAL' : 'CLOSED',
      });
      setCreatedId(created.id);
      rememberLobbyForUser(session.userId, created.id);
      nav.toast('Lobby criado.');
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      const status = error instanceof ApiError ? error.status : 0;
      setFailure(lobbyCreateFailure(code, status));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page brandHeader title="Criar lobby">
      <Row between wrap gap={8}>
        {keyBalance != null ? (
          <Badge tone="lime">{`${keyBalance} ${keyBalance === 1 ? 'CHAVE' : 'CHAVES'}`}</Badge>
        ) : (
          <View />
        )}
        <TextBtn onPress={() => nav.go('lobby-keys')}>Como ganhar chaves</TextBtn>
      </Row>

      {createdId ? (
        <Card tone="blue" padding={14}>
          <Txt variant="label">Lobby criado</Txt>
          <Txt variant="tiny" style={{ marginTop: 3 }}>
            Ele já está na sua conta com o modo escolhido.
          </Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            <Btn
              small
              block={false}
              tone="primary"
              onPress={() => nav.go('lobby-view', { lobbyId: createdId })}
            >
              Abrir lobby
            </Btn>
            <Btn small block={false} tone="ghost" onPress={() => nav.go('lobbies')}>
              Ver lobbies
            </Btn>
          </View>
        </Card>
      ) : null}
      {failure ? (
        <Notice tone="orange" icon={failure.kind === 'network' ? 'wifi-off' : 'alert'}>
          {failure.message}
        </Notice>
      ) : null}
      {failure?.cta === 'lobbies' ? (
        <TextBtn onPress={() => nav.go('lobbies')}>Ver meus lobbies</TextBtn>
      ) : null}
      {failure?.cta === 'keys' ? (
        <TextBtn onPress={() => nav.go('lobby-keys')}>Como ganhar chaves</TextBtn>
      ) : null}
      {failure?.retry ? (
        <Btn tone="ghost" onPress={() => void submit()} disabled={busy}>
          Tentar de novo
        </Btn>
      ) : null}
      {hasActiveLobby ? (
        <Notice tone="orange" icon="lock">
          Você já tem um lobby ativo. Cancele o atual para criar outro.
        </Notice>
      ) : null}

      <Field label="Esporte">
        <ChipRow>
          {sports.map((sport) => (
            <Chip
              key={sport.id}
              on={activeSportId === sport.id}
              onPress={() => {
                setSportId(sport.id);
                setFormatId('');
              }}
            >
              {sport.name}
            </Chip>
          ))}
        </ChipRow>
      </Field>
      <Field label="Formato">
        <ChipRow>
          {formats.map((format) => (
            <Chip
              key={format.id}
              on={activeFormatId === format.id}
              onPress={() => {
                setFormatId(format.id);
                setDuration('');
              }}
            >
              {format.name}
            </Chip>
          ))}
        </ChipRow>
      </Field>
      {activeFormat ? (
        <Txt variant="tiny">
          {`Mínimo 2 jogadores · máximo ${activeFormat.total_participants} · times de ${activeFormat.team_size}. O formato define o teto.`}
        </Txt>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <DateField value={date} onChange={setDate} />
        </View>
        <View style={{ flex: 1 }}>
          <TimeField
            label="Horário"
            value={time}
            onChange={setTime}
            roundToMinutes={30}
            accessibilityLabel="Horário do lobby"
          />
        </View>
      </View>
      <Txt variant="tiny">
        {timeSlot
          ? `Slot de 30 min · começa às ${timeSlot}`
          : 'Use HH:MM; o horário arredonda para o próximo slot de 30 min.'}
      </Txt>
      <Field label="Duração (min)">
        <Input
          value={duration}
          onChangeText={(value) => setDuration(value.replace(/\D/g, '').slice(0, 3))}
          keyboardType="number-pad"
          inputMode="numeric"
          maxLength={3}
          placeholder={String(activeFormat?.duration_minutes ?? 60)}
        />
      </Field>
      <Field label="Quadra">
        <ChipRow>
          <Chip on accessibilityLabel="Quadra do lobby: pública">
            Pública
          </Chip>
          <Chip
            blocked
            accessibilityLabel="Quadra do lobby: privada. Indisponível nesta versão"
            onPress={() => nav.openModal(BETA_COURT_MODAL_ID)}
          >
            Privada
          </Chip>
        </ChipRow>
      </Field>
      <Field label="Nível">
        <ChipRow>
          {[
            { id: '' as const, label: 'Do perfil' },
            { id: 'beginner' as const, label: 'Iniciante' },
            { id: 'intermediate' as const, label: 'Intermediário' },
            { id: 'advanced' as const, label: 'Avançado' },
          ].map((option) => (
            <Chip key={option.label} on={level === option.id} onPress={() => setLevel(option.id)}>
              {option.label}
            </Chip>
          ))}
        </ChipRow>
      </Field>

      <View style={{ gap: 10 }}>
        <SectionTitle right={<TextBtn onPress={() => nav.go('lobby-keys')}>Como ganhar</TextBtn>}>
          Quem pode entrar?
        </SectionTitle>
        <View style={{ gap: 10 }}>
          {entryCards.map((card) => {
            const selected = entry === card.id;
            const locked = card.key && keyLocked;
            return (
              <Pressable
                key={card.id}
                onPress={() => {
                  if (locked) {
                    nav.toast('Você não tem chaves. Use só convidados (grátis).');
                    return;
                  }
                  setEntry(card.id);
                }}
                disabled={hasActiveLobby}
                accessibilityRole="radio"
                accessibilityState={{ selected, disabled: locked || hasActiveLobby }}
                style={({ pressed }) => ({
                  borderRadius: 18,
                  borderWidth: selected ? 2 : 1,
                  borderColor: selected ? palette.ink : palette.line,
                  backgroundColor: palette.surface2,
                  padding: 14,
                  gap: 7,
                  opacity: hasActiveLobby ? 0.5 : locked ? 0.55 : pressed ? 0.9 : 1,
                })}
              >
                <Row between gap={8}>
                  <Row gap={8}>
                    <View
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: 9,
                        borderWidth: 2,
                        borderColor: selected ? palette.ink : palette.lineStrong,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {selected ? (
                        <View
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 4,
                            backgroundColor: palette.ink,
                          }}
                        />
                      ) : null}
                    </View>
                    <Text
                      style={{
                        fontSize: 14,
                        lineHeight: 19,
                        fontWeight: '800',
                        color: palette.ink,
                      }}
                    >
                      {card.title}
                    </Text>
                  </Row>
                  {card.key ? <Badge tone="lime">1 CHAVE</Badge> : <Badge>GRÁTIS</Badge>}
                </Row>
                <Text style={{ fontSize: 12.5, lineHeight: 17, color: palette.muted }}>
                  {card.description}
                </Text>
                {locked ? (
                  <Text
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: '800',
                      color: palette.limeDeep,
                    }}
                  >
                    Sem chaves · como ganhar chaves →
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </View>

      {keyBalanceKnown ? (
        <Card tone="flat" padding={14}>
          {(keyBalance ?? 0) > 0 ? (
            <Row between gap={8}>
              <Txt variant="tiny" style={{ flexShrink: 1 }}>
                {`Suas chaves: ${keyBalance} · expiram no fim da temporada`}
              </Txt>
              <TextBtn onPress={() => nav.go('lobby-keys')}>Extrato</TextBtn>
            </Row>
          ) : (
            <View style={{ gap: 8 }}>
              <Txt variant="label">Você não tem chaves</Txt>
              <Txt variant="tiny">
                Ganhe no passe (níveis 12, 20 e 28) ou indique um amigo. Enquanto isso, crie um
                lobby só de convidados.
              </Txt>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Btn small block={false} tone="primary" onPress={() => nav.go('season-track')}>
                  Ganhar no passe
                </Btn>
                <Btn small block={false} tone="ghost" onPress={() => nav.go('add-friend')}>
                  Indicar amigo
                </Btn>
              </View>
            </View>
          )}
        </Card>
      ) : null}

      <Notice tone="blue" icon="info">
        A chave é reservada ao criar um lobby aberto à fila e só é consumida quando a partida
        confirmar. Se o lobby for cancelado antes, ela volta. Na beta todo lobby usa quadra pública
        e não há cobrança em dinheiro.
      </Notice>

      <Btn tone="primary" onPress={submit} disabled={hasActiveLobby || busy}>
        {hasActiveLobby
          ? 'Você já tem 1 lobby ativo'
          : busy
            ? 'Criando…'
            : requiresKey
              ? 'Criar lobby · usar 1 chave'
              : 'Criar lobby'}
      </Btn>
      {activeLobbyId ? (
        <Btn tone="ghost" onPress={() => nav.go('lobby-view', { lobbyId: activeLobbyId })}>
          Ver lobby ativo
        </Btn>
      ) : (
        <Btn tone="ghost" onPress={() => nav.go('lobbies')}>
          Ver lobbies
        </Btn>
      )}
    </Page>
  );
}

function LobbyVote() {
  const nav = useNav();
  const [vote, setVote] = useState<'yes' | 'no' | null>(null);
  return (
    <Page brandHeader title="Troca de quadra">
      <Card>
        <Row between>
          <Badge tone="lime">PROPOSTA</Badge>
          <Txt variant="tiny">expira em 18 min</Txt>
        </Row>
        <Txt variant="h2" style={{ marginTop: 8, marginBottom: 2 }}>
          Arena Norte
        </Txt>
        <Txt variant="tiny">Ter, 17 nov · 20:00 · 8,1 km · mesma faixa</Txt>
      </Card>
      <Card>
        <Row between>
          <Txt variant="h3">Votos</Txt>
          <Badge>6 de 10</Badge>
        </Row>
        <View style={{ marginTop: 10, marginBottom: 10 }}>
          <Progress value={60} />
        </View>
        <Row between>
          <Txt variant="tiny">6 sim · 2 não · 2 sem voto</Txt>
          <Txt variant="tiny">maioria de 50%</Txt>
        </Row>
      </Card>
      <Notice tone="orange" icon="alert">
        Aprovação exige maioria. A reserva atual não é cancelada automaticamente.
      </Notice>
      <BtnRow>
        <Btn
          tone={vote === 'yes' ? 'primary' : 'ghost'}
          onPress={() => {
            setVote('yes');
            nav.toast('Voto sim registrado no protótipo');
          }}
        >
          Votar sim
        </Btn>
        <Btn
          tone={vote === 'no' ? 'primary' : 'ghost'}
          onPress={() => {
            setVote('no');
            nav.toast('Voto não registrado no protótipo');
          }}
        >
          Votar não
        </Btn>
      </BtnRow>
      {vote ? (
        <Notice tone="lime" icon="check">
          Voto registrado. O resultado aparece quando a votação encerrar.
        </Notice>
      ) : null}
    </Page>
  );
}

function LobbyCanceled() {
  return (
    <Page brandHeader title="Partida">
      <StateScreen
        icon="alert"
        title="Lobby desfeito"
        text="Não houve confirmação suficiente. Já estamos buscando outra partida para você."
        actions={
          <>
            <Btn tone="primary" go="home">
              Cancelar fila
            </Btn>
            <Btn tone="ghost" go="notifications">
              Ver notificações
            </Btn>
          </>
        }
      />
    </Page>
  );
}

function LobbyFull() {
  const nav = useNav();
  return (
    <Page brandHeader title="Partida cheia">
      <StateScreen
        icon="users"
        title="Todas as vagas ocupadas"
        text="A partida está cheia. Você pode entrar na fila de espera; se alguém sair, o convite respeita a ordem e o prazo."
        actions={
          <>
            <Btn tone="primary" disabled>
              Fila de espera em implantação
            </Btn>
            <Btn tone="ghost" onPress={() => nav.go('queue', { mode: 'casual' })}>
              Ver outras partidas
            </Btn>
          </>
        }
      />
    </Page>
  );
}

/** Rótulo de temporada do cartão (trimestre corrente), igual no próprio perfil e na prévia pública. */
function seasonLabelFor(date: Date = new Date()): string {
  return `T${Math.floor(date.getMonth() / 3) + 1} ${date.getFullYear()}`;
}

function ProfileMe() {
  const nav = useNav();
  const { palette } = useTheme();
  const {
    profile,
    progress,
    ratings,
    stats,
    clan,
    primaryFormatId,
    loadRating,
    onboarding,
    loadStats,
    loadSeason,
    badges,
    visual,
    wallet,
    hydrated,
    visualCatalog,
    avatar,
    setAvatar,
  } = useApp();
  const { width } = useWindowDimensions();
  const identitySize = width < 360 ? 112 : 136;
  const [shareOpen, setShareOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const captureTarget = useRef<ComponentRef<typeof View>>(null);
  const storyTarget = useRef<ComponentRef<typeof View>>(null);
  const formatId = primaryFormatId;
  useEffect(() => {
    if (formatId) {
      loadRating(formatId).catch(() => undefined);
    }
  }, [formatId, loadRating]);
  useEffect(() => {
    loadStats().catch(() => undefined);
  }, [loadStats]);
  useEffect(() => {
    loadSeason().catch(() => undefined);
  }, [loadSeason]);
  const rating = formatId ? ratings[formatId] : undefined;
  const name = profile?.display_name ?? onboarding.displayName ?? 'Jogador';
  // O clã vem do estado global: já está disponível no primeiro frame em que o
  // perfil renderiza e não depende de uma segunda chamada ou de scroll.
  const personalClan = profileClanName(clan?.name, hydrated);
  const level = progress?.level ?? 0;
  const matches = stats?.totals.matches ?? 0;
  const wins = stats?.totals.wins ?? 0;
  const presence =
    stats?.totals.presence_rate != null ? `${Math.round(stats.totals.presence_rate * 100)}%` : '—';
  const sports = profile?.sports ?? [];
  const availability = profile?.availability.length
    ? profile.availability
        .map(
          (window) =>
            `${WEEKDAY_NAMES[window.weekday - 1]} · ${window.start_time.slice(0, 5)}–${window.end_time.slice(0, 5)}`,
        )
        .join(' · ')
    : 'Nenhum horário cadastrado';
  const division = rating?.provisional
    ? 'Provisório'
    : rating
      ? divisionLabel(rating.division)
      : '—';
  const eloDisplay = eloFromProgress(
    rating?.division ?? null,
    rating?.progress ?? null,
    !!rating?.provisional,
  );
  const tag = profileTagForCard(profile?.tag);
  const seasonLabel = seasonLabelFor();
  const qualifier = rating && !rating.provisional ? division.toUpperCase() : 'PROVISÓRIO';
  const eloArtKey = eloDisplay.elo ?? eloKeyForTier(qualifier) ?? eloKeyForTier(progress?.tier);
  const eloLabelText = eloDisplay.elo ? eloDisplay.label : 'SEM COLOCAÇÃO';
  const record = stats?.totals.matches ?? 0;
  const highlightBadges = equippedBadges(badges);
  const openPublicProfile = () => {
    if (!profile) {
      nav.toast('Seu perfil ainda está carregando.');
      return;
    }
    nav.go('profile-other', {
      userId: profile.user_id,
      name,
      tag: profile.tag,
      self: true,
    });
  };
  const copyValue = async (value: string | null | undefined, label: string) => {
    const clean = value?.trim();
    if (!clean) {
      nav.toast(`Sem ${label.toLowerCase()} para copiar ainda.`);
      return;
    }
    try {
      await Clipboard.setStringAsync(clean);
      nav.toast(`${label} copiado.`);
    } catch {
      nav.toast('Não foi possível copiar agora.');
    }
  };
  const seasonEndsAt = progress?.season?.ends_at ?? null;
  const [seasonNow, setSeasonNow] = useState(() => Date.now());

  // Tick de 60 s: não faz poll de rede. Para em segundo plano e faz tick
  // imediato no mount e ao voltar ao foreground.
  useEffect(() => {
    if (!seasonEndsAt) {
      return;
    }
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
    const start = () => {
      stop();
      setSeasonNow(Date.now());
      timer = setInterval(() => setSeasonNow(Date.now()), 60_000);
    };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        start();
      } else {
        stop();
      }
    });
    if (AppState.currentState === 'active') {
      start();
    }
    return () => {
      stop();
      subscription.remove();
    };
  }, [seasonEndsAt]);

  const seasonCountdown = formatSeasonCountdown(seasonEndsAt, new Date(seasonNow));
  const seasonLine = seasonCountdown?.short ?? `${seasonLabel} · reseta na virada`;
  const seasonA11y = seasonCountdown?.long ?? `${seasonLabel}, reseta na virada`;
  const cardData: ProfileCardData = {
    name,
    tag,
    clanName: personalClan,
    tier: progress ? tierLabel(progress.tier) : null,
    level: progress?.level ?? null,
    qualifier,
    seasonLabel,
    divisionProgress: rating && !rating.provisional ? rating.progress : null,
    record,
    winstreak: progress?.streak.current ?? null,
    badges: equippedBadgeNames(badges),
    // Métricas do perfil próprio: o card compartilhado mostra os mesmos blocos
    // da tela, sem inventar dado. No perfil público elas chegam ausentes.
    presence,
    walletTickets: wallet?.balance ?? null,
    badgeCount: badges.length,
    seasonCountdown: seasonCountdown?.short ?? null,
    visual,
    catalog: visualCatalog,
    avatarUrl: avatar?.avatar_url,
  };
  return (
    <>
      {shareOpen ? (
        <>
          <View
            ref={captureTarget}
            collapsable={false}
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: 360,
              height: 450,
              backgroundColor: palette.bg,
            }}
          >
            <ProfileCard data={cardData} imageMode width={360} height={450} />
          </View>
          <View
            ref={storyTarget}
            collapsable={false}
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{ position: 'absolute', left: 0, top: 0 }}
          >
            <StoryShareCard data={cardData} />
          </View>
        </>
      ) : null}
      <Page
        brandHeader
        rightNode={
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <IconBtn icon="eye" label="Ver como outro jogador" onPress={openPublicProfile} />
            <IconBtn icon="share" label="Compartilhar cartão" onPress={() => setShareOpen(true)} />
            <IconBtn icon="gear" label="Configurações" go="settings" />
          </View>
        }
      >
        <View style={{ backgroundColor: palette.surface2, borderRadius: 24, padding: 20, gap: 18 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 24 }}>
            <Pressable
              onPress={() => setAvatarOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={
                avatar?.avatar_url ? 'Editar foto do perfil' : 'Editar ícone do perfil'
              }
              style={{
                width: identitySize,
                height: identitySize,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {avatar?.avatar_url ? (
                <PlayerAvatar
                  size={identitySize}
                  avatarUrl={avatar.avatar_url}
                  identity={visual}
                  catalog={visualCatalog}
                  emblemTier={qualifier}
                />
              ) : (
                <IdentityBadge
                  size={identitySize}
                  identity={visual}
                  catalog={visualCatalog}
                  palette={palette}
                  emblemTier={qualifier}
                  showBadge={false}
                />
              )}
            </Pressable>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Kicker>{eloLabelText}</Kicker>
              <Text
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.72}
                maxFontSizeMultiplier={1.1}
                style={{
                  fontFamily: displayFamily,
                  fontSize: 44,
                  lineHeight: 42,
                  letterSpacing: -0.9,
                  textTransform: 'uppercase',
                  color: palette.ink,
                  marginTop: 4,
                  includeFontPadding: false,
                }}
              >
                {name}
              </Text>
              <Text
                numberOfLines={2}
                style={{
                  fontSize: 14,
                  lineHeight: 20,
                  fontWeight: '500',
                  color: palette.muted,
                  marginTop: 2,
                }}
              >
                {`#${tag} · Nível ${level} · ${personalClan}`}
              </Text>
            </View>
          </View>

          <View
            style={{
              borderTopWidth: 1,
              borderTopColor: palette.line,
              paddingTop: 14,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text
                style={{
                  fontFamily: displayFamily,
                  fontSize: 32,
                  lineHeight: 34,
                  color: palette.ink,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {progress?.streak.current ?? 0}
              </Text>
              <View>
                <Text
                  style={{
                    fontSize: 11,
                    lineHeight: 15,
                    fontWeight: '800',
                    letterSpacing: 0.6,
                    textTransform: 'uppercase',
                    color: palette.ink,
                  }}
                >
                  Win streak
                </Text>
                <Text style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}>
                  vitórias seguidas
                </Text>
              </View>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 2 }}>
              <Text
                style={{
                  fontSize: 13,
                  lineHeight: 17,
                  fontWeight: '800',
                  color: palette.ink,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {`Check-in ${presence}`}
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}>
                {wallet ? `${wallet.balance} ingressos na carteira` : 'Carteira indisponível'}
              </Text>
            </View>
          </View>

          {highlightBadges.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {highlightBadges.map((badge) => (
                <View
                  key={badge.badge_id}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}
                >
                  <InsigniaMark code={badge.code} name={badge.name} size={20} fallback={null} />
                  <Badge tone={badge.kind === 'founder' ? 'default' : 'lime'}>
                    {badge.name.toUpperCase()}
                  </Badge>
                </View>
              ))}
            </View>
          ) : null}

          <Pressable
            onPress={() => nav.go('badges')}
            accessibilityRole="button"
            style={({ pressed }) => ({
              borderTopWidth: 1,
              borderTopColor: palette.line,
              paddingTop: 12,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}
            >
              <Icon name="shield" size={16} color={palette.ink} />
              <Text
                numberOfLines={1}
                style={{ fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: palette.ink }}
              >
                {`${badges.length} ${badges.length === 1 ? 'insígnia conquistada' : 'insígnias conquistadas'}`}
              </Text>
            </View>
            <Text style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}>Ver todas →</Text>
          </Pressable>

          <Text
            accessibilityLabel={seasonA11y}
            numberOfLines={1}
            style={{
              alignSelf: 'flex-end',
              flexShrink: 1,
              fontSize: 12,
              lineHeight: 16,
              fontWeight: '600',
              color: palette.muted,
              textAlign: 'right',
              fontVariant: ['tabular-nums'],
            }}
          >
            {seasonLine}
          </Text>
        </View>

        {eloArtKey ? (
          <Card>
            <Row style={{ alignItems: 'center', gap: 14 }}>
              <Image
                source={ELO_ART[eloArtKey]}
                style={{ width: 64, height: 64 }}
                resizeMode="contain"
                accessibilityIgnoresInvertColors
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt variant="label">Seu elo</Txt>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={{
                    fontFamily: displayFamily,
                    fontSize: 26,
                    lineHeight: 28,
                    color: palette.ink,
                    textTransform: 'uppercase',
                    marginTop: 2,
                  }}
                >
                  {eloLabelText}
                </Text>
              </View>
            </Row>
          </Card>
        ) : null}

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
          <Pressable
            onPress={() => void copyValue(profile?.display_name, 'Nome')}
            accessibilityRole="button"
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, paddingVertical: 4 })}
          >
            <Text style={{ fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: palette.ink }}>
              Copiar nome
            </Text>
          </Pressable>
          <Pressable
            onPress={() => void copyValue(profile?.tag, 'Tag')}
            accessibilityRole="button"
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, paddingVertical: 4 })}
          >
            <Text style={{ fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: palette.ink }}>
              Copiar tag
            </Text>
          </Pressable>
        </View>

        <View
          style={{
            flexDirection: 'row',
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderColor: palette.line,
            paddingVertical: 12,
          }}
        >
          {[
            { value: matches, label: 'Partidas' },
            { value: presence, label: 'Presença' },
            { value: matches ? `${Math.round((wins / matches) * 100)}%` : '—', label: 'Vitórias' },
          ].map((item, index) => (
            <View
              key={item.label}
              style={{
                flex: 1,
                alignItems: 'center',
                gap: 2,
                borderLeftWidth: index === 0 ? 0 : 1,
                borderLeftColor: palette.line,
                paddingHorizontal: 8,
              }}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                style={{
                  fontFamily: displayFamily,
                  fontSize: 26,
                  lineHeight: 28,
                  color: palette.ink,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {item.value}
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}>
                {item.label}
              </Text>
            </View>
          ))}
        </View>

        <View style={{ borderBottomWidth: 1, borderBottomColor: palette.line }}>
          <Pressable
            onPress={() => nav.go('sports')}
            accessibilityRole="button"
            accessibilityLabel="Editar modalidades"
            style={({ pressed }) => ({
              paddingVertical: 12,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text style={{ fontSize: 12.5, lineHeight: 17, color: palette.muted }}>
              Modalidades
            </Text>
            <Text
              numberOfLines={1}
              style={{
                flexShrink: 1,
                fontSize: 13.5,
                lineHeight: 18,
                fontWeight: '700',
                color: palette.ink,
                textAlign: 'right',
              }}
            >
              {sports.length
                ? sports.map((sport) => sport.format_name).join(' · ')
                : 'Nenhuma modalidade cadastrada'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => nav.go('availability')}
            accessibilityRole="button"
            accessibilityLabel="Editar disponibilidade"
            style={({ pressed }) => ({
              paddingVertical: 12,
              borderTopWidth: 1,
              borderTopColor: palette.line,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text style={{ fontSize: 12.5, lineHeight: 17, color: palette.muted }}>
              Disponibilidade
            </Text>
            <Text
              numberOfLines={1}
              style={{
                flexShrink: 1,
                fontSize: 13.5,
                lineHeight: 18,
                fontWeight: '700',
                color: palette.ink,
                textAlign: 'right',
              }}
            >
              {availability}
            </Text>
          </Pressable>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {[
            { label: 'Carteira', go: 'wallet' },
            { label: 'Estatísticas', go: 'stats' },
            { label: 'Evolução', go: 'stats-evolution' },
            { label: 'Quadras', go: 'stats-venues' },
            { label: 'Passaporte', go: 'stats-passport' },
            { label: 'Horários', go: 'stats-times' },
            { label: 'Reservas', go: 'booking-history' },
            { label: 'Clã', go: 'clan' },
            { label: 'Ranking', go: 'ranking' },
            { label: 'Personalização', go: 'customization' },
            { label: 'Configurações', go: 'settings' },
          ].map((item) => (
            <Pressable
              key={item.label}
              onPress={() => nav.go(item.go)}
              accessibilityRole="button"
              style={({ pressed }) => ({
                paddingHorizontal: 14,
                paddingVertical: 9,
                borderRadius: 999,
                backgroundColor: palette.surface2,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text
                style={{ fontSize: 12.5, lineHeight: 15, fontWeight: '600', color: palette.ink }}
              >
                {item.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <Pressable
          onPress={() => nav.go('badges')}
          accessibilityRole="button"
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, alignSelf: 'flex-start' })}
        >
          <Text style={{ fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: palette.muted }}>
            {badges.some((badge) => badge.kind === 'medal')
              ? 'Medalhas e insígnias →'
              : 'Nenhuma medalha ainda · ver insígnias →'}
          </Text>
        </Pressable>
      </Page>
      <CardShareSheet
        visible={shareOpen}
        data={cardData}
        captureTarget={captureTarget}
        storyTarget={storyTarget}
        onClose={() => setShareOpen(false)}
      />
      <AvatarSheet
        visible={avatarOpen}
        avatar={avatar}
        onClose={() => setAvatarOpen(false)}
        onChanged={setAvatar}
      />
    </>
  );
}

function ProfileOther() {
  const nav = useNav();
  const { cardThemeId: ownCardThemeId } = useTheme();
  const {
    profile,
    clan,
    session,
    blocks,
    loadSocial,
    matches,
    hydrated,
    visual,
    progress,
    ratings,
    stats,
    badges,
    primaryFormatId,
    visualCatalog,
    avatar,
  } = useApp();
  const token = session?.accessToken ?? null;
  const userId = typeof nav.params.userId === 'string' ? nav.params.userId : '';
  const seedName = typeof nav.params.name === 'string' ? nav.params.name : '';
  const seedTag = typeof nav.params.tag === 'string' ? nav.params.tag : '';
  // O olhinho abre o próprio perfil; a rota também serve o perfil de terceiros.
  const isSelf = nav.params.self === true || (!!userId && userId === session?.userId);
  const [player, setPlayer] = useState<PublicPlayer | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(isSelf ? 'ready' : 'loading');
  const [errorCode, setErrorCode] = useState('');
  const [relation, setRelation] = useState<string | null>(isSelf ? 'none' : null);
  const [friendBusy, setFriendBusy] = useState(false);
  const [friendError, setFriendError] = useState('');
  const [friendNotice, setFriendNotice] = useState('');

  const loadPlayer = useCallback(async () => {
    if (isSelf) {
      setStatus('ready');
      return;
    }
    if (!token || !userId) {
      setErrorCode('user_not_found');
      setStatus('error');
      return;
    }
    setStatus('loading');
    setErrorCode('');
    try {
      const result = await api.users.get(token, userId);
      setPlayer(result);
      setRelation(result.relation);
      setStatus('ready');
    } catch (error) {
      setErrorCode(error instanceof ApiError ? error.code : '');
      setStatus('error');
    }
  }, [isSelf, token, userId]);

  useEffect(() => {
    // Carga única do perfil público; o estado só muda quando a resposta chega.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadPlayer();
  }, [loadPlayer]);

  const reloadSocial = useCallback(() => {
    void loadSocial().catch(() => undefined);
  }, [loadSocial]);

  if (!isSelf && status === 'loading') {
    return (
      <Page brandHeader title="Perfil do jogador">
        <LoadingState label="Abrindo o perfil." variant="social" />
      </Page>
    );
  }

  if (!isSelf && status === 'error') {
    const notFound = errorCode === 'user_not_found';
    return (
      <Page brandHeader title="Perfil do jogador">
        <StateScreen
          icon={notFound ? 'user' : 'wifi-off'}
          title={notFound ? 'Jogador não encontrado' : 'Não foi possível abrir o perfil'}
          text={
            notFound
              ? 'Esta conta não está disponível para outros jogadores.'
              : 'Verifique a conexão e tente de novo.'
          }
          actions={
            notFound ? (
              <Btn tone="ghost" back>
                Voltar
              </Btn>
            ) : (
              <Btn tone="primary" onPress={() => void loadPlayer()}>
                Tentar novamente
              </Btn>
            )
          }
        />
      </Page>
    );
  }

  const name =
    (isSelf ? profile?.display_name : player?.display_name)?.trim() || seedName.trim() || 'Jogador';
  const tag = isSelf ? profile?.tag : (player?.tag ?? seedTag);
  const tagLabel = profileTagLabel(tag);
  const publicClan = isSelf ? clan : player?.clan;
  const clanName = isSelf
    ? profileClanName(clan?.name, hydrated)
    : profileClanName(player?.clan?.name, status === 'ready');
  const publicStatus = publicProfileStatus(isSelf, relation);
  const showAddFriend = canRequestFriendship(isSelf, relation);
  const blockedByMe = blocks.some((person) => person.user_id === userId);
  const canMessage = !isSelf && relation === 'friend' && !!userId && !blockedByMe;
  const inviteLobbyId = activeLobbyIdForInvite(matches, userId);
  const publicCard = publicCardFields(player);
  const selfRating = primaryFormatId ? ratings[primaryFormatId] : undefined;
  const selfQualifier =
    selfRating && !selfRating.provisional
      ? divisionLabel(selfRating.division).toUpperCase()
      : 'PROVISÓRIO';
  const cardData: ProfileCardData = {
    name,
    tag: profileTagForCard(tag),
    clanName,
    tier: isSelf ? (progress ? tierLabel(progress.tier) : null) : publicCard.tier,
    level: isSelf ? (progress?.level ?? null) : publicCard.level,
    qualifier: isSelf ? selfQualifier : publicCard.qualifier,
    seasonLabel: isSelf ? seasonLabelFor() : publicCard.seasonLabel,
    divisionProgress: isSelf
      ? selfRating && !selfRating.provisional
        ? selfRating.progress
        : null
      : publicCard.divisionProgress,
    record: isSelf ? (stats?.totals.matches ?? 0) : publicCard.record,
    winstreak: isSelf ? (progress?.streak.current ?? null) : publicCard.winstreak,
    badges: isSelf ? equippedBadgeNames(badges) : publicCard.badges,
    isSelf,
    visual: isSelf ? visual : publicCard.visual,
    catalog: visualCatalog,
    avatarUrl: isSelf ? (avatar?.avatar_url ?? null) : (player?.avatar_url ?? null),
  };
  // O cartão do perfil usa a arte escolhida em "Card do perfil" (cardThemeId),
  // nunca o tema claro/escuro do app. O olhinho é a prévia do próprio cartão.
  const cardThemeId = isSelf ? ownCardThemeId : publicCard.themeId;
  const openEditor = () => {
    const target = avatarTargetFor('me');
    if (target) {
      nav.go(target);
    }
  };

  const copyValue = async (value: string | null | undefined, label: string) => {
    const clean = value?.trim();
    if (!clean) {
      nav.toast(`Sem ${label.toLowerCase()} para copiar ainda.`);
      return;
    }
    try {
      await Clipboard.setStringAsync(clean);
      nav.toast(`${label} copiado.`);
    } catch {
      nav.toast('Não foi possível copiar agora.');
    }
  };

  const useInSearch = () => {
    const prefill = friendSearchPrefill(name, tag);
    if (!prefill.name && !prefill.tag) {
      nav.toast('Ainda não há nome ou tag para buscar.');
      return;
    }
    nav.go('add-friend', prefill);
  };

  const addFriend = async () => {
    if (!token || !player || !showAddFriend || friendBusy) {
      return;
    }
    setFriendBusy(true);
    setFriendError('');
    setFriendNotice('');
    try {
      await api.social.requestFriend(token, player.user_id);
      setRelation('outgoing_request');
      setFriendNotice('Pedido de amizade enviado.');
      reloadSocial();
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      if (code === 'incoming_friend_request') {
        setRelation('incoming_request');
      } else if (code === 'already_friends') {
        setRelation('friend');
      } else if (code === 'friend_request_exists') {
        setRelation('outgoing_request');
      }
      setFriendError(friendErrorCopy(code));
      reloadSocial();
    } finally {
      setFriendBusy(false);
    }
  };

  return (
    <Page brandHeader title={isSelf ? 'Seu perfil público' : 'Perfil do jogador'}>
      {isSelf ? (
        <Notice tone="blue" icon="eye">
          É assim que outros jogadores veem seu perfil.
        </Notice>
      ) : null}
      <ProfileCard
        data={cardData}
        themeId={cardThemeId}
        avatarLabel={isSelf ? 'Editar perfil' : undefined}
        onPressAvatar={isSelf ? openEditor : undefined}
      />
      <Row between>
        <Badge>{publicProfileStatusLabel(publicStatus)}</Badge>
        {publicClan?.tag && clanName !== 'Sem clã' && clanName !== '—' ? (
          <Txt variant="tiny">{profileTagLabel(publicClan.tag)}</Txt>
        ) : (
          <View />
        )}
      </Row>

      {friendNotice ? (
        <Notice tone="green" icon="check">
          {friendNotice}
        </Notice>
      ) : null}
      {friendError ? (
        <Notice tone="orange" icon="alert">
          {friendError}
        </Notice>
      ) : null}

      {showAddFriend ? (
        <Btn tone="primary" icon="plus" disabled={friendBusy} onPress={() => void addFriend()}>
          {friendBusy ? 'Enviando pedido.' : 'Adicionar amigo'}
        </Btn>
      ) : null}

      <Card>
        <Row between>
          <Txt variant="h3">Nome e tag</Txt>
          <Txt variant="tiny">copiar ou usar na busca</Txt>
        </Row>
        <BtnRow>
          <Btn tone="ghost" icon="copy" small onPress={() => void copyValue(name, 'Nome')}>
            Copiar nome
          </Btn>
          <Btn
            tone="ghost"
            icon="copy"
            small
            onPress={() => void copyValue(tagLabel === '—' ? '' : tagLabel, 'Tag')}
          >
            Copiar tag
          </Btn>
        </BtnRow>
        {!isSelf ? (
          <View style={{ marginTop: 8 }}>
            <Btn tone="ghost" icon="search" onPress={useInSearch}>
              Usar na busca de amigos
            </Btn>
          </View>
        ) : null}
      </Card>

      {!isSelf ? (
        <>
          {canMessage ? (
            <Btn
              tone="primary"
              icon="chat"
              onPress={() =>
                nav.go('friend-chat', {
                  friendId: userId,
                  name,
                  tag,
                })
              }
            >
              Mensagem
            </Btn>
          ) : null}
          {relation === 'friend' && inviteLobbyId ? (
            <BtnRow>
              <Btn
                tone="primary"
                onPress={() => nav.go('lobby-invite', { lobbyId: inviteLobbyId })}
              >
                Convidar
              </Btn>
            </BtnRow>
          ) : relation === 'friend' ? (
            <Notice tone="blue" icon="info">
              Entre em um lobby para convidar amigos.
            </Notice>
          ) : null}
          <BtnRow>
            <Btn tone="ghost" modal="block">
              Bloquear
            </Btn>
            <Btn
              tone="ghost"
              onPress={() =>
                nav.go('report-profile', {
                  userId,
                  name,
                  lobbyId: matches.find((match) => match.lobby_id)?.lobby_id,
                })
              }
            >
              Denunciar
            </Btn>
          </BtnRow>
        </>
      ) : null}

      <Notice tone="blue" icon="shield">
        Telefone, e-mail e localização exata não aparecem para outros jogadores.
      </Notice>
    </Page>
  );
}

function ProfileEdit() {
  const nav = useNav();
  const { palette } = useTheme();
  const { profile, session, loadProfile, email, visual, visualCatalog, avatar } = useApp();
  const [name, setName] = useState(profile?.display_name ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (session) {
        await api.profile.update(session.accessToken, name, bio);
        await loadProfile();
      }
      nav.back();
    } catch (cause) {
      setError(errorDetail(cause));
      toastError(nav, cause);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page brandHeader title="Editar perfil">
      <Row style={{ gap: 14 }}>
        <Pressable
          onPress={() => {
            const target = avatarTargetFor('edit');
            if (target) {
              nav.go(target);
            }
          }}
          accessibilityRole="button"
          accessibilityLabel="Editar identidade"
          hitSlop={8}
          style={({ pressed }) => ({ opacity: pressed ? 0.82 : 1 })}
        >
          <PlayerAvatar
            size={86}
            avatarUrl={avatar?.avatar_url}
            identity={visual}
            catalog={visualCatalog}
          />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Txt variant="h3">Identidade</Txt>
          <Txt variant="tiny">
            {avatar?.avatar_url
              ? 'Sua foto do perfil · toque para trocar'
              : 'Ícone, moldura e destaque do catálogo · toque para trocar'}
          </Txt>
          <Txt variant="tiny" style={{ marginTop: 6 }}>
            A foto enviada aparece no lugar do ícone no perfil e nas listas.
          </Txt>
        </View>
      </Row>
      <Field label="Nome de exibição">
        <Input value={name} onChangeText={setName} maxLength={60} placeholder="Seu nome" />
      </Field>
      <Field label="Tag">
        <Input defaultValue={profile?.tag ? profileTagLabel(profile.tag) : ''} editable={false} />
      </Field>
      <Field label="Bio">
        <Input
          value={bio}
          onChangeText={setBio}
          multiline
          maxLength={280}
          placeholder="Conte um pouco sobre você"
          style={{ minHeight: 110, textAlignVertical: 'top' }}
        />
      </Field>
      {error ? (
        <Notice tone="orange" icon="alert">
          {error}
        </Notice>
      ) : null}
      <CardList>
        {[
          {
            icon: 'bolt' as const,
            title: 'Modalidades e formatos',
            sub: profile?.sports.length
              ? profile.sports.map((sport) => sport.format_name).join(' · ')
              : 'Nenhuma modalidade cadastrada',
            go: 'sports',
          },
          {
            icon: 'cal' as const,
            title: 'Disponibilidade semanal',
            sub: profile?.availability.length
              ? `${profile.availability.length} ${profile.availability.length === 1 ? 'janela' : 'janelas'}`
              : 'Nenhuma janela cadastrada',
            go: 'availability',
          },
          {
            icon: 'pin' as const,
            title: 'Região',
            sub: profile?.region
              ? `${profile.region.city ?? 'Região'} · ${profile.region.radius_km} km`
              : 'Definir região',
            go: 'region',
          },
          {
            icon: 'wallet' as const,
            title: 'E-mail para pagamento',
            sub: email ?? 'Não informado',
            go: 'payment-email',
          },
          {
            icon: 'shield' as const,
            title: 'CPF para nota fiscal',
            sub: 'Usado na NFS-e do espaço e da intermediação',
            go: 'cpf',
          },
        ].map((item, index, all) => (
          <ListRow key={item.title} last={index === all.length - 1} onPress={() => nav.go(item.go)}>
            <ListIcon icon={item.icon} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                {item.title}
              </Text>
              <Text style={{ fontSize: 13, color: palette.muted }}>{item.sub}</Text>
            </View>
            <Text style={{ color: palette.muted }}>›</Text>
          </ListRow>
        ))}
      </CardList>
      <Btn tone="primary" onPress={save} disabled={busy}>
        Salvar alterações
      </Btn>
    </Page>
  );
}

const IDENTITY_FIELD: Record<
  'icon' | 'frame' | 'accent' | 'badge',
  'icon_key' | 'frame_key' | 'accent_key' | 'badge_key'
> = {
  icon: 'icon_key',
  frame: 'frame_key',
  accent: 'accent_key',
  badge: 'badge_key',
};

function IdentityEditor() {
  const nav = useNav();
  const { palette } = useTheme();
  const { visual, visualCatalog, saveVisual, setOnboarding, seasonPass } = useApp();
  const [kind, setKind] = useState<'icon' | 'frame' | 'accent' | 'badge'>('icon');
  const [draft, setDraft] = useState<VisualIdentity>(visual);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingLock = useRef(false);
  const mounted = useRef(true);
  const items = useMemo(() => visualItems(visualCatalog, kind), [visualCatalog, kind]);
  const catalogVersion = catalogVersionOf(visualCatalog);

  useEffect(() => {
    // O rascunho só edita ícone/moldura/destaque/selo. `entry`/`emote` seguem o
    // valor confirmado pelo servidor e são preservados no `saveVisual`.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft(visual);
  }, [visual]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const select = useCallback(
    (item: VisualItem) => {
      setDraft((current) => ({
        ...current,
        [IDENTITY_FIELD[kind]]: item.key,
        catalog_version: catalogVersion,
      }));
    },
    [catalogVersion, kind],
  );

  const renderItem = useCallback(
    ({ item }: { item: VisualItem }) => {
      const active = draft[IDENTITY_FIELD[kind]] === item.key;
      // `active` vem do servidor; o selo `pass` do catálogo só deixa de
      // bloquear a seleção quando o entitlement está ativo. O PUT continua
      // sendo validado pelo servidor.
      const passActive = seasonPass?.active === true;
      const passLocked = item.unlock_state === 'pass' && !passActive;
      const locked = item.unlock_state !== 'free' && !(passActive && item.unlock_state === 'pass');
      return (
        <Card
          tone={active ? 'lime' : 'surface'}
          padding={12}
          onPress={
            locked ? (passLocked ? () => nav.go('season-pass') : undefined) : () => select(item)
          }
          accessibilityLabel={`${item.name}${locked ? ' bloqueado' : ''}`}
          style={{ flex: 1, minWidth: 0 }}
        >
          <View style={{ gap: 8, minWidth: 0 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                minWidth: 0,
              }}
            >
              <IdentityBadge
                size={40}
                identity={{ ...draft, [IDENTITY_FIELD[kind]]: item.key }}
                catalog={visualCatalog}
                palette={palette}
              />
              {active ? <Badge tone="lime">ON</Badge> : null}
            </View>
            <View style={{ minWidth: 0 }}>
              <Txt variant="h3" numberOfLines={2} style={{ flexShrink: 1 }}>
                {item.name}
              </Txt>
              <Txt variant="tiny" numberOfLines={1} style={{ flexShrink: 1 }}>
                {locked ? (passLocked ? 'Passe de Elite' : 'Ganhe por XP') : 'Liberado'}
              </Txt>
            </View>
          </View>
        </Card>
      );
    },
    [draft, kind, nav, palette, seasonPass, select, visualCatalog],
  );

  const save = async () => {
    if (savingLock.current) {
      return;
    }
    savingLock.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await saveVisual(draft);
      setOnboarding({ visual: result.identity });
      if (!mounted.current) {
        return;
      }
      if (result.synced) {
        nav.back();
      } else {
        setError(result.error ?? 'Salvo neste aparelho. Será atualizado quando houver conexão.');
      }
    } finally {
      savingLock.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  return (
    <Page brandHeader title="Identidade" scroll={false}>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <IdentityBadge size={72} identity={draft} catalog={visualCatalog} palette={palette} />
          <View style={{ flex: 1 }}>
            <Txt variant="h3">Seu ícone</Txt>
            <Txt variant="tiny" style={{ marginTop: 3 }}>
              Ícone, moldura, cor de destaque e selo. Sem boneco e sem upload.
            </Txt>
          </View>
        </View>
      </Card>
      <Seg>
        {[
          ['icon', 'Ícone'],
          ['frame', 'Moldura'],
          ['accent', 'Destaque'],
          ['badge', 'Selo'],
        ].map(([key, label]) => (
          <SegBtn key={key} on={kind === key} onPress={() => setKind(key as typeof kind)}>
            {label}
          </SegBtn>
        ))}
      </Seg>
      {error ? (
        <Notice tone="orange" icon="alert">
          {error}
        </Notice>
      ) : null}
      <SegContent value={kind} style={{ flex: 1 }}>
        <FlatList
          data={items}
          keyExtractor={(item) => item.key}
          renderItem={renderItem}
          numColumns={2}
          style={{ flex: 1 }}
          columnWrapperStyle={{ gap: 10 }}
          contentContainerStyle={{ gap: 10, paddingBottom: 10 }}
          showsVerticalScrollIndicator={false}
          initialNumToRender={12}
          windowSize={7}
          removeClippedSubviews
        />
      </SegContent>
      <Btn tone="primary" onPress={save} disabled={busy}>
        {busy ? 'Salvando…' : 'Salvar identidade'}
      </Btn>
    </Page>
  );
}

const LEVEL_OPTIONS: [string, string][] = [
  ['beginner', 'Iniciante'],
  ['intermediate', 'Intermediário'],
  ['advanced', 'Avançado'],
];

const COURT_OPTIONS: [string, string][] = [
  ['ANY', 'Tanto faz'],
  ['PUBLIC_ONLY', 'Públicas'],
  ['PRIVATE_ONLY', 'Particulares'],
];

type SportSelection = { level: string; court_preference: string };

function Sports() {
  const nav = useNav();
  const { palette } = useTheme();
  const { profile, catalog, loadCatalog, session, setProfile } = useApp();
  const [selected, setSelected] = useState<Record<string, SportSelection>>(() =>
    Object.fromEntries(
      (profile?.sports ?? []).map((sport) => [
        sport.format_id,
        { level: sport.level, court_preference: sport.court_preference },
      ]),
    ),
  );
  const [loading, setLoading] = useState(catalog.length === 0);
  const [busy, setBusy] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (catalog.length > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLoading(false);
      return;
    }
    let active = true;
    loadCatalog()
      .catch((cause) => {
        if (active) {
          setError(errorDetail(cause));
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
  }, [catalog.length, loadCatalog]);

  const formats = useMemo(() => catalog.flatMap((sport) => sport.formats), [catalog]);
  const payload = useMemo(
    () =>
      formats.flatMap((format) => {
        const current = selected[format.id];
        return current
          ? [
              {
                format_id: format.id,
                level: current.level,
                court_preference: current.court_preference,
              },
            ]
          : [];
      }),
    [formats, selected],
  );

  const toggleFormat = useCallback(
    (formatId: string) => {
      setSelected((current) => {
        if (current[formatId]) {
          const next = { ...current };
          delete next[formatId];
          return next;
        }
        return {
          ...current,
          [formatId]: {
            level:
              profile?.sports.find((sport) => sport.format_id === formatId)?.level ??
              'intermediate',
            court_preference:
              profile?.sports.find((sport) => sport.format_id === formatId)?.court_preference ??
              'ANY',
          },
        };
      });
    },
    [profile],
  );

  const updateFormat = useCallback((formatId: string, patch: Partial<SportSelection>) => {
    setSelected((current) => {
      const existing = current[formatId];
      if (!existing) {
        return current;
      }
      return { ...current, [formatId]: { ...existing, ...patch } };
    });
  }, []);

  const save = async () => {
    if (savingRef.current) {
      return;
    }
    if (!session) {
      setError('Entre na sua conta para salvar as modalidades.');
      return;
    }
    if (payload.length === 0) {
      setError('Escolha pelo menos um formato para entrar na fila.');
      return;
    }
    savingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.profile.replaceSports(session.accessToken, payload);
      setProfile(updated);
      const intent = consumePendingQueueIntent();
      if (!intent) {
        nav.back();
        return;
      }
      const firstFormatId = payload[0]?.format_id;
      if (!firstFormatId) {
        setError('Nenhum formato salvo para entrar na fila.');
        return;
      }
      const formatId =
        intent.formatId && payload.some((item) => item.format_id === intent.formatId)
          ? intent.formatId
          : firstFormatId;
      try {
        await api.matchmaking.enqueue(
          session.accessToken,
          formatId,
          intent.mode,
          intent.courtPreference,
        );
        nav.replace('queue-search', { mode: intent.mode, formatId });
      } catch (cause) {
        if (cause instanceof ApiError && cause.code === 'region_required') {
          nav.go('region');
          return;
        }
        if (cause instanceof ApiError && cause.code === 'ranked_restricted') {
          nav.go('queue-restricted');
          return;
        }
        // Perfil salvo, mas a fila não entrou: informa e devolve aos filtros.
        toastError(nav, cause);
        nav.back();
      }
    } catch (cause) {
      setError(errorDetail(cause));
      toastError(nav, cause);
    } finally {
      savingRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Page brandHeader title="Modalidades e formatos">
      <Notice tone="blue" icon="info">
        Escolha formatos, nível e quadra.
      </Notice>
      {error ? (
        <Notice tone="orange" icon="alert">
          {error}
        </Notice>
      ) : null}
      {loading ? <LoadingState label="Buscando o catálogo de esportes." variant="generic" /> : null}
      {!loading && catalog.length === 0 ? (
        <Card>
          <Txt variant="h3">Catálogo indisponível</Txt>
          <Txt variant="tiny" style={{ marginTop: 4 }}>
            Não foi possível carregar os esportes agora.
          </Txt>
          <View style={{ marginTop: 10 }}>
            <Btn
              tone="ghost"
              small
              block={false}
              onPress={() => loadCatalog().catch(() => undefined)}
            >
              Tentar novamente
            </Btn>
          </View>
        </Card>
      ) : null}
      {catalog.map((sport) => (
        <Card key={sport.id}>
          <Txt variant="h3">{sport.name}</Txt>
          <ChipRow style={{ marginTop: 8 }}>
            {sport.formats.map((format) => (
              <Chip
                key={format.id}
                on={!!selected[format.id]}
                onPress={() => toggleFormat(format.id)}
              >
                {format.name}
              </Chip>
            ))}
          </ChipRow>
          {sport.formats.map((format) => {
            const current = selected[format.id];
            if (!current) {
              return null;
            }
            return (
              <View
                key={format.id}
                style={{
                  marginTop: 14,
                  paddingTop: 12,
                  borderTopWidth: 1,
                  borderTopColor: palette.line,
                }}
              >
                <CardHeader title={format.name} badge={<Badge tone="green">ATIVO</Badge>} />
                <Txt variant="tiny" style={{ marginTop: 4 }}>
                  {format.total_participants} jogadores · {format.play_minutes} min de jogo
                </Txt>
                <Txt variant="label" style={{ marginTop: 10 }}>
                  Nível autodeclarado
                </Txt>
                <ChipRow style={{ marginTop: 6 }}>
                  {LEVEL_OPTIONS.map(([value, label]) => (
                    <Chip
                      key={value}
                      on={current.level === value}
                      onPress={() => updateFormat(format.id, { level: value })}
                    >
                      {label}
                    </Chip>
                  ))}
                </ChipRow>
                <Txt variant="label" style={{ marginTop: 10 }}>
                  Preferência de quadra
                </Txt>
                <ChipRow style={{ marginTop: 6 }}>
                  {COURT_OPTIONS.map(([value, label]) => (
                    <Chip
                      key={value}
                      on={current.court_preference === value}
                      onPress={() => updateFormat(format.id, { court_preference: value })}
                    >
                      {label}
                    </Chip>
                  ))}
                </ChipRow>
              </View>
            );
          })}
        </Card>
      ))}
      <Notice tone="orange" icon="info">
        Nível autodeclarado; a divisão aparece na ranqueada.
      </Notice>
      <Btn tone="primary" onPress={save} disabled={busy || loading}>
        {busy ? 'Salvando…' : 'Salvar modalidades'}
      </Btn>
    </Page>
  );
}

const WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

function Availability() {
  const nav = useNav();
  const { palette } = useTheme();
  const { profile, session, loadProfile } = useApp();
  const [windows, setWindows] = useState(profile?.availability.length ? profile.availability : []);
  const [editorDay, setEditorDay] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (session) {
        await api.profile.replaceAvailability(session.accessToken, windows);
        await loadProfile();
      }
      nav.back();
    } catch (cause) {
      setError(errorDetail(cause));
      toastError(nav, cause);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Page brandHeader title="Disponibilidade">
        <Card tone="flat">
          <Row between>
            <Txt variant="h3">Fuso</Txt>
            <Pill icon="globe">America/Sao_Paulo</Pill>
          </Row>
        </Card>
        <CardList>
          {WEEKDAYS.map((day, index) => {
            const weekday = index + 1;
            const list = windows.filter((window) => window.weekday === weekday);
            return (
              <ListRow key={day} last={index === WEEKDAYS.length - 1}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>{day}</Text>
                  <Text style={{ fontSize: 13, color: palette.muted, marginTop: 2 }}>
                    {list.length
                      ? list
                          .map(
                            (window) =>
                              `${window.start_time.slice(0, 5)}-${window.end_time.slice(0, 5)}`,
                          )
                          .join('\n')
                      : '-'}
                  </Text>
                </View>
                <IconBtn
                  icon="plus"
                  label={`Adicionar horário de ${day}`}
                  onPress={() => setEditorDay(weekday)}
                />
              </ListRow>
            );
          })}
        </CardList>
        {error ? (
          <Notice tone="orange" icon="alert">
            {error}
          </Notice>
        ) : null}
        <Btn tone="primary" onPress={save} disabled={busy}>
          {busy ? 'Salvando…' : 'Salvar disponibilidade'}
        </Btn>
      </Page>
      <AddWindowSheet
        key={editorDay ?? 'closed'}
        visible={editorDay !== null}
        initialWeekday={editorDay ?? 1}
        onClose={() => setEditorDay(null)}
        onAdd={(window) => setWindows((current) => [...current, window])}
      />
    </>
  );
}

function Region() {
  const nav = useNav();
  const { palette } = useTheme();
  const { profile, session, setProfile, loadProfile, seasonPass } = useApp();
  const [radius, setRadius] = useState(profile?.region?.radius_km ?? 8);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cepEnabled = seasonPass?.active === true;
  const locate = async () => {
    setBusy(true);
    setError(null);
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
          radius,
        );
        setProfile(updated);
      }
      nav.toast('Localização aproximada ativada.');
    } catch {
      setError('Não foi possível obter a localização.');
      nav.toast('Não foi possível obter a localização.');
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    await locate();
    if (session) {
      await loadProfile().catch(() => undefined);
    }
    nav.back();
  };
  return (
    <Page brandHeader title="Região">
      <Card>
        <CardHeader title="Localização do aparelho" badge={<Badge tone="green">GRÁTIS</Badge>} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 }}>
          <IconBtn icon="pin" label="Usar GPS" ink onPress={locate} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
              {profile?.region?.city ??
                (profile?.region ? 'Região aproximada' : 'Sem região definida')}
            </Text>
            <Text style={{ fontSize: 13, color: palette.muted }}>
              {profile?.region
                ? `precisão aproximada · raio de ${radius} km`
                : 'Use o GPS para definir sua região'}
            </Text>
          </View>
          <Badge tone={profile?.region ? 'lime' : 'default'}>
            {profile?.region ? 'ATIVO' : 'DEFINIR'}
          </Badge>
        </View>
      </Card>
      <Card>
        <CardHeader title="Busca por CEP" badge={<Badge tone="blue">ELITE</Badge>} />
        {cepEnabled ? (
          <>
            <Txt variant="tiny" style={{ marginTop: 6 }}>
              Busque quadras em outra região pelo CEP. O raio continua sendo o seu.
            </Txt>
            <View style={{ marginTop: 10 }}>
              <Btn tone="primary" icon="search" go="region-cep">
                Buscar por CEP
              </Btn>
            </View>
          </>
        ) : (
          <Pressable
            onPress={() => nav.go('region-cep')}
            accessibilityRole="button"
            accessibilityLabel="Buscar CEP. Disponível no Passe de Elite."
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              marginTop: 10,
              minHeight: 48,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <View
              style={{
                width: 42,
                height: 42,
                borderRadius: 21,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: palette.surface2,
              }}
            >
              <Icon name="search" size={17} color={palette.limeDeep} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                Declarar intenção em outro lugar
              </Text>
              <Text style={{ fontSize: 13, color: palette.muted }}>
                Disponível no Passe de Elite
              </Text>
            </View>
            <Text style={{ color: palette.muted }}>▣</Text>
          </Pressable>
        )}
      </Card>
      <Card>
        <CardHeader title="Raio de busca" badge={<Badge>{radius} km</Badge>} />
        <View style={{ marginTop: 8 }}>
          <Range min={1} max={50} value={radius} onChange={setRadius} />
        </View>
        <Row between>
          <Txt variant="tiny">1 km</Txt>
          <Txt variant="tiny">50 km</Txt>
        </Row>
      </Card>
      <Photo tone="blue">
        <PhotoCap badge={<Badge>LGPD</Badge>}>
          Quadras com endereço exato · sua localização permanece aproximada
        </PhotoCap>
      </Photo>
      {error ? (
        <Notice tone="orange" icon="alert">
          {error}
        </Notice>
      ) : null}
      <Btn tone="primary" onPress={save} disabled={busy}>
        {busy ? 'Salvando…' : 'Salvar região'}
      </Btn>
    </Page>
  );
}

export const coreScreens: ScreenDef[] = [
  { id: 'home', tab: 'jogar', render: () => <Home /> },
  { id: 'queue', tab: 'jogar', immersive: true, render: () => <QueueScreen /> },
  { id: 'queue-search', tab: 'jogar', immersive: true, render: () => <QueueSearch /> },
  { id: 'sports-search', tab: 'jogar', immersive: true, render: () => <SportsSearch /> },
  { id: 'lobby-keys', tab: 'jogar', render: () => <LobbyKeysScreen /> },
  { id: 'queue-empty', tab: 'jogar', render: () => <QueueEmpty /> },
  { id: 'queue-restricted', tab: 'jogar', render: () => <QueueRestricted /> },
  { id: 'lobby-found', tab: 'jogar', render: () => <LobbyFound /> },
  { id: 'lobby-detail', tab: 'jogar', render: () => <LobbyDetail /> },
  { id: 'lobby-t1', tab: 'jogar', render: () => <LobbyT1 /> },
  { id: 'lobby-chat', tab: 'jogar', render: () => <LobbyChat /> },
  { id: 'lobby-invite', tab: 'jogar', render: () => <LobbyInvite /> },
  { id: 'lobby-invite-received', tab: 'social', render: () => <LobbyInviteReceived /> },
  { id: 'lobby-open', tab: 'jogar', hidden: true, render: () => <LobbyOpen /> },
  { id: 'lobby-create', tab: 'social', render: () => <LobbyCreate /> },
  { id: 'lobby-vote', tab: 'jogar', hidden: true, render: () => <LobbyVote /> },
  { id: 'lobby-canceled', tab: 'jogar', render: () => <LobbyCanceled /> },
  { id: 'lobby-full', tab: 'jogar', hidden: true, render: () => <LobbyFull /> },
  { id: 'profile-me', tab: 'perfil', render: () => <ProfileMe /> },
  { id: 'profile-other', tab: 'social', render: () => <ProfileOther /> },
  { id: 'profile-edit', tab: 'perfil', render: () => <ProfileEdit /> },
  { id: 'identity-editor', tab: 'perfil', render: () => <IdentityEditor /> },
  { id: 'avatar-editor', tab: 'perfil', render: () => <IdentityEditor /> },
  { id: 'sports', tab: 'perfil', render: () => <Sports /> },
  { id: 'availability', tab: 'perfil', render: () => <Availability /> },
  { id: 'region', tab: 'perfil', render: () => <Region /> },
  { id: 'region-cep', tab: 'perfil', render: () => <RegionCep /> },
];
