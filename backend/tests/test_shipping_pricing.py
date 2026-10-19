"""Authoritative tests for the FREE-delivery-above-₹400 business rule.

These encode the mandated behaviour:
  * subtotal STRICTLY GREATER than ₹400  -> customer charge ₹0
  * subtotal ₹400 or below               -> actual courier cost charged
  * ₹400 exactly does NOT qualify (needs ₹0.01 more)
  * store pickup always free
  * courier cost is tracked separately and never drives eligibility
"""

from decimal import Decimal

from app.modules.shipping.pricing import CartLine, QuoteCandidate, ShippingPricingService


def _line(price: str, qty: int = 1) -> CartLine:
    return CartLine(product_id="p", quantity=qty, unit_price=Decimal(price), weight_grams=500)


def _quote(rate: str, name="Mock Courier") -> QuoteCandidate:
    return QuoteCandidate(provider_code="mock", courier_name=name, provider_rate=Decimal(rate), eta_days=3, quote_ref="q1")


class TestEligibilityBoundary:
    def setup_method(self):
        self.svc = ShippingPricingService()

    def test_199_not_eligible(self):
        assert not self.svc.is_free_shipping_eligible(Decimal("199"))

    def test_400_exact_not_eligible(self):
        # Strictly-greater-than: exactly ₹400 does NOT qualify.
        assert not self.svc.is_free_shipping_eligible(Decimal("400"))

    def test_400_01_eligible(self):
        assert self.svc.is_free_shipping_eligible(Decimal("400.01"))

    def test_401_eligible(self):
        assert self.svc.is_free_shipping_eligible(Decimal("401"))

    def test_amount_to_free_at_400_is_one_paisa(self):
        assert self.svc.amount_to_free_shipping(Decimal("400")) == Decimal("0.01")

    def test_amount_to_free_at_199(self):
        assert self.svc.amount_to_free_shipping(Decimal("199")) == Decimal("201.01")

    def test_amount_to_free_none_when_qualified(self):
        assert self.svc.amount_to_free_shipping(Decimal("401")) is None


class TestPricingWithQuotes:
    def setup_method(self):
        self.svc = ShippingPricingService()

    def test_below_threshold_charges_courier_cost(self):
        result = self.svc.price(
            lines=[_line("199")],
            delivery_method="standard",
            destination_pincode="122015",
            quotes=[_quote("45")],
        )
        assert result.serviceable
        assert result.customer_shipping_charge == Decimal("45.00")
        assert not result.free_shipping_applied

    def test_exactly_400_charges_courier_cost(self):
        result = self.svc.price(
            lines=[_line("200", 2)],
            delivery_method="standard",
            destination_pincode="122015",
            quotes=[_quote("70")],
        )
        assert result.customer_shipping_charge == Decimal("70.00")
        assert not result.free_shipping_applied
        assert result.amount_to_free_shipping == Decimal("0.01")

    def test_401_is_free(self):
        result = self.svc.price(
            lines=[_line("401")],
            delivery_method="standard",
            destination_pincode="122015",
            quotes=[_quote("70")],
        )
        assert result.customer_shipping_charge == Decimal("0.00")
        assert result.free_shipping_applied
        # Courier cost still recorded; the subsidy is the difference.
        assert result.courier_cost == Decimal("70.00")
        assert result.merchant_subsidy == Decimal("70.00")

    def test_free_shipping_subsidy_visible(self):
        result = self.svc.price(
            lines=[_line("999")],
            delivery_method="standard",
            destination_pincode="122015",
            quotes=[_quote("120")],
        )
        assert result.customer_shipping_charge == Decimal("0.00")
        assert result.merchant_subsidy == Decimal("120.00")

    def test_store_pickup_always_free(self):
        result = self.svc.price(
            lines=[_line("100")],
            delivery_method="store_pickup",
            destination_pincode="122015",
            quotes=[_quote("999")],
        )
        assert result.serviceable
        assert result.customer_shipping_charge == Decimal("0.00")
        assert result.courier_cost == Decimal("0.00")

    def test_unserviceable_when_no_quotes(self):
        result = self.svc.price(
            lines=[_line("500")],
            delivery_method="standard",
            destination_pincode="000000",
            quotes=[],
        )
        assert not result.serviceable
        assert result.reason == "no_serviceable_courier"

    def test_product_discount_reduces_eligible_subtotal(self):
        # ₹450 price with ₹60 product discount -> ₹390 eligible -> NOT free.
        line = CartLine(product_id="p", quantity=1, unit_price=Decimal("450"), product_discount=Decimal("60"))
        result = self.svc.price(
            lines=[line],
            delivery_method="standard",
            destination_pincode="122015",
            quotes=[_quote("55")],
        )
        assert not result.free_shipping_applied
        assert result.customer_shipping_charge == Decimal("55.00")

    def test_shipping_coupon_caps_charge_but_not_below_zero(self):
        result = self.svc.price(
            lines=[_line("250")],
            delivery_method="standard",
            destination_pincode="122015",
            quotes=[_quote("45")],
            coupon_shipping_discount=Decimal("100"),
        )
        # A ₹100 shipping coupon more than covers the ₹45 courier cost.
        assert result.customer_shipping_charge == Decimal("0.00")
        # The merchant still pays the courier the full ₹45.
        assert result.merchant_subsidy == Decimal("45.00")

    def test_selects_cheapest_serviceable_quote(self):
        result = self.svc.price(
            lines=[_line("100")],
            delivery_method="standard",
            destination_pincode="122015",
            quotes=[_quote("90", "Expensive"), _quote("45", "Cheap"), _quote("70", "Mid")],
        )
        assert result.courier_name == "Cheap"
        assert result.customer_shipping_charge == Decimal("45.00")


class TestEligibleSubtotal:
    def setup_method(self):
        self.svc = ShippingPricingService()

    def test_multi_line_subtotal(self):
        lines = [_line("150", 2), _line("100", 1)]  # 300 + 100 = 400
        assert self.svc.eligible_subtotal(lines) == Decimal("400.00")

    def test_weight_accumulates(self):
        lines = [_line("100", 3)]  # 500g * 3 = 1500
        assert self.svc.total_weight_grams(lines) == 1500
