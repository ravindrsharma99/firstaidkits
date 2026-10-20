"""Admin fulfilment API: order detail, shipments, tracking, cancellation,
refunds and GST invoices.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import require_admin
from app.models.shipping import Shipment
from app.models.user import User
from app.modules.admin.common import audit
from app.modules.fulfilment.service import FulfilmentService, tracking_url
from app.modules.orders.invoicing import build_invoice, render_invoice_html
from app.modules.payments.refund_service import RefundService

router = APIRouter(prefix="/admin", tags=["admin-fulfilment"])


async def _shipment(db: AsyncSession, shipment_id: str) -> Shipment:
    shipment = await db.get(Shipment, shipment_id)
    if not shipment:
        raise HTTPException(status_code=404, detail="Shipment not found")
    return shipment


def _shipment_payload(shipment: Shipment) -> dict:
    return {
        "id": shipment.id,
        "order_id": shipment.order_id,
        "provider_code": shipment.provider_code,
        "courier_name": shipment.courier_name,
        "awb": shipment.awb,
        "status": shipment.status,
        "label_url": shipment.label_url,
        "pickup_scheduled_at": shipment.pickup_scheduled_at.isoformat() if shipment.pickup_scheduled_at else None,
        "is_return": shipment.is_return,
        "is_mock": shipment.is_mock,
        "created_at": shipment.created_at.isoformat() if shipment.created_at else None,
    }


# --------------------------------------------------------------- order detail
@router.get("/orders/{order_id}")
async def admin_order_detail(order_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    service = FulfilmentService(db)
    order = await service.load_order(order_id)
    return await service.order_detail(order)


@router.get("/orders/{order_id}/shipments")
async def list_shipments(order_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    service = FulfilmentService(db)
    order = await service.load_order(order_id)
    shipments = await service.shipments(order.id)
    return [_shipment_payload(shipment) for shipment in shipments]


@router.post("/orders/{order_id}/shipments", status_code=201)
async def create_shipment(
    order_id: str,
    payload: dict | None = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    payload = payload or {}
    service = FulfilmentService(db)
    order = await service.load_order(order_id)
    shipment = await service.create_shipment(
        order,
        provider_code=payload.get("provider_code") or None,
        is_return=bool(payload.get("is_return", False)),
    )
    audit(
        db,
        admin,
        "create_shipment",
        "shipment",
        shipment.id,
        f"order={order.order_number} provider={shipment.provider_code} awb={shipment.awb} mock={shipment.is_mock}",
    )
    await db.flush()
    return {
        "shipment": _shipment_payload(shipment),
        "order_status": order.status,
        "order_awb": order.awb,
        "is_mock": shipment.is_mock,
    }


@router.post("/shipments/{shipment_id}/pickup")
async def schedule_pickup(shipment_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    service = FulfilmentService(db)
    shipment = await _shipment(db, shipment_id)
    shipment = await service.schedule_pickup(shipment)
    audit(db, admin, "schedule_pickup", "shipment", shipment.id, f"awb={shipment.awb}")
    await db.flush()
    return _shipment_payload(shipment)


@router.post("/shipments/{shipment_id}/refresh-tracking")
async def refresh_tracking(shipment_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    service = FulfilmentService(db)
    shipment = await _shipment(db, shipment_id)
    result = await service.refresh_tracking(shipment)
    audit(db, admin, "refresh_tracking", "shipment", shipment.id, f"awb={shipment.awb} added={result.get('added')}")
    await db.flush()
    return result


@router.post("/shipments/{shipment_id}/label")
async def regenerate_label(shipment_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    service = FulfilmentService(db)
    shipment = await _shipment(db, shipment_id)
    shipment = await service.refresh_label(shipment)
    audit(db, admin, "regenerate_label", "shipment", shipment.id, f"awb={shipment.awb}")
    await db.flush()
    return _shipment_payload(shipment)


@router.post("/shipments/{shipment_id}/cancel")
async def cancel_shipment(shipment_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    service = FulfilmentService(db)
    shipment = await _shipment(db, shipment_id)
    shipment = await service.cancel_shipment(shipment)
    audit(db, admin, "cancel_shipment", "shipment", shipment.id, f"awb={shipment.awb}")
    await db.flush()
    return _shipment_payload(shipment)


# ------------------------------------------------- delivery partner assignment
@router.post("/orders/{order_id}/assignment")
async def assign_delivery_partner(
    order_id: str,
    payload: dict | None = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Attach a delivery partner + tracking id without calling a courier API.

    Useful for couriers we have not integrated, or when the AWB was booked on
    the courier's own portal. Optionally moves the order to a new status.
    """
    from datetime import datetime, timezone

    from app.models.enums import OrderStatus

    payload = payload or {}
    partner = str(payload.get("courier_provider") or "").strip()
    if not partner:
        raise HTTPException(status_code=422, detail="Choose a delivery partner.")
    if len(partner) > 60:
        raise HTTPException(status_code=422, detail="Delivery partner name is too long (max 60 characters).")

    awb = None
    if payload.get("awb") is not None:
        awb = str(payload["awb"]).strip() or None
        if awb and len(awb) > 40:
            raise HTTPException(status_code=422, detail="Tracking id is too long (max 40 characters).")

    estimated = None
    if payload.get("estimated_delivery"):
        try:
            estimated = datetime.fromisoformat(str(payload["estimated_delivery"]).replace("Z", "+00:00"))
        except ValueError:
            raise HTTPException(status_code=422, detail="estimated_delivery must be an ISO date.")
        if estimated.tzinfo is None:
            estimated = estimated.replace(tzinfo=timezone.utc)

    status = payload.get("status") or None
    if status and status not in {row.value for row in OrderStatus}:
        raise HTTPException(status_code=422, detail="Invalid order status.")

    service = FulfilmentService(db)
    order = await service.load_order(order_id)
    await service.assign_partner(
        order,
        provider=partner,
        awb=awb,
        estimated_delivery=estimated,
        status=status,
        note=payload.get("note"),
        actor=admin.email,
    )
    audit(
        db,
        admin,
        "assign_delivery_partner",
        "order",
        order.id,
        f"{order.order_number} partner={partner} awb={order.awb or '—'} status={order.status}",
    )
    await db.flush()
    return {
        "order_id": order.id,
        "order_number": order.order_number,
        "status": order.status,
        "courier_provider": order.courier_provider,
        "courier_name": service._courier_name(order.courier_provider),
        "awb": order.awb,
        "estimated_delivery": order.estimated_delivery.isoformat() if order.estimated_delivery else None,
        "tracking_url": tracking_url(order.courier_provider, order.awb),
        "track_url": f"/track?order_id={order.id}",
    }


# --------------------------------------------------------------- cancel order
@router.post("/orders/{order_id}/cancel")
async def admin_cancel_order(
    order_id: str,
    payload: dict | None = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    payload = payload or {}
    reason = str(payload.get("reason") or "").strip()
    if len(reason) < 3:
        raise HTTPException(status_code=422, detail="A cancellation reason is required (min 3 characters).")

    service = FulfilmentService(db)
    order = await service.load_order(order_id)
    result = await service.cancel_order(
        order,
        reason=reason,
        restock=bool(payload.get("restock", True)),
        actor=admin.email,
    )

    refund_payload = None
    if payload.get("refund"):
        refund = await RefundService(db).create_refund(
            order,
            reason=reason,
            actor=admin.email,
            manual=bool(payload.get("manual_refund", False)),
        )
        refund_payload = {
            "id": refund.id,
            "amount": str(refund.amount),
            "status": refund.status,
            "provider": refund.provider,
            "is_mock": refund.is_mock,
        }

    audit(
        db,
        admin,
        "cancel_order",
        "order",
        order.id,
        f"{order.order_number}: {reason} (restocked={result['restocked']}, released={result['released']}, refund={bool(refund_payload)})",
    )
    await db.flush()
    return {**result, "refund": refund_payload}


# -------------------------------------------------------------------- refunds
@router.get("/orders/{order_id}/refunds")
async def list_refunds(order_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    service = RefundService(db)
    order = await FulfilmentService(db).load_order(order_id)
    refunds = await service.list_refunds(order.id)
    return {
        "items": [
            {
                "id": refund.id,
                "payment_id": refund.payment_id,
                "amount": str(refund.amount),
                "reason": refund.reason,
                "status": refund.status,
                "provider": refund.provider,
                "provider_refund_id": refund.provider_refund_id,
                "is_mock": refund.is_mock,
                "processed_at": refund.processed_at.isoformat() if refund.processed_at else None,
                "created_at": refund.created_at.isoformat() if refund.created_at else None,
            }
            for refund in refunds
        ],
        "summary": await service.summary(order),
    }


@router.post("/orders/{order_id}/refunds", status_code=201)
async def create_refund(
    order_id: str,
    payload: dict | None = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    payload = payload or {}
    service = RefundService(db)
    order = await FulfilmentService(db).load_order(order_id)
    refund = await service.create_refund(
        order,
        amount=payload.get("amount"),
        reason=payload.get("reason"),
        actor=admin.email,
        manual=bool(payload.get("manual", False)),
    )
    audit(
        db,
        admin,
        "create_refund",
        "refund",
        refund.id,
        f"order={order.order_number} amount={refund.amount} provider={refund.provider} mock={refund.is_mock}",
    )
    await db.flush()
    return {
        "id": refund.id,
        "amount": str(refund.amount),
        "status": refund.status,
        "provider": refund.provider,
        "provider_refund_id": refund.provider_refund_id,
        "is_mock": refund.is_mock,
        "processed_at": refund.processed_at.isoformat() if refund.processed_at else None,
        "summary": await service.summary(order),
    }


# -------------------------------------------------------------------- invoice
@router.get("/orders/{order_id}/invoice")
async def get_invoice(order_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    service = FulfilmentService(db)
    order = await service.load_order(order_id)
    return await build_invoice(db, order)


@router.get("/orders/{order_id}/invoice.html", response_class=HTMLResponse)
async def get_invoice_html(order_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    service = FulfilmentService(db)
    order = await service.load_order(order_id)
    invoice = await build_invoice(db, order)
    return HTMLResponse(render_invoice_html(invoice))
