import json

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import get_current_user, require_staff
from app.core.exceptions import Forbidden, NotFound
from app.integrations.registry import get_adapter
from app.models.order import Order, OrderStatusHistory
from app.models.user import User
from app.schemas.common import OrderOut, OrderStatusOut, Page

router = APIRouter(prefix="/orders", tags=["orders"])

TRACKING_STATUS_MAP = {
    "picked_up": "shipped",
    "in_transit": "in_transit",
    "out_for_delivery": "out_for_delivery",
    "delivered": "delivered",
    "packed": "packed",
}


def _load_order_stmt(order_id: str):
    return select(Order).where(Order.id == order_id).options(selectinload(Order.items))


async def _authorize_order(db: AsyncSession, order_id: str, user: User) -> Order:
    order = (await db.execute(_load_order_stmt(order_id))).scalar_one_or_none()
    if not order:
        raise NotFound("Order not found")
    if order.user_id != user.id and user.role not in ("admin", "staff"):
        raise Forbidden("You do not have access to this order")
    return order


@router.get("", response_model=Page[OrderOut])
async def list_my_orders(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user), page: int = 1, page_size: int = 20):
    stmt = select(Order).where(Order.user_id == user.id).options(selectinload(Order.items)).order_by(Order.created_at.desc()).offset((page - 1) * page_size).limit(page_size)
    items = (await db.execute(stmt)).scalars().all()
    total = (await db.execute(select(Order).where(Order.user_id == user.id))).scalars().all()
    count = len(total)
    return Page(items=items, total=count, page=page, page_size=page_size, pages=(count + page_size - 1) // page_size if count else 0)


@router.get("/{order_id}", response_model=OrderOut)
async def get_order(order_id: str, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    return await _authorize_order(db, order_id, user)


@router.get("/{order_id}/tracking", response_model=OrderStatusOut)
async def track_order(order_id: str, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    order = await _authorize_order(db, order_id, user)
    history = (await db.execute(select(OrderStatusHistory).where(OrderStatusHistory.order_id == order.id).order_by(OrderStatusHistory.created_at))).scalars().all()
    # Live tracking from the courier (mock or real).
    tracking: list[dict] = []
    courier_name = order.courier_provider
    if order.awb and order.courier_provider:
        adapter = get_adapter(order.courier_provider)
        events = await adapter.get_tracking_details(order.awb)
        tracking = [
            {
                "status": TRACKING_EVENT_TO_STATUS(e.status),
                "description": e.description,
                "location": e.location,
                "occurred_at": e.occurred_at.isoformat() if e.occurred_at else None,
                "is_mock": adapter.is_mock,
            }
            for e in events
        ]
    address = json.loads(order.address_snapshot) if order.address_snapshot else None
    return OrderStatusOut(
        order_number=order.order_number,
        status=order.status,
        history=[{"from": h.from_status, "to": h.to_status, "note": h.note, "at": h.created_at.isoformat()} for h in history],
        courier_name=courier_name,
        awb=order.awb,
        tracking=tracking,
        estimated_delivery=order.estimated_delivery,
    )


def TRACKING_EVENT_TO_STATUS(status: str) -> str:
    return TRACKING_STATUS_MAP.get(status, status)


@router.post("/{order_id}/cancel")
async def cancel_order(order_id: str, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    from datetime import datetime, timezone
    from uuid import uuid4

    from app.models.enums import OrderStatus
    from app.models.inventory import Inventory, InventoryReservation

    order = await _authorize_order(db, order_id, user)
    cancellable = order.status in ("placed", "payment_confirmed", "confirmed", "prescription_pending")
    if not cancellable:
        raise Forbidden("This order can no longer be cancelled")

    order.status = OrderStatus.CANCELLED.value
    # Release reservations and restore reserved counts so stock is available again.
    reservations = (
        await db.execute(
            select(InventoryReservation).where(
                InventoryReservation.order_id == order.id,
                InventoryReservation.consumed_at.is_(None),
                InventoryReservation.released_at.is_(None),
            )
        )
    ).scalars().all()
    for r in reservations:
        inv = (
            await db.execute(
                select(Inventory).where(Inventory.product_id == r.product_id, Inventory.warehouse_id == r.warehouse_id)
            )
        ).scalars().first()
        if inv:
            inv.quantity_reserved = max(inv.quantity_reserved - r.quantity, 0)
        r.released_at = datetime.now(timezone.utc)
    db.add(OrderStatusHistory(id=str(uuid4()), order_id=order.id, to_status=OrderStatus.CANCELLED.value, note="Cancelled by customer", actor=user.email))
    await db.flush()
    return {"status": "cancelled", "order_number": order.order_number}
