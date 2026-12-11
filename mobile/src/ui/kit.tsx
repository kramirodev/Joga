import type { PropsWithChildren, ReactElement, ReactNode, Ref } from 'react';
import {
  Children,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputInstance,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
  type RefreshControlProps,
  type ScrollViewInstance,
} from 'react-native';
import Svg, {
  Circle as SvgCircle,
  Path as SvgPath,
  Polyline as SvgPolyline,
  Rect as SvgRect,
  Text as SvgText,
} from 'react-native-svg';

import type { VisualIdentity } from '../api/types';
import { useNav, useTheme } from '../state/context';
import { Appear } from './Appear';
import { BottomSheetFrame as SheetFrame, useSheetClose } from './BottomSheetFrame';
import { PlayerAvatar } from './PlayerAvatar';
import { Icon, type IconName } from './icons';
import {
  duration,
  dwell,
  easing,
  loops,
  motionDuration,
  reduced,
  scale,
  useAnimatedRatio,
  useReducedMotion,
  useSelectionScale,
} from './motion';
import { Text } from './text';
import {
  bodyFamilyFor,
  courtArt,
  displayFamily,
  shadowColor,
  space,
  type,
  type TextVariant,
  visualTones,
} from './theme';
import { BottomScrim } from './editorial';

type ColorToken = 'ink' | 'soft' | 'onInk' | 'softOnInk' | 'lime' | 'limeDeep' | 'white' | 'red';

export function Txt({
  children,
  variant = 'sub',
  color,
  weight,
  align,
  numberOfLines,
  adjustsFontSizeToFit,
  minimumFontScale,
  style,
}: PropsWithChildren<{
  variant?: TextVariant;
  color?: ColorToken;
  weight?: TextStyle['fontWeight'];
  align?: TextStyle['textAlign'];
  numberOfLines?: number;
  adjustsFontSizeToFit?: boolean;
  minimumFontScale?: number;
  style?: StyleProp<TextStyle>;
}>) {
  const { palette } = useTheme();
  const tokens: Record<ColorToken, string> = {
    ink: palette.ink,
    soft: palette.muted,
    onInk: palette.onInk,
    softOnInk: palette.softOnInk,
    lime: palette.lime,
    limeDeep: palette.limeDeep,
    white: visualTones.paper,
    red: palette.red,
  };
  const softByDefault: TextVariant[] = ['lead', 'sub', 'tiny', 'topbarSub'];
  const spec = type[variant];
  const flat = StyleSheet.flatten(style) as TextStyle | undefined;
  const size = flat?.fontSize ?? spec.fontSize;
  const line = flat?.lineHeight ?? (flat?.fontSize ? Math.round(size * 1.02) : spec.lineHeight);
  const effectiveWeight = weight ?? spec.fontWeight;
  const family = spec.family === 'display' ? displayFamily : bodyFamilyFor(effectiveWeight);
  return (
    <Text
      numberOfLines={numberOfLines}
      adjustsFontSizeToFit={adjustsFontSizeToFit}
      minimumFontScale={minimumFontScale}
      maxFontSizeMultiplier={1.3}
      style={[
        {
          fontSize: size,
          lineHeight: line,
          letterSpacing: spec.letterSpacing,
          fontWeight: effectiveWeight,
          fontFamily: family,
          textTransform: spec.uppercase ? 'uppercase' : 'none',
          color: tokens[color ?? (softByDefault.includes(variant) ? 'soft' : 'ink')],
          includeFontPadding: false,
        },
        variant === 'num' ? { fontVariant: ['tabular-nums'] } : null,
        align ? { textAlign: align } : null,
        style,
      ]}
    >
      {children}
    </Text>
  );
}

export function B({ children }: PropsWithChildren) {
  const { palette } = useTheme();
  return <Text style={{ fontWeight: '800', color: palette.ink }}>{children}</Text>;
}

export function Row({
  children,
  between,
  wrap,
  top,
  gap,
  style,
}: PropsWithChildren<{
  between?: boolean;
  wrap?: boolean;
  top?: boolean;
  gap?: number;
  style?: StyleProp<ViewStyle>;
}>) {
  return (
    <View
      style={[
        { flexDirection: 'row', alignItems: 'center', gap: 10 },
        between ? { justifyContent: 'space-between' } : null,
        wrap ? { flexWrap: 'wrap' } : null,
        top ? { alignItems: 'flex-start' } : null,
        gap !== undefined ? { gap } : null,
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Col({
  children,
  gap,
  style,
}: PropsWithChildren<{ gap?: number; style?: StyleProp<ViewStyle> }>) {
  return <View style={[{ flexDirection: 'column', gap: gap ?? 10 }, style]}>{children}</View>;
}

type CardTone = 'surface' | 'flat' | 'ink' | 'lime' | 'blue' | 'green' | 'orange' | 'red';

export function Card({
  children,
  tone = 'surface',
  padding = space.card,
  onPress,
  style,
  accessibilityLabel,
}: PropsWithChildren<{
  tone?: CardTone;
  padding?: number;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}>) {
  const { palette, dark } = useTheme();
  const toneStyle: Record<CardTone, ViewStyle> = {
    surface: { backgroundColor: palette.surface2, borderColor: 'transparent' },
    flat: {
      backgroundColor: palette.surface2,
      borderColor: 'transparent',
    },
    ink: { backgroundColor: dark ? palette.surface2 : palette.ink, borderColor: 'transparent' },
    lime: { backgroundColor: palette.limeSoft, borderColor: 'transparent' },
    blue: { backgroundColor: palette.blueSoft, borderColor: 'transparent' },
    green: { backgroundColor: palette.greenSoft, borderColor: 'transparent' },
    orange: { backgroundColor: palette.orangeSoft, borderColor: 'transparent' },
    red: { backgroundColor: palette.redSoft, borderColor: 'transparent' },
  };
  const cardStyle = [
    {
      borderRadius: space.radius,
      borderWidth: 1,
      padding,
    },
    toneStyle[tone],
    style,
  ];

  return (
    <CardToneContext.Provider value={tone}>
      {onPress ? (
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          style={({ pressed }) => [
            cardStyle,
            pressed ? { opacity: 0.9, transform: [{ scale: scale.card }] } : null,
          ]}
        >
          {children}
        </Pressable>
      ) : (
        <View style={cardStyle}>{children}</View>
      )}
    </CardToneContext.Provider>
  );
}

type BadgeTone = 'default' | 'lime' | 'blue' | 'green' | 'orange' | 'red' | 'ink';

export function Badge({ children, tone = 'default' }: PropsWithChildren<{ tone?: BadgeTone }>) {
  const { palette, dark } = useTheme();
  let bg = palette.surface2;
  let color = palette.muted;
  if (tone === 'lime') {
    bg = palette.limeSoft;
    color = dark ? palette.brandStrong : palette.lime;
  } else if (tone === 'ink') {
    bg = dark ? palette.surface3 : palette.ink;
    color = dark ? palette.ink : palette.onInk;
  } else if (tone !== 'default') {
    bg = palette.surface2;
    color = dark
      ? tone === 'blue'
        ? palette.info
        : tone === 'green'
          ? palette.success
          : tone === 'orange'
            ? palette.warning
            : palette.danger
      : palette.ink;
  }
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        backgroundColor: bg,
        borderRadius: 999,
        paddingHorizontal: 9,
        paddingVertical: 4,
      }}
    >
      <Text
        style={{
          fontSize: 10,
          lineHeight: 12,
          fontWeight: '800',
          letterSpacing: 0.5,
          textTransform: 'uppercase',
          color,
        }}
      >
        {children}
      </Text>
    </View>
  );
}

export function CardHeader({
  title,
  badge,
  variant = 'h3',
  icon,
}: {
  title: string;
  badge?: ReactNode;
  variant?: 'h3' | 'label' | 'tiny';
  icon?: ReactNode;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 8,
      }}
    >
      <View
        style={{
          flexGrow: 1,
          flexShrink: 1,
          flexBasis: '55%',
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
        }}
      >
        {icon}
        <Txt
          variant={variant}
          numberOfLines={2}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={{ flexShrink: 1, minWidth: 0 }}
        >
          {title}
        </Txt>
      </View>
      {badge ? <View style={{ flexShrink: 0, marginLeft: 'auto' }}>{badge}</View> : null}
    </View>
  );
}

export function SystemNotice({ children }: PropsWithChildren) {
  const { palette } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 8,
        borderWidth: 1.5,
        borderColor: palette.lineSubtle,
        borderRadius: 14,
        backgroundColor: palette.surface2,
        paddingHorizontal: 13,
        paddingVertical: 12,
      }}
    >
      <Badge>SISTEMA</Badge>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, lineHeight: 19, color: palette.inkSoft }}>{children}</Text>
      </View>
    </View>
  );
}

export function Pill({ children, icon }: PropsWithChildren<{ icon?: IconName }>) {
  const { palette } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderWidth: 1.5,
        borderColor: palette.lineSubtle,
        backgroundColor: palette.surface,
        borderRadius: 999,
        paddingHorizontal: 11,
        paddingVertical: 7,
      }}
    >
      {icon ? <Icon name={icon} size={16} color={palette.ink} /> : null}
      <Text style={{ fontSize: 12.5, lineHeight: 13, fontWeight: '700', color: palette.ink }}>
        {children}
      </Text>
    </View>
  );
}

export function Progress({
  value,
  tone,
  height = 8,
  trackColor,
}: {
  value: number;
  tone?: 'ink' | 'lime' | 'orange' | 'blue' | 'green' | 'red';
  /** Altura da barra; o padrão continua 8 dp. */
  height?: number;
  /** Trilho; sem ele, usa o tom padrão do tema. */
  trackColor?: string;
}) {
  const { palette } = useTheme();
  const clamped = Math.max(0, Math.min(100, value));
  // `scaleX` a partir da esquerda: nenhum frame de layout é pago e o valor não
  // salta quando o dado chega. No mount e em reduced motion, assume direto.
  const ratio = useAnimatedRatio(clamped / 100);
  // O tom pedido pela tela é respeitado; sem tom, a barra continua de marca.
  const fill =
    tone === 'ink'
      ? palette.ink
      : tone === 'orange'
        ? palette.orange
        : tone === 'blue'
          ? palette.blue
          : tone === 'green'
            ? palette.green
            : tone === 'red'
              ? palette.red
              : palette.lime;
  return (
    <View
      style={{
        height,
        borderRadius: 999,
        backgroundColor: trackColor ?? palette.progressTrack,
        overflow: 'hidden',
      }}
    >
      <Animated.View
        style={{
          height: '100%',
          width: '100%',
          backgroundColor: fill,
          borderRadius: 999,
          transformOrigin: 'left center',
          transform: [{ scaleX: ratio }],
        }}
      />
    </View>
  );
}

export function Meter({ value, total = 5 }: { value: number; total?: number }) {
  const { palette } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      {Array.from({ length: total }, (_, index) => (
        <View
          key={index}
          style={{
            flex: 1,
            height: 9,
            borderRadius: 2,
            borderWidth: 1,
            backgroundColor: index < value ? palette.lime : palette.progressTrack,
            borderColor: index < value ? palette.lime : palette.line,
          }}
        />
      ))}
    </View>
  );
}

type ActionProps = {
  go?: string;
  back?: boolean;
  modal?: string;
  toast?: string;
  disabled?: boolean;
};

function useAction() {
  const nav = useNav();
  return (action: ActionProps, onPress?: () => void) => {
    if (action.disabled) {
      return;
    }
    if (action.go) {
      nav.go(action.go);
      return;
    }
    if (action.back) {
      nav.back();
      return;
    }
    if (action.modal) {
      nav.openModal(action.modal);
      return;
    }
    if (action.toast) {
      nav.toast(action.toast);
      return;
    }
    onPress?.();
  };
}

const BtnRowContext = createContext(false);
const CardToneContext = createContext<CardTone>('surface');

export function Btn({
  children,
  tone = 'default',
  icon,
  small,
  block,
  onPress,
  busy,
  ...action
}: PropsWithChildren<
  ActionProps & {
    tone?: 'default' | 'primary' | 'ghost' | 'soft' | 'danger';
    icon?: IconName;
    small?: boolean;
    block?: boolean;
    onPress?: () => void;
    /** Operação em andamento: trava o duplo toque e mostra progresso real. */
    busy?: boolean;
  }
>) {
  const { palette, dark, largeTargets } = useTheme();
  const run = useAction();
  const inRow = useContext(BtnRowContext);
  const disabled = !!action.disabled || !!busy;
  const textColor = disabled
    ? palette.muted
    : tone === 'primary' || tone === 'danger'
      ? palette.brandInk
      : tone === 'ghost' || tone === 'soft'
        ? palette.ink
        : dark
          ? palette.bg
          : palette.onInk;
  let backgroundColor = palette.ink;
  if (tone === 'primary') {
    backgroundColor = palette.lime;
  } else if (tone === 'ghost' || tone === 'soft') {
    backgroundColor = palette.surface2;
  } else if (tone === 'danger') {
    backgroundColor = palette.lime;
  }
  // Desabilitado vira uma placa neutra legível (texto `muted` sobre
  // `surface3`): opacidade baixa apagava o texto e parecia defeito.
  const disabledNeutral = disabled;
  return (
    <Pressable
      disabled={disabled}
      onPress={() => run(action, onPress)}
      accessibilityRole="button"
      accessibilityState={{ disabled, busy: !!busy }}
      style={({ pressed }) => ({
        width: inRow ? undefined : block ? '100%' : small ? undefined : '100%',
        flex: inRow ? 1 : undefined,
        minHeight: largeTargets ? (small ? 50 : 56) : small ? 40 : 50,
        borderRadius: 999,
        borderWidth: 0,
        borderColor: 'transparent',
        backgroundColor: disabledNeutral ? palette.surface3 : backgroundColor,
        opacity: disabled ? 1 : pressed ? 0.9 : 1,
        transform: pressed && !disabled ? [{ scale: scale.button }] : [],
        paddingHorizontal: small ? 16 : 20,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
      })}
    >
      {busy ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : icon ? (
        <Icon name={icon} size={17} color={textColor} />
      ) : null}
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
        maxFontSizeMultiplier={1.2}
        style={{
          flexShrink: 1,
          fontSize: small ? 13 : 14.5,
          lineHeight: small ? 17 : 19,
          fontWeight: '700',
          letterSpacing: 0,
          color: textColor,
          textAlign: 'center',
        }}
      >
        {children}
      </Text>
    </Pressable>
  );
}

export function BtnRow({ children }: PropsWithChildren) {
  return (
    <BtnRowContext.Provider value>
      <View style={{ flexDirection: 'row', gap: 10 }}>{children}</View>
    </BtnRowContext.Provider>
  );
}

export function TextBtn({
  children,
  muted,
  onPress,
  accessibilityLabel,
  accessibilityRole = 'button',
  ...action
}: PropsWithChildren<
  ActionProps & {
    muted?: boolean;
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityRole?: 'button' | 'link';
  }
>) {
  const { palette, largeTargets } = useTheme();
  const run = useAction();
  return (
    <Pressable
      disabled={action.disabled}
      onPress={() => run(action, onPress)}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!action.disabled }}
      hitSlop={{ top: 4, bottom: 4, left: 8, right: 8 }}
      style={({ pressed }) => ({
        minHeight: largeTargets ? 56 : 48,
        justifyContent: 'center',
        paddingHorizontal: 2,
        opacity: action.disabled ? 0.38 : pressed ? 0.62 : 1,
        transform: pressed && !action.disabled ? [{ scale: scale.press }] : [],
      })}
    >
      <Text
        style={{
          flexShrink: 1,
          fontSize: 14,
          lineHeight: 18,
          fontWeight: muted ? '700' : '800',
          color: muted ? palette.muted : palette.ink,
          textDecorationLine: 'underline',
        }}
      >
        {children}
      </Text>
    </Pressable>
  );
}

export function IconBtn({
  icon,
  label,
  plain,
  ink,
  onPress,
  expanded,
  ...action
}: ActionProps & {
  icon: IconName;
  label: string;
  plain?: boolean;
  ink?: boolean;
  onPress?: () => void;
  /** Estado de painel expansível (ex.: seletor de emotes). Aditivo. */
  expanded?: boolean;
}) {
  const { palette, dark, largeTargets } = useTheme();
  const run = useAction();
  let bg = palette.surface2;
  let border = 'transparent';
  let color = palette.ink;
  if (plain) {
    bg = 'transparent';
    border = 'transparent';
  }
  if (ink) {
    bg = dark ? palette.lime : palette.ink;
    border = bg;
    color = dark ? palette.brandInk : palette.onInk;
  }
  return (
    <Pressable
      onPress={() => run(action, onPress)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!action.disabled, expanded: !!expanded }}
      style={({ pressed }) => ({
        width: largeTargets ? 50 : 38,
        height: largeTargets ? 50 : 38,
        flexShrink: 0,
        borderRadius: largeTargets ? 25 : 19,
        borderWidth: 1,
        borderColor: border,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: action.disabled ? 0.38 : pressed ? 0.75 : 1,
        transform: pressed && !action.disabled ? [{ scale: scale.iconButton }] : [],
      })}
    >
      <Icon name={icon} size={19} color={color} />
    </Pressable>
  );
}

/**
 * Ícone decorativo de linha (menu/lista). Não é alvo de toque: quem responde
 * é o `Pressable` da `ListRow`, evitando dois botões sobrepostos.
 */
export function ListIcon({ icon }: { icon: IconName }) {
  const { palette, largeTargets } = useTheme();
  return (
    <View
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no"
      style={{
        width: largeTargets ? 54 : 48,
        height: largeTargets ? 54 : 48,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={icon} size={20} color={palette.ink} />
    </View>
  );
}

export function Chip({
  children,
  on,
  tone,
  icon,
  lock,
  go,
  onPress,
  toast,
  accessibilityLabel,
  disabled,
  blocked,
}: PropsWithChildren<{
  on?: boolean;
  tone?: 'lime';
  icon?: IconName;
  lock?: boolean;
  go?: string;
  toast?: string;
  onPress?: () => void;
  accessibilityLabel?: string;
  /** Filtro/bloqueio honesto: continua visível, mas não finge funcionar. */
  disabled?: boolean;
  /**
   * Opção desabilitada nesta versão, mas ainda tocável para explicar o motivo
   * (ex.: quadra privada abre o popup de função indisponível). Não seleciona.
   */
  blocked?: boolean;
}>) {
  const { palette, dark, largeTargets } = useTheme();
  const nav = useNav();
  const selectionScale = useSelectionScale(!!on);
  let bg = palette.surface2;
  let color = palette.ink;
  if (on && tone === 'lime') {
    bg = palette.lime;
    color = palette.brandInk;
  } else if (on) {
    bg = dark ? palette.surface3 : palette.ink;
    color = dark ? palette.ink : palette.onInk;
  }
  const press = () => {
    if (onPress) {
      onPress();
      return;
    }
    if (go) {
      nav.go(go);
      return;
    }
    if (toast) {
      nav.toast(toast);
    }
  };
  return (
    <Animated.View style={{ transform: [{ scale: selectionScale }] }}>
      <Pressable
        onPress={press}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ selected: !!on && !blocked, disabled: !!disabled || !!blocked }}
        style={({ pressed }) => ({
          minHeight: largeTargets ? 54 : 42,
          borderRadius: 999,
          borderWidth: 0,
          borderColor: 'transparent',
          backgroundColor: on && !blocked ? bg : palette.surface2,
          paddingHorizontal: 14,
          paddingVertical: 9,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          opacity: disabled || blocked ? 0.55 : pressed ? 0.9 : 1,
          transform: pressed && !disabled ? [{ scale: scale.chip }] : [],
        })}
      >
        {icon ? <Icon name={icon} size={14} color={blocked ? palette.muted : color} /> : null}
        <Text
          style={{
            flexShrink: 1,
            fontSize: 13,
            lineHeight: 14,
            fontWeight: '700',
            color: blocked ? palette.muted : color,
          }}
        >
          {children}
        </Text>
        {lock || blocked ? (
          <Icon name="lock" size={14} color={blocked ? palette.muted : color} />
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

export function ChipRow({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  return (
    <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, style]}>{children}</View>
  );
}

/** Medidas do trilho; o indicador usa as mesmas bordas/padding/gap do container. */
const SEG_BORDER = 0;
const SEG_PADDING = 4;
const SEG_GAP = 4;

function segSelectedIndex(children: ReactNode): number {
  const items = Children.toArray(children).filter(isValidElement);
  return Math.max(
    0,
    items.findIndex((child) => !!(child.props as { on?: boolean }).on),
  );
}

/**
 * Seleção única com pílula deslizante. O item selecionado não pinta o próprio
 * fundo: uma única pílula medida por `onLayout` percorre o trilho com
 * `duration.base` (120–240 ms), sempre com `useNativeDriver`.
 *
 * Os `SegBtn` são `flex: 1`, então todos os espaços têm a mesma largura; o
 * indicador acompanha a largura medida do container. Com redução de movimento
 * a pílula salta direto para o destino (troca instantânea permitida).
 */
export function Seg({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const { palette, dark } = useTheme();
  const reduceMotion = useReducedMotion();
  const selectedIndex = segSelectedIndex(children);
  const count = Children.toArray(children).filter(isValidElement).length;
  const [containerWidth, setContainerWidth] = useState(0);
  const [slot] = useState(() => new Animated.Value(selectedIndex));

  useLayoutEffect(() => {
    if (reduceMotion) {
      slot.stopAnimation();
      slot.setValue(selectedIndex);
      return;
    }
    const animation = Animated.timing(slot, {
      toValue: selectedIndex,
      duration: duration.base,
      easing: easing.standard,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [reduceMotion, selectedIndex, slot]);

  const innerWidth = Math.max(0, containerWidth - SEG_BORDER * 2 - SEG_PADDING * 2);
  const itemWidth = count > 0 ? Math.max(0, (innerWidth - SEG_GAP * (count - 1)) / count) : 0;
  const step = itemWidth + SEG_GAP;
  const travel = slot.interpolate({
    inputRange: [0, Math.max(1, count - 1)],
    outputRange: [0, step * Math.max(0, count - 1)],
  });

  return (
    <View
      onLayout={(event) => {
        const next = event.nativeEvent.layout.width;
        if (Math.abs(next - containerWidth) > 0.5) {
          setContainerWidth(next);
        }
      }}
      style={[
        {
          flexDirection: 'row',
          backgroundColor: palette.surface2,
          borderRadius: 14,
          padding: SEG_PADDING,
          gap: SEG_GAP,
          position: 'relative',
        },
        style,
      ]}
    >
      {itemWidth > 0.5 ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: SEG_BORDER + SEG_PADDING,
            bottom: SEG_BORDER + SEG_PADDING,
            left: SEG_BORDER + SEG_PADDING,
            width: itemWidth,
            borderRadius: 11,
            backgroundColor: dark ? palette.surface3 : palette.surface,
            shadowColor,
            shadowOpacity: dark ? 0 : 0.06,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
            elevation: 0,
            zIndex: 0,
            transform: [{ translateX: travel }],
          }}
        />
      ) : null}
      {children}
    </View>
  );
}

export function SegBtn({
  children,
  on,
  go,
  onPress,
  count,
}: PropsWithChildren<{
  on?: boolean;
  go?: string;
  onPress?: () => void;
  /** Contagem em slot de largura fixa: não muda a geometria das abas. */
  count?: number;
}>) {
  const { palette, largeTargets } = useTheme();
  const nav = useNav();
  const selectionScale = useSelectionScale(!!on);
  const color = on ? palette.ink : palette.muted;
  return (
    <Animated.View
      style={{ flex: 1, minWidth: 0, zIndex: 1, transform: [{ scale: selectionScale }] }}
    >
      <Pressable
        onPress={() => (go ? nav.go(go) : onPress?.())}
        accessibilityRole="button"
        accessibilityState={{ selected: !!on }}
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          minHeight: largeTargets ? 54 : 38,
          borderRadius: 11,
          paddingHorizontal: 4,
          paddingVertical: 6,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'transparent',
          opacity: pressed ? 0.88 : 1,
        })}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            minWidth: 0,
          }}
        >
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
            maxFontSizeMultiplier={1.2}
            style={{
              flexShrink: 1,
              fontSize: 13,
              lineHeight: 17,
              fontWeight: on ? '800' : '600',
              color,
              textAlign: 'center',
            }}
          >
            {children}
          </Text>
          {count !== undefined ? (
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
              style={{
                minWidth: 16,
                textAlign: 'right',
                fontSize: 11,
                lineHeight: 15,
                fontWeight: '800',
                fontVariant: ['tabular-nums'],
                color,
              }}
            >
              {count > 99 ? '99+' : count}
            </Text>
          ) : null}
        </View>
      </Pressable>
    </Animated.View>
  );
}

/**
 * Conteúdo que troca junto com um `Seg` sem remontar a tela nem o scroll:
 * o container é o mesmo, os filhos novos entram com fade de `duration.base`.
 * Com redução de movimento a troca é instantânea. Nada de rota, `key` por
 * segmento ou nova árvore.
 */
export function SegContent({
  value,
  children,
  style,
}: PropsWithChildren<{ value: string; style?: StyleProp<ViewStyle> }>) {
  const reduceMotion = useReducedMotion();
  const [opacity] = useState(() => new Animated.Value(1));
  const previous = useRef(value);

  useLayoutEffect(() => {
    const changed = previous.current !== value;
    previous.current = value;
    if (reduceMotion) {
      opacity.stopAnimation();
      opacity.setValue(1);
      return;
    }
    if (!changed) {
      return;
    }
    opacity.stopAnimation();
    opacity.setValue(0.55);
    const animation = Animated.timing(opacity, {
      toValue: 1,
      duration: duration.base,
      easing: easing.enter,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [opacity, reduceMotion, value]);

  return <Animated.View style={[{ gap: space.gap, opacity }, style]}>{children}</Animated.View>;
}

export function Field({ label, children }: PropsWithChildren<{ label: string }>) {
  const { palette } = useTheme();
  return (
    <View style={{ gap: 7 }}>
      <Text
        style={{
          fontSize: 12,
          lineHeight: 16,
          fontWeight: '800',
          letterSpacing: 0.8,
          textTransform: 'uppercase',
          color: palette.muted,
        }}
      >
        {label}
      </Text>
      {children}
    </View>
  );
}

export function Input({
  inputRef,
  ...props
}: TextInputProps & { inputRef?: Ref<TextInputInstance> }) {
  const { palette, dark, largeTargets, fontScale } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      ref={inputRef}
      {...props}
      maxFontSizeMultiplier={1.3}
      placeholderTextColor={palette.muted}
      onFocus={(event) => {
        setFocused(true);
        props.onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        props.onBlur?.(event);
      }}
      style={[
        {
          width: '100%',
          minHeight: largeTargets ? 58 : 52,
          borderWidth: focused ? 2 : 1.5,
          borderColor: focused ? (dark ? palette.focus : palette.ink) : palette.lineStrong,
          borderRadius: 12,
          backgroundColor: palette.surface,
          paddingHorizontal: focused ? 13.5 : 14,
          paddingVertical: largeTargets ? 16 : 13,
          fontSize: Math.round(14 * fontScale * 10) / 10,
          color: palette.ink,
        },
        props.style,
      ]}
    />
  );
}

export function InputPrefix({ children, input }: PropsWithChildren<{ input: ReactNode }>) {
  const { palette } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderWidth: 1.5,
        borderColor: palette.lineStrong,
        borderRadius: 12,
        backgroundColor: palette.surface,
        overflow: 'hidden',
      }}
    >
      <Text
        style={{
          paddingHorizontal: 12,
          paddingVertical: 14,
          fontWeight: '800',
          color: palette.muted,
          borderRightWidth: 1.5,
          borderRightColor: palette.line,
        }}
      >
        {children}
      </Text>
      <View style={{ flex: 1 }}>{input}</View>
    </View>
  );
}

export function Textarea(props: TextInputProps) {
  return (
    <Input
      {...props}
      multiline
      maxLength={props.maxLength ?? 2000}
      textAlignVertical="top"
      style={{ minHeight: 110 }}
    />
  );
}

export function Select({
  options,
  value,
  onChange,
}: {
  options: string[];
  value?: string;
  onChange?: (value: string) => void;
}) {
  const { palette, largeTargets } = useTheme();
  const [open, setOpen] = useState(false);
  const [internal, setInternal] = useState(value ?? options[0] ?? '');
  const current = value ?? internal;
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={current}
        style={({ pressed }) => ({
          width: '100%',
          minHeight: largeTargets ? 58 : 52,
          borderWidth: 1.5,
          borderColor: palette.lineStrong,
          borderRadius: 12,
          backgroundColor: palette.surface,
          paddingHorizontal: 14,
          paddingVertical: 13,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          opacity: pressed ? 0.9 : 1,
          transform: pressed ? [{ scale: scale.card }] : [],
        })}
      >
        <Text style={{ flexShrink: 1, fontSize: 14, color: palette.ink }}>{current}</Text>
        <Icon name="next" size={16} color={palette.muted} />
      </Pressable>
      <SheetFrame visible={open} onClose={() => setOpen(false)} accessibilityLabel="Escolher opção">
        <SelectOptions
          options={options}
          current={current}
          onSelect={(option) => {
            setInternal(option);
            onChange?.(option);
          }}
        />
      </SheetFrame>
    </>
  );
}

function SelectOptions({
  options,
  current,
  onSelect,
}: {
  options: string[];
  current: string;
  onSelect: (option: string) => void;
}) {
  const { palette, dark } = useTheme();
  const close = useSheetClose();
  return (
    <View>
      {options.map((option) => (
        <Pressable
          key={option}
          accessibilityRole="button"
          accessibilityState={{ selected: option === current }}
          onPress={() => {
            onSelect(option);
            close();
          }}
          style={({ pressed }) => ({
            minHeight: 50,
            justifyContent: 'center',
            paddingVertical: 8,
            borderBottomWidth: 1,
            borderBottomColor: palette.line,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text
            style={{
              fontSize: 15,
              fontWeight: option === current ? '800' : '500',
              color: option === current ? (dark ? palette.brandStrong : palette.lime) : palette.ink,
            }}
          >
            {option}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Check({
  children,
  checked,
  onChange,
  disabled,
}: PropsWithChildren<{
  checked?: boolean;
  onChange?: (value: boolean) => void;
  disabled?: boolean;
}>) {
  const { palette, dark } = useTheme();
  const [internal, setInternal] = useState(!!checked);
  const value = checked === undefined ? internal : checked;
  return (
    <Pressable
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: value, disabled: !!disabled }}
      onPress={() => {
        if (disabled) {
          return;
        }
        if (checked === undefined) {
          setInternal(!internal);
        }
        onChange?.(!value);
      }}
      style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, minHeight: 48 }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          flexShrink: 0,
          marginTop: 1,
          borderRadius: 3,
          borderWidth: 2,
          borderColor: value ? (dark ? palette.brand : palette.ink) : palette.lineStrong,
          backgroundColor: value ? (dark ? palette.brand : palette.ink) : palette.surface,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {value ? (
          <Icon
            name="check"
            size={14}
            color={dark ? palette.brandInk : palette.onInk}
            strokeWidth={2.8}
          />
        ) : null}
      </View>
      <Text style={{ flex: 1, fontSize: 13.5, lineHeight: 20, color: palette.ink }}>
        {children}
      </Text>
    </Pressable>
  );
}

export function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const { palette, dark } = useTheme();
  return (
    <Pressable
      onPress={() => onChange(!checked)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      hitSlop={11}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        marginVertical: -11,
        marginHorizontal: -11,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 3,
          borderWidth: 2,
          borderColor: checked ? (dark ? palette.brand : palette.ink) : palette.lineStrong,
          backgroundColor: checked ? (dark ? palette.brand : palette.ink) : palette.surface,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {checked ? (
          <Icon
            name="check"
            size={14}
            color={dark ? palette.brandInk : palette.onInk}
            strokeWidth={2.8}
          />
        ) : null}
      </View>
    </Pressable>
  );
}

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  const { palette } = useTheme();
  return <View style={[{ height: 1.5, backgroundColor: palette.line }, style]} />;
}

export function Kv({ label, value }: { label: ReactNode; value: ReactNode }) {
  const { palette } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        gap: 12,
        paddingVertical: 9,
        borderBottomWidth: 1,
        borderBottomColor: palette.line,
      }}
    >
      <Text style={{ fontSize: 14, lineHeight: 20, color: palette.ink, flexShrink: 1 }}>
        {label}
      </Text>
      <Text
        style={{
          fontSize: 14,
          lineHeight: 20,
          fontWeight: '800',
          color: palette.ink,
          textAlign: 'right',
          flexShrink: 1,
          fontVariant: ['tabular-nums'],
        }}
      >
        {value}
      </Text>
    </View>
  );
}

type NoticeTone = 'lime' | 'blue' | 'green' | 'orange' | 'red';

export function Notice({
  children,
  tone,
  icon = 'info',
}: PropsWithChildren<{ tone?: NoticeTone; icon?: IconName }>) {
  const { palette, dark } = useTheme();
  let bg = palette.surface2;
  let color = palette.inkSoft;
  let borderColor = dark ? palette.lineSubtle : palette.line;
  if (dark) {
    // No escuro o `tone` deixa de ser decorativo: erro/alerta/sucesso/informação
    // ganham cor + contorno + ícone, sem depender só de cor.
    if (tone === 'lime') {
      bg = palette.limeSoft;
      borderColor = palette.brand;
      color = palette.ink;
    } else if (tone) {
      bg = palette.surface2;
      borderColor =
        tone === 'blue'
          ? palette.info
          : tone === 'green'
            ? palette.success
            : tone === 'orange'
              ? palette.warning
              : palette.danger;
      color = borderColor;
    }
  } else if (tone === 'lime') {
    bg = palette.limeSoft;
    color = palette.ink;
  } else if (tone) {
    bg = palette.surface2;
    color = palette.ink;
  }
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
        borderWidth: 1.5,
        borderColor,
        borderRadius: 14,
        backgroundColor: bg,
        paddingHorizontal: 13,
        paddingVertical: 12,
      }}
    >
      <View style={{ marginTop: 1 }}>
        <Icon name={icon} size={16} color={color} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, lineHeight: 19, color }}>{children}</Text>
      </View>
    </View>
  );
}

/**
 * Aviso para dentro de um `Card`: mesma leitura do `Notice`, sem caixa.
 * Card dentro de card é proibido (motion-brief §12); a hierarquia fica no
 * ícone com o tom, no texto e no espaço — nunca em borda/fundo/raio.
 */
export function InlineNotice({
  children,
  tone,
  icon = 'info',
  style,
}: PropsWithChildren<{
  tone?: NoticeTone;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
}>) {
  const { palette, dark } = useTheme();
  const toneColor =
    tone === 'lime'
      ? palette.brand
      : tone === 'blue'
        ? palette.info
        : tone === 'green'
          ? palette.success
          : tone === 'orange'
            ? palette.warning
            : tone === 'red'
              ? palette.danger
              : palette.muted;
  let color = palette.inkSoft;
  if (tone === 'lime') {
    color = palette.ink;
  } else if (tone) {
    color = dark ? toneColor : palette.ink;
  }
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }, style]}>
      <View style={{ marginTop: 1 }}>
        <Icon name={icon} size={16} color={toneColor} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, lineHeight: 19, color }}>{children}</Text>
      </View>
    </View>
  );
}

export function TimerCard({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note: string;
  tone?: 'on' | 'done' | 'late';
}) {
  const { palette } = useTheme();
  let bg = palette.surface;
  let border = palette.lineSubtle;
  if (tone === 'on') {
    bg = palette.limeSoft;
    border = palette.lineStrong;
  } else if (tone === 'done') {
    bg = palette.surface2;
  } else if (tone === 'late') {
    bg = palette.redSoft;
    border = palette.red;
  }
  return (
    <View
      style={{
        flex: 1,
        borderWidth: 1.5,
        borderColor: border,
        borderRadius: 14,
        backgroundColor: bg,
        paddingHorizontal: 12,
        paddingVertical: 11,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontSize: 10.5,
            lineHeight: 13,
            fontWeight: '800',
            letterSpacing: 1,
            textTransform: 'uppercase',
            color: palette.muted,
          }}
        >
          {label}
        </Text>
        <Text
          style={{
            fontSize: 18,
            lineHeight: 20,
            fontWeight: '900',
            fontVariant: ['tabular-nums'],
            color: palette.ink,
          }}
        >
          {value}
        </Text>
        <Text style={{ fontSize: 11, lineHeight: 15, color: palette.muted, marginTop: 2 }}>
          {note}
        </Text>
      </View>
      <Icon name="clock" size={16} color={palette.muted} />
    </View>
  );
}

export function StateScreen({
  icon,
  title,
  text,
  actions,
}: {
  icon: IconName;
  title: string;
  text: string;
  actions?: ReactNode;
}) {
  const { palette } = useTheme();
  const reduceMotion = useReducedMotion();
  const [iconScale] = useState(() => new Animated.Value(0.92));

  useEffect(() => {
    if (reduceMotion) {
      iconScale.setValue(1);
      return;
    }
    const animation = Animated.timing(iconScale, {
      toValue: 1,
      duration: duration.medium,
      easing: easing.enter,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [iconScale, reduceMotion]);

  return (
    <Appear>
      <View
        style={{
          alignItems: 'center',
          paddingTop: 28,
          paddingHorizontal: 8,
          paddingBottom: 8,
          gap: 12,
        }}
      >
        <Animated.View
          style={{
            width: 72,
            height: 72,
            borderRadius: 36,
            backgroundColor: palette.surface2,
            borderWidth: 1.5,
            borderColor: palette.lineSubtle,
            alignItems: 'center',
            justifyContent: 'center',
            transform: [{ scale: iconScale }],
          }}
        >
          <Icon name={icon} size={32} color={palette.ink} />
        </Animated.View>
        <Txt variant="h1" align="center" style={{ fontSize: 28, lineHeight: 28, maxWidth: 300 }}>
          {title}
        </Txt>
        <Txt variant="tiny" align="center" style={{ maxWidth: 300 }}>
          {text}
        </Txt>
        {actions ? <View style={{ width: '100%', gap: 8, marginTop: 8 }}>{actions}</View> : null}
      </View>
    </Appear>
  );
}

export function EmptyState({
  title,
  text,
  actions,
}: {
  title: string;
  text?: string;
  actions?: ReactNode;
}) {
  const { palette } = useTheme();
  return (
    <Appear>
      <View style={{ alignItems: 'center', paddingVertical: 26, paddingHorizontal: 10, gap: 8 }}>
        <View
          style={{
            width: 56,
            height: 56,
            borderRadius: 28,
            backgroundColor: palette.surface2,
            borderWidth: 1.5,
            borderColor: palette.lineSubtle,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="search" size={24} color={palette.muted} />
        </View>
        <Txt variant="h3" align="center">
          {title}
        </Txt>
        {text ? (
          <Txt variant="sub" align="center" style={{ maxWidth: 280 }}>
            {text}
          </Txt>
        ) : null}
        {actions ? <View style={{ width: '100%', gap: 8, marginTop: 6 }}>{actions}</View> : null}
      </View>
    </Appear>
  );
}

export type LoadingVariant =
  | 'generic'
  | 'home'
  | 'social'
  | 'clan'
  | 'list'
  | 'cards'
  | 'venue'
  | 'wallet'
  | 'season'
  | 'heroList'
  | 'track'
  | 'timers'
  | 'grid';

export function LoadingState({
  label = 'Carregando.',
  variant = 'generic',
}: {
  label?: string;
  variant?: LoadingVariant;
}) {
  const { palette, dark } = useTheme();
  const reduceMotion = useReducedMotion();
  const [pulse] = useState(() => new Animated.Value(0));
  const [fade] = useState(() => new Animated.Value(0));
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), dwell.skeleton);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const animation = Animated.timing(fade, {
      toValue: 1,
      duration: motionDuration(duration.base, reduceMotion),
      easing: easing.enter,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [fade, reduceMotion, visible]);

  useEffect(() => {
    if (!visible || reduceMotion) {
      pulse.stopAnimation();
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: loops.pulse,
          easing: easing.loop,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: loops.pulse,
          easing: easing.loop,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduceMotion, visible]);

  const opacity = reduceMotion
    ? reduced.pulseOpacity
    : pulse.interpolate({ inputRange: [0, 1], outputRange: [reduced.pulseOpacity, 1] });

  const block = (height: number, width: ViewStyle['width'] = '100%', radius = 10) => (
    <View style={{ height, width, borderRadius: radius, backgroundColor: palette.surface2 }} />
  );

  const line = (width: ViewStyle['width'] = '100%') => block(14, width, 7);

  const heroBlock = (height: number, width: ViewStyle['width'] = '100%', radius = 7) => (
    <View
      style={{
        height,
        width,
        borderRadius: radius,
        backgroundColor: dark ? palette.surface3 : palette.lineOnInk,
      }}
    />
  );

  const circle = (size = 34) => (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: palette.surface2,
      }}
    />
  );

  const surfaceCard = (children: ReactNode, minHeight?: number) => (
    <View
      style={{
        borderRadius: 18,
        borderWidth: 1.5,
        borderColor: palette.lineSubtle,
        backgroundColor: palette.surface,
        padding: 16,
        minHeight,
        gap: 10,
      }}
    >
      {children}
    </View>
  );

  const hero = (height = 190) => (
    <View
      style={{
        height,
        borderRadius: 18,
        borderWidth: 1.5,
        borderColor: palette.lineSubtle,
        backgroundColor: dark ? palette.surface2 : palette.ink,
        padding: 16,
        justifyContent: 'space-between',
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {heroBlock(20, 104, 5)}
        {heroBlock(18, 78, 5)}
      </View>
      <View style={{ gap: 10 }}>
        {heroBlock(30, '76%', 6)}
        {heroBlock(14, '56%', 6)}
      </View>
      {heroBlock(14, '40%', 6)}
    </View>
  );

  const listCard = (count: number) => (
    <View
      style={{
        borderRadius: 18,
        borderWidth: 1.5,
        borderColor: palette.lineSubtle,
        backgroundColor: palette.surface,
        overflow: 'hidden',
      }}
    >
      {Array.from({ length: count }, (_, index) => (
        <View
          key={index}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingHorizontal: 18,
            paddingVertical: 15,
            borderBottomWidth: index === count - 1 ? 0 : 1,
            borderBottomColor: palette.line,
          }}
        >
          {circle(34)}
          <View style={{ flex: 1, gap: 7 }}>
            {line('55%')}
            {line('82%')}
          </View>
          {block(10, 10, 5)}
        </View>
      ))}
    </View>
  );

  const grid = (count: number, height = 150) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
      {Array.from({ length: count }, (_, index) => (
        <View
          key={index}
          style={{
            width: '47%',
            height,
            borderRadius: 18,
            borderWidth: 1.5,
            borderColor: palette.lineSubtle,
            backgroundColor: palette.surface,
            padding: 16,
            gap: 10,
          }}
        >
          {line('52%')}
          {block(32, '42%', 6)}
          {line('68%')}
        </View>
      ))}
    </View>
  );

  const trackGrid = () => (
    <>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {line('34%')}
        {block(22, 58, 999)}
      </View>
      {block(14)}
      <View style={{ gap: 7 }}>
        {Array.from({ length: 10 }, (_, index) => (
          <View
            key={index}
            style={{
              flexDirection: 'row',
              justifyContent: index % 2 === 0 ? 'flex-start' : 'flex-end',
            }}
          >
            <View
              style={{
                width: '44%',
                height: 54,
                borderRadius: 10,
                borderWidth: 1.5,
                borderColor: palette.lineSubtle,
                backgroundColor: palette.surface,
              }}
            />
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {line('30%')}
        {line('18%')}
      </View>
      {line('92%')}
      {line('72%')}
    </>
  );

  let content: ReactNode;

  switch (variant) {
    case 'social':
      content = (
        <>
          {block(54, '100%', 12)}
          {listCard(4)}
        </>
      );
      break;
    case 'clan':
      content = (
        <>
          {hero(190)}
          {surfaceCard(
            <>
              {line('28%')}
              {line('82%')}
              {line('58%')}
            </>,
            104,
          )}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              {surfaceCard(
                <>
                  {line('48%')}
                  {line('70%')}
                </>,
                92,
              )}
            </View>
            <View style={{ flex: 1 }}>
              {surfaceCard(
                <>
                  {line('48%')}
                  {line('70%')}
                </>,
                92,
              )}
            </View>
          </View>
          {listCard(4)}
        </>
      );
      break;
    case 'list':
      content = listCard(4);
      break;
    case 'cards':
      content = (
        <>
          {surfaceCard(
            <>
              {line('45%')}
              {line('78%')}
              {line('36%')}
            </>,
            120,
          )}
          {surfaceCard(
            <>
              {line('52%')}
              {line('82%')}
            </>,
            120,
          )}
        </>
      );
      break;
    case 'venue':
      content = (
        <>
          {surfaceCard(
            <>
              {block(146, '100%', 14)}
              {line('62%')}
              {line('82%')}
            </>,
            238,
          )}
          {surfaceCard(
            <>
              {block(146, '100%', 14)}
              {line('55%')}
            </>,
            220,
          )}
        </>
      );
      break;
    case 'wallet':
      content = (
        <>
          {hero(200)}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>{block(52, '100%', 14)}</View>
            <View style={{ flex: 1 }}>{block(52, '100%', 14)}</View>
          </View>
          {listCard(3)}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            {line('24%')}
            {line('26%')}
          </View>
          {listCard(2)}
        </>
      );
      break;
    case 'season':
      content = (
        <>
          {hero(190)}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              {surfaceCard(
                <>
                  {line('42%')}
                  {block(28, '50%', 6)}
                  {line('62%')}
                </>,
                112,
              )}
            </View>
            <View style={{ flex: 1 }}>
              {surfaceCard(
                <>
                  {line('42%')}
                  {block(28, '50%', 6)}
                  {line('62%')}
                </>,
                112,
              )}
            </View>
          </View>
          {surfaceCard(
            <>
              {line('30%')}
              <View style={{ flexDirection: 'row', gap: 7 }}>
                {Array.from({ length: 7 }, (_, index) => (
                  <View
                    key={index}
                    style={{
                      flex: 1,
                      height: 54,
                      borderRadius: 10,
                      borderWidth: 1.5,
                      borderColor: palette.lineSubtle,
                      backgroundColor: palette.surface2,
                    }}
                  />
                ))}
              </View>
              {line('66%')}
            </>,
            160,
          )}
          {surfaceCard(
            <>
              {line('28%')}
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {block(22, 64, 5)}
                {block(22, 74, 5)}
                {block(22, 58, 5)}
              </View>
            </>,
            84,
          )}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>{block(52, '100%', 14)}</View>
            <View style={{ flex: 1 }}>{block(52, '100%', 14)}</View>
          </View>
        </>
      );
      break;
    case 'heroList':
      content = (
        <>
          {hero(190)}
          {listCard(4)}
          {surfaceCard(
            <>
              {line('32%')}
              {line('82%')}
              {line('65%')}
              {line('48%')}
            </>,
            130,
          )}
          {block(52, '100%', 14)}
        </>
      );
      break;
    case 'track':
      content = trackGrid();
      break;
    case 'timers':
      content = (
        <>
          <View style={{ flexDirection: 'row', gap: 7 }}>
            <View style={{ flex: 1 }}>{block(74, '100%', 14)}</View>
            <View style={{ flex: 1 }}>{block(74, '100%', 14)}</View>
          </View>
          {surfaceCard(
            <>
              {line('45%')}
              {line('72%')}
            </>,
            92,
          )}
          {surfaceCard(
            <>
              {line('60%')}
              {line('40%')}
            </>,
            72,
          )}
          {block(52, '100%', 14)}
        </>
      );
      break;
    case 'grid':
      content = (
        <>
          {line('92%')}
          {line('70%')}
          {grid(4)}
          {block(52, '100%', 14)}
        </>
      );
      break;
    case 'home':
      content = (
        <>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            {line('38%')}
            {line('24%')}
          </View>
          {hero(190)}
          {surfaceCard(
            <>
              {line('30%')}
              {block(34, '45%', 6)}
              {line('52%')}
            </>,
            104,
          )}
          {surfaceCard(
            <>
              {line('34%')}
              {line('72%')}
              {block(14, '100%', 999)}
            </>,
            112,
          )}
          {surfaceCard(
            <>
              {line('30%')}
              {block(22, '52%', 6)}
              {block(14, '100%', 999)}
              {line('62%')}
            </>,
            104,
          )}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            {line('28%')}
            {line('18%')}
          </View>
          {listCard(3)}
          {block(52, '100%', 14)}
        </>
      );
      break;
    default:
      content = (
        <>
          {line('60%')}
          {line('86%')}
          {line('42%')}
          {surfaceCard(
            <>
              {line('50%')}
              {line('80%')}
              {line('62%')}
            </>,
            120,
          )}
        </>
      );
  }

  if (!visible) {
    return null;
  }

  return (
    <Animated.View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      style={{ paddingTop: 4, opacity: fade }}
    >
      <Animated.View style={{ gap: 14, opacity }}>{content}</Animated.View>
    </Animated.View>
  );
}

export function CardList({ children }: PropsWithChildren) {
  const { palette } = useTheme();
  return (
    <View
      style={{
        backgroundColor: palette.surface2,
        borderRadius: space.radius,
        overflow: 'hidden',
      }}
    >
      {children}
    </View>
  );
}

export function ListRow({
  children,
  onPress,
  last,
  style,
}: PropsWithChildren<{ onPress?: () => void; last?: boolean; style?: StyleProp<ViewStyle> }>) {
  const { palette, largeTargets } = useTheme();
  const content = (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingHorizontal: 18,
          paddingVertical: largeTargets ? 18 : 15,
          minHeight: largeTargets ? 60 : 52,
          borderBottomWidth: last ? 0 : 1,
          borderBottomColor: palette.line,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
  if (!onPress) {
    return content;
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        backgroundColor: pressed ? palette.surface2 : 'transparent',
      })}
    >
      {content}
    </Pressable>
  );
}

export function PlayerRow({
  name,
  role,
  identity,
  avatarUrl,
  cap,
  badge,
}: {
  name: string;
  role: string;
  identity?: Partial<VisualIdentity> | null;
  avatarUrl?: string | null;
  cap?: boolean;
  badge?: ReactNode;
}) {
  const { palette } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
      <PlayerAvatar size={30} avatarUrl={avatarUrl} identity={identity} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 12.5, lineHeight: 14, fontWeight: '700', color: palette.ink }}>
          {name}
        </Text>
        <Text style={{ fontSize: 10.5, lineHeight: 14, color: palette.muted }}>{role}</Text>
      </View>
      {cap ? <Icon name="shield" size={16} color={palette.limeDeep} /> : null}
      {badge}
    </View>
  );
}

export function TeamCard({
  name,
  players,
  badge,
}: {
  name: string;
  players: {
    name: string;
    role: string;
    identity?: Partial<VisualIdentity> | null;
    avatarUrl?: string | null;
  }[];
  badge?: ReactNode;
}) {
  const { palette } = useTheme();
  return (
    <View
      style={{
        borderWidth: 1.5,
        borderColor: palette.lineSubtle,
        borderRadius: 14,
        padding: 11,
        backgroundColor: palette.surface,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 8,
        }}
      >
        <Text
          style={{
            fontSize: 12,
            fontWeight: '900',
            letterSpacing: 1,
            textTransform: 'uppercase',
            color: palette.ink,
          }}
        >
          {name}
        </Text>
        {badge}
      </View>
      {players.map((player) => (
        <PlayerRow
          key={player.name}
          name={player.name}
          role={player.role}
          identity={player.identity}
          avatarUrl={player.avatarUrl}
        />
      ))}
    </View>
  );
}

const pageScrollOffsets = new Map<string, number>();

export function Page({
  title,
  sub,
  right,
  rightGo,
  back = true,
  children,
  center,
  flush,
  rightNode,
  hideHeader,
  scroll = true,
  onBack,
  brandHeader,
  footer,
  refreshControl,
}: PropsWithChildren<{
  title?: string;
  sub?: string;
  right?: IconName;
  rightGo?: string;
  back?: boolean;
  center?: boolean;
  flush?: boolean;
  rightNode?: ReactNode;
  hideHeader?: boolean;
  /** Desliga o ScrollView para telas que hospedam uma FlatList própria. */
  scroll?: boolean;
  /**
   * Intercepta o botão de voltar do cabeçalho (ex.: confirmar descarte de um
   * formulário sujo). Sem a prop, o comportamento continua sendo `nav.back()`.
   */
  onBack?: () => void;
  /**
   * Cabeçalho editorial das telas do protótipo: wordmark JOGA + ponto vermelho
   * à esquerda, ações circulares e voltar à direita. O título da página não é
   * impresso — o herói da própria tela cumpre esse papel.
   */
  brandHeader?: boolean;
  /** Ação fixa fora do scroll (CTA de rodapé do protótipo). */
  footer?: ReactNode;
  /** Pull-to-refresh opcional; o indicador não esconde o conteúdo atual. */
  refreshControl?: ReactElement<RefreshControlProps>;
}>) {
  const { palette, contentBottomInset } = useTheme();
  const [footerHeight, setFooterHeight] = useState(0);
  // O scrim do rodapé sobe 28 px acima do CTA; o conteúdo rola além dele para
  // o último texto não ficar esmaecido/cortado sob o gradiente.
  const footerContentInset = footerHeight + 28 + 16;
  const nav = useNav();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollKey = `${nav.id}:${JSON.stringify(nav.params ?? {})}`;
  const savedOffset = useRef(pageScrollOffsets.get(scrollKey) ?? 0);
  const restored = useRef(false);
  const restoreOffset = () => {
    if (restored.current) {
      return;
    }
    restored.current = true;
    if (savedOffset.current > 0) {
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ y: savedOffset.current, animated: false });
      });
    }
  };

  const backButton =
    back && (nav.canGoBack || !!onBack) ? (
      onBack ? (
        <IconBtn icon="back" label="Voltar" plain onPress={onBack} />
      ) : (
        <IconBtn icon="back" label="Voltar" plain back />
      )
    ) : null;

  const header = hideHeader ? null : brandHeader ? (
    <View style={{ gap: 6, paddingBottom: title ? 4 : 0, zIndex: 5 }}>
      <View
        style={{
          minHeight: 54,
          paddingTop: 8,
          paddingBottom: 2,
          marginHorizontal: flush ? 16 : 0,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          backgroundColor: 'transparent',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <Text
            accessibilityRole={title ? undefined : 'header'}
            accessibilityLabel="JOGA"
            maxFontSizeMultiplier={1.2}
            style={{
              fontFamily: displayFamily,
              fontSize: 24,
              lineHeight: 26,
              letterSpacing: 0.6,
              textTransform: 'uppercase',
              color: palette.ink,
              includeFontPadding: false,
            }}
          >
            JOGA
          </Text>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: palette.lime }} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {rightNode ??
            (right ? <IconBtn icon={right} label={title ?? 'Ação'} go={rightGo} /> : null)}
          {backButton}
        </View>
      </View>
      {title ? (
        <View style={{ paddingTop: 2, gap: 4 }}>
          <Text
            accessibilityRole="header"
            numberOfLines={2}
            adjustsFontSizeToFit
            minimumFontScale={0.65}
            maxFontSizeMultiplier={1.1}
            style={{
              fontFamily: displayFamily,
              fontSize: 40,
              lineHeight: 36,
              letterSpacing: -0.9,
              textTransform: 'uppercase',
              color: palette.ink,
              includeFontPadding: false,
            }}
          >
            {title}
          </Text>
          {sub ? (
            <Text
              numberOfLines={2}
              maxFontSizeMultiplier={1.3}
              style={{ fontSize: 13, lineHeight: 18, color: palette.muted }}
            >
              {sub}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  ) : (
    <View
      style={{
        minHeight: 54,
        paddingTop: 8,
        paddingBottom: 2,
        marginHorizontal: flush ? 16 : 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        backgroundColor: 'transparent',
        zIndex: 5,
      }}
    >
      {backButton}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          accessibilityRole="header"
          numberOfLines={2}
          adjustsFontSizeToFit
          minimumFontScale={0.82}
          maxFontSizeMultiplier={1.2}
          style={{
            fontSize: 16,
            lineHeight: 19,
            fontWeight: '800',
            letterSpacing: -0.1,
            color: palette.ink,
          }}
        >
          {title}
        </Text>
        {sub ? (
          <Text
            numberOfLines={2}
            maxFontSizeMultiplier={1.3}
            style={{ fontSize: 13, lineHeight: 18, color: palette.muted, marginTop: 2 }}
          >
            {sub}
          </Text>
        ) : null}
      </View>
      {rightNode ?? (right ? <IconBtn icon={right} label={title ?? 'Ação'} go={rightGo} /> : null)}
    </View>
  );

  const footerNode = footer ? (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
      <BottomScrim height={footerHeight + 28} color={palette.bg} />
      <View
        onLayout={(event) => {
          const next = Math.round(event.nativeEvent.layout.height);
          if (Math.abs(next - footerHeight) > 1) {
            setFooterHeight(next);
          }
        }}
        style={{
          paddingHorizontal: flush ? 0 : space.screenX,
          paddingTop: 10,
          paddingBottom: 12 + contentBottomInset,
        }}
      >
        {footer}
      </View>
    </View>
  ) : null;

  if (!scroll) {
    return (
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: palette.bg, position: 'relative' }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        <View
          style={{
            flex: 1,
            paddingHorizontal: flush ? 0 : space.screenX,
            paddingBottom: footerNode ? footerContentInset : contentBottomInset,
            alignItems: center ? 'center' : 'stretch',
          }}
        >
          {header}
          <View style={{ flex: 1, gap: space.gap }}>{children}</View>
        </View>
        {footerNode}
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: palette.bg, position: 'relative' }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={refreshControl}
        onScroll={(event) => {
          pageScrollOffsets.set(scrollKey, event.nativeEvent.contentOffset.y);
        }}
        scrollEventThrottle={32}
        onLayout={restoreOffset}
        onContentSizeChange={restoreOffset}
        contentContainerStyle={{
          paddingHorizontal: flush ? 0 : space.screenX,
          paddingBottom: footerNode ? footerContentInset : 26 + contentBottomInset,
          gap: space.gap,
          alignItems: center ? 'center' : 'stretch',
        }}
        showsVerticalScrollIndicator={false}
      >
        {header}
        {children}
      </ScrollView>
      {footerNode}
    </KeyboardAvoidingView>
  );
}

export function Range({
  min,
  max,
  value,
  onChange,
}: {
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}) {
  const { palette } = useTheme();
  const [trackWidth, setTrackWidth] = useState(0);
  const emit = useCallback(
    (x: number) => {
      if (!trackWidth) {
        return;
      }
      const next = Math.max(0, Math.min(1, x / trackWidth));
      onChange(Math.round(min + next * (max - min)));
    },
    [max, min, onChange, trackWidth],
  );
  // O gesto é recriado só quando `emit` muda (na prática, nunca durante um
  // arrasto). Recriar a cada frame cancelaria o toque no meio.
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponderCapture: () => true,
        // O arrasto horizontal pertence ao slider; a rolagem vertical de fora
        // não pode roubar o gesto no meio.
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: (event) => emit(event.nativeEvent.locationX),
        onPanResponderMove: (event) => emit(event.nativeEvent.locationX),
      }),
    [emit],
  );
  const ratio = Math.max(0, Math.min(1, (value - min) / Math.max(1, max - min)));
  const step = max - min > 20 ? 5 : 1;
  return (
    <View
      {...pan.panHandlers}
      onLayout={(event) => {
        const next = event.nativeEvent.layout.width;
        if (Math.abs(next - trackWidth) > 0.5) {
          setTrackWidth(next);
        }
      }}
      style={{ height: 44, justifyContent: 'center' }}
      accessibilityRole="adjustable"
      accessibilityValue={{ min, max, now: value }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'increment') {
          onChange(Math.min(max, value + step));
        } else if (event.nativeEvent.actionName === 'decrement') {
          onChange(Math.max(min, value - step));
        }
      }}
    >
      {/* Filhos não recebem o toque: `locationX` fica sempre relativo ao
          trilho inteiro, sem saltar ao cruzar o botão. */}
      <View
        pointerEvents="none"
        style={{ height: 4, borderRadius: 2, backgroundColor: palette.progressTrack }}
      >
        <View
          style={{
            height: 4,
            width: `${ratio * 100}%`,
            backgroundColor: palette.lime,
            borderRadius: 2,
          }}
        />
      </View>
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: `${ratio * 100}%`,
          marginLeft: -10,
          width: 20,
          height: 20,
          borderRadius: 10,
          backgroundColor: palette.ink,
          borderWidth: 2,
          borderColor: palette.surface,
        }}
      />
    </View>
  );
}

export function WelcomeCourt() {
  return (
    <Svg viewBox="0 0 340 150" width="100%" height={150}>
      <SvgRect width="340" height="150" fill={courtArt.welcomeBg} />
      <SvgRect
        x="24"
        y="14"
        width="292"
        height="100"
        rx="5"
        fill={courtArt.welcomeSurface}
        stroke={courtArt.line}
        strokeWidth={2}
      />
      <SvgPath d="M170 14v100M24 64h292" stroke={courtArt.line} strokeWidth={2} />
      <SvgCircle cx="170" cy="64" r="22" fill="none" stroke={courtArt.line} strokeWidth={2} />
      <SvgRect
        x="24"
        y="38"
        width="38"
        height="52"
        fill="none"
        stroke={courtArt.line}
        strokeWidth={2}
      />
      <SvgRect
        x="278"
        y="38"
        width="38"
        height="52"
        fill="none"
        stroke={courtArt.line}
        strokeWidth={2}
      />
      <SvgCircle cx="296" cy="32" r="10" fill={courtArt.accent} />
      <SvgText x="24" y="136" fontSize="9" fontFamily="Arial" fill={courtArt.caption}>
        QUADRA · ILUSTRAÇÃO
      </SvgText>
      <SvgText x="250" y="136" fontSize="9" fontFamily="Arial" fill={courtArt.caption}>
        JOGA
      </SvgText>
    </Svg>
  );
}

export function PhotoCourt({ tone = 'green' }: { tone?: 'green' | 'blue' | 'orange' }) {
  const tones: Record<'green' | 'blue' | 'orange', [string, string, string]> = {
    green: [courtArt.photoBg, courtArt.photoSurface, courtArt.photoStroke],
    blue: [courtArt.photoBg, courtArt.photoSurface, courtArt.photoStroke],
    orange: [courtArt.photoBg, courtArt.photoSurface, courtArt.accent],
  };
  const [bg, surface, stroke] = tones[tone];
  return (
    <Svg viewBox="0 0 320 146" width="100%" height={146}>
      <SvgRect width="320" height="146" fill={bg} />
      <SvgRect
        x="22"
        y="18"
        width="276"
        height="110"
        rx="4"
        fill={surface}
        stroke={stroke}
        strokeWidth={2}
      />
      <SvgPath d="M160 18v110M22 73h276" stroke={stroke} strokeWidth={2} opacity={0.7} />
      <SvgCircle
        cx="160"
        cy="73"
        r="22"
        fill="none"
        stroke={stroke}
        strokeWidth={2}
        opacity={0.7}
      />
      <SvgRect
        x="22"
        y="47"
        width="34"
        height="52"
        fill="none"
        stroke={stroke}
        strokeWidth={2}
        opacity={0.7}
      />
      <SvgRect
        x="264"
        y="47"
        width="34"
        height="52"
        fill="none"
        stroke={stroke}
        strokeWidth={2}
        opacity={0.7}
      />
      <SvgPath d="M38 18v110M282 18v110" stroke={stroke} strokeWidth={2} opacity={0.5} />
      <SvgText x="16" y="138" fontSize="9" fontFamily="Arial" fill={stroke}>
        QUADRA · ILUSTRAÇÃO
      </SvgText>
    </Svg>
  );
}

export function Photo({
  tone,
  children,
}: PropsWithChildren<{ tone?: 'green' | 'blue' | 'orange' }>) {
  const { palette } = useTheme();
  return (
    <View
      style={{
        borderRadius: 16,
        overflow: 'hidden',
        borderWidth: 1.5,
        borderColor: palette.lineSubtle,
        backgroundColor: palette.surface2,
      }}
    >
      <PhotoCourt tone={tone} />
      {children}
    </View>
  );
}

export function PhotoCap({ children, badge }: PropsWithChildren<{ badge?: ReactNode }>) {
  const { palette } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        backgroundColor: palette.surface,
      }}
    >
      <Text style={{ fontSize: 11, lineHeight: 15, color: palette.muted, flex: 1 }}>
        {children}
      </Text>
      {badge}
    </View>
  );
}

export function QrSvg({ seed = 7, size = 168 }: { seed?: number; size?: number }) {
  let state = seed;
  const cells: { x: number; y: number }[] = [];
  const n = 21;
  const cellSize = 4;
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      state = (state * 73 + 41) % 997;
      const finder = (x < 7 && y < 7) || (x > 13 && y < 7) || (x < 7 && y > 13);
      const on = finder
        ? x === 0 ||
          x === 6 ||
          y === 0 ||
          y === 6 ||
          (x >= 2 && x <= 4 && y >= 2 && y <= 4) ||
          (y >= 2 && y <= 4 && x >= 4 && x <= 6)
        : state % 3 === 0;
      if (on) {
        cells.push({ x: x * cellSize, y: y * cellSize });
      }
    }
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 84 84">
      <SvgRect width="84" height="84" fill={courtArt.placeholderLight} />
      {cells.map((cell, index) => (
        <SvgRect
          key={index}
          x={cell.x}
          y={cell.y}
          width={cellSize}
          height={cellSize}
          fill={courtArt.placeholderInk}
        />
      ))}
    </Svg>
  );
}

export function ChartSvg() {
  const { palette } = useTheme();
  return (
    <Svg viewBox="0 0 320 120" width="100%" height={120}>
      <SvgPath d="M8 102h304M8 76h304M8 50h304M8 24h304" stroke={palette.line} strokeWidth={1} />
      <SvgPolyline
        points="10,98 52,92 94,94 136,76 178,70 220,58 262,54 304,36"
        fill="none"
        stroke={palette.ink}
        strokeWidth={3}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {[
        [10, 98],
        [94, 94],
        [178, 70],
        [262, 54],
      ].map(([cx, cy], index) => (
        <SvgCircle
          key={index}
          cx={cx}
          cy={cy}
          r={4}
          fill={palette.lime}
          stroke={palette.ink}
          strokeWidth={2}
        />
      ))}
      <SvgCircle cx="304" cy="36" r="5" fill={palette.ink} />
      <SvgText x="10" y="116" fontSize="9" fill={palette.muted} fontFamily="Arial">
        INÍCIO
      </SvgText>
      <SvgText x="268" y="116" fontSize="9" fill={palette.muted} fontFamily="Arial">
        HOJE
      </SvgText>
    </Svg>
  );
}

const HEAT_ROWS: [string, string[]][] = [
  ['06', ['h1', 'h1', 'empty', 'empty', 'h1', 'h2', 'h1']],
  ['09', ['h1', 'h2', 'h2', 'h1', 'empty', 'h2', 'h2']],
  ['12', ['h2', 'h3', 'h3', 'h2', 'h1', 'h3', 'h3']],
  ['18', ['h3', 'h4', 'h4', 'h3', 'h2', 'h4', 'h4']],
  ['21', ['h4', 'h4', 'h3', 'h4', 'h3', 'h4', 'h3']],
];

export function HeatGrid() {
  const { palette } = useTheme();
  const color = (level: string) => {
    if (level === 'h1') return palette.heat1;
    if (level === 'h2') return palette.heat2;
    if (level === 'h3') return palette.heat3;
    if (level === 'h4') return palette.heat4;
    return palette.surface;
  };
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
        <View style={{ width: 34 }} />
        {['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map((day, index) => (
          <Text
            key={`${day}-${index}`}
            style={{
              flex: 1,
              textAlign: 'center',
              fontSize: 10,
              fontWeight: '800',
              color: palette.muted,
            }}
          >
            {day}
          </Text>
        ))}
      </View>
      {HEAT_ROWS.map(([time, cells]) => (
        <View
          key={time}
          style={{ flexDirection: 'row', gap: 4, alignItems: 'center', marginBottom: 4 }}
        >
          <Text
            style={{
              width: 30,
              textAlign: 'right',
              fontSize: 10,
              fontWeight: '700',
              color: palette.muted,
              fontVariant: ['tabular-nums'],
            }}
          >
            {time}
          </Text>
          {cells.map((level, index) => (
            <View
              key={index}
              style={{
                flex: 1,
                height: 26,
                borderRadius: 4,
                backgroundColor: color(level),
                borderWidth: 1,
                borderColor: level === 'empty' ? palette.line : palette.line,
                borderStyle: level === 'empty' ? 'dashed' : 'solid',
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

export function Spacer({ height = 4 }: { height?: number }) {
  return <View style={{ height }} />;
}

export function styles() {
  return StyleSheet.create({});
}
