"""Refunds — gateway refunds plus manual (COD / bank transfer) settlements.

A refund is always a new immutable row. Money totals come from captured
payments, never from the order total, except for manual COD refunds where no
gateway payment exists.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import BadRequest, NotFound
from app.integrations.razorpay import PaymentGateway
from app.models.enums import OrderStatus, PaymentStatus
from app.models.order import Order
from app.models.payment import Payment, Refund
from app.modules.settings.service import mock_payments_enabled

logger = logging.getLogger("firstaidpro")

COUNTED_REFUND_STATUSES = ("pending", "processed", "succeeded")


def _money(value) -> Decimal:
    return Decimal(str(value or "0.00")).quantize(Decimal("0.01"))


class RefundService:
    def __init__(self, db: AsyncSession):
        self.db = db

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
                    Refund.order_id == order_id, Refund.status.in_(COUNTED_REFUND_STATUSES)
                )
            )
        ).scalar() or 0
        return _money(total)

    async def summary(self, order: Order) -> dict:
        payments = await self._captured_payments(order.id)
        paid = _money(sum((_money(p.amount) for p in payments), Decimal("0.00")))
        refunded = await self.refunded_total(order.id)
        return {
            "paid": str(paid),
            "refunded": str(refunded),
            "refundable": str(max(paid - refunded, Decimal("0.00"))),
        }

    async def create_refund(
        self,
        order: Order,
        *,
        amount=None,
        reason: str | None = None,
        actor: str | None = None,
        manual: bool = False,
    ) -> Refund:
        if order.status == OrderStatus.PLACED.value and order.cod_fee <= 0:
            # Online orders must be paid before money can go back.
            payments = await self._captured_payments(order.id)
            if not payments:
                raise BadRequest("This order has no captured payment to refund.")

        payments = await self._captured_payments(order.id)
        refunded = await self.refunded_total(order.id)

        if payments:
            paid = _money(sum((_money(p.amount) for p in payments), Decimal("0.00")))
        elif manual:
            paid = _money(order.total)
        else:
            raise BadRequest(
                "This order has no captured payment. Use a manual refund for COD or bank-transfer settlements."
            )

        refundable = max(paid - refunded, Decimal("0.00"))
        if refundable <= 0:
            raise BadRequest("This order has already been fully refunded.")

        value = refundable if amount in (None, "") else _money(amount)
        if value <= 0:
            raise BadRequest("Refund amount must be greater than zero.")
        if value > refundable:
            raise BadRequest(f"Refund amount cannot exceed the refundable balance of ₹{refundable}.")

        payment = payments[0] if payments else None
        provider = "manual"
        provider_refund_id = None
        is_mock = False
        status = "processed"

        if manual:
            provider = "manual"
        elif payment is not None:
            force_mock = await mock_payments_enabled(self.db)
            gateway = PaymentGateway(force_mock=force_mock)
            try:
                provider_refund_id = await gateway.create_refund(
                    payment.provider_payment_id or payment.provider_order_id or payment.id, value
                )
            except Exception as exc:
                logger.exception("gateway refund failed for order %s", order.order_number)
                raise BadRequest(f"The payment gateway rejected the refund: {exc}")
            if not provider_refund_id:
                raise BadRequest("The payment gateway did not return a refund reference.")
            provider = payment.provider
            is_mock = bool(payment.is_mock or gateway.use_mock)
            status = "processed"

        refund = Refund(
            id=str(uuid4()),
            payment_id=payment.id if payment else None,
            order_id=order.id,
            amount=value,
            reason=(reason or "").strip() or None,
            status=status,
            provider=provider,
            provider_refund_id=provider_refund_id,
            is_mock=is_mock,
            processed_at=datetime.now(timezone.utc) if status == "processed" else None,
        )
        self.db.add(refund)

        if payment is not None:
            total_refunded = refunded + value
            payment.status = (
                PaymentStatus.REFUNDED.value
                if total_refunded >= _money(payment.amount)
                else PaymentStatus.PARTIALLY_REFUNDED.value
            )
            if provider_refund_id:
                payment.provider_refund_id = provider_refund_id

        await self.db.flush()

        try:
            from app.modules.notifications.triggers import notify_refund_processed

            await notify_refund_processed(self.db, order, value, method=provider)
        except Exception:
            logger.exception("refund notification failed safely")

        return refund

    async def list_refunds(self, order_id: str) -> list[Refund]:
        order = await self.db.get(Order, order_id)
        if not order:
            raise NotFound("Order not found")
        return list(
            (
                await self.db.execute(
                    select(Refund).where(Refund.order_id == order_id).order_by(Refund.created_at.desc())
                )
            ).scalars().all()
        )
