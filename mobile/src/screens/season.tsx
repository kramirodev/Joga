import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { api } from '../api/client';
import type { TrackLevel } from '../api/types';
import { useApp } from '../state/app';
import { useNav, useTheme } from '../state/context';
import { useNetworkSummary } from '../state/useNetworkSummary';
import {
  Badge,
  Btn,
  Card,
  CardList,
  Chip,
  ChipRow,
  EmptyState,
  Kv,
  ListRow,
  LoadingState,
  Notice,
  Page,
  Progress,
  Row,
  StateScreen,
  TextBtn,
  Txt,
} from '../ui/kit';
import { cents, dateOnly, number } from '../ui/datetime';
import { catalogStatusLabel } from '../ui/catalog';
import { networkPassState, networkSampleCopy, networkStrongestLead } from '../ui/networkSummary';
import { Kicker, Muted, ScreenHero, SectionTitle } from '../ui/editorial';
import { displayFamily } from '../ui/theme';
import { Icon } from '../ui/icons';
import { InsigniaMark } from '../ui/InsigniaMark';
import { Text } from '../ui/text';
import type { ScreenDef } from './types';

const MILESTONES = [4, 8, 12, 17, 21, 26, 30];
const ITEM_DEFS: [number, string, string][] = [
  [4, 'Acessório de personagem', 'free'],
  [8, 'Animação de lobby', 'pass'],
  [12, 'Emote de chat', 'free'],
  [17, 'Ícone de entrada', 'pass'],
  [21, 'Acessório raro', 'free'],
  [26, 'Efeito de perfil', 'pass'],
  [30, 'Insígnia da temporada', 'free'],
];

function useSeasonData() {
  const { progress, track, missions, loadSeason } = useApp();
  const [now] = useState(() => Date.now());
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    loadSeason()
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      })
      .finally(() => {
        if (active) {
          setLoaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, [loadSeason]);
  const retry = () => {
    setLoaded(false);
    setFailed(false);
    loadSeason()
      .catch(() => setFailed(true))
      .finally(() => setLoaded(true));
  };
  const xp = progress?.xp_total ?? 3450;
  const level = progress?.level ?? 23;
  const tier = progress?.tier ?? 'Ouro';
  const maxXp = track?.levels[track.levels.length - 1]?.xp_required ?? 4500;
  const percent = Math.min(100, Math.round((xp / Math.max(1, maxXp)) * 100));
  const days = progress
    ? Math.max(0, Math.ceil((new Date(progress.season.ends_at).getTime() - now) / 86_400_000))
    : 0;
  const completedMissions = missions.length ? missions.filter((item) => item.completed).length : 0;
  return {
    progress,
    track,
    missions,
    xp,
    level,
    tier,
    maxXp,
    percent,
    days,
    completedMissions,
    loaded,
    failed,
    retry,
  };
}

function Season() {
  const nav = useNav();
  const { progress, xp, level, maxXp, percent, days, loaded, failed, retry, missions, track } =
    useSeasonData();
  const { palette } = useTheme();
  const {
    badges,
    billingCatalog,
    loadBillingCatalog,
    seasonPass,
    seasonPassUnavailable,
    loadSeasonPass,
  } = useApp();
  const networkState = useNetworkSummary(7);
  useEffect(() => {
    if (seasonPassUnavailable && !billingCatalog) {
      loadBillingCatalog().catch(() => undefined);
    }
  }, [billingCatalog, loadBillingCatalog, seasonPassUnavailable]);
  useEffect(() => {
    if (!seasonPass && !seasonPassUnavailable) {
      loadSeasonPass().catch(() => undefined);
    }
  }, [loadSeasonPass, seasonPass, seasonPassUnavailable]);
  const seasonCode = progress?.season.code ?? '2026-Q4';
  if (!loaded) {
    return (
      <Page brandHeader>
        <LoadingState label="Buscando sua temporada." variant="season" />
      </Page>
    );
  }
  if (failed) {
    return (
      <Page brandHeader>
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar a temporada"
          text="Verifique a conexão e tente novamente. Seu progresso não foi alterado."
          actions={
            <Btn tone="primary" onPress={retry}>
              Tentar novamente
            </Btn>
          }
        />
      </Page>
    );
  }
  const currentLevel = track?.levels.find((item) => item.level === level);
  const freeTickets = currentLevel?.free_tickets ?? 0;
  const totalLevels = track?.levels.length ?? 30;
  const missionTitle = (code: string) => {
    if (code === 'play_one') return 'Jogue 1 partida';
    if (code === 'new_venue') return 'Jogue em uma quadra nova';
    if (code === 'on_time_checkin') return 'Faça check-in no horário';
    if (code === 'play_ranked') return 'Jogue 3 partidas ranqueadas';
    if (code === 'clan_friend') return 'Jogue com 1 amigo do clã';
    return 'Missão da semana';
  };
  const seasonPassLoading = !seasonPass && !seasonPassUnavailable;
  const eliteAvailable = Boolean(seasonPass?.purchase_available && seasonPass?.offer);
  const networkSummary = networkState.summary;
  const networkPass = networkSummary ? networkPassState(networkSummary.pass_only) : null;
  const networkStrongest = networkSummary ? networkStrongestLead(networkSummary) : null;
  const networkLine = networkSummary
    ? `${networkSampleCopy(networkSummary)}${
        networkStrongest ? ` Onde é mais forte: ${networkStrongest}.` : ''
      }`
    : networkState.failed
      ? 'Não foi possível carregar a rede agora.'
      : 'Consultando a rede…';
  const networkEliteLine =
    networkPass === 'pass_required'
      ? 'Quadras e horários são grátis. Densidade e ocupação são do Passe de Elite.'
      : networkPass === 'insufficient_sample'
        ? 'Amostra insuficiente nesta janela. A liberação volta quando a rede atingir o mínimo.'
        : 'Quadras, densidade e ocupação em faixas — nenhum jogador é identificado.';
  return (
    <Page brandHeader rightNode={<Muted>{`${days} dias restantes`}</Muted>}>
      <View style={{ paddingTop: 4, gap: 18 }}>
        <View style={{ gap: 2 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <Kicker tone="muted">{`Temporada ${seasonCode.slice(-2)} · ${level}/${totalLevels}`}</Kicker>
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: '800',
                color: palette.ink,
                fontVariant: ['tabular-nums'],
              }}
            >
              {`${percent}% concluído`}
            </Text>
          </View>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              justifyContent: 'space-between',
              gap: 12,
              paddingTop: 10,
            }}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
              maxFontSizeMultiplier={1.1}
              style={{
                flexShrink: 1,
                fontFamily: displayFamily,
                fontSize: 76,
                lineHeight: 68,
                letterSpacing: -1.6,
                textTransform: 'uppercase',
                color: palette.ink,
                includeFontPadding: false,
              }}
            >
              {`NÍVEL ${level}`}
            </Text>
            <View style={{ alignItems: 'flex-end', paddingBottom: 4 }}>
              <Text style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}>Próximo</Text>
              <Text
                style={{
                  fontFamily: displayFamily,
                  fontSize: 26,
                  lineHeight: 28,
                  color: palette.ink,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {Math.min(totalLevels, level + 1)}
              </Text>
            </View>
          </View>
        </View>

        <View
          style={{
            paddingTop: 16,
            borderTopWidth: 1,
            borderTopColor: palette.line,
            gap: 12,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <Text
              style={{
                fontSize: 13,
                lineHeight: 17,
                fontWeight: '800',
                color: palette.ink,
                fontVariant: ['tabular-nums'],
              }}
            >
              {`${number(xp)} / ${number(maxXp)} XP`}
            </Text>
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                color: palette.muted,
                fontVariant: ['tabular-nums'],
              }}
            >
              {`Faltam ${number(Math.max(0, maxXp - xp))} XP`}
            </Text>
          </View>
          <Progress value={percent} tone="ink" />
          <Text style={{ fontSize: 12.5, lineHeight: 18, color: palette.muted }}>
            {`Alcance o Nível ${Math.min(totalLevels, level + 1)} para liberar novas recompensas da temporada.`}
          </Text>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              paddingTop: 2,
            }}
          >
            <Btn small block={false} tone="primary" onPress={() => nav.go('season-track')}>
              {freeTickets > 0 ? `Resgatar ${freeTickets} ingressos` : 'Ver recompensas'}
            </Btn>
            <Pressable
              onPress={() => nav.go('season-track')}
              accessibilityRole="button"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <Text
                style={{ fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: palette.ink }}
              >
                {`Ver trilha (${totalLevels}) →`}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>

      {seasonPassUnavailable ? (
        billingCatalog?.season_pass ? (
          <Card tone="blue" onPress={() => nav.go('season-pass')}>
            <Row between>
              <Txt variant="h3">Passe de Elite</Txt>
              <Badge tone="blue">
                {billingCatalog.current_season_pass
                  ? catalogStatusLabel(billingCatalog.current_season_pass.status)
                  : 'OPCIONAL'}
              </Badge>
            </Row>
            <Txt variant="tiny" style={{ marginTop: 4 }}>
              Recompensas da temporada e benefícios do Passe de Elite.
            </Txt>
            <Txt variant="tiny" style={{ marginTop: 3 }}>
              Pix {cents(billingCatalog.season_pass.pix_cents)}
            </Txt>
          </Card>
        ) : null
      ) : (
        <Card tone="blue" onPress={() => nav.go('season-pass')}>
          <Row between>
            <Txt variant="h3">Passe de Elite</Txt>
            <Badge
              tone={
                seasonPassLoading
                  ? 'default'
                  : seasonPass?.active
                    ? 'lime'
                    : eliteAvailable
                      ? 'blue'
                      : 'default'
              }
            >
              {seasonPassLoading
                ? 'CARREGANDO'
                : seasonPass?.active
                  ? 'ATIVO'
                  : eliteAvailable
                    ? 'DISPONÍVEL'
                    : 'INDISPONÍVEL'}
            </Badge>
          </Row>
          <Txt variant="tiny" style={{ marginTop: 4 }}>
            {seasonPassLoading
              ? 'Buscando o Passe de Elite.'
              : seasonPass?.active
                ? `${seasonPass.source === 'subscription' ? 'Incluído na assinatura' : 'Ativo'}${
                    seasonPass.expires_at ? ` · até ${dateOnly(seasonPass.expires_at)}` : ''
                  }`
                : 'Trilha, cosméticos, CEP e rede em um passe só.'}
          </Txt>
          {seasonPass?.offer ? (
            <Txt variant="tiny" style={{ marginTop: 3 }}>
              Pix {cents(seasonPass.offer.pix_cents)}
            </Txt>
          ) : seasonPassLoading ? null : (
            <Txt variant="tiny" style={{ marginTop: 3 }}>
              Compra indisponível agora.
            </Txt>
          )}
        </Card>
      )}

      <View style={{ gap: 10 }}>
        <Card tone="ink" onPress={() => nav.go('network')} accessibilityLabel="Abrir SISTEMA REDE">
          <Row between gap={10}>
            <Badge tone="lime">DADOS DO APP</Badge>
            <Text
              style={{
                fontSize: 10,
                lineHeight: 14,
                fontWeight: '800',
                letterSpacing: 0.6,
                color: palette.softOnInk,
              }}
            >
              ATUALIZAÇÃO DIÁRIA
            </Text>
          </Row>
          <Text
            accessibilityRole="header"
            style={{
              marginTop: 12,
              fontFamily: displayFamily,
              fontSize: 34,
              lineHeight: 33,
              letterSpacing: -0.6,
              textTransform: 'uppercase',
              color: palette.onInk,
              includeFontPadding: false,
            }}
          >
            SISTEMA REDE
          </Text>
          <Text style={{ marginTop: 6, fontSize: 13, lineHeight: 18, color: palette.softOnInk }}>
            {networkLine}
          </Text>
          <Text style={{ marginTop: 10, fontSize: 12.5, lineHeight: 17, color: palette.softOnInk }}>
            {networkEliteLine}
          </Text>
          <Text
            style={{
              marginTop: 12,
              fontSize: 12.5,
              lineHeight: 17,
              fontWeight: '800',
              color: palette.onInk,
            }}
          >
            Abrir a rede →
          </Text>
        </Card>
      </View>

      <View style={{ gap: 10 }}>
        <SectionTitle
          right={<Muted>{`${missions.filter((item) => !item.completed).length} ativas`}</Muted>}
        >
          Missões da semana
        </SectionTitle>
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: palette.line,
            borderBottomWidth: 1,
            borderBottomColor: palette.line,
          }}
        >
          {missions.length ? (
            missions.map((mission, index) => (
              <Pressable
                key={mission.code}
                onPress={() => nav.go('missions')}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  paddingVertical: 12,
                  borderTopWidth: index === 0 ? 0 : 1,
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
                    style={{
                      fontSize: 14.5,
                      lineHeight: 20,
                      fontWeight: '700',
                      color: palette.ink,
                    }}
                  >
                    {missionTitle(mission.code)}
                  </Text>
                  <Text style={{ fontSize: 12.5, lineHeight: 17, color: palette.muted }}>
                    {`+${mission.xp_reward} XP`}
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: 13,
                    lineHeight: 17,
                    fontWeight: mission.completed ? '800' : '700',
                    color: mission.completed ? palette.ink : palette.muted,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {`${Math.min(mission.progress, mission.target)}/${mission.target}${mission.completed ? ' ✓' : ''}`}
                </Text>
              </Pressable>
            ))
          ) : (
            <Text
              style={{ paddingVertical: 14, fontSize: 13, lineHeight: 18, color: palette.muted }}
            >
              Nenhuma missão ativa nesta semana.
            </Text>
          )}
        </View>
        <Pressable
          onPress={() => nav.go('missions')}
          accessibilityRole="button"
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, alignSelf: 'flex-start' })}
        >
          <Text style={{ fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: palette.muted }}>
            Ver todas as missões →
          </Text>
        </Pressable>
      </View>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          paddingTop: 2,
        }}
      >
        <Pressable onPress={() => nav.go('streak')} accessibilityRole="button">
          <Text style={{ fontSize: 12.5, lineHeight: 17, color: palette.muted }}>
            Sequência:{' '}
            <Text
              style={{ fontWeight: '800', color: palette.ink }}
            >{`${progress?.streak.current ?? 0} semanas`}</Text>
            {' · '}Recorde:{' '}
            <Text style={{ fontWeight: '800', color: palette.ink }}>
              {progress?.streak.best ?? 0}
            </Text>
          </Text>
        </Pressable>
        <Pressable onPress={() => nav.go('badges')} accessibilityRole="button">
          <Text style={{ fontSize: 12.5, lineHeight: 17, color: palette.muted }}>
            <Text style={{ fontWeight: '800', color: palette.ink }}>{badges.length}</Text> insígnias
          </Text>
        </Pressable>
      </View>
    </Page>
  );
}

function SeasonTrack() {
  const nav = useNav();
  const { palette } = useTheme();
  const { seasonPass } = useApp();
  const { track, xp, level, percent, progress, maxXp, days, loaded, failed, retry } =
    useSeasonData();
  const hasPass = seasonPass ? seasonPass.active : !!track?.has_pass;
  const [trailHeight, setTrailHeight] = useState(0);
  const levels = useMemo(() => {
    if (track?.levels.length) {
      return track.levels.map((item: TrackLevel) => ({
        level: item.level,
        item: item.item_name,
        track: item.track,
        xpRequired: item.xp_required,
        claimed: item.claimed,
        available: item.available,
        freeTickets: item.free_tickets,
        milestone: MILESTONES.includes(item.level),
      }));
    }
    return Array.from({ length: 30 }, (_, index) => {
      const n = index + 1;
      const definition = ITEM_DEFS.find(([itemLevel]) => itemLevel === n);
      return {
        level: n,
        item: definition?.[1] ?? null,
        track: definition?.[2] ?? 'free',
        xpRequired: n * 150,
        claimed: n < level,
        available: n === level,
        freeTickets: 0,
        milestone: MILESTONES.includes(n),
      };
    });
  }, [track, level]);

  const openLevel = (levelNumber: number, itemTrack?: string, xpRequired?: number) => {
    if (levelNumber > level + 1) {
      nav.go('level-locked-xp', {
        level: levelNumber,
        xpRequired: xpRequired ?? levelNumber * 150,
      });
      return;
    }
    const definition = levels.find((item) => item.level === levelNumber);
    if (itemTrack === 'pass' && !hasPass) {
      nav.go('item-locked-pass', {
        level: levelNumber,
        item: definition?.item ?? undefined,
      });
      return;
    }
    if (definition?.item) {
      nav.go('reward-claim', { level: levelNumber });
      return;
    }
    nav.toast(`Nível ${levelNumber} concluído.`);
  };

  if (!loaded) {
    return (
      <Page brandHeader>
        <LoadingState label="Buscando a trilha da temporada." variant="track" />
      </Page>
    );
  }

  if (failed) {
    return (
      <Page brandHeader>
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar a trilha"
          text="Verifique a conexão e tente novamente. Seu progresso não foi alterado."
          actions={
            <Btn tone="primary" onPress={retry}>
              Tentar novamente
            </Btn>
          }
        />
      </Page>
    );
  }

  const nextRewardLevel = Math.max(1, Math.min(levels.length, level));
  const nextReward = levels.find((item) => item.level === nextRewardLevel);
  return (
    <Page
      brandHeader
      rightNode={
        <View
          style={{
            paddingHorizontal: 11,
            paddingVertical: 6,
            borderRadius: 999,
            backgroundColor: palette.limeSoft,
          }}
        >
          <Text
            style={{
              fontSize: 12,
              lineHeight: 14,
              fontWeight: '800',
              color: palette.limeDeep,
              fontVariant: ['tabular-nums'],
            }}
          >
            {`${level} / ${levels.length}`}
          </Text>
        </View>
      }
      footer={
        <Btn onPress={() => nav.go('season-pass')}>
          {hasPass ? 'Gerenciar Passe de Elite' : 'Ativar Passe de Elite'}
        </Btn>
      }
    >
      <ScreenHero
        art="pass"
        artWidth={200}
        artHeight={185}
        artRight={-30}
        titleWidth="60%"
        title={'PASSE DE\nELITE'}
        titleSize={54}
        kicker={`Temporada ${progress?.season.code?.slice(-2) ?? '04'}`}
        subtitle="Jornada de recompensas exclusivas por conquista e rivalidade em quadra."
      />

      <Card padding={16} style={{ gap: 12 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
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
              Seu progresso
            </Text>
            <Text
              style={{
                fontSize: 14.5,
                lineHeight: 20,
                fontWeight: '800',
                color: palette.ink,
                fontVariant: ['tabular-nums'],
              }}
            >
              {`Nível ${level} · ${number(xp)} / ${number(maxXp)} XP`}
            </Text>
          </View>
          <View
            style={{
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 999,
              backgroundColor: palette.surface,
            }}
          >
            <Text style={{ fontSize: 12, lineHeight: 14, fontWeight: '800', color: palette.ink }}>
              {`${days} dias`}
            </Text>
          </View>
        </View>
        <Progress value={percent} />
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: palette.line,
            paddingTop: 10,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}>
              {`Próxima recompensa (#${Math.min(levels.length, level + 1)})`}
            </Text>
            <Text
              numberOfLines={1}
              style={{ fontSize: 13, lineHeight: 18, fontWeight: '800', color: palette.ink }}
            >
              {levels.find((item) => item.level === Math.min(levels.length, level + 1))?.item ??
                'Bônus de XP'}
            </Text>
          </View>
          <Btn
            small
            block={false}
            tone="primary"
            onPress={() =>
              openLevel(
                nextRewardLevel,
                nextReward?.item ? nextReward.track : undefined,
                nextReward?.xpRequired,
              )
            }
          >
            {`Resgatar #${String(nextRewardLevel).padStart(2, '0')}`}
          </Btn>
        </View>
      </Card>

      <View style={{ gap: 12 }}>
        <SectionTitle right={<Muted>{`${levels.length} etapas`}</Muted>}>
          Trilha de Recompensas
        </SectionTitle>
        <View
          onLayout={(event) => {
            const next = event.nativeEvent.layout.height;
            if (Math.abs(next - trailHeight) > 0.5) {
              setTrailHeight(next);
            }
          }}
          style={{ paddingVertical: 4, gap: 18 }}
        >
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: '50%',
              top: 12,
              bottom: 12,
              width: 2,
              marginLeft: -1,
              backgroundColor: palette.line,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: '50%',
              top: 12,
              width: 2,
              marginLeft: -1,
              height: Math.max(2, ((trailHeight - 24) * Math.min(100, percent)) / 100),
              backgroundColor: palette.lime,
            }}
          />
          {levels.map((item, index) => {
            const isLeft = index % 2 === 0;
            const claimed = item.claimed;
            const available = !claimed && item.available;
            const card = (
              <Pressable
                onPress={() =>
                  openLevel(item.level, item.item ? item.track : undefined, item.xpRequired)
                }
                accessibilityRole="button"
                accessibilityLabel={`Nível ${item.level}${item.item ? `, ${item.item}` : ''}`}
                style={({ pressed }) => ({
                  width: '100%',
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: item.milestone ? palette.limeSoft : 'transparent',
                  backgroundColor: item.milestone ? palette.limeSoft : palette.surface2,
                  padding: 12,
                  gap: 4,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: isLeft ? 'flex-end' : 'flex-start',
                    gap: 6,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      lineHeight: 15,
                      fontWeight: '800',
                      color: item.milestone ? palette.limeDeep : palette.muted,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {`#${String(item.level).padStart(2, '0')}`}
                  </Text>
                  {item.milestone ? (
                    <Text
                      style={{
                        fontSize: 10,
                        lineHeight: 14,
                        fontWeight: '800',
                        textTransform: 'uppercase',
                        color: palette.limeDeep,
                      }}
                    >
                      Marco
                    </Text>
                  ) : null}
                </View>
                <Text
                  numberOfLines={2}
                  style={{
                    fontSize: 12.5,
                    lineHeight: 17,
                    fontWeight: '800',
                    color: palette.ink,
                    textAlign: isLeft ? 'right' : 'left',
                  }}
                >
                  {item.item ??
                    (item.freeTickets > 0
                      ? `${item.freeTickets} ingressos`
                      : `+${item.xpRequired} XP`)}
                </Text>
                {item.freeTickets > 0 && item.item ? (
                  <Text
                    style={{
                      fontSize: 11,
                      lineHeight: 15,
                      color: palette.muted,
                      textAlign: isLeft ? 'right' : 'left',
                    }}
                  >
                    {`+${item.freeTickets} ingressos`}
                  </Text>
                ) : null}
                <View style={{ paddingTop: 2, alignItems: isLeft ? 'flex-end' : 'flex-start' }}>
                  {claimed ? (
                    <Text
                      style={{
                        fontSize: 11,
                        lineHeight: 15,
                        fontWeight: '600',
                        color: palette.muted,
                      }}
                    >
                      Resgatado
                    </Text>
                  ) : available ? (
                    <View
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 2,
                        borderRadius: 999,
                        backgroundColor: palette.lime,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 10,
                          lineHeight: 12,
                          fontWeight: '800',
                          color: palette.brandInk,
                        }}
                      >
                        Disponível
                      </Text>
                    </View>
                  ) : (
                    <Text
                      style={{
                        fontSize: 11,
                        lineHeight: 15,
                        fontWeight: '500',
                        color: palette.muted,
                      }}
                    >
                      Bloqueado
                    </Text>
                  )}
                </View>
              </Pressable>
            );
            return (
              <View
                key={item.level}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, zIndex: 1 }}
              >
                <View style={{ flex: 1, alignItems: 'flex-end' }}>{isLeft ? card : null}</View>
                <View
                  style={{
                    width: item.milestone ? 44 : 36,
                    height: item.milestone ? 44 : 36,
                    borderRadius: 22,
                    backgroundColor: claimed
                      ? palette.lime
                      : available
                        ? palette.surface
                        : palette.surface2,
                    borderWidth: available ? 2 : claimed ? 0 : 1,
                    borderColor: available ? palette.lime : palette.line,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Icon
                    name={
                      item.milestone
                        ? 'trophy'
                        : claimed
                          ? 'check'
                          : item.track === 'pass' && !hasPass
                            ? 'lock'
                            : 'bolt'
                    }
                    size={item.milestone ? 20 : 16}
                    color={
                      claimed ? palette.brandInk : available ? palette.limeDeep : palette.muted
                    }
                  />
                </View>
                <View style={{ flex: 1, alignItems: 'flex-start' }}>{isLeft ? null : card}</View>
              </View>
            );
          })}
        </View>
      </View>

      <Text style={{ fontSize: 12, lineHeight: 17, color: palette.muted }}>
        Ingressos grátis caem em níveis de marco. Itens do Passe de Elite ficam disponíveis enquanto
        o passe estiver ativo. O XP é igual para todos.
      </Text>
    </Page>
  );
}

function RewardClaim() {
  const nav = useNav();
  const { session, track, loadSeason } = useApp();
  const paramLevel = typeof nav.params.level === 'number' ? nav.params.level : null;
  const availableLevel = track?.levels.find((item) => item.available)?.level;
  const level = paramLevel ?? availableLevel ?? 24;
  const trackItem = track?.levels.find((item) => item.level === level);
  const definition = ITEM_DEFS.find(([itemLevel]) => itemLevel === level);
  const itemName = trackItem?.item_name ?? definition?.[1] ?? 'Recompensa';
  const itemTrack = trackItem?.track ?? definition?.[2] ?? 'free';
  const [busy, setBusy] = useState(false);
  const claim = async () => {
    setBusy(true);
    if (session) {
      try {
        await api.progress.claim(session.accessToken, level);
        await loadSeason();
      } catch {
        nav.toast('Não foi possível resgatar agora.');
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    nav.replace('reward-claimed');
  };
  return (
    <Page brandHeader title="Recompensa">
      <Card tone="lime" style={{ alignItems: 'center', padding: 22 }}>
        <Badge tone="lime">NÍVEL {level}</Badge>
        <Txt variant="display" style={{ fontSize: 30, marginTop: 10, marginBottom: 4 }}>
          {itemName}
        </Txt>
        <Txt variant="tiny">
          Item de temporada · {itemTrack === 'pass' ? 'Passe de Elite' : 'Grátis'}
        </Txt>
      </Card>
      <Card>
        <Kv label="Tipo" value={itemName} />
        <Kv
          label="Origem"
          value={itemTrack === 'pass' ? 'Trilha do Passe de Elite' : 'Trilha gratuita'}
        />
        <Kv label="Estado" value="Disponível para resgate" />
        <Kv label="Expira" value="Fim da temporada" />
      </Card>
      <Notice tone="blue" icon="info">
        Itens gratuitos são creditados automaticamente no fechamento; itens do Passe de Elite exigem
        resgate manual.
      </Notice>
      <Btn tone="primary" onPress={claim} disabled={busy}>
        {busy ? 'Resgatando…' : 'Resgatar recompensa'}
      </Btn>
    </Page>
  );
}

function RewardClaimed() {
  return (
    <Page brandHeader title="Recompensa">
      <StateScreen
        icon="check"
        title="Recompensa resgatada"
        text="A recompensa foi para o seu inventário."
        actions={
          <Btn tone="primary" go="inventory">
            Ver inventário
          </Btn>
        }
      />
    </Page>
  );
}

function LevelLockedXp() {
  const nav = useNav();
  const { progress } = useApp();
  const level = typeof nav.params.level === 'number' ? nav.params.level : 25;
  const xpRequired =
    typeof nav.params.xpRequired === 'number' ? nav.params.xpRequired : level * 150;
  const xp = progress?.xp_total ?? 0;
  const missing = Math.max(0, xpRequired - xp);
  const percent = Math.min(100, Math.round((xp / Math.max(1, xpRequired)) * 100));
  return (
    <Page brandHeader title={`Nível ${level}`}>
      <StateScreen
        icon="lock"
        title={`Faltam ${number(missing)} XP`}
        text={`O nível ${level} abre com ${number(xpRequired)} XP. Jogue partidas, complete missões e visite quadras novas. O passe não acelera o XP.`}
        actions={
          <>
            <Btn tone="primary" onPress={() => nav.go('queue', { mode: 'casual' })}>
              Jogar para ganhar XP
            </Btn>
            <Btn tone="ghost" go="missions">
              Ver missões
            </Btn>
          </>
        }
      />
      <Progress value={percent} tone="orange" />
    </Page>
  );
}

function ItemLockedPass() {
  const nav = useNav();
  const item = typeof nav.params.item === 'string' ? nav.params.item : 'Item de lobby';
  return (
    <Page brandHeader title="Item do Passe de Elite">
      <StateScreen
        icon="lock"
        title="Item do Passe de Elite"
        text={`${item} é um item de empréstimo do Passe de Elite. Sem o Passe de Elite ativo, ele fica bloqueado. Itens conquistados por XP continuam seus.`}
        actions={
          <>
            <Btn tone="primary" go="season-pass">
              Conhecer o Passe de Elite
            </Btn>
            <Btn tone="ghost" back>
              Continuar grátis
            </Btn>
          </>
        }
      />
    </Page>
  );
}

function Missions() {
  const { missions, loadSeason } = useApp();
  useEffect(() => {
    loadSeason().catch(() => undefined);
  }, [loadSeason]);
  const list = missions.map((item) => ({
    name:
      item.code === 'play_one'
        ? 'Jogar 1 partida'
        : item.code === 'new_venue'
          ? 'Jogar em uma quadra nova'
          : item.code === 'on_time_checkin'
            ? 'Check-in até o horário de início'
            : item.code,
    progress: `${item.progress}/${item.target}`,
    xp: `+${item.xp_reward} XP`,
    done: item.completed,
    percent: Math.min(100, Math.round((item.progress / Math.max(1, item.target)) * 100)),
  }));
  const done = list.filter((item) => item.done).length;
  return (
    <Page brandHeader title="Missões da semana">
      <Row between>
        <Txt variant="tiny">Reset segunda · 00:00</Txt>
        <Badge tone="lime">
          {done} DE {list.length}
        </Badge>
      </Row>
      {list.map((item) => (
        <Card key={item.name} tone={item.done ? 'lime' : 'surface'}>
          <Row between>
            <Txt variant="h3">{item.name}</Txt>
            <Badge tone={item.done ? 'lime' : 'default'}>
              {item.done ? 'CONCLUÍDA' : 'EM ABERTO'}
            </Badge>
          </Row>
          <Row between style={{ marginTop: 8 }}>
            <Txt variant="tiny">{item.progress}</Txt>
            <Txt variant="tiny">{item.xp}</Txt>
          </Row>
          <View style={{ marginTop: 7 }}>
            <Progress value={item.percent} />
          </View>
        </Card>
      ))}
      <Notice tone="blue" icon="info">
        Missão não concluída não penaliza, não expira saldo e não gera dívida.
      </Notice>
    </Page>
  );
}

function Streak() {
  const { progress } = useApp();
  return (
    <Page brandHeader title="Streak">
      <Card tone="ink" style={{ alignItems: 'center', padding: 22 }}>
        <Txt variant="display" color="onInk" style={{ fontSize: 58 }}>
          {progress?.streak.current ?? 0}
        </Txt>
        <Txt variant="tiny" color="softOnInk">
          vitórias seguidas
        </Txt>
        <Badge tone="lime">VÁLIDA ATÉ DOMINGO</Badge>
      </Card>
      <Card>
        <Kv label="Recorde" value={`${progress?.streak.best ?? 0} vitórias`} />
        <Kv label="Última vitória" value="—" />
        <Kv label="Próxima semana" value="sem partida zera" />
        <Kv label="XP por streak" value="não concede" />
      </Card>
      <Notice tone="orange" icon="info">
        Empate, derrota ou semana sem partida concluída zeram a sequência. O recorde nunca diminui.
      </Notice>
    </Page>
  );
}

function Badges() {
  const { palette } = useTheme();
  const { badges, loadSeason } = useApp();
  useEffect(() => {
    loadSeason().catch(() => undefined);
  }, [loadSeason]);
  const badgeNames = badges.map((item) => ({
    name: item.name,
    code: item.code,
    sub: item.kind,
    equipped: item.equipped_slot !== null,
  }));
  const equipped = badgeNames.filter((item) => item.equipped);
  return (
    <Page brandHeader title="Insígnias">
      <Card>
        <Row between>
          <Txt variant="h3">Equipadas</Txt>
          <Txt variant="tiny">3 espaços</Txt>
        </Row>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          {equipped.length ? (
            equipped.map((item) => (
              <View key={item.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <InsigniaMark code={item.code} name={item.name} size={22} />
                <Badge tone="lime">{item.name.toUpperCase()}</Badge>
              </View>
            ))
          ) : (
            <Txt variant="tiny">Nenhuma insígnia equipada.</Txt>
          )}
        </View>
        <Txt variant="tiny" style={{ marginTop: 8 }}>
          A insígnia da temporada é emitida no fechamento e não volta.
        </Txt>
      </Card>
      <Card>
        <Row between>
          <Txt variant="h3">Insígnias</Txt>
          <Badge>{badgeNames.length}</Badge>
        </Row>
        <View style={{ marginTop: 6 }}>
          {badgeNames.length ? (
            badgeNames.map((item, index) => (
              <View
                key={item.name}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  paddingVertical: 11,
                  borderBottomWidth: index === badgeNames.length - 1 ? 0 : 1,
                  borderBottomColor: palette.line,
                }}
              >
                <InsigniaMark
                  code={item.code}
                  name={item.name}
                  size={30}
                  fallback={<Badge tone="lime">{item.name.slice(0, 12).toUpperCase()}</Badge>}
                />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                    {item.name}
                  </Text>
                  <Text style={{ fontSize: 13, color: palette.muted }}>{item.sub}</Text>
                </View>
                <Text style={{ color: palette.ink }}>✓</Text>
              </View>
            ))
          ) : (
            <Txt variant="tiny">Nenhuma insígnia ainda.</Txt>
          )}
        </View>
      </Card>
      <Btn tone="ghost" go="inventory">
        Equipar insígnia
      </Btn>
    </Page>
  );
}

type InventoryFilter = 'all' | 'free' | 'pass';

const INVENTORY_FILTERS: { id: InventoryFilter; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'free', label: 'Grátis' },
  { id: 'pass', label: 'Passe de Elite' },
];

function Inventory() {
  const { palette } = useTheme();
  const { track, loadSeason } = useApp();
  const [filter, setFilter] = useState<InventoryFilter>('all');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let active = true;
    loadSeason()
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
  }, [loadSeason]);

  const retry = () => {
    setStatus('loading');
    loadSeason()
      .then(() => setStatus('ready'))
      .catch(() => setStatus('error'));
  };

  const refresh = async () => {
    if (refreshing) {
      return;
    }
    setRefreshing(true);
    try {
      await loadSeason();
      setStatus('ready');
    } catch {
      // Erro não vira vazio nem mantém a lista anterior como se fosse atual.
      setStatus('error');
    } finally {
      setRefreshing(false);
    }
  };

  // Fonte única: itens que o jogador resgatou na trilha. `claimed` +
  // `item_code`/`item_name` vêm do payload de `GET /me/progress/track`.
  const items = useMemo(() => {
    const levels = track?.levels ?? [];
    return levels
      .filter((item) => item.claimed && item.item_code && item.item_name)
      .map((item) => ({
        code: item.item_code as string,
        name: item.item_name as string,
        level: item.level,
        track: item.track === 'pass' ? ('pass' as const) : ('free' as const),
      }))
      .sort((left, right) => left.level - right.level || left.code.localeCompare(right.code));
  }, [track]);

  const filtered = useMemo(
    () => (filter === 'all' ? items : items.filter((item) => item.track === filter)),
    [filter, items],
  );

  if (status === 'loading') {
    return (
      <Page brandHeader title="Inventário" sub="Itens que você resgatou nesta temporada.">
        <LoadingState label="Buscando seus itens." />
      </Page>
    );
  }

  if (status === 'error') {
    return (
      <Page brandHeader title="Inventário" sub="Itens que você resgatou nesta temporada.">
        <StateScreen
          icon="wifi-off"
          title="Não foi possível carregar seus itens."
          text="Verifique a conexão e tente novamente."
          actions={
            <Btn tone="primary" onPress={retry}>
              Tentar de novo
            </Btn>
          }
        />
      </Page>
    );
  }

  return (
    <Page brandHeader title="Inventário" sub="Itens que você resgatou nesta temporada.">
      <Row between wrap gap={8}>
        <Txt variant="h3">Seus itens</Txt>
        <Row gap={8}>
          <Txt variant="tiny">
            {filtered.length} {filtered.length === 1 ? 'item' : 'itens'}
          </Txt>
          <TextBtn muted onPress={() => void refresh()} disabled={refreshing}>
            {refreshing ? 'Atualizando…' : 'Atualizar'}
          </TextBtn>
        </Row>
      </Row>
      <ChipRow>
        {INVENTORY_FILTERS.map((option) => (
          <Chip
            key={option.id}
            on={filter === option.id}
            onPress={() => setFilter(option.id)}
            accessibilityLabel={`Filtrar por ${option.label}`}
          >
            {option.label}
          </Chip>
        ))}
      </ChipRow>
      {items.length === 0 ? (
        <EmptyState
          title="Você ainda não resgatou itens nesta temporada."
          text="Resgate na trilha para eles aparecerem aqui."
          actions={
            <Btn tone="primary" go="season-track">
              Ver trilha
            </Btn>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Nenhum item neste filtro."
          text="Seus outros itens continuam guardados aqui."
          actions={
            <>
              <Btn tone="primary" onPress={() => setFilter('all')}>
                Ver todos
              </Btn>
              <Btn tone="ghost" go="season-track">
                Ver trilha
              </Btn>
            </>
          }
        />
      ) : (
        <CardList>
          {filtered.map((item, index) => (
            <ListRow key={item.code} last={index === filtered.length - 1}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  maxFontSizeMultiplier={1.3}
                  style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}
                >
                  {item.name}
                </Text>
                <Text maxFontSizeMultiplier={1.3} style={{ fontSize: 12, color: palette.muted }}>
                  Nível {item.level} · {item.track === 'pass' ? 'Passe de Elite' : 'Grátis'}
                </Text>
              </View>
              <Badge tone="lime">Resgatado</Badge>
            </ListRow>
          ))}
        </CardList>
      )}
      <Txt variant="tiny">
        Itens de temporada ficam guardados aqui. Ícone, moldura e selo são escolhidos em Identidade,
        no seu perfil.
      </Txt>
    </Page>
  );
}

function Retrospective() {
  return (
    <Page brandHeader title="Retrospectiva 2026-Q4">
      <Card tone="ink">
        <Badge tone="lime">SEU TRIMESTRE</Badge>
        <Txt
          variant="display"
          color="onInk"
          style={{ fontSize: 30, marginTop: 10, marginBottom: 4 }}
        >
          42 partidas.{'\n'}24 vitórias.
        </Txt>
        <Txt variant="tiny" color="softOnInk">
          Você terminou em Platina IV e subiu 2 divisões.
        </Txt>
      </Card>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {[
          ['7', 'quadras novas'],
          ['6', 'melhor streak'],
          ['20h', 'horário favorito'],
          ['5x5', 'formato favorito'],
        ].map(([value, label]) => (
          <Card key={label} style={{ width: '47%' }} padding={12}>
            <Txt variant="num" align="center" style={{ fontSize: 26 }}>
              {value}
            </Txt>
            <Txt variant="tiny" align="center">
              {label}
            </Txt>
          </Card>
        ))}
      </View>
      <Card>
        <Txt variant="h3">Quadras que entraram no passaporte</Txt>
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
          <Badge>ARENA SUL</Badge>
          <Badge>ARENA NORTE</Badge>
          <Badge>CLUBE OESTE</Badge>
          <Badge tone="blue">+4</Badge>
        </View>
      </Card>
      <Btn tone="ghost" modal="share">
        Compartilhar retrospectiva
      </Btn>
    </Page>
  );
}

function SeasonClosing() {
  return (
    <Page brandHeader title="Fim de temporada">
      <StateScreen
        icon="clock"
        title="Temporada em fechamento"
        text="Faltam 3 dias. Resgate as recompensas pendentes. Itens gratuitos são creditados automaticamente; itens de passe não reclamados são perdidos."
        actions={
          <>
            <Btn tone="primary" go="season-track">
              Resgatar pendentes
            </Btn>
            <Btn tone="ghost" go="retrospective">
              Ver retrospectiva
            </Btn>
          </>
        }
      />
      <Card>
        <Kv label="Pendentes" value="2 recompensas" />
        <Kv label="Ingressos grátis" value="1 · expira no fim" />
        <Kv label="Insígnia" value="emitida no fechamento" />
      </Card>
    </Page>
  );
}

function SeasonEnded() {
  return (
    <Page brandHeader title="Temporada encerrada">
      <StateScreen
        icon="trophy"
        title="2026-Q4 encerrada"
        text="Você terminou no nível Ouro 23 e na divisão Platina IV. A nova temporada começa em 01 dez. O nível e a divisão são recalculados; sequência e itens permanentes ficam."
        actions={
          <>
            <Btn tone="primary" go="retrospective">
              Ver retrospectiva
            </Btn>
            <Btn tone="ghost" go="season">
              Ver nova temporada
            </Btn>
          </>
        }
      />
      <Card>
        <Kv label="Nível final" value="Ouro 23" />
        <Kv label="Divisão final" value="Platina IV" />
        <Kv label="Insígnia" value="2026-Q4 emitida" />
        <Kv label="Próxima temporada" value="2027-Q1 · 01 dez" />
      </Card>
    </Page>
  );
}

export const seasonScreens: ScreenDef[] = [
  { id: 'season', tab: 'temporada', render: () => <Season /> },
  { id: 'season-track', tab: 'temporada', immersive: true, render: () => <SeasonTrack /> },
  { id: 'reward-claim', tab: 'temporada', render: () => <RewardClaim /> },
  { id: 'reward-claimed', tab: 'temporada', render: () => <RewardClaimed /> },
  { id: 'level-locked-xp', tab: 'temporada', render: () => <LevelLockedXp /> },
  { id: 'item-locked-pass', tab: 'temporada', render: () => <ItemLockedPass /> },
  { id: 'missions', tab: 'temporada', render: () => <Missions /> },
  { id: 'streak', tab: 'temporada', render: () => <Streak /> },
  { id: 'badges', tab: 'temporada', render: () => <Badges /> },
  { id: 'inventory', tab: 'temporada', render: () => <Inventory /> },
  { id: 'retrospective', tab: 'temporada', hidden: true, render: () => <Retrospective /> },
  { id: 'season-closing', tab: 'temporada', hidden: true, render: () => <SeasonClosing /> },
  { id: 'season-ended', tab: 'temporada', hidden: true, render: () => <SeasonEnded /> },
];
