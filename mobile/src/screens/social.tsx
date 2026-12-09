import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  FlatList,
  Image,
  Keyboard,
  Pressable,
  RefreshControl,
  useWindowDimensions,
  View,
} from 'react-native';

import { api, ApiError } from '../api/client';
import type {
  ChatMessage,
  Clan,
  ClanInvite as ClanInviteData,
  ClanJoinRequestRow,
  ClanJoinResult,
  ClanMember,
  ClanRanking as ClanRankingData,
  FriendRequest,
  FriendChatSummary,
  ModerationAction,
  ModerationReport,
  MyClanRequest,
  MyRating,
  Notification,
  PlayerRelation,
  PlayerSearchResult,
  SportFormat,
} from '../api/types';
import { useApp } from '../state/app';
import {
  clanCardAction,
  clanCardActionLabel,
  clanCardHint,
  clanJoinState,
  clanRequestErrorCopy,
  clanRequestStatusLabel,
} from '../state/clanFlow';
import {
  clanUpdatePatch,
  displayClanTag,
  inviteExpiryLabel,
  isAdminRole,
  isDuplicateReport,
  isOwnerRole,
  isReportableMessage,
  joinPolicyExplanation,
  joinPolicyLabel,
  matchesSearch,
  memberDisplayName,
  mergeChatRows,
  myRoleLabel,
  sortMembers,
  type ChatRow,
} from '../state/clanSocial';
import { lobbyIdFromQueue } from '../state/queueState';
import { LobbyEntryCard } from './lobbies';
import { createFocusPoll } from '../state/focusPoll';
import {
  EMPTY_SOCIAL_OVERLAY,
  acceptRequestOverlay,
  handleIncomingOverlay,
  handleOutgoingOverlay,
  reconcileOverlay,
  removeFriendOverlay,
  visibleFriends,
  visibleIncoming,
  visibleOutgoing,
} from '../state/socialOverlay';
import { eloFromProgress } from '../state/elo';
import { friendChatPreview } from '../state/friendChat';
import { notificationRouteFor } from '../state/notificationRoutes';
import { friendSearchPrefill } from '../state/profileState';
import {
  composePlayerQuery,
  friendActionFor,
  friendErrorCopy,
  playerHandle,
} from '../state/socialState';
import { useScreenFocus } from '../state/useScreenFocus';
import { BottomSheetFrame, useSheetClose } from '../ui/BottomSheetFrame';
import { useNav, useTheme } from '../state/context';
import { IdentityBadge } from '../ui/IdentityBadge';
import { catalogVersionOf, identityFromSeed } from '../ui/identity';
import { emotePlainText } from '../ui/emote';
import { Icon } from '../ui/icons';
import { useEditorialArt, Kicker, Muted, SectionTitle } from '../ui/editorial';
import { PlayerAvatar } from '../ui/PlayerAvatar';
import { TutorialAnchor } from '../ui/tutorialAnchors';
import { avatarUrlForUser, friendIsOnline } from '../state/avatar';
import { displayFamily } from '../ui/theme';
import {
  Badge,
  Btn,
  BtnRow,
  Card,
  CardList,
  Chip,
  ChipRow,
  EmptyState,
  Field,
  IconBtn,
  Input,
  InputPrefix,
  Kv,
  ListIcon,
  ListRow,
  LoadingState,
  Notice,
  Page,
  Row,
  Seg,
  SegBtn,
  SegContent,
  StateScreen,
  Textarea,
  TextBtn,
  Txt,
} from '../ui/kit';
import { divisionLabel, dateOnly, formatTime, number, shortDateTime } from '../ui/datetime';
import { Text } from '../ui/text';
import type { ScreenDef } from './types';

function apiErrorCode(error: unknown): string {
  return error instanceof ApiError ? error.code : '';
}

/** 409 `incoming_friend_request` traz o id do pedido oposto para aceitar direto. */
function incomingRequestId(error: unknown): string | null {
  if (!(error instanceof ApiError)) {
    return null;
  }
  const detail = (error.body as { detail?: unknown } | null)?.detail;
  if (!detail || typeof detail !== 'object') {
    return null;
  }
  const value = (detail as { request_id?: unknown }).request_id;
  return typeof value === 'string' ? value : null;
}

type FormatOption = SportFormat;

/**
 * Formatos do catálogo global — mesma fonte do passo 1 da busca. Nunca uma
 * lista fixa de esportes. Se o catálogo falhar, a tela oferece tentar de novo
 * em vez de inventar opções.
 */
function useFormatOptions() {
  const { catalog, loadCatalog } = useApp();
  const formats = useMemo<FormatOption[]>(
    () => catalog.flatMap((sport) => sport.formats),
    [catalog],
  );
  const [busy, setBusy] = useState(catalog.length === 0);
  const [failed, setFailed] = useState(false);
  const retry = useCallback(async () => {
    setBusy(true);
    setFailed(false);
    try {
      await loadCatalog();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [loadCatalog]);
  useEffect(() => {
    if (catalog.length > 0) {
      return;
    }
    let active = true;
    loadCatalog()
      .then(() => {
        if (active) {
          setBusy(false);
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) {
          setBusy(false);
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [catalog.length, loadCatalog]);
  return { formats, busy, failed, retry };
}

function FormatPicker({
  formats,
  busy,
  failed,
  retry,
  value,
  onChange,
}: {
  formats: FormatOption[];
  busy: boolean;
  failed: boolean;
  retry: () => void;
  value: string | null;
  onChange: (formatId: string) => void;
}) {
  if (busy) {
    return <LoadingState label="Carregando esportes." variant="generic" />;
  }
  if (failed || formats.length === 0) {
    return (
      <View style={{ gap: 8 }}>
        <Txt variant="tiny">
          {failed ? 'Não foi possível carregar os esportes.' : 'Nenhum esporte disponível.'}
        </Txt>
        <TextBtn onPress={retry}>Tentar novamente</TextBtn>
      </View>
    );
  }
  return (
    <ChipRow>
      {formats.map((format) => {
        const selected = format.id === value;
        return (
          <Chip
            key={format.id}
            on={selected}
            onPress={() => onChange(format.id)}
            accessibilityLabel={`${format.name}, ${selected ? 'selecionado' : 'não selecionado'}`}
          >
            {format.name}
          </Chip>
        );
      })}
    </ChipRow>
  );
}

let friendsTabCache = 'Amigos';

function Friends() {
  const nav = useNav();
  const { palette } = useTheme();
  const {
    session,
    friends,
    friendRequestsIncoming,
    friendRequestsOutgoing,
    blocks,
    socialFailures,
    loadSocial,
    unreadNotifications,
  } = useApp();
  const token = session?.accessToken ?? null;
  const { width: screenWidth } = useWindowDimensions();
  const heroHeight = 310;
  const [heroWidth, setHeroWidth] = useState(screenWidth + 40);
  const socialArt = useEditorialArt('socialAlt');
  const [tab, setTabState] = useState(friendsTabCache);
  const setTab = useCallback((next: string) => {
    friendsTabCache = next;
    setTabState(next);
  }, []);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<{ id: string; action: string } | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [friendChats, setFriendChats] = useState<FriendChatSummary[]>([]);
  const [chatsStatus, setChatsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const mutationLock = useRef(false);
  const pendingIds = useRef<Set<string>>(new Set());
  const [overlay, setOverlay] = useState(EMPTY_SOCIAL_OVERLAY);
  const mounted = useRef(true);

  const friendsList = useMemo(() => visibleFriends(friends, overlay), [friends, overlay]);
  const incoming = useMemo(
    () => visibleIncoming(friendRequestsIncoming, overlay),
    [friendRequestsIncoming, overlay],
  );
  const outgoing = useMemo(
    () => visibleOutgoing(friendRequestsOutgoing, overlay),
    [friendRequestsOutgoing, overlay],
  );

  // Remove do overlay o que o GET já refletiu; mantém o que ainda está stale.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOverlay((current) =>
      reconcileOverlay(current, {
        friends,
        incoming: friendRequestsIncoming,
        outgoing: friendRequestsOutgoing,
      }),
    );
  }, [friends, friendRequestsIncoming, friendRequestsOutgoing]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const loadChats = useCallback(async () => {
    if (!token) {
      if (mounted.current) {
        setFriendChats([]);
        setChatsStatus('ready');
      }
      return;
    }
    try {
      const response = await api.friendChats.list(token);
      if (mounted.current) {
        setFriendChats(response.chats);
        setChatsStatus('ready');
      }
    } catch {
      if (mounted.current) {
        setChatsStatus('error');
      }
    }
  }, [token]);

  useEffect(() => {
    // Fora do corpo do efeito: a leitura assíncrona não dispara render em
    // cascata e continua cancelável ao desmontar.
    const timer = setTimeout(() => void loadChats(), 0);
    return () => clearTimeout(timer);
  }, [loadChats]);

  const refresh = useCallback(async () => {
    try {
      await loadSocial();
    } catch {
      // `loadSocial` registra as seções que falharam em `socialFailures`.
    }
  }, [loadSocial]);

  useEffect(() => {
    let active = true;
    loadSocial()
      .catch(() => undefined)
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [loadSocial]);

  useScreenFocus('friends', () => {
    void refresh();
    void loadChats();
  });

  // Enquanto a aba de amigos estiver no topo, um refresh leve mantém a presença
  // (online/offline) e as conversas próximas do servidor. O foco imediato é do
  // useScreenFocus.
  useEffect(() => {
    const poll = createFocusPoll({
      refresh: () => Promise.all([refresh(), loadChats()]),
      immediate: false,
    });
    if (nav.id === 'friends') {
      poll.focus();
    }
    return () => poll.blur();
  }, [nav.id, refresh, loadChats]);

  const friendsFailed = socialFailures.includes('friends');
  const friendsFatal = !loading && friendsFailed && friendsList.length === 0;
  const partialFailure = !loading && !friendsFatal && socialFailures.length > 0;

  const retry = () => {
    setLoading(true);
    Promise.all([refresh(), loadChats()]).finally(() => {
      if (mounted.current) {
        setLoading(false);
      }
    });
  };

  const clearRowError = (id: string) => {
    setRowErrors((current) => {
      if (!(id in current)) {
        return current;
      }
      const next = { ...current };
      delete next[id];
      return next;
    });
  };

  /**
   * Mutação serializada: o lock global evita dois pedidos concorrentes e
   * `busy.id` desabilita só a linha afetada. Toda ação recarrega as listas do
   * servidor, inclusive depois de falhar com código que muda o estado.
   */
  const mutate = async (
    id: string,
    action: string,
    run: (value: string) => Promise<unknown>,
    successMessage: string,
    optimistic?: () => void,
  ) => {
    if (!token || mutationLock.current || pendingIds.current.has(id)) {
      return;
    }
    mutationLock.current = true;
    pendingIds.current.add(id);
    setBusy({ id, action });
    clearRowError(id);
    try {
      await run(token);
      // Antes do GET: a lista/contador refletem a ação imediatamente.
      optimistic?.();
      if (mounted.current) {
        nav.toast(successMessage);
      }
      await refresh();
    } catch (error) {
      if (!mounted.current) {
        return;
      }
      const code = apiErrorCode(error);
      // Corrida: o servidor já concluiu a ação; reconciliar sem erro enganoso.
      if (
        code === 'friendship_not_found' ||
        code === 'user_not_found' ||
        code === 'already_friends'
      ) {
        optimistic?.();
        void refresh();
      } else {
        setRowErrors((current) => ({ ...current, [id]: friendErrorCopy(code) }));
      }
    } finally {
      mutationLock.current = false;
      pendingIds.current.delete(id);
      if (mounted.current) {
        setBusy(null);
      }
    }
  };

  const acceptRequest = (request: FriendRequest) =>
    void mutate(
      request.id,
      'accept',
      (value) => api.social.acceptFriend(value, request.id),
      'Pedido aceito. Agora vocês são amigos.',
      () => setOverlay((current) => acceptRequestOverlay(current, request)),
    );

  const declineRequest = (request: FriendRequest) =>
    void mutate(
      request.id,
      'decline',
      (value) => api.social.declineFriendRequest(value, request.id),
      'Pedido recusado.',
      () => setOverlay((current) => handleIncomingOverlay(current, request.id)),
    );

  const cancelRequest = (request: FriendRequest) =>
    void mutate(
      request.id,
      'cancel',
      (value) => api.social.cancelFriendRequest(value, request.id),
      'Pedido cancelado.',
      () => setOverlay((current) => handleOutgoingOverlay(current, request.id)),
    );

  const removeFriend = (friendId: string) =>
    void mutate(
      friendId,
      'remove',
      (value) => api.social.removeFriend(value, friendId),
      'Amizade removida.',
      () => setOverlay((current) => removeFriendOverlay(current, friendId)),
    );

  const unblock = (userId: string) =>
    void mutate(
      userId,
      'unblock',
      (value) => api.social.unblockUser(value, userId),
      'Jogador desbloqueado.',
    );

  const blockedIds = useMemo(() => new Set(blocks.map((person) => person.user_id)), [blocks]);
  const conversations = useMemo(
    () => friendChats.filter((chat) => !blockedIds.has(chat.friend_id)),
    [blockedIds, friendChats],
  );
  const tabs = ['Conversas', 'Amigos', 'Solicitações', 'Bloqueados'];
  const countFor = (item: string) => {
    if (item === 'Conversas') {
      return conversations.length;
    }
    if (item === 'Amigos') {
      return friendsList.length;
    }
    if (item === 'Solicitações') {
      return incoming.length;
    }
    return blocks.length;
  };

  const isBusy = (id: string, action: string) => busy?.id === id && busy.action === action;
  const orderedFriends = [...friendsList].sort((left, right) => {
    const presence = Number(friendIsOnline(right.online)) - Number(friendIsOnline(left.online));
    if (presence !== 0) {
      return presence;
    }
    return playerHandle(left.display_name, left.tag).localeCompare(
      playerHandle(right.display_name, right.tag),
      'pt-BR',
    );
  });
  const onlineFriends = orderedFriends.filter((friend) => friendIsOnline(friend.online));
  const offlineFriends = orderedFriends.filter((friend) => !friendIsOnline(friend.online));
  const renderFriendRow = (
    friend: (typeof friends)[number],
    index: number,
    all: (typeof friends)[number][],
  ) => (
    <ListRow
      key={friend.user_id}
      last={index === all.length - 1}
      onPress={() =>
        nav.go('profile-other', {
          userId: friend.user_id,
          name: friend.display_name ?? 'Jogador',
          tag: friend.tag,
        })
      }
    >
      <View>
        <PlayerAvatar
          size={34}
          identity={identityFromSeed(friend.user_id)}
          avatarUrl={friend.avatar_url}
        />
        {friendIsOnline(friend.online) ? (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              right: -1,
              bottom: -1,
              width: 10,
              height: 10,
              borderRadius: 5,
              backgroundColor: palette.green,
              borderWidth: 2,
              borderColor: palette.surface,
            }}
          />
        ) : null}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
          {playerHandle(friend.display_name, friend.tag)}
        </Text>
        <Text style={{ fontSize: 13, color: palette.muted }}>
          {friendIsOnline(friend.online) ? 'Online agora' : 'Offline'}
        </Text>
        {rowErrors[friend.user_id] ? (
          <Txt variant="tiny" color="red">
            {rowErrors[friend.user_id]}
          </Txt>
        ) : null}
      </View>
      <Btn
        tone="ghost"
        small
        block={false}
        disabled={isBusy(friend.user_id, 'remove')}
        onPress={() => removeFriend(friend.user_id)}
      >
        {isBusy(friend.user_id, 'remove') ? 'Removendo.' : 'Remover'}
      </Btn>
    </ListRow>
  );
  const heroScale = Math.max(heroWidth / 512, heroHeight / 382);
  const artWidth = 512 * heroScale;
  const artHeight = 382 * heroScale;

  const headerActions = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <TutorialAnchor id="social-add">
        <Pressable
          onPress={() => nav.go('add-friend')}
          accessibilityRole="button"
          style={({ pressed }) => ({
            paddingHorizontal: 14,
            paddingVertical: 8,
            borderRadius: 999,
            backgroundColor: palette.lime,
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <Text
            style={{ fontSize: 12, lineHeight: 15, fontWeight: '800', color: palette.brandInk }}
          >
            + Adicionar amigo
          </Text>
        </Pressable>
      </TutorialAnchor>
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

  return (
    <Page brandHeader rightNode={headerActions}>
      <View style={{ marginTop: -4 }}>
        <View
          onLayout={(event) => {
            const next = Math.round(event.nativeEvent.layout.width);
            if (next > 0 && next !== heroWidth) {
              setHeroWidth(next);
            }
          }}
          style={{ marginHorizontal: -20, height: heroHeight, overflow: 'hidden' }}
        >
          <Image
            source={socialArt}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
            style={{
              position: 'absolute',
              left: heroWidth / 2 - 0.505 * artWidth,
              top: (heroHeight - artHeight) / 2,
              width: artWidth,
              height: artHeight,
            }}
          />
        </View>
        <View style={{ marginTop: 8, gap: 6 }}>
          <Kicker>
            {`${friendsList.length} ${friendsList.length === 1 ? 'amigo' : 'amigos'} · comunidade`}
          </Kicker>
          <Text
            maxFontSizeMultiplier={1.1}
            style={{
              fontFamily: displayFamily,
              fontSize: 64,
              lineHeight: 58,
              letterSpacing: -1.2,
              textTransform: 'uppercase',
              color: palette.ink,
              includeFontPadding: false,
            }}
          >
            SOCIAL
          </Text>
          <Text style={{ maxWidth: 300, fontSize: 13, lineHeight: 18, color: palette.muted }}>
            Gerencie amigos e solicitações, acesse seu clã e acompanhe o ranking da comunidade.
          </Text>
        </View>
      </View>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderTopWidth: 1,
          borderBottomWidth: 1,
          borderColor: palette.line,
          paddingVertical: 10,
        }}
      >
        {[
          { label: 'Meu Clã', go: 'clan' },
          { label: 'Descobrir clãs', go: 'clan-discovery' },
          { label: 'Ranking', go: 'ranking' },
        ].map((item) => (
          <Pressable
            key={item.label}
            onPress={() => nav.go(item.go)}
            accessibilityRole="button"
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 3,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: item.label === 'Meu Clã' ? '700' : '600',
                color: item.label === 'Meu Clã' ? palette.ink : palette.muted,
              }}
            >
              {item.label}
            </Text>
            <Text style={{ fontSize: 12, color: palette.muted }}>→</Text>
          </Pressable>
        ))}
      </View>

      <TutorialAnchor id="social-lobbies">
        <LobbyEntryCard />
      </TutorialAnchor>

      {loading ? (
        <LoadingState label="Buscando seus amigos." variant="social" />
      ) : friendsFatal ? (
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar seus amigos"
          text="Verifique a conexão e tente novamente. Seus convites continuam salvos."
          actions={
            <Btn tone="primary" onPress={retry}>
              Tentar novamente
            </Btn>
          }
        />
      ) : (
        <>
          {partialFailure ? (
            <View style={{ gap: 6 }}>
              <Notice tone="orange" icon="alert">
                Alguns contatos não foram atualizados agora.
              </Notice>
              <TextBtn onPress={() => void refresh()}>Tentar novamente</TextBtn>
            </View>
          ) : null}
          <TutorialAnchor id="social-tabs">
            <Seg>
              {tabs.map((item) => (
                <SegBtn
                  key={item}
                  on={tab === item}
                  count={countFor(item)}
                  onPress={() => setTab(item)}
                >
                  {item}
                </SegBtn>
              ))}
            </Seg>
          </TutorialAnchor>
          <SegContent value={tab}>
            {tab === 'Conversas' ? (
              chatsStatus === 'loading' && conversations.length === 0 ? (
                <LoadingState label="Buscando suas conversas." variant="list" />
              ) : chatsStatus === 'error' && conversations.length === 0 ? (
                <StateScreen
                  icon="wifi-off"
                  title="Não foi possível carregar as conversas"
                  text="Verifique a conexão e tente novamente."
                  actions={
                    <Btn tone="primary" onPress={() => void loadChats()}>
                      Tentar novamente
                    </Btn>
                  }
                />
              ) : conversations.length === 0 ? (
                <EmptyState
                  title="Nenhuma conversa ainda"
                  text="Abra o perfil de um amigo e toque em Mensagem para começar."
                  actions={
                    <Btn tone="primary" go="add-friend">
                      Encontrar amigos
                    </Btn>
                  }
                />
              ) : (
                <View style={{ gap: 8 }}>
                  {chatsStatus === 'error' ? (
                    <View style={{ gap: 6 }}>
                      <Notice tone="orange" icon="alert">
                        Algumas conversas não foram atualizadas agora.
                      </Notice>
                      <TextBtn onPress={() => void loadChats()}>Tentar novamente</TextBtn>
                    </View>
                  ) : null}
                  <CardList>
                    {conversations.map((chat, index) => (
                      <ListRow
                        key={chat.chat_id}
                        last={index === conversations.length - 1}
                        onPress={() =>
                          nav.go('friend-chat', {
                            friendId: chat.friend_id,
                            chatId: chat.chat_id,
                            name: chat.friend_name ?? 'Jogador',
                            tag: chat.friend_tag,
                          })
                        }
                      >
                        <IdentityBadge
                          size={34}
                          identity={identityFromSeed(chat.friend_id)}
                          palette={palette}
                        />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text
                            numberOfLines={1}
                            style={{
                              fontSize: 14,
                              lineHeight: 19,
                              fontWeight: '800',
                              color: palette.ink,
                            }}
                          >
                            {playerHandle(chat.friend_name, chat.friend_tag)}
                          </Text>
                          <Text
                            numberOfLines={1}
                            style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}
                          >
                            {friendChatPreview(chat.last_message, session?.userId)}
                          </Text>
                        </View>
                        <View style={{ alignItems: 'flex-end', gap: 4 }}>
                          {chat.unread_count > 0 ? (
                            <Badge tone="lime">
                              {chat.unread_count > 99 ? '99+' : String(chat.unread_count)}
                            </Badge>
                          ) : null}
                          {chat.last_message ? (
                            <Txt variant="tiny">{shortDateTime(chat.last_message.created_at)}</Txt>
                          ) : null}
                        </View>
                      </ListRow>
                    ))}
                  </CardList>
                </View>
              )
            ) : tab === 'Amigos' ? (
              friendsList.length ? (
                <View style={{ gap: 12 }}>
                  {onlineFriends.length ? (
                    <View style={{ gap: 6 }}>
                      <Text
                        style={{
                          fontSize: 11,
                          lineHeight: 15,
                          fontWeight: '800',
                          letterSpacing: 1.2,
                          color: palette.muted,
                        }}
                      >
                        ONLINE
                      </Text>
                      <CardList>{onlineFriends.map(renderFriendRow)}</CardList>
                    </View>
                  ) : null}
                  {offlineFriends.length ? (
                    <View style={{ gap: 6 }}>
                      <Text
                        style={{
                          fontSize: 11,
                          lineHeight: 15,
                          fontWeight: '800',
                          letterSpacing: 1.2,
                          color: palette.muted,
                        }}
                      >
                        OFFLINE
                      </Text>
                      <CardList>{offlineFriends.map(renderFriendRow)}</CardList>
                    </View>
                  ) : null}
                </View>
              ) : (
                <EmptyState
                  title="Nenhum amigo ainda"
                  text="Adicione amigos para convidar para lobbies."
                />
              )
            ) : tab === 'Solicitações' ? (
              <>
                <Txt variant="h3">Recebidos</Txt>
                {incoming.length ? (
                  <CardList>
                    {incoming.map((request, index) => (
                      <ListRow key={request.id} last={index === incoming.length - 1}>
                        <IdentityBadge
                          size={34}
                          identity={identityFromSeed(request.counterpart_id)}
                          palette={palette}
                        />
                        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                          <Text
                            numberOfLines={2}
                            style={{
                              fontSize: 14,
                              lineHeight: 19,
                              fontWeight: '800',
                              color: palette.ink,
                            }}
                          >
                            {playerHandle(request.counterpart_name, request.counterpart_tag)}
                          </Text>
                          <Txt variant="tiny">
                            {`Recebido em ${shortDateTime(request.created_at)}`}
                          </Txt>
                          {rowErrors[request.id] ? (
                            <Txt variant="tiny" color="red">
                              {rowErrors[request.id]}
                            </Txt>
                          ) : null}
                          <BtnRow>
                            <Btn
                              tone="primary"
                              small
                              disabled={!!busy && busy.id === request.id}
                              onPress={() => acceptRequest(request)}
                            >
                              {isBusy(request.id, 'accept') ? 'Aceitando.' : 'Aceitar'}
                            </Btn>
                            <Btn
                              tone="ghost"
                              small
                              disabled={!!busy && busy.id === request.id}
                              onPress={() => declineRequest(request)}
                            >
                              {isBusy(request.id, 'decline') ? 'Recusando.' : 'Recusar'}
                            </Btn>
                          </BtnRow>
                        </View>
                      </ListRow>
                    ))}
                  </CardList>
                ) : (
                  <Card>
                    <Txt variant="tiny">Nenhum pedido recebido.</Txt>
                  </Card>
                )}
                <Txt variant="h3">Enviados</Txt>
                {outgoing.length ? (
                  <CardList>
                    {outgoing.map((request, index) => (
                      <ListRow key={request.id} last={index === outgoing.length - 1}>
                        <IdentityBadge
                          size={34}
                          identity={identityFromSeed(request.counterpart_id)}
                          palette={palette}
                        />
                        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                          <Text
                            numberOfLines={2}
                            style={{
                              fontSize: 14,
                              lineHeight: 19,
                              fontWeight: '800',
                              color: palette.ink,
                            }}
                          >
                            {playerHandle(request.counterpart_name, request.counterpart_tag)}
                          </Text>
                          <Txt variant="tiny">
                            {`Enviado em ${shortDateTime(request.created_at)}`}
                          </Txt>
                          {rowErrors[request.id] ? (
                            <Txt variant="tiny" color="red">
                              {rowErrors[request.id]}
                            </Txt>
                          ) : null}
                          <Btn
                            tone="ghost"
                            small
                            block={false}
                            disabled={isBusy(request.id, 'cancel')}
                            onPress={() => cancelRequest(request)}
                          >
                            {isBusy(request.id, 'cancel') ? 'Cancelando.' : 'Cancelar'}
                          </Btn>
                        </View>
                      </ListRow>
                    ))}
                  </CardList>
                ) : (
                  <Card>
                    <Txt variant="tiny">Nenhum pedido enviado.</Txt>
                  </Card>
                )}
              </>
            ) : blocks.length ? (
              <CardList>
                {blocks.map((block, index) => (
                  <ListRow key={block.user_id} last={index === blocks.length - 1}>
                    <IdentityBadge
                      size={34}
                      identity={identityFromSeed(block.user_id)}
                      palette={palette}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                        {playerHandle(block.display_name, block.tag)}
                      </Text>
                      <Text style={{ fontSize: 13, color: palette.muted }}>Bloqueado</Text>
                      {rowErrors[block.user_id] ? (
                        <Txt variant="tiny" color="red">
                          {rowErrors[block.user_id]}
                        </Txt>
                      ) : null}
                    </View>
                    <Btn
                      tone="ghost"
                      small
                      block={false}
                      disabled={isBusy(block.user_id, 'unblock')}
                      onPress={() => unblock(block.user_id)}
                    >
                      {isBusy(block.user_id, 'unblock') ? 'Desbloqueando.' : 'Desbloquear'}
                    </Btn>
                  </ListRow>
                ))}
              </CardList>
            ) : (
              <EmptyState
                title="Nenhum jogador bloqueado"
                text="Ninguém está bloqueado na sua conta."
              />
            )}
          </SegContent>
        </>
      )}
      <Notice tone="blue" icon="shield">
        Convidar para lobby só é possível com amizade aceita e sem bloqueio.
      </Notice>
    </Page>
  );
}

function AddFriend() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, friendRequestsIncoming, loadSocial } = useApp();
  const token = session?.accessToken ?? null;
  // O perfil público pode abrir a busca já com o nome e a tag reais.
  const prefill = friendSearchPrefill(
    typeof nav.params.name === 'string' ? nav.params.name : '',
    typeof nav.params.tag === 'string' ? nav.params.tag : '',
  );
  const [name, setName] = useState(prefill.name);
  const [tag, setTag] = useState(prefill.tag);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [results, setResults] = useState<PlayerSearchResult[]>([]);
  const [searchedQuery, setSearchedQuery] = useState('');
  const [searchError, setSearchError] = useState('');
  const [notice, setNotice] = useState<{
    tone: 'blue' | 'green' | 'orange' | 'red';
    text: string;
  } | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<{ userId: string; action: string } | null>(null);
  const [requestIds, setRequestIds] = useState<Record<string, string>>({});
  const requestSeq = useRef(0);
  const searchLock = useRef(false);
  const mutationLock = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reloadSocial = () => {
    loadSocial().catch(() => undefined);
  };

  const nameOf = (item: PlayerSearchResult) => item.display_name?.trim() || 'esse jogador';

  const setRelation = (userId: string, relation: PlayerRelation) => {
    setResults((current) =>
      current.map((item) => (item.user_id === userId ? { ...item, relation } : item)),
    );
  };

  const clearRowError = (userId: string) => {
    setRowErrors((current) => {
      if (!(userId in current)) {
        return current;
      }
      const next = { ...current };
      delete next[userId];
      return next;
    });
  };

  const runSearch = async () => {
    if (!token) {
      nav.toast('Entre na sua conta para buscar jogadores.');
      return;
    }
    const query = composePlayerQuery(name, tag);
    if (query.length < 3) {
      nav.toast('Digite pelo menos 3 caracteres, como nome ou tag.');
      return;
    }
    if (searchLock.current) {
      return;
    }
    searchLock.current = true;
    const seq = ++requestSeq.current;
    setStatus('loading');
    setSearchError('');
    setNotice(null);
    setRowErrors({});
    try {
      const response = await api.users.search(token, query);
      if (seq !== requestSeq.current || !mounted.current) {
        return;
      }
      setResults(response.results);
      setSearchedQuery(query);
      setStatus('ready');
    } catch (error) {
      if (seq !== requestSeq.current || !mounted.current) {
        return;
      }
      const code = apiErrorCode(error);
      setStatus('error');
      setSearchError(
        code === 'rate_limited' || code === 'network_unavailable' || code === 'request_timeout'
          ? friendErrorCopy(code)
          : 'Não foi possível buscar jogadores agora. Tente de novo.',
      );
    } finally {
      searchLock.current = false;
    }
  };

  /**
   * Id do pedido recebido desta pessoa. O contexto normalmente já tem, mas a
   * busca pode ser a primeira tela depois de um pedido novo: nesse caso relê a
   * lista antes de aceitar/recusar, sem inventar id.
   */
  const resolveIncomingId = async (userId: string): Promise<string | null> => {
    const known =
      requestIds[userId] ??
      friendRequestsIncoming.find((request) => request.counterpart_id === userId)?.id;
    if (known || !token) {
      return known ?? null;
    }
    try {
      const response = await api.social.friendRequests(token, 'incoming');
      return response.requests.find((request) => request.counterpart_id === userId)?.id ?? null;
    } catch {
      return null;
    }
  };

  const runRowAction = async (
    userId: string,
    action: string,
    run: (value: string) => Promise<void>,
  ) => {
    if (!token || mutationLock.current) {
      return;
    }
    mutationLock.current = true;
    setBusy({ userId, action });
    clearRowError(userId);
    try {
      await run(token);
    } catch (error) {
      if (!mounted.current) {
        return;
      }
      const code = apiErrorCode(error);
      setRowErrors((current) => ({ ...current, [userId]: friendErrorCopy(code) }));
      if (code === 'friendship_not_found' || code === 'user_not_found') {
        reloadSocial();
      }
    } finally {
      mutationLock.current = false;
      if (mounted.current) {
        setBusy(null);
      }
    }
  };

  const addFriend = (item: PlayerSearchResult) => {
    if (friendActionFor(item.relation) !== 'add') {
      return;
    }
    void runRowAction(item.user_id, 'add', async (value) => {
      try {
        await api.social.requestFriend(value, item.user_id);
        if (!mounted.current) {
          return;
        }
        setRelation(item.user_id, 'outgoing_request');
        setNotice({ tone: 'green', text: `Pedido enviado para ${nameOf(item)}.` });
        reloadSocial();
      } catch (error) {
        const code = apiErrorCode(error);
        if (code === 'incoming_friend_request') {
          const requestId = incomingRequestId(error);
          if (!mounted.current) {
            return;
          }
          if (requestId) {
            setRequestIds((current) => ({ ...current, [item.user_id]: requestId }));
          }
          setRelation(item.user_id, 'incoming_request');
          setNotice({
            tone: 'orange',
            text: `${nameOf(item)} já enviou um pedido para você. Aceite abaixo.`,
          });
          reloadSocial();
          return;
        }
        if (!mounted.current) {
          return;
        }
        if (code === 'already_friends') {
          setRelation(item.user_id, 'friend');
        } else if (code === 'friend_request_exists') {
          setRelation(item.user_id, 'outgoing_request');
        }
        reloadSocial();
        throw error;
      }
    });
  };

  const acceptExisting = (item: PlayerSearchResult) => {
    void runRowAction(item.user_id, 'accept', async (value) => {
      const requestId = await resolveIncomingId(item.user_id);
      if (!requestId) {
        if (mounted.current) {
          setRowErrors((current) => ({
            ...current,
            [item.user_id]: friendErrorCopy('friendship_not_found'),
          }));
        }
        reloadSocial();
        return;
      }
      try {
        await api.social.acceptFriend(value, requestId);
        if (!mounted.current) {
          return;
        }
        setRelation(item.user_id, 'friend');
        setNotice({ tone: 'green', text: 'Pedido aceito. Agora vocês são amigos.' });
        reloadSocial();
      } catch (error) {
        if (apiErrorCode(error) === 'friendship_not_found') {
          if (mounted.current) {
            setRelation(item.user_id, 'none');
          }
          reloadSocial();
        }
        throw error;
      }
    });
  };

  const declineExisting = (item: PlayerSearchResult) => {
    void runRowAction(item.user_id, 'decline', async (value) => {
      const requestId = await resolveIncomingId(item.user_id);
      if (!requestId) {
        if (mounted.current) {
          setRowErrors((current) => ({
            ...current,
            [item.user_id]: friendErrorCopy('friendship_not_found'),
          }));
        }
        reloadSocial();
        return;
      }
      await api.social.declineFriendRequest(value, requestId);
      if (!mounted.current) {
        return;
      }
      setRelation(item.user_id, 'none');
      setNotice({ tone: 'blue', text: 'Pedido recusado.' });
      reloadSocial();
    });
  };

  const isBusy = (userId: string, action: string) =>
    busy?.userId === userId && busy.action === action;

  return (
    <Page brandHeader title="Adicionar amigo">
      <Txt variant="lead">
        Procure pelo nome de exibição, pela tag, ou pelos dois. O telefone nunca é usado como busca.
      </Txt>
      <Row top gap={10}>
        <View style={{ flex: 1.4, minWidth: 0 }}>
          <Field label="Nome">
            <Input
              value={name}
              onChangeText={setName}
              placeholder="NOME"
              maxLength={60}
              autoCapitalize="characters"
              autoCorrect={false}
              returnKeyType="search"
              onSubmitEditing={() => void runSearch()}
            />
          </Field>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Field label="Tag">
            <InputPrefix
              input={
                <Input
                  value={tag}
                  onChangeText={(value) =>
                    setTag(
                      value
                        .replace(/[^A-Za-z0-9]/g, '')
                        .slice(0, 12)
                        .toUpperCase(),
                    )
                  }
                  maxLength={12}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  placeholder="TAG"
                  returnKeyType="search"
                  onSubmitEditing={() => void runSearch()}
                  style={{ borderWidth: 0, borderRadius: 0, minHeight: 50 }}
                />
              }
            >
              #
            </InputPrefix>
          </Field>
        </View>
      </Row>
      <Btn
        tone="primary"
        icon="search"
        onPress={() => void runSearch()}
        disabled={status === 'loading'}
      >
        Buscar
      </Btn>
      {notice ? (
        <Notice
          tone={notice.tone}
          icon={
            notice.tone === 'green'
              ? 'check'
              : notice.tone === 'red' || notice.tone === 'orange'
                ? 'alert'
                : 'info'
          }
        >
          {notice.text}
        </Notice>
      ) : null}
      {status === 'idle' ? (
        <Card tone="flat">
          <Txt variant="tiny">Digite o nome, a tag, ou os dois para buscar jogadores.</Txt>
        </Card>
      ) : null}
      {status === 'loading' ? <LoadingState label="Buscando jogadores." variant="list" /> : null}
      {status === 'error' ? (
        <View style={{ gap: 8 }}>
          <Notice tone="orange" icon="alert">
            {searchError}
          </Notice>
          <Btn tone="primary" onPress={() => void runSearch()}>
            Tentar novamente
          </Btn>
        </View>
      ) : null}
      {status === 'ready' && results.length === 0 ? (
        <EmptyState
          title="Nenhum jogador encontrado"
          text={`Não encontramos ninguém para "${searchedQuery}". Confira o nome e a tag.`}
        />
      ) : null}
      {status === 'ready' && results.length > 0 ? (
        <CardList>
          {results.map((item, index) => {
            const action = friendActionFor(item.relation);
            const rowBusy = busy?.userId === item.user_id;
            return (
              <ListRow key={item.user_id} last={index === results.length - 1}>
                <IdentityBadge
                  size={34}
                  identity={identityFromSeed(item.user_id)}
                  palette={palette}
                />
                <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                  <Text
                    numberOfLines={2}
                    style={{ fontSize: 14, lineHeight: 19, fontWeight: '800', color: palette.ink }}
                  >
                    {playerHandle(item.display_name, item.tag)}
                  </Text>
                  {rowErrors[item.user_id] ? (
                    <Txt variant="tiny" color="red">
                      {rowErrors[item.user_id]}
                    </Txt>
                  ) : null}
                  {action === 'accept' ? (
                    <BtnRow>
                      <Btn
                        tone="primary"
                        small
                        disabled={!!rowBusy}
                        onPress={() => acceptExisting(item)}
                      >
                        {isBusy(item.user_id, 'accept') ? 'Aceitando.' : 'Aceitar'}
                      </Btn>
                      <Btn
                        tone="ghost"
                        small
                        disabled={!!rowBusy}
                        onPress={() => declineExisting(item)}
                      >
                        {isBusy(item.user_id, 'decline') ? 'Recusando.' : 'Recusar'}
                      </Btn>
                    </BtnRow>
                  ) : null}
                </View>
                {action === 'accept' ? null : (
                  <Btn
                    tone={action === 'add' ? 'primary' : 'ghost'}
                    small
                    block={false}
                    disabled={action !== 'add' || rowBusy}
                    onPress={() => addFriend(item)}
                  >
                    {action === 'add'
                      ? isBusy(item.user_id, 'add')
                        ? 'Enviando.'
                        : 'Adicionar'
                      : action === 'sent'
                        ? 'Enviado'
                        : 'Amigo'}
                  </Btn>
                )}
              </ListRow>
            );
          })}
        </CardList>
      ) : null}
    </Page>
  );
}

function ClanProfile() {
  const nav = useNav();
  const { palette, dark } = useTheme();
  const { clan, clanMembers, clanMessages, loadClan, session, visualCatalog } = useApp();
  const token = session?.accessToken ?? null;
  const clanId = clan?.id ?? null;
  const canManageRequests = isAdminRole(clan?.my_role);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [requestsInfo, setRequestsInfo] = useState<{
    clanId: string;
    count: number | null;
    failed: boolean;
  } | null>(null);
  const [requestsTick, setRequestsTick] = useState(0);

  useEffect(() => {
    if (!token || !clanId || !canManageRequests) {
      return;
    }
    let active = true;
    api.clans
      .requests(token, clanId, 'pending')
      .then((response) => {
        if (active) {
          setRequestsInfo({ clanId, count: response.requests.length, failed: false });
        }
      })
      .catch(() => {
        if (active) {
          setRequestsInfo({ clanId, count: null, failed: true });
        }
      });
    return () => {
      active = false;
    };
  }, [token, clanId, canManageRequests, requestsTick]);

  useScreenFocus('clan', () => {
    setRequestsTick((value) => value + 1);
  });

  useEffect(() => {
    let active = true;
    loadClan()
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
  }, [loadClan, retryTick]);
  if (loading && !clan) {
    return (
      <Page brandHeader title="Clã">
        <LoadingState label="Buscando seu clã." variant="clan" />
      </Page>
    );
  }
  if (failed && !clan) {
    return (
      <Page brandHeader title="Clã">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar seu clã"
          text="Verifique a conexão e tente novamente."
          actions={
            <Btn
              tone="primary"
              onPress={() => {
                setLoading(true);
                setRetryTick((value) => value + 1);
              }}
            >
              Tentar novamente
            </Btn>
          }
        />
      </Page>
    );
  }
  if (!clan) {
    return (
      <Page brandHeader title="Clã">
        <EmptyState
          title="Você ainda não tem clã"
          text="Entre em um clã aberto ou crie o seu para jogar com o grupo."
          actions={
            <>
              <Btn tone="primary" go="clan-discovery">
                Descobrir clãs
              </Btn>
              <Btn tone="ghost" go="clan-create">
                Criar clã
              </Btn>
            </>
          }
        />
      </Page>
    );
  }
  const lastMessage = clanMessages.length ? clanMessages[clanMessages.length - 1] : null;
  const roster = clanMembers.slice(0, 4);
  const requestsInfoForClan = requestsInfo?.clanId === clanId ? requestsInfo : null;
  const pendingRequests = requestsInfoForClan?.count ?? null;
  const requestsFailed = !!requestsInfoForClan?.failed;
  const requestSub = requestsFailed
    ? 'Não foi possível contar os pedidos agora'
    : pendingRequests === null
      ? 'Pedidos de entrada do clã'
      : pendingRequests === 0
        ? 'Nenhum pedido pendente'
        : `${pendingRequests} ${pendingRequests === 1 ? 'pedido pendente' : 'pedidos pendentes'}`;
  const rows = [
    ...(canManageRequests
      ? [
          {
            icon: 'user' as const,
            title: 'Pedidos de entrada',
            sub: requestSub,
            go: 'clan-requests',
          },
        ]
      : []),
    {
      icon: 'users' as const,
      title: 'Membros e cargos',
      sub: `${clanMembers.length} ${clanMembers.length === 1 ? 'membro' : 'membros'}`,
      go: 'clan-members',
    },
    {
      icon: 'gear' as const,
      title: 'Configurações do clã',
      sub: 'Editar nome, descrição e entrada',
      go: 'clan-settings',
    },
  ];
  return (
    <Page
      brandHeader
      rightNode={
        <Pressable
          onPress={() => nav.go('clan-settings')}
          accessibilityRole="button"
          accessibilityLabel="Configurações do clã"
          style={({ pressed }) => ({
            width: 38,
            height: 38,
            borderRadius: 19,
            backgroundColor: palette.surface2,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Icon name="gear" size={18} color={palette.ink} />
        </Pressable>
      }
    >
      {failed ? (
        <View style={{ gap: 6 }}>
          <Notice tone="orange" icon="alert">
            Não foi possível atualizar o clã. Os dados abaixo podem estar desatualizados.
          </Notice>
          <TextBtn onPress={() => setRetryTick((value) => value + 1)}>Tentar novamente</TextBtn>
        </View>
      ) : null}

      <View
        style={{
          backgroundColor: palette.surface2,
          borderRadius: 24,
          padding: 20,
          gap: 18,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 16,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Kicker>{`Clã · ${joinPolicyLabel(clan.join_policy)}`}</Kicker>
            <Text
              maxFontSizeMultiplier={1.15}
              style={{
                fontFamily: displayFamily,
                fontSize: 42,
                lineHeight: 38,
                letterSpacing: -0.8,
                textTransform: 'uppercase',
                color: palette.ink,
                marginTop: 4,
                includeFontPadding: false,
              }}
            >
              {clan.name}
            </Text>
            <Text
              style={{
                fontSize: 14,
                lineHeight: 20,
                fontWeight: '600',
                color: palette.muted,
                marginTop: 2,
              }}
            >
              {`${displayClanTag(clan.tag)} · ${clan.members} de ${clan.max_members} membros`}
            </Text>
          </View>
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 18,
              backgroundColor: palette.ink,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="clan" size={32} color={dark ? palette.bg : palette.onInk} />
          </View>
        </View>

        {clan.description ? (
          <Text style={{ fontSize: 13.5, lineHeight: 19, color: palette.muted }}>
            {clan.description}
          </Text>
        ) : null}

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
              {number(clan.trophies)}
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
                Troféus
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}>
                na temporada
              </Text>
            </View>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text
              style={{
                fontSize: 12.5,
                lineHeight: 17,
                fontWeight: '800',
                color: palette.ink,
                fontVariant: ['tabular-nums'],
              }}
            >
              {`${clan.members}/${clan.max_members} membros`}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}>
              {`Entrada ${joinPolicyLabel(clan.join_policy).toLowerCase()}`}
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Icon name="shield" size={14} color={palette.ink} />
            <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '600', color: palette.ink }}>
              {displayClanTag(clan.tag)}
            </Text>
          </View>
          <Text style={{ fontSize: 12, color: palette.muted }}>·</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Icon name="trophy" size={14} color={palette.ink} />
            <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '600', color: palette.ink }}>
              {`${number(clan.trophies)} troféus`}
            </Text>
          </View>
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            paddingTop: 2,
          }}
        >
          <Btn small block={false} tone="primary" go="clan-invite">
            Convidar para o clã
          </Btn>
          <Pressable
            onPress={() => nav.go('clan-chat')}
            accessibilityRole="button"
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Text style={{ fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: palette.ink }}>
              Abrir chat →
            </Text>
          </Pressable>
        </View>
      </View>

      <CardList>
        {rows.map((item, index, all) => (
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

      <View style={{ gap: 12 }}>
        <SectionTitle right={<Muted>{`${clanMembers.length} membros`}</Muted>}>
          Vestiário
        </SectionTitle>

        <Pressable
          onPress={() => nav.go('clan-chat')}
          accessibilityRole="button"
          style={({ pressed }) => ({
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderColor: palette.line,
            paddingVertical: 12,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              style={{
                fontSize: 11,
                lineHeight: 15,
                fontWeight: '800',
                letterSpacing: 1.2,
                textTransform: 'uppercase',
                color: palette.muted,
              }}
            >
              Última mensagem
            </Text>
            <Text
              numberOfLines={1}
              style={{
                fontSize: 14.5,
                lineHeight: 20,
                fontWeight: '500',
                color: palette.ink,
                marginTop: 2,
              }}
            >
              {lastMessage
                ? `${lastMessage.display_name ?? 'Membro'}: "${emotePlainText(lastMessage.body, visualCatalog)}"`
                : 'Nenhuma mensagem ainda.'}
            </Text>
          </View>
          <Icon name="next" size={18} color={palette.muted} />
        </Pressable>

        <View style={{ borderBottomWidth: 1, borderBottomColor: palette.line }}>
          {roster.length ? (
            roster.map((member) => (
              <Pressable
                key={member.user_id}
                onPress={() =>
                  nav.go('profile-other', {
                    userId: member.user_id,
                    name: memberDisplayName(member),
                  })
                }
                accessibilityRole="button"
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
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 14.5,
                      lineHeight: 20,
                      fontWeight: '800',
                      color: palette.ink,
                    }}
                  >
                    {memberDisplayName(member)}
                  </Text>
                  <Text style={{ fontSize: 12.5, lineHeight: 17, color: palette.muted }}>
                    {`${myRoleLabel(member.role)} · desde ${dateOnly(member.joined_at)}`}
                  </Text>
                </View>
                <Text
                  style={{ fontSize: 12, lineHeight: 16, fontWeight: '600', color: palette.muted }}
                >
                  {member.role === 'owner' ? 'Capitão' : 'Membro'}
                </Text>
              </Pressable>
            ))
          ) : (
            <Text
              style={{ paddingVertical: 12, fontSize: 13, lineHeight: 18, color: palette.muted }}
            >
              Nenhum membro carregado.
            </Text>
          )}
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            paddingTop: 2,
          }}
        >
          <Pressable
            onPress={() => nav.go('clan-members')}
            accessibilityRole="button"
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Text style={{ fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: palette.ink }}>
              {`Ver todos os ${clan.members} membros →`}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => nav.go('clan-settings')}
            accessibilityRole="button"
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Text
              style={{ fontSize: 12.5, lineHeight: 17, fontWeight: '500', color: palette.muted }}
            >
              Sair do clã
            </Text>
          </Pressable>
        </View>
      </View>
    </Page>
  );
}

type ClanOpenFilter = 'all' | 'open' | 'closed';

function ClanDiscovery() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, clan: myClan, loadClan } = useApp();
  const token = session?.accessToken ?? null;
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [openFilter, setOpenFilter] = useState<ClanOpenFilter>('all');
  const [withSlots, setWithSlots] = useState(false);
  const [result, setResult] = useState<{
    key: string;
    status: 'ready' | 'error';
    clans: Clan[];
  } | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [myRequests, setMyRequests] = useState<{
    status: 'ready' | 'error';
    requests: MyClanRequest[];
  } | null>(null);
  const [requestsTick, setRequestsTick] = useState(0);
  const [cancelBusyId, setCancelBusyId] = useState<string | null>(null);
  const [requestError, setRequestError] = useState('');
  const requestSeq = useRef(0);
  const requestsSeq = useRef(0);
  const joinLock = useRef<string | null>(null);
  const cancelLock = useRef<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setAppliedQuery(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const requestKey = `${appliedQuery}|${openFilter}|${withSlots ? 'slots' : 'any'}|${retryTick}`;
  const status = result?.key === requestKey ? result.status : 'loading';
  const clans = result?.key === requestKey && result.status === 'ready' ? result.clans : [];

  useEffect(() => {
    if (!token) {
      return;
    }
    const run = ++requestSeq.current;
    api.clans
      .list(token, {
        q: appliedQuery || undefined,
        open: openFilter === 'all' ? undefined : openFilter === 'open',
        has_slots: withSlots || undefined,
      })
      .then((response) => {
        if (run !== requestSeq.current) {
          return;
        }
        setResult({ key: requestKey, status: 'ready', clans: response.clans });
      })
      .catch(() => {
        if (run !== requestSeq.current) {
          return;
        }
        setResult({ key: requestKey, status: 'error', clans: [] });
      });
  }, [token, appliedQuery, openFilter, withSlots, requestKey]);

  useEffect(() => {
    if (!token) {
      return;
    }
    const run = ++requestsSeq.current;
    api.clans
      .myRequests(token, 'pending')
      .then((response) => {
        if (run !== requestsSeq.current) {
          return;
        }
        setMyRequests({ status: 'ready', requests: response.requests });
      })
      .catch(() => {
        if (run !== requestsSeq.current) {
          return;
        }
        setMyRequests({ status: 'error', requests: [] });
      });
  }, [token, requestsTick]);

  useScreenFocus('clan-discovery', () => {
    setRetryTick((value) => value + 1);
    setRequestsTick((value) => value + 1);
  });

  const joinNow = useCallback(
    async (target: Clan) => {
      if (!token || joinLock.current) {
        return;
      }
      joinLock.current = target.id;
      setBusyId(target.id);
      setJoinError(null);
      try {
        const result = await api.clans.join(token, target.id);
        if (result.status === 'pending') {
          if (mounted.current) {
            setJoinError('Este clã passou a exigir aprovação. Abra o clã para enviar o pedido.');
            setRequestsTick((value) => value + 1);
            setRetryTick((value) => value + 1);
          }
          return;
        }
        try {
          await loadClan();
        } catch {
          if (mounted.current) {
            nav.toast('Você entrou no clã. Não foi possível atualizar os dados agora.');
          }
        }
        if (mounted.current) {
          nav.replace('clan');
        }
      } catch (error) {
        if (!mounted.current) {
          return;
        }
        setJoinError(clanRequestErrorCopy(apiErrorCode(error)));
        if (apiErrorCode(error) === 'already_member') {
          loadClan().catch(() => {
            // O clã já existe no contexto; abrir a tela refaz a leitura.
          });
        }
      } finally {
        joinLock.current = null;
        if (mounted.current) {
          setBusyId(null);
        }
      }
    },
    [token, loadClan, nav],
  );

  const cancelMyRequest = useCallback(
    async (request: MyClanRequest) => {
      if (!token || cancelLock.current) {
        return;
      }
      cancelLock.current = request.id;
      setCancelBusyId(request.id);
      setRequestError('');
      try {
        await api.clans.cancelRequest(token, request.clan_id, request.id);
        if (!mounted.current) {
          return;
        }
        nav.toast('Pedido cancelado.');
        setRequestsTick((value) => value + 1);
        setRetryTick((value) => value + 1);
      } catch (error) {
        if (!mounted.current) {
          return;
        }
        const code = apiErrorCode(error);
        setRequestError(clanRequestErrorCopy(code));
        if (code === 'not_found' || code === 'request_not_pending') {
          setRequestsTick((value) => value + 1);
          setRetryTick((value) => value + 1);
        }
      } finally {
        cancelLock.current = null;
        if (mounted.current) {
          setCancelBusyId(null);
        }
      }
    },
    [token, nav],
  );

  const searching = status === 'loading';
  const empty = status === 'ready' && clans.length === 0;
  const hasFilters = appliedQuery.length > 0 || openFilter !== 'all' || withSlots;
  const pendingRequests = myRequests?.status === 'ready' ? myRequests.requests : [];
  const requestsLoading = myRequests === null;
  const requestsError = myRequests?.status === 'error';
  const clearFilters = () => {
    setQuery('');
    setAppliedQuery('');
    setOpenFilter('all');
    setWithSlots(false);
  };

  if (!token) {
    return (
      <Page brandHeader title="Descobrir clãs">
        <StateScreen
          icon="lock"
          title="Entre na sua conta"
          text="A descoberta de clãs precisa de uma sessão ativa."
          actions={
            <Btn tone="primary" go="welcome">
              Entrar
            </Btn>
          }
        />
      </Page>
    );
  }

  return (
    <Page brandHeader title="Descobrir clãs">
      <Field label="Buscar clã">
        <Input
          value={query}
          onChangeText={setQuery}
          placeholder="Nome do clã ou #tag"
          maxLength={40}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          onSubmitEditing={() => setAppliedQuery(query.trim())}
        />
      </Field>
      {query.trim().length > 0 ? (
        <TextBtn
          muted
          onPress={() => {
            setQuery('');
            setAppliedQuery('');
          }}
        >
          Limpar busca
        </TextBtn>
      ) : null}
      <ChipRow>
        <Chip
          on={openFilter === 'open'}
          onPress={() => setOpenFilter((current) => (current === 'open' ? 'all' : 'open'))}
          accessibilityLabel="Filtrar clãs abertos"
        >
          Aberto
        </Chip>
        <Chip
          on={openFilter === 'closed'}
          onPress={() => setOpenFilter((current) => (current === 'closed' ? 'all' : 'closed'))}
          accessibilityLabel="Filtrar clãs fechados"
        >
          Fechado
        </Chip>
        <Chip
          on={withSlots}
          onPress={() => setWithSlots((current) => !current)}
          accessibilityLabel="Filtrar clãs com vaga"
        >
          Com vaga
        </Chip>
        <Chip disabled lock accessibilityLabel="Filtro por esporte indisponível">
          Esporte
        </Chip>
      </ChipRow>
      <Txt variant="tiny">Filtro por esporte ainda não disponível.</Txt>

      <View style={{ gap: 8 }}>
        <Txt variant="h3">Meus pedidos</Txt>
        {requestsLoading ? (
          <Txt variant="tiny">Carregando seus pedidos…</Txt>
        ) : requestsError ? (
          <View style={{ gap: 6 }}>
            <Txt variant="tiny">Não foi possível carregar seus pedidos.</Txt>
            <TextBtn onPress={() => setRequestsTick((value) => value + 1)}>
              Tentar novamente
            </TextBtn>
          </View>
        ) : pendingRequests.length === 0 ? (
          <Txt variant="tiny">Nenhum pedido pendente.</Txt>
        ) : (
          <CardList>
            {pendingRequests.map((request, index) => (
              <ListRow key={request.id} last={index === pendingRequests.length - 1}>
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                  <Text
                    numberOfLines={2}
                    style={{ fontSize: 14, lineHeight: 19, fontWeight: '800', color: palette.ink }}
                  >
                    {playerHandle(request.clan_name, request.clan_tag)}
                  </Text>
                  <Txt variant="tiny">{`Enviado em ${shortDateTime(request.created_at)}`}</Txt>
                </View>
                <Btn
                  tone="ghost"
                  small
                  block={false}
                  disabled={cancelBusyId === request.id}
                  onPress={() => void cancelMyRequest(request)}
                >
                  {cancelBusyId === request.id ? 'Cancelando.' : 'Cancelar'}
                </Btn>
              </ListRow>
            ))}
          </CardList>
        )}
        {requestError ? (
          <Txt variant="tiny" color="red">
            {requestError}
          </Txt>
        ) : null}
      </View>

      {joinError ? (
        <View style={{ gap: 6 }}>
          <Notice tone="orange" icon="alert">
            {joinError}
          </Notice>
          <TextBtn muted onPress={() => setJoinError(null)}>
            Dispensar
          </TextBtn>
        </View>
      ) : null}

      {searching && clans.length === 0 ? (
        <LoadingState label="Buscando clãs." variant="cards" />
      ) : null}
      {searching && clans.length > 0 ? <Txt variant="tiny">Buscando…</Txt> : null}

      {status === 'error' ? (
        <StateScreen
          icon="wifi-off"
          title="Não foi possível buscar clãs"
          text="Verifique a conexão e tente novamente."
          actions={
            <Btn tone="primary" onPress={() => setRetryTick((value) => value + 1)}>
              Tentar novamente
            </Btn>
          }
        />
      ) : null}

      {status !== 'error' && clans.length > 0
        ? // O callback só roda no toque; `joinNow` lê o lock em handler, nunca no render.
          // eslint-disable-next-line react-hooks/refs
          clans.map((clan) => {
            const isMine = myClan?.id === clan.id || clan.is_member || clan.my_role !== null;
            const full = clan.members >= clan.max_members;
            const policy = clan.join_policy;
            const busy = busyId === clan.id;
            const cardAction = clanCardAction({
              is_member: isMine,
              my_request: clan.my_request,
              join_policy: policy,
              full,
            });
            const actionTone: 'primary' | 'ghost' =
              cardAction === 'open' || cardAction === 'join' ? 'primary' : 'ghost';
            let action: (() => void) | null = null;
            if (cardAction === 'open') {
              action = () => nav.replace('clan');
            } else if (cardAction === 'join') {
              action = () => void joinNow(clan);
            } else if (cardAction === 'request' || cardAction === 'resend') {
              action = () => nav.go('clan-join', { clanId: clan.id });
            }
            return (
              <Card key={clan.id}>
                <Row between>
                  <Row style={{ flexShrink: 1, flexWrap: 'wrap', gap: 6 }}>
                    <Badge
                      tone={policy === 'open' ? 'lime' : policy === 'approval' ? 'blue' : 'default'}
                    >
                      {joinPolicyLabel(policy)}
                    </Badge>
                    {isMine ? <Badge tone="green">Seu clã</Badge> : null}
                    {clan.my_request?.status === 'pending' ? (
                      <Badge tone="blue">Pedido pendente</Badge>
                    ) : null}
                  </Row>
                  <Txt variant="tiny">
                    {clan.members}/{clan.max_members}
                  </Txt>
                </Row>
                <Txt variant="h2" numberOfLines={2} style={{ marginTop: 6, marginBottom: 2 }}>
                  {clan.name}
                </Txt>
                <Txt variant="tiny">{displayClanTag(clan.tag)}</Txt>
                <Row between style={{ marginTop: 12 }}>
                  <Txt variant="tiny" style={{ flexShrink: 1 }}>
                    {clanCardHint({
                      action: cardAction,
                      myRequestStatus: clan.my_request?.status,
                      vacancies: clan.max_members - clan.members,
                    })}
                  </Txt>
                  <Btn
                    tone={actionTone}
                    small
                    block={false}
                    disabled={action === null || busy}
                    onPress={action ?? undefined}
                  >
                    {clanCardActionLabel(cardAction, busy)}
                  </Btn>
                </Row>
              </Card>
            );
          })
        : null}

      {empty ? (
        <EmptyState
          title={hasFilters ? 'Nenhum clã com esses filtros' : 'Nenhum clã encontrado'}
          text={
            hasFilters
              ? 'Ajuste a busca ou limpe os filtros para ver todos os clãs.'
              : 'Ainda não há clãs visíveis. Você pode criar o seu.'
          }
          actions={
            <>
              {hasFilters ? (
                <Btn tone="primary" onPress={clearFilters}>
                  Limpar filtros
                </Btn>
              ) : null}
              <Btn tone={hasFilters ? 'ghost' : 'primary'} go="clan-create">
                Criar clã
              </Btn>
            </>
          }
        />
      ) : null}
    </Page>
  );
}

function ClanCreate() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, loadClan } = useApp();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const submitLock = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const trimmedName = name.trim();
  const nameOk = trimmedName.length >= 3 && trimmedName.length <= 40;
  const showNameError = nameError ?? (attempted && !nameOk ? 'Use de 3 a 40 caracteres.' : null);
  const canSubmit = nameOk && !busy;

  const submit = async () => {
    setAttempted(true);
    setNameError(null);
    setFormError(null);
    if (!nameOk || submitLock.current) {
      return;
    }
    if (!session) {
      nav.replace('clan');
      return;
    }
    submitLock.current = true;
    setBusy(true);
    try {
      // A tag é gerada pelo backend; o app não envia `tag` no payload.
      await api.clans.create(
        session.accessToken,
        trimmedName,
        description.trim().length > 0 ? description.trim() : null,
      );
      try {
        await loadClan();
      } catch {
        if (mounted.current) {
          nav.toast('Clã criado. Não foi possível atualizar os dados agora.');
        }
      }
      if (mounted.current) {
        nav.replace('clan');
      }
    } catch (error) {
      if (!mounted.current) {
        return;
      }
      const code = apiErrorCode(error);
      if (code === 'name_invalid') {
        setNameError('Nome inválido: use de 3 a 40 caracteres.');
      } else if (code === 'name_taken') {
        setNameError('Já existe um clã com este nome.');
      } else if (code === 'name_or_tag_taken') {
        setNameError('Nome ou tag gerada já está em uso. Tente novamente.');
      } else if (code === 'already_in_clan') {
        setFormError('Você já está em um clã. Saia do atual antes de criar outro.');
      } else if (code === 'network_unavailable' || code === 'request_timeout') {
        setFormError('Sem conexão. Tente novamente.');
      } else {
        setFormError('Não foi possível criar o clã. Tente novamente.');
      }
    } finally {
      submitLock.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  return (
    <Page brandHeader title="Criar clã">
      <Field label="Nome">
        <Input
          value={name}
          onChangeText={(value) => {
            setName(value);
            setNameError(null);
          }}
          maxLength={40}
          placeholder="Nome do clã"
        />
      </Field>
      <Row between>
        <Txt variant="tiny">{trimmedName.length}/40</Txt>
        {showNameError ? (
          <Txt variant="tiny" align="right" style={{ flexShrink: 1 }}>
            {showNameError}
          </Txt>
        ) : null}
      </Row>
      <Card tone="flat" padding={14}>
        <Row between gap={10}>
          <Txt variant="label">Tag do clã</Txt>
          <Badge>AUTOMÁTICA</Badge>
        </Row>
        <Text
          style={{
            marginTop: 6,
            fontFamily: displayFamily,
            fontSize: 28,
            lineHeight: 30,
            letterSpacing: 0.4,
            color: palette.ink,
          }}
        >
          #····
        </Text>
        <Txt variant="tiny" style={{ marginTop: 4 }}>
          A tag tem 4 caracteres e é criada automaticamente. Você não escolhe nem edita.
        </Txt>
      </Card>
      <Field label="Descrição">
        <Textarea
          value={description}
          onChangeText={setDescription}
          maxLength={280}
          placeholder="O que o clã joga e onde"
        />
      </Field>
      <Txt variant="tiny">{description.length}/280</Txt>
      <Card>
        <Kv label="Entrada" value="Por aprovação" />
      </Card>
      <Notice tone="blue" icon="info">
        O clã começa com entrada por aprovação. Você pode mudar isso nas configurações.
      </Notice>
      {formError ? (
        <Notice tone="orange" icon="alert">
          {formError}
        </Notice>
      ) : null}
      <Btn tone="primary" onPress={submit} disabled={!canSubmit}>
        {busy ? 'Criando…' : 'Criar clã'}
      </Btn>
    </Page>
  );
}

type JoinFailure = { text: string; action?: 'refresh' | 'open' | 'back' };

function ClanJoin() {
  const nav = useNav();
  const { session, clan: myClan, loadClan } = useApp();
  const token = session?.accessToken ?? null;
  const clanId = typeof nav.params.clanId === 'string' ? nav.params.clanId : null;
  const [load, setLoad] = useState<{
    key: string;
    status: 'ready' | 'error';
    detail?: Clan;
  } | null>(null);
  const [loadError, setLoadError] = useState('Não foi possível carregar o clã.');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [joinResult, setJoinResult] = useState<ClanJoinResult | null>(null);
  const [failure, setFailure] = useState<JoinFailure | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const submitLock = useRef(false);
  const mounted = useRef(true);
  const loadKey = `${clanId ?? 'none'}|${retryTick}`;
  const status: 'loading' | 'ready' | 'error' = !clanId
    ? 'ready'
    : load?.key === loadKey
      ? load.status
      : 'loading';
  const detail = load?.key === loadKey ? (load.detail ?? null) : null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!clanId || !token) {
      return;
    }
    let active = true;
    api.clans
      .get(token, clanId)
      .then((response) => {
        if (!active) {
          return;
        }
        setLoad({ key: loadKey, status: 'ready', detail: response });
      })
      .catch((error) => {
        if (!active) {
          return;
        }
        setLoadError(
          apiErrorCode(error) === 'not_found'
            ? 'Este clã não existe mais.'
            : 'Não foi possível carregar o clã. Verifique a conexão.',
        );
        setLoad({ key: loadKey, status: 'error' });
      });
    return () => {
      active = false;
    };
  }, [clanId, token, loadKey]);

  const isMine = !!detail && (myClan?.id === detail.id || detail.my_role !== null);
  const isFull = !!detail && detail.members >= detail.max_members;
  const isClosed = detail?.join_policy === 'closed';
  const canAsk = !!detail && !isMine && !isFull && !isClosed;
  const approval = detail?.join_policy === 'approval';
  const joinStep = clanJoinState(detail?.my_request, joinResult);
  const priorRequest =
    detail?.my_request?.status === 'rejected' || detail?.my_request?.status === 'cancelled';

  const submit = async () => {
    if (!detail || !token || submitLock.current) {
      return;
    }
    submitLock.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const result = await api.clans.join(token, detail.id, message.trim() || undefined);
      if (!mounted.current) {
        return;
      }
      if (result.status === 'joined') {
        try {
          await loadClan();
        } catch {
          // A tela de clã refaz a leitura e mostra o erro com retry.
        }
        if (mounted.current) {
          nav.replace('clan');
        }
        return;
      }
      setJoinResult(result);
    } catch (error) {
      if (!mounted.current) {
        return;
      }
      const code = apiErrorCode(error);
      if (code === 'already_member') {
        setFailure({ text: clanRequestErrorCopy(code), action: 'open' });
      } else if (code === 'already_in_clan') {
        setFailure({ text: clanRequestErrorCopy(code) });
      } else if (code === 'clan_full') {
        setFailure({ text: clanRequestErrorCopy(code), action: 'refresh' });
      } else if (code === 'clan_cooldown') {
        setFailure({ text: clanRequestErrorCopy(code) });
      } else if (code === 'clan_closed') {
        setFailure({ text: clanRequestErrorCopy(code), action: 'refresh' });
      } else if (code === 'not_found') {
        setFailure({ text: clanRequestErrorCopy(code), action: 'back' });
      } else {
        setFailure({ text: clanRequestErrorCopy(code) });
      }
    } finally {
      submitLock.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  const runFailureAction = () => {
    if (!failure) {
      return;
    }
    if (failure.action === 'refresh') {
      setFailure(null);
      setRetryTick((value) => value + 1);
    } else if (failure.action === 'open') {
      loadClan()
        .catch(() => {
          // A tela de clã refaz a leitura; aqui só abrimos.
        })
        .finally(() => {
          if (mounted.current) {
            nav.replace('clan');
          }
        });
    } else if (failure.action === 'back') {
      nav.replace('clan-discovery');
    }
  };

  if (!clanId) {
    return (
      <Page brandHeader title="Entrar em clã">
        <StateScreen
          icon="users"
          title="Clã não selecionado"
          text="Escolha um clã na descoberta para ver o resumo e solicitar entrada."
          actions={
            <>
              <Btn tone="primary" go="clan-discovery">
                Descobrir clãs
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

  if (!session) {
    return (
      <Page brandHeader title="Entrar em clã">
        <StateScreen
          icon="lock"
          title="Entre na sua conta"
          text="A entrada em um clã precisa de uma sessão ativa."
          actions={
            <Btn tone="primary" go="welcome">
              Entrar
            </Btn>
          }
        />
      </Page>
    );
  }

  if (status === 'loading') {
    return (
      <Page brandHeader title="Entrar em clã">
        <LoadingState label="Buscando o clã." variant="clan" />
      </Page>
    );
  }

  if (status === 'error' || !detail) {
    return (
      <Page brandHeader title="Entrar em clã">
        <StateScreen
          icon="wifi-off"
          title="Clã indisponível"
          text={loadError}
          actions={
            <>
              <Btn tone="primary" onPress={() => setRetryTick((value) => value + 1)}>
                Tentar novamente
              </Btn>
              <Btn tone="ghost" go="clan-discovery">
                Ver outros clãs
              </Btn>
            </>
          }
        />
      </Page>
    );
  }

  if (joinStep === 'pending') {
    return (
      <Page brandHeader title={detail.name}>
        <StateScreen
          icon="clock"
          title="Solicitação enviada"
          text={`Pedido enviado para ${detail.name}. A entrada depende de aprovação.`}
          actions={
            <>
              <Btn tone="primary" go="clan-discovery">
                Ver outros clãs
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

  return (
    <Page brandHeader title={detail.name}>
      <Card tone="ink">
        <Row between>
          <Badge tone={detail.join_policy === 'open' ? 'lime' : 'default'}>
            {joinPolicyLabel(detail.join_policy)}
          </Badge>
          <Badge>
            {detail.members}/{detail.max_members}
          </Badge>
        </Row>
        <Txt
          variant="display"
          color="onInk"
          style={{ fontSize: 28, marginTop: 10, marginBottom: 4 }}
        >
          {detail.name}
        </Txt>
        <Txt variant="tiny" color="softOnInk">
          {displayClanTag(detail.tag)} · {detail.members} de {detail.max_members} membros
        </Txt>
      </Card>
      <Card>
        <Kv label="Membros" value={`${detail.members} de ${detail.max_members}`} />
        <Kv label="Troféus" value={number(detail.trophies)} />
        <Kv label="Entrada" value={joinPolicyLabel(detail.join_policy)} />
      </Card>
      <Notice tone="blue" icon="info">
        {joinPolicyExplanation(detail.join_policy)}
      </Notice>
      {detail.description ? (
        <Card>
          <Txt variant="h3">Sobre</Txt>
          <Txt variant="sub" style={{ marginTop: 5 }}>
            {detail.description}
          </Txt>
        </Card>
      ) : null}

      {isMine ? (
        <>
          <Notice tone="green" icon="check">
            Você já participa deste clã.
          </Notice>
          <Btn tone="primary" onPress={() => nav.replace('clan')}>
            Abrir meu clã
          </Btn>
        </>
      ) : isFull ? (
        <>
          <Notice tone="orange" icon="users">
            Clã cheio. Não há vagas agora.
          </Notice>
          <Btn tone="ghost" go="clan-discovery">
            Ver outros clãs
          </Btn>
        </>
      ) : isClosed ? (
        <>
          <Notice tone="orange" icon="lock">
            Este clã não aceita novas entradas.
          </Notice>
          <Btn tone="ghost" go="clan-discovery">
            Ver outros clãs
          </Btn>
        </>
      ) : (
        <>
          {approval ? (
            <>
              <Field label="Mensagem (opcional)">
                <Textarea
                  value={message}
                  onChangeText={setMessage}
                  maxLength={200}
                  placeholder="Conte por que você quer entrar"
                />
              </Field>
              <Txt variant="tiny">{message.length}/200 · A entrada depende de aprovação.</Txt>
            </>
          ) : null}
          {failure ? (
            <View style={{ gap: 6 }}>
              <Notice tone="orange" icon="alert">
                {failure.text}
              </Notice>
              {failure.action ? (
                <TextBtn onPress={runFailureAction}>
                  {failure.action === 'refresh'
                    ? 'Atualizar clã'
                    : failure.action === 'open'
                      ? 'Abrir meu clã'
                      : 'Voltar à descoberta'}
                </TextBtn>
              ) : null}
            </View>
          ) : null}
          <Btn tone="primary" onPress={submit} disabled={busy || !canAsk}>
            {busy
              ? 'Enviando…'
              : approval
                ? priorRequest
                  ? 'Solicitar de novo'
                  : 'Solicitar entrada'
                : 'Entrar no clã'}
          </Btn>
        </>
      )}
    </Page>
  );
}

type ClanRequestTab = 'pending' | 'history';

function ClanRequests() {
  const nav = useNav();
  const { palette } = useTheme();
  const { clan, clanMembers, session, loadClan } = useApp();
  const token = session?.accessToken ?? null;
  const [tab, setTab] = useState<ClanRequestTab>('pending');
  const [data, setData] = useState<{
    key: string;
    status: 'ready' | 'error';
    requests: ClanJoinRequestRow[];
  } | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [busy, setBusy] = useState<{ id: string; approve: boolean } | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ tone: 'orange' | 'blue'; text: string } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [noteOpen, setNoteOpen] = useState<Record<string, boolean>>({});
  const [forbidden, setForbidden] = useState(false);
  const mutationLock = useRef(false);
  const mounted = useRef(true);
  const requestSeq = useRef(0);
  const clanId = clan?.id ?? null;
  const canManage = isAdminRole(clan?.my_role) && !forbidden;
  const listKey = `${clanId ?? 'none'}|${tab}|${retryTick}`;
  const rows = data?.key === listKey && data.status === 'ready' ? data.requests : [];
  const status: 'loading' | 'ready' | 'error' = data?.key === listKey ? data.status : 'loading';

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!token || !clanId || !canManage) {
      return;
    }
    const run = ++requestSeq.current;
    api.clans
      .requests(token, clanId, tab)
      .then((response) => {
        if (run !== requestSeq.current) {
          return;
        }
        setData({ key: listKey, status: 'ready', requests: response.requests });
      })
      .catch(() => {
        if (run !== requestSeq.current) {
          return;
        }
        setData({ key: listKey, status: 'error', requests: [] });
      });
  }, [token, clanId, tab, listKey, canManage]);

  const clearRowError = (id: string) => {
    setRowErrors((current) => {
      if (!(id in current)) {
        return current;
      }
      const next = { ...current };
      delete next[id];
      return next;
    });
  };

  const decide = async (request: ClanJoinRequestRow, approve: boolean) => {
    if (!token || !clanId || mutationLock.current) {
      return;
    }
    mutationLock.current = true;
    setBusy({ id: request.id, approve });
    setNotice(null);
    clearRowError(request.id);
    try {
      await api.clans.decideRequest(token, clanId, request.id, approve, notes[request.id]);
      if (!mounted.current) {
        return;
      }
      setNotes((current) => {
        const next = { ...current };
        delete next[request.id];
        return next;
      });
      setNoteOpen((current) => {
        const next = { ...current };
        delete next[request.id];
        return next;
      });
      nav.toast(approve ? 'Pedido aprovado.' : 'Pedido recusado.');
      if (approve) {
        loadClan().catch(() => {
          // A lista já recarrega; a contagem volta a ser lida ao abrir o clã.
        });
      }
      setRetryTick((value) => value + 1);
    } catch (error) {
      if (!mounted.current) {
        return;
      }
      const code = apiErrorCode(error);
      if (code === 'request_not_pending') {
        setNotice({ tone: 'orange', text: clanRequestErrorCopy(code) });
        setRetryTick((value) => value + 1);
      } else if (
        code === 'admin_required' ||
        code === 'owner_required' ||
        code === 'not_a_member'
      ) {
        setForbidden(true);
        setNotice({ tone: 'orange', text: clanRequestErrorCopy(code) });
      } else {
        setRowErrors((current) => ({
          ...current,
          [request.id]: clanRequestErrorCopy(code),
        }));
      }
    } finally {
      mutationLock.current = false;
      if (mounted.current) {
        setBusy(null);
      }
    }
  };

  if (!clan) {
    return (
      <Page brandHeader title="Pedidos de entrada">
        <EmptyState
          title="Você não está em um clã"
          text="Entre em um clã para acompanhar os pedidos de entrada."
          actions={
            <Btn tone="primary" go="clan-discovery">
              Descobrir clãs
            </Btn>
          }
        />
      </Page>
    );
  }

  if (!canManage) {
    return (
      <Page brandHeader title="Pedidos de entrada" sub={clan.name}>
        <StateScreen
          icon="shield"
          title="Sem permissão para ver pedidos"
          text={notice?.text ?? 'Só o Dono e os Oficiais podem ver os pedidos de entrada.'}
          actions={
            <Btn tone="ghost" back>
              Voltar
            </Btn>
          }
        />
      </Page>
    );
  }

  const deciderLabel = (request: ClanJoinRequestRow): string => {
    if (!request.decided_by) {
      return 'Não informado';
    }
    if (request.decided_by === session?.userId) {
      return 'Você';
    }
    const member = clanMembers.find((item) => item.user_id === request.decided_by);
    return member ? playerHandle(member.display_name, member.tag) : 'Liderança do clã';
  };

  return (
    <Page brandHeader title="Pedidos de entrada" sub={clan.name}>
      <Seg>
        <SegBtn
          on={tab === 'pending'}
          onPress={() => {
            setTab('pending');
            setNotice(null);
          }}
        >
          {`Pendentes${tab === 'pending' && status === 'ready' && rows.length > 0 ? ` (${rows.length})` : ''}`}
        </SegBtn>
        <SegBtn
          on={tab === 'history'}
          onPress={() => {
            setTab('history');
            setNotice(null);
          }}
        >
          Histórico
        </SegBtn>
      </Seg>
      <SegContent value={tab}>
        {notice ? (
          <Notice tone={notice.tone} icon="alert">
            {notice.text}
          </Notice>
        ) : null}

        {status === 'loading' ? (
          <LoadingState label="Buscando pedidos." variant="list" />
        ) : status === 'error' ? (
          <StateScreen
            icon="wifi-off"
            title="Não foi possível carregar os pedidos"
            text="Verifique a conexão e tente novamente."
            actions={
              <Btn tone="primary" onPress={() => setRetryTick((value) => value + 1)}>
                Tentar novamente
              </Btn>
            }
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title={tab === 'pending' ? 'Nenhum pedido pendente' : 'Nenhum pedido no histórico'}
            text={
              tab === 'pending'
                ? 'Quando alguém pedir entrada, o pedido aparece aqui.'
                : 'Aprovações e recusas aparecem aqui.'
            }
          />
        ) : (
          <CardList>
            {rows.map((request, index) => {
              const requestBusy = busy?.id === request.id;
              const note = notes[request.id] ?? '';
              const showNote = !!noteOpen[request.id] || note.length > 0;
              const rowError = rowErrors[request.id];
              return (
                <ListRow key={request.id} last={index === rows.length - 1}>
                  <IdentityBadge
                    size={34}
                    identity={identityFromSeed(request.user_id)}
                    palette={palette}
                  />
                  <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                    <Text
                      numberOfLines={2}
                      style={{
                        fontSize: 14,
                        lineHeight: 19,
                        fontWeight: '800',
                        color: palette.ink,
                      }}
                    >
                      {playerHandle(request.display_name, request.tag)}
                    </Text>
                    <Txt variant="tiny">{`Pedido em ${shortDateTime(request.created_at)}`}</Txt>
                    {request.message ? <Txt variant="sub">{request.message}</Txt> : null}
                    {tab === 'history' ? (
                      <>
                        <Badge
                          tone={
                            request.status === 'approved'
                              ? 'green'
                              : request.status === 'rejected'
                                ? 'red'
                                : request.status === 'cancelled'
                                  ? 'orange'
                                  : 'blue'
                          }
                        >
                          {clanRequestStatusLabel(request.status)}
                        </Badge>
                        <Txt variant="tiny">
                          {request.decided_at
                            ? `Decidido em ${shortDateTime(request.decided_at)}`
                            : 'Decisão sem data registrada'}
                        </Txt>
                        <Txt variant="tiny">{`Por ${deciderLabel(request)}`}</Txt>
                        {request.decision_note ? (
                          <Txt variant="sub">{`Nota: ${request.decision_note}`}</Txt>
                        ) : null}
                      </>
                    ) : (
                      <>
                        {showNote ? (
                          <Input
                            value={note}
                            onChangeText={(value) =>
                              setNotes((current) => ({ ...current, [request.id]: value }))
                            }
                            placeholder="Nota (opcional)"
                            maxLength={200}
                          />
                        ) : null}
                        <TextBtn
                          muted
                          onPress={() =>
                            setNoteOpen((current) => ({
                              ...current,
                              [request.id]: !current[request.id],
                            }))
                          }
                        >
                          {showNote ? 'Ocultar nota' : 'Incluir nota'}
                        </TextBtn>
                        {rowError ? (
                          <Txt variant="tiny" color="red">
                            {rowError}
                          </Txt>
                        ) : null}
                        <BtnRow>
                          <Btn
                            tone="primary"
                            small
                            disabled={!!busy}
                            onPress={() => void decide(request, true)}
                          >
                            {requestBusy && busy?.approve ? 'Aprovando.' : 'Aprovar'}
                          </Btn>
                          <Btn
                            tone="ghost"
                            small
                            disabled={!!busy}
                            onPress={() => void decide(request, false)}
                          >
                            {requestBusy && busy && !busy.approve ? 'Recusando.' : 'Recusar'}
                          </Btn>
                        </BtnRow>
                      </>
                    )}
                  </View>
                </ListRow>
              );
            })}
          </CardList>
        )}
      </SegContent>
    </Page>
  );
}

function permissionError(code: string): string {
  const map: Record<string, string> = {
    owner_required: 'Só o dono do clã pode fazer isso.',
    admin_required: 'Só dono ou oficial pode remover membros.',
    cannot_remove_owner: 'O dono não pode ser removido. Transfira a liderança primeiro.',
    use_transfer: 'Para trocar o dono, use “Transferir dono”.',
    use_leave: 'Para sair do clã, use “Sair do clã”.',
    role_invalid: 'Papel inválido. Atualize a lista e tente novamente.',
    transfer_ownership_first: 'Transfira a liderança antes de sair.',
    not_found: 'Membro não encontrado. A lista foi atualizada.',
    network_unavailable: 'Sem conexão. Tente novamente.',
    request_timeout: 'A conexão demorou demais. Tente novamente.',
  };
  return map[code] ?? 'Não foi possível concluir a ação.';
}

type MemberAction = { kind: 'remove' | 'transfer'; member: ClanMember };

function ClanMembers() {
  const nav = useNav();
  const { palette } = useTheme();
  const { clan, clanMembers, session, profile, loadClan, visualCatalog, avatar } = useApp();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pending, setPending] = useState<MemberAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runLock = useRef(false);
  const mounted = useRef(true);
  const members = useMemo(() => sortMembers(clanMembers), [clanMembers]);
  const myRole =
    clan?.my_role ?? members.find((member) => member.user_id === session?.userId)?.role ?? null;
  const amOwner = isOwnerRole(myRole);
  const canInvite = amOwner || myRole === 'admin';
  const officers = members.filter((member) => member.role === 'admin').length;
  const nameOf = (member: ClanMember) =>
    memberDisplayName(member, {
      selfUserId: session?.userId,
      selfProfileName: profile?.display_name,
    });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    setStatus('loading');
    try {
      await loadClan();
      if (mounted.current) {
        setStatus('ready');
      }
    } catch {
      if (mounted.current) {
        setStatus('error');
      }
    }
  }, [loadClan]);

  useEffect(() => {
    let active = true;
    loadClan()
      .then(() => {
        if (active) {
          setStatus('ready');
        }
      })
      .catch(() => {
        if (active) {
          setStatus('error');
        }
      });
    return () => {
      active = false;
    };
  }, [loadClan]);

  const run = async (member: ClanMember, task: () => Promise<unknown>) => {
    if (!session || !clan || runLock.current) {
      return;
    }
    runLock.current = true;
    const key = `${member.user_id}:${pending?.kind ?? 'role'}`;
    setBusyKey(key);
    setError(null);
    try {
      await task();
    } catch (cause) {
      if (mounted.current) {
        setError(permissionError(apiErrorCode(cause)));
      }
      runLock.current = false;
      if (mounted.current) {
        setBusyKey(null);
      }
      return;
    }
    try {
      await loadClan();
    } catch {
      if (mounted.current) {
        setError('Ação concluída. Atualize a lista.');
      }
    }
    runLock.current = false;
    if (!mounted.current) {
      return;
    }
    setPending(null);
    setOpenFor(null);
    setBusyKey(null);
  };

  const changeRole = (member: ClanMember) => {
    if (!session || !clan) {
      return;
    }
    void run(member, () =>
      api.clans.setRole(
        session.accessToken,
        clan.id,
        member.user_id,
        member.role === 'admin' ? 'member' : 'admin',
      ),
    );
  };

  const remove = (member: ClanMember) => {
    if (!session || !clan) {
      return;
    }
    void run(member, () => api.clans.removeMember(session.accessToken, clan.id, member.user_id));
  };

  const transfer = (member: ClanMember) => {
    if (!session || !clan) {
      return;
    }
    void run(member, () => api.clans.transfer(session.accessToken, clan.id, member.user_id));
  };

  const canRemove = (member: ClanMember) =>
    member.user_id !== session?.userId &&
    member.role !== 'owner' &&
    (amOwner || (myRole === 'admin' && member.role === 'member'));

  if (status === 'loading' && members.length === 0) {
    return (
      <Page brandHeader title="Membros">
        <LoadingState label="Buscando membros." variant="list" />
      </Page>
    );
  }

  if (status === 'error' && members.length === 0) {
    return (
      <Page brandHeader title="Membros">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar os membros"
          text="Verifique a conexão e tente novamente."
          actions={
            <Btn
              tone="primary"
              onPress={() => {
                setStatus('loading');
                void reload();
              }}
            >
              Tentar novamente
            </Btn>
          }
        />
      </Page>
    );
  }

  return (
    <Page brandHeader title="Membros">
      <Row between>
        <Txt variant="h3">
          {clan?.members ?? members.length} {members.length === 1 ? 'membro' : 'membros'}
        </Txt>
        <Badge>{officers} oficiais</Badge>
      </Row>
      {status === 'error' ? (
        <View style={{ gap: 6 }}>
          <Notice tone="orange" icon="alert">
            A lista pode estar desatualizada.
          </Notice>
          <TextBtn onPress={() => void reload()}>Tentar novamente</TextBtn>
        </View>
      ) : null}
      {error ? (
        <View style={{ gap: 6 }}>
          <Notice tone="orange" icon="alert">
            {error}
          </Notice>
          <TextBtn onPress={() => void reload()}>Atualizar lista</TextBtn>
        </View>
      ) : null}
      {members.length === 0 ? (
        <Card>
          <Txt variant="tiny">Nenhum membro para mostrar.</Txt>
        </Card>
      ) : null}
      <CardList>
        {members.map((member, index) => {
          const expanded = openFor === member.user_id;
          const last = index === members.length - 1;
          const manageable = amOwner || canRemove(member);
          const isPendingThis = pending?.member.user_id === member.user_id;
          const busyRemove = busyKey === `${member.user_id}:remove`;
          const busyTransfer = busyKey === `${member.user_id}:transfer`;
          const busyRole = busyKey === `${member.user_id}:role`;
          return (
            <View key={member.user_id}>
              <ListRow last={!expanded && last}>
                <PlayerAvatar
                  size={34}
                  avatarUrl={avatarUrlForUser({
                    userId: member.user_id,
                    avatarUrl: member.avatar_url,
                    selfUserId: session?.userId,
                    selfAvatarUrl: avatar?.avatar_url,
                  })}
                  identity={identityFromSeed(member.user_id)}
                  catalog={visualCatalog}
                />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                    {nameOf(member)}
                  </Text>
                  <Text style={{ fontSize: 13, color: palette.muted }}>
                    {member.user_id === session?.userId
                      ? `Você · ${myRoleLabel(member.role)}`
                      : myRoleLabel(member.role)}
                  </Text>
                </View>
                <Badge
                  tone={
                    member.role === 'owner' ? 'lime' : member.role === 'admin' ? 'blue' : 'default'
                  }
                >
                  {myRoleLabel(member.role).toUpperCase()}
                </Badge>
                {manageable ? (
                  <IconBtn
                    icon="more"
                    label={`Ações de ${nameOf(member)}`}
                    plain
                    onPress={() => {
                      setError(null);
                      setPending(null);
                      setOpenFor((current) => (current === member.user_id ? null : member.user_id));
                    }}
                  />
                ) : null}
              </ListRow>
              {expanded ? (
                <View
                  style={{
                    paddingHorizontal: 18,
                    paddingBottom: 14,
                    gap: 8,
                    borderBottomWidth: last ? 0 : 1,
                    borderBottomColor: palette.line,
                  }}
                >
                  {isPendingThis ? (
                    <>
                      <Notice tone="orange" icon="alert">
                        {pending?.kind === 'transfer'
                          ? `Você deixará de ser Dono. ${nameOf(member)} passará a ser Dono.`
                          : `Remover ${nameOf(member)} do clã? A pessoa perde o acesso ao chat e às ações do clã.`}
                      </Notice>
                      <BtnRow>
                        <Btn tone="ghost" onPress={() => setPending(null)}>
                          Cancelar
                        </Btn>
                        <Btn
                          tone="danger"
                          disabled={busyRemove || busyTransfer}
                          onPress={() =>
                            pending?.kind === 'transfer' ? transfer(member) : remove(member)
                          }
                        >
                          {pending?.kind === 'transfer'
                            ? busyTransfer
                              ? 'Transferindo…'
                              : 'Transferir'
                            : busyRemove
                              ? 'Removendo…'
                              : 'Remover'}
                        </Btn>
                      </BtnRow>
                    </>
                  ) : (
                    <>
                      {amOwner && member.role !== 'owner' ? (
                        <Btn tone="soft" disabled={busyRole} onPress={() => changeRole(member)}>
                          {member.role === 'admin'
                            ? busyRole
                              ? 'Rebaixando…'
                              : 'Rebaixar para Membro'
                            : busyRole
                              ? 'Promovendo…'
                              : 'Promover a Oficial'}
                        </Btn>
                      ) : null}
                      {amOwner && member.user_id !== session?.userId ? (
                        <Btn
                          tone="soft"
                          disabled={busyRole}
                          onPress={() => setPending({ kind: 'transfer', member })}
                        >
                          Transferir dono para {nameOf(member)}
                        </Btn>
                      ) : null}
                      {canRemove(member) ? (
                        <Btn tone="danger" onPress={() => setPending({ kind: 'remove', member })}>
                          Remover do clã
                        </Btn>
                      ) : null}
                    </>
                  )}
                </View>
              ) : null}
            </View>
          );
        })}
      </CardList>
      {canInvite ? (
        <Btn tone="primary" icon="plus" go="clan-invite">
          Convidar membros
        </Btn>
      ) : null}
      <Notice tone="blue" icon="info">
        Dono e oficiais podem remover membros. O dono pode transferir a liderança.
      </Notice>
      <TextBtn muted onPress={() => nav.back()}>
        Voltar
      </TextBtn>
    </Page>
  );
}

type ClanDraftState = {
  name: string;
  description: string;
  join_policy: string;
};

/**
 * Rascunho da edição sobrevive à troca de aba. O app só mantém montada a pilha
 * da aba ativa; este cache em memória (sem persistência) devolve o rascunho ao
 * reabrir a mesma tela. Nunca contém tag: é o mesmo formato do PATCH.
 */
let clanSettingsDraft: {
  clanId: string;
  draft: ClanDraftState;
  base: ClanDraftState;
} | null = null;

function ClanPolicyOption({
  label,
  explanation,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  explanation: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { palette } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled }}
      accessibilityLabel={`${label}. ${explanation}`}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        borderWidth: selected ? 2 : 1.5,
        borderColor: selected ? palette.ink : palette.lineStrong,
        borderRadius: 12,
        backgroundColor: selected ? palette.surface2 : palette.surface,
        paddingHorizontal: selected ? 11 : 12,
        paddingVertical: 10,
        opacity: disabled ? 0.55 : pressed ? 0.9 : 1,
      })}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          borderWidth: 1.5,
          borderColor: selected ? palette.ink : palette.lineStrong,
          backgroundColor: selected ? palette.lime : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {selected ? <Icon name="check" size={14} color={palette.brandInk} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 14, lineHeight: 18, fontWeight: '800', color: palette.ink }}>
          {label}
        </Text>
        <Text style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}>{explanation}</Text>
      </View>
    </Pressable>
  );
}

function ClanSettings() {
  const nav = useNav();
  const { clan, session, loadClan, setClan } = useApp();
  const cached = clan && clanSettingsDraft?.clanId === clan.id ? clanSettingsDraft : null;
  const initialDraft =
    cached?.draft ??
    (clan
      ? {
          name: clan.name,
          description: clan.description ?? '',
          join_policy: clan.join_policy,
        }
      : null);
  const initialBase = cached?.base ?? initialDraft;
  const [name, setName] = useState(initialDraft?.name ?? '');
  const [description, setDescription] = useState(initialDraft?.description ?? '');
  const [policy, setPolicy] = useState(initialDraft?.join_policy ?? 'approval');
  const [base, setBase] = useState<ClanDraftState | null>(initialBase);
  const [attempted, setAttempted] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [fetching, setFetching] = useState(!clan);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const saveLock = useRef(false);
  const leaveLock = useRef(false);
  const initializedFor = useRef<string | null>(clan?.id ?? null);
  const mounted = useRef(true);
  const canEdit = isAdminRole(clan?.my_role);
  const isOwner = isOwnerRole(clan?.my_role);
  const nameValue = name.trim();
  const descriptionValue = description.trim();
  const nameValid = nameValue.length >= 3 && nameValue.length <= 40;
  const dirty =
    !!base &&
    (nameValue !== base.name.trim() ||
      descriptionValue !== base.description.trim() ||
      policy !== base.join_policy);
  const canSave = canEdit && dirty && nameValid && !saving;
  const shownNameError =
    nameError ??
    ((attempted || dirty) && !nameValid
      ? nameValue.length === 0
        ? 'Informe o nome do clã.'
        : 'Use de 3 a 40 caracteres.'
      : null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (clan) {
      return;
    }
    loadClan()
      .then(() => {
        if (active) {
          setFetching(false);
        }
      })
      .catch(() => {
        if (active) {
          setFetching(false);
          setLoadFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [clan, loadClan, retryTick]);

  useEffect(() => {
    if (!clan || initializedFor.current === clan.id) {
      return;
    }
    initializedFor.current = clan.id;
    const next = {
      name: clan.name,
      description: clan.description ?? '',
      join_policy: clan.join_policy,
    };
    setName(next.name);
    setDescription(next.description);
    setPolicy(next.join_policy);
    setBase(next);
  }, [clan]);

  useEffect(() => {
    if (!clan || !base || !dirty) {
      clanSettingsDraft = null;
      return;
    }
    clanSettingsDraft = {
      clanId: clan.id,
      draft: { name, description, join_policy: policy },
      base,
    };
  }, [clan, base, dirty, name, description, policy]);

  const requestExit = useCallback(() => {
    if (saving) {
      return;
    }
    if (dirty) {
      setDiscardOpen(true);
      return;
    }
    nav.back();
  }, [dirty, nav, saving]);

  useEffect(() => {
    if (!dirty || nav.id !== 'clan-settings') {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setDiscardOpen(true);
      return true;
    });
    return () => subscription.remove();
  }, [dirty, nav.id]);

  const leave = async () => {
    if (!session || !clan || leaveLock.current) {
      return;
    }
    leaveLock.current = true;
    setLeaveBusy(true);
    setLeaveError(null);
    try {
      await api.clans.leave(session.accessToken, clan.id);
      try {
        await loadClan();
      } catch {
        if (mounted.current) {
          nav.toast('Você saiu do clã. Não foi possível atualizar os dados agora.');
        }
      }
      if (mounted.current) {
        nav.replace('clan');
      }
    } catch (cause) {
      if (mounted.current) {
        const code = apiErrorCode(cause);
        setLeaveError(permissionError(code));
        if (code === 'transfer_ownership_first') {
          loadClan().catch(() => {
            // A tela de membros recarrega o papel real ao abrir.
          });
        }
      }
    } finally {
      leaveLock.current = false;
      if (mounted.current) {
        setLeaveBusy(false);
      }
    }
  };

  const save = async () => {
    setAttempted(true);
    if (!clan || !session || !base || !canEdit || !nameValid || saveLock.current) {
      return;
    }
    const patch = clanUpdatePatch(base, {
      name,
      description,
      join_policy: policy,
    });
    if (Object.keys(patch).length === 0) {
      return;
    }
    saveLock.current = true;
    setSaving(true);
    setError(null);
    setNameError(null);
    try {
      const updated = await api.clans.update(session.accessToken, clan.id, patch);
      if (!mounted.current) {
        return;
      }
      setClan(updated);
      const next = {
        name: updated.name,
        description: updated.description ?? '',
        join_policy: updated.join_policy,
      };
      setName(next.name);
      setDescription(next.description);
      setPolicy(next.join_policy);
      setBase(next);
      setAttempted(false);
      clanSettingsDraft = null;
      nav.toast('Clã atualizado.');
      AccessibilityInfo.announceForAccessibility('Clã atualizado');
    } catch (cause) {
      if (!mounted.current) {
        return;
      }
      const code = apiErrorCode(cause);
      const forbidden =
        (cause instanceof ApiError && cause.status === 403) ||
        code === 'owner_required' ||
        code === 'admin_required';
      if (code === 'name_taken' || code === 'name_or_tag_taken') {
        setNameError('Já existe um clã com esse nome.');
      } else if (code === 'name_invalid') {
        setNameError('Use de 3 a 40 caracteres.');
      } else if (code === 'description_invalid') {
        setError('A descrição deve ter até 280 caracteres.');
      } else if (code === 'join_policy_invalid') {
        setError('Escolha uma entrada válida.');
      } else if (forbidden) {
        setError('Só o Dono e os Oficiais podem editar o clã.');
        loadClan().catch(() => {
          // A tela mantém o rascunho e volta à leitura quando o clã recarrega.
        });
      } else {
        setError('Não foi possível salvar. Tente de novo.');
      }
    } finally {
      saveLock.current = false;
      if (mounted.current) {
        setSaving(false);
      }
    }
  };

  const discard = () => {
    setDiscardOpen(false);
    clanSettingsDraft = null;
    if (base) {
      setName(base.name);
      setDescription(base.description);
      setPolicy(base.join_policy);
    }
    nav.back();
  };

  if (!clan) {
    if (loadFailed) {
      return (
        <Page brandHeader title="Configurações do clã">
          <StateScreen
            icon="wifi-off"
            title="Não foi possível carregar o clã"
            text="Verifique a conexão e tente novamente."
            actions={
              <Btn
                tone="primary"
                onPress={() => {
                  setLoadFailed(false);
                  setFetching(true);
                  setRetryTick((value) => value + 1);
                }}
              >
                Tentar novamente
              </Btn>
            }
          />
        </Page>
      );
    }
    if (!fetching) {
      return (
        <Page brandHeader title="Configurações do clã">
          <EmptyState
            title="Você não está em um clã"
            text="Entre em um clã ou crie o seu para acessar as configurações."
            actions={
              <Btn tone="primary" go="clan-discovery">
                Descobrir clãs
              </Btn>
            }
          />
        </Page>
      );
    }
    return (
      <Page brandHeader title="Configurações do clã">
        <LoadingState label="Buscando seu clã." variant="clan" />
      </Page>
    );
  }

  return (
    <Page brandHeader title="Configurações do clã" onBack={requestExit}>
      <Card>
        <Row between>
          <Txt variant="h2" numberOfLines={2} style={{ flex: 1 }}>
            {clan.name}
          </Txt>
          <Badge tone={clan.join_policy === 'open' ? 'lime' : 'default'}>
            {joinPolicyLabel(clan.join_policy)}
          </Badge>
        </Row>
        <Txt variant="tiny" style={{ marginTop: 4 }}>
          {clan.members}/{clan.max_members} membros · {number(clan.trophies)} troféus
        </Txt>
        <Txt variant="sub" style={{ marginTop: 8 }}>
          {joinPolicyExplanation(clan.join_policy)}
        </Txt>
      </Card>

      <Card>
        <View accessible accessibilityLabel="Tag do clã, não editável">
          <Row between>
            <Txt variant="tiny">Tag</Txt>
            <Txt variant="h3">{displayClanTag(clan.tag)}</Txt>
          </Row>
          <Txt variant="tiny" style={{ marginTop: 4 }}>
            A tag não pode ser alterada.
          </Txt>
        </View>
      </Card>

      {canEdit ? (
        <>
          <Field label="Nome do clã">
            <Input
              value={name}
              onChangeText={(value) => {
                setName(value);
                setNameError(null);
                setError(null);
              }}
              maxLength={40}
              placeholder="Nome do clã"
              autoCorrect={false}
              accessibilityLabel="Nome do clã"
            />
          </Field>
          <Row between>
            <Txt variant="tiny">{`${name.length}/40`}</Txt>
            {shownNameError ? (
              <Txt variant="tiny" color="red" align="right" style={{ flexShrink: 1 }}>
                {shownNameError}
              </Txt>
            ) : null}
          </Row>
          <Field label="Descrição">
            <Textarea
              value={description}
              onChangeText={(value) => {
                setDescription(value);
                setError(null);
              }}
              maxLength={280}
              placeholder="O que o clã joga e onde"
              accessibilityLabel="Descrição do clã"
            />
          </Field>
          <Txt variant="tiny">{`${description.length}/280`}</Txt>
          <Field label="Entrada no clã">
            <View style={{ gap: 8 }}>
              <ClanPolicyOption
                label="Aberto"
                explanation="Qualquer pessoa entra na hora."
                selected={policy === 'open'}
                disabled={saving}
                onPress={() => {
                  setPolicy('open');
                  setError(null);
                }}
              />
              <ClanPolicyOption
                label="Aprovação"
                explanation="Você aprova cada pedido de entrada."
                selected={policy === 'approval'}
                disabled={saving}
                onPress={() => {
                  setPolicy('approval');
                  setError(null);
                }}
              />
              <ClanPolicyOption
                label="Fechado"
                explanation="Só entra quem recebe convite."
                selected={policy === 'closed'}
                disabled={saving}
                onPress={() => {
                  setPolicy('closed');
                  setError(null);
                }}
              />
            </View>
          </Field>
          {error ? (
            <Notice tone="orange" icon="alert">
              {error}
            </Notice>
          ) : null}
          <Btn tone="primary" onPress={() => void save()} disabled={!canSave}>
            {saving ? 'Salvando.' : 'Salvar alterações'}
          </Btn>
        </>
      ) : (
        <>
          <Notice tone="blue" icon="shield">
            Só o Dono e os Oficiais podem editar o clã.
          </Notice>
          <Card>
            <Kv label="Nome" value={clan.name} />
            <Kv label="Descrição" value={clan.description ?? 'Sem descrição.'} />
            <Kv label="Entrada" value={joinPolicyLabel(clan.join_policy)} />
          </Card>
        </>
      )}

      <Btn tone="primary" go="clan-members">
        Membros e cargos
      </Btn>
      {leaveError ? (
        <Notice tone="orange" icon="alert">
          {leaveError}
        </Notice>
      ) : null}
      {isOwner ? (
        <>
          <Notice tone="orange" icon="shield">
            Você é Dono. Transfira a liderança antes de sair do clã.
          </Notice>
          <Btn tone="ghost" go="clan-members">
            Transferir dono
          </Btn>
          <Btn tone="ghost" disabled>
            Sair do clã
          </Btn>
        </>
      ) : confirmLeave ? (
        <>
          <Notice tone="orange" icon="alert">
            Você sairá do clã {clan.name} e não verá mais o chat.
          </Notice>
          <BtnRow>
            <Btn tone="ghost" onPress={() => setConfirmLeave(false)}>
              Ficar no clã
            </Btn>
            <Btn tone="danger" onPress={leave} disabled={leaveBusy}>
              {leaveBusy ? 'Saindo…' : 'Sair do clã'}
            </Btn>
          </BtnRow>
        </>
      ) : (
        <Btn tone="ghost" onPress={() => setConfirmLeave(true)}>
          Sair do clã
        </Btn>
      )}

      <BottomSheetFrame
        visible={discardOpen}
        onClose={() => setDiscardOpen(false)}
        title="Descartar alterações?"
        subtitle="Você alterou o clã e ainda não salvou."
        accessibilityLabel="Descartar alterações"
        footer={
          <BtnRow>
            <Btn tone="primary" onPress={() => setDiscardOpen(false)}>
              Continuar editando
            </Btn>
            <Btn tone="danger" onPress={discard}>
              Descartar
            </Btn>
          </BtnRow>
        }
      />
    </Page>
  );
}

function ClanReportFooter({
  count,
  busy,
  disabled,
  onConfirm,
}: {
  count: number;
  busy: boolean;
  disabled: boolean;
  onConfirm: () => void;
}) {
  const close = useSheetClose();
  return (
    <BtnRow>
      <Btn tone="ghost" disabled={busy} onPress={() => close()}>
        Cancelar
      </Btn>
      <Btn tone="primary" disabled={busy || disabled || count === 0} onPress={onConfirm}>
        {busy ? 'Enviando…' : `Denunciar (${count})`}
      </Btn>
    </BtnRow>
  );
}

function ClanChat() {
  const nav = useNav();
  const { palette, dark } = useTheme();
  const { clan, clanMessages, session, loadClanMessages, loadClan, visualCatalog, avatar } =
    useApp();
  const clanId = clan?.id ?? null;
  const [draft, setDraft] = useState('');
  const [localRows, setLocalRows] = useState<ChatRow[]>([]);
  const [load, setLoad] = useState<{ key: string; status: 'ready' | 'error' } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [reporting, setReporting] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const listRef = useRef<FlatList<ChatRow>>(null);
  const atBottom = useRef(true);
  const didInitialScroll = useRef(false);
  const localSeq = useRef(0);
  const draftRef = useRef('');
  const delivering = useRef<Set<string>>(new Set());
  const refreshingLock = useRef(false);
  const mounted = useRef(true);
  const reportLock = useRef(false);
  const longPressGuard = useRef(0);
  const loadKey = `${clanId ?? 'none'}|${retryTick}`;
  const status: 'loading' | 'ready' | 'error' = !session
    ? 'ready'
    : load?.key === loadKey
      ? load.status
      : 'loading';

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Abertura: se o clã já está no contexto, apenas 1 GET de mensagens. Sem clã
  // no contexto, `loadClan` busca clã + membros + mensagens de uma vez.
  useEffect(() => {
    if (!session) {
      return;
    }
    let active = true;
    const request = clanId ? loadClanMessages(clanId) : loadClan();
    request
      .then(() => {
        if (active) {
          setLoad({ key: loadKey, status: 'ready' });
        }
      })
      .catch(() => {
        if (active) {
          setLoad({ key: loadKey, status: 'error' });
        }
      });
    return () => {
      active = false;
    };
  }, [session, clanId, loadKey, loadClan, loadClanMessages]);

  const rows = useMemo(() => mergeChatRows(clanMessages, localRows), [clanMessages, localRows]);
  const selectedMessages = useMemo(
    () =>
      selectedIds.filter((id) =>
        rows.some((row) => row.serverId === id && isReportableMessage(row)),
      ),
    [rows, selectedIds],
  );

  const scrollToEnd = (animated: boolean) => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated }));
  };

  // O teclado reduz a área da lista; manter a última mensagem visível evita
  // que o campo pareça ter "sumido" atrás do teclado.
  useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidShow', () => scrollToEnd(false));
    return () => subscription.remove();
  }, []);

  const deliver = async (localKey: string, body: string) => {
    if (!session || !clanId || delivering.current.has(localKey)) {
      return;
    }
    delivering.current.add(localKey);
    setLocalRows((current) =>
      current.map((row) => (row.key === localKey ? { ...row, status: 'sending' } : row)),
    );
    try {
      const saved = await api.clans.sendMessage(session.accessToken, clanId, body);
      if (!mounted.current) {
        return;
      }
      setLocalRows((current) =>
        current.map((row) =>
          row.key === localKey
            ? {
                ...row,
                key: saved.id,
                serverId: saved.id,
                status: 'sent',
                body: saved.body,
                createdAt: saved.created_at,
                displayName: saved.display_name,
                avatarUrl: saved.sender_avatar_url ?? row.avatarUrl,
              }
            : row,
        ),
      );
      AccessibilityInfo.announceForAccessibility('Mensagem enviada');
    } catch (error) {
      if (!mounted.current) {
        return;
      }
      const code = apiErrorCode(error);
      const errorText =
        code === 'body_invalid'
          ? 'Mensagem vazia ou acima de 2000 caracteres.'
          : code === 'network_unavailable' || code === 'request_timeout'
            ? 'Sem conexão. Tente de novo.'
            : code === 'invalid_token' || code === 'session_expired'
              ? 'Sessão expirada. Entre novamente.'
              : 'Não enviada';
      setLocalRows((current) =>
        current.map((row) =>
          row.key === localKey ? { ...row, status: 'failed', errorText } : row,
        ),
      );
      AccessibilityInfo.announceForAccessibility('Falha ao enviar. Toque em tentar de novo.');
    } finally {
      delivering.current.delete(localKey);
    }
  };

  const send = () => {
    // Lê do ref: dois toques no mesmo frame não duplicam o mesmo texto, mesmo
    // antes do re-render que limpa o campo.
    const body = draftRef.current.trim();
    if (!body || !session || !clanId) {
      return;
    }
    const localKey = `local-${(localSeq.current += 1)}`;
    const row: ChatRow = {
      key: localKey,
      serverId: null,
      senderId: session.userId,
      displayName: 'Você',
      body,
      createdAt: new Date().toISOString(),
      status: 'sending',
    };
    // Otimista: a bolha entra e o campo esvazia antes do POST. A lista não é
    // recarregada; a reconciliação é feita pelo id retornado.
    setLocalRows((current) => [...current, row]);
    draftRef.current = '';
    setDraft('');
    atBottom.current = true;
    void deliver(localKey, body);
  };

  const refresh = async () => {
    if (!session || refreshingLock.current) {
      return;
    }
    refreshingLock.current = true;
    setRefreshing(true);
    setRefreshError(false);
    try {
      if (clanId) {
        await loadClanMessages(clanId);
      } else {
        await loadClan();
      }
    } catch {
      if (mounted.current) {
        setRefreshError(true);
      }
    } finally {
      refreshingLock.current = false;
      if (mounted.current) {
        setRefreshing(false);
      }
    }
  };

  const exitSelection = useCallback(() => {
    setSelecting(false);
    setSelectedIds([]);
    setReportOpen(false);
    setReason('');
    setReportError(null);
    setReportNotice(null);
  }, []);

  const cancelSelection = useCallback(() => {
    if (reporting) {
      return;
    }
    exitSelection();
    AccessibilityInfo.announceForAccessibility('Seleção cancelada.');
  }, [exitSelection, reporting]);

  const enterSelection = (row: ChatRow) => {
    const serverId = row.serverId;
    if (!serverId || !isReportableMessage(row)) {
      return;
    }
    // O toque de soltura depois do long press não pode desmarcar na hora.
    longPressGuard.current = Date.now();
    setSelecting(true);
    setSelectedIds([serverId]);
    setReportNotice(null);
    AccessibilityInfo.announceForAccessibility('Modo de seleção. 1 mensagem selecionada.');
  };

  const toggleSelection = (row: ChatRow) => {
    if (Date.now() - longPressGuard.current < 500) {
      return;
    }
    const serverId = row.serverId;
    if (!serverId || !isReportableMessage(row)) {
      return;
    }
    const wasSelected = selectedMessages.includes(serverId);
    setSelectedIds((current) =>
      current.includes(serverId) ? current.filter((id) => id !== serverId) : [...current, serverId],
    );
    AccessibilityInfo.announceForAccessibility(
      wasSelected ? 'Mensagem removida da seleção.' : 'Mensagem selecionada.',
    );
  };

  useEffect(() => {
    if (!selecting || nav.id !== 'clan-chat') {
      return;
    }
    // O Shell também escuta o back. Registrar no próximo tick garante que o
    // nosso listener fique por último (o BackHandler chama em ordem inversa) e
    // saia da seleção antes de qualquer pop de tela.
    let subscription: { remove: () => void } | null = null;
    const timer = setTimeout(() => {
      subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        if (reportOpen) {
          setReportOpen(false);
          return true;
        }
        cancelSelection();
        return true;
      });
    }, 0);
    return () => {
      clearTimeout(timer);
      subscription?.remove();
    };
  }, [selecting, reportOpen, cancelSelection, nav.id]);

  const openReport = () => {
    if (selectedMessages.length === 0 || reporting) {
      return;
    }
    setReportOpen(true);
    setReportError(null);
  };

  const submitReport = async () => {
    const trimmed = reason.trim();
    if (
      !session ||
      !clanId ||
      selectedMessages.length === 0 ||
      reportLock.current ||
      trimmed.length === 0
    ) {
      if (trimmed.length === 0) {
        setReportError('Descreva o motivo da denúncia.');
      }
      return;
    }
    const targets = [...selectedMessages];
    reportLock.current = true;
    setReporting(true);
    setReportError(null);
    let sent = 0;
    const failed: string[] = [];
    for (const messageId of targets) {
      try {
        await api.clans.reportMessage(session.accessToken, clanId, messageId, trimmed);
        sent += 1;
      } catch (error) {
        // 409/duplicada: a mensagem já tinha denúncia deste usuário.
        const duplicate = error instanceof ApiError && isDuplicateReport(error);
        if (!duplicate) {
          failed.push(messageId);
        }
      }
    }
    reportLock.current = false;
    if (!mounted.current) {
      return;
    }
    setReporting(false);

    if (failed.length === 0) {
      exitSelection();
      const message =
        sent === 0
          ? 'Essas mensagens já foram denunciadas.'
          : sent === 1
            ? 'Denúncia enviada.'
            : `${sent} denúncias enviadas.`;
      nav.toast(message);
      AccessibilityInfo.announceForAccessibility(message);
      return;
    }

    setSelectedIds(failed);
    setReportOpen(false);
    const details = failed.slice(0, 3).map((messageId) => {
      const row = rows.find((item) => item.serverId === messageId);
      if (!row) {
        return 'mensagem';
      }
      const text = emotePlainText(row.body, visualCatalog);
      const preview = text.length > 24 ? `${text.slice(0, 24)}…` : text;
      const time = formatTime(row.createdAt);
      const sentAt = time ? ` (${time})` : '';
      return `${preview}${sentAt}`;
    });
    const extra = failed.length > 3 ? `; +${failed.length - 3}` : '';
    const summary = `${failed.length} de ${targets.length} não ${failed.length === 1 ? 'foi denunciada' : 'foram denunciadas'}: ${details.join('; ')}${extra}.`;
    setReportNotice(summary);
    nav.toast('Algumas denúncias não foram enviadas.');
    AccessibilityInfo.announceForAccessibility(summary);
  };

  const renderRow = ({ item }: { item: ChatRow }) => {
    const mine = item.senderId === session?.userId;
    const reportable = isReportableMessage(item);
    const isSelected = !!item.serverId && selectedIds.includes(item.serverId);
    const author = mine ? 'Você' : item.displayName?.trim() || 'Membro';
    const sentAt = formatTime(item.createdAt);
    const bodyText = emotePlainText(item.body, visualCatalog);
    const bubbleStyle = {
      alignSelf: mine ? ('flex-end' as const) : ('flex-start' as const),
      maxWidth: '88%' as const,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 18,
      borderWidth: isSelected ? 2 : 1.5,
      borderColor: isSelected ? palette.ink : palette.line,
      backgroundColor: mine ? palette.limeSoft : palette.surface,
    };
    const content = (
      <>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {selecting && reportable ? (
            <View
              importantForAccessibility="no"
              accessibilityElementsHidden
              style={{
                width: 20,
                height: 20,
                borderRadius: 5,
                borderWidth: 2,
                borderColor: isSelected ? (dark ? palette.brand : palette.ink) : palette.lineStrong,
                backgroundColor: isSelected ? (dark ? palette.brand : palette.ink) : 'transparent',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {isSelected ? (
                <Icon name="check" size={12} color={dark ? palette.brandInk : palette.onInk} />
              ) : null}
            </View>
          ) : null}
          <PlayerAvatar
            size={24}
            avatarUrl={avatarUrlForUser({
              userId: item.senderId,
              avatarUrl: item.avatarUrl,
              selfUserId: session?.userId,
              selfAvatarUrl: avatar?.avatar_url,
            })}
            identity={identityFromSeed(item.senderId)}
            catalog={visualCatalog}
          />
          <Txt variant="tiny">
            <Text style={{ fontWeight: '800', color: palette.ink }}>{author}</Text>
            {sentAt ? ` · ${sentAt}` : ''}
          </Txt>
        </View>
        <Text
          maxFontSizeMultiplier={1.3}
          style={{ marginTop: 3, fontSize: 14, color: palette.ink }}
        >
          {bodyText}
        </Text>
        {item.status === 'sending' ? (
          <Text
            accessibilityLiveRegion="polite"
            style={{ marginTop: 4, fontSize: 11, color: palette.muted }}
          >
            Enviando…
          </Text>
        ) : null}
        {item.status === 'failed' ? (
          <View style={{ marginTop: 2 }}>
            <Text accessibilityLiveRegion="polite" style={{ fontSize: 11, color: palette.muted }}>
              {item.errorText ?? 'Não enviada'}
            </Text>
            <TextBtn muted onPress={() => void deliver(item.key, item.body)}>
              Tentar de novo
            </TextBtn>
          </View>
        ) : null}
      </>
    );

    if (!reportable) {
      return (
        <View style={[bubbleStyle, item.status === 'sending' ? { opacity: 0.75 } : null]}>
          {content}
        </View>
      );
    }

    return (
      <Pressable
        onLongPress={selecting ? undefined : () => enterSelection(item)}
        onPress={selecting ? () => toggleSelection(item) : undefined}
        delayLongPress={350}
        accessibilityRole="button"
        accessibilityLabel={`${author}: ${bodyText}`}
        accessibilityHint={
          selecting ? 'Toque para marcar ou desmarcar.' : 'Pressione e segure para denunciar.'
        }
        accessibilityState={{ selected: isSelected }}
        accessibilityActions={[{ name: 'report', label: 'Denunciar mensagem' }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'report') {
            enterSelection(item);
          }
        }}
        style={({ pressed }) => [bubbleStyle, { opacity: pressed ? 0.92 : 1 }]}
      >
        {content}
      </Pressable>
    );
  };

  if (status === 'loading') {
    return (
      <Page brandHeader title="Chat do clã">
        <LoadingState label="Buscando mensagens." variant="social" />
      </Page>
    );
  }

  if (status === 'error') {
    return (
      <Page brandHeader title="Chat do clã">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível abrir o chat"
          text="Verifique a conexão e tente novamente."
          actions={
            <Btn tone="primary" onPress={() => setRetryTick((value) => value + 1)}>
              Tentar novamente
            </Btn>
          }
        />
      </Page>
    );
  }

  if (!clan) {
    return (
      <Page brandHeader title="Chat do clã">
        <EmptyState
          title="Você ainda não tem clã"
          text="Entre em um clã para conversar com o grupo."
          actions={
            <Btn tone="primary" go="clan-discovery">
              Descobrir clãs
            </Btn>
          }
        />
      </Page>
    );
  }

  return (
    <Page brandHeader title={clan.name} scroll={false}>
      {refreshError ? (
        <View style={{ gap: 4 }}>
          <Notice tone="orange" icon="alert">
            Não foi possível atualizar as mensagens.
          </Notice>
          <TextBtn muted onPress={() => void refresh()}>
            Tentar novamente
          </TextBtn>
        </View>
      ) : null}
      {selecting ? (
        <Card tone="flat" padding={10}>
          <Text
            accessibilityLiveRegion="polite"
            style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}
          >
            {selectedMessages.length === 0
              ? 'Nenhuma mensagem selecionada'
              : selectedMessages.length === 1
                ? '1 mensagem selecionada'
                : `${selectedMessages.length} mensagens selecionadas`}
          </Text>
          <Txt variant="tiny" style={{ marginTop: 2 }}>
            Toque nas mensagens para marcar ou desmarcar.
          </Txt>
          <View style={{ marginTop: 8 }}>
            <BtnRow>
              <Btn tone="ghost" disabled={reporting} onPress={cancelSelection}>
                Cancelar
              </Btn>
              <Btn
                tone="primary"
                disabled={selectedMessages.length === 0 || reporting}
                onPress={openReport}
              >
                {`Denunciar (${selectedMessages.length})`}
              </Btn>
            </BtnRow>
          </View>
        </Card>
      ) : null}
      {reportNotice ? (
        <View style={{ gap: 6 }}>
          <Notice tone="orange" icon="alert">
            {reportNotice}
          </Notice>
          <TextBtn onPress={openReport}>Tentar de novo</TextBtn>
        </View>
      ) : null}
      <FlatList
        ref={listRef}
        data={rows}
        extraData={`${selecting}:${selectedIds.join(',')}:${catalogVersionOf(visualCatalog)}`}
        keyExtractor={(item) => item.key}
        renderItem={renderRow}
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 10, paddingBottom: 6 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScroll={(event) => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          atBottom.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 56;
        }}
        scrollEventThrottle={32}
        onContentSizeChange={() => {
          if (!atBottom.current) {
            return;
          }
          scrollToEnd(didInitialScroll.current);
          didInitialScroll.current = true;
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={palette.ink}
            colors={[palette.ink]}
          />
        }
        ListHeaderComponent={
          <Card tone="flat" padding={9}>
            <Row between wrap gap={6}>
              <Txt variant="tiny" style={{ flexShrink: 1, minWidth: 0 }}>
                {clan.members} membros · chat permanente
              </Txt>
              <Badge tone="green">SÓ MEMBROS</Badge>
            </Row>
            {selecting ? null : (
              <Txt variant="tiny" style={{ marginTop: 6 }}>
                Pressione e segure uma mensagem para denunciar.
              </Txt>
            )}
          </Card>
        }
        ListEmptyComponent={
          <Notice tone="blue" icon="chat">
            Nenhuma mensagem ainda. Comece a conversa com o clã.
          </Notice>
        }
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Input
          value={draft}
          onChangeText={(value) => {
            draftRef.current = value;
            setDraft(value);
          }}
          placeholder="Mensagem para o clã"
          maxLength={2000}
          style={{ flex: 1 }}
          returnKeyType="send"
          blurOnSubmit={false}
          onSubmitEditing={send}
        />
        <IconBtn
          icon="send"
          label="Enviar mensagem"
          ink
          disabled={draft.trim().length === 0}
          onPress={send}
        />
      </View>
      <BottomSheetFrame
        visible={reportOpen}
        onClose={() => setReportOpen(false)}
        title="Denunciar mensagens"
        subtitle={`${selectedMessages.length === 1 ? '1 mensagem selecionada' : `${selectedMessages.length} mensagens selecionadas`}. A denúncia é privada; o autor não vê quem denunciou.`}
        accessibilityLabel="Denunciar mensagens"
        footer={
          <ClanReportFooter
            count={selectedMessages.length}
            busy={reporting}
            disabled={reason.trim().length === 0}
            onConfirm={() => void submitReport()}
          />
        }
      >
        <Field label="Motivo">
          <Textarea
            value={reason}
            onChangeText={(value) => {
              setReason(value);
              setReportError(null);
            }}
            maxLength={300}
            placeholder="Descreva o motivo da denúncia"
            autoFocus
          />
        </Field>
        <Txt variant="tiny">{reason.trim().length}/300</Txt>
        {reportError ? (
          <Notice tone="orange" icon="alert">
            {reportError}
          </Notice>
        ) : null}
      </BottomSheetFrame>
    </Page>
  );
}

function ClanRanking() {
  const { palette } = useTheme();
  const { session, primaryFormatId, clan } = useApp();
  const token = session?.accessToken ?? null;
  const { formats, busy: catalogBusy, failed: catalogFailed, retry } = useFormatOptions();
  const [selected, setSelected] = useState<string | null>(null);
  const [result, setResult] = useState<{
    key: string;
    status: 'ready' | 'error';
    data?: ClanRankingData;
  } | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const requestSeq = useRef(0);

  const formatId = useMemo(() => {
    if (selected && formats.some((format) => format.id === selected)) {
      return selected;
    }
    if (primaryFormatId && formats.some((format) => format.id === primaryFormatId)) {
      return primaryFormatId;
    }
    return formats[0]?.id ?? null;
  }, [formats, primaryFormatId, selected]);

  const requestKey = `${formatId ?? 'none'}|${retryTick}`;
  const status: 'idle' | 'loading' | 'ready' | 'error' = !formatId
    ? 'idle'
    : result?.key === requestKey
      ? result.status
      : 'loading';
  const data = result?.key === requestKey ? (result.data ?? null) : null;

  useEffect(() => {
    if (!token || !formatId) {
      return;
    }
    const run = ++requestSeq.current;
    api.clans
      .ranking(token, formatId)
      .then((response) => {
        if (run !== requestSeq.current) {
          return;
        }
        setResult({ key: requestKey, status: 'ready', data: response });
      })
      .catch(() => {
        if (run !== requestSeq.current) {
          return;
        }
        setResult({ key: requestKey, status: 'error' });
      });
  }, [token, formatId, requestKey]);

  const formatName =
    formats.find((format) => format.id === (data?.format_id ?? formatId))?.name ?? 'Formato';
  const list = data?.entries ?? [];

  return (
    <Page brandHeader title="Ranking de clãs">
      <Field label="Esporte e formato">
        <FormatPicker
          formats={formats}
          busy={catalogBusy}
          failed={catalogFailed}
          retry={() => void retry()}
          value={formatId}
          onChange={setSelected}
        />
      </Field>
      {status === 'loading' ? (
        <LoadingState label="Carregando ranking de clãs." variant="cards" />
      ) : null}
      {status === 'error' ? (
        <StateScreen
          icon="wifi-off"
          title="Ranking indisponível"
          text="Não foi possível buscar o ranking deste formato."
          actions={
            <Btn tone="primary" onPress={() => setRetryTick((value) => value + 1)}>
              Tentar novamente
            </Btn>
          }
        />
      ) : null}
      {status === 'ready' ? (
        <>
          <Row between>
            <Txt variant="tiny">
              {formatName} · Temporada {data?.season_code ?? '—'}
            </Txt>
            <Badge>TOP 20</Badge>
          </Row>
          {list.length === 0 ? (
            <EmptyState
              title="Ranking vazio"
              text="Aparece quando os clãs tiverem partidas neste formato."
            />
          ) : (
            <CardList>
              {list.map((item, index) => (
                <ListRow key={`${item.position}-${item.clan_id}`} last={index === list.length - 1}>
                  <Text
                    style={{
                      width: 28,
                      fontWeight: '900',
                      fontVariant: ['tabular-nums'],
                      color: palette.ink,
                    }}
                  >
                    #{item.position}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                      {item.name}
                    </Text>
                    <Text style={{ fontSize: 13, color: palette.muted }}>
                      {item.clan_id === clan?.id ? 'seu clã' : displayClanTag(item.tag)}
                    </Text>
                  </View>
                  <Txt variant="num" style={{ fontSize: 16 }}>
                    {number(item.trophies)}
                  </Txt>
                </ListRow>
              ))}
            </CardList>
          )}
        </>
      ) : null}
      <Notice tone="blue" icon="info">
        O ranking de clãs soma os troféus do formato escolhido na temporada.
      </Notice>
    </Page>
  );
}

function Ranking() {
  const { palette } = useTheme();
  const { session, primaryFormatId, loadRating, clan, visualCatalog, avatar } = useApp();
  const token = session?.accessToken ?? null;
  const { formats, busy: catalogBusy, failed: catalogFailed, retry } = useFormatOptions();
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<'Jogadores' | 'Clãs'>('Jogadores');
  const [result, setResult] = useState<{
    key: string;
    status: 'ready' | 'error';
    entries?: {
      position: number;
      name: string;
      division: string;
      divisionCode?: string;
      divisionProgress?: number | null;
      matches: number;
      avatarUrl?: string | null;
      userId?: string;
    }[];
    myRating?: MyRating | null;
    ratingError?: boolean;
  } | null>(null);
  const [clanResult, setClanResult] = useState<{
    key: string;
    status: 'ready' | 'error';
    data?: ClanRankingData;
  } | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const requestSeq = useRef(0);

  const formatId = useMemo(() => {
    if (selected && formats.some((format) => format.id === selected)) {
      return selected;
    }
    if (primaryFormatId && formats.some((format) => format.id === primaryFormatId)) {
      return primaryFormatId;
    }
    return formats[0]?.id ?? null;
  }, [formats, primaryFormatId, selected]);

  const requestKey = `${formatId ?? 'none'}|${retryTick}`;
  const status: 'idle' | 'loading' | 'ready' | 'error' = !formatId
    ? 'idle'
    : result?.key === requestKey
      ? result.status
      : 'loading';
  const entries = result?.key === requestKey ? (result.entries ?? []) : [];
  const myRating = result?.key === requestKey ? (result.myRating ?? null) : null;
  const ratingError = result?.key === requestKey ? !!result.ratingError : false;
  const myElo = eloFromProgress(
    myRating?.division ?? null,
    myRating?.progress ?? null,
    !!myRating?.provisional,
  );

  useEffect(() => {
    if (!token || !formatId) {
      return;
    }
    const run = ++requestSeq.current;
    Promise.all([
      api.ratings.ranking(token, formatId, 20),
      loadRating(formatId)
        .then((value) => ({ ok: true as const, value }))
        .catch(() => ({ ok: false as const, value: null })),
    ])
      .then(([ranking, mine]) => {
        if (run !== requestSeq.current) {
          return;
        }
        setResult({
          key: requestKey,
          status: 'ready',
          entries: ranking.entries.map((item) => ({
            position: item.position,
            name: item.display_name ?? 'Jogador',
            division: divisionLabel(item.division),
            divisionCode: item.division,
            divisionProgress: item.progress ?? null,
            matches: item.matches_played,
            avatarUrl: avatarUrlForUser({
              userId: item.user_id,
              avatarUrl: item.avatar_url,
              selfUserId: session?.userId,
              selfAvatarUrl: avatar?.avatar_url,
            }),
            userId: item.user_id,
          })),
          myRating: mine.value,
          ratingError: !mine.ok,
        });
      })
      .catch(() => {
        if (run !== requestSeq.current) {
          return;
        }
        setResult({ key: requestKey, status: 'error' });
      });
  }, [token, formatId, requestKey, loadRating, session?.userId, avatar?.avatar_url]);

  const clanRequestKey = `${formatId ?? 'none'}|${retryTick}`;
  const clanStatus: 'idle' | 'loading' | 'ready' | 'error' =
    tab !== 'Clãs'
      ? 'idle'
      : !formatId
        ? 'idle'
        : clanResult?.key === clanRequestKey
          ? clanResult.status
          : 'loading';
  useEffect(() => {
    if (tab !== 'Clãs' || !token || !formatId) {
      return;
    }
    const run = ++requestSeq.current;
    api.clans
      .ranking(token, formatId, 20)
      .then((response) => {
        if (run !== requestSeq.current) {
          return;
        }
        setClanResult({ key: clanRequestKey, status: 'ready', data: response });
      })
      .catch(() => {
        if (run !== requestSeq.current) {
          return;
        }
        setClanResult({ key: clanRequestKey, status: 'error' });
      });
  }, [tab, token, formatId, clanRequestKey]);

  const hasMatches = (myRating?.matches_played ?? 0) > 0;
  const formatName = formats.find((format) => format.id === formatId)?.name ?? 'Formato';
  const clanEntries = clanResult?.key === clanRequestKey ? (clanResult.data?.entries ?? []) : [];
  const myClanEntry = clan ? clanEntries.find((item) => item.clan_id === clan.id) : undefined;
  const art = useEditorialArt('ranking');
  const seasonCode = `T${Math.floor(new Date().getMonth() / 3) + 1}`;

  return (
    <Page brandHeader rightNode={<Muted>{formatName}</Muted>}>
      <View style={{ marginTop: -2 }}>
        <View style={{ minHeight: 148, justifyContent: 'center' }}>
          <View style={{ width: '68%', zIndex: 2, gap: 6 }}>
            <Kicker tone="muted">{`Temporada ${seasonCode} · ELO`}</Kicker>
            <Text
              style={{
                fontFamily: displayFamily,
                fontSize: 48,
                lineHeight: 44,
                letterSpacing: -1,
                textTransform: 'uppercase',
                color: palette.ink,
                includeFontPadding: false,
              }}
            >
              RANKING
            </Text>
            <Text style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}>
              Classificação oficial por ELO e sequência de vitórias.
            </Text>
          </View>
          <Image
            source={art}
            resizeMode="contain"
            style={{ position: 'absolute', right: -22, top: 0, width: 132, height: 150, zIndex: 1 }}
          />
        </View>

        <View style={{ flexDirection: 'row', gap: 12, paddingTop: 4 }}>
          <View
            style={{
              flex: 1,
              borderRadius: 16,
              backgroundColor: palette.surface2,
              padding: 14,
              gap: 2,
            }}
          >
            <Text
              style={{
                fontSize: 11,
                lineHeight: 15,
                fontWeight: '800',
                letterSpacing: 1,
                textTransform: 'uppercase',
                color: palette.muted,
              }}
            >
              Você
            </Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'baseline',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <Text
                style={{
                  fontFamily: displayFamily,
                  fontSize: 32,
                  lineHeight: 34,
                  color: palette.ink,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {myRating?.position ? `#${myRating.position}` : '—'}
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '800', color: palette.ink }}>
                {`${myRating?.matches_played ?? 0} partidas`}
              </Text>
            </View>
            <Text numberOfLines={1} style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}>
              {ratingError
                ? 'Posição indisponível'
                : hasMatches
                  ? `${myElo.label}`
                  : 'Sem partidas neste formato'}
            </Text>
          </View>

          <View
            style={{
              flex: 1,
              borderRadius: 16,
              backgroundColor: palette.surface2,
              padding: 14,
              gap: 2,
            }}
          >
            <Text
              style={{
                fontSize: 11,
                lineHeight: 15,
                fontWeight: '800',
                letterSpacing: 1,
                textTransform: 'uppercase',
                color: palette.muted,
              }}
            >
              Seu clã
            </Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'baseline',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <Text
                numberOfLines={1}
                style={{
                  fontFamily: displayFamily,
                  fontSize: 32,
                  lineHeight: 34,
                  color: palette.ink,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {myClanEntry ? `#${myClanEntry.position}` : '—'}
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '800', color: palette.ink }}>
                {clan ? `${number(clan.trophies)} troféus` : 'Sem clã'}
              </Text>
            </View>
            <Text numberOfLines={1} style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}>
              {clan?.name ?? 'Entre em um clã para competir'}
            </Text>
          </View>
        </View>
      </View>

      {formats.length > 1 ? (
        <ChipRow>
          {formats.map((format) => (
            <Chip
              key={format.id}
              on={format.id === formatId}
              onPress={() => setSelected(format.id)}
              accessibilityLabel={`Ranking de ${format.name}`}
            >
              {format.name}
            </Chip>
          ))}
        </ChipRow>
      ) : catalogBusy ? (
        <Text style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}>
          Carregando formatos…
        </Text>
      ) : catalogFailed ? (
        <TextBtn onPress={() => void retry()}>Tentar carregar formatos</TextBtn>
      ) : null}

      <View
        style={{
          flexDirection: 'row',
          gap: 24,
          borderBottomWidth: 1,
          borderBottomColor: palette.line,
        }}
      >
        {(['Jogadores', 'Clãs'] as const).map((item) => {
          const active = tab === item;
          return (
            <Pressable
              key={item}
              onPress={() => setTab(item)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => ({
                paddingBottom: 10,
                borderBottomWidth: 2,
                borderBottomColor: active ? palette.ink : 'transparent',
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text
                style={{
                  fontSize: 14,
                  lineHeight: 19,
                  fontWeight: active ? '800' : '500',
                  color: active ? palette.ink : palette.muted,
                }}
              >
                {item}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {tab === 'Jogadores' ? (
        status === 'loading' ? (
          <LoadingState label="Carregando ranking." variant="cards" />
        ) : status === 'error' ? (
          <StateScreen
            icon="wifi-off"
            title="Ranking indisponível"
            text="Não foi possível buscar o ranking deste formato."
            actions={
              <Btn tone="primary" onPress={() => setRetryTick((value) => value + 1)}>
                Tentar novamente
              </Btn>
            }
          />
        ) : entries.length === 0 ? (
          <EmptyState
            title="Ranking vazio"
            text="Jogadores aparecem aqui depois das primeiras partidas ranqueadas neste formato."
          />
        ) : (
          <View style={{ borderBottomWidth: 1, borderBottomColor: palette.line }}>
            {entries.map((item) => {
              const mine = myRating?.position === item.position;
              const elo = eloFromProgress(
                item.divisionCode ?? item.division,
                item.divisionProgress ?? null,
              );
              return (
                <View
                  key={item.position}
                  style={{
                    paddingVertical: 12,
                    paddingHorizontal: mine ? 12 : 0,
                    marginHorizontal: mine ? -12 : 0,
                    borderTopWidth: 1,
                    borderTopColor: palette.line,
                    borderLeftWidth: mine ? 4 : 0,
                    borderLeftColor: mine ? palette.ink : 'transparent',
                    backgroundColor: mine ? palette.surface2 : 'transparent',
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    <Text
                      style={{
                        width: 34,
                        fontFamily: displayFamily,
                        fontSize: 20,
                        lineHeight: 22,
                        color: mine ? palette.ink : palette.muted,
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {`#${String(item.position).padStart(2, '0')}`}
                    </Text>
                    <PlayerAvatar
                      size={34}
                      avatarUrl={item.avatarUrl}
                      identity={identityFromSeed(item.userId ?? item.name)}
                      catalog={visualCatalog}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        numberOfLines={1}
                        style={{
                          fontSize: 14.5,
                          lineHeight: 20,
                          fontWeight: '800',
                          color: palette.ink,
                        }}
                      >
                        {mine ? `${item.name} (Você)` : item.name}
                      </Text>
                      <Text
                        style={{
                          fontSize: 12.5,
                          lineHeight: 17,
                          color: palette.muted,
                          fontVariant: ['tabular-nums'],
                        }}
                      >
                        {`${elo.label} · ${item.matches} partidas`}
                      </Text>
                      {elo.barPercent != null ? (
                        <View
                          style={{
                            marginTop: 4,
                            height: 3,
                            borderRadius: 2,
                            backgroundColor: palette.line,
                            overflow: 'hidden',
                          }}
                        >
                          <View
                            style={{
                              width: `${elo.barPercent}%`,
                              height: 3,
                              backgroundColor: palette.lime,
                            }}
                          />
                        </View>
                      ) : null}
                    </View>
                  </View>
                  <Text
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: '700',
                      color: palette.muted,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {`${item.matches} jogos`}
                  </Text>
                </View>
              );
            })}
          </View>
        )
      ) : clanStatus === 'loading' ? (
        <LoadingState label="Carregando ranking de clãs." variant="cards" />
      ) : clanStatus === 'error' ? (
        <StateScreen
          icon="wifi-off"
          title="Ranking de clãs indisponível"
          text="Não foi possível buscar o ranking de clãs deste formato."
          actions={
            <Btn tone="primary" onPress={() => setRetryTick((value) => value + 1)}>
              Tentar novamente
            </Btn>
          }
        />
      ) : clanEntries.length === 0 ? (
        <EmptyState
          title="Nenhum clã ranqueado"
          text="Clãs aparecem aqui quando tiverem partidas neste formato."
          actions={
            <Btn tone="primary" go="clan-ranking">
              Abrir ranking de clãs
            </Btn>
          }
        />
      ) : (
        <View style={{ borderBottomWidth: 1, borderBottomColor: palette.line }}>
          {clanEntries.map((item) => {
            const mine = clan?.id === item.clan_id;
            return (
              <View
                key={`${item.position}-${item.clan_id}`}
                style={{
                  paddingVertical: 12,
                  paddingHorizontal: mine ? 12 : 0,
                  marginHorizontal: mine ? -12 : 0,
                  borderTopWidth: 1,
                  borderTopColor: palette.line,
                  borderLeftWidth: mine ? 4 : 0,
                  borderLeftColor: mine ? palette.ink : 'transparent',
                  backgroundColor: mine ? palette.surface2 : 'transparent',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  <Text
                    style={{
                      width: 34,
                      fontFamily: displayFamily,
                      fontSize: 20,
                      lineHeight: 22,
                      color: mine ? palette.ink : palette.muted,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {`#${String(item.position).padStart(2, '0')}`}
                  </Text>
                  <View
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 10,
                      backgroundColor: mine ? palette.ink : palette.surface2,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Icon name="shield" size={16} color={mine ? palette.onInk : palette.ink} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 14.5,
                        lineHeight: 20,
                        fontWeight: '800',
                        color: palette.ink,
                      }}
                    >
                      {mine ? `${item.name} (Seu clã)` : item.name}
                    </Text>
                    <Text style={{ fontSize: 12.5, lineHeight: 17, color: palette.muted }}>
                      {displayClanTag(item.tag)}
                    </Text>
                  </View>
                </View>
                <Text
                  style={{
                    fontSize: 13,
                    lineHeight: 17,
                    fontWeight: '800',
                    color: palette.ink,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {`${number(item.trophies)} troféus`}
                </Text>
              </View>
            );
          })}
        </View>
      )}
    </Page>
  );
}

type ClanInviteBlock = {
  text: string;
  showClan?: boolean;
  hideActions?: boolean;
  retryable?: boolean;
};

function Notifications() {
  const { palette } = useTheme();
  const nav = useNav();
  const {
    session,
    notifications,
    unreadNotifications,
    loadNotifications,
    markNotificationRead,
    markAllNotificationsRead,
    loadClan,
  } = useApp();
  const token = session?.accessToken ?? null;
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [invites, setInvites] = useState<ClanInviteData[]>([]);
  const [invitesFailed, setInvitesFailed] = useState(false);
  const [inviteBusy, setInviteBusy] = useState<string | null>(null);
  const [inviteBusyAction, setInviteBusyAction] = useState<'accept' | 'decline' | null>(null);
  const [inviteErrors, setInviteErrors] = useState<Record<string, string>>({});
  const [inviteBlocks, setInviteBlocks] = useState<Record<string, ClanInviteBlock>>({});
  const [joined, setJoined] = useState<{ id: string; clanName: string }[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const inviteLock = useRef<string | null>(null);
  const refreshingLock = useRef(false);
  const mounted = useRef(true);
  const actionsLocked = inviteBusy !== null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const loadInvites = useCallback(async () => {
    if (!token) {
      return;
    }
    try {
      const result = await api.clans.receivedInvites(token);
      if (mounted.current) {
        setInvites(result.invites);
        setInvitesFailed(false);
      }
    } catch {
      if (mounted.current) {
        setInvitesFailed(true);
      }
    }
  }, [token]);

  useEffect(() => {
    let active = true;
    const invitesRequest = token
      ? api.clans.receivedInvites(token).then((result) => result.invites)
      : Promise.resolve<ClanInviteData[]>([]);
    Promise.allSettled([loadNotifications(), invitesRequest]).then(([feed, inviteResult]) => {
      if (!active) {
        return;
      }
      if (inviteResult.status === 'fulfilled') {
        setInvites(inviteResult.value);
        setInvitesFailed(false);
      } else {
        setInvitesFailed(true);
      }
      setFailed(feed.status === 'rejected');
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [loadNotifications, token]);

  const retry = () => {
    setLoading(true);
    setFailed(false);
    setInvitesFailed(false);
    Promise.allSettled([loadNotifications(), loadInvites()]).then(([feed]) => {
      if (!mounted.current) {
        return;
      }
      setFailed(feed.status === 'rejected');
      setLoading(false);
    });
  };

  // Pull-to-refresh mantém a lista atual na tela enquanto busca; só o indicador
  // nativo aparece. Em falha, o conteúdo anterior continua visível.
  const refresh = async () => {
    if (refreshingLock.current) {
      return;
    }
    refreshingLock.current = true;
    setRefreshing(true);
    try {
      const [feed] = await Promise.allSettled([loadNotifications(), loadInvites()]);
      if (mounted.current) {
        setFailed(feed.status === 'rejected');
      }
    } finally {
      refreshingLock.current = false;
      if (mounted.current) {
        setRefreshing(false);
      }
    }
  };

  const clearInviteState = (inviteId: string) => {
    setInviteErrors((current) => {
      const next = { ...current };
      delete next[inviteId];
      return next;
    });
    setInviteBlocks((current) => {
      const next = { ...current };
      delete next[inviteId];
      return next;
    });
  };

  const blockInvite = (inviteId: string, block: ClanInviteBlock) => {
    setInviteErrors((current) => {
      const next = { ...current };
      delete next[inviteId];
      return next;
    });
    setInviteBlocks((current) => ({ ...current, [inviteId]: block }));
  };

  const dropInvite = (inviteId: string) => {
    setInvites((current) => current.filter((item) => item.id !== inviteId));
    clearInviteState(inviteId);
  };

  const markInviteNotificationRead = (inviteId: string) => {
    const item = notifications.find(
      (notification) =>
        (notification.data?.clan_invite_id ?? notification.data?.invite_id) === inviteId &&
        !notification.read_at,
    );
    if (item) {
      markNotificationRead(item.id).catch(() => undefined);
    }
  };

  const accept = async (invite: ClanInviteData) => {
    if (!token || inviteLock.current) {
      return;
    }
    inviteLock.current = invite.id;
    setInviteBusy(invite.id);
    setInviteBusyAction('accept');
    clearInviteState(invite.id);
    try {
      const updated = await api.clans.acceptInvite(token, invite.id);
      if (!mounted.current) {
        return;
      }
      const clanName = updated.name || invite.clan_name;
      setInvites((current) => current.filter((item) => item.id !== invite.id));
      setJoined((current) => [...current, { id: invite.id, clanName }]);
      markInviteNotificationRead(invite.id);
      AccessibilityInfo.announceForAccessibility(`Você entrou no clã ${clanName}`);
      try {
        await loadClan();
      } catch {
        // O perfil do clã refaz a leitura quando aberto.
      }
      loadNotifications().catch(() => undefined);
    } catch (cause) {
      if (!mounted.current) {
        return;
      }
      const code = apiErrorCode(cause);
      if (code === 'already_in_clan') {
        blockInvite(invite.id, { text: 'Você já está em um clã.', showClan: true });
      } else if (code === 'clan_full') {
        blockInvite(invite.id, { text: 'O clã está cheio.' });
      } else if (code === 'clan_cooldown') {
        blockInvite(invite.id, {
          text: 'Você saiu de um clã há pouco. Tente novamente mais tarde.',
          retryable: true,
        });
      } else if (code === 'invite_expired') {
        blockInvite(invite.id, { text: 'Este convite expirou.', hideActions: true });
      } else if (code === 'invite_not_pending') {
        blockInvite(invite.id, {
          text: 'Este convite não está mais disponível.',
          hideActions: true,
        });
      } else if (code === 'invite_not_found' || code === 'not_found') {
        dropInvite(invite.id);
        nav.toast('Este convite não está mais disponível.');
      } else {
        setInviteErrors((current) => ({
          ...current,
          [invite.id]: 'Não foi possível aceitar. Tente de novo.',
        }));
      }
    } finally {
      inviteLock.current = null;
      if (mounted.current) {
        setInviteBusy(null);
        setInviteBusyAction(null);
      }
    }
  };

  const decline = async (invite: ClanInviteData) => {
    if (!token || inviteLock.current) {
      return;
    }
    inviteLock.current = invite.id;
    setInviteBusy(invite.id);
    setInviteBusyAction('decline');
    clearInviteState(invite.id);
    try {
      await api.clans.declineInvite(token, invite.id);
      if (!mounted.current) {
        return;
      }
      dropInvite(invite.id);
      markInviteNotificationRead(invite.id);
      AccessibilityInfo.announceForAccessibility('Convite recusado');
    } catch (cause) {
      if (!mounted.current) {
        return;
      }
      const code = apiErrorCode(cause);
      if (
        code === 'invite_expired' ||
        code === 'invite_not_pending' ||
        code === 'invite_not_found' ||
        code === 'not_found'
      ) {
        dropInvite(invite.id);
        nav.toast('Este convite não está mais disponível.');
      } else {
        setInviteErrors((current) => ({
          ...current,
          [invite.id]: 'Não foi possível recusar. Tente de novo.',
        }));
      }
    } finally {
      inviteLock.current = null;
      if (mounted.current) {
        setInviteBusy(null);
        setInviteBusyAction(null);
      }
    }
  };

  const open = (item: Notification) => {
    if (!item.read_at) {
      markNotificationRead(item.id).catch(() => undefined);
    }
    const data = item.data ?? {};
    const matchId = typeof data.match_id === 'string' ? data.match_id : undefined;
    if (item.kind.includes('booking')) {
      nav.go('booking-history');
      return;
    }
    if (item.kind.startsWith('moderation')) {
      nav.go('moderation-status');
      return;
    }
    if (item.kind.includes('result')) {
      nav.go('result-review', matchId ? { matchId } : undefined);
      return;
    }
    // Convite de clã é tratado antes de `invite`: ele tem ação própria na
    // seção "Convites de clã" e nunca deve abrir o convite de lobby.
    if (item.kind.includes('clan')) {
      if (item.kind.includes('invite')) {
        return;
      }
      nav.go('clan');
      return;
    }
    if (item.kind.includes('invite')) {
      const inviteId =
        typeof data.invite_id === 'string'
          ? data.invite_id
          : typeof data.id === 'string'
            ? data.id
            : undefined;
      nav.go('lobby-invite-received', inviteId ? { inviteId } : undefined);
      return;
    }
    if (item.kind.includes('match') || item.kind.includes('lobby')) {
      nav.go('lobby-detail', matchId ? { matchId } : undefined);
      return;
    }
    // Fallback para `kind`/`data` conhecidos que não caíram nas regras acima
    // (ex.: `friend_accepted`). `notifications` é a própria central: não navega.
    const route = notificationRouteFor({ ...data, kind: item.kind });
    if (route && route.screen !== 'notifications') {
      nav.go(route.screen, Object.keys(route.params).length ? route.params : undefined);
    }
  };

  if (loading) {
    return (
      <Page brandHeader title="Notificações">
        <LoadingState label="Buscando notificações." variant="list" />
      </Page>
    );
  }

  if (failed && invitesFailed) {
    return (
      <Page brandHeader title="Notificações">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar as notificações"
          text="Verifique a conexão e tente novamente. Seu histórico continua salvo."
          actions={
            <Btn tone="primary" onPress={retry}>
              Tentar novamente
            </Btn>
          }
        />
      </Page>
    );
  }

  if (!notifications.length && !invites.length && !joined.length && !invitesFailed && !failed) {
    return (
      <Page
        title="Notificações"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={palette.ink}
            colors={[palette.ink]}
          />
        }
      >
        <EmptyState
          title="Nenhuma notificação"
          text="Prazos, reservas, convites e resultados aparecem aqui."
        />
      </Page>
    );
  }

  return (
    <Page
      title="Notificações"
      sub={unreadNotifications > 0 ? `${unreadNotifications} não lidas` : 'Tudo em dia'}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void refresh()}
          tintColor={palette.ink}
          colors={[palette.ink]}
        />
      }
    >
      <Row between>
        <Txt variant="h3">Convites de clã{invites.length > 0 ? ` (${invites.length})` : ''}</Txt>
        {invitesFailed ? (
          <TextBtn muted onPress={() => void loadInvites()}>
            Tentar novamente
          </TextBtn>
        ) : null}
      </Row>
      {invitesFailed ? (
        <Notice tone="orange" icon="alert">
          Não foi possível carregar os convites de clã.
        </Notice>
      ) : null}
      {!invitesFailed && invites.length === 0 && joined.length === 0 ? (
        <Card>
          <Txt variant="tiny">Nenhum convite de clã no momento.</Txt>
        </Card>
      ) : null}
      {joined.map((item) => (
        <Card key={`joined-${item.id}`}>
          <Txt variant="sub">Você entrou no clã {item.clanName}.</Txt>
          <Row style={{ marginTop: 8 }}>
            <Btn tone="primary" small block={false} onPress={() => nav.go('clan')}>
              Abrir clã
            </Btn>
          </Row>
        </Card>
      ))}
      {invites.length > 0 ? (
        <CardList>
          {invites.map((invite, index) => {
            const inviter = invite.inviter_display_name ?? 'Jogador';
            const expiry = inviteExpiryLabel(invite.expires_at);
            const blocked = inviteBlocks[invite.id];
            const rowError = inviteErrors[invite.id];
            const busy = inviteBusy === invite.id;
            return (
              <ListRow key={invite.id} last={index === invites.length - 1}>
                <IdentityBadge
                  size={34}
                  identity={identityFromSeed(invite.inviter_id)}
                  palette={palette}
                />
                <View style={{ flex: 1, gap: 6 }}>
                  <Text
                    numberOfLines={3}
                    style={{ fontSize: 14, lineHeight: 19, fontWeight: '800', color: palette.ink }}
                  >
                    {`${inviter} convidou você para o clã ${invite.clan_name}`}
                  </Text>
                  <Txt variant="tiny">{expiry ?? 'Convite válido por 7 dias.'}</Txt>
                  {blocked ? (
                    <Txt variant="tiny" color="red">
                      {blocked.text}
                    </Txt>
                  ) : null}
                  {rowError ? (
                    <Txt variant="tiny" color="red">
                      {rowError}
                    </Txt>
                  ) : null}
                  {blocked?.showClan ? (
                    <TextBtn onPress={() => nav.go('clan')}>Ver meu clã</TextBtn>
                  ) : null}
                  {!blocked || !blocked.hideActions ? (
                    <BtnRow>
                      <Btn
                        tone="primary"
                        small
                        disabled={actionsLocked || (!!blocked && !blocked.retryable)}
                        onPress={() => void accept(invite)}
                      >
                        {busy && inviteBusyAction === 'accept' ? 'Aceitando.' : 'Aceitar'}
                      </Btn>
                      <Btn
                        tone="ghost"
                        small
                        disabled={actionsLocked}
                        onPress={() => void decline(invite)}
                      >
                        {busy && inviteBusyAction === 'decline' ? 'Recusando.' : 'Recusar'}
                      </Btn>
                    </BtnRow>
                  ) : null}
                </View>
              </ListRow>
            );
          })}
        </CardList>
      ) : null}

      {failed && notifications.length === 0 ? (
        <View style={{ gap: 6 }}>
          <Notice tone="orange" icon="alert">
            Não foi possível carregar o restante das notificações.
          </Notice>
          <TextBtn onPress={retry}>Tentar novamente</TextBtn>
        </View>
      ) : null}

      {notifications.length > 0 ? (
        <>
          <Row between>
            <Txt variant="tiny">Recentes</Txt>
            {unreadNotifications > 0 ? (
              <TextBtn onPress={() => markAllNotificationsRead().catch(() => undefined)}>
                Marcar lidas
              </TextBtn>
            ) : (
              <Txt variant="tiny">Sem pendências</Txt>
            )}
          </Row>
          {failed ? (
            <Notice tone="orange" icon="alert">
              Algumas notificações não carregaram.
            </Notice>
          ) : null}
          <CardList>
            {notifications.map((item, index) => {
              const unread = !item.read_at;
              const decision =
                item.kind === 'moderation_appeal_result' && typeof item.data?.decision === 'string'
                  ? item.data.decision
                  : null;
              const decisionLabel = appealDecisionLabel(decision);
              return (
                <ListRow
                  key={item.id}
                  last={index === notifications.length - 1}
                  onPress={() => open(item)}
                >
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: unread ? palette.lime : palette.lineStrong,
                    }}
                  />
                  <View style={{ flex: 1 }}>
                    <Row between>
                      <Text
                        style={{ flex: 1, fontSize: 14, fontWeight: '800', color: palette.ink }}
                      >
                        {item.title}
                      </Text>
                      <Txt variant="tiny">{shortDateTime(item.created_at)}</Txt>
                    </Row>
                    <Text
                      numberOfLines={3}
                      style={{ fontSize: 13, color: palette.muted, marginTop: 2 }}
                    >
                      {item.body}
                    </Text>
                    {decisionLabel ? (
                      <View style={{ marginTop: 6 }}>
                        <Badge tone={decision === 'ACCEPTED' ? 'green' : 'red'}>
                          {decisionLabel}
                        </Badge>
                      </View>
                    ) : null}
                  </View>
                  {unread ? <Badge tone="lime">NOVA</Badge> : null}
                </ListRow>
              );
            })}
          </CardList>
        </>
      ) : null}
    </Page>
  );
}

let moderationDraftMessageIds: string[] = [];

const REPORT_CATEGORIES: { code: string; label: string; sub: string }[] = [
  { code: 'HARASSMENT', label: 'Assédio', sub: 'Ofensas, perseguição ou hostilidade' },
  { code: 'HATE', label: 'Discurso de ódio', sub: 'Ataque a grupo ou pessoa' },
  { code: 'THREAT', label: 'Ameaça', sub: 'Risco à segurança' },
  { code: 'SEXUAL', label: 'Conteúdo sexual', sub: 'Sem consentimento ou impróprio' },
  { code: 'SPAM', label: 'Spam', sub: 'Divulgação repetida ou golpe' },
  { code: 'OTHER', label: 'Outro', sub: 'Outra violação das regras' },
];

function reportCategoryLabel(code: string): string {
  return REPORT_CATEGORIES.find((item) => item.code === code)?.label ?? 'Outro';
}

function moderationStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    OPEN: 'Em análise',
    RECEIVED: 'Recebida',
    TRIAGE: 'Em triagem',
    UNDER_REVIEW: 'Em análise',
    RESOLVED: 'Decidida',
    CLOSED: 'Encerrada',
    DECIDED: 'Decidida',
    REJECTED: 'Não procede',
    ACTIVE: 'Ativa',
    REVOKED: 'Revogada',
    EXPIRED: 'Expirada',
    PENDING: 'Pendente',
    APPROVED: 'Aprovado',
  };
  return labels[status] ?? status.replaceAll('_', ' ');
}

function moderationActionLabel(actionType: string): string {
  const labels: Record<string, string> = {
    WARNING: 'Advertência',
    RESTRICT_RANKED: 'Restrição da fila ranqueada',
    SUSPEND_TEMP: 'Suspensão temporária',
    RESTRICTION: 'Restrição temporária',
    SUSPENSION: 'Suspensão',
    BAN: 'Banimento',
    MUTE: 'Silenciamento',
  };
  return labels[actionType] ?? actionType.replaceAll('_', ' ');
}

function appealDecisionLabel(decision: string | null): string | null {
  if (decision === 'ACCEPTED') {
    return 'RECURSO ACEITO';
  }
  if (decision === 'REJECTED') {
    return 'RECURSO REJEITADO';
  }
  return null;
}

function ReportProfile() {
  const nav = useNav();
  const { session, matches, queue, matchedEntry } = useApp();
  const targetUserId = typeof nav.params.userId === 'string' ? nav.params.userId : null;
  const targetName = typeof nav.params.name === 'string' ? nav.params.name : 'Jogador';
  const lobbyId =
    (typeof nav.params.lobbyId === 'string' && nav.params.lobbyId) ||
    matches.find((match) => match.lobby_id)?.lobby_id ||
    lobbyIdFromQueue(queue, matchedEntry) ||
    null;
  const [category, setCategory] = useState('HARASSMENT');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const attached = moderationDraftMessageIds;
  const canSubmit = !!session && !!targetUserId && !!lobbyId && description.trim().length > 0;

  const submit = async () => {
    if (!session || !targetUserId || !lobbyId) {
      return;
    }
    if (!description.trim()) {
      nav.toast('Descreva o que aconteceu para enviar a denúncia.');
      return;
    }
    setBusy(true);
    try {
      const report = await api.moderation.createReport(session.accessToken, {
        target_user_id: targetUserId,
        lobby_id: lobbyId,
        category,
        description: description.trim(),
        message_ids: attached,
      });
      moderationDraftMessageIds = [];
      nav.replace('moderation-status', { reportId: report.id });
      nav.toast('Denúncia enviada. A triagem é interna.');
    } catch (error) {
      const messages: Record<string, string> = {
        forbidden: 'Você não pode denunciar este jogador neste lobby.',
        invalid_target: 'Jogador inválido.',
        report_exists: 'Já existe uma denúncia sua para este caso.',
        invalid_messages: 'As mensagens anexadas não pertencem a este lobby.',
        rate_limited: 'Muitas denúncias em pouco tempo. Aguarde.',
      };
      nav.toast(
        error instanceof ApiError
          ? (messages[error.code] ?? 'Não foi possível enviar a denúncia.')
          : 'Não foi possível enviar a denúncia.',
      );
    } finally {
      setBusy(false);
    }
  };

  if (!targetUserId) {
    return (
      <Page brandHeader title="Denunciar jogador">
        <StateScreen
          icon="shield"
          title="Escolha o jogador"
          text="Abra o perfil do jogador que você quer denunciar. A denúncia precisa de um alvo e de um lobby em comum."
          actions={
            <Btn tone="primary" go="friends">
              Ver amigos
            </Btn>
          }
        />
      </Page>
    );
  }

  if (!lobbyId) {
    return (
      <Page brandHeader title="Denunciar jogador">
        <StateScreen
          icon="users"
          title="Escolha um lobby"
          text="Abra a denúncia pelo perfil do jogador de um lobby em comum."
          actions={
            <>
              <Btn tone="primary" go="matches">
                Ver partidas
              </Btn>
              <Btn tone="ghost" onPress={() => nav.go('queue', { mode: 'casual' })}>
                Buscar partida
              </Btn>
            </>
          }
        />
      </Page>
    );
  }

  return (
    <Page brandHeader title="Denunciar jogador">
      <Txt variant="lead">{targetName} · contexto do lobby</Txt>
      <Card>
        <Txt variant="h3">Categoria</Txt>
        <ChipRow style={{ marginTop: 8 }}>
          {REPORT_CATEGORIES.map((item) => (
            <Chip
              key={item.code}
              on={category === item.code}
              onPress={() => setCategory(item.code)}
            >
              {item.label}
            </Chip>
          ))}
        </ChipRow>
        <Txt variant="tiny" style={{ marginTop: 8 }}>
          {REPORT_CATEGORIES.find((item) => item.code === category)?.sub}
        </Txt>
      </Card>
      <Btn
        tone="ghost"
        icon="chat"
        onPress={() =>
          nav.go('report-message', {
            userId: targetUserId,
            name: targetName,
            lobbyId,
          })
        }
      >
        Selecionar mensagens
      </Btn>
      {attached.length ? (
        <Notice tone="blue" icon="chat">
          {attached.length} mensagem(ns) anexada(s) como contexto.
        </Notice>
      ) : (
        <Notice tone="blue" icon="info">
          Você pode anexar até 5 mensagens do lobby. Sem fotos ou mídia.
        </Notice>
      )}
      <Field label="Contexto (obrigatório)">
        <Textarea
          value={description}
          onChangeText={setDescription}
          maxLength={2000}
          placeholder="Explique o que aconteceu. Até 2.000 caracteres."
        />
      </Field>
      <Row between>
        <Txt variant="tiny">Mínimo 1 caractere</Txt>
        <Txt variant="tiny">{description.length} / 2.000</Txt>
      </Row>
      <Notice tone="blue" icon="shield">
        A denúncia é privada. O alvo não vê quem denunciou; não há punição automática.
      </Notice>
      <Btn tone="primary" onPress={submit} disabled={!canSubmit || busy}>
        {busy ? 'Enviando…' : 'Enviar denúncia'}
      </Btn>
    </Page>
  );
}

function ReportMessage() {
  const { palette, dark } = useTheme();
  const nav = useNav();
  const { session, matches } = useApp();
  const lobbyId =
    (typeof nav.params.lobbyId === 'string' && nav.params.lobbyId) ||
    matches.find((match) => match.lobby_id)?.lobby_id ||
    null;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selected, setSelected] = useState<string[]>(moderationDraftMessageIds);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!session || !lobbyId) {
      return;
    }
    let active = true;
    api.chat
      .list(session.accessToken, lobbyId)
      .then((result) => {
        if (active) {
          setMessages(result.messages.slice(-20));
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
  }, [session, lobbyId]);

  const toggle = (messageId: string) => {
    if (selected.includes(messageId)) {
      setSelected((current) => current.filter((value) => value !== messageId));
      return;
    }
    if (selected.length >= 5) {
      nav.toast('Selecione no máximo 5 mensagens.');
      return;
    }
    setSelected((current) => [...current, messageId]);
  };

  const attach = () => {
    moderationDraftMessageIds = selected;
    nav.back();
  };

  if (!session) {
    return (
      <Page brandHeader title="Selecionar mensagens">
        <StateScreen
          icon="lock"
          title="Entre na sua conta"
          text="As mensagens do lobby são privadas e só podem ser anexadas por participantes autenticados."
          actions={
            <Btn tone="primary" back>
              Voltar
            </Btn>
          }
        />
      </Page>
    );
  }

  if (!lobbyId) {
    return (
      <Page brandHeader title="Selecionar mensagens">
        <StateScreen
          icon="chat"
          title="Lobby não informado"
          text="Abra a denúncia pelo perfil do jogador dentro de um lobby em comum."
          actions={
            <Btn tone="primary" back>
              Voltar
            </Btn>
          }
        />
      </Page>
    );
  }

  if (loading) {
    return (
      <Page brandHeader title="Selecionar mensagens">
        <LoadingState label="Buscando mensagens do lobby." variant="list" />
      </Page>
    );
  }

  if (failed) {
    return (
      <Page brandHeader title="Selecionar mensagens">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar as mensagens"
          text="Verifique a conexão e tente novamente."
          actions={
            <Btn tone="primary" back>
              Voltar
            </Btn>
          }
        />
      </Page>
    );
  }

  if (!messages.length) {
    return (
      <Page brandHeader title="Selecionar mensagens">
        <EmptyState
          title="Nenhuma mensagem no lobby"
          text="Você ainda pode descrever o ocorrido no campo de contexto da denúncia."
          actions={
            <Btn tone="primary" back>
              Voltar à denúncia
            </Btn>
          }
        />
      </Page>
    );
  }

  return (
    <Page brandHeader title="Selecionar mensagens">
      <Txt variant="lead">
        Escolha até 5 mensagens. A triagem é interna e usa apenas o contexto selecionado; não há
        upload de mídia.
      </Txt>
      <CardList>
        {messages.map((message, index) => {
          const checked = selected.includes(message.id);
          const mine = message.sender_id === session?.userId;
          return (
            <ListRow
              key={message.id}
              last={index === messages.length - 1}
              onPress={() => toggle(message.id)}
            >
              <View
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
                      fontSize: 12,
                      fontWeight: '900',
                    }}
                  >
                    ✓
                  </Text>
                ) : null}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                  {mine ? 'Você' : 'Jogador'}
                </Text>
                <Text style={{ fontSize: 13, color: palette.muted, marginTop: 2 }}>
                  {shortDateTime(message.created_at)} · {message.body}
                </Text>
              </View>
            </ListRow>
          );
        })}
      </CardList>
      <Row between>
        <Txt variant="tiny">{selected.length} de 5 selecionadas</Txt>
        <Badge tone="blue">CONTEXTO DO LOBBY</Badge>
      </Row>
      <Btn tone="primary" onPress={attach} disabled={selected.length === 0}>
        Anexar à denúncia
      </Btn>
    </Page>
  );
}

function ModerationStatus() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session } = useApp();
  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [actions, setActions] = useState<ModerationAction[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [appealActionId, setAppealActionId] = useState<string | null>(null);
  const [appealText, setAppealText] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!session) {
      return;
    }
    const [reportResult, actionResult] = await Promise.all([
      api.moderation.listMyReports(session.accessToken),
      api.moderation.listMyActions(session.accessToken),
    ]);
    setReports(reportResult.reports);
    setActions(actionResult.actions);
  }, [session]);

  useEffect(() => {
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh()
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
  }, [refresh]);

  const retry = () => {
    setLoading(true);
    setFailed(false);
    refresh()
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  };

  const submitAppeal = async () => {
    if (!session || !appealActionId) {
      return;
    }
    if (!appealText.trim()) {
      nav.toast('Explique o motivo do recurso.');
      return;
    }
    setBusy(true);
    try {
      await api.moderation.appeal(session.accessToken, appealActionId, appealText.trim());
      nav.toast('Recurso enviado.');
      setAppealActionId(null);
      setAppealText('');
      await refresh();
    } catch (error) {
      const messages: Record<string, string> = {
        not_found: 'Medida não encontrada.',
        appeal_exists: 'Você já enviou um recurso para esta medida.',
        appeal_window_closed: 'O prazo para recorrer desta medida terminou.',
        forbidden: 'Você não pode recorrer desta medida.',
      };
      nav.toast(
        error instanceof ApiError
          ? (messages[error.code] ?? 'Não foi possível enviar o recurso.')
          : 'Não foi possível enviar o recurso.',
      );
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <Page brandHeader title="Moderação">
        <LoadingState label="Buscando suas denúncias e medidas." variant="list" />
      </Page>
    );
  }

  if (failed) {
    return (
      <Page brandHeader title="Moderação">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar a moderação"
          text="Verifique a conexão e tente novamente. Seu histórico continua salvo."
          actions={
            <Btn tone="primary" onPress={retry}>
              Tentar novamente
            </Btn>
          }
        />
      </Page>
    );
  }

  if (!reports.length && !actions.length) {
    return (
      <Page brandHeader title="Moderação">
        <EmptyState
          title="Nenhuma denúncia ou medida"
          text="Suas denúncias e medidas aparecem aqui. A triagem não é exposta."
        />
      </Page>
    );
  }

  const appealAction = actions.find((item) => item.id === appealActionId) ?? null;

  return (
    <Page brandHeader title="Moderação">
      <Txt variant="lead">
        Acompanhe apenas status, categoria, data e decisão. Prioridade, severidade e quem denunciou
        não são expostos.
      </Txt>
      {actions.length ? (
        <>
          <Row between>
            <Txt variant="h3">Medidas</Txt>
            <Badge tone="blue">{actions.length}</Badge>
          </Row>
          <CardList>
            {actions.map((action, index) => {
              const canAppeal =
                action.status !== 'REVOKED' && action.status !== 'EXPIRED' && !action.revoked_at;
              return (
                <ListRow key={action.id} last={index === actions.length - 1}>
                  <View style={{ flex: 1 }}>
                    <Row between>
                      <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                        {moderationActionLabel(action.action_type)}
                      </Text>
                      <Badge tone={action.status === 'ACTIVE' ? 'orange' : 'default'}>
                        {moderationStatusLabel(action.status)}
                      </Badge>
                    </Row>
                    <Text style={{ fontSize: 13, color: palette.muted, marginTop: 2 }}>
                      {shortDateTime(action.starts_at)}
                      {action.ends_at ? ` · até ${shortDateTime(action.ends_at)}` : ''}
                    </Text>
                    {action.reason ? (
                      <Text style={{ fontSize: 13, color: palette.muted, marginTop: 2 }}>
                        Decisão: {action.reason}
                      </Text>
                    ) : null}
                    {canAppeal ? (
                      <View style={{ marginTop: 4 }}>
                        <TextBtn onPress={() => setAppealActionId(action.id)}>Recorrer</TextBtn>
                      </View>
                    ) : null}
                  </View>
                </ListRow>
              );
            })}
          </CardList>
        </>
      ) : null}

      {appealAction ? (
        <Card>
          <Txt variant="h3">Recurso · {moderationActionLabel(appealAction.action_type)}</Txt>
          <Txt variant="tiny" style={{ marginTop: 4, marginBottom: 10 }}>
            Explique por que a medida deve ser revista. Até 1.000 caracteres.
          </Txt>
          <Textarea
            value={appealText}
            onChangeText={setAppealText}
            maxLength={1000}
            placeholder="Motivo do recurso"
          />
          <View style={{ marginTop: 10 }}>
            <BtnRow>
              <Btn tone="ghost" onPress={() => setAppealActionId(null)}>
                Cancelar
              </Btn>
              <Btn tone="primary" onPress={submitAppeal} disabled={busy}>
                {busy ? 'Enviando…' : 'Enviar recurso'}
              </Btn>
            </BtnRow>
          </View>
        </Card>
      ) : null}

      {reports.length ? (
        <>
          <Row between>
            <Txt variant="h3">Denúncias</Txt>
            <Badge tone="blue">{reports.length}</Badge>
          </Row>
          <CardList>
            {reports.map((report, index) => (
              <ListRow key={report.id} last={index === reports.length - 1}>
                <View style={{ flex: 1 }}>
                  <Row between>
                    <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                      {reportCategoryLabel(report.category)}
                    </Text>
                    <Badge tone={report.status === 'RESOLVED' ? 'green' : 'orange'}>
                      {moderationStatusLabel(report.status)}
                    </Badge>
                  </Row>
                  <Text style={{ fontSize: 13, color: palette.muted, marginTop: 2 }}>
                    {shortDateTime(report.created_at)}
                    {report.reviewed_at
                      ? ` · revisada em ${shortDateTime(report.reviewed_at)}`
                      : ''}
                  </Text>
                  {report.decision_reason ? (
                    <Text style={{ fontSize: 13, color: palette.muted, marginTop: 2 }}>
                      Decisão: {report.decision_reason}
                    </Text>
                  ) : (
                    <Text style={{ fontSize: 13, color: palette.muted, marginTop: 2 }}>
                      Sem decisão publicada.
                    </Text>
                  )}
                </View>
              </ListRow>
            ))}
          </CardList>
        </>
      ) : null}
      <Notice tone="blue" icon="shield">
        A triagem é interna. Uma denúncia isolada não gera punição automática.
      </Notice>
    </Page>
  );
}

function BlockUser() {
  const { palette } = useTheme();
  return (
    <Page brandHeader title="Bloquear">
      <Card>
        <Row>
          <IdentityBadge size={86} identity={identityFromSeed('Marcus_rise')} palette={palette} />
          <View style={{ flex: 1 }}>
            <Txt variant="h3">Marcus_rise</Txt>
            <Txt variant="tiny">#9034 · Alpha Squad</Txt>
          </View>
        </Row>
      </Card>
      <Card>
        <Kv label="Amizade" value="removida" />
        <Kv label="Convites" value="bloqueados" />
        <Kv label="Mensagens" value="bloqueadas" />
        <Kv label="Notificação ao outro" value="não" />
      </Card>
      <Btn tone="danger" modal="block">
        Bloquear usuário
      </Btn>
      <Btn tone="ghost" back>
        Cancelar
      </Btn>
    </Page>
  );
}

function ClanInvite() {
  const nav = useNav();
  const { palette } = useTheme();
  const { clan, clanMembers, friends, session, loadSocial } = useApp();
  const token = session?.accessToken ?? null;
  const [query, setQuery] = useState('');
  const [friendsLoading, setFriendsLoading] = useState(friends.length === 0);
  const [friendsFailed, setFriendsFailed] = useState(false);
  const [sendingIds, setSendingIds] = useState<Record<string, boolean>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [rowBlocks, setRowBlocks] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<ClanInviteData[]>([]);
  const [pendingStatus, setPendingStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [pendingTick, setPendingTick] = useState(0);
  const [sentTo, setSentTo] = useState<Record<string, true>>({});
  const [inviteByUser, setInviteByUser] = useState<Record<string, string>>({});
  const [cancelBusy, setCancelBusy] = useState<string | null>(null);
  const [cancelErrors, setCancelErrors] = useState<Record<string, string>>({});
  const sendingRef = useRef<Set<string>>(new Set());
  const cancelLock = useRef<string | null>(null);
  const pendingSeq = useRef(0);
  const mounted = useRef(true);
  const canInvite = isAdminRole(clan?.my_role);
  const isFull = !!clan && clan.members >= clan.max_members;
  const memberIds = new Set(clanMembers.map((member) => member.user_id));
  const nameOf = (friend: { display_name: string | null }) =>
    friend.display_name?.trim() || 'Jogador';

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (friends.length > 0) {
      return;
    }
    let active = true;
    loadSocial()
      .then(() => {
        if (active) {
          setFriendsLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setFriendsLoading(false);
          setFriendsFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [loadSocial, friends.length]);

  useEffect(() => {
    if (!token || !clan || !canInvite) {
      return;
    }
    let active = true;
    const run = ++pendingSeq.current;
    api.clans
      .invites(token, clan.id, 'pending')
      .then((response) => {
        if (!active || run !== pendingSeq.current) {
          return;
        }
        setPending(response.invites);
        setPendingStatus('ready');
      })
      .catch(() => {
        if (!active || run !== pendingSeq.current) {
          return;
        }
        setPendingStatus('error');
      });
    return () => {
      active = false;
    };
  }, [token, clan, canInvite, pendingTick]);

  useScreenFocus('clan-invite', () => {
    setPendingTick((value) => value + 1);
  });

  const reloadPending = () => {
    setPendingStatus('loading');
    setPendingTick((value) => value + 1);
  };

  const clearRow = (userId: string) => {
    setRowErrors((current) => {
      const next = { ...current };
      delete next[userId];
      return next;
    });
    setRowBlocks((current) => {
      const next = { ...current };
      delete next[userId];
      return next;
    });
  };

  const send = async (friend: { user_id: string; display_name: string | null }) => {
    if (!clan || !token || isFull) {
      return;
    }
    if (
      memberIds.has(friend.user_id) ||
      sentTo[friend.user_id] ||
      sendingRef.current.has(friend.user_id)
    ) {
      return;
    }
    sendingRef.current.add(friend.user_id);
    setSendingIds((current) => ({ ...current, [friend.user_id]: true }));
    clearRow(friend.user_id);
    try {
      const created = await api.clans.invite(token, clan.id, friend.user_id);
      if (!mounted.current) {
        return;
      }
      setSentTo((current) => ({ ...current, [friend.user_id]: true }));
      setInviteByUser((current) => ({ ...current, [friend.user_id]: created.id }));
      AccessibilityInfo.announceForAccessibility('Convite enviado');
      setPendingTick((value) => value + 1);
    } catch (cause) {
      if (!mounted.current) {
        return;
      }
      const code = apiErrorCode(cause);
      if (code === 'already_invited') {
        setSentTo((current) => ({ ...current, [friend.user_id]: true }));
        setPendingTick((value) => value + 1);
        return;
      }
      const block =
        code === 'not_friends'
          ? 'Só é possível convidar amigos.'
          : code === 'blocked'
            ? 'Não é possível convidar esta pessoa.'
            : code === 'already_member'
              ? 'Essa pessoa já está no clã.'
              : code === 'clan_full'
                ? 'O clã está cheio.'
                : code === 'cannot_invite_self'
                  ? 'Você não pode convidar a si mesmo.'
                  : null;
      if (block) {
        setRowBlocks((current) => ({ ...current, [friend.user_id]: block }));
      } else {
        setRowErrors((current) => ({
          ...current,
          [friend.user_id]: 'Não foi possível enviar. Tente de novo.',
        }));
      }
    } finally {
      sendingRef.current.delete(friend.user_id);
      if (mounted.current) {
        setSendingIds((current) => {
          const next = { ...current };
          delete next[friend.user_id];
          return next;
        });
      }
    }
  };

  const inviteeLabel = (invite: ClanInviteData): string => {
    if (invite.invitee_display_name?.trim()) {
      return playerHandle(invite.invitee_display_name, invite.invitee_tag);
    }
    const userId = Object.keys(inviteByUser).find((key) => inviteByUser[key] === invite.id);
    const friend = userId ? friends.find((item) => item.user_id === userId) : null;
    return friend ? playerHandle(friend.display_name, friend.tag) : 'Convite pendente';
  };

  const forgetInviteUser = (inviteId: string) => {
    const userId = Object.keys(inviteByUser).find((key) => inviteByUser[key] === inviteId);
    if (!userId) {
      return;
    }
    setInviteByUser((current) => {
      const next = { ...current };
      delete next[userId];
      return next;
    });
    setSentTo((current) => {
      const next = { ...current };
      delete next[userId];
      return next;
    });
  };

  const cancel = async (invite: ClanInviteData) => {
    if (!clan || !token || cancelLock.current) {
      return;
    }
    cancelLock.current = invite.id;
    setCancelBusy(invite.id);
    setCancelErrors((current) => {
      const next = { ...current };
      delete next[invite.id];
      return next;
    });
    try {
      await api.clans.cancelInvite(token, clan.id, invite.id);
      if (!mounted.current) {
        return;
      }
      setPending((current) => current.filter((item) => item.id !== invite.id));
      forgetInviteUser(invite.id);
      setPendingTick((value) => value + 1);
      AccessibilityInfo.announceForAccessibility('Convite cancelado');
    } catch (cause) {
      if (!mounted.current) {
        return;
      }
      const code = apiErrorCode(cause);
      if (
        code === 'not_found' ||
        code === 'invite_not_found' ||
        code === 'invite_not_pending' ||
        code === 'invite_expired'
      ) {
        setPending((current) => current.filter((item) => item.id !== invite.id));
        forgetInviteUser(invite.id);
      } else {
        setCancelErrors((current) => ({
          ...current,
          [invite.id]: 'Não foi possível cancelar. Tente de novo.',
        }));
      }
    } finally {
      cancelLock.current = null;
      if (mounted.current) {
        setCancelBusy(null);
      }
    }
  };

  if (!clan) {
    return (
      <Page brandHeader title="Convidar membros">
        <EmptyState
          title="Você não está em um clã"
          text="Entre em um clã para convidar seus amigos."
          actions={
            <Btn tone="primary" go="clan-discovery">
              Descobrir clãs
            </Btn>
          }
        />
      </Page>
    );
  }

  if (!canInvite) {
    return (
      <Page brandHeader title="Convidar membros">
        <StateScreen
          icon="shield"
          title="Sem permissão para convidar"
          text="Só o Dono e os Oficiais podem convidar."
          actions={
            <Btn tone="ghost" back>
              Voltar
            </Btn>
          }
        />
      </Page>
    );
  }

  const matching = friends.filter((friend) => matchesSearch(nameOf(friend), query));

  return (
    <Page brandHeader title="Convidar membros" sub={clan.name}>
      {isFull ? (
        <Notice tone="orange" icon="alert">
          Seu clã está cheio. Libere uma vaga para convidar.
        </Notice>
      ) : null}
      <Field label="Buscar amigo">
        <Input
          value={query}
          onChangeText={setQuery}
          placeholder="Nome do amigo"
          maxLength={60}
          autoCorrect={false}
          autoCapitalize="none"
          accessibilityLabel="Buscar amigo para convidar"
        />
      </Field>
      {query.trim().length > 0 ? (
        <TextBtn muted onPress={() => setQuery('')}>
          Limpar busca
        </TextBtn>
      ) : null}

      {friendsLoading && friends.length === 0 ? (
        <LoadingState label="Buscando seus amigos." variant="list" />
      ) : friendsFailed && friends.length === 0 ? (
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar seus amigos"
          text="Verifique a conexão e tente novamente."
          actions={
            <Btn
              tone="primary"
              onPress={() => {
                setFriendsFailed(false);
                setFriendsLoading(true);
                loadSocial()
                  .then(() => setFriendsLoading(false))
                  .catch(() => {
                    setFriendsLoading(false);
                    setFriendsFailed(true);
                  });
              }}
            >
              Tentar novamente
            </Btn>
          }
        />
      ) : friends.length === 0 ? (
        <EmptyState
          title="Você ainda não tem amigos para convidar"
          text="Adicione amigos para trazer mais gente para o clã."
          actions={
            <Btn tone="primary" go="friends">
              Ver amigos
            </Btn>
          }
        />
      ) : matching.length === 0 ? (
        <EmptyState
          title="Nenhum amigo com esse nome"
          text="Confira a grafia ou limpe a busca."
          actions={
            <Btn tone="ghost" onPress={() => setQuery('')}>
              Limpar busca
            </Btn>
          }
        />
      ) : (
        <CardList>
          {matching.map((friend, index) => {
            const name = nameOf(friend);
            const isMember = memberIds.has(friend.user_id);
            const isPending = !!sentTo[friend.user_id] || !!inviteByUser[friend.user_id];
            const block = rowBlocks[friend.user_id];
            const rowError = rowErrors[friend.user_id];
            const sending = !!sendingIds[friend.user_id];
            const subtitle = isMember
              ? 'Já está no clã'
              : isPending
                ? 'Convite pendente'
                : isFull
                  ? 'Sem vaga no clã'
                  : 'Amigo';
            return (
              <ListRow key={friend.user_id} last={index === matching.length - 1}>
                <IdentityBadge
                  size={34}
                  identity={identityFromSeed(friend.user_id)}
                  palette={palette}
                />
                <View style={{ flex: 1, gap: 6 }}>
                  <Text
                    numberOfLines={2}
                    style={{ fontSize: 14, lineHeight: 18, fontWeight: '800', color: palette.ink }}
                  >
                    {name}
                  </Text>
                  <Text style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}>
                    {block ?? subtitle}
                  </Text>
                  {rowError ? (
                    <Txt variant="tiny" color="red">
                      {rowError}
                    </Txt>
                  ) : null}
                </View>
                {!isMember && !isPending && !block ? (
                  <Btn
                    tone="primary"
                    small
                    block={false}
                    disabled={isFull || sending}
                    onPress={() => void send(friend)}
                  >
                    {sending ? 'Enviando.' : rowError ? 'Tentar de novo' : 'Convidar'}
                  </Btn>
                ) : null}
              </ListRow>
            );
          })}
        </CardList>
      )}

      {pendingStatus === 'error' ? (
        <View style={{ gap: 6 }}>
          <Txt variant="tiny">Não foi possível carregar os convites pendentes.</Txt>
          <TextBtn onPress={reloadPending}>Tentar novamente</TextBtn>
        </View>
      ) : pending.length > 0 ? (
        <>
          <Txt variant="h3">Convites pendentes</Txt>
          <CardList>
            {pending.map((invite, index) => {
              const busy = cancelBusy === invite.id;
              const cancelError = cancelErrors[invite.id];
              return (
                <ListRow key={invite.id} last={index === pending.length - 1}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text
                      numberOfLines={2}
                      style={{
                        fontSize: 14,
                        lineHeight: 18,
                        fontWeight: '800',
                        color: palette.ink,
                      }}
                    >
                      {inviteeLabel(invite)}
                    </Text>
                    <Txt variant="tiny">
                      {`${shortDateTime(invite.created_at)} · ${
                        inviteExpiryLabel(invite.expires_at) ?? 'vale por 7 dias'
                      }`}
                    </Txt>
                    {cancelError ? (
                      <Txt variant="tiny" color="red">
                        {cancelError}
                      </Txt>
                    ) : null}
                  </View>
                  <Btn
                    tone="ghost"
                    small
                    block={false}
                    disabled={busy}
                    onPress={() => void cancel(invite)}
                  >
                    {busy ? 'Cancelando.' : 'Cancelar convite'}
                  </Btn>
                </ListRow>
              );
            })}
          </CardList>
        </>
      ) : null}

      <Notice tone="blue" icon="info">
        Só amigos podem ser convidados. O convite vale por 7 dias.
      </Notice>
      <TextBtn muted onPress={() => nav.back()}>
        Voltar
      </TextBtn>
    </Page>
  );
}

function ClanFull() {
  return (
    <Page brandHeader title="Clã cheio">
      <StateScreen
        icon="users"
        title="Este clã está cheio"
        text="Sem vagas agora. Escolha outro clã ou volte depois."
        actions={
          <>
            <Btn tone="primary" go="clan-discovery">
              Ver outros clãs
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

export const socialScreens: ScreenDef[] = [
  { id: 'friends', tab: 'social', render: () => <Friends /> },
  { id: 'add-friend', tab: 'social', render: () => <AddFriend /> },
  { id: 'clan', tab: 'social', immersive: true, render: () => <ClanProfile /> },
  { id: 'clan-discovery', tab: 'social', render: () => <ClanDiscovery /> },
  { id: 'clan-create', tab: 'social', render: () => <ClanCreate /> },
  { id: 'clan-join', tab: 'social', render: () => <ClanJoin /> },
  { id: 'clan-requests', tab: 'social', render: () => <ClanRequests /> },
  { id: 'clan-members', tab: 'social', render: () => <ClanMembers /> },
  { id: 'clan-settings', tab: 'social', render: () => <ClanSettings /> },
  { id: 'clan-chat', tab: 'social', immersive: true, render: () => <ClanChat /> },
  { id: 'clan-ranking', tab: 'social', render: () => <ClanRanking /> },
  { id: 'ranking', tab: 'social', immersive: true, render: () => <Ranking /> },
  { id: 'notifications', tab: 'social', render: () => <Notifications /> },
  { id: 'report-profile', tab: 'social', render: () => <ReportProfile /> },
  { id: 'report-message', tab: 'social', render: () => <ReportMessage /> },
  { id: 'moderation-status', tab: 'social', render: () => <ModerationStatus /> },
  { id: 'block-user', tab: 'social', hidden: true, render: () => <BlockUser /> },
  { id: 'clan-invite', tab: 'social', render: () => <ClanInvite /> },
  { id: 'clan-full', tab: 'social', render: () => <ClanFull /> },
];
