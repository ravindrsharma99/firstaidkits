"""Ecom Express integration tests (registry wiring, admin toggles, quoting).

Live credentials are never used in tests: ``USE_MOCK_COURIERS=true`` (set in
conftest) means the registry resolves the clearly-labelled MockEcomExpress.

Note: these tests open short-lived sessions via ``AsyncSessionLocal`` instead of
the shared ``session`` fixture — the session-scoped fixture's teardown closes a
connection on a different event loop and would error in this module.
"""

import uuid
from decimal import Decimal

from httpx import AsyncClient

from app.core.database import AsyncSessionLocal
from app.core.security import create_access_token
from app.integrations.registry import get_active_adapters, get_adapter
from app.models.user import User
from app.modules.shipping.pricing import CartLine
from app.modules.shipping.service import ShippingService


async def _admin_headers() -> dict:
    async with AsyncSessionLocal() as session:
        admin = User(
            id=str(uuid.uuid4()),
            email=f"ecomadmin{uuid.uuid4().hex[:8]}@test.in",
            full_name="Ecom Admin",
            role="admin",
            is_active=True,
        )
        session.add(admin)
        await session.commit()
        return {"Authorization": f"Bearer {create_access_token(admin.id, 'admin')}"}


def _line() -> CartLine:
    return CartLine(product_id=str(uuid.uuid4()), quantity=1, unit_price=Decimal("299.00"), weight_grams=450)


class TestEcomExpressRegistry:
    def test_mock_adapter_resolves(self):
        adapter = get_adapter("ecom_express")
        assert adapter.code == "ecom_express"
        assert adapter.is_mock is True
        assert "Ecom Express" in adapter.display_name

    def test_registered_as_active_provider(self):
        codes = [a.code for a in get_active_adapters()]
        assert "ecom_express" in codes

    async def test_serviceability_reports_ecom(self, client: AsyncClient):
        async with AsyncSessionLocal() as session:
            result = await ShippingService(session).serviceability("560001", weight_grams=450)
        providers = [o["provider"] for o in result["options"]]
        assert "ecom_express" in providers
        assert result["serviceable"] is True


class TestEcomExpressQuoting:
    async def test_quote_uses_ecom_when_only_ecom_enabled(self, client: AsyncClient):
        async with AsyncSessionLocal() as session:
            quote = await ShippingService(session).get_quotes(
                lines=[_line()], pincode="560001", delivery_method="standard", provider_codes=["ecom_express"]
            )
        assert quote is not None
        assert quote.provider_code == "ecom_express"
        assert quote.is_mock is True
        assert quote.customer_charge is not None

    async def test_quote_express_service_level(self, client: AsyncClient):
        async with AsyncSessionLocal() as session:
            quote = await ShippingService(session).get_quotes(
                lines=[_line()], pincode="110001", delivery_method="express", provider_codes=["ecom_express"]
            )
        assert quote is not None
        assert quote.delivery_method == "express"


class TestEcomExpressAdminToggle:
    async def test_admin_can_disable_only_ecom(self, client: AsyncClient):
        headers = await _admin_headers()

        listing = await client.get("/api/v1/admin/couriers", headers=headers)
        assert listing.status_code == 200, listing.text
        rows = {r["code"]: r for r in listing.json()}
        assert "ecom_express" in rows
        assert rows["ecom_express"]["has_live"] is True
        assert rows["ecom_express"]["mock_mode"] is True  # global flag exposed per row

        try:
            resp = await client.put("/api/v1/admin/couriers/ecom_express", json={"enabled": False}, headers=headers)
            assert resp.status_code == 200, resp.text

            async with AsyncSessionLocal() as session:
                result = await ShippingService(session).serviceability("560001", weight_grams=450)
            providers = [o["provider"] for o in result["options"]]
            assert "ecom_express" not in providers
            assert providers, "other providers must still quote"
        finally:
            restored = await client.put("/api/v1/admin/couriers/ecom_express", json={"enabled": True}, headers=headers)
            assert restored.status_code == 200

        async with AsyncSessionLocal() as session:
            result = await ShippingService(session).serviceability("560001", weight_grams=450)
        assert "ecom_express" in [o["provider"] for o in result["options"]]
