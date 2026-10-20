"""Payment gateway webhook tests — captures, failures and refund settlement.

Razorpay signs every webhook with the webhook secret over the raw body, so the
tests build real HMAC signatures (the same code path production uses) instead of
bypassing verification.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from decimal import Decimal

from httpx import AsyncClient

from test_fulfilment import _admin_headers, _place_order, _seed_product

WEBHOOK_SECRET = "test-webhook-secret"


def _sign(body: bytes, secret: str = WEBHOOK_SECRET) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


async def _post_event(client: AsyncClient, payload: dict, *, secret: str = WEBHOOK_SECRET, event_id: str | None = None):
    event = {"id": event_id or f"evt_{uuid.uuid4().hex[:12]}", **payload}
    body = json.dumps(event).encode()
    return await client.post(
        "/api/v1/payments/webhook",
        content=body,
        headers={
            "Content-Type": "application/json",
            "X-Razorpay-Signature": _sign(body, secret),
        },
    )


def _payment_event(etype: str, entity: dict) -> dict:
    return {"event": etype, "payload": {"payment": {"entity": entity}}}


def _refund_event(etype: str, entity: dict) -> dict:
    return {"event": etype, "payload": {"refund": {"entity": entity}}}


def _paise(amount) -> int:
    return int((Decimal(str(amount)) * 100).quantize(Decimal("1")))


async def _pending_payment_order(client: AsyncClient, tag: str):
    """Place an online order and create the gateway order, but do not pay."""
    admin = await _admin_headers()
    product_id = await _seed_product()
    order, customer = await _place_order(client, product_id, payment="upi", tag=tag)
    created = await client.post(f"/api/v1/payments/create-order?order_id={order['id']}", headers=customer)
    assert created.status_code == 200, created.text
    return admin, order, created.json()["razorpay_order_id"], customer


async def _paid_order(client: AsyncClient, tag: str):
    admin = await _admin_headers()
    product_id = await _seed_product()
    order, customer = await _place_order(client, product_id, payment="upi", tag=tag)
    done = await client.post(f"/api/v1/payments/mock/complete?order_id={order['id']}", headers=customer)
    assert done.status_code == 200, done.text
    detail = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()
    return admin, order, detail["payments"][0]


class TestPaymentWebhooks:
    async def test_capture_webhook_confirms_order_without_verify_call(self, client: AsyncClient):
        admin, order, rzp_order_id, _customer = await _pending_payment_order(client, "whcap")

        resp = await _post_event(
            client,
            _payment_event(
                "payment.captured",
                {
                    "entity": "payment",
                    "id": "pay_wh_capture1",
                    "order_id": rzp_order_id,
                    "amount": _paise(order["total"]),
                    "currency": "INR",
                    "status": "captured",
                    "method": "upi",
                },
            ),
        )
        assert resp.status_code == 200, resp.text
        assert resp.json() == {"status": "processed", "signature_valid": True}

        detail = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()
        assert detail["order"]["status"] == "payment_confirmed"
        payment = detail["payments"][0]
        assert payment["status"] == "captured"
        assert payment["provider_payment_id"] == "pay_wh_capture1"

    async def test_duplicate_event_is_ignored(self, client: AsyncClient):
        admin, order, rzp_order_id, _customer = await _pending_payment_order(client, "whdup")
        event_id = f"evt_{uuid.uuid4().hex[:12]}"
        payload = _payment_event(
            "payment.captured",
            {"entity": "payment", "id": "pay_wh_dup", "order_id": rzp_order_id, "method": "card"},
        )
        first = await _post_event(client, payload, event_id=event_id)
        assert first.status_code == 200
        second = await _post_event(client, payload, event_id=event_id)
        assert second.status_code == 200
        assert second.json()["status"] == "duplicate_ignored"

        detail = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()
        assert len(detail["payments"]) == 1

    async def test_invalid_signature_is_rejected(self, client: AsyncClient):
        admin, order, rzp_order_id, _customer = await _pending_payment_order(client, "whsig")
        resp = await _post_event(
            client,
            _payment_event(
                "payment.captured",
                {"entity": "payment", "id": "pay_forged", "order_id": rzp_order_id},
            ),
            secret="not-the-secret",
        )
        assert resp.status_code == 400
        assert resp.json()["status"] == "invalid_signature"

        detail = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()
        assert detail["order"]["status"] == "placed"
        assert detail["payments"][0]["status"] == "created"

    async def test_failed_payment_webhook(self, client: AsyncClient):
        admin, order, rzp_order_id, _customer = await _pending_payment_order(client, "whfail")
        resp = await _post_event(
            client,
            _payment_event(
                "payment.failed",
                {
                    "entity": "payment",
                    "id": "pay_wh_failed",
                    "order_id": rzp_order_id,
                    "error_description": "Card declined",
                },
            ),
        )
        assert resp.status_code == 200
        detail = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()
        payment = detail["payments"][0]
        assert payment["status"] == "failed"
        assert detail["order"]["status"] == "placed"


class TestRefundWebhooks:
    async def test_refund_processed_settles_a_pending_refund(self, client: AsyncClient):
        admin, order, payment = await _paid_order(client, "whrefund")
        # A refund raised through our API (mock gateways settle immediately).
        created = await client.post(
            f"/api/v1/admin/orders/{order['id']}/refunds",
            json={"amount": "100.00", "reason": "webhook test"},
            headers=admin,
        )
        assert created.status_code == 201, created.text
        refund = created.json()
        assert refund["status"] == "processed"
        payment_after = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()["payments"][0]
        assert payment_after["status"] == "partially_refunded"

        # The gateway later reports the refund (idempotent: it is already processed).
        ok = await _post_event(
            client,
            _refund_event(
                "refund.processed",
                {
                    "entity": "refund",
                    "id": refund["provider_refund_id"],
                    "payment_id": payment["provider_payment_id"],
                    "amount": 10000,
                    "status": "processed",
                },
            ),
        )
        assert ok.status_code == 200
        refunds = (await client.get(f"/api/v1/admin/orders/{order['id']}/refunds", headers=admin)).json()
        assert len(refunds["items"]) == 1
        assert refunds["items"][0]["status"] == "processed"

    async def test_failed_refund_releases_the_balance(self, client: AsyncClient):
        admin, order, payment = await _paid_order(client, "whreffail")
        created = (
            await client.post(
                f"/api/v1/admin/orders/{order['id']}/refunds",
                json={"amount": "50.00", "reason": "will fail"},
                headers=admin,
            )
        ).json()

        failed = await _post_event(
            client,
            _refund_event(
                "refund.failed",
                {
                    "entity": "refund",
                    "id": created["provider_refund_id"],
                    "payment_id": payment["provider_payment_id"],
                    "amount": 5000,
                    "status": "failed",
                },
            ),
        )
        assert failed.status_code == 200

        refunds = (await client.get(f"/api/v1/admin/orders/{order['id']}/refunds", headers=admin)).json()
        assert refunds["items"][0]["status"] == "failed"
        assert refunds["summary"]["refunded"] == "0.00"
        # Nothing is counted any more, so the payment is captured again.
        payments = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()["payments"]
        assert payments[0]["status"] == "captured"

    async def test_dashboard_refund_is_recorded_in_the_ledger(self, client: AsyncClient):
        admin, order, payment = await _paid_order(client, "whdash")
        resp = await _post_event(
            client,
            _refund_event(
                "refund.processed",
                {
                    "entity": "refund",
                    "id": "rfnd_dashboard_1",
                    "payment_id": payment["provider_payment_id"],
                    "amount": _paise(order["total"]),
                    "status": "processed",
                },
            ),
        )
        assert resp.status_code == 200

        refunds = (await client.get(f"/api/v1/admin/orders/{order['id']}/refunds", headers=admin)).json()
        assert len(refunds["items"]) == 1
        row = refunds["items"][0]
        assert row["provider_refund_id"] == "rfnd_dashboard_1"
        assert row["status"] == "processed"
        assert row["provider"] == "razorpay"
        assert row["reason"] == "Recorded from the payment gateway webhook"
        assert refunds["summary"]["refunded"] == refunds["summary"]["paid"]
        assert refunds["summary"]["refundable"] == "0.00"

        payments = (await client.get(f"/api/v1/admin/orders/{order['id']}", headers=admin)).json()["payments"]
        assert payments[0]["status"] == "refunded"

    async def test_unknown_refund_without_payment_is_ignored(self, client: AsyncClient):
        resp = await _post_event(
            client,
            _refund_event(
                "refund.processed",
                {"entity": "refund", "id": "rfnd_nobody", "payment_id": "pay_nobody", "amount": 1000},
            ),
        )
        assert resp.status_code == 200
        assert resp.json()["status"] == "processed"
