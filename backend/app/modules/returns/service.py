"""Returns / RMA workflow.

One return request covers one order line and a quantity. Requests are approved
(or rejected), optionally collected through a return courier shipment, received
back into stock, and finally refunded through the same refund service used by
the order screen.

Return numbers are sequential per financial year (``RET/2026-27/00001``),
allocated under a Postgres advisory lock so concurrent admins cannot collide.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import BadRequest, NotFound
from app.models.enums import OrderStatus, StockMovementType
from app.models.inventory import Inventory, StockMovement
from app.models.marketing import AdminSetting
from app.models.order import Order, OrderItem, OrderStatusHistory
from app.models.returns import ReturnRequest
from app.models.shipping import Shipment
from app.models.user import User
from app.modules.fulfilment.service import FulfilmentService
from app.modules.orders.invoicing import financial_year
from app.modules.payments.refund_service import RefundService

logger = logging.getLogger("firstaidpro")

# Orders from which a return may be raised.
RETURNABLE_ORDER_STATUSES = {
    OrderStatus.DELIVERED.value,
    OrderStatus.SHIPPED.value,
    OrderStatus.IN_TRANSIT.value,
    OrderStatus.OUT_FOR_DELIVERY.value,
    OrderStatus.RETURN_REQUESTED.value,
}

# Statuses that still hold units (used when computing how much is returnable).
OPEN_RETURN_STATUSES = (
    "requested",
    "approved",
    "pickup_scheduled",
    "in_transit",
    "received",
    "refunded",
)

RESOLUTIONS = {"refund", "replace"}


def _q(value) -> Decimal:
    return Decimal(str(value or 0)).quantize(Decimal("0.01"))


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


async def _next_return_number(db: AsyncSession) -> str:
    now = datetime.now(timezone.utc)
    fy = financial_year(now)
    key = f"return.counter.{fy}"
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": key})
    row = await db.get(AdminSetting, key)
    if row is None:
        db.add(AdminSetting(key=key, value="1", description=f"Return request counter for FY {fy}"))
        await db.flush()
        sequence = 1
    else:
        sequence = int(row.value or "0") + 1
        row.value = str(sequence)
        await db.flush()
    return f"RET/{fy}/{sequence:05d}"


class ReturnService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------ loading
    async def load(self, return_id: str) -> ReturnRequest:
        row = await self.db.get(ReturnRequest, return_id)
        if not row:
            raise NotFound("Return request not found")
        return row

    async def load_order(self, order_id: str) -> Order:
        return await FulfilmentService(self.db).load_order(order_id)

    async def _order(self, order_id: str) -> Order:
        order = (
            await self.db.execute(
                select(Order).options(selectinload(Order.items)).where(Order.id == order_id)
            )
        ).scalars().first()
        if not order:
            raise NotFound("Order not found")
        return order

    async def _item(self, order: Order, order_item_id: str) -> OrderItem:
        item = next((row for row in order.items if row.id == order_item_id), None)
        if not item:
            raise NotFound("Order item not found on this order")
        return item

    async def returned_units(self, order_item_id: str) -> int:
        total = (
            await self.db.execute(
                select(func.coalesce(func.sum(ReturnRequest.quantity), 0)).where(
                    ReturnRequest.order_item_id == order_item_id,
                    ReturnRequest.status.in_(OPEN_RETURN_STATUSES),
                )
            )
        ).scalar() or 0
        return int(total)

    # -------------------------------------------------------------------- create
    async def create(
        self,
        *,
        order_id: str,
        order_item_id: str,
        quantity: int,
        reason: str,
        resolution: str = "refund",
        refund_amount=None,
        actor: str = "admin",
    ) -> ReturnRequest:
        order = await self._order(order_id)
        if order.status not in RETURNABLE_ORDER_STATUSES:
            raise BadRequest(
                f"Order status '{order.status}' cannot be returned. Only shipped or delivered orders are returnable."
            )
        item = await self._item(order, order_item_id)
        qty = int(quantity or 0)
        if qty < 1:
            raise BadRequest("Quantity must be at least 1.")
        already = await self.returned_units(item.id)
        if qty > item.quantity - already:
            raise BadRequest(
                f"Only {max(item.quantity - already, 0)} unit(s) of {item.product_name} can still be returned."
            )
        if resolution not in RESOLUTIONS:
            raise BadRequest("resolution must be 'refund' or 'replace'.")

        default_refund = _q(Decimal(item.unit_price) * qty)
        value = default_refund if refund_amount in (None, "") else _q(refund_amount)
        if value < 0:
            raise BadRequest("refund_amount cannot be negative.")
        if value > _q(Decimal(item.unit_price) * qty):
            raise BadRequest("refund_amount cannot exceed the value of the returned units.")

        record = ReturnRequest(
            id=str(uuid4()),
            return_number=await _next_return_number(self.db),
            order_id=order.id,
            order_item_id=item.id,
            user_id=order.user_id or "",
            quantity=qty,
            reason=reason.strip(),
            status="requested",
            resolution=resolution,
            refund_amount=value,
            admin_note=None,
        )
        self.db.add(record)
        await self.db.flush()
        logger.info("return %s raised for order %s by %s", record.return_number, order.order_number, actor)
        return record

    # ------------------------------------------------------------------ approve
    async def approve(
        self,
        record: ReturnRequest,
        *,
        resolution: str | None = None,
        note: str | None = None,
        book_shipment: bool = False,
        provider_code: str | None = None,
        actor: str = "admin",
    ) -> ReturnRequest:
        if record.status != "requested":
            raise BadRequest(f"A return in status '{record.status}' cannot be approved.")
        if resolution:
            if resolution not in RESOLUTIONS:
                raise BadRequest("resolution must be 'refund' or 'replace'.")
            record.resolution = resolution

        order = await self._order(record.order_id)

        if book_shipment:
            shipment = await FulfilmentService(self.db).create_shipment(
                order, provider_code=provider_code, is_return=True
            )
            record.shipment_id = shipment.id
            record.status = "pickup_scheduled"
        else:
            record.status = "approved"

        record.approved_at = datetime.now(timezone.utc)
        if note:
            record.admin_note = note.strip()

        if order.status == OrderStatus.DELIVERED.value:
            await FulfilmentService(self.db)._advance(
                order,
                OrderStatus.RETURN_REQUESTED.value,
                f"Return {record.return_number} approved ({record.resolution})",
                actor=actor,
            )
        await self.db.flush()
        return record

    # ------------------------------------------------------------------- reject
    async def reject(self, record: ReturnRequest, *, reason: str, actor: str = "admin") -> ReturnRequest:
        if record.status not in ("requested", "approved"):
            raise BadRequest(f"A return in status '{record.status}' cannot be rejected.")
        if record.shipment_id:
            raise BadRequest("A return that already has a pickup booked cannot be rejected — cancel the shipment instead.")
        record.status = "rejected"
        record.admin_note = reason.strip()
        record.processed_at = datetime.now(timezone.utc)

        order = await self._order(record.order_id)
        if order.status == OrderStatus.RETURN_REQUESTED.value:
            others = (
                await self.db.execute(
                    select(func.count()).select_from(ReturnRequest).where(
                        ReturnRequest.order_id == order.id,
                        ReturnRequest.id != record.id,
                        ReturnRequest.status.in_(OPEN_RETURN_STATUSES),
                    )
                )
            ).scalar() or 0
            if not others:
                previous = order.status
                order.status = OrderStatus.DELIVERED.value
                self.db.add(
                    OrderStatusHistory(
                        id=str(uuid4()),
                        order_id=order.id,
                        from_status=previous,
                        to_status=OrderStatus.DELIVERED.value,
                        note=f"Return {record.return_number} rejected by {actor}",
                        actor=actor,
                    )
                )
        await self.db.flush()
        return record

    # ------------------------------------------------------------------ receive
    async def receive(self, record: ReturnRequest, *, restock: bool = True, actor: str = "admin") -> ReturnRequest:
        if record.status not in ("approved", "pickup_scheduled", "in_transit"):
            raise BadRequest(f"A return in status '{record.status}' cannot be marked received.")

        order = await self._order(record.order_id)
        item = next((row for row in order.items if row.id == record.order_item_id), None)

        if restock and item and item.product_id:
            inventory = (
                await self.db.execute(
                    select(Inventory)
                    .where(Inventory.product_id == item.product_id)
                    .order_by(Inventory.quantity_on_hand.desc())
                )
            ).scalars().first()
            if inventory:
                inventory.quantity_on_hand += record.quantity
                self.db.add(
                    StockMovement.record(
                        item.product_id,
                        inventory.warehouse_id,
                        StockMovementType.RETURN,
                        record.quantity,
                        reference=record.return_number,
                        note="Return received — stock restored",
                    )
                )

        record.status = "received"
        record.received_at = datetime.now(timezone.utc)

        if order.status == OrderStatus.RETURN_REQUESTED.value:
            ordered = sum(row.quantity for row in order.items)
            returned = (
                await self.db.execute(
                    select(func.coalesce(func.sum(ReturnRequest.quantity), 0)).where(
                        ReturnRequest.order_id == order.id,
                        ReturnRequest.status.in_(("received", "refunded")),
                    )
                )
            ).scalar() or 0
            if returned >= ordered:
                await FulfilmentService(self.db)._advance(
                    order,
                    OrderStatus.RETURNED.value,
                    f"All items received back — return {record.return_number}",
                    actor=actor,
                )

        await self.db.flush()
        return record

    # ------------------------------------------------------------------- refund
    async def refund(
        self,
        record: ReturnRequest,
        *,
        amount=None,
        manual: bool = False,
        actor: str = "admin",
    ):
        if record.status != "received":
            raise BadRequest("Receive the item back before refunding it.")
        if record.refund_id:
            raise BadRequest("This return has already been refunded.")

        order = await self._order(record.order_id)
        value = record.refund_amount if amount in (None, "") else _q(amount)
        refund = await RefundService(self.db).create_refund(
            order,
            amount=value,
            reason=f"Return {record.return_number}: {record.reason or 'customer return'}",
            actor=actor,
            manual=manual,
        )
        record.refund_id = refund.id
        record.refund_amount = refund.amount
        record.status = "refunded"
        record.processed_at = datetime.now(timezone.utc)
        await self.db.flush()
        return record, refund

    # ------------------------------------------------------------------ payload
    async def payload(self, record: ReturnRequest) -> dict:
        order = await self._order(record.order_id)
        item = next((row for row in order.items if row.id == record.order_item_id), None)
        customer = await self.db.get(User, record.user_id) if record.user_id else None
        shipment = await self.db.get(Shipment, record.shipment_id) if record.shipment_id else None
        refund = None
        if record.refund_id:
            from app.models.payment import Refund

            refund = await self.db.get(Refund, record.refund_id)

        return {
            "id": record.id,
            "return_number": record.return_number,
            "order_id": order.id,
            "order_number": order.order_number,
            "order_status": order.status,
            "order_total": str(order.total),
            "order_created_at": _iso(order.created_at),
            "customer": {
                "id": customer.id if customer else None,
                "name": customer.full_name if customer else None,
                "email": customer.email if customer else order.guest_email,
                "phone": customer.phone if customer else None,
            },
            "item": {
                "id": item.id if item else record.order_item_id,
                "product_id": item.product_id if item else None,
                "product_name": item.product_name if item else "—",
                "sku": item.sku if item else None,
                "ordered_quantity": item.quantity if item else None,
                "unit_price": str(_q(item.unit_price)) if item else None,
            },
            "quantity": record.quantity,
            "reason": record.reason,
            "status": record.status,
            "resolution": record.resolution,
            "refund_amount": str(_q(record.refund_amount)) if record.refund_amount is not None else None,
            "admin_note": record.admin_note,
            "created_at": _iso(record.created_at),
            "approved_at": _iso(record.approved_at),
            "received_at": _iso(record.received_at),
            "processed_at": _iso(record.processed_at),
            "shipment": (
                {
                    "id": shipment.id,
                    "awb": shipment.awb,
                    "courier_name": shipment.courier_name,
                    "status": shipment.status,
                    "is_mock": shipment.is_mock,
                }
                if shipment
                else None
            ),
            "refund": (
                {
                    "id": refund.id,
                    "amount": str(refund.amount),
                    "status": refund.status,
                    "provider": refund.provider,
                    "is_mock": refund.is_mock,
                }
                if refund
                else None
            ),
            "allowed_actions": {
                "can_approve": record.status == "requested",
                "can_reject": record.status in ("requested", "approved") and not record.shipment_id,
                "can_receive": record.status in ("approved", "pickup_scheduled", "in_transit"),
                "can_refund": record.status == "received" and not record.refund_id,
            },
        }

    # --------------------------------------------------------------------- list
    async def list(
        self,
        *,
        status: str | None = None,
        q: str | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> dict:
        stmt = (
            select(ReturnRequest, Order, OrderItem, User)
            .join(Order, Order.id == ReturnRequest.order_id)
            .outerjoin(OrderItem, OrderItem.id == ReturnRequest.order_item_id)
            .outerjoin(User, User.id == ReturnRequest.user_id)
            .order_by(ReturnRequest.created_at.desc())
        )
        if status:
            stmt = stmt.where(ReturnRequest.status == status)
        if q:
            like = f"%{q.strip()}%"
            stmt = stmt.where(
                or_(
                    ReturnRequest.return_number.ilike(like),
                    Order.order_number.ilike(like),
                    User.email.ilike(like),
                )
            )

        total = (await self.db.execute(select(func.count()).select_from(stmt.subquery()))).scalar() or 0
        rows = (
            await self.db.execute(stmt.offset((page - 1) * page_size).limit(page_size))
        ).all()

        items = []
        for record, order, item, customer in rows:
            items.append(
                {
                    "id": record.id,
                    "return_number": record.return_number,
                    "order_id": order.id,
                    "order_number": order.order_number,
                    "customer_name": customer.full_name if customer else None,
                    "customer_email": customer.email if customer else order.guest_email,
                    "product_name": item.product_name if item else "—",
                    "sku": item.sku if item else None,
                    "quantity": record.quantity,
                    "reason": record.reason,
                    "status": record.status,
                    "resolution": record.resolution,
                    "refund_amount": str(_q(record.refund_amount)) if record.refund_amount is not None else None,
                    "created_at": _iso(record.created_at),
                }
            )
        return {"items": items, "total": total, "page": page, "page_size": page_size}

    async def returnable(self, order_id: str) -> dict:
        order = await self._order(order_id)
        items = []
        for item in order.items:
            already = await self.returned_units(item.id)
            items.append(
                {
                    "order_item_id": item.id,
                    "product_id": item.product_id,
                    "product_name": item.product_name,
                    "sku": item.sku,
                    "ordered_quantity": item.quantity,
                    "returned_quantity": already,
                    "returnable_quantity": max(item.quantity - already, 0),
                    "unit_price": str(_q(item.unit_price)),
                }
            )
        return {
            "order": {
                "id": order.id,
                "order_number": order.order_number,
                "status": order.status,
                "total": str(order.total),
                "delivered_at": _iso(order.delivered_at),
            },
            "items": items,
            "can_request": order.status in RETURNABLE_ORDER_STATUSES,
        }
