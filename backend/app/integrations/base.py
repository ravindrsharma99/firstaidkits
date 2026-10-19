"""Common courier adapter interface.

Every provider (Shiprocket, Delhivery, Borzo, Shiprocket Quick, in-house)
implements this interface so the rest of the application depends only on the
abstraction, never on a concrete vendor SDK. Adapters translate provider-specific
responses into normalized domain objects.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal


@dataclass
class ServiceabilityResult:
    serviceable: bool
    provider_code: str
    cod_available: bool = False
    same_day_available: bool = False
    express_available: bool = False
    message: str | None = None


@dataclass
class RateQuote:
    provider_code: str
    courier_name: str
    provider_rate: Decimal  # real cost to merchant
    eta_days: int | None = None
    surcharge: Decimal = Decimal("0.00")
    quote_ref: str | None = None
    supports_cod: bool = False
    is_mock: bool = False
    raw: dict = field(default_factory=dict)


@dataclass
class ShipmentResult:
    success: bool
    provider_code: str
    awb: str | None = None
    courier_name: str | None = None
    label_url: str | None = None
    estimated_delivery: datetime | None = None
    is_mock: bool = False
    error: str | None = None
    raw: dict = field(default_factory=dict)


@dataclass
class TrackingEvent:
    status: str  # normalized status
    description: str | None = None
    location: str | None = None
    occurred_at: datetime | None = None
    raw_status: str | None = None


class CourierAdapter(ABC):
    """Abstract base every courier integration must implement."""

    code: str = "base"
    display_name: str = "Base"
    is_mock: bool = False

    @abstractmethod
    async def check_serviceability(self, origin_pincode: str, destination_pincode: str, weight_grams: int) -> ServiceabilityResult:
        ...

    @abstractmethod
    async def get_shipping_rates(self, origin_pincode: str, destination_pincode: str, weight_grams: int, cod: bool = False) -> list[RateQuote]:
        ...

    @abstractmethod
    async def estimate_delivery(self, origin_pincode: str, destination_pincode: str, weight_grams: int, service_level: str = "standard") -> int | None:
        """Return ETA in days, or None if unknown."""
        ...

    @abstractmethod
    async def create_shipment(self, order_id: str, items: list[dict], address: dict, cod: bool = False) -> ShipmentResult:
        ...

    @abstractmethod
    async def schedule_pickup(self, shipment_id: str) -> ShipmentResult:
        ...

    @abstractmethod
    async def generate_shipping_label(self, shipment_id: str) -> str | None:
        """Return a label URL."""
        ...

    @abstractmethod
    async def get_tracking_details(self, awb: str) -> list[TrackingEvent]:
        ...

    @abstractmethod
    async def cancel_shipment(self, shipment_id: str) -> bool:
        ...

    @abstractmethod
    async def create_return_shipment(self, order_id: str, items: list[dict], address: dict) -> ShipmentResult:
        ...
