"""Endpoints de amigos, bloqueios, convites e tokens de push."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.v1.auth import get_current_session
from app.infrastructure.database.dependency import get_session
from app.modules.avatar.public import avatar_urls_for
from app.modules.identity.clock import utcnow
from app.modules.identity.sessions import AuthenticatedSession
from app.modules.presence.online import online_user_ids
from app.modules.push.service import PushError, PushService
from app.modules.ratelimit.service import RateLimitExceeded
from app.modules.realtime.manager import manager
from app.modules.social.models import Friendship, LobbyInvite
from app.modules.social.service import (
    AlreadyFriends,
    BlockedRelationship,
    CannotTargetSelf,
    FriendRequestEntry,
    FriendshipNotFound,
    IncomingRequestExists,
    InviteAlreadyExists,
    InviteExpired,
    InviteNotFound,
    InviteNotPending,
    LobbyFull,
    LobbyUnavailable,
    RequestAlreadyExists,
    SocialError,
    SocialService,
    UserNotFound,
)

router = APIRouter(tags=["social"])


class FriendView(BaseModel):
    user_id: UUID
    display_name: str | None
    tag: str
    online: bool
    avatar_url: str | None


class FriendsResponse(BaseModel):
    friends: list[FriendView]


class FriendRequest(BaseModel):
    user_id: UUID


class FriendshipView(BaseModel):
    id: UUID
    user_low_id: UUID
    user_high_id: UUID
    requested_by: UUID
    status: str
    created_at: datetime
    responded_at: datetime | None


class FriendRequestView(BaseModel):
    id: UUID
    counterpart_id: UUID
    counterpart_name: str | None
    counterpart_tag: str
    counterpart_avatar_url: str | None
    direction: Literal["incoming", "outgoing"]
    status: str
    created_at: datetime
    responded_at: datetime | None


class FriendRequestsResponse(BaseModel):
    requests: list[FriendRequestView]


class BlocksResponse(BaseModel):
    blocks: list[FriendView]


class BlockRequest(BaseModel):
    user_id: UUID


class InviteRequest(BaseModel):
    user_id: UUID


class InviteView(BaseModel):
    id: UUID
    lobby_id: UUID
    inviter_id: UUID
    inviter_avatar_url: str | None
    invitee_id: UUID
    invitee_avatar_url: str | None
    status: str
    created_at: datetime
    expires_at: datetime
    responded_at: datetime | None


class InvitesResponse(BaseModel):
    invites: list[InviteView]


class PushTokenRequest(BaseModel):
    token: str
    platform: str


class PushTokenView(BaseModel):
    token: str
    platform: str
    revoked_at: datetime | None


def _error(code: str, status_code: int) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code})


def _handle(exc: Exception) -> HTTPException:
    if isinstance(exc, IncomingRequestExists):
        # O app precisa do id para aceitar o pedido que já existe na direção oposta.
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "incoming_friend_request",
                "request_id": str(exc.friendship_id),
            },
        )
    mapping = {
        UserNotFound: ("user_not_found", status.HTTP_404_NOT_FOUND),
        CannotTargetSelf: ("cannot_target_self", status.HTTP_422_UNPROCESSABLE_CONTENT),
        BlockedRelationship: ("blocked_relationship", status.HTTP_409_CONFLICT),
        AlreadyFriends: ("already_friends", status.HTTP_409_CONFLICT),
        RequestAlreadyExists: ("friend_request_exists", status.HTTP_409_CONFLICT),
        FriendshipNotFound: ("friendship_not_found", status.HTTP_404_NOT_FOUND),
        InviteNotFound: ("invite_not_found", status.HTTP_404_NOT_FOUND),
        InviteAlreadyExists: ("invite_already_exists", status.HTTP_409_CONFLICT),
        InviteNotPending: ("invite_not_pending", status.HTTP_409_CONFLICT),
        InviteExpired: ("invite_expired", status.HTTP_409_CONFLICT),
        LobbyUnavailable: ("lobby_unavailable", status.HTTP_409_CONFLICT),
        LobbyFull: ("lobby_full", status.HTTP_409_CONFLICT),
        SocialError: ("social_error", status.HTTP_409_CONFLICT),
    }
    if isinstance(exc, RateLimitExceeded):
        return HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={"code": "rate_limited"},
            headers={"Retry-After": str(exc.retry_after_seconds)},
        )
    for error_type, (code, status_code) in mapping.items():
        if isinstance(exc, error_type):
            return _error(code, status_code)
    raise exc


def _friendship_view(row: Friendship) -> FriendshipView:
    return FriendshipView(
        id=row.id,
        user_low_id=row.user_low_id,
        user_high_id=row.user_high_id,
        requested_by=row.requested_by,
        status=row.status,
        created_at=row.created_at,
        responded_at=row.responded_at,
    )


def _friend_request_view(
    entry: FriendRequestEntry,
    *,
    counterpart_avatar_url: str | None,
) -> FriendRequestView:
    return FriendRequestView(
        id=entry.id,
        counterpart_id=entry.counterpart_id,
        counterpart_name=entry.counterpart_name,
        counterpart_tag=entry.counterpart_tag,
        counterpart_avatar_url=counterpart_avatar_url,
        direction=entry.direction,
        status=entry.status,
        created_at=entry.created_at,
        responded_at=entry.responded_at,
    )


def _invite_view(
    row: LobbyInvite,
    *,
    inviter_avatar_url: str | None,
    invitee_avatar_url: str | None,
) -> InviteView:
    return InviteView(
        id=row.id,
        lobby_id=row.lobby_id,
        inviter_id=row.inviter_id,
        inviter_avatar_url=inviter_avatar_url,
        invitee_id=row.invitee_id,
        invitee_avatar_url=invitee_avatar_url,
        status=row.status,
        created_at=row.created_at,
        expires_at=row.expires_at,
        responded_at=row.responded_at,
    )


def _invite_avatars(session: Session, rows: list[LobbyInvite]) -> dict[UUID, str]:
    user_ids: list[UUID] = []
    for row in rows:
        user_ids.extend((row.inviter_id, row.invitee_id))
    return avatar_urls_for(session, user_ids)


@router.get("/friends", response_model=FriendsResponse)
def list_friends(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> FriendsResponse:
    rows = SocialService(session).list_friends(current.user_id)
    online = online_user_ids(session, [row.user_id for row in rows], utcnow())
    avatars = avatar_urls_for(session, [row.user_id for row in rows])
    friends = [
        FriendView(
            user_id=row.user_id,
            display_name=row.display_name,
            tag=row.tag,
            online=row.user_id in online,
            avatar_url=avatars.get(row.user_id),
        )
        for row in rows
    ]
    friends.sort(
        key=lambda item: (
            not item.online,
            (item.display_name or "").casefold(),
            item.tag,
            str(item.user_id),
        )
    )
    return FriendsResponse(friends=friends)


@router.get("/friends/requests", response_model=FriendRequestsResponse)
def list_friend_requests(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
    direction: Annotated[Literal["incoming", "outgoing", "all"], Query()] = "incoming",
    request_status: Annotated[Literal["pending", "history"], Query(alias="status")] = "pending",
) -> FriendRequestsResponse:
    rows = SocialService(session).list_friend_requests(
        current.user_id,
        direction=direction,
        status=request_status,
    )
    avatars = avatar_urls_for(session, [row.counterpart_id for row in rows])
    return FriendRequestsResponse(
        requests=[
            _friend_request_view(
                row,
                counterpart_avatar_url=avatars.get(row.counterpart_id),
            )
            for row in rows
        ]
    )


@router.post(
    "/friends/requests",
    response_model=FriendshipView,
    status_code=status.HTTP_201_CREATED,
)
def request_friend(
    payload: FriendRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> FriendshipView:
    # Reenvio idempotente devolve 201 com a mesma linha: o recurso pedido existe
    # e o corpo completo evita um GET adicional no app.
    try:
        row = SocialService(session).send_friend_request(current.user_id, payload.user_id)
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    return _friendship_view(row)


@router.post("/friends/requests/{request_id}/accept", response_model=FriendshipView)
def accept_friend(
    request_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> FriendshipView:
    try:
        row = SocialService(session).accept_friend_request(request_id, current.user_id)
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    return _friendship_view(row)


@router.post("/friends/requests/{request_id}/decline", response_model=FriendshipView)
def decline_friend(
    request_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> FriendshipView:
    try:
        row = SocialService(session).decline_friend_request(request_id, current.user_id)
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    return _friendship_view(row)


@router.delete("/friends/requests/{request_id}", response_model=FriendshipView)
def cancel_friend_request(
    request_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> FriendshipView:
    # 200 com o corpo final (CANCELLED + responded_at) evita refetch no app.
    try:
        row = SocialService(session).cancel_friend_request(request_id, current.user_id)
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    return _friendship_view(row)


@router.delete("/friends/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_friend(
    user_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> None:
    try:
        SocialService(session).remove_friend(current.user_id, user_id)
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None


@router.get("/blocks", response_model=BlocksResponse)
def list_blocks(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> BlocksResponse:
    rows = SocialService(session).list_blocks(current.user_id)
    avatars = avatar_urls_for(session, [row.user_id for row in rows])
    return BlocksResponse(
        blocks=[
            FriendView(
                user_id=row.user_id,
                display_name=row.display_name,
                tag=row.tag,
                online=False,
                avatar_url=avatars.get(row.user_id),
            )
            for row in rows
        ]
    )


@router.post("/blocks", status_code=status.HTTP_201_CREATED)
def block_user(
    payload: BlockRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> dict[str, str]:
    try:
        SocialService(session).block(current.user_id, payload.user_id)
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    return {"status": "blocked"}


@router.delete("/blocks/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def unblock_user(
    user_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> None:
    SocialService(session).unblock(current.user_id, user_id)
    session.commit()


@router.get("/lobby-invites", response_model=InvitesResponse)
def list_invites(
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> InvitesResponse:
    rows = SocialService(session).pending_invites(current.user_id)
    avatars = _invite_avatars(session, rows)
    return InvitesResponse(
        invites=[
            _invite_view(
                row,
                inviter_avatar_url=avatars.get(row.inviter_id),
                invitee_avatar_url=avatars.get(row.invitee_id),
            )
            for row in rows
        ]
    )


@router.post(
    "/lobbies/{lobby_id}/invites",
    response_model=InviteView,
    status_code=status.HTTP_201_CREATED,
)
async def invite_to_lobby(
    lobby_id: UUID,
    payload: InviteRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> InviteView:
    try:
        invite = SocialService(session).invite_to_lobby(
            current.user_id,
            lobby_id,
            payload.user_id,
        )
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    avatars = _invite_avatars(session, [invite])
    view = _invite_view(
        invite,
        inviter_avatar_url=avatars.get(invite.inviter_id),
        invitee_avatar_url=avatars.get(invite.invitee_id),
    )
    await manager.publish_user(
        invite.invitee_id,
        {"type": "lobby.invite.created", "data": view.model_dump(mode="json")},
    )
    return view


@router.post("/lobby-invites/{invite_id}/accept", response_model=InviteView)
async def accept_invite(
    invite_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> InviteView:
    try:
        invite = SocialService(session).respond_invite(
            invite_id,
            current.user_id,
            accept=True,
        )
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    avatars = _invite_avatars(session, [invite])
    view = _invite_view(
        invite,
        inviter_avatar_url=avatars.get(invite.inviter_id),
        invitee_avatar_url=avatars.get(invite.invitee_id),
    )
    await manager.publish_lobby(
        invite.lobby_id,
        {"type": "lobby.invite.accepted", "data": view.model_dump(mode="json")},
    )
    return view


@router.post("/lobby-invites/{invite_id}/decline", response_model=InviteView)
def decline_invite(
    invite_id: UUID,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> InviteView:
    try:
        invite = SocialService(session).respond_invite(
            invite_id,
            current.user_id,
            accept=False,
        )
        session.commit()
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        raise _handle(exc) from None
    avatars = _invite_avatars(session, [invite])
    return _invite_view(
        invite,
        inviter_avatar_url=avatars.get(invite.inviter_id),
        invitee_avatar_url=avatars.get(invite.invitee_id),
    )


@router.put("/push-tokens", response_model=PushTokenView)
def register_push_token(
    payload: PushTokenRequest,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> PushTokenView:
    try:
        row = PushService(session).register_token(
            current.user_id,
            payload.token,
            payload.platform,
        )
        session.commit()
    except PushError as exc:
        session.rollback()
        raise _error("invalid_push_token", status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
    return PushTokenView(token=row.token, platform=row.platform, revoked_at=row.revoked_at)


@router.delete("/push-tokens/{token}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_push_token(
    token: str,
    current: Annotated[AuthenticatedSession, Depends(get_current_session)],
    session: Annotated[Session, Depends(get_session)],
) -> None:
    try:
        PushService(session).revoke_token(current.user_id, token)
        session.commit()
    except PushError as exc:
        session.rollback()
        raise _error("push_token_not_found", status.HTTP_404_NOT_FOUND) from exc
