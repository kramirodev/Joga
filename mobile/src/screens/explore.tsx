import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useTheme } from '../state/context';
import { DEFAULT_LOBBY_FILTERS, type LobbyFilters } from '../state/lobbies';
import { BottomSheetFrame, useSheetClose } from '../ui/BottomSheetFrame';
import { Icon } from '../ui/icons';
import { Btn, Seg, SegBtn, Txt } from '../ui/kit';
import { NotificationBell } from '../ui/NotificationBell';
import { Text } from '../ui/text';
import { space } from '../ui/theme';
import { TutorialAnchor } from '../ui/tutorialAnchors';
import { LobbiesScreen } from './lobbies';
import { Network } from './stats';
import type { ScreenDef } from './types';

type ExploreSegment = 'quadras' | 'lobbies' | 'rede';

/**
 * "Quadras" fica visível no trilho, mas bloqueada nesta versão: tocar explica
 * o motivo e não troca o segmento. A rota `venues` continua registrada para
 * deep link e atalhos, então só o segmento é bloqueado.
 */
function LockedQuadrasSegment({ onPress }: { onPress: () => void }) {
  const { palette, largeTargets } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled: true }}
      accessibilityLabel="Quadras. Em breve."
      accessibilityHint="Abre o aviso de que a lista de quadras chega em breve."
      style={({ pressed }) => ({
        flex: 1,
        minWidth: 0,
        minHeight: largeTargets ? 54 : 38,
        borderRadius: 11,
        paddingHorizontal: 4,
        paddingVertical: 4,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 1,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, minWidth: 0 }}>
        <Icon name="lock" size={11} color={palette.muted} />
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.78}
          maxFontSizeMultiplier={1.2}
          style={{
            flexShrink: 1,
            fontSize: 13,
            lineHeight: 17,
            fontWeight: '600',
            color: palette.muted,
            textAlign: 'center',
          }}
        >
          Quadras
        </Text>
      </View>
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={1.2}
        style={{ fontSize: 9.5, lineHeight: 12, fontWeight: '800', color: palette.muted }}
      >
        Em breve
      </Text>
    </Pressable>
  );
}

function SoonFooter() {
  const close = useSheetClose();
  return (
    <Btn tone="primary" onPress={() => close()}>
      Entendi
    </Btn>
  );
}

function VenuesSoonSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return (
    <BottomSheetFrame
      visible={visible}
      onClose={onClose}
      title="Quadras em breve"
      subtitle="A lista de quadras está sendo preparada."
      accessibilityLabel="Quadras em breve. A lista de quadras está sendo preparada."
      footer={<SoonFooter />}
    >
      <Txt variant="tiny">
        Enquanto isso, explore os lobbies abertos ou a sua rede. A busca de quadras volta assim que
        estiver pronta; o que você já usa aqui continua igual.
      </Txt>
    </BottomSheetFrame>
  );
}

/**
 * Explorar (PR 6): uma aba com os segmentos que antes viviam espalhados.
 *
 * As telas de Quadras, Lobbies e Rede são reaproveitadas como estão — cada uma
 * mantém seu próprio herói, carregamento e filtros. O segmento só escolhe qual
 * delas fica montada, sem rota própria para o histórico.
 *
 * O estado dos filtros dos lobbies vive aqui para sobreviver à troca de
 * segmento: sair para Rede e voltar não perde esporte, horário nem nível.
 */
function Explore() {
  const { palette } = useTheme();
  const [segment, setSegment] = useState<ExploreSegment>('lobbies');
  const [venuesNotice, setVenuesNotice] = useState(false);
  const [lobbyFilters, setLobbyFilters] = useState<LobbyFilters>(DEFAULT_LOBBY_FILTERS);
  const [lobbyFiltersExpanded, setLobbyFiltersExpanded] = useState(false);
  return (
    <View style={{ flex: 1, backgroundColor: palette.bg }}>
      <TutorialAnchor id="explore-segments">
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingHorizontal: space.screenX,
            paddingTop: 8,
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Seg>
              <SegBtn on={segment === 'lobbies'} onPress={() => setSegment('lobbies')}>
                Lobbies
              </SegBtn>
              <LockedQuadrasSegment onPress={() => setVenuesNotice(true)} />
              <SegBtn on={segment === 'rede'} onPress={() => setSegment('rede')}>
                Rede
              </SegBtn>
            </Seg>
          </View>
          <NotificationBell />
        </View>
      </TutorialAnchor>
      {segment === 'lobbies' ? (
        <LobbiesScreen
          filters={lobbyFilters}
          onFiltersChange={setLobbyFilters}
          filtersExpanded={lobbyFiltersExpanded}
          onFiltersExpandedChange={setLobbyFiltersExpanded}
        />
      ) : null}
      {segment === 'rede' ? <Network /> : null}
      <VenuesSoonSheet visible={venuesNotice} onClose={() => setVenuesNotice(false)} />
    </View>
  );
}

export const exploreScreens: ScreenDef[] = [
  { id: 'explore', tab: 'explorar', render: () => <Explore /> },
];
