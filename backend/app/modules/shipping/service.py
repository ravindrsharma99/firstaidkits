"""Orchestrates serviceability checks and shipping quotes across courier adapters.

Combines the registry of adapters with the authoritative ShippingPricingService to
produce what the customer is charged, persisting a DeliveryQuote so checkout can
revalidate against an unexpired, provider-referenced quote.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.registry import get_active_adapters, get_adapter
from app.models.inventory import Inventory
from app.models.shipping import DeliveryQuote, DeliveryZone
from app.modules.shipping.config import apply_free_shipping_config
from app.modules.shipping.pricing import CartLine, QuoteCandidate, ShippingPricingService

QUOTE_TTL_MINUTES = 15
DEFAULT_ORIGIN_PINCODE = "110001"


class ShippingService:
    def __init__(self, db: AsyncSession, pricing: ShippingPricingService | None = None):
        self.db = db
        self.pricing = pricing or ShippingPricingService()

    async def _default_origin(self) -> str:
        result = await self.db.execute(select(DeliveryZone).limit(1))
        zone = result.scalar_one_or_none()
        return DEFAULT_ORIGIN_PINCODE

    async def serviceability(self, pincode: str, weight_grams: int = 500, provider_codes: list[str] | None = None) -> dict:
        origin = await self._default_origin()
        if provider_codes is None:
            from app.modules.settings.service import enabled_courier_codes

            provider_codes = await enabled_courier_codes(self.db)
        options = []
        serviceable = False
        cod_available = False
        same_day = False
        express = False
        for adapter in get_active_adapters(provider_codes):
            res = await adapter.check_serviceability(origin, pincode, weight_grams)
            if res.serviceable:
                serviceable = True
                cod_available = cod_available or res.cod_available
                same_day = same_day or res.same_day_available
                express = express or res.express_available
                options.append(
                    {
                        "provider": adapter.code,
                        "courier": adapter.display_name,
                        "cod": res.cod_available,
                        "same_day": res.same_day_available,
                        "express": res.express_available,
                        "is_mock": adapter.is_mock,
                    }
                )
        return {
            "pincode": pincode,
            "serviceable": serviceable,
            "cod_available": cod_available,
            "same_day_available": same_day,
            "express_available": express,
            "options": options,
        }

    async def get_quotes(
        self,
        *,
        lines: list[CartLine],
        pincode: str,
        delivery_method: str = "standard",
        coupon_code: str | None = None,
        coupon_shipping_discount: Decimal = Decimal("0.00"),
        provider_codes: list[str] | None = None,
    ) -> DeliveryQuote | None:
        """Collect provider rates, run authoritative pricing, persist a quote.

        Returns a persisted DeliveryQuote (or None when nothing is serviceable).
        """
        # Admin-managed free-delivery settings (enabled + threshold) are loaded
        # here so every authoritative quote reflects the current configuration.
        await apply_free_shipping_config(self.db, self.pricing)
        # Admin-managed courier switches: disabled providers are never quoted.
        if provider_codes is None:
            from app.modules.settings.service import enabled_courier_codes

            provider_codes = await enabled_courier_codes(self.db)
        origin = await self._default_origin()
        weight = self.pricing.total_weight_grams(lines)
        candidates: list[QuoteCandidate] = []
        for adapter in get_active_adapters(provider_codes):
            rates = await adapter.get_shipping_rates(origin, pincode, weight)
            for r in rates:
                candidates.append(
                    QuoteCandidate(
                        provider_code=r.provider_code,
                        courier_name=r.courier_name,
                        provider_rate=r.provider_rate,
                        eta_days=r.eta_days,
                        surcharge=r.surcharge,
                        quote_ref=r.quote_ref,
                        serviceable=True,
                        supports_cod=r.supports_cod,
                        is_mock=r.is_mock,
                    )
                )

        result = self.pricing.price(
            lines=lines,
            delivery_method=delivery_method,
            destination_pincode=pincode,
            quotes=candidates,
            coupon_shipping_discount=coupon_shipping_discount,
        )
        if not result.serviceable:
            return None

        quote = DeliveryQuote(
            id=str(uuid4()),
            provider_code=result.provider_code or "unknown",
            provider_quote_ref=result.quote_ref,
            destination_pincode=pincode,
            delivery_method=delivery_method,
            courier_name=result.courier_name,
            provider_rate=result.courier_cost or Decimal("0.00"),
            surcharge=Decimal("0.00"),
            customer_charge=result.customer_shipping_charge,
            merchant_subsidy=result.merchant_subsidy or Decimal("0.00"),
            eta_days=result.eta_days,
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=QUOTE_TTL_MINUTES),
            is_mock=any(c.is_mock for c in candidates),
        )
        self.db.add(quote)
        await self.db.flush()
        return quote

    async def revalidate_quote(self, quote_id: str, pincode: str) -> DeliveryQuote:
        """Ensure the stored quote is still valid and matches the destination."""
        from app.core.exceptions import BadRequest

        quote = await self.db.get(DeliveryQuote, quote_id)
        if not quote or quote.destination_pincode != pincode:
            raise BadRequest("Delivery quote does not match the destination PIN code")
        exp = quote.expires_at
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        if exp < datetime.now(timezone.utc):
            raise BadRequest("Your delivery quote has expired. Please refresh the delivery options.")
        return quote
