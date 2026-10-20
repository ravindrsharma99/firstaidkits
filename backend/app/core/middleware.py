"""Cross-cutting HTTP middleware and production startup guards."""

from __future__ import annotations

import logging
import time
import uuid
from collections.abc import Iterable

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request

from app.core.config import settings

access_logger = logging.getLogger("firstaidpro.access")
logger = logging.getLogger("firstaidpro")

# Paths that should never be cached by proxies (prices, stock, auth state).
NO_STORE_PREFIXES = ("/api/",)

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    # No camera/mic/geolocation use anywhere in the product.
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
}


class RequestContextMiddleware(BaseHTTPMiddleware):
    """Attach a request id, emit one access-log line and set security headers.

    The id is echoed in ``X-Request-ID`` so a customer support ticket (or an
    error report) can be traced to the exact server log line.
    """

    async def dispatch(self, request: Request, call_next):
        request_id = request.headers.get("x-request-id") or uuid.uuid4().hex
        request.state.request_id = request_id
        started = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            elapsed_ms = (time.perf_counter() - started) * 1000
            access_logger.exception(
                "%s %s -> 500 %.1fms rid=%s", request.method, request.url.path, elapsed_ms, request_id
            )
            raise

        elapsed_ms = (time.perf_counter() - started) * 1000
        response.headers["X-Request-ID"] = request_id
        for key, value in SECURITY_HEADERS.items():
            response.headers.setdefault(key, value)
        if settings.is_production and request.url.scheme == "https":
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
            )
        if request.url.path.startswith(NO_STORE_PREFIXES):
            response.headers.setdefault("Cache-Control", "no-store")

        access_logger.info(
            "%s %s -> %s %.1fms rid=%s",
            request.method,
            request.url.path,
            response.status_code,
            elapsed_ms,
            request_id,
        )
        return response


def validate_production_settings() -> list[str]:
    """Fail fast on unsafe production configuration.

    Returns a list of warnings (mock integrations, optional features). Raises
    ``RuntimeError`` when the deployment would be plainly insecure.
    """
    warnings: list[str] = []
    if not settings.is_production:
        return warnings

    problems: list[str] = []
    if settings.secret_key in ("", "change-me-in-production") or len(settings.secret_key) < 32:
        problems.append("SECRET_KEY must be a unique value of at least 32 characters in production.")
    if settings.debug:
        problems.append("DEBUG must be false in production.")
    if any("localhost" in origin or "127.0.0.1" in origin for origin in settings.cors_origins):
        problems.append(
            "CORS_ORIGINS still contains a localhost origin. Set it to the real storefront domain(s)."
        )
    if not settings.use_mock_payments:
        if not settings.razorpay_configured:
            problems.append("Live payments require RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.")
        if not settings.razorpay_webhook_secret:
            problems.append("Live payments require RAZORPAY_WEBHOOK_SECRET (refund settlement depends on it).")
    if problems:
        raise RuntimeError("Unsafe production configuration: " + " ".join(problems))

    if settings.use_mock_payments:
        warnings.append("USE_MOCK_PAYMENTS=true — no real money will be collected.")
    if settings.use_mock_couriers:
        warnings.append("USE_MOCK_COURIERS=true — no real shipments will be booked.")
    if settings.mock_notifications:
        warnings.append("MOCK_NOTIFICATIONS=true — emails/SMS are only logged.")
    if not settings.notifications_enabled:
        warnings.append("NOTIFICATIONS_ENABLED=false — transactional messages are disabled.")
    return warnings


def log_startup_banner(warnings: Iterable[str]) -> None:
    logger.info(
        "FirstAid Pro API starting env=%s mock_payments=%s mock_couriers=%s",
        settings.app_env,
        settings.use_mock_payments,
        settings.use_mock_couriers,
    )
    for warning in warnings:
        logger.warning("CONFIG: %s", warning)
