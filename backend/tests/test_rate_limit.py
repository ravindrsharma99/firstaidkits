"""Credential endpoints are throttled per IP and per account."""

from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient

from app.core.config import settings
from app.core.ratelimit import SlidingWindowLimiter, reset_rate_limits


@pytest.fixture(autouse=True)
def _enable_limits(monkeypatch):
    monkeypatch.setattr(settings, "rate_limit_enabled", True)
    reset_rate_limits()
    yield
    reset_rate_limits()


def _email() -> str:
    return f"ratelimit-{uuid.uuid4().hex[:10]}@test.in"


class TestLimiterUnit:
    def test_window_slides(self):
        limiter = SlidingWindowLimiter(limit=2, window_seconds=60)
        assert limiter.hit("k")[0] is True
        assert limiter.hit("k")[0] is True
        allowed, remaining, retry_after = limiter.hit("k")
        assert allowed is False
        assert remaining == 0
        assert retry_after >= 1

    def test_keys_are_independent(self):
        limiter = SlidingWindowLimiter(limit=1, window_seconds=60)
        assert limiter.hit("a")[0] is True
        assert limiter.hit("b")[0] is True
        assert limiter.hit("a")[0] is False

    def test_reset_unblocks(self):
        limiter = SlidingWindowLimiter(limit=1, window_seconds=60)
        assert limiter.hit("k")[0] is True
        assert limiter.hit("k")[0] is False
        limiter.reset()
        assert limiter.hit("k")[0] is True


class TestLoginThrottle:
    async def test_wrong_passwords_are_throttled_per_account(self, client: AsyncClient):
        email = _email()
        statuses = []
        for _ in range(settings.login_account_rate_limit + 2):
            resp = await client.post(
                "/api/v1/auth/login", json={"email": email, "password": "definitely-wrong"}
            )
            statuses.append(resp.status_code)

        limit = settings.login_account_rate_limit
        assert statuses[:limit] == [401] * limit
        assert statuses[limit] == 429
        assert "Retry-After" in resp.headers
        assert "Too many attempts" in resp.json()["detail"]

    async def test_successful_login_still_works_within_limit(self, client: AsyncClient):
        email = _email()
        client.cookies.clear()
        await client.post(
            "/api/v1/auth/register",
            json={"email": email, "password": "Strong@12345", "full_name": "Rate Limit"},
        )
        ok = await client.post("/api/v1/auth/login", json={"email": email, "password": "Strong@12345"})
        assert ok.status_code == 200, ok.text
        assert ok.json()["access_token"]

    async def test_other_accounts_are_not_blocked(self, client: AsyncClient):
        locked = _email()
        for _ in range(settings.login_account_rate_limit + 1):
            await client.post("/api/v1/auth/login", json={"email": locked, "password": "nope"})
        blocked = await client.post("/api/v1/auth/login", json={"email": locked, "password": "nope"})
        assert blocked.status_code == 429

        other = _email()
        not_blocked = await client.post(
            "/api/v1/auth/login", json={"email": other, "password": "nope"}
        )
        assert not_blocked.status_code == 401

    async def test_limiter_can_be_disabled(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "rate_limit_enabled", False)
        email = _email()
        for _ in range(settings.login_account_rate_limit + 3):
            resp = await client.post("/api/v1/auth/login", json={"email": email, "password": "nope"})
            assert resp.status_code == 401


class TestRegisterThrottle:
    async def test_registrations_are_throttled_per_ip(self, client: AsyncClient):
        statuses = []
        for _ in range(settings.register_rate_limit_per_minute + 1):
            resp = await client.post(
                "/api/v1/auth/register",
                json={"email": _email(), "password": "Strong@12345", "full_name": "Spam"},
            )
            statuses.append(resp.status_code)
        assert statuses[: settings.register_rate_limit_per_minute] == [201] * settings.register_rate_limit_per_minute
        assert statuses[-1] == 429
