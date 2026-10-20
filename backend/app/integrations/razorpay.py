"""Razorpay payment gateway integration.

Handles order creation, server-side signature verification, webhook signature
verification, and refunds. When ``settings.use_mock_payments`` is true (default in
development) a deterministic in-memory mock is used so the full checkout flow
works without live Razorpay credentials — every mock object is flagged
``is_mock`` and surfaced as such. Signature verification uses the same HMAC-SHA256
algorithm Razorpay uses, so it is exercised identically in both modes.
"""

from __future__ import annotations

import hashlib
import hmac
from dataclasses import dataclass
from decimal import Decimal
from uuid import uuid4

from app.core.config import settings


@dataclass
class RazorpayOrder:
    id: str
    amount: Decimal  # rupees
    currency: str
    receipt: str
    status: str
    is_mock: bool = False


@dataclass
class RazorpayRefund:
    """A refund returned by the gateway.

    ``status`` mirrors Razorpay's value (``pending`` / ``processed`` /
    ``failed``). Live refunds can start as ``pending`` and settle later through
    a ``refund.processed`` webhook, so the caller must not assume success.
    """

    id: str
    status: str
    amount: Decimal  # rupees
    is_mock: bool = False


class PaymentGateway:
    """Thin wrapper over Razorpay with a mock fallback."""

    def __init__(self, force_mock: bool | None = None):
        self.use_mock = settings.use_mock_payments if force_mock is None else force_mock

    # ------------------------------------------------------------- signatures
    @staticmethod
    def verify_payment_signature(order_id: str, payment_id: str, signature: str, key_secret: str) -> bool:
        """Verify Razorpay checkout payment signature (HMAC-SHA256).

        payload = order_id + '|' + payment_id, signed with the key secret.
        Comparison is constant-time.
        """
        payload = f"{order_id}|{payment_id}".encode()
        expected = hmac.new(key_secret.encode(), payload, hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, signature)

    @staticmethod
    def verify_webhook_signature(body: bytes, signature: str, webhook_secret: str) -> bool:
        """Verify a Razorpay webhook HMAC signature over the raw request body."""
        if not webhook_secret:
            return False
        expected = hmac.new(webhook_secret.encode(), body, hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, signature)

    @staticmethod
    def compute_signature(order_id: str, payment_id: str, key_secret: str) -> str:
        """Produce a valid signature (used by mock mode + tests)."""
        payload = f"{order_id}|{payment_id}".encode()
        return hmac.new(key_secret.encode(), payload, hashlib.sha256).hexdigest()

    # ------------------------------------------------------------- operations
    async def create_order(self, amount: Decimal, receipt: str, currency: str = "INR") -> RazorpayOrder:
        if self.use_mock:
            return RazorpayOrder(
                id=f"order_mock_{uuid4().hex[:16]}",
                amount=amount,
                currency=currency,
                receipt=receipt,
                status="created",
                is_mock=True,
            )
        # Live path uses the razorpay SDK (imported lazily so dev works w/o creds).
        import razorpay

        client = razorpay.Client(auth=(settings.razorpay_key_id, settings.razorpay_key_secret))
        resp = client.order.create(
            {
                "amount": int(amount * 100),  # paise
                "currency": currency,
                "receipt": receipt,
                "payment_capture": 1,
            }
        )
        return RazorpayOrder(
            id=resp["id"],
            amount=amount,
            currency=currency,
            receipt=receipt,
            status=resp.get("status", "created"),
            is_mock=False,
        )

    async def capture_payment(self, payment_id: str, amount: Decimal) -> bool:
        if self.use_mock:
            return True
        import razorpay

        client = razorpay.Client(auth=(settings.razorpay_key_id, settings.razorpay_key_secret))
        client.payment.capture(payment_id, int(amount * 100))
        return True

    async def create_refund(self, payment_id: str, amount: Decimal) -> RazorpayRefund | None:
        if self.use_mock:
            return RazorpayRefund(
                id=f"rfnd_mock_{uuid4().hex[:16]}",
                status="processed",
                amount=amount,
                is_mock=True,
            )
        import razorpay

        client = razorpay.Client(auth=(settings.razorpay_key_id, settings.razorpay_key_secret))
        resp = client.payment.refund(payment_id, int(amount * 100))
        if not resp.get("id"):
            return None
        return RazorpayRefund(
            id=resp["id"],
            status=str(resp.get("status") or "pending").lower(),
            amount=Decimal(str(resp.get("amount", int(amount * 100)))) / 100,
            is_mock=False,
        )
