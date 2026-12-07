import { Image } from 'react-native';
import type { ReactNode } from 'react';

import { insigniaKeyForBadge, INSIGNIA_ART } from './tierArt';

/**
 * Insígnia nova quando o código/nome existe no manifest; `null` mantém o
 * fallback atual (ícone/pílula) sem inventar arte.
 */
export function InsigniaMark({
  code,
  name,
  size = 24,
  fallback = null,
}: {
  code?: string | null;
  name?: string | null;
  size?: number;
  fallback?: ReactNode;
}) {
  const key = insigniaKeyForBadge(code ?? name);
  if (!key) {
    return fallback;
  }
  return (
    <Image
      source={INSIGNIA_ART[key]}
      style={{ width: size, height: size }}
      resizeMode="contain"
      accessibilityIgnoresInvertColors
    />
  );
}
