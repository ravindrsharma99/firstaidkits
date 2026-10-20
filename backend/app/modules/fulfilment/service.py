"""Order fulfilment for the admin panel.

Book shipments through the courier adapters, schedule pickups, pull tracking,
cancel orders with an inventory-safe restock, and expose a single rich order
detail payload for the order screen.

Everything here is admin-initiated. Courier adapters are mock by default and the
``is_mock`` flag is carried onto the Shipment row so operators can tell.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import BadRequest, NotFound
from app.integrations.registry import get_adapter
from app.models.catalog import Product
from app.models.enums import OrderStatus, PaymentStatus, StockMovementType
from app.models.inventory import Inventory, InventoryReservation, StockMovement
from app.models.marketing import CorporateAccount
from app.models.order import Order, OrderStatusHistory
from app.models.payment import Payment, Refund
from app.models.shipping import Shipment, ShipmentTrackingEvent
from app.models.user import User
from app.modules.orders.status_map import tracking_event_to_status
from app.modules.settings.service import enabled_courier_codes, mock_couriers_enabled

logger = logging.getLogger("firstaidpro")

# Statuses from which a forward shipment may be booked.
SHIPPABLE_STATUSES = {
    OrderStatus.PLACED.value,
    OrderStatus.PAYMENT_CONFIRMED.value,
    OrderStatus.CONFIRMED.value,
    OrderStatus.PROCESSING.value,
    OrderStatus.PACKED.value,
    OrderStatus.READY_FOR_PICKUP.value,
}

# Statuses that can still be cancelled outright. Once handed to a courier the
# order becomes a return instead.
CANCELLABLE_STATUSES = {
    OrderStatus.PLACED.value,
    OrderStatus.PAYMENT_CONFIRMED.value,
    OrderStatus.PRESCRIPTION_PENDING.value,
    OrderStatus.CONFIRMED.value,
    OrderStatus.PROCESSING.value,
    OrderStatus.PACKED.value,
    OrderStatus.READY_FOR_PICKUP.value,
}

STATUS_RANK = {
    OrderStatus.PLACED.value: 0,
    OrderStatus.PAYMENT_CONFIRMED.value: 1,
    OrderStatus.PRESCRIPTION_PENDING.value: 1,
    OrderStatus.CONFIRMED.value: 2,
    OrderStatus.PROCESSING.value: 3,
    OrderStatus.PACKED.value: 4,
    OrderStatus.READY_FOR_PICKUP.value: 4,
    OrderStatus.SHIPPED.value: 5,
    OrderStatus.IN_TRANSIT.value: 6,
    OrderStatus.OUT_FOR_DELIVERY.value: 7,
    OrderStatus.DELIVERED.value: 8,
}

REFUND_COUNTED_STATUSES = ("pending", "processed", "succeeded")

# Public tracking pages for the integrated couriers (used for the admin's
# "Track" shortcut). Custom/other partners simply get no link.
COURIER_TRACKING_URLS: dict[str, str] = {
    "shiprocket": "https://shiprocket.co/tracking/{awb}",
    "shiprocket_quick": "https://shiprocket.co/tracking/{awb}",
    "delhivery": "https://www.delhivery.com/track/package/{awb}",
    "ecom_express": "https://ecomexpress.in/tracking/?awb_field={awb}",
    "borzo": "https://borzo.com/tracking/{awb}",
}


def tracking_url(provider: str | None, awb: str | None) -> str | None:
    if not provider or not awb:
        return None
    template = COURIER_TRACKING_URLS.get(provider)
    return template.format(awb=awb) if template else None



def _money(value) -> Decimal:
    return Decimal(str(value or "0.00")).quantize(Decimal("0.01"))


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


class FulfilmentService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------ loading
    async def load_order(self, order_id: str) -> Order:
        order = (
            await self.db.execute(
                select(Order)
                .options(selectinload(Order.items), selectinload(Order.status_history))
                .where(Order.id == order_id)
            )
        ).scalars().first()
        if not order:
            raise NotFound("Order not found")
        return order

    async def shipments(self, order_id: str) -> list[Shipment]:
        return list(
            (
                await self.db.execute(
                    select(Shipment).where(Shipment.order_id == order_id).order_by(Shipment.created_at)
                )
            ).scalars().all()
        )

    async def _tracking_events(self, shipment_id: str) -> list[ShipmentTrackingEvent]:
        return list(
            (
                await self.db.execute(
                    select(ShipmentTrackingEvent)
                    .where(ShipmentTrackingEvent.shipment_id == shipment_id)
                    .order_by(ShipmentTrackingEvent.occurred_at)
                )
            ).scalars().all()
        )

    async def _captured_payments(self, order_id: str) -> list[Payment]:
        return list(
            (
                await self.db.execute(
                    select(Payment).where(
                        Payment.order_id == order_id,
                        Payment.status.in_([
                            PaymentStatus.CAPTURED.value,
                            PaymentStatus.PARTIALLY_REFUNDED.value,
                            PaymentStatus.REFUNDED.value,
                        ]),
                    )
                )
            ).scalars().all()
        )

    async def refunded_total(self, order_id: str) -> Decimal:
        total = (
            await self.db.execute(
                select(func.coalesce(func.sum(Refund.amount), 0)).where(
                    Refund.order_id == order_id, Refund.status.in_(REFUND_COUNTED_STATUSES)
                )
            )
        ).scalar() or 0
        return _money(total)

    # ----------------------------------------------------------------- shipment
    async def create_shipment(
        self,
        order: Order,
        *,
        provider_code: str | None = None,
        is_return: bool = False,
    ) -> Shipment:
        active = await enabled_courier_codes(self.db)
        if not active:
            raise BadRequest("No courier providers are enabled. Turn one on in Admin → Delivery first.")

        if not is_return:
            if order.status not in SHIPPABLE_STATUSES:
                raise BadRequest(f"This order cannot be shipped from status '{order.status}'.")
            # Guard against shipping an online order whose payment never landed.
            if order.status == OrderStatus.PLACED.value and order.cod_fee <= 0 and order.delivery_method != "store_pickup":
                raise BadRequest("Payment has not been captured for this order yet.")
            if order.prescription_required and order.status == OrderStatus.PRESCRIPTION_PENDING.value:
                raise BadRequest("Clear the prescription before booking a shipment.")

        existing = (
            await self.db.execute(
                select(Shipment).where(
                    Shipment.order_id == order.id,
                    Shipment.is_return.is_(is_return),
                    Shipment.status != "cancelled",
                )
            )
        ).scalars().first()
        if existing:
            raise BadRequest(
                f"A {'return ' if is_return else ''}shipment already exists for this order "
                f"(AWB {existing.awb or 'pending'})."
            )

        if provider_code:
            if provider_code not in active:
                raise BadRequest(
                    f"{provider_code} is switched off in Admin → Delivery. Enable it or pick another courier."
                )
            code = provider_code
        elif order.courier_provider in active:
            code = order.courier_provider
        else:
            # The originally quoted courier was switched off — use the first live one.
            code = active[0]

        is_cod = bool(order.cod_fee and order.cod_fee > 0)
        address = json.loads(order.address_snapshot or "{}")
        address["declared_value"] = str(order.total)
        address["collectable_value"] = str(order.total) if is_cod else "0.00"

        product_ids = [item.product_id for item in order.items if item.product_id]
        weights: dict[str, int] = {}
        if product_ids:
            rows = (await self.db.execute(select(Product.id, Product.weight_grams).where(Product.id.in_(product_ids)))).all()
            weights = {pid: int(weight or 500) for pid, weight in rows}

        items = [
            {
                "name": item.product_name,
                "sku": item.sku,
                "quantity": item.quantity,
                "unit_price": str(item.unit_price),
                "weight_grams": weights.get(item.product_id or "", 500),
            }
            for item in order.items
        ]

        adapter = get_adapter(code)
        try:
            result = await adapter.create_shipment(
                order.id, items, address, cod=is_cod and not is_return
            )
        except Exception as exc:  # adapter/network failure must not 500 the admin
            logger.exception("courier %s shipment creation failed", code)
            raise BadRequest(f"The courier could not book this shipment: {exc}")

        if not result.success:
            raise BadRequest(result.error or "The courier rejected this shipment.")

        shipment = Shipment(
            id=str(uuid4()),
            order_id=order.id,
            provider_code=result.provider_code or code,
            courier_name=result.courier_name or adapter.display_name,
            awb=result.awb,
            status="created",
            label_url=result.label_url,
            is_return=is_return,
            is_mock=result.is_mock,
        )
        self.db.add(shipment)
        await self.db.flush()

        # Best-effort label generation; a missing label must not fail booking.
        if not shipment.label_url:
            try:
                shipment.label_url = await adapter.generate_shipping_label(shipment.id)
            except Exception:
                logger.warning("label generation failed for shipment %s", shipment.id)

        self.db.add(
            ShipmentTrackingEvent(
                id=str(uuid4()),
                shipment_id=shipment.id,
                status="created",
                description=(
                    f"Return shipment booked with {shipment.courier_name}"
                    if is_return
                    else f"Shipment booked with {shipment.courier_name}"
                ),
                raw_status="CREATED",
            )
        )

        if not is_return:
            order.courier_provider = shipment.provider_code
            order.awb = shipment.awb
            order.estimated_delivery = result.estimated_delivery
            if order.status != OrderStatus.SHIPPED.value:
                await self._advance(
                    order,
                    OrderStatus.SHIPPED.value,
                    f"Shipped via {shipment.courier_name} (AWB {shipment.awb or 'pending'})",
                )

        await self.db.flush()
        return shipment

    # ------------------------------------------------------- manual assignment
    async def assign_partner(
        self,
        order: Order,
        *,
        provider: str,
        awb: str | None,
        estimated_delivery: datetime | None = None,
        status: str | None = None,
        note: str | None = None,
        actor: str = "admin",
    ) -> Order:
        """Attach a delivery partner + tracking id without calling a courier API.

        Used when the parcel travels with a courier we have not integrated (or
        when the AWB is booked on the courier's own portal).
        """
        label = f"Delivery partner assigned: {provider}"
        if awb:
            label += f" (AWB {awb})"
        order.courier_provider = provider
        order.awb = awb or None
        if estimated_delivery is not None:
            order.estimated_delivery = estimated_delivery

        if status and status != order.status:
            await self._advance(order, status, note or label, actor=actor)
        else:
            self.db.add(
                OrderStatusHistory(
                    id=str(uuid4()),
                    order_id=order.id,
                    from_status=order.status,
                    to_status=order.status,
                    note=note or label,
                    actor=actor,
                )
            )
        await self.db.flush()
        return order

    async def schedule_pickup(self, shipment: Shipment) -> Shipment:
        if shipment.status in ("cancelled", "delivered"):
            raise BadRequest(f"A {shipment.status} shipment cannot be scheduled for pickup.")
        adapter = get_adapter(shipment.provider_code)
        try:
            result = await adapter.schedule_pickup(shipment.id)
        except Exception as exc:
            logger.exception("pickup scheduling failed for %s", shipment.id)
            raise BadRequest(f"Pickup could not be scheduled: {exc}")
        if not result.success:
            raise BadRequest(result.error or "The courier could not schedule a pickup.")

        shipment.status = "pickup_scheduled"
        shipment.pickup_scheduled_at = datetime.now(timezone.utc)
        self.db.add(
            ShipmentTrackingEvent(
                id=str(uuid4()),
                shipment_id=shipment.id,
                status="pickup_scheduled",
                description=f"Pickup scheduled with {shipment.courier_name or shipment.provider_code}",
                raw_status="PICKUP_SCHEDULED",
            )
        )
        await self.db.flush()
        return shipment

    async def refresh_tracking(self, shipment: Shipment) -> dict:
        if not shipment.awb:
            raise BadRequest("This shipment has no AWB yet.")
        adapter = get_adapter(shipment.provider_code)
        try:
            events = await adapter.get_tracking_details(shipment.awb)
        except Exception as exc:
            logger.exception("tracking refresh failed for %s", shipment.awb)
            raise BadRequest(f"Tracking could not be refreshed: {exc}")

        if not events:
            return {"added": 0, "events": len(await self._tracking_events(shipment.id))}

        existing = await self._tracking_events(shipment.id)
        seen = {(e.raw_status or e.status, e.location or "") for e in existing}
        added = 0
        for event in events:
            key = (event.raw_status or event.status, event.location or "")
            if key in seen:
                continue
            self.db.add(
                ShipmentTrackingEvent(
                    id=str(uuid4()),
                    shipment_id=shipment.id,
                    status=event.status,
                    description=event.description,
                    location=event.location,
                    occurred_at=event.occurred_at or datetime.now(timezone.utc),
                    raw_status=event.raw_status,
                )
            )
            seen.add(key)
            added += 1

        latest = events[-1]
        shipment.status = latest.status

        order = await self.load_order(shipment.order_id)
        mapped = tracking_event_to_status(latest.status)
        if mapped in STATUS_RANK and not shipment.is_return:
            if STATUS_RANK.get(mapped, -1) > STATUS_RANK.get(order.status, -1):
                await self._advance(order, mapped, f"Courier update: {latest.description or mapped}")
                if mapped == OrderStatus.DELIVERED.value:
                    order.delivered_at = latest.occurred_at or datetime.now(timezone.utc)

        await self.db.flush()
        return {"added": added, "events": len(seen), "shipment_status": shipment.status, "order_status": order.status}

    async def refresh_label(self, shipment: Shipment) -> Shipment:
        adapter = get_adapter(shipment.provider_code)
        try:
            label = await adapter.generate_shipping_label(shipment.id)
        except Exception as exc:
            logger.exception("label generation failed for %s", shipment.id)
            raise BadRequest(f"Label could not be generated: {exc}")
        if not label:
            raise BadRequest("The courier did not return a label for this shipment.")
        shipment.label_url = label
        await self.db.flush()
        return shipment

    async def cancel_shipment(self, shipment: Shipment) -> Shipment:
        if shipment.status == "cancelled":
            return shipment
        if shipment.status == "delivered":
            raise BadRequest("A delivered shipment cannot be cancelled; raise a return instead.")
        adapter = get_adapter(shipment.provider_code)
        try:
            ok = await adapter.cancel_shipment(shipment.id)
        except Exception as exc:
            logger.exception("shipment cancellation failed for %s", shipment.id)
            raise BadRequest(f"The courier could not cancel this shipment: {exc}")
        if not ok:
            raise BadRequest("The courier refused to cancel this shipment.")
        shipment.status = "cancelled"
        self.db.add(
            ShipmentTrackingEvent(
                id=str(uuid4()),
                shipment_id=shipment.id,
                status="cancelled",
                description="Shipment cancelled",
                raw_status="CANCELLED",
            )
        )
        await self.db.flush()
        return shipment

    # ------------------------------------------------------------------ cancel
    async def cancel_order(
        self,
        order: Order,
        *,
        reason: str,
        restock: bool = True,
        actor: str = "admin",
    ) -> dict:
        if order.status == OrderStatus.CANCELLED.value:
            raise BadRequest("This order is already cancelled.")
        if order.status not in CANCELLABLE_STATUSES:
            raise BadRequest(
                f"Order status '{order.status}' can no longer be cancelled. Use a return instead."
            )

        # Cancel any live shipments first (best effort; the order still cancels).
        for shipment in await self.shipments(order.id):
            if shipment.status not in ("cancelled", "delivered"):
                try:
                    adapter = get_adapter(shipment.provider_code)
                    if await adapter.cancel_shipment(shipment.id):
                        shipment.status = "cancelled"
                except Exception:
                    logger.exception("could not cancel shipment %s while cancelling order", shipment.id)

        released, restocked = 0, 0
        if restock:
            reservations = list(
                (
                    await self.db.execute(
                        select(InventoryReservation).where(
                            InventoryReservation.order_id == order.id,
                            InventoryReservation.released_at.is_(None),
                        )
                    )
                ).scalars().all()
            )
            if reservations:
                for reservation in reservations:
                    inventory = (
                        await self.db.execute(
                            select(Inventory).where(
                                Inventory.product_id == reservation.product_id,
                                Inventory.warehouse_id == reservation.warehouse_id,
                            )
                        )
                    ).scalars().first()
                    if reservation.consumed_at is None:
                        # Stock was only reserved, never decremented.
                        if inventory:
                            inventory.quantity_reserved = max(inventory.quantity_reserved - reservation.quantity, 0)
                        released += reservation.quantity
                    else:
                        # Paid order: stock was sold, put it back.
                        if inventory:
                            inventory.quantity_on_hand += reservation.quantity
                            self.db.add(
                                StockMovement.record(
                                    reservation.product_id,
                                    reservation.warehouse_id,
                                    StockMovementType.RETURN,
                                    reservation.quantity,
                                    reference=order.order_number,
                                    note="Order cancelled — stock restored",
                                )
                            )
                            restocked += reservation.quantity
                    reservation.released_at = datetime.now(timezone.utc)
            else:
                # Legacy orders without reservations: restore from line items.
                product_ids = [item.product_id for item in order.items if item.product_id]
                inventories = {}
                if product_ids:
                    rows = (
                        await self.db.execute(
                            select(Inventory).where(Inventory.product_id.in_(product_ids)).order_by(Inventory.quantity_on_hand)
                        )
                    ).scalars().all()
                    for row in rows:
                        inventories.setdefault(row.product_id, row)
                for item in order.items:
                    inventory = inventories.get(item.product_id or "")
                    if not inventory:
                        continue
                    inventory.quantity_on_hand += item.quantity
                    restocked += item.quantity
                    self.db.add(
                        StockMovement.record(
                            inventory.product_id,
                            inventory.warehouse_id,
                            StockMovementType.RETURN,
                            item.quantity,
                            reference=order.order_number,
                            note="Order cancelled — stock restored",
                        )
                    )

        await self._advance(order, OrderStatus.CANCELLED.value, f"Cancelled by {actor}: {reason}")
        await self.db.flush()
        return {"status": order.status, "order_number": order.order_number, "released": released, "restocked": restocked}

    # ------------------------------------------------------------ detail view
    async def order_detail(self, order: Order) -> dict:
        payments = list(
            (
                await self.db.execute(
                    select(Payment).where(Payment.order_id == order.id).order_by(Payment.created_at)
                )
            ).scalars().all()
        )
        refunds = list(
            (
                await self.db.execute(
                    select(Refund).where(Refund.order_id == order.id).order_by(Refund.created_at)
                )
            ).scalars().all()
        )
        shipments = await self.shipments(order.id)
        shipment_payload = []
        for shipment in shipments:
            events = await self._tracking_events(shipment.id)
            shipment_payload.append(
                {
                    "id": shipment.id,
                    "provider_code": shipment.provider_code,
                    "courier_name": shipment.courier_name,
                    "awb": shipment.awb,
                    "status": shipment.status,
                    "label_url": shipment.label_url,
                    "pickup_scheduled_at": _iso(shipment.pickup_scheduled_at),
                    "is_return": shipment.is_return,
                    "is_mock": shipment.is_mock,
                    "created_at": _iso(shipment.created_at),
                    "tracking_events": [
                        {
                            "status": event.status,
                            "description": event.description,
                            "location": event.location,
                            "occurred_at": _iso(event.occurred_at),
                            "raw_status": event.raw_status,
                        }
                        for event in events
                    ],
                }
            )

        captured = sum(
            (
                _money(p.amount)
                for p in payments
                if p.status
                in (
                    PaymentStatus.CAPTURED.value,
                    PaymentStatus.PARTIALLY_REFUNDED.value,
                    PaymentStatus.REFUNDED.value,
                )
            ),
            Decimal("0.00"),
        )
        paid = _money(captured)
        refunded = await self.refunded_total(order.id)
        refundable = max(paid - refunded, Decimal("0.00"))

        customer = await self.db.get(User, order.user_id) if order.user_id else None
        corporate = None
        if order.user_id:
            corporate = (
                await self.db.execute(select(CorporateAccount).where(CorporateAccount.user_id == order.user_id))
            ).scalars().first()

        history = (
            await self.db.execute(
                select(OrderStatusHistory)
                .where(OrderStatusHistory.order_id == order.id)
                .order_by(OrderStatusHistory.created_at)
            )
        ).scalars().all()

        is_cod = bool(order.cod_fee and order.cod_fee > 0)
        can_ship = (
            order.status in SHIPPABLE_STATUSES
            and not any(not s.is_return and s.status != "cancelled" for s in shipments)
            and not (
                order.status == OrderStatus.PLACED.value
                and order.cod_fee <= 0
                and order.delivery_method != "store_pickup"
            )
        )

        return {
            "order": {
                "id": order.id,
                "order_number": order.order_number,
                "status": order.status,
                "delivery_method": order.delivery_method,
                "is_cod": is_cod,
                "subtotal": str(order.subtotal),
                "discount_amount": str(order.discount_amount),
                "shipping_charge": str(order.shipping_charge),
                "cod_fee": str(order.cod_fee),
                "tax_amount": str(order.tax_amount),
                "total": str(order.total),
                "courier_cost": str(order.courier_cost) if order.courier_cost is not None else None,
                "merchant_subsidy": str(order.merchant_subsidy) if order.merchant_subsidy is not None else None,
                "coupon_code": order.coupon_code,
                "prescription_required": order.prescription_required,
                "is_corporate": order.is_corporate,
                "po_reference": order.po_reference,
                "courier_provider": order.courier_provider,
                "courier_name": self._courier_name(order.courier_provider),
                "awb": order.awb,
                "tracking_url": tracking_url(order.courier_provider, order.awb),
                "track_url": f"/track?order_id={order.id}",
                "estimated_delivery": _iso(order.estimated_delivery),
                "delivered_at": _iso(order.delivered_at),
                "created_at": _iso(order.created_at),
                "updated_at": _iso(order.updated_at),
                "invoice_number": order.invoice_number,
                "invoiced_at": _iso(order.invoiced_at),
            },
            "customer": {
                "id": customer.id if customer else None,
                "email": customer.email if customer else order.guest_email,
                "full_name": customer.full_name if customer else None,
                "phone": customer.phone if customer else None,
                "gstin": corporate.gstin if corporate else None,
            },
            "address": json.loads(order.address_snapshot or "{}"),
            "items": [
                {
                    "id": item.id,
                    "product_id": item.product_id,
                    "product_name": item.product_name,
                    "sku": item.sku,
                    "quantity": item.quantity,
                    "unit_price": str(item.unit_price),
                    "gst_rate": str(item.gst_rate),
                    "line_total": str(item.line_total),
                    "requires_prescription": item.requires_prescription,
                }
                for item in order.items
            ],
            "payments": [
                {
                    "id": payment.id,
                    "provider": payment.provider,
                    "provider_payment_id": payment.provider_payment_id,
                    "amount": str(payment.amount),
                    "status": payment.status,
                    "method": payment.method,
                    "captured_at": _iso(payment.captured_at),
                    "is_mock": payment.is_mock,
                }
                for payment in payments
            ],
            "refunds": [
                {
                    "id": refund.id,
                    "amount": str(refund.amount),
                    "reason": refund.reason,
                    "status": refund.status,
                    "provider": refund.provider,
                    "provider_refund_id": refund.provider_refund_id,
                    "is_mock": refund.is_mock,
                    "processed_at": _iso(refund.processed_at),
                    "created_at": _iso(refund.created_at),
                }
                for refund in refunds
            ],
            "money": {
                "paid": str(paid),
                "refunded": str(refunded),
                "refundable": str(refundable),
                "outstanding": str(_money(order.total - paid)),
            },
            "shipments": shipment_payload,
            "status_history": [
                {
                    "from_status": row.from_status,
                    "to_status": row.to_status,
                    "note": row.note,
                    "actor": row.actor,
                    "created_at": _iso(row.created_at),
                }
                for row in history
            ],
            "allowed_actions": {
                "can_ship": can_ship,
                "can_cancel": order.status in CANCELLABLE_STATUSES,
                "can_refund": refundable > 0,
                "can_schedule_pickup": any(
                    not s.is_return and s.status in ("created", "pickup_scheduled") and bool(s.awb) for s in shipments
                ),
                "courier_mock_mode": await mock_couriers_enabled(self.db),
            },
        }

    @staticmethod
    def _courier_name(code: str | None) -> str | None:
        if not code:
            return None
        from app.modules.settings.registry import COURIERS

        for row in COURIERS:
            if row["code"] == code:
                return row["name"]
        return code

    # ------------------------------------------------------------------ helper
    async def _advance(self, order: Order, new_status: str, note: str, actor: str = "admin") -> None:
        previous = order.status
        order.status = new_status
        self.db.add(
            OrderStatusHistory(
                id=str(uuid4()),
                order_id=order.id,
                from_status=previous,
                to_status=new_status,
                note=note,
                actor=actor,
            )
        )
        await self.db.flush()
        try:
            from app.modules.notifications.triggers import notify_order_status_changed

            await notify_order_status_changed(self.db, order, new_status, previous)
        except Exception:
            logger.exception("order status notification failed safely")
