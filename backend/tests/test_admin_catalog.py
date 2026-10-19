"""Phase 3 admin CRUD tests: products, categories, coupons, banners, users, reviews.

Uses the API + explicit sessions (see test_ecom_express for why the shared
``session`` fixture is avoided in new modules: its teardown closes a connection on
a different event loop and errors out).
"""

import uuid
from decimal import Decimal

from httpx import AsyncClient
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.core.security import create_access_token
from app.models.catalog import Category, Product
from app.models.inventory import Inventory, Warehouse
from app.models.marketing import CustomerReview
from app.models.user import User


async def _admin_headers() -> dict:
    async with AsyncSessionLocal() as session:
        admin = User(
            id=str(uuid.uuid4()),
            email=f"crudadmin{uuid.uuid4().hex[:8]}@test.in",
            full_name="CRUD Admin",
            role="admin",
            is_active=True,
        )
        session.add(admin)
        await session.commit()
        return {"Authorization": f"Bearer {create_access_token(admin.id, 'admin')}"}


async def _warehouse() -> str:
    async with AsyncSessionLocal() as session:
        wh = (await session.execute(select(Warehouse))).scalars().first()
        if wh:
            return wh.id
        wh = Warehouse(id=str(uuid.uuid4()), name="CRUD Hub", code=f"CRU{uuid.uuid4().hex[:4].upper()}", address_line="x", city="Y", state="Z", pincode="122015")
        session.add(wh)
        await session.commit()
        return wh.id


NEW_PRODUCT = {
    "name": "Site Emergency Kit (12 items)",
    "description": "Wall-mounted worksite kit.",
    "price": "1299.00",
    "mrp": "1599.00",
    "brand": "FirstAid Pro",
    "gst_rate": "12.00",
    "weight_grams": 1800,
    "requires_prescription": False,
    "initial_stock": 25,
    "contents": [
        {"qty": 4, "name": "Crepe bandage 10cm"},
        {"qty": 4, "name": "Sterile gauze pad"},
        {"qty": 2, "name": "Eye wash 100ml"},
        {"qty": 2, "name": "Burn gel sachet"},
    ],
}


class TestAdminProducts:
    async def test_requires_admin(self, client: AsyncClient):
        assert (await client.get("/api/v1/admin/products")).status_code == 401

    async def test_create_list_update_archive(self, client: AsyncClient):
        headers = await _admin_headers()
        wh = await _warehouse()

        created = await client.post("/api/v1/admin/products", json={**NEW_PRODUCT, "warehouse_id": wh}, headers=headers)
        assert created.status_code == 201, created.text
        product = created.json()
        pid = product["id"]
        assert product["slug"] == "site-emergency-kit-12-items" or product["slug"].startswith("site-emergency-kit")
        assert product["sku"]
        assert product["stock"] == 25
        assert len(product["contents"]) == 4
        assert product["inventory"][0]["available"] == 25

        listed = await client.get("/api/v1/admin/products", params={"q": "Site Emergency"}, headers=headers)
        assert listed.status_code == 200
        assert any(p["id"] == pid for p in listed.json()["items"])

        updated = await client.put(f"/api/v1/admin/products/{pid}", json={"price": "1199.00", "badge": "x"}, headers=headers)
        assert updated.status_code == 200, updated.text
        assert updated.json()["price"] in {"1199.00", "1199.0"}

        archived = await client.delete(f"/api/v1/admin/products/{pid}", headers=headers)
        assert archived.status_code == 200
        assert archived.json()["is_active"] is False
        assert archived.json()["archived"] is True

        # Archived products disappear from the storefront listing.
        public = await client.get("/api/v1/products", params={"search": "Site Emergency"})
        assert public.status_code == 200, public.text
        assert not any(p["id"] == pid for p in public.json()["items"])

    async def test_manifest_must_match_name_count(self, client: AsyncClient):
        headers = await _admin_headers()
        bad = {**NEW_PRODUCT, "name": "Site Emergency Kit (99 items)", "contents": NEW_PRODUCT["contents"]}
        resp = await client.post("/api/v1/admin/products", json=bad, headers=headers)
        assert resp.status_code == 422, resp.text
        assert "99" in resp.json()["detail"]

    async def test_manifest_validation_details(self, client: AsyncClient):
        headers = await _admin_headers()
        resp = await client.post(
            "/api/v1/admin/products",
            json={"name": "Odd Kit", "price": "100.00", "contents": [{"qty": 0, "name": "Nothing"}]},
            headers=headers,
        )
        assert resp.status_code == 422
        resp = await client.post(
            "/api/v1/admin/products",
            json={"name": "Odd Kit", "price": "100.00", "contents": [{"qty": 2}]},
            headers=headers,
        )
        assert resp.status_code == 422

    async def test_duplicate_slug_and_sku_conflict(self, client: AsyncClient):
        headers = await _admin_headers()
        async with AsyncSessionLocal() as session:
            category = Category(id=str(uuid.uuid4()), name="Conflict Cat", slug=f"conflict-{uuid.uuid4().hex[:6]}")
            session.add(category)
            await session.commit()
        first = await client.post(
            "/api/v1/admin/products",
            json={"name": "Conflict Kit", "price": "100.00", "sku": "CONFLICT-SKU-1", "slug": "conflict-kit-test"},
            headers=headers,
        )
        assert first.status_code == 201, first.text
        dup = await client.post(
            "/api/v1/admin/products",
            json={"name": "Another Kit", "price": "100.00", "slug": "conflict-kit-test"},
            headers=headers,
        )
        assert dup.status_code == 409
        dup_sku = await client.post(
            "/api/v1/admin/products",
            json={"name": "Another Kit Two", "price": "100.00", "sku": "CONFLICT-SKU-1"},
            headers=headers,
        )
        assert dup_sku.status_code == 409

    async def test_images_and_unknown_category(self, client: AsyncClient):
        headers = await _admin_headers()
        bad = await client.post(
            "/api/v1/admin/products",
            json={"name": "Img Kit", "price": "100.00", "category_id": str(uuid.uuid4())},
            headers=headers,
        )
        assert bad.status_code == 422

        created = await client.post(
            "/api/v1/admin/products",
            json={
                "name": "Img Kit",
                "price": "100.00",
                "images": ["/images/a.svg", {"url": "/images/b.svg", "alt_text": "B"}],
            },
            headers=headers,
        )
        assert created.status_code == 201, created.text
        assert len(created.json()["images"]) == 2

    async def test_low_stock_route_still_works(self, client: AsyncClient):
        """Regression: /admin/products/low-stock must not be captured by /admin/products/{id}."""
        headers = await _admin_headers()
        resp = await client.get("/api/v1/admin/products/low-stock", headers=headers)
        assert resp.status_code == 200, resp.text
        assert isinstance(resp.json(), list)


class TestAdminCategories:
    async def test_crud_and_delete_guard(self, client: AsyncClient):
        headers = await _admin_headers()

        created = await client.post("/api/v1/admin/categories", json={"name": "Phase Three Cat", "sort_order": 5}, headers=headers)
        assert created.status_code == 201, created.text
        cat = created.json()
        assert cat["slug"].startswith("phase-three-cat")

        dup = await client.post("/api/v1/admin/categories", json={"name": "Phase Three Cat"}, headers=headers)
        assert dup.status_code == 409

        updated = await client.put(f"/api/v1/admin/categories/{cat['id']}", json={"name": "Phase Three Cat Renamed", "is_active": False}, headers=headers)
        assert updated.status_code == 200, updated.text
        assert updated.json()["name"] == "Phase Three Cat Renamed"
        assert updated.json()["is_active"] is False

        # Attach a product, then deletion must be refused.
        product = await client.post(
            "/api/v1/admin/products",
            json={"name": "Cat Guard Kit", "price": "50.00", "category_id": cat["id"]},
            headers=headers,
        )
        assert product.status_code == 201, product.text
        blocked = await client.delete(f"/api/v1/admin/categories/{cat['id']}", headers=headers)
        assert blocked.status_code == 409
        assert "product" in blocked.json()["detail"].lower()

        # Clean up: archive the product, then the category deletes.
        await client.delete(f"/api/v1/admin/products/{product.json()['id']}", headers=headers)
        async with AsyncSessionLocal() as session:
            row = await session.get(Product, product.json()["id"])
            row.category_id = None
            await session.commit()
        removed = await client.delete(f"/api/v1/admin/categories/{cat['id']}", headers=headers)
        assert removed.status_code == 200, removed.text
        assert removed.json()["deleted"] is True

    async def test_category_list_includes_counts(self, client: AsyncClient):
        headers = await _admin_headers()
        resp = await client.get("/api/v1/admin/categories", headers=headers)
        assert resp.status_code == 200
        rows = resp.json()
        assert rows and all("product_count" in r for r in rows)

    async def test_self_parent_rejected(self, client: AsyncClient):
        headers = await _admin_headers()
        created = await client.post("/api/v1/admin/categories", json={"name": "Self Parent Cat"}, headers=headers)
        cid = created.json()["id"]
        resp = await client.put(f"/api/v1/admin/categories/{cid}", json={"parent_id": cid}, headers=headers)
        assert resp.status_code == 422


class TestAdminCoupons:
    async def test_create_validate_update_delete(self, client: AsyncClient):
        headers = await _admin_headers()
        code = f"PHASE3{uuid.uuid4().hex[:5].upper()}"

        created = await client.post(
            "/api/v1/admin/coupons",
            json={
                "code": code.lower(),
                "description": "Phase 3 coupon",
                "discount_type": "percentage",
                "discount_value": "15.00",
                "max_discount_amount": "200.00",
                "min_order_amount": "499.00",
                "usage_limit": 100,
                "per_user_limit": 1,
                "valid_until": "2030-01-01T00:00:00+00:00",
            },
            headers=headers,
        )
        assert created.status_code == 201, created.text
        coupon = created.json()
        assert coupon["code"] == code  # uppercased
        assert coupon["usable"] is True

        dup = await client.post(
            "/api/v1/admin/coupons",
            json={"code": code, "discount_type": "flat", "discount_value": "50.00"},
            headers=headers,
        )
        assert dup.status_code == 409

        bad_pct = await client.post(
            "/api/v1/admin/coupons",
            json={"code": f"BAD{uuid.uuid4().hex[:5]}", "discount_type": "percentage", "discount_value": "150.00"},
            headers=headers,
        )
        assert bad_pct.status_code == 422

        listed = await client.get("/api/v1/admin/coupons", params={"q": code}, headers=headers)
        assert listed.status_code == 200
        assert any(c["code"] == code for c in listed.json()["items"])

        updated = await client.put(f"/api/v1/admin/coupons/{coupon['id']}", json={"discount_value": "20.00", "is_active": False}, headers=headers)
        assert updated.status_code == 200, updated.text
        assert updated.json()["is_active"] is False
        assert updated.json()["usable"] is False

        removed = await client.delete(f"/api/v1/admin/coupons/{coupon['id']}", headers=headers)
        assert removed.status_code == 200
        assert removed.json()["deleted"] is True

    async def test_valid_until_must_follow_valid_from(self, client: AsyncClient):
        headers = await _admin_headers()
        resp = await client.post(
            "/api/v1/admin/coupons",
            json={
                "code": f"DT{uuid.uuid4().hex[:6].upper()}",
                "discount_type": "flat",
                "discount_value": "50.00",
                "valid_from": "2030-01-01T00:00:00+00:00",
                "valid_until": "2029-01-01T00:00:00+00:00",
            },
            headers=headers,
        )
        assert resp.status_code == 422

    async def test_seeded_coupon_usable(self, client: AsyncClient):
        headers = await _admin_headers()
        resp = await client.get("/api/v1/admin/coupons", params={"usable_only": True}, headers=headers)
        assert resp.status_code == 200


class TestAdminBanners:
    async def test_crud(self, client: AsyncClient):
        headers = await _admin_headers()
        created = await client.post(
            "/api/v1/admin/banners",
            json={"title": "Monsoon Ready", "subtitle": "Kits from ₹299", "image_url": "/images/hero-1.svg", "link_url": "/products", "placement": "home_hero", "sort_order": 1},
            headers=headers,
        )
        assert created.status_code == 201, created.text
        banner = created.json()

        listed = await client.get("/api/v1/admin/banners", params={"placement": "home_hero"}, headers=headers)
        assert listed.status_code == 200
        assert any(b["id"] == banner["id"] for b in listed.json())

        updated = await client.put(f"/api/v1/admin/banners/{banner['id']}", json={"is_active": False, "title": "Monsoon Ready (paused)"}, headers=headers)
        assert updated.status_code == 200
        assert updated.json()["is_active"] is False

        bad = await client.post("/api/v1/admin/banners", json={"title": "No image"}, headers=headers)
        assert bad.status_code == 422

        bad_placement = await client.post(
            "/api/v1/admin/banners", json={"title": "X Banner", "image_url": "/images/x.svg", "placement": "nowhere"}, headers=headers
        )
        assert bad_placement.status_code == 422

        removed = await client.delete(f"/api/v1/admin/banners/{banner['id']}", headers=headers)
        assert removed.status_code == 204


class TestAdminUsers:
    async def test_list_and_update_roles(self, client: AsyncClient):
        headers = await _admin_headers()
        async with AsyncSessionLocal() as session:
            user = User(
                id=str(uuid.uuid4()),
                email=f"staff{uuid.uuid4().hex[:8]}@test.in",
                full_name="Staffer",
                role="customer",
                is_active=True,
            )
            session.add(user)
            await session.commit()
            uid = user.id

        listed = await client.get("/api/v1/admin/users", params={"q": "staff"}, headers=headers)
        assert listed.status_code == 200, listed.text
        payload = listed.json()
        assert "roles" in payload
        assert any(u["id"] == uid for u in payload["items"])

        promoted = await client.put(f"/api/v1/admin/users/{uid}", json={"role": "staff", "is_verified": True}, headers=headers)
        assert promoted.status_code == 200, promoted.text
        assert promoted.json()["role"] == "staff"
        assert promoted.json()["is_verified"] is True

        deactivated = await client.put(f"/api/v1/admin/users/{uid}", json={"is_active": False}, headers=headers)
        assert deactivated.status_code == 200
        assert deactivated.json()["is_active"] is False

        bad_role = await client.put(f"/api/v1/admin/users/{uid}", json={"role": "superuser"}, headers=headers)
        assert bad_role.status_code == 422

    async def test_self_protection_guards(self, client: AsyncClient):
        async with AsyncSessionLocal() as session:
            me = User(
                id=str(uuid.uuid4()),
                email=f"selfadmin{uuid.uuid4().hex[:8]}@test.in",
                full_name="Self Admin",
                role="admin",
                is_active=True,
            )
            session.add(me)
            await session.commit()
            headers = {"Authorization": f"Bearer {create_access_token(me.id, 'admin')}"}

            demote = await client.put(f"/api/v1/admin/users/{me.id}", json={"role": "customer"}, headers=headers)
            assert demote.status_code == 409
            assert "own role" in demote.json()["detail"].lower()

            deactivate = await client.put(f"/api/v1/admin/users/{me.id}", json={"is_active": False}, headers=headers)
            assert deactivate.status_code == 409

    async def test_detail_includes_orders_and_addresses(self, client: AsyncClient):
        headers = await _admin_headers()
        resp = await client.get(f"/api/v1/admin/users/{uuid.uuid4()}", headers=headers)
        assert resp.status_code == 404

        async with AsyncSessionLocal() as session:
            user = User(id=str(uuid.uuid4()), email=f"detail{uuid.uuid4().hex[:8]}@test.in", full_name="Detail User", role="customer", is_active=True)
            session.add(user)
            await session.commit()
            uid = user.id
        detail = await client.get(f"/api/v1/admin/users/{uid}", headers=headers)
        assert detail.status_code == 200, detail.text
        body = detail.json()
        assert body["recent_orders"] == []
        assert body["addresses"] == []


class TestAdminReviewModeration:
    async def test_moderate_review_recomputes_rating(self, client: AsyncClient):
        headers = await _admin_headers()
        # Create a product to hang the review on.
        product = await client.post("/api/v1/admin/products", json={"name": "Review Target Kit", "price": "199.00"}, headers=headers)
        assert product.status_code == 201, product.text
        pid = product.json()["id"]

        async with AsyncSessionLocal() as session:
            user = User(id=str(uuid.uuid4()), email=f"rev{uuid.uuid4().hex[:8]}@test.in", full_name="Reviewer", role="customer", is_active=True)
            session.add(user)
            await session.flush()  # the review row FK-references this user
            session.add(
                CustomerReview(
                    id=str(uuid.uuid4()),
                    product_id=pid,
                    user_id=user.id,
                    rating=5,
                    title="Excellent",
                    body="Great kit",
                    is_approved=False,
                    is_verified_purchase=False,
                )
            )
            await session.commit()

        pending = await client.get("/api/v1/admin/reviews", params={"is_approved": False}, headers=headers)
        assert pending.status_code == 200, pending.text
        assert pending.json()["pending_count"] >= 1
        review = next(r for r in pending.json()["items"] if r["product_id"] == pid)

        approved = await client.put(f"/api/v1/admin/reviews/{review['id']}", json={"is_approved": True}, headers=headers)
        assert approved.status_code == 200, approved.text
        body = approved.json()
        assert body["is_approved"] is True
        assert body["product_rating_count"] >= 1
        assert Decimal(str(body["product_rating_avg"])) > 0

        rejected = await client.put(f"/api/v1/admin/reviews/{review['id']}", json={"is_approved": False}, headers=headers)
        assert rejected.status_code == 200
        assert Decimal(str(rejected.json()["product_rating_avg"])) == Decimal("0")

        bad = await client.put(f"/api/v1/admin/reviews/{review['id']}", json={"is_approved": "yes"}, headers=headers)
        assert bad.status_code == 422

        removed = await client.delete(f"/api/v1/admin/reviews/{review['id']}", headers=headers)
        assert removed.status_code == 204

    async def test_requires_admin(self, client: AsyncClient):
        assert (await client.get("/api/v1/admin/reviews")).status_code == 401


class TestAdminCorporateQuoteStatus:
    async def test_update_status(self, client: AsyncClient):
        headers = await _admin_headers()
        created = await client.post(
            "/api/v1/corporate/quote",
            json={
                "company": "Phase Three Pvt Ltd",
                "contact_name": "Ravi Kumar",
                "email": "ravi@phase3.in",
                "phone": "9876543210",
                "quantity": 30,
                "requirements": "30 site kits for our construction sites.",
            },
        )
        assert created.status_code == 201, created.text
        quote_id = created.json()["id"]

        updated = await client.put(f"/api/v1/admin/corporate/quotes/{quote_id}", json={"status": "quoted"}, headers=headers)
        assert updated.status_code == 200, updated.text
        assert updated.json()["status"] == "quoted"

        bad = await client.put(f"/api/v1/admin/corporate/quotes/{quote_id}", json={"status": "maybe"}, headers=headers)
        assert bad.status_code == 422

        options = await client.get("/api/v1/admin/corporate/quote-statuses", headers=headers)
        assert options.status_code == 200
        assert "quoted" in options.json()


class TestAdminWarehouses:
    async def test_list_warehouses(self, client: AsyncClient):
        headers = await _admin_headers()
        resp = await client.get("/api/v1/admin/warehouses", headers=headers)
        assert resp.status_code == 200, resp.text
        rows = resp.json()
        assert isinstance(rows, list)
        if rows:
            assert {"id", "name", "code", "city", "pincode"} <= set(rows[0])

    async def test_requires_admin(self, client: AsyncClient):
        assert (await client.get("/api/v1/admin/warehouses")).status_code == 401
