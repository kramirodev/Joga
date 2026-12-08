import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { api, ApiError } from '../api/client';
import type { LobbyKeyLedgerEntry, LobbyKeys } from '../api/types';
import { cache, CACHE_TTL, userCacheKey } from '../cache';
import { useEntryPerf } from '../perf/useEntryPerf';
import { useApp } from '../state/app';
import { useNav, useTheme } from '../state/context';
import { shortDateTime, dateOnly } from '../ui/datetime';
import { ScreenHero, SectionTitle } from '../ui/editorial';
import { Icon } from '../ui/icons';
import { ReferralBlock } from './referral';
import {
  Badge,
  Btn,
  Card,
  Chip,
  ChipRow,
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

type LedgerFilter = 'all' | 'gained' | 'used';

/** Rota ainda ausente no backend: a tela não inventa saldo nem erro técnico. */
function isMissingKeysError(error: unknown): boolean {
  if (!(error instanceof ApiError)) {
    return false;
  }
  return (
    error.status === 404 || error.code === 'not_found' || error.code === 'lobby_keys_unavailable'
  );
}

export function lobbyKeyBalance(data: LobbyKeys | null): number | null {
  if (!data) {
    return null;
  }
  const value = data.balance ?? data.available;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return Array.isArray(data.keys)
    ? data.keys.filter((key) => key.status === 'available').length
    : null;
}

function eventLedger(data: LobbyKeys | null): LobbyKeyLedgerEntry[] {
  if (!data?.events?.length) {
    return [];
  }
  return data.events.map((event) => {
    const amount =
      event.kind === 'granted' || event.kind === 'released'
        ? 1
        : event.kind === 'expired'
          ? -1
          : -1;
    const labels: Record<string, string> = {
      granted: 'Ganhou uma chave',
      held: 'Reservou · Lobby',
      consumed: 'Usou · Lobby',
      released: 'Devolveu · Lobby cancelado',
      expired: 'Expirou',
    };
    const reason = typeof event.metadata.reason === 'string' ? event.metadata.reason : '';
    const level = event.metadata.level;
    const detail =
      event.kind === 'granted'
        ? reason === 'pass' && level != null
          ? `Ganhou · Passe de Elite nível ${level}`
          : reason === 'referral'
            ? 'Ganhou · Indicação'
            : labels.granted
        : (labels[event.kind] ?? 'Movimento de chave');
    return {
      id: event.id,
      kind: event.kind,
      label: detail,
      occurred_at: event.created_at,
      amount,
    };
  });
}

function ledgerOf(data: LobbyKeys | null): LobbyKeyLedgerEntry[] {
  return eventLedger(data).concat(data?.ledger ?? data?.history ?? data?.entries ?? []);
}

function expiryOf(data: LobbyKeys | null): string | null {
  if (data?.expires_at) {
    return data.expires_at;
  }
  const dates = (data?.keys ?? [])
    .filter((key) => key.status !== 'consumed' && key.status !== 'expired')
    .map((key) => key.expires_at)
    .filter(Boolean)
    .sort();
  return dates[0] ?? null;
}

function entryDate(entry: LobbyKeyLedgerEntry): string | null {
  const value = entry.occurred_at ?? entry.created_at;
  return value ? shortDateTime(value) : null;
}

function entryDelta(entry: LobbyKeyLedgerEntry): number {
  if (typeof entry.delta === 'number') {
    return entry.delta;
  }
  if (typeof entry.amount === 'number') {
    return entry.amount;
  }
  const kind = `${entry.kind ?? ''} ${entry.reason ?? ''}`.toLowerCase();
  return kind.includes('us') || kind.includes('spent') || kind.includes('consume') ? -1 : 1;
}

function entryKind(entry: LobbyKeyLedgerEntry): LedgerFilter {
  return entryDelta(entry) < 0 ? 'used' : 'gained';
}

function entryLabel(entry: LobbyKeyLedgerEntry): string {
  if (entry.label) {
    return entry.label;
  }
  if (entry.description) {
    return entry.description;
  }
  const reason = (entry.reason ?? entry.kind ?? '').toLowerCase();
  if (reason.includes('pass') || reason.includes('passe')) {
    return 'Ganhou · Passe de Elite';
  }
  if (reason.includes('referral') || reason.includes('indic')) {
    return 'Ganhou · Indicação';
  }
  if (reason.includes('refund') || reason.includes('devol')) {
    return 'Devolveu · Lobby cancelado';
  }
  if (reason.includes('spent') || reason.includes('us')) {
    return 'Usou · Lobby aberto';
  }
  return 'Movimento de chave';
}

/**
 * Carteira de chaves de lobby. O backend devolve o contrato em
 * `GET /me/lobby-keys`; quando a rota ainda não existe (404) a tela assume o
 * estado honesto e não inventa saldo nem extrato.
 */
export function LobbyKeysScreen() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, profile, loadProfile } = useApp();
  const [data, setData] = useState<LobbyKeys | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    session ? 'loading' : 'ready',
  );
  const [stale, setStale] = useState(false);
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState<LedgerFilter>('all');
  useEntryPerf('lobby-keys', status !== 'loading');

  useEffect(() => {
    if (!session) {
      return;
    }
    const key = userCacheKey('lobbyKeys', session.userId);
    if (!key) {
      return;
    }
    let active = true;
    const apply = (value: LobbyKeys | null) => {
      if (!active) {
        return;
      }
      setData(value);
      setStatus('ready');
      setStale(false);
    };
    cache
      .load(key, () => api.lobbyKeys.get(session.accessToken), {
        ttlMs: CACHE_TTL.keys,
        onUpdate: (value) => apply(value),
        onRevalidateError: (error) => {
          if (!active) {
            return;
          }
          if (isMissingKeysError(error)) {
            apply(null);
            return;
          }
          // Mantém o extrato salvo e sinaliza que a atualização falhou.
          setStale(true);
        },
      })
      .then((result) => apply(result.data))
      .catch((error) => {
        if (!active) {
          return;
        }
        if (isMissingKeysError(error)) {
          apply(null);
          return;
        }
        setStatus('error');
      });
    return () => {
      active = false;
    };
  }, [retry, session]);

  useEffect(() => {
    if (session && !profile) {
      loadProfile().catch(() => undefined);
    }
  }, [loadProfile, profile, session]);

  const balance = lobbyKeyBalance(data);
  const expiresAt = expiryOf(data);
  const ledger = ledgerOf(data);
  const filtered = ledger.filter((entry) => filter === 'all' || entryKind(entry) === filter);
  const seasonLabel = profile ? `Temporada ${new Date().getFullYear()}` : 'Temporada';
  const used = ledger.filter((entry) => entryKind(entry) === 'used').length;
  const gained = ledger.filter((entry) => entryKind(entry) === 'gained').length;

  const retryLoad = useCallback(() => {
    setStatus('loading');
    setRetry((value) => value + 1);
  }, []);
  const retryCached = useCallback(() => {
    setRetry((value) => value + 1);
  }, []);

  if (status === 'loading') {
    return (
      <Page brandHeader title="Chaves de lobby">
        <LoadingState label="Consultando suas chaves." />
      </Page>
    );
  }

  return (
    <Page brandHeader>
      <ScreenHero
        title={'CHAVES\nDE LOBBY'}
        titleSize={54}
        titleLines={2}
        titleWidth="68%"
        kicker={`${seasonLabel} · Passe de Elite`}
        subtitle="Cada chave abre um lobby na fila casual. Quem entra só por convite não gasta."
      />
      <Row between wrap gap={8}>
        <Badge tone="lime">{balance == null ? 'SEM SALDO REGISTRADO' : `${balance} CHAVES`}</Badge>
        <Txt variant="tiny" style={{ fontVariant: ['tabular-nums'] }}>
          {expiresAt ? `Expira em ${dateOnly(expiresAt)}` : 'Expira no fim da temporada'}
        </Txt>
      </Row>

      {stale && data ? (
        <View style={{ gap: 8 }}>
          <Notice tone="orange" icon="wifi-off">
            Mostrando o extrato salvo neste aparelho. Não foi possível atualizar agora.
          </Notice>
          <TextBtn onPress={retryCached}>Tentar atualizar</TextBtn>
        </View>
      ) : null}

      {status === 'error' ? (
        <View style={{ gap: 8 }}>
          <Notice tone="orange" icon="alert">
            Não foi possível consultar suas chaves agora.
          </Notice>
          <TextBtn onPress={retryLoad}>Tentar de novo</TextBtn>
        </View>
      ) : null}

      <Card tone="flat" padding={16}>
        <Row between gap={12}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt variant="label">Saldo de chaves</Txt>
            <Text
              style={{
                marginTop: 2,
                fontFamily: displayFamily,
                fontSize: 58,
                lineHeight: 60,
                color: palette.ink,
                fontVariant: ['tabular-nums'],
              }}
            >
              {balance == null ? '—' : balance}
            </Text>
            <Txt variant="tiny">
              {balance == null
                ? 'Sem saldo registrado'
                : balance === 1
                  ? '1 chave disponível'
                  : `${balance} chaves disponíveis`}
            </Txt>
          </View>
          <Icon name="key" size={38} color={palette.limeDeep} />
        </Row>
        <Txt variant="tiny" style={{ marginTop: 10 }}>
          1 chave = 1 lobby aberto na fila casual. Lobby só de convidados é grátis.
        </Txt>
      </Card>

      {balance === 0 ? (
        <Card tone="flat" padding={14}>
          <Txt variant="label">Você está sem chaves no momento</Txt>
          <Txt variant="tiny" style={{ marginTop: 4 }}>
            Ganhe no Passe de Elite ou indique um amigo para abrir lobbies à fila.
          </Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            <Btn small block={false} tone="primary" onPress={() => nav.go('season-track')}>
              Ganhar no Passe de Elite
            </Btn>
            <Btn small block={false} tone="ghost" onPress={() => nav.go('add-friend')}>
              Indicar amigo
            </Btn>
          </View>
        </Card>
      ) : null}

      <View style={{ gap: 10 }}>
        <SectionTitle right={<Badge>{`${gained} ganhas · ${used} usadas`}</Badge>}>
          Como ganhar
        </SectionTitle>
        <Card tone="flat" padding={14}>
          <Row between gap={12} style={{ alignItems: 'flex-start' }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt variant="label">Passe de Elite: níveis 12, 20 e 28</Txt>
              <Txt variant="tiny" style={{ marginTop: 3 }}>
                Cada marco da trilha libera 1 chave de lobby para esta temporada.
              </Txt>
            </View>
            <TextBtn onPress={() => nav.go('season-track')}>Ver trilha</TextBtn>
          </Row>
        </Card>
      </View>

      <View style={{ gap: 10 }}>
        <SectionTitle>Indicação</SectionTitle>
        <ReferralBlock key={session?.userId ?? 'anon'} />
      </View>

      <View style={{ gap: 10 }}>
        <Row between>
          <SectionTitle>Extrato de chaves</SectionTitle>
          <Txt variant="tiny">{ledger.length}</Txt>
        </Row>
        <ChipRow>
          <Chip on={filter === 'all'} onPress={() => setFilter('all')}>
            Todas
          </Chip>
          <Chip on={filter === 'gained'} onPress={() => setFilter('gained')}>
            Ganhas
          </Chip>
          <Chip on={filter === 'used'} onPress={() => setFilter('used')}>
            Usadas
          </Chip>
        </ChipRow>
        {filtered.length === 0 ? (
          <EmptyState
            title={ledger.length === 0 ? 'Nenhum movimento ainda' : 'Nada neste filtro'}
            text={
              ledger.length === 0
                ? 'Ganhos e usos de chave aparecem aqui assim que acontecem.'
                : 'Seus outros movimentos continuam no extrato completo.'
            }
            actions={
              filter !== 'all' ? (
                <Btn tone="ghost" onPress={() => setFilter('all')}>
                  Ver todas
                </Btn>
              ) : undefined
            }
          />
        ) : (
          <Card tone="flat" padding={0}>
            {filtered.map((entry, index) => {
              const delta = entryDelta(entry);
              return (
                <View
                  key={entry.id ?? `${entryLabel(entry)}-${index}`}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 12,
                    borderBottomWidth: index === filtered.length - 1 ? 0 : 1,
                    borderBottomColor: palette.line,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <Icon
                    name={delta < 0 ? 'key' : 'check'}
                    size={18}
                    color={delta < 0 ? palette.muted : palette.limeDeep}
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 13.5,
                        lineHeight: 18,
                        fontWeight: '800',
                        color: palette.ink,
                      }}
                    >
                      {entryLabel(entry)}
                    </Text>
                    {entryDate(entry) ? <Txt variant="tiny">{entryDate(entry)}</Txt> : null}
                  </View>
                  <Text
                    style={{
                      fontFamily: displayFamily,
                      fontSize: 20,
                      lineHeight: 22,
                      color: delta < 0 ? palette.muted : palette.ink,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {delta > 0 ? `+${delta}` : String(delta)}
                  </Text>
                </View>
              );
            })}
          </Card>
        )}
      </View>

      <Btn tone="primary" icon="plus" onPress={() => nav.go('lobby-create')}>
        Usar chave em um lobby
      </Btn>
      <Txt variant="tiny">
        A chave volta para você se o lobby for cancelado. O saldo é confirmado pelo servidor.
      </Txt>
    </Page>
  );
}
