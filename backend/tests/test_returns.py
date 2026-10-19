"""Returns / RMA workflow: raise, approve, receive, refund, reject."""

import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal

from httpx import AsyncClient
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.inventory import Inventory
from test_fulfilment import _admin_headers, _place_order, _seed_product


async def _delivered_order(client: AsyncClient, *, quantity: int = 2, provider: str = "upi"):
    admin = await _admin_headers()
    product_id = await _seed_product(stock=20)
    order, customer = await _place_order(client, product_id, payment=provider, tag="ret", quantity=quantity)
    if provider != "cod":
        paid = await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)
        assert paid.status_code == 200, paid.text
    marked = await client.post(
        f"/api/v1/admin/orders/{order['id']}/status", json={"status": "delivered"}, headers=admin
    )
    assert marked.status_code == 200, marked.text
    detail = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()
    return admin, detail, product_id


class TestReturnFlow:
    async def test_full_return_flow(self, client: AsyncClient):
        admin, detail, product_id = await _delivered_order(client)
        order_id = detail["order"]["id"]
        item = detail["items"][0]
        assert item["quantity"] == 2

        returnable = await client.get(f"/api/v1/admin/orders/{order_id}/returnable", headers=admin)
        assert returnable.status_code == 200, returnable.text
        row = returnable.json()["items"][0]
        assert row["returned_quantity"] == 0
        assert row["returnable_quantity"] == 2
        assert returnable.json()["can_request"] is True

        created = await client.post(
            "/api/v1/admin/returns",
            json={
                "order_id": order_id,
                "order_item_id": item["id"],
                "quantity": 1,
                "reason": "Seal was broken on arrival",
            },
            headers=admin,
        )
        assert created.status_code == 201, created.text
        record = created.json()
        assert re.fullmatch(r"RET/\d{4}-\d{2}/\d{5}", record["return_number"])
        assert record["status"] == "requested"
        assert Decimal(record["refund_amount"]) == Decimal(item["unit_price"])
        assert record["allowed_actions"]["can_approve"] is True
        return_id = record["id"]

        approved = await client.post(f"/api/v1/admin/returns/{return_id}/approve", json={}, headers=admin)
        assert approved.status_code == 200, approved.text
        assert approved.json()["status"] == "approved"
        assert approved.json()["order_status"] == "return_requested"

        received = await client.post(
            f"/api/v1/admin/returns/{return_id}/receive", json={"restock": True}, headers=admin
        )
        assert received.status_code == 200, received.text
        assert received.json()["status"] == "received"

        async with AsyncSessionLocal() as session:
            inventory = (
                await session.execute(select(Inventory).where(Inventory.product_id == product_id))
            ).scalars().first()
            # Reserved/consumed stock was restored on receipt.
            assert inventory.quantity_on_hand == 19  # 20 seeded - 2 sold + 1 returned

        refunded = await client.post(f"/api/v1/admin/returns/{return_id}/refund", json={}, headers=admin)
        assert refunded.status_code == 201, refunded.text
        body = refunded.json()
        assert body["status"] == "refunded"
        assert body["refund"]["status"] == "processed"
        assert body["refund"]["is_mock"] is True
        assert body["allowed_actions"] == {
            "can_approve": False,
            "can_reject": False,
            "can_receive": False,
            "can_refund": False,
        }
        assert Decimal(body["refund_summary"]["refunded"]) == Decimal(item["unit_price"])

        twice = await client.post(f"/api/v1/admin/returns/{return_id}/refund", json={}, headers=admin)
        assert twice.status_code == 400

        listed = await client.get("/api/v1/admin/returns", params={"q": record["return_number"]}, headers=admin)
        assert listed.status_code == 200
        assert listed.json()["total"] == 1
        assert listed.json()["items"][0]["return_number"] == record["return_number"]

    async def test_approve_with_return_pickup(self, client: AsyncClient):
        admin, detail, _ = await _delivered_order(client)
        order_id = detail["order"]["id"]
        item = detail["items"][0]

        created = await client.post(
            "/api/v1/admin/returns",
            json={
                "order_id": order_id,
                "order_item_id": item["id"],
                "quantity": 1,
                "reason": "Wrong item delivered",
                "resolution": "replace",
            },
            headers=admin,
        )
        assert created.status_code == 201, created.text
        return_id = created.json()["id"]

        approved = await client.post(
            f"/api/v1/admin/returns/{return_id}/approve",
            json={"book_shipment": True},
            headers=admin,
        )
        assert approved.status_code == 200, approved.text
        body = approved.json()
        assert body["resolution"] == "replace"
        assert body["shipment"]["awb"]
        assert body["shipment"]["is_mock"] is True
        assert body["status"] == "pickup_scheduled"

        # A booked pickup cannot be silently rejected any more.
        rejected = await client.post(
            f"/api/v1/admin/returns/{return_id}/reject",
            json={"reason": "Changed our mind"},
            headers=admin,
        )
        assert rejected.status_code == 400
        assert "pickup" in rejected.json()["detail"].lower()

        received = await client.post(f"/api/v1/admin/returns/{return_id}/receive", json={}, headers=admin)
        assert received.status_code == 200

    async def test_reject_restores_order_status(self, client: AsyncClient):
        admin, detail, _ = await _delivered_order(client)
        order_id = detail["order"]["id"]
        item = detail["items"][0]

        created = await client.post(
            "/api/v1/admin/returns",
            json={"order_id": order_id, "order_item_id": item["id"], "quantity": 1, "reason": "No longer needed"},
            headers=admin,
        )
        return_id = created.json()["id"]
        await client.post(f"/api/v1/admin/returns/{return_id}/approve", json={}, headers=admin)

        rejected = await client.post(
            f"/api/v1/admin/returns/{return_id}/reject",
            json={"reason": "Outside the 7-day window"},
            headers=admin,
        )
        assert rejected.status_code == 200, rejected.text
        assert rejected.json()["status"] == "rejected"
        assert rejected.json()["order_status"] == "delivered"
        assert "7-day" in (rejected.json()["admin_note"] or "")

        again = await client.post(f"/api/v1/admin/returns/{return_id}/approve", json={}, headers=admin)
        assert again.status_code == 400

    async def test_quantity_and_state_validation(self, client: AsyncClient):
        admin, detail, _ = await _delivered_order(client)
        order_id = detail["order"]["id"]
        item = detail["items"][0]

        too_many = await client.post(
            "/api/v1/admin/returns",
            json={"order_id": order_id, "order_item_id": item["id"], "quantity": 9, "reason": "Too many"},
            headers=admin,
        )
        assert too_many.status_code == 400
        assert "can still be returned" in too_many.json()["detail"]

        zero = await client.post(
            "/api/v1/admin/returns",
            json={"order_id": order_id, "order_item_id": item["id"], "quantity": 0, "reason": "Zero"},
            headers=admin,
        )
        assert zero.status_code == 422

        no_reason = await client.post(
            "/api/v1/admin/returns",
            json={"order_id": order_id, "order_item_id": item["id"], "quantity": 1, "reason": "x"},
            headers=admin,
        )
        assert no_reason.status_code == 422

        # Whole two units are now tied up in a pending request.
        first = await client.post(
            "/api/v1/admin/returns",
            json={"order_id": order_id, "order_item_id": item["id"], "quantity": 2, "reason": "Both damaged"},
            headers=admin,
        )
        assert first.status_code == 201, first.text
        second = await client.post(
            "/api/v1/admin/returns",
            json={"order_id": order_id, "order_item_id": item["id"], "quantity": 1, "reason": "One more"},
            headers=admin,
        )
        assert second.status_code == 400

        early_refund = await client.post(
            f"/api/v1/admin/returns/{first.json()['id']}/refund", json={}, headers=admin
        )
        assert early_refund.status_code == 400
        assert "receive" in early_refund.json()["detail"].lower()

    async def test_cannot_return_unshipped_order(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, _ = await _place_order(client, product_id, payment="cod", tag="retunshipped")
        detail = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()
        resp = await client.post(
            "/api/v1/admin/returns",
            json={
                "order_id": order["id"],
                "order_item_id": detail["items"][0]["id"],
                "quantity": 1,
                "reason": "Not delivered yet",
            },
            headers=admin,
        )
        assert resp.status_code == 400
        assert "returnable" in resp.json()["detail"].lower()

    async def test_manual_refund_for_cod_return(self, client: AsyncClient):
        admin, detail, _ = await _delivered_order(client, quantity=1, provider="cod")
        created = await client.post(
            "/api/v1/admin/returns",
            json={
                "order_id": detail["order"]["id"],
                "order_item_id": detail["items"][0]["id"],
                "quantity": 1,
                "reason": "COD customer refused the kit",
            },
            headers=admin,
        )
        return_id = created.json()["id"]
        await client.post(f"/api/v1/admin/returns/{return_id}/approve", json={}, headers=admin)
        await client.post(f"/api/v1/admin/returns/{return_id}/receive", json={"restock": False}, headers=admin)

        automatic = await client.post(f"/api/v1/admin/returns/{return_id}/refund", json={}, headers=admin)
        assert automatic.status_code == 400
        assert "manual" in automatic.json()["detail"].lower()

        manual = await client.post(
            f"/api/v1/admin/returns/{return_id}/refund", json={"manual": True}, headers=admin
        )
        assert manual.status_code == 201, manual.text
        assert manual.json()["refund"]["provider"] == "manual"
        assert manual.json()["status"] == "refunded"

    async def test_return_number_increments(self, client: AsyncClient):
        admin, detail, _ = await _delivered_order(client)
        order_id = detail["order"]["id"]
        item = detail["items"][0]
        numbers = []
        for qty in (1, 1):
            resp = await client.post(
                "/api/v1/admin/returns",
                json={"order_id": order_id, "order_item_id": item["id"], "quantity": qty, "reason": "Sequence test"},
                headers=admin,
            )
            assert resp.status_code == 201, resp.text
            numbers.append(int(resp.json()["return_number"].rsplit("/", 1)[1]))
        assert numbers[1] == numbers[0] + 1

    async def test_returns_require_admin(self, client: AsyncClient):
        assert (await client.get("/api/v1/admin/returns")).status_code == 401
        assert (await client.post("/api/v1/admin/returns", json={})).status_code == 401
        assert (await client.get(f"/api/v1/admin/orders/{uuid.uuid4()}/returnable")).status_code == 401

    async def test_unknown_return_404(self, client: AsyncClient):
        admin = await _admin_headers()
        assert (await client.get(f"/api/v1/admin/returns/{uuid.uuid4()}", headers=admin)).status_code == 404


async def _delivered_with_customer(client: AsyncClient, *, quantity: int = 1):
    admin = await _admin_headers()
    product_id = await _seed_product(stock=10)
    order, customer = await _place_order(client, product_id, payment="upi", tag="custret", quantity=quantity)
    paid = await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)
    assert paid.status_code == 200, paid.text
    await client.post(
        f"/api/v1/admin/orders/{order['id']}/status", json={"status": "delivered"}, headers=admin
    )
    detail = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()
    return admin, customer, detail


class TestCustomerReturns:
    async def test_customer_can_request_and_track(self, client: AsyncClient):
        admin, customer, detail = await _delivered_with_customer(client)
        order_id = detail["order"]["id"]
        item = detail["items"][0]

        options = await client.get(f"/api/v1/orders/{order_id}/returnable", headers=customer)
        assert options.status_code == 200, options.text
        assert options.json()["can_request"] is True
        assert options.json()["items"][0]["returnable_quantity"] == 1

        created = await client.post(
            f"/api/v1/orders/{order_id}/returns",
            json={"order_item_id": item["id"], "quantity": 1, "reason": "The seal was already broken"},
            headers=customer,
        )
        assert created.status_code == 201, created.text
        record = created.json()
        assert record["status"] == "requested"
        assert record["return_number"].startswith("RET/")
        # Customers cannot push a return through the admin workflow themselves.
        blocked = await client.post(
            f"/api/v1/admin/returns/{record['id']}/approve", json={}, headers=customer
        )
        assert blocked.status_code == 403

        mine = await client.get(f"/api/v1/orders/{order_id}/returns", headers=customer)
        assert mine.status_code == 200
        assert len(mine.json()["items"]) == 1

        queue = await client.get(
            "/api/v1/admin/returns", params={"q": record["return_number"]}, headers=admin
        )
        assert queue.status_code == 200
        assert queue.json()["total"] == 1

        # Once everything is tied up in a open request nothing more is returnable.
        again = await client.get(f"/api/v1/orders/{order_id}/returnable", headers=customer)
        assert again.json()["items"][0]["returnable_quantity"] == 0

    async def test_other_customers_cannot_touch_the_order(self, client: AsyncClient):
        _, customer, detail = await _delivered_with_customer(client)
        order_id = detail["order"]["id"]
        item = detail["items"][0]

        from test_fulfilment import _customer

        other, _ = await _customer(client, "nosy")
        assert (await client.get(f"/api/v1/orders/{order_id}/returnable", headers=other)).status_code == 403
        blocked = await client.post(
            f"/api/v1/orders/{order_id}/returns",
            json={"order_item_id": item["id"], "quantity": 1, "reason": "Not my order"},
            headers=other,
        )
        assert blocked.status_code == 403
        assert (await client.get(f"/api/v1/orders/{order_id}/invoice.html", headers=other)).status_code == 403

    async def test_customer_return_validation(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, customer = await _place_order(client, product_id, payment="cod", tag="custretbad")
        detail = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()
        item = detail["items"][0]

        unshipped = await client.post(
            f"/api/v1/orders/{order['id']}/returns",
            json={"order_item_id": item["id"], "quantity": 1, "reason": "Has not arrived yet"},
            headers=customer,
        )
        assert unshipped.status_code == 400

        missing = await client.post(
            f"/api/v1/orders/{order['id']}/returns", json={"quantity": 1}, headers=customer
        )
        assert missing.status_code == 422

        client.cookies.clear()  # the login response sets an httpOnly cookie jar
        anon_options = await client.get(f"/api/v1/orders/{order['id']}/returnable")
        assert anon_options.status_code == 401

    async def test_customer_can_download_invoice(self, client: AsyncClient):
        _, customer, detail = await _delivered_with_customer(client)
        order_id = detail["order"]["id"]

        html = await client.get(f"/api/v1/orders/{order_id}/invoice.html", headers=customer)
        assert html.status_code == 200, html.text
        assert "Tax Invoice" in html.text

        payload = await client.get(f"/api/v1/orders/{order_id}/invoice", headers=customer)
        assert payload.status_code == 200
        assert payload.json()["order_id"] == order_id
        assert payload.json()["totals"]["grand_total"] == detail["order"]["total"]

        client.cookies.clear()
        assert (await client.get(f"/api/v1/orders/{order_id}/invoice")).status_code == 401
