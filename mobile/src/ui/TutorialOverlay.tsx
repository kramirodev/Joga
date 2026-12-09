import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';

import { useTheme } from '../state/context';
import type { TutorialStep } from '../state/tutorial';
import { Appear } from './Appear';
import { Btn, TextBtn, Txt } from './kit';
import { Text } from './text';
import { shadowColor } from './theme';
import {
  measureTutorialAnchors,
  subscribeTutorialAnchors,
  type TutorialAnchorRect,
} from './tutorialAnchors';

/** Respiro entre o alvo e o furo/anel do spotlight. */
const SPOTLIGHT_PAD = 6;
/** Margem do cartão em relação às bordas do overlay. */
const CARD_EDGE = 12;
const DIM_COLOR = 'rgba(23,25,27,.52)';

/**
 * Overlay do tutorial guiado.
 *
 * Não é `Modal`: fica no nível do `Shell`, cobre a tela e absorve os toques
 * (a única saída é o botão do cartão). O alvo é medido em coordenadas de
 * janela e convertido para o box do overlay; sem alvo válido, o cartão aparece
 * sem furo. Nenhuma animação além do fade do `Appear` (≤100 ms com redução de
 * movimento).
 */
export function TutorialOverlay({
  step,
  index,
  total,
  statusInset,
  bottomInset,
  transitioning,
  onNext,
  onFinish,
  onSkip,
}: {
  step: TutorialStep;
  index: number;
  total: number;
  statusInset: number;
  bottomInset: number;
  /** Transição de tela em andamento: ainda não mede e não deixa avançar. */
  transitioning: boolean;
  onNext: () => void;
  onFinish: () => void;
  onSkip: () => void;
}) {
  const { palette } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [cardHeight, setCardHeight] = useState(0);
  const [rectState, setRectState] = useState<{
    key: string;
    value: TutorialAnchorRect | null;
  }>({ key: '', value: null });
  const measureSeq = useRef(0);
  const rectKey = `${step.id}:${transitioning ? 'transition' : 'idle'}`;
  // Troca de passo/transição invalida a medida anterior sem setState síncrono.
  const rect = rectState.key === rectKey ? rectState.value : null;

  const measure = useCallback(() => {
    const seq = ++measureSeq.current;
    const key = rectKey;
    void measureTutorialAnchors(step.anchors).then((rects) => {
      if (measureSeq.current === seq) {
        setRectState({ key, value: rects[0] ?? null });
      }
    });
  }, [rectKey, step.anchors]);

  useEffect(() => {
    if (transitioning) {
      return;
    }
    measure();
    const unsubscribe = subscribeTutorialAnchors(measure);
    // A tela nova pode montar o alvo depois da transição; uma segunda medida
    // resolve o caso sem depender de tempo fixo para o resto da vida.
    const retry = setTimeout(measure, 260);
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

  const overlayWidth = size.width || windowWidth;
  // A área útil (furo e cartão) termina acima da tab bar para o cartão não
  // sentar sobre a navegação; o escurecimento cobre a tela inteira.
  const areaHeight = Math.max(0, size.height - bottomInset);
  const windowTop = rect ? rect.y - statusInset : 0;
  const visible = !!rect && areaHeight > 0 && windowTop + rect.height > 0 && windowTop < areaHeight;

  const holeTop = rect && visible ? Math.max(0, windowTop - SPOTLIGHT_PAD) : 0;
  const hole =
    rect && visible
      ? {
          top: holeTop,
          bottom: Math.min(
            areaHeight,
            // Alvo muito alto (ex.: cartão do perfil) tem o furo limitado para
            // sobrar espaço para o cartão sem cobrir o próprio alvo.
            holeTop + Math.max(160, areaHeight * 0.45),
            windowTop + rect.height + SPOTLIGHT_PAD,
          ),
          left: Math.max(0, rect.x - SPOTLIGHT_PAD),
          right: Math.min(overlayWidth, rect.x + rect.width + SPOTLIGHT_PAD),
        }
      : null;

  // O cartão ocupa o maior espaço livre acima/abaixo do alvo. Sem alvo, ou
  // antes da primeira medição, fica no rodapé.
  const spaceAbove = hole ? Math.max(0, hole.top - CARD_EDGE) : 0;
  const spaceBelow = hole ? Math.max(0, areaHeight - hole.bottom - CARD_EDGE) : 0;
  const fitsAbove = !!hole && cardHeight > 0 && spaceAbove >= cardHeight + 8;
  const fitsBelow = !!hole && cardHeight > 0 && spaceBelow >= cardHeight + 8;
  const placeTop = fitsAbove || (!!hole && cardHeight > 0 && !fitsBelow && spaceAbove > spaceBelow);
  const cardPosition = placeTop
    ? { top: Math.max(CARD_EDGE, (hole?.top ?? 0) - CARD_EDGE - cardHeight) }
    : { bottom: bottomInset + CARD_EDGE };

  const isLast = index >= total - 1;
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((current) =>
      current.width === Math.round(width) && current.height === Math.round(height)
        ? current
        : { width: Math.round(width), height: Math.round(height) },
    );
  };

  return (
    <View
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
        {hole ? (
          <>
            <View style={[styles.dim, { top: 0, left: 0, right: 0, height: hole.top }]} />
            <View style={[styles.dim, { top: hole.bottom, left: 0, right: 0, bottom: 0 }]} />
            <View
              style={[
                styles.dim,
                { top: hole.top, left: 0, width: hole.left, height: hole.bottom - hole.top },
              ]}
            />
            <View
              style={[
                styles.dim,
                {
                  top: hole.top,
                  left: hole.right,
                  right: 0,
                  height: hole.bottom - hole.top,
                },
              ]}
            />
            <View
              style={[
                styles.ring,
                {
                  top: hole.top,
                  left: hole.left,
                  width: Math.max(0, hole.right - hole.left),
                  height: Math.max(0, hole.bottom - hole.top),
                  borderColor: palette.lime,
                },
              ]}
            />
          </>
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
            <TextBtn onPress={onSkip} accessibilityLabel="Pular tutorial">
              Pular tutorial
            </TextBtn>
            <View style={{ flex: 1 }} />
            <Btn
              tone="primary"
              block={false}
              disabled={transitioning}
              onPress={isLast ? onFinish : onNext}
            >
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
  ring: {
    position: 'absolute',
    borderWidth: 2,
    borderRadius: 14,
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
});
