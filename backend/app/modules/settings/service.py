"""Read/write helpers for admin-managed platform settings (AdminSetting-backed)."""

from __future__ import annotations

import os
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.marketing import AdminSetting
from app.modules.settings.registry import (
    COURIERS,
    COURIER_ENABLED_PREFIX,
    COURIER_MOCK_MODE_KEY,
    FEATURE_DEFAULTS,
    FEATURE_FLAGS,
    FEATURE_KEYS,
    INVOICE_SETTINGS,
    INVOICE_SETTINGS_PREFIX,
    PAYMENT_ACTIVE_GATEWAY_KEY,
    PAYMENT_ENABLED_PREFIX,
    PAYMENT_GATEWAYS,
    PAYMENT_MOCK_MODE_KEY,
    flag_setting_key,
)
from app.modules.shipping.config import parse_enabled

_TRUE = {"true", "1", "yes", "on", "enabled"}


async def get_raw(db: AsyncSession, key: str) -> str | None:
    setting = await db.get(AdminSetting, key)
    return setting.value if setting else None


async def set_raw(db: AsyncSession, key: str, value: str, description: str | None = None) -> None:
    setting = await db.get(AdminSetting, key)
    if setting is None:
        db.add(AdminSetting(key=key, value=value, description=description))
    else:
        setting.value = value


async def get_bool(db: AsyncSession, key: str, default: bool) -> bool:
    return parse_enabled(await get_raw(db, key), default=default)


async def get_flags(db: AsyncSession) -> dict[str, bool]:
    rows = (await db.execute(select(AdminSetting).where(AdminSetting.key.in_([flag_setting_key(k) for k in FEATURE_KEYS])))).scalars().all()
    stored = {r.key: r.value for r in rows}
    return {key: parse_enabled(stored.get(flag_setting_key(key)), default=FEATURE_DEFAULTS[key]) for key in FEATURE_KEYS}


async def is_feature_enabled(db: AsyncSession, key: str) -> bool:
    return await get_bool(db, flag_setting_key(key), FEATURE_DEFAULTS.get(key, True))


async def set_flag(db: AsyncSession, key: str, enabled: bool) -> None:
    await set_raw(db, flag_setting_key(key), "true" if enabled else "false", description=f"Feature flag: {key}")


# --------------------------------------------------------------- payments
def _env_configured(names: list[str]) -> bool:
    return bool(names) and all(bool(getattr(settings, name.lower(), "")) for name in names)


async def mock_payments_enabled(db: AsyncSession) -> bool:
    return await get_bool(db, PAYMENT_MOCK_MODE_KEY, default=settings.use_mock_payments)


async def payment_config(db: AsyncSession) -> dict:
    gateways = []
    for gw in PAYMENT_GATEWAYS:
        enabled = await get_bool(db, f"{PAYMENT_ENABLED_PREFIX}{gw['code']}", default=True)
        gateways.append(
            {
                "code": gw["code"],
                "name": gw["name"],
                "enabled": enabled,
                "supports_mock": gw["supports_mock"],
                "live_configured": _env_configured(gw["live_env"]),
            }
        )
    active = await get_raw(db, PAYMENT_ACTIVE_GATEWAY_KEY) or "razorpay"
    return {
        "active_gateway": active,
        "mock_mode": await mock_payments_enabled(db),
        "gateways": gateways,
        "cod_enabled": await is_feature_enabled(db, "cod_enabled"),
    }


# --------------------------------------------------------------- couriers
async def mock_couriers_enabled(db: AsyncSession) -> bool:
    return await get_bool(db, COURIER_MOCK_MODE_KEY, default=settings.use_mock_couriers)


async def courier_config(db: AsyncSession) -> list[dict]:
    mock_mode = await mock_couriers_enabled(db)
    rows = []
    for c in COURIERS:
        rows.append(
            {
                "code": c["code"],
                "name": c["name"],
                "enabled": await get_bool(db, f"{COURIER_ENABLED_PREFIX}{c['code']}", default=True),
                "has_live": c["has_live"],
                "live_configured": _env_configured(c["live_env"]),
                # Global mock toggle, repeated per row so the admin UI can render
                # the switch without an extra request.
                "mock_mode": mock_mode,
            }
        )
    return rows


async def enabled_courier_codes(db: AsyncSession) -> list[str]:
    """Provider codes the admin has left switched on (empty = none active)."""
    codes = []
    for c in COURIERS:
        if await get_bool(db, f"{COURIER_ENABLED_PREFIX}{c['code']}", default=True):
            codes.append(c["code"])
    return codes


# --------------------------------------------------------------- invoicing
async def invoice_settings(db: AsyncSession) -> dict[str, str]:
    """Seller details for GST invoices: AdminSetting first, env/default fallback."""
    values: dict[str, str] = {}
    for item in INVOICE_SETTINGS:
        stored = await get_raw(db, f"{INVOICE_SETTINGS_PREFIX}{item['key']}")
        if stored not in (None, ""):
            values[item["key"]] = stored
        else:
            values[item["key"]] = os.getenv(item["env"], item["default"])
    return values



# --------------------------------------------------------------- public config
async def public_site_config(db: AsyncSession) -> dict:
    flags = await get_flags(db)
    from app.modules.shipping.config import load_free_shipping_config

    shipping = await load_free_shipping_config(db)
    return {
        "features": flags,
        "maintenance_mode": flags.get("maintenance_mode", False),
        "shipping": {
            "free_shipping_enabled": shipping.enabled,
            "free_shipping_threshold": str(shipping.threshold),
            "comparison_operator": "gt",
        },
        "payments": {
            "cod_enabled": flags.get("cod_enabled", True),
            "mock_mode": await mock_payments_enabled(db),
            "active_gateway": (await get_raw(db, PAYMENT_ACTIVE_GATEWAY_KEY)) or "razorpay",
        },
    }
