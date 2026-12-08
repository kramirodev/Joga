import { useRef, useState } from 'react';
import { Image, View } from 'react-native';

import type { VisualCatalog, VisualIdentity } from '../api/types';
import { API_ORIGIN } from '../api/client';
import { useApp } from '../state/app';
import { useTheme } from '../state/context';
import { avatarUri } from '../state/avatar';
import { fetchAvatarDataUri } from './avatarImage';
import { IdentityBadge } from './IdentityBadge';

/**
 * Avatar de jogador: foto enviada, autenticada, com fallback para o ícone do
 * catálogo. Nunca quebra a tela se o conteúdo 404/401 ou a URL faltar.
 *
 * A rota de conteúdo exige `Authorization`. Se o `Image` nativo não entregar a
 * foto (cabeçalho descartado no Fresco de alguns builds de desenvolvimento), a
 * mesma URL é buscada pelo `fetch` do app e exibida como data URI — assim a
 * foto enviada também aparece no perfil e nas listas.
 */
export function PlayerAvatar({
  avatarUrl,
  identity,
  size = 36,
  catalog,
  showBadge = false,
  borderWidth = 0,
  emblemTier,
}: {
  avatarUrl?: string | null;
  identity?: Partial<VisualIdentity> | null;
  size?: number;
  catalog?: VisualCatalog;
  showBadge?: boolean;
  borderWidth?: number;
  /** Moldura/elo do fallback: a foto quando carrega, o emblema quando não. */
  emblemTier?: string | null;
}) {
  const { session } = useApp();
  const { palette } = useTheme();
  // O estado carrega a URL a que pertence: uma URL nova (inclusive após o
  // upload) descarta a falha/plano B anterior sem efeito de sincronização.
  const [load, setLoad] = useState<{
    uri: string;
    dataUri: string | null;
    failed: boolean;
  } | null>(null);
  const fetchingRef = useRef<string | null>(null);
  const uri = avatarUri(avatarUrl, API_ORIGIN);
  const token = session?.accessToken;
  const current = load && load.uri === uri ? load : null;
  const failed = current?.failed === true;
  const dataUri = current?.dataUri ?? null;
  const box = {
    width: size,
    height: size,
    borderRadius: size / 2,
    overflow: 'hidden' as const,
    backgroundColor: palette.surface2,
    borderWidth,
    borderColor: palette.line,
  };

  const handleError = () => {
    if (!uri || !token) {
      return;
    }
    if (dataUri) {
      // O data URI também não carregou: cai no ícone do catálogo.
      setLoad({ uri, dataUri: null, failed: true });
      return;
    }
    if (fetchingRef.current === uri) {
      return;
    }
    fetchingRef.current = uri;
    setLoad({ uri, dataUri: null, failed: false });
    void fetchAvatarDataUri(uri, token)
      .then((next) => {
        if (fetchingRef.current === uri) {
          setLoad({ uri, dataUri: next, failed: false });
        }
      })
      .catch(() => {
        if (fetchingRef.current === uri) {
          setLoad({ uri, dataUri: null, failed: true });
        }
      })
      .finally(() => {
        if (fetchingRef.current === uri) {
          fetchingRef.current = null;
        }
      });
  };

  if (uri && token && !failed) {
    return (
      <View style={box}>
        <Image
          source={
            dataUri ? { uri: dataUri } : { uri, headers: { Authorization: `Bearer ${token}` } }
          }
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
          onError={handleError}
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
        emblemTier={emblemTier}
      />
    </View>
  );
}
