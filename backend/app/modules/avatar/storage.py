"""Storage privado dos avatares, separado das fotos de quadra.

``JOGA_AVATAR_STORAGE=local`` grava em disco (padrão de desenvolvimento);
``supabase`` grava no bucket privado configurado. A leitura do avatar sempre
passa pelo backend autenticado, independentemente do adaptador.
"""

from __future__ import annotations

from pathlib import Path

from app.core.config import get_settings
from app.modules.venues.storage import (
    LocalPhotoStorage,
    PhotoStorage,
    PhotoStorageError,
    SupabasePhotoStorage,
)


def get_avatar_storage() -> PhotoStorage:
    """Adaptador selecionado por ``JOGA_AVATAR_STORAGE`` (local por padrão)."""

    settings = get_settings()
    if settings.avatar_storage == "supabase":
        url = (settings.supabase_url or "").strip()
        key = settings.supabase_service_role_key
        if not url or key is None or not key.get_secret_value().strip():
            # O boot já recusa esta combinação; a checagem também falha fechada
            # se a configuração desaparecer em runtime.
            raise PhotoStorageError("storage de avatar Supabase não configurado")
        return SupabasePhotoStorage(
            base_url=url,
            bucket=settings.supabase_avatar_bucket,
            service_role_key=key.get_secret_value(),
            timeout_seconds=settings.supabase_timeout_seconds,
        )
    return LocalPhotoStorage(Path(settings.media_root) / "avatars")


__all__ = ["get_avatar_storage"]
