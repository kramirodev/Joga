"""Armazenamento privado de fotos de quadra e avatares.

O adaptador local é o padrão de desenvolvimento. O adaptador Supabase usa a
API REST do Storage com a ``service_role`` do servidor; o bucket **precisa
existir e ser privado**, e o app nunca recebe a URL do bucket: lê os bytes pela
rota autenticada do backend.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Protocol

import httpx

from app.core.config import get_settings

_KEY_PATTERN = re.compile(r"^[a-f0-9]{32}\.jpg$")
_BUCKET_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,62}$")


class PhotoStorageError(Exception):
    """Falha ao gravar, ler ou remover uma foto."""


class PhotoNotFound(PhotoStorageError):
    """Arquivo de foto inexistente no storage."""


class PhotoStorage(Protocol):
    """Contrato mínimo para armazenamento privado de fotos."""

    def save(self, data: bytes) -> str: ...

    def read(self, key: str) -> bytes: ...

    def delete(self, key: str) -> None: ...


class LocalPhotoStorage:
    """Armazenamento em disco local, fora de qualquer diretório estático."""

    def __init__(self, root: Path) -> None:
        self.root = root

    def save(self, data: bytes) -> str:
        key = f"{uuid.uuid4().hex}.jpg"
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(".tmp")
        try:
            temporary.write_bytes(data)
            temporary.replace(path)
        except OSError as exc:
            temporary.unlink(missing_ok=True)
            raise PhotoStorageError from exc
        return key

    def read(self, key: str) -> bytes:
        path = self._path(key)
        try:
            return path.read_bytes()
        except FileNotFoundError as exc:
            raise PhotoNotFound from exc
        except OSError as exc:
            raise PhotoStorageError from exc

    def delete(self, key: str) -> None:
        try:
            self._path(key).unlink(missing_ok=True)
        except OSError as exc:
            raise PhotoStorageError from exc

    def _path(self, key: str) -> Path:
        if not _KEY_PATTERN.fullmatch(key):
            raise PhotoStorageError("chave de foto inválida")
        root = self.root.resolve()
        path = (root / key).resolve()
        if root not in path.parents:
            raise PhotoStorageError("caminho de foto fora do storage")
        return path


class SupabasePhotoStorage:
    """Objetos privados no Supabase Storage, via REST com a service role.

    Só o servidor conversa com o bucket. O ``Authorization`` carrega a
    service role, que nunca é registrada em log nem devolvida ao cliente.
    """

    def __init__(
        self,
        *,
        base_url: str,
        bucket: str,
        service_role_key: str,
        timeout_seconds: float = 10.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        normalized = base_url.strip().rstrip("/")
        if not normalized.startswith("https://"):
            raise PhotoStorageError("URL do Supabase deve usar https")
        if not _BUCKET_PATTERN.fullmatch(bucket):
            raise PhotoStorageError("bucket do Supabase inválido")
        if not service_role_key.strip():
            raise PhotoStorageError("service role do Supabase ausente")
        self._base_url = normalized
        self._bucket = bucket
        self._service_role_key = service_role_key.strip()
        self._timeout_seconds = timeout_seconds
        self._transport = transport

    def save(self, data: bytes) -> str:
        key = f"{uuid.uuid4().hex}.jpg"
        try:
            with self._client() as client:
                response = client.put(
                    self._object_url(key),
                    content=data,
                    headers=self._headers(content_type="image/jpeg"),
                )
        except httpx.HTTPError as exc:
            raise PhotoStorageError("falha ao gravar no Supabase") from exc
        if response.status_code not in {200, 201}:
            raise PhotoStorageError("Supabase recusou a gravação")
        return key

    def read(self, key: str) -> bytes:
        try:
            with self._client() as client:
                response = client.get(self._object_url(key), headers=self._headers())
        except httpx.HTTPError as exc:
            raise PhotoStorageError("falha ao ler do Supabase") from exc
        if response.status_code == 404:
            raise PhotoNotFound
        if response.status_code != 200:
            raise PhotoStorageError("Supabase recusou a leitura")
        return response.content

    def delete(self, key: str) -> None:
        try:
            with self._client() as client:
                response = client.delete(self._object_url(key), headers=self._headers())
        except httpx.HTTPError as exc:
            raise PhotoStorageError("falha ao remover do Supabase") from exc
        # Remover objeto ausente é idempotente, como no adaptador local.
        if response.status_code in {200, 204, 404}:
            return
        raise PhotoStorageError("Supabase recusou a remoção")

    def _object_url(self, key: str) -> str:
        if not _KEY_PATTERN.fullmatch(key):
            raise PhotoStorageError("chave de foto inválida")
        return f"{self._base_url}/storage/v1/object/{self._bucket}/{key}"

    def _headers(self, *, content_type: str | None = None) -> dict[str, str]:
        headers = {"Authorization": f"Bearer {self._service_role_key}"}
        if content_type is not None:
            headers["Content-Type"] = content_type
        return headers

    @contextmanager
    def _client(self) -> Iterator[httpx.Client]:
        with httpx.Client(
            timeout=self._timeout_seconds,
            trust_env=False,
            transport=self._transport,
        ) as client:
            yield client


def get_photo_storage() -> PhotoStorage:
    return LocalPhotoStorage(Path(get_settings().media_root))
