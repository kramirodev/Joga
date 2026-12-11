import { useEffect, useState } from 'react';

import { api } from '../api/client';
import { closedLobbyDisplayName } from './matchOrigin';

/**
 * Nome real do lobby fechado de uma partida (`closed_lobby_id`). Partidas de
 * matchmaking não têm esse vínculo e continuam sem nome aqui. Falha de leitura
 * devolve `null`: a tela cai para "Lobby fechado" e não inventa esporte/formato.
 */
export function useClosedLobbyName(
  token: string | null | undefined,
  lobbyId: string | null | undefined,
): string | null {
  const [loaded, setLoaded] = useState<{ id: string; name: string | null } | null>(null);

  useEffect(() => {
    if (!token || !lobbyId) {
      return;
    }
    let active = true;
    api.closedLobbies
      .get(token, lobbyId)
      .then((lobby) => {
        if (active) {
          setLoaded({ id: lobbyId, name: closedLobbyDisplayName(lobby) });
        }
      })
      .catch(() => {
        if (active) {
          setLoaded({ id: lobbyId, name: null });
        }
      });
    return () => {
      active = false;
    };
  }, [token, lobbyId]);

  return loaded && loaded.id === lobbyId ? loaded.name : null;
}
