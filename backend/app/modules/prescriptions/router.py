import json

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.core.deps import get_current_user, require_reviewer
from app.core.exceptions import BadRequest, Forbidden, NotFound
from app.integrations import storage
from app.models.enums import PrescriptionStatus
from app.models.prescription import Prescription, PrescriptionReview
from app.models.user import User

router = APIRouter(prefix="/prescriptions", tags=["prescriptions"])

VALID_TRANSTIONS = {
    PrescriptionStatus.PENDING.value,
    PrescriptionStatus.CLARIFICATION_REQUIRED.value,
    PrescriptionStatus.APPROVED.value,
    PrescriptionStatus.REJECTED.value,
}


@router.post("/upload", status_code=201)
async def upload_prescription(
    request: Request,
    file: UploadFile = File(...),
    order_id: str | None = Form(default=None),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    from app.modules.settings.service import is_feature_enabled

    if not await is_feature_enabled(db, "prescription_flow_enabled"):
        raise Forbidden("Prescription uploads are currently disabled.")
    content = await file.read()
    try:
        key = storage.store_prescription(user.id, content, file.content_type or "")
    except ValueError as e:
        raise BadRequest(str(e))

    # Basic malware heuristic: scan PDFs/JPEG/PNG magic bytes.
    if not _looks_safe(content, file.content_type or ""):
        raise BadRequest("Uploaded file failed the security scan")

    rx = Prescription(
        id=str(uuid4()),
        user_id=user.id,
        order_id=order_id,
        document_key=key,
        document_type=storage.validate_upload(file.content_type or "", len(content)),
        status=PrescriptionStatus.PENDING.value,
        uploaded_ip=request.client.host if request.client else None,
        expires_at=datetime.now(timezone.utc) + timedelta(days=90),
    )
    db.add(rx)
    await db.flush()
    return {"id": rx.id, "status": rx.status, "message": "Prescription submitted for review"}


def _looks_safe(content: bytes, content_type: str) -> bool:
    if content_type == "application/pdf":
        return content[:5] == b"%PDF-"
    if content_type == "image/jpeg":
        return content[:3] == b"\xff\xd8\xff"
    if content_type == "image/png":
        return content[:8] == b"\x89PNG\r\n\x1a\n"
    return False


@router.get("/mine")
async def my_prescriptions(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    rows = (await db.execute(select(Prescription).where(Prescription.user_id == user.id).order_by(Prescription.created_at.desc()))).scalars().all()
    return [
        {"id": r.id, "status": r.status, "document_type": r.document_type, "rejection_reason": r.rejection_reason, "created_at": r.created_at.isoformat(), "order_id": r.order_id}
        for r in rows
    ]


@router.get("/document/{key:path}")
async def get_document(key: str, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    # Authorization: owner or reviewer/admin only.
    rx = (await db.execute(select(Prescription).where(Prescription.document_key == key))).scalar_one_or_none()
    if not rx:
        raise NotFound("Document not found")
    if rx.user_id != user.id and user.role not in ("admin", "staff", "prescription_reviewer"):
        raise Forbidden("You do not have access to this document")
    path = storage.LOCAL_FALLBACK_DIR / key
    if not settings.s3_access_key and path.exists():
        return FileResponse(path)
    # S3 path: redirect to short-lived presigned URL.
    url = storage.presign_get_url(key)
    from fastapi.responses import RedirectResponse

    return RedirectResponse(url or "/")


# ------------------------------------------------------------- reviewer side
@router.get("/pending")
async def pending_prescriptions(db: AsyncSession = Depends(get_db), reviewer: User = Depends(require_reviewer)):
    rows = (await db.execute(select(Prescription).where(Prescription.status == PrescriptionStatus.PENDING.value).order_by(Prescription.created_at))).scalars().all()
    return [
        {"id": r.id, "user_id": r.user_id, "document_type": r.document_type, "status": r.status, "created_at": r.created_at.isoformat(), "document_url": f"/api/v1/prescriptions/document/{r.document_key}"}
        for r in rows
    ]


@router.post("/{rx_id}/review")
async def review_prescription(
    rx_id: str,
    payload: dict,
    db: AsyncSession = Depends(get_db),
    reviewer: User = Depends(require_reviewer),
):
    action = payload.get("action")
    reason = payload.get("reason")
    if action not in ("approve", "reject", "clarify"):
        raise BadRequest("action must be approve, reject, or clarify")
    rx = await db.get(Prescription, rx_id)
    if not rx:
        raise NotFound("Prescription not found")
    new_status = {
        "approve": PrescriptionStatus.APPROVED.value,
        "reject": PrescriptionStatus.REJECTED.value,
        "clarify": PrescriptionStatus.CLARIFICATION_REQUIRED.value,
    }[action]
    rx.status = new_status
    rx.rejection_reason = reason if action == "reject" else None
    rx.notes = reason if action == "clarify" else rx.notes
    db.add(PrescriptionReview(id=str(uuid4()), prescription_id=rx.id, reviewer_id=reviewer.id, action=action, reason=reason))
    await db.flush()
    try:
        from app.modules.notifications.triggers import notify_prescription_decision

        await notify_prescription_decision(db, rx, action, reason)
    except Exception:
        import logging

        logging.getLogger("firstaidpro").exception("prescription notification failed safely")
    return {"id": rx.id, "status": rx.status}
