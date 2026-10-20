"""Sliding-window rate limiting for credential endpoints.

State lives in this process. That is deliberate: it needs no Redis to work in a
single-node deployment and it is enough to stop a password-spraying script. If
you run several API replicas, also enable a shared limiter at the edge (or swap
``_windows`` for Redis) — the per-process limit still applies to each replica.
"""

from __future__ import annotations

import threading
import time
from collections import deque

from fastapi import HTTPException, Request

from app.core.config import settings


class SlidingWindowLimiter:
    """Count hits per key inside a rolling window."""

    def __init__(self, limit: int, window_seconds: int, max_keys: int = 20_000):
        self.limit = limit
        self.window = window_seconds
        self.max_keys = max_keys
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def hit(self, key: str) -> tuple[bool, int, int]:
        """Register a hit. Returns (allowed, remaining, retry_after_seconds)."""
        now = time.monotonic()
        cutoff = now - self.window
        with self._lock:
            bucket = self._hits.get(key)
            if bucket is None:
                if len(self._hits) >= self.max_keys:
                    # Drop the least recently used keys so memory stays bounded.
                    for stale in list(self._hits)[: self.max_keys // 10]:
                        self._hits.pop(stale, None)
                bucket = deque()
                self._hits[key] = bucket
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= self.limit:
                retry_after = max(1, int(bucket[0] + self.window - now) + 1)
                return False, 0, retry_after
            bucket.append(now)
            return True, self.limit - len(bucket), 0

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


_LIMITERS: dict[tuple[str, int, int], SlidingWindowLimiter] = {}
_LIMITERS_LOCK = threading.Lock()


def _limiter(bucket: str, limit: int, window: int) -> SlidingWindowLimiter:
    key = (bucket, limit, window)
    with _LIMITERS_LOCK:
        if key not in _LIMITERS:
            _LIMITERS[key] = SlidingWindowLimiter(limit, window)
        return _LIMITERS[key]


def reset_rate_limits() -> None:
    """Clear every counter (tests, or an operator unblocking an IP)."""
    with _LIMITERS_LOCK:
        for limiter in _LIMITERS.values():
            limiter.reset()


def _client_ip(request: Request) -> str:
    # uvicorn runs with --proxy-headers in the container image, so
    # request.client is already the real client address behind the LB.
    return request.client.host if request.client else "unknown"


def rate_limit(bucket: str, *, limit: int, window: int | None = None, account_field: str | None = None):
    """Dependency factory.

    ``account_field`` additionally limits per account (e.g. email) so one IP
    cannot spray a single mailbox, and many IPs cannot hammer one account.
    """

    window_seconds = window or settings.rate_limit_window_seconds

    async def dependency(request: Request) -> None:
        if not settings.rate_limit_enabled:
            return

        allowed, _remaining, retry_after = _limiter(bucket, limit, window_seconds).hit(
            f"{bucket}:{_client_ip(request)}"
        )
        if not allowed:
            raise HTTPException(
                status_code=429,
                detail="Too many attempts. Please wait a moment and try again.",
                headers={"Retry-After": str(retry_after)},
            )

        if account_field:
            payload = {}
            try:
                payload = await request.json()
            except Exception:
                payload = {}
            identity = str((payload or {}).get(account_field) or "").strip().lower()
            if identity:
                allowed, _remaining, retry_after = _limiter(
                    f"{bucket}-account", settings.login_account_rate_limit, window_seconds
                ).hit(identity)
                if not allowed:
                    raise HTTPException(
                        status_code=429,
                        detail="Too many attempts for this account. Please wait a moment and try again.",
                        headers={"Retry-After": str(retry_after)},
                    )

    return dependency


# Reusable dependencies.
login_rate_limit = rate_limit(
    "login", limit=settings.login_rate_limit_per_minute, account_field="email"
)
register_rate_limit = rate_limit("register", limit=settings.register_rate_limit_per_minute)
refresh_rate_limit = rate_limit("refresh", limit=settings.refresh_rate_limit_per_minute)
