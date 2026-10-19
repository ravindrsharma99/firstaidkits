"""Admin user management: search, roles, activation.

Safety rails: an admin can never demote or deactivate their own account, and the
last remaining active admin cannot be demoted or deactivated.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import require_admin
from app.models.enums import OrderStatus, UserRole
from app.models.order import Order
from app.models.user import Address, User
from app.modules.admin.common import audit

router = APIRouter(prefix="/admin", tags=["admin-users"])

ASSIGNABLE_ROLES = {"customer", "staff", "admin", "prescription_reviewer"}
REVENUE_STATUSES = [
    OrderStatus.DELIVERED.value,
    OrderStatus.SHIPPED.value,
    OrderStatus.IN_TRANSIT.value,
    OrderStatus.OUT_FOR_DELIVERY.value,
    OrderStatus.PACKED.value,
    OrderStatus.CONFIRMED.value,
    OrderStatus.PROCESSING.value,
]


async def _active_admin_count(db: AsyncSession, exclude_id: str | None = None) -> int:
    stmt = select(func.count()).select_from(User).where(User.role == UserRole.ADMIN, User.is_active.is_(True))
    if exclude_id:
        stmt = stmt.where(User.id != exclude_id)
    return int((await db.execute(stmt)).scalar() or 0)


def _user_payload(user: User, orders_count: int = 0, total_spent: str = "0.00") -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "phone": user.phone,
        "full_name": user.full_name,
        "role": user.role,
        "is_active": user.is_active,
        "is_verified": user.is_verified,
        "marketing_consent": user.marketing_consent,
        "created_at": user.created_at.isoformat() if user.created_at else None,
        "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None,
        "orders_count": orders_count,
        "total_spent": total_spent,
    }


@router.get("/users")
async def list_users(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
    q: str | None = None,
    role: str | None = None,
    is_active: bool | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200),
):
    from fastapi import HTTPException

    if role and role not in ASSIGNABLE_ROLES and role != "prescription_reviewer":
        raise HTTPException(status_code=422, detail=f"role must be one of {sorted(ASSIGNABLE_ROLES)}")

    stmt = select(User)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(User.email.ilike(like), User.full_name.ilike(like), User.phone.ilike(like)))
    if role:
        stmt = stmt.where(User.role == role)
    if is_active is not None:
        stmt = stmt.where(User.is_active.is_(is_active))

    stmt = stmt.order_by(User.created_at.desc())
    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar() or 0
    users = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()
    user_ids = [u.id for u in users]

    counts: dict[str, int] = {}
    spend: dict[str, str] = {}
    if user_ids:
        counts = dict(
            (await db.execute(select(Order.user_id, func.count()).where(Order.user_id.in_(user_ids)).group_by(Order.user_id))).all()
        )
        spend_rows = (
            await db.execute(
                select(Order.user_id, func.coalesce(func.sum(Order.total), 0))
                .where(Order.user_id.in_(user_ids), Order.status.in_(REVENUE_STATUSES))
                .group_by(Order.user_id)
            )
        ).all()
        spend = {uid: str(total_amount) for uid, total_amount in spend_rows}

    return {
        "items": [_user_payload(u, int(counts.get(u.id, 0)), spend.get(u.id, "0.00")) for u in users],
        "total": total,
        "page": page,
        "page_size": page_size,
        "pages": (total + page_size - 1) // page_size if total else 0,
        "roles": sorted(ASSIGNABLE_ROLES),
    }


@router.get("/users/{user_id}")
async def get_user(user_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    counts = (await db.execute(select(func.count()).select_from(Order).where(Order.user_id == user.id))).scalar() or 0
    spend = (
        await db.execute(select(func.coalesce(func.sum(Order.total), 0)).where(Order.user_id == user.id, Order.status.in_(REVENUE_STATUSES)))
    ).scalar() or 0
    addresses = (await db.execute(select(Address).where(Address.user_id == user.id))).scalars().all()
    orders = (
        await db.execute(select(Order).where(Order.user_id == user.id).order_by(Order.created_at.desc()).limit(5))
    ).scalars().all()

    detail = _user_payload(user, int(counts), str(spend))
    detail["addresses"] = [
        {
            "id": a.id,
            "full_name": a.full_name,
            "phone": a.phone,
            "line1": a.line1,
            "line2": a.line2,
            "city": a.city,
            "state": a.state,
            "pincode": a.pincode,
            "is_default": a.is_default,
        }
        for a in addresses
    ]
    detail["recent_orders"] = [
        {
            "id": o.id,
            "order_number": o.order_number,
            "status": o.status,
            "total": str(o.total),
            "created_at": o.created_at.isoformat() if o.created_at else None,
        }
        for o in orders
    ]
    return detail


@router.put("/users/{user_id}")
async def update_user(user_id: str, payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if not isinstance(payload, dict) or not payload:
        raise HTTPException(status_code=422, detail="No fields provided")

    role = payload.get("role")
    is_active = payload.get("is_active")
    is_verified = payload.get("is_verified")

    if role is not None and role not in ASSIGNABLE_ROLES:
        raise HTTPException(status_code=422, detail=f"role must be one of {sorted(ASSIGNABLE_ROLES)}")
    if is_active is not None and not isinstance(is_active, bool):
        raise HTTPException(status_code=422, detail="is_active must be a boolean")
    if is_verified is not None and not isinstance(is_verified, bool):
        raise HTTPException(status_code=422, detail="is_verified must be a boolean")
    if role is None and is_active is None and is_verified is None:
        raise HTTPException(status_code=422, detail="Provide role, is_active and/or is_verified")

    changed: list[str] = []

    if role is not None and role != user.role:
        if user.id == admin.id:
            raise HTTPException(status_code=409, detail="You cannot change your own role.")
        if user.role == UserRole.ADMIN and await _active_admin_count(db, exclude_id=user.id) == 0:
            raise HTTPException(status_code=409, detail="This is the last active admin — promote another admin first.")
        user.role = role
        changed.append(f"role={role}")

    if is_active is not None and is_active != user.is_active:
        if user.id == admin.id and not is_active:
            raise HTTPException(status_code=409, detail="You cannot deactivate your own account.")
        if not is_active and user.role == UserRole.ADMIN and await _active_admin_count(db, exclude_id=user.id) == 0:
            raise HTTPException(status_code=409, detail="This is the last active admin — promote another admin first.")
        user.is_active = is_active
        changed.append(f"is_active={str(is_active).lower()}")

    if is_verified is not None and is_verified != user.is_verified:
        user.is_verified = is_verified
        changed.append(f"is_verified={str(is_verified).lower()}")

    if not changed:
        return _user_payload(user, 0, "0.00")

    audit(db, admin, "update_user", "user", user.id, ", ".join(changed))
    await db.flush()
    return _user_payload(user)
