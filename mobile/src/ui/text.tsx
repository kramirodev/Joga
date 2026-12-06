import { StyleSheet, Text as NativeText, type TextProps, type TextStyle } from 'react-native';

import { useTheme } from '../state/context';
import { bodyFamilyFor } from './theme';

/**
 * Texto do app com a escala de acessibilidade aplicada.
 *
 * Todo texto com `fontSize` explícito é multiplicado pela preferência
 * A/AA/AAA. Estilos sem tamanho explícito continuam herdando do pai.
 *
 * A família editorial (Plus Jakarta Sans) entra quando o texto define tamanho
 * ou peso. Texto aninhado que só troca cor continua herdando a família do pai.
 */
export function Text({ style, ...props }: TextProps) {
  const { fontScale } = useTheme();
  const flat = StyleSheet.flatten(style) as TextStyle | undefined;
  const needsFamily =
    !!flat &&
    flat.fontFamily === undefined &&
    (flat.fontSize !== undefined || flat.fontWeight !== undefined);
  const family = needsFamily ? bodyFamilyFor(flat?.fontWeight) : undefined;
  const scaledStyle: TextStyle | undefined =
    fontScale === 1 || !flat || typeof flat.fontSize !== 'number'
      ? undefined
      : {
          fontSize: Math.round(flat.fontSize * fontScale * 10) / 10,
          ...(typeof flat.lineHeight === 'number'
            ? { lineHeight: Math.round(flat.lineHeight * fontScale * 10) / 10 }
            : null),
        };
  const merged =
    family || scaledStyle
      ? StyleSheet.flatten([style, family ? { fontFamily: family } : null, scaledStyle])
      : style;
  return <NativeText {...props} style={merged} />;
}
