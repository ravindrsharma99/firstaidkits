"""Transactional notification service.

``enqueue()`` renders a template, persists a Notification row (status
"pending"), hands the message to the channel adapter and marks the row
"sent"/"failed". **It never raises** — every failure is captured into the row's
``error`` column (or logged) so a notification problem can never break the
order/payment/prescription flow that triggered it. The row insert and the
status update are flushed inside SAVEPOINTs, so even a database-side failure on
the notification table leaves the caller's transaction intact.

There is no Celery worker in this environment, so sending is deliberately
*inline* in the request (see ``SEND_INLINE``): the default mock adapters are
instant, and live adapters are bounded by their own SMTP/HTTP timeouts. This
module is the single switchboard where a background dispatcher would plug in.
"""

from __future__ import annotations

import logging
from datetime import datetime
from decimal import Decimal
from uuid import uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.notifications import get_email_sender, get_sms_sender
from app.models.base import utcnow
from app.models.marketing import Notification
from app.models.user import User
from app.modules.notifications import templates

logger = logging.getLogger("firstaidpro")

SUPPORTED_CHANNELS = ("email", "sms", "whatsapp")

# No worker is running in this deployment: send synchronously in-request.
# Mock senders are instant, so this stays fast. Keep True unless a real
# background dispatcher (Celery/arq) is provisioned.
SEND_INLINE = True


def _json_safe(value):
    """Coerce a payload into JSON-serialisable values (Decimal -> exact str)."""
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(v) for v in value]
    if isinstance(value, Decimal):
        return str(value)  # exact money representation, no float rounding
    if isinstance(value, datetime):
        return value.isoformat()
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    return str(value)


def _render(channel: str, template: str, payload: dict) -> tuple[str | None, str]:
    if channel == "email":
        return templates.render_email(template, payload)
    return None, templates.render_sms(template, payload)


def _sender_for(channel: str):
    if channel == "email":
        return get_email_sender()
    return get_sms_sender(channel)


async def _isolated_flush(db: AsyncSession, row: Notification | None) -> bool:
    """Flush inside a SAVEPOINT so a notification-side DB error can never
    poison the caller's transaction (i.e. cannot fail the order)."""
    try:
        async with db.begin_nested():
            await db.flush()
        return True
    except Exception:
        logger.exception(
            "notification %s could not be flushed; caller transaction left intact",
            getattr(row, "id", "?"),
        )
        if row is not None:
            try:
                db.expunge(row)  # keep a poisoned INSERT out of the caller's commit
            except Exception:
                pass
        return False


async def _dispatch(sender, recipient: str, subject: str, body: str) -> str:
    """Send via the adapter. Mock = instant; live adapters have their own timeouts."""
    if not SEND_INLINE:  # pragma: no cover - background mode is not provisioned
        raise NotImplementedError(
            "No notification worker is provisioned; keep SEND_INLINE=True"
        )
    return await sender.send(recipient, subject, body)


async def enqueue(
    db: AsyncSession,
    *,
    channel: str,
    template: str,
    recipient: str | None,
    payload: dict,
    user_id: str | None = None,
) -> Notification | None:
    """Persist + deliver one notification. **Never raises.**

    Returns the Notification row (status "sent"/"failed") or ``None`` when the
    send was skipped (unsupported channel / no recipient).
    """
    row: Notification | None = None
    try:
        if channel not in SUPPORTED_CHANNELS:
            logger.warning("notification skipped: unsupported channel %r (template=%s)", channel, template)
            return None
        if not recipient or not str(recipient).strip():
            logger.info(
                "notification skipped: no %s recipient on file (template=%s user_id=%s)",
                channel,
                template,
                user_id,
            )
            return None

        recipient = str(recipient).strip()[:255]
        render_error: Exception | None = None
        try:
            subject, body = _render(channel, template, payload or {})
        except Exception as exc:  # pragma: no cover - renderers are defensive
            render_error = exc
            subject, body = None, f"FirstAid Pro update: {template}"
        subject = (subject or None) and subject[:300]

        sender = _sender_for(channel)
        row = Notification(
            id=str(uuid4()),
            user_id=user_id,
            channel=channel,
            template=template,
            subject=subject,
            body=body,
            recipient=recipient,
            status="pending",
            provider=sender.code,
            metadata_json=_json_safe(payload or {}),
        )
        # SAVEPOINT: a failure to persist the row cannot fail the caller.
        async with db.begin_nested():
            db.add(row)
            await db.flush()

        if render_error is not None:
            raise render_error

        provider_ref = await _dispatch(sender, recipient, subject or "", body)
        row.status = "sent"
        row.provider_ref = provider_ref
        row.sent_at = utcnow()
        if not await _isolated_flush(db, row):
            row.status = "failed"
            row.error = "Could not persist the delivery receipt"
            row.sent_at = None
    except Exception as exc:
        if row is not None:
            row.status = "failed"
            row.error = str(exc)[:2000] or exc.__class__.__name__
            row.sent_at = None
            logger.warning(
                "NOTIFICATION FAILED (%s/%s -> %s): %s", channel, template, recipient, exc
            )
            await _isolated_flush(db, row)
        else:
            logger.exception(
                "notification could not even be constructed (%s/%s -> %s)",
                channel,
                template,
                recipient,
            )
    return row


async def send_to_customer(
    db: AsyncSession,
    *,
    template: str,
    payload: dict,
    user_id: str | None = None,
    guest_email: str | None = None,
    channels: tuple[str, ...] = ("email", "sms"),
) -> list[Notification]:
    """Resolve the registered customer and enqueue on each requested channel.

    Email goes to the user's registered email (or the guest checkout email);
    SMS goes to the registered phone. A missing phone/email is logged and
    skipped gracefully. Never raises.
    """
    results: list[Notification] = []
    try:
        user: User | None = await db.get(User, user_id) if user_id else None
        email = user.email if user else guest_email
        phone = user.phone if user else None
        if user and "customer_name" not in payload:
            payload = {**payload, "customer_name": user.full_name}

        for channel in channels:
            if channel == "email":
                if not email:
                    logger.info("notification %s skipped: no email on file (user_id=%s)", template, user_id)
                    continue
                row = await enqueue(
                    db, channel="email", template=template, recipient=email,
                    payload=payload, user_id=user_id,
                )
            else:
                if not phone:
                    logger.info(
                        "notification %s skipped: no phone on file for %s channel (user_id=%s)",
                        template,
                        channel,
                        user_id,
                    )
                    continue
                row = await enqueue(
                    db, channel=channel, template=template, recipient=phone,
                    payload=payload, user_id=user_id,
                )
            if row is not None:
                results.append(row)
    except Exception:
        logger.exception("send_to_customer(%s) failed safely", template)
    return results
