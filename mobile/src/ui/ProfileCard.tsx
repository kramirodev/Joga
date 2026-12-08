import { Image, Pressable, View, useWindowDimensions } from 'react-native';

import type { VisualCatalog, VisualIdentity } from '../api/types';
import { useTheme } from '../state/context';
import { eloFromProgress } from '../state/elo';
import { Card } from './kit';
import { Icon } from './icons';
import { IdentityBadge } from './IdentityBadge';
import { InsigniaMark } from './InsigniaMark';
import { Text } from './text';
import { displayFamily, space } from './theme';
import { ThemeArt } from './themeArtView';
import { isSolidCardTheme, DEFAULT_CARD_THEME_ID, themeById } from './themes';
import { ELO_ART, eloKeyForTier, INSIGNIA_ART } from './tierArt';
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
  catalog?: VisualCatalog;
  avatarUrl?: string | null;
};

/** Desenho fixo do card 4:5; tudo abaixo escala junto, sem quebrar o encaixe. */
const DESIGN_WIDTH = 360;
const DESIGN_HEIGHT = 450;
const DESIGN_PAD = 16;

const FRAME_SIZE = 122;
const EMBLEM_FRAME = Math.round(FRAME_SIZE * 1.3);
const ELO_CREST = 50;
const ELO_CREST_INSET = 23;
const NAME_SIZE = 36;
const META_SIZE = 8;
const ELO_TITLE = 20;
const ELO_SUB = 8;
const BADGE_ICON = 63;
const BADGE_LABEL = 8;
const STAT_VALUE = 28;
const STAT_LABEL = 7.5;
const SECTION_GAP = 10;
const ELO_SPACE = 4;

type StatCell = {
  value: string;
  label: string;
  /** Sequência de vitórias: o único número com o acento de marca. */
  accent?: boolean;
};

/**
 * Card compartilhável 4:5 (1080×1350) e story 9:16, montado uma única vez para
 * a tela, a prévia e a captura. A hierarquia segue o perfil próprio em seções
 * empilhadas: emblema com o elo, nome/tag, três quadros de insígnia e a faixa
 * de números. Nada de texto ao lado de insígnia ou elo — cada dado tem a sua
 * linha, no tamanho do próprio perfil.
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
  // `—` é ausência de dado, não um elo. Com o rótulo presente (inclusive o
  // provisório "EM COLOCAÇÃO"), o card mostra nome e subdivisão.
  const showElo = !!eloSource && eloDisplay.eloLabel !== '—' && eloDisplay.eloLabel !== '-';
  // Provisório/desconhecido não tem `elo` canônico, mas tem arte própria
  // (`em-colocacao`); sem isso o card cai no escudo genérico.
  const eloArtKey = eloDisplay.elo ?? eloKeyForTier(data.qualifier) ?? eloKeyForTier(data.tier);
  const eloDisplayLabel = eloDisplay.eloLabel;
  const divisionLine = eloDisplay.subdivision ? `DIVISÃO ${eloDisplay.subdivision}` : '';
  const badges = (data.badges ?? []).filter(Boolean).slice(0, 3);
  const badgeSlots: (string | null)[] = Array.from(
    { length: 3 },
    (_, index) => badges[index] ?? null,
  );
  // Os números vêm só do que o card já recebe; ausência não vira zero.
  const statCells: StatCell[] = [];
  if (data.winstreak != null) {
    statCells.push({ value: String(data.winstreak), label: 'Vitórias seguidas', accent: true });
  }
  if (data.record != null) {
    statCells.push({ value: String(data.record), label: 'Partidas' });
  }
  if (data.level != null) {
    statCells.push({ value: String(data.level), label: 'Nível' });
  }
  if (data.clanPosition != null) {
    statCells.push({ value: `#${data.clanPosition}`, label: 'No clã' });
  }
  const emblem =
    data.qualifier || data.tier ? (
      data.avatarUrl ? (
        <TierEmblem
          tier={data.qualifier ?? data.tier}
          size={FRAME_SIZE}
          identity={data.visual}
          palette={palette}
          avatarUrl={data.avatarUrl}
          catalog={data.catalog}
        />
      ) : (
        <View
          style={{
            width: EMBLEM_FRAME,
            height: FRAME_SIZE,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <IdentityBadge
            size={EMBLEM_FRAME}
            identity={data.visual}
            palette={palette}
            catalog={data.catalog}
            emblemTier={data.qualifier ?? data.tier}
            showBadge={false}
          />
        </View>
      )
    ) : (
      <IdentityBadge
        size={FRAME_SIZE}
        identity={data.visual}
        palette={palette}
        emblemTier={data.qualifier}
      />
    );
  const emblemBlock = (
    <View
      style={{
        width: EMBLEM_FRAME,
        height: FRAME_SIZE + (showElo ? ELO_CREST_INSET : 0),
        alignItems: 'center',
      }}
    >
      <View
        style={{
          position: 'absolute',
          top: 0,
          width: EMBLEM_FRAME,
          height: FRAME_SIZE,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {emblem}
      </View>
      {showElo ? (
        // O elo é um brasão no pé do emblema, não um texto ao lado: a arte e o
        // rótulo descem em linhas próprias, ambos legíveis.
        <View style={{ position: 'absolute', bottom: 0 }}>
          {eloArtKey ? (
            <Image
              source={ELO_ART[eloArtKey]}
              style={{ width: ELO_CREST, height: ELO_CREST }}
              resizeMode="contain"
              accessibilityIgnoresInvertColors
            />
          ) : (
            <Icon name="shield" size={Math.round(ELO_CREST * 0.8)} color={artMuted} />
          )}
        </View>
      ) : null}
    </View>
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
          {/* Gradiente preto atual: arte visível no topo e contraste crescente
              já a partir do emblema, onde agora ficam elo, nome e insígnias. */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: '72%',
              backgroundColor: palette.bg,
              opacity: dark ? 0.1 : 0.08,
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
              opacity: dark ? 0.22 : 0.18,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: '38%',
              backgroundColor: palette.bg,
              opacity: dark ? 0.38 : 0.32,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: '20%',
              backgroundColor: palette.bg,
              opacity: dark ? 0.62 : 0.52,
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
          justifyContent: 'space-between',
          transform: [{ scale }],
        }}
      >
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Text
            style={[
              artShadow,
              {
                fontSize: 22,
                lineHeight: 22,
                fontWeight: '900',
                letterSpacing: 0.4,
                color: artText,
                includeFontPadding: false,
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
                fontSize: META_SIZE,
                lineHeight: META_SIZE + 3,
                fontWeight: '800',
                letterSpacing: 1,
                textTransform: 'uppercase',
                color: artMuted,
                includeFontPadding: false,
              },
            ]}
          >
            {data.seasonLabel ?? ''}
          </Text>
        </View>

        <View
          style={{
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            gap: SECTION_GAP,
          }}
        >
          <View style={{ alignItems: 'center', alignSelf: 'stretch' }}>
            {onPressAvatar && !imageMode ? (
              <Pressable
                onPress={onPressAvatar}
                accessibilityRole="button"
                accessibilityLabel={avatarLabel}
                hitSlop={8}
                style={({ pressed }) => ({ opacity: pressed ? 0.82 : 1 })}
              >
                {emblemBlock}
              </Pressable>
            ) : (
              emblemBlock
            )}
            {showElo ? (
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.5}
                style={[
                  artShadow,
                  {
                    marginTop: ELO_SPACE,
                    fontFamily: displayFamily,
                    fontSize: ELO_TITLE,
                    lineHeight: Math.round(ELO_TITLE * 1.06),
                    letterSpacing: 0.2,
                    textAlign: 'center',
                    textTransform: 'uppercase',
                    color: artText,
                    includeFontPadding: false,
                    alignSelf: 'stretch',
                  },
                ]}
              >
                {eloDisplayLabel}
              </Text>
            ) : null}
            {showElo && divisionLine ? (
              <Text
                numberOfLines={1}
                style={[
                  artShadow,
                  {
                    marginTop: 2,
                    fontSize: ELO_SUB,
                    lineHeight: ELO_SUB + 3,
                    fontWeight: '800',
                    letterSpacing: 0.9,
                    textAlign: 'center',
                    textTransform: 'uppercase',
                    color: artMuted,
                    includeFontPadding: false,
                    alignSelf: 'stretch',
                  },
                ]}
              >
                {divisionLine}
              </Text>
            ) : null}
          </View>

          <View style={{ alignItems: 'center', alignSelf: 'stretch' }}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.5}
              maxFontSizeMultiplier={1.05}
              style={[
                artShadow,
                {
                  fontFamily: displayFamily,
                  fontSize: NAME_SIZE,
                  lineHeight: Math.round(NAME_SIZE * 0.94),
                  letterSpacing: -0.3,
                  textAlign: 'center',
                  textTransform: 'uppercase',
                  color: artText,
                  includeFontPadding: false,
                  alignSelf: 'stretch',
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
                    fontSize: META_SIZE,
                    lineHeight: META_SIZE + 3,
                    fontWeight: '800',
                    letterSpacing: 0.9,
                    textAlign: 'center',
                    textTransform: 'uppercase',
                    color: artMuted,
                    includeFontPadding: false,
                    alignSelf: 'stretch',
                  },
                ]}
              >
                {metaParts.join(' · ')}
              </Text>
            ) : null}
          </View>

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-start',
              justifyContent: 'space-around',
              alignSelf: 'stretch',
            }}
          >
            {badgeSlots.map((badge, index) => (
              <View
                key={`${badge ?? 'empty'}-${index}`}
                style={{ flex: 1, alignItems: 'center', minWidth: 0 }}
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
                  // Silhueta da própria família de insígnias, sem nome nem
                  // conquista: só marca o espaço vago.
                  <Image
                    source={INSIGNIA_ART.fundador}
                    style={{
                      width: BADGE_ICON,
                      height: BADGE_ICON,
                      opacity: 0.16,
                      tintColor: artMuted,
                    }}
                    resizeMode="contain"
                    accessibilityIgnoresInvertColors
                  />
                )}
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.55}
                  style={[
                    artShadow,
                    {
                      marginTop: 4,
                      fontSize: BADGE_LABEL,
                      lineHeight: BADGE_LABEL + 2,
                      fontWeight: '900',
                      letterSpacing: 0.4,
                      textAlign: 'center',
                      textTransform: 'uppercase',
                      color: badge ? artText : artMuted,
                      includeFontPadding: false,
                      alignSelf: 'stretch',
                    },
                  ]}
                >
                  {badge ?? 'VAGA'}
                </Text>
              </View>
            ))}
          </View>

          {statCells.length ? (
            <View
              style={{
                alignSelf: 'stretch',
                flexDirection: 'row',
                alignItems: 'flex-start',
                borderTopWidth: 1,
                borderTopColor: artDivider,
                paddingTop: 9,
              }}
            >
              {statCells.map((cell, index) => (
                <View
                  key={cell.label}
                  style={{
                    flex: 1,
                    alignItems: 'center',
                    minWidth: 0,
                    borderLeftWidth: index === 0 ? 0 : 1,
                    borderLeftColor: artDivider,
                    paddingHorizontal: 4,
                  }}
                  accessible
                  accessibilityLabel={`${cell.label}: ${cell.value}`}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={[
                      artShadow,
                      {
                        fontFamily: displayFamily,
                        fontSize: STAT_VALUE,
                        lineHeight: STAT_VALUE + 1,
                        color: cell.accent ? palette.lime : artText,
                        fontVariant: ['tabular-nums'],
                        includeFontPadding: false,
                        alignSelf: 'stretch',
                      },
                    ]}
                  >
                    {cell.value}
                  </Text>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.6}
                    style={[
                      artShadow,
                      {
                        marginTop: 1,
                        fontSize: STAT_LABEL,
                        lineHeight: STAT_LABEL + 3,
                        fontWeight: '800',
                        letterSpacing: 0.5,
                        textAlign: 'center',
                        textTransform: 'uppercase',
                        color: artMuted,
                        includeFontPadding: false,
                        alignSelf: 'stretch',
                      },
                    ]}
                  >
                    {cell.label}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </View>
    </Card>
  );
}
