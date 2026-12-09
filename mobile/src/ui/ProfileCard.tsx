import { Image, Pressable, View, useWindowDimensions } from 'react-native';

import type { VisualCatalog, VisualIdentity } from '../api/types';
import { useTheme } from '../state/context';
import { eloFromProgress } from '../state/elo';
import { Card } from './kit';
import { Icon } from './icons';
import { IdentityBadge } from './IdentityBadge';
import { InsigniaMark } from './InsigniaMark';
import { PlayerAvatar } from './PlayerAvatar';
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
  /** `progress` 0..1 da divisão; ausente = não inventar subdivisão. */
  divisionProgress?: number | null;
  /** Número do bloco de recorde (hoje, total de partidas). */
  record: number | null;
  /** Sequência atual de vitórias; ausente no perfil público enquanto sem contrato. */
  winstreak?: number | null;
  /** Posição no clã, quando o backend expõe; ausente = omitir. */
  clanPosition?: number | null;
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
const DESIGN_WIDTH = 360;
const DESIGN_HEIGHT = 450;
const DESIGN_PAD = 14;

const EMBLEM_SIZE = 136;
const NAME_SIZE = 42;
const NAME_LINE = 40;
const KICKER_SIZE = 10;
const META_SIZE = 11.5;
const METRIC_NUMBER = 38;
const METRIC_LABEL = 10;
const METRIC_SUB = 11;
const CHECKIN_SIZE = 12;
const WALLET_SIZE = 10.5;
const BADGE_ICON = 54;
const BADGE_TEXT = 10.5;
const FOOTER_SIZE = 10.5;
const ELO_ART_SIZE = 58;
const ELO_TITLE = 28;

/**
 * Card compartilhável 4:5 (1080×1350) e story 9:16, montado uma única vez para
 * a tela, a prévia e a captura. O desenho reproduz os blocos do perfil próprio:
 * cabeçalho com emblema à esquerda e colocação/nome/tag à direita, métricas,
 * insígnias conquistadas, rodapé da temporada e o bloco separado do elo.
 */
export function ProfileCard({
  data,
  imageMode = false,
  width,
  height,
  themeId,
  avatarLabel = 'Abrir perfil',
  onPressAvatar,
}: {
  data: ProfileCardData;
  imageMode?: boolean;
  width?: number;
  height?: number;
  /** Tema do dono do cartão; ausente cai no tema de quem está vendo. */
  themeId?: string | null;
  avatarLabel?: string;
  /** Toque no emblema; a imagem compartilhável não recebe ação. */
  onPressAvatar?: () => void;
}) {
  const { cardThemeId, palette: appPalette, dark: appDark } = useTheme();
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
  const cardHeight = height ?? Math.round(cardWidth * (5 / 4));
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
  const eloDisplay = eloFromProgress(
    eloSource,
    data.divisionProgress,
    (data.qualifier ?? '').toUpperCase() === 'PROVISÓRIO',
  );
  // Como no perfil próprio: com elo canônico mostra "COMPETIDOR III"; sem elo
  // (provisório ou contrato incompleto) mostra "SEM COLOCAÇÃO".
  const placementLabel = eloDisplay.elo ? eloDisplay.label : 'SEM COLOCAÇÃO';
  const eloArtKey = eloDisplay.elo ?? eloKeyForTier(data.qualifier) ?? eloKeyForTier(data.tier);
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
  const badgeCountLabel =
    data.badgeCount != null
      ? `${data.badgeCount} ${data.badgeCount === 1 ? 'insígnia conquistada' : 'insígnias conquistadas'}`
      : badges.length
        ? `${badges.length} ${badges.length === 1 ? 'insígnia equipada' : 'insígnias equipadas'}`
        : 'Nenhuma insígnia equipada';
  const seasonFootnote = data.seasonCountdown?.trim() || data.seasonLabel || '';
  const eloBlockLabel = data.isSelf === false ? 'ELO' : 'SEU ELO';
  const emblem = data.avatarUrl ? (
    <PlayerAvatar
      size={EMBLEM_SIZE}
      avatarUrl={data.avatarUrl}
      identity={data.visual}
      catalog={data.catalog}
      emblemTier={data.qualifier ?? data.tier}
    />
  ) : (
    <IdentityBadge
      size={EMBLEM_SIZE}
      identity={data.visual}
      palette={palette}
      catalog={data.catalog}
      emblemTier={data.qualifier ?? data.tier}
      showBadge={false}
    />
  );

  return (
    <Card
      padding={0}
      style={{
        width: imageMode ? cardWidth : undefined,
        ...(imageMode ? { height: cardHeight } : { minHeight: cardHeight }),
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
          {/* O desenho agora ocupa o card inteiro, então o véu cobre a área
              toda e fecha mais no rodapé, onde ficam insígnias e elo. */}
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
        <View style={{ flex: 1, justifyContent: 'space-between', gap: 12 }}>
          <View>
            {/* 1. Cabeçalho do perfil: emblema/avatar à esquerda, colocação,
                nome grande e a linha de tag/nível/clã à direita. */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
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
                  maxFontSizeMultiplier={1.05}
                  style={[
                    artShadow,
                    {
                      marginTop: 6,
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
                    minimumFontScale={0.7}
                    style={[
                      artShadow,
                      {
                        marginTop: 4,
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

            {/* 2. Métricas: win streak à esquerda; check-in e carteira à direita. */}
            <View
              style={{
                marginTop: 10,
                borderTopWidth: 1,
                borderTopColor: artDivider,
                paddingTop: 10,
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
                    style={[
                      artShadow,
                      {
                        fontSize: METRIC_SUB,
                        lineHeight: METRIC_SUB + 3,
                        color: artMuted,
                        includeFontPadding: false,
                      },
                    ]}
                  >
                    vitórias seguidas
                  </Text>
                </View>
              </View>
              <View
                style={{ alignItems: 'flex-end', gap: 1, flexShrink: 1 }}
                accessible
                accessibilityLabel={`Check-in ${presence}${walletLine ? `. ${walletLine}` : ''}`}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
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
                  {`Check-in ${presence}`}
                </Text>
                {walletLine ? (
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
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
                    {walletLine}
                  </Text>
                ) : null}
              </View>
            </View>

            {/* 3. Insígnias: escudo + contagem, três slots do mesmo tamanho e o
                atalho "Ver todas". Slot vazio é a silhueta da própria arte. */}
            <View
              style={{
                marginTop: 10,
                borderTopWidth: 1,
                borderTopColor: artDivider,
                paddingTop: 9,
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
                accessible
                accessibilityLabel={badgeCountLabel}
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
                  <Icon name="shield" size={14} color={artText} />
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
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
                    {badgeCountLabel}
                  </Text>
                </View>
                <Text
                  numberOfLines={1}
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
                  Ver todas →
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 }}>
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

            {/* 4. Rodapé do bloco: fim da temporada. */}
            {seasonFootnote ? (
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                style={[
                  artShadow,
                  {
                    marginTop: 8,
                    alignSelf: 'flex-end',
                    fontSize: FOOTER_SIZE,
                    lineHeight: FOOTER_SIZE + 3,
                    fontWeight: '600',
                    color: artMuted,
                    fontVariant: ['tabular-nums'],
                    includeFontPadding: false,
                  },
                ]}
              >
                {seasonFootnote}
              </Text>
            ) : null}
          </View>

          {/* 5. Bloco separado do elo, como o card "Seu elo" do perfil. */}
          <View
            style={{
              borderWidth: 1,
              borderColor: artDivider,
              borderRadius: 14,
              overflow: 'hidden',
            }}
            accessible
            accessibilityLabel={`${eloBlockLabel}: ${placementLabel}`}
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
                gap: 12,
                paddingHorizontal: 12,
                paddingVertical: 10,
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
                  style={[
                    artShadow,
                    {
                      fontSize: KICKER_SIZE - 0.5,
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
                  style={[
                    artShadow,
                    {
                      marginTop: 2,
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
            </View>
          </View>
        </View>
      </View>
    </Card>
  );
}
