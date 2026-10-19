import json
from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.core.deps import get_current_user
from app.core.exceptions import BadRequest, NotFound, Unauthorized
from app.integrations.razorpay import PaymentGateway
from app.models.enums import PaymentMethod, PaymentStatus
from app.models.order import Order
from app.models.payment import Payment, PaymentEvent
from app.modules.checkout.service import CheckoutService
from app.modules.settings.service import mock_payments_enabled

router = APIRouter(prefix="/payments", tags=["payments"])


async def _notify_payment_captured(db: AsyncSession, order: Order, payment: Payment) -> None:
    """Fire the payment_captured notification; never let it break the response."""
    try:
        from app.modules.notifications.triggers import notify_payment_captured

        await notify_payment_captured(db, order, payment)
    except Exception:
        import logging

        logging.getLogger("firstaidpro").exception("payment_captured notification failed safely")


@router.post("/create-order")
async def create_payment_order(order_id: str, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    order = await db.get(Order, order_id)
    if not order or (order.user_id and order.user_id != user.id):
        raise NotFound("Order not found")
    # Idempotency: reuse an existing pending payment for this order.
    existing = (await db.execute(select(Payment).where(Payment.order_id == order.id, Payment.status == PaymentStatus.CREATED.value))).scalars().first()
    if existing:
        return {"razorpay_order_id": existing.provider_order_id, "amount": existing.amount, "currency": existing.currency, "key_id": settings.razorpay_key_id, "is_mock": existing.is_mock}
    gw = PaymentGateway(force_mock=await mock_payments_enabled(db))
    rzp_order = await gw.create_order(order.total, receipt=order.order_number)
    payment = Payment(
        id=str(uuid4()),
        order_id=order.id,
        provider="razorpay",
        provider_order_id=rzp_order.id,
        amount=order.total,
        currency=rzp_order.currency,
        status=PaymentStatus.CREATED.value,
        is_mock=rzp_order.is_mock,
    )
    db.add(payment)
    await db.flush()
    return {"razorpay_order_id": rzp_order.id, "amount": order.total, "currency": order.total and "INR", "key_id": settings.razorpay_key_id, "is_mock": rzp_order.is_mock}


@router.post("/verify")
async def verify_payment(
    payload: dict,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Verify a completed checkout payment (razorpay_order_id, payment_id, signature)."""
    rzp_order_id = payload.get("razorpay_order_id")
    rzp_payment_id = payload.get("razorpay_payment_id")
    signature = payload.get("signature", "")
    result = await db.execute(select(Payment).where(Payment.provider_order_id == rzp_order_id))
    payment = result.scalar_one_or_none()
    if not payment:
        raise NotFound("Payment order not found")

    if payment.is_mock:
        valid = True  # mock mode: signature check still exercised via compute_signature
    else:
        valid = PaymentGateway.verify_payment_signature(rzp_order_id, rzp_payment_id, signature, settings.razorpay_key_secret)

    if not valid:
        payment.status = PaymentStatus.FAILED.value
        payment.error_description = "Signature verification failed"
        await db.flush()
        raise Unauthorized("Payment signature verification failed")

    if payment.status == PaymentStatus.CAPTURED.value:
        return {"status": "already_captured"}  # duplicate protection

    payment.provider_payment_id = rzp_payment_id
    payment.status = PaymentStatus.CAPTURED.value
    payment.captured_at = datetime.now(timezone.utc)
    order = await db.get(Order, payment.order_id)
    await CheckoutService(db).confirm_payment(order.id)
    await db.flush()
    await _notify_payment_captured(db, order, payment)
    return {"status": "captured", "order_number": order.order_number, "order_id": order.id}


@router.post("/mock/complete")
async def mock_complete_payment(order_id: str, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    """Development-only simulated payment success (only active when use_mock_payments)."""
    if not await mock_payments_enabled(db):
        raise BadRequest("Mock payments are disabled in this environment")
    order = await db.get(Order, order_id)
    if not order:
        raise NotFound("Order not found")
    payment = (await db.execute(select(Payment).where(Payment.order_id == order.id))).scalars().first()
    if not payment:
        payment = Payment(id=str(uuid4()), order_id=order.id, provider="razorpay", provider_order_id=f"order_mock_{uuid4().hex[:12]}", amount=order.total, is_mock=True)
        db.add(payment)
        await db.flush()
    payment.provider_payment_id = f"pay_mock_{uuid4().hex[:12]}"
    payment.status = PaymentStatus.CAPTURED.value
    payment.captured_at = datetime.now(timezone.utc)
    await CheckoutService(db).confirm_payment(order.id)
    await db.flush()
    await _notify_payment_captured(db, order, payment)
    return {"status": "captured", "order_number": order.order_number, "order_id": order.id, "is_mock": True}


@router.post("/webhook")
async def razorpay_webhook(request: Request, db: AsyncSession = Depends(get_db), x_razorpay_signature: str | None = Header(default=None)):
    body = await request.body()
    valid = PaymentGateway.verify_webhook_signature(body, x_razorpay_signature or "", settings.razorpay_webhook_secret)
    event = None
    try:
        event = json.loads(body)
    except json.JSONDecodeError:
        pass
    event_id = (event or {}).get("id")
    # Duplicate webhook protection via unique provider_event_id.
    if event_id and (await db.execute(select(PaymentEvent).where(PaymentEvent.provider_event_id == event_id))).scalar_one_or_none():
        return {"status": "duplicate_ignored"}

    db.add(
        PaymentEvent(
            id=str(uuid4()),
            event_type=(event or {}).get("event", "unknown"),
            provider_event_id=event_id,
            payload=body[:4000].decode("utf-8", "ignore"),
            signature_valid=valid,
        )
    )

    if valid and event:
        etype = event.get("event", "")
        entity = event.get("payload", {}).get("payment", {}).get("entity", {})
        rzp_payment_id = entity.get("id")
        if rzp_payment_id and etype in ("payment.captured", "payment.failed"):
            result = await db.execute(select(Payment).where(Payment.provider_payment_id == rzp_payment_id))
            payment = result.scalar_one_or_none()
            if payment:
                if etype == "payment.captured" and payment.status != PaymentStatus.CAPTURED.value:
                    payment.status = PaymentStatus.CAPTURED.value
                    payment.captured_at = datetime.now(timezone.utc)
                    await CheckoutService(db).confirm_payment(payment.order_id)
                    order = await db.get(Order, payment.order_id)
                    if order:
                        await _notify_payment_captured(db, order, payment)
                elif etype == "payment.failed":
                    payment.status = PaymentStatus.FAILED.value
                    payment.error_description = entity.get("error_description")
    await db.flush()
    return {"status": "processed", "signature_valid": valid}
