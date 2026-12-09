import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, FlatList, Keyboard, Pressable, View } from 'react-native';

import { api, ApiError, newIdempotencyKey } from '../api/client';
import { subscribeRealtime } from '../api/realtime';
import { useApp } from '../state/app';
import { createFocusPoll } from '../state/focusPoll';
import {
  FRIEND_CHAT_POLL_MS,
  advanceFriendChatCursor,
  friendChatErrorCopy,
  friendChatMessageFromEvent,
  friendChatRowsFromMessages,
  initialFriendChatCursor,
  insertFriendChatRow,
  markFriendChatSendFailed,
  markFriendChatSendRetrying,
  mergeFriendChatPage,
  reconcileFriendChatSend,
  type FriendChatRow,
} from '../state/friendChat';
import { playerHandle } from '../state/socialState';
import { useNav, useTheme } from '../state/context';
import { useScreenFocus } from '../state/useScreenFocus';
import { IdentityBadge } from '../ui/IdentityBadge';
import { identityFromSeed } from '../ui/identity';
import { formatTime } from '../ui/datetime';
import {
  Btn,
  Card,
  IconBtn,
  Input,
  LoadingState,
  Page,
  StateScreen,
  TextBtn,
  Txt,
} from '../ui/kit';
import { Text } from '../ui/text';
import type { ScreenDef } from './types';

const PAGE_SIZE = 50;
const MESSAGE_MAX = 2_000;

function apiErrorCode(error: unknown): string {
  return error instanceof ApiError ? error.code : '';
}

/**
 * Conversa 1:1 com um amigo aceito.
 *
 * Carga inicial e páginas antigas vêm da API; o WS entrega a mensagem nova e o
 * polling de 8 s cobre queda do socket. O envio é otimista e a reconciliação é
 * sempre pelo id devolvido no POST (ou pelo evento), nunca por posição.
 */
function FriendChat() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session } = useApp();
  const token = session?.accessToken ?? null;
  const selfUserId = session?.userId ?? null;
  const friendId = typeof nav.params.friendId === 'string' ? nav.params.friendId : '';
  const seedName = typeof nav.params.name === 'string' ? nav.params.name : '';
  const seedTag = typeof nav.params.tag === 'string' ? nav.params.tag : '';
  const routeChatId = typeof nav.params.chatId === 'string' ? nav.params.chatId : null;
  const headerSub =
    seedName.trim() || seedTag.trim() ? playerHandle(seedName, seedTag) : 'Mensagem entre amigos';

  const [rows, setRows] = useState<FriendChatRow[]>([]);
  const [chatId, setChatId] = useState<string | null>(routeChatId);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'unavailable'>('loading');
  const [errorCode, setErrorCode] = useState('');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [olderBusy, setOlderBusy] = useState(false);
  const [olderError, setOlderError] = useState('');
  const [draft, setDraft] = useState('');
  const [retryTick, setRetryTick] = useState(0);
  const draftRef = useRef('');
  const listRef = useRef<FlatList<FriendChatRow>>(null);
  const atBottom = useRef(true);
  const localSeq = useRef(0);
  const delivering = useRef<Set<string>>(new Set());
  const markedIncoming = useRef<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const scrollToEnd = useCallback((animated: boolean) => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated }));
  }, []);

  // O teclado reduz a área da lista; manter a última mensagem visível evita
  // que o compositor pareça ter sumido atrás dele.
  useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidShow', () => scrollToEnd(false));
    return () => subscription.remove();
  }, [scrollToEnd]);

  const loadPage = useCallback(
    async (cursor?: string | null) => {
      if (!token || !friendId) {
        throw new ApiError(0, 'friend_chat_not_found');
      }
      return api.friendChats.messages(token, friendId, { cursor, limit: PAGE_SIZE });
    },
    [token, friendId],
  );

  // Carga inicial e "tentar novamente": a página mais nova substitui a lista,
  // porque nada foi enviado antes de a tela ficar pronta.
  useEffect(() => {
    if (!token || !friendId) {
      return;
    }
    let active = true;
    loadPage()
      .then((page) => {
        if (!active || !mounted.current) {
          return;
        }
        setRows((current) =>
          current.length > 0
            ? mergeFriendChatPage(current, page)
            : friendChatRowsFromMessages(page.messages),
        );
        setNextCursor(initialFriendChatCursor(page));
        setChatId(page.messages[0]?.chat_id ?? routeChatId ?? null);
        setErrorCode('');
        setStatus('ready');
        atBottom.current = true;
      })
      .catch((error) => {
        if (!active || !mounted.current) {
          return;
        }
        const code = apiErrorCode(error);
        setErrorCode(code);
        setStatus(code === 'friend_chat_not_found' ? 'unavailable' : 'error');
      });
    return () => {
      active = false;
    };
  }, [token, friendId, routeChatId, retryTick, loadPage]);

  const syncLatest = useCallback(async () => {
    if (!token || !friendId) {
      return;
    }
    try {
      const page = await loadPage();
      if (!mounted.current) {
        return;
      }
      setRows((current) => mergeFriendChatPage(current, page));
      setChatId((current) => current ?? page.messages[0]?.chat_id ?? null);
      setErrorCode('');
      setStatus('ready');
    } catch (error) {
      if (!mounted.current) {
        return;
      }
      // Falha de rede/timeout mantém o histórico na tela; o próximo tick tenta
      // de novo. Perda de amizade/bloqueio encerra o compositor.
      if (apiErrorCode(error) === 'friend_chat_not_found') {
        setErrorCode(apiErrorCode(error));
        setStatus('unavailable');
      }
    }
  }, [token, friendId, loadPage]);

  // WS é best-effort: o polling abaixo garante a mensagem mesmo com socket caindo.
  useEffect(() => {
    if (!token) {
      return;
    }
    return subscribeRealtime((event) => {
      if (event.type !== 'friend_chat.message.created') {
        return;
      }
      const message = friendChatMessageFromEvent(event.data);
      if (!message) {
        return;
      }
      // Conversa ainda vazia: o evento não traz `friend_id`, então relê a
      // página deste amigo em vez de aceitar uma mensagem de outra conversa.
      if (!chatId) {
        void syncLatest();
        return;
      }
      if (message.chat_id !== chatId) {
        return;
      }
      setRows((current) =>
        mergeFriendChatPage(current, { messages: [message], next_cursor: null }),
      );
      setErrorCode('');
      setStatus('ready');
      if (atBottom.current && message.sender_id !== selfUserId) {
        scrollToEnd(true);
      }
    });
  }, [token, chatId, selfUserId, scrollToEnd, syncLatest]);

  // Fallback curto só com a tela focada; `useScreenFocus` já faz o refresh
  // imediato quando a conversa volta a ser o topo da pilha.
  useEffect(() => {
    if (nav.id !== 'friend-chat' || !token) {
      return;
    }
    const poll = createFocusPoll({
      refresh: () => syncLatest(),
      intervalMs: FRIEND_CHAT_POLL_MS,
      immediate: false,
    });
    poll.focus();
    return () => poll.blur();
  }, [nav.id, token, syncLatest]);

  useScreenFocus('friend-chat', () => {
    void syncLatest();
  });

  // Marcar como lido acompanha a última mensagem recebida confirmada; o
  // endpoint não retrocede a marca e falhas em silêncio não quebram o chat.
  const lastIncomingId = useMemo(() => {
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = rows[index];
      if (row.status === 'sent' && row.serverId && row.senderId !== selfUserId) {
        return row.serverId;
      }
    }
    return null;
  }, [rows, selfUserId]);

  useEffect(() => {
    if (!token || !friendId || !lastIncomingId || markedIncoming.current === lastIncomingId) {
      return;
    }
    markedIncoming.current = lastIncomingId;
    api.friendChats.markRead(token, friendId).catch(() => undefined);
  }, [token, friendId, lastIncomingId]);

  const deliver = useCallback(
    async (row: FriendChatRow) => {
      if (!token || !friendId || delivering.current.has(row.key)) {
        return;
      }
      delivering.current.add(row.key);
      try {
        const saved = await api.friendChats.send(
          token,
          friendId,
          row.body,
          row.idempotencyKey ?? newIdempotencyKey(),
        );
        if (!mounted.current) {
          return;
        }
        setRows((current) => reconcileFriendChatSend(current, row.key, saved));
        setChatId((current) => current ?? saved.chat_id);
        setStatus('ready');
        if (atBottom.current) {
          scrollToEnd(true);
        }
        AccessibilityInfo.announceForAccessibility('Mensagem enviada');
      } catch (error) {
        if (!mounted.current) {
          return;
        }
        const code = apiErrorCode(error);
        if (code === 'friend_chat_not_found') {
          setErrorCode(code);
          setStatus('unavailable');
          return;
        }
        setRows((current) => markFriendChatSendFailed(current, row.key, friendChatErrorCopy(code)));
        AccessibilityInfo.announceForAccessibility('Falha ao enviar. Toque em tentar de novo.');
      } finally {
        delivering.current.delete(row.key);
      }
    },
    [token, friendId, scrollToEnd],
  );

  const send = () => {
    const body = draftRef.current.trim();
    if (!body || !token || !friendId || body.length > MESSAGE_MAX) {
      return;
    }
    const row: FriendChatRow = {
      key: `local-${(localSeq.current += 1)}`,
      serverId: null,
      senderId: selfUserId ?? 'me',
      body,
      createdAt: new Date().toISOString(),
      status: 'sending',
      idempotencyKey: newIdempotencyKey(),
    };
    // Otimista: a bolha e a limpeza do campo acontecem antes do POST.
    setRows((current) => insertFriendChatRow(current, row));
    draftRef.current = '';
    setDraft('');
    atBottom.current = true;
    scrollToEnd(true);
    void deliver(row);
  };

  const retrySend = (row: FriendChatRow) => {
    if (row.status !== 'failed' || !row.idempotencyKey) {
      return;
    }
    setRows((current) => markFriendChatSendRetrying(current, row.key));
    void deliver({ ...row, status: 'sending', errorText: undefined });
  };

  const loadOlder = async () => {
    const cursor = nextCursor;
    if (!cursor || olderBusy || !token || !friendId) {
      return;
    }
    setOlderBusy(true);
    setOlderError('');
    try {
      const page = await loadPage(cursor);
      if (!mounted.current) {
        return;
      }
      setRows((current) => mergeFriendChatPage(current, page));
      setNextCursor(advanceFriendChatCursor(cursor, page));
    } catch (error) {
      if (!mounted.current) {
        return;
      }
      const code = apiErrorCode(error);
      if (code === 'friend_chat_not_found') {
        setErrorCode(code);
        setStatus('unavailable');
      } else {
        setOlderError(friendChatErrorCopy(code));
      }
    } finally {
      if (mounted.current) {
        setOlderBusy(false);
      }
    }
  };

  return (
    <Page brandHeader title="Conversa" sub={headerSub} scroll={false}>
      {!token ? (
        <StateScreen
          icon="lock"
          title="Entre na sua conta"
          text="As conversas com amigos precisam de uma sessão ativa."
          actions={
            <Btn tone="primary" go="welcome">
              Entrar
            </Btn>
          }
        />
      ) : !friendId ? (
        <StateScreen
          icon="user"
          title="Conversa não encontrada"
          text="Abra o perfil de um amigo e toque em Mensagem."
          actions={
            <Btn tone="ghost" back>
              Voltar
            </Btn>
          }
        />
      ) : status === 'loading' && rows.length === 0 ? (
        <LoadingState label="Abrindo a conversa." variant="list" />
      ) : status === 'unavailable' ? (
        <StateScreen
          icon="lock"
          title="Conversa indisponível"
          text={friendChatErrorCopy(errorCode || 'friend_chat_not_found')}
          actions={
            <Btn tone="ghost" back>
              Voltar
            </Btn>
          }
        />
      ) : status === 'error' && rows.length === 0 ? (
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar a conversa"
          text={friendChatErrorCopy(errorCode)}
          actions={
            <Btn
              tone="primary"
              onPress={() => {
                setStatus('loading');
                setRetryTick((value) => value + 1);
              }}
            >
              Tentar novamente
            </Btn>
          }
        />
      ) : (
        <>
          <FlatList
            ref={listRef}
            style={{ flex: 1 }}
            data={rows}
            keyExtractor={(item) => item.key}
            contentContainerStyle={{ gap: 10, paddingBottom: 6 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={32}
            onScroll={(event) => {
              const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
              atBottom.current =
                contentSize.height - (contentOffset.y + layoutMeasurement.height) < 48;
            }}
            onContentSizeChange={() => {
              if (atBottom.current) {
                scrollToEnd(false);
              }
            }}
            ListHeaderComponent={
              nextCursor ? (
                <View style={{ alignItems: 'center', paddingVertical: 2, gap: 4 }}>
                  {olderError ? (
                    <Txt variant="tiny" color="red">
                      {olderError}
                    </Txt>
                  ) : null}
                  <TextBtn muted disabled={olderBusy} onPress={() => void loadOlder()}>
                    {olderBusy ? 'Carregando mensagens…' : 'Carregar mensagens anteriores'}
                  </TextBtn>
                </View>
              ) : undefined
            }
            ListEmptyComponent={
              <Card tone="flat" padding={12}>
                <Txt variant="tiny">
                  Nenhuma mensagem ainda. Escreva a primeira para começar a conversa.
                </Txt>
              </Card>
            }
            renderItem={({ item }) => {
              const mine = item.senderId === selfUserId;
              const failed = item.status === 'failed';
              return (
                <View style={{ alignItems: mine ? 'flex-end' : 'flex-start', gap: 4 }}>
                  <View
                    style={{
                      maxWidth: '86%',
                      flexDirection: 'row',
                      alignItems: 'flex-end',
                      gap: 6,
                    }}
                  >
                    {mine ? null : (
                      <IdentityBadge
                        size={26}
                        identity={identityFromSeed(item.senderId)}
                        palette={palette}
                      />
                    )}
                    <View
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 9,
                        borderRadius: 18,
                        borderWidth: 1,
                        borderColor: palette.line,
                        backgroundColor: mine ? palette.limeSoft : palette.surface,
                        opacity: item.status === 'sending' ? 0.72 : 1,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 14,
                          lineHeight: 20,
                          fontWeight: '500',
                          color: palette.ink,
                        }}
                      >
                        {item.body}
                      </Text>
                      <Text
                        style={{
                          marginTop: 3,
                          fontSize: 10.5,
                          lineHeight: 14,
                          color: palette.muted,
                          fontVariant: ['tabular-nums'],
                        }}
                      >
                        {[
                          formatTime(item.createdAt),
                          item.status === 'sending' ? 'Enviando…' : null,
                          failed ? 'Não enviada' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </View>
                  </View>
                  {failed ? (
                    <Pressable
                      onPress={() => retrySend(item)}
                      accessibilityRole="button"
                      accessibilityLabel="Tentar enviar novamente"
                      hitSlop={6}
                      style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
                    >
                      <Txt variant="tiny" color="red">
                        {item.errorText ?? friendChatErrorCopy('')} · Tentar de novo
                      </Txt>
                    </Pressable>
                  ) : null}
                </View>
              );
            }}
          />
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
              <Input
                value={draft}
                onChangeText={(value) => {
                  draftRef.current = value;
                  setDraft(value);
                }}
                placeholder="Mensagem para o amigo"
                maxLength={MESSAGE_MAX}
                multiline
                style={{ flex: 1, maxHeight: 116 }}
              />
              <IconBtn
                icon="send"
                label="Enviar mensagem"
                ink
                disabled={draft.trim().length === 0}
                onPress={send}
              />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Txt variant="tiny" style={{ flex: 1 }}>
                Texto apenas · 1–2.000 caracteres
              </Txt>
              <Txt variant="tiny">{`${draft.length}/${MESSAGE_MAX}`}</Txt>
            </View>
          </View>
        </>
      )}
    </Page>
  );
}

export const friendChatScreens: ScreenDef[] = [
  { id: 'friend-chat', tab: 'social', immersive: true, render: () => <FriendChat /> },
];
