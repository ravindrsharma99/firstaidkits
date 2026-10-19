"""Tests for corporate bulk-quote endpoint and related-products endpoint."""

import uuid
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.security import create_access_token
from app.models.catalog import Category, Product
from app.models.user import User

VALID_QUOTE = {
    "company": "Acme Pvt Ltd",
    "contact_name": "Ravi Kumar",
    "email": "ravi@acme.in",
    "phone": "9876543210",
    "quantity": 25,
    "requirements": "Need 25 office first-aid kits with wall-mount cabinets for our floors.",
}


async def _register_and_login(client: AsyncClient, password="Test@12345"):
    email = f"u{uuid.uuid4().hex[:8]}@test.in"
    await client.post("/api/v1/auth/register", json={"email": email, "password": password, "full_name": "T User"})
    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, body["user_id"]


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


def _make_product(category_id: str | None, rating_count: int = 0, **overrides) -> Product:
    suffix = uuid.uuid4().hex[:8]
    data = {
        "id": str(uuid.uuid4()),
        "category_id": category_id,
        "name": f"Kit {suffix}",
        "slug": f"kit-{suffix}",
        "sku": f"SKU-{suffix}",
        "price": Decimal("250.00"),
        "mrp": Decimal("300.00"),
        "rating_count": rating_count,
    }
    data.update(overrides)
    return Product(**data)


class TestCorporateQuote:
    async def test_valid_quote_created_anonymous(self, client: AsyncClient):
        resp = await client.post("/api/v1/corporate/quote", json=VALID_QUOTE)
        assert resp.status_code == 201, resp.text
        body = resp.json()
        assert body["id"]
        assert body["status"] == "pending"
        assert body["message"]

    async def test_valid_quote_accepts_gstin_budget_and_plus91(self, client: AsyncClient):
        payload = {**VALID_QUOTE, "phone": "+919876543210", "gstin": "27AAPFU0939F1ZV", "estimated_budget": "50000.00"}
        resp = await client.post("/api/v1/corporate/quote", json=payload)
        assert resp.status_code == 201, resp.text

    async def test_authenticated_quote_stores_user_id(self, client: AsyncClient, session):
        headers, user_id = await _register_and_login(client)
        resp = await client.post("/api/v1/corporate/quote", json=VALID_QUOTE, headers=headers)
        assert resp.status_code == 201, resp.text
        from app.models.marketing import BulkQuoteRequest

        row = (
            await session.execute(select(BulkQuoteRequest).where(BulkQuoteRequest.id == resp.json()["id"]))
        ).scalar_one()
        assert row.user_id == user_id
        assert row.company_name == VALID_QUOTE["company"]
        await session.commit()  # close the fixture session's transaction cleanly

    @pytest.mark.parametrize(
        "field,value",
        [
            ("phone", "12345"),
            ("phone", "1234567890"),
            ("phone", "+91abc"),
            ("gstin", "INVALIDGSTIN123"),
            ("gstin", "27AAPFU0939F1Z"),
            ("email", "not-an-email"),
            ("company", "A"),
            ("contact_name", "X"),
            ("quantity", 0),
            ("requirements", "too short"),
        ],
    )
    async def test_invalid_payloads_rejected(self, client: AsyncClient, field, value):
        resp = await client.post("/api/v1/corporate/quote", json={**VALID_QUOTE, field: value})
        assert resp.status_code == 422, resp.text
        detail = resp.json()["detail"]
        assert isinstance(detail, list) and detail, "expected field-level validation errors"


class TestAdminCorporateQuotes:
    async def test_anonymous_gets_401(self, client: AsyncClient):
        resp = await client.get("/api/v1/admin/corporate/quotes")
        assert resp.status_code == 401

    async def test_non_admin_gets_403(self, client: AsyncClient):
        headers, _ = await _register_and_login(client)
        resp = await client.get("/api/v1/admin/corporate/quotes", headers=headers)
        assert resp.status_code == 403

    async def test_admin_can_list_quotes(self, client: AsyncClient, session):
        await client.post("/api/v1/corporate/quote", json=VALID_QUOTE)
        headers = await _admin_headers(session)
        resp = await client.get("/api/v1/admin/corporate/quotes", headers=headers)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["total"] >= 1
        assert any(item["company_name"] == VALID_QUOTE["company"] for item in body["items"])


class TestRelatedProducts:
    async def test_same_category_excluding_self(self, client: AsyncClient, session):
        cat = Category(id=str(uuid.uuid4()), name="Office", slug=f"office-{uuid.uuid4().hex[:6]}")
        other = Category(id=str(uuid.uuid4()), name="Travel", slug=f"travel-{uuid.uuid4().hex[:6]}")
        session.add_all([cat, other])
        await session.flush()
        base = _make_product(cat.id, rating_count=1, slug=f"base-{uuid.uuid4().hex[:6]}")
        siblings = [_make_product(cat.id, rating_count=10 + i) for i in range(4)]
        stranger = _make_product(other.id, rating_count=999)
        session.add_all([base, *siblings, stranger])
        await session.commit()

        resp = await client.get(f"/api/v1/products/{base.slug}/related")
        assert resp.status_code == 200, resp.text
        items = resp.json()
        assert isinstance(items, list)
        ids = {p["id"] for p in items}
        assert base.id not in ids
        assert stranger.id not in ids  # enough same-category items, no padding
        assert len(items) == 4
        assert all(p["category_id"] == cat.id for p in items)

    async def test_pads_with_other_categories(self, client: AsyncClient, session):
        cat = Category(id=str(uuid.uuid4()), name="Solo", slug=f"solo-{uuid.uuid4().hex[:6]}")
        other = Category(id=str(uuid.uuid4()), name="Extra", slug=f"extra-{uuid.uuid4().hex[:6]}")
        session.add_all([cat, other])
        await session.flush()
        base = _make_product(cat.id, slug=f"solo-base-{uuid.uuid4().hex[:6]}")
        stranger = _make_product(other.id, rating_count=500)
        session.add_all([base, stranger])
        await session.commit()

        resp = await client.get(f"/api/v1/products/{base.slug}/related")
        assert resp.status_code == 200, resp.text
        ids = {p["id"] for p in resp.json()}
        assert base.id not in ids
        assert stranger.id in ids

    async def test_unknown_slug_returns_404(self, client: AsyncClient):
        resp = await client.get("/api/v1/products/does-not-exist-xyz/related")
        assert resp.status_code == 404
