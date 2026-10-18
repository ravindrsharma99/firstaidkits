"""Borzo hyperlocal delivery adapter (live API client)."""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal

import httpx

from app.core.config import settings
from app.integrations.base import (
    CourierAdapter,
    RateQuote,
    ServiceabilityResult,
    ShipmentResult,
    TrackingEvent,
)


class BorzoAdapter(CourierAdapter):
    code = "borzo"
    display_name = "Borzo Hyperlocal"

    @property
    def configured(self) -> bool:
        return bool(settings.borzo_api_key)

    def _headers(self) -> dict:
        return {"X-API-KEY": settings.borzo_api_key, "Content-Type": "application/json"}

    async def check_serviceability(self, origin_pincode: str, destination_pincode: str, weight_grams: int) -> ServiceabilityResult:
        if not self.configured:
            return ServiceabilityResult(False, self.code, message="Borzo API key not configured")
        # Borzo is distance/city based; we confirm the key is present and let the
        # quote call be the authoritative serviceability gate.
        return ServiceabilityResult(True, self.code, same_day_available=True, express_available=True)

    async def get_shipping_rates(self, origin_pincode: str, destination_pincode: str, weight_grams: int, cod: bool = False) -> list[RateQuote]:
        if not self.configured:
            return []
        async with httpx.AsyncClient() as client:
            try:
                resp = await client.post(
                    f"{settings.borzo_base_url}/calculated_price",
                    json={"client_order_id": "quote", "matter": {"weight": max(weight_grams, 500), "points": [{"address": origin_pincode}, {"address": destination_pincode}]}},
                    headers=self._headers(),
                    timeout=20,
                )
                resp.raise_for_status()
                data = resp.json()
                price = data.get("price") or data.get("delivery_price")
                if price is None:
                    return []
                return [
                    RateQuote(
                        provider_code=self.code,
                        courier_name="Borzo",
                        provider_rate=Decimal(str(price)),
                        eta_days=1,
                        quote_ref=str(data.get("calculation_id") or "") or None,
                        supports_cod=False,
                    )
                ]
            except (httpx.HTTPError, ValueError):
                return []

    async def estimate_delivery(self, origin_pincode: str, destination_pincode: str, weight_grams: int, service_level: str = "standard") -> int | None:
        return 1

    async def create_shipment(self, order_id: str, items: list[dict], address: dict, cod: bool = False) -> ShipmentResult:
        if not self.configured:
            return ShipmentResult(False, self.code, error="Borzo API key not configured")
        async with httpx.AsyncClient() as client:
            try:
                resp = await client.post(
                    f"{settings.borzo_base_url}/orders",
                    json={"client_order_id": order_id, "matter": {"weight": sum(i.get("weight_grams", 500) for i in items)}},
                    headers=self._headers(),
                    timeout=25,
                )
                resp.raise_for_status()
                data = resp.json()
                return ShipmentResult(True, self.code, awb=str(data.get("order_id") or "") or None, is_mock=False, raw=data)
            except (httpx.HTTPError, ValueError) as e:
                return ShipmentResult(False, self.code, error=str(e))

    async def schedule_pickup(self, shipment_id: str) -> ShipmentResult:
        return ShipmentResult(True, self.code, raw={"pickup": "auto_dispatched"})

    async def generate_shipping_label(self, shipment_id: str) -> str | None:
        return None

    async def get_tracking_details(self, awb: str) -> list[TrackingEvent]:
        if not self.configured:
            return []
        async with httpx.AsyncClient() as client:
            try:
                resp = await client.get(f"{settings.borzo_base_url}/orders/{awb}", headers=self._headers(), timeout=20)
                resp.raise_for_status()
                status = resp.json().get("status", "in_transit")
                return [TrackingEvent(status=str(status).lower(), occurred_at=datetime.now(timezone.utc))]
            except (httpx.HTTPError, ValueError):
                return []

    async def cancel_shipment(self, shipment_id: str) -> bool:
        return False

    async def create_return_shipment(self, order_id: str, items: list[dict], address: dict) -> ShipmentResult:
        return await self.create_shipment(f"RET-{order_id}", items, address)
