import json
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import require_admin, require_reviewer, require_staff
from app.models.catalog import Product
from app.models.enums import OrderStatus, PaymentStatus, PrescriptionStatus, StockMovementType
from app.models.inventory import Inventory, ProductBatch, StockMovement, Warehouse
from app.models.order import Order
from app.models.payment import Payment, Refund
from app.models.prescription import Prescription
from app.models.shipping import DeliveryZone
from app.models.user import AuditLog, User
from app.models.marketing import BulkQuoteRequest, Coupon, Notification

router = APIRouter(prefix="/admin", tags=["admin"])


@router.get("/dashboard")
async def dashboard(db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    today = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    total_revenue = (await db.execute(select(func.coalesce(func.sum(Order.total), 0)).where(Order.status.in_([OrderStatus.DELIVERED.value, OrderStatus.SHIPPED.value, OrderStatus.IN_TRANSIT.value, OrderStatus.OUT_FOR_DELIVERY.value, OrderStatus.PACKED.value, OrderStatus.CONFIRMED.value, OrderStatus.PROCESSING.value])))).scalar() or Decimal("0")
    today_orders = (await db.execute(select(func.count()).select_from(Order).where(Order.created_at >= today))).scalar() or 0
    pending_orders = (await db.execute(select(func.count()).select_from(Order).where(Order.status.in_([OrderStatus.PLACED.value, OrderStatus.PAYMENT_CONFIRMED.value, OrderStatus.PROCESSING.value])))).scalar() or 0
    delivered = (await db.execute(select(func.count()).select_from(Order).where(Order.status == OrderStatus.DELIVERED.value))).scalar() or 0
    cancelled = (await db.execute(select(func.count()).select_from(Order).where(Order.status == OrderStatus.CANCELLED.value))).scalar() or 0
    pending_rx = (await db.execute(select(func.count()).select_from(Prescription).where(Prescription.status == PrescriptionStatus.PENDING.value))).scalar() or 0

    # Low stock
    low_stock = (await db.execute(select(Inventory).where(Inventory.quantity_on_hand - Inventory.quantity_reserved <= Inventory.reorder_level).limit(20))).scalars().all()
    low_stock_rows = [{"product_id": i.product_id, "warehouse_id": i.warehouse_id, "available": i.quantity_available, "reorder_level": i.reorder_level} for i in low_stock]

    # Expiring batches within 60 days
    soon = datetime.now(timezone.utc) + timedelta(days=60)
    expiring = (await db.execute(select(ProductBatch).where(ProductBatch.expiry_date <= soon, ProductBatch.quantity > 0).limit(20))).scalars().all()
    expiring_rows = [{"product_id": b.product_id, "batch": b.batch_number, "quantity": b.quantity, "expiry": b.expiry_date.isoformat() if b.expiry_date else None} for b in expiring]

    # Shipping subsidy reporting
    subsidy = (await db.execute(select(func.coalesce(func.sum(Order.merchant_subsidy), 0)))).scalar() or Decimal("0")
    courier_cost = (await db.execute(select(func.coalesce(func.sum(Order.courier_cost), 0)))).scalar() or Decimal("0")
    shipping_collected = (await db.execute(select(func.coalesce(func.sum(Order.shipping_charge), 0)))).scalar() or Decimal("0")
    refunds = (await db.execute(select(func.coalesce(func.sum(Refund.amount), 0)))).scalar() or Decimal("0")

    return {
        "today_orders": today_orders,
        "total_revenue": str(total_revenue),
        "pending_orders": pending_orders,
        "delivered_orders": delivered,
        "cancelled_orders": cancelled,
        "pending_prescriptions": pending_rx,
        "low_stock": low_stock_rows,
        "expiring_batches": expiring_rows,
        "total_courier_cost": str(courier_cost),
        "customer_shipping_collected": str(shipping_collected),
        "free_shipping_subsidy": str(subsidy),
        "total_refunds": str(refunds),
    }


def _order_filters(
    *,
    status: str | None,
    q: str | None,
    payment_status: str | None,
    from_date: str | None,
    to_date: str | None,
    delivery_method: str | None,
):
    """Shared WHERE clauses for the orders list and its CSV export."""
    conditions = []
    if status:
        values = [row.strip() for row in status.split(",") if row.strip()]
        valid = {row.value for row in OrderStatus}
        bad = [row for row in values if row not in valid]
        if bad:
            raise HTTPException(status_code=422, detail=f"Unknown order status: {', '.join(bad)}")
        if values:
            conditions.append(Order.status.in_(values))

    if payment_status:
        values = [row.strip() for row in payment_status.split(",") if row.strip()]
        valid = {row.value for row in PaymentStatus}
        bad = [row for row in values if row not in valid]
        if bad:
            raise HTTPException(status_code=422, detail=f"Unknown payment status: {', '.join(bad)}")
        if values:
            conditions.append(
                select(Payment.id)
                .where(Payment.order_id == Order.id, Payment.status.in_(values))
                .exists()
            )

    if delivery_method:
        conditions.append(Order.delivery_method == delivery_method)

    if q and q.strip():
        like = f"%{q.strip().lower()}%"
        conditions.append(
            or_(
                func.lower(Order.order_number).like(like),
                func.lower(func.coalesce(Order.awb, "")).like(like),
                func.lower(func.coalesce(Order.guest_email, "")).like(like),
                func.lower(func.coalesce(User.email, "")).like(like),
                func.lower(func.coalesce(User.phone, "")).like(like),
                # Phone/name/city live in the immutable address snapshot.
                func.lower(func.coalesce(Order.address_snapshot, "")).like(like),
                func.lower(func.coalesce(Order.po_reference, "")).like(like),
                func.lower(func.coalesce(Order.coupon_code, "")).like(like),
            )
        )

    for raw, is_end in ((from_date, False), (to_date, True)):
        if not raw:
            continue
        try:
            day = date.fromisoformat(raw)
        except ValueError:
            raise HTTPException(status_code=422, detail="Dates must use YYYY-MM-DD.")
        start = datetime.combine(day, time.min, tzinfo=timezone.utc)
        if is_end:
            conditions.append(Order.created_at < start + timedelta(days=1))
        else:
            conditions.append(Order.created_at >= start)
    return conditions


def _order_row(order: Order, email: str | None, payment_status: str | None) -> dict:
    try:
        address = json.loads(order.address_snapshot or "{}")
    except json.JSONDecodeError:
        address = {}
    return {
        "id": order.id,
        "order_number": order.order_number,
        "status": order.status,
        "payment_status": payment_status,
        "total": str(order.total),
        "delivery_method": order.delivery_method,
        "courier": order.courier_provider,
        "awb": order.awb,
        "customer_email": order.guest_email or email,
        "customer_name": address.get("full_name"),
        "city": address.get("city"),
        "state": address.get("state"),
        "item_count": len(order.items or []),
        "created_at": order.created_at.isoformat(),
    }


async def _payment_status_map(db: AsyncSession, order_ids: list[str]) -> dict[str, str]:
    if not order_ids:
        return {}
    rows = (
        await db.execute(
            select(Payment.order_id, Payment.status, Payment.created_at)
            .where(Payment.order_id.in_(order_ids))
            .order_by(Payment.created_at)
        )
    ).all()
    # Latest payment wins.
    return {order_id: status for order_id, status, _created in rows}


@router.get("/orders")
async def list_orders(
    db: AsyncSession = Depends(get_db),
    staff: User = Depends(require_staff),
    status: str | None = None,
    q: str | None = None,
    payment_status: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    delivery_method: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
):
    conditions = _order_filters(
        status=status,
        q=q,
        payment_status=payment_status,
        from_date=from_date,
        to_date=to_date,
        delivery_method=delivery_method,
    )
    base = select(Order).outerjoin(User, Order.user_id == User.id)
    if conditions:
        base = base.where(*conditions)

    total = (await db.execute(select(func.count()).select_from(base.subquery()))).scalar() or 0
    rows = (
        await db.execute(
            base.add_columns(User.email)
            .options(selectinload(Order.items))
            .order_by(Order.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()
    payments = await _payment_status_map(db, [order.id for order, _email in rows])
    return {
        "items": [
            _order_row(order, email, payments.get(order.id)) for order, email in rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
        "has_more": page * page_size < total,
    }


@router.get("/orders-export.csv")
async def export_orders(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
    status: str | None = None,
    q: str | None = None,
    payment_status: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    delivery_method: str | None = None,
    limit: int = Query(5000, ge=1, le=20000),
):
    """Download the filtered order list as CSV (accounting / ops hand-off)."""
    import csv
    import io

    from fastapi.responses import StreamingResponse

    conditions = _order_filters(
        status=status,
        q=q,
        payment_status=payment_status,
        from_date=from_date,
        to_date=to_date,
        delivery_method=delivery_method,
    )
    base = select(Order).outerjoin(User, Order.user_id == User.id)
    if conditions:
        base = base.where(*conditions)
    rows = (
        await db.execute(
            base.add_columns(User.email)
            .options(selectinload(Order.items))
            .order_by(Order.created_at.desc())
            .limit(limit)
        )
    ).all()
    payments = await _payment_status_map(db, [order.id for order, _email in rows])

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "Order number",
            "Created at",
            "Status",
            "Payment status",
            "Customer",
            "Email",
            "City",
            "State",
            "Items",
            "Subtotal",
            "Discount",
            "Shipping",
            "COD fee",
            "Tax",
            "Total",
            "Delivery method",
            "Courier",
            "AWB",
        ]
    )
    for order, email in rows:
        row = _order_row(order, email, payments.get(order.id))
        writer.writerow(
            [
                row["order_number"],
                row["created_at"],
                row["status"],
                row["payment_status"] or "",
                row["customer_name"] or "",
                row["customer_email"] or "",
                row["city"] or "",
                row["state"] or "",
                row["item_count"],
                f"{order.subtotal:.2f}",
                f"{order.discount_amount:.2f}",
                f"{order.shipping_charge:.2f}",
                f"{order.cod_fee:.2f}",
                f"{order.tax_amount:.2f}",
                f"{order.total:.2f}",
                order.delivery_method,
                order.courier_provider or "",
                order.awb or "",
            ]
        )
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M")
    return StreamingResponse(
        iter([buffer.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="firstaidpro-orders-{stamp}.csv"'},
    )


@router.post("/orders/{order_id}/status")
async def update_order_status(order_id: str, payload: dict, db: AsyncSession = Depends(get_db), staff: User = Depends(require_staff)):
    from uuid import uuid4
    from app.models.order import OrderStatusHistory

    order = await db.get(Order, order_id)
    if not order:
        from app.core.exceptions import NotFound
        raise NotFound("Order not found")
    new_status = payload.get("status")
    valid = {s.value for s in OrderStatus}
    if new_status not in valid:
        from app.core.exceptions import BadRequest
        raise BadRequest("Invalid status")
    prev = order.status
    order.status = new_status
    if new_status == OrderStatus.DELIVERED.value:
        order.delivered_at = datetime.now(timezone.utc)

    # A delivery partner / tracking id can be attached with any status change
    # (typically when moving to 'shipped', but also for manual couriers).
    if payload.get("courier_provider"):
        order.courier_provider = str(payload["courier_provider"]).strip()[:60]
    if payload.get("awb") is not None:
        order.awb = (str(payload["awb"]).strip() or None)
        if order.awb and len(order.awb) > 40:
            order.awb = order.awb[:40]
    if payload.get("estimated_delivery"):
        try:
            from datetime import timezone as _tz

            eta = datetime.fromisoformat(str(payload["estimated_delivery"]).replace("Z", "+00:00"))
            order.estimated_delivery = eta if eta.tzinfo else eta.replace(tzinfo=_tz.utc)
        except ValueError:
            pass

    db.add(OrderStatusHistory(id=str(uuid4()), order_id=order.id, from_status=prev, to_status=new_status, note=payload.get("note"), actor=staff.email))
    await db.flush()
    try:
        from app.modules.notifications.triggers import notify_order_status_changed

        await notify_order_status_changed(db, order, new_status, prev)
    except Exception:
        import logging

        logging.getLogger("firstaidpro").exception("order status notification failed safely")
    return {"id": order.id, "status": order.status}


@router.get("/audit-log")
async def list_audit_log(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
    q: str | None = None,
    action: str | None = None,
    entity_type: str | None = None,
    actor: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
):
    """Read the admin audit trail: who changed what, when.

    Every privileged action (settings, catalogue, orders, refunds, returns,
    dispatch, users) writes an ``audit_logs`` row — this is the read side.
    """
    conditions = []
    if action:
        values = [row.strip() for row in action.split(",") if row.strip()]
        if values:
            conditions.append(AuditLog.action.in_(values))
    if entity_type:
        conditions.append(AuditLog.entity_type == entity_type)
    if actor:
        conditions.append(
            or_(AuditLog.actor_id == actor, func.lower(func.coalesce(User.email, "")) == actor.lower())
        )
    if q and q.strip():
        like = f"%{q.strip().lower()}%"
        conditions.append(
            or_(
                func.lower(AuditLog.action).like(like),
                func.lower(func.coalesce(AuditLog.detail, "")).like(like),
                func.lower(func.coalesce(AuditLog.entity_type, "")).like(like),
                func.lower(func.coalesce(AuditLog.entity_id, "")).like(like),
                func.lower(func.coalesce(User.email, "")).like(like),
                func.lower(func.coalesce(User.full_name, "")).like(like),
            )
        )
    for raw, is_end in ((from_date, False), (to_date, True)):
        if not raw:
            continue
        try:
            day = date.fromisoformat(raw)
        except ValueError:
            raise HTTPException(status_code=422, detail="Dates must use YYYY-MM-DD.")
        start = datetime.combine(day, time.min, tzinfo=timezone.utc)
        conditions.append(AuditLog.created_at < start + timedelta(days=1) if is_end else AuditLog.created_at >= start)

    base = select(AuditLog).outerjoin(User, AuditLog.actor_id == User.id)
    if conditions:
        base = base.where(*conditions)
    total = (await db.execute(select(func.count()).select_from(base.subquery()))).scalar() or 0
    rows = (
        await db.execute(
            base.add_columns(User.email, User.full_name)
            .order_by(AuditLog.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()

    actions = (await db.execute(select(AuditLog.action).distinct().order_by(AuditLog.action))).scalars().all()
    entity_types = (
        await db.execute(select(AuditLog.entity_type).distinct().order_by(AuditLog.entity_type))
    ).scalars().all()

    return {
        "items": [
            {
                "id": row.id,
                "created_at": row.created_at.isoformat(),
                "actor_id": row.actor_id,
                "actor_email": email,
                "actor_name": name,
                "action": row.action,
                "entity_type": row.entity_type,
                "entity_id": row.entity_id,
                "detail": row.detail,
            }
            for row, email, name in rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
        "actions": list(actions),
        "entity_types": list(entity_types),
    }


@router.get("/warehouses")
async def list_warehouses(db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    """Warehouses available for opening stock / inventory adjustments."""
    rows = (await db.execute(select(Warehouse).order_by(Warehouse.name))).scalars().all()
    return [
        {
            "id": w.id,
            "name": w.name,
            "code": w.code,
            "address_line": w.address_line,
            "city": w.city,
            "state": w.state,
            "pincode": w.pincode,
        }
        for w in rows
    ]


@router.get("/products/low-stock")
async def low_stock(db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    rows = (await db.execute(select(Inventory).where(Inventory.quantity_on_hand - Inventory.quantity_reserved <= Inventory.reorder_level))).scalars().all()
    return [{"product_id": i.product_id, "warehouse_id": i.warehouse_id, "available": i.quantity_available, "on_hand": i.quantity_on_hand, "reserved": i.quantity_reserved, "reorder_level": i.reorder_level} for i in rows]


@router.post("/inventory/{product_id}/adjust")
async def adjust_inventory(product_id: str, payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    warehouse_id = payload.get("warehouse_id")
    delta = int(payload.get("delta", 0))
    if delta == 0:
        from app.core.exceptions import BadRequest
        raise BadRequest("delta must be non-zero")
    inv = (await db.execute(select(Inventory).where(Inventory.product_id == product_id, Inventory.warehouse_id == warehouse_id))).scalars().first()
    if not inv:
        from app.core.exceptions import NotFound
        raise NotFound("Inventory record not found")
    inv.quantity_on_hand += delta
    db.add(StockMovement.record(product_id, warehouse_id, StockMovementType.ADJUSTMENT, delta, note=payload.get("note")))
    await db.flush()
    return {"product_id": product_id, "on_hand": inv.quantity_on_hand, "available": inv.quantity_available}


@router.get("/shipping/config")
async def get_shipping_config(db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from app.modules.shipping.config import load_free_shipping_config

    cfg = await load_free_shipping_config(db)
    zones = (await db.execute(select(DeliveryZone))).scalars().all()
    return {
        "free_shipping_enabled": cfg.enabled,
        "free_shipping_threshold": str(cfg.threshold),
        "comparison_operator": "gt",
        "eligible_delivery_modes": ["standard", "express", "same_day"],
        "zones": [{"id": z.id, "name": z.name, "prefix": z.pincode_prefix, "method": z.delivery_method, "base_charge": str(z.base_charge), "cod": z.cod_allowed, "eta_min": z.eta_days_min, "eta_max": z.eta_days_max} for z in zones],
    }


@router.put("/shipping/config")
async def update_shipping_config(payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from uuid import uuid4

    from fastapi import HTTPException

    from app.models.marketing import AdminSetting
    from app.models.user import AuditLog
    from app.modules.shipping.config import ENABLED_KEY, THRESHOLD_KEY, load_free_shipping_config

    if not isinstance(payload, dict) or not payload:
        raise HTTPException(status_code=422, detail="Provide free_shipping_enabled and/or free_shipping_threshold")

    changes: list[str] = []

    if "free_shipping_threshold" in payload:
        try:
            raw = Decimal(str(payload["free_shipping_threshold"]))
        except Exception:
            raise HTTPException(status_code=422, detail="free_shipping_threshold must be a number")
        if not raw.is_finite() or raw < 0 or raw > Decimal("1000000"):
            raise HTTPException(status_code=422, detail="free_shipping_threshold must be between 0 and 1000000")
        threshold = str(raw.quantize(Decimal("0.01")))
        setting = await db.get(AdminSetting, THRESHOLD_KEY)
        if not setting:
            setting = AdminSetting(key=THRESHOLD_KEY, value=threshold, description="Free delivery applies when eligible subtotal is strictly greater than this")
            db.add(setting)
        else:
            setting.value = threshold
        changes.append(f"threshold={threshold}")

    if "free_shipping_enabled" in payload:
        enabled = payload["free_shipping_enabled"]
        if not isinstance(enabled, bool):
            raise HTTPException(status_code=422, detail="free_shipping_enabled must be a boolean")
        setting = await db.get(AdminSetting, ENABLED_KEY)
        value = "true" if enabled else "false"
        if not setting:
            setting = AdminSetting(key=ENABLED_KEY, value=value, description="Master switch for the free-delivery promotion")
            db.add(setting)
        else:
            setting.value = value
        changes.append(f"enabled={value}")

    if not changes:
        raise HTTPException(status_code=422, detail="No valid config keys provided (expected free_shipping_enabled / free_shipping_threshold)")

    db.add(AuditLog(id=str(uuid4()), actor_id=admin.id, action="update_shipping_config", entity_type="admin_setting", entity_id="free_shipping_config", detail=", ".join(changes)))
    await db.flush()

    # Re-read through the same loader the pricing engine uses, so the response
    # is exactly what customers will get from the very next quote.
    cfg = await load_free_shipping_config(db)
    return {"free_shipping_enabled": cfg.enabled, "free_shipping_threshold": str(cfg.threshold), "comparison_operator": "gt"}


@router.get("/corporate/quotes")
async def list_corporate_quotes(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
    status: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
):
    stmt = select(BulkQuoteRequest).order_by(BulkQuoteRequest.created_at.desc())
    if status:
        stmt = stmt.where(BulkQuoteRequest.status == status)
    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar() or 0
    rows = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()
    items = [
        {
            "id": q.id,
            "user_id": q.user_id,
            "company_name": q.company_name,
            "contact_name": q.contact_name,
            "email": q.email,
            "phone": q.phone,
            "gstin": q.gstin,
            "quantity": q.quantity,
            "requirements": q.requirements,
            "estimated_budget": str(q.estimated_budget) if q.estimated_budget is not None else None,
            "status": q.status,
            "quoted_amount": str(q.quoted_amount) if q.quoted_amount is not None else None,
            "admin_note": q.admin_note,
            "created_at": q.created_at.isoformat(),
        }
        for q in rows
    ]
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/notifications")
async def list_notifications(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
    status: str | None = None,
    channel: str | None = None,
    template: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
):
    """Audit trail of transactional notifications (mock sends are labelled)."""
    stmt = select(Notification).order_by(Notification.created_at.desc())
    if status:
        stmt = stmt.where(Notification.status == status)
    if channel:
        stmt = stmt.where(Notification.channel == channel)
    if template:
        stmt = stmt.where(Notification.template == template)
    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar() or 0
    rows = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()
    return {
        "items": [
            {
                "id": n.id,
                "user_id": n.user_id,
                "channel": n.channel,
                "template": n.template,
                "recipient": n.recipient,
                "subject": n.subject,
                "status": n.status,
                "provider": n.provider,
                "provider_ref": n.provider_ref,
                "error": n.error,
                "created_at": n.created_at.isoformat() if n.created_at else None,
                "sent_at": n.sent_at.isoformat() if n.sent_at else None,
            }
            for n in rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
    }
