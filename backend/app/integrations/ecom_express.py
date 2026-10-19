"""Ecom Express courier adapter (live API client).

Auth model
----------
Ecom Express issues merchants an API key (and, for some endpoints, a
username/password pair). Configure them via env:

    ECOM_EXPRESS_API_KEY=<key>
    ECOM_EXPRESS_USERNAME=<username>     # optional, used when the account needs it
    ECOM_EXPRESS_BASE_URL=https://api.ecomexpress.in

Honesty notes (important)
-------------------------
* Serviceability and tracking call the documented Ecom Express API v2 paths.
* **Rates are contractual** for Ecom Express: there is no public tariff endpoint,
  so ``get_shipping_rates`` returns ``[]`` rather than inventing a price. The
  pricing service then simply has no Ecom Express candidate for that quote — the
  other enabled couriers still quote normally.
* Manifesting (AWB allocation) requires the merchant's manifest integration; it
  is not enabled by default and returns a clear error instead of guessing.
* When ``USE_MOCK_COURIERS=true`` (the default) the registry never instantiates
  this class — ``MockEcomExpress`` runs instead, so nothing here can leak into
  local/test flows.
"""

from __future__ import annotations

from datetime import datetime, timezone

import httpx

from app.core.config import settings
from app.integrations.base import (
    CourierAdapter,
    RateQuote,
    ServiceabilityResult,
    ShipmentResult,
    TrackingEvent,
)


class EcomExpressAdapter(CourierAdapter):
    code = "ecom_express"
    display_name = "Ecom Express"

    @property
    def configured(self) -> bool:
        return bool(settings.ecom_express_api_key)

    def _headers(self) -> dict:
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if settings.ecom_express_api_key:
            headers["X-API-Key"] = settings.ecom_express_api_key
        if settings.ecom_express_username:
            headers["X-Username"] = settings.ecom_express_username
        return headers

    async def check_serviceability(self, origin_pincode: str, destination_pincode: str, weight_grams: int) -> ServiceabilityResult:
        if not self.configured:
            return ServiceabilityResult(False, self.code, message="Ecom Express API key not configured")
        async with httpx.AsyncClient() as client:
            try:
                resp = await client.get(
                    f"{settings.ecom_express_base_url}/apiv2/pincodes/",
                    params={"pincode": destination_pincode},
                    headers=self._headers(),
                    timeout=20,
                )
                resp.raise_for_status()
                data = resp.json()
                # Ecom Express returns a list of pincode records; a non-empty list
                # (or an explicit delivered flag) means the PIN is serviceable.
                records = data if isinstance(data, list) else data.get("data") or data.get("results") or []
                ok = bool(records) or bool(data.get("serviceable"))
                cod = bool(data.get("cod")) if isinstance(data, dict) else True
                return ServiceabilityResult(ok, self.code, cod_available=cod and ok, express_available=ok)
            except (httpx.HTTPError, ValueError):
                return ServiceabilityResult(False, self.code, message="Ecom Express serviceability check failed")

    async def get_shipping_rates(
        self, origin_pincode: str, destination_pincode: str, weight_grams: int, cod: bool = False
    ) -> list[RateQuote]:
        # Ecom Express pricing is account-contractual (no public rate API). We do
        # not guess a price: returning no candidates is the honest behaviour.
        return []

    async def estimate_delivery(
        self, origin_pincode: str, destination_pincode: str, weight_grams: int, service_level: str = "standard"
    ) -> int | None:
        # Ecom Express publishes ETA per shipment at manifest time, not up front.
        return None

    async def create_shipment(self, order_id: str, items: list[dict], address: dict, cod: bool = False) -> ShipmentResult:
        if not self.configured:
            return ShipmentResult(False, self.code, error="Ecom Express API key not configured")
        if not settings.ecom_express_manifest_enabled:
            return ShipmentResult(
                False,
                self.code,
                error=(
                    "Ecom Express manifesting is disabled. Enable it (ECOM_EXPRESS_MANIFEST_ENABLED=true) "
                    "once the merchant manifest contract is provisioned."
                ),
            )
        weight = max(sum(int(i.get("weight_grams", 500) or 500) for i in items), 1)
        payload = {
            "reference": order_id,
            "weight": weight,
            "declared_value": str(address.get("declared_value") or "0.00"),
            "collectable_value": str(address.get("collectable_value") or "0.00") if cod else "0.00",
            "pay_mode": "COD" if cod else "PPD",
            "consignee": {
                "name": address.get("full_name"),
                "address1": address.get("line1"),
                "address2": address.get("line2") or "",
                "pincode": address.get("pincode"),
                "mobile": address.get("phone"),
                "city": address.get("city"),
                "state": address.get("state"),
            },
        }
        async with httpx.AsyncClient() as client:
            try:
                resp = await client.post(
                    f"{settings.ecom_express_base_url}/apiv2/manifest/",
                    json=payload,
                    headers=self._headers(),
                    timeout=25,
                )
                resp.raise_for_status()
                data = resp.json()
                return ShipmentResult(
                    True,
                    self.code,
                    awb=str(data.get("awb_number") or data.get("awb") or "") or None,
                    courier_name=self.display_name,
                    raw=data if isinstance(data, dict) else {"response": data},
                )
            except (httpx.HTTPError, ValueError) as e:
                return ShipmentResult(False, self.code, error=str(e))

    async def schedule_pickup(self, shipment_id: str) -> ShipmentResult:
        return ShipmentResult(False, self.code, error="Pickup scheduling requires the Ecom Express merchant contract")

    async def generate_shipping_label(self, shipment_id: str) -> str | None:
        return None

    async def get_tracking_details(self, awb: str) -> list[TrackingEvent]:
        if not self.configured:
            return []
        async with httpx.AsyncClient() as client:
            try:
                resp = await client.get(
                    f"{settings.ecom_express_base_url}/apiv2/tracking/",
                    params={"awb": awb},
                    headers=self._headers(),
                    timeout=20,
                )
                resp.raise_for_status()
                data = resp.json()
                events = data.get("events") or data.get("tracking_data") or []
                out: list[TrackingEvent] = []
                for e in events if isinstance(events, list) else []:
                    occurred = None
                    raw_date = e.get("occurred_at") or e.get("date")
                    if raw_date:
                        try:
                            occurred = datetime.fromisoformat(str(raw_date).replace("Z", "+00:00"))
                        except ValueError:
                            occurred = None
                    out.append(
                        TrackingEvent(
                            status=str(e.get("status") or "in_transit").lower(),
                            description=e.get("description") or e.get("status"),
                            location=e.get("location"),
                            occurred_at=occurred or datetime.now(timezone.utc),
                            raw_status=str(e.get("status") or "") or None,
                        )
                    )
                if out:
                    return out
                status = data.get("status") if isinstance(data, dict) else None
                if status:
                    return [TrackingEvent(status=str(status).lower(), occurred_at=datetime.now(timezone.utc))]
                return []
            except (httpx.HTTPError, ValueError):
                return []

    async def cancel_shipment(self, shipment_id: str) -> bool:
        return False

    async def create_return_shipment(self, order_id: str, items: list[dict], address: dict) -> ShipmentResult:
        return await self.create_shipment(f"RET-{order_id}", items, address)
