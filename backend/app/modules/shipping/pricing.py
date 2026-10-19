"""Authoritative server-side shipping price calculation.

This is the single source of truth for what a customer is charged for delivery.
The frontend never computes shipping or order totals — it only displays what this
service returns.

Core business rule (mandated):
    * Eligible product subtotal STRICTLY GREATER than ₹400  -> customer charge ₹0
    * Eligible subtotal ₹400 or less                        -> actual configured PIN-code fee
    * Store pickup                                           -> always ₹0
    * Serviceability is still validated even when the fee is ₹0
    * The courier's real cost is never used to decide eligibility — only the
      product subtotal after product-level discounts.

The rule is ADMIN-CONFIGURABLE at runtime (see app/modules/shipping/config.py):
    * `enabled=False` disables the promotion entirely — every delivery mode
      pays the courier fee; `amount_to_free_shipping` becomes None (no nudge).
    * The threshold itself comes from AdminSetting `free_shipping_threshold`
      (env `FREE_SHIPPING_THRESHOLD` is only the cold-start default).
This module stays pure/synchronous on purpose — services call
`apply_free_shipping_config(db, pricing)` before each authoritative quote.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal, ROUND_HALF_UP
from typing import Iterable

from app.core.config import settings

FREE_SHIPPING_THRESHOLD = Decimal(settings.free_shipping_threshold)
ZERO = Decimal("0.00")


def _d(value) -> Decimal:
    if isinstance(value, Decimal):
        return value
    return Decimal(str(value))


def _money(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


@dataclass
class CartLine:
    """A priced cart line used purely for shipping calculation."""

    product_id: str
    quantity: int
    unit_price: Decimal  # tax-inclusive selling price
    product_discount: Decimal = ZERO  # per-unit discount already applied
    weight_grams: int = 500
    requires_prescription: bool = False

    @property
    def eligible_subtotal(self) -> Decimal:
        """Line contribution toward the free-shipping threshold (after product discounts)."""
        effective_unit = _d(self.unit_price) - _d(self.product_discount)
        return _money(effective_unit * self.quantity)

    @property
    def total_weight_grams(self) -> int:
        return self.weight_grams * self.quantity


@dataclass
class QuoteCandidate:
    """A raw courier quote (the real cost to the merchant)."""

    provider_code: str
    courier_name: str
    provider_rate: Decimal  # what the courier charges us
    eta_days: int | None = None
    surcharge: Decimal = ZERO
    quote_ref: str | None = None
    serviceable: bool = True
    supports_cod: bool = False
    is_mock: bool = False


@dataclass
class ShippingPriceResult:
    delivery_method: str
    serviceable: bool
    customer_shipping_charge: Decimal
    courier_cost: Decimal | None
    merchant_subsidy: Decimal | None
    free_shipping_applied: bool
    free_shipping_eligible: bool
    amount_to_free_shipping: Decimal | None
    courier_name: str | None = None
    provider_code: str | None = None
    eta_days: int | None = None
    quote_ref: str | None = None
    reason: str | None = None
    breakdown: dict = field(default_factory=dict)


@dataclass(frozen=True)
class FreeShippingConfig:
    """Runtime configuration for the free-delivery promotion (admin-managed)."""

    enabled: bool = True
    threshold: Decimal = FREE_SHIPPING_THRESHOLD


class ShippingPricingService:
    """Computes the authoritative customer delivery charge.

    Dependency-injected so it can be unit-tested in isolation and swapped for
    provider-backed implementations without touching route handlers.
    """

    def __init__(self, threshold: Decimal | None = None, *, enabled: bool = True):
        self.threshold = _d(threshold) if threshold is not None else FREE_SHIPPING_THRESHOLD
        self.enabled = bool(enabled)

    # ------------------------------------------------------------------ utils
    def eligible_subtotal(self, lines: Iterable[CartLine]) -> Decimal:
        return _money(sum((line.eligible_subtotal for line in lines), ZERO))

    def total_weight_grams(self, lines: Iterable[CartLine]) -> int:
        return sum(line.total_weight_grams for line in lines)

    def amount_to_free_shipping(self, subtotal: Decimal) -> Decimal | None:
        """How much more the customer must add to unlock free delivery.

        The rule is strictly-greater-than ₹400, so a subtotal of exactly ₹400
        requires ₹0.01 more (not ₹0). Returns None when the promotion is
        disabled (there is nothing to unlock, so no nudge is shown).
        """
        if not self.enabled:
            return None
        subtotal = _d(subtotal)
        if subtotal > self.threshold:
            return None
        return _money(self.threshold - subtotal + Decimal("0.01"))

    def is_free_shipping_eligible(self, subtotal: Decimal) -> bool:
        if not self.enabled:
            return False
        return _d(subtotal) > self.threshold

    # --------------------------------------------------------------- main API
    def price(
        self,
        *,
        lines: Iterable[CartLine],
        delivery_method: str,
        destination_pincode: str,
        quotes: list[QuoteCandidate] | None = None,
        coupon_shipping_discount: Decimal = ZERO,
    ) -> ShippingPriceResult:
        """Return the authoritative shipping breakdown for a cart + destination.

        ``quotes`` are real courier quotes (provider cost to the merchant). When
        provided, the cheapest serviceable quote sets the courier cost and the
        ETA. When absent (e.g. store pickup, or providers unavailable), the
        courier cost is left as None and no price is invented.
        """
        lines = list(lines)
        subtotal = self.eligible_subtotal(lines)

        # Store pickup is always free and needs no courier.
        if delivery_method == "store_pickup":
            return ShippingPriceResult(
                delivery_method=delivery_method,
                serviceable=True,
                customer_shipping_charge=ZERO,
                courier_cost=ZERO,
                merchant_subsidy=ZERO,
                free_shipping_applied=False,
                free_shipping_eligible=True,
                amount_to_free_shipping=None,
                breakdown={
                    "eligible_subtotal": str(subtotal),
                    "threshold": str(self.threshold),
                    "free_shipping_enabled": self.enabled,
                    "note": "Store pickup is always free",
                },
            )

        # Pick the best (cheapest serviceable) courier quote, if any were given.
        best = self._select_best_quote(quotes or [])
        if not best or not best.serviceable:
            return ShippingPriceResult(
                delivery_method=delivery_method,
                serviceable=False,
                customer_shipping_charge=ZERO,
                courier_cost=None,
                merchant_subsidy=None,
                free_shipping_applied=False,
                free_shipping_eligible=self.is_free_shipping_eligible(subtotal),
                amount_to_free_shipping=self.amount_to_free_shipping(subtotal),
                reason="no_serviceable_courier",
                breakdown={
                    "eligible_subtotal": str(subtotal),
                    "threshold": str(self.threshold),
                    "free_shipping_enabled": self.enabled,
                },
            )

        courier_cost = _money(_d(best.provider_rate) + _d(best.surcharge))
        eligible = self.is_free_shipping_eligible(subtotal)

        if eligible:
            customer_charge = ZERO
            # Any explicit coupon that discounts shipping is moot once free.
            customer_charge = max(ZERO, customer_charge - _d(coupon_shipping_discount))
            subsidy = courier_cost - customer_charge
            return ShippingPriceResult(
                delivery_method=delivery_method,
                serviceable=True,
                customer_shipping_charge=ZERO,
                courier_cost=courier_cost,
                merchant_subsidy=subsidy,
                free_shipping_applied=True,
                free_shipping_eligible=True,
                amount_to_free_shipping=None,
                courier_name=best.courier_name,
                provider_code=best.provider_code,
                eta_days=best.eta_days,
                quote_ref=best.quote_ref,
                breakdown={
                    "eligible_subtotal": str(subtotal),
                    "threshold": str(self.threshold),
                    "free_shipping_enabled": self.enabled,
                    "courier_cost": str(courier_cost),
                    "customer_charge": "0.00",
                    "merchant_subsidy": str(subsidy),
                },
            )

        # Not eligible: charge the actual courier cost, minus any shipping coupon.
        customer_charge = courier_cost - _d(coupon_shipping_discount)
        if customer_charge < ZERO:
            customer_charge = ZERO
        customer_charge = _money(customer_charge)
        subsidy = courier_cost - customer_charge

        return ShippingPriceResult(
            delivery_method=delivery_method,
            serviceable=True,
            customer_shipping_charge=customer_charge,
            courier_cost=courier_cost,
            merchant_subsidy=subsidy,
            free_shipping_applied=False,
            free_shipping_eligible=False,
            amount_to_free_shipping=self.amount_to_free_shipping(subtotal),
            courier_name=best.courier_name,
            provider_code=best.provider_code,
            eta_days=best.eta_days,
            quote_ref=best.quote_ref,
            breakdown={
                "eligible_subtotal": str(subtotal),
                "threshold": str(self.threshold),
                "free_shipping_enabled": self.enabled,
                "courier_cost": str(courier_cost),
                "customer_charge": str(customer_charge),
                "merchant_subsidy": str(subsidy),
            },
        )

    @staticmethod
    def _select_best_quote(quotes: list[QuoteCandidate]) -> QuoteCandidate | None:
        serviceable = [q for q in quotes if q.serviceable]
        if not serviceable:
            return None
        return min(
            serviceable,
            key=lambda q: (_d(q.provider_rate) + _d(q.surcharge), q.eta_days or 99),
        )
