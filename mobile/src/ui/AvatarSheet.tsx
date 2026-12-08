import { useState } from 'react';
import { View } from 'react-native';

import { ApiError, api } from '../api/client';
import type { AvatarMetadata, InstagramAvatarResult } from '../api/types';
import { useApp } from '../state/app';
import { avatarErrorCopy, avatarRetryAt, instagramHandleInput } from '../state/avatar';
import { useNav, useTheme } from '../state/context';
import { BottomSheetFrame } from './BottomSheetFrame';
import { Btn, Field, Input, Notice, TextBtn, Txt } from './kit';
import { PlayerAvatar } from './PlayerAvatar';
import { Text } from './text';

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
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState<'import' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InstagramAvatarResult | null>(null);

  const importPhoto = async () => {
    if (!token || busy) {
      return;
    }
    if (!url.trim()) {
      setError('Digite um @ válido (letras, números, ponto e _).');
      return;
    }
    const normalized = instagramHandleInput(url);
    if (!normalized) {
      setError('Digite um @ válido (letras, números, ponto e _).');
      return;
    }
    setBusy('import');
    setError(null);
    try {
      const imported = await api.avatar.importInstagram(token, normalized.url);
      setResult(imported);
      onChanged({
        source: imported.source,
        avatar_url: imported.avatar_url,
        username: imported.username,
        width: null,
        height: null,
        size_bytes: null,
        updated_at: new Date().toISOString(),
      });
      nav.toast('Foto do Instagram importada.');
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : '';
      setError(
        avatarErrorCopy(code, {
          retryAfterSeconds: cause instanceof ApiError ? cause.retryAfterSeconds : undefined,
          retryAt: cause instanceof ApiError ? avatarRetryAt(cause.body) : null,
        }),
      );
    } finally {
      setBusy(null);
    }
  };

  const removePhoto = async () => {
    if (!token || busy) {
      return;
    }
    setBusy('remove');
    setError(null);
    try {
      await api.avatar.removeInstagram(token);
      setResult(null);
      setUrl('');
      onChanged(null);
      nav.toast('Foto removida. Seu ícone do catálogo voltou.');
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : '';
      setError(
        avatarErrorCopy(code, {
          retryAfterSeconds: cause instanceof ApiError ? cause.retryAfterSeconds : undefined,
          retryAt: cause instanceof ApiError ? avatarRetryAt(cause.body) : null,
        }),
      );
    } finally {
      setBusy(null);
    }
  };

  const close = () => {
    if (busy) {
      return;
    }
    setUrl('');
    setError(null);
    onClose();
  };

  return (
    <BottomSheetFrame
      visible={visible}
      onClose={close}
      title="Foto do perfil"
      subtitle="Escolha o ícone do catálogo ou importe a foto do seu perfil público do Instagram."
      accessibilityLabel="Foto do perfil"
      footer={<TextBtn onPress={close}>Fechar</TextBtn>}
    >
      <View style={{ alignItems: 'center', gap: 10 }}>
        <PlayerAvatar
          size={96}
          avatarUrl={result?.avatar_url ?? avatar?.avatar_url}
          identity={visual}
          catalog={visualCatalog}
        />
        <Txt variant="tiny">
          {result?.username
            ? `@${result.username}`
            : avatar?.username
              ? `@${avatar.username}`
              : 'Usando o ícone do catálogo'}
        </Txt>
      </View>

      <View style={{ gap: 6 }}>
        <Txt variant="h3">Usar ícone do catálogo</Txt>
        <Txt variant="tiny">Abre o editor atual de ícone, moldura, destaque e selo.</Txt>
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
        <Txt variant="h3">Importar do Instagram</Txt>
        <Text style={{ fontSize: 12.5, lineHeight: 18, color: palette.muted }}>
          Ao importar, você autoriza o uso da foto do seu perfil público; pode remover quando
          quiser.
        </Text>
        <Field label="Seu @ no Instagram">
          <Input
            value={url}
            onChangeText={setUrl}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            placeholder="@seu_perfil"
            maxLength={120}
          />
        </Field>
        <Btn tone="primary" onPress={() => void importPhoto()} disabled={!!busy || !url.trim()}>
          {busy === 'import' ? 'Importando…' : 'Importar do Instagram'}
        </Btn>
        {result || avatar?.avatar_url ? (
          <Btn tone="ghost" onPress={() => void removePhoto()} disabled={!!busy}>
            {busy === 'remove' ? 'Removendo…' : 'Remover foto'}
          </Btn>
        ) : null}
        {error ? (
          <Notice tone="orange" icon="alert">
            {error}
          </Notice>
        ) : null}
        {!error && avatar?.source === 'instagram' ? (
          <Notice tone="green" icon="check">
            Foto do Instagram ativa. A remoção é imediata.
          </Notice>
        ) : null}
      </View>
    </BottomSheetFrame>
  );
}
