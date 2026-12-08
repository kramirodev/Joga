import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Linking, Pressable, View } from 'react-native';
import * as Location from 'expo-location';

import { api, apiAssetUrl, ApiError } from '../api/client';
import type {
  BookableVenue,
  BookableVenueDetail,
  BookableVenueSpace,
  Booking,
  BookingPayment as BookingPaymentData,
  MatchSummary,
  ResultView,
  Substitute,
} from '../api/types';
import { useApp } from '../state/app';
import { lobbyIdFromQueue } from '../state/queueState';
import { eloFromProgress } from '../state/elo';
import { honorRecordFor, honorWindowStatus } from '../state/honor';
import { useNav, useTheme, type Params } from '../state/context';
import { useActiveInterval } from '../state/useActiveInterval';
import { IdentityBadge } from '../ui/IdentityBadge';
import { identityFromSeed } from '../ui/identity';
import { PaymentPix, paymentState } from '../ui/PaymentPix';
import { useBetaMoneyGate } from '../ui/betaMoney';
import {
  Badge,
  Btn,
  BtnRow,
  Card,
  CardList,
  Check,
  Chip,
  ChipRow,
  EmptyState,
  IconBtn,
  Input,
  Kv,
  ListRow,
  LoadingState,
  Notice,
  Page,
  Photo,
  PlayerRow,
  Row,
  StateScreen,
  Textarea,
  TextBtn,
  TimerCard,
  Txt,
} from '../ui/kit';
import {
  cents,
  dateOnly,
  shortDateTime,
  timeOnly,
  zonedShortDateTime,
  zonedDateOnly,
  zonedTimeOnly,
} from '../ui/datetime';
import {
  PriceBreakdown,
  TicketConversionTable,
  bookingPrice,
  participantPrice,
} from '../ui/PriceBreakdown';
import { formatFamily, referenceBreakdown, TICKET_REFERENCE_CENTS } from '../ui/tickets';
import { VenueFilterSheet } from '../ui/VenueFilterSheet';
import {
  DEFAULT_VENUE_FILTERS,
  filterChips,
  filtersEqual,
  formatOptionLabel,
  isDefaultFilters,
  searchVenues,
  venueFilterParams,
  type VenueFilters,
} from '../ui/venueFilters';
import { HonorScreen } from './honor';
import { Text } from '../ui/text';
import { Muted, Kicker, ScreenHero } from '../ui/editorial';
import { displayFamily } from '../ui/theme';
import type { ScreenDef } from './types';

type ToastNav = {
  toast: (message: string) => void;
  go: (id: string, params?: Params) => void;
};

type TicketShortage = { needed?: number | null; available?: number | null };

function toastError(nav: ToastNav, error: unknown, shortage?: TicketShortage) {
  if (error instanceof ApiError) {
    if (error.code === 'insufficient_tickets') {
      nav.go('insufficient-tickets', {
        ...(shortage?.needed != null ? { needed: shortage.needed } : {}),
        ...(shortage?.available != null ? { available: shortage.available } : {}),
      });
      return;
    }
    const map: Record<string, string> = {
      payout_not_ready:
        'A quadra ainda não está habilitada para receber repasse. Escolha outra quadra.',
      space_unavailable: 'Esse horário acabou de ser ocupado. Escolha outro horário.',
      insufficient_lead_time:
        'Não há tempo hábil para confirmar esta reserva. Escolha um horário mais tarde.',
      tickets_not_configured: 'A quadra ainda não configurou ingressos para este formato.',
      band_missing: 'A quadra não definiu a faixa de preço para este horário.',
      booking_not_found: 'Reserva não encontrada.',
      forbidden: 'Você não participa deste lobby.',
      network_unavailable: 'Sem conexão. Tente novamente.',
      request_timeout: 'A conexão demorou demais. Tente novamente.',
      invalid_transition: 'Esta ação não é válida no estado atual da reserva.',
      cancellation_closed: 'O prazo de cancelamento desta reserva já passou.',
      presence_window_closed: 'O pré-check-in ou a confirmação de presença está fora da janela.',
      presence_closed: 'A presença desta reserva já foi encerrada.',
      too_far: 'Você está longe demais da quadra para confirmar a presença.',
      low_accuracy: 'O GPS do aparelho não tem precisão suficiente. Tente novamente.',
      pre_check_in_required: 'Faça o pré-check-in antes de confirmar a presença.',
    };
    if (map[error.code]) {
      nav.toast(map[error.code]);
      return;
    }
    if (error.status === 0) {
      nav.toast('Sem conexão. Tente novamente.');
      return;
    }
    nav.toast('Não foi possível concluir a ação.');
  } else {
    nav.toast('Não foi possível concluir a ação.');
  }
}

function venueLocation(venue: BookableVenue): string {
  return [venue.address_line, venue.city, venue.state].filter(Boolean).join(' · ');
}

function ticketCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'ingresso' : 'ingressos'}`;
}

function ticketsPerSeatLabel(tickets: number): string {
  return `${ticketCountLabel(tickets)}/vaga`;
}

function PublicVenueBadge() {
  return (
    <View accessible accessibilityLabel="Quadra pública" accessibilityRole="text">
      <Badge tone="blue">Quadra pública</Badge>
    </View>
  );
}

function weekdayLabel(day: number): string {
  return ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'][day - 1] ?? 'Dia';
}

function humanizeBand(code: string): string {
  return code.replaceAll('_', ' ');
}

const VENUE_PAGE_SIZE = 20;
const VENUE_SEARCH_PAGE_SIZE = 50;
/** Limite do conjunto baixado para a busca textual; não há busca no contrato. */
const VENUE_SEARCH_CAP = 250;

function Venues() {
  const nav = useNav();
  const { session, profile, catalog, loadCatalog } = useApp();
  const [data, setData] = useState<{
    key: string;
    venues: BookableVenue[];
    total: number;
    page: number;
    capped: boolean;
  } | null>(null);
  const [error, setError] = useState<{ key: string; regionRequired: boolean } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [filters, setFilters] = useState<VenueFilters>(DEFAULT_VENUE_FILTERS);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [catalogSettled, setCatalogSettled] = useState(false);
  const [catalogTick, setCatalogTick] = useState(0);
  const requestSeq = useRef(0);
  const loadMoreLock = useRef(false);
  const city = profile?.region?.city ?? null;
  const regionDefined = profile?.region != null;
  const effectiveFilters = useMemo<VenueFilters>(
    () => (regionDefined ? filters : { ...filters, maxKm: null }),
    [filters, regionDefined],
  );
  const requestKey = [
    appliedQuery,
    effectiveFilters.coverage,
    effectiveFilters.maxKm ?? '',
    effectiveFilters.formatId ?? '',
    city ?? '',
    retryTick,
  ].join('|');

  useEffect(() => {
    const timer = setTimeout(() => setAppliedQuery(query.trim()), 350);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (catalog.length > 0) {
      return;
    }
    let active = true;
    loadCatalog()
      .then(() => {
        if (active) {
          setCatalogFailed(false);
          setCatalogSettled(true);
        }
      })
      .catch(() => {
        if (active) {
          setCatalogFailed(true);
          setCatalogSettled(true);
        }
      });
    return () => {
      active = false;
    };
  }, [catalog.length, loadCatalog, catalogTick]);

  useEffect(() => {
    let active = true;
    const seq = ++requestSeq.current;
    const token = session?.accessToken ?? '';
    const params = venueFilterParams(effectiveFilters);
    const run = async () => {
      try {
        if (appliedQuery) {
          // Busca textual não tem parâmetro no contrato: baixa o conjunto
          // completo (até o limite declarado) com os filtros do servidor.
          const collected: BookableVenue[] = [];
          let pageNumber = 1;
          let serverTotal = 0;
          while (collected.length < VENUE_SEARCH_CAP) {
            const result = await api.discovery.bookableVenues(token, {
              page: pageNumber,
              pageSize: VENUE_SEARCH_PAGE_SIZE,
              city,
              ...params,
            });
            serverTotal = result.total;
            collected.push(...result.venues);
            if (
              result.venues.length === 0 ||
              collected.length >= serverTotal ||
              pageNumber * VENUE_SEARCH_PAGE_SIZE >= VENUE_SEARCH_CAP
            ) {
              break;
            }
            pageNumber += 1;
          }
          if (!active || seq !== requestSeq.current) {
            return;
          }
          const venues = collected.slice(0, VENUE_SEARCH_CAP);
          setData({
            key: requestKey,
            venues,
            total: serverTotal,
            page: pageNumber,
            capped: serverTotal > venues.length,
          });
        } else {
          const result = await api.discovery.bookableVenues(token, {
            page: 1,
            pageSize: VENUE_PAGE_SIZE,
            city,
            ...params,
          });
          if (!active || seq !== requestSeq.current) {
            return;
          }
          setData({
            key: requestKey,
            venues: result.venues,
            total: result.total,
            page: result.page,
            capped: false,
          });
        }
        if (active && seq === requestSeq.current) {
          setError(null);
        }
      } catch (cause) {
        if (!active || seq !== requestSeq.current) {
          return;
        }
        setError({
          key: requestKey,
          regionRequired: cause instanceof ApiError && cause.code === 'region_required',
        });
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [appliedQuery, city, effectiveFilters, requestKey, session?.accessToken]);

  const ready = data?.key === requestKey;
  const failed = error?.key === requestKey;
  const venues = useMemo(() => (data?.key === requestKey ? data.venues : []), [data, requestKey]);
  const total = ready ? data.total : 0;
  const page = ready ? data.page : 1;
  const capped = ready && data.capped;
  const loading = !ready && !failed;
  const visible = useMemo(() => searchVenues(venues, appliedQuery), [venues, appliedQuery]);
  const chips = useMemo(
    () =>
      filterChips(effectiveFilters, (formatId) => {
        const fromCatalog = formatOptionLabel(catalog, formatId);
        if (fromCatalog !== 'Esporte') {
          return fromCatalog;
        }
        const fromCard = venues
          .flatMap((venue) => venue.sports ?? [])
          .find((sport) => sport.format_id === formatId);
        return fromCard?.name ?? 'Esporte';
      }),
    [effectiveFilters, catalog, venues],
  );
  const hasRecorte = appliedQuery !== '' || !isDefaultFilters(effectiveFilters);
  const examined = appliedQuery ? venues.length : total;
  const cappedOrderLabel = regionDefined ? 'mais próximas' : 'primeiras';

  const retry = () => setRetryTick((current) => current + 1);

  const retryCatalog = () => {
    setCatalogFailed(false);
    setCatalogSettled(false);
    setCatalogTick((current) => current + 1);
  };

  const removeFilter = (key: 'format' | 'coverage' | 'distance') => {
    setFilters((current) => ({
      ...current,
      ...(key === 'format' ? { formatId: null } : {}),
      ...(key === 'coverage' ? { coverage: 'any' as const } : {}),
      ...(key === 'distance' ? { maxKm: null } : {}),
    }));
  };

  const clearAll = () => {
    setFilters(DEFAULT_VENUE_FILTERS);
    setQuery('');
    setAppliedQuery('');
  };

  const loadMore = async () => {
    if (!session || loadMoreLock.current || appliedQuery || !ready) {
      return;
    }
    loadMoreLock.current = true;
    setLoadingMore(true);
    const seq = requestSeq.current;
    try {
      const result = await api.discovery.bookableVenues(session.accessToken, {
        page: page + 1,
        pageSize: VENUE_PAGE_SIZE,
        city,
        ...venueFilterParams(effectiveFilters),
      });
      if (seq !== requestSeq.current) {
        return;
      }
      setData((current) =>
        current && current.key === requestKey
          ? {
              ...current,
              venues: [...current.venues, ...result.venues],
              total: result.total,
              page: result.page,
            }
          : current,
      );
    } catch {
      nav.toast('Não foi possível carregar mais quadras.');
    } finally {
      loadMoreLock.current = false;
      setLoadingMore(false);
    }
  };

  return (
    <Page brandHeader title="Quadras">
      <Row>
        <Input
          value={query}
          onChangeText={setQuery}
          placeholder="Buscar quadra ou bairro"
          maxLength={60}
          style={{ flex: 1 }}
        />
        <TextBtn onPress={() => setSheetOpen(true)}>Filtrar</TextBtn>
      </Row>
      {chips.length || hasRecorte ? (
        <ChipRow>
          {chips.map((chip) => (
            <Chip
              key={chip.key}
              on
              onPress={() => removeFilter(chip.key)}
              accessibilityLabel={`Remover filtro ${chip.label}`}
            >
              {chip.label}
            </Chip>
          ))}
          {hasRecorte ? (
            <Chip onPress={clearAll} accessibilityLabel="Limpar filtros e busca">
              Limpar tudo
            </Chip>
          ) : null}
        </ChipRow>
      ) : null}
      {hasRecorte && !loading && !failed ? (
        <Txt variant="tiny">
          {visible.length} de {examined} quadras
        </Txt>
      ) : null}
      {capped ? (
        <Notice tone="blue" icon="info">
          Mostrando as {venues.length} quadras {cappedOrderLabel}. Refine a busca ou os filtros para
          ver outras.
        </Notice>
      ) : null}
      {loading ? (
        <LoadingState label="Buscando quadras na sua região." variant="venue" />
      ) : failed ? (
        error?.regionRequired ? (
          <EmptyState
            title="Defina sua região"
            text="A distância é medida a partir da sua região salva."
            actions={
              <>
                <Btn tone="primary" go="region">
                  Definir região
                </Btn>
                <Btn tone="ghost" onPress={() => removeFilter('distance')}>
                  Remover distância
                </Btn>
              </>
            }
          />
        ) : (
          <StateScreen
            icon="wifi-off"
            title="Não foi possível carregar as quadras"
            text="Verifique a conexão e tente novamente. Seus filtros continuam salvos."
            actions={
              <Btn tone="primary" onPress={retry}>
                Tentar novamente
              </Btn>
            }
          />
        )
      ) : visible.length ? (
        visible.map((venue) => (
          <Card
            key={venue.id}
            padding={0}
            style={{ overflow: 'hidden' }}
            onPress={() =>
              nav.go('venue-detail', {
                venueId: venue.id,
                venueName: venue.name,
                venueCity: venue.city,
                covered: venue.covered,
              })
            }
          >
            {venue.photo_url && session ? (
              <Image
                source={{
                  uri: apiAssetUrl(venue.photo_url),
                  headers: { Authorization: `Bearer ${session.accessToken}` },
                }}
                style={{ width: '100%', height: 146 }}
                resizeMode="cover"
              />
            ) : (
              <Photo tone={venue.covered ? 'green' : 'orange'} />
            )}
            <View style={{ padding: 14 }}>
              <Row between>
                <View
                  style={{
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    flexWrap: 'wrap',
                  }}
                >
                  <Txt variant="h3" numberOfLines={2} style={{ flexShrink: 1 }}>
                    {venue.name}
                  </Txt>
                  {venue.is_public === true ? <PublicVenueBadge /> : null}
                </View>
                <Badge tone={venue.covered ? 'green' : 'default'}>
                  {venue.covered ? 'COBERTA' : 'ABERTA'}
                </Badge>
              </Row>
              <Txt variant="tiny" numberOfLines={2} style={{ marginTop: 3 }}>
                {venueLocation(venue) || venue.city}
              </Txt>
              {venue.sports?.length ? (
                <Txt variant="tiny" numberOfLines={1} style={{ marginTop: 2 }}>
                  {Array.from(new Set(venue.sports.map((sport) => sport.name))).join(' · ')}
                </Txt>
              ) : null}
              <Row between style={{ marginTop: 10 }}>
                <Txt variant="tiny">
                  {venue.spaces_count} {venue.spaces_count === 1 ? 'espaço' : 'espaços'}
                  {venue.distance_km != null ? ` · ${venue.distance_km.toFixed(1)} km` : ''}
                </Txt>
                <View style={{ alignItems: 'flex-end', flexShrink: 1, maxWidth: '48%' }}>
                  {venue.min_tickets == null ? (
                    <Txt variant="tiny" align="right">
                      Ingressos não configurados
                    </Txt>
                  ) : venue.min_tickets === 0 ? (
                    <>
                      <Txt variant="num" align="right" style={{ fontSize: 18 }}>
                        Grátis
                      </Txt>
                      <Txt variant="tiny" align="right">
                        quadra pública
                      </Txt>
                    </>
                  ) : (
                    <>
                      <Txt variant="tiny" align="right">
                        a partir de
                      </Txt>
                      <Txt variant="num" align="right" style={{ fontSize: 18 }}>
                        {ticketCountLabel(venue.min_tickets)}
                      </Txt>
                    </>
                  )}
                </View>
              </Row>
            </View>
          </Card>
        ))
      ) : hasRecorte ? (
        <EmptyState
          title={
            capped
              ? `Nenhuma quadra com esses filtros entre as ${venues.length} ${cappedOrderLabel}`
              : 'Nenhuma quadra com esses filtros'
          }
          text={
            capped
              ? 'Refine a busca ou os filtros para ver outras quadras.'
              : 'Ajuste a busca, o esporte, a cobertura ou a distância para ver mais quadras.'
          }
          actions={
            <Btn tone="primary" onPress={clearAll}>
              Limpar tudo
            </Btn>
          }
        />
      ) : (
        <EmptyState
          title={profile?.region ? 'Nenhuma quadra encontrada' : 'Defina sua região'}
          text={
            profile?.region
              ? 'Ainda não há quadras reserváveis nesta região. Tente outra cidade ou volte mais tarde.'
              : 'Defina sua região para descobrir quadras reserváveis perto de você.'
          }
          actions={
            <Btn tone="primary" go="region">
              Definir região
            </Btn>
          }
        />
      )}
      {!appliedQuery && !loading && !failed && venues.length < total ? (
        <Btn tone="ghost" onPress={loadMore} disabled={loadingMore}>
          {loadingMore ? 'Carregando…' : 'Carregar mais'}
        </Btn>
      ) : null}
      <Btn tone="ghost" icon="globe" go="stats">
        Ver rede de quadras
      </Btn>
      <Notice icon="image">Fotos revisadas, sem pessoas.</Notice>
      <VenueFilterSheet
        visible={sheetOpen}
        filters={effectiveFilters}
        catalog={catalog}
        catalogLoading={catalog.length === 0 && !catalogFailed && !catalogSettled}
        catalogFailed={catalogFailed && catalog.length === 0}
        regionDefined={regionDefined}
        onApply={(next) => {
          setSheetOpen(false);
          setAppliedQuery(query.trim());
          setFilters((current) => (filtersEqual(current, next) ? current : next));
        }}
        onClose={() => setSheetOpen(false)}
        onRetryCatalog={retryCatalog}
        onOpenRegion={() => nav.go('region')}
      />
    </Page>
  );
}

function SpaceBookingCard({
  space,
  venueId,
  venueName,
  timezone,
  isPublic,
}: {
  space: BookableVenueSpace;
  venueId: string;
  venueName: string;
  timezone: string;
  isPublic: boolean;
}) {
  const nav = useNav();
  const gate = useBetaMoneyGate();
  const { palette } = useTheme();
  const formats = space.sports.flatMap((sport) => sport.formats);
  const [formatId, setFormatId] = useState(formats[0]?.id ?? '');
  const format = formats.find((item) => item.id === formatId) ?? formats[0];
  const slots = space.next_slots.slice(0, 5);
  const bandLabel = (code: string) =>
    space.availability.find((item) => item.band?.code === code)?.band?.label ?? humanizeBand(code);
  const ticketBands = format
    ? Object.entries(format.tickets_by_band).filter(([, tickets]) => tickets > 0)
    : [];
  const ticketsForBand = (code: string | null | undefined) => {
    const tickets = code ? format?.tickets_by_band[code] : undefined;
    return tickets != null && tickets > 0 ? tickets : null;
  };

  return (
    <Card>
      <Row between>
        <View style={{ flex: 1 }}>
          <Txt variant="h3">{space.name}</Txt>
          <Txt variant="tiny" style={{ marginTop: 3 }}>
            {space.is_covered ? 'Coberta' : 'Aberta'} · {formats.length} formato(s)
          </Txt>
        </View>
        <Badge tone={space.is_covered ? 'green' : 'default'}>
          {space.is_covered ? 'COBERTA' : 'ABERTA'}
        </Badge>
      </Row>

      {formats.length ? (
        <>
          <Txt variant="label" style={{ marginTop: 14 }}>
            Formato
          </Txt>
          <ChipRow style={{ marginTop: 6 }}>
            {formats.map((item) => (
              <Chip key={item.id} on={item.id === format?.id} onPress={() => setFormatId(item.id)}>
                {item.name}
              </Chip>
            ))}
          </ChipRow>
        </>
      ) : (
        <Notice tone="orange" icon="alert">
          Esta quadra ainda não cadastrou formatos.
        </Notice>
      )}

      {!isPublic && ticketBands.length ? (
        <View style={{ marginTop: 10, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {ticketBands.map(([code, tickets]) => (
            <Badge key={code}>
              {bandLabel(code).toUpperCase()} ·{' '}
              {tickets === 1 ? '1 INGRESSO' : `${tickets} INGRESSOS`}
            </Badge>
          ))}
        </View>
      ) : null}

      {!isPublic && format && !ticketBands.length ? (
        <Notice tone="orange" icon="alert">
          Ingressos não configurados neste formato.
        </Notice>
      ) : null}

      <Txt variant="label" style={{ marginTop: 14 }}>
        Próximos horários
      </Txt>
      {slots.length ? (
        <View style={{ marginTop: 6 }}>
          {slots.map((slot) => {
            const tickets = ticketsForBand(slot.band_code);
            return (
              <View
                key={`${slot.starts_at}-${slot.band_code}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  paddingVertical: 11,
                  borderBottomWidth: 1,
                  borderBottomColor: palette.line,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                    {zonedShortDateTime(slot.starts_at, timezone)}
                  </Text>
                  <Text style={{ fontSize: 13, color: palette.muted, marginTop: 2 }}>
                    {isPublic
                      ? 'Pública — grátis'
                      : `${bandLabel(slot.band_code)} · ${
                          tickets != null
                            ? ticketsPerSeatLabel(tickets)
                            : 'Ingressos não configurados'
                        }`}
                  </Text>
                </View>
                <Btn
                  small
                  block={false}
                  tone="primary"
                  disabled={!format}
                  onPress={() => {
                    if (!isPublic && gate('private-booking')) {
                      return;
                    }
                    nav.go('booking-request', {
                      venueId,
                      venueName,
                      spaceId: space.id,
                      spaceName: space.name,
                      formatId: format?.id,
                      formatName: format?.name,
                      startsAt: slot.starts_at,
                      endsAt: slot.ends_at,
                      priceCents: slot.price_cents,
                      bandCode: slot.band_code,
                      bandLabel: bandLabel(slot.band_code),
                      ticketsPerSeat: tickets,
                      covered: space.is_covered,
                      timezone,
                      privateBooking: !isPublic,
                    });
                  }}
                >
                  Reservar
                </Btn>
              </View>
            );
          })}
        </View>
      ) : (
        <Notice tone="blue" icon="clock">
          Sem horários livres nos próximos dias para esta quadra.
        </Notice>
      )}

      {space.availability.length ? (
        <View style={{ marginTop: 14 }}>
          <Txt variant="label">Agenda semanal</Txt>
          <View style={{ marginTop: 6, gap: 6 }}>
            {space.availability.slice(0, 4).map((item) => {
              const tickets = ticketsForBand(item.band?.code);
              return (
                <Row key={`${item.weekday}-${item.start_time}-${item.band?.code ?? ''}`} between>
                  <Txt variant="tiny">
                    {weekdayLabel(item.weekday)} · {item.start_time.slice(0, 5)}–
                    {item.end_time.slice(0, 5)}
                  </Txt>
                  <Txt variant="tiny" style={{ flexShrink: 1, textAlign: 'right' }}>
                    {isPublic
                      ? 'Grátis'
                      : `${item.band?.label ?? 'Sem faixa'} · ${
                          tickets != null
                            ? ticketsPerSeatLabel(tickets)
                            : 'Ingressos não configurados'
                        }`}
                  </Txt>
                </Row>
              );
            })}
          </View>
        </View>
      ) : null}
    </Card>
  );
}

function VenueDetail() {
  const nav = useNav();
  const { session } = useApp();
  const venueId = typeof nav.params.venueId === 'string' ? nav.params.venueId : null;
  const venueName =
    typeof nav.params.venueName === 'string' ? nav.params.venueName : 'Quadra reservável';
  const venueCity = typeof nav.params.venueCity === 'string' ? nav.params.venueCity : '';
  const covered = nav.params.covered === true;
  const [detail, setDetail] = useState<BookableVenueDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!venueId || !session) {
      return;
    }
    let active = true;
    api.discovery
      .bookableVenue(session.accessToken, venueId)
      .then((result) => {
        if (active) {
          setDetail(result);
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
  }, [venueId, session]);

  const retry = () => {
    if (!venueId || !session) {
      return;
    }
    setLoading(true);
    setFailed(false);
    api.discovery
      .bookableVenue(session.accessToken, venueId)
      .then(setDetail)
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  };

  if (!venueId || !session) {
    return (
      <Page brandHeader title={venueName}>
        <StateScreen
          icon="pin"
          title="Quadra não informada"
          text="Abra a quadra pela vitrine de quadras reserváveis para ver espaços, horários e preços."
          actions={
            <Btn tone="primary" go="venues">
              Ver quadras
            </Btn>
          }
        />
      </Page>
    );
  }

  if (loading) {
    return (
      <Page brandHeader title={venueName}>
        <LoadingState label="Buscando horários da quadra." variant="season" />
      </Page>
    );
  }

  if (failed || !detail) {
    return (
      <Page brandHeader title={venueName}>
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar a quadra"
          text="Verifique a conexão e tente novamente."
          actions={
            <Btn tone="primary" onPress={retry}>
              Tentar novamente
            </Btn>
          }
        />
      </Page>
    );
  }

  const photo = detail.photos[0]?.content_url;
  return (
    <Page brandHeader title={venueName}>
      {photo && session ? (
        <Image
          source={{
            uri: apiAssetUrl(photo),
            headers: { Authorization: `Bearer ${session.accessToken}` },
          }}
          style={{ width: '100%', height: 170, borderRadius: 16 }}
          resizeMode="cover"
        />
      ) : (
        <Photo tone={covered ? 'green' : 'orange'} />
      )}
      <Row between>
        <View style={{ flex: 1 }}>
          <Txt variant="h2">{venueName}</Txt>
          <Txt variant="tiny" style={{ marginTop: 4 }}>
            {[venueCity, detail.timezone].filter(Boolean).join(' · ')}
          </Txt>
        </View>
        <Badge tone={covered ? 'green' : 'default'}>{covered ? 'COBERTA' : 'ABERTA'}</Badge>
      </Row>
      {detail.is_public === true ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <PublicVenueBadge />
          <Txt variant="tiny">Pública — grátis</Txt>
        </View>
      ) : null}
      <Card tone="flat">
        <Row between>
          <Txt variant="tiny">Espaços reserváveis</Txt>
          <Txt variant="h3">{detail.spaces.length}</Txt>
        </Row>
        <Row between style={{ marginTop: 8 }}>
          <Txt variant="tiny">Confirmação</Txt>
          <Txt variant="tiny">confirmada na reserva</Txt>
        </Row>
      </Card>
      {detail.spaces.length ? (
        detail.spaces.map((space) => (
          <SpaceBookingCard
            key={space.id}
            space={space}
            venueId={detail.id}
            venueName={venueName}
            timezone={detail.timezone}
            isPublic={detail.is_public === true}
          />
        ))
      ) : (
        <EmptyState
          title="Sem espaços reserváveis"
          text="A quadra ainda não publicou espaços ou horários para reserva."
        />
      )}
      <Notice tone="blue" icon="info">
        Horários são referência. A reserva é confirmada após agenda, pagamento e aceite da quadra.
      </Notice>
    </Page>
  );
}

function BookingRequest() {
  const nav = useNav();
  const gate = useBetaMoneyGate();
  const { session, matches, queue, matchedEntry, loadBookings, email, emailReady, wallet } =
    useApp();
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const venueId = typeof nav.params.venueId === 'string' ? nav.params.venueId : null;
  const venueName = typeof nav.params.venueName === 'string' ? nav.params.venueName : 'Quadra';
  const spaceId = typeof nav.params.spaceId === 'string' ? nav.params.spaceId : null;
  const spaceName = typeof nav.params.spaceName === 'string' ? nav.params.spaceName : 'Espaço';
  const formatName = typeof nav.params.formatName === 'string' ? nav.params.formatName : null;
  const bandLabel = typeof nav.params.bandLabel === 'string' ? nav.params.bandLabel : null;
  const startsAt = typeof nav.params.startsAt === 'string' ? nav.params.startsAt : null;
  const endsAt = typeof nav.params.endsAt === 'string' ? nav.params.endsAt : null;
  const priceCents = typeof nav.params.priceCents === 'number' ? nav.params.priceCents : null;
  const ticketsPerSeat =
    typeof nav.params.ticketsPerSeat === 'number' ? nav.params.ticketsPerSeat : null;
  const covered = nav.params.covered === true;
  const privateBooking = nav.params.privateBooking === true;
  const timezone = typeof nav.params.timezone === 'string' ? nav.params.timezone : null;
  const lobbyId =
    (typeof nav.params.lobbyId === 'string' && nav.params.lobbyId) ||
    matches.find((match) => match.lobby_id)?.lobby_id ||
    lobbyIdFromQueue(queue, matchedEntry) ||
    null;

  if (!venueId || !spaceId || !startsAt || !endsAt) {
    return (
      <Page brandHeader title="Solicitar reserva">
        <EmptyState
          title="Escolha um horário"
          text="Selecione uma quadra, um formato e um horário livre para solicitar a reserva."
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
      <Page brandHeader title="Solicitar reserva">
        <StateScreen
          icon="users"
          title="Escolha um lobby primeiro"
          text="Entre em uma partida ou lobby e volte para escolher o horário."
          actions={
            <>
              <Btn tone="primary" onPress={() => nav.go('queue', { mode: 'casual' })}>
                Buscar partida
              </Btn>
              <Btn tone="ghost" go="matches">
                Ver minhas partidas
              </Btn>
            </>
          }
        />
      </Page>
    );
  }

  if (!emailReady) {
    return (
      <Page brandHeader title="Solicitar reserva">
        <LoadingState label="Verificando seus dados de pagamento." variant="cards" />
      </Page>
    );
  }

  if (!email) {
    return (
      <Page brandHeader title="Solicitar reserva">
        <StateScreen
          icon="wallet"
          title="E-mail necessário"
          text="A reserva pode gerar uma cobrança Pix. Informe um e-mail para o Mercado Pago antes de solicitar."
          actions={
            <>
              <Btn tone="primary" go="payment-email">
                Informar e-mail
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

  const duration = Math.max(
    1,
    Math.round((new Date(endsAt).getTime() - new Date(startsAt).getTime()) / 60_000),
  );
  const estimate =
    priceCents != null && ticketsPerSeat != null
      ? referenceBreakdown(ticketsPerSeat, priceCents)
      : null;
  const family = formatFamily(formatName);

  const submit = async () => {
    if (!session || busy || !accepted) {
      return;
    }
    if (privateBooking && gate('private-booking')) {
      return;
    }
    setBusy(true);
    try {
      const booking = await api.bookings.create(session.accessToken, {
        lobby_id: lobbyId,
        organization_venue_id: venueId,
        venue_space_id: spaceId,
        starts_at: startsAt,
        ends_at: endsAt,
      });
      await loadBookings();
      nav.replace('booking-t1t2', { bookingId: booking.id });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'payer_email_required') {
        nav.go('payment-email');
        return;
      }
      toastError(nav, error, {
        needed: ticketsPerSeat,
        available: wallet?.balance ?? null,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page brandHeader title="Solicitar reserva">
      <Card>
        <Kv label="Quadra" value={venueName} />
        <Kv label="Espaço" value={spaceName} />
        <Kv label="Formato" value={formatName ?? 'A confirmar'} />
        <Kv label="Faixa" value={bandLabel ?? 'Definida na confirmação'} />
        <Kv label="Data e horário" value={zonedShortDateTime(startsAt, timezone)} />
        <Kv label="Duração" value={`${duration} min`} />
        <Kv label="Cobertura" value={covered ? 'Coberta' : 'Aberta'} />
        <Kv label="Custo da quadra" value={priceCents != null ? cents(priceCents) : '—'} />
        <Kv
          label="Ingressos por vaga"
          value={ticketsPerSeat != null ? `${ticketsPerSeat} ingressos` : 'A confirmar'}
        />
      </Card>
      {estimate && priceCents != null && ticketsPerSeat != null ? (
        <Card tone="lime">
          <Row between>
            <Txt variant="tiny">Valor da quadra</Txt>
            <Txt variant="num">{cents(priceCents)}</Txt>
          </Row>
          <Row between style={{ marginTop: 8 }}>
            <Txt variant="tiny">Ingressos por vaga</Txt>
            <Txt variant="num">{ticketsPerSeat}</Txt>
          </Row>
          <Row between style={{ marginTop: 8 }}>
            <Txt variant="tiny">Total de referência por vaga</Txt>
            <Txt variant="num">{cents(estimate.totalCents)}</Txt>
          </Row>
          <Row between style={{ marginTop: 8 }}>
            <Txt variant="tiny">Valor do JOGA (restante)</Txt>
            <Txt variant="num">{cents(estimate.jogaCents)}</Txt>
          </Row>
          <Txt variant="tiny" style={{ marginTop: 8 }}>
            Estimativa com o ingresso de referência a {cents(TICKET_REFERENCE_CENTS)}. Os valores
            finais são congelados na confirmação.
          </Txt>
        </Card>
      ) : null}
      {family ? <TicketConversionTable emphasis={family} /> : null}
      <TimerCard
        label="Prazo do estabelecimento"
        value="até 60 min"
        note="30 min comercial · máximo 60 min"
        tone="on"
      />
      <Notice tone="lime" icon="wallet">
        A faixa e os ingressos por vaga ficam congelados nesta reserva. Reajustes posteriores não
        alteram o valor.
      </Notice>
      <Notice tone="blue" icon="shield">
        A NFS-e do uso do espaço é emitida pelo estabelecimento contra o seu CPF. Informe ou revise
        o CPF no perfil.
      </Notice>
      <TextBtn go="cpf" muted>
        Informar CPF para a nota
      </TextBtn>
      <Check checked={accepted} onChange={setAccepted}>
        Entendo que a vaga só é confirmada após o aceite da quadra e a quitação dos participantes.
      </Check>
      <Btn tone="primary" onPress={submit} disabled={!accepted || busy}>
        {busy ? 'Enviando…' : 'Enviar solicitação'}
      </Btn>
    </Page>
  );
}

function bookingStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    PENDING_CONFIRMATION: 'AGUARDANDO',
    PARTICIPANT_CONFIRMATION: 'CONFIRMAÇÃO',
    PAYMENT_PENDING: 'PAGAMENTO',
    CONFIRMED: 'CONFIRMADA',
    DECLINED: 'RECUSADA',
    EXPIRED: 'EXPIRADA',
    CANCELLED: 'CANCELADA',
    CANCELLED_BY_PLAYER: 'CANCELADA',
    CANCELLED_BY_VENUE: 'CANCELADA PELA QUADRA',
    COMPLETED: 'CONCLUÍDA',
  };
  return labels[status] ?? status.replaceAll('_', ' ');
}

function BookingActions({ booking }: { booking: Booking }) {
  const nav = useNav();
  const gate = useBetaMoneyGate();
  const { session, loadBookings, wallet } = useApp();
  const [busy, setBusy] = useState(false);
  const ownParticipant =
    booking.participants.find((participant) => participant.user_id === session?.userId) ?? null;
  const ownPayment = ownParticipant
    ? booking.payments.find((item) => item.participant_id === ownParticipant.id)
    : undefined;
  const awaitingConfirmation =
    booking.status === 'PARTICIPANT_CONFIRMATION' &&
    !!ownParticipant &&
    !ownParticipant.confirmed_at &&
    !ownParticipant.declined_at;
  const canCancel = ![
    'CANCELLED',
    'CANCELLED_BY_PLAYER',
    'CANCELLED_BY_VENUE',
    'COMPLETED',
    'EXPIRED',
    'DECLINED',
  ].includes(booking.status);

  const respond = async (decision: 'CONFIRM' | 'DECLINE') => {
    if (!session || busy) {
      return;
    }
    setBusy(true);
    try {
      await api.bookings.participantConfirmation(session.accessToken, booking.id, decision);
      await loadBookings();
      if (decision === 'DECLINE') {
        nav.replace('booking-declined', { bookingId: booking.id });
      } else {
        nav.toast('Participação confirmada.');
      }
    } catch (error) {
      toastError(nav, error, {
        needed: booking.tickets_per_seat,
        available: wallet?.balance ?? null,
      });
    } finally {
      setBusy(false);
    }
  };

  const cancelBooking = async () => {
    if (!session || busy) {
      return;
    }
    setBusy(true);
    try {
      await api.bookings.cancel(
        session.accessToken,
        booking.id,
        'Cancelada pelo jogador no aplicativo.',
      );
      await loadBookings();
      nav.replace('booking-history');
      nav.toast('Reserva cancelada.');
    } catch (error) {
      toastError(nav, error);
    } finally {
      setBusy(false);
    }
  };

  const preCheckIn = async () => {
    if (!session || busy) {
      return;
    }
    setBusy(true);
    try {
      await api.bookings.preCheckIn(session.accessToken, booking.id);
      await loadBookings();
      nav.toast('Pré-check-in confirmado.');
    } catch (error) {
      toastError(nav, error);
    } finally {
      setBusy(false);
    }
  };

  const confirmPresence = async () => {
    if (!session || busy) {
      return;
    }
    setBusy(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        nav.go('checkin-denied', { bookingId: booking.id });
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      await api.bookings.confirmPresence(session.accessToken, booking.id, {
        method: 'GPS',
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy_m: Math.max(0, Math.round(position.coords.accuracy ?? 0)),
      });
      await loadBookings();
      nav.toast('Presença confirmada.');
    } catch (error) {
      toastError(nav, error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {awaitingConfirmation ? (
        <BtnRow>
          <Btn tone="primary" onPress={() => respond('CONFIRM')} disabled={busy}>
            Confirmar participação
          </Btn>
          <Btn tone="ghost" onPress={() => respond('DECLINE')} disabled={busy}>
            Recusar
          </Btn>
        </BtnRow>
      ) : null}
      {ownParticipant ? (
        <Row between style={{ marginTop: 2 }}>
          <Txt variant="tiny">Sua confirmação</Txt>
          <Badge tone={ownParticipant.confirmed_at ? 'green' : 'orange'}>
            {ownParticipant.confirmed_at
              ? 'CONFIRMADA'
              : ownParticipant.declined_at
                ? 'RECUSADA'
                : 'PENDENTE'}
          </Badge>
        </Row>
      ) : null}
      {ownPayment && ['PENDING', 'FAILED'].includes(ownPayment.status) ? (
        <Btn
          tone="primary"
          onPress={() => {
            if (!gate('booking-payment')) {
              nav.go('booking-payment', { bookingId: booking.id });
            }
          }}
        >
          Pagar minha vaga
        </Btn>
      ) : null}
      {ownParticipant?.presence_status === 'PRESENT' ? (
        <Notice tone="green" icon="check">
          Presença confirmada no local.
        </Notice>
      ) : booking.status === 'CONFIRMED' ? (
        <BtnRow>
          <Btn tone="primary" onPress={confirmPresence} disabled={busy}>
            {busy ? 'Confirmando…' : 'Confirmar presença'}
          </Btn>
          <Btn tone="ghost" onPress={preCheckIn} disabled={busy}>
            Pré-check-in
          </Btn>
        </BtnRow>
      ) : null}
      <Btn tone="primary" go="booking-history">
        Ver histórico de reservas
      </Btn>
      {canCancel ? (
        <Btn
          tone="ghost"
          onPress={() => nav.openModal('cancel-booking', () => void cancelBooking())}
          disabled={busy}
        >
          Cancelar reserva
        </Btn>
      ) : null}
    </>
  );
}

function BookingT1T2() {
  const nav = useNav();
  const { bookings, loadBookings, session } = useApp();
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    loadBookings()
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [loadBookings]);
  const bookingId = typeof nav.params.bookingId === 'string' ? nav.params.bookingId : null;
  const booking: Booking | undefined =
    bookings.find((item) => item.id === bookingId) ?? bookings[0];
  useEffect(() => {
    const status = booking?.status;
    if (status === 'CONFIRMED') {
      nav.replace('booking-confirmed', bookingId ? { bookingId } : undefined);
    } else if (status === 'DECLINED') {
      nav.replace('booking-declined', bookingId ? { bookingId } : undefined);
    } else if (status === 'EXPIRED') {
      nav.replace('booking-expired', bookingId ? { bookingId } : undefined);
    }
  }, [booking?.status, bookingId, nav]);
  if (loading) {
    return (
      <Page brandHeader title="Acompanhar reserva">
        <LoadingState label="Buscando sua reserva." variant="timers" />
      </Page>
    );
  }
  if (!booking) {
    return (
      <Page brandHeader title="Acompanhar reserva">
        <EmptyState
          title="Nenhuma reserva em andamento"
          text="Solicite uma quadra para acompanhar os prazos por aqui."
          actions={
            <Btn tone="primary" go="venues">
              Ver quadras
            </Btn>
          }
        />
      </Page>
    );
  }
  const t1 = booking.timers.find((item) => item.timer_type === 'T1');
  const t2 = booking.timers.find((item) => item.timer_type === 'T2');
  const active = booking.participants.filter((participant) => participant.active);
  const confirmed = active.filter((participant) => participant.confirmed_at).length;
  const tickets = booking.tickets_per_seat;
  const ownParticipant =
    booking.participants.find((participant) => participant.user_id === session?.userId) ?? null;
  const ownPrice = participantPrice(ownParticipant);
  return (
    <Page brandHeader title="Acompanhar reserva">
      <Row between>
        <View style={{ flex: 1 }}>
          <Txt variant="h2">{booking.organization_venue_name}</Txt>
          <Txt variant="tiny" style={{ marginTop: 3 }}>
            {zonedShortDateTime(booking.starts_at, booking.timezone)} · {booking.venue_space_name}
            {booking.format_name ? ` · ${booking.format_name}` : ''}
          </Txt>
        </View>
        <Badge tone="orange">{bookingStatusLabel(booking.status)}</Badge>
      </Row>
      <Card tone="flat">
        <Row between>
          <Txt variant="tiny">Faixa</Txt>
          <Txt variant="h3">{booking.band_label ?? 'a definir'}</Txt>
        </Row>
        <Row between style={{ marginTop: 8 }}>
          <Txt variant="tiny">Ingressos por vaga</Txt>
          <Txt variant="h3">{tickets != null ? `${tickets} ingressos` : 'quitação pendente'}</Txt>
        </Row>
        <Row between style={{ marginTop: 8 }}>
          <Txt variant="tiny">Custo da quadra</Txt>
          <Txt variant="h3">{cents(booking.price_cents)}</Txt>
        </Row>
        {booking.fee_percent_applied > 0 ? (
          <Row between style={{ marginTop: 8 }}>
            <Txt variant="tiny">Percentual de referência congelado</Txt>
            <Txt variant="h3">{(booking.fee_percent_applied / 100).toFixed(2)}%</Txt>
          </Row>
        ) : null}
        <Row between style={{ marginTop: 8 }}>
          <Txt variant="tiny">Versão de preço</Txt>
          <Txt variant="h3">{booking.pricing_version}</Txt>
        </Row>
        {booking.players_per_team != null ? (
          <Row between style={{ marginTop: 8 }}>
            <Txt variant="tiny">Jogadores por time</Txt>
            <Txt variant="h3">{booking.players_per_team}</Txt>
          </Row>
        ) : null}
        {booking.formation_note ? (
          <Txt variant="tiny" style={{ marginTop: 8 }}>
            {booking.formation_note}
          </Txt>
        ) : null}
      </Card>
      {booking.pricing_version !== 'legacy_v0' || booking.total_cents > 0 ? (
        <>
          <PriceBreakdown {...bookingPrice(booking)} tickets={tickets} />
          {ownPrice ? (
            <PriceBreakdown
              {...ownPrice}
              tickets={ownParticipant?.tickets_consumed ?? null}
              feeLabel={ownPrice.fundingSource === 'pix' ? 'Taxa de 20%' : 'Valor do JOGA'}
            />
          ) : null}
        </>
      ) : null}
      <TimerCard
        label="Prazo de participação"
        value={
          t1?.status === 'CLOSED' || t1?.status === 'DONE'
            ? 'concluído'
            : `${confirmed}/${active.length}`
        }
        note={`${confirmed} de ${active.length} participantes confirmaram`}
        tone="done"
      />
      <TimerCard
        label="Prazo da quadra"
        value={t2 ? zonedTimeOnly(t2.deadline_at, booking.timezone) : 'aguardando'}
        note={`${booking.organization_venue_name} · prazo ${t2 ? zonedTimeOnly(t2.deadline_at, booking.timezone) : '—'}`}
        tone="on"
      />
      <Card tone="lime">
        <Row between wrap style={{ rowGap: 8 }}>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: '60%', minWidth: 0 }}>
            <Txt variant="label">Quitação</Txt>
            <Txt variant="h3">
              {tickets != null ? `${tickets} ingressos por jogador` : 'Aguardando configuração'}
            </Txt>
          </View>
          <Badge tone="lime">{tickets != null ? 'CONGELADOS' : 'PENDENTE'}</Badge>
        </Row>
      </Card>
      <BookingActions booking={booking} />
    </Page>
  );
}

function BookingConfirmed() {
  const nav = useNav();
  const { bookings, session } = useApp();
  const bookingId = typeof nav.params.bookingId === 'string' ? nav.params.bookingId : null;
  const booking = bookings.find((item) => item.id === bookingId) ?? bookings[0];
  const ownParticipant =
    booking?.participants.find((participant) => participant.user_id === session?.userId) ?? null;
  const ownPrice = participantPrice(ownParticipant);
  return (
    <Page brandHeader title="Reserva confirmada">
      <StateScreen
        icon="check"
        title="Quadra confirmada"
        text={
          booking
            ? `${booking.organization_venue_name} confirmou a reserva. A faixa e os ingressos por vaga ficaram congelados.`
            : 'A quadra confirmou a reserva. A faixa e os ingressos por vaga ficaram congelados.'
        }
        actions={
          <>
            <Btn tone="primary" go="booking-history">
              Ver minhas reservas
            </Btn>
            <Btn tone="ghost" go="venues">
              Ver outras quadras
            </Btn>
          </>
        }
      />
      <Card>
        <Kv label="Quadra" value={booking?.organization_venue_name ?? '—'} />
        <Kv label="Espaço" value={booking?.venue_space_name ?? '—'} />
        <Kv label="Formato" value={booking?.format_name ?? '—'} />
        <Kv label="Faixa congelada" value={booking?.band_label ?? '—'} />
        <Kv
          label="Horário"
          value={booking ? zonedShortDateTime(booking.starts_at, booking.timezone) : '—'}
        />
        <Kv
          label="Ingressos por vaga"
          value={booking?.tickets_per_seat != null ? `${booking.tickets_per_seat}` : '—'}
        />
      </Card>
      {booking ? (
        <>
          <PriceBreakdown {...bookingPrice(booking)} tickets={booking.tickets_per_seat} />
          {ownPrice ? (
            <>
              <Card tone="lime">
                <Row between>
                  <Txt variant="h3">Sua vaga</Txt>
                  <Badge tone="lime">
                    {ownParticipant?.tickets_consumed
                      ? `${ownParticipant.tickets_consumed} ingressos`
                      : 'quitada'}
                  </Badge>
                </Row>
              </Card>
              <PriceBreakdown
                {...ownPrice}
                tickets={ownParticipant?.tickets_consumed ?? null}
                feeLabel={ownPrice.fundingSource === 'pix' ? 'Taxa de 20%' : 'Valor do JOGA'}
              />
            </>
          ) : null}
          <Card>
            <Txt variant="h3">Documento fiscal</Txt>
            <Txt variant="tiny" style={{ marginTop: 6 }}>
              O estabelecimento emite a NFS-e de uso do espaço contra o seu CPF. O JOGA emite a
              NFS-e de intermediação.
            </Txt>
            <Row between style={{ marginTop: 10 }}>
              <Txt variant="tiny">Referência da NFS-e</Txt>
              <Badge tone="orange">aguardando emissão</Badge>
            </Row>
            <Btn tone="ghost" go="cpf">
              Informar CPF para a nota
            </Btn>
          </Card>
        </>
      ) : null}
      {booking ? <BookingActions booking={booking} /> : null}
    </Page>
  );
}

function BookingDeclined() {
  return (
    <Page brandHeader title="Reserva">
      <StateScreen
        icon="alert"
        title="A quadra não aceitou"
        text="O horário ficou indisponível na quadra. Seus ingressos voltam para o saldo."
        actions={
          <>
            <Btn tone="primary" go="venues">
              Buscar outra quadra
            </Btn>
            <Btn tone="ghost" go="lobby-canceled">
              Cancelar lobby
            </Btn>
          </>
        }
      />
    </Page>
  );
}

function BookingExpired() {
  const nav = useNav();
  const { bookings } = useApp();
  const bookingId = typeof nav.params.bookingId === 'string' ? nav.params.bookingId : null;
  const booking = bookings.find((item) => item.id === bookingId) ?? bookings[0];
  return (
    <Page brandHeader title="Reserva">
      <StateScreen
        icon="clock"
        title="Reserva expirada"
        text="A quadra foi liberada e os ingressos voltaram para o saldo. Já estamos buscando outra partida."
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
      <Card>
        <Kv
          label="Ingressos devolvidos"
          value={
            booking?.tickets_per_seat != null ? `${booking.tickets_per_seat} por jogador` : '—'
          }
        />
        <Kv label="Status" value="Devolvido em ingressos" />
      </Card>
    </Page>
  );
}

function CancelCutoff() {
  const { palette } = useTheme();
  return (
    <Page brandHeader title="Cancelar participação">
      <TimerCard
        label="Prazo de cancelamento"
        value="7h 12min"
        note="até 14:00 · 6 h antes da partida"
        tone="on"
      />
      <Card>
        <Txt variant="h3">Se você cancelar agora</Txt>
        <View style={{ marginTop: 6 }}>
          {[
            [
              'Vaga aberta para substituto',
              '25% do tempo restante, piso 30 min, teto 12 h',
              'orange',
            ],
            ['Você não recebe reembolso', 'Se um substituto pagar, seu ingresso volta', 'orange'],
            [
              'Os demais ficam protegidos',
              'Sem substituto, o lobby é cancelado e os outros recebem',
              'green',
            ],
          ].map(([title, sub, dot], index) => (
            <View
              key={title}
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 10,
                paddingVertical: 11,
                borderBottomWidth: index === 2 ? 0 : 1,
                borderBottomColor: palette.line,
              }}
            >
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  marginTop: 6,
                  backgroundColor: dot === 'green' ? palette.green : palette.lime,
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
      <Notice tone="red" icon="alert">
        Depois desse prazo não há cancelamento com reembolso. A ausência é registrada como falta sem
        aviso.
      </Notice>
      <Btn tone="danger" modal="cancel">
        Cancelar e buscar substituto
      </Btn>
      <Btn tone="ghost" back>
        Manter vaga
      </Btn>
    </Page>
  );
}

function CancelClosed() {
  return (
    <Page brandHeader title="Cancelamento">
      <StateScreen
        icon="lock"
        title="Cancelamento fechado"
        text="A partida começa em 4h 58min. O prazo de cancelamento de 6h já passou. Se você não comparecer, a falta fica registrada sem reembolso, e um substituto pode ocupar a vaga já paga."
        actions={
          <>
            <Btn tone="primary" back>
              Entendi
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

function CheckinPre() {
  const nav = useNav();
  const { matches } = useApp();
  const match = matches.find((item) => item.id === nav.params.matchId) ?? matches[0];
  return (
    <Page brandHeader title="Pré-check-in">
      <TimerCard
        label="Intenção de presença"
        value={match ? timeOnly(match.check_in_deadline) : '--:--'}
        note={match ? `abre ${timeOnly(match.check_in_opens_at)}` : 'partida não encontrada'}
        tone="on"
      />
      <Card tone="ink">
        <Txt variant="display" color="onInk" style={{ fontSize: 26 }}>
          Você vai{'\n'}comparecer?
        </Txt>
        <Txt variant="tiny" color="softOnInk" style={{ marginTop: 6 }}>
          {match ? shortDateTime(match.scheduled_start_at) : 'Escolha uma partida na agenda.'}
        </Txt>
      </Card>
      <Notice tone="blue" icon="info">
        No ranqueado é obrigatório. No casual é recomendado e ajuda o grupo a se organizar.
      </Notice>
      <Btn
        tone="primary"
        onPress={() => nav.go('checkin-presence', match ? { matchId: match.id } : undefined)}
      >
        Vou comparecer
      </Btn>
      <Btn tone="ghost" go="matches">
        Gerenciar partida
      </Btn>
    </Page>
  );
}

function CheckinPresence() {
  const nav = useNav();
  const { session, matches, loadMatches } = useApp();
  const [busy, setBusy] = useState(false);
  const match = matches.find((item) => item.id === nav.params.matchId) ?? matches[0];
  const confirm = async () => {
    if (busy) {
      return;
    }
    if (!session || !match) {
      nav.toast('Escolha uma partida na agenda para confirmar a presença.');
      return;
    }
    setBusy(true);
    try {
      await api.matches.checkIn(session.accessToken, match.id);
      await loadMatches();
      nav.toast('Presença confirmada.');
    } catch (error) {
      toastError(nav, error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page brandHeader title="Confirmar presença">
      <TimerCard
        label="Presença no local"
        value={match ? timeOnly(match.check_in_deadline) : '--:--'}
        note={match ? shortDateTime(match.scheduled_start_at) : 'partida não encontrada'}
        tone="on"
      />
      <Card>
        <Row between>
          <Txt variant="h3">Confirmação no local</Txt>
          <Badge tone="lime">GPS</Badge>
        </Row>
        <Txt variant="tiny" style={{ marginTop: 4 }}>
          A distância e a precisão do GPS são validadas no check-in.
        </Txt>
      </Card>
      <Btn tone="primary" icon="check" onPress={confirm} disabled={busy}>
        {busy ? 'Confirmando…' : 'Confirmar presença'}
      </Btn>
      <BtnRow>
        <Btn tone="ghost" go="checkin-fallback">
          Pedir confirmação
        </Btn>
        <Btn tone="ghost" go="substitutes">
          Substitutos
        </Btn>
      </BtnRow>
    </Page>
  );
}

function CheckinFallback() {
  return (
    <Page brandHeader title="Presença">
      <StateScreen
        icon="pin"
        title="GPS indisponível ou fora do raio"
        text="Peça à recepção da quadra para confirmar sua presença no local. A confirmação por GPS pode ser tentada novamente."
        actions={
          <>
            <Btn tone="primary" go="checkin-presence">
              Tentar GPS novamente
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

function CheckinDenied() {
  return (
    <Page brandHeader title="Localização">
      <StateScreen
        icon="pin"
        title="Sem permissão de localização"
        text="Para confirmar presença por GPS, ative a localização. Se preferir não ativar, peça a confirmação da quadra no local."
        actions={
          <>
            <Btn tone="primary" onPress={() => void Linking.openSettings()}>
              Ativar localização
            </Btn>
            <Btn tone="ghost" go="checkin-fallback">
              Usar fallback do estabelecimento
            </Btn>
          </>
        }
      />
    </Page>
  );
}

function MatchAdapt() {
  return (
    <Page brandHeader title="Formato adaptado">
      <Card tone="ink">
        <Badge tone="lime">9 PRESENTES</Badge>
        <Txt
          variant="display"
          color="onInk"
          style={{ fontSize: 32, marginTop: 10, marginBottom: 4 }}
        >
          4x4 + 1{'\n'}rodízio
        </Txt>
        <Txt variant="tiny" color="softOnInk">
          Recomendação do sistema · não é bloqueio
        </Txt>
      </Card>
      <Card>
        <Txt variant="h3">Presentes</Txt>
        <View style={{ marginTop: 6 }}>
          {['Susan', 'Rafa', 'Bia', 'Marcus_rise', 'Jo', 'Léo', 'Nina', 'Caio', 'Duda'].map(
            (name, index) => (
              <PlayerRow
                key={name}
                name={name}
                role={index === 3 ? 'ausente substituído' : 'presente'}
                identity={identityFromSeed(name)}
              />
            ),
          )}
        </View>
      </Card>
      <Notice tone="orange" icon="info">
        Partida adaptada de 5x5 para 4x4 não conta como 5x5 ranqueado.
      </Notice>
      <Btn tone="primary" go="lobby-detail">
        Aceitar formato
      </Btn>
      <Btn tone="ghost" go="support">
        Ver regra de rodízio
      </Btn>
    </Page>
  );
}

function Substitutes() {
  const nav = useNav();
  const { palette } = useTheme();
  const { matches, bookings, session } = useApp();
  const match = matches.find((item) => item.id === nav.params.matchId) ?? matches[0];
  const lobbyId = match?.lobby_id;
  const booking = bookings.find((item) => item.lobby_id === lobbyId) ?? null;
  const [items, setItems] = useState<Substitute[]>([]);
  useEffect(() => {
    if (session && lobbyId) {
      api.substitutions
        .listQueue(session.accessToken, lobbyId)
        .then((result) => setItems(result.substitutes))
        .catch(() => undefined);
    }
  }, [session, lobbyId]);
  const enter = async () => {
    if (session && lobbyId) {
      try {
        const item = await api.substitutions.joinQueue(session.accessToken, lobbyId);
        setItems((current) => [...current, item]);
        nav.toast('Você entrou na fila de substitutos.');
      } catch (error) {
        toastError(nav, error);
      }
      return;
    }
    nav.toast('Entre na fila a partir de um lobby.');
  };
  const leave = async () => {
    if (session && lobbyId) {
      try {
        await api.substitutions.leaveQueue(session.accessToken, lobbyId);
        setItems((current) => current.filter((item) => item.user_id !== session.userId));
        nav.toast('Você saiu da fila de substitutos.');
      } catch (error) {
        toastError(nav, error);
      }
      return;
    }
    nav.toast('Entre na fila a partir de um lobby.');
  };
  const list = items.map((item, index) => ({
    id: `${item.user_id}-${index}`,
    name: item.status === 'CALLED' ? 'Chamado' : 'Jogador',
    sub: `${item.position}º · ${item.status.toLowerCase()}`,
    ready: item.status === 'CONFIRMED',
  }));
  const called =
    items.find((item) => item.user_id === session?.userId && item.status === 'CALLED') ?? null;
  return (
    <Page brandHeader title="Fila de substitutos">
      <Card>
        <Row between>
          <Txt variant="h3">Fila de substitutos</Txt>
          <Badge tone="lime">{items.length} na fila</Badge>
        </Row>
        <Txt variant="tiny" style={{ marginTop: 4 }}>
          Chamada só quando o número de ativos fica ímpar. Um por vez, com prazo de 5 min.
        </Txt>
      </Card>
      {list.length === 0 ? (
        <Card>
          <Txt variant="tiny">Ninguém na fila de substitutos deste lobby.</Txt>
        </Card>
      ) : null}
      <CardList>
        {list.map((item, index) => (
          <ListRow key={item.id} last={index === list.length - 1}>
            <IdentityBadge size={34} identity={identityFromSeed(item.id)} palette={palette} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                {item.name}
              </Text>
              <Text style={{ fontSize: 13, color: palette.muted }}>{item.sub}</Text>
            </View>
            <Badge tone={item.ready ? 'green' : 'default'}>
              {item.ready ? 'PRONTO' : 'AGUARDANDO'}
            </Badge>
          </ListRow>
        ))}
      </CardList>
      <Notice tone="blue" icon="info">
        Ranqueada considera sua divisão e compatibilidade.
      </Notice>
      <Btn tone="primary" onPress={enter}>
        Entrar na fila
      </Btn>
      <Btn tone="ghost" onPress={leave}>
        Sair da fila
      </Btn>
      {called && booking ? (
        <Btn
          tone="primary"
          onPress={() =>
            nav.go('substitute-called', {
              bookingId: booking.id,
              substitutionId: called.id,
              matchId: match?.id,
            })
          }
        >
          Ver meu chamado
        </Btn>
      ) : null}
    </Page>
  );
}

function SubstituteCalled() {
  const nav = useNav();
  const { matches, bookings, session, loadBookings } = useApp();
  const [busy, setBusy] = useState(false);
  const bookingId = typeof nav.params.bookingId === 'string' ? nav.params.bookingId : null;
  const substitutionId =
    typeof nav.params.substitutionId === 'string' ? nav.params.substitutionId : null;
  const matchId = typeof nav.params.matchId === 'string' ? nav.params.matchId : null;
  const match = matches.find((item) => item.id === matchId) ?? null;
  const booking = bookings.find((item) => item.id === bookingId) ?? null;

  const decide = async (decision: 'accept' | 'decline') => {
    if (!session || !bookingId || !substitutionId || busy) {
      return;
    }
    setBusy(true);
    try {
      if (decision === 'accept') {
        await api.substitutions.accept(session.accessToken, bookingId, substitutionId);
        await loadBookings();
        nav.replace('booking-t1t2', { bookingId });
      } else {
        await api.substitutions.decline(session.accessToken, bookingId, substitutionId);
        nav.back();
      }
    } catch (error) {
      toastError(nav, error);
    } finally {
      setBusy(false);
    }
  };

  if (!bookingId || !substitutionId || !booking) {
    return (
      <Page brandHeader title="Vaga aberta">
        <EmptyState
          title="Nenhum chamado ativo"
          text="Quando uma vaga abrir e você for chamado, o aceite aparece aqui com o prazo da chamada."
          actions={
            <>
              <Btn tone="primary" go="booking-history">
                Ver minhas reservas
              </Btn>
              <Btn tone="ghost" go="matches">
                Ver partidas
              </Btn>
            </>
          }
        />
      </Page>
    );
  }

  return (
    <Page brandHeader title="Vaga aberta">
      <StateScreen
        icon="bolt"
        title={'Vaga\naberta'}
        text="Você foi chamado para uma vaga desta reserva. O aceite respeita o prazo da chamada."
      />
      <Card>
        <Kv label="Quadra" value={booking.organization_venue_name} />
        <Kv label="Espaço" value={booking.venue_space_name} />
        <Kv
          label="Horário"
          value={zonedShortDateTime(
            match?.scheduled_start_at ?? booking.starts_at,
            booking.timezone,
          )}
        />
        <Kv label="Formato" value={booking.format_name ?? '—'} />
        <Kv label="Faixa" value={booking.band_label ?? '—'} />
      </Card>
      <Btn tone="primary" onPress={() => decide('accept')} disabled={busy}>
        {busy ? 'Confirmando…' : 'Aceitar vaga'}
      </Btn>
      <Btn tone="ghost" onPress={() => decide('decline')} disabled={busy}>
        Recusar
      </Btn>
      <Notice tone="blue" icon="info">
        A substituição não altera o preço congelado da reserva nem cria uma cobrança nova no app.
      </Notice>
    </Page>
  );
}

function NoShow() {
  return (
    <Page brandHeader title="Ausência registrada">
      <StateScreen
        icon="alert"
        title="Falta sem aviso registrada"
        text="Você não confirmou presença até 15 min antes. A vaga pode ser ocupada por um substituto, sem nova cobrança. Não há reembolso depois do prazo."
        actions={
          <>
            <Btn tone="primary" go="support">
              Entender a regra
            </Btn>
            <Btn tone="ghost" go="support">
              Contestar
            </Btn>
          </>
        }
      />
      <Card>
        <Kv label="Partida" value="Futebol 5x5 · Arena Sul" />
        <Kv label="Reembolso" value="Sem reembolso" />
        <Kv label="Registro" value="Ausência registrada" />
        <Kv label="Substituto" value="Pode ocupar a vaga paga" />
      </Card>
    </Page>
  );
}

function ResultSelection({
  selected,
  setSelected,
  second,
}: {
  selected: number;
  setSelected: (value: number) => void;
  second?: boolean;
}) {
  const { palette, dark } = useTheme();
  const items = second
    ? [{ title: 'Time A' }, { title: 'Empate' }, { title: 'Time B' }]
    : [{ title: 'Time A venceu' }, { title: 'Empate' }, { title: 'Time B venceu' }];
  return (
    <View style={{ gap: 8 }}>
      {items.map((item, index) => (
        <Card
          key={item.title}
          onPress={() => setSelected(index)}
          style={{
            borderColor: selected === index ? palette.ink : palette.line,
            borderWidth: selected === index ? 2 : 1.5,
          }}
        >
          <Row between>
            <Txt variant="h3">{item.title}</Txt>
            <View
              style={{
                width: 20,
                height: 20,
                borderRadius: 10,
                borderWidth: 2,
                borderColor:
                  selected === index ? (dark ? palette.brand : palette.ink) : palette.lineStrong,
                backgroundColor:
                  selected === index ? (dark ? palette.brand : palette.ink) : palette.surface,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {selected === index ? (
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
          </Row>
        </Card>
      ))}
    </View>
  );
}

function ReportResult() {
  const nav = useNav();
  const { session, matches } = useApp();
  const [selected, setSelected] = useState(0);
  const match = matches.find((item) => item.id === nav.params.matchId) ?? matches[0];
  const [result, setResult] = useState<ResultView | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (session && match) {
      api.results
        .get(session.accessToken, match.id)
        .then(setResult)
        .catch(() => undefined);
    }
  }, [session, match]);
  const submit = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    if (session && match) {
      const outcome = selected === 0 ? 'TEAM_1' : selected === 1 ? 'DRAW' : 'TEAM_2';
      try {
        await api.results.submit(session.accessToken, match.id, result?.round ?? 1, outcome);
        nav.reset('matches');
      } catch (error) {
        toastError(nav, error);
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(false);
    nav.reset('matches');
  };
  return (
    <Page brandHeader title="Como foi a partida?">
      <Txt variant="lead">
        {match
          ? `${shortDateTime(match.scheduled_start_at)} · ${match.state.replaceAll('_', ' ')}`
          : 'Partida não carregada'}
      </Txt>
      <ResultSelection selected={selected} setSelected={setSelected} />
      <TimerCard
        label="Prazo de relato"
        value={result?.deadline ? timeOnly(result.deadline) : '--:--'}
        note={result ? `rodada ${result.round ?? 1}` : 'aguardando resultado'}
        tone="on"
      />
      <Notice tone="blue" icon="info">
        Votos são visíveis aos participantes.
      </Notice>
      <Btn tone="primary" onPress={submit} disabled={busy}>
        {busy ? 'Enviando…' : 'Enviar voto'}
      </Btn>
    </Page>
  );
}

function ResultSecondRound() {
  const nav = useNav();
  const { session, matches } = useApp();
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const match = matches.find((item) => item.id === nav.params.matchId) ?? matches[0];
  const submit = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    if (session && match) {
      const outcome = selected === 0 ? 'TEAM_1' : selected === 1 ? 'DRAW' : 'TEAM_2';
      try {
        await api.results.submit(session.accessToken, match.id, 2, outcome);
      } catch (error) {
        toastError(nav, error);
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    nav.replace('result-review');
  };
  return (
    <Page brandHeader title="Segunda rodada">
      <TimerCard
        label="Segunda rodada"
        value="04:12"
        note="5 min · sem terceira rodada"
        tone="on"
      />
      <Card tone="orange">
        <Txt variant="h3">A primeira votação ficou exatamente em 50%</Txt>
        <Txt variant="tiny" style={{ marginTop: 6 }}>
          O histórico anterior foi preservado. Escolha novamente; você pode confirmar ou corrigir.
        </Txt>
      </Card>
      <ResultSelection selected={selected} setSelected={setSelected} second />
      <Btn tone="primary" onPress={submit} disabled={busy}>
        {busy ? 'Confirmando…' : 'Confirmar voto'}
      </Btn>
    </Page>
  );
}

function Dispute() {
  const nav = useNav();
  const { session, matches } = useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const match = matches.find((item) => item.id === nav.params.matchId) ?? matches[0];
  const submit = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    if (session && match) {
      try {
        const result = await api.results.get(session.accessToken, match.id);
        if (result.dispute_id) {
          await api.results.submitEvidence(session.accessToken, match.id, result.dispute_id, text);
        }
      } catch (error) {
        toastError(nav, error);
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    nav.replace('result-review');
  };
  return (
    <Page brandHeader title="Abrir disputa">
      <Card tone="orange">
        <Txt variant="h3">Resultado divergente</Txt>
        <Txt variant="tiny" style={{ marginTop: 5 }}>
          A partida entrou em disputa. A divisão fica congelada até a decisão.
        </Txt>
      </Card>
      <Textarea
        value={text}
        onChangeText={setText}
        maxLength={2000}
        placeholder="Explique o que aconteceu. Até 2.000 caracteres."
      />
      <Row between>
        <Txt variant="tiny">1 justificativa por participante</Txt>
        <Txt variant="tiny">{text.length} / 2.000</Txt>
      </Row>
      <Check checked={understood} onChange={setUnderstood}>
        Entendo que a divisão fica congelada até a decisão.
      </Check>
      <Btn tone="primary" onPress={submit} disabled={busy || !understood}>
        {busy ? 'Enviando…' : 'Enviar disputa'}
      </Btn>
    </Page>
  );
}

function ResultReview() {
  const nav = useNav();
  const { session, matches } = useApp();
  const matchId = typeof nav.params.matchId === 'string' ? nav.params.matchId : matches[0]?.id;
  const [result, setResult] = useState<ResultView | null>(null);
  const [loading, setLoading] = useState(!!(session && matchId));
  useEffect(() => {
    if (!session || !matchId) {
      return;
    }
    let active = true;
    api.results
      .get(session.accessToken, matchId)
      .then((value) => {
        if (active) {
          setResult(value);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [matchId, session]);
  if (loading) {
    return (
      <Page brandHeader title="Resultado">
        <LoadingState label="Consultando o resultado." variant="cards" />
      </Page>
    );
  }
  if (!result) {
    return (
      <Page brandHeader title="Resultado">
        <StateScreen
          icon="clock"
          title="Resultado indisponível"
          text="A partida ainda não tem resultado publicado ou você não participa dela."
          actions={
            <>
              <Btn tone="primary" go="matches">
                Ver partidas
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
  const votes = result.aggregate?.valid_votes ?? result.valid_votes;
  return (
    <Page brandHeader title="Resultado">
      <StateScreen
        icon={result.final_result ? 'check' : 'clock'}
        title={result.final_result ? 'Resultado final' : 'Resultado em análise'}
        text={
          result.final_result
            ? `Resultado: ${result.final_result.replaceAll('_', ' ')}.`
            : 'A partida não altera a divisão até a decisão.'
        }
        actions={
          result.can_vote ? (
            <Btn
              tone="primary"
              onPress={() => nav.go('report-result', matchId ? { matchId } : undefined)}
            >
              Relatar resultado
            </Btn>
          ) : (
            <Btn tone="primary" go="matches">
              Ver partidas
            </Btn>
          )
        }
      />
      <Card>
        <Kv label="Status" value={result.state.replaceAll('_', ' ')} />
        <Kv label="Rodada" value={result.round != null ? String(result.round) : '—'} />
        <Kv label="Prazo" value={result.deadline ? shortDateTime(result.deadline) : '—'} />
        <Kv label="Votos válidos" value={votes != null ? String(votes) : 'não divulgado'} />
        <Kv
          label="Seu voto"
          value={result.my_vote ? result.my_vote.outcome.replaceAll('_', ' ') : 'não registrado'}
        />
      </Card>
      <Notice tone="blue" icon="shield">
        A divisão só muda depois do resultado fechado. Evidências e votos de terceiros não são
        expostos.
      </Notice>
      {result.dispute_id ? (
        <Btn tone="ghost" go="support">
          Falar sobre a disputa
        </Btn>
      ) : null}
    </Page>
  );
}

function matchBadge(state: string) {
  if (state === 'FINALIZED') return <Badge tone="green">FINALIZADA</Badge>;
  if (state === 'DISPUTED' || state === 'RESULT_PENDING')
    return <Badge tone="orange">EM ANÁLISE</Badge>;
  if (state === 'CANCELLED' || state === 'EXPIRED' || state === 'VOIDED')
    return <Badge>ENCERRADA</Badge>;
  return <Badge tone="lime">CONFIRMADA</Badge>;
}

function Matches() {
  const nav = useNav();
  const { palette } = useTheme();
  const { matches, loadMatches } = useApp();
  const [tab, setTab] = useState('Próximas');
  const [now] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    loadMatches()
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
  }, [loadMatches]);
  const retry = () => {
    setLoading(true);
    setFailed(false);
    loadMatches()
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  };
  useActiveInterval(() => loadMatches().catch(() => undefined), 15_000);
  const filtered = useMemo(() => {
    if (tab === 'Próximas') {
      return matches.filter((match) => new Date(match.scheduled_start_at).getTime() > now);
    }
    if (tab === 'Histórico') {
      return matches.filter((match) =>
        ['FINALIZED', 'CANCELLED', 'EXPIRED', 'VOIDED'].includes(match.state),
      );
    }
    return matches.filter((match) =>
      ['PENDING_CONFIRMATION', 'READY', 'IN_PROGRESS', 'RESULT_PENDING', 'DISPUTED'].includes(
        match.state,
      ),
    );
  }, [matches, tab, now]);
  const sorted = useMemo(
    () =>
      [...filtered].sort(
        (left, right) =>
          new Date(left.scheduled_start_at).getTime() -
          new Date(right.scheduled_start_at).getTime(),
      ),
    [filtered],
  );

  const dayLabel = (iso: string) => {
    const value = new Date(iso);
    const today = new Date();
    const startOfDay = (date: Date) =>
      new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const diff = Math.round((startOfDay(value) - startOfDay(today)) / 86_400_000);
    if (diff === 0) return 'Hoje';
    if (diff === 1) return 'Amanhã';
    if (diff === -1) return 'Ontem';
    return value.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
  };

  const stateLine = (value: string) => {
    if (value === 'PENDING_CONFIRMATION') return 'Aguardando confirmação';
    if (value === 'READY') return 'Confirmada';
    if (value === 'IN_PROGRESS') return 'Em andamento';
    if (value === 'RESULT_PENDING') return 'Resultado pendente';
    if (value === 'DISPUTED') return 'Resultado contestado';
    if (value === 'FINALIZED') return 'Encerrada';
    if (value === 'CANCELLED') return 'Cancelada';
    if (value === 'EXPIRED') return 'Expirada';
    return 'Anulada';
  };
  const nextId = sorted.find(
    (match) => !['FINALIZED', 'CANCELLED', 'EXPIRED', 'VOIDED'].includes(match.state),
  )?.id;
  return (
    <Page brandHeader rightNode={<Muted>Atualizado · 15s</Muted>}>
      <ScreenHero
        art="matches"
        artWidth={195}
        artHeight={188}
        artRight={-50}
        artFadeHeight={70}
        artFadeLeftWidth={90}
        titleWidth="56%"
        title="PARTIDAS"
        titleLines={1}
        titleSize={60}
        titleColor="ink"
        kickerTone="muted"
        kicker={`Agenda · ${sorted[0] ? `${dayLabel(sorted[0].scheduled_start_at)} ${timeOnly(sorted[0].scheduled_start_at)}` : 'sem partidas'}`}
        subtitle="Seu próximo jogo abre check-in em instantes. Confirme presença no horário."
      />

      <View
        style={{
          flexDirection: 'row',
          gap: 24,
          borderBottomWidth: 1,
          borderBottomColor: palette.line,
        }}
      >
        {['Próximas', 'Em andamento', 'Histórico'].map((item) => {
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

      {loading ? (
        <LoadingState label="Buscando suas partidas." variant="cards" />
      ) : failed ? (
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar suas partidas"
          text="Verifique a conexão e tente novamente. A partida em andamento continua reservada."
          actions={
            <Btn tone="primary" onPress={retry}>
              Tentar novamente
            </Btn>
          }
        />
      ) : sorted.length > 0 ? (
        <View style={{ gap: 26, paddingLeft: 24 }}>
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 6,
              top: 6,
              bottom: 6,
              width: 1,
              backgroundColor: palette.line,
            }}
          />
          {sorted.map((match) => {
            const next = match.id === nextId;
            const participants = match.participants?.length ?? 0;
            const done = ['FINALIZED', 'CANCELLED', 'EXPIRED', 'VOIDED'].includes(match.state);
            return (
              <View key={match.id} style={{ gap: 4 }}>
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: next ? -24 : -21,
                    top: 6,
                    width: next ? 14 : 10,
                    height: next ? 14 : 10,
                    borderRadius: 7,
                    borderWidth: next ? 4 : 0,
                    borderColor: palette.surface,
                    backgroundColor: next ? palette.lime : done ? palette.lineStrong : palette.ink,
                  }}
                />
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'baseline',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
                    <Text
                      style={{
                        fontFamily: displayFamily,
                        fontSize: 30,
                        lineHeight: 32,
                        letterSpacing: -0.5,
                        color: next ? palette.ink : palette.muted,
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {timeOnly(match.scheduled_start_at)}
                    </Text>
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
                      {`${dayLabel(match.scheduled_start_at)} · ${stateLine(match.state)}`}
                    </Text>
                  </View>
                  <Text
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: '700',
                      color: next ? palette.ink : palette.muted,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {`${participants} jogadores`}
                  </Text>
                </View>
                <View
                  style={{
                    marginTop: 2,
                    paddingBottom: 18,
                    borderBottomWidth: 1,
                    borderBottomColor: palette.line,
                    gap: 10,
                  }}
                >
                  <View style={{ gap: 2 }}>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 15,
                        lineHeight: 21,
                        fontWeight: '800',
                        color: palette.ink,
                      }}
                    >
                      {`Partida · ${match.my_status === 'confirmed' ? 'presença confirmada' : 'presença pendente'}`}
                    </Text>
                    <Text style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}>
                      {`${dateOnly(match.scheduled_start_at)} · ${stateLine(match.state)}`}
                    </Text>
                  </View>
                  {!done ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                      }}
                    >
                      {match.state === 'PENDING_CONFIRMATION' ? (
                        <Btn
                          small
                          block={false}
                          tone="primary"
                          onPress={() => nav.go('lobby-t1', { matchId: match.id })}
                        >
                          Confirmar presença
                        </Btn>
                      ) : match.state === 'RESULT_PENDING' || match.state === 'DISPUTED' ? (
                        <Btn
                          small
                          block={false}
                          tone="primary"
                          onPress={() => nav.go('report-result', { matchId: match.id })}
                        >
                          Relatar resultado
                        </Btn>
                      ) : (
                        <Btn
                          small
                          block={false}
                          tone="primary"
                          onPress={() => nav.go('checkin-pre', { matchId: match.id })}
                        >
                          Fazer check-in
                        </Btn>
                      )}
                      <Pressable
                        onPress={() =>
                          nav.go(match.state === 'FINALIZED' ? 'match-detail' : 'lobby-detail', {
                            matchId: match.id,
                          })
                        }
                        accessibilityRole="button"
                        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
                      >
                        <Text
                          style={{
                            fontSize: 12.5,
                            lineHeight: 17,
                            fontWeight: '700',
                            color: palette.muted,
                          }}
                        >
                          Ver detalhes →
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Pressable
                      onPress={() => nav.go('match-detail', { matchId: match.id })}
                      accessibilityRole="button"
                      style={({ pressed }) => ({
                        opacity: pressed ? 0.6 : 1,
                        alignSelf: 'flex-start',
                      })}
                    >
                      <Text
                        style={{
                          fontSize: 12.5,
                          lineHeight: 17,
                          fontWeight: '700',
                          color: palette.ink,
                        }}
                      >
                        Resumo →
                      </Text>
                    </Pressable>
                  )}
                </View>
              </View>
            );
          })}
        </View>
      ) : (
        <EmptyState
          title={
            tab === 'Histórico'
              ? 'Nenhuma partida no histórico'
              : tab === 'Próximas'
                ? 'Nenhuma partida futura'
                : 'Nenhuma partida em andamento'
          }
          text="Quando você confirmar uma partida, ela aparece aqui."
          actions={
            <Btn tone="primary" icon="search" onPress={() => nav.go('queue', { mode: 'casual' })}>
              Buscar partida
            </Btn>
          }
        />
      )}
      <Pressable
        onPress={() => nav.go('match-history')}
        accessibilityRole="button"
        style={({ pressed }) => ({
          opacity: pressed ? 0.6 : 1,
          alignSelf: 'flex-start',
          paddingVertical: 6,
        })}
      >
        <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: '700', color: palette.muted }}>
          Ver histórico completo →
        </Text>
      </Pressable>
    </Page>
  );
}

function MatchHistory() {
  const nav = useNav();
  const { palette } = useTheme();
  const { matches } = useApp();
  const rows = matches
    .filter((match) => ['FINALIZED', 'CANCELLED', 'EXPIRED', 'VOIDED'].includes(match.state))
    .map((match) => ({
      id: match.id,
      date: dateOnly(match.scheduled_start_at),
      state: match.state,
    }));
  return (
    <Page brandHeader title="Histórico">
      <ChipRow>
        <Chip on>Todas</Chip>
        <Chip>Futebol 5x5</Chip>
        <Chip>Vôlei 6x6</Chip>
        <Chip>Ranqueada</Chip>
      </ChipRow>
      {rows.length ? (
        <CardList>
          {rows.map((row, index) => (
            <ListRow
              key={row.id}
              last={index === rows.length - 1}
              onPress={() => nav.go('match-detail', { matchId: row.id })}
            >
              <View style={{ flex: 1 }}>
                <Row between>
                  <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                    Partida
                  </Text>
                  <Txt variant="tiny">{row.date}</Txt>
                </Row>
                <Txt variant="tiny">
                  {row.state === 'FINALIZED'
                    ? 'Finalizada'
                    : row.state === 'CANCELLED'
                      ? 'Cancelada'
                      : row.state === 'EXPIRED'
                        ? 'Expirada'
                        : 'Anulada'}
                </Txt>
              </View>
              {matchBadge(row.state)}
            </ListRow>
          ))}
        </CardList>
      ) : (
        <EmptyState
          title="Nenhuma partida no histórico"
          text="Partidas concluídas, canceladas ou expiradas aparecem aqui."
          actions={
            <Btn tone="primary" icon="search" onPress={() => nav.go('queue', { mode: 'casual' })}>
              Buscar partida
            </Btn>
          }
        />
      )}
      <Notice tone="blue" icon="info">
        A divisão é recalculada na virada da temporada. O histórico permanece.
      </Notice>
    </Page>
  );
}

function MatchDetail() {
  const nav = useNav();
  const { palette } = useTheme();
  const { matches, session, ratings, primaryFormatId, profile } = useApp();
  const matchId = typeof nav.params.matchId === 'string' ? nav.params.matchId : null;
  const [detail, setDetail] = useState<MatchSummary | null>(null);
  const match = detail ?? matches.find((item) => item.id === matchId);
  const [result, setResult] = useState<ResultView | null>(null);
  useEffect(() => {
    if (matchId && session) {
      api.results
        .get(session.accessToken, matchId)
        .then(setResult)
        .catch(() => undefined);
      api.matches
        .get(session.accessToken, matchId)
        .then(setDetail)
        .catch(() => undefined);
    }
  }, [matchId, session]);
  const rating = primaryFormatId ? ratings[primaryFormatId] : undefined;
  const matchElo = eloFromProgress(
    rating?.division ?? null,
    rating?.progress ?? null,
    !!rating?.provisional,
  );
  const participants = match?.participants ?? [];
  const teamA = participants.filter((item) => item.team === 1);
  const teamB = participants.filter((item) => item.team === 2);
  const outcome = result?.final_result ?? null;
  const myTeam = participants.find((item) => item.user_id === profile?.user_id)?.team ?? null;
  const someoneWon = outcome === 'TEAM_1' || outcome === 'TEAM_2';
  const won = someoneWon && myTeam != null && outcome === `TEAM_${myTeam}`;
  const lost = someoneWon && myTeam != null && !won;
  const headline = won
    ? 'VITÓRIA'
    : lost
      ? 'DERROTA'
      : outcome === 'DRAW'
        ? 'EMPATE'
        : outcome
          ? 'ENCERRADA'
          : 'EM ANDAMENTO';
  const checkedIn = participants.filter((item) => item.status === 'checked_in').length;
  const honorStatus = honorWindowStatus(match);
  const honorDone = !!honorRecordFor(match?.id);
  return (
    <Page
      brandHeader
      rightNode={<IconBtn icon="share" label="Compartilhar" modal="share" />}
      footer={
        <View style={{ gap: 12 }}>
          <Btn onPress={() => nav.go('match-history')}>Voltar às partidas</Btn>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 8,
            }}
          >
            {[
              { label: 'Contestar resultado', go: 'dispute' },
              { label: 'Compartilhar', go: null },
              { label: 'Suporte', go: 'support' },
            ].map((item) => (
              <Pressable
                key={item.label}
                onPress={() => {
                  if (item.go) {
                    nav.go(item.go, { matchId: match?.id });
                    return;
                  }
                  nav.openModal('share');
                }}
                accessibilityRole="button"
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                <Text
                  style={{
                    fontSize: 12.5,
                    lineHeight: 17,
                    fontWeight: '500',
                    color: palette.muted,
                  }}
                >
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      }
    >
      <View style={{ gap: 12, paddingTop: 2 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <Kicker tone="ink">
            {`${outcome === 'DRAW' ? 'Empate' : someoneWon ? 'Resultado' : 'Partida'} · Ranqueado`}
          </Kicker>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 16,
              color: palette.muted,
              fontVariant: ['tabular-nums'],
            }}
          >
            {rating ? `${matchElo.label} · ` : ''}
            {`${participants.length} jogadores`}
          </Text>
        </View>

        {matchElo.barPercent != null ? (
          <View
            style={{
              height: 4,
              borderRadius: 2,
              backgroundColor: palette.line,
              overflow: 'hidden',
              marginTop: -2,
            }}
          >
            <View
              style={{
                width: `${matchElo.barPercent}%`,
                height: 4,
                backgroundColor: palette.lime,
              }}
            />
          </View>
        ) : null}

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            paddingVertical: 6,
          }}
        >
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            maxFontSizeMultiplier={1.1}
            style={{
              flexShrink: 1,
              fontFamily: displayFamily,
              fontSize: 66,
              lineHeight: 60,
              letterSpacing: -1.4,
              textTransform: 'uppercase',
              color: won ? palette.limeDeep : palette.ink,
            }}
          >
            {headline}
          </Text>
          <View style={{ alignItems: 'flex-end' }}>
            <Text
              style={{
                fontFamily: displayFamily,
                fontSize: 28,
                lineHeight: 30,
                color: palette.ink,
                fontVariant: ['tabular-nums'],
              }}
            >
              {`${checkedIn}/${participants.length || '—'}`}
            </Text>
            <Text style={{ fontSize: 11, lineHeight: 15, color: palette.muted }}>presenças</Text>
          </View>
        </View>

        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: palette.muted }}>
          {someoneWon
            ? `${outcome === 'TEAM_1' ? 'Time A' : 'Time B'} venceu a partida. ${
                checkedIn === participants.length && participants.length > 0
                  ? 'Presença validada para todos os jogadores.'
                  : 'A presença é validada no check-in.'
              }`
            : outcome === 'DRAW'
              ? 'A partida terminou empatada.'
              : 'O resultado é registrado após o check-in dos jogadores.'}
        </Text>
      </View>

      {honorStatus === 'open' && !honorDone ? (
        <Card tone="flat" padding={16}>
          <Row between gap={8}>
            <Badge tone="lime">ATÉ 2</Badge>
            <Txt variant="tiny">Janela de 48 h após a partida</Txt>
          </Row>
          <Txt variant="h3" style={{ marginTop: 8 }}>
            Honre quem jogou bem
          </Txt>
          <Txt variant="tiny" style={{ marginTop: 4 }}>
            Escolha até 2 jogadores, colegas ou adversários. Um único tipo de honra, sem contagem
            pública.
          </Txt>
          <Btn
            small
            block={false}
            tone="primary"
            onPress={() => nav.go('honor', { matchId: match?.id })}
          >
            Honrar jogadores · até 2
          </Btn>
        </Card>
      ) : null}

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          borderTopWidth: 1,
          borderBottomWidth: 1,
          borderColor: palette.line,
          paddingVertical: 16,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text
            style={{
              fontSize: 11,
              lineHeight: 15,
              fontWeight: '800',
              letterSpacing: 1.2,
              textTransform: 'uppercase',
              color: palette.ink,
            }}
          >
            {`Time A · ${someoneWon && outcome === 'TEAM_1' ? 'Vencedor' : 'Adversário'}`}
          </Text>
          <Text
            style={{
              fontFamily: displayFamily,
              fontSize: 30,
              lineHeight: 32,
              color: palette.ink,
              marginTop: 2,
              fontVariant: ['tabular-nums'],
            }}
          >
            {`${teamA.length} jogadores`}
          </Text>
        </View>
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
          vs
        </Text>
        <View style={{ flex: 1, alignItems: 'flex-end' }}>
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
            {`Time B · ${someoneWon && outcome === 'TEAM_2' ? 'Vencedor' : 'Adversário'}`}
          </Text>
          <Text
            style={{
              fontFamily: displayFamily,
              fontSize: 30,
              lineHeight: 32,
              color: palette.ink,
              marginTop: 2,
              fontVariant: ['tabular-nums'],
            }}
          >
            {`${teamB.length} jogadores`}
          </Text>
        </View>
      </View>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 15, lineHeight: 21, fontWeight: '800', color: palette.ink }}>
            {match ? `Partida · ${dateOnly(match.scheduled_start_at)}` : 'Partida'}
          </Text>
          <Text
            style={{
              fontSize: 13,
              lineHeight: 18,
              color: palette.muted,
              fontVariant: ['tabular-nums'],
            }}
          >
            {match
              ? `${timeOnly(match.scheduled_start_at)} · ${participants.length} jogadores`
              : 'Horário indisponível'}
          </Text>
        </View>
        {myTeam != null ? (
          <Text style={{ fontSize: 12.5, lineHeight: 17, fontWeight: '800', color: palette.ink }}>
            {participants.find((item) => item.user_id === profile?.user_id)?.status === 'checked_in'
              ? 'Presença OK ✓'
              : 'Check-in pendente'}
          </Text>
        ) : null}
      </View>

      <View style={{ gap: 16, borderTopWidth: 1, borderTopColor: palette.line, paddingTop: 16 }}>
        {[
          { label: 'Elenco Time A', list: teamA, winner: someoneWon && outcome === 'TEAM_1' },
          { label: 'Elenco Time B', list: teamB, winner: someoneWon && outcome === 'TEAM_2' },
        ].map((team) => (
          <View
            key={team.label}
            style={{
              paddingLeft: 12,
              borderLeftWidth: 2,
              borderLeftColor: team.winner ? palette.ink : palette.line,
              gap: 4,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <Text
                style={{
                  fontSize: 11,
                  lineHeight: 15,
                  fontWeight: '800',
                  letterSpacing: 1.2,
                  textTransform: 'uppercase',
                  color: team.winner ? palette.ink : palette.muted,
                }}
              >
                {`${team.label}${team.winner ? ' · vencedor' : ''}`}
              </Text>
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  color: palette.muted,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {`${team.list.length} jogadores`}
              </Text>
            </View>
            <Text
              numberOfLines={3}
              style={{
                fontSize: 15,
                lineHeight: 21,
                fontWeight: team.winner ? '700' : '500',
                color: team.winner ? palette.ink : palette.muted,
              }}
            >
              {team.list.length
                ? team.list.map((item) => item.display_name ?? 'Jogador').join(' · ')
                : 'Elenco ainda não definido'}
            </Text>
          </View>
        ))}
      </View>
    </Page>
  );
}

function BookingPayment() {
  const nav = useNav();
  const { session, bookings, loadBookings } = useApp();
  const bookingId = typeof nav.params.bookingId === 'string' ? nav.params.bookingId : null;
  const [booking, setBooking] = useState<Booking | null>(
    bookings.find((item) => item.id === bookingId) ?? null,
  );
  const [loading, setLoading] = useState(!booking);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);

  const reload = async () => {
    if (!session || !bookingId) {
      return null;
    }
    const result = await api.bookings.get(session.accessToken, bookingId);
    setBooking(result);
    return result;
  };

  useEffect(() => {
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload()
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingId, session]);

  // `participant_id` da cobrança é o id da vaga (BookingParticipant.id), não o userId.
  const ownParticipant =
    booking?.participants.find((item) => item.user_id === session?.userId) ?? null;
  const payment: BookingPaymentData | null = ownParticipant
    ? (booking?.payments.find((item) => item.participant_id === ownParticipant.id) ?? null)
    : null;
  const state = payment ? paymentState(payment.status, payment.provider_status) : 'pending';

  useEffect(() => {
    if (!session || !booking || !payment || state !== 'pending') {
      return;
    }
    let active = true;
    const timer = setInterval(() => {
      api.bookings
        .syncPayment(session.accessToken, booking.id, payment.id)
        .then(() => reload())
        .catch(() => undefined);
    }, 7000);
    return () => {
      active = false;
      clearInterval(timer);
      void active;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking?.id, payment?.id, session, state]);

  const refresh = async () => {
    if (!session || !booking || !payment || refreshing) {
      return;
    }
    setRefreshing(true);
    try {
      await api.bookings.syncPayment(session.accessToken, booking.id, payment.id);
      await reload();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'payer_email_required') {
        nav.go('payment-email');
        return;
      }
      nav.toast('Não foi possível consultar o pagamento.');
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (state === 'paid') {
      loadBookings().catch(() => undefined);
    }
  }, [loadBookings, state]);

  if (loading) {
    return (
      <Page brandHeader title="Pagamento da reserva">
        <LoadingState label="Buscando a cobrança da reserva." variant="cards" />
      </Page>
    );
  }

  if (failed || !booking) {
    return (
      <Page brandHeader title="Pagamento da reserva">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar a reserva"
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

  if (!payment) {
    return (
      <Page brandHeader title="Pagamento da reserva">
        <EmptyState
          title="Nenhuma cobrança aberta"
          text="Sua vaga não tem Pix pendente. Se a quadra abrir uma cobrança, ela aparece aqui."
          actions={
            <>
              <Btn tone="primary" onPress={() => loadBookings().catch(() => undefined)}>
                Atualizar
              </Btn>
              <Btn tone="ghost" go="booking-history">
                Minhas reservas
              </Btn>
            </>
          }
        />
      </Page>
    );
  }

  return (
    <Page brandHeader title="Pagamento da reserva">
      <Card>
        <Txt variant="h3">{booking.organization_venue_name}</Txt>
        <Txt variant="tiny" style={{ marginTop: 4 }}>
          {zonedShortDateTime(booking.starts_at, booking.timezone)} · {booking.venue_space_name}
        </Txt>
        <Row between style={{ marginTop: 10 }}>
          <Txt variant="tiny">Sua vaga</Txt>
          <Txt variant="num" style={{ fontSize: 28 }}>
            {cents(payment.amount_cents)}
          </Txt>
        </Row>
        {ownParticipant ? (
          <>
            <Row between style={{ marginTop: 8 }}>
              <Txt variant="tiny">Valor da quadra</Txt>
              <Txt variant="num">{cents(ownParticipant.space_charge_cents)}</Txt>
            </Row>
            <Row between style={{ marginTop: 6 }}>
              <Txt variant="tiny">Taxa de 20%</Txt>
              <Txt variant="num">{cents(ownParticipant.fee_charge_cents)}</Txt>
            </Row>
          </>
        ) : null}
      </Card>
      <PaymentPix
        payment={payment}
        purchaseStatus={payment.status}
        amountCents={payment.amount_cents}
        onRefresh={refresh}
        refreshing={refreshing}
      />
      {state === 'paid' ? (
        <>
          <Notice tone="green" icon="check">
            Pagamento confirmado. Sua vaga está garantida.
          </Notice>
          <Btn tone="primary" go="booking-history">
            Ver minhas reservas
          </Btn>
        </>
      ) : state === 'expired' || state === 'failed' ? (
        <Notice tone="orange" icon="alert">
          O Pix da reserva expirou ou não foi concluído. Fale com a quadra ou com o suporte para
          reabrir a cobrança.
        </Notice>
      ) : (
        <Notice tone="blue" icon="wallet">
          A reserva será confirmada após o pagamento. A tela atualiza automaticamente.
        </Notice>
      )}
    </Page>
  );
}

function BookingHistory() {
  const nav = useNav();
  const { bookings, loadBookings } = useApp();
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    loadBookings()
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [loadBookings]);
  const rows = bookings.map((booking) => ({
    id: booking.id,
    date: zonedDateOnly(booking.starts_at, booking.timezone),
    venue: booking.organization_venue_name,
    space: booking.venue_space_name,
    format: booking.format_name,
    band: booking.band_label,
    status: booking.status,
    note:
      booking.tickets_per_seat != null
        ? `${booking.tickets_per_seat} ingressos/vaga`
        : `${booking.seats} vagas`,
  }));
  const toneFor = (status: string) => {
    if (['CONFIRMED', 'COMPLETED'].includes(status)) return 'green' as const;
    if (['PAYMENT_PENDING', 'PENDING_CONFIRMATION'].includes(status)) return 'orange' as const;
    if (['DECLINED', 'EXPIRED', 'CANCELLED'].includes(status)) return 'red' as const;
    return 'default' as const;
  };
  if (loading) {
    return (
      <Page brandHeader title="Reservas">
        <LoadingState label="Buscando suas reservas." variant="list" />
      </Page>
    );
  }
  if (rows.length === 0) {
    return (
      <Page brandHeader title="Reservas">
        <EmptyState
          title="Nenhuma reserva ainda"
          text="Quando você solicitar uma quadra, a reserva aparece aqui com status e comprovantes."
        />
      </Page>
    );
  }
  return (
    <Page brandHeader title="Reservas">
      <CardList>
        {rows.map((row, index) => (
          <ListRow
            key={row.id}
            last={index === rows.length - 1}
            onPress={() => nav.go('booking-t1t2', { bookingId: row.id })}
          >
            <View style={{ flex: 1 }}>
              <Row between>
                <Text style={{ fontSize: 14, fontWeight: '800' }}>{row.venue}</Text>
                <Txt variant="tiny">{row.date}</Txt>
              </Row>
              <Txt variant="tiny">
                {row.space}
                {row.format ? ` · ${row.format}` : ''}
              </Txt>
              <Txt variant="tiny">
                {row.band ?? 'Faixa a definir'} · {row.note}
              </Txt>
            </View>
            <Badge tone={toneFor(row.status)}>{bookingStatusLabel(row.status)}</Badge>
          </ListRow>
        ))}
      </CardList>
      <Btn tone="ghost" go="refund-tickets">
        Reembolsos
      </Btn>
    </Page>
  );
}

export const venueScreens: ScreenDef[] = [
  { id: 'venues', tab: 'jogar', render: () => <Venues /> },
  { id: 'venue-detail', tab: 'jogar', render: () => <VenueDetail /> },
  { id: 'booking-request', tab: 'jogar', render: () => <BookingRequest /> },
  { id: 'booking-t1t2', tab: 'jogar', render: () => <BookingT1T2 /> },
  { id: 'booking-confirmed', tab: 'jogar', render: () => <BookingConfirmed /> },
  { id: 'booking-payment', tab: 'jogar', render: () => <BookingPayment /> },
  { id: 'booking-declined', tab: 'jogar', render: () => <BookingDeclined /> },
  { id: 'booking-expired', tab: 'jogar', render: () => <BookingExpired /> },
  { id: 'cancel-cutoff', tab: 'jogar', hidden: true, render: () => <CancelCutoff /> },
  { id: 'cancel-closed', tab: 'jogar', hidden: true, render: () => <CancelClosed /> },
  { id: 'checkin-pre', tab: 'jogar', render: () => <CheckinPre /> },
  { id: 'checkin-presence', tab: 'jogar', render: () => <CheckinPresence /> },
  { id: 'checkin-fallback', tab: 'jogar', render: () => <CheckinFallback /> },
  { id: 'checkin-denied', tab: 'jogar', render: () => <CheckinDenied /> },
  { id: 'match-adapt', tab: 'jogar', hidden: true, render: () => <MatchAdapt /> },
  { id: 'substitutes', tab: 'jogar', render: () => <Substitutes /> },
  { id: 'substitute-called', tab: 'jogar', render: () => <SubstituteCalled /> },
  { id: 'no-show', tab: 'jogar', hidden: true, render: () => <NoShow /> },
  { id: 'report-result', tab: 'jogar', render: () => <ReportResult /> },
  { id: 'result-second-round', tab: 'jogar', hidden: true, render: () => <ResultSecondRound /> },
  { id: 'dispute', tab: 'jogar', hidden: true, render: () => <Dispute /> },
  { id: 'result-review', tab: 'jogar', render: () => <ResultReview /> },
  { id: 'matches', tab: 'partidas', render: () => <Matches /> },
  { id: 'match-history', tab: 'partidas', render: () => <MatchHistory /> },
  { id: 'match-detail', tab: 'partidas', immersive: true, render: () => <MatchDetail /> },
  { id: 'honor', tab: 'partidas', immersive: true, render: () => <HonorScreen /> },
  { id: 'booking-history', tab: 'perfil', render: () => <BookingHistory /> },
];
