import type { Insignia } from '../api/types';
import { normalizeInsigniaKey } from './insignias.ts';

/**
 * Copy do sheet de insígnia (Fase 7.1).
 *
 * A mini-história é flavor: abre o sheet antes de "Sobre", tem no máximo duas
 * linhas no aparelho e nunca vira critério, número ou promessa. "Sobre" é a
 * descrição de produto e "Como conquistar" é o critério. Quando os dois textos
 * são iguais (ignorando caixa e espaços) ou quando um deles está vazio, o mesmo
 * texto aparece uma única vez — sem bloco repetido e sem inventar critério.
 */

export type InsigniaCopy = {
  about: string | null;
  criteria: string | null;
};

/** Mini-histórias por código (o nome também resolve, sem acento/caixa). */
const STORY_BY_KEY: Record<string, string> = {
  trono: 'No topo da temporada havia um assento vazio. Você subiu e fez dele o seu lugar.',
  estandarte: 'Um clã vira lenda quando alguém leva a bandeira até o fim. Você levou.',
  'cacador-de-gigantes': 'Havia gigantes no caminho e o caminho não desviava. Você foi de frente.',
  coringa: 'Quem joga em toda quadra nunca é estranho nela. Você abriu mais de um caminho.',
  'palavra-dada': 'Sua palavra chegava antes de você. Onde disse que estaria, estava.',
  fundador: 'Você chegou antes de todo mundo e fincou a primeira bandeira nesta terra.',
  'o-honrado': 'O respeito não se pede: se conquista. Ele voltou para você em vozes diferentes.',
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

/**
 * Mini-história da insígnia. Sem texto específico, o próprio nome/código vira
 * o tema — sem inventar feito, regra ou número.
 */
export function insigniaStory(
  code: Insignia['code'] | null | undefined,
  name: Insignia['name'] | null | undefined,
): string {
  const key = normalizeInsigniaKey(code) || normalizeInsigniaKey(name);
  const match = Object.keys(STORY_BY_KEY).find((slug) => key === slug || key.includes(slug));
  const story = match ? STORY_BY_KEY[match] : undefined;
  if (story) {
    return story;
  }
  const label = clean(name) || clean(code) || 'Este símbolo';
  return `${label} é o nome de um caminho que alguém abriu primeiro.`;
}

export type InsigniaSectionKey = 'story' | 'about' | 'criteria';

export type InsigniaSection = {
  key: InsigniaSectionKey;
  text: string;
};

/**
 * Ordem do sheet: história (flavor) → "Sobre" (descrição real) → "Como
 * conquistar" (critério). Sem descrição/critério, a seção não existe.
 */
export function insigniaSheetSections(input: {
  code?: Insignia['code'] | null;
  name?: Insignia['name'] | null;
  description?: Insignia['description'] | null;
  criteria?: Insignia['criteria'] | null;
}): InsigniaSection[] {
  const copy = insigniaCopy(input.description, input.criteria);
  const sections: InsigniaSection[] = [
    { key: 'story', text: insigniaStory(input.code, input.name) },
  ];
  if (copy.about) {
    sections.push({ key: 'about', text: copy.about });
  }
  if (copy.criteria) {
    sections.push({ key: 'criteria', text: copy.criteria });
  }
  return sections;
}
