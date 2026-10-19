"""Admin CRUD for marketing content: coupons, homepage banners, B2B quotes."""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import require_admin
from app.models.marketing import Banner, BulkQuoteRequest, Coupon
from app.models.user import User
from app.modules.admin.common import audit, parse_int, parse_money

router = APIRouter(prefix="/admin", tags=["admin-marketing"])

DISCOUNT_TYPES = {"percentage", "flat"}
BANNER_PLACEMENTS = {"home_hero", "home_strip", "category", "checkout", "pdp"}
QUOTE_STATUSES = {"pending", "contacted", "quoted", "won", "lost"}


def _parse_dt(value, field: str) -> datetime | None:
    from fastapi import HTTPException

    if value in (None, ""):
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        try:
            dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except ValueError:
            raise HTTPException(status_code=422, detail=f"{field} must be an ISO-8601 date")
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


# ------------------------------------------------------------------- coupons
def _coupon_payload(coupon: Coupon) -> dict:
    now = datetime.now(timezone.utc)
    valid_until = coupon.valid_until
    if valid_until and valid_until.tzinfo is None:
        valid_until = valid_until.replace(tzinfo=timezone.utc)
    valid_from = coupon.valid_from
    if valid_from and valid_from.tzinfo is None:
        valid_from = valid_from.replace(tzinfo=timezone.utc)
    expired = bool(valid_until and valid_until < now)
    exhausted = bool(coupon.usage_limit is not None and coupon.used_count >= coupon.usage_limit)
    return {
        "id": coupon.id,
        "code": coupon.code,
        "description": coupon.description,
        "discount_type": coupon.discount_type,
        "discount_value": str(coupon.discount_value),
        "max_discount_amount": str(coupon.max_discount_amount) if coupon.max_discount_amount is not None else None,
        "min_order_amount": str(coupon.min_order_amount),
        "usage_limit": coupon.usage_limit,
        "used_count": coupon.used_count,
        "per_user_limit": coupon.per_user_limit,
        "valid_from": valid_from.isoformat() if valid_from else None,
        "valid_until": valid_until.isoformat() if valid_until else None,
        "is_active": coupon.is_active,
        "expired": expired,
        "exhausted": exhausted,
        "usable": bool(coupon.is_active and not expired and not exhausted),
        "created_at": coupon.created_at.isoformat() if coupon.created_at else None,
    }


def _validate_coupon_payload(payload: dict, *, partial: bool) -> dict:
    from fastapi import HTTPException

    data: dict = {}
    if "code" in payload or not partial:
        code = str(payload.get("code") or "").strip().upper()
        if len(code) < 3:
            raise HTTPException(status_code=422, detail="code must be at least 3 characters")
        if not code.replace("-", "").replace("_", "").isalnum():
            raise HTTPException(status_code=422, detail="code may only contain letters, digits, hyphen and underscore")
        data["code"] = code[:60]

    if "discount_type" in payload or not partial:
        dtype = payload.get("discount_type", "percentage")
        if dtype not in DISCOUNT_TYPES:
            raise HTTPException(status_code=422, detail=f"discount_type must be one of {sorted(DISCOUNT_TYPES)}")
        data["discount_type"] = dtype

    if "discount_value" in payload or not partial:
        value = parse_money(payload.get("discount_value", "0.00"), "discount_value", min_value=Decimal("0.00"))
        dtype = data.get("discount_type") or payload.get("discount_type", "percentage")
        if dtype == "percentage" and value <= 0:
            raise HTTPException(status_code=422, detail="discount_value must be greater than 0")
        if dtype == "percentage" and value > 100:
            raise HTTPException(status_code=422, detail="percentage discount cannot exceed 100")
        data["discount_value"] = value

    if "max_discount_amount" in payload:
        raw = payload["max_discount_amount"]
        data["max_discount_amount"] = None if raw in (None, "") else parse_money(raw, "max_discount_amount")
    if "min_order_amount" in payload:
        data["min_order_amount"] = parse_money(payload["min_order_amount"], "min_order_amount")
    for field in ("usage_limit", "per_user_limit"):
        if field in payload:
            raw = payload[field]
            data[field] = None if raw in (None, "") else parse_int(raw, field, min_value=1, max_value=1000000)
    for field in ("valid_from", "valid_until"):
        if field in payload:
            data[field] = _parse_dt(payload[field], field)
    if "description" in payload:
        data["description"] = payload["description"]
    if "is_active" in payload:
        if not isinstance(payload["is_active"], bool):
            raise HTTPException(status_code=422, detail="is_active must be a boolean")
        data["is_active"] = payload["is_active"]
    return data


@router.get("/coupons")
async def list_coupons(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
    q: str | None = None,
    usable_only: bool = False,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
):
    stmt = select(Coupon)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Coupon.code.ilike(like), Coupon.description.ilike(like)))
    stmt = stmt.order_by(Coupon.created_at.desc())
    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar() or 0
    rows = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()
    items = [_coupon_payload(c) for c in rows]
    if usable_only:
        items = [c for c in items if c["usable"]]
        total = len(items)
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.post("/coupons", status_code=201)
async def create_coupon(payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    data = _validate_coupon_payload(payload or {}, partial=False)
    if (await db.execute(select(Coupon.id).where(Coupon.code == data["code"]))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="A coupon with this code already exists")

    if data.get("valid_from") and data.get("valid_until") and data["valid_until"] <= data["valid_from"]:
        raise HTTPException(status_code=422, detail="valid_until must be after valid_from")

    coupon = Coupon(
        id=str(uuid4()),
        code=data["code"],
        description=data.get("description"),
        discount_type=data.get("discount_type", "percentage"),
        discount_value=data.get("discount_value", Decimal("0.00")),
        max_discount_amount=data.get("max_discount_amount"),
        min_order_amount=data.get("min_order_amount", Decimal("0.00")),
        usage_limit=data.get("usage_limit"),
        per_user_limit=data.get("per_user_limit"),
        valid_from=data.get("valid_from") or datetime.now(timezone.utc),
        valid_until=data.get("valid_until"),
        is_active=data.get("is_active", True),
    )
    db.add(coupon)
    audit(db, admin, "create_coupon", "coupon", coupon.id, f"{coupon.code} {coupon.discount_type}={coupon.discount_value}")
    await db.flush()
    return _coupon_payload(coupon)


@router.put("/coupons/{coupon_id}")
async def update_coupon(coupon_id: str, payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    coupon = await db.get(Coupon, coupon_id)
    if not coupon:
        raise HTTPException(status_code=404, detail="Coupon not found")
    data = _validate_coupon_payload(payload or {}, partial=True)
    if not data:
        raise HTTPException(status_code=422, detail="No valid fields provided")

    if "code" in data and data["code"] != coupon.code:
        if (await db.execute(select(Coupon.id).where(Coupon.code == data["code"], Coupon.id != coupon.id))).scalar_one_or_none():
            raise HTTPException(status_code=409, detail="A coupon with this code already exists")

    valid_from = data.get("valid_from", coupon.valid_from)
    valid_until = data.get("valid_until", coupon.valid_until)
    if valid_from and valid_until and valid_until <= valid_from:
        raise HTTPException(status_code=422, detail="valid_until must be after valid_from")

    for field, value in data.items():
        setattr(coupon, field, value)

    audit(db, admin, "update_coupon", "coupon", coupon.id, ", ".join(f"{k}={v}" for k, v in data.items()))
    await db.flush()
    return _coupon_payload(coupon)


@router.delete("/coupons/{coupon_id}")
async def delete_coupon(coupon_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    """Delete an unused coupon; a coupon that has been redeemed is deactivated instead."""
    from fastapi import HTTPException

    coupon = await db.get(Coupon, coupon_id)
    if not coupon:
        raise HTTPException(status_code=404, detail="Coupon not found")

    if coupon.used_count:
        coupon.is_active = False
        audit(db, admin, "deactivate_coupon", "coupon", coupon.id, f"used_count={coupon.used_count}")
        await db.flush()
        return {"id": coupon.id, "deleted": False, "is_active": False, "reason": "Coupon has redemptions — deactivated instead of deleted."}

    await db.delete(coupon)
    audit(db, admin, "delete_coupon", "coupon", coupon_id, coupon.code)
    await db.flush()
    return {"id": coupon_id, "deleted": True}


# ------------------------------------------------------------------- banners
def _banner_payload(banner: Banner) -> dict:
    return {
        "id": banner.id,
        "title": banner.title,
        "subtitle": banner.subtitle,
        "image_url": banner.image_url,
        "link_url": banner.link_url,
        "placement": banner.placement,
        "sort_order": banner.sort_order,
        "is_active": banner.is_active,
        "updated_at": banner.updated_at.isoformat() if banner.updated_at else None,
    }


def _validate_banner(payload: dict, *, partial: bool) -> dict:
    from fastapi import HTTPException

    data: dict = {}
    if "title" in payload or not partial:
        title = str(payload.get("title") or "").strip()
        if len(title) < 2:
            raise HTTPException(status_code=422, detail="title is required")
        data["title"] = title[:200]
    if "image_url" in payload or not partial:
        image_url = str(payload.get("image_url") or "").strip()
        if not image_url:
            raise HTTPException(status_code=422, detail="image_url is required")
        data["image_url"] = image_url[:500]
    if "placement" in payload:
        placement = payload["placement"]
        if placement not in BANNER_PLACEMENTS:
            raise HTTPException(status_code=422, detail=f"placement must be one of {sorted(BANNER_PLACEMENTS)}")
        data["placement"] = placement
    if "sort_order" in payload:
        data["sort_order"] = parse_int(payload["sort_order"], "sort_order", max_value=10000)
    if "is_active" in payload:
        if not isinstance(payload["is_active"], bool):
            raise HTTPException(status_code=422, detail="is_active must be a boolean")
        data["is_active"] = payload["is_active"]
    for field in ("subtitle", "link_url"):
        if field in payload:
            value = payload[field]
            data[field] = (str(value)[:500] or None) if value not in (None, "") else None
    return data


@router.get("/banners")
async def list_banners(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
    placement: str | None = None,
):
    stmt = select(Banner)
    if placement:
        stmt = stmt.where(Banner.placement == placement)
    rows = (await db.execute(stmt.order_by(Banner.placement, Banner.sort_order))).scalars().all()
    return [_banner_payload(b) for b in rows]


@router.post("/banners", status_code=201)
async def create_banner(payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    data = _validate_banner(payload or {}, partial=False)
    banner = Banner(
        id=str(uuid4()),
        title=data["title"],
        subtitle=data.get("subtitle"),
        image_url=data["image_url"],
        link_url=data.get("link_url"),
        placement=data.get("placement", "home_hero"),
        sort_order=data.get("sort_order", 0),
        is_active=data.get("is_active", True),
    )
    db.add(banner)
    audit(db, admin, "create_banner", "banner", banner.id, f"{banner.title} ({banner.placement})")
    await db.flush()
    return _banner_payload(banner)


@router.put("/banners/{banner_id}")
async def update_banner(banner_id: str, payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    banner = await db.get(Banner, banner_id)
    if not banner:
        raise HTTPException(status_code=404, detail="Banner not found")
    data = _validate_banner(payload or {}, partial=True)
    if not data:
        raise HTTPException(status_code=422, detail="No valid fields provided")
    for field, value in data.items():
        setattr(banner, field, value)
    audit(db, admin, "update_banner", "banner", banner.id, ", ".join(f"{k}={v}" for k, v in data.items()))
    await db.flush()
    return _banner_payload(banner)


@router.delete("/banners/{banner_id}", status_code=204)
async def delete_banner(banner_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    banner = await db.get(Banner, banner_id)
    if not banner:
        raise HTTPException(status_code=404, detail="Banner not found")
    await db.delete(banner)
    audit(db, admin, "delete_banner", "banner", banner_id, banner.title)
    await db.flush()
    return None


# ---------------------------------------------------------- corporate quotes
def _quote_payload(quote: BulkQuoteRequest) -> dict:
    return {
        "id": quote.id,
        "company": quote.company_name,
        "contact_name": quote.contact_name,
        "email": quote.email,
        "phone": quote.phone,
        "quantity": quote.quantity,
        "requirements": quote.requirements,
        "gstin": getattr(quote, "gstin", None),
        "estimated_budget": str(quote.estimated_budget) if getattr(quote, "estimated_budget", None) is not None else None,
        "status": quote.status,
        "created_at": quote.created_at.isoformat() if quote.created_at else None,
    }


@router.get("/corporate/quote-statuses")
async def quote_status_options(admin: User = Depends(require_admin)):
    return sorted(QUOTE_STATUSES)


@router.put("/corporate/quotes/{quote_id}")
async def update_corporate_quote(quote_id: str, payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    """Update status, quoted amount and/or the internal note (all optional)."""
    from decimal import Decimal

    from fastapi import HTTPException

    quote = await db.get(BulkQuoteRequest, quote_id)
    if not quote:
        raise HTTPException(status_code=404, detail="Quote request not found")

    payload = payload or {}
    changed: list[str] = []

    if "status" in payload:
        status = payload["status"]
        if status not in QUOTE_STATUSES:
            raise HTTPException(status_code=422, detail=f"status must be one of {sorted(QUOTE_STATUSES)}")
        quote.status = status
        changed.append(f"status={status}")

    if "quoted_amount" in payload:
        raw = payload["quoted_amount"]
        if raw in (None, ""):
            quote.quoted_amount = None
        else:
            try:
                value = Decimal(str(raw)).quantize(Decimal("0.01"))
            except Exception:
                raise HTTPException(status_code=422, detail="quoted_amount must be a number")
            if value < 0:
                raise HTTPException(status_code=422, detail="quoted_amount cannot be negative")
            quote.quoted_amount = value
        changed.append(f"quoted_amount={quote.quoted_amount}")

    if "admin_note" in payload:
        raw = payload["admin_note"]
        note = (str(raw).strip() if raw is not None else "") or None
        if note and len(note) > 2000:
            raise HTTPException(status_code=422, detail="admin_note is too long (max 2000 characters)")
        quote.admin_note = note
        changed.append("admin_note")

    if not changed:
        raise HTTPException(status_code=422, detail="Provide status, quoted_amount and/or admin_note")

    audit(db, admin, "update_corporate_quote", "bulk_quote_request", quote.id, ", ".join(changed))
    await db.flush()
    return _quote_payload(quote)
