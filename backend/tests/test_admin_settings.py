"""Tests for admin-managed platform settings, feature flags and couriers.

Covers:
  * public site config endpoint
  * feature-flag list / toggle / validation
  * feature gates actually enforced (reviews, corporate quotes, COD, guest
    checkout, maintenance mode)
  * payment gateway configuration (mock-mode override)
  * courier provider switches affecting quotes
  * delivery-zone CRUD
  * admin notification audit listing
"""

import uuid
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy import delete, select

from app.core.exceptions import BadRequest
from app.core.security import create_access_token
from app.models.marketing import AdminSetting
from app.models.user import User
from app.modules.settings.registry import COURIERS
from app.modules.settings.service import COURIER_ENABLED_PREFIX


async def _admin_headers(session):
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


async def _user_headers(client: AsyncClient):
    email = f"u{uuid.uuid4().hex[:8]}@test.in"
    await client.post("/api/v1/auth/register", json={"email": email, "password": "Test@12345", "full_name": "T User"})
    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": "Test@12345"})
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


async def _set(session, key: str, value: str) -> None:
    row = await session.get(AdminSetting, key)
    if row is None:
        session.add(AdminSetting(key=key, value=value))
    else:
        row.value = value
    await session.commit()


async def _unset(session, key: str) -> None:
    await session.execute(delete(AdminSetting).where(AdminSetting.key == key))
    await session.commit()


class TestPublicSiteConfig:
    async def test_defaults(self, client: AsyncClient, session):
        resp = await client.get("/api/v1/site/config")
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert "features" in body
        assert body["features"]["reviews_enabled"] is True
        assert body["maintenance_mode"] is False
        assert body["shipping"]["free_shipping_enabled"] is True
        assert str(body["shipping"]["free_shipping_threshold"]) in {"400", "400.00", "400.0"}
        assert body["payments"]["active_gateway"] == "razorpay"


class TestFeatureFlags:
    async def test_requires_admin(self, client: AsyncClient):
        resp = await client.get("/api/v1/admin/feature-flags")
        assert resp.status_code == 401

    async def test_list_all_flags(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        resp = await client.get("/api/v1/admin/feature-flags", headers=headers)
        assert resp.status_code == 200, resp.text
        rows = resp.json()
        keys = {r["key"] for r in rows}
        assert {"cod_enabled", "reviews_enabled", "guest_checkout", "maintenance_mode"} <= keys
        assert all(isinstance(r["enabled"], bool) for r in rows)

    async def test_unknown_flag_404(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        resp = await client.put("/api/v1/admin/feature-flags/nope", json={"enabled": True}, headers=headers)
        assert resp.status_code == 404

    async def test_non_boolean_422(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        resp = await client.put("/api/v1/admin/feature-flags/reviews_enabled", json={"enabled": "yes"}, headers=headers)
        assert resp.status_code == 422

    async def test_toggle_reflected_publicly_and_reviews_gated(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        user_headers = await _user_headers(client)
        try:
            resp = await client.put("/api/v1/admin/feature-flags/reviews_enabled", json={"enabled": False}, headers=headers)
            assert resp.status_code == 200, resp.text

            public = (await client.get("/api/v1/site/config")).json()
            assert public["features"]["reviews_enabled"] is False

            review = await client.post(
                f"/api/v1/reviews/product/{uuid.uuid4()}",
                json={"rating": 5, "comment": "Great"},
                headers=user_headers,
            )
            assert review.status_code == 403, review.text
        finally:
            await _unset(session, "feature.reviews_enabled")
            await client.put("/api/v1/admin/feature-flags/reviews_enabled", json={"enabled": True}, headers=headers)

    async def test_corporate_quotes_gated(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        payload = {
            "company": "Acme Pvt Ltd",
            "contact_name": "Ravi Kumar",
            "email": "ravi@acme.in",
            "phone": "9876543210",
            "quantity": 25,
            "requirements": "Need 25 office first-aid kits for our floors.",
        }
        try:
            resp = await client.put("/api/v1/admin/feature-flags/corporate_quotes_enabled", json={"enabled": False}, headers=headers)
            assert resp.status_code == 200
            blocked = await client.post("/api/v1/corporate/quote", json=payload)
            assert blocked.status_code == 403, blocked.text
        finally:
            await client.put("/api/v1/admin/feature-flags/corporate_quotes_enabled", json={"enabled": True}, headers=headers)
            restored = await client.post("/api/v1/corporate/quote", json=payload)
            assert restored.status_code == 201, restored.text


class TestCheckoutGates:
    """The gates run before any address/cart work, so they can be checked directly."""

    async def _create(self, session, **overrides):
        from app.modules.checkout.service import CheckoutService

        kwargs = dict(
            user_id=None,
            guest_email="guest@test.in",
            cart_items=[],
            coupon_code=None,
            address_id=None,
            address_in=None,
            delivery_method="standard",
            payment_method="razorpay",
            quote_id=None,
        )
        kwargs.update(overrides)
        return await CheckoutService(session).create_order(**kwargs)

    async def test_maintenance_mode_blocks_checkout(self, session):
        await _set(session, "feature.maintenance_mode", "true")
        try:
            with pytest.raises(BadRequest, match="maintenance"):
                await self._create(session)
        finally:
            await _unset(session, "feature.maintenance_mode")

    async def test_guest_checkout_can_be_disabled(self, session):
        await _set(session, "feature.guest_checkout", "false")
        try:
            with pytest.raises(BadRequest, match="sign in"):
                await self._create(session)
        finally:
            await _unset(session, "feature.guest_checkout")

    async def test_cod_can_be_disabled(self, session):
        await _set(session, "feature.cod_enabled", "false")
        try:
            with pytest.raises(BadRequest, match="Cash on Delivery"):
                await self._create(session, payment_method="cod")
        finally:
            await _unset(session, "feature.cod_enabled")


class TestPaymentsConfig:
    async def test_get_and_update(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        resp = await client.get("/api/v1/admin/payments/config", headers=headers)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["active_gateway"] == "razorpay"
        assert any(g["code"] == "razorpay" for g in body["gateways"])
        original_mock = body["mock_mode"]
        try:
            updated = await client.put(
                "/api/v1/admin/payments/config",
                json={"mock_mode": not original_mock, "active_gateway": "razorpay", "gateways": {"razorpay": True}},
                headers=headers,
            )
            assert updated.status_code == 200, updated.text
            assert updated.json()["mock_mode"] is (not original_mock)

            public = (await client.get("/api/v1/site/config")).json()
            assert public["payments"]["mock_mode"] is (not original_mock)
        finally:
            await client.put("/api/v1/admin/payments/config", json={"mock_mode": original_mock}, headers=headers)

    async def test_invalid_gateway_422(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        resp = await client.put("/api/v1/admin/payments/config", json={"active_gateway": "stripe"}, headers=headers)
        assert resp.status_code == 422

    async def test_empty_payload_422(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        resp = await client.put("/api/v1/admin/payments/config", json={}, headers=headers)
        assert resp.status_code == 422


class TestCourierProviders:
    async def test_list_providers(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        resp = await client.get("/api/v1/admin/couriers", headers=headers)
        assert resp.status_code == 200, resp.text
        rows = resp.json()
        assert {r["code"] for r in rows} == {c["code"] for c in COURIERS}
        assert all(r["enabled"] is True for r in rows)

    async def test_unknown_provider_404(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        resp = await client.put("/api/v1/admin/couriers/fedex", json={"enabled": True}, headers=headers)
        assert resp.status_code == 404

    async def test_disabling_all_providers_makes_quotes_unserviceable(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        payload = {
            "pincode": "110001",
            "delivery_method": "standard",
            "lines": [
                {
                    "product_id": str(uuid.uuid4()),
                    "quantity": 1,
                    "unit_price": "299.00",
                    "weight_grams": 400,
                    "requires_prescription": False,
                }
            ],
        }
        try:
            for c in COURIERS:
                resp = await client.put(f"/api/v1/admin/couriers/{c['code']}", json={"enabled": False}, headers=headers)
                assert resp.status_code == 200, resp.text

            quotes = await client.post("/api/v1/shipping/quotes", json=payload)
            assert quotes.status_code == 200, quotes.text
            body = quotes.json()
            assert body["serviceable"] is False
        finally:
            await session.execute(delete(AdminSetting).where(AdminSetting.key.like(f"{COURIER_ENABLED_PREFIX}%")))
            await session.commit()

            quotes = await client.post("/api/v1/shipping/quotes", json=payload)
            assert quotes.status_code == 200, quotes.text
            assert quotes.json()["serviceable"] is True


class TestDeliveryZones:
    async def test_crud_flow(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        created = await client.post(
            "/api/v1/admin/delivery/zones",
            json={
                "name": "Test Metro Zone",
                "pincode_prefix": "989",
                "delivery_method": "express",
                "base_charge": "59.00",
                "cod_allowed": False,
                "eta_days_min": 1,
                "eta_days_max": 2,
            },
            headers=headers,
        )
        assert created.status_code == 201, created.text
        zone = created.json()
        zone_id = zone["id"]
        assert zone["base_charge"] in {"59.00", "59.0", Decimal("59.00")}

        listed = await client.get("/api/v1/admin/delivery/zones", headers=headers)
        assert listed.status_code == 200
        assert any(z["id"] == zone_id for z in listed.json())

        updated = await client.put(
            f"/api/v1/admin/delivery/zones/{zone_id}", json={"name": "Renamed Zone", "base_charge": "75.50"}, headers=headers
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["name"] == "Renamed Zone"

        removed = await client.delete(f"/api/v1/admin/delivery/zones/{zone_id}", headers=headers)
        assert removed.status_code == 204

        listed = await client.get("/api/v1/admin/delivery/zones", headers=headers)
        assert not any(z["id"] == zone_id for z in listed.json())

    async def test_validation(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        bad_prefix = await client.post(
            "/api/v1/admin/delivery/zones",
            json={"name": "Bad", "pincode_prefix": "0", "delivery_method": "standard"},
            headers=headers,
        )
        assert bad_prefix.status_code == 422

        bad_method = await client.post(
            "/api/v1/admin/delivery/zones",
            json={"name": "Bad", "pincode_prefix": "988", "delivery_method": "teleport"},
            headers=headers,
        )
        assert bad_method.status_code == 422

        missing = await client.put(f"/api/v1/admin/delivery/zones/{uuid.uuid4()}", json={"name": "x"}, headers=headers)
        assert missing.status_code == 404

    async def test_requires_admin(self, client: AsyncClient):
        assert (await client.get("/api/v1/admin/delivery/zones")).status_code == 401


class TestNotificationAdmin:
    async def test_requires_admin(self, client: AsyncClient):
        assert (await client.get("/api/v1/admin/notifications")).status_code == 401

    async def test_list_shape(self, client: AsyncClient, session):
        headers = await _admin_headers(session)
        resp = await client.get("/api/v1/admin/notifications", headers=headers)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert set(body) == {"items", "total", "page", "page_size"}
        assert isinstance(body["items"], list)
