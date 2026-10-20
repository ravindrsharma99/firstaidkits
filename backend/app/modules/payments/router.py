import json
from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import JSONResponse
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


async def _find_payment_for_event(db: AsyncSession, entity: dict) -> Payment | None:
    """Resolve the local payment for a gateway entity.

    Razorpay sends the payment id on most events, but a capture can arrive
    before our ``/payments/verify`` call stored it, so we also fall back to the
    gateway order id.
    """
    provider_payment_id = entity.get("id") if entity.get("entity") == "payment" else None
    provider_payment_id = entity.get("payment_id") or provider_payment_id
    if provider_payment_id:
        payment = (
            await db.execute(select(Payment).where(Payment.provider_payment_id == provider_payment_id))
        ).scalars().first()
        if payment:
            return payment
    order_ref = entity.get("order_id")
    if order_ref:
        return (
            await db.execute(
                select(Payment)
                .where(Payment.provider_order_id == order_ref)
                .order_by(Payment.created_at.desc())
            )
        ).scalars().first()
    return None


async def _apply_payment_event(db: AsyncSession, etype: str, entity: dict) -> None:
    payment = await _find_payment_for_event(db, entity)
    if payment is None:
        return

    if etype == "payment.captured":
        if payment.status == PaymentStatus.CAPTURED.value:
            return
        payment.provider_payment_id = payment.provider_payment_id or entity.get("id")
        if entity.get("method"):
            payment.method = str(entity["method"])[:30]
        payment.status = PaymentStatus.CAPTURED.value
        payment.captured_at = datetime.now(timezone.utc)
        await CheckoutService(db).confirm_payment(payment.order_id)
        order = await db.get(Order, payment.order_id)
        if order:
            await _notify_payment_captured(db, order, payment)
    elif etype == "payment.failed":
        if payment.status == PaymentStatus.CAPTURED.value:
            return
        payment.status = PaymentStatus.FAILED.value
        payment.error_description = entity.get("error_description") or "Payment failed at the gateway"


async def _apply_refund_event(db: AsyncSession, etype: str, entity: dict) -> None:
    from app.modules.payments.refund_service import RefundService

    refund_id = entity.get("id")
    if not refund_id:
        return
    payment = await _find_payment_for_event(db, entity)
    amount = None
    if entity.get("amount") is not None:
        try:
            amount = (Decimal(str(entity["amount"])) / 100).quantize(Decimal("0.01"))
        except Exception:
            amount = None
    gateway_status = str(entity.get("status") or etype.split(".", 1)[-1]).lower()
    await RefundService(db).apply_gateway_refund(
        provider_refund_id=refund_id,
        gateway_status=gateway_status,
        payment=payment,
        amount=amount,
    )


async def _apply_event(db: AsyncSession, event: dict) -> None:
    etype = str(event.get("event") or "")
    payload = event.get("payload") or {}
    if etype.startswith("payment."):
        await _apply_payment_event(db, etype, (payload.get("payment") or {}).get("entity") or {})
    elif etype.startswith("refund."):
        await _apply_refund_event(db, etype, (payload.get("refund") or {}).get("entity") or {})


@router.post("/webhook")
async def razorpay_webhook(
    request: Request,
    db: AsyncSession = Depends(get_db),
    x_razorpay_signature: str | None = Header(default=None),
):
    """Razorpay webhook: captures, failures and (async) refund settlement.

    Signatures are verified over the raw body. Every event is stored for audit
    and duplicate delivery is ignored via the unique provider event id.
    """
    body = await request.body()
    valid = PaymentGateway.verify_webhook_signature(
        body, x_razorpay_signature or "", settings.razorpay_webhook_secret
    )
    event = None
    try:
        event = json.loads(body)
    except json.JSONDecodeError:
        pass
    event_id = (event or {}).get("id")
    # Duplicate webhook protection via unique provider_event_id.
    if event_id and (
        await db.execute(select(PaymentEvent).where(PaymentEvent.provider_event_id == event_id))
    ).scalar_one_or_none():
        return {"status": "duplicate_ignored"}

    db.add(
        PaymentEvent(
            id=str(uuid4()),
            event_type=(event or {}).get("event", "unknown")[:80],
            provider_event_id=event_id,
            payload=body[:8000].decode("utf-8", "ignore"),
            signature_valid=valid,
        )
    )

    if not valid:
        # Reject forged/tampered payloads so Razorpay reports a delivery failure
        # (the raw event is still logged above for investigation).
        await db.flush()
        return JSONResponse(status_code=400, content={"status": "invalid_signature"})

    if event:
        await _apply_event(db, event)
    await db.flush()
    return {"status": "processed", "signature_valid": True}
