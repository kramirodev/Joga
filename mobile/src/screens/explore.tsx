import { useState } from 'react';
import { View } from 'react-native';

import { useTheme } from '../state/context';
import { Seg, SegBtn } from '../ui/kit';
import { NotificationBell } from '../ui/NotificationBell';
import { space } from '../ui/theme';
import { TutorialAnchor } from '../ui/tutorialAnchors';
import { LobbiesScreen } from './lobbies';
import { Network } from './stats';
import type { ScreenDef } from './types';
import { Venues } from './venues';

type ExploreSegment = 'quadras' | 'lobbies' | 'rede';

/**
 * Explorar (PR 6): uma aba com os segmentos que antes viviam espalhados.
 *
 * As telas de Quadras, Lobbies e Rede são reaproveitadas como estão — cada uma
 * mantém seu próprio herói, carregamento e filtros. O segmento só escolhe qual
 * delas fica montada, sem rota própria para o histórico.
 */
function Explore() {
  const { palette } = useTheme();
  const [segment, setSegment] = useState<ExploreSegment>('quadras');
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
              <SegBtn on={segment === 'quadras'} onPress={() => setSegment('quadras')}>
                Quadras
              </SegBtn>
              <SegBtn on={segment === 'lobbies'} onPress={() => setSegment('lobbies')}>
                Lobbies
              </SegBtn>
              <SegBtn on={segment === 'rede'} onPress={() => setSegment('rede')}>
                Rede
              </SegBtn>
            </Seg>
          </View>
          <NotificationBell />
        </View>
      </TutorialAnchor>
      {segment === 'quadras' ? <Venues /> : null}
      {segment === 'lobbies' ? <LobbiesScreen /> : null}
      {segment === 'rede' ? <Network /> : null}
    </View>
  );
}

export const exploreScreens: ScreenDef[] = [
  { id: 'explore', tab: 'explorar', render: () => <Explore /> },
];
