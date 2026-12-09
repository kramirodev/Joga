import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Defs, LinearGradient, Rect as SvgRect, Stop } from 'react-native-svg';

import { useTheme } from '../state/context';
import type { TutorialStep } from '../state/tutorial';
import { Appear } from './Appear';
import { Btn, TextBtn, Txt } from './kit';
import { Text } from './text';
import { shadowColor } from './theme';
import { tutorialHoleRect, type TutorialHole } from './tutorialGeometry';
import {
  measureTutorialAnchors,
  measureTutorialView,
  subscribeTutorialAnchors,
} from './tutorialAnchors';

/** Respiro entre o alvo e o furo do spotlight. */
const SPOTLIGHT_PAD = 6;
/** Largura do degradê que suaviza a borda do furo. */
const HOLE_FEATHER = 26;
/** Margem do cartão em relação às bordas do overlay. */
const CARD_EDGE = 12;
const DIM_RGB = '#17191B';
const DIM_OPACITY = 0.52;
const DIM_COLOR = `rgba(23,25,27,${DIM_OPACITY})`;

/**
 * Overlay do tutorial guiado.
 *
 * Não é `Modal`: fica no nível do `Shell`, cobre a tela e absorve os toques
 * (a única saída é o botão do cartão).
 *
 * Geometria: o próprio overlay é medido com `measureInWindow`, e cada âncora é
 * convertida para coordenadas locais do overlay. Um alvo só vale se estiver na
 * rota ativa, dentro da janela e acima da tab bar. O furo cerca o retângulo do
 * alvo com um respiro pequeno; o cartão escolhe o lado com espaço e nunca o
 * cobre (se nenhum lado couber, o furo encolhe para o topo do alvo).
 *
 * Nenhuma animação além do fade do `Appear` (≤100 ms com redução de movimento).
 */
export function TutorialOverlay({
  step,
  index,
  total,
  bottomInset,
  safeBottom,
  routeActive,
  transitioning,
  onNext,
  onFinish,
  onSkip,
}: {
  step: TutorialStep;
  index: number;
  total: number;
  /** Tab bar + inset do sistema: limite inferior da área útil do alvo. */
  bottomInset: number;
  /** Inset do sistema: o cartão pode cobrir a tab bar, mas não a barra do sistema. */
  safeBottom: number;
  /** Falso quando a tela do passo não é mais a rota ativa (ex.: partida achada). */
  routeActive: boolean;
  /** Transição de tela em andamento: ainda não mede e não deixa avançar. */
  transitioning: boolean;
  onNext: () => void;
  onFinish: () => void;
  onSkip: () => void;
}) {
  const { palette } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const overlayRef = useRef<ComponentRef<typeof View>>(null);
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  const [cardHeight, setCardHeight] = useState(0);
  const [measurement, setMeasurement] = useState<{
    key: string;
    hole: TutorialHole | null;
  }>({ key: '', hole: null });
  const measureSeq = useRef(0);

  // Dimensões da janela e insets entram na chave: qualquer mudança invalida a
  // medida anterior e força nova conversão.
  const measureKey = `${step.id}:${routeActive ? 'active' : 'inactive'}:${bottomInset}:${windowWidth}x${windowHeight}`;
  const measured = measurement.key === measureKey ? measurement : null;
  const overlayHeight = layout.height;
  const hole = transitioning ? null : (measured?.hole ?? null);

  const measure = useCallback(() => {
    if (transitioning) {
      return;
    }
    const seq = ++measureSeq.current;
    const key = measureKey;
    void (async () => {
      const overlay = await measureTutorialView(overlayRef.current);
      if (!overlay || measureSeq.current !== seq) {
        return;
      }
      const limit = Math.max(0, overlay.height - bottomInset);
      let nextHole: TutorialHole | null = null;
      if (routeActive) {
        const anchors = await measureTutorialAnchors(step.anchors);
        if (measureSeq.current !== seq) {
          return;
        }
        for (const anchor of anchors) {
          nextHole = tutorialHoleRect(overlay, anchor, limit, SPOTLIGHT_PAD);
          if (nextHole) {
            break;
          }
        }
      }
      if (measureSeq.current === seq) {
        setMeasurement({ key, hole: nextHole });
      }
    })();
  }, [bottomInset, measureKey, routeActive, step.anchors, transitioning]);

  useEffect(() => {
    if (transitioning) {
      return;
    }
    measure();
    const unsubscribe = subscribeTutorialAnchors(measure);
    // A tela nova pode montar/rolar o alvo depois da transição; uma segunda
    // medida resolve o caso sem depender de tempo fixo para o resto da vida.
    const retry = setTimeout(measure, 300);
    return () => {
      unsubscribe();
      clearTimeout(retry);
      measureSeq.current += 1;
    };
  }, [measure, step.id, transitioning]);

  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(
      `Passo ${index + 1} de ${total}. ${step.title}. ${step.body}`,
    );
  }, [index, step.body, step.title, total]);

  const cardBottomLimit = Math.max(0, overlayHeight - safeBottom);
  const spaceAbove = hole ? Math.max(0, hole.top - CARD_EDGE) : 0;
  const spaceBelow = hole ? Math.max(0, cardBottomLimit - hole.bottom - CARD_EDGE) : 0;
  const fitsAbove = !!hole && cardHeight > 0 && spaceAbove >= cardHeight + 8;
  const fitsBelow = !!hole && cardHeight > 0 && spaceBelow >= cardHeight + 8;
  const placeTop = fitsAbove || (!!hole && cardHeight > 0 && !fitsBelow && spaceAbove > spaceBelow);
  const cardTop = Math.min(
    Math.max(CARD_EDGE, (hole?.top ?? 0) - CARD_EDGE - cardHeight),
    Math.max(CARD_EDGE, cardBottomLimit - cardHeight),
  );
  const cardPosition = placeTop ? { top: cardTop } : { bottom: safeBottom + CARD_EDGE };

  // Último recurso: se o cartão ainda encostar no furo (tela muito curta/alvo
  // muito alto), o furo encolhe para o lado oposto ao cartão. Sem espaço nem
  // para um recorte mínimo, mostra o cartão sem furo.
  let visibleHole = hole;
  if (visibleHole && cardHeight > 0) {
    if (placeTop) {
      const cardBottom = cardTop + cardHeight;
      visibleHole =
        cardBottom + 8 < visibleHole.bottom - 24
          ? { ...visibleHole, top: Math.max(visibleHole.top, cardBottom + 8) }
          : null;
    } else {
      const cardTopEdge = cardBottomLimit - CARD_EDGE - cardHeight;
      visibleHole =
        cardTopEdge - 8 > visibleHole.top + 24
          ? { ...visibleHole, bottom: Math.min(visibleHole.bottom, cardTopEdge - 8) }
          : null;
    }
  }

  const isLast = index >= total - 1;
  const dimWidth = layout.width || windowWidth;
  const dimHeight = layout.height || windowHeight;
  const holeTop = visibleHole?.top ?? 0;
  const holeBottom = visibleHole?.bottom ?? 0;
  const holeLeft = visibleHole?.left ?? 0;
  const holeRight = visibleHole?.right ?? 0;
  const topHeight = Math.max(0, holeTop);
  const bottomHeight = Math.max(0, dimHeight - holeBottom);
  const leftWidth = Math.max(0, holeLeft);
  const rightWidth = Math.max(0, dimWidth - holeRight);
  const sideHeight = Math.max(0, holeBottom - holeTop);
  const topSolid =
    topHeight > 0 ? Math.min(1, Math.max(0, (topHeight - HOLE_FEATHER) / topHeight)) : 0;
  const bottomSolid = bottomHeight > 0 ? Math.min(1, Math.max(0, HOLE_FEATHER / bottomHeight)) : 0;
  const leftSolid =
    leftWidth > 0 ? Math.min(1, Math.max(0, (leftWidth - HOLE_FEATHER) / leftWidth)) : 0;
  const rightSolid = rightWidth > 0 ? Math.min(1, Math.max(0, HOLE_FEATHER / rightWidth)) : 0;

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    const next = { width: Math.round(width), height: Math.round(height) };
    setLayout((current) =>
      current.width === next.width && current.height === next.height ? current : next,
    );
    // A posição do overlay na janela só está pronta depois do layout.
    requestAnimationFrame(measure);
  };

  return (
    <View
      ref={overlayRef}
      collapsable={false}
      style={[StyleSheet.absoluteFill, { zIndex: 40, elevation: 40 }]}
      onLayout={onLayout}
      onStartShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
    >
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={StyleSheet.absoluteFill}
      >
        {visibleHole ? (
          <Svg width={dimWidth} height={dimHeight} style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id="tutorial-dim-top" x1="0" y1="0" x2="0" y2="1">
                <Stop offset={0} stopColor={DIM_RGB} stopOpacity={DIM_OPACITY} />
                <Stop offset={topSolid} stopColor={DIM_RGB} stopOpacity={DIM_OPACITY} />
                <Stop offset={1} stopColor={DIM_RGB} stopOpacity={0} />
              </LinearGradient>
              <LinearGradient id="tutorial-dim-bottom" x1="0" y1="0" x2="0" y2="1">
                <Stop offset={0} stopColor={DIM_RGB} stopOpacity={0} />
                <Stop offset={bottomSolid} stopColor={DIM_RGB} stopOpacity={DIM_OPACITY} />
                <Stop offset={1} stopColor={DIM_RGB} stopOpacity={DIM_OPACITY} />
              </LinearGradient>
              <LinearGradient id="tutorial-dim-left" x1="0" y1="0" x2="1" y2="0">
                <Stop offset={0} stopColor={DIM_RGB} stopOpacity={DIM_OPACITY} />
                <Stop offset={leftSolid} stopColor={DIM_RGB} stopOpacity={DIM_OPACITY} />
                <Stop offset={1} stopColor={DIM_RGB} stopOpacity={0} />
              </LinearGradient>
              <LinearGradient id="tutorial-dim-right" x1="0" y1="0" x2="1" y2="0">
                <Stop offset={0} stopColor={DIM_RGB} stopOpacity={0} />
                <Stop offset={rightSolid} stopColor={DIM_RGB} stopOpacity={DIM_OPACITY} />
                <Stop offset={1} stopColor={DIM_RGB} stopOpacity={DIM_OPACITY} />
              </LinearGradient>
            </Defs>
            {topHeight > 0 ? (
              <SvgRect
                x={0}
                y={0}
                width={dimWidth}
                height={topHeight}
                fill="url(#tutorial-dim-top)"
              />
            ) : null}
            {bottomHeight > 0 ? (
              <SvgRect
                x={0}
                y={holeBottom}
                width={dimWidth}
                height={bottomHeight}
                fill="url(#tutorial-dim-bottom)"
              />
            ) : null}
            {leftWidth > 0 && sideHeight > 0 ? (
              <SvgRect
                x={0}
                y={holeTop}
                width={leftWidth}
                height={sideHeight}
                fill="url(#tutorial-dim-left)"
              />
            ) : null}
            {rightWidth > 0 && sideHeight > 0 ? (
              <SvgRect
                x={holeRight}
                y={holeTop}
                width={rightWidth}
                height={sideHeight}
                fill="url(#tutorial-dim-right)"
              />
            ) : null}
          </Svg>
        ) : (
          <View style={[styles.dim, StyleSheet.absoluteFill]} />
        )}
      </View>

      <Appear travel={0} trigger={step.id} style={[styles.cardWrap, cardPosition]}>
        <View
          onLayout={(event) => {
            const next = Math.round(event.nativeEvent.layout.height);
            if (next > 0 && next !== cardHeight) {
              setCardHeight(next);
            }
          }}
          style={[
            styles.card,
            {
              backgroundColor: palette.surface,
              borderColor: palette.lineSubtle,
              shadowColor,
            },
          ]}
        >
          <Txt variant="label">{`Passo ${index + 1} de ${total}`}</Txt>
          <Text
            accessibilityRole="header"
            style={{ fontSize: 17, lineHeight: 22, fontWeight: '900', color: palette.ink }}
          >
            {step.title}
          </Text>
          <Text style={{ fontSize: 14, lineHeight: 20, color: palette.muted }}>{step.body}</Text>
          <View style={styles.actions}>
            <View style={styles.skipWrap}>
              <TextBtn onPress={onSkip} accessibilityLabel="Pular tutorial">
                Pular tutorial
              </TextBtn>
            </View>
            <Btn tone="primary" disabled={transitioning} onPress={isLast ? onFinish : onNext}>
              {isLast ? 'Concluir' : 'Próximo'}
            </Btn>
          </View>
        </View>
      </Appear>
    </View>
  );
}

const styles = StyleSheet.create({
  dim: {
    position: 'absolute',
    backgroundColor: DIM_COLOR,
  },
  cardWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
  },
  card: {
    borderRadius: 18,
    borderWidth: 1.5,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
    gap: 5,
    shadowOpacity: 0.2,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  actions: {
    marginTop: 4,
    gap: 2,
  },
  skipWrap: {
    alignItems: 'center',
  },
});
