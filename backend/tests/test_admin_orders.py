"""Admin order desk: search, filters, pagination totals and CSV export."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone

from httpx import AsyncClient
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.order import Order
from test_fulfilment import _admin_headers, _place_order, _seed_product


async def _paid_order(client: AsyncClient, tag: str):
    admin = await _admin_headers()
    product_id = await _seed_product()
    order, customer = await _place_order(client, product_id, payment="upi", tag=tag)
    done = await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)
    assert done.status_code == 200, done.text
    return admin, order


async def _order_email(order_id: str) -> str:
    async with AsyncSessionLocal() as session:
        order = await session.get(Order, order_id)
        return order.guest_email


class TestOrderSearch:
    async def test_search_by_number_email_and_awb(self, client: AsyncClient):
        admin, order = await _paid_order(client, "aosearch")
        awb = f"AOSRC{uuid.uuid4().hex[:8].upper()}"
        assigned = await client.post(
            f"/api/v1/admin/orders/{order['id']}/assignment",
            json={"courier_provider": "delhivery", "awb": awb},
            headers=admin,
        )
        assert assigned.status_code == 200, assigned.text

        by_number = await client.get(
            "/api/v1/admin/orders", params={"q": order["order_number"]}, headers=admin
        )
        assert by_number.status_code == 200, by_number.text
        assert by_number.json()["total"] == 1
        assert by_number.json()["items"][0]["id"] == order["id"]

        email = await _order_email(order["id"])
        by_email = await client.get("/api/v1/admin/orders", params={"q": email}, headers=admin)
        assert by_email.json()["total"] >= 1
        assert any(row["id"] == order["id"] for row in by_email.json()["items"])

        by_awb = await client.get("/api/v1/admin/orders", params={"q": awb}, headers=admin)
        assert by_awb.json()["total"] == 1
        assert by_awb.json()["items"][0]["awb"] == awb

        empty = await client.get(
            "/api/v1/admin/orders", params={"q": "definitely-not-an-order-xyz"}, headers=admin
        )
        assert empty.json()["total"] == 0
        assert empty.json()["items"] == []

    async def test_row_payload_has_customer_and_payment_fields(self, client: AsyncClient):
        admin, order = await _paid_order(client, "aorow")
        rows = await client.get(
            "/api/v1/admin/orders", params={"q": order["order_number"]}, headers=admin
        )
        row = rows.json()["items"][0]
        assert row["payment_status"] == "captured"
        assert row["item_count"] == 1
        assert row["customer_email"]
        assert row["city"]
        assert rows.json()["has_more"] is False


class TestOrderFilters:
    async def test_status_and_payment_filters(self, client: AsyncClient):
        admin, order = await _paid_order(client, "aofilt")
        moved = await client.post(
            f"/api/v1/admin/orders/{order['id']}/status", json={"status": "processing"}, headers=admin
        )
        assert moved.status_code == 200, moved.text

        processing = await client.get(
            "/api/v1/admin/orders", params={"status": "processing"}, headers=admin
        )
        assert processing.status_code == 200
        body = processing.json()
        assert body["total"] >= 1
        assert all(row["status"] == "processing" for row in body["items"])

        multi = await client.get(
            "/api/v1/admin/orders", params={"status": "processing,delivered"}, headers=admin
        )
        assert all(row["status"] in ("processing", "delivered") for row in multi.json()["items"])

        captured = await client.get(
            "/api/v1/admin/orders", params={"payment_status": "captured", "q": order["order_number"]},
            headers=admin,
        )
        assert captured.json()["total"] == 1
        assert captured.json()["items"][0]["payment_status"] == "captured"

        failed = await client.get(
            "/api/v1/admin/orders", params={"payment_status": "failed", "q": order["order_number"]},
            headers=admin,
        )
        assert failed.json()["total"] == 0

        assert (
            await client.get("/api/v1/admin/orders", params={"status": "teleported"}, headers=admin)
        ).status_code == 422
        assert (
            await client.get("/api/v1/admin/orders", params={"payment_status": "nope"}, headers=admin)
        ).status_code == 422

    async def test_date_range_filter(self, client: AsyncClient):
        admin, order = await _paid_order(client, "aodate")
        # Use UTC dates: the API interprets date filters as UTC day boundaries.
        today = datetime.now(timezone.utc).date()
        today_s = today.isoformat()
        yesterday = (today - timedelta(days=1)).isoformat()
        tomorrow = (today + timedelta(days=1)).isoformat()

        today_rows = await client.get(
            "/api/v1/admin/orders", params={"from_date": today_s, "q": order["order_number"]}, headers=admin
        )
        assert today_rows.json()["total"] == 1

        future = await client.get(
            "/api/v1/admin/orders", params={"from_date": tomorrow}, headers=admin
        )
        assert future.json()["total"] == 0

        past = await client.get("/api/v1/admin/orders", params={"to_date": yesterday}, headers=admin)
        assert past.json()["total"] == 0

        bad = await client.get("/api/v1/admin/orders", params={"from_date": "20-10-2026"}, headers=admin)
        assert bad.status_code == 422


class TestOrderExport:
    async def test_csv_export_is_filtered_and_escaped(self, client: AsyncClient):
        admin, order = await _paid_order(client, "aoexport")
        resp = await client.get(
            "/api/v1/admin/orders-export.csv",
            params={"q": order["order_number"]},
            headers=admin,
        )
        assert resp.status_code == 200, resp.text
        assert resp.headers["content-type"].startswith("text/csv")
        assert "attachment; filename=" in resp.headers["content-disposition"]
        lines = resp.text.strip().splitlines()
        assert lines[0].startswith("Order number,Created at,Status,Payment status")
        assert len(lines) == 2
        columns = lines[1].split(",")
        assert order["order_number"] in lines[1]
        assert columns[2] == "payment_confirmed"
        assert "captured" in lines[1]

    async def test_export_requires_admin(self, client: AsyncClient):
        client.cookies.clear()
        resp = await client.get("/api/v1/admin/orders-export.csv")
        assert resp.status_code in (401, 403)


class TestAuditLog:
    async def test_actions_are_recorded_and_searchable(self, client: AsyncClient):
        admin, order = await _paid_order(client, "aoaudit")
        assigned = await client.post(
            f"/api/v1/admin/orders/{order['id']}/assignment",
            json={"courier_provider": "delhivery", "awb": "AUDIT-AWB-1"},
            headers=admin,
        )
        assert assigned.status_code == 200, assigned.text

        rows = await client.get(
            "/api/v1/admin/audit-log", params={"q": "assign_delivery_partner"}, headers=admin
        )
        assert rows.status_code == 200, rows.text
        body = rows.json()
        assert body["total"] >= 1
        entry = next(row for row in body["items"] if row["entity_id"] == order["id"])
        assert entry["action"] == "assign_delivery_partner"
        assert entry["entity_type"] == "order"
        assert "AUDIT-AWB-1" in entry["detail"]
        assert entry["actor_email"]
        assert "assign_delivery_partner" in body["actions"]
        assert "order" in body["entity_types"]

        by_action = await client.get(
            "/api/v1/admin/audit-log", params={"action": "assign_delivery_partner"}, headers=admin
        )
        assert all(row["action"] == "assign_delivery_partner" for row in by_action.json()["items"])

        by_entity = await client.get(
            "/api/v1/admin/audit-log", params={"entity_type": "order", "q": order["order_number"]},
            headers=admin,
        )
        assert by_entity.json()["total"] >= 1

        no_match = await client.get(
            "/api/v1/admin/audit-log", params={"q": "nothing-matches-this-xyz"}, headers=admin
        )
        assert no_match.json()["total"] == 0

        today = datetime.now(timezone.utc).date().isoformat()
        dated = await client.get(
            "/api/v1/admin/audit-log", params={"from_date": today, "to_date": today}, headers=admin
        )
        assert dated.status_code == 200
        assert dated.json()["total"] >= 1

        assert (
            await client.get("/api/v1/admin/audit-log", params={"to_date": "yesterday"}, headers=admin)
        ).status_code == 422

    async def test_audit_log_is_admin_only(self, client: AsyncClient):
        client.cookies.clear()
        assert (await client.get("/api/v1/admin/audit-log")).status_code in (401, 403)
