"""Delhivery courier adapter (live API client)."""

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


class DelhiveryAdapter(CourierAdapter):
    code = "delhivery"
    display_name = "Delhivery"

    @property
    def configured(self) -> bool:
        return bool(settings.delhivery_token and settings.delhivery_client)

    def _headers(self) -> dict:
        return {"Authorization": f"Token {settings.delhivery_token}", "Content-Type": "application/json"}

    async def check_serviceability(self, origin_pincode: str, destination_pincode: str, weight_grams: int) -> ServiceabilityResult:
        if not self.configured:
            return ServiceabilityResult(False, self.code, message="Delhivery credentials not configured")
        async with httpx.AsyncClient() as client:
            try:
                resp = await client.get(
                    f"{settings.delhivery_base_url}/api/c1/json/pin/",
                    params={"pin": destination_pincode},
                    headers=self._headers(),
                    timeout=20,
                )
                resp.raise_for_status()
                data = resp.json()
                ok = bool(data.get("delivery_codes") or data.get("success"))
                return ServiceabilityResult(ok, self.code, cod_available=ok)
            except (httpx.HTTPError, ValueError):
                return ServiceabilityResult(False, self.code, message="Delhivery serviceability check failed")

    async def get_shipping_rates(self, origin_pincode: str, destination_pincode: str, weight_grams: int, cod: bool = False) -> list[RateQuote]:
        # Delhivery pricing is account-specific and returned via their rate card
        # API; without a live contract we return no rates rather than guess.
        return []

    async def estimate_delivery(self, origin_pincode: str, destination_pincode: str, weight_grams: int, service_level: str = "standard") -> int | None:
        return None

    async def create_shipment(self, order_id: str, items: list[dict], address: dict, cod: bool = False) -> ShipmentResult:
        if not self.configured:
            return ShipmentResult(False, self.code, error="Delhivery credentials not configured")
        async with httpx.AsyncClient() as client:
            try:
                resp = await client.post(
                    f"{settings.delhivery_base_url}/api/multi-json/",
                    json={"shipments": [{"ref": order_id, "weight": sum(i.get("weight_grams", 500) for i in items)}]},
                    headers=self._headers(),
                    timeout=25,
                )
                resp.raise_for_status()
                return ShipmentResult(True, self.code, raw=resp.json())
            except (httpx.HTTPError, ValueError) as e:
                return ShipmentResult(False, self.code, error=str(e))

    async def schedule_pickup(self, shipment_id: str) -> ShipmentResult:
        return ShipmentResult(False, self.code, error="Pickup scheduling requires Delhivery enterprise contract")

    async def generate_shipping_label(self, shipment_id: str) -> str | None:
        return None

    async def get_tracking_details(self, awb: str) -> list[TrackingEvent]:
        if not self.configured:
            return []
        async with httpx.AsyncClient() as client:
            try:
                resp = await client.get(
                    f"{settings.delhivery_base_url}/api/v1/packages/json/",
                    params={"waybill": awb},
                    headers=self._headers(),
                    timeout=20,
                )
                resp.raise_for_status()
                scans = resp.json().get("packages", [{}])[0].get("scans", []) or []
                return [
                    TrackingEvent(
                        status=self._normalize(s.get("status")),
                        description=s.get("status"),
                        location=s.get("location"),
                        occurred_at=_parse(s.get("scan_datetime")),
                        raw_status=s.get("status"),
                    )
                    for s in scans
                ]
            except (httpx.HTTPError, ValueError, IndexError):
                return []

    async def cancel_shipment(self, shipment_id: str) -> bool:
        return False

    async def create_return_shipment(self, order_id: str, items: list[dict], address: dict) -> ShipmentResult:
        return await self.create_shipment(f"RET-{order_id}", items, address)

    @staticmethod
    def _normalize(status: str | None) -> str:
        s = (status or "").lower()
        if "deliver" in s:
            return "delivered"
        if "out for" in s:
            return "out_for_delivery"
        if "transit" in s or "reached" in s:
            return "in_transit"
        if "pickup" in s or "manifested" in s:
            return "picked_up"
        return "in_transit"


def _parse(value: str | None) -> datetime | None:
    if not value:
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(value, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None
