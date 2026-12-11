import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { api, ApiError } from '../api/client';
import type {
  ClosedLobbyDetail,
  ClosedLobbyJoinRequest,
  ClosedLobbySuggestion,
  ClosedLobbySummary,
  Sport,
} from '../api/types';
import { cache, CACHE_TTL, userCacheKey } from '../cache';
import { useEntryPerf } from '../perf/useEntryPerf';
import { useApp } from '../state/app';
import { useNav, useTheme } from '../state/context';
import {
  DEFAULT_LOBBY_FILTERS,
  discoverableLobby,
  LOBBY_PROFILE_HORIZON_DAYS,
  LOBBY_TIME_FILTERS,
  LOBBY_TIME_ZONE,
  lobbyActiveFilterCount,
  lobbyCourtLabel,
  lobbyErrorCopy,
  lobbyFilterParams,
  forgetLobbyForUser,
  lobbyInTimeRanges,
  lobbyLevelLabel,
  lobbyModeLabel,
  lobbyModesForFilter,
  lobbyRequestStatusLabel,
  lobbySpotsLabel,
  lobbyStatusLabel,
  lobbyStatusTone,
  mergeLobbies,
  profileWindowRanges,
  rememberLobbyForUser,
  rememberedLobbiesForUser,
  todayKeyInZone,
  type LobbyFilters,
} from '../state/lobbies';
import {
  invitesForLobby,
  isLobbyInvitePending,
  lobbyInviteStatusLabel,
  pendingInvitesForLobby,
} from '../state/lobbyInvites';
import { playerHandle } from '../state/socialState';
import { useScreenFocus } from '../state/useScreenFocus';
import type { ScreenDef } from './types';
import { shortDateTime } from '../ui/datetime';
import { DateField } from '../ui/DateField';
import { SectionTitle } from '../ui/editorial';
import { Icon } from '../ui/icons';
import {
  Badge,
  Btn,
  BtnRow,
  Card,
  Chip,
  ChipRow,
  EmptyState,
  Field,
  InlineNotice,
  Kv,
  LoadingState,
  Notice,
  Page,
  Row,
  Seg,
  SegBtn,
  StateScreen,
  TextBtn,
  Txt,
} from '../ui/kit';
import { Text } from '../ui/text';
import { displayFamily } from '../ui/theme';
import { normalizeTime, TimeField } from '../ui/TimeField';

const PAGE_SIZE = 10;

type Mode = 'AUTO' | 'APPROVAL';
type ModePage = { items: ClosedLobbySummary[]; total: number; offset: number };

function errorCopy(error: unknown): string {
  return lobbyErrorCopy(error instanceof ApiError ? error.code : '');
}

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/**
 * Cartão de entrada na aba Social. Resume o que o servidor já devolve: lobbies
 * abertos à fila, quantos são do jogador e pedidos pendentes. Sem número
 * inventado: se a consulta falhar, o cartão continua levando para a tela.
 */
export function LobbyEntryCard() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session } = useApp();
  const [overview, setOverview] = useState<{
    open: number;
    mine: number;
    pending: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!session) {
      return;
    }
    const key = userCacheKey('lobbyEntry', session.userId);
    if (!key) {
      return;
    }
    try {
      const result = await cache.load(
        key,
        async () => {
          const [list, suggestions] = await Promise.all([
            api.closedLobbies.list(session.accessToken, { limit: 50 }),
            api.matchmaking.lobbySuggestions(session.accessToken, { limit: 50 }).catch(() => null),
          ]);
          if (!suggestions) {
            throw new Error('lobby_suggestions_unavailable');
          }
          const owned = list.items.filter(
            (lobby) => lobby.owner.user_id === session.userId && lobby.status !== 'CANCELLED',
          );
          const ownedIds = new Set(owned.map((lobby) => lobby.id));
          const asMember = suggestions.filter(
            (suggestion) => suggestion.is_member && !ownedIds.has(suggestion.id),
          );
          const pendingAsPlayer = suggestions.filter(
            (suggestion) => suggestion.has_pending_request,
          ).length;
          // Pedidos de dono são independentes: em série eram N × latência.
          const pendingAsOwner = (
            await Promise.all(
              owned.map((lobby) =>
                api.closedLobbies
                  .joinRequests(session.accessToken, lobby.id, 'PENDING')
                  .then((requests) => requests.length)
                  .catch(() => 0),
              ),
            )
          ).reduce((total, value) => total + value, 0);
          return {
            open: suggestions.length,
            mine: owned.length + asMember.length,
            pending: pendingAsPlayer + pendingAsOwner,
          };
        },
        {
          ttlMs: CACHE_TTL.lobbies,
          shouldApply: () => mounted.current,
          onUpdate: (value) => {
            if (mounted.current) {
              setOverview(value);
              setFailed(false);
              setLoading(false);
            }
          },
          onRevalidateError: () => {
            if (mounted.current) {
              // O resumo salvo continua na tela, marcado como desatualizado.
              setFailed(true);
              setLoading(false);
            }
          },
        },
      );
      if (!mounted.current) {
        return;
      }
      setOverview(result.data);
      setLoading(false);
    } catch {
      if (mounted.current) {
        setFailed(true);
        setLoading(false);
      }
    }
  }, [session]);

  useEffect(() => {
    // Carga inicial de dados do servidor; o estado só muda no callback da chamada.
    void load();
  }, [load]);

  useScreenFocus('friends', () => {
    void load();
  });

  if (!session) {
    return null;
  }

  const summary =
    loading && !overview
      ? 'Consultando lobbies…'
      : !overview
        ? 'Veja lobbies abertos e crie o seu.'
        : `${plural(overview.open, 'aberto à fila', 'abertos à fila')} · ${plural(
            overview.mine,
            'seu lobby',
            'seus lobbies',
          )} · ${overview.pending === 0 ? 'sem pedidos' : plural(overview.pending, 'pedido', 'pedidos')}${
            failed ? ' · desatualizado' : ''
          }`;

  return (
    <Card
      tone="flat"
      padding={14}
      onPress={() => nav.go('lobbies')}
      accessibilityLabel={`Lobbies. ${summary}. Abrir tela de lobbies.`}
    >
      <Row between gap={12}>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Row gap={7}>
            <Icon name="users" size={17} color={palette.limeDeep} />
            <Text
              style={{
                fontFamily: displayFamily,
                fontSize: 24,
                lineHeight: 26,
                letterSpacing: 0.2,
                textTransform: 'uppercase',
                color: palette.ink,
                includeFontPadding: false,
              }}
            >
              Lobbies
            </Text>
          </Row>
          <Txt variant="tiny">{summary}</Txt>
        </View>
        <Text style={{ fontSize: 20, color: palette.muted }}>→</Text>
      </Row>
    </Card>
  );
}

function LobbyFacts({ lobby }: { lobby: ClosedLobbySummary }) {
  const tickets =
    lobby.court_type === 'PRIVATE'
      ? lobby.tickets_required_min != null
        ? `Mín. ${lobby.tickets_required_min} ingressos`
        : 'Mínimo de ingressos indisponível'
      : 'Quadra pública · sem ingressos';
  return (
    <View style={{ gap: 4 }}>
      <Txt variant="tiny">
        {`${shortDateTime(lobby.scheduled_start_at)} · ${lobby.duration_minutes} min`}
      </Txt>
      <Txt variant="tiny">
        {`${lobbyCourtLabel(lobby.court_type)} · ${lobbyLevelLabel(lobby.level)}`}
      </Txt>
      <Txt variant="tiny">
        {`${lobby.participant_count}/${lobby.max_players} jogadores · ${lobbySpotsLabel(
          lobby,
        )} · ${tickets}`}
      </Txt>
      <Txt variant="tiny">{`Dono: ${playerHandle(lobby.owner.display_name, lobby.owner.tag)}`}</Txt>
    </View>
  );
}

function LobbyRowCard({
  lobby,
  suggestion,
  busy,
  onOpen,
  onJoin,
  onRequest,
}: {
  lobby: ClosedLobbySummary;
  suggestion?: ClosedLobbySuggestion;
  busy: boolean;
  onOpen: () => void;
  onJoin: () => void;
  onRequest: () => void;
}) {
  const { palette } = useTheme();
  const isMember = !!suggestion?.is_member;
  const pending = !!suggestion?.has_pending_request;
  const full = lobby.spots_left <= 0 || lobby.status === 'FULL';
  const canJoin = suggestion?.can_auto_join ?? (lobby.queue_join_mode === 'AUTO' && !full);
  const canRequest =
    suggestion?.can_request_join ?? (lobby.queue_join_mode === 'APPROVAL' && !full);
  const blockedByTickets =
    !isMember &&
    !pending &&
    !full &&
    ((lobby.queue_join_mode === 'AUTO' && !canJoin) ||
      (lobby.queue_join_mode === 'APPROVAL' && !canRequest));

  let primaryLabel = 'Ver lobby';
  let primaryDisabled = false;
  let primaryAction = onOpen;
  if (isMember) {
    primaryLabel = 'Abrir lobby';
  } else if (pending) {
    primaryLabel = 'Pedido pendente';
    primaryDisabled = true;
  } else if (full) {
    primaryLabel = 'Lobby cheio';
    primaryDisabled = true;
  } else if (lobby.queue_join_mode === 'AUTO') {
    primaryLabel = busy ? 'Entrando…' : 'Entrar';
    primaryDisabled = !canJoin || busy;
    primaryAction = onJoin;
  } else if (lobby.queue_join_mode === 'APPROVAL') {
    primaryLabel = busy ? 'Enviando…' : 'Pedir entrada';
    primaryDisabled = !canRequest || busy;
    primaryAction = onRequest;
  }

  return (
    <Card tone="flat" padding={14}>
      <View style={{ gap: 9 }}>
        <Row between gap={8} wrap>
          <Row gap={6} wrap>
            <Badge tone={lobby.queue_join_mode === 'AUTO' ? 'blue' : 'orange'}>
              {lobbyModeLabel(lobby.queue_join_mode)}
            </Badge>
            <Badge tone={lobbyStatusTone(lobby.status)}>{lobbyStatusLabel(lobby.status)}</Badge>
          </Row>
          <Txt variant="tiny" style={{ fontVariant: ['tabular-nums'] }}>
            {`${lobby.participant_count}/${lobby.max_players}`}
          </Txt>
        </Row>
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={`Abrir ${lobby.sport.name} ${lobby.format.name}, ${shortDateTime(
            lobby.scheduled_start_at,
          )}`}
          style={({ pressed }) => ({ gap: 7, opacity: pressed ? 0.86 : 1 })}
        >
          <Text
            style={{
              fontSize: 16,
              lineHeight: 21,
              fontWeight: '800',
              color: palette.ink,
            }}
          >
            {`${lobby.sport.name} · ${lobby.format.name}`}
          </Text>
          <LobbyFacts lobby={lobby} />
        </Pressable>
        {pending ? (
          <InlineNotice tone="blue" icon="info">
            Seu pedido está com o dono. Você pode retirar na sua lista de pedidos.
          </InlineNotice>
        ) : null}
        {blockedByTickets ? (
          <Txt variant="tiny" color="red">
            Saldo de ingressos abaixo do mínimo desta quadra privada.
          </Txt>
        ) : null}
        <BtnRow>
          <Btn small tone="ghost" onPress={onOpen}>
            Detalhes
          </Btn>
          <Btn
            small
            tone={isMember ? 'ghost' : 'primary'}
            onPress={primaryAction}
            disabled={primaryDisabled}
          >
            {primaryLabel}
          </Btn>
        </BtnRow>
      </View>
    </Card>
  );
}

function RequestRow({
  request,
  lobby,
  busy,
  onApprove,
  onDecline,
  onWithdraw,
}: {
  request: ClosedLobbyJoinRequest;
  lobby?: ClosedLobbySummary;
  busy: boolean;
  onApprove?: () => void;
  onDecline?: () => void;
  onWithdraw?: () => void;
}) {
  const { palette } = useTheme();
  const label = lobby
    ? `${lobby.sport.name} · ${lobby.format.name} · ${shortDateTime(lobby.scheduled_start_at)}`
    : 'Lobby';
  return (
    <View style={{ gap: 7 }}>
      <Row between gap={8}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{ fontSize: 13.5, lineHeight: 18, fontWeight: '800', color: palette.ink }}
          >
            {playerHandle(request.person.display_name, request.person.tag)}
          </Text>
          <Txt variant="tiny" numberOfLines={2}>
            {label}
          </Txt>
        </View>
        <Badge
          tone={
            request.status === 'PENDING'
              ? 'orange'
              : request.status === 'APPROVED'
                ? 'green'
                : 'default'
          }
        >
          {lobbyRequestStatusLabel(request.status)}
        </Badge>
      </Row>
      {onApprove && onDecline ? (
        <BtnRow>
          <Btn small tone="primary" onPress={onApprove} disabled={busy}>
            {busy ? 'Aceitando…' : 'Aceitar'}
          </Btn>
          <Btn small tone="ghost" onPress={onDecline} disabled={busy}>
            Recusar
          </Btn>
        </BtnRow>
      ) : null}
      {onWithdraw ? (
        <Btn small tone="ghost" block={false} onPress={onWithdraw} disabled={busy}>
          {busy ? 'Retirando…' : 'Retirar pedido'}
        </Btn>
      ) : null}
    </View>
  );
}

type LobbiesScreenProps = {
  /**
   * Filtros controlados por quem hospeda a tela. O Explorar eleva o estado para
   * que trocar entre Lobbies/Quadras/Rede não zere o que o jogador escolheu.
   * Quando ausente (rota `lobbies`), a tela mantém o estado local.
   */
  filters?: LobbyFilters;
  onFiltersChange?: (filters: LobbyFilters) => void;
  /** Linha "Filtros" aberta ou recolhida; começa recolhida. */
  filtersExpanded?: boolean;
  onFiltersExpandedChange?: (expanded: boolean) => void;
};

export function LobbiesScreen({
  filters: controlledFilters,
  onFiltersChange,
  filtersExpanded: controlledExpanded,
  onFiltersExpandedChange,
}: LobbiesScreenProps = {}) {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, catalog, profile } = useApp();
  const availability = useMemo(() => profile?.availability ?? [], [profile]);
  const [localFilters, setLocalFilters] = useState<LobbyFilters>(DEFAULT_LOBBY_FILTERS);
  const [localFiltersExpanded, setLocalFiltersExpanded] = useState(false);
  const filters = controlledFilters ?? localFilters;
  const setFilters = onFiltersChange ?? setLocalFilters;
  const filtersExpanded = controlledExpanded ?? localFiltersExpanded;
  const setFiltersExpanded = onFiltersExpandedChange ?? setLocalFiltersExpanded;
  const [pages, setPages] = useState<Partial<Record<Mode, ModePage>>>({});
  const [suggestions, setSuggestions] = useState<Record<string, ClosedLobbySuggestion>>({});
  const [mine, setMine] = useState<ClosedLobbyDetail[]>([]);
  const [ownerRequests, setOwnerRequests] = useState<Record<string, ClosedLobbyJoinRequest[]>>({});
  const [myRequests, setMyRequests] = useState<ClosedLobbyJoinRequest[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [action, setAction] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listRefreshing, setListRefreshing] = useState(false);
  const [retry, setRetry] = useState(0);
  const [stale, setStale] = useState(false);
  const listSeq = useRef(0);
  const overviewSeq = useRef(0);
  const listReady = useRef(false);
  const moreLock = useRef(false);
  const mounted = useRef(true);
  useEntryPerf('lobbies', status !== 'loading');

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /**
   * Lista filtrada: a única chamada refeita quando o jogador troca um filtro.
   * Em `quiet`, mantém a lista anterior na tela e só marca "Atualizando…".
   * O cache é por filtro: voltar ao mesmo filtro pinta a lista na hora.
   */
  const fetchList = useCallback(
    async (quiet: boolean, force = false) => {
      if (!session) {
        return;
      }
      const now = new Date();
      const params = lobbyFilterParams(filters, now, availability);
      const key = userCacheKey(
        `lobbies.list.${JSON.stringify(params)}.${lobbyModesForFilter(filters.mode).join(',')}`,
        session.userId,
      );
      if (!key) {
        return;
      }
      const seq = ++listSeq.current;
      if (!quiet) {
        setStatus('loading');
        setListRefreshing(false);
      } else {
        setListRefreshing(true);
      }
      setLoadError(null);
      setActionError(null);
      const token = session.accessToken;
      const modes = lobbyModesForFilter(filters.mode);
      const apply = (nextPages: Partial<Record<Mode, ModePage>>) => {
        if (!mounted.current || seq !== listSeq.current) {
          return;
        }
        setPages(nextPages);
        listReady.current = true;
        setStatus('ready');
      };
      try {
        const result = await cache.load(
          key,
          async () => {
            const pageResults = await Promise.all(
              modes.map((mode) =>
                api.closedLobbies.list(token, {
                  ...params,
                  queue_join_mode: mode,
                  limit: PAGE_SIZE,
                  offset: 0,
                }),
              ),
            );
            const nextPages: Partial<Record<Mode, ModePage>> = {};
            modes.forEach((mode, index) => {
              const page = pageResults[index];
              nextPages[mode] = {
                items: page.items,
                total: page.total,
                offset: page.offset + page.limit,
              };
            });
            return nextPages;
          },
          {
            ttlMs: CACHE_TTL.lobbies,
            force,
            shouldApply: () => mounted.current && seq === listSeq.current,
            onUpdate: (nextPages) => {
              apply(nextPages);
              setStale(false);
            },
            onRevalidateError: () => {
              // A lista salva continua; o aviso fica no topo.
              if (mounted.current && seq === listSeq.current) {
                setStale(true);
              }
            },
          },
        );
        apply(result.data);
      } catch (error) {
        if (!mounted.current || seq !== listSeq.current) {
          return;
        }
        if (listReady.current) {
          // Troca de filtro não apaga a lista já carregada.
          setActionError(errorCopy(error));
        } else {
          setStatus('error');
          setLoadError(errorCopy(error));
        }
      } finally {
        if (mounted.current && seq === listSeq.current) {
          setListRefreshing(false);
        }
      }
    },
    [availability, filters, session],
  );

  /**
   * Visão da conta (meus lobbies, pedidos e sugestões). Não depende dos
   * filtros e não é refeita a cada toque de filtro. Falha aqui não derruba a
   * lista aberta.
   */
  const fetchOverview = useCallback(
    async (force = false) => {
      if (!session) {
        return;
      }
      const key = userCacheKey('lobbies.overview', session.userId);
      if (!key) {
        return;
      }
      const seq = ++overviewSeq.current;
      const token = session.accessToken;
      const apply = (data: {
        suggestions: Record<string, ClosedLobbySuggestion>;
        mine: ClosedLobbyDetail[];
        ownerRequests: Record<string, ClosedLobbyJoinRequest[]>;
        myRequests: ClosedLobbyJoinRequest[];
      }) => {
        if (!mounted.current || seq !== overviewSeq.current) {
          return;
        }
        setSuggestions(data.suggestions);
        setMine(data.mine);
        setOwnerRequests(data.ownerRequests);
        setMyRequests(data.myRequests);
      };
      try {
        const result = await cache.load(
          key,
          async () => {
            const [allPage, suggestionList] = await Promise.all([
              api.closedLobbies.list(token, { limit: 50 }),
              api.matchmaking.lobbySuggestions(token, { limit: 50 }).catch(() => []),
            ]);
            const suggestionMap: Record<string, ClosedLobbySuggestion> = {};
            for (const suggestion of suggestionList) {
              suggestionMap[suggestion.id] = suggestion;
            }
            const owned = allPage.items.filter((lobby) => lobby.owner.user_id === session.userId);
            const pendingSuggestionIds = suggestionList
              .filter((suggestion) => suggestion.has_pending_request)
              .map((suggestion) => suggestion.id);
            const detailIds = [
              ...new Set([
                ...owned.map((lobby) => lobby.id),
                ...suggestionList.filter((s) => s.is_member).map((s) => s.id),
                ...pendingSuggestionIds,
                ...rememberedLobbiesForUser(session.userId),
              ]),
            ];
            const detailResults = await Promise.all(
              detailIds.map((id) => api.closedLobbies.get(token, id).catch(() => null)),
            );
            const details = detailResults.filter(
              (detail): detail is ClosedLobbyDetail => detail !== null,
            );
            const moment = Date.now();
            for (const detail of details) {
              const ended =
                detail.status === 'CANCELLED' ||
                new Date(detail.scheduled_end_at).getTime() <= moment;
              if (ended) {
                forgetLobbyForUser(session.userId, detail.id);
              } else if (detail.viewer.is_owner || detail.viewer.is_member) {
                rememberLobbyForUser(session.userId, detail.id);
              }
            }
            const requestIds = new Set<string>(pendingSuggestionIds);
            for (const detail of details) {
              if (!detail.viewer.is_owner) {
                requestIds.add(detail.id);
              }
            }
            const [requestResults, ownerRequestResults] = await Promise.all([
              Promise.all(
                [...requestIds].map((id) =>
                  api.closedLobbies.joinRequests(token, id).catch(() => []),
                ),
              ),
              Promise.all(
                details
                  .filter((detail) => detail.viewer.is_owner)
                  .map((detail) =>
                    api.closedLobbies.joinRequests(token, detail.id, 'PENDING').catch(() => []),
                  ),
              ),
            ]);
            const ownerRequestMap: Record<string, ClosedLobbyJoinRequest[]> = {};
            details
              .filter((detail) => detail.viewer.is_owner)
              .forEach((detail, index) => {
                ownerRequestMap[detail.id] = ownerRequestResults[index] ?? [];
              });
            return {
              suggestions: suggestionMap,
              mine: details.filter((detail) => detail.viewer.is_owner || detail.viewer.is_member),
              ownerRequests: ownerRequestMap,
              myRequests: requestResults.flat(),
            };
          },
          {
            ttlMs: CACHE_TTL.lobbies,
            force,
            shouldApply: () => mounted.current && seq === overviewSeq.current,
            onUpdate: (data) => {
              apply(data);
              setStale(false);
            },
            onRevalidateError: () => {
              if (mounted.current && seq === overviewSeq.current) {
                setStale(true);
              }
            },
          },
        );
        apply(result.data);
      } catch {
        // A visão da conta é complementar: falha aqui não apaga a lista aberta.
      }
    },
    [session],
  );

  useEffect(() => {
    // Primeira carga com loading; trocas de filtro atualizam em silêncio.
    void fetchList(listReady.current);
  }, [fetchList, retry]);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview, retry]);

  useScreenFocus('lobbies', () => {
    void fetchList(true);
    void fetchOverview();
  });

  const open = useMemo(
    () => mergeLobbies(Object.values(pages).map((page) => page?.items ?? [])),
    [pages],
  );
  const profileRanges = useMemo(
    () => (filters.time.mode === 'profile' ? profileWindowRanges(availability) : []),
    [availability, filters.time.mode],
  );
  const discoverable = useMemo(
    () =>
      open.filter(
        (lobby) =>
          discoverableLobby(lobby) &&
          (filters.time.mode !== 'profile' ||
            lobbyInTimeRanges(lobby.scheduled_start_at, profileRanges)),
      ),
    [filters.time.mode, open, profileRanges],
  );
  const profileRangeCount = profileRanges.length;
  const lobbyById = useMemo(() => {
    const map = new Map<string, ClosedLobbySummary>();
    for (const lobby of open) {
      map.set(lobby.id, lobby);
    }
    for (const detail of mine) {
      map.set(detail.id, detail);
    }
    for (const suggestion of Object.values(suggestions)) {
      map.set(suggestion.id, suggestion);
    }
    return map;
  }, [mine, open, suggestions]);
  const visibleRequests = useMemo(
    () =>
      myRequests.filter((request) => request.status === 'PENDING' || request.status === 'DECLINED'),
    [myRequests],
  );
  const ownerPending = useMemo(
    () =>
      Object.entries(ownerRequests).flatMap(([lobbyId, requests]) =>
        requests.map((request) => ({ lobbyId, request })),
      ),
    [ownerRequests],
  );
  const totalOnAir = Object.values(pages).reduce((sum, page) => sum + (page?.total ?? 0), 0);
  const hasMore = Object.values(pages).some((page) => page != null && page.offset < page.total);
  const activeFilterCount = lobbyActiveFilterCount(filters);
  const filtersActive = activeFilterCount > 0;
  const customTime = filters.time.mode === 'custom' ? filters.time : null;
  const customStart = customTime ? normalizeTime(customTime.start) : null;
  const customEnd = customTime ? normalizeTime(customTime.end) : null;
  const customTimeComplete = customStart !== null && customEnd !== null;
  const timeFilterLabel =
    filters.time.mode === 'profile'
      ? 'Horário do perfil'
      : customStart && customEnd
        ? `${customStart}–${customEnd}`
        : null;

  const updateCustomTime = (patch: Partial<{ date: string; start: string; end: string }>) => {
    if (filters.time.mode === 'custom' && Object.keys(patch).length === 0) {
      return;
    }
    const current =
      filters.time.mode === 'custom'
        ? filters.time
        : {
            mode: 'custom' as const,
            date: todayKeyInZone() ?? '',
            start: '',
            end: '',
          };
    setFilters({ ...filters, time: { ...current, ...patch } });
  };

  const runAction = async (key: string, actionFn: () => Promise<unknown>, success?: string) => {
    if (!session || action) {
      return;
    }
    setAction(key);
    setActionError(null);
    try {
      await actionFn();
      await Promise.all([fetchList(true, true), fetchOverview(true)]);
      if (success) {
        nav.toast(success);
      }
    } catch (error) {
      setActionError(errorCopy(error));
    } finally {
      setAction(null);
    }
  };

  const join = (lobby: ClosedLobbySummary) => {
    if (!session) {
      return;
    }
    void runAction(
      `${lobby.id}:join`,
      async () => {
        await api.closedLobbies.join(session.accessToken, lobby.id);
        rememberLobbyForUser(session.userId, lobby.id);
        nav.go('lobby-view', { lobbyId: lobby.id });
      },
      'Você entrou no lobby.',
    );
  };

  const requestJoin = (lobby: ClosedLobbySummary) => {
    if (!session) {
      return;
    }
    void runAction(
      `${lobby.id}:request`,
      async () => {
        await api.closedLobbies.requestJoin(session.accessToken, lobby.id);
        rememberLobbyForUser(session.userId, lobby.id);
      },
      'Pedido enviado. O dono decide.',
    );
  };

  const leave = (lobby: ClosedLobbySummary) => {
    if (!session) {
      return;
    }
    void runAction(
      `${lobby.id}:leave`,
      () => api.closedLobbies.leave(session.accessToken, lobby.id),
      'Você saiu do lobby.',
    );
  };

  const cancel = (lobby: ClosedLobbySummary) => {
    if (!session) {
      return;
    }
    void runAction(
      `${lobby.id}:cancel`,
      () => api.closedLobbies.cancel(session.accessToken, lobby.id),
      'Lobby cancelado.',
    );
  };

  const decideRequest = (
    lobbyId: string,
    request: ClosedLobbyJoinRequest,
    decision: 'approve' | 'decline',
  ) => {
    if (!session) {
      return;
    }
    void runAction(
      `${request.id}:${decision}`,
      () =>
        decision === 'approve'
          ? api.closedLobbies.approveJoinRequest(session.accessToken, lobbyId, request.id)
          : api.closedLobbies.declineJoinRequest(session.accessToken, lobbyId, request.id),
      decision === 'approve' ? 'Pedido aprovado.' : 'Pedido recusado.',
    );
  };

  const withdraw = (request: ClosedLobbyJoinRequest) => {
    if (!session) {
      return;
    }
    void runAction(
      `${request.id}:withdraw`,
      () => api.closedLobbies.cancelJoinRequest(session.accessToken, request.lobby_id, request.id),
      'Pedido retirado.',
    );
  };

  const loadMore = async () => {
    if (!session || moreLock.current) {
      return;
    }
    const modes = (Object.keys(pages) as Mode[]).filter((mode) => {
      const page = pages[mode];
      return page != null && page.offset < page.total;
    });
    if (modes.length === 0) {
      return;
    }
    moreLock.current = true;
    setLoadingMore(true);
    setActionError(null);
    const seq = listSeq.current;
    const token = session.accessToken;
    const params = lobbyFilterParams(filters, new Date(), availability);
    try {
      const results = await Promise.all(
        modes.map((mode) =>
          api.closedLobbies.list(token, {
            ...params,
            queue_join_mode: mode,
            limit: PAGE_SIZE,
            offset: pages[mode]?.offset ?? 0,
          }),
        ),
      );
      if (seq !== listSeq.current) {
        return;
      }
      setPages((current) => {
        const next = { ...current };
        modes.forEach((mode, index) => {
          const previous = next[mode];
          const page = results[index];
          if (!previous) {
            return;
          }
          next[mode] = {
            items: [...previous.items, ...page.items],
            total: page.total,
            offset: page.offset + page.limit,
          };
        });
        return next;
      });
    } catch (error) {
      setActionError(errorCopy(error));
    } finally {
      moreLock.current = false;
      setLoadingMore(false);
    }
  };

  if (!session) {
    return (
      <Page brandHeader title="Lobbies">
        <StateScreen
          icon="lock"
          title="Entre para ver os lobbies"
          text="Lobbies ficam na sua conta, com os pedidos e as vagas de cada sala."
        />
      </Page>
    );
  }

  if (status === 'loading') {
    return (
      <Page brandHeader title="Lobbies">
        <LoadingState label="Buscando lobbies abertos." variant="list" />
      </Page>
    );
  }

  if (status === 'error') {
    return (
      <Page brandHeader title="Lobbies">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar os lobbies"
          text={loadError ?? 'Verifique a conexão e tente de novo.'}
          actions={
            <Btn tone="primary" onPress={() => setRetry((value) => value + 1)}>
              Tentar de novo
            </Btn>
          }
        />
      </Page>
    );
  }

  return (
    <Page brandHeader title="Lobbies">
      {stale ? (
        <View style={{ gap: 8 }}>
          <Notice tone="orange" icon="wifi-off">
            Mostrando a última lista salva neste aparelho. A atualização falhou.
          </Notice>
          <Btn
            small
            block={false}
            tone="ghost"
            onPress={() => {
              void fetchList(true, true);
              void fetchOverview(true);
            }}
          >
            Tentar atualizar
          </Btn>
        </View>
      ) : null}
      <Row between wrap gap={8}>
        <Badge tone="lime">{`${totalOnAir} no ar`}</Badge>
        <Txt variant="tiny" style={{ fontVariant: ['tabular-nums'] }}>
          {`${plural(discoverable.length, 'lobby aberto', 'lobbies abertos')}`}
        </Txt>
      </Row>

      {actionError ? (
        <Notice tone="orange" icon="alert">
          {actionError}
        </Notice>
      ) : null}

      {filters.time.mode === 'profile' && availability.length === 0 ? (
        <Notice tone="orange" icon="alert">
          Seu perfil está sem janelas de disponibilidade. Limpe o horário do perfil ou cadastre uma
          janela em Perfil.
        </Notice>
      ) : null}

      <Card tone="flat" padding={14}>
        <Pressable
          onPress={() => setFiltersExpanded(!filtersExpanded)}
          accessibilityRole="button"
          accessibilityState={{ expanded: filtersExpanded }}
          accessibilityLabel={`Filtros. ${
            activeFilterCount === 0
              ? 'Nenhum filtro ativo'
              : `${activeFilterCount} ${activeFilterCount === 1 ? 'ativo' : 'ativos'}`
          }. Toque para ${filtersExpanded ? 'recolher' : 'abrir'}.`}
          style={({ pressed }) => ({
            minHeight: 44,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Icon name="filter" size={18} color={palette.ink} />
          <Text
            style={{ flex: 1, fontSize: 14, lineHeight: 19, fontWeight: '800', color: palette.ink }}
          >
            Filtros
          </Text>
          {activeFilterCount > 0 ? (
            <Badge tone="lime">
              {`${activeFilterCount} ${activeFilterCount === 1 ? 'ativo' : 'ativos'}`}
            </Badge>
          ) : (
            <Txt variant="tiny">Nenhum ativo</Txt>
          )}
          <Text style={{ fontSize: 14, lineHeight: 19, color: palette.muted }}>
            {filtersExpanded ? '▾' : '▸'}
          </Text>
        </Pressable>

        {filtersExpanded ? (
          <View style={{ gap: 12, marginTop: 10 }}>
            <Field label="Esporte">
              <ChipRow>
                <Chip
                  on={filters.sportId === null}
                  onPress={() => setFilters({ ...filters, sportId: null })}
                >
                  Todos
                </Chip>
                {catalog.map((sport: Sport) => (
                  <Chip
                    key={sport.id}
                    on={filters.sportId === sport.id}
                    onPress={() => setFilters({ ...filters, sportId: sport.id })}
                  >
                    {sport.name}
                  </Chip>
                ))}
              </ChipRow>
            </Field>
            <Field label="Horário">
              <View style={{ gap: 10 }}>
                <ChipRow>
                  {LOBBY_TIME_FILTERS.map((option) => {
                    const profileBlocked = option.id === 'profile' && availability.length === 0;
                    return (
                      <Chip
                        key={option.id}
                        on={filters.time.mode === option.id}
                        disabled={profileBlocked}
                        icon={profileBlocked ? 'lock' : undefined}
                        onPress={() => {
                          if (option.id === 'custom') {
                            updateCustomTime({});
                          } else if (filters.time.mode !== 'profile') {
                            setFilters({ ...filters, time: { mode: 'profile' } });
                          }
                        }}
                      >
                        {option.label}
                      </Chip>
                    );
                  })}
                </ChipRow>
                {customTime ? (
                  <>
                    <DateField
                      label="Dia"
                      value={customTime.date}
                      onChange={(date) => updateCustomTime({ date })}
                    />
                    <Row gap={10} wrap>
                      <View style={{ flexGrow: 1, flexBasis: 130, minWidth: 0 }}>
                        <TimeField
                          label="Início"
                          value={customTime.start}
                          onChange={(start) => updateCustomTime({ start })}
                          accessibilityLabel="Horário de início do filtro"
                        />
                      </View>
                      <View style={{ flexGrow: 1, flexBasis: 130, minWidth: 0 }}>
                        <TimeField
                          label="Fim"
                          value={customTime.end}
                          onChange={(end) => updateCustomTime({ end })}
                          returnKeyType="done"
                          accessibilityLabel="Horário de fim do filtro"
                        />
                      </View>
                    </Row>
                    <Txt variant="tiny">
                      {customTimeComplete
                        ? `Ativo: ${timeFilterLabel}. Fim antes do início vale para o dia seguinte.`
                        : 'Informe início e fim no formato HH:MM para aplicar o filtro.'}
                    </Txt>
                  </>
                ) : null}
                {filters.time.mode === 'profile' && availability.length > 0 ? (
                  <Txt variant="tiny">
                    {`Usando ${plural(profileRangeCount, 'janela', 'janelas')} do seu perfil nos próximos ${LOBBY_PROFILE_HORIZON_DAYS} dias.`}
                  </Txt>
                ) : null}
                {availability.length === 0 ? (
                  <Txt variant="tiny">
                    O horário do perfil usa as janelas da sua disponibilidade; cadastre uma em
                    Perfil para habilitar.
                  </Txt>
                ) : null}
                {filters.time.mode !== 'off' ? (
                  <TextBtn onPress={() => setFilters({ ...filters, time: { mode: 'off' } })}>
                    Limpar horário
                  </TextBtn>
                ) : (
                  <Txt variant="tiny">Sem filtro de horário; mostra qualquer data.</Txt>
                )}
                <Txt variant="tiny">Fuso {LOBBY_TIME_ZONE}.</Txt>
              </View>
            </Field>
            <Field label="Quadra">
              <ChipRow>
                {[
                  { id: 'any' as const, label: 'Todas' },
                  { id: 'PUBLIC' as const, label: 'Pública' },
                  { id: 'PRIVATE' as const, label: 'Privada' },
                ].map((option) => (
                  <Chip
                    key={option.id}
                    on={filters.courtType === option.id}
                    onPress={() => setFilters({ ...filters, courtType: option.id })}
                  >
                    {option.label}
                  </Chip>
                ))}
              </ChipRow>
            </Field>
            <Field label="Nível">
              <ChipRow>
                {[
                  { id: 'any' as const, label: 'Todos' },
                  { id: 'beginner' as const, label: 'Iniciante' },
                  { id: 'intermediate' as const, label: 'Intermediário' },
                  { id: 'advanced' as const, label: 'Avançado' },
                ].map((option) => (
                  <Chip
                    key={option.id}
                    on={filters.level === option.id}
                    onPress={() => setFilters({ ...filters, level: option.id })}
                  >
                    {option.label}
                  </Chip>
                ))}
              </ChipRow>
            </Field>
            <Field label="Modo">
              <Seg>
                {[
                  { id: 'all' as const, label: 'Todos' },
                  { id: 'AUTO' as const, label: 'Entrar direto' },
                  { id: 'APPROVAL' as const, label: 'Pedir entrada' },
                ].map((option) => (
                  <SegBtn
                    key={option.id}
                    on={filters.mode === option.id}
                    onPress={() => setFilters({ ...filters, mode: option.id })}
                  >
                    {option.label}
                  </SegBtn>
                ))}
              </Seg>
            </Field>
            <Txt variant="tiny">
              Cidade e região não entram nos filtros dos lobbies; a lista mostra o que está aberto.
            </Txt>
            {filtersActive ? (
              <TextBtn onPress={() => setFilters(DEFAULT_LOBBY_FILTERS)}>Limpar filtros</TextBtn>
            ) : null}
          </View>
        ) : null}
      </Card>

      {mine.length || ownerPending.length || visibleRequests.length ? (
        <View style={{ gap: 12 }}>
          {mine.length ? (
            <View style={{ gap: 10 }}>
              <SectionTitle right={<Badge>{mine.length}</Badge>}>Seus lobbies</SectionTitle>
              {mine.map((lobby) => (
                <Card key={lobby.id} tone="flat" padding={14}>
                  <View style={{ gap: 8 }}>
                    <Row between gap={8} wrap>
                      <Row gap={6} wrap>
                        <Badge tone="blue">{lobbyModeLabel(lobby.queue_join_mode)}</Badge>
                        <Badge tone={lobbyStatusTone(lobby.status)}>
                          {lobbyStatusLabel(lobby.status)}
                        </Badge>
                        {lobby.viewer.is_owner ? <Badge>Dono</Badge> : <Badge>Participante</Badge>}
                      </Row>
                      <Txt variant="tiny" style={{ fontVariant: ['tabular-nums'] }}>
                        {`${lobby.participant_count}/${lobby.max_players}`}
                      </Txt>
                    </Row>
                    <Text
                      style={{
                        fontSize: 15,
                        lineHeight: 20,
                        fontWeight: '800',
                        color: palette.ink,
                      }}
                    >
                      {`${lobby.sport.name} · ${lobby.format.name}`}
                    </Text>
                    <LobbyFacts lobby={lobby} />
                    <BtnRow>
                      <Btn
                        small
                        tone="ghost"
                        onPress={() => nav.go('lobby-view', { lobbyId: lobby.id })}
                      >
                        Abrir
                      </Btn>
                      {lobby.viewer.is_owner ? (
                        <Btn
                          small
                          tone="danger"
                          disabled={action === `${lobby.id}:cancel` || lobby.status === 'CONFIRMED'}
                          onPress={() => cancel(lobby)}
                        >
                          {action === `${lobby.id}:cancel` ? 'Cancelando…' : 'Cancelar'}
                        </Btn>
                      ) : lobby.status === 'OPEN' || lobby.status === 'FULL' ? (
                        <Btn
                          small
                          tone="ghost"
                          disabled={action === `${lobby.id}:leave`}
                          onPress={() => leave(lobby)}
                        >
                          {action === `${lobby.id}:leave` ? 'Saindo…' : 'Sair'}
                        </Btn>
                      ) : null}
                    </BtnRow>
                  </View>
                </Card>
              ))}
            </View>
          ) : null}

          {ownerPending.length ? (
            <View style={{ gap: 10 }}>
              <SectionTitle right={<Badge tone="orange">{ownerPending.length}</Badge>}>
                Pedidos para você
              </SectionTitle>
              <Card tone="flat" padding={0}>
                {ownerPending.map(({ lobbyId, request }, index) => (
                  <View
                    key={request.id}
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 12,
                      borderBottomWidth: index === ownerPending.length - 1 ? 0 : 1,
                      borderBottomColor: palette.line,
                    }}
                  >
                    <RequestRow
                      request={request}
                      lobby={lobbyById.get(lobbyId)}
                      busy={
                        action === `${request.id}:approve` || action === `${request.id}:decline`
                      }
                      onApprove={() => decideRequest(lobbyId, request, 'approve')}
                      onDecline={() => decideRequest(lobbyId, request, 'decline')}
                    />
                  </View>
                ))}
              </Card>
            </View>
          ) : null}

          {visibleRequests.length ? (
            <View style={{ gap: 10 }}>
              <SectionTitle right={<Badge>{visibleRequests.length}</Badge>}>
                Seus pedidos
              </SectionTitle>
              <Card tone="flat" padding={0}>
                {visibleRequests.map((request, index) => (
                  <View
                    key={request.id}
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 12,
                      borderBottomWidth: index === visibleRequests.length - 1 ? 0 : 1,
                      borderBottomColor: palette.line,
                    }}
                  >
                    <RequestRow
                      request={request}
                      lobby={lobbyById.get(request.lobby_id)}
                      busy={action === `${request.id}:withdraw`}
                      onWithdraw={
                        request.status === 'PENDING' ? () => withdraw(request) : undefined
                      }
                    />
                  </View>
                ))}
              </Card>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={{ gap: 12 }}>
        <SectionTitle
          right={
            listRefreshing ? (
              <Badge>Atualizando…</Badge>
            ) : (
              <Badge tone="lime">{discoverable.length}</Badge>
            )
          }
        >
          Abertos agora
        </SectionTitle>
        {discoverable.length === 0 ? (
          <EmptyState
            title={filtersActive ? 'Nenhum lobby com esses filtros' : 'Nenhum lobby aberto agora'}
            text={
              filtersActive
                ? 'Tire um filtro ou crie o seu lobby para abrir uma vaga.'
                : 'Assim que alguém abrir um lobby, ele aparece aqui.'
            }
          />
        ) : (
          <View style={{ gap: 10 }}>
            {discoverable.map((lobby) => (
              <LobbyRowCard
                key={lobby.id}
                lobby={lobby}
                suggestion={suggestions[lobby.id]}
                busy={action === `${lobby.id}:join` || action === `${lobby.id}:request`}
                onOpen={() => nav.go('lobby-view', { lobbyId: lobby.id })}
                onJoin={() => join(lobby)}
                onRequest={() => requestJoin(lobby)}
              />
            ))}
          </View>
        )}
        {hasMore ? (
          <Btn tone="ghost" onPress={() => void loadMore()} disabled={loadingMore}>
            {loadingMore ? 'Carregando…' : 'Carregar mais'}
          </Btn>
        ) : null}
      </View>

      <Btn tone="primary" icon="plus" onPress={() => nav.go('lobby-create')}>
        Criar lobby
      </Btn>
      <Txt variant="tiny">
        Lobby só de convidados é grátis. Abrir à fila casual usa 1 Chave de Lobby; a chave volta se
        o lobby for cancelado antes de confirmar.
      </Txt>
    </Page>
  );
}

export function LobbyViewScreen() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, invites } = useApp();
  const lobbyId = typeof nav.params.lobbyId === 'string' ? nav.params.lobbyId : '';
  const [detail, setDetail] = useState<ClosedLobbyDetail | null>(null);
  const [requests, setRequests] = useState<ClosedLobbyJoinRequest[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const sequence = useRef(0);

  const load = useCallback(
    async (quiet: boolean) => {
      if (!session || !lobbyId) {
        setStatus('error');
        setError('Lobby não informado.');
        return;
      }
      const seq = ++sequence.current;
      if (!quiet) {
        setStatus('loading');
      }
      setError(null);
      try {
        const [lobby, joinRequests] = await Promise.all([
          api.closedLobbies.get(session.accessToken, lobbyId),
          api.closedLobbies.joinRequests(session.accessToken, lobbyId).catch(() => []),
        ]);
        if (seq !== sequence.current) {
          return;
        }
        if (lobby.viewer.is_owner || lobby.viewer.is_member) {
          rememberLobbyForUser(session.userId, lobby.id);
        } else {
          forgetLobbyForUser(session.userId, lobby.id);
        }
        setDetail(lobby);
        setRequests(joinRequests);
        setStatus('ready');
      } catch (caught) {
        if (seq !== sequence.current) {
          return;
        }
        setStatus('error');
        setError(errorCopy(caught));
      }
    },
    [lobbyId, session],
  );

  useEffect(() => {
    // Carga inicial do detalhe; o estado é atualizado no callback da chamada.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(false);
  }, [load, retry]);

  useScreenFocus('lobby-view', () => {
    void load(true);
  });

  const runAction = async (key: string, actionFn: () => Promise<unknown>, success: string) => {
    if (!session || action) {
      return;
    }
    setAction(key);
    setActionError(null);
    try {
      await actionFn();
      await load(true);
      nav.toast(success);
    } catch (caught) {
      setActionError(errorCopy(caught));
    } finally {
      setAction(null);
    }
  };

  if (!session) {
    return (
      <Page brandHeader title="Lobby">
        <StateScreen
          icon="lock"
          title="Entre para ver o lobby"
          text="O detalhe do lobby é da sua conta."
        />
      </Page>
    );
  }

  if (status === 'loading') {
    return (
      <Page brandHeader title="Lobby">
        <LoadingState label="Buscando o lobby." variant="list" />
      </Page>
    );
  }

  if (status === 'error' || !detail) {
    return (
      <Page brandHeader title="Lobby">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível abrir o lobby"
          text={error ?? 'Tente de novo em instantes.'}
          actions={
            <>
              <Btn tone="primary" onPress={() => setRetry((value) => value + 1)}>
                Tentar de novo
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

  const isOwner = detail.viewer.is_owner;
  const isMember = detail.viewer.is_member;
  const pendingRequests = requests.filter((request) => request.status === 'PENDING');
  const ownPending = requests.find(
    (request) => request.status === 'PENDING' && request.user_id === session.userId,
  );
  const lobbyInvites = invitesForLobby(invites, detail.id);
  const pendingLobbyInvites = pendingInvitesForLobby(invites, detail.id);
  const canInviteFriends = (isOwner || isMember) && detail.queue_join_mode === 'CLOSED';
  const showInviteSection =
    detail.queue_join_mode === 'CLOSED' && (canInviteFriends || lobbyInvites.length > 0);
  const canJoin = !isMember && detail.status === 'OPEN' && detail.spots_left > 0;
  const tickets =
    detail.court_type === 'PRIVATE'
      ? detail.tickets_required_min != null
        ? `${detail.tickets_required_min} ingressos (saldo verificado, não consumido)`
        : 'Mínimo não informado'
      : 'Quadra pública · sem ingressos';

  return (
    <Page brandHeader title="Lobby">
      {actionError ? (
        <Notice tone="orange" icon="alert">
          {actionError}
        </Notice>
      ) : null}

      <View style={{ gap: 8 }}>
        <Row between wrap gap={8}>
          <Row gap={6} wrap>
            <Badge tone={detail.queue_join_mode === 'AUTO' ? 'blue' : 'orange'}>
              {lobbyModeLabel(detail.queue_join_mode)}
            </Badge>
            <Badge tone={lobbyStatusTone(detail.status)}>{lobbyStatusLabel(detail.status)}</Badge>
          </Row>
          <Txt variant="tiny" style={{ fontVariant: ['tabular-nums'] }}>
            {`${detail.participant_count}/${detail.max_players}`}
          </Txt>
        </Row>
        <Text
          style={{
            fontFamily: displayFamily,
            fontSize: 34,
            lineHeight: 34,
            letterSpacing: -0.4,
            textTransform: 'uppercase',
            color: palette.ink,
            includeFontPadding: false,
          }}
        >
          {`${detail.sport.name} ${detail.format.name}`}
        </Text>
        <Txt variant="tiny">
          {`${shortDateTime(detail.scheduled_start_at)} · ${detail.duration_minutes} min · ${lobbySpotsLabel(
            detail,
          )}`}
        </Txt>
      </View>

      <Card tone="flat" padding={14}>
        <Kv label="Quadra" value={lobbyCourtLabel(detail.court_type)} />
        <Kv label="Nível" value={lobbyLevelLabel(detail.level)} />
        <Kv label="Jogadores" value={`${detail.participant_count} de ${detail.max_players}`} />
        <Kv label="Mínimo" value={`${detail.min_players} jogadores`} />
        <Kv label="Dono" value={playerHandle(detail.owner.display_name, detail.owner.tag)} />
        <Kv label="Ingressos" value={tickets} />
        <Kv label="Fim" value={shortDateTime(detail.scheduled_end_at)} />
      </Card>

      {isOwner && pendingRequests.length ? (
        <View style={{ gap: 10 }}>
          <SectionTitle right={<Badge tone="orange">{pendingRequests.length}</Badge>}>
            Pedidos pendentes
          </SectionTitle>
          <Card tone="flat" padding={0}>
            {pendingRequests.map((request, index) => (
              <View
                key={request.id}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 12,
                  borderBottomWidth: index === pendingRequests.length - 1 ? 0 : 1,
                  borderBottomColor: palette.line,
                }}
              >
                <RequestRow
                  request={request}
                  lobby={detail}
                  busy={action === `${request.id}:approve` || action === `${request.id}:decline`}
                  onApprove={() =>
                    void runAction(
                      `${request.id}:approve`,
                      () =>
                        api.closedLobbies.approveJoinRequest(
                          session.accessToken,
                          detail.id,
                          request.id,
                        ),
                      'Pedido aprovado.',
                    )
                  }
                  onDecline={() =>
                    void runAction(
                      `${request.id}:decline`,
                      () =>
                        api.closedLobbies.declineJoinRequest(
                          session.accessToken,
                          detail.id,
                          request.id,
                        ),
                      'Pedido recusado.',
                    )
                  }
                />
              </View>
            ))}
          </Card>
        </View>
      ) : null}

      {ownPending ? (
        <Notice tone="blue" icon="info">
          Seu pedido está pendente com o dono.
        </Notice>
      ) : null}

      {showInviteSection ? (
        <View style={{ gap: 10 }}>
          <SectionTitle
            right={
              pendingLobbyInvites.length ? (
                <Badge tone="orange">{pendingLobbyInvites.length}</Badge>
              ) : undefined
            }
          >
            {canInviteFriends ? 'Convidar amigos' : 'Convites do lobby'}
          </SectionTitle>
          {canInviteFriends ? (
            <>
              <Btn
                tone="primary"
                icon="plus"
                onPress={() => nav.go('lobby-invite', { lobbyId: detail.id })}
              >
                Convidar amigos
              </Btn>
              <Txt variant="tiny">
                Só amigos aceitos podem ser convidados. O convite não garante vaga.
              </Txt>
            </>
          ) : null}
          {lobbyInvites.length ? (
            <Card tone="flat" padding={0}>
              {lobbyInvites.map((invite, index) => {
                const mine = invite.invitee_id === session.userId;
                const pending = isLobbyInvitePending(invite);
                return (
                  <View
                    key={invite.id}
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 12,
                      borderBottomWidth: index === lobbyInvites.length - 1 ? 0 : 1,
                      borderBottomColor: palette.line,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text
                        numberOfLines={1}
                        style={{ fontSize: 13.5, fontWeight: '700', color: palette.ink }}
                      >
                        {mine ? 'Seu convite' : 'Convite do lobby'}
                      </Text>
                      <Txt variant="tiny">
                        {`Enviado ${shortDateTime(invite.created_at)} · expira ${shortDateTime(
                          invite.expires_at,
                        )}`}
                      </Txt>
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 6 }}>
                      <Badge tone={pending ? 'orange' : 'green'}>
                        {lobbyInviteStatusLabel(invite.status)}
                      </Badge>
                      {mine && pending ? (
                        <Btn
                          small
                          block={false}
                          tone="primary"
                          onPress={() => nav.go('lobby-invite-received', { inviteId: invite.id })}
                        >
                          Responder
                        </Btn>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </Card>
          ) : null}
        </View>
      ) : null}

      <View style={{ gap: 10 }}>
        <SectionTitle right={<Badge>{detail.participants.length}</Badge>}>
          Participantes
        </SectionTitle>
        <Card tone="flat" padding={0}>
          {detail.participants.map((person, index) => (
            <View
              key={person.user_id}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 11,
                borderBottomWidth: index === detail.participants.length - 1 ? 0 : 1,
                borderBottomColor: palette.line,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <Text
                numberOfLines={1}
                style={{ flex: 1, fontSize: 13.5, fontWeight: '700', color: palette.ink }}
              >
                {playerHandle(person.display_name, person.tag)}
              </Text>
              {person.user_id === detail.owner.user_id ? <Badge>Dono</Badge> : null}
            </View>
          ))}
        </Card>
      </View>

      {isOwner ? (
        <Btn
          tone="danger"
          disabled={
            action === 'cancel' || detail.status === 'CONFIRMED' || detail.status === 'CANCELLED'
          }
          onPress={() =>
            void runAction(
              'cancel',
              () => api.closedLobbies.cancel(session.accessToken, detail.id),
              'Lobby cancelado.',
            )
          }
        >
          {action === 'cancel' ? 'Cancelando…' : 'Cancelar lobby'}
        </Btn>
      ) : isMember ? (
        <Btn
          tone="ghost"
          disabled={action === 'leave' || !(detail.status === 'OPEN' || detail.status === 'FULL')}
          onPress={() =>
            void runAction(
              'leave',
              () => api.closedLobbies.leave(session.accessToken, detail.id),
              'Você saiu do lobby.',
            )
          }
        >
          {action === 'leave' ? 'Saindo…' : 'Sair do lobby'}
        </Btn>
      ) : detail.queue_join_mode === 'CLOSED' ? (
        <Notice tone="blue" icon="lock">
          Lobby só de convidados. A entrada é pelo convite do dono.
        </Notice>
      ) : detail.queue_join_mode === 'APPROVAL' ? (
        <Btn
          tone="primary"
          disabled={!canJoin || !!ownPending || action === 'request'}
          onPress={() =>
            void runAction(
              'request',
              () => api.closedLobbies.requestJoin(session.accessToken, detail.id),
              'Pedido enviado. O dono decide.',
            )
          }
        >
          {action === 'request' ? 'Enviando…' : 'Pedir entrada'}
        </Btn>
      ) : (
        <Btn
          tone="primary"
          disabled={!canJoin || action === 'join'}
          onPress={() =>
            void runAction(
              'join',
              () => api.closedLobbies.join(session.accessToken, detail.id),
              'Você entrou no lobby.',
            )
          }
        >
          {action === 'join' ? 'Entrando…' : 'Entrar'}
        </Btn>
      )}

      {isOwner ? (
        <Txt variant="tiny">
          Cancelar devolve a Chave de Lobby reservada, se ela ainda não foi consumida.
        </Txt>
      ) : null}
      <Txt variant="tiny">
        Enquete de quadra, escolha da quadra e rateio de ingressos ainda não estão no app.
      </Txt>
    </Page>
  );
}

export const lobbyScreens: ScreenDef[] = [
  { id: 'lobbies', tab: 'explorar', parent: 'explore', render: () => <LobbiesScreen /> },
  { id: 'lobby-view', tab: 'social', render: () => <LobbyViewScreen /> },
];
