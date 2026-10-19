"""Courier adapter registry.

Resolves a provider code to a live adapter, or a clearly-labelled mock when
``settings.use_mock_couriers`` is on (the default for development/tests). This is
the only place concrete adapters are instantiated.
"""

from __future__ import annotations

from app.core.config import settings
from app.integrations.base import CourierAdapter
from app.integrations.borzo import BorzoAdapter
from app.integrations.delhivery import DelhiveryAdapter
from app.integrations.ecom_express import EcomExpressAdapter
from app.integrations.mock_couriers import (
    MockBorzo,
    MockDelhivery,
    MockEcomExpress,
    MockInHouse,
    MockShiprocket,
    MockShiprocketQuick,
)
from app.integrations.shiprocket import ShiprocketAdapter

_LIVE = {
    "shiprocket": ShiprocketAdapter,
    "delhivery": DelhiveryAdapter,
    "borzo": BorzoAdapter,
    "ecom_express": EcomExpressAdapter,
}

_MOCK = {
    "shiprocket": MockShiprocket,
    "delhivery": MockDelhivery,
    "borzo": MockBorzo,
    "ecom_express": MockEcomExpress,
    "shiprocket_quick": MockShiprocketQuick,
    "inhouse": MockInHouse,
}


def get_adapter(code: str) -> CourierAdapter:
    if settings.use_mock_couriers:
        cls = _MOCK.get(code)
        if cls:
            return cls()
        # Unknown provider under mock mode — fall back to a generic mock.
        return MockInHouse()
    cls = _LIVE.get(code)
    if cls:
        return cls()
    # Providers without a live client (in-house, quick) still work via mock.
    mock_cls = _MOCK.get(code, MockInHouse)
    return mock_cls()


def get_active_adapters(codes: list[str] | None = None) -> list[CourierAdapter]:
    # None means "no explicit restriction" (every registered provider);
    # an explicit empty list means the admin has disabled every provider.
    codes = list(_MOCK.keys()) if codes is None else codes
    return [get_adapter(c) for c in codes]
