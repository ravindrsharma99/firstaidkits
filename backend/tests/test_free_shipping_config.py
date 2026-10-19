"""Tests for the admin-configurable free-delivery rule (enable/disable + threshold)
and the product contents manifest."""

import uuid
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.security import create_access_token
from app.models.catalog import Product
from app.models.marketing import AdminSetting
from app.models.user import User
from app.modules.shipping.config import (
    ENABLED_KEY,
    THRESHOLD_KEY,
    apply_free_shipping_config,
    load_free_shipping_config,
    parse_enabled,
    parse_threshold,
)
from app.modules.shipping.pricing import CartLine, QuoteCandidate, ShippingPricingService

THRESHOLD = Decimal("400.00")


def _line(price: str, qty: int = 1) -> CartLine:
    return CartLine(product_id="p", quantity=qty, unit_price=Decimal(price), weight_grams=500)


def _quote(rate: str = "60.00") -> QuoteCandidate:
    return QuoteCandidate(provider_code="mock", courier_name="Mock Courier", provider_rate=Decimal(rate), eta_days=3, quote_ref="q1")


async def _admin_headers(session) -> dict:
    admin = User(
        id=str(uuid.uuid4()),
        email=f"admin{uuid.uuid4().hex[:8]}@test.in",
        full_name="Admin User",
        role="admin",
        is_active=True,
    )
    session.add(admin)
    await session.commit()
    return {"Authorization": f"Bearer {create_access_token(admin.id, 'admin')}"}


async def _set_setting(session, key: str, value: str) -> None:
    """Upsert an AdminSetting row (never a duplicate-PK add)."""
    setting = await session.get(AdminSetting, key)
    if setting is None:
        session.add(AdminSetting(key=key, value=value))
    else:
        setting.value = value


async def _restore_defaults(session) -> None:
    """Put the shared AdminSetting keys back so other tests see stock defaults."""
    await _set_setting(session, THRESHOLD_KEY, "400.00")
    await _set_setting(session, ENABLED_KEY, "true")
    await session.commit()


class TestPricingFlag:
    """The enabled flag is honoured by the pricing domain itself."""

    def test_enabled_by_default(self):
        svc = ShippingPricingService()
        assert svc.enabled is True
        assert svc.threshold == THRESHOLD

    def test_strict_rule_unchanged_when_enabled(self):
        svc = ShippingPricingService()
        assert svc.is_free_shipping_eligible(Decimal("400")) is False
        assert svc.is_free_shipping_eligible(Decimal("400.01")) is True
        assert svc.amount_to_free_shipping(Decimal("400")) == Decimal("0.01")
        assert svc.amount_to_free_shipping(Decimal("400.01")) is None

    def test_disabled_blocks_eligibility_and_nudges(self):
        svc = ShippingPricingService(enabled=False)
        assert svc.is_free_shipping_eligible(Decimal("10000")) is False
        assert svc.amount_to_free_shipping(Decimal("400.01")) is None
        assert svc.amount_to_free_shipping(Decimal("0")) is None

    def test_disabled_charges_courier_even_above_threshold(self):
        svc = ShippingPricingService(enabled=False)
        result = svc.price(
            lines=[_line("500.00")],
            delivery_method="standard",
            destination_pincode="110001",
            quotes=[_quote("60.00")],
        )
        assert result.free_shipping_applied is False
        assert result.free_shipping_eligible is False
        assert result.customer_shipping_charge == Decimal("60.00")
        assert result.breakdown["free_shipping_enabled"] is False

    def test_enabled_applies_free_delivery_above_threshold(self):
        svc = ShippingPricingService(enabled=True)
        result = svc.price(
            lines=[_line("500.00")],
            delivery_method="standard",
            destination_pincode="110001",
            quotes=[_quote("60.00")],
        )
        assert result.free_shipping_applied is True
        assert result.customer_shipping_charge == Decimal("0.00")
        assert result.breakdown["free_shipping_enabled"] is True

    def test_custom_threshold_respected(self):
        svc = ShippingPricingService(threshold=Decimal("500"))
        assert svc.is_free_shipping_eligible(Decimal("500.01")) is True
        assert svc.is_free_shipping_eligible(Decimal("500")) is False


class TestConfigParsing:
    def test_parse_enabled_truthy_and_falsy(self):
        for raw in ("true", "1", "yes", "on", "enabled", " TRUE "):
            assert parse_enabled(raw) is True, raw
        for raw in ("false", "0", "no", "off", "disabled"):
            assert parse_enabled(raw) is False, raw
        assert parse_enabled(None, default=True) is True
        assert parse_enabled("garbage", default=False) is False

    def test_parse_threshold_valid_and_junk(self):
        assert parse_threshold("400.00") == Decimal("400.00")
        assert parse_threshold("500") == Decimal("500.00")
        assert parse_threshold("-5") == Decimal("0.00")
        assert parse_threshold("not-a-number") == Decimal("400.00")  # env default
        assert parse_threshold(None) == Decimal("400.00")


class TestConfigLoader:
    @pytest.mark.asyncio
    async def test_load_defaults_when_settings_absent(self, session):
        for key in (ENABLED_KEY, THRESHOLD_KEY):
            setting = await session.get(AdminSetting, key)
            if setting:
                await session.delete(setting)
        await session.commit()
        cfg = await load_free_shipping_config(session)
        assert cfg.enabled is True
        assert cfg.threshold == Decimal("400.00")
        # Close the read transaction so the fixture session is returned cleanly
        # (leaving it open trips the cross-loop teardown error).
        await session.rollback()

    @pytest.mark.asyncio
    async def test_apply_reads_db_settings(self, session):
        try:
            await _set_setting(session, ENABLED_KEY, "false")
            await _set_setting(session, THRESHOLD_KEY, "750.50")
            await session.commit()

            svc = ShippingPricingService()
            await apply_free_shipping_config(session, svc)
            assert svc.enabled is False
            assert svc.threshold == Decimal("750.50")
            assert svc.is_free_shipping_eligible(Decimal("100000")) is False
        finally:
            await _restore_defaults(session)


class TestShippingPolicyEndpoint:
    @pytest.mark.asyncio
    async def test_policy_is_public_and_shape(self, client: AsyncClient):
        resp = await client.get("/api/v1/shipping/policy")
        assert resp.status_code == 200
        body = resp.json()
        assert body["free_shipping_enabled"] is True
        assert body["free_shipping_threshold"] == "400.00"
        assert body["comparison_operator"] == "gt"

    @pytest.mark.asyncio
    async def test_policy_reflects_disabled_flag(self, client: AsyncClient, session):
        try:
            await _set_setting(session, ENABLED_KEY, "false")
            await session.commit()
            body = (await client.get("/api/v1/shipping/policy")).json()
            assert body["free_shipping_enabled"] is False
        finally:
            await _restore_defaults(session)


class TestAdminShippingConfig:
    @pytest.mark.asyncio
    async def test_toggle_and_threshold_roundtrip(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        try:
            # Disable free delivery entirely.
            resp = await client.put("/api/v1/admin/shipping/config", json={"free_shipping_enabled": False}, headers=headers)
            assert resp.status_code == 200, resp.text
            assert resp.json()["free_shipping_enabled"] is False

            # Public policy reflects it immediately.
            assert (await client.get("/api/v1/shipping/policy")).json()["free_shipping_enabled"] is False

            # Partial threshold update must NOT flip the flag back on.
            resp = await client.put("/api/v1/admin/shipping/config", json={"free_shipping_threshold": "500.00"}, headers=headers)
            assert resp.status_code == 200
            body = resp.json()
            assert body["free_shipping_threshold"] == "500.00"
            assert body["free_shipping_enabled"] is False

            # Admin GET agrees with what the pricing engine sees.
            got = (await client.get("/api/v1/admin/shipping/config", headers=headers)).json()
            assert got["free_shipping_enabled"] is False
            assert got["free_shipping_threshold"] == "500.00"

            # Restore.
            resp = await client.put(
                "/api/v1/admin/shipping/config",
                json={"free_shipping_enabled": True, "free_shipping_threshold": "400.00"},
                headers=headers,
            )
            assert resp.status_code == 200
            policy = (await client.get("/api/v1/shipping/policy")).json()
            assert policy["free_shipping_enabled"] is True
            assert policy["free_shipping_threshold"] == "400.00"
        finally:
            await _restore_defaults(session)

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "payload",
        [
            {},  # empty
            {"free_shipping_threshold": "-10"},  # negative
            {"free_shipping_threshold": "abc"},  # not a number
            {"free_shipping_enabled": "yes"},  # must be a real boolean
            {"unknown_key": 1},  # nothing valid
        ],
    )
    async def test_invalid_payloads_rejected(self, client: AsyncClient, session, payload):
        headers = await _admin_headers(session)
        resp = await client.put("/api/v1/admin/shipping/config", json=payload, headers=headers)
        assert resp.status_code == 422, resp.text

    @pytest.mark.asyncio
    async def test_requires_admin(self, client: AsyncClient):
        resp = await client.get("/api/v1/admin/shipping/config")
        assert resp.status_code == 401


class TestProductContents:
    @pytest.mark.asyncio
    async def test_detail_returns_contents_manifest(self, client: AsyncClient, session):
        slug = f"kit-{uuid.uuid4().hex[:8]}"
        manifest = [
            {"qty": 15, "name": "Adhesive bandages"},
            {"qty": 1, "name": "Storage box"},
        ]
        product = Product(
            id=str(uuid.uuid4()),
            name=f"Test Kit {slug}",
            slug=slug,
            sku=f"SKU-{slug.upper()}",
            price=Decimal("449.00"),
            mrp=Decimal("699.00"),
            contents=manifest,
        )
        session.add(product)
        await session.commit()

        resp = await client.get(f"/api/v1/products/{slug}")
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["contents"] == manifest
        assert sum(i["qty"] for i in body["contents"]) == 16

    @pytest.mark.asyncio
    async def test_detail_without_contents_returns_null(self, client: AsyncClient, session):
        slug = f"plain-{uuid.uuid4().hex[:8]}"
        product = Product(
            id=str(uuid.uuid4()),
            name=f"Plain Item {slug}",
            slug=slug,
            sku=f"SKU-{slug.upper()}",
            price=Decimal("99.00"),
            mrp=Decimal("149.00"),
            contents=None,
        )
        session.add(product)
        await session.commit()

        resp = await client.get(f"/api/v1/products/{slug}")
        assert resp.status_code == 200
        assert resp.json()["contents"] is None
