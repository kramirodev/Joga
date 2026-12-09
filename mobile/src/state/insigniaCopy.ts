import type { Insignia } from '../api/types';

/**
 * Copy do sheet de insígnia (Fase 7.1).
 *
 * "Sobre" é a descrição de produto e "Como conquistar" é o critério. Quando os
 * dois textos são iguais (ignorando caixa e espaços) ou quando um deles está
 * vazio, o mesmo texto aparece uma única vez — sem bloco repetido e sem
 * inventar critério.
 */

export type InsigniaCopy = {
  about: string | null;
  criteria: string | null;
};

function clean(value: string | null | undefined): string {
  return (value ?? '').trim();
}

function comparable(value: string): string {
  return value.replace(/\s+/g, ' ').toLowerCase();
}

export function insigniaCopy(
  description: Insignia['description'] | null | undefined,
  criteria: Insignia['criteria'] | null | undefined,
): InsigniaCopy {
  const about = clean(description);
  const how = clean(criteria);

  if (!about && !how) {
    return { about: null, criteria: null };
  }
  if (!about) {
    return { about: null, criteria: how };
  }
  if (!how) {
    return { about, criteria: null };
  }
  if (comparable(about) === comparable(how)) {
    return { about, criteria: null };
  }
  return { about, criteria: how };
}
