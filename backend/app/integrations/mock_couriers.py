"""Realistic mock courier adapters for local development and automated tests.

These produce deterministic, clearly-labelled mock quotes and tracking events so
the whole checkout/tracking flow works without live courier credentials. Every
object returned by a mock sets ``is_mock=True`` and the UI/admin surfaces this so
mock data is never mistaken for live production data.

Mock pricing model (deterministic, PIN-code + weight based):
    base by service level, plus a per-kg component, plus a remote-area surcharge
    for PIN codes whose first digit is 6/7/8/9 (rough North-East/hill proxy).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal

from app.integrations.base import (
    CourierAdapter,
    RateQuote,
    ServiceabilityResult,
    ShipmentResult,
    TrackingEvent,
)

_REMOTE_FIRST_DIGITS = {"6", "7", "8", "9"}


def _is_remote(pincode: str) -> bool:
    return bool(pincode) and pincode[0] in _REMOTE_FIRST_DIGITS


def _base_rate(pincode: str, weight_grams: int, service_level: str) -> Decimal:
    base = {"standard": Decimal("45.00"), "express": Decimal("90.00"), "same_day": Decimal("150.00")}.get(service_level, Decimal("45.00"))
    per_kg = Decimal("18.00") * Decimal(max(weight_grams, 1)) / Decimal(1000)
    remote = Decimal("40.00") if _is_remote(pincode) else Decimal("0.00")
    return (base + per_kg + remote).quantize(Decimal("0.01"))


class BaseMockCourier(CourierAdapter):
    is_mock = True
    supports_cod_flag = True
    supports_same_day_flag = False
    supports_express_flag = True
    _speed_days = {"standard": 4, "express": 2, "same_day": 1}

    async def check_serviceability(self, origin_pincode: str, destination_pincode: str, weight_grams: int) -> ServiceabilityResult:
        # Indian PIN codes are 6 digits starting 1-9. Treat 0-prefixed as invalid.
        valid = len(destination_pincode) == 6 and destination_pincode[0] != "0"
        return ServiceabilityResult(
            serviceable=valid,
            provider_code=self.code,
            cod_available=self.supports_cod_flag,
            same_day_available=self.supports_same_day_flag,
            express_available=self.supports_express_flag,
            message=None if valid else "Invalid or unserviceable PIN code",
        )

    async def get_shipping_rates(self, origin_pincode: str, destination_pincode: str, weight_grams: int, cod: bool = False) -> list[RateQuote]:
        valid = len(destination_pincode) == 6 and destination_pincode[0] != "0"
        if not valid:
            return []
        levels = ["standard", "express"]
        if self.supports_same_day_flag:
            levels.append("same_day")
        quotes = []
        for level in levels:
            rate = _base_rate(destination_pincode, weight_grams, level)
            cod_fee = Decimal("30.00") if (cod and self.supports_cod_flag) else Decimal("0.00")
            quotes.append(
                RateQuote(
                    provider_code=self.code,
                    courier_name=f"{self.display_name} ({level.replace('_', ' ').title()})",
                    provider_rate=rate,
                    eta_days=self._speed_days.get(level, 4),
                    surcharge=cod_fee,
                    quote_ref=f"MOCK-{self.code.upper()}-{destination_pincode}-{level}",
                    supports_cod=self.supports_cod_flag,
                    is_mock=True,
                    raw={"service_level": level},
                )
            )
        return quotes

    async def estimate_delivery(self, origin_pincode: str, destination_pincode: str, weight_grams: int, service_level: str = "standard") -> int | None:
        return self._speed_days.get(service_level, 4)

    async def create_shipment(self, order_id: str, items: list[dict], address: dict, cod: bool = False) -> ShipmentResult:
        return ShipmentResult(
            success=True,
            provider_code=self.code,
            awb=f"MOCK{self.code.upper()}{order_id[:8].upper()}",
            courier_name=self.display_name,
            label_url=None,
            estimated_delivery=datetime.now(timezone.utc) + timedelta(days=4),
            is_mock=True,
            raw={"order_id": order_id, "cod": cod},
        )

    async def schedule_pickup(self, shipment_id: str) -> ShipmentResult:
        return ShipmentResult(success=True, provider_code=self.code, is_mock=True, raw={"pickup": "scheduled"})

    async def generate_shipping_label(self, shipment_id: str) -> str | None:
        return f"https://mock.example.com/label/{self.code}/{shipment_id}.pdf"

    async def get_tracking_details(self, awb: str) -> list[TrackingEvent]:
        now = datetime.now(timezone.utc)
        return [
            TrackingEvent("picked_up", "Package picked up", "Mock Warehouse", now - timedelta(days=2), "PICKED_UP"),
            TrackingEvent("in_transit", "In transit to facility", "Mock Hub", now - timedelta(days=1), "IN_TRANSIT"),
            TrackingEvent("out_for_delivery", "Out for delivery", "Mock City", now, "OFD"),
        ]

    async def cancel_shipment(self, shipment_id: str) -> bool:
        return True

    async def create_return_shipment(self, order_id: str, items: list[dict], address: dict) -> ShipmentResult:
        return ShipmentResult(
            success=True,
            provider_code=self.code,
            awb=f"MOCKRTN{order_id[:8].upper()}",
            courier_name=self.display_name,
            is_mock=True,
        )


class MockShiprocket(BaseMockCourier):
    code = "shiprocket"
    display_name = "Shiprocket (Mock)"


class MockDelhivery(BaseMockCourier):
    code = "delhivery"
    display_name = "Delhivery (Mock)"
    supports_cod_flag = True


class MockBorzo(BaseMockCourier):
    code = "borzo"
    display_name = "Borzo Hyperlocal (Mock)"
    supports_same_day_flag = True
    supports_express_flag = True
    supports_cod_flag = False
    _speed_days = {"standard": 1, "express": 1, "same_day": 1}


class MockEcomExpress(BaseMockCourier):
    code = "ecom_express"
    display_name = "Ecom Express (Mock)"
    supports_cod_flag = True
    supports_express_flag = True
    _speed_days = {"standard": 4, "express": 2, "same_day": 2}


class MockShiprocketQuick(BaseMockCourier):
    code = "shiprocket_quick"
    display_name = "Shiprocket Quick (Mock)"
    supports_same_day_flag = True
    _speed_days = {"standard": 1, "express": 1, "same_day": 1}


class MockInHouse(BaseMockCourier):
    code = "inhouse"
    display_name = "In-House Delivery (Mock)"
    supports_cod_flag = True
    supports_express_flag = False
    _speed_days = {"standard": 3, "express": 3, "same_day": 1}
