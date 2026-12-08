import { useState } from 'react';
import { Image, View } from 'react-native';

import type { VisualCatalog, VisualIdentity } from '../api/types';
import { API_ORIGIN } from '../api/client';
import { useApp } from '../state/app';
import { useTheme } from '../state/context';
import { avatarUri } from '../state/avatar';
import { IdentityBadge } from './IdentityBadge';

/**
 * Avatar de jogador: foto enviada, autenticada, com fallback para o ícone do
 * catálogo. Nunca quebra a tela se o conteúdo 404/401 ou a URL faltar.
 */
export function PlayerAvatar({
  avatarUrl,
  identity,
  size = 36,
  catalog,
  showBadge = false,
  borderWidth = 0,
}: {
  avatarUrl?: string | null;
  identity?: Partial<VisualIdentity> | null;
  size?: number;
  catalog?: VisualCatalog;
  showBadge?: boolean;
  borderWidth?: number;
}) {
  const { session } = useApp();
  const { palette } = useTheme();
  // Guarda a URL que falhou: uma URL nova (inclusive após upload) volta a tentar.
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const uri = avatarUri(avatarUrl, API_ORIGIN);
  const failed = failedUri !== null && failedUri === uri;
  const token = session?.accessToken;
  const box = {
    width: size,
    height: size,
    borderRadius: size / 2,
    overflow: 'hidden' as const,
    backgroundColor: palette.surface2,
    borderWidth,
    borderColor: palette.line,
  };
  if (uri && token && !failed) {
    return (
      <View style={box}>
        <Image
          source={{ uri, headers: { Authorization: `Bearer ${token}` } }}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
            width: size,
            height: size,
          }}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
          onError={() => setFailedUri(uri)}
        />
      </View>
    );
  }
  return (
    <View style={borderWidth ? box : undefined}>
      <IdentityBadge
        size={size}
        identity={identity}
        catalog={catalog}
        palette={palette}
        showBadge={showBadge}
      />
    </View>
  );
}
