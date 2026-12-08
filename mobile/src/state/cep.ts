/**
 * Regras puras da busca por CEP: máscara, validação, copy humana dos erros,
 * rótulos de precisão/fonte e histórico local (máximo de 3).
 *
 * A resolução e o rate limit ficam no servidor. O app não inventa cidade nem
 * completa o endereço quando o CEP não resolve.
 */

import type { PostalCode } from '../api/types';

export const CEP_DIGITS = 8;
export const CEP_HISTORY_LIMIT = 3;

export type CepHistoryEntry = {
  postal_code: string;
  city: string;
  state: string;
};

/** Só os números, sem máscara e sem passar de 8 dígitos. */
export function cepDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '').slice(0, CEP_DIGITS);
}

/** Aplica a máscara 00000-000 enquanto o usuário digita. */
export function formatCep(value: string | null | undefined): string {
  const digits = cepDigits(value);
  return digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
}

/** CEP só é buscável com os 8 dígitos preenchidos. */
export function isCepComplete(value: string | null | undefined): boolean {
  return cepDigits(value).length === CEP_DIGITS;
}

/** Cidade e UF juntas, sem inventar a parte ausente. */
export function cityStateLabel(
  city: string | null | undefined,
  state: string | null | undefined,
): string {
  const cleanCity = (city ?? '').trim();
  const cleanState = (state ?? '').trim().toUpperCase();
  if (cleanCity && cleanState) {
    return `${cleanCity} · ${cleanState}`;
  }
  return cleanCity || cleanState || '—';
}

type PrecisionInput = Pick<PostalCode, 'precision'> | string | null | undefined;

function precisionValue(input: PrecisionInput): string {
  if (input === null || input === undefined) {
    return '';
  }
  return (typeof input === 'string' ? input : (input.precision ?? '')).trim().toLowerCase();
}

/** Precisão em linguagem simples, sem prometer exatidão que o CEP não tem. */
export function precisionLabel(input: PrecisionInput): string {
  switch (precisionValue(input)) {
    case 'street':
      return 'Rua e bairro';
    case 'approximate':
      return 'Aproximada';
    case 'unresolved':
      return 'Sem localização exata';
    default:
      return 'Não informada';
  }
}

/** Fonte apresentada de forma curta; valores desconhecidos não viram código cru. */
export function sourceLabel(source: string | null | undefined): string {
  const clean = (source ?? '').trim();
  if (!clean) {
    return 'Não informada';
  }
  if (clean.toLowerCase() === 'brasilapi') {
    return 'BrasilAPI';
  }
  return clean;
}

/** `unresolved` não posiciona a fila; o CTA de região fica indisponível. */
export function canUseCepRegion(result: PostalCode | null): boolean {
  if (!result || (result.precision ?? '').toLowerCase() === 'unresolved') {
    return false;
  }
  return result.latitude !== null && result.longitude !== null;
}

export type CepErrorKind =
  | 'invalid'
  | 'not_found'
  | 'rate_limited'
  | 'provider'
  | 'network'
  | 'unauthorized'
  | 'locked'
  | 'unresolved'
  | 'unknown';

export type CepErrorCopy = {
  kind: CepErrorKind;
  title: string;
  message: string;
  canRetry: boolean;
  retryAfterSeconds: number | null;
};

export type CepFailureInput = {
  status?: number | null;
  code?: string | null;
  retryAfterSeconds?: number | null;
};

function retrySeconds(value: number | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const seconds = Math.ceil(Number(value));
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

function waitCopy(seconds: number | null): string {
  if (seconds === null) {
    return 'Aguarde alguns instantes e tente novamente.';
  }
  return `Aguarde ${seconds} ${seconds === 1 ? 'segundo' : 'segundos'} e tente novamente.`;
}

function isLocked(input: CepFailureInput, code: string): boolean {
  return (
    input.status === 403 ||
    ['forbidden', 'season_pass_required', 'pass_required', 'elite_required'].includes(code)
  );
}

/** Copy de erro do `GET /geo/postal-codes`; nenhuma mensagem mostra código técnico. */
export function cepLookupError(input: CepFailureInput = {}): CepErrorCopy {
  const code = (input.code ?? '').trim().toLowerCase();
  const seconds = retrySeconds(input.retryAfterSeconds);

  if (isLocked(input, code)) {
    return {
      kind: 'locked',
      title: 'Passe de Elite necessário',
      message: 'A busca por CEP faz parte do Passe de Elite.',
      canRetry: false,
      retryAfterSeconds: null,
    };
  }

  if (input.status === 429 || code === 'rate_limited') {
    return {
      kind: 'rate_limited',
      title: 'Muitas buscas em pouco tempo',
      message: waitCopy(seconds),
      canRetry: true,
      retryAfterSeconds: seconds,
    };
  }

  if (input.status === 404 || code === 'postal_code_not_found') {
    return {
      kind: 'not_found',
      title: 'CEP não encontrado',
      message: 'Confira os 8 números e tente outro CEP.',
      canRetry: false,
      retryAfterSeconds: null,
    };
  }

  if (input.status === 400 || code === 'invalid_postal_code' || code === 'invalid_cep') {
    return {
      kind: 'invalid',
      title: 'CEP inválido',
      message: 'Digite os 8 números do CEP, como 20541-004.',
      canRetry: false,
      retryAfterSeconds: null,
    };
  }

  if (
    input.status === 502 ||
    input.status === 503 ||
    input.status === 504 ||
    ['geocoding_provider_error', 'geocoding_timeout', 'cep_unavailable'].includes(code)
  ) {
    return {
      kind: 'provider',
      title: 'Busca indisponível agora',
      message: 'Não conseguimos consultar o CEP neste momento. Tente de novo em instantes.',
      canRetry: true,
      retryAfterSeconds: null,
    };
  }

  if (input.status === 0 || ['network_unavailable', 'request_timeout'].includes(code)) {
    return {
      kind: 'network',
      title: 'Sem conexão',
      message: 'Verifique a internet e tente novamente.',
      canRetry: true,
      retryAfterSeconds: null,
    };
  }

  if (input.status === 401) {
    return {
      kind: 'unauthorized',
      title: 'Não foi possível confirmar sua conta',
      message: 'Entre novamente para buscar o CEP.',
      canRetry: false,
      retryAfterSeconds: null,
    };
  }

  return {
    kind: 'unknown',
    title: 'Não foi possível buscar o CEP',
    message: 'Tente novamente em instantes.',
    canRetry: true,
    retryAfterSeconds: null,
  };
}

/**
 * Copy ao aplicar a região pelo CEP (`PUT /me/region`). O servidor resolve o
 * endereço de novo; se o CEP não posiciona, não prometemos uma fila vazia.
 */
export function cepApplyError(input: CepFailureInput = {}): CepErrorCopy {
  const base = cepLookupError(input);
  const code = (input.code ?? '').trim().toLowerCase();

  if (base.kind === 'locked' || base.kind === 'unauthorized') {
    return base;
  }

  if (input.status === 404 || code === 'cep_not_found' || code === 'postal_code_not_found') {
    return {
      kind: 'not_found',
      title: 'Não encontramos esse CEP',
      message: 'Escolha outro CEP para buscar partidas nesta região.',
      canRetry: false,
      retryAfterSeconds: null,
    };
  }

  if (input.status === 503 || code === 'cep_unavailable') {
    return {
      kind: 'unresolved',
      title: 'Esse CEP não serve para buscar partidas',
      message: 'Ele não tem localização suficiente. Escolha outro CEP.',
      canRetry: false,
      retryAfterSeconds: null,
    };
  }

  if (base.kind === 'invalid') {
    return {
      kind: 'invalid',
      title: 'CEP inválido',
      message: 'Digite os 8 números do CEP, como 20541-004.',
      canRetry: false,
      retryAfterSeconds: null,
    };
  }

  if (base.kind === 'network' || base.kind === 'provider' || base.kind === 'rate_limited') {
    return {
      ...base,
      title: 'Não foi possível atualizar sua região',
      message:
        base.kind === 'rate_limited'
          ? base.message
          : 'Tente de novo em instantes. Sua região atual não mudou.',
    };
  }

  return {
    kind: 'unknown',
    title: 'Não foi possível atualizar sua região',
    message: 'Tente de novo em instantes. Sua região atual não mudou.',
    canRetry: true,
    retryAfterSeconds: null,
  };
}

function cleanHistoryEntry(entry: CepHistoryEntry): CepHistoryEntry | null {
  const postalCode = cepDigits(entry.postal_code);
  const city = (entry.city ?? '').trim();
  const state = (entry.state ?? '').trim().toUpperCase();
  if (postalCode.length !== CEP_DIGITS || (!city && !state)) {
    return null;
  }
  return { postal_code: postalCode, city, state };
}

/** Histórico recente: mais novo primeiro, sem repetir CEP e limitado a 3. */
export function mergeCepHistory(
  current: readonly CepHistoryEntry[],
  entry: CepHistoryEntry,
  limit = CEP_HISTORY_LIMIT,
): CepHistoryEntry[] {
  const clean = cleanHistoryEntry(entry);
  if (!clean) {
    return current.filter((item) => cleanHistoryEntry(item) !== null).slice(0, limit);
  }
  const rest = current
    .map(cleanHistoryEntry)
    .filter((item): item is CepHistoryEntry => item !== null)
    .filter((item) => item.postal_code !== clean.postal_code);
  return [clean, ...rest].slice(0, Math.max(0, limit));
}

/** Leitura tolerante: valor inválido ou antigo vira lista vazia. */
export function parseCepHistory(raw: string | null | undefined): CepHistoryEntry[] {
  if (!raw) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const entries: CepHistoryEntry[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const candidate = item as Partial<CepHistoryEntry>;
    const postalCode = cepDigits(
      typeof candidate.postal_code === 'string' ? candidate.postal_code : '',
    );
    const city = typeof candidate.city === 'string' ? candidate.city.trim() : '';
    const state = typeof candidate.state === 'string' ? candidate.state.trim().toUpperCase() : '';
    if (
      postalCode.length !== CEP_DIGITS ||
      (!city && !state) ||
      entries.some((entry) => entry.postal_code === postalCode)
    ) {
      continue;
    }
    entries.push({ postal_code: postalCode, city, state });
    if (entries.length === CEP_HISTORY_LIMIT) {
      break;
    }
  }
  return entries;
}

export function serializeCepHistory(entries: readonly CepHistoryEntry[]): string {
  return JSON.stringify(entries.slice(0, CEP_HISTORY_LIMIT));
}
