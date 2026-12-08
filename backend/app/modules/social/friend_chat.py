"""Chat 1:1 entre amigos aceitos, com paginação por cursor de mensagem."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, or_, select, tuple_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.modules.identity.clock import ensure_utc, utcnow
from app.modules.social.models import FriendChat, FriendChatMessage
from app.modules.social.service import SocialService, ordered_pair

MAX_MESSAGE_LENGTH = 2000
DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 100


class FriendChatError(Exception):
    """Erro base do chat 1:1."""


class FriendChatAccessDenied(FriendChatError):
    """Usuário não é amigo aceito do outro participante."""


class FriendChatNotFound(FriendChatError):
    """Conversa inexistente para leitura explícita."""


class InvalidFriendChatMessage(FriendChatError):
    """Mensagem vazia ou acima do limite."""


class InvalidFriendChatCursor(FriendChatError):
    """Cursor não pertence à conversa consultada."""


@dataclass(frozen=True)
class FriendChatEntry:
    """Item da lista de conversas na visão de um participante."""

    chat_id: uuid.UUID
    friend_id: uuid.UUID
    friend_name: str | None
    friend_tag: str
    last_message: FriendChatMessage | None
    unread_count: int


@dataclass(frozen=True)
class FriendChatPage:
    """Página de mensagens em ordem cronológica e cursor da página seguinte."""

    messages: list[FriendChatMessage]
    next_cursor: uuid.UUID | None


class FriendChatService:
    def __init__(self, session: Session) -> None:
        self._session = session

    def list_chats(self, user_id: uuid.UUID) -> list[FriendChatEntry]:
        """Conversas com amigos ainda aceitos, da atividade mais recente à mais antiga."""

        accepted = {
            entry.user_id: entry for entry in SocialService(self._session).list_friends(user_id)
        }
        chats = list(
            self._session.scalars(
                select(FriendChat)
                .where(
                    or_(
                        FriendChat.user_low_id == user_id,
                        FriendChat.user_high_id == user_id,
                    )
                )
                .order_by(FriendChat.updated_at.desc(), FriendChat.id.desc())
            )
        )
        entries: list[FriendChatEntry] = []
        for chat in chats:
            friend_id = chat.user_high_id if chat.user_low_id == user_id else chat.user_low_id
            if friend_id not in accepted:
                continue
            friend = accepted[friend_id]
            entries.append(
                FriendChatEntry(
                    chat_id=chat.id,
                    friend_id=friend_id,
                    friend_name=friend.display_name,
                    friend_tag=friend.tag,
                    last_message=self._last_message(chat.id),
                    unread_count=self._unread_count(chat, user_id),
                )
            )
        return entries

    def list_messages(
        self,
        user_id: uuid.UUID,
        friend_id: uuid.UUID,
        *,
        cursor: uuid.UUID | None = None,
        limit: int = DEFAULT_PAGE_SIZE,
    ) -> FriendChatPage:
        """Mensagens anteriores ao cursor, em ordem cronológica."""

        self._require_friend(user_id, friend_id)
        if limit <= 0 or limit > MAX_PAGE_SIZE:
            raise ValueError("limit inválido")
        chat = self._find_chat(user_id, friend_id)
        if chat is None:
            if cursor is not None:
                raise InvalidFriendChatCursor("cursor inválido")
            return FriendChatPage(messages=[], next_cursor=None)

        statement = select(FriendChatMessage).where(
            FriendChatMessage.chat_id == chat.id,
            FriendChatMessage.deleted_at.is_(None),
        )
        if cursor is not None:
            anchor = self._session.get(FriendChatMessage, cursor)
            if anchor is None or anchor.chat_id != chat.id:
                raise InvalidFriendChatCursor("cursor inválido")
            statement = statement.where(
                tuple_(FriendChatMessage.created_at, FriendChatMessage.id)
                < tuple_(anchor.created_at, anchor.id)
            )

        rows = list(
            self._session.scalars(
                statement.order_by(
                    FriendChatMessage.created_at.desc(),
                    FriendChatMessage.id.desc(),
                ).limit(limit)
            )
        )
        rows.reverse()
        next_cursor = rows[0].id if len(rows) == limit else None
        return FriendChatPage(messages=rows, next_cursor=next_cursor)

    def send_message(
        self,
        user_id: uuid.UUID,
        friend_id: uuid.UUID,
        body: str,
        *,
        now: datetime | None = None,
    ) -> FriendChatMessage:
        self._require_friend(user_id, friend_id)
        if not body.strip():
            raise InvalidFriendChatMessage("mensagem vazia")
        if len(body) > MAX_MESSAGE_LENGTH:
            raise InvalidFriendChatMessage("mensagem acima do limite")

        moment = ensure_utc(now or utcnow())
        chat = self._get_or_create_chat(user_id, friend_id, moment)
        message = FriendChatMessage(
            chat_id=chat.id,
            sender_id=user_id,
            body=body,
            created_at=moment,
        )
        self._session.add(message)
        chat.updated_at = moment
        self._session.flush()
        return message

    def mark_read(
        self,
        user_id: uuid.UUID,
        friend_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> uuid.UUID:
        """Marca a conversa como lida até agora; não retrocede a marca anterior."""

        self._require_friend(user_id, friend_id)
        chat = self._find_chat(user_id, friend_id)
        if chat is None:
            raise FriendChatNotFound("conversa não encontrada")
        moment = ensure_utc(now or utcnow())
        current = chat.last_read_low_at if chat.user_low_id == user_id else chat.last_read_high_at
        if current is None or moment > ensure_utc(current):
            if chat.user_low_id == user_id:
                chat.last_read_low_at = moment
            else:
                chat.last_read_high_at = moment
        self._session.flush()
        return chat.id

    def _require_friend(self, user_id: uuid.UUID, friend_id: uuid.UUID) -> None:
        social = SocialService(self._session)
        if user_id == friend_id or not social.are_friends(user_id, friend_id):
            raise FriendChatAccessDenied("conversa indisponível")
        if social.is_blocked(user_id, friend_id):
            raise FriendChatAccessDenied("conversa indisponível")

    def _find_chat(
        self,
        user_id: uuid.UUID,
        friend_id: uuid.UUID,
    ) -> FriendChat | None:
        low, high = ordered_pair(user_id, friend_id)
        return self._session.scalar(
            select(FriendChat).where(
                FriendChat.user_low_id == low,
                FriendChat.user_high_id == high,
            )
        )

    def _get_or_create_chat(
        self,
        user_id: uuid.UUID,
        friend_id: uuid.UUID,
        moment: datetime,
    ) -> FriendChat:
        existing = self._find_chat(user_id, friend_id)
        if existing is not None:
            return existing
        low, high = ordered_pair(user_id, friend_id)
        chat = FriendChat(
            user_low_id=low,
            user_high_id=high,
            created_at=moment,
            updated_at=moment,
        )
        try:
            with self._session.begin_nested():
                self._session.add(chat)
                self._session.flush()
        except IntegrityError:
            concurrent = self._find_chat(user_id, friend_id)
            if concurrent is None:
                raise
            return concurrent
        return chat

    def _last_message(self, chat_id: uuid.UUID) -> FriendChatMessage | None:
        return self._session.scalar(
            select(FriendChatMessage)
            .where(
                FriendChatMessage.chat_id == chat_id,
                FriendChatMessage.deleted_at.is_(None),
            )
            .order_by(FriendChatMessage.created_at.desc(), FriendChatMessage.id.desc())
            .limit(1)
        )

    def _unread_count(self, chat: FriendChat, user_id: uuid.UUID) -> int:
        last_read = chat.last_read_low_at if chat.user_low_id == user_id else chat.last_read_high_at
        statement = (
            select(func.count())
            .select_from(FriendChatMessage)
            .where(
                FriendChatMessage.chat_id == chat.id,
                FriendChatMessage.sender_id != user_id,
                FriendChatMessage.deleted_at.is_(None),
            )
        )
        if last_read is not None:
            statement = statement.where(FriendChatMessage.created_at > ensure_utc(last_read))
        return int(self._session.scalar(statement) or 0)
