import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, Pressable, Share, View } from 'react-native';

import { api, ApiError } from '../api/client';
import type { CpfStatus, Device, Passkey } from '../api/types';
import { authConfig } from '../auth/config';
import { createPasskey, passkeyAvailable } from '../passkey';
import { useApp } from '../state/app';
import { useNav, useTheme } from '../state/context';
import { profileTagLabel } from '../state/profileState';
import {
  canDeleteAccount,
  isDeleteConfirmation,
  privacyDeleteMessage,
  privacyExportMessage,
  privacyExportSummaryText,
} from '../state/privacy';
import { Icon } from '../ui/icons';
import {
  Badge,
  Btn,
  Card,
  CardList,
  Field,
  Input,
  Kv,
  ListIcon,
  ListRow,
  LoadingState,
  Notice,
  Page,
  Row,
  Seg,
  SegBtn,
  StateScreen,
  Toggle,
  Txt,
} from '../ui/kit';
import { formatDateShort } from '../ui/datetime';
import { Text } from '../ui/text';
import { ThemeArt } from '../ui/themeArtView';
import { SOLID_CARD_THEME_ID, themes, type CardThemeId, type ThemeArtKey } from '../ui/themes';
import type { ScreenDef } from './types';

function Settings() {
  const nav = useNav();
  const { palette } = useTheme();
  const items = [
    {
      icon: 'bolt' as const,
      title: 'Personalização',
      sub: 'Temas, densidade, home, sons e háptica',
      go: 'customization',
    },
    {
      icon: 'user' as const,
      title: 'Conta e perfil',
      sub: 'Nome, tag e e-mail',
      go: 'profile-edit',
    },
    {
      icon: 'wallet' as const,
      title: 'Monetização',
      sub: 'Requisições e reembolsos',
      go: 'monetization',
    },
    {
      icon: 'chat' as const,
      title: 'Notificações',
      sub: 'Prazos, partidas, pagamentos e social',
      go: 'notifications',
    },
    {
      icon: 'eye' as const,
      title: 'Privacidade',
      sub: 'Convites, região e bloqueios',
      go: 'privacy',
    },
    {
      icon: 'eye' as const,
      title: 'Acessibilidade',
      sub: 'Fonte, movimento e alvos',
      go: 'accessibility',
    },
    {
      icon: 'shield' as const,
      title: 'Segurança',
      sub: 'Passkeys, dispositivos e sessões',
      go: 'security',
    },
    {
      icon: 'mail' as const,
      title: 'Credenciais de login',
      sub: 'E-mail que autentica a conta',
      go: 'credentials',
    },
    {
      icon: 'download' as const,
      title: 'Privacidade e dados',
      sub: 'Exportar e apagar seus dados',
      go: 'privacy-data',
    },
    {
      icon: 'info' as const,
      title: 'Termos e privacidade',
      sub: 'Termos, privacidade e cancelamento',
      go: 'terms-privacy',
    },
    {
      icon: 'chat' as const,
      title: 'Ajuda e suporte',
      sub: 'Contestação, moderação e pagamentos',
      go: 'support',
    },
    {
      icon: 'info' as const,
      title: 'Sobre o JOGA',
      sub: 'Versão, licenças e ambiente',
      go: 'about',
    },
  ];
  return (
    <Page brandHeader title="Configurações">
      <CardList>
        {items.map((item, index) => (
          <ListRow
            key={item.title}
            last={index === items.length - 1}
            onPress={() => nav.go(item.go)}
          >
            <ListIcon icon={item.icon} />
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                  {item.title}
                </Text>
              </View>
              <Text style={{ fontSize: 13, color: palette.muted }}>{item.sub}</Text>
            </View>
            <Text style={{ color: palette.muted }}>›</Text>
          </ListRow>
        ))}
      </CardList>
      <Btn tone="ghost" icon="logout" modal="logout">
        Sair da conta
      </Btn>
    </Page>
  );
}

function Accessibility() {
  const nav = useNav();
  const { accessibility, setAccessibility } = useApp();
  const [size, setSize] = useState(accessibility.fontScale);
  const [motion, setMotion] = useState(accessibility.reducedMotion);
  const [targets, setTargets] = useState(accessibility.largeTargets);

  const save = async () => {
    try {
      await setAccessibility({ fontScale: size, reducedMotion: motion, largeTargets: targets });
      nav.toast('Preferências de acessibilidade salvas.');
    } catch {
      nav.toast('Não foi possível salvar as preferências.');
    }
  };

  return (
    <Page brandHeader title="Acessibilidade">
      <Card>
        <Row between>
          <Txt variant="h3">Tamanho do texto</Txt>
          <Badge tone="green">LIVRE</Badge>
        </Row>
        <Seg style={{ marginTop: 8 }}>
          {['A', 'AA', 'AAA'].map((item) => (
            <SegBtn
              key={item}
              on={size === item}
              onPress={() => setSize(item as 'A' | 'AA' | 'AAA')}
            >
              {item}
            </SegBtn>
          ))}
        </Seg>
      </Card>
      <Card>
        <Row between>
          <Txt variant="h3">Reduzir movimento</Txt>
          <Toggle checked={motion} onChange={setMotion} />
        </Row>
        <Row between style={{ marginTop: 12 }}>
          <Txt variant="h3">Alvos de toque ampliados</Txt>
          <Toggle checked={targets} onChange={setTargets} />
        </Row>
      </Card>
      <Notice tone="green" icon="shield">
        Essas preferências não são itens de catálogo e não dependem do passe. Elas ficam salvas
        neste aparelho.
      </Notice>
      <Btn tone="primary" onPress={save}>
        Salvar preferências
      </Btn>
    </Page>
  );
}

function Customization() {
  const nav = useNav();
  const { themeId, setTheme, cardThemeId, setCardTheme, palette } = useTheme();
  const [density, setDensity] = useState('Confortável');
  const [sounds, setSounds] = useState(true);
  const [animations, setAnimations] = useState(true);
  const cardThemes = themes.filter((theme) => theme.id !== 'claro' && theme.id !== 'escuro');
  const cardOptions: {
    id: CardThemeId;
    name: string;
    art: ThemeArtKey | null;
    samples: string[];
    active: string;
    activeInk: string;
  }[] = [
    ...cardThemes.map((theme) => ({
      id: theme.id,
      name: theme.name,
      art: theme.art,
      samples: [theme.palette.bg, theme.palette.brand, theme.palette.ink],
      active: theme.palette.brand,
      activeInk: theme.palette.brandInk,
    })),
    {
      // Fundo sólido: usa a superfície do card e a marca do tema atual do app.
      id: SOLID_CARD_THEME_ID,
      name: 'Sem arte',
      art: null,
      samples: [palette.surface2, palette.ink, palette.line],
      active: palette.brand,
      activeInk: palette.brandInk,
    },
  ];
  return (
    <Page brandHeader title="Personalização">
      <Row between>
        <Badge tone="green">GRÁTIS</Badge>
        <Badge>APARÊNCIA</Badge>
      </Row>
      <Card>
        <Txt variant="h3">Tema do app</Txt>
        <Txt variant="tiny" style={{ marginTop: 4 }}>
          Aplica ao app inteiro: claro ou escuro.
        </Txt>
        <View style={{ marginTop: 12 }}>
          <Seg>
            <SegBtn on={themeId !== 'escuro'} onPress={() => setTheme('claro')}>
              Claro
            </SegBtn>
            <SegBtn on={themeId === 'escuro'} onPress={() => setTheme('escuro')}>
              Escuro
            </SegBtn>
          </Seg>
        </View>
      </Card>
      <Card>
        <Txt variant="h3">Card do perfil</Txt>
        <Txt variant="tiny" style={{ marginTop: 4 }}>
          Muda as cores do card do seu perfil e do card compartilhável.
        </Txt>
        <View style={{ marginTop: 12, gap: 8 }}>
          {cardOptions.map((option) => {
            const selected = option.id === cardThemeId;
            return (
              <Pressable
                key={option.id}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={
                  option.art ? `Tema ${option.name}` : `Card ${option.name.toLowerCase()}`
                }
                onPress={() => {
                  void setCardTheme(option.id).then((synced) => {
                    if (!synced) {
                      nav.toast(
                        'Card salvo neste aparelho. Vamos tentar enviar de novo quando você abrir o app.',
                      );
                    }
                  });
                }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 8,
                  borderRadius: 12,
                  borderWidth: 1.5,
                  borderColor: selected ? palette.brand : palette.line,
                  backgroundColor: selected ? palette.surface2 : palette.surface,
                  opacity: pressed ? 0.9 : 1,
                })}
              >
                <View
                  style={{
                    width: 64,
                    height: 46,
                    borderRadius: 9,
                    overflow: 'hidden',
                    backgroundColor: palette.surface2,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {option.art ? (
                    <ThemeArt art={option.art} />
                  ) : (
                    <Text style={{ fontSize: 9, fontWeight: '900', color: palette.ink }}>
                      JOGA.
                    </Text>
                  )}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    numberOfLines={1}
                    style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}
                  >
                    {option.name}
                  </Text>
                  <Text style={{ fontSize: 12, color: palette.muted, marginTop: 1 }}>
                    {option.art ? 'Arte do card' : 'Fundo sólido'}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 4, marginTop: 6 }}>
                    {option.samples.map((color, index) => (
                      <View
                        key={`${option.id}-sample-${index}`}
                        style={{
                          width: 18,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: color,
                          borderWidth: 1,
                          borderColor: palette.line,
                        }}
                      />
                    ))}
                  </View>
                </View>
                <View
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 12,
                    borderWidth: 1.5,
                    borderColor: selected ? option.active : palette.line,
                    backgroundColor: selected ? option.active : 'transparent',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {selected ? <Icon name="check" size={14} color={option.activeInk} /> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
        <Txt variant="tiny" style={{ marginTop: 10 }}>
          O card é salvo na sua conta e aparece no perfil que outros jogadores veem. Sem conexão,
          ele fica em cache neste aparelho e é enviado de novo ao abrir o app.
        </Txt>
      </Card>
      <Card>
        <Txt variant="h3">Densidade dos cartões</Txt>
        <Seg style={{ marginTop: 8 }}>
          {['Confortável', 'Compacta'].map((item) => (
            <SegBtn key={item} on={density === item} onPress={() => setDensity(item)}>
              {item}
            </SegBtn>
          ))}
        </Seg>
      </Card>
      <Card>
        <Row between>
          <Txt variant="h3">Blocos da home</Txt>
          <Txt variant="tiny">ordem</Txt>
        </Row>
        <View style={{ marginTop: 6 }}>
          {['Próxima partida', 'Saldo', 'Missão', 'Temporada'].map((item, index) => (
            <View
              key={item}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 11,
                borderBottomWidth: index === 3 ? 0 : 1,
                borderBottomColor: palette.line,
              }}
            >
              <Text style={{ width: 24, fontWeight: '900', color: palette.ink }}>{index + 1}</Text>
              <Text style={{ flex: 1, fontSize: 14, fontWeight: '800', color: palette.ink }}>
                {item}
              </Text>
              <Text style={{ color: palette.muted }}>⋯</Text>
            </View>
          ))}
        </View>
      </Card>
      <Card>
        <Row between>
          <Txt variant="h3">Sons e háptica</Txt>
          <Toggle checked={sounds} onChange={setSounds} />
        </Row>
        <Row between style={{ marginTop: 12 }}>
          <Txt variant="h3">Animações</Txt>
          <Toggle checked={animations} onChange={setAnimations} />
        </Row>
      </Card>
    </Page>
  );
}

function passkeyError(error: unknown): string {
  if (error instanceof ApiError) {
    const map: Record<string, string> = {
      invalid_passkey: 'Não foi possível validar a passkey.',
      passkey_already_registered: 'Esta passkey já está cadastrada.',
      rate_limited: 'Muitas tentativas. Aguarde e tente novamente.',
      invalid_token: 'Sua sessão expirou. Entre novamente.',
    };
    return map[error.code] ?? 'Não foi possível concluir a passkey.';
  }
  return 'Não foi possível concluir a passkey.';
}

function Security() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session } = useApp();
  const [keys, setKeys] = useState<Passkey[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (session) {
      api.auth
        .passkeys(session.accessToken)
        .then((result) => setKeys(result.credentials))
        .catch(() => undefined);
    }
  }, [session]);
  const list = keys.map((item) => ({
    id: item.credential_id,
    name: item.name ?? 'Passkey',
    sub: item.last_used_at
      ? `último uso em ${formatDateShort(item.last_used_at)}`
      : `cadastrada em ${formatDateShort(item.created_at)}`,
  }));
  const revoke = async (id: string) => {
    if (!session) {
      return;
    }
    try {
      await api.auth.revokePasskey(session.accessToken, id);
      setKeys((current) => current.filter((item) => item.credential_id !== id));
      nav.toast('Passkey revogada.');
    } catch (error) {
      nav.toast(passkeyError(error));
    }
  };
  const addPasskey = async () => {
    if (!session || busy) {
      return;
    }
    if (!passkeyAvailable()) {
      nav.toast('A passkey exige o development build Android; o módulo iOS ainda não existe.');
      return;
    }
    setBusy(true);
    try {
      const options = await api.auth.passkeyRegistrationOptions(session.accessToken);
      const credential = await createPasskey(options.public_key);
      await api.auth.passkeyRegistrationVerify(
        session.accessToken,
        options.challenge_id,
        credential,
        Platform.OS === 'ios' ? 'iPhone' : 'Android',
      );
      const refreshed = await api.auth.passkeys(session.accessToken);
      setKeys(refreshed.credentials);
      nav.toast('Passkey adicionada.');
    } catch (error) {
      nav.toast(passkeyError(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page brandHeader title="Segurança">
      <Card>
        <Row between>
          <Txt variant="h3">Passkeys</Txt>
          <Badge tone="green">{list.length} ativas</Badge>
        </Row>
        <View style={{ marginTop: 6 }}>
          {list.length === 0 ? (
            <Txt variant="tiny" style={{ paddingVertical: 10 }}>
              Nenhuma passkey cadastrada. Adicione uma para entrar sem código.
            </Txt>
          ) : null}
          {list.map((item, index) => (
            <View
              key={item.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                paddingVertical: 11,
                borderBottomWidth: index === list.length - 1 ? 0 : 1,
                borderBottomColor: palette.line,
              }}
            >
              <Text style={{ color: palette.ink }}>◈</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                  {item.name}
                </Text>
                <Text style={{ fontSize: 13, color: palette.muted }}>{item.sub}</Text>
              </View>
              <Btn tone="ghost" small block={false} onPress={() => revoke(item.id)}>
                Revogar
              </Btn>
            </View>
          ))}
        </View>
        <View style={{ marginTop: 10 }}>
          <Btn tone="primary" icon="plus" onPress={addPasskey} disabled={busy}>
            {busy ? 'Abrindo…' : 'Adicionar passkey'}
          </Btn>
        </View>
      </Card>
      <CardList>
        {[
          {
            icon: 'mail' as const,
            title: 'Credenciais de login',
            sub: 'E-mail ativo e troca de endereço',
            go: 'credentials',
          },
          {
            icon: 'lock' as const,
            title: 'Trocar senha',
            sub: 'Senha atual e nova senha',
            go: 'change-password',
          },
          ...(authConfig.phoneEnabled
            ? [
                {
                  icon: 'user' as const,
                  title: 'Trocar telefone',
                  sub: 'Confirme por código no telefone atual',
                  go: 'phone-change',
                },
              ]
            : []),
          {
            icon: 'eye' as const,
            title: 'Dispositivos e sessões',
            sub: 'Sessões ativas da conta',
            go: 'devices',
          },
          {
            icon: 'shield' as const,
            title: 'Recuperação de conta',
            sub: 'Passkey + análise de risco',
            go: 'recovery',
          },
        ].map((item, index, all) => (
          <ListRow key={item.title} last={index === all.length - 1} onPress={() => nav.go(item.go)}>
            <ListIcon icon={item.icon} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                {item.title}
              </Text>
              <Text style={{ fontSize: 13, color: palette.muted }}>{item.sub}</Text>
            </View>
            <Text style={{ color: palette.muted }}>›</Text>
          </ListRow>
        ))}
      </CardList>
      <Notice tone="orange" icon="lock">
        {authConfig.phoneEnabled
          ? 'Trocar o telefone encerra todas as sessões.'
          : 'A troca de e-mail encerra as outras sessões e mantém esta ativa.'}
      </Notice>
    </Page>
  );
}

function Devices() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session } = useApp();
  const [devices, setDevices] = useState<Device[]>([]);
  useEffect(() => {
    if (session) {
      api.auth
        .devices(session.accessToken)
        .then((result) => setDevices(result.devices))
        .catch(() => undefined);
    }
  }, [session]);
  const list = devices.map((item) => ({
    id: item.id,
    name: item.name ?? item.platform,
    sub: item.last_seen_at ? `último acesso ${formatDateShort(item.last_seen_at)}` : 'sessão ativa',
  }));
  const revoke = async (id: string) => {
    if (!session) {
      return;
    }
    try {
      await api.auth.revokeDevice(session.accessToken, id);
      setDevices((current) => current.filter((item) => item.id !== id));
      nav.toast('Sessão revogada.');
    } catch {
      nav.toast('Não foi possível revogar esta sessão.');
    }
  };
  return (
    <Page brandHeader title="Dispositivos">
      {list.length === 0 ? (
        <Card>
          <Txt variant="tiny">Nenhuma sessão ativa encontrada.</Txt>
        </Card>
      ) : (
        <CardList>
          {list.map((item, index) => (
            <ListRow key={item.id} last={index === list.length - 1}>
              <Text style={{ color: palette.ink }}>◉</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                  {item.name}
                </Text>
                <Text style={{ fontSize: 13, color: palette.muted }}>{item.sub}</Text>
              </View>
              <Btn tone="ghost" small block={false} onPress={() => revoke(item.id)}>
                Revogar
              </Btn>
            </ListRow>
          ))}
        </CardList>
      )}
    </Page>
  );
}

function Privacy() {
  const nav = useNav();
  const { palette } = useTheme();
  const [invites, setInvites] = useState('Amigos');
  const [showRegion, setShowRegion] = useState(true);
  return (
    <Page brandHeader title="Privacidade">
      <Card>
        <Row between>
          <Txt variant="h3">Quem pode me convidar</Txt>
          <Badge>amigos</Badge>
        </Row>
        <Seg style={{ marginTop: 8 }}>
          {['Todos', 'Amigos', 'Ninguém'].map((item) => (
            <SegBtn key={item} on={invites === item} onPress={() => setInvites(item)}>
              {item}
            </SegBtn>
          ))}
        </Seg>
      </Card>
      <Card>
        <Row between>
          <Txt variant="h3">Mostrar região no perfil</Txt>
          <Toggle checked={showRegion} onChange={setShowRegion} />
        </Row>
        <Txt variant="tiny" style={{ marginTop: 6 }}>
          Apenas cidade e raio aproximado. Nunca endereço, bairro exato ou coordenada.
        </Txt>
      </Card>
      <Card>
        <Row between>
          <Txt variant="h3">Quem pode ver meu histórico</Txt>
          <Badge>público</Badge>
        </Row>
        <Txt variant="tiny" style={{ marginTop: 6 }}>
          Divisão, nível, partidas e conquistas. Valores financeiros e telefone nunca.
        </Txt>
      </Card>
      <CardList>
        {[
          {
            icon: 'lock' as const,
            title: 'Bloqueios',
            sub: 'Gerencie a partir do perfil do jogador',
            go: 'friends',
          },
          {
            icon: 'chat' as const,
            title: 'Notificações',
            sub: 'Prazos, partidas e social',
            go: 'notifications',
          },
        ].map((item, index, all) => (
          <ListRow key={item.title} last={index === all.length - 1} onPress={() => nav.go(item.go)}>
            <ListIcon icon={item.icon} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                {item.title}
              </Text>
              <Text style={{ fontSize: 13, color: palette.muted }}>{item.sub}</Text>
            </View>
            <Text style={{ color: palette.muted }}>›</Text>
          </ListRow>
        ))}
      </CardList>
    </Page>
  );
}

function Cpf() {
  const nav = useNav();
  const { session } = useApp();
  const [status, setStatus] = useState<CpfStatus | null>(null);
  const [value, setValue] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = () => {
    if (!session) {
      setLoading(false);
      return;
    }
    setLoading(true);
    api.profile
      .cpf(session.accessToken)
      .then(setStatus)
      .catch(() => nav.toast('Não foi possível consultar o CPF.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const save = async () => {
    if (!session || busy) {
      return;
    }
    const digits = value.replace(/\D/g, '');
    if (digits.length !== 11) {
      nav.toast('Informe um CPF com 11 dígitos.');
      return;
    }
    setBusy(true);
    try {
      setStatus(await api.profile.updateCpf(session.accessToken, digits));
      setValue('');
      nav.toast('CPF salvo para a nota fiscal.');
    } catch (error) {
      nav.toast(
        error instanceof ApiError && error.code === 'invalid_cpf'
          ? 'CPF inválido.'
          : 'Não foi possível salvar o CPF.',
      );
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!session || busy) {
      return;
    }
    setBusy(true);
    try {
      setStatus(await api.profile.clearCpf(session.accessToken));
      nav.toast('CPF removido do perfil.');
    } catch {
      nav.toast('Não foi possível remover o CPF.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <Page brandHeader title="CPF para nota fiscal">
        <LoadingState label="Consultando o CPF do perfil." variant="cards" />
      </Page>
    );
  }

  return (
    <Page brandHeader title="CPF para nota fiscal">
      <Card>
        <Row between>
          <Txt variant="h3">CPF no perfil</Txt>
          <Badge tone={status?.cpf_present ? 'green' : 'orange'}>
            {status?.cpf_present ? 'INFORMADO' : 'NÃO INFORMADO'}
          </Badge>
        </Row>
        {status?.cpf_present ? (
          <Kv label="CPF" value={status.cpf_masked ?? '•••'} />
        ) : (
          <Txt variant="tiny" style={{ marginTop: 6 }}>
            O CPF é usado na NFS-e emitida pelo estabelecimento pelo uso da quadra. Ele não aparece
            no perfil público.
          </Txt>
        )}
      </Card>
      <Field label={status?.cpf_present ? 'Substituir CPF' : 'Informar CPF'}>
        <Input
          value={value}
          onChangeText={setValue}
          keyboardType="number-pad"
          maxLength={14}
          placeholder="000.000.000-00"
          autoCorrect={false}
        />
      </Field>
      <Btn tone="primary" onPress={save} disabled={busy || value.replace(/\D/g, '').length !== 11}>
        {busy ? 'Salvando…' : 'Salvar CPF'}
      </Btn>
      {status?.cpf_present ? (
        <Btn tone="ghost" onPress={remove} disabled={busy}>
          Remover CPF do perfil
        </Btn>
      ) : null}
      <Notice tone="blue" icon="shield">
        O CPF é armazenado de forma protegida. A NFS-e de intermediação é emitida pelo JOGA contra o
        mesmo titular.
      </Notice>
    </Page>
  );
}

function LgpdExport() {
  const { palette } = useTheme();
  return (
    <Page brandHeader title="Exportar dados">
      <Card>
        <Txt variant="h3">O que entra</Txt>
        <View style={{ marginTop: 6 }}>
          {[
            'Perfil, modalidades e disponibilidade',
            'Partidas, resultados e divisão',
            'Ingressos, reservas e recibos',
            'Mensagens e consentimentos',
          ].map((item, index) => (
            <View
              key={item}
              style={{
                flexDirection: 'row',
                gap: 8,
                paddingVertical: 11,
                borderBottomWidth: index === 3 ? 0 : 1,
                borderBottomColor: palette.line,
              }}
            >
              <Icon name="check" size={16} color={palette.ink} />
              <Text style={{ flex: 1, fontSize: 14, fontWeight: '800', color: palette.ink }}>
                {item}
              </Text>
            </View>
          ))}
        </View>
      </Card>
      <Notice tone="green" icon="shield">
        A exportação é gratuita e não exige passe. Dados de terceiros são omitidos. O pedido é
        atendido pelo suporte enquanto não há fluxo automático no app.
      </Notice>
      <Btn tone="primary" go="support" icon="chat">
        Solicitar pelo suporte
      </Btn>
      <Btn tone="ghost" go="lgpd-delete">
        Excluir minha conta
      </Btn>
    </Page>
  );
}

function LgpdDelete() {
  const [confirmation, setConfirmation] = useState('');
  const canDelete = confirmation.trim().toUpperCase() === 'EXCLUIR';
  return (
    <Page brandHeader title="Excluir conta">
      <Card tone="red">
        <Txt variant="h3">O que acontece</Txt>
        <Txt variant="tiny" style={{ marginTop: 6 }}>
          Sua conta, perfil, identidade, mensagens e preferências são excluídos. Registros
          financeiros e fiscais podem ser retidos pelo prazo legal. O saldo de crédito comprado
          segue a política de encerramento; a franquia do passe já disponibilizada não é
          reembolsada.
        </Txt>
      </Card>
      <Field label="Digite EXCLUIR para confirmar">
        <Input
          value={confirmation}
          onChangeText={setConfirmation}
          placeholder="EXCLUIR"
          maxLength={7}
          autoCapitalize="characters"
          autoCorrect={false}
        />
      </Field>
      <Notice tone="blue" icon="chat">
        A exclusão automática ainda não está disponível no app. Envie o pedido pelo suporte para
        preservar o contraditório e os prazos legais.
      </Notice>
      <Btn tone="danger" go="support" disabled={!canDelete}>
        Solicitar exclusão pelo suporte
      </Btn>
      <Btn tone="ghost" back>
        Cancelar
      </Btn>
    </Page>
  );
}

function PrivacyData() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, privacy, signOut } = useApp();
  const canDelete = canDeleteAccount(privacy);
  const [exporting, setExporting] = useState(false);
  const [exportData, setExportData] = useState<unknown>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const exact = isDeleteConfirmation(confirmation);

  const runExport = async () => {
    if (!session || exporting) {
      return;
    }
    setExporting(true);
    setExportError(null);
    try {
      const data = await api.privacy.export(session.accessToken);
      setExportData(data);
      AccessibilityInfo.announceForAccessibility('Exportação pronta para compartilhar.');
    } catch (error) {
      setExportError(privacyExportMessage(error instanceof ApiError ? error.code : null));
    } finally {
      setExporting(false);
    }
  };

  const shareExport = async () => {
    if (exportData == null || sharing) {
      return;
    }
    setSharing(true);
    const json = JSON.stringify(exportData, null, 2);
    try {
      const FileSystem = await import('expo-file-system/legacy');
      if (FileSystem.cacheDirectory) {
        const uri = `${FileSystem.cacheDirectory}joga-meus-dados.json`;
        await FileSystem.writeAsStringAsync(uri, json, {
          encoding: FileSystem.EncodingType.UTF8,
        });
        const Sharing = await import('expo-sharing');
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, {
            mimeType: 'application/json',
            dialogTitle: 'Compartilhar meus dados',
            UTI: 'public.json',
          });
          return;
        }
      }
      await Share.share({ message: json, title: 'Meus dados no JOGA' });
    } catch {
      nav.toast('Não foi possível compartilhar agora.');
    } finally {
      setSharing(false);
    }
  };

  const removeAccount = async () => {
    if (!session || deleting || !exact) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.privacy.delete(session.accessToken, confirmation);
      await signOut();
      nav.toast('Sua conta foi apagada.');
    } catch (error) {
      setDeleteError(privacyDeleteMessage(error instanceof ApiError ? error.code : null));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Page brandHeader title="Privacidade e dados">
      <Card>
        <Txt variant="h3">Exportar meus dados</Txt>
        <Txt variant="tiny" style={{ marginTop: 6 }}>
          Você recebe uma cópia dos seus dados em JSON. Compartilhe apenas com quem confia.
        </Txt>
        <View style={{ marginTop: 12 }}>
          <Btn tone="primary" icon="download" onPress={runExport} disabled={exporting}>
            {exporting ? 'Preparando…' : 'Preparar exportação'}
          </Btn>
        </View>
        {exportError ? (
          <View style={{ marginTop: 10 }}>
            <Notice tone="orange" icon="alert">
              {exportError}
            </Notice>
          </View>
        ) : null}
        {exportData != null ? (
          <View
            style={{
              marginTop: 14,
              paddingTop: 12,
              borderTopWidth: 1,
              borderTopColor: palette.line,
              gap: 8,
            }}
          >
            <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: '800', color: palette.ink }}>
              Resumo da exportação
            </Text>
            <Text
              style={{
                fontSize: 12.5,
                lineHeight: 19,
                color: palette.muted,
                fontVariant: ['tabular-nums'],
              }}
            >
              {privacyExportSummaryText(exportData)}
            </Text>
            <Btn tone="ghost" icon="share" onPress={shareExport} disabled={sharing}>
              {sharing ? 'Abrindo…' : 'Compartilhar JSON'}
            </Btn>
          </View>
        ) : null}
      </Card>

      <Card tone={canDelete ? 'red' : 'flat'} style={{ gap: 10 }}>
        <Txt variant="h3">Apagar meus dados</Txt>
        <Txt variant="tiny">
          Serão apagados nome, e-mail, telefone, bio e preferências. Partidas, resultados,
          financeiro e registros de moderação permanecem pelo prazo legal.
        </Txt>
        <Txt variant="tiny">
          A ação encerra sua sessão e não pode ser desfeita. O acesso à conta também é revogado.
        </Txt>
        {canDelete ? (
          <>
            <Field label="Digite APAGAR para confirmar">
              <Input
                value={confirmation}
                onChangeText={setConfirmation}
                placeholder="APAGAR"
                maxLength={6}
                autoCapitalize="characters"
                autoCorrect={false}
              />
            </Field>
            {deleteError ? (
              <Notice tone="orange" icon="alert">
                {deleteError}
              </Notice>
            ) : null}
            <Btn tone="danger" onPress={removeAccount} disabled={!exact || deleting}>
              {deleting ? 'Apagando…' : 'Apagar meus dados'}
            </Btn>
          </>
        ) : (
          <>
            <Notice tone="orange" icon="shield">
              Sua conta tem uma restrição ativa. Fale com o suporte para tratar da exclusão.
            </Notice>
            <Btn tone="ghost" go="support">
              Falar com o suporte
            </Btn>
          </>
        )}
      </Card>

      <Notice tone="blue" icon="shield">
        A exportação é gratuita. A restrição de conta não impede você de baixar seus dados.
      </Notice>
    </Page>
  );
}

function TermsPrivacy() {
  const nav = useNav();
  const { palette } = useTheme();
  const [terms, setTerms] = useState<{ id: string; version: string } | null>(null);
  const [termsReady, setTermsReady] = useState(false);
  useEffect(() => {
    let active = true;
    api.legal
      .currentTerms()
      .then((result) => {
        if (active) {
          setTerms(result.terms);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) {
          setTermsReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);
  const items = [
    {
      icon: 'info' as const,
      title: 'Termos de uso',
      sub: termsReady
        ? terms
          ? `Versão ${terms.version} aprovada`
          : 'Nenhuma versão aprovada publicada'
        : 'Consultando a versão vigente…',
      readOnly: true,
    },
    {
      icon: 'shield' as const,
      title: 'Política de privacidade',
      sub: 'LGPD, localização e retenção',
      readOnly: true,
    },
    {
      icon: 'clock' as const,
      title: 'Política de cancelamento',
      sub: 'Prazos, faltas e devolução',
      readOnly: false,
    },
    {
      icon: 'wallet' as const,
      title: 'Política de ingressos',
      sub: 'Validade, consumo e devolução',
      readOnly: false,
    },
  ];
  return (
    <Page brandHeader title="Termos e privacidade">
      <CardList>
        {items.map((item, index) => (
          <ListRow
            key={item.title}
            last={index === items.length - 1}
            onPress={() => {
              if (item.readOnly) {
                nav.go('terms', { readOnly: 1 });
                return;
              }
              nav.toast('Conteúdo disponível pelo suporte.');
            }}
          >
            <ListIcon icon={item.icon} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                {item.title}
              </Text>
              <Text style={{ fontSize: 13, color: palette.muted }}>{item.sub}</Text>
            </View>
            <Text style={{ color: palette.muted }}>›</Text>
          </ListRow>
        ))}
      </CardList>
      <Notice tone="blue" icon="info">
        A versão vigente é a publicada. Quando uma nova versão exige aceite, a compra de crédito
        mostra o texto antes de abrir o Pix.
      </Notice>
    </Page>
  );
}

function Support() {
  const nav = useNav();
  const { palette } = useTheme();
  const items = [
    {
      icon: 'home' as const,
      title: 'Rever o tutorial',
      sub: 'Passo a passo das telas principais',
      replay: true,
    },
    {
      icon: 'lock' as const,
      title: 'Privacidade e dados',
      sub: 'Exportar e apagar seus dados',
      go: 'privacy-data',
    },
    {
      icon: 'clock' as const,
      title: 'Prazos e faltas',
      sub: 'Como os prazos funcionam',
      toast: 'Conteúdo em implantação',
    },
    {
      icon: 'shield' as const,
      title: 'Restrição da fila ranqueada',
      sub: 'Contestar a restrição',
      go: 'queue-restricted',
    },
    {
      icon: 'alert' as const,
      title: 'Moderação e denúncia',
      sub: 'Acompanhar caso e recurso',
      go: 'moderation-status',
    },
    {
      icon: 'wallet' as const,
      title: 'Pagamentos e reembolsos',
      sub: 'Pix, ingressos e recibos',
      go: 'booking-history',
    },
    {
      icon: 'alert' as const,
      title: 'Denunciar jogador',
      sub: 'Ofensas, assédio, fraude',
      go: 'report-profile',
    },
  ];
  return (
    <Page brandHeader title="Ajuda e suporte">
      <CardList>
        {items.map((item, index) => (
          <ListRow
            key={item.title}
            last={index === items.length - 1}
            onPress={() => {
              if ('replay' in item && item.replay) {
                nav.startTutorial();
                return;
              }
              if ('go' in item && typeof item.go === 'string') {
                nav.go(item.go);
                return;
              }
              if ('toast' in item && typeof item.toast === 'string') {
                nav.toast(item.toast);
              }
            }}
          >
            <ListIcon icon={item.icon} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                {item.title}
              </Text>
              <Text style={{ fontSize: 13, color: palette.muted }}>{item.sub}</Text>
            </View>
            <Text style={{ color: palette.muted }}>›</Text>
          </ListRow>
        ))}
      </CardList>
      <Btn tone="primary" icon="chat" disabled>
        Atendimento em implantação
      </Btn>
      <Notice tone="blue" icon="shield">
        Toda contestação gera registro e possibilidade de revisão humana.
      </Notice>
    </Page>
  );
}

function About() {
  const nav = useNav();
  const { palette, dark } = useTheme();
  const { profile, session, progress } = useApp();
  const tag = profileTagLabel(profile?.tag);
  return (
    <Page brandHeader title="Sobre">
      <Card tone="ink">
        <Text
          style={{
            fontSize: 42,
            lineHeight: 39,
            fontWeight: '900',
            letterSpacing: -2,
            textTransform: 'uppercase',
            color: dark ? palette.ink : palette.onInk,
          }}
        >
          JOGA<Text style={{ color: palette.lime }}>.</Text>
        </Text>
        <Txt variant="tiny" color="softOnInk" style={{ marginTop: 6 }}>
          Futebol e vôlei, quadra de verdade.
        </Txt>
        <View style={{ marginTop: 10 }}>
          <Badge tone="lime">BUILD LOCAL · EXPO 58</Badge>
        </View>
      </Card>
      <Card>
        <Kv label="Versão" value="1.0.0" />
        <Kv label="Ambiente" value="Local · sem dados reais" />
        <Kv
          label="Conta"
          value={
            profile?.display_name
              ? `${profile.display_name} ${tag}`
              : session
                ? tag
                : 'não autenticado'
          }
        />
        <Kv label="Temporada" value={progress?.season.code ?? '—'} />
      </Card>
      <CardList>
        {[
          {
            icon: 'info' as const,
            title: 'Decisões desta versão',
            sub: 'O que mudou nesta rodada',
            go: 'decisions',
          },
          {
            icon: 'info' as const,
            title: 'Licenças',
            sub: 'Expo, React Native e SVG',
            toast: 'Licenças em implantação',
          },
        ].map((item, index, all) => (
          <ListRow
            key={item.title}
            last={index === all.length - 1}
            onPress={() => {
              if ('go' in item && typeof item.go === 'string') {
                nav.go(item.go);
                return;
              }
              if ('toast' in item && typeof item.toast === 'string') {
                nav.toast(item.toast);
              }
            }}
          >
            <ListIcon icon={item.icon} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>
                {item.title}
              </Text>
              <Text style={{ fontSize: 13, color: palette.muted }}>{item.sub}</Text>
            </View>
            <Text style={{ color: palette.muted }}>›</Text>
          </ListRow>
        ))}
      </CardList>
    </Page>
  );
}

function Offline() {
  return (
    <Page brandHeader title="Conexão">
      <StateScreen
        icon="wifi-off"
        title="Sem conexão"
        text="Você pode ver o que já foi carregado, mas confirmações e pagamentos precisam de conexão."
        actions={
          <>
            <Btn tone="primary" toast="Tentando conectar no protótipo">
              Tentar novamente
            </Btn>
            <Btn tone="ghost" go="lobby-detail">
              Ver dados em cache
            </Btn>
          </>
        }
      />
    </Page>
  );
}

function Error403() {
  return (
    <Page brandHeader title="Acesso">
      <StateScreen
        icon="lock"
        title="Sem permissão"
        text="Seu vínculo com este lobby, clã ou reserva não permite esta ação."
        actions={
          <>
            <Btn tone="primary" back>
              Voltar
            </Btn>
            <Btn tone="ghost" go="support">
              Falar com suporte
            </Btn>
          </>
        }
      />
    </Page>
  );
}

function ErrorGeneric() {
  return (
    <Page brandHeader title="Erro">
      <StateScreen
        icon="alert"
        title="Algo deu errado"
        text="Não foi possível carregar. Tente novamente ou fale com o suporte."
        actions={
          <>
            <Btn tone="primary" toast="Tentando novamente no protótipo">
              Tentar novamente
            </Btn>
            <Btn tone="ghost" go="support">
              Falar com suporte
            </Btn>
          </>
        }
      />
    </Page>
  );
}

function Loading() {
  const { palette } = useTheme();
  const skeleton = (style: object) => (
    <View
      style={[
        {
          height: 16,
          borderRadius: 10,
          backgroundColor: palette.surface2,
          borderWidth: 1,
          borderColor: palette.line,
        },
        style,
      ]}
    />
  );
  return (
    <Page brandHeader title="Carregando">
      <Card>
        {skeleton({ width: '60%' })}
        <View style={{ height: 10 }} />
        {skeleton({ width: '80%' })}
        <View style={{ height: 10 }} />
        {skeleton({ width: '40%' })}
        <View style={{ height: 10 }} />
        <View
          style={{
            height: 92,
            borderRadius: 16,
            backgroundColor: palette.surface2,
            borderWidth: 1,
            borderColor: palette.line,
          }}
        />
        <View style={{ height: 10 }} />
        <View
          style={{
            height: 92,
            borderRadius: 16,
            backgroundColor: palette.surface2,
            borderWidth: 1,
            borderColor: palette.line,
          }}
        />
      </Card>
      <Card>
        {skeleton({ width: '80%' })}
        <View style={{ height: 10 }} />
        {skeleton({ width: '60%' })}
        <View style={{ height: 10 }} />
        <View
          style={{
            height: 92,
            borderRadius: 16,
            backgroundColor: palette.surface2,
            borderWidth: 1,
            borderColor: palette.line,
          }}
        />
      </Card>
      <Txt variant="tiny" align="center">
        Buscando suas informações.
      </Txt>
    </Page>
  );
}

function Decisions() {
  const { palette } = useTheme();
  const items = [
    [
      '1',
      'Filas separadas, mesma tela',
      'Casual e ranqueada mantêm mecanismos separados, mas compartilham o componente de fila.',
    ],
    [
      '2',
      'PIX só na assinatura',
      'Pacotes de ingressos foram substituídos pela assinatura; o crédito legado continua válido.',
    ],
    ['3', 'Check-in GPS + estabelecimento', 'GPS com fallback do estabelecimento.'],
    ['4', 'Notificações dentro do app', 'Central de prazos e ações.'],
    ['5', 'Identidade no cadastro', 'Ícone escolhido no onboarding e editável no perfil.'],
    ['6', 'Assinatura 1/3/6 meses', 'Franquia mensal, cobrança por ciclo, entrega mês a mês.'],
    [
      '7',
      'Divisão reseta por temporada',
      'Decisão desta rodada. Altera a leitura anterior da ADR 0045 §1.6; registrar ADR.',
    ],
    [
      '8',
      'Insígnias no cartão',
      'Até 3 insígnias aparecem em quadros 1:1 no perfil; não há bloco de medalhas.',
    ],
    [
      '9',
      'Sem glow, brilho ou neon',
      'Sombras apenas como profundidade; foco com contorno chapado.',
    ],
    ['10', 'Kit e capitão removidos', 'O lobby não tem checklist de kit nem papel de capitão.'],
    [
      '11',
      'Rede é sobre o app',
      'Quadras, horários, densidade e ocupação; não é estatística do jogador.',
    ],
    ['12', '5 abas + seletor', 'Jogar, Partidas, Temporada, Social e Perfil.'],
  ];
  return (
    <Page brandHeader title="Decisões da v3">
      <Card>
        <View>
          {items.map(([num, title, sub], index) => (
            <View
              key={num}
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 10,
                paddingVertical: 11,
                borderBottomWidth: index === items.length - 1 ? 0 : 1,
                borderBottomColor: palette.line,
              }}
            >
              <Badge tone={num === '7' ? 'orange' : 'lime'}>{num}</Badge>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}>{title}</Text>
                <Text style={{ fontSize: 13, color: palette.muted }}>{sub}</Text>
              </View>
            </View>
          ))}
        </View>
      </Card>
    </Page>
  );
}

export const systemScreens: ScreenDef[] = [
  { id: 'settings', tab: 'perfil', render: () => <Settings /> },
  { id: 'accessibility', tab: 'perfil', render: () => <Accessibility /> },
  { id: 'customization', tab: 'perfil', render: () => <Customization /> },
  { id: 'security', tab: 'perfil', render: () => <Security /> },
  { id: 'devices', tab: 'perfil', render: () => <Devices /> },
  { id: 'privacy', tab: 'perfil', render: () => <Privacy /> },
  { id: 'privacy-data', tab: 'perfil', render: () => <PrivacyData /> },
  { id: 'cpf', tab: 'perfil', render: () => <Cpf /> },
  { id: 'lgpd-export', tab: 'perfil', render: () => <LgpdExport /> },
  { id: 'lgpd-delete', tab: 'perfil', render: () => <LgpdDelete /> },
  { id: 'terms-privacy', tab: 'perfil', render: () => <TermsPrivacy /> },
  { id: 'support', tab: 'perfil', render: () => <Support /> },
  { id: 'about', tab: 'perfil', render: () => <About /> },
  { id: 'offline', tab: 'jogar', hidden: true, render: () => <Offline /> },
  { id: 'error-403', tab: 'jogar', hidden: true, render: () => <Error403 /> },
  { id: 'error-generic', tab: 'jogar', hidden: true, render: () => <ErrorGeneric /> },
  { id: 'loading', tab: 'jogar', hidden: true, render: () => <Loading /> },
  { id: 'decisions', tab: 'perfil', render: () => <Decisions /> },
];
