import { Image, View } from 'react-native';

import type { VisualCatalog, VisualIdentity } from '../api/types';
import { PlayerAvatar } from './PlayerAvatar';
import { IdentityBadge } from './IdentityBadge';
import type { Palette } from './theme';
import { tierMetalColors } from './theme';
import { ELO_ART, eloKeyForTier } from './tierArt';

export type TierKey = 'bronze' | 'prata' | 'ouro' | 'platina' | 'diamante';

type EmblemMetal = {
  label: string;
  /** Aro mais escuro, para separar do fundo claro ou escuro. */
  rim: string;
  /** Metal principal do aro externo. */
  metal: string;
  /** Disco interno do emblema. */
  disc: string;
  /** Brilho sólido do aro (sem gradiente). */
  shine: string;
};

const TIER_EMBLEMS: Record<TierKey, EmblemMetal> = {
  bronze: {
    label: 'Bronze',
    ...tierMetalColors.bronze,
  },
  prata: {
    label: 'Prata',
    ...tierMetalColors.prata,
  },
  ouro: {
    label: 'Ouro',
    ...tierMetalColors.ouro,
  },
  platina: {
    label: 'Platina',
    ...tierMetalColors.platina,
  },
  diamante: {
    label: 'Diamante',
    ...tierMetalColors.diamante,
  },
};

/** `Provisório`, vazio ou valor desconhecido cai em bronze. */
export function tierKeyOf(tier: string | null | undefined): TierKey {
  const value = (tier ?? '').trim().toLowerCase();
  if (value.startsWith('prat')) {
    return 'prata';
  }
  if (value.startsWith('our') || value.startsWith('gold')) {
    return 'ouro';
  }
  if (value.startsWith('plat') || value.startsWith('platinum')) {
    return 'platina';
  }
  if (value.startsWith('diam') || value.startsWith('diamond')) {
    return 'diamante';
  }
  return 'bronze';
}

export function tierLabel(tier: string | null | undefined): string {
  return TIER_EMBLEMS[tierKeyOf(tier)].label;
}

/**
 * Emblema do elo: aro escuro, metal externo, disco e brilho sólido, com o
 * ícone de identidade no centro. Tudo com Views e cores planas — sem filtros
 * nem gradientes, que não renderizam de forma confiável no Android.
 */
export function TierEmblem({
  tier,
  size,
  identity,
  palette,
  avatarUrl,
  catalog,
}: {
  tier: string | null | undefined;
  size: number;
  identity: Partial<VisualIdentity> | null | undefined;
  palette: Palette;
  avatarUrl?: string | null;
  catalog?: VisualCatalog;
}) {
  const metal = TIER_EMBLEMS[tierKeyOf(tier)];
  // Moldura de Views (sem arte PNG) recebe um ícone menor que o disco, sem
  // transbordar para fora do aro.
  const badgeSize = Math.max(12, size - 20);
  const eloKey = eloKeyForTier(tier);
  if (eloKey) {
    const inner = size;
    // O PNG do elo é uma placa opaca: a arte fica atrás e maior para o aro
    // aparecer ao redor do avatar, sem cobrir o ícone.
    const frame = Math.round(size * 2);
    const offset = Math.round((frame - size) / 2);
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Emblema ${metal.label}`}
        style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
      >
        <Image
          source={ELO_ART[eloKey]}
          style={{
            position: 'absolute',
            width: frame,
            height: frame,
            left: -offset,
            top: -offset,
          }}
          resizeMode="contain"
          accessibilityIgnoresInvertColors
        />
        <View
          style={{
            width: inner,
            height: inner,
            borderRadius: inner / 2,
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          }}
        >
          {avatarUrl ? (
            <PlayerAvatar size={inner} avatarUrl={avatarUrl} identity={identity} />
          ) : (
            <IdentityBadge size={inner} identity={identity} palette={palette} catalog={catalog} />
          )}
        </View>
      </View>
    );
  }
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Emblema ${metal.label}`}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: metal.rim,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          width: size - 4,
          height: size - 4,
          borderRadius: (size - 4) / 2,
          backgroundColor: metal.metal,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            width: size - 12,
            height: size - 12,
            borderRadius: (size - 12) / 2,
            backgroundColor: metal.disc,
            borderWidth: 2,
            borderColor: metal.shine,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {avatarUrl ? (
            <PlayerAvatar size={badgeSize} avatarUrl={avatarUrl} identity={identity} />
          ) : (
            <IdentityBadge
              size={badgeSize}
              identity={identity}
              palette={palette}
              catalog={catalog}
            />
          )}
        </View>
        {/* Brilho sólido no canto superior esquerdo do metal. */}
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: size * 0.06,
            left: size * 0.16,
            width: size * 0.38,
            height: Math.max(3, size * 0.08),
            borderRadius: 999,
            backgroundColor: metal.shine,
            opacity: 0.55,
            transform: [{ rotate: '-24deg' }],
          }}
        />
      </View>
    </View>
  );
}
