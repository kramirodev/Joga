import { useEffect, useRef, type ComponentRef, type PropsWithChildren } from 'react';
import { type StyleProp, View, type ViewStyle } from 'react-native';

/**
 * Registro de alvos do tutorial.
 *
 * As telas continuam montadas na pilha, então um `TutorialAnchor` pode
 * registrar um id que não está visível. Quem decide é a medição: só vale o
 * retângulo com área dentro da janela. Sem alvo, o tutorial mostra o cartão
 * sem spotlight.
 */
export type TutorialAnchorRect = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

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

/** Mede as âncoras na ordem de preferência e devolve a primeira com área. */
export async function measureTutorialAnchors(
  ids: readonly string[],
  timeoutMs = 250,
): Promise<TutorialAnchorRect[]> {
  const measured = await Promise.all(
    ids.map((id) => {
      const node = nodes.get(id);
      if (!node) {
        return Promise.resolve<TutorialAnchorRect | null>(null);
      }
      return new Promise<TutorialAnchorRect | null>((resolve) => {
        let settled = false;
        const finish = (value: TutorialAnchorRect | null) => {
          if (settled) {
            return;
          }
          settled = true;
          resolve(value);
        };
        const timer = setTimeout(() => finish(null), timeoutMs);
        node.measureInWindow((x, y, width, height) => {
          clearTimeout(timer);
          finish(width > 0 && height > 0 ? { id, x, y, width, height } : null);
        });
      });
    }),
  );
  return measured.filter((rect): rect is TutorialAnchorRect => rect !== null);
}
