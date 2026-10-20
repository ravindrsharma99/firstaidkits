"""Pytest configuration.

Points the app at a dedicated PostgreSQL test database and builds the schema
from SQLAlchemy metadata (fast, no Alembic needed for tests). Mock couriers and
payments are always enabled in tests. Importantly, tests reuse the application's
own engine/session factory so there is a single connection pool bound to the
single test event loop.
"""

import asyncio
import gc
import os

# Configure the environment BEFORE importing the app so Settings picks it up.
os.environ["APP_ENV"] = "test"
os.environ["DEBUG"] = "false"
os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+asyncpg://postgres@localhost:5432/firstaidpro_test"
)
os.environ["USE_MOCK_COURIERS"] = "true"
os.environ["USE_MOCK_PAYMENTS"] = "true"
os.environ["SECRET_KEY"] = "test-secret-key"
os.environ["RAZORPAY_WEBHOOK_SECRET"] = "test-webhook-secret"
# Rate limiting is exercised explicitly in tests/test_rate_limit.py.
os.environ["RATE_LIMIT_ENABLED"] = "false"

import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal, Base, engine  # noqa: F401 (reuse app engine)
import app.models  # noqa: F401  (populate metadata)


@pytest_asyncio.fixture(autouse=True)
async def _flush_stale_gc():
    """Flush any pending asyncpg connection finalizers from a prior test's loop
    so their 'Event loop is closed' aborts don't surface mid-test."""
    gc.collect()
    yield
    gc.collect()


@pytest_asyncio.fixture(scope="session", loop_scope="session")
async def _prepare_schema():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)


@pytest_asyncio.fixture(loop_scope="session")
async def session(_prepare_schema):
    async with AsyncSessionLocal() as s:
        yield s


@pytest_asyncio.fixture(loop_scope="session")
async def client(_prepare_schema):
    from app.main import app as fastapi_app

    transport = ASGITransport(app=fastapi_app)
    async with AsyncClient(transport=transport, base_url="http://test") as c:
        yield c
