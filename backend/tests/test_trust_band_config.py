"""Configuração das faixas de Trust no matchmaking (ADR 0086)."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.core.config import Settings


def test_trust_band_defaults() -> None:
    settings = Settings(_env_file=None)

    assert settings.matchmaking_trust_band_high_min == 80
    assert settings.matchmaking_trust_band_medium_min == 50
    assert settings.matchmaking_trust_band_expand_minutes == 3
    assert settings.matchmaking_trust_band_any_minutes == 8


def test_trust_band_rejects_unordered_cutoffs() -> None:
    with pytest.raises(ValidationError, match="TRUST_BAND_HIGH_MIN"):
        Settings(
            _env_file=None,
            matchmaking_trust_band_high_min=50,
            matchmaking_trust_band_medium_min=50,
        )


def test_trust_band_rejects_inverted_expansion_window() -> None:
    with pytest.raises(ValidationError, match="TRUST_BAND_ANY_MINUTES"):
        Settings(
            _env_file=None,
            matchmaking_trust_band_expand_minutes=9,
            matchmaking_trust_band_any_minutes=8,
        )
