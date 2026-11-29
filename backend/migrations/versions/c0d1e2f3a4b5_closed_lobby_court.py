"""lobby fechado: resultado da enquete aplicado e reserva da quadra

Revision ID: c0d1e2f3a4b5
Revises: f0e1d2c3b4a5
Create Date: 2026-11-29 00:00:00.000000

Aditiva e reversível, com uma exceção deliberada: ``bookings.lobby_id`` passa a
aceitar nulo porque a reserva do lobby fechado usa ``closed_lobby_id``. A check
``ck_bookings_single_lobby_source`` garante que exatamente uma origem é
preenchida; reservas existentes continuam apontando para ``lobbies``.

- ``closed_lobbies`` recebe o snapshot aplicado da enquete (``poll_id``,
  ``band_code`` incluindo ``PUBLIC``, ``court_chooser``), a quadra concreta
  (``venue_id``/``space_id``), ``booking_id`` e ``court_selected_at``;
- ``bookings`` recebe ``closed_lobby_id``, único, para a reserva do lobby
  fechado.

O ``booking_id`` em ``closed_lobbies`` não tem FK para evitar ciclo de criação
entre as duas tabelas; a origem autoritativa é ``bookings.closed_lobby_id``.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c0d1e2f3a4b5"
down_revision: str | Sequence[str] | None = "fa1e2d3c4b5a"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("closed_lobbies", sa.Column("poll_id", sa.Uuid(), nullable=True))
    op.add_column(
        "closed_lobbies",
        sa.Column("band_code", sa.String(length=40), nullable=True),
    )
    op.add_column(
        "closed_lobbies",
        sa.Column("court_chooser", sa.String(length=10), nullable=True),
    )
    op.add_column("closed_lobbies", sa.Column("venue_id", sa.Uuid(), nullable=True))
    op.add_column("closed_lobbies", sa.Column("space_id", sa.Uuid(), nullable=True))
    op.add_column("closed_lobbies", sa.Column("booking_id", sa.Uuid(), nullable=True))
    op.add_column(
        "closed_lobbies",
        sa.Column("court_selected_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_foreign_key(
        op.f("fk_closed_lobbies_venue_id_organization_venues"),
        "closed_lobbies",
        "organization_venues",
        ["venue_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_foreign_key(
        op.f("fk_closed_lobbies_space_id_venue_spaces"),
        "closed_lobbies",
        "venue_spaces",
        ["space_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_unique_constraint(
        op.f("uq_closed_lobbies_poll"),
        "closed_lobbies",
        ["poll_id"],
    )
    op.create_check_constraint(
        op.f("ck_closed_lobbies_court_chooser_valid"),
        "closed_lobbies",
        "court_chooser IS NULL OR court_chooser IN ('SYSTEM', 'USERS')",
    )
    op.create_check_constraint(
        op.f("ck_closed_lobbies_court_pair_valid"),
        "closed_lobbies",
        "(venue_id IS NULL AND space_id IS NULL) "
        "OR (venue_id IS NOT NULL AND space_id IS NOT NULL)",
    )
    op.create_check_constraint(
        op.f("ck_closed_lobbies_public_court_no_booking"),
        "closed_lobbies",
        "booking_id IS NULL OR band_code <> 'PUBLIC'",
    )
    op.create_index("ix_closed_lobbies_booking", "closed_lobbies", ["booking_id"])

    op.add_column("bookings", sa.Column("closed_lobby_id", sa.Uuid(), nullable=True))
    op.alter_column(
        "bookings",
        "lobby_id",
        existing_type=sa.Uuid(),
        nullable=True,
    )
    op.create_foreign_key(
        op.f("fk_bookings_closed_lobby_id_closed_lobbies"),
        "bookings",
        "closed_lobbies",
        ["closed_lobby_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_unique_constraint(
        op.f("uq_bookings_closed_lobby"),
        "bookings",
        ["closed_lobby_id"],
    )
    op.create_check_constraint(
        op.f("ck_bookings_single_lobby_source"),
        "bookings",
        "(lobby_id IS NULL) <> (closed_lobby_id IS NULL)",
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("ck_bookings_single_lobby_source"),
        "bookings",
        type_="check",
    )
    op.drop_constraint(
        op.f("uq_bookings_closed_lobby"),
        "bookings",
        type_="unique",
    )
    op.drop_constraint(
        op.f("fk_bookings_closed_lobby_id_closed_lobbies"),
        "bookings",
        type_="foreignkey",
    )
    op.alter_column(
        "bookings",
        "lobby_id",
        existing_type=sa.Uuid(),
        nullable=False,
    )
    op.drop_column("bookings", "closed_lobby_id")

    op.drop_index("ix_closed_lobbies_booking", table_name="closed_lobbies")
    op.drop_constraint(
        op.f("ck_closed_lobbies_public_court_no_booking"),
        "closed_lobbies",
        type_="check",
    )
    op.drop_constraint(
        op.f("ck_closed_lobbies_court_pair_valid"),
        "closed_lobbies",
        type_="check",
    )
    op.drop_constraint(
        op.f("ck_closed_lobbies_court_chooser_valid"),
        "closed_lobbies",
        type_="check",
    )
    op.drop_constraint(
        op.f("uq_closed_lobbies_poll"),
        "closed_lobbies",
        type_="unique",
    )
    op.drop_constraint(
        op.f("fk_closed_lobbies_space_id_venue_spaces"),
        "closed_lobbies",
        type_="foreignkey",
    )
    op.drop_constraint(
        op.f("fk_closed_lobbies_venue_id_organization_venues"),
        "closed_lobbies",
        type_="foreignkey",
    )
    op.drop_column("closed_lobbies", "court_selected_at")
    op.drop_column("closed_lobbies", "booking_id")
    op.drop_column("closed_lobbies", "space_id")
    op.drop_column("closed_lobbies", "venue_id")
    op.drop_column("closed_lobbies", "court_chooser")
    op.drop_column("closed_lobbies", "band_code")
    op.drop_column("closed_lobbies", "poll_id")
