import { cardThemeName } from './themes.ts';

/**
 * Regras puras do card do perfil. O `ProfileCard` só desenha; variante,
 * proporção 4:5 e textos do tema ficam aqui para o teste em Node cobrir a
 * diferença entre `own` e `shared`.
 */

export type ProfileCardVariant = 'own' | 'shared';

/** Desenho de referência: 360×450 = 4:5. */
export const PROFILE_CARD_DESIGN_WIDTH = 360;
export const PROFILE_CARD_DESIGN_HEIGHT = 450;
export const PROFILE_CARD_ASPECT_RATIO = 4 / 5;

/** Coluna sem dado real; nunca preenchemos com número inventado. */
export const PROFILE_CARD_EMPTY_VALUE = 'Vazio';

export const PROFILE_CARD_CHECKIN_LABEL = 'Check-in';
export const PROFILE_CARD_SEE_ALL_LABEL = 'Ver todas →';
export const PROFILE_CARD_BADGE_EMPTY_LABEL = 'Nenhuma insígnia equipada';

/** Altura 4:5 da largura disponível; 1080 → 1350. */
export function profileCardHeightForWidth(width: number): number {
  const safe = Number.isFinite(width) && width > 0 ? width : PROFILE_CARD_DESIGN_WIDTH;
  return Math.round(safe * (PROFILE_CARD_DESIGN_HEIGHT / PROFILE_CARD_DESIGN_WIDTH));
}

/** Topo direito: "TEMPORADA 4" quando o rótulo traz T4; senão usa o rótulo. */
export function profileCardSeasonBadge(seasonLabel: string | null | undefined): string {
  const clean = (seasonLabel ?? '').trim();
  if (!clean) {
    return 'TEMPORADA';
  }
  const match = clean.match(/^T\s*(\d+)/i);
  return match ? `TEMPORADA ${match[1]}` : clean.toUpperCase();
}

/** Rodapé do card: nome do tema atual, inclusive `sem-arte`. */
export function profileCardThemeLabel(themeId: string | null | undefined): string {
  return cardThemeName(themeId).toUpperCase();
}

/** Resumo de insígnias da variante `own`. */
export function profileCardBadgeSummary(
  badgeCount: number | null | undefined,
  equipped: number,
): string {
  if (badgeCount != null && badgeCount > 0) {
    return `${badgeCount} ${badgeCount === 1 ? 'insígnia conquistada' : 'insígnias conquistadas'}`;
  }
  if (equipped > 0) {
    return `${equipped} ${equipped === 1 ? 'insígnia equipada' : 'insígnias equipadas'}`;
  }
  return PROFILE_CARD_BADGE_EMPTY_LABEL;
}

export type ProfileCardChrome = {
  /** "Nenhuma insígnia equipada" (ou a contagem); só no `own`. */
  badgeSummary: string | null;
  /** "Check-in 92%"; só no `own`. */
  checkin: string | null;
  /** "0 ingressos na carteira"; só no `own`. */
  wallet: string | null;
  /** "Ver todas →"; só no `own`. */
  seeAll: string | null;
};

/**
 * Textos que existem apenas na aba do próprio perfil. `shared` devolve tudo
 * `null`, garantindo que card compartilhável e perfil observado não os exibam.
 */
export function profileCardChrome(
  variant: ProfileCardVariant,
  input: {
    badgeSummary: string;
    presence: string;
    walletLine: string;
  },
): ProfileCardChrome {
  if (variant === 'shared') {
    return { badgeSummary: null, checkin: null, wallet: null, seeAll: null };
  }
  return {
    badgeSummary: input.badgeSummary,
    checkin: `${PROFILE_CARD_CHECKIN_LABEL} ${input.presence}`,
    wallet: input.walletLine.trim() || null,
    seeAll: PROFILE_CARD_SEE_ALL_LABEL,
  };
}

export type ProfileCardMetric = {
  label: string;
  value: string;
};

/**
 * Três colunas do card. Valor ausente vira "Vazio"; não derivamos vitórias de
 * sequência nem preenchemos presença que o contrato não devolveu.
 */
export function profileCardMetrics(input: {
  record: number | null | undefined;
  wins: number | null | undefined;
  presence: string | null | undefined;
}): ProfileCardMetric[] {
  const matches = input.record != null ? String(input.record) : PROFILE_CARD_EMPTY_VALUE;
  const presence = input.presence?.trim() || PROFILE_CARD_EMPTY_VALUE;
  const winRate =
    input.record != null && input.record > 0 && input.wins != null
      ? `${Math.round((input.wins / input.record) * 100)}%`
      : PROFILE_CARD_EMPTY_VALUE;
  return [
    { label: 'Partidas', value: matches },
    { label: 'Presença', value: presence },
    { label: 'Vitórias', value: winRate },
  ];
}
