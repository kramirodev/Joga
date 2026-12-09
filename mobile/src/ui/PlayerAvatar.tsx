import { useRef, useState } from 'react';
import { Image, View } from 'react-native';

import type { VisualCatalog, VisualIdentity } from '../api/types';
import { API_ORIGIN } from '../api/client';
import { useApp } from '../state/app';
import { useTheme } from '../state/context';
import { avatarDisplayMode, avatarUri } from '../state/avatar';
import { fetchAvatarDataUri } from './avatarImage';
import { IdentityBadge, identityFrameColor } from './IdentityBadge';
import { EMBLEM_ART, emblemKeyForTier } from './tierArt';

/**
 * Avatar de jogador em dois estados: foto enviada ou o ícone padrão de pessoa
 * no disco vermelho da marca. Nunca quebra a tela se o conteúdo 404/401 ou a
 * URL faltar.
 *
 * A rota de conteúdo exige `Authorization`. Se o `Image` nativo não entregar a
 * foto (cabeçalho descartado no Fresco de alguns builds de desenvolvimento), a
 * mesma URL é buscada pelo `fetch` do app e exibida como data URI — assim a
 * foto enviada também aparece no perfil e nas listas.
 *
 * A foto não substitui a moldura do perfil: com `emblemTier`, o PNG do emblema
 * continua atrás e a foto preenche o vão interno (mesmo `inner` do
 * `IdentityBadge`); sem ele, o anel da moldura legada (frame_color) envolve a
 * foto. O tamanho externo do componente não muda.
 */
export function PlayerAvatar({
  avatarUrl,
  identity,
  size = 36,
  catalog,
  borderWidth = 0,
  emblemTier,
}: {
  avatarUrl?: string | null;
  identity?: Partial<VisualIdentity> | null;
  size?: number;
  catalog?: VisualCatalog;
  borderWidth?: number;
  /** Moldura/elo do perfil: vale para a foto e para o ícone padrão. */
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
      // O data URI também não carregou: cai no ícone padrão de pessoa.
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

  const mode = avatarDisplayMode(uri && token && !failed ? avatarUrl : null);
  if (mode === 'photo' && uri && token) {
    const sourceUri = uri;
    const photo = (innerSize: number) => (
      <View
        style={{
          width: innerSize,
          height: innerSize,
          borderRadius: innerSize / 2,
          overflow: 'hidden',
          backgroundColor: palette.surface2,
          borderWidth,
          borderColor: palette.line,
          flexShrink: 0,
        }}
      >
        <Image
          source={
            dataUri
              ? { uri: dataUri }
              : { uri: sourceUri, headers: { Authorization: `Bearer ${token}` } }
          }
          style={{ width: innerSize, height: innerSize }}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
          onError={handleError}
        />
      </View>
    );
    const emblemKey = emblemKeyForTier(emblemTier);
    if (emblemKey) {
      // Mesma geometria do IdentityBadge: o PNG do emblema é a moldura vazada e
      // a foto ocupa o vão central (47,5% da caixa).
      const inner = Math.round(size * 0.475);
      return (
        <View
          style={{
            width: size,
            height: size,
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <Image
            source={EMBLEM_ART[emblemKey]}
            style={{ position: 'absolute', width: size, height: size, left: 0, top: 0 }}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
          {photo(inner)}
        </View>
      );
    }
    // Sem emblema de elo: mantém o anel da moldura legada do IdentityBadge.
    const padding = Math.max(2, Math.round(size * 0.045));
    const inner = Math.max(1, size - padding * 2);
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          padding,
          backgroundColor: identityFrameColor(identity, catalog, palette),
          flexShrink: 0,
        }}
      >
        {photo(inner)}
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
        emblemTier={emblemTier}
      />
    </View>
  );
}
