import { useState } from 'react';
import { Image, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';

import { ApiError, api } from '../api/client';
import type { AvatarMetadata, AvatarUploadFile } from '../api/types';
import { useApp } from '../state/app';
import { avatarErrorCopy, avatarRetryAt, avatarUploadFile } from '../state/avatar';
import { useNav, useTheme } from '../state/context';
import { BottomSheetFrame } from './BottomSheetFrame';
import { Btn, Notice, TextBtn, Txt } from './kit';
import { PlayerAvatar } from './PlayerAvatar';
import { Text } from './text';

/** Recorte quadrado nativo; o servidor ainda centraliza e reencoda em 512×512. */
const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'],
  allowsEditing: true,
  aspect: [1, 1],
  quality: 0.85,
  exif: false,
  allowsMultipleSelection: false,
};

export function AvatarSheet({
  visible,
  avatar,
  onClose,
  onChanged,
}: {
  visible: boolean;
  avatar: AvatarMetadata | null;
  onClose: () => void;
  onChanged: (next: AvatarMetadata | null) => void;
}) {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, visual, visualCatalog } = useApp();
  const token = session?.accessToken ?? null;
  const [picked, setPicked] = useState<AvatarUploadFile | null>(null);
  const [busy, setBusy] = useState<'pick' | 'upload' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cooldownBlocked, setCooldownBlocked] = useState(false);
  const [success, setSuccess] = useState(false);

  const choose = async (source: 'library' | 'camera') => {
    if (!token || busy) {
      return;
    }
    setBusy('pick');
    setError(null);
    setSuccess(false);
    try {
      if (source === 'camera') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          setError('Para tirar a foto, libere a câmera nas configurações do aparelho.');
          return;
        }
      }
      const result =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync(PICKER_OPTIONS)
          : await ImagePicker.launchImageLibraryAsync(PICKER_OPTIONS);
      if (result.canceled) {
        return;
      }
      const asset = result.assets?.[0];
      if (!asset) {
        setError('Não foi possível usar essa imagem. Escolha outra.');
        return;
      }
      setPicked(avatarUploadFile(asset));
    } catch {
      setError(
        source === 'camera'
          ? 'Não foi possível abrir a câmera agora. Tente de novo.'
          : 'Não foi possível abrir a galeria agora. Tente de novo.',
      );
    } finally {
      setBusy(null);
    }
  };

  const upload = async () => {
    if (!token || !picked || busy) {
      return;
    }
    setBusy('upload');
    setError(null);
    setSuccess(false);
    try {
      const uploaded = await api.avatar.upload(token, picked);
      onChanged({
        source: uploaded.source,
        // A rota de conteúdo é a mesma após a troca; a versão evita a imagem
        // antiga em cache no aparelho.
        avatar_url: `${uploaded.avatar_url}?v=${Date.now()}`,
        width: uploaded.width,
        height: uploaded.height,
        size_bytes: uploaded.size_bytes,
        updated_at: new Date().toISOString(),
      });
      setPicked(null);
      setSuccess(true);
      nav.toast('Foto do perfil atualizada.');
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : '';
      setError(
        avatarErrorCopy(code, {
          retryAfterSeconds: cause instanceof ApiError ? cause.retryAfterSeconds : undefined,
          retryAt: cause instanceof ApiError ? avatarRetryAt(cause.body) : null,
        }),
      );
      if (code === 'avatar_change_cooldown') {
        // O servidor é a autoridade do cooldown: não inventamos uma janela no
        // cliente nem reenviamos a mesma foto.
        setCooldownBlocked(true);
        setPicked(null);
      } else if (
        code === 'avatar_rejected' ||
        code === 'invalid_avatar_image' ||
        code === 'avatar_too_large'
      ) {
        // A imagem recusada não fica pronta para reenvio; é preciso escolher outra.
        setPicked(null);
      }
    } finally {
      setBusy(null);
    }
  };

  const close = () => {
    if (busy) {
      return;
    }
    setPicked(null);
    setError(null);
    setSuccess(false);
    setCooldownBlocked(false);
    onClose();
  };

  const hasPhoto = Boolean(avatar?.avatar_url);

  return (
    <BottomSheetFrame
      visible={visible}
      onClose={close}
      title="Foto do perfil"
      subtitle="Escolha o ícone do catálogo ou envie uma foto sua."
      accessibilityLabel="Foto do perfil"
      footer={
        <TextBtn onPress={close} disabled={!!busy}>
          Fechar
        </TextBtn>
      }
    >
      <View style={{ alignItems: 'center', gap: 10 }}>
        {picked ? (
          <View
            accessible
            accessibilityLabel="Prévia da foto escolhida, com recorte quadrado"
            style={{
              width: 96,
              height: 96,
              borderRadius: 48,
              overflow: 'hidden',
              borderWidth: 2,
              borderColor: palette.lime,
              backgroundColor: palette.surface2,
            }}
          >
            <Image
              source={{ uri: picked.uri }}
              style={{ width: 96, height: 96 }}
              resizeMode="cover"
              accessibilityIgnoresInvertColors
            />
          </View>
        ) : (
          <PlayerAvatar
            size={96}
            avatarUrl={avatar?.avatar_url}
            identity={visual}
            catalog={visualCatalog}
          />
        )}
        <Txt variant="tiny">
          {picked
            ? 'Prévia do recorte 1:1'
            : hasPhoto
              ? 'Foto atual do perfil'
              : 'Usando o ícone do catálogo'}
        </Txt>
      </View>

      <View style={{ gap: 6 }}>
        <Txt variant="h3">Usar ícone do catálogo</Txt>
        <Txt variant="tiny">
          Abre o editor de ícone, moldura, destaque e selo. A foto enviada aparece no lugar do ícone
          no perfil e nas listas.
        </Txt>
        <Btn
          tone="ghost"
          onPress={() => {
            close();
            nav.go('identity-editor');
          }}
        >
          Abrir editor de ícone
        </Btn>
      </View>

      <View style={{ gap: 8 }}>
        <Txt variant="h3">Enviar uma foto</Txt>
        <Text style={{ fontSize: 12.5, lineHeight: 18, color: palette.muted }}>
          Escolha uma foto da galeria ou tire uma agora. O recorte é quadrado 1:1 e a moderação
          automática aprova a imagem antes de publicar.
        </Text>

        {cooldownBlocked ? (
          <View accessibilityLiveRegion="polite">
            <Notice tone="orange" icon="clock">
              {error ?? avatarErrorCopy('avatar_change_cooldown')}
            </Notice>
          </View>
        ) : (
          <>
            {picked ? (
              <>
                <Btn tone="primary" icon="check" onPress={() => void upload()} disabled={!!busy}>
                  {busy === 'upload' ? 'Enviando foto…' : 'Enviar foto'}
                </Btn>
                <Btn
                  tone="ghost"
                  icon="image"
                  onPress={() => void choose('library')}
                  disabled={!!busy}
                >
                  Escolher outra
                </Btn>
                <TextBtn
                  muted
                  disabled={!!busy}
                  onPress={() => {
                    setPicked(null);
                    setError(null);
                  }}
                >
                  Descartar seleção
                </TextBtn>
              </>
            ) : (
              <>
                <Btn
                  tone="primary"
                  icon="image"
                  onPress={() => void choose('library')}
                  disabled={!!busy}
                >
                  {busy === 'pick' ? 'Abrindo…' : 'Escolher da galeria'}
                </Btn>
                <Btn
                  tone="ghost"
                  icon="camera"
                  onPress={() => void choose('camera')}
                  disabled={!!busy}
                >
                  Tirar foto
                </Btn>
              </>
            )}
          </>
        )}

        {error && !cooldownBlocked ? (
          <View accessibilityLiveRegion="polite">
            <Notice tone="orange" icon="alert">
              {error}
            </Notice>
          </View>
        ) : null}
        {success && !error ? (
          <View accessibilityLiveRegion="polite">
            <Notice tone="green" icon="check">
              Foto atualizada. A moderação aprovou a imagem.
            </Notice>
          </View>
        ) : null}
      </View>
    </BottomSheetFrame>
  );
}
