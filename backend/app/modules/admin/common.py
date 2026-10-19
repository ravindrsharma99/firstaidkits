"""Shared helpers for the admin CRUD routers (products, categories, coupons…).

Kept dependency-free so every admin router validates and audits the same way.
"""

from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import AuditLog, User

# --------------------------------------------------------------------- slugs
_SLUG_STRIP = re.compile(r"[^a-z0-9]+")


def slugify(value: str) -> str:
    """URL-safe slug: lowercase, alphanumerics, single hyphens."""
    slug = _SLUG_STRIP.sub("-", (value or "").strip().lower()).strip("-")
    return slug[:255] or f"item-{uuid4().hex[:6]}"


# --------------------------------------------------------------------- audit
def audit(db: AsyncSession, actor: User, action: str, entity_type: str, entity_id: str | None, detail: str) -> None:
    """Write an admin audit row (best-effort; never raises)."""
    try:
        db.add(
            AuditLog(
                id=str(uuid4()),
                actor_id=actor.id,
                action=action,
                entity_type=entity_type,
                entity_id=(entity_id or None) and str(entity_id)[:36],
                detail=(detail or "")[:2000],
            )
        )
    except Exception:  # pragma: no cover - audit must never break a request
        pass


# -------------------------------------------------------------------- money
def parse_money(value, field: str, *, min_value: Decimal = Decimal("0.00"), max_value: Decimal = Decimal("10000000.00")) -> Decimal:
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError):
        raise HTTPException(status_code=422, detail=f"{field} must be a number")
    if amount < min_value or amount > max_value:
        raise HTTPException(status_code=422, detail=f"{field} must be between {min_value} and {max_value}")
    return amount.quantize(Decimal("0.01"))


def parse_int(value, field: str, *, min_value: int = 0, max_value: int = 1000000) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail=f"{field} must be an integer")
    if number < min_value or number > max_value:
        raise HTTPException(status_code=422, detail=f"{field} must be between {min_value} and {max_value}")
    return number


# ------------------------------------------------------- kit content manifest
# Product names frequently carry the item count, e.g.
#   "Basic Home First Aid Kit (40 items)"  •  "Office Kit – 20 Pcs"
_COUNT_IN_NAME = re.compile(r"(\d{1,5})\s*(?:items?|pcs|pieces|count|ct)\b", re.IGNORECASE)


def declared_item_count(name: str) -> int | None:
    """The item count advertised in the product name, if any."""
    match = _COUNT_IN_NAME.search(name or "")
    if not match:
        return None
    return int(match.group(1))


def normalise_contents(raw) -> list[dict] | None:
    """Validate + normalise a kit manifest to ``[{"qty": int, "name": str}]``.

    ``None``/empty means "no manifest" (a plain single-item supply).
    """
    if raw in (None, "", []):
        return None
    if not isinstance(raw, list):
        raise HTTPException(status_code=422, detail="contents must be a list of {qty, name} objects")
    if len(raw) > 200:
        raise HTTPException(status_code=422, detail="contents cannot have more than 200 entries")
    entries: list[dict] = []
    for index, entry in enumerate(raw):
        if not isinstance(entry, dict):
            raise HTTPException(status_code=422, detail=f"contents[{index}] must be an object with qty and name")
        name = str(entry.get("name") or "").strip()
        if not name:
            raise HTTPException(status_code=422, detail=f"contents[{index}].name is required")
        qty = parse_int(entry.get("qty"), f"contents[{index}].qty", min_value=1, max_value=100000)
        entries.append({"qty": qty, "name": name[:200]})
    return entries


def manifest_total(contents: list[dict] | None) -> int:
    return sum(int(entry.get("qty") or 0) for entry in (contents or []))


def manifest_conflict(name: str, contents: list[dict] | None) -> str | None:
    """Return an error message when the name's item count and the manifest disagree."""
    declared = declared_item_count(name)
    if declared is None or not contents:
        return None
    total = manifest_total(contents)
    if total != declared:
        return (
            f"The product name advertises {declared} items but the kit manifest adds up to {total}. "
            "Make them match so customers see accurate contents."
        )
    return None
