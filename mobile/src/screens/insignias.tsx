import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { api, ApiError } from '../api/client';
import type { Insignia } from '../api/types';
import { useApp } from '../state/app';
import { insigniaSheetSections } from '../state/insigniaCopy';
import { useNav, useTheme } from '../state/context';
import {
  applyEquippedSlot,
  applyUnequippedSlot,
  earnedInsigniaCount,
  equipableBadgeId,
  equipBadgeErrorCopy,
  insigniaSlots,
  insigniasLoadErrorCopy,
  unequipBadgeErrorCopy,
  INSIGNIA_SLOTS,
} from '../state/insignias';
import { useScreenFocus } from '../state/useScreenFocus';
import { BottomSheetFrame } from '../ui/BottomSheetFrame';
import { dateOnly } from '../ui/datetime';
import { Icon } from '../ui/icons';
import { InsigniaMark } from '../ui/InsigniaMark';
import {
  Badge,
  Btn,
  Card,
  EmptyState,
  LoadingState,
  Notice,
  Page,
  Row,
  StateScreen,
  TextBtn,
  Txt,
} from '../ui/kit';
import { Text } from '../ui/text';
import { INSIGNIA_ART, INSIGNIA_ART_KEYS } from '../ui/tierArt';

const SCREEN_ID = 'badges';

type CollectionStatus = 'loading' | 'ready' | 'error' | 'unavailable';

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

/** Arte da insígnia com fallback local quando o `art_ref` não tem asset. */
function InsigniaArt({ item, size }: { item: Insignia; size: number }) {
  const { palette } = useTheme();
  const gradientId = `insignia-lock-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const locked = !item.earned;
  return (
    <InsigniaMark
      artRef={item.art_ref}
      code={item.code}
      name={item.name}
      size={size}
      locked={locked}
      fallback={
        <View
          style={{
            width: size,
            height: size,
            borderRadius: Math.round(size * 0.22),
            backgroundColor: locked ? undefined : palette.surface3,
            overflow: 'hidden',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {locked ? (
            <Svg
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
              width={size}
              height={size}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <Defs>
                <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor={palette.surface3} />
                  <Stop offset="0.52" stopColor={palette.surface2} />
                  <Stop offset="1" stopColor={palette.surface3} />
                </LinearGradient>
              </Defs>
              <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
            </Svg>
          ) : null}
          <Icon
            name={item.earned ? 'medal' : 'lock'}
            size={Math.round(size * 0.42)}
            color={palette.muted}
          />
        </View>
      }
    />
  );
}

/** Prévia da arte local quando o servidor não entrega a coleção. */
function LocalArtPreview() {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: 10,
        paddingVertical: 6,
      }}
    >
      {INSIGNIA_ART_KEYS.map((key) => (
        <Image
          key={key}
          source={INSIGNIA_ART[key]}
          style={{ width: 38, height: 38, opacity: 0.24 }}
          resizeMode="contain"
          accessibilityIgnoresInvertColors
        />
      ))}
    </View>
  );
}

/**
 * Coleção de insígnias (Fase 7.1).
 *
 * A lista, o estado, o critério e o id equipável vêm de
 * `GET /me/progress/insignias`; o `badge_id` do item é enviado direto ao
 * `PUT .../badges/equip`. Nada é marcado como conquistado, equipado ou
 * removido sem confirmação do servidor.
 */
export function InsigniasScreen() {
  const nav = useNav();
  const { palette } = useTheme();
  const { session, loadSeason } = useApp();
  const token = session?.accessToken ?? null;

  const [items, setItems] = useState<Insignia[]>([]);
  const [status, setStatus] = useState<CollectionStatus>(token ? 'loading' : 'error');
  const [loadError, setLoadError] = useState<string | null>(
    token ? null : insigniasLoadErrorCopy('unauthorized', 401),
  );
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busySlot, setBusySlot] = useState<number | null>(null);

  const load = useCallback(
    (silent = false) => {
      if (!token) {
        return;
      }
      api.progress
        .insignias(token)
        .then((collection) => {
          setItems(collection.insignias);
          setStatus(collection.insignias.length ? 'ready' : 'unavailable');
          setLoadError(null);
        })
        .catch((error: unknown) => {
          // 404: servidor sem a rota. Não inventa coleção nem conquista.
          if (isNotFound(error)) {
            setItems([]);
            setStatus('unavailable');
            setLoadError(null);
            return;
          }
          if (silent) {
            return;
          }
          const code = error instanceof ApiError ? error.code : '';
          const http = error instanceof ApiError ? error.status : 0;
          setStatus('error');
          setLoadError(insigniasLoadErrorCopy(code, http));
        });
    },
    [token],
  );

  useEffect(() => {
    load();
  }, [load]);

  useScreenFocus(SCREEN_ID, () => {
    load(true);
  });

  const selected = useMemo(
    () => items.find((item) => item.code === selectedCode) ?? null,
    [items, selectedCode],
  );
  const slots = useMemo(() => insigniaSlots(items), [items]);
  const selectedBadgeId = useMemo(() => equipableBadgeId(selected), [selected]);
  const selectedSections = useMemo(
    () =>
      insigniaSheetSections({
        code: selected?.code,
        name: selected?.name,
        description: selected?.description,
        criteria: selected?.criteria,
      }),
    [selected],
  );
  const equippedSlot = selected?.equipped_slot ?? null;
  const earned = earnedInsigniaCount(items);

  const openItem = (item: Insignia) => {
    if (busySlot !== null) {
      return;
    }
    setActionError(null);
    setSelectedCode(item.code);
  };

  const closeSheet = () => {
    if (busySlot !== null) {
      return;
    }
    setSelectedCode(null);
    setActionError(null);
  };

  const equip = async (slot: number) => {
    if (!token || !selected || !selectedBadgeId || busySlot !== null) {
      return;
    }
    setBusySlot(slot);
    setActionError(null);
    try {
      const updated = await api.progress.equipBadge(token, selectedBadgeId, slot);
      const confirmedSlot = updated.equipped_slot ?? slot;
      // Reflete o estado devolvido pelo servidor; depois busca a verdade da
      // coleção em segundo plano para o caso de outra aba ter mudado algo.
      setItems((current) => [...applyEquippedSlot(current, selected.code, confirmedSlot)]);
      nav.toast(`${selected.name} equipada no espaço ${confirmedSlot}.`);
      load(true);
      void loadSeason().catch(() => undefined);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      const http = error instanceof ApiError ? error.status : 0;
      setActionError(equipBadgeErrorCopy(code, http));
    } finally {
      setBusySlot(null);
    }
  };

  const removeFromSlot = async (slot: number | null) => {
    if (!token || !selected || slot === null || busySlot !== null) {
      return;
    }
    setBusySlot(slot);
    setActionError(null);
    try {
      // 204 é a confirmação: só agora o espaço sai da UI.
      await api.progress.unequipBadge(token, slot);
      setItems((current) => [...applyUnequippedSlot(current, slot)]);
      nav.toast(`${selected.name} removida do espaço ${slot}.`);
      load(true);
      void loadSeason().catch(() => undefined);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      const http = error instanceof ApiError ? error.status : 0;
      setActionError(unequipBadgeErrorCopy(code, http));
    } finally {
      setBusySlot(null);
    }
  };

  if (status === 'loading') {
    return (
      <Page brandHeader title="Insígnias">
        <LoadingState label="Consultando suas insígnias." variant="grid" />
      </Page>
    );
  }

  return (
    <Page brandHeader title="Insígnias">
      {status === 'error' ? (
        <StateScreen
          icon="alert"
          title="Insígnias indisponíveis"
          text={loadError ?? insigniasLoadErrorCopy('', 0)}
          actions={
            <Btn
              tone="primary"
              onPress={() => {
                setStatus('loading');
                load();
              }}
            >
              Tentar de novo
            </Btn>
          }
        />
      ) : null}

      {status === 'unavailable' ? (
        <Card tone="flat" padding={16}>
          <EmptyState
            title="Coleção indisponível"
            text="As insígnias não puderam ser carregadas agora. Nada é mostrado como conquistado até a coleção carregar."
            actions={
              <Btn
                tone="primary"
                onPress={() => {
                  setStatus('loading');
                  load();
                }}
              >
                Tentar de novo
              </Btn>
            }
          />
          <LocalArtPreview />
          <Txt variant="tiny" align="center">
            Prévia da arte local. Nenhuma insígnia é registrada como conquistada nesta tela.
          </Txt>
        </Card>
      ) : null}

      {status === 'ready' ? (
        <>
          <Card tone="flat" padding={14}>
            <Row between gap={8}>
              <Txt variant="h3">No seu perfil</Txt>
              <Txt variant="tiny">
                {slots.filter(Boolean).length} de {INSIGNIA_SLOTS.length}
              </Txt>
            </Row>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              {slots.map((item, index) => {
                const slot = INSIGNIA_SLOTS[index];
                if (!item) {
                  return (
                    <View
                      key={`slot-${slot}`}
                      accessible
                      accessibilityLabel={`Espaço ${slot} livre`}
                      style={{
                        flex: 1,
                        minHeight: 84,
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        padding: 8,
                        borderRadius: 14,
                        borderWidth: 1,
                        borderStyle: 'dashed',
                        borderColor: palette.line,
                      }}
                    >
                      <Icon name="plus" size={18} color={palette.muted} />
                      <Txt variant="tiny" align="center">
                        Livre
                      </Txt>
                    </View>
                  );
                }
                return (
                  <Pressable
                    key={`slot-${slot}`}
                    onPress={() => openItem(item)}
                    accessibilityRole="button"
                    accessibilityLabel={`Espaço ${slot}: ${item.name}, equipada. Toque para ver, trocar ou remover.`}
                    accessibilityState={{ selected: true }}
                    style={({ pressed }) => ({
                      flex: 1,
                      minHeight: 84,
                      alignItems: 'center',
                      gap: 4,
                      padding: 8,
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: palette.line,
                      backgroundColor: palette.surface,
                      opacity: pressed ? 0.92 : 1,
                    })}
                  >
                    <InsigniaArt item={item} size={40} />
                    <Text
                      numberOfLines={2}
                      style={{
                        fontSize: 11,
                        lineHeight: 14,
                        fontWeight: '700',
                        textAlign: 'center',
                        color: palette.ink,
                      }}
                    >
                      {item.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Txt variant="tiny" style={{ marginTop: 8 }}>
              Equipar outra insígnia no mesmo espaço substitui a atual; o espaço também pode ficar
              livre.
            </Txt>
          </Card>

          <Row between gap={8}>
            <Txt variant="h3">Coleção</Txt>
            <Badge tone={earned > 0 ? 'lime' : 'default'}>
              {earned} DE {items.length}
            </Badge>
          </Row>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {items.map((item) => {
              const equipped = item.equipped_slot !== null;
              return (
                <Pressable
                  key={item.code}
                  onPress={() => openItem(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.name}. ${
                    item.earned ? 'Conquistada' : 'Bloqueada, não pode ser equipada'
                  }.${equipped ? ` Equipada no espaço ${item.equipped_slot}.` : ''}`}
                  accessibilityHint="Abre nome, descrição e critério."
                  accessibilityState={{ selected: equipped }}
                  style={({ pressed }) => ({
                    width: '31%',
                    minWidth: 96,
                    flexGrow: 1,
                    alignItems: 'center',
                    gap: 6,
                    paddingVertical: 12,
                    paddingHorizontal: 6,
                    borderRadius: 16,
                    borderWidth: 1,
                    borderColor: equipped ? palette.lineStrong : palette.line,
                    backgroundColor: palette.surface2,
                    opacity: pressed ? 0.92 : 1,
                  })}
                >
                  <View
                    style={{
                      width: 72,
                      height: 72,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <InsigniaArt item={item} size={72} />
                    {item.earned ? null : (
                      <View
                        style={{
                          position: 'absolute',
                          right: 0,
                          bottom: 0,
                          width: 22,
                          height: 22,
                          borderRadius: 11,
                          backgroundColor: palette.surface3,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Icon name="lock" size={12} color={palette.muted} />
                      </View>
                    )}
                    {equipped ? (
                      <View
                        style={{
                          position: 'absolute',
                          left: 0,
                          top: 0,
                          paddingHorizontal: 6,
                          paddingVertical: 2,
                          borderRadius: 999,
                          backgroundColor: palette.lime,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 9,
                            lineHeight: 11,
                            fontWeight: '800',
                            color: palette.brandInk,
                          }}
                        >
                          {item.equipped_slot}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text
                    numberOfLines={2}
                    style={{
                      fontSize: 12,
                      lineHeight: 15,
                      fontWeight: item.earned ? '800' : '600',
                      textAlign: 'center',
                      color: item.earned ? palette.ink : palette.muted,
                    }}
                  >
                    {item.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Txt variant="tiny">
            Toque para ver o critério. Insígnias bloqueadas não podem ser equipadas até serem
            conquistadas.
          </Txt>
        </>
      ) : null}

      <BottomSheetFrame
        visible={selected !== null}
        onClose={closeSheet}
        title={selected?.name}
        subtitle={
          selected
            ? selected.earned
              ? selected.season_code
                ? `Conquistada na temporada ${selected.season_code}`
                : 'Conquistada'
              : 'Ainda não conquistada'
            : undefined
        }
        accessibilityLabel={selected ? `Insígnia ${selected.name}` : 'Insígnia'}
        footer={<TextBtn onPress={closeSheet}>Fechar</TextBtn>}
      >
        {selected ? (
          <>
            <View style={{ alignItems: 'center', gap: 8 }}>
              <InsigniaArt item={selected} size={96} />
              <Badge tone={selected.earned ? 'lime' : 'default'}>
                {selected.earned ? 'Conquistada' : 'Bloqueada'}
              </Badge>
              {selected.earned && selected.awarded_at ? (
                <Txt variant="tiny">Emitida em {dateOnly(selected.awarded_at)}</Txt>
              ) : null}
            </View>

            {selectedSections.map((section) =>
              section.key === 'story' ? (
                <Txt
                  key={section.key}
                  variant="sub"
                  numberOfLines={2}
                  style={{ fontStyle: 'italic' }}
                >
                  {section.text}
                </Txt>
              ) : section.key === 'about' ? (
                <View key={section.key} style={{ gap: 6 }}>
                  <Txt variant="h3">Sobre</Txt>
                  <Txt variant="sub">{section.text}</Txt>
                </View>
              ) : (
                <View
                  key={section.key}
                  style={{
                    gap: 6,
                    padding: 14,
                    borderRadius: 12,
                    backgroundColor: palette.surface2,
                  }}
                >
                  <Txt variant="label">Como conquistar</Txt>
                  <Txt variant="sub">{section.text}</Txt>
                </View>
              ),
            )}

            {selected.earned ? (
              <View style={{ gap: 8 }}>
                <Txt variant="h3">No seu perfil</Txt>
                {selectedBadgeId ? (
                  <>
                    {INSIGNIA_SLOTS.map((slot) => {
                      const occupant = slots[slot - 1] ?? null;
                      const here = occupant?.code === selected.code;
                      const canEquip = !here && busySlot === null;
                      const label = here
                        ? `Equipada no espaço ${slot}`
                        : occupant
                          ? `Trocar ${occupant.name} no espaço ${slot}`
                          : `Equipar no espaço ${slot}`;
                      return (
                        <Pressable
                          key={`equip-${slot}`}
                          disabled={!canEquip}
                          onPress={() => void equip(slot)}
                          accessibilityRole="button"
                          accessibilityLabel={
                            here
                              ? `Espaço ${slot}. Esta insígnia já está equipada aqui.`
                              : `Equipar ${selected.name} no espaço ${slot}.${
                                  occupant ? ` Substitui ${occupant.name}.` : ' Espaço livre.'
                                }`
                          }
                          accessibilityState={{
                            disabled: !canEquip,
                            selected: here,
                            busy: busySlot === slot,
                          }}
                          style={({ pressed }) => ({
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 10,
                            minHeight: 54,
                            paddingHorizontal: 12,
                            paddingVertical: 10,
                            borderRadius: 14,
                            borderWidth: 1,
                            borderColor: here ? palette.lineStrong : palette.line,
                            backgroundColor: here ? palette.limeSoft : palette.surface2,
                            opacity: here || !canEquip ? 0.7 : pressed ? 0.92 : 1,
                          })}
                        >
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
                              {label}
                            </Text>
                            <Txt variant="tiny" style={{ marginTop: 1 }}>
                              {here
                                ? 'Já está no seu perfil'
                                : occupant
                                  ? 'A insígnia atual volta para a coleção'
                                  : 'Espaço livre'}
                            </Txt>
                          </View>
                          <Icon
                            name={here ? 'check' : 'plus'}
                            size={17}
                            color={here ? palette.limeDeep : palette.muted}
                          />
                        </Pressable>
                      );
                    })}
                  </>
                ) : (
                  <Notice tone="blue" icon="info">
                    Esta conquista ainda não pode ser equipada. Atualize a coleção em instantes e
                    tente de novo.
                  </Notice>
                )}
                {selected.earned && equippedSlot !== null ? (
                  <Pressable
                    disabled={busySlot !== null}
                    onPress={() => void removeFromSlot(equippedSlot)}
                    accessibilityRole="button"
                    accessibilityLabel={`Remover ${selected.name} do espaço ${equippedSlot}`}
                    accessibilityHint="O espaço fica livre no perfil e a insígnia volta para a coleção."
                    accessibilityState={{
                      disabled: busySlot !== null,
                      busy: busySlot === equippedSlot,
                    }}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      minHeight: 54,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: palette.line,
                      backgroundColor: palette.surface2,
                      opacity: busySlot !== null ? 0.7 : pressed ? 0.92 : 1,
                    })}
                  >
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
                        {busySlot === equippedSlot
                          ? 'Removendo do espaço…'
                          : `Remover do espaço ${equippedSlot}`}
                      </Text>
                      <Txt variant="tiny" style={{ marginTop: 1 }}>
                        O espaço fica livre; a insígnia volta para a coleção
                      </Txt>
                    </View>
                    <Icon name="close" size={16} color={palette.muted} />
                  </Pressable>
                ) : null}
                {actionError ? (
                  <Notice tone="orange" icon="alert">
                    {actionError}
                  </Notice>
                ) : null}
              </View>
            ) : (
              <Notice tone="blue" icon="lock">
                Esta insígnia ainda não foi conquistada, então não pode ser equipada.
              </Notice>
            )}
          </>
        ) : null}
      </BottomSheetFrame>
    </Page>
  );
}
