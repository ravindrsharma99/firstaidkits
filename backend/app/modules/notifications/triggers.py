"""Notification triggers — the wiring between business events and delivery.

Each function here is intentionally small: it builds the template payload from
the (already flushed) domain object and hands it to the notification service.
Two layers of protection ensure a notification failure can never fail the
business operation:

  1. every trigger body is wrapped in try/except (internal safety net),
  2. every call site additionally wraps the trigger in try/except.

Mock adapters are the default, so all of this is instant in-request; there is
no background worker in this environment (see service.SEND_INLINE).
"""

from __future__ import annotations

import logging

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.order import Order
from app.models.prescription import Prescription
from app.modules.notifications.service import send_to_customer

logger = logging.getLogger("firstaidpro")

# Which order-status transitions notify the customer, and with which template.
# (packed/ready_for_pickup and intermediate operational states stay quiet.)
STATUS_TEMPLATES = {
    "shipped": "order_shipped",
    "in_transit": "order_shipped",
    "out_for_delivery": "order_shipped",
    "delivered": "order_delivered",
    "cancelled": "order_cancelled",
}


async def notify_order_confirmed(
    db: AsyncSession, order: Order, *, payment_method: str | None = None, items_count: int | None = None
) -> None:
    """Order successfully placed -> order_confirmed (email + sms if phone)."""
    try:
        if items_count is None:
            try:
                items_count = sum(i.quantity for i in order.items)
            except Exception:
                items_count = None  # relationship not loaded; template renders blank
        payload = {
            "order_number": order.order_number,
            "items_count": items_count,
            "total": order.total,
            "payment_method": payment_method,
        }
        await send_to_customer(
            db,
            template="order_confirmed",
            payload=payload,
            user_id=order.user_id,
            guest_email=order.guest_email,
        )
    except Exception:
        logger.exception("trigger order_confirmed failed safely for %s", getattr(order, "order_number", "?"))


async def notify_payment_captured(db: AsyncSession, order: Order, payment) -> None:
    """Payment became captured/paid -> payment_captured."""
    try:
        payload = {
            "order_number": order.order_number,
            "amount": payment.amount,
            "method": payment.method or "online",
        }
        await send_to_customer(
            db,
            template="payment_captured",
            payload=payload,
            user_id=order.user_id,
            guest_email=order.guest_email,
        )
    except Exception:
        logger.exception("trigger payment_captured failed safely for %s", getattr(order, "order_number", "?"))


async def notify_order_status_changed(
    db: AsyncSession, order: Order, new_status: str, prev_status: str | None = None
) -> None:
    """Internal/admin order status transition -> shipped/delivered/cancelled."""
    try:
        template = STATUS_TEMPLATES.get(new_status)
        if not template or new_status == prev_status:
            return
        payload: dict = {"order_number": order.order_number}
        if template == "order_shipped":
            payload.update(
                courier=order.courier_provider,
                awb=order.awb,
                eta=order.estimated_delivery,
            )
        await send_to_customer(
            db,
            template=template,
            payload=payload,
            user_id=order.user_id,
            guest_email=order.guest_email,
        )
    except Exception:
        logger.exception(
            "trigger %s failed safely for %s",
            STATUS_TEMPLATES.get(new_status, new_status),
            getattr(order, "order_number", "?"),
        )


async def notify_prescription_decision(
    db: AsyncSession, rx: Prescription, action: str, reason: str | None = None
) -> None:
    """Reviewer approved/rejected a prescription -> approved/rejected."""
    try:
        template = {"approve": "prescription_approved", "reject": "prescription_rejected"}.get(action)
        if not template:
            return  # 'clarify' and anything else stays quiet
        payload: dict = {"notes": reason}
        if rx.order_id:
            order = await db.get(Order, rx.order_id)
            payload["order_number"] = order.order_number if order else rx.order_id
        await send_to_customer(db, template=template, payload=payload, user_id=rx.user_id)
    except Exception:
        logger.exception("trigger %s failed safely for rx=%s", action, getattr(rx, "id", "?"))


async def notify_refund_processed(db: AsyncSession, order: Order, amount, method: str | None = None) -> None:
    """Refund succeeded -> refund_processed.

    NOTE: this codebase has no refund creation flow yet (Refund rows are only
    ever read by the admin dashboard), so this trigger is provided for
    completeness but is intentionally NOT wired anywhere. Hook it up wherever a
    Refund row reaches status "succeeded".
    """
    try:
        payload = {
            "order_number": order.order_number,
            "amount": amount,
            "method": method or "online",
        }
        await send_to_customer(
            db,
            template="refund_processed",
            payload=payload,
            user_id=order.user_id,
            guest_email=order.guest_email,
        )
    except Exception:
        logger.exception("trigger refund_processed failed safely for %s", getattr(order, "order_number", "?"))
