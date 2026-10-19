"""Admin platform configuration + public site config.

Public:   GET /api/v1/site/config
Admin:    feature flags, payment gateways, courier providers, delivery zones.
"""

from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import require_admin
from app.models.shipping import DeliveryZone
from app.models.user import AuditLog, User
from app.modules.settings.registry import (
    COURIER_ENABLED_PREFIX,
    COURIER_MOCK_MODE_KEY,
    FEATURE_FLAGS,
    FEATURE_KEYS,
    INVOICE_SETTINGS,
    INVOICE_SETTINGS_KEYS,
    INVOICE_SETTINGS_PREFIX,
    PAYMENT_ACTIVE_GATEWAY_KEY,
    PAYMENT_ENABLED_PREFIX,
    PAYMENT_GATEWAYS,
    PAYMENT_MOCK_MODE_KEY,
)
from app.modules.settings.service import (
    courier_config,
    get_raw,
    invoice_settings,
    payment_config,
    public_site_config,
    set_flag,
    set_raw,
)

public_router = APIRouter(prefix="/site", tags=["site"])
admin_router = APIRouter(prefix="/admin", tags=["admin-settings"])

DELIVERY_METHODS = {"standard", "express", "same_day", "store_pickup"}


def _audit(db: AsyncSession, admin: User, action: str, entity: str, detail: str) -> None:
    db.add(
        AuditLog(
            id=str(uuid4()),
            actor_id=admin.id,
            action=action,
            entity_type="admin_setting",
            entity_id=entity[:36],
            detail=detail[:2000],
        )
    )


async def _upsert_setting(db: AsyncSession, key: str, value: str) -> None:
    await set_raw(db, key, value)


# ------------------------------------------------------------------ public
@public_router.get("/config")
async def site_config(db: AsyncSession = Depends(get_db)):
    """Everything the storefront needs to respect admin switches."""
    return await public_site_config(db)


# ------------------------------------------------------------ feature flags
@admin_router.get("/feature-flags")
async def list_feature_flags(db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    flags = await public_site_config(db)
    current = flags["features"]
    return [
        {"key": f["key"], "label": f["label"], "description": f["description"], "group": f["group"], "enabled": current.get(f["key"], f["default"])}
        for f in FEATURE_FLAGS
    ]


@admin_router.put("/feature-flags/{key}")
async def update_feature_flag(key: str, payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    if key not in FEATURE_KEYS:
        raise HTTPException(status_code=404, detail="Unknown feature flag")
    enabled = payload.get("enabled")
    if not isinstance(enabled, bool):
        raise HTTPException(status_code=422, detail="enabled must be a boolean")
    await set_flag(db, key, enabled)
    _audit(db, admin, "update_feature_flag", f"feature.{key}", f"enabled={str(enabled).lower()}")
    await db.flush()
    return {"key": key, "enabled": enabled}


# ---------------------------------------------------------------- payments
@admin_router.get("/payments/config")
async def get_payments_config(db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    return await payment_config(db)


@admin_router.put("/payments/config")
async def update_payments_config(payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    if not isinstance(payload, dict) or not payload:
        raise HTTPException(status_code=422, detail="Provide mock_mode, active_gateway and/or gateways")
    changed: list[str] = []

    if "mock_mode" in payload:
        if not isinstance(payload["mock_mode"], bool):
            raise HTTPException(status_code=422, detail="mock_mode must be a boolean")
        await _upsert_setting(db, PAYMENT_MOCK_MODE_KEY, "true" if payload["mock_mode"] else "false")
        changed.append(f"mock_mode={str(payload['mock_mode']).lower()}")

    if "active_gateway" in payload:
        codes = {g["code"] for g in PAYMENT_GATEWAYS}
        if payload["active_gateway"] not in codes:
            raise HTTPException(status_code=422, detail=f"active_gateway must be one of {sorted(codes)}")
        await _upsert_setting(db, PAYMENT_ACTIVE_GATEWAY_KEY, payload["active_gateway"])
        changed.append(f"active_gateway={payload['active_gateway']}")

    gateways = payload.get("gateways")
    if gateways is not None:
        if not isinstance(gateways, dict):
            raise HTTPException(status_code=422, detail="gateways must be an object of {code: boolean}")
        valid = {g["code"] for g in PAYMENT_GATEWAYS}
        for code, enabled in gateways.items():
            if code not in valid:
                raise HTTPException(status_code=422, detail=f"Unknown gateway: {code}")
            if not isinstance(enabled, bool):
                raise HTTPException(status_code=422, detail=f"gateways.{code} must be a boolean")
            await _upsert_setting(db, f"{PAYMENT_ENABLED_PREFIX}{code}", "true" if enabled else "false")
            changed.append(f"gateway.{code}={str(enabled).lower()}")

    if not changed:
        raise HTTPException(status_code=422, detail="No valid payment settings provided")
    _audit(db, admin, "update_payments_config", "payments", ", ".join(changed))
    await db.flush()
    return await payment_config(db)


# ---------------------------------------------------------------- couriers
@admin_router.get("/couriers")
async def list_couriers(db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    return await courier_config(db)


@admin_router.put("/couriers/{code}")
async def update_courier(code: str, payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    valid = {c["code"] for c in await courier_config(db)}
    if code not in valid:
        raise HTTPException(status_code=404, detail="Unknown courier provider")
    enabled = payload.get("enabled")
    if not isinstance(enabled, bool):
        raise HTTPException(status_code=422, detail="enabled must be a boolean")
    await _upsert_setting(db, f"{COURIER_ENABLED_PREFIX}{code}", "true" if enabled else "false")
    _audit(db, admin, "update_courier", f"courier.{code}", f"enabled={str(enabled).lower()}")
    await db.flush()
    return {"code": code, "enabled": enabled}


@admin_router.put("/couriers")
async def update_courier_mode(payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    if "mock_mode" not in payload or not isinstance(payload["mock_mode"], bool):
        raise HTTPException(status_code=422, detail="mock_mode (boolean) is required")
    await _upsert_setting(db, COURIER_MOCK_MODE_KEY, "true" if payload["mock_mode"] else "false")
    _audit(db, admin, "update_courier_mode", "couriers", f"mock_mode={str(payload['mock_mode']).lower()}")
    await db.flush()
    return {"mock_mode": payload["mock_mode"]}


# ------------------------------------------------------------ delivery zones
def _zone_payload(z: DeliveryZone) -> dict:
    return {
        "id": z.id,
        "name": z.name,
        "pincode_prefix": z.pincode_prefix,
        "delivery_method": z.delivery_method,
        "base_charge": str(z.base_charge),
        "cod_allowed": z.cod_allowed,
        "eta_days_min": z.eta_days_min,
        "eta_days_max": z.eta_days_max,
    }


def _validate_zone(payload: dict, *, partial: bool = False) -> dict:
    data: dict = {}
    if "name" in payload or not partial:
        name = (payload.get("name") or "").strip()
        if not name:
            raise HTTPException(status_code=422, detail="name is required")
        data["name"] = name
    if "pincode_prefix" in payload or not partial:
        prefix = str(payload.get("pincode_prefix") or "").strip()
        if not re.fullmatch(r"[1-9][0-9]{0,5}", prefix):
            raise HTTPException(status_code=422, detail="pincode_prefix must be 1–6 digits and start with 1–9")
        data["pincode_prefix"] = prefix
    if "delivery_method" in payload:
        method = payload["delivery_method"]
        if method not in DELIVERY_METHODS:
            raise HTTPException(status_code=422, detail=f"delivery_method must be one of {sorted(DELIVERY_METHODS)}")
        data["delivery_method"] = method
    if "base_charge" in payload:
        try:
            charge = Decimal(str(payload["base_charge"]))
        except InvalidOperation:
            raise HTTPException(status_code=422, detail="base_charge must be a number")
        if charge < 0 or charge > Decimal("100000"):
            raise HTTPException(status_code=422, detail="base_charge must be between 0 and 100000")
        data["base_charge"] = charge.quantize(Decimal("0.01"))
    if "cod_allowed" in payload:
        if not isinstance(payload["cod_allowed"], bool):
            raise HTTPException(status_code=422, detail="cod_allowed must be a boolean")
        data["cod_allowed"] = payload["cod_allowed"]
    for key in ("eta_days_min", "eta_days_max"):
        if key in payload:
            try:
                val = int(payload[key])
            except (TypeError, ValueError):
                raise HTTPException(status_code=422, detail=f"{key} must be an integer")
            if val < 0 or val > 60:
                raise HTTPException(status_code=422, detail=f"{key} must be between 0 and 60")
            data[key] = val
    return data


@admin_router.get("/delivery/zones")
async def list_zones(db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    rows = (await db.execute(select(DeliveryZone).order_by(DeliveryZone.pincode_prefix))).scalars().all()
    return [_zone_payload(z) for z in rows]


@admin_router.post("/delivery/zones", status_code=201)
async def create_zone(payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    data = _validate_zone(payload)
    defaults: dict = {
        "id": str(uuid4()),
        "delivery_method": "standard",
        "base_charge": Decimal("0.00"),
        "cod_allowed": True,
        "eta_days_min": 2,
        "eta_days_max": 5,
    }
    defaults.update(data)
    zone = DeliveryZone(**defaults)
    db.add(zone)
    _audit(db, admin, "create_delivery_zone", f"zone.{zone.id}", f"name={zone.name}, prefix={zone.pincode_prefix}")
    await db.flush()
    return _zone_payload(zone)


@admin_router.put("/delivery/zones/{zone_id}")
async def update_zone(zone_id: str, payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    zone = await db.get(DeliveryZone, zone_id)
    if not zone:
        raise HTTPException(status_code=404, detail="Delivery zone not found")
    data = _validate_zone(payload, partial=True)
    if not data:
        raise HTTPException(status_code=422, detail="No valid fields provided")
    for key, value in data.items():
        setattr(zone, key, value)
    _audit(db, admin, "update_delivery_zone", f"zone.{zone.id}", ", ".join(f"{k}={v}" for k, v in data.items()))
    await db.flush()
    return _zone_payload(zone)


@admin_router.delete("/delivery/zones/{zone_id}", status_code=204)
async def delete_zone(zone_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    zone = await db.get(DeliveryZone, zone_id)
    if not zone:
        raise HTTPException(status_code=404, detail="Delivery zone not found")
    await db.delete(zone)
    _audit(db, admin, "delete_delivery_zone", f"zone.{zone_id}", f"name={zone.name}")
    await db.flush()
    return None


# ---------------------------------------------------------------- invoicing
@admin_router.get("/invoice-settings")
async def get_invoice_settings(db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    values = await invoice_settings(db)
    return {
        "fields": [
            {
                "key": item["key"],
                "label": item["label"],
                "default": item["default"],
                "multiline": bool(item.get("multiline")),
                "env": item["env"],
                "value": values.get(item["key"], item["default"]),
            }
            for item in INVOICE_SETTINGS
        ],
        "values": values,
    }


@admin_router.put("/invoice-settings")
async def update_invoice_settings(payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    raw = (payload or {}).get("values")
    if not isinstance(raw, dict) or not raw:
        raise HTTPException(status_code=422, detail="Provide a values object")

    unknown = [key for key in raw if key not in INVOICE_SETTINGS_KEYS]
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unknown invoice settings: {', '.join(sorted(unknown))}")

    for key, value in raw.items():
        if value is None:
            continue
        text = str(value).strip()
        if len(text) > 500:
            raise HTTPException(status_code=422, detail=f"{key} is too long (max 500 characters)")
        if key == "number_prefix" and not re.fullmatch(r"[A-Za-z0-9/_\\-]{1,12}", text):
            raise HTTPException(status_code=422, detail="number_prefix may only contain letters, digits, /, _ and -")
        await set_raw(db, f"{INVOICE_SETTINGS_PREFIX}{key}", text, description=f"Invoice setting: {key}")

    _audit(db, admin, "update_invoice_settings", "invoice_settings", ", ".join(sorted(raw)))
    await db.flush()
    return await get_invoice_settings(db=db, admin=admin)

