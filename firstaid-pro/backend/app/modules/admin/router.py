from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import require_admin, require_reviewer, require_staff
from app.models.catalog import Product
from app.models.enums import OrderStatus, PrescriptionStatus, StockMovementType
from app.models.inventory import Inventory, ProductBatch, StockMovement, Warehouse
from app.models.order import Order
from app.models.payment import Payment, Refund
from app.models.prescription import Prescription
from app.models.shipping import DeliveryZone
from app.models.user import User
from app.models.marketing import Coupon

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


@router.get("/orders")
async def list_orders(db: AsyncSession = Depends(get_db), staff: User = Depends(require_staff), status: str | None = None, page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100)):
    stmt = select(Order).options(selectinload(Order.items)).order_by(Order.created_at.desc())
    if status:
        stmt = stmt.where(Order.status == status)
    items = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()
    total = (await db.execute(select(func.count()).select_from(Order))).scalar() or 0
    return {"items": [{"id": o.id, "order_number": o.order_number, "status": o.status, "total": str(o.total), "delivery_method": o.delivery_method, "courier": o.courier_provider, "awb": o.awb, "created_at": o.created_at.isoformat()} for o in items], "total": total, "page": page, "page_size": page_size}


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
    if new_status == OrderStatus.SHIPPED.value and payload.get("awb"):
        order.awb = payload["awb"]
    db.add(OrderStatusHistory(id=str(uuid4()), order_id=order.id, from_status=prev, to_status=new_status, note=payload.get("note"), actor=staff.email))
    await db.flush()
    return {"id": order.id, "status": order.status}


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
    zones = (await db.execute(select(DeliveryZone))).scalars().all()
    return {
        "free_shipping_enabled": True,
        "free_shipping_threshold": "400.00",
        "comparison_operator": "gt",
        "eligible_delivery_modes": ["standard", "express", "same_day"],
        "zones": [{"id": z.id, "name": z.name, "prefix": z.pincode_prefix, "method": z.delivery_method, "base_charge": str(z.base_charge), "cod": z.cod_allowed, "eta_min": z.eta_days_min, "eta_max": z.eta_days_max} for z in zones],
    }


@router.put("/shipping/config")
async def update_shipping_config(payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from app.models.marketing import AdminSetting
    from app.models.user import AuditLog
    from uuid import uuid4

    threshold = str(payload.get("free_shipping_threshold", "400.00"))
    setting = await db.get(AdminSetting, "free_shipping_threshold")
    if not setting:
        setting = AdminSetting(key="free_shipping_threshold", value=threshold)
        db.add(setting)
    else:
        setting.value = threshold
    db.add(AuditLog(id=str(uuid4()), actor_id=admin.id, action="update_shipping_config", entity_type="admin_setting", entity_id="free_shipping_threshold", detail=f"threshold={threshold}"))
    await db.flush()
    return {"free_shipping_threshold": threshold}
