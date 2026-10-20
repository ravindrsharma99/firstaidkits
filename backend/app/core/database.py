from collections.abc import AsyncGenerator
from urllib.parse import urlparse

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy.pool import NullPool

from app.core.config import settings


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy models."""


def _connect_args(url: str) -> dict[str, object]:
    """Driver options that depend on the hosted Postgres we connect to.

    Supabase's Supavisor *transaction* pooler (port 6543) multiplexes many
    clients over one server connection, so server-side prepared statements
    cannot be cached per client. asyncpg then fails with errors like
    ``prepared statement "__asyncpg_stmt_1__" does not exist``. Session mode
    (port 5432) and direct connections keep the cache, so only the transaction
    pooler gets the cache disabled.
    """
    args: dict[str, object] = {}
    if urlparse(url).port == 6543:
        args["statement_cache_size"] = 0
    return args


_engine_options: dict[str, object] = {
    "echo": settings.debug,
    "pool_pre_ping": True,
    "connect_args": _connect_args(settings.database_url),
    "future": True,
}

if settings.app_env == "test":
    # Tests: disable pooling so no connection is ever reused across event loops.
    _engine_options["poolclass"] = NullPool
else:
    _engine_options.update(
        pool_size=settings.db_pool_size,
        max_overflow=settings.db_max_overflow,
        pool_recycle=settings.db_pool_recycle_seconds,
    )

engine = create_async_engine(settings.database_url, **_engine_options)

AsyncSessionLocal = async_sessionmaker(
    engine, class_=AsyncSession, expire_on_commit=False, future=True
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency that yields a database session."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
