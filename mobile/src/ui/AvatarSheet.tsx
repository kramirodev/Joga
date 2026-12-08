import { useEffect, useRef, useState } from 'react';
import { Image, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat, type ImageManipulatorContext } from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system/legacy';

import { ApiError, api } from '../api/client';
import type { AvatarMetadata, AvatarUploadFile } from '../api/types';
import { useApp } from '../state/app';
import {
  AVATAR_MAX_DIMENSION,
  avatarErrorCopy,
  avatarErrorIsRecoverable,
  avatarFileExtension,
  avatarNormalizedUploadFile,
  avatarResizeTarget,
  avatarRetryAt,
  avatarRetryWaitSeconds,
  avatarUploadDiagnostic,
  avatarUploadErrorCode,
  avatarUploadFile,
} from '../state/avatar';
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

/** Qualidade do reencode local antes do multipart. */
const AVATAR_JPEG_QUALITY = 0.85;

/** Arquivo já normalizado (ou copiado) para `file://` no cache do app. */
type PickedAvatar = {
  file: AvatarUploadFile;
  sizeBytes: number | null;
  originalUri: string;
};

function logAvatarDiagnostic(input: Parameters<typeof avatarUploadDiagnostic>[0]): void {
  if (!__DEV__) {
    return;
  }
  console.warn('[avatar]', avatarUploadDiagnostic(input));
}

async function fileSize(uri: string): Promise<number | null> {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) {
      return null;
    }
    return info.size ?? null;
  } catch {
    return null;
  }
}

/**
 * Fallback quando o reencode falha: copia o asset para o cache e envia a cópia.
 * `copyAsync` do legacy aceita `content://` de provedores SAF, que o FormData
 * do React Native não consegue ler direto.
 */
async function copyAssetToCache(asset: ImagePicker.ImagePickerAsset): Promise<PickedAvatar> {
  const cacheDirectory = FileSystem.cacheDirectory;
  if (!cacheDirectory) {
    throw new Error('cache_unavailable');
  }
  const extension = avatarFileExtension(asset);
  const destination = `${cacheDirectory}avatar-${Date.now()}.${extension}`;
  await FileSystem.copyAsync({ from: asset.uri, to: destination });
  const size = await fileSize(destination);
  if (size == null || size <= 0) {
    throw new Error('copy_unreadable');
  }
  return {
    file: avatarUploadFile({
      uri: destination,
      fileName: `avatar.${extension}`,
      mimeType: asset.mimeType,
    }),
    sizeBytes: size,
    originalUri: asset.uri,
  };
}

/**
 * Redimensiona para no máximo 1024 px no maior lado e recomprime em JPEG. O
 * resultado é um arquivo `file://` no cache, que é o único URI enviado.
 */
async function normalizeAsset(asset: ImagePicker.ImagePickerAsset): Promise<PickedAvatar> {
  let context: ImageManipulatorContext | null = null;
  try {
    context = ImageManipulator.manipulate(asset.uri, {
      maxWidth: AVATAR_MAX_DIMENSION,
      maxHeight: AVATAR_MAX_DIMENSION,
    });
    const target = avatarResizeTarget(asset.width, asset.height);
    if (target) {
      context.resize(target);
    }
    const rendered = await context.renderAsync();
    try {
      const saved = await rendered.saveAsync({
        format: SaveFormat.JPEG,
        compress: AVATAR_JPEG_QUALITY,
      });
      if (!saved.uri.startsWith('file://')) {
        throw new Error('not_file_uri');
      }
      const size = await fileSize(saved.uri);
      if (size == null || size <= 0) {
        throw new Error('empty_file');
      }
      return {
        file: avatarNormalizedUploadFile(saved.uri),
        sizeBytes: size,
        originalUri: asset.uri,
      };
    } finally {
      rendered.release();
    }
  } catch {
    return copyAssetToCache(asset);
  } finally {
    // Libera o contexto mesmo quando o decode/render falha no meio.
    context?.release();
  }
}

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
  const [picked, setPicked] = useState<PickedAvatar | null>(null);
  const [busy, setBusy] = useState<'pick' | 'upload' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cooldownBlocked, setCooldownBlocked] = useState(false);
  const [success, setSuccess] = useState(false);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  // Um toque = uma tentativa: o estado `busy` só re-renderiza depois do
  // primeiro await, então o ref fecha a janela de duplo toque.
  const uploadingRef = useRef(false);

  const retryWait = retryAt == null ? 0 : Math.max(0, Math.ceil((retryAt - clock) / 1000));

  useEffect(() => {
    if (retryAt == null) {
      return;
    }
    const timer = setInterval(() => {
      const now = Date.now();
      setClock(now);
      if (now >= retryAt) {
        setRetryAt(null);
        // A espera acabou: o aviso de "aguarde" não pode continuar na tela.
        setError(null);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAt]);

  const clearRetryWait = () => {
    setRetryAt(null);
    setClock(Date.now());
  };

  const choose = async (source: 'library' | 'camera') => {
    if (!token || busy) {
      return;
    }
    setBusy('pick');
    setError(null);
    setSuccess(false);
    clearRetryWait();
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
      let prepared: PickedAvatar;
      try {
        prepared = await normalizeAsset(asset);
      } catch {
        // Nem o reencode nem a cópia para o cache funcionaram: o arquivo é
        // ilegível e a rede não deve ser tentada.
        setPicked(null);
        setError(avatarErrorCopy('invalid_avatar_image'));
        logAvatarDiagnostic({
          originalUri: asset.uri,
          mimeType: asset.mimeType,
          status: null,
        });
        return;
      }
      setPicked(prepared);
      logAvatarDiagnostic({
        originalUri: prepared.originalUri,
        normalizedUri: prepared.file.uri,
        sizeBytes: prepared.sizeBytes,
        mimeType: prepared.file.type,
        status: null,
      });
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
    if (!token || !picked || busy || uploadingRef.current || retryWait > 0) {
      return;
    }
    uploadingRef.current = true;
    setBusy('upload');
    setError(null);
    setSuccess(false);
    try {
      // Defesa extra: só arquivo local `file://` entra no multipart. Sem isso o
      // RN falha antes da requisição e o usuário vê "sem conexão" sem POST.
      if (!picked.file.uri.startsWith('file://')) {
        throw new ApiError(0, 'invalid_avatar_image');
      }
      const size = await fileSize(picked.file.uri);
      if (size == null || size <= 0) {
        throw new ApiError(0, 'invalid_avatar_image');
      }
      const uploaded = await api.avatar.upload(token, picked.file);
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
      logAvatarDiagnostic({
        originalUri: picked.originalUri,
        normalizedUri: picked.file.uri,
        sizeBytes: picked.sizeBytes,
        mimeType: picked.file.type,
        status: 200,
      });
      setPicked(null);
      setSuccess(true);
      clearRetryWait();
      nav.toast('Foto do perfil atualizada.');
    } catch (cause) {
      const hint = {
        retryAfterSeconds: cause instanceof ApiError ? cause.retryAfterSeconds : undefined,
        retryAt: cause instanceof ApiError ? avatarRetryAt(cause.body) : null,
      };
      const code = avatarUploadErrorCode({
        status: cause instanceof ApiError ? cause.status : null,
        code: cause instanceof ApiError ? cause.code : null,
      });
      setError(avatarErrorCopy(code, hint));
      logAvatarDiagnostic({
        originalUri: picked.originalUri,
        normalizedUri: picked.file.uri,
        sizeBytes: picked.sizeBytes,
        mimeType: picked.file.type,
        status: cause instanceof ApiError ? cause.status : null,
      });
      if (code === 'avatar_change_cooldown') {
        // O servidor é a autoridade do cooldown: não inventamos uma janela no
        // cliente nem reenviamos a mesma foto.
        setCooldownBlocked(true);
        setPicked(null);
      } else if (!avatarErrorIsRecoverable(code)) {
        // Arquivo/imagem recusada não fica pronto para reenvio; é preciso
        // escolher outra foto.
        setPicked(null);
      } else if (code === 'rate_limited') {
        // Respeita o Retry-After: a mesma foto espera o prazo antes de nova
        // tentativa, sem reenviar sozinha.
        const seconds = avatarRetryWaitSeconds(hint);
        if (seconds != null) {
          const now = Date.now();
          setClock(now);
          setRetryAt(now + seconds * 1000);
        }
      }
    } finally {
      uploadingRef.current = false;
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
    clearRetryWait();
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
              source={{ uri: picked.file.uri }}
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
                <Btn
                  tone="primary"
                  icon="check"
                  onPress={() => void upload()}
                  disabled={!!busy || retryWait > 0}
                >
                  {retryWait > 0
                    ? `Aguarde ${retryWait}s`
                    : busy === 'upload'
                      ? 'Enviando foto…'
                      : error
                        ? 'Tentar de novo'
                        : 'Enviar foto'}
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
                    clearRetryWait();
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
