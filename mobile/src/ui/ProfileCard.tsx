import { Image, Pressable, View, useWindowDimensions } from 'react-native';

import type { VisualCatalog, VisualIdentity } from '../api/types';
import { useTheme } from '../state/context';
import { eloForDivision, eloFromProgress } from '../state/elo';
import { canEditProfileCard } from '../state/profileEdit';
import { Card } from './kit';
import { Icon } from './icons';
import { PlayerAvatar } from './PlayerAvatar';
import { InsigniaMark } from './InsigniaMark';
import {
  profileCardBadgeSummary,
  profileCardChrome,
  profileCardEloBlock,
  profileCardHeightForWidth,
  profileCardMetrics,
  profileCardPositionLabel,
  profileCardSeasonBadge,
  profileCardThemeLabel,
  PROFILE_CARD_BADGE_EMPTY_LABEL,
  PROFILE_CARD_DESIGN_HEIGHT,
  PROFILE_CARD_DESIGN_WIDTH,
  type ProfileCardVariant,
} from './profileCardModel';
import { Text } from './text';
import { displayFamily, space } from './theme';
import { ThemeArt, useThemeArtPrefetch } from './themeArtView';
import { isSolidCardTheme, DEFAULT_CARD_THEME_ID, themeById } from './themes';
import { ELO_ART, eloKeyForTier, INSIGNIA_ART } from './tierArt';

export type ProfileCardData = {
  name: string;
  tag: string;
  clanName: string;
  /** `null` quando o backend não expõe o elo; não vira Bronze por conta própria. */
  tier: string | null;
  level: number | null;
  qualifier: string | null;
  seasonLabel: string | null;
  /** OP da temporada; ausente = não exibir o número no bloco do elo. */
  op?: number | null;
  /** Elo canônico do servidor; ausente = usar `qualifier` como fallback. */
  elo?: string | null;
  /** 1 = I … 4 = IV, como o servidor devolve; ausente = não montar subdivisão. */
  subdivision?: number | null;
  /** Colocação canônica do servidor; ausente = inferir só pelo qualificador. */
  inPlacement?: boolean | null;
  placementMatchesPlayed?: number | null;
  inLegend?: boolean | null;
  /** `progress` 0..1 da divisão; ausente = não inventar subdivisão. */
  divisionProgress?: number | null;
  /** Número do bloco de recorde (hoje, total de partidas). */
  record: number | null;
  /** Vitórias no mesmo recorte do recorde; ausente no perfil público. */
  wins?: number | null;
  /** Sequência atual de vitórias; ausente no perfil público enquanto sem contrato. */
  winstreak?: number | null;
  /** Posição no clã, quando o backend expõe; ausente = omitir. */
  clanPosition?: number | null;
  /** Posição geral no servidor (por OP); nula = colocação/ausente. */
  position?: number | null;
  /** Insígnias equipadas nos quadros do cartão, na ordem dos slots. */
  badges?: string[];
  /** Check-in já formatado ("92%"); ausente = mostrar "—". */
  presence?: string | null;
  /** Ingressos na carteira; ausente = omitir a linha do rodapé de métricas. */
  walletTickets?: number | null;
  /** Total de insígnias conquistadas; ausente = contar só as equipadas. */
  badgeCount?: number | null;
  /** Rodapé da temporada ("Termina em 12d 4h"); ausente = usar seasonLabel. */
  seasonCountdown?: string | null;
  /** "SEU ELO" no próprio perfil; "ELO" no perfil observado. */
  isSelf?: boolean;
  visual: Partial<VisualIdentity> | null | undefined;
  catalog?: VisualCatalog;
  avatarUrl?: string | null;
};

/** Desenho fixo do card 4:5; tudo abaixo escala junto, sem quebrar o encaixe. */
const DESIGN_WIDTH = PROFILE_CARD_DESIGN_WIDTH;
const DESIGN_HEIGHT = PROFILE_CARD_DESIGN_HEIGHT;
const DESIGN_PAD = 14;

const EMBLEM_SIZE = 112;
const NAME_SIZE = 36;
const NAME_LINE = 34;
const KICKER_SIZE = 9.5;
const META_SIZE = 10.5;
const METRIC_NUMBER = 30;
const METRIC_LABEL = 9;
const METRIC_SUB = 10;
const CHECKIN_SIZE = 11.5;
const WALLET_SIZE = 9.5;
const BADGE_ICON = 44;
const BADGE_TEXT = 9.5;
const COLUMN_VALUE = 22;
const COLUMN_LABEL = 8.5;
const ELO_ART_SIZE = 42;
const ELO_TITLE = 22;
const FOOTER_SIZE = 9;

/**
 * Card do perfil 4:5 (1080×1350), no layout da referência: topo com JOGA. e
 * temporada, emblema/nome/tag, win streak, slots de insígnia, três colunas,
 * bloco do elo e nome do tema no rodapé.
 *
 * `own` mantém os três textos privados ("Nenhuma insígnia equipada",
 * "Check-in…", "Ver todas"); `shared` remove só eles e mantém o resto.
 */
export function ProfileCard({
  data,
  variant = 'shared',
  imageMode = false,
  width,
  height,
  themeId,
  avatarLabel = 'Abrir perfil',
  onPress,
  onPressLabel,
  onPressAvatar,
  onPressBadges,
}: {
  data: ProfileCardData;
  variant?: ProfileCardVariant;
  imageMode?: boolean;
  width?: number;
  height?: number;
  /** Tema do dono do cartão; ausente cai no tema de quem está vendo. */
  themeId?: string | null;
  avatarLabel?: string;
  /** Toque no card inteiro; só a variante `own` aceita edição. */
  onPress?: () => void;
  onPressLabel?: string;
  /** Toque no emblema; a imagem compartilhável não recebe ação. */
  onPressAvatar?: () => void;
  /** Toque em "Ver todas"; só a aba do próprio perfil passa a ação. */
  onPressBadges?: () => void;
}) {
  const { cardThemeId, palette: appPalette, dark: appDark } = useTheme();
  const editable = canEditProfileCard(variant);
  // `themeId` vem do dono do cartão (perfil observado ou compartilhável):
  // `null`/ausente cai no padrão, nunca no card de quem está olhando.
  const requestedCard = themeId === undefined ? cardThemeId : (themeId ?? DEFAULT_CARD_THEME_ID);
  // Sem arte: nada de imagem/gradiente; o card usa o fundo sólido do tema do
  // app (a mesma paleta da tela), mantendo o layout e o contraste.
  const solid = isSolidCardTheme(requestedCard);
  const theme = themeById(requestedCard);
  // Aquece a arte do tema conhecido (próprio ou do perfil observado) antes da
  // captura do cartão compartilhável; a chamada é deduplicada e não bloqueia.
  useThemeArtPrefetch(solid ? null : theme.art);
  const palette = solid ? appPalette : theme.palette;
  const dark = solid ? appDark : theme.dark;
  const window = useWindowDimensions();
  // A mesma conta de largura da `Page` (20px de cada lado), para o desenho não
  // passar da borda do card quando ele é usado no perfil observado.
  const cardWidth = width ?? window.width - space.screenX * 2;
  const cardHeight = height ?? profileCardHeightForWidth(cardWidth);
  // O Card tem 1px de borda; o desenho ocupa a caixa interna e escala inteiro.
  const innerWidth = Math.max(1, cardWidth - 2);
  const innerHeight = Math.max(1, cardHeight - 2);
  const scale = innerWidth / DESIGN_WIDTH;
  const artText = dark ? palette.onInk : palette.ink;
  const artMuted = dark ? palette.softOnInk : palette.muted;
  const artDivider = dark ? palette.lineOnInk : palette.line;
  const artShadow = {
    textShadowColor: dark ? 'rgba(0, 0, 0, 0.82)' : 'rgba(255, 255, 255, 0.92)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  };
  const eloSource = data.qualifier ?? data.tier;
  const provisionalFromQualifier = (data.qualifier ?? '').toUpperCase() === 'PROVISÓRIO';
  const eloDisplay = eloFromProgress(eloSource, data.divisionProgress, provisionalFromQualifier);
  // Como no perfil próprio: com elo canônico mostra "COMPETIDOR III"; sem elo
  // (provisório ou contrato incompleto) mostra "EM COLOCAÇÃO"/"SEM COLOCAÇÃO".
  const eloBlock = profileCardEloBlock({
    fallbackLabel: eloDisplay.elo ? eloDisplay.label : 'SEM COLOCAÇÃO',
    elo: data.elo,
    subdivision: data.subdivision,
    op: data.op,
    inPlacement: data.inPlacement ?? provisionalFromQualifier,
    placementMatchesPlayed: data.placementMatchesPlayed,
    inLegend: data.inLegend,
  });
  const placementLabel = eloBlock.title;
  const serverEloKey = data.inLegend === true ? 'lenda' : eloForDivision(data.elo);
  const eloArtKey =
    serverEloKey ?? eloDisplay.elo ?? eloKeyForTier(data.qualifier) ?? eloKeyForTier(data.tier);
  const tagText = data.tag && data.tag !== '—' ? `#${data.tag}` : '';
  const levelLine = data.level != null ? `Nível ${data.level}` : '';
  const clanLine = data.clanName && data.clanName !== '—' ? data.clanName : '';
  const metaLine = [tagText, levelLine, clanLine].filter(Boolean).join(' · ');
  const badges = (data.badges ?? []).filter(Boolean).slice(0, 3);
  const badgeSlots: (string | null)[] = Array.from(
    { length: 3 },
    (_, index) => badges[index] ?? null,
  );
  const streakValue = data.winstreak != null ? String(data.winstreak) : '—';
  const presence = data.presence?.trim() || '—';
  const walletLine =
    data.walletTickets != null
      ? `${data.walletTickets} ${data.walletTickets === 1 ? 'ingresso' : 'ingressos'} na carteira`
      : '';
  const badgeSummary = profileCardBadgeSummary(data.badgeCount, badges.length);
  const chrome = profileCardChrome(variant, { badgeSummary, presence, walletLine });
  const seasonBadge = profileCardSeasonBadge(data.seasonLabel);
  const themeLabel = profileCardThemeLabel(requestedCard);
  const positionLabel = profileCardPositionLabel({
    position: data.position,
    inPlacement: data.inPlacement,
  });
  const metrics = profileCardMetrics({
    record: data.record,
    wins: data.wins,
    presence: data.presence,
  });
  const eloBlockLabel = data.isSelf === false ? 'ELO' : 'SEU ELO';
  const eloBlockAccessibility = `${eloBlockLabel}: ${placementLabel}${
    eloBlock.op && eloBlock.op !== '—' ? ` · ${eloBlock.op} OP` : ''
  }`;
  const emblem = (
    <PlayerAvatar
      size={EMBLEM_SIZE}
      avatarUrl={data.avatarUrl}
      identity={data.visual}
      catalog={data.catalog}
      emblemTier={data.qualifier ?? data.tier}
    />
  );

  return (
    <Card
      padding={0}
      onPress={editable ? onPress : undefined}
      accessibilityLabel={editable && onPress ? onPressLabel : undefined}
      style={{
        width: imageMode ? cardWidth : undefined,
        height: cardHeight,
        overflow: 'hidden',
      }}
    >
      {solid ? null : (
        <>
          <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
          >
            <ThemeArt art={theme.art} />
          </View>
          {/* O véu cobre a arte inteira e fecha mais no rodapé, onde ficam as
              colunas e o elo. */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: palette.bg,
              opacity: dark ? 0.45 : 0.34,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: '55%',
              backgroundColor: palette.bg,
              opacity: dark ? 0.2 : 0.16,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: '22%',
              backgroundColor: palette.bg,
              opacity: dark ? 0.16 : 0.12,
            }}
          />
        </>
      )}

      <View
        style={{
          position: 'absolute',
          left: (innerWidth - DESIGN_WIDTH) / 2,
          top: (innerHeight - DESIGN_HEIGHT) / 2,
          width: DESIGN_WIDTH,
          height: DESIGN_HEIGHT,
          padding: DESIGN_PAD,
          transform: [{ scale }],
        }}
      >
        <View style={{ flex: 1 }}>
          {/* 1. Topo da referência: marca à esquerda, temporada à direita. */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1}
              style={[
                artShadow,
                {
                  fontFamily: displayFamily,
                  fontSize: 17,
                  lineHeight: 17,
                  letterSpacing: 0.2,
                  color: artText,
                  includeFontPadding: false,
                },
              ]}
            >
              JOGA.
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              maxFontSizeMultiplier={1}
              style={[
                artShadow,
                {
                  flexShrink: 1,
                  fontSize: 8.5,
                  lineHeight: 11,
                  fontWeight: '800',
                  letterSpacing: 1.3,
                  textTransform: 'uppercase',
                  color: artMuted,
                  includeFontPadding: false,
                },
              ]}
            >
              {seasonBadge}
            </Text>
          </View>

          {/* 2. Emblema/avatar grande à esquerda; colocação, nome e tag à direita. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 8 }}>
            {onPressAvatar && !imageMode ? (
              <Pressable
                onPress={onPressAvatar}
                accessibilityRole="button"
                accessibilityLabel={avatarLabel}
                hitSlop={8}
                style={({ pressed }) => ({ opacity: pressed ? 0.82 : 1 })}
              >
                {emblem}
              </Pressable>
            ) : (
              emblem
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View
                  style={{
                    width: 14,
                    height: 2,
                    borderRadius: 1,
                    backgroundColor: palette.lime,
                  }}
                />
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  maxFontSizeMultiplier={1}
                  style={[
                    artShadow,
                    {
                      flexShrink: 1,
                      fontSize: KICKER_SIZE,
                      lineHeight: KICKER_SIZE + 2,
                      fontWeight: '800',
                      letterSpacing: 1.2,
                      textTransform: 'uppercase',
                      color: artMuted,
                      includeFontPadding: false,
                    },
                  ]}
                >
                  {placementLabel}
                </Text>
              </View>
              <Text
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.6}
                maxFontSizeMultiplier={1}
                style={[
                  artShadow,
                  {
                    marginTop: 5,
                    fontFamily: displayFamily,
                    fontSize: NAME_SIZE,
                    lineHeight: NAME_LINE,
                    letterSpacing: -0.6,
                    textTransform: 'uppercase',
                    color: artText,
                    includeFontPadding: false,
                  },
                ]}
              >
                {data.name}
              </Text>
              {metaLine ? (
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.68}
                  maxFontSizeMultiplier={1}
                  style={[
                    artShadow,
                    {
                      marginTop: 3,
                      fontSize: META_SIZE,
                      lineHeight: META_SIZE + 3,
                      fontWeight: '500',
                      color: artMuted,
                      includeFontPadding: false,
                    },
                  ]}
                >
                  {metaLine}
                </Text>
              ) : null}
            </View>
          </View>

          {/* 3. Win streak sempre; check-in e carteira só na variante own. */}
          <View
            style={{
              marginTop: 10,
              borderTopWidth: 1,
              borderTopColor: artDivider,
              paddingTop: 8,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}
              accessible
              accessibilityLabel={`${streakValue} vitórias seguidas`}
            >
              <Text
                maxFontSizeMultiplier={1}
                style={[
                  artShadow,
                  {
                    fontFamily: displayFamily,
                    fontSize: METRIC_NUMBER,
                    lineHeight: METRIC_NUMBER,
                    color: artText,
                    fontVariant: ['tabular-nums'],
                    includeFontPadding: false,
                  },
                ]}
              >
                {streakValue}
              </Text>
              <View style={{ flexShrink: 1 }}>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1}
                  style={[
                    artShadow,
                    {
                      fontSize: METRIC_LABEL,
                      lineHeight: METRIC_LABEL + 2,
                      fontWeight: '800',
                      letterSpacing: 0.6,
                      textTransform: 'uppercase',
                      color: artText,
                      includeFontPadding: false,
                    },
                  ]}
                >
                  WIN STREAK
                </Text>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1}
                  style={[
                    artShadow,
                    {
                      fontSize: METRIC_SUB,
                      lineHeight: METRIC_SUB + 2,
                      color: artMuted,
                      includeFontPadding: false,
                    },
                  ]}
                >
                  vitórias seguidas
                </Text>
              </View>
            </View>
            {chrome.checkin ? (
              <View
                style={{ alignItems: 'flex-end', gap: 1, flexShrink: 1 }}
                accessible
                accessibilityLabel={`${chrome.checkin}${chrome.wallet ? `. ${chrome.wallet}` : ''}`}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  maxFontSizeMultiplier={1}
                  style={[
                    artShadow,
                    {
                      fontSize: CHECKIN_SIZE,
                      lineHeight: CHECKIN_SIZE + 4,
                      fontWeight: '800',
                      color: artText,
                      fontVariant: ['tabular-nums'],
                      includeFontPadding: false,
                    },
                  ]}
                >
                  {chrome.checkin}
                </Text>
                {chrome.wallet ? (
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    maxFontSizeMultiplier={1}
                    style={[
                      artShadow,
                      {
                        fontSize: WALLET_SIZE,
                        lineHeight: WALLET_SIZE + 3,
                        color: artMuted,
                        includeFontPadding: false,
                      },
                    ]}
                  >
                    {chrome.wallet}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>

          {/* 4. Insígnias: resumo e "Ver todas" só no own; os três slots em ambos. */}
          <View
            style={{
              marginTop: 9,
              borderTopWidth: 1,
              borderTopColor: artDivider,
              paddingTop: 8,
            }}
          >
            {chrome.badgeSummary ? (
              chrome.badgeSummary === PROFILE_CARD_BADGE_EMPTY_LABEL ? (
                <View
                  accessible
                  accessibilityLabel={chrome.badgeSummary}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                  }}
                >
                  <Icon name="shield" size={13} color={artText} />
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    maxFontSizeMultiplier={1}
                    style={[
                      artShadow,
                      {
                        flexShrink: 1,
                        fontSize: BADGE_TEXT,
                        lineHeight: BADGE_TEXT + 3,
                        fontWeight: '700',
                        color: artText,
                        textAlign: 'center',
                        includeFontPadding: false,
                      },
                    ]}
                  >
                    {chrome.badgeSummary}
                  </Text>
                </View>
              ) : (
                <Pressable
                  onPress={onPressBadges}
                  disabled={!onPressBadges}
                  accessibilityRole={onPressBadges ? 'button' : undefined}
                  accessibilityLabel={chrome.badgeSummary}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    <Icon name="shield" size={13} color={artText} />
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      maxFontSizeMultiplier={1}
                      style={[
                        artShadow,
                        {
                          flexShrink: 1,
                          fontSize: BADGE_TEXT,
                          lineHeight: BADGE_TEXT + 3,
                          fontWeight: '700',
                          color: artText,
                          includeFontPadding: false,
                        },
                      ]}
                    >
                      {chrome.badgeSummary}
                    </Text>
                  </View>
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1}
                    style={[
                      artShadow,
                      {
                        fontSize: BADGE_TEXT,
                        lineHeight: BADGE_TEXT + 3,
                        color: artMuted,
                        includeFontPadding: false,
                      },
                    ]}
                  >
                    {chrome.seeAll}
                  </Text>
                </Pressable>
              )
            ) : null}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 12,
                marginTop: chrome.badgeSummary ? 8 : 0,
              }}
            >
              {badgeSlots.map((badge, index) => (
                <View
                  key={`${badge ?? 'empty'}-${index}`}
                  style={{ width: BADGE_ICON, height: BADGE_ICON }}
                  accessible
                  accessibilityLabel={badge ? `Insígnia ${badge}` : 'Espaço de insígnia vago'}
                >
                  {badge ? (
                    <InsigniaMark
                      name={badge}
                      size={BADGE_ICON}
                      fallback={<Icon name="medal" size={BADGE_ICON * 0.7} color={artMuted} />}
                    />
                  ) : (
                    <Image
                      source={INSIGNIA_ART.fundador}
                      style={{
                        width: BADGE_ICON,
                        height: BADGE_ICON,
                        opacity: 0.18,
                        tintColor: artMuted,
                      }}
                      resizeMode="contain"
                      accessibilityIgnoresInvertColors
                    />
                  )}
                </View>
              ))}
            </View>
          </View>

          {/* 5. Três colunas: valor real ou "—" para ausência, sem inventar número. */}
          <View
            style={{
              marginTop: 9,
              borderTopWidth: 1,
              borderTopColor: artDivider,
              paddingTop: 8,
              flexDirection: 'row',
            }}
          >
            {metrics.map((metric, index) => (
              <View
                key={metric.label}
                style={{
                  flex: 1,
                  minWidth: 0,
                  alignItems: 'center',
                  gap: 1,
                  borderLeftWidth: index === 0 ? 0 : 1,
                  borderLeftColor: artDivider,
                  paddingHorizontal: 4,
                }}
                accessible
                accessibilityLabel={`${metric.label}: ${metric.value}`}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  maxFontSizeMultiplier={1}
                  style={[
                    artShadow,
                    {
                      fontFamily: displayFamily,
                      fontSize: COLUMN_VALUE,
                      lineHeight: COLUMN_VALUE + 1,
                      color: artText,
                      fontVariant: ['tabular-nums'],
                      includeFontPadding: false,
                    },
                  ]}
                >
                  {metric.value}
                </Text>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1}
                  style={[
                    artShadow,
                    {
                      fontSize: COLUMN_LABEL,
                      lineHeight: COLUMN_LABEL + 2,
                      fontWeight: '800',
                      letterSpacing: 0.7,
                      textTransform: 'uppercase',
                      color: artMuted,
                      includeFontPadding: false,
                    },
                  ]}
                >
                  {metric.label}
                </Text>
              </View>
            ))}
          </View>

          {/* 6. Bloco do elo: emblema + "SEU ELO"/"ELO" e a colocação. */}
          <View
            style={{
              marginTop: 9,
              borderWidth: 1,
              borderColor: artDivider,
              borderRadius: 12,
              overflow: 'hidden',
            }}
            accessible
            accessibilityLabel={eloBlockAccessibility}
          >
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                backgroundColor: palette.bg,
                opacity: dark ? 0.32 : 0.28,
              }}
            />
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                paddingHorizontal: 10,
                paddingVertical: 8,
              }}
            >
              {eloArtKey ? (
                <Image
                  source={ELO_ART[eloArtKey]}
                  style={{ width: ELO_ART_SIZE, height: ELO_ART_SIZE }}
                  resizeMode="contain"
                  accessibilityIgnoresInvertColors
                />
              ) : (
                <Icon name="shield" size={Math.round(ELO_ART_SIZE * 0.78)} color={artMuted} />
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1}
                  style={[
                    artShadow,
                    {
                      fontSize: KICKER_SIZE - 1,
                      lineHeight: KICKER_SIZE + 1,
                      fontWeight: '800',
                      letterSpacing: 1.2,
                      textTransform: 'uppercase',
                      color: artMuted,
                      includeFontPadding: false,
                    },
                  ]}
                >
                  {eloBlockLabel}
                </Text>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.55}
                  maxFontSizeMultiplier={1}
                  style={[
                    artShadow,
                    {
                      marginTop: 1,
                      fontFamily: displayFamily,
                      fontSize: ELO_TITLE,
                      lineHeight: ELO_TITLE + 2,
                      textTransform: 'uppercase',
                      color: artText,
                      includeFontPadding: false,
                    },
                  ]}
                >
                  {placementLabel}
                </Text>
              </View>
              {eloBlock.op != null ? (
                <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1}
                    style={[
                      artShadow,
                      {
                        fontFamily: displayFamily,
                        fontSize: ELO_TITLE,
                        lineHeight: ELO_TITLE + 2,
                        color: artText,
                        fontVariant: ['tabular-nums'],
                        includeFontPadding: false,
                      },
                    ]}
                  >
                    {eloBlock.op}
                  </Text>
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1}
                    style={[
                      artShadow,
                      {
                        fontSize: KICKER_SIZE - 1,
                        lineHeight: KICKER_SIZE + 1,
                        fontWeight: '800',
                        letterSpacing: 1.2,
                        textTransform: 'uppercase',
                        color: artMuted,
                        includeFontPadding: false,
                      },
                    ]}
                  >
                    OP
                  </Text>
                </View>
              ) : null}
            </View>
          </View>

          {/* 7. Rodapé: nome do tema atual e a posição geral, quando existe. */}
          <View
            style={{
              marginTop: 'auto',
              borderTopWidth: 1,
              borderTopColor: artDivider,
              paddingTop: 7,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                flexShrink: 1,
                minWidth: 0,
              }}
            >
              <View
                style={{ width: 14, height: 2, borderRadius: 1, backgroundColor: palette.lime }}
              />
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1}
                style={[
                  artShadow,
                  {
                    flexShrink: 1,
                    fontSize: FOOTER_SIZE,
                    lineHeight: FOOTER_SIZE + 2,
                    fontWeight: '800',
                    letterSpacing: 1.1,
                    textTransform: 'uppercase',
                    color: artMuted,
                    includeFontPadding: false,
                  },
                ]}
              >
                {themeLabel}
              </Text>
            </View>
            {positionLabel ? (
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={1}
                accessibilityLabel={`Posição geral: ${positionLabel.replace(' GERAL', '')}`}
                style={[
                  artShadow,
                  {
                    flexShrink: 0,
                    fontSize: FOOTER_SIZE,
                    lineHeight: FOOTER_SIZE + 2,
                    fontWeight: '800',
                    letterSpacing: 1.1,
                    textTransform: 'uppercase',
                    color: artText,
                    fontVariant: ['tabular-nums'],
                    includeFontPadding: false,
                  },
                ]}
              >
                {positionLabel}
              </Text>
            ) : null}
          </View>
        </View>
      </View>
    </Card>
  );
}
