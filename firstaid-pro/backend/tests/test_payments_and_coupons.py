"""Tests for Razorpay signature + webhook verification and coupon math."""

import hashlib
import hmac
from decimal import Decimal

from app.integrations.razorpay import PaymentGateway
from app.models.marketing import Coupon
from app.modules.coupons.service import CouponService


class TestRazorpaySignatures:
    secret = "razorpay_test_secret"

    def test_valid_payment_signature(self):
        order_id = "order_ABC123"
        payment_id = "pay_XYZ789"
        sig = PaymentGateway.compute_signature(order_id, payment_id, self.secret)
        assert PaymentGateway.verify_payment_signature(order_id, payment_id, sig, self.secret)

    def test_invalid_payment_signature_rejected(self):
        order_id = "order_ABC123"
        payment_id = "pay_XYZ789"
        forged = hmac.new(self.secret.encode(), f"{order_id}|{other(payment_id)}".encode(), hashlib.sha256).hexdigest()
        assert not PaymentGateway.verify_payment_signature(order_id, payment_id, forged, self.secret)

    def test_tampered_order_id_rejected(self):
        payment_id = "pay_XYZ789"
        sig = PaymentGateway.compute_signature("order_LEGIT", payment_id, self.secret)
        assert not PaymentGateway.verify_payment_signature("order_TAMPERED", payment_id, sig, self.secret)

    def test_webhook_signature_valid(self):
        body = b'{"event":"payment.captured","id":"evt_1"}'
        sig = hmac.new(self.secret.encode(), body, hashlib.sha256).hexdigest()
        assert PaymentGateway.verify_webhook_signature(body, sig, self.secret)

    def test_webhook_signature_invalid(self):
        body = b'{"event":"payment.captured"}'
        sig = hmac.new(self.secret.encode(), b"tampered", hashlib.sha256).hexdigest()
        assert not PaymentGateway.verify_webhook_signature(body, sig, self.secret)

    def test_webhook_no_secret_rejected(self):
        body = b"{}"
        assert not PaymentGateway.verify_webhook_signature(body, "anything", "")


def other(x: str) -> str:
    return x + "tamper"


def _coupon(**kw) -> Coupon:
    base = dict(id="c", code="X", discount_type="percentage", discount_value=Decimal("10"), min_order_amount=Decimal("0"), is_active=True)
    base.update(kw)
    return Coupon(**base)


class TestCouponMath:
    def test_percentage_discount(self):
        c = _coupon(discount_value=Decimal("10"))
        assert CouponService.discount_for(c, Decimal("1000")) == Decimal("100.00")

    def test_percentage_capped_by_max(self):
        c = _coupon(discount_value=Decimal("50"), max_discount_amount=Decimal("200"))
        assert CouponService.discount_for(c, Decimal("1000")) == Decimal("200.00")

    def test_flat_discount(self):
        c = _coupon(discount_type="flat", discount_value=Decimal("50"))
        assert CouponService.discount_for(c, Decimal("500")) == Decimal("50.00")

    def test_flat_discount_capped_at_subtotal(self):
        c = _coupon(discount_type="flat", discount_value=Decimal("500"))
        assert CouponService.discount_for(c, Decimal("200")) == Decimal("200.00")

    def test_min_order_not_met(self):
        c = _coupon(min_order_amount=Decimal("500"))
        assert CouponService.discount_for(c, Decimal("300")) == Decimal("0.00")

    def test_inactive_coupon_zero(self):
        c = _coupon(is_active=False)
        assert CouponService.discount_for(c, Decimal("1000")) == Decimal("0.00")
