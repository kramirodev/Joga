import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Share, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { api } from '../api/client';
import type { ReferralOverview } from '../api/types';
import { getInstallationId } from '../installation';
import { useApp } from '../state/app';
import { useNav, useTheme } from '../state/context';
import { useScreenFocus } from '../state/useScreenFocus';
import { dateOnly } from '../ui/datetime';
import { Icon } from '../ui/icons';
import { Badge, Btn, BtnRow, Card, Row, TextBtn, Txt } from '../ui/kit';
import { formatReferralCode, referralShareMessage } from '../ui/referral';
import { Text } from '../ui/text';
import { displayFamily } from '../ui/theme';

function CountStat({
  label,
  value,
  highlight,
}: {
  label: string;
  value: number;
  highlight?: boolean;
}) {
  const { palette } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={{ flexGrow: 1, flexBasis: 120, minWidth: 0 }}
    >
      <Text
        style={{
          fontFamily: displayFamily,
          fontSize: 22,
          lineHeight: 25,
          color: highlight && value > 0 ? palette.limeDeep : palette.ink,
          fontVariant: ['tabular-nums'],
        }}
      >
        {value}
      </Text>
      <Txt variant="tiny">{label}</Txt>
    </View>
  );
}

function QuotaMeter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const { palette } = useTheme();
  const percent = limit > 0 ? Math.min(1, Math.max(0, used / limit)) : 0;
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${used} de ${limit}`}
      style={{ flex: 1, minWidth: 122 }}
    >
      <Row between gap={8}>
        <Txt variant="tiny">{label}</Txt>
        <Txt variant="tiny" style={{ fontVariant: ['tabular-nums'] }}>
          {used} de {limit}
        </Txt>
      </Row>
      <View
        style={{
          height: 6,
          borderRadius: 999,
          backgroundColor: palette.surface3,
          overflow: 'hidden',
          marginTop: 5,
        }}
      >
        <View
          style={{
            width: `${percent * 100}%`,
            height: '100%',
            backgroundColor: palette.lime,
          }}
        />
      </View>
    </View>
  );
}

/**
 * Bloco de indicação da carteira de chaves. Lê o contrato `GET /me/referral`
 * e só apresenta o que o servidor devolve: código, validade, convidados,
 * créditos e quota. Nenhuma chave é inferida ou simulada no app.
 */
export function ReferralBlock() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session } = useApp();
  const [data, setData] = useState<ReferralOverview | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    session ? 'loading' : 'ready',
  );
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!session) {
      return;
    }
    let active = true;
    (async () => {
      const installationId = await getInstallationId().catch(() => null);
      try {
        const value = await api.referral.get(session.accessToken, installationId);
        if (active) {
          setData(value);
          setStatus('ready');
        }
      } catch {
        if (active) {
          setStatus('error');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [retry, session]);

  const retryLoad = useCallback(() => {
    setStatus('loading');
    setRetry((value) => value + 1);
  }, []);

  // Voltar à carteira reflete um convite que qualificou enquanto a tela estava
  // coberta. O primeiro foco é ignorado pelo hook (o mount já carregou).
  useScreenFocus('lobby-keys', retryLoad);

  const copyCode = useCallback(async () => {
    if (!data?.code) {
      return;
    }
    try {
      await Clipboard.setStringAsync(data.code);
      nav.toast('Código copiado.');
    } catch {
      nav.toast('Não foi possível copiar agora.');
    }
  }, [data, nav]);

  const shareCode = useCallback(async () => {
    if (!data?.code) {
      return;
    }
    try {
      await Share.share({
        title: 'Convite JOGA',
        message: referralShareMessage(data.code),
      });
    } catch {
      nav.toast('Não foi possível compartilhar agora.');
    }
  }, [data, nav]);

  if (!session) {
    return (
      <Card tone="flat" padding={16}>
        <Txt variant="label">Indique amigos</Txt>
        <Txt variant="tiny" style={{ marginTop: 4 }}>
          Entre na sua conta para ver seu código de convite, sua validade e quantas chaves você já
          ganhou.
        </Txt>
        <Btn small block={false} tone="ghost" go="login">
          Entrar
        </Btn>
      </Card>
    );
  }

  if (status === 'loading') {
    return (
      <Card tone="flat" padding={16}>
        <Row gap={10}>
          <ActivityIndicator color={palette.ink} />
          <Txt variant="tiny">Consultando seu código de indicação…</Txt>
        </Row>
      </Card>
    );
  }

  if (status === 'error' || !data) {
    return (
      <Card tone="flat" padding={16} style={{ gap: 10 }}>
        <Row between gap={12}>
          <Txt variant="label">Indique amigos</Txt>
          <Badge tone="orange">INDISPONÍVEL AGORA</Badge>
        </Row>
        <Row gap={8} style={{ alignItems: 'flex-start' }}>
          <View style={{ marginTop: 1 }}>
            <Icon name="alert" size={16} color={palette.warning} />
          </View>
          <View style={{ flex: 1 }}>
            <Txt variant="tiny">
              Não foi possível consultar sua indicação agora. Tente de novo em instantes.
            </Txt>
          </View>
        </Row>
        <TextBtn onPress={retryLoad}>Tentar de novo</TextBtn>
      </Card>
    );
  }

  const formattedCode = formatReferralCode(data.code);
  const invitees = data.invitees;
  const credited = data.keys_credited;

  return (
    <Card tone="flat" padding={16} style={{ gap: 14 }}>
      <Row between top gap={12}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt variant="label">Seu código de convite</Txt>
          <Txt variant="tiny" style={{ marginTop: 3 }}>
            Compartilhe com quem ainda não tem conta. O código só vale no cadastro.
          </Txt>
        </View>
        <Icon name="users" size={26} color={palette.limeDeep} />
      </Row>

      <View>
        <Text
          selectable
          adjustsFontSizeToFit
          numberOfLines={1}
          minimumFontScale={0.6}
          maxFontSizeMultiplier={1.3}
          accessibilityLabel={`Seu código de indicação: ${formattedCode}`}
          style={{
            fontFamily: displayFamily,
            fontSize: 36,
            lineHeight: 42,
            fontWeight: '800',
            letterSpacing: 3,
            color: palette.ink,
            fontVariant: ['tabular-nums'],
          }}
        >
          {formattedCode}
        </Text>
        <Txt variant="tiny" style={{ marginTop: 4 }}>
          Válido até {dateOnly(data.expires_at)}
        </Txt>
      </View>

      <BtnRow>
        <Btn tone="primary" icon="copy" onPress={copyCode}>
          Copiar código
        </Btn>
        <Btn tone="ghost" icon="share" onPress={shareCode}>
          Compartilhar
        </Btn>
      </BtnRow>

      <View
        style={{
          gap: 10,
          borderTopWidth: 1,
          borderTopColor: palette.line,
          paddingTop: 14,
        }}
      >
        <Txt variant="label">Convidados</Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          <CountStat label="Pendentes" value={invitees.pending} />
          <CountStat label="Qualificados" value={invitees.qualified} highlight />
          <CountStat label="Rejeitados" value={invitees.rejected} />
          <CountStat label="Expirados" value={invitees.expired} />
        </View>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <QuotaMeter label="Mês" used={data.quota.month.used} limit={data.quota.month.limit} />
        <QuotaMeter
          label="Temporada"
          used={data.quota.season.used}
          limit={data.quota.season.limit}
        />
      </View>

      <Row
        between
        gap={12}
        style={{
          borderTopWidth: 1,
          borderTopColor: palette.line,
          paddingTop: 14,
        }}
      >
        <Row gap={8} style={{ flex: 1, minWidth: 0 }}>
          <Icon name="key" size={18} color={credited > 0 ? palette.limeDeep : palette.muted} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt variant="label">Chaves creditadas por indicação</Txt>
            <Txt variant="tiny" style={{ marginTop: 2 }}>
              {credited === 0
                ? 'Nenhuma chave creditada ainda.'
                : credited === 1
                  ? '1 chave creditada até agora.'
                  : `${credited} chaves creditadas até agora.`}
            </Txt>
          </View>
        </Row>
        <Text
          accessibilityLabel={`${credited} chaves creditadas por indicação`}
          style={{
            fontFamily: displayFamily,
            fontSize: 30,
            lineHeight: 33,
            color: palette.ink,
            fontVariant: ['tabular-nums'],
          }}
        >
          {credited}
        </Text>
      </Row>

      <Row gap={8} style={{ alignItems: 'flex-start' }}>
        <View style={{ marginTop: 1 }}>
          <Icon name="key" size={16} color={palette.limeDeep} />
        </View>
        <View style={{ flex: 1 }}>
          <Txt variant="tiny">
            A chave cai para você e para quem entrou quando essa pessoa joga a primeira partida
            realizada. Convite pendente ainda não conta como chave.
          </Txt>
        </View>
      </Row>

      <Txt variant="tiny">Valem até 3 convites por mês e 9 por temporada.</Txt>
    </Card>
  );
}
