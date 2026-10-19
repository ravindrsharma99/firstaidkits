"""Admin-configurable free-delivery settings (runtime, DB-backed).

`pricing.py` stays pure/synchronous on purpose; the services that own a DB
session call `apply_free_shipping_config(db, pricing)` right before every
authoritative quote, so an admin toggle/threshold change takes effect on the
very next request — no process restart, no stale cache.

Settings live in `AdminSetting`:
    free_shipping_enabled   "true" | "false"   (master switch for the promotion)
    free_shipping_threshold "400.00"           (rule: subtotal STRICTLY greater
                                                than this value is free)

The env var `FREE_SHIPPING_THRESHOLD` / app settings only provide the
cold-start default when no AdminSetting row exists yet.
"""

from __future__ import annotations

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Iterable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.modules.shipping.pricing import FreeShippingConfig, ShippingPricingService

TWO_PLACES = Decimal("0.01")
_DEFAULT_THRESHOLD = Decimal(settings.free_shipping_threshold)
_TRUE_VALUES = {"true", "1", "yes", "on", "enabled"}
_FALSE_VALUES = {"false", "0", "no", "off", "disabled"}

ENABLED_KEY = "free_shipping_enabled"
THRESHOLD_KEY = "free_shipping_threshold"


def parse_enabled(raw: str | None, default: bool = True) -> bool:
    if raw is None:
        return default
    value = raw.strip().lower()
    if value in _TRUE_VALUES:
        return True
    if value in _FALSE_VALUES:
        return False
    return default


def parse_threshold(raw: str | None) -> Decimal:
    """Parse a threshold, falling back to the env default on junk input."""
    if raw is None:
        return _DEFAULT_THRESHOLD
    try:
        value = Decimal(str(raw)).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
    except InvalidOperation:
        return _DEFAULT_THRESHOLD
    if value < 0:
        return Decimal("0.00")
    return value


async def load_free_shipping_config(db: AsyncSession) -> FreeShippingConfig:
    from app.models.marketing import AdminSetting

    result = await db.execute(
        select(AdminSetting).where(AdminSetting.key.in_((ENABLED_KEY, THRESHOLD_KEY)))
    )
    rows = {row.key: row.value for row in result.scalars()}
    return FreeShippingConfig(
        enabled=parse_enabled(rows.get(ENABLED_KEY), default=True),
        threshold=parse_threshold(rows.get(THRESHOLD_KEY)),
    )


async def apply_free_shipping_config(
    db: AsyncSession, pricing: ShippingPricingService
) -> ShippingPricingService:
    """Mutate ``pricing`` in place with the current admin-managed settings."""
    config = await load_free_shipping_config(db)
    pricing.enabled = config.enabled
    pricing.threshold = config.threshold
    return pricing


async def load_admin_settings(db: AsyncSession, keys: Iterable[str]) -> dict[str, str]:
    from app.models.marketing import AdminSetting

    key_list = list(keys)
    if not key_list:
        return {}
    result = await db.execute(select(AdminSetting).where(AdminSetting.key.in_(key_list)))
    return {row.key: row.value for row in result.scalars()}
