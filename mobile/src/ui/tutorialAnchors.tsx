import { useEffect, useRef, type ComponentRef, type PropsWithChildren } from 'react';
import { type StyleProp, View, type ViewStyle } from 'react-native';

import type { TutorialRect } from './tutorialGeometry';

/**
 * Registro de alvos do tutorial.
 *
 * As telas continuam montadas na pilha, então um `TutorialAnchor` pode
 * registrar um id de uma tela que está atrás. A visibilidade é decidida pela
 * conversão para o overlay (rota ativa + retângulo dentro da área útil); sem
 * alvo válido, o tutorial mostra o cartão sem spotlight.
 */
export type TutorialAnchorRect = TutorialRect & { id: string };

type AnchorNode = ComponentRef<typeof View>;

const nodes = new Map<string, AnchorNode>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeTutorialAnchors(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function TutorialAnchor({
  id,
  style,
  children,
}: PropsWithChildren<{ id: string; style?: StyleProp<ViewStyle> }>) {
  const ref = useRef<AnchorNode>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    nodes.set(id, node);
    emit();
    return () => {
      if (nodes.get(id) === node) {
        nodes.delete(id);
        emit();
      }
    };
  }, [id]);

  return (
    // No Android, uma View sem estilo próprio pode ser achatada e perder a
    // medição; `collapsable={false}` garante um nó real para `measureInWindow`.
    <View ref={ref} collapsable={false} style={style}>
      {children}
    </View>
  );
}

/** `measureInWindow` com timeout: nó desanexado nunca deixa a promessa presa. */
function measureInWindow(node: AnchorNode, timeoutMs: number): Promise<TutorialRect | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: TutorialRect | null) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    node.measureInWindow((x, y, width, height) => {
      clearTimeout(timer);
      finish(width > 0 && height > 0 ? { x, y, width, height } : null);
    });
  });
}

/** Mede o próprio container do overlay (origem da conversão das âncoras). */
export function measureTutorialView(
  node: AnchorNode | null,
  timeoutMs = 250,
): Promise<TutorialRect | null> {
  return node ? measureInWindow(node, timeoutMs) : Promise.resolve(null);
}

/** Mede as âncoras na ordem de preferência; a primeira válida vence no overlay. */
export async function measureTutorialAnchors(
  ids: readonly string[],
  timeoutMs = 250,
): Promise<TutorialAnchorRect[]> {
  const measured = await Promise.all(
    ids.map(async (id) => {
      const node = nodes.get(id);
      if (!node) {
        return null;
      }
      const rect = await measureInWindow(node, timeoutMs);
      return rect ? { id, ...rect } : null;
    }),
  );
  return measured.filter((rect): rect is TutorialAnchorRect => rect !== null);
}
