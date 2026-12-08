import type { Friend, FriendRequest } from '../api/types';

/**
 * Overlay otimista das listas sociais. O servidor continua sendo a fonte da
 * verdade; o overlay só evita que o pedido aceito reapareça entre o POST e o
 * próximo GET (ou que um GET antigo sobrescreva a mutação).
 */
export type SocialOverlay = {
  accepted: Friend[];
  handledIncoming: string[];
  handledOutgoing: string[];
  removedFriends: string[];
};

export const EMPTY_SOCIAL_OVERLAY: SocialOverlay = {
  accepted: [],
  handledIncoming: [],
  handledOutgoing: [],
  removedFriends: [],
};

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

export function friendFromRequest(request: FriendRequest): Friend {
  return {
    user_id: request.counterpart_id,
    display_name: request.counterpart_name,
    tag: request.counterpart_tag,
    avatar_url: request.counterpart_avatar_url ?? null,
  };
}

export function acceptRequestOverlay(
  overlay: SocialOverlay,
  request: FriendRequest,
): SocialOverlay {
  const friend = friendFromRequest(request);
  return {
    ...overlay,
    accepted: overlay.accepted.some((item) => item.user_id === friend.user_id)
      ? overlay.accepted
      : [...overlay.accepted, friend],
    handledIncoming: unique([...overlay.handledIncoming, request.id]),
  };
}

export function handleIncomingOverlay(overlay: SocialOverlay, requestId: string): SocialOverlay {
  return { ...overlay, handledIncoming: unique([...overlay.handledIncoming, requestId]) };
}

export function handleOutgoingOverlay(overlay: SocialOverlay, requestId: string): SocialOverlay {
  return { ...overlay, handledOutgoing: unique([...overlay.handledOutgoing, requestId]) };
}

export function removeFriendOverlay(overlay: SocialOverlay, userId: string): SocialOverlay {
  return {
    ...overlay,
    accepted: overlay.accepted.filter((friend) => friend.user_id !== userId),
    removedFriends: unique([...overlay.removedFriends, userId]),
  };
}

export function visibleFriends(friends: Friend[], overlay: SocialOverlay): Friend[] {
  const merged = [...friends];
  for (const friend of overlay.accepted) {
    if (!merged.some((item) => item.user_id === friend.user_id)) {
      merged.push(friend);
    }
  }
  return merged.filter((friend) => !overlay.removedFriends.includes(friend.user_id));
}

export function visibleIncoming(
  requests: FriendRequest[],
  overlay: SocialOverlay,
): FriendRequest[] {
  return requests.filter((request) => !overlay.handledIncoming.includes(request.id));
}

export function visibleOutgoing(
  requests: FriendRequest[],
  overlay: SocialOverlay,
): FriendRequest[] {
  return requests.filter((request) => !overlay.handledOutgoing.includes(request.id));
}

/**
 * Quando o GET já reflete a mutação, a entrada do overlay deixa de ser
 * necessária. Isso evita esconder para sempre um id (ou uma amizade futura).
 */
export function reconcileOverlay(
  overlay: SocialOverlay,
  lists: { friends: Friend[]; incoming: FriendRequest[]; outgoing: FriendRequest[] },
): SocialOverlay {
  const incoming = new Set(lists.incoming.map((request) => request.id));
  const outgoing = new Set(lists.outgoing.map((request) => request.id));
  const friendIds = new Set(lists.friends.map((friend) => friend.user_id));
  return {
    accepted: overlay.accepted.filter((friend) => !friendIds.has(friend.user_id)),
    handledIncoming: overlay.handledIncoming.filter((id) => incoming.has(id)),
    handledOutgoing: overlay.handledOutgoing.filter((id) => outgoing.has(id)),
    removedFriends: overlay.removedFriends.filter((id) => friendIds.has(id)),
  };
}

export function isEmptyOverlay(overlay: SocialOverlay): boolean {
  return (
    overlay.accepted.length === 0 &&
    overlay.handledIncoming.length === 0 &&
    overlay.handledOutgoing.length === 0 &&
    overlay.removedFriends.length === 0
  );
}
