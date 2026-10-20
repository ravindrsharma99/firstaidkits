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
from app.modules.orders.status_map import tracking_event_to_status
from app.schemas.common import OrderOut, OrderStatusOut, Page

router = APIRouter(prefix="/orders", tags=["orders"])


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
                "status": tracking_event_to_status(e.status),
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


@router.get("/{order_id}/returnable")
async def my_returnable_items(order_id: str, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    """Which lines of this order the customer can still send back."""
    await _authorize_order(db, order_id, user)
    from app.modules.returns.service import ReturnService

    return await ReturnService(db).returnable(order_id)


@router.get("/{order_id}/returns")
async def my_returns(order_id: str, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    await _authorize_order(db, order_id, user)
    from app.modules.returns.service import ReturnService

    service = ReturnService(db)
    order = await service.load_order(order_id)
    from sqlalchemy import select as _select

    from app.models.returns import ReturnRequest

    rows = (
        await db.execute(
            _select(ReturnRequest)
            .where(ReturnRequest.order_id == order.id)
            .order_by(ReturnRequest.created_at.desc())
        )
    ).scalars().all()
    return {"items": [await service.payload(row) for row in rows]}


@router.post("/{order_id}/returns", status_code=201)
async def request_return(
    order_id: str,
    payload: dict | None = None,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Customer-initiated return request. Ends up in the admin returns queue."""
    from fastapi import HTTPException

    from app.modules.admin.common import audit
    from app.modules.returns.service import ReturnService

    order = await _authorize_order(db, order_id, user)
    payload = payload or {}
    item_id = str(payload.get("order_item_id") or "").strip()
    if not item_id:
        raise HTTPException(status_code=422, detail="order_item_id is required.")
    reason = str(payload.get("reason") or "").strip()
    if len(reason) < 3:
        raise HTTPException(status_code=422, detail="Please explain the reason for the return.")
    try:
        quantity = int(payload.get("quantity", 1))
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail="quantity must be a whole number.")
    resolution = payload.get("resolution") or "refund"
    if resolution not in ("refund", "replace"):
        raise HTTPException(status_code=422, detail="resolution must be 'refund' or 'replace'.")

    service = ReturnService(db)
    record = await service.create(
        order_id=order.id,
        order_item_id=item_id,
        quantity=quantity,
        reason=reason,
        resolution=resolution,
        refund_amount=None,
        actor=user.email,
    )
    audit(db, user, "request_return", "return_request", record.id, f"{record.return_number} by customer {user.email}")
    await db.flush()
    return await service.payload(record)


@router.get("/{order_id}/invoice.html")
async def my_invoice_html(order_id: str, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    """Printable GST tax invoice for the customer's own order."""
    from fastapi.responses import HTMLResponse

    from app.modules.orders.invoicing import build_invoice, render_invoice_html

    order = await _authorize_order(db, order_id, user)
    if order.status == "placed":
        from fastapi import HTTPException

        raise HTTPException(status_code=409, detail="An invoice is available once the order is confirmed.")
    invoice = await build_invoice(db, order)
    return HTMLResponse(render_invoice_html(invoice))


@router.get("/{order_id}/invoice")
async def my_invoice(order_id: str, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    from app.modules.orders.invoicing import build_invoice

    order = await _authorize_order(db, order_id, user)
    if order.status == "placed":
        from fastapi import HTTPException

        raise HTTPException(status_code=409, detail="An invoice is available once the order is confirmed.")
    return await build_invoice(db, order)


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
