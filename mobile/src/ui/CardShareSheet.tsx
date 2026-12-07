import { useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { PixelRatio, Platform, View, useWindowDimensions } from 'react-native';
import { captureRef } from 'react-native-view-shot';

import { useTheme } from '../state/context';
import { BottomSheetFrame } from './BottomSheetFrame';
import { Btn, BtnRow, TextBtn } from './kit';
import { ProfileCard, type ProfileCardData } from './ProfileCard';
import { Text } from './text';
import { ThemeArt } from './themeArtView';
import { themeById } from './themes';

/** Saída fixa do feed: 1080×1350 (4:5). */
export const SHARE_IMAGE_WIDTH = 1080;
export const SHARE_IMAGE_HEIGHT = 1350;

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
      {/* Área segura do story: topo ~83px e rodapé ~500px no desenho 640.
          O card 4:5 fica em 36..324 × 96..456, longe das duas zonas. */}
      <View style={{ position: 'absolute', top: 96, left: 36 }}>
        <ProfileCard data={data} imageMode width={288} height={360} />
      </View>
    </View>
  );
}

/**
 * Prévia do cartão e ações de compartilhar/salvar. A captura usa uma instância
 * fora da tela do MESMO `ProfileCard`, para a imagem sair em 1080×1350 sem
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
  const previewWidth = Math.min(240, Math.max(180, width - 96));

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
      if (!(await Sharing.isAvailableAsync())) {
        setStatus({ text: 'Compartilhar não está disponível neste aparelho.', error: true });
        setBusy(null);
        return;
      }
      await Sharing.shareAsync(uri, {
        mimeType: 'image/png',
        dialogTitle: mode === 'story' ? 'Compartilhar story 9:16' : 'Compartilhar cartão 4:5',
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
      const permission = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
      if (!permission.granted) {
        setStatus({ text: 'Permita salvar fotos para guardar o cartão.', error: true });
        setBusy(null);
        return;
      }
      await MediaLibrary.Asset.create(uri);
      setStatus({ text: 'Cartão salvo na galeria.' });
    } catch {
      // Expo Go pode não ter o módulo nativo novo de media library. O arquivo
      // já foi gerado; cai no compartilhamento do sistema para o usuário salvar
      // em Fotos/Arquivos sem falhar a ação.
      try {
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, {
            mimeType: 'image/png',
            dialogTitle: 'Salvar cartão 4:5',
          });
          setStatus({ text: 'Escolha onde salvar a imagem.' });
        } else {
          setStatus({ text: 'Não foi possível salvar a imagem.', error: true });
        }
      } catch {
        setStatus({ text: 'Não foi possível salvar a imagem.', error: true });
      }
    }
    setBusy(null);
  };

  return (
    <BottomSheetFrame
      visible={visible}
      onClose={close}
      title="Compartilhar cartão"
      subtitle="Story vertical para o Instagram ou cartão 4:5 para o feed."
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
              Salvar 4:5
            </Btn>
            <Btn
              tone="ghost"
              icon="share"
              disabled={busy !== null}
              onPress={() => void shareImage('feed')}
            >
              Feed 4:5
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
