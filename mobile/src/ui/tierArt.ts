import type { ImageSourcePropType } from 'react-native';

import { insigniaArtKey } from '../state/insignias';

/**
 * Artes novas de elo, emblema e insígnia. Os PNGs têm 1024×1024 e fundo
 * transparente; o app usa `require` estático para o Metro empacotar.
 *
 * O elo é a moldura fechada que recebe o avatar/ícone no centro. O emblema é a
 * moldura vazada do perfil. A insígnia é usada nos quadros e na lista.
 */
export const ELO_ART: Record<string, ImageSourcePropType> = {
  iniciado: require('../../assets/elos/iniciado.webp'),
  competidor: require('../../assets/elos/competidor.webp'),
  campeao: require('../../assets/elos/campeao.webp'),
  coroado: require('../../assets/elos/coroado.webp'),
  lenda: require('../../assets/elos/lenda.webp'),
  'em-colocacao': require('../../assets/elos/em-colocacao.webp'),
};

export const EMBLEM_ART: Record<string, ImageSourcePropType> = {
  iniciado: require('../../assets/emblemas/iniciado.webp'),
  competidor: require('../../assets/emblemas/competidor.webp'),
  campeao: require('../../assets/emblemas/campeao.webp'),
  coroado: require('../../assets/emblemas/coroado.webp'),
  lenda: require('../../assets/emblemas/lenda.webp'),
  'em-colocacao': require('../../assets/emblemas/em-colocacao.webp'),
};

export const INSIGNIA_ART: Record<string, ImageSourcePropType> = {
  trono: require('../../assets/insignias/trono.webp'),
  estandarte: require('../../assets/insignias/estandarte.webp'),
  'cacador-de-gigantes': require('../../assets/insignias/cacador-de-gigantes.webp'),
  coringa: require('../../assets/insignias/coringa.webp'),
  'palavra-dada': require('../../assets/insignias/palavra-dada.webp'),
  fundador: require('../../assets/insignias/fundador.webp'),
  'o-honrado': require('../../assets/insignias/o-honrado.webp'),
};

/** Ordem local das artes, usada só como prévia quando o servidor não responde. */
export const INSIGNIA_ART_KEYS = Object.keys(INSIGNIA_ART);

const ELO_SLUGS = Object.keys(ELO_ART);

function normalize(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * O backend ainda devolve divisões de metal (BRONZE…DIAMOND), enquanto o
 * manifest novo traz os elos na ordem da temporada. A ponte abaixo é a única
 * correspondência usada, na ordem crescente do catálogo; nomes novos que já
 * chegam como `iniciado`/`competidor`/… têm prioridade.
 */
const TIER_TO_ELO: Record<string, string> = {
  bronze: 'iniciado',
  prata: 'competidor',
  ouro: 'campeao',
  platina: 'coroado',
  diamante: 'lenda',
  provisional: 'em-colocacao',
  provisorio: 'em-colocacao',
};

export function eloKeyForTier(tier: string | null | undefined): string | null {
  const direct = normalize(tier);
  if (ELO_SLUGS.includes(direct)) {
    return direct;
  }
  const stripped = direct.replace(/-/g, '');
  const alias = ELO_SLUGS.find((slug) => slug.replace(/-/g, '') === stripped);
  if (alias) {
    return alias;
  }
  return TIER_TO_ELO[stripped] ?? null;
}

export function emblemKeyForTier(tier: string | null | undefined): string | null {
  return eloKeyForTier(tier);
}

/** Insígnias conhecidas por código/slug ou pelo nome exibido. */
export function insigniaKeyForBadge(codeOrName: string | null | undefined): string | null {
  const direct = normalize(codeOrName);
  if (direct in INSIGNIA_ART) {
    return direct;
  }
  if (direct.includes('trono')) {
    return 'trono';
  }
  if (direct.includes('estandarte')) {
    return 'estandarte';
  }
  if (direct.includes('cacador') || direct.includes('gigante')) {
    return 'cacador-de-gigantes';
  }
  if (direct.includes('coringa')) {
    return 'coringa';
  }
  if (direct.includes('palavra')) {
    return 'palavra-dada';
  }
  if (direct.includes('fundador')) {
    return 'fundador';
  }
  if (direct.includes('honrado')) {
    return 'o-honrado';
  }
  return null;
}

/**
 * `art_ref` do servidor (`insignias/trono`) → chave local, só quando o asset
 * existe de fato. Sem chave conhecida o componente usa o fallback da tela.
 */
export function insigniaKeyForArtRef(artRef: string | null | undefined): string | null {
  const key = insigniaArtKey(artRef);
  if (key && key in INSIGNIA_ART) {
    return key;
  }
  return insigniaKeyForBadge(key);
}
