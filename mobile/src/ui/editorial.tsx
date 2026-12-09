import { useId, type PropsWithChildren, type ReactNode } from 'react';
import {
  Image,
  View,
  type DimensionValue,
  type ImageSourcePropType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { useTheme } from '../state/context';
import { Text } from './text';
import { authPhoto, displayFamily } from './theme';

export type EditorialArtKey =
  'home' | 'queue' | 'matches' | 'pass' | 'social' | 'socialAlt' | 'ranking' | 'wallet';

/**
 * Artes editoriais do protótipo. Cada tema tem o próprio recorte para o fundo
 * chapado combinar com a superfície (branco no claro, carvão no escuro).
 */
const ART: Record<'light' | 'dark', Record<EditorialArtKey, ImageSourcePropType>> = {
  light: {
    home: require('../../assets/editorial/light/home.png'),
    queue: require('../../assets/editorial/light/queue.png'),
    matches: require('../../assets/editorial/light/matches.webp'),
    pass: require('../../assets/editorial/light/pass.png'),
    social: require('../../assets/editorial/light/social.webp'),
    socialAlt: require('../../assets/editorial/light/social-alt.png'),
    ranking: require('../../assets/editorial/light/ranking.png'),
    wallet: require('../../assets/editorial/light/wallet.webp'),
  },
  dark: {
    home: require('../../assets/editorial/dark/home.png'),
    queue: require('../../assets/editorial/dark/queue.png'),
    matches: require('../../assets/editorial/dark/matches.png'),
    pass: require('../../assets/editorial/dark/pass.png'),
    social: require('../../assets/editorial/dark/social.png'),
    socialAlt: require('../../assets/editorial/dark/social-alt.png'),
    ranking: require('../../assets/editorial/dark/ranking.png'),
    wallet: require('../../assets/editorial/dark/wallet.png'),
  },
};

export function useEditorialArt(key: EditorialArtKey): ImageSourcePropType {
  const { dark } = useTheme();
  return ART[dark ? 'dark' : 'light'][key];
}

/**
 * Scrim inferior com gradiente real (SVG), usado sobre foto full-bleed para
 * fundir a imagem ao conteúdo sem recorte seco — como no protótipo.
 */
export function BottomScrim({
  height = 340,
  color = authPhoto.scrim,
}: {
  height?: number;
  color?: string;
}) {
  const gradientId = `editorial-scrim-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <Svg
      pointerEvents="none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height }}
      width="100%"
      height={height}
      preserveAspectRatio="none"
    >
      <Defs>
        <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity="0" />
          <Stop offset="0.2" stopColor={color} stopOpacity="0.65" />
          <Stop offset="0.5" stopColor={color} stopOpacity="0.92" />
          <Stop offset="1" stopColor={color} stopOpacity="1" />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
    </Svg>
  );
}

/** Scrim lateral: funde a borda esquerda da arte com a página. */
export function LeftScrim({
  width = 90,
  color = authPhoto.scrim,
}: {
  width?: number;
  color?: string;
}) {
  const gradientId = `editorial-left-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <Svg
      pointerEvents="none"
      style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width }}
      width={width}
      height="100%"
      preserveAspectRatio="none"
    >
      <Defs>
        <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={color} stopOpacity="1" />
          <Stop offset="1" stopColor={color} stopOpacity="0" />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
    </Svg>
  );
}

/** Traço curto + rótulo em caixa alta, como no protótipo. */
export function Kicker({
  children,
  tone = 'muted',
  style,
}: PropsWithChildren<{ tone?: 'muted' | 'brand' | 'ink'; style?: StyleProp<ViewStyle> }>) {
  const { palette } = useTheme();
  const color = tone === 'brand' ? palette.limeDeep : tone === 'ink' ? palette.ink : palette.muted;
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8 }, style]}>
      <View style={{ width: 16, height: 2, borderRadius: 1, backgroundColor: palette.lime }} />
      <Text
        numberOfLines={2}
        maxFontSizeMultiplier={1.2}
        style={{
          flexShrink: 1,
          fontSize: 11,
          lineHeight: 15,
          fontWeight: '800',
          letterSpacing: 1.5,
          textTransform: 'uppercase',
          color,
        }}
      >
        {children}
      </Text>
    </View>
  );
}

/** Cabeçalho de fluxo sem foto: kicker + título Anton + apoio curto. */
export function AuthHead({
  step,
  title,
  subtitle,
  titleSize = 42,
}: {
  step?: string;
  title: string;
  subtitle?: string;
  titleSize?: number;
}) {
  const { palette } = useTheme();
  return (
    <View style={{ paddingTop: 2, gap: 6 }}>
      {step ? <Kicker>{step}</Kicker> : null}
      <Text
        accessibilityRole="header"
        numberOfLines={3}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        maxFontSizeMultiplier={1.1}
        style={{
          fontFamily: displayFamily,
          fontSize: titleSize,
          lineHeight: titleSize * 0.9,
          letterSpacing: -0.8,
          textTransform: 'uppercase',
          color: palette.ink,
          includeFontPadding: false,
        }}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text
          maxFontSizeMultiplier={1.3}
          style={{ fontSize: 13.5, lineHeight: 19, color: palette.muted }}
        >
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}

/** Título de seção (18/800, caixa de frase) com ação opcional à direita. */
export function SectionTitle({
  children,
  right,
  style,
}: PropsWithChildren<{ right?: ReactNode; style?: StyleProp<ViewStyle> }>) {
  const { palette } = useTheme();
  return (
    <View
      style={[
        { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
        style,
      ]}
    >
      <Text
        accessibilityRole="header"
        numberOfLines={2}
        maxFontSizeMultiplier={1.2}
        style={{
          flexShrink: 1,
          fontSize: 18,
          lineHeight: 22,
          fontWeight: '800',
          color: palette.ink,
        }}
      >
        {children}
      </Text>
      {right}
    </View>
  );
}

export function Muted({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const { palette } = useTheme();
  return (
    <Text
      maxFontSizeMultiplier={1.3}
      style={[{ fontSize: 13, lineHeight: 18, color: palette.muted }, style]}
    >
      {children}
    </Text>
  );
}

/**
 * Herói editorial: bloco de texto à esquerda e arte recortada ancorada à
 * direita. O texto nunca é coberto pela arte porque a imagem fica abaixo do
 * bloco na ordem de pintura (zIndex) e limitada à direita.
 */
export function ScreenHero({
  title,
  kicker,
  kickerTone = 'brand',
  subtitle,
  actions,
  art,
  artWidth = 220,
  artHeight = 220,
  artRight = -16,
  titleSize = 54,
  titleColor = 'brand',
  titleWidth = '64%',
  minHeight = 215,
  titleLines,
  artOnTop = false,
  artBottom = 0,
  artFadeHeight = 0,
  artFadeLeftWidth = 0,
}: {
  title: string;
  kicker?: ReactNode;
  kickerTone?: 'muted' | 'brand' | 'ink';
  subtitle?: ReactNode;
  actions?: ReactNode;
  art?: EditorialArtKey;
  artWidth?: number;
  artHeight?: number;
  artRight?: number;
  titleSize?: number;
  titleColor?: 'brand' | 'ink';
  titleWidth?: DimensionValue;
  minHeight?: number;
  titleLines?: number;
  /** Arte por cima do texto (referência da fila). */
  artOnTop?: boolean;
  /** Desloca a arte para cima, invadindo o bloco de título. */
  artBottom?: number;
  /** Degradê de base sobre a arte, na cor da página. */
  artFadeHeight?: number;
  /** Degradê lateral esquerdo sobre a arte. */
  artFadeLeftWidth?: number;
}) {
  const { palette, dark } = useTheme();
  const source = art ? ART[dark ? 'dark' : 'light'][art] : null;
  return (
    <View>
      {kicker ? (
        <Kicker tone={kickerTone} style={{ marginBottom: 6 }}>
          {kicker}
        </Kicker>
      ) : null}
      <View style={{ minHeight, justifyContent: 'center' }}>
        {source ? (
          artFadeHeight > 0 || artFadeLeftWidth > 0 ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                right: artRight,
                bottom: artBottom,
                width: artWidth,
                height: artHeight,
                zIndex: artOnTop ? 3 : 0,
                overflow: 'hidden',
              }}
            >
              <Image
                source={source}
                resizeMode="contain"
                accessibilityIgnoresInvertColors
                style={{ width: artWidth, height: artHeight }}
              />
              {artFadeHeight > 0 ? <BottomScrim height={artFadeHeight} color={palette.bg} /> : null}
              {artFadeLeftWidth > 0 ? (
                <LeftScrim width={artFadeLeftWidth} color={palette.bg} />
              ) : null}
            </View>
          ) : (
            <Image
              source={source}
              resizeMode="contain"
              accessibilityIgnoresInvertColors
              style={{
                position: 'absolute',
                right: artRight,
                bottom: artBottom,
                width: artWidth,
                height: artHeight,
                zIndex: artOnTop ? 3 : 0,
              }}
            />
          )
        ) : null}
        <View style={{ width: titleWidth, zIndex: 2, gap: 8 }}>
          <Text
            numberOfLines={titleLines}
            adjustsFontSizeToFit={!!titleLines}
            minimumFontScale={0.6}
            maxFontSizeMultiplier={1.1}
            style={{
              fontFamily: displayFamily,
              fontSize: titleSize,
              lineHeight: titleSize * 0.88,
              letterSpacing: -0.8,
              textTransform: 'uppercase',
              color: titleColor === 'brand' ? palette.limeDeep : palette.ink,
              includeFontPadding: false,
            }}
          >
            {title}
          </Text>
          {subtitle ? (
            <Text
              maxFontSizeMultiplier={1.3}
              style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}
            >
              {subtitle}
            </Text>
          ) : null}
          {actions}
        </View>
      </View>
    </View>
  );
}
