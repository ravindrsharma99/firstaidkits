"""End-to-end API integration tests: auth, catalogue, cart, checkout, free-shipping."""

import pytest
from httpx import AsyncClient

from app.core.database import Base


async def _register_and_login(client: AsyncClient, email="it@test.in", password="Test@12345"):
    await client.post("/api/v1/auth/register", json={"email": email, "password": password, "full_name": "IT User"})
    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


async def _seed_product(session):
    """Create one product with inventory so checkout has something to sell."""
    from decimal import Decimal
    from uuid import uuid4

    from sqlalchemy import select

    from app.models.catalog import Product
    from app.models.inventory import Inventory, Warehouse

    wh = (await session.execute(select(Warehouse).where(Warehouse.code == "TST"))).scalar_one_or_none()
    if not wh:
        wh = Warehouse(id=str(uuid4()), name="Test Hub", code="TST", address_line="x", city="Y", state="Z", pincode="122015")
        session.add(wh)
        await session.flush()
    p = Product(id=str(uuid4()), name="Test Kit", slug=f"test-kit-{uuid4().hex[:6]}", sku=f"SKU-{uuid4().hex[:8]}", price=Decimal("250.00"), mrp=Decimal("300.00"), weight_grams=500)
    session.add(p)
    await session.flush()
    session.add(Inventory(id=str(uuid4()), product_id=p.id, warehouse_id=wh.id, quantity_on_hand=50, quantity_reserved=0, reorder_level=5))
    await session.commit()
    return p


class TestAuth:
    async def test_register_login_me(self, client: AsyncClient):
        headers = await _register_and_login(client, "me@test.in")
        me = await client.get("/api/v1/auth/me", headers=headers)
        assert me.status_code == 200
        assert me.json()["email"] == "me@test.in"

    async def test_wrong_password_rejected(self, client: AsyncClient):
        await client.post("/api/v1/auth/register", json={"email": "wp@test.in", "password": "Test@12345", "full_name": "X"})
        resp = await client.post("/api/v1/auth/login", json={"email": "wp@test.in", "password": "wrongpass"})
        assert resp.status_code == 401


class TestCatalogue:
    async def test_list_products(self, client: AsyncClient):
        resp = await client.get("/api/v1/products")
        assert resp.status_code == 200
        assert "items" in resp.json()

    async def test_categories(self, client: AsyncClient):
        resp = await client.get("/api/v1/categories")
        assert resp.status_code == 200
        assert isinstance(resp.json(), list)


class TestCartCheckoutFlow:
    async def test_full_checkout_free_above_400(self, client: AsyncClient, session):
        headers = await _register_and_login(client, "flow@test.in")
        product = await _seed_product(session)  # ₹250 each
        guest = {"X-Guest-Token": "flow-token"}

        # Add 2 => ₹500 subtotal, should qualify for free delivery.
        r = await client.post("/api/v1/cart/items", json={"product_id": product.id, "quantity": 2}, headers={**headers, **guest})
        assert r.status_code == 200, r.text
        assert r.json()["free_shipping_eligible"] is True
        assert r.json()["amount_to_free_shipping"] is None

        # Checkout with store pickup => zero shipping.
        r = await client.post(
            "/api/v1/checkout/order",
            json={"address": {"full_name": "A", "phone": "9999999999", "line1": "St 1", "city": "Gurugram", "state": "Haryana", "pincode": "122015"}, "delivery_method": "store_pickup", "payment_method": "cod", "guest_email": "flow@test.in"},
            headers={**headers, **guest},
        )
        assert r.status_code == 201, r.text
        order = r.json()
        assert order["shipping_charge"] == "0.00"
        assert order["total"] == "500.00"  # subtotal 500 + 0 shipping + 0 cod for pickup... cod fee applies only to courier COD
        assert order["subtotal"] == "500.00"

    async def test_below_400_charges_shipping(self, client: AsyncClient, session):
        headers = await _register_and_login(client, "below@test.in")
        product = await _seed_product(session)  # ₹250 each -> qty 1 = ₹250 (below 400)
        guest = {"X-Guest-Token": "below-token"}
        await client.post("/api/v1/cart/items", json={"product_id": product.id, "quantity": 1}, headers={**headers, **guest})
        r = await client.post(
            "/api/v1/checkout/order",
            json={"address": {"full_name": "A", "phone": "9999999999", "line1": "St 1", "city": "Gurugram", "state": "Haryana", "pincode": "122015"}, "delivery_method": "standard", "payment_method": "upi", "guest_email": "below@test.in"},
            headers={**headers, **guest},
        )
        assert r.status_code == 201, r.text
        order = r.json()
        # Below threshold => charged the courier cost, total = 250 + shipping.
        assert order["shipping_charge"] != "0.00"
        assert float(order["total"]) == 250.00 + float(order["shipping_charge"])

    async def test_empty_cart_rejected(self, client: AsyncClient):
        headers = await _register_and_login(client, "empty@test.in")
        r = await client.post("/api/v1/checkout/order", json={"address": {"full_name": "A", "phone": "9999999999", "line1": "St 1", "city": "C", "state": "S", "pincode": "122015"}, "delivery_method": "standard", "payment_method": "upi", "guest_email": "e@e.in"}, headers=headers)
        assert r.status_code == 400

    async def test_order_and_payment_emit_notifications(self, client: AsyncClient, session):
        """Order placement + mock payment capture must write notification rows.

        Regression test: confirm_payment() appends to order.status_history, which
        used to lazy-load inside async code and 500 (MissingGreenlet).
        """
        headers = await _register_and_login(client, "notif@test.in")
        product = await _seed_product(session)
        guest = {"X-Guest-Token": "notif-token"}
        await client.post("/api/v1/cart/items", json={"product_id": product.id, "quantity": 1}, headers={**headers, **guest})
        placed = await client.post(
            "/api/v1/checkout/order",
            json={
                "address": {"full_name": "A", "phone": "9999999999", "line1": "St 1", "city": "Gurugram", "state": "Haryana", "pincode": "122015"},
                "delivery_method": "standard",
                "payment_method": "upi",
                "guest_email": "notif@test.in",
            },
            headers={**headers, **guest},
        )
        assert placed.status_code == 201, placed.text
        order_id = placed.json()["id"]

        created = await client.post(f"/api/v1/payments/create-order?order_id={order_id}", headers=headers)
        assert created.status_code == 200, created.text
        done = await client.post(f"/api/v1/payments/mock/complete?order_id={order_id}", headers=headers)
        assert done.status_code == 200, done.text
        assert done.json()["status"] == "captured"

        # Verify through the admin audit API (avoids touching the shared test
        # session's transaction after the app has committed).
        from uuid import uuid4

        from app.core.security import create_access_token
        from app.models.user import User

        admin = User(
            id=str(uuid4()),
            email=f"notifadmin{uuid4().hex[:6]}@test.in",
            full_name="Notif Admin",
            role="admin",
            is_active=True,
        )
        session.add(admin)
        await session.commit()
        listing = await client.get(
            "/api/v1/admin/notifications?page_size=100",
            headers={"Authorization": f"Bearer {create_access_token(admin.id, 'admin')}"},
        )
        assert listing.status_code == 200, listing.text
        items = [i for i in listing.json()["items"] if i["user_id"]]
        templates = {i["template"] for i in items}
        assert "order_confirmed" in templates, templates
        assert "payment_captured" in templates, templates
        sent = [i for i in items if i["status"] == "sent"]
        assert sent and all(i["provider"].startswith("mock_") for i in sent), [i["provider"] for i in items]


class TestAdminAuth:
    async def test_customer_cannot_access_admin(self, client: AsyncClient):
        headers = await _register_and_login(client, "cust@test.in")
        r = await client.get("/api/v1/admin/dashboard", headers=headers)
        assert r.status_code == 403
