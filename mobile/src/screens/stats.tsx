import { useEffect, useRef, useState } from 'react';
import { Animated, View } from 'react-native';

import { api } from '../api/client';
import type {
  CourtHistory,
  NetworkCourt,
  NetworkMovementPoint,
  NetworkPassOnly,
  NetworkWindowDays,
  Passport,
} from '../api/types';
import { cache, CACHE_TTL, userCacheKey } from '../cache';
import { useApp } from '../state/app';
import { eloFromProgress, ELO_ORDER } from '../state/elo';
import { useTheme, useNav } from '../state/context';
import { useNetworkSummary } from '../state/useNetworkSummary';
import { useScreenFocus } from '../state/useScreenFocus';
import { SectionTitle } from '../ui/editorial';
import {
  Badge,
  Btn,
  BtnRow,
  Card,
  CardList,
  EmptyState,
  Field,
  Input,
  Kv,
  ListRow,
  LoadingState,
  Notice,
  Page,
  Photo,
  PhotoCap,
  Progress,
  Row,
  Seg,
  SegBtn,
  SegContent,
  StateScreen,
  TextBtn,
  Txt,
} from '../ui/kit';
import {
  NETWORK_WINDOWS,
  networkBandLabel,
  networkDateLabel,
  networkDayNumber,
  networkLevelLabel,
  networkLocationLabel,
  networkMovementTotals,
  networkOccupancyPercent,
  networkPassState,
  networkReasonCopy,
  networkSampleCopy,
  networkWindowLabel,
} from '../ui/networkSummary';
import { formatDateShort, formatTime } from '../ui/datetime';
import { duration, easing, useReducedMotion } from '../ui/motion';
import { Text } from '../ui/text';
import type { ScreenDef } from './types';

/**
 * Sinal Tier 1 de OP/elo: a divisão maior que a última vista no mesmo formato
 * ganha um pulso local de 1,06 → 1 na tela que já exibe o dado. Rebaixamento e
 * primeira leitura não animam; reduced motion mostra o texto direto.
 */
function EloSignalBadge({ label, rank }: { label: string; rank: number | null }) {
  const reduceMotion = useReducedMotion();
  const [pulse] = useState(() => new Animated.Value(1));
  const previous = useRef<number | null>(rank);

  useEffect(() => {
    const before = previous.current;
    previous.current = rank;
    if (reduceMotion || rank == null || before == null || rank <= before) {
      pulse.stopAnimation();
      pulse.setValue(1);
      return;
    }
    pulse.setValue(1);
    const animation = Animated.sequence([
      Animated.timing(pulse, {
        toValue: 1.06,
        duration: duration.fast,
        easing: easing.enter,
        useNativeDriver: true,
      }),
      Animated.timing(pulse, {
        toValue: 1,
        duration: duration.base,
        easing: easing.enter,
        useNativeDriver: true,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [pulse, rank, reduceMotion]);

  return (
    <Animated.View style={{ transform: [{ scale: pulse }] }}>
      <Badge tone="blue">{label}</Badge>
    </Animated.View>
  );
}

const PERFORMANCE_TABS = ['Resumo', 'Evolução', 'Quadras', 'Passaporte', 'Horários'] as const;

type PerformanceTab = (typeof PERFORMANCE_TABS)[number];

function PerformanceSummary() {
  const nav = useNav();
  const { stats, ratings, primaryFormatId, progress } = useApp();
  const rating = primaryFormatId ? ratings[primaryFormatId] : undefined;
  if (!stats || stats.totals.matches === 0) {
    return (
      <EmptyState
        title="Ainda sem partidas"
        text="Seu resumo aparece depois da primeira partida concluída."
        actions={
          <Btn tone="primary" icon="search" onPress={() => nav.go('queue', { mode: 'casual' })}>
            Buscar partida
          </Btn>
        }
      />
    );
  }
  const elo = rating ? eloFromProgress(rating.division, rating.progress, rating.provisional) : null;
  const presence =
    stats.totals.presence_rate != null ? `${Math.round(stats.totals.presence_rate * 100)}%` : '—';
  const streak = progress?.streak.current ?? stats.totals.streak_current;
  const best = progress?.streak.best ?? stats.totals.streak_best;
  return (
    <>
      <Card>
        <Row between>
          <Txt variant="h3">Seu jogo</Txt>
          <EloSignalBadge
            label={elo?.label ?? 'Sem divisão'}
            rank={elo?.elo ? ELO_ORDER.indexOf(elo.elo) : null}
          />
        </Row>
        <View style={{ marginTop: 6 }}>
          <Kv label="Partidas" value={String(stats.totals.matches)} />
          <Kv label="Vitórias" value={String(stats.totals.wins)} />
          <Kv label="Empates" value={String(stats.totals.draws)} />
          <Kv label="Derrotas" value={String(stats.totals.losses)} />
          <Kv label="Presença" value={presence} />
          <Kv label="Sequência" value={`${streak} atual · ${best} recorde`} />
        </View>
      </Card>
      <Notice tone="blue" icon="info">
        Dados das partidas concluídas. As abas acima mostram evolução, quadras, passaporte e
        horários.
      </Notice>
    </>
  );
}

function PerformanceHub() {
  const [tab, setTab] = useState<PerformanceTab>('Resumo');
  return (
    <Page title="Meu desempenho">
      <Card tone="ink">
        <Row between>
          <Badge>ATUALIZAÇÃO DIÁRIA</Badge>
        </Row>
        <Txt
          variant="display"
          color="onInk"
          style={{ fontSize: 28, marginTop: 10, marginBottom: 4 }}
        >
          Onde o jogo{'\n'}acontece.
        </Txt>
        <Txt variant="tiny" color="softOnInk">
          Agregado, em faixas. Nenhum jogador é identificado.
        </Txt>
      </Card>
      <Seg>
        {PERFORMANCE_TABS.map((item) => (
          <SegBtn key={item} on={tab === item} onPress={() => setTab(item)}>
            {item}
          </SegBtn>
        ))}
      </Seg>
      <SegContent value={tab}>
        {tab === 'Resumo' ? (
          <PerformanceSummary />
        ) : tab === 'Evolução' ? (
          <EvolutionSection />
        ) : tab === 'Quadras' ? (
          <VenuesSection />
        ) : tab === 'Passaporte' ? (
          <PassportSection />
        ) : (
          <TimesSection />
        )}
      </SegContent>
    </Page>
  );
}

function EvolutionSection() {
  const nav = useNav();
  const { ratings, primaryFormatId, profile } = useApp();
  const rating = primaryFormatId ? ratings[primaryFormatId] : undefined;
  if (!rating || rating.matches_played === 0) {
    return (
      <EmptyState
        title="Sem partidas ranqueadas"
        text="Sua evolução aparece depois das primeiras partidas ranqueadas."
        actions={
          <Btn tone="primary" icon="search" onPress={() => nav.go('queue', { mode: 'ranked' })}>
            Buscar ranqueada
          </Btn>
        }
      />
    );
  }
  return (
    <>
      <Row between>
        <Badge tone="blue">ELITE</Badge>
        <Badge>ATUALIZAÇÃO DIÁRIA</Badge>
      </Row>
      <Card>
        <Kv
          label="Divisão atual"
          value={(() => {
            const elo = eloFromProgress(rating.division, rating.progress, rating.provisional);
            return elo.pointsInSubdivision != null
              ? `${elo.label} · ${elo.pointsInSubdivision}/100`
              : elo.label;
          })()}
        />
        <Kv label="Partidas" value={String(rating.matches_played)} />
        <Kv label="Posição" value={rating.position != null ? `#${rating.position}` : '—'} />
        <Kv label="Formato" value={profile?.sports[0]?.format_name ?? '—'} />
      </Card>
    </>
  );
}

function VenuesSection() {
  const { session, stats, seasonPass, loadStats } = useApp();
  const [courts, setCourts] = useState<CourtHistory[]>([]);
  useEffect(() => {
    loadStats().catch(() => undefined);
    if (!session) {
      return;
    }
    const token = session.accessToken;
    const key = userCacheKey('stats.courts', session.userId);
    if (!key) {
      return;
    }
    let active = true;
    cache
      .load(key, () => api.stats.courts(token), {
        ttlMs: CACHE_TTL.statsExtras,
        shouldApply: () => active,
        onUpdate: (result) => setCourts(result.courts),
      })
      .then((result) => {
        if (active) {
          setCourts(result.data.courts);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [session, loadStats]);
  if (stats && !(seasonPass ? seasonPass.active : stats.has_pass)) {
    return (
      <StateScreen
        icon="lock"
        title="Histórico por quadra é do Passe de Elite"
        text="A evolução, o passaporte e o histórico por quadra fazem parte do Passe de Elite."
        actions={
          <>
            <Btn tone="primary" go="season-pass">
              Conhecer o Passe de Elite
            </Btn>
            <Btn tone="ghost" go="profile-me">
              Voltar ao perfil
            </Btn>
          </>
        }
      />
    );
  }
  const rows = courts.map((court) => ({
    name: court.name,
    matches: `${court.matches} partidas`,
    record:
      court.matches < 20 ? 'amostra pequena' : `${court.wins}V · ${court.matches - court.wins}D`,
    time: court.last_played_at ? formatTime(court.last_played_at) : '—',
  }));
  return (
    <>
      {rows.length ? (
        <CardList>
          {rows.map((row, index) => (
            <ListRow key={row.name} last={index === rows.length - 1}>
              <View style={{ flex: 1 }}>
                <Row between>
                  <Text style={{ fontSize: 14, fontWeight: '800' }}>{row.name}</Text>
                  <Txt variant="tiny">{row.time}</Txt>
                </Row>
                <Txt variant="tiny">
                  {row.matches} · {row.record}
                </Txt>
              </View>
              {row.record.includes('pequena') ? (
                <Badge tone="orange">AMOSTRA PEQUENA</Badge>
              ) : (
                <Badge tone="green">OK</Badge>
              )}
            </ListRow>
          ))}
        </CardList>
      ) : (
        <EmptyState
          title="Nenhuma quadra no histórico"
          text="Partidas concluídas em quadras aparecem aqui."
        />
      )}
      <Notice tone="orange" icon="info">
        Abaixo de 20 partidas, o histórico mostra “amostra pequena” em vez de aproveitamento.
      </Notice>
    </>
  );
}

function PassportSection() {
  const { palette } = useTheme();
  const { session, stats, seasonPass, loadStats } = useApp();
  const [passport, setPassport] = useState<Passport | null>(null);
  const [courts, setCourts] = useState<CourtHistory[]>([]);
  useEffect(() => {
    loadStats().catch(() => undefined);
    if (!session) {
      return;
    }
    const token = session.accessToken;
    const passportKey = userCacheKey('stats.passport', session.userId);
    const courtsKey = userCacheKey('stats.courts', session.userId);
    if (!passportKey || !courtsKey) {
      return;
    }
    let active = true;
    cache
      .load(passportKey, () => api.stats.passport(token), {
        ttlMs: CACHE_TTL.statsExtras,
        shouldApply: () => active,
        onUpdate: setPassport,
      })
      .then((result) => {
        if (active) {
          setPassport(result.data);
        }
      })
      .catch(() => undefined);
    cache
      .load(courtsKey, () => api.stats.courts(token), {
        ttlMs: CACHE_TTL.statsExtras,
        shouldApply: () => active,
        onUpdate: (result) => setCourts(result.courts),
      })
      .then((result) => {
        if (active) {
          setCourts(result.data.courts);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [session, loadStats]);
  if (stats && !(seasonPass ? seasonPass.active : stats.has_pass)) {
    return (
      <StateScreen
        icon="lock"
        title="Passaporte é do Passe de Elite"
        text="O passaporte de quadras e as estatísticas avançadas fazem parte do Passe de Elite."
        actions={
          <>
            <Btn tone="primary" go="season-pass">
              Conhecer o Passe de Elite
            </Btn>
            <Btn tone="ghost" go="profile-me">
              Voltar ao perfil
            </Btn>
          </>
        }
      />
    );
  }
  const visited = passport?.courts ?? 0;
  return (
    <>
      <Card tone="ink">
        <Badge tone="lime">{visited} DE 30</Badge>
        <Txt
          variant="display"
          color="onInk"
          style={{ fontSize: 30, marginTop: 10, marginBottom: 4 }}
        >
          Você já jogou{'\n'}em {visited} quadras.
        </Txt>
        <Progress value={(visited / 30) * 100} tone="blue" />
      </Card>
      <Photo tone="blue">
        <PhotoCap badge={<Badge>{visited} PINOS</Badge>}>
          Quadras visitadas · endereço exato
        </PhotoCap>
      </Photo>
      {courts.length ? (
        <CardList>
          {courts.slice(0, 3).map((court, index, all) => (
            <ListRow key={court.name} last={index === all.length - 1}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                  {court.name}
                </Text>
                <Text style={{ fontSize: 13, color: palette.muted }}>
                  {`${court.matches} partidas`}
                </Text>
              </View>
              <Txt variant="tiny">
                {court.last_played_at ? formatDateShort(court.last_played_at) : '—'}
              </Txt>
            </ListRow>
          ))}
        </CardList>
      ) : (
        <EmptyState
          title="Nenhuma quadra visitada"
          text="Seu passaporte começa na primeira partida concluída."
        />
      )}
    </>
  );
}

function TimesSection() {
  const nav = useNav();
  const { palette } = useTheme();
  const { stats } = useApp();
  if (!stats || stats.totals.matches === 0) {
    return (
      <EmptyState
        title="Sem partidas suficientes"
        text="Seus horários e formatos aparecem depois das primeiras partidas."
        actions={
          <Btn tone="primary" icon="search" onPress={() => nav.go('queue', { mode: 'casual' })}>
            Buscar partida
          </Btn>
        }
      />
    );
  }
  const formats = stats.by_format.map((item) => ({
    name: item.name,
    percent: stats.totals.matches ? Math.round((item.matches / stats.totals.matches) * 100) : 0,
    value: item.matches,
  }));
  return (
    <Card>
      <Txt variant="h3">Formatos</Txt>
      <View style={{ marginTop: 10, gap: 8 }}>
        {formats.map((format) => (
          <View key={format.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ width: 76, fontSize: 12, color: palette.muted, fontWeight: '700' }}>
              {format.name}
            </Text>
            <View
              style={{
                flex: 1,
                height: 14,
                backgroundColor: palette.progressTrack,
                borderRadius: 3,
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  height: '100%',
                  width: `${format.percent}%`,
                  backgroundColor: palette.lime,
                }}
              />
            </View>
            <Text
              style={{
                width: 30,
                textAlign: 'right',
                fontSize: 12,
                fontWeight: '800',
                color: palette.ink,
              }}
            >
              {format.value}
            </Text>
          </View>
        ))}
      </View>
    </Card>
  );
}

function NetworkMovement({ points }: { points: NetworkMovementPoint[] }) {
  const { palette } = useTheme();
  const totals = networkMovementTotals(points);
  const max = Math.max(1, ...points.map((point) => point.matches));
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Movimento da janela: ${totals.matches} partidas e ${totals.lobbies} lobbies em ${points.length} dias.`}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-end',
          gap: points.length > 10 ? 2 : 6,
          height: 84,
          marginTop: 12,
        }}
      >
        {points.map((point) => {
          const height =
            point.matches === 0 ? 3 : Math.max(6, Math.round((point.matches / max) * 78));
          return (
            <View key={point.date} style={{ flex: 1, height: '100%', justifyContent: 'flex-end' }}>
              <View
                style={{
                  height,
                  borderRadius: 3,
                  backgroundColor: point.matches === 0 ? palette.progressTrack : palette.lime,
                }}
              />
            </View>
          );
        })}
      </View>
      {points.length <= 7 ? (
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 5 }}>
          {points.map((point) => (
            <Text
              key={point.date}
              style={{
                flex: 1,
                textAlign: 'center',
                fontSize: 10,
                lineHeight: 13,
                fontWeight: '700',
                color: palette.muted,
                fontVariant: ['tabular-nums'],
              }}
            >
              {networkDayNumber(point.date)}
            </Text>
          ))}
        </View>
      ) : (
        <Row between style={{ marginTop: 5 }}>
          <Txt variant="tiny">{networkDateLabel(points[0]?.date)}</Txt>
          <Txt variant="tiny">{networkDateLabel(points[points.length - 1]?.date)}</Txt>
        </Row>
      )}
      <Txt variant="tiny" style={{ marginTop: 8 }}>
        {`${totals.matches} ${totals.matches === 1 ? 'partida' : 'partidas'} · ${totals.lobbies} ${
          totals.lobbies === 1 ? 'lobby' : 'lobbies'
        } na janela.`}
      </Txt>
      <Txt variant="tiny" style={{ marginTop: 2 }}>
        Altura das barras = partidas por dia.
      </Txt>
    </View>
  );
}

function NetworkCourts({ courts }: { courts: NetworkCourt[] }) {
  const { palette } = useTheme();
  return (
    <Card>
      <Row between gap={10}>
        <Txt variant="h3">Quadras com atividades</Txt>
        <Badge tone="green">GRÁTIS</Badge>
      </Row>
      <Txt variant="tiny" style={{ marginTop: 6 }}>
        Melhores horários e vagas por faixa.
      </Txt>
      <View style={{ marginTop: 4 }}>
        {courts.map((court, index) => {
          const location = networkLocationLabel(court.city, court.state);
          return (
            <View
              key={court.court_id}
              style={{
                paddingVertical: 12,
                gap: 6,
                borderTopWidth: index === 0 ? 0 : 1,
                borderTopColor: palette.line,
              }}
            >
              <Row between gap={10}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={{ fontSize: 14, lineHeight: 20, fontWeight: '800', color: palette.ink }}
                  >
                    {court.name}
                  </Text>
                  {location ? (
                    <Text style={{ fontSize: 12.5, lineHeight: 17, color: palette.muted }}>
                      {location}
                    </Text>
                  ) : null}
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text
                    style={{
                      fontSize: 16,
                      lineHeight: 20,
                      fontWeight: '800',
                      color: palette.ink,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {court.matches}
                  </Text>
                  <Text style={{ fontSize: 11, lineHeight: 15, color: palette.muted }}>
                    {court.matches === 1 ? 'partida' : 'partidas'}
                  </Text>
                </View>
              </Row>
              <Txt variant="tiny">
                {`${court.lobbies} ${court.lobbies === 1 ? 'lobby' : 'lobbies'} na janela.`}
              </Txt>
              {court.best_slots.length ? (
                <View style={{ gap: 4 }}>
                  {court.best_slots.map((slot) => (
                    <Row key={`${court.court_id}-${slot.band}`} between gap={8}>
                      <Txt variant="tiny" weight="800">
                        {networkBandLabel(slot.band)}
                      </Txt>
                      <Txt variant="tiny">
                        {`${slot.bookings} ${slot.bookings === 1 ? 'reserva' : 'reservas'} · ${
                          slot.free_seats
                        } ${slot.free_seats === 1 ? 'vaga' : 'vagas'}`}
                      </Txt>
                    </Row>
                  ))}
                </View>
              ) : (
                <Txt variant="tiny">Sem faixa com vaga registrada nesta janela.</Txt>
              )}
            </View>
          );
        })}
      </View>
    </Card>
  );
}

function NetworkPassCta() {
  return (
    <Card tone="ink">
      <Row between gap={10}>
        <Badge tone="lime">PASSE DE ELITE</Badge>
        <Badge>BLOQUEADO</Badge>
      </Row>
      <Txt variant="h3" color="onInk" style={{ marginTop: 10 }}>
        Densidade, quadras mais fortes e ocupação.
      </Txt>
      <Txt variant="tiny" color="softOnInk" style={{ marginTop: 6 }}>
        Este bloco abre com o Passe de Elite. A lista de quadras e o movimento continuam grátis.
      </Txt>
      <View style={{ marginTop: 14 }}>
        <Btn tone="primary" go="season-pass">
          Ver o Passe de Elite
        </Btn>
      </View>
    </Card>
  );
}

function NetworkPassSampleNotice() {
  return (
    <Notice tone="orange" icon="lock">
      O bloco de densidade, quadras mais fortes e ocupação não foi liberado nesta janela porque a
      amostra ainda não atingiu o mínimo por quadra. A lista de quadras continua disponível.
    </Notice>
  );
}

function NetworkPassUnavailableNotice() {
  return (
    <Notice tone="orange" icon="info">
      O bloco do Passe não está disponível nesta janela.
    </Notice>
  );
}

function NetworkPassData({ pass }: { pass: NetworkPassOnly }) {
  const density = pass.density ?? [];
  const strongest = pass.strongest_courts ?? [];
  const occupancy = pass.occupancy ?? [];
  const maxDensity = Math.max(1, ...density.map((cell) => cell.matches));
  return (
    <>
      <Card>
        <Row between gap={10}>
          <Txt variant="h3">Densidade por faixa</Txt>
          <Badge tone="blue">ELITE</Badge>
        </Row>
        {density.length ? (
          <View style={{ marginTop: 10, gap: 12 }}>
            {density.map((cell) => (
              <View key={`${cell.court_id}-${cell.band}`}>
                <Row between gap={8} style={{ marginBottom: 5 }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Txt variant="tiny" weight="800">
                      {cell.court_name}
                    </Txt>
                    <Txt variant="tiny">{networkBandLabel(cell.band)}</Txt>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Badge
                      tone={cell.level.toLowerCase().startsWith('alta') ? 'orange' : 'default'}
                    >
                      {networkLevelLabel(cell.level)}
                    </Badge>
                    <Txt variant="tiny">{`${cell.matches} partidas`}</Txt>
                  </View>
                </Row>
                <Progress value={(cell.matches / maxDensity) * 100} />
              </View>
            ))}
          </View>
        ) : (
          <Txt variant="tiny" style={{ marginTop: 8 }}>
            Sem faixa com amostra suficiente nesta janela.
          </Txt>
        )}
        <Txt variant="tiny" style={{ marginTop: 8 }}>
          Faixas, nunca números de jogador. Não é filtro de matchmaking.
        </Txt>
      </Card>
      <Card>
        <Row between gap={10}>
          <Txt variant="h3">Onde o jogo é mais forte</Txt>
          <Badge tone="blue">ELITE</Badge>
        </Row>
        {strongest.length ? (
          strongest.map((item, index) => {
            const location = networkLocationLabel(item.city, item.state);
            return (
              <Row key={item.court_id} between gap={10} style={{ marginTop: index === 0 ? 8 : 6 }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt variant="tiny" weight="800">
                    {item.name}
                  </Txt>
                  {location ? <Txt variant="tiny">{location}</Txt> : null}
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Badge tone={item.level.toLowerCase().startsWith('alta') ? 'orange' : 'default'}>
                    {networkLevelLabel(item.level)}
                  </Badge>
                  <Txt variant="tiny">{`${item.matches} partidas`}</Txt>
                </View>
              </Row>
            );
          })
        ) : (
          <Txt variant="tiny" style={{ marginTop: 8 }}>
            Sem quadra com amostra suficiente nesta janela.
          </Txt>
        )}
      </Card>
      <Card>
        <Row between gap={10}>
          <Txt variant="h3">Ocupação</Txt>
          <Badge tone="blue">ELITE</Badge>
        </Row>
        {occupancy.length ? (
          <View style={{ marginTop: 10, gap: 12 }}>
            {occupancy.map((item) => {
              const percent = networkOccupancyPercent(item.occupancy_rate);
              return (
                <View key={item.court_id}>
                  <Row between gap={8} style={{ marginBottom: 5 }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Txt variant="tiny" weight="800">
                        {item.name}
                      </Txt>
                      <Txt variant="tiny">
                        {`${item.bookings} ${item.bookings === 1 ? 'reserva' : 'reservas'} · ${
                          item.filled_seats
                        }/${item.seats} assentos`}
                      </Txt>
                    </View>
                    <Txt variant="num" style={{ fontSize: 18 }}>
                      {percent === null ? '—' : `${percent}%`}
                    </Txt>
                  </Row>
                  {percent === null ? null : <Progress value={percent} />}
                </View>
              );
            })}
          </View>
        ) : (
          <Txt variant="tiny" style={{ marginTop: 8 }}>
            Sem quadra com ocupação acima do mínimo nesta janela.
          </Txt>
        )}
        <Txt variant="tiny" style={{ marginTop: 8 }}>
          Faixas de ocupação, não contagem de pessoas. Tendência sobe ou desce devagar, nunca em
          tempo real.
        </Txt>
      </Card>
      <Notice tone="orange" icon="shield">
        Quadras abaixo do mínimo da janela não aparecem nos blocos do Passe.
      </Notice>
    </>
  );
}

function NetworkPanel({ windowDays, region }: { windowDays: NetworkWindowDays; region: string }) {
  const { summary, loading, failed, reload } = useNetworkSummary(windowDays, region || undefined);
  useScreenFocus('network', reload);
  if (loading && !summary) {
    return <LoadingState label="Consultando a rede." variant="list" />;
  }
  if (!summary) {
    return (
      <StateScreen
        icon="wifi-off"
        title="Não foi possível carregar a rede"
        text="Verifique a conexão e tente novamente. Nenhum número é preenchido quando a consulta falha."
        actions={
          <Btn tone="primary" onPress={() => reload(true)}>
            Tentar novamente
          </Btn>
        }
      />
    );
  }
  const passState = networkPassState(summary.pass_only);
  const passBadgeTone =
    passState === 'available' ? 'lime' : passState === 'insufficient_sample' ? 'orange' : 'default';
  const passBadgeLabel =
    passState === 'available'
      ? 'LIBERADO'
      : passState === 'pass_required'
        ? 'BLOQUEADO'
        : passState === 'insufficient_sample'
          ? 'AMOSTRA BAIXA'
          : 'INDISPONÍVEL';
  return (
    <>
      {failed ? (
        <Notice tone="orange" icon="wifi-off">
          {`Não foi possível atualizar agora. A última leitura é de ${networkDateLabel(
            summary.updated_on,
          )}.`}
        </Notice>
      ) : null}
      <Card tone="flat">
        <Row gap={10} style={{ justifyContent: 'flex-end' }}>
          <Badge>ATUALIZAÇÃO DIÁRIA</Badge>
        </Row>
        <View style={{ marginTop: 6 }}>
          <Kv label="Atualizado em" value={networkDateLabel(summary.updated_on)} />
          <Kv label="Janela" value={networkWindowLabel(summary.window_days)} />
          {summary.region ? <Kv label="Região" value={summary.region} /> : null}
          <Kv label="Registros na amostra" value={String(summary.sample_size)} />
          <Kv label="Mínimo por quadra" value={String(summary.minimum_sample)} />
        </View>
        <Txt variant="tiny" style={{ marginTop: 8 }}>
          Atualização diária. Não é movimento em tempo real.
        </Txt>
      </Card>
      <SectionTitle right={<Badge tone="green">GRÁTIS</Badge>}>Grátis na Rede</SectionTitle>
      {summary.available ? (
        <>
          <NetworkCourts courts={summary.courts} />
          {summary.movement.length ? (
            <Card>
              <Row between gap={10}>
                <Txt variant="h3">Movimento</Txt>
                <Badge tone="blue">{networkWindowLabel(summary.window_days)}</Badge>
              </Row>
              <NetworkMovement points={summary.movement} />
              <Txt variant="tiny" style={{ marginTop: 6 }}>
                Série diária, atualizada uma vez por dia.
              </Txt>
            </Card>
          ) : null}
        </>
      ) : (
        <Card tone="orange">
          <Row between gap={10}>
            <Txt variant="h3">
              {summary.reason === 'insufficient_sample'
                ? 'Amostra insuficiente'
                : 'Números bloqueados'}
            </Txt>
            <Badge tone="orange">SEM NÚMEROS</Badge>
          </Row>
          <Txt variant="tiny" style={{ marginTop: 8 }}>
            {networkSampleCopy(summary)}
          </Txt>
          <Txt variant="tiny" style={{ marginTop: 6 }}>
            {`Motivo: ${networkReasonCopy(summary.reason)}`}
          </Txt>
          <Txt variant="tiny" style={{ marginTop: 6 }}>
            A tela prefere não mostrar quadras e movimento a exibir zero como se fosse resultado.
          </Txt>
        </Card>
      )}
      <SectionTitle right={<Badge tone={passBadgeTone}>{passBadgeLabel}</Badge>}>
        Com o Passe de Elite
      </SectionTitle>
      {passState === 'pass_required' ? (
        <NetworkPassCta />
      ) : passState === 'insufficient_sample' ? (
        <NetworkPassSampleNotice />
      ) : passState === 'available' ? (
        <NetworkPassData pass={summary.pass_only} />
      ) : (
        <NetworkPassUnavailableNotice />
      )}
      <Notice tone="blue" icon="info">
        Quadras com atividades e melhores horários são grátis. Densidade, quadras mais fortes e
        ocupação são do Passe de Elite. Nenhum jogador é identificado.
      </Notice>
      <TextBtn go="network-sample" muted>
        Como funciona a amostra mínima
      </TextBtn>
    </>
  );
}

export function Network() {
  const [windowDays, setWindowDays] = useState<NetworkWindowDays>(7);
  const [regionInput, setRegionInput] = useState('');
  const [region, setRegion] = useState('');
  const applyRegion = () => setRegion(regionInput.trim());
  const clearRegion = () => {
    setRegionInput('');
    setRegion('');
  };
  return (
    <Page title="Rede">
      <Card tone="ink">
        <Row style={{ justifyContent: 'flex-end' }}>
          <Badge>ATUALIZAÇÃO DIÁRIA</Badge>
        </Row>
        <Txt
          variant="display"
          color="onInk"
          style={{ fontSize: 30, marginTop: 10, marginBottom: 4 }}
        >
          Onde o jogo{'\n'}acontece.
        </Txt>
        <Txt variant="tiny" color="softOnInk">
          Agregado, em faixas. Nenhum jogador é identificado.
        </Txt>
      </Card>
      <View style={{ gap: 8 }}>
        <Seg>
          {NETWORK_WINDOWS.map((days) => (
            <SegBtn key={days} on={windowDays === days} onPress={() => setWindowDays(days)}>
              {networkWindowLabel(days)}
            </SegBtn>
          ))}
        </Seg>
        <Field label="Região">
          <Row gap={8} style={{ alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <Input
                value={regionInput}
                onChangeText={setRegionInput}
                placeholder="Cidade ou UF"
                autoCapitalize="words"
                autoCorrect={false}
                returnKeyType="search"
                maxLength={120}
                accessibilityLabel="Filtrar a rede por cidade ou UF"
                onSubmitEditing={applyRegion}
              />
            </View>
            <Btn small tone="ghost" onPress={applyRegion}>
              Filtrar
            </Btn>
          </Row>
        </Field>
        {region ? (
          <Row between gap={8}>
            <Txt variant="tiny">{`Região aplicada: ${region}`}</Txt>
            <TextBtn onPress={clearRegion} muted>
              Limpar
            </TextBtn>
          </Row>
        ) : null}
      </View>
      <NetworkPanel key={`${windowDays}:${region}`} windowDays={windowDays} region={region} />
    </Page>
  );
}

function NetworkSample() {
  const week = useNetworkSummary(7);
  const month = useNetworkSummary(30);
  const current = week.summary ?? month.summary;
  return (
    <Page title="Rede">
      <Card tone="ink">
        <Badge tone="lime">AMOSTRA MÍNIMA</Badge>
        <Txt
          variant="display"
          color="onInk"
          style={{ fontSize: 30, marginTop: 10, marginBottom: 4 }}
        >
          Número só{'\n'}quando dá.
        </Txt>
        <Txt variant="tiny" color="softOnInk">
          A rede esconde quadras e faixas abaixo do mínimo em vez de mostrar zero.
        </Txt>
      </Card>
      <Card>
        <Txt variant="h3">Mínimo por janela</Txt>
        <View style={{ marginTop: 6 }}>
          <Kv
            label="7 dias"
            value={
              week.summary
                ? `${week.summary.minimum_sample} registros`
                : week.failed
                  ? 'Indisponível agora'
                  : 'Consultando'
            }
          />
          <Kv
            label="30 dias"
            value={
              month.summary
                ? `${month.summary.minimum_sample} registros`
                : month.failed
                  ? 'Indisponível agora'
                  : 'Consultando'
            }
          />
        </View>
        <Txt variant="tiny" style={{ marginTop: 8 }}>
          Os limites consideram apenas quadras com amostra suficiente na janela. Uma quadra que não
          atinge o mínimo não entra nos números.
        </Txt>
      </Card>
      {week.failed || month.failed ? (
        <Card tone="orange">
          <Txt variant="h3">Não foi possível consultar os limites</Txt>
          <Txt variant="tiny" style={{ marginTop: 6 }}>
            Verifique a conexão e tente novamente.
          </Txt>
          <View style={{ marginTop: 12, alignItems: 'flex-start' }}>
            <Btn
              small
              tone="ghost"
              onPress={() => {
                week.reload();
                month.reload();
              }}
            >
              Tentar novamente
            </Btn>
          </View>
        </Card>
      ) : null}
      {current ? (
        <Card tone={current.available ? 'flat' : 'orange'}>
          <Row between gap={10}>
            <Txt variant="h3">{current.available ? 'Rede liberada' : 'Amostra insuficiente'}</Txt>
            <Badge tone={current.available ? 'green' : 'orange'}>
              {current.available ? 'COM NÚMEROS' : 'SEM NÚMEROS'}
            </Badge>
          </Row>
          <Txt variant="tiny" style={{ marginTop: 8 }}>
            {networkSampleCopy(current)}
          </Txt>
          {!current.available ? (
            <Txt variant="tiny" style={{ marginTop: 6 }}>
              {`Motivo: ${networkReasonCopy(current.reason)}`}
            </Txt>
          ) : null}
        </Card>
      ) : null}
      <Notice tone="blue" icon="info">
        Atualização diária, não em tempo real. Nenhum jogador é identificado.
      </Notice>
      <BtnRow>
        <Btn tone="primary" go="network">
          Voltar à rede
        </Btn>
        <Btn tone="ghost" go="support">
          Entender a regra
        </Btn>
      </BtnRow>
    </Page>
  );
}

export const statsScreens: ScreenDef[] = [
  { id: 'stats', tab: 'perfil', render: () => <PerformanceHub /> },
  { id: 'network', tab: 'explorar', parent: 'explore', render: () => <Network /> },
  {
    id: 'network-sample',
    tab: 'explorar',
    parent: 'network',
    render: () => <NetworkSample />,
  },
];
