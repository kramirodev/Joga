import { View } from 'react-native';

import { useApp } from '../state/app';
import { useNav, useTheme } from '../state/context';
import { NOTIFICATIONS_OVERLAY_ID } from '../state/notificationsOverlay';
import { IconBtn } from './kit';
import { Text } from './text';

/**
 * Sino único de notificações exibido no cabeçalho das abas.
 *
 * Abre a central como overlay global (`openModal`) sobre a tela atual — a aba
 * e a pilha não mudam. A contagem vem do estado do app; nada é lido de novo
 * aqui. O crachá é decorativo: o rótulo acessível já informa o total.
 */
export function NotificationBell() {
  const nav = useNav();
  const { palette } = useTheme();
  const { unreadNotifications } = useApp();
  const count = unreadNotifications ?? 0;
  return (
    <View>
      <IconBtn
        icon="bell"
        label={count > 0 ? `Notificações, ${count} não lidas` : 'Notificações'}
        onPress={() => nav.openModal(NOTIFICATIONS_OVERLAY_ID)}
      />
      {count > 0 ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: -3,
            right: -3,
            minWidth: 18,
            height: 18,
            borderRadius: 9,
            paddingHorizontal: 4,
            backgroundColor: palette.lime,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            style={{
              color: palette.brandInk,
              fontSize: 10,
              fontWeight: '900',
              fontVariant: ['tabular-nums'],
            }}
          >
            {count > 9 ? '9+' : count}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
