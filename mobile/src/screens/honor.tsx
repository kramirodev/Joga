import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { api, ApiError } from '../api/client';
import type { MatchSummary } from '../api/types';
import { useApp } from '../state/app';
import { useNav, useTheme } from '../state/context';
import {
  HONOR_MAX,
  honorRecordFor,
  honorWindowStatus,
  saveHonorRecord,
  toggleHonorSelection,
} from '../state/honor';
import { PlayerAvatar } from '../ui/PlayerAvatar';
import { identityFromSeed } from '../ui/identity';
import {
  Badge,
  Btn,
  Card,
  EmptyState,
  LoadingState,
  Notice,
  Page,
  Row,
  TextBtn,
  Txt,
} from '../ui/kit';
import { Text } from '../ui/text';
import { displayFamily } from '../ui/theme';

type SubmitState = 'idle' | 'sending' | 'sent' | 'unavailable' | 'error';

/**
 * Honra pós-partida. A janela é 48h depois do encerramento; o backend ainda é
 * PLANNED (ADR 0084), então o envio tenta `/matches/{id}/honors` e, se a rota
 * não existir, mostra "em breve" sem inventar honra, contagem pública ou MMR.
 */
export function HonorScreen() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, matches, profile } = useApp();
  const matchId = typeof nav.params.matchId === 'string' ? nav.params.matchId : null;
  const stored = matchId ? matches.find((item) => item.id === matchId) : undefined;
  const [match, setMatch] = useState<MatchSummary | null>(stored ?? null);
  const [loading, setLoading] = useState(!stored && !!matchId && !!session);
  const [selected, setSelected] = useState<string[]>(
    () => honorRecordFor(matchId)?.playerIds ?? [],
  );
  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const [error, setError] = useState<string | null>(null);
  const record = honorRecordFor(matchId);

  useEffect(() => {
    if (match || !matchId || !session) {
      return;
    }
    let active = true;
    api.matches
      .get(session.accessToken, matchId)
      .then((value) => {
        if (active) {
          setMatch(value);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [match, matchId, session]);

  const status = honorWindowStatus(match);
  const myTeam =
    match?.participants?.find((item) => item.user_id === (profile?.user_id ?? session?.userId))
      ?.team ?? null;
  const participants = useMemo(() => {
    const list = [...(match?.participants ?? [])];
    const order = (team: number) => (myTeam != null && team === myTeam ? 0 : 1);
    return list.sort((left, right) => order(left.team) - order(right.team));
  }, [match?.participants, myTeam]);
  const readOnly = submitState === 'sent' || record?.status === 'sent';
  const skipped = record?.status === 'skipped';
  const selectedNames = selected
    .map((id) => participants.find((item) => item.user_id === id)?.display_name)
    .filter((name): name is string => !!name);
  const atLimit = selected.length >= HONOR_MAX;

  const skip = () => {
    if (matchId) {
      saveHonorRecord(matchId, [], 'skipped');
    }
    nav.back();
  };

  const submit = async () => {
    if (!matchId || readOnly || submitState === 'sending') {
      return;
    }
    if (selected.length === 0) {
      skip();
      return;
    }
    if (!session) {
      nav.toast('Entre na sua conta para enviar honras.');
      return;
    }
    setSubmitState('sending');
    setError(null);
    try {
      await api.matches.honor(session.accessToken, matchId, selected);
      saveHonorRecord(matchId, selected, 'sent');
      setSubmitState('sent');
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : '';
      const missing =
        (cause instanceof ApiError && (cause.status === 404 || cause.status === 405)) ||
        code === 'not_found' ||
        code === 'honors_unavailable';
      if (missing) {
        setSubmitState('unavailable');
        return;
      }
      if (code === 'network_unavailable' || code === 'request_timeout') {
        setError('Sem conexão. Tente de novo quando voltar.');
      } else {
        setError('Não foi possível enviar as honras agora.');
      }
      setSubmitState('error');
    }
  };

  if (loading) {
    return (
      <Page brandHeader title="Honrar jogadores">
        <LoadingState label="Abrindo a partida." />
      </Page>
    );
  }

  if (!match) {
    return (
      <Page brandHeader title="Honrar jogadores">
        <EmptyState
          title="Partida indisponível"
          text="Não foi possível abrir os participantes desta partida."
          actions={
            <Btn tone="ghost" onPress={() => nav.back()}>
              Voltar
            </Btn>
          }
        />
      </Page>
    );
  }

  if (status === 'expired' || status === 'unavailable') {
    return (
      <Page brandHeader title="Honrar jogadores">
        <Card tone="flat" padding={18}>
          <Text
            style={{
              fontFamily: displayFamily,
              fontSize: 30,
              lineHeight: 32,
              color: palette.ink,
              textTransform: 'uppercase',
            }}
          >
            {status === 'expired' ? 'Prazo encerrado' : 'Honra indisponível'}
          </Text>
          <Txt variant="tiny" style={{ marginTop: 6 }}>
            {status === 'expired'
              ? 'A janela de 48 horas para honrar esta partida terminou.'
              : 'Esta partida ainda não foi encerrada ou não está disponível para honra.'}
          </Txt>
        </Card>
        <Btn tone="ghost" onPress={() => nav.back()}>
          Voltar
        </Btn>
      </Page>
    );
  }

  return (
    <Page
      brandHeader
      title="Honrar jogadores"
      rightNode={
        <Text
          style={{
            fontFamily: displayFamily,
            fontSize: 24,
            lineHeight: 26,
            color: palette.ink,
            fontVariant: ['tabular-nums'],
          }}
        >
          {`${selected.length}/${HONOR_MAX}`}
        </Text>
      }
      footer={
        readOnly || skipped ? (
          <Btn tone="ghost" onPress={() => nav.back()}>
            Voltar
          </Btn>
        ) : (
          <View style={{ gap: 8 }}>
            <Btn tone="primary" onPress={() => void submit()} disabled={submitState === 'sending'}>
              {submitState === 'sending' ? 'Enviando…' : 'Honrar'}
            </Btn>
            <TextBtn muted onPress={skip}>
              Pular
            </TextBtn>
          </View>
        )
      }
    >
      <View style={{ gap: 4 }}>
        <Text
          style={{
            fontFamily: displayFamily,
            fontSize: 40,
            lineHeight: 38,
            letterSpacing: -0.6,
            textTransform: 'uppercase',
            color: palette.ink,
          }}
        >
          Honre quem jogou bem
        </Text>
        <Text style={{ fontSize: 14, lineHeight: 20, color: palette.muted }}>
          Escolha até 2 jogadores. Pode honrar colegas e adversários.
        </Text>
      </View>

      {readOnly ? (
        <Notice tone="lime" icon="check">
          Honras enviadas. Você pode fechar esta tela; a lista fica somente leitura.
          {selectedNames.length ? ` ${selectedNames.join(' · ')}.` : ''}
        </Notice>
      ) : null}
      {skipped ? (
        <Notice tone="blue" icon="info">
          Você pulou a honra desta partida. Nada foi enviado.
        </Notice>
      ) : null}
      {submitState === 'unavailable' ? (
        <Notice tone="orange" icon="clock">
          Honras em breve. O servidor ainda não recebe esta ação; nenhuma honra foi registrada.
        </Notice>
      ) : null}
      {error ? (
        <Notice tone="orange" icon="alert">
          {error}
        </Notice>
      ) : null}

      <Row between gap={8}>
        <Txt variant="label">Participantes</Txt>
        <Badge>{`${selected.length} de ${HONOR_MAX}`}</Badge>
      </Row>

      <View style={{ gap: 8 }}>
        {participants.length === 0 ? (
          <Card tone="flat" padding={14}>
            <Txt variant="tiny">Os participantes aparecem quando a partida carregar.</Txt>
          </Card>
        ) : null}
        {participants.map((player) => {
          const isSelf =
            player.user_id === (profile?.user_id ?? session?.userId) ||
            player.user_id === session?.userId;
          const isSelected = selected.includes(player.user_id);
          const disabled =
            readOnly || isSelf || (!isSelected && atLimit) || submitState === 'sending';
          const teamLabel =
            myTeam == null ? 'Participante' : player.team === myTeam ? 'Seu time' : 'Adversário';
          const tag = player.tag
            ? player.tag.startsWith('#')
              ? player.tag
              : `#${player.tag}`
            : '—';
          return (
            <Pressable
              key={player.user_id}
              onPress={() =>
                setSelected((current) =>
                  toggleHonorSelection(
                    current,
                    player.user_id,
                    profile?.user_id ?? session?.userId,
                  ),
                )
              }
              disabled={disabled}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected, disabled }}
              accessibilityLabel={`${player.display_name ?? 'Jogador'}${isSelf ? ', você' : ''}, ${teamLabel}${isSelected ? ', selecionado' : ''}`}
              style={({ pressed }) => ({
                borderRadius: 16,
                borderWidth: isSelected ? 2 : 1,
                borderColor: isSelected ? palette.ink : palette.line,
                backgroundColor: palette.surface,
                padding: 12,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                opacity: disabled && !isSelected ? 0.5 : pressed ? 0.9 : 1,
              })}
            >
              <PlayerAvatar
                size={40}
                avatarUrl={player.avatar_url}
                identity={identityFromSeed(player.user_id)}
              />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text
                  numberOfLines={1}
                  style={{ fontSize: 14.5, lineHeight: 19, fontWeight: '800', color: palette.ink }}
                >
                  {player.display_name ?? 'Jogador'}
                  {isSelf ? ' (Você)' : ''}
                </Text>
                <Text
                  numberOfLines={1}
                  style={{ fontSize: 12, lineHeight: 16, color: palette.muted }}
                >
                  {tag} · {teamLabel}
                  {player.level ? ` · ${player.level}` : ''}
                </Text>
              </View>
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 12,
                  borderWidth: 2,
                  borderColor: isSelected ? palette.ink : palette.lineStrong,
                  backgroundColor: isSelected ? palette.ink : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {isSelected ? (
                  <Text style={{ color: palette.onInk, fontSize: 13, fontWeight: '900' }}>✓</Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>

      <Txt variant="tiny">
        Um único tipo de honra, sem contagem pública, sem MMR e sem honra negativa.
      </Txt>
    </Page>
  );
}
