"""Live notification adapters (NOT used by default).

Selected only when ``MOCK_NOTIFICATIONS=false`` AND the relevant env vars are
present (SMTP_* for email, MSG91_* for SMS). If the env vars are missing the
factory in this package logs a warning and falls back to the MOCK adapters —
these classes are never allowed to crash the business flow; any delivery error
is captured by the notification service into the Notification row.
"""

from __future__ import annotations

import asyncio
import logging
import smtplib
import uuid
from email.message import EmailMessage

import httpx

from app.core.config import settings

logger = logging.getLogger("firstaidpro")


class SMTPEmailSender:
    """Real SMTP email delivery (stdlib smtplib, off the event loop)."""

    is_mock = False

    def __init__(self, code: str = "smtp_email"):
        self.code = code

    async def send(self, recipient: str, subject: str, body: str) -> str:
        message = EmailMessage()
        message["From"] = settings.smtp_from or settings.smtp_user
        message["To"] = recipient
        message["Subject"] = subject
        message.set_content(body)

        def _deliver() -> None:
            timeout = 10
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port or 587, timeout=timeout) as client:
                if settings.smtp_port != 465:
                    client.starttls()
                if settings.smtp_user:
                    client.login(settings.smtp_user, settings.smtp_password)
                client.send_message(message)

        await asyncio.to_thread(_deliver)
        return f"smtp_{uuid.uuid4().hex[:12]}"


class Msg91SMSSender:
    """Real MSG91 SMS delivery via HTTP API (env-driven, never hardcoded)."""

    is_mock = False

    def __init__(self, code: str = "msg91_sms"):
        self.code = code

    async def send(self, recipient: str, subject: str, body: str) -> str:
        payload = {
            "sender": settings.msg91_sender_id,
            "mobiles": recipient,
            "message": body,
        }
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.post(
                settings.msg91_base_url,
                json=payload,
                headers={"authkey": settings.msg91_api_key},
            )
        if resp.status_code >= 400:
            raise RuntimeError(f"MSG91 rejected the message (HTTP {resp.status_code})")
        data = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
        return str(data.get("requestId") or f"msg91_{uuid.uuid4().hex[:12]}")
