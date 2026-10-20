"""Production startup guard: unsafe configs must fail fast, mocks must warn."""

from __future__ import annotations

import pytest

from app.core.config import settings
from app.core.middleware import validate_production_settings


@pytest.fixture
def prod(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "debug", False)
    monkeypatch.setattr(settings, "secret_key", "a" * 40)
    monkeypatch.setattr(settings, "cors_origins", ["https://www.firstaidpro.in"])
    monkeypatch.setattr(settings, "use_mock_payments", False)
    monkeypatch.setattr(settings, "use_mock_couriers", False)
    monkeypatch.setattr(settings, "razorpay_key_id", "rzp_live_x")
    monkeypatch.setattr(settings, "razorpay_key_secret", "secret")
    monkeypatch.setattr(settings, "razorpay_webhook_secret", "whsec")
    monkeypatch.setattr(settings, "mock_notifications", False)
    monkeypatch.setattr(settings, "notifications_enabled", True)
    return settings


def test_development_is_never_blocked(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "development")
    assert validate_production_settings() == []


def test_default_secret_rejected_in_production(prod, monkeypatch):
    monkeypatch.setattr(settings, "secret_key", "change-me-in-production")
    with pytest.raises(RuntimeError, match="SECRET_KEY"):
        validate_production_settings()


def test_short_secret_rejected(prod, monkeypatch):
    monkeypatch.setattr(settings, "secret_key", "short")
    with pytest.raises(RuntimeError, match="SECRET_KEY"):
        validate_production_settings()


def test_debug_rejected(prod, monkeypatch):
    monkeypatch.setattr(settings, "debug", True)
    with pytest.raises(RuntimeError, match="DEBUG"):
        validate_production_settings()


def test_localhost_cors_rejected(prod, monkeypatch):
    monkeypatch.setattr(settings, "cors_origins", ["http://localhost:3000"])
    with pytest.raises(RuntimeError, match="CORS_ORIGINS"):
        validate_production_settings()


def test_live_payments_need_keys(prod, monkeypatch):
    monkeypatch.setattr(settings, "razorpay_key_id", "")
    monkeypatch.setattr(settings, "razorpay_key_secret", "")
    with pytest.raises(RuntimeError, match="RAZORPAY_KEY_ID"):
        validate_production_settings()


def test_live_payments_need_webhook_secret(prod, monkeypatch):
    monkeypatch.setattr(settings, "razorpay_webhook_secret", "")
    with pytest.raises(RuntimeError, match="RAZORPAY_WEBHOOK_SECRET"):
        validate_production_settings()


def test_mock_integrations_warn_but_start(prod, monkeypatch):
    monkeypatch.setattr(settings, "use_mock_payments", True)
    monkeypatch.setattr(settings, "use_mock_couriers", True)
    monkeypatch.setattr(settings, "mock_notifications", True)
    monkeypatch.setattr(settings, "notifications_enabled", False)
    warnings = validate_production_settings()
    assert len(warnings) == 4
    assert any("USE_MOCK_PAYMENTS" in w for w in warnings)
    assert any("USE_MOCK_COURIERS" in w for w in warnings)
    assert any("MOCK_NOTIFICATIONS" in w for w in warnings)
    assert any("NOTIFICATIONS_ENABLED" in w for w in warnings)
