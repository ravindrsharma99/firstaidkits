import ssl
from collections.abc import AsyncGenerator

from sqlalchemy.engine import URL, make_url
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


def engine_config(raw_url: str) -> tuple[URL, dict[str, object]]:
    """Translate a hosted-Postgres URL into SQLAlchemy URL + asyncpg options.

    Two things need handling that asyncpg does not do on its own once
    SQLAlchemy has split the DSN:

    * ``?sslmode=require`` (what Supabase/psycopg document) is not an asyncpg
      connect() argument — passing it through raises ``TypeError``. It is
      converted to ``ssl="require"`` and removed from the URL.
    * Supabase's Supavisor *transaction* pooler (port 6543) multiplexes clients,
      so server-side prepared statements cannot be cached per client. asyncpg
      then fails with ``prepared statement "__asyncpg_stmt_..." does not exist``;
      disable the cache for that port only.
    """
    url = make_url(raw_url)
    query = dict(url.query)
    connect_args: dict[str, object] = {}

    sslmode = query.pop("sslmode", None)
    host = (url.host or "").lower()
    if sslmode:
        if sslmode in ("verify-ca", "verify-full"):
            connect_args["ssl"] = ssl.create_default_context()
        elif sslmode != "disable":
            connect_args["ssl"] = "require"
    elif "supabase.co" in host or "supabase.com" in host:
        # Supabase rejects unencrypted connections; "require" matches psql
        # semantics (encrypt, but do not validate the pooler certificate chain).
        connect_args["ssl"] = "require"

    if url.port == 6543:
        connect_args["statement_cache_size"] = 0

    if query != dict(url.query):
        url = url.set(query=query)
    return url, connect_args


db_url, db_connect_args = engine_config(settings.database_url)

_engine_options: dict[str, object] = {
    "echo": settings.debug,
    "pool_pre_ping": True,
    "connect_args": db_connect_args,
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

engine = create_async_engine(db_url, **_engine_options)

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
