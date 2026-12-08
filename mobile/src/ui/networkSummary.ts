import type { NetworkPassOnly, NetworkSummary, NetworkWindowDays } from '../api/types';
import { formatDateShort } from './datetime.ts';

/** Leitura do resumo da rede: `available` manda antes de qualquer número. */

export const NETWORK_WINDOWS: NetworkWindowDays[] = [7, 30];

export type NetworkPassState =
  'available' | 'pass_required' | 'insufficient_sample' | 'unavailable';

export function networkWindowLabel(days: NetworkWindowDays | number): string {
  return `${days} dias`;
}

/** Banda horária vem do servidor (`madrugada`, `manhã`...), sem horas inventadas. */
export function networkBandLabel(band: string): string {
  const clean = band.trim();
  if (!clean) {
    return 'Faixa';
  }
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function networkLevelLabel(level: string): string {
  const clean = level.trim();
  if (!clean) {
    return '—';
  }
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/** Cidade/UF só aparecem quando o servidor devolve os dois campos. */
export function networkLocationLabel(city: string | null, state: string | null): string | null {
  const parts = [city?.trim(), state?.trim()].filter((item): item is string => Boolean(item));
  return parts.length ? parts.join(' · ') : null;
}

function parseDateOnly(value: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value?.trim() ?? '');
  if (!match) {
    return null;
  }
  const [, year, month, day] = match;
  return new Date(Number(year), Number(month) - 1, Number(day));
}

/**
 * `updated_on` é uma data local (YYYY-MM-DD), não um instante. Montar o Date
 * pelos componentes evita o deslocamento de fuso de `new Date('2026-12-08')`.
 */
export function networkDateLabel(value: string | null | undefined): string {
  const date = parseDateOnly(value);
  if (!date) {
    return '—';
  }
  const label = formatDateShort(date);
  return label || '—';
}

/** Dia do mês para o rótulo compacto das barras de movimento. */
export function networkDayNumber(value: string | null | undefined): string {
  const date = parseDateOnly(value);
  return date ? String(date.getDate()) : '';
}

/** Motivo honesto, sem expor código cru em inglês. */
export function networkReasonCopy(reason: string | null | undefined): string {
  if (reason === 'insufficient_sample') {
    return 'Amostra insuficiente nesta janela.';
  }
  if (reason === 'pass_required') {
    return 'Disponível no Passe de Elite.';
  }
  return 'Resumo indisponível nesta janela.';
}

export function networkPassState(passOnly: NetworkPassOnly | null | undefined): NetworkPassState {
  if (!passOnly || !passOnly.available) {
    if (passOnly?.reason === 'pass_required') {
      return 'pass_required';
    }
    if (passOnly?.reason === 'insufficient_sample') {
      return 'insufficient_sample';
    }
    return 'unavailable';
  }
  return 'available';
}

/**
 * Texto da amostra. Sempre usa os números do servidor; quando o painel não
 * abriu, explica o mínimo por quadra em vez de exibir zero como resultado.
 */
export function networkSampleCopy(summary: NetworkSummary): string {
  const window = networkWindowLabel(summary.window_days);
  if (summary.available) {
    const records = summary.sample_size === 1 ? 'registro' : 'registros';
    return `${summary.sample_size} ${records} na amostra de ${window}.`;
  }
  const records = summary.sample_size === 1 ? 'registro' : 'registros';
  return `${summary.sample_size} ${records} na janela de ${window}; nenhuma quadra atingiu o mínimo de ${summary.minimum_sample}.`;
}

export function networkMovementTotals(points: { matches: number; lobbies: number }[]): {
  matches: number;
  lobbies: number;
} {
  return points.reduce(
    (total, point) => ({
      matches: total.matches + point.matches,
      lobbies: total.lobbies + point.lobbies,
    }),
    { matches: 0, lobbies: 0 },
  );
}

/** `occupancy_rate` é fração 0–1 do contrato. Devolve `null` para valor inválido. */
export function networkOccupancyPercent(rate: number): number | null {
  if (!Number.isFinite(rate)) {
    return null;
  }
  return Math.round(Math.max(0, Math.min(1, rate)) * 100);
}

/** Primeira quadra mais forte só existe quando o bloco pago está liberado. */
export function networkStrongestLead(summary: NetworkSummary): string | null {
  if (!summary.pass_only.available) {
    return null;
  }
  const strongest = summary.pass_only.strongest_courts?.[0];
  return strongest?.name?.trim() || null;
}
