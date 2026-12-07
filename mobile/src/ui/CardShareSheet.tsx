import { useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { PixelRatio, Platform, View, useWindowDimensions } from 'react-native';
import { captureRef } from 'react-native-view-shot';

import { useTheme } from '../state/context';
import { BottomSheetFrame } from './BottomSheetFrame';
import { Btn, BtnRow, TextBtn } from './kit';
import { ProfileCard, type ProfileCardData } from './ProfileCard';
import { Text } from './text';
import { ThemeArt } from './themeArtView';
import { themeById } from './themes';

/** Saída fixa do feed: 1080×1440 (3:4). */
export const SHARE_IMAGE_WIDTH = 1080;
export const SHARE_IMAGE_HEIGHT = 1440;

/** Story vertical: 1080×1920 (9:16), com as áreas seguras do Instagram. */
export const STORY_IMAGE_WIDTH = 1080;
export const STORY_IMAGE_HEIGHT = 1920;
export const STORY_LAYOUT_WIDTH = 360;
export const STORY_LAYOUT_HEIGHT = 640;

type Status = { text: string; error?: boolean };
type Busy = 'story' | 'feed' | 'save' | null;

/**
 * Story card 9:16 montado no tema do jogador. O conteúdo fica entre 84px e
 * 500px (no desenho de 640px), longe dos ~250px do topo e ~420px do rodapé que
 * o Instagram cobre com a interface.
 */
export function StoryShareCard({ data }: { data: ProfileCardData }) {
  const { cardThemeId } = useTheme();
  const theme = themeById(cardThemeId);
  const palette = theme.palette;
  const artText = palette.brandInk;
  const artShadow = {
    textShadowColor: theme.dark ? 'rgba(0, 0, 0, 0.82)' : 'rgba(255, 255, 255, 0.92)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  };
  const tagText = data.tag && data.tag !== '—' ? `@${data.tag}` : 'JOGA';
  return (
    <View
      style={{
        width: STORY_LAYOUT_WIDTH,
        height: STORY_LAYOUT_HEIGHT,
        backgroundColor: palette.bg,
        overflow: 'hidden',
      }}
    >
      <View
        pointerEvents="none"
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      >
        <ThemeArt art={theme.art} />
      </View>
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          backgroundColor: palette.bg,
          opacity: theme.dark ? 0.42 : 0.3,
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: 84,
          left: 24,
          right: 24,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <View style={{ width: 5, height: 34, borderRadius: 3, backgroundColor: palette.brand }} />
        <View style={{ flex: 1 }}>
          <Text
            style={[
              artShadow,
              {
                fontSize: 28,
                lineHeight: 30,
                fontWeight: '900',
                letterSpacing: 0.6,
                color: artText,
              },
            ]}
          >
            JOGA<Text style={{ color: palette.brand }}>.</Text>
          </Text>
          <Text
            numberOfLines={1}
            style={[
              artShadow,
              {
                fontSize: 11,
                lineHeight: 15,
                fontWeight: '800',
                letterSpacing: 1.1,
                textTransform: 'uppercase',
                color: artText,
              },
            ]}
          >
            {tagText} · {data.seasonLabel ?? 'Temporada'}
          </Text>
        </View>
      </View>
      <View style={{ position: 'absolute', top: 152, left: 60, right: 60 }}>
        <ProfileCard data={data} imageMode width={240} height={320} />
      </View>
      <View
        style={{
          position: 'absolute',
          top: 478,
          left: 24,
          right: 24,
          alignItems: 'center',
          gap: 2,
        }}
      >
        <Text
          style={[
            artShadow,
            {
              fontSize: 11,
              lineHeight: 14,
              fontWeight: '900',
              letterSpacing: 1.4,
              textTransform: 'uppercase',
              color: artText,
            },
          ]}
        >
          {tagText}
        </Text>
        <Text
          style={[
            artShadow,
            {
              fontSize: 9,
              lineHeight: 12,
              fontWeight: '700',
              letterSpacing: 1.1,
              textTransform: 'uppercase',
              color: artText,
            },
          ]}
        >
          jogue mais · joga
        </Text>
      </View>
    </View>
  );
}

/**
 * Prévia do cartão e ações de compartilhar/salvar. A captura usa uma instância
 * fora da tela do MESMO `ProfileCard`, para a imagem sair em 1080×1440 sem
 * depender do espaço disponível no sheet. O story usa outro alvo 360×640,
 * ampliado para 1080×1920.
 */
export function CardShareSheet({
  visible,
  data,
  captureTarget,
  storyTarget,
  onClose,
}: {
  visible: boolean;
  data: ProfileCardData;
  captureTarget: RefObject<ComponentRef<typeof View> | null>;
  storyTarget: RefObject<ComponentRef<typeof View> | null>;
  onClose: () => void;
}) {
  const { palette } = useTheme();
  const { width } = useWindowDimensions();
  const [busy, setBusy] = useState<Busy>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);
  const previewWidth = Math.max(180, width - 32);

  const close = () => {
    setBusy(null);
    setStatus(null);
    onClose();
  };

  const captureImage = async (
    target: ComponentRef<typeof View> | null,
    widthPx: number,
    heightPx: number,
  ) => {
    if (!target) {
      setStatus({ text: 'A prévia ainda não está pronta. Tente de novo.', error: true });
      return null;
    }
    try {
      // Garante que o cartão oculto já passou pelo layout antes de capturar.
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
      // No iOS `width`/`height` são pontos e o renderer multiplica pela escala
      // da tela; no Android a opção já é o tamanho final em pixels físicos.
      // Assim o PNG sai sempre no tamanho pedido.
      const ratio = PixelRatio.get();
      const width = Platform.OS === 'ios' ? Math.round(widthPx / ratio) : widthPx;
      const height = Platform.OS === 'ios' ? Math.round(heightPx / ratio) : heightPx;
      const uri = await captureRef(target, {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
        width,
        height,
      });
      return uri.startsWith('file://') ? uri : `file://${uri}`;
    } catch {
      setStatus({ text: 'Não foi possível gerar a imagem. Tente de novo.', error: true });
      return null;
    }
  };

  const shareImage = async (mode: 'story' | 'feed') => {
    if (busy) {
      return;
    }
    setBusy(mode);
    setStatus({ text: 'Gerando imagem…' });
    const uri =
      mode === 'story'
        ? await captureImage(storyTarget.current, STORY_IMAGE_WIDTH, STORY_IMAGE_HEIGHT)
        : await captureImage(captureTarget.current, SHARE_IMAGE_WIDTH, SHARE_IMAGE_HEIGHT);
    if (!uri) {
      setBusy(null);
      return;
    }
    if (!visibleRef.current) {
      setBusy(null);
      return;
    }
    try {
      const Sharing = await import('expo-sharing');
      if (!(await Sharing.isAvailableAsync())) {
        setStatus({ text: 'Compartilhar não está disponível neste aparelho.', error: true });
        setBusy(null);
        return;
      }
      await Sharing.shareAsync(uri, {
        mimeType: 'image/png',
        dialogTitle: mode === 'story' ? 'Compartilhar story 9:16' : 'Compartilhar cartão 3:4',
      });
      setStatus(null);
    } catch {
      setStatus({ text: 'Não foi possível abrir o compartilhamento.', error: true });
    }
    setBusy(null);
  };

  const save = async () => {
    if (busy) {
      return;
    }
    setBusy('save');
    setStatus({ text: 'Gerando imagem…' });
    const uri = await captureImage(captureTarget.current, SHARE_IMAGE_WIDTH, SHARE_IMAGE_HEIGHT);
    if (!uri) {
      setBusy(null);
      return;
    }
    if (!visibleRef.current) {
      setBusy(null);
      return;
    }
    try {
      const MediaLibrary = await import('expo-media-library');
      const permission = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
      if (!permission.granted) {
        setStatus({ text: 'Permita salvar fotos para guardar o cartão.', error: true });
        setBusy(null);
        return;
      }
      await MediaLibrary.Asset.create(uri);
      setStatus({ text: 'Cartão salvo na galeria.' });
    } catch {
      setStatus({ text: 'Não foi possível salvar a imagem.', error: true });
    }
    setBusy(null);
  };

  return (
    <BottomSheetFrame
      visible={visible}
      onClose={close}
      title="Compartilhar cartão"
      subtitle="Story vertical para o Instagram ou cartão 3:4 para o feed."
      accessibilityLabel="Compartilhar cartão"
      footer={
        <View style={{ gap: 6 }}>
          {status ? (
            <Text
              accessibilityLiveRegion="polite"
              style={{
                fontSize: 12.5,
                lineHeight: 17,
                fontWeight: '700',
                textAlign: 'center',
                color: status.error ? palette.danger : palette.muted,
              }}
            >
              {status.text}
            </Text>
          ) : null}
          <BtnRow>
            <Btn tone="ghost" icon="download" disabled={busy !== null} onPress={() => void save()}>
              Salvar 3:4
            </Btn>
            <Btn
              tone="ghost"
              icon="share"
              disabled={busy !== null}
              onPress={() => void shareImage('feed')}
            >
              Feed 3:4
            </Btn>
          </BtnRow>
          <Btn
            tone="primary"
            icon="share"
            disabled={busy !== null}
            onPress={() => void shareImage('story')}
          >
            {busy === 'story' ? 'Gerando story…' : 'Story 9:16'}
          </Btn>
          <TextBtn onPress={close}>Fechar</TextBtn>
        </View>
      }
    >
      <View style={{ alignItems: 'center' }}>
        <ProfileCard data={data} imageMode width={previewWidth} />
      </View>
    </BottomSheetFrame>
  );
}
