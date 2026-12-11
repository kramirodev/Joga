/**
 * Exibição de elo em 4 subdivisões (ADR de progressão visual).
 *
 * O backend expõe `division` e `progress` (0..1 dentro da faixa do elo). O app
 * converte para 100 pontos por subdivisão — IV → III → II → I — e 400 por elo.
 * MMR bruto nunca é exibido. Sem `progress`, mostra só o nome do elo; com
 * `provisional`, mostra "EM COLOCAÇÃO" sem subdivisão. No ranking, elo,
 * subdivisão e OP vêm prontos do servidor (`rankingEntryDisplay`).
 */
export type EloKey = 'iniciado' | 'competidor' | 'campeao' | 'coroado' | 'lenda';

export const ELO_ORDER: EloKey[] = ['iniciado', 'competidor', 'campeao', 'coroado', 'lenda'];

export const ELO_LABEL: Record<EloKey, string> = {
  iniciado: 'INICIADO',
  competidor: 'COMPETIDOR',
  campeao: 'CAMPEÃO',
  coroado: 'COROADO',
  lenda: 'LENDA',
};

/**
 * O perfil próprio recebe a divisão em inglês (`BRONZE`…`DIAMOND`), mas o
 * snapshot público devolve o mesmo dado já rotulado em pt-BR (`PRATA`, `OURO`…).
 * Os dois formatos, mais os nomes novos do elo, convergem para a mesma chave.
 */
const DIVISION_TO_ELO: Record<string, EloKey> = {
  BRONZE: 'iniciado',
  SILVER: 'competidor',
  GOLD: 'campeao',
  PLATINUM: 'coroado',
  DIAMOND: 'lenda',
  PRATA: 'competidor',
  OURO: 'campeao',
  PLATINA: 'coroado',
  DIAMANTE: 'lenda',
  INICIADO: 'iniciado',
  COMPETIDOR: 'competidor',
  CAMPEAO: 'campeao',
  CAMPEÃO: 'campeao',
  COROADO: 'coroado',
  LENDA: 'lenda',
};

const SUBDIVISIONS = ['IV', 'III', 'II', 'I'] as const;
export const ELO_POINTS_PER_SUBDIVISION = 100;
export const ELO_POINTS_PER_ELO = 400;

export type EloDisplay = {
  elo: EloKey | null;
  eloLabel: string;
  subdivision: (typeof SUBDIVISIONS)[number] | null;
  /** Rótulo final: "COROADO III" ou "EM COLOCAÇÃO". */
  label: string;
  /** Pontos dentro da subdivisão (0..99) — a barra reflete isso. */
  pointsInSubdivision: number | null;
  /** Pontos totais dentro do elo (0..399). */
  points: number | null;
  /** Percentual da subdivisão (0..100). */
  barPercent: number | null;
};

export function eloForDivision(division: string | null | undefined): EloKey | null {
  if (!division) {
    return null;
  }
  const key = division.trim().toUpperCase();
  if (key === 'PROVISIONAL' || key === 'PROVISÓRIO' || key === 'PROVISORIO') {
    return null;
  }
  return DIVISION_TO_ELO[key] ?? null;
}

export function eloFromPoints(
  division: string | null | undefined,
  points: number | null | undefined,
  provisional = false,
): EloDisplay {
  if (provisional) {
    return {
      elo: null,
      eloLabel: 'EM COLOCAÇÃO',
      subdivision: null,
      label: 'EM COLOCAÇÃO',
      pointsInSubdivision: null,
      points: null,
      barPercent: null,
    };
  }
  const start = eloForDivision(division);
  if (!start) {
    return {
      elo: null,
      eloLabel: division?.trim().toUpperCase() || '—',
      subdivision: null,
      label: division?.trim().toUpperCase() || '—',
      pointsInSubdivision: null,
      points: null,
      barPercent: null,
    };
  }
  if (points == null || !Number.isFinite(points)) {
    return {
      elo: start,
      eloLabel: ELO_LABEL[start],
      subdivision: null,
      label: ELO_LABEL[start],
      pointsInSubdivision: null,
      points: null,
      barPercent: null,
    };
  }
  let index = ELO_ORDER.indexOf(start);
  let remaining = Math.max(0, Math.round(points));
  // 400 pontos sobem um elo, exceto no topo (Lenda): lá a barra fecha em 100%
  // sem inventar um elo seguinte.
  while (remaining >= ELO_POINTS_PER_ELO && index < ELO_ORDER.length - 1) {
    remaining -= ELO_POINTS_PER_ELO;
    index += 1;
  }
  const atTop = index === ELO_ORDER.length - 1;
  if (atTop) {
    remaining = Math.min(remaining, ELO_POINTS_PER_ELO - 1);
  }
  const subIndex = Math.min(3, Math.floor(remaining / ELO_POINTS_PER_SUBDIVISION));
  const subdivision = SUBDIVISIONS[subIndex];
  const pointsInSubdivision = atTop
    ? Math.min(ELO_POINTS_PER_SUBDIVISION, remaining - subIndex * ELO_POINTS_PER_SUBDIVISION)
    : remaining - subIndex * ELO_POINTS_PER_SUBDIVISION;
  const elo = ELO_ORDER[index];
  return {
    elo,
    eloLabel: ELO_LABEL[elo],
    subdivision,
    label: `${ELO_LABEL[elo]} ${subdivision}`,
    pointsInSubdivision,
    points: remaining,
    barPercent:
      atTop && remaining >= ELO_POINTS_PER_ELO - 1
        ? 100
        : Math.max(0, Math.min(100, pointsInSubdivision)),
  };
}

/** `progress` é 0..1 na faixa do elo; converte para os 400 pontos visuais. */
export function eloFromProgress(
  division: string | null | undefined,
  progress: number | null | undefined,
  provisional = false,
): EloDisplay {
  const points =
    progress == null || !Number.isFinite(progress)
      ? null
      : Math.max(0, Math.min(1, progress)) * ELO_POINTS_PER_ELO;
  return eloFromPoints(division, points, provisional);
}

/** O servidor manda a subdivisão como 1 = I … 4 = IV. */
const SUBDIVISION_BY_NUMBER: Record<number, (typeof SUBDIVISIONS)[number]> = {
  1: 'I',
  2: 'II',
  3: 'III',
  4: 'IV',
};

export type RankingEntryDisplay = {
  /** "COROADO II" ou "LENDA"; `null` na leitura legada por divisão. */
  eloLabel: string | null;
  /** "130 OP"; `null` quando o servidor não trouxe estado de OP. */
  opLabel: string | null;
  /** `op=0` e `elo` ausente: jogador antigo, exibido pela divisão legada. */
  legacy: boolean;
};

/**
 * Linha do ranking (ADR 0092 §2.11): elo + subdivisão e OP vêm do servidor.
 * Nunca derivamos OP de MMR nem inventamos elo: sem estado de OP (`op=0` e
 * `elo=null`) a tela mantém a leitura legada por `division`.
 */
export function rankingEntryDisplay(input: {
  op: number | null | undefined;
  elo: string | null | undefined;
  subdivision: number | null | undefined;
  inLegend: boolean | null | undefined;
}): RankingEntryDisplay {
  const op = input.op != null && Number.isFinite(input.op) ? Math.trunc(input.op) : null;
  const key = eloForDivision(input.elo);
  const inLegend = input.inLegend === true;
  const legacy = (op == null || op === 0) && key === null && !inLegend;

  let eloLabel: string | null = null;
  if (inLegend) {
    eloLabel = ELO_LABEL.lenda;
  } else if (key) {
    const subdivision =
      input.subdivision != null ? SUBDIVISION_BY_NUMBER[Math.trunc(input.subdivision)] : null;
    eloLabel = subdivision && key !== 'lenda' ? `${ELO_LABEL[key]} ${subdivision}` : ELO_LABEL[key];
  }

  return {
    eloLabel,
    opLabel: legacy || op == null ? null : `${op} OP`,
    legacy,
  };
}
