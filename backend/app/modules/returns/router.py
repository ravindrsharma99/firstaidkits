"""Admin returns (RMA) API."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import require_admin
from app.models.user import User
from app.modules.admin.common import audit
from app.modules.returns.service import ReturnService

router = APIRouter(prefix="/admin", tags=["admin-returns"])

RETURN_STATUSES = ("requested", "approved", "pickup_scheduled", "in_transit", "received", "refunded", "rejected")


async def _service(db: AsyncSession) -> ReturnService:
    return ReturnService(db)


def _clean_note(value) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    if len(text) > 2000:
        raise HTTPException(status_code=422, detail="Note is too long (max 2000 characters).")
    return text or None


@router.get("/returns")
async def list_returns(
    status: str | None = Query(None),
    q: str | None = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    if status and status not in RETURN_STATUSES:
        raise HTTPException(status_code=422, detail=f"status must be one of {list(RETURN_STATUSES)}")
    return await ReturnService(db).list(status=status, q=q, page=page, page_size=page_size)


@router.get("/orders/{order_id}/returnable")
async def returnable_items(
    order_id: str,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    return await ReturnService(db).returnable(order_id)


@router.post("/returns", status_code=201)
async def create_return(
    payload: dict | None = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    payload = payload or {}
    order_id = str(payload.get("order_id") or "").strip()
    item_id = str(payload.get("order_item_id") or "").strip()
    if not order_id or not item_id:
        raise HTTPException(status_code=422, detail="order_id and order_item_id are required.")
    reason = str(payload.get("reason") or "").strip()
    if len(reason) < 3:
        raise HTTPException(status_code=422, detail="A return reason is required (min 3 characters).")

    try:
        quantity = int(payload.get("quantity", 1))
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail="quantity must be a whole number.")
    if quantity < 1:
        raise HTTPException(status_code=422, detail="quantity must be at least 1.")

    service = ReturnService(db)
    record = await service.create(
        order_id=order_id,
        order_item_id=item_id,
        quantity=quantity,
        reason=reason,
        resolution=payload.get("resolution") or "refund",
        refund_amount=payload.get("refund_amount"),
        actor=admin.email,
    )
    audit(
        db,
        admin,
        "create_return",
        "return_request",
        record.id,
        f"{record.return_number} order={order_id} item={item_id} qty={record.quantity} resolution={record.resolution}",
    )
    await db.flush()
    return await service.payload(record)


@router.get("/returns/{return_id}")
async def get_return(return_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    service = ReturnService(db)
    record = await service.load(return_id)
    return await service.payload(record)


@router.post("/returns/{return_id}/approve")
async def approve_return(
    return_id: str,
    payload: dict | None = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    payload = payload or {}
    service = ReturnService(db)
    record = await service.load(return_id)
    record = await service.approve(
        record,
        resolution=payload.get("resolution"),
        note=_clean_note(payload.get("note")),
        book_shipment=bool(payload.get("book_shipment", False)),
        provider_code=payload.get("provider_code") or None,
        actor=admin.email,
    )
    audit(
        db,
        admin,
        "approve_return",
        "return_request",
        record.id,
        f"{record.return_number} resolution={record.resolution} shipment={record.shipment_id or 'none'}",
    )
    await db.flush()
    return await service.payload(record)


@router.post("/returns/{return_id}/reject")
async def reject_return(
    return_id: str,
    payload: dict | None = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    payload = payload or {}
    reason = str(payload.get("reason") or "").strip()
    if len(reason) < 3:
        raise HTTPException(status_code=422, detail="A rejection reason is required (min 3 characters).")
    service = ReturnService(db)
    record = await service.load(return_id)
    record = await service.reject(record, reason=reason, actor=admin.email)
    audit(db, admin, "reject_return", "return_request", record.id, f"{record.return_number}: {reason}")
    await db.flush()
    return await service.payload(record)


@router.post("/returns/{return_id}/receive")
async def receive_return(
    return_id: str,
    payload: dict | None = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    payload = payload or {}
    service = ReturnService(db)
    record = await service.load(return_id)
    record = await service.receive(record, restock=bool(payload.get("restock", True)), actor=admin.email)
    audit(
        db,
        admin,
        "receive_return",
        "return_request",
        record.id,
        f"{record.return_number} qty={record.quantity} restock={bool(payload.get('restock', True))}",
    )
    await db.flush()
    return await service.payload(record)


@router.post("/returns/{return_id}/refund", status_code=201)
async def refund_return(
    return_id: str,
    payload: dict | None = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    payload = payload or {}
    service = ReturnService(db)
    record = await service.load(return_id)
    record, refund = await service.refund(
        record,
        amount=payload.get("amount"),
        manual=bool(payload.get("manual", False)),
        actor=admin.email,
    )
    audit(
        db,
        admin,
        "refund_return",
        "return_request",
        record.id,
        f"{record.return_number} refund={refund.id} amount={refund.amount} provider={refund.provider} mock={refund.is_mock}",
    )
    await db.flush()
    payload_out = await service.payload(record)
    payload_out["refund_summary"] = await _refund_summary(db, record.order_id)
    return payload_out


async def _refund_summary(db: AsyncSession, order_id: str) -> dict:
    from app.modules.payments.refund_service import RefundService

    return await RefundService(db).summary(await ReturnService(db).load_order(order_id))
