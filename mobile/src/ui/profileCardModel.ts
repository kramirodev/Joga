import { ELO_LABEL, eloForDivision } from '../state/elo.ts';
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
export const PROFILE_CARD_EMPTY_VALUE = '—';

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

/**
 * Posição geral do jogador no servidor, compacta no rodapé do card.
 * `position` nulo nunca vira número: em colocação mostra "EM COLOCAÇÃO" e,
 * sem estado de ranking, não mostra nada.
 */
export function profileCardPositionLabel(input: {
  position: number | null | undefined;
  inPlacement: boolean | null | undefined;
}): string | null {
  if (input.position != null && Number.isFinite(input.position)) {
    return `#${Math.trunc(input.position)} GERAL`;
  }
  if (input.inPlacement === true) {
    return 'EM COLOCAÇÃO';
  }
  return null;
}

const SUBDIVISION_LABELS: Record<number, string> = { 1: 'I', 2: 'II', 3: 'III', 4: 'IV' };
const PLACEMENT_MATCHES_TOTAL = 5;

export type ProfileCardEloBlock = {
  /** "COMPETIDOR III", "LENDA" ou "EM COLOCAÇÃO (N/5)". */
  title: string;
  /** Número de OP como texto; `—` na colocação e `null` quando não veio. */
  op: string | null;
};

/**
 * Bloco "SEU ELO": usa o estado canônico do servidor (`elo`, `subdivision`,
 * `in_legend`, `in_placement`, `op`) e só recorre ao rótulo legado quando o
 * contrato novo não veio. Nunca deriva OP de MMR/RD nem subdivisão de progresso.
 */
export function profileCardEloBlock(input: {
  fallbackLabel: string | null | undefined;
  elo: string | null | undefined;
  subdivision: number | null | undefined;
  op: number | null | undefined;
  inPlacement: boolean | null | undefined;
  placementMatchesPlayed: number | null | undefined;
  inLegend: boolean | null | undefined;
}): ProfileCardEloBlock {
  const inPlacement = input.inPlacement === true;
  let title: string;
  if (inPlacement) {
    const played =
      input.placementMatchesPlayed != null && Number.isFinite(input.placementMatchesPlayed)
        ? Math.max(0, Math.min(PLACEMENT_MATCHES_TOTAL, Math.trunc(input.placementMatchesPlayed)))
        : null;
    title = played != null ? `EM COLOCAÇÃO (${played}/5)` : 'EM COLOCAÇÃO';
  } else if (input.inLegend === true) {
    title = 'LENDA';
  } else {
    const key = eloForDivision(input.elo);
    const subdivision =
      input.subdivision != null ? SUBDIVISION_LABELS[Math.trunc(input.subdivision)] : null;
    if (key) {
      title = subdivision && key !== 'lenda' ? `${ELO_LABEL[key]} ${subdivision}` : ELO_LABEL[key];
    } else {
      title = input.fallbackLabel?.trim() || 'SEM COLOCAÇÃO';
    }
  }
  const op = inPlacement
    ? '—'
    : input.op != null && Number.isFinite(input.op)
      ? String(Math.trunc(input.op))
      : null;
  return { title, op };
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
}; /**
 * Três colunas do card. Valor ausente vira "—"; não derivamos vitórias de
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
