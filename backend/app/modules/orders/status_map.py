"""Courier tracking statuses -> storefront/order statuses.

Kept in its own module so both the customer tracking endpoint and the admin
fulfilment service can share one mapping without importing router code.
"""

from __future__ import annotations

TRACKING_STATUS_MAP: dict[str, str] = {
    "picked_up": "shipped",
    "in_transit": "in_transit",
    "out_for_delivery": "out_for_delivery",
    "delivered": "delivered",
    "packed": "packed",
}


def tracking_event_to_status(status: str) -> str:
    return TRACKING_STATUS_MAP.get(status, status)
