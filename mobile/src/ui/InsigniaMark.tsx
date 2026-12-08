import { Image } from 'react-native';
import type { ReactNode } from 'react';

import { insigniaKeyForArtRef, insigniaKeyForBadge, INSIGNIA_ART } from './tierArt';

/**
 * Arte da insígnia a partir do `art_ref` do servidor (ou do código/nome,
 * quando a tela só tem o badge antigo). Quando nenhuma arte local corresponde,
 * devolve o fallback sem inventar imagem. Bloqueadas usam a mesma arte em
 * opacidade baixa.
 */
export function InsigniaMark({
  code,
  name,
  artRef,
  size = 24,
  locked = false,
  fallback = null,
}: {
  code?: string | null;
  name?: string | null;
  artRef?: string | null;
  size?: number;
  locked?: boolean;
  fallback?: ReactNode;
}) {
  const key = insigniaKeyForArtRef(artRef) ?? insigniaKeyForBadge(code ?? name);
  if (!key) {
    return fallback;
  }
  return (
    <Image
      source={INSIGNIA_ART[key]}
      style={{ width: size, height: size, opacity: locked ? 0.3 : 1 }}
      resizeMode="contain"
      accessibilityIgnoresInvertColors
    />
  );
}
