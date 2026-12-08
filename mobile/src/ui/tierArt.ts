import type { ImageSourcePropType } from 'react-native';

/**
 * Artes novas de elo, emblema e insígnia. Os PNGs têm 1024×1024 e fundo
 * transparente; o app usa `require` estático para o Metro empacotar.
 *
 * O elo é a moldura fechada que recebe o avatar/ícone no centro. O emblema é a
 * moldura vazada do perfil. A insígnia é usada nos quadros e na lista.
 */
export const ELO_ART: Record<string, ImageSourcePropType> = {
  iniciado: require('../../assets/elos/iniciado.png'),
  competidor: require('../../assets/elos/competidor.png'),
  campeao: require('../../assets/elos/campeao.png'),
  coroado: require('../../assets/elos/coroado.png'),
  lenda: require('../../assets/elos/lenda.png'),
  'em-colocacao': require('../../assets/elos/em-colocacao.png'),
};

export const EMBLEM_ART: Record<string, ImageSourcePropType> = {
  iniciado: require('../../assets/emblemas/iniciado.png'),
  competidor: require('../../assets/emblemas/competidor.png'),
  campeao: require('../../assets/emblemas/campeao.png'),
  coroado: require('../../assets/emblemas/coroado.png'),
  lenda: require('../../assets/emblemas/lenda.png'),
  'em-colocacao': require('../../assets/emblemas/em-colocacao.png'),
};

export const INSIGNIA_ART: Record<string, ImageSourcePropType> = {
  trono: require('../../assets/insignias/trono.png'),
  estandarte: require('../../assets/insignias/estandarte.png'),
  'cacador-de-gigantes': require('../../assets/insignias/cacador-de-gigantes.png'),
  coringa: require('../../assets/insignias/coringa.png'),
  'palavra-dada': require('../../assets/insignias/palavra-dada.png'),
  fundador: require('../../assets/insignias/fundador.png'),
};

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
  return null;
}
