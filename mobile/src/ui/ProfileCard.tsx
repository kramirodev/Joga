import { Image, Pressable, View, useWindowDimensions } from 'react-native';

import type { VisualIdentity } from '../api/types';
import { useTheme } from '../state/context';
import { eloFromProgress } from '../state/elo';
import { Card } from './kit';
import { Icon } from './icons';
import { IdentityBadge } from './IdentityBadge';
import { InsigniaMark } from './InsigniaMark';
import { Text } from './text';
import { ThemeArt } from './themeArtView';
import { themeById } from './themes';
import { ELO_ART } from './tierArt';
import { TierEmblem } from './TierEmblem';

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
  visual: Partial<VisualIdentity> | null | undefined;
  avatarUrl?: string | null;
};

/** Saudação editorial pelo horário local; não é dado inventado do backend. */
function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour < 12) {
    return 'BOM DIA';
  }
  if (hour < 17) {
    return 'BOA TARDE';
  }
  if (hour < 19) {
    return 'FIM DE TARDE';
  }
  return 'BOA NOITE';
}

/**
 * Card compartilhável 4:5 (1080×1350) e story 9:16, montado uma única vez para
 * a tela, a prévia e a captura. A hierarquia segue a referência editorial:
 * arte full-bleed, totem central (avatar no elo, nome, insígnias), base com
 * elo/subdivisão e win streak, rodapé com saudação e link.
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
  /** Toque no emblema/avatar; a imagem compartilhável não recebe ação. */
  onPressAvatar?: () => void;
}) {
  const { cardThemeId } = useTheme();
  const theme = themeById(themeId ?? cardThemeId);
  const palette = theme.palette;
  const window = useWindowDimensions();
  const cardWidth = width ?? window.width - 32;
  const cardHeight = height ?? Math.round(cardWidth * (5 / 4));
  const pad = Math.max(12, Math.round(cardWidth * 0.045));
  const frameSize = Math.round(cardWidth * 0.34);
  const nameSize = Math.round(cardWidth * 0.076);
  const metaSize = Math.max(7.5, cardWidth * 0.024);
  const badgeIcon = Math.round(cardWidth * 0.15);
  const badgeLabel = Math.max(6.4, cardWidth * 0.0185);
  const eloIcon = Math.round(cardWidth * 0.145);
  const eloTitle = Math.round(cardWidth * 0.045);
  const eloSub = Math.max(6.5, cardWidth * 0.019);
  const streakSize = Math.round(cardWidth * 0.092);
  const streakLabel = Math.max(6.5, cardWidth * 0.019);
  const footerSize = Math.max(6.5, cardWidth * 0.019);
  const artText = theme.dark ? palette.onInk : palette.ink;
  const artMuted = theme.dark ? palette.softOnInk : palette.muted;
  const artDivider = theme.dark ? palette.lineOnInk : palette.line;
  const artShadow = {
    textShadowColor: theme.dark ? 'rgba(0, 0, 0, 0.82)' : 'rgba(255, 255, 255, 0.92)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  };
  const tagText = data.tag && data.tag !== '—' ? `#${data.tag}` : '';
  const metaParts = [
    tagText,
    data.clanName && data.clanName !== 'Sem clã' && data.clanName !== '—' ? data.clanName : '',
  ].filter(Boolean);
  const eloSource = data.qualifier ?? data.tier;
  const eloDisplay = eloFromProgress(
    eloSource,
    data.divisionProgress,
    (data.qualifier ?? '').toUpperCase() === 'PROVISÓRIO',
  );
  const showElo = !!eloDisplay.eloLabel && eloDisplay.eloLabel !== '—';
  const divisionLine = eloDisplay.subdivision ? `DIVISÃO ${eloDisplay.subdivision}` : '';
  const badges = (data.badges ?? []).filter(Boolean).slice(0, 3);
  const streak = data.winstreak != null ? String(data.winstreak) : null;
  const levelLine = data.level != null ? `NÍVEL ${data.level}` : '';
  const clanPositionLine = data.clanPosition != null ? `#${data.clanPosition} NO CLÃ` : '';
  const detailLine = [levelLine, clanPositionLine].filter(Boolean).join(' · ');
  const emblem =
    data.tier || data.qualifier ? (
      <TierEmblem
        tier={data.qualifier ?? data.tier}
        size={frameSize}
        identity={data.visual}
        palette={palette}
        avatarUrl={data.avatarUrl}
      />
    ) : (
      <IdentityBadge
        size={frameSize}
        identity={data.visual}
        palette={palette}
        emblemTier={data.qualifier}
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
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      >
        <ThemeArt art={theme.art} />
      </View>
      {/* Gradiente preto atual: arte visível no topo, contraste crescente no
          totem inferior onde ficam nome, insígnias e números. */}
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: '62%',
          backgroundColor: palette.bg,
          opacity: theme.dark ? 0.12 : 0.08,
        }}
      />
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: '48%',
          backgroundColor: palette.bg,
          opacity: theme.dark ? 0.24 : 0.2,
        }}
      />
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: '34%',
          backgroundColor: palette.bg,
          opacity: theme.dark ? 0.42 : 0.36,
        }}
      />
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: '18%',
          backgroundColor: palette.bg,
          opacity: theme.dark ? 0.66 : 0.56,
        }}
      />

      <View style={{ height: cardHeight, padding: pad, justifyContent: 'space-between' }}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Text
            style={[
              artShadow,
              {
                fontSize: Math.round(cardWidth * 0.06),
                lineHeight: Math.round(cardWidth * 0.062),
                fontWeight: '900',
                letterSpacing: 0.4,
                color: artText,
              },
            ]}
          >
            JOGA<Text style={{ color: palette.brand }}>.</Text>
          </Text>
          <Text
            numberOfLines={1}
            style={[
              artShadow,
              {
                fontSize: metaSize,
                lineHeight: metaSize + 3,
                fontWeight: '800',
                letterSpacing: 1,
                textTransform: 'uppercase',
                color: artMuted,
              },
            ]}
          >
            {data.seasonLabel ?? ''}
          </Text>
        </View>

        <View style={{ alignItems: 'center', marginTop: -pad * 0.5 }}>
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
          <Text
            numberOfLines={2}
            adjustsFontSizeToFit
            minimumFontScale={0.55}
            maxFontSizeMultiplier={1.05}
            style={[
              artShadow,
              {
                marginTop: -Math.round(frameSize * 0.08),
                fontSize: nameSize,
                lineHeight: Math.round(nameSize * 0.92),
                fontWeight: '900',
                letterSpacing: -0.4,
                textAlign: 'center',
                textTransform: 'uppercase',
                color: artText,
              },
            ]}
          >
            {data.name}
          </Text>
          {metaParts.length ? (
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
              style={[
                artShadow,
                {
                  marginTop: 2,
                  fontSize: metaSize,
                  lineHeight: metaSize + 3,
                  fontWeight: '800',
                  letterSpacing: 0.8,
                  textAlign: 'center',
                  textTransform: 'uppercase',
                  color: artMuted,
                },
              ]}
            >
              {metaParts.join(' · ')}
            </Text>
          ) : null}
        </View>

        {badges.length ? (
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-around',
              alignItems: 'center',
              paddingVertical: pad * 0.45,
              borderTopWidth: 1,
              borderBottomWidth: 1,
              borderColor: artDivider,
            }}
          >
            {badges.map((badge) => (
              <View key={badge} style={{ flex: 1, alignItems: 'center', minWidth: 0 }}>
                <InsigniaMark
                  name={badge}
                  size={badgeIcon}
                  fallback={<Icon name="medal" size={badgeIcon * 0.7} color={artMuted} />}
                />
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.65}
                  style={[
                    artShadow,
                    {
                      marginTop: -badgeIcon * 0.12,
                      fontSize: badgeLabel,
                      lineHeight: badgeLabel + 2,
                      fontWeight: '900',
                      letterSpacing: 0.4,
                      textTransform: 'uppercase',
                      color: artText,
                    },
                  ]}
                >
                  {badge}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: pad * 0.5,
          }}
        >
          {showElo ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: pad * 0.4,
                flex: 1,
                minWidth: 0,
              }}
            >
              {eloDisplay.elo ? (
                <Image
                  source={ELO_ART[eloDisplay.elo]}
                  style={{ width: eloIcon, height: eloIcon }}
                  resizeMode="contain"
                  accessibilityIgnoresInvertColors
                />
              ) : (
                <Icon name="shield" size={eloIcon * 0.8} color={artMuted} />
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  numberOfLines={2}
                  adjustsFontSizeToFit
                  minimumFontScale={0.55}
                  style={[
                    artShadow,
                    {
                      fontSize: eloTitle,
                      lineHeight: eloTitle + 2,
                      fontWeight: '900',
                      letterSpacing: -0.2,
                      textTransform: 'uppercase',
                      color: artText,
                    },
                  ]}
                >
                  {eloDisplay.eloLabel}
                </Text>
                {divisionLine ? (
                  <Text
                    numberOfLines={1}
                    style={[
                      artShadow,
                      {
                        fontSize: eloSub,
                        lineHeight: eloSub + 3,
                        fontWeight: '800',
                        letterSpacing: 0.8,
                        textTransform: 'uppercase',
                        color: artMuted,
                      },
                    ]}
                  >
                    {divisionLine}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : (
            <View style={{ flex: 1 }} />
          )}

          {streak != null || detailLine ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: pad * 0.35,
                flex: 1,
                minWidth: 0,
                borderLeftWidth: showElo ? 1 : 0,
                borderLeftColor: artDivider,
                paddingLeft: showElo ? pad * 0.45 : 0,
              }}
            >
              {streak != null ? (
                <Text
                  style={[
                    artShadow,
                    {
                      fontSize: streakSize,
                      lineHeight: streakSize,
                      fontWeight: '900',
                      color: palette.lime,
                      fontVariant: ['tabular-nums'],
                    },
                  ]}
                >
                  {streak}
                </Text>
              ) : null}
              <View style={{ flex: 1, minWidth: 0 }}>
                {streak != null ? (
                  <Text
                    numberOfLines={2}
                    adjustsFontSizeToFit
                    minimumFontScale={0.6}
                    style={[
                      artShadow,
                      {
                        fontSize: streakLabel,
                        lineHeight: streakLabel + 3,
                        fontWeight: '900',
                        letterSpacing: 0.7,
                        textTransform: 'uppercase',
                        color: artText,
                      },
                    ]}
                  >
                    VITÓRIAS SEGUIDAS
                  </Text>
                ) : null}
                {detailLine ? (
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.7}
                    style={[
                      artShadow,
                      {
                        fontSize: eloSub,
                        lineHeight: eloSub + 3,
                        fontWeight: '800',
                        letterSpacing: 0.5,
                        textTransform: 'uppercase',
                        color: artMuted,
                      },
                    ]}
                  >
                    {detailLine}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : null}
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTopWidth: 1,
            borderTopColor: artDivider,
            paddingTop: pad * 0.45,
          }}
        >
          <Text
            style={[
              artShadow,
              {
                fontSize: footerSize,
                lineHeight: footerSize + 2,
                fontWeight: '800',
                letterSpacing: 1,
                textTransform: 'uppercase',
                color: artMuted,
              },
            ]}
          >
            {greetingFor(new Date())}
          </Text>
          <Text
            numberOfLines={1}
            style={[
              artShadow,
              {
                fontSize: footerSize,
                lineHeight: footerSize + 2,
                fontWeight: '800',
                letterSpacing: 0.8,
                textTransform: 'uppercase',
                color: artMuted,
              },
            ]}
          >
            {tagText ? `joga.app/${tagText}` : 'joga.app'}
          </Text>
        </View>
      </View>
    </Card>
  );
}
