"""Shiprocket courier adapter (live API client).

Requires SHIPROCKET_EMAIL / SHIPROCKET_PASSWORD. Authenticates to obtain a JWT
and translates responses into the normalized adapter domain objects. Without
credentials every call degrades gracefully (serviceable=False / empty rates)
rather than inventing prices.
"""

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


class ShiprocketAdapter(CourierAdapter):
    code = "shiprocket"
    display_name = "Shiprocket"

    def __init__(self) -> None:
        self._token: str | None = None

    @property
    def configured(self) -> bool:
        return bool(settings.shiprocket_email and settings.shiprocket_password)

    async def _authenticate(self, client: httpx.AsyncClient) -> str | None:
        if self._token:
            return self._token
        if not self.configured:
            return None
        try:
            resp = await client.post(
                f"{settings.shiprocket_base_url}/auth/login",
                json={"email": settings.shiprocket_email, "password": settings.shiprocket_password},
                timeout=20,
            )
            resp.raise_for_status()
            self._token = resp.json().get("token")
        except (httpx.HTTPError, KeyError):
            self._token = None
        return self._token

    async def check_serviceability(self, origin_pincode: str, destination_pincode: str, weight_grams: int) -> ServiceabilityResult:
        if not self.configured:
            return ServiceabilityResult(False, self.code, message="Shiprocket credentials not configured")
        async with httpx.AsyncClient() as client:
            token = await self._authenticate(client)
            if not token:
                return ServiceabilityResult(False, self.code, message="Shiprocket authentication failed")
            try:
                resp = await client.get(
                    f"{settings.shiprocket_base_url}/serviceability/",
                    params={"pickup_postcode": origin_pincode, "delivery_postcode": destination_pincode, "weight": max(weight_grams, 100) / 1000},
                    headers={"Authorization": f"Bearer {token}"},
                    timeout=20,
                )
                resp.raise_for_status()
                data = resp.json()
                available = data.get("available_check_shiprocket") or data.get("available")
                cod = bool(data.get("cod_available"))
                return ServiceabilityResult(bool(available), self.code, cod_available=cod, express_available=bool(available))
            except (httpx.HTTPError, ValueError):
                return ServiceabilityResult(False, self.code, message="Shiprocket serviceability check failed")

    async def get_shipping_rates(self, origin_pincode: str, destination_pincode: str, weight_grams: int, cod: bool = False) -> list[RateQuote]:
        if not self.configured:
            return []
        async with httpx.AsyncClient() as client:
            token = await self._authenticate(client)
            if not token:
                return []
            try:
                resp = await client.get(
                    f"{settings.shiprocket_base_url}/serviceability/",
                    params={"pickup_postcode": origin_pincode, "delivery_postcode": destination_pincode, "weight": max(weight_grams, 100) / 1000, "cod": 1 if cod else 0},
                    headers={"Authorization": f"Bearer {token}"},
                    timeout=20,
                )
                resp.raise_for_status()
                rc = resp.json().get("response", []) or []
                quotes: list[RateQuote] = []
                for c in rc:
                    rate = c.get("rate")
                    if rate is None:
                        continue
                    eta = None
                    etd = c.get("etd")
                    if etd:
                        try:
                            eta = (datetime.strptime(etd, "%Y-%m-%d").date() - datetime.now(timezone.utc).date()).days
                        except ValueError:
                            eta = None
                    quotes.append(
                        RateQuote(
                            provider_code=self.code,
                            courier_name=c.get("courier_name") or "Shiprocket",
                            provider_rate=Decimal(str(rate)),
                            eta_days=eta,
                            quote_ref=str(c.get("id") or c.get("courier_id") or "") or None,
                            supports_cod=bool(c.get("is_cod")),
                        )
                    )
                return quotes
            except (httpx.HTTPError, ValueError):
                return []

    async def estimate_delivery(self, origin_pincode: str, destination_pincode: str, weight_grams: int, service_level: str = "standard") -> int | None:
        quotes = await self.get_shipping_rates(origin_pincode, destination_pincode, weight_grams)
        etas = [q.eta_days for q in quotes if q.eta_days is not None]
        return min(etas) if etas else None

    async def create_shipment(self, order_id: str, items: list[dict], address: dict, cod: bool = False) -> ShipmentResult:
        if not self.configured:
            return ShipmentResult(False, self.code, error="Shiprocket credentials not configured")
        async with httpx.AsyncClient() as client:
            token = await self._authenticate(client)
            if not token:
                return ShipmentResult(False, self.code, error="Authentication failed")
            payload = {"order_id": order_id, "shipment_length": 20, "shipment_width": 15, "shipment_height": 10, "shipment_weight": sum(i.get("weight_grams", 500) for i in items) // 1000 or 1}
            try:
                resp = await client.post(f"{settings.shiprocket_base_url}/shipment/create/", json=payload, headers={"Authorization": f"Bearer {token}"}, timeout=25)
                resp.raise_for_status()
                data = resp.json()
                return ShipmentResult(True, self.code, awb=str(data.get("shipment_id") or "") or None, raw=data)
            except (httpx.HTTPError, ValueError) as e:
                return ShipmentResult(False, self.code, error=str(e))

    async def schedule_pickup(self, shipment_id: str) -> ShipmentResult:
        if not self.configured:
            return ShipmentResult(False, self.code, error="Not configured")
        async with httpx.AsyncClient() as client:
            token = await self._authenticate(client)
            if not token:
                return ShipmentResult(False, self.code, error="Authentication failed")
            try:
                resp = await client.post(f"{settings.shiprocket_base_url}/shipment/pickup/", json={"shipment_id": [shipment_id]}, headers={"Authorization": f"Bearer {token}"}, timeout=25)
                resp.raise_for_status()
                return ShipmentResult(True, self.code, raw=resp.json())
            except (httpx.HTTPError, ValueError) as e:
                return ShipmentResult(False, self.code, error=str(e))

    async def generate_shipping_label(self, shipment_id: str) -> str | None:
        if not self.configured:
            return None
        async with httpx.AsyncClient() as client:
            token = await self._authenticate(client)
            if not token:
                return None
            try:
                resp = await client.post(f"{settings.shiprocket_base_url}/shipment/generate/", json={"shipment_id": [shipment_id]}, headers={"Authorization": f"Bearer {token}"}, timeout=25)
                resp.raise_for_status()
                return resp.json().get("label_url")
            except (httpx.HTTPError, ValueError):
                return None

    async def get_tracking_details(self, awb: str) -> list[TrackingEvent]:
        if not self.configured:
            return []
        async with httpx.AsyncClient() as client:
            token = await self._authenticate(client)
            if not token:
                return []
            try:
                resp = await client.get(f"{settings.shiprocket_base_url}/courier/track/awb/{awb}", headers={"Authorization": f"Bearer {token}"}, timeout=20)
                resp.raise_for_status()
                tracking = resp.json().get("tracking_data", {}).get("shipment_status", []) or []
                return [
                    TrackingEvent(
                        status=self._normalize(s.get("status")),
                        description=s.get("activity"),
                        location=s.get("location"),
                        occurred_at=_parse_ts(s.get("status_date")),
                        raw_status=s.get("status"),
                    )
                    for s in tracking
                ]
            except (httpx.HTTPError, ValueError):
                return []

    async def cancel_shipment(self, shipment_id: str) -> bool:
        return False  # implemented only when merchant account supports it

    async def create_return_shipment(self, order_id: str, items: list[dict], address: dict) -> ShipmentResult:
        return await self.create_shipment(f"RET-{order_id}", items, address)

    @staticmethod
    def _normalize(status: str | None) -> str:
        s = (status or "").lower()
        if "deliver" in s:
            return "delivered"
        if "out for" in s or "ofd" in s:
            return "out_for_delivery"
        if "transit" in s or "moving" in s:
            return "in_transit"
        if "pickup" in s:
            return "picked_up"
        if "pack" in s:
            return "packed"
        return "in_transit"


def _parse_ts(value: str | None) -> datetime | None:
    if not value:
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(value, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None
