import { useEffect } from 'react';
import { Image, type ImageSourcePropType } from 'react-native';

import type { ThemeArtKey } from './themes';

/**
 * Arte do tema rasterizada (WebP 1080×810, ~9–26 KB). O SVG com
 * gradientes/máscaras não renderizava de forma confiável no Android dentro do
 * `SvgXml`; o WebP usa o pipeline de imagem normal e cobre o cartão com
 * `resizeMode="cover"`. Android (Fresco) e iOS 14+ (ImageIO) decodificam WebP.
 */
const THEME_IMAGES: Record<ThemeArtKey, ImageSourcePropType> = {
  'noite-quadra': require('../../assets/themes/noite-quadra.webp'),
  'golden-hour': require('../../assets/themes/golden-hour.webp'),
  'dia-de-jogo': require('../../assets/themes/dia-de-jogo.webp'),
  'ceu-vermelho': require('../../assets/themes/ceu-vermelho.webp'),
  'ceu-claro': require('../../assets/themes/ceu-claro.webp'),
};

/** Artes já aquecidas nesta sessão; evita repetir o prefetch a cada render. */
const prefetchedArts = new Set<ThemeArtKey>();

/**
 * Aquece a arte do card quando o tema é conhecido, sem bloquear a UI. A URI é
 * a do asset local resolvida pelo Metro: nenhuma URL de API ou token passa por
 * aqui. Falha é silenciosa (o asset continua carregando no render normal) e a
 * arte é tentada uma única vez por sessão.
 */
export function prefetchThemeArt(art: ThemeArtKey): void {
  if (prefetchedArts.has(art)) {
    return;
  }
  prefetchedArts.add(art);
  try {
    const uri = Image.resolveAssetSource(THEME_IMAGES[art])?.uri;
    if (!uri) {
      return;
    }
    void Image.prefetch(uri).catch(() => {});
  } catch {
    // Prefetch é best-effort; a imagem carrega no render normal.
  }
}

/** Dispara o prefetch quando a arte do tema/card muda. */
export function useThemeArtPrefetch(art: ThemeArtKey | null | undefined): void {
  useEffect(() => {
    if (art) {
      prefetchThemeArt(art);
    }
  }, [art]);
}

export function ThemeArt({ art }: { art: ThemeArtKey }) {
  return (
    <Image
      source={THEME_IMAGES[art]}
      resizeMode="cover"
      accessible={false}
      style={{ width: '100%', height: '100%' }}
    />
  );
}
