"""Phase 4: fulfilment (shipments/tracking/cancel), refunds and GST invoices."""

import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal

from httpx import AsyncClient
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.core.security import create_access_token
from app.models.catalog import Product
from app.models.enums import PaymentStatus
from app.models.inventory import Inventory, Warehouse
from app.models.payment import Payment
from app.models.user import User

ADDRESS = {
    "full_name": "Asha Rao",
    "phone": "9876543210",
    "line1": "12 MG Road",
    "city": "Bengaluru",
    "state": "Karnataka",
    "pincode": "560001",
}


async def _admin_headers() -> dict:
    async with AsyncSessionLocal() as session:
        admin = User(
            id=str(uuid.uuid4()),
            email=f"fulfil{uuid.uuid4().hex[:8]}@test.in",
            full_name="Fulfilment Admin",
            role="admin",
            is_active=True,
        )
        session.add(admin)
        await session.commit()
        return {"Authorization": f"Bearer {create_access_token(admin.id, 'admin')}"}


async def _seed_product(stock: int = 40) -> str:
    async with AsyncSessionLocal() as session:
        warehouse = (await session.execute(select(Warehouse).order_by(Warehouse.created_at))).scalars().first()
        if not warehouse:
            warehouse = Warehouse(
                id=str(uuid.uuid4()), name="Fulfil Hub", code=f"FUL{uuid.uuid4().hex[:4].upper()}",
                address_line="x", city="Bengaluru", state="Karnataka", pincode="560001",
            )
            session.add(warehouse)
            await session.flush()
        product = Product(
            id=str(uuid.uuid4()),
            name="Fulfilment Kit",
            slug=f"fulfilment-kit-{uuid.uuid4().hex[:8]}",
            sku=f"FUL-{uuid.uuid4().hex[:8].upper()}",
            price=Decimal("599.00"),
            mrp=Decimal("699.00"),
            gst_rate=Decimal("12.00"),
            hsn_code="30065000",
            weight_grams=750,
        )
        session.add(product)
        await session.flush()
        session.add(
            Inventory(
                id=str(uuid.uuid4()), product_id=product.id, warehouse_id=warehouse.id,
                quantity_on_hand=stock, quantity_reserved=0, reorder_level=5,
            )
        )
        await session.commit()
        return product.id


async def _customer(client: AsyncClient, tag: str) -> dict:
    email = f"{tag}-{uuid.uuid4().hex[:8]}@test.in"
    await client.post("/api/v1/auth/register", json={"email": email, "password": "Test@12345", "full_name": "Test Buyer"})
    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": "Test@12345"})
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}, email


async def _place_order(client: AsyncClient, product_id: str, *, payment: str, tag: str, quantity: int = 1):
    headers, email = await _customer(client, tag)
    guest = {"X-Guest-Token": f"{tag}-{uuid.uuid4().hex[:8]}"}
    added = await client.post(
        "/api/v1/cart/items",
        json={"product_id": product_id, "quantity": quantity},
        headers={**headers, **guest},
    )
    assert added.status_code == 200, added.text
    placed = await client.post(
        "/api/v1/checkout/order",
        json={
            "address": ADDRESS,
            "delivery_method": "standard",
            "payment_method": payment,
            "guest_email": email,
        },
        headers={**headers, **guest},
    )
    assert placed.status_code == 201, placed.text
    return placed.json(), headers


class TestShipments:
    async def test_full_shipment_lifecycle(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, customer = await _place_order(client, product_id, payment="upi", tag="ship")
        order_id = order["id"]

        # Prepaid, but the payment has not been captured yet -> refuse to ship.
        early = await client.post(f"/api/v1/admin/orders/{order_id}/shipments", json={}, headers=admin)
        assert early.status_code == 400
        assert "payment" in early.json()["detail"].lower()

        done = await client.post(f"/api/v1/payments/mock/complete?order_id={order_id}", headers=customer)
        assert done.status_code == 200, done.text

        detail = await client.get(f"/api/v1/admin/orders/{order_id}", headers=admin)
        assert detail.status_code == 200, detail.text
        body = detail.json()
        assert body["order"]["status"] == "payment_confirmed"
        assert body["allowed_actions"]["can_ship"] is True
        assert body["money"]["paid"] == body["order"]["total"]
        assert body["customer"]["email"]

        booked = await client.post(f"/api/v1/admin/orders/{order_id}/shipments", json={}, headers=admin)
        assert booked.status_code == 201, booked.text
        shipment = booked.json()["shipment"]
        assert shipment["awb"]
        assert shipment["is_mock"] is True
        assert booked.json()["order_status"] == "shipped"
        shipment_id = shipment["id"]

        # One forward shipment per order.
        duplicate = await client.post(f"/api/v1/admin/orders/{order_id}/shipments", json={}, headers=admin)
        assert duplicate.status_code == 400

        pickup = await client.post(f"/api/v1/admin/shipments/{shipment_id}/pickup", headers=admin)
        assert pickup.status_code == 200, pickup.text
        assert pickup.json()["status"] == "pickup_scheduled"
        assert pickup.json()["pickup_scheduled_at"]

        tracking = await client.post(f"/api/v1/admin/shipments/{shipment_id}/refresh-tracking", headers=admin)
        assert tracking.status_code == 200, tracking.text
        assert tracking.json()["added"] >= 1
        assert tracking.json()["order_status"] in {"shipped", "in_transit", "out_for_delivery", "delivered"}

        refreshed = await client.get(f"/api/v1/admin/orders/{order_id}", headers=admin)
        payload = refreshed.json()
        assert payload["shipments"][0]["tracking_events"]
        assert any(h["to_status"] == "shipped" for h in payload["status_history"])

        label = await client.post(f"/api/v1/admin/shipments/{shipment_id}/label", headers=admin)
        assert label.status_code in (200, 400)  # mock adapters return a label URL

        cancelled = await client.post(f"/api/v1/admin/shipments/{shipment_id}/cancel", headers=admin)
        assert cancelled.status_code == 200, cancelled.text
        assert cancelled.json()["status"] == "cancelled"

    async def test_disabled_quoted_courier_falls_back(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, customer = await _place_order(client, product_id, payment="cod", tag="fallback")
        await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)

        detail = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()
        quoted = detail["order"]["courier_provider"]
        assert quoted

        try:
            disabled = await client.put(f"/api/v1/admin/couriers/{quoted}", json={"enabled": False}, headers=admin)
            assert disabled.status_code == 200

            explicit = await client.post(
                f"/api/v1/admin/orders/{order['id']}/shipments",
                json={"provider_code": quoted},
                headers=admin,
            )
            assert explicit.status_code == 400
            assert "switched off" in explicit.json()["detail"].lower()

            # Without an explicit courier the service picks an enabled provider.
            fallback = await client.post(f"/api/v1/admin/orders/{order['id']}/shipments", json={}, headers=admin)
            assert fallback.status_code == 201, fallback.text
            assert fallback.json()["shipment"]["provider_code"] != quoted or quoted == "inhouse"
        finally:
            await client.put(f"/api/v1/admin/couriers/{quoted}", json={"enabled": True}, headers=admin)

    async def test_disabled_couriers_block_shipments(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, customer = await _place_order(client, product_id, payment="cod", tag="nocourier")
        await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)

        couriers = (await client.get("/api/v1/admin/couriers", headers=admin)).json()
        codes = [row["code"] for row in couriers]
        try:
            for code in codes:
                resp = await client.put(f"/api/v1/admin/couriers/{code}", json={"enabled": False}, headers=admin)
                assert resp.status_code == 200, resp.text
            blocked = await client.post(f"/api/v1/admin/orders/{order['id']}/shipments", json={}, headers=admin)
            assert blocked.status_code == 400
            assert "no courier" in blocked.json()["detail"].lower()
        finally:
            for code in codes:
                await client.put(f"/api/v1/admin/couriers/{code}", json={"enabled": True}, headers=admin)


class TestRefunds:
    async def test_partial_then_full_refund(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, customer = await _place_order(client, product_id, payment="upi", tag="refund")
        order_id = order["id"]
        await client.post(f"/api/v1/payments/mock/complete?order_id={order_id}", headers=customer)

        first = await client.post(
            f"/api/v1/admin/orders/{order_id}/refunds",
            json={"amount": "50.00", "reason": "Damaged item"},
            headers=admin,
        )
        assert first.status_code == 201, first.text
        assert first.json()["status"] == "processed"
        assert first.json()["is_mock"] is True
        assert first.json()["provider_refund_id"]

        summary = first.json()["summary"]
        assert Decimal(summary["refunded"]) == Decimal("50.00")

        rest = await client.post(
            f"/api/v1/admin/orders/{order_id}/refunds",
            json={"reason": "Customer return"},
            headers=admin,
        )
        assert rest.status_code == 201, rest.text
        assert Decimal(rest.json()["summary"]["refunded"]) == Decimal(rest.json()["summary"]["paid"])
        assert Decimal(rest.json()["summary"]["refundable"]) == Decimal("0.00")

        overflow = await client.post(
            f"/api/v1/admin/orders/{order_id}/refunds",
            json={"amount": "1.00"},
            headers=admin,
        )
        assert overflow.status_code == 400

        async with AsyncSessionLocal() as session:
            payment = (await session.execute(select(Payment).where(Payment.order_id == order_id))).scalars().first()
            assert payment.status == PaymentStatus.REFUNDED.value

        listed = await client.get(f"/api/v1/admin/orders/{order_id}/refunds", headers=admin)
        assert listed.status_code == 200
        assert len(listed.json()["items"]) == 2

    async def test_refund_requires_captured_payment_unless_manual(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, _ = await _place_order(client, product_id, payment="cod", tag="codrefund")

        auto = await client.post(
            f"/api/v1/admin/orders/{order['id']}/refunds", json={"amount": "10.00"}, headers=admin
        )
        assert auto.status_code == 400
        assert "manual" in auto.json()["detail"].lower()

        manual = await client.post(
            f"/api/v1/admin/orders/{order['id']}/refunds",
            json={"amount": "10.00", "reason": "Cash refund", "manual": True},
            headers=admin,
        )
        assert manual.status_code == 201, manual.text
        assert manual.json()["provider"] == "manual"
        assert manual.json()["is_mock"] is False

    async def test_amount_validation(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, customer = await _place_order(client, product_id, payment="upi", tag="refundval")
        await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)

        zero = await client.post(
            f"/api/v1/admin/orders/{order['id']}/refunds", json={"amount": "0"}, headers=admin
        )
        assert zero.status_code == 400
        too_much = await client.post(
            f"/api/v1/admin/orders/{order['id']}/refunds", json={"amount": "999999"}, headers=admin
        )
        assert too_much.status_code == 400
        assert "exceed" in too_much.json()["detail"].lower()


class TestCancellation:
    async def test_cancel_unpaid_order_releases_reservation(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product(stock=20)
        order, _ = await _place_order(client, product_id, payment="cod", tag="cancelcod")

        result = await client.post(
            f"/api/v1/admin/orders/{order['id']}/cancel",
            json={"reason": "Customer changed their mind"},
            headers=admin,
        )
        assert result.status_code == 200, result.text
        assert result.json()["status"] == "cancelled"
        assert result.json()["released"] == 1
        assert result.json()["restocked"] == 0

    async def test_cancel_paid_order_restocks(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product(stock=20)
        order, customer = await _place_order(client, product_id, payment="upi", tag="cancelpaid")
        await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)

        async with AsyncSessionLocal() as session:
            before = (
                await session.execute(select(Inventory).where(Inventory.product_id == product_id))
            ).scalars().first()
            on_hand_before = before.quantity_on_hand

        result = await client.post(
            f"/api/v1/admin/orders/{order['id']}/cancel",
            json={"reason": "Out of stock at warehouse", "restock": True},
            headers=admin,
        )
        assert result.status_code == 200, result.text
        assert result.json()["restocked"] == 1

        async with AsyncSessionLocal() as session:
            after = (
                await session.execute(select(Inventory).where(Inventory.product_id == product_id))
            ).scalars().first()
            assert after.quantity_on_hand == on_hand_before + 1

        # Paid order can be cancelled with an automatic gateway refund in one call.
        assert result.json()["refund"] is None

    async def test_cannot_cancel_twice_or_ship_after_cancel(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, _ = await _place_order(client, product_id, payment="cod", tag="canceldup")
        first = await client.post(
            f"/api/v1/admin/orders/{order['id']}/cancel", json={"reason": "duplicate test"}, headers=admin
        )
        assert first.status_code == 200
        second = await client.post(
            f"/api/v1/admin/orders/{order['id']}/cancel", json={"reason": "duplicate test"}, headers=admin
        )
        assert second.status_code == 400

    async def test_cancel_requires_reason(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, _ = await _place_order(client, product_id, payment="cod", tag="cancelreason")
        resp = await client.post(f"/api/v1/admin/orders/{order['id']}/cancel", json={}, headers=admin)
        assert resp.status_code == 422


class TestInvoices:
    async def test_invoice_number_is_stable_and_totals_reconcile(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, customer = await _place_order(client, product_id, payment="upi", tag="invoice", quantity=2)
        await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)

        first = await client.get(f"/api/v1/admin/orders/{order['id']}/invoice", headers=admin)
        assert first.status_code == 200, first.text
        invoice = first.json()
        assert re.fullmatch(r"FAP/\d{4}-\d{2}/\d{5}", invoice["invoice_number"])
        assert invoice["totals"]["grand_total"] == order["total"]
        assert invoice["seller"]["name"]
        assert invoice["items"][0]["hsn_code"] == "30065000"
        assert invoice["items"][0]["taxable_value"]
        assert "Rupees" in invoice["amount_in_words"]

        # Sum of taxable + tax + charges + round-off reconciles to the order total.
        totals = invoice["totals"]
        computed = (
            Decimal(totals["taxable_value"])
            + Decimal(totals["cgst"])
            + Decimal(totals["sgst"])
            + Decimal(totals["igst"])
            + Decimal(totals["shipping"])
            + Decimal(totals["cod_fee"])
            + Decimal(totals["round_off"])
        )
        assert computed == Decimal(totals["grand_total"])

        again = await client.get(f"/api/v1/admin/orders/{order['id']}/invoice", headers=admin)
        assert again.json()["invoice_number"] == invoice["invoice_number"]

        html = await client.get(f"/api/v1/admin/orders/{order['id']}/invoice.html", headers=admin)
        assert html.status_code == 200
        assert "Tax Invoice" in html.text
        assert invoice["invoice_number"] in html.text
        assert "₹" in html.text

    async def test_invoice_numbers_increment(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        numbers = []
        for tag in ("invseq1", "invseq2"):
            order, customer = await _place_order(client, product_id, payment="upi", tag=tag)
            await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)
            invoice = (await client.get(f"/api/v1/admin/orders/{order['id']}/invoice", headers=admin)).json()
            numbers.append(int(invoice["invoice_number"].rsplit("/", 1)[1]))
        assert numbers[1] == numbers[0] + 1

    async def test_invoice_settings_roundtrip(self, client: AsyncClient):
        admin = await _admin_headers()
        current = await client.get("/api/v1/admin/invoice-settings", headers=admin)
        assert current.status_code == 200, current.text
        assert any(field["key"] == "seller_gstin" for field in current.json()["fields"])

        updated = await client.put(
            "/api/v1/admin/invoice-settings",
            json={"values": {"seller_gstin": "29ABCDE1234F1Z5", "seller_state": "Karnataka"}},
            headers=admin,
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["values"]["seller_gstin"] == "29ABCDE1234F1Z5"

        bad = await client.put(
            "/api/v1/admin/invoice-settings", json={"values": {"not_a_setting": "x"}}, headers=admin
        )
        assert bad.status_code == 422

    async def test_invoice_requires_admin(self, client: AsyncClient):
        resp = await client.get(f"/api/v1/admin/orders/{uuid.uuid4()}/invoice")
        assert resp.status_code == 401


class TestFulfilmentGuards:
    async def test_order_detail_404(self, client: AsyncClient):
        admin = await _admin_headers()
        resp = await client.get(f"/api/v1/admin/orders/{uuid.uuid4()}", headers=admin)
        assert resp.status_code == 404

    async def test_requires_admin(self, client: AsyncClient):
        assert (await client.get(f"/api/v1/admin/orders/{uuid.uuid4()}")).status_code == 401
        assert (await client.post(f"/api/v1/admin/shipments/{uuid.uuid4()}/pickup")).status_code == 401

    async def test_shipment_unknown_order(self, client: AsyncClient):
        admin = await _admin_headers()
        resp = await client.post(f"/api/v1/admin/orders/{uuid.uuid4()}/shipments", json={}, headers=admin)
        assert resp.status_code == 404


class TestReports:
    async def test_sales_report_reconciles(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, customer = await _place_order(client, product_id, payment="upi", tag="report", quantity=2)
        await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)

        report = await client.get("/api/v1/admin/reports/sales", params={"days": 30}, headers=admin)
        assert report.status_code == 200, report.text
        body = report.json()

        assert Decimal(body["totals"]["revenue"]) >= Decimal(order["total"])
        today = datetime.now(timezone.utc).date().isoformat()
        bucket = next(row for row in body["daily"] if row["date"] == today)
        assert Decimal(bucket["revenue"]) >= Decimal(order["total"])
        assert body["by_payment_method"] and all(row["orders"] >= 1 for row in body["by_payment_method"])
        assert body["top_products"] and all(row["units"] >= 1 for row in body["top_products"])
        assert Decimal(body["totals"]["net_revenue"]) <= Decimal(body["totals"]["revenue"])
        assert body["totals"]["units"] >= 2

    async def test_gst_report_matches_invoice(self, client: AsyncClient):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, customer = await _place_order(client, product_id, payment="upi", tag="gstrep")
        await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)

        invoice = (await client.get(f"/api/v1/admin/orders/{order['id']}/invoice", headers=admin)).json()
        month = invoice["invoice_date"][:7]

        report = await client.get("/api/v1/admin/reports/gst", params={"month": month}, headers=admin)
        assert report.status_code == 200, report.text
        body = report.json()
        assert body["month"] == month
        assert Decimal(body["totals"]["tax"]) >= Decimal(invoice["totals"]["total_tax"])
        assert Decimal(body["totals"]["taxable_value"]) >= Decimal(invoice["totals"]["taxable_value"])
        rate = next((row for row in body["by_rate"] if row["rate"] == "12.00"), None)
        assert rate is not None
        assert Decimal(rate["cgst"]) + Decimal(rate["sgst"]) + Decimal(rate["igst"]) == Decimal(rate["tax"])
        assert body["orders"] >= 1

    async def test_bad_month_and_auth(self, client: AsyncClient):
        admin = await _admin_headers()
        bad = await client.get("/api/v1/admin/reports/gst", params={"month": "2026-13"}, headers=admin)
        assert bad.status_code == 422
        assert (await client.get("/api/v1/admin/reports/sales")).status_code == 401
        assert (await client.get("/api/v1/admin/reports/gst")).status_code == 401


class TestDeliveryPartnerAssignment:
    async def _paid_order(self, client: AsyncClient, tag: str = "assign"):
        admin = await _admin_headers()
        product_id = await _seed_product()
        order, customer = await _place_order(client, product_id, payment="upi", tag=tag)
        done = await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)
        assert done.status_code == 200, done.text
        return admin, order

    async def test_assign_partner_and_tracking_id(self, client: AsyncClient):
        admin, order = await self._paid_order(client)
        order_id = order["id"]

        assigned = await client.post(
            f"/api/v1/admin/orders/{order_id}/assignment",
            json={"courier_provider": "delhivery", "awb": "AWB123456789"},
            headers=admin,
        )
        assert assigned.status_code == 200, assigned.text
        body = assigned.json()
        assert body["courier_provider"] == "delhivery"
        assert body["courier_name"] == "Delhivery"
        assert body["awb"] == "AWB123456789"
        assert body["tracking_url"].endswith("AWB123456789")
        assert body["status"] == "payment_confirmed"  # unchanged without an explicit status

        detail = (await client.get(f"/api/v1/admin/orders/{order_id}", headers=admin)).json()
        assert detail["order"]["courier_provider"] == "delhivery"
        assert detail["order"]["awb"] == "AWB123456789"
        assert detail["order"]["tracking_url"].startswith("https://")
        assert detail["order"]["track_url"] == f"/track?order_id={order_id}"
        assert any("Delivery partner assigned" in (row["note"] or "") for row in detail["status_history"])

    async def test_assign_with_status_advance_and_eta(self, client: AsyncClient):
        admin, order = await self._paid_order(client, tag="assignstatus")
        resp = await client.post(
            f"/api/v1/admin/orders/{order['id']}/assignment",
            json={
                "courier_provider": "inhouse",
                "awb": "RIDER-42",
                "status": "shipped",
                "estimated_delivery": "2026-10-25",
            },
            headers=admin,
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["status"] == "shipped"
        assert resp.json()["estimated_delivery"].startswith("2026-10-25")
        assert resp.json()["courier_name"] == "In-house rider"

        detail = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()
        assert any(row["to_status"] == "shipped" for row in detail["status_history"])
        # A custom partner has no public tracking template.
        assert resp.json()["tracking_url"] is None

    async def test_assignment_validation(self, client: AsyncClient):
        admin, order = await self._paid_order(client, tag="assignbad")
        missing = await client.post(
            f"/api/v1/admin/orders/{order['id']}/assignment", json={"awb": "X"}, headers=admin
        )
        assert missing.status_code == 422
        bad_status = await client.post(
            f"/api/v1/admin/orders/{order['id']}/assignment",
            json={"courier_provider": "delhivery", "status": "teleported"},
            headers=admin,
        )
        assert bad_status.status_code == 422
        bad_eta = await client.post(
            f"/api/v1/admin/orders/{order['id']}/assignment",
            json={"courier_provider": "delhivery", "estimated_delivery": "next tuesday"},
            headers=admin,
        )
        assert bad_eta.status_code == 422
        assert (await client.post(f"/api/v1/admin/orders/{uuid.uuid4()}/assignment", json={"courier_provider": "x"})).status_code in (401, 403)

    async def test_status_update_can_carry_partner_and_awb(self, client: AsyncClient):
        admin, order = await self._paid_order(client, tag="statuspartner")
        resp = await client.post(
            f"/api/v1/admin/orders/{order['id']}/status",
            json={"status": "shipped", "courier_provider": "shiprocket", "awb": "SR99887766"},
            headers=admin,
        )
        assert resp.status_code == 200, resp.text
        detail = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()
        assert detail["order"]["status"] == "shipped"
        assert detail["order"]["courier_provider"] == "shiprocket"
        assert detail["order"]["awb"] == "SR99887766"
        assert detail["order"]["tracking_url"].startswith("https://shiprocket.co/tracking/")
