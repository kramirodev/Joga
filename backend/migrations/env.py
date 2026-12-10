from logging.config import fileConfig

from alembic import context
from sqlalchemy import create_engine, pool

from app.core.config import get_settings
from app.infrastructure.database.base import Base
from app.modules.analytics import models as analytics_models  # noqa: F401
from app.modules.avatar import models as avatar_models  # noqa: F401
from app.modules.bookings import models as bookings_models  # noqa: F401
from app.modules.catalog_v2 import models as catalog_v2_models  # noqa: F401
from app.modules.chat import models as chat_models  # noqa: F401
from app.modules.clans import models as clans_models  # noqa: F401
from app.modules.closed_lobbies import models as closed_lobbies_models  # noqa: F401
from app.modules.email import models as email_models  # noqa: F401
from app.modules.finance import models as finance_models  # noqa: F401
from app.modules.fiscal import models as fiscal_models  # noqa: F401
from app.modules.geo import models as geo_models  # noqa: F401
from app.modules.idempotency import models as idempotency_models  # noqa: F401
from app.modules.identity import models as identity_models  # noqa: F401
from app.modules.ledger import models as ledger_models  # noqa: F401
from app.modules.legal import models as legal_models  # noqa: F401
from app.modules.lobby_keys import models as lobby_keys_models  # noqa: F401
from app.modules.matches import models as matches_models  # noqa: F401
from app.modules.matchmaking import models as matchmaking_models  # noqa: F401
from app.modules.moderation import models as moderation_models  # noqa: F401
from app.modules.notifications import models as notifications_models  # noqa: F401
from app.modules.observability import models as observability_models  # noqa: F401
from app.modules.op import models as op_models  # noqa: F401
from app.modules.organizations import models as organizations_models  # noqa: F401
from app.modules.outbox import models as outbox_models  # noqa: F401
from app.modules.passes import models as passes_models  # noqa: F401
from app.modules.payments import models as payments_models  # noqa: F401
from app.modules.pricing import models as pricing_models  # noqa: F401
from app.modules.privacy import models as privacy_models  # noqa: F401
from app.modules.profile import models as profile_models  # noqa: F401
from app.modules.ratelimit import models as ratelimit_models  # noqa: F401
from app.modules.ratings import models as ratings_models  # noqa: F401
from app.modules.referrals import models as referral_models  # noqa: F401
from app.modules.results import models as results_models  # noqa: F401
from app.modules.season import models as season_models  # noqa: F401
from app.modules.social import models as social_models  # noqa: F401
from app.modules.tickets import models as tickets_models  # noqa: F401
from app.modules.venue_trust import models as venue_trust_models  # noqa: F401
from app.modules.venues import models as venues_models  # noqa: F401
from app.modules.visual import models as visual_models  # noqa: F401

# this is the Alembic Config object, which provides
# access to the values within the .ini file in use.
config = context.config

# Interpret the config file for Python logging.
# This line sets up loggers basically.
if config.config_file_name is not None:
    # Não desabilitar loggers da aplicação (ex.: ``joga.http``) ao rodar
    # migrações dentro do mesmo processo de testes/CLI.
    fileConfig(config.config_file_name, disable_existing_loggers=False)

settings = get_settings()
# Migrações que precisam de segredo (ex.: backfill de CPF) leem daqui em vez
# de importar a aplicação ou duplicar a leitura de ambiente.
config.attributes.setdefault("settings", settings)

# add your model's MetaData object here
# for 'autogenerate' support
target_metadata = Base.metadata

# Objetos de infraestrutura criados por extensões (PostGIS, etc.) não pertencem
# ao modelo da aplicação e não devem aparecer no autogenerate.
IGNORED_TABLES = frozenset({"spatial_ref_sys", "alembic_version"})


def include_object(object, name, type_, reflected, compare_to) -> bool:  # noqa: ANN001
    """Filtra objetos externos ao schema da aplicação."""
    return not (type_ == "table" and name in IGNORED_TABLES)


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode."""
    context.configure(
        url=settings.database_url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        include_object=include_object,
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode.

    ``config.attributes["connection"]`` permite que testes executem a migração
    em um schema isolado sem alterar a URL global do processo.
    """
    injected = config.attributes.get("connection")
    if injected is not None:
        context.configure(
            connection=injected,
            target_metadata=target_metadata,
            include_object=include_object,
            version_table_schema=config.attributes.get("version_table_schema"),
        )
        with context.begin_transaction():
            context.run_migrations()
        return

    connectable = create_engine(settings.database_url, poolclass=pool.NullPool)

    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            include_object=include_object,
        )

        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
