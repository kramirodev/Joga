export type Palette = {
  bg: string;
  surface: string;
  surface2: string;
  surface3: string;
  ink: string;
  inkSoft: string;
  muted: string;
  subtle: string;
  line: string;
  lineSubtle: string;
  lineStrong: string;
  lime: string;
  limeDeep: string;
  limeSoft: string;
  /**
   * Papel de marca. `lime` é o nome legado usado pelas telas; `brand` existe
   * para o tema escuro falar a mesma língua da documentação e do teste de
   * contraste. Os dois carregam o mesmo valor — não são um tema novo.
   */
  brand: string;
  brandStrong: string;
  brandInk: string;
  focus: string;
  blue: string;
  blueSoft: string;
  green: string;
  greenSoft: string;
  orange: string;
  orangeSoft: string;
  red: string;
  redSoft: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  onInk: string;
  softOnInk: string;
  lineOnInk: string;
  heat1: string;
  heat2: string;
  heat3: string;
  heat4: string;
  progressTrack: string;
};

/**
 * Paleta editorial do protótipo `joga-editorial-product-redesign`.
 *
 * Claro: papel branco, superfície suave #F5F5F7, tinta #171717, divisor
 * #ECECEE e um único vermelho de marca #C62828.
 * Escuro: fundo #0E0E10, superfície #1A1A1F, tinta #F5F5F7, divisor #27272D.
 * No escuro o vermelho de preenchimento é `#C62828` com `brandInk` branco;
 * texto pequeno de marca usa `brandStrong` (#EF4444), que passa 4,5:1 sobre
 * surface/surface2 — nunca sobre surface3 (3,95:1).
 */
export const light: Palette = {
  bg: '#FFFFFF',
  surface: '#FFFFFF',
  surface2: '#F5F5F7',
  surface3: '#ECECEE',
  ink: '#171717',
  inkSoft: '#59595E',
  muted: '#59595E',
  subtle: '#6E6E73',
  line: '#ECECEE',
  lineSubtle: '#ECECEE',
  lineStrong: '#85858B',
  lime: '#C62828',
  limeDeep: '#C62828',
  limeSoft: '#FDECEC',
  brand: '#C62828',
  brandStrong: '#B71C1C',
  brandInk: '#FFFFFF',
  focus: '#C62828',
  blue: '#3B5B8C',
  blueSoft: '#F0F3F8',
  green: '#2D6A4F',
  greenSoft: '#EFF5F2',
  orange: '#8A5A00',
  orangeSoft: '#FBF3E5',
  red: '#A32828',
  redSoft: '#FDECEC',
  success: '#2D6A4F',
  warning: '#8A5A00',
  danger: '#A32828',
  info: '#3B5B8C',
  onInk: '#F5F5F7',
  softOnInk: '#A1A1AA',
  lineOnInk: '#27272D',
  heat1: '#F5F5F7',
  heat2: '#ECECEE',
  heat3: '#D9D9DE',
  heat4: '#C62828',
  progressTrack: '#F5F5F7',
};

export const dark: Palette = {
  bg: '#0E0E10',
  surface: '#0E0E10',
  surface2: '#1A1A1F',
  surface3: '#27272D',
  ink: '#F5F5F7',
  inkSoft: '#A1A1AA',
  muted: '#A1A1AA',
  subtle: '#8E8E96',
  line: '#27272D',
  lineSubtle: '#27272D',
  lineStrong: '#75757F',
  lime: '#C62828',
  limeDeep: '#EF4444',
  limeSoft: '#2B1618',
  brand: '#C62828',
  brandStrong: '#EF4444',
  brandInk: '#FFFFFF',
  focus: '#EF4444',
  blue: '#9BB7D4',
  blueSoft: '#161A20',
  green: '#8FCFB0',
  greenSoft: '#141D18',
  orange: '#E6B86A',
  orangeSoft: '#1F1A12',
  red: '#F08C82',
  redSoft: '#241514',
  success: '#8FCFB0',
  warning: '#E6B86A',
  danger: '#F08C82',
  info: '#9BB7D4',
  onInk: '#F5F5F7',
  softOnInk: '#A1A1AA',
  lineOnInk: '#27272D',
  heat1: '#1A1A1F',
  heat2: '#27272D',
  heat3: '#8E8E96',
  heat4: '#EF4444',
  progressTrack: '#1A1A1F',
};

export const space = {
  screenX: 20,
  gap: 20,
  card: 16,
  radius: 16,
  radiusSm: 10,
  tabBar: 68,
  tap: 44,
};

export type TextVariant =
  | 'display'
  | 'h1'
  | 'h1xl'
  | 'h2'
  | 'h3'
  | 'lead'
  | 'sub'
  | 'tiny'
  | 'label'
  | 'num'
  | 'topbarTitle'
  | 'topbarSub';

export type FontRole = 'display' | 'body';

export const displayFamily = 'Anton_400Regular';
export const bodyFamilies = {
  regular: 'Jakarta_400Regular',
  medium: 'Jakarta_500Medium',
  semibold: 'Jakarta_600SemiBold',
  bold: 'Jakarta_700Bold',
  extrabold: 'Jakarta_800ExtraBold',
} as const;

/** Família de corpo por peso; fonte custom no Android não aceita `fontWeight`. */
export function bodyFamilyFor(weight?: string | number | null): string {
  const value = String(weight ?? '400');
  if (value === '500') return bodyFamilies.medium;
  if (value === '600') return bodyFamilies.semibold;
  if (value === '700') return bodyFamilies.bold;
  if (value === '800' || value === '900' || value === 'bold') return bodyFamilies.extrabold;
  return bodyFamilies.regular;
}

export const type: Record<
  TextVariant,
  {
    fontSize: number;
    lineHeight: number;
    letterSpacing: number;
    fontWeight: '400' | '600' | '700' | '800' | '900';
    uppercase: boolean;
    family: FontRole;
  }
> = {
  display: {
    fontSize: 44,
    lineHeight: 40,
    letterSpacing: -1.2,
    fontWeight: '400',
    uppercase: true,
    family: 'display',
  },
  h1: {
    fontSize: 38,
    lineHeight: 35,
    letterSpacing: -1,
    fontWeight: '400',
    uppercase: true,
    family: 'display',
  },
  h1xl: {
    fontSize: 52,
    lineHeight: 47,
    letterSpacing: -1.4,
    fontWeight: '400',
    uppercase: true,
    family: 'display',
  },
  h2: {
    fontSize: 26,
    lineHeight: 25,
    letterSpacing: -0.4,
    fontWeight: '400',
    uppercase: true,
    family: 'display',
  },
  h3: {
    fontSize: 18,
    lineHeight: 23,
    letterSpacing: -0.1,
    fontWeight: '800',
    uppercase: false,
    family: 'body',
  },
  lead: {
    fontSize: 15,
    lineHeight: 22.5,
    letterSpacing: 0,
    fontWeight: '400',
    uppercase: false,
    family: 'body',
  },
  sub: {
    fontSize: 14,
    lineHeight: 21,
    letterSpacing: 0,
    fontWeight: '400',
    uppercase: false,
    family: 'body',
  },
  tiny: {
    fontSize: 13,
    lineHeight: 18.5,
    letterSpacing: 0,
    fontWeight: '400',
    uppercase: false,
    family: 'body',
  },
  label: {
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 1.4,
    fontWeight: '800',
    uppercase: true,
    family: 'body',
  },
  num: {
    fontSize: 26,
    lineHeight: 28,
    letterSpacing: -0.6,
    fontWeight: '400',
    uppercase: false,
    family: 'display',
  },
  topbarTitle: {
    fontSize: 16,
    lineHeight: 19,
    letterSpacing: -0.1,
    fontWeight: '800',
    uppercase: false,
    family: 'body',
  },
  topbarSub: {
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: 0,
    fontWeight: '400',
    uppercase: false,
    family: 'body',
  },
};
