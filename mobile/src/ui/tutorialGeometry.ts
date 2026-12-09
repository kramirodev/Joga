/**
 * Geometria do spotlight (pura, sem React Native).
 *
 * O overlay mede a si mesmo e cada âncora em coordenadas de janela; aqui as
 * âncoras viram coordenadas locais do overlay e o furo é recortado para a área
 * útil (acima da tab bar). Alvo fora da janela/área ou sem tamanho = sem furo.
 */
export type TutorialRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type TutorialHole = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function tutorialHoleRect(
  overlay: TutorialRect,
  anchor: TutorialRect,
  usableHeight: number,
  pad = 6,
): TutorialHole | null {
  if (overlay.width <= 0 || overlay.height <= 0 || usableHeight <= 0) {
    return null;
  }
  if (anchor.width <= 0 || anchor.height <= 0) {
    return null;
  }

  const left = anchor.x - overlay.x;
  const top = anchor.y - overlay.y;
  const right = left + anchor.width;
  const bottom = top + anchor.height;

  // Precisa aparecer na janela e na área útil (acima da tab bar).
  if (right <= 0 || left >= overlay.width || bottom <= 0 || top >= usableHeight) {
    return null;
  }

  const gap = Math.max(0, pad);
  const hole = {
    left: clamp(left - gap, 0, overlay.width),
    top: clamp(top - gap, 0, usableHeight),
    right: clamp(right + gap, 0, overlay.width),
    bottom: clamp(bottom + gap, 0, usableHeight),
  };
  if (hole.right - hole.left < 1 || hole.bottom - hole.top < 1) {
    return null;
  }
  return hole;
}
