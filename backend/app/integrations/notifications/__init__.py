"""Notification delivery adapters + sender factory.

Default behaviour (MOCK_NOTIFICATIONS unset or true): every send goes through
the clearly-labelled MOCK adapters which only log and return fake refs.

When MOCK_NOTIFICATIONS=false the factory prefers the live adapters, but if the
relevant env vars (SMTP_* / MSG91_*) are missing it logs a warning and falls
back to the mocks — real delivery is never allowed to crash a request.
"""

from __future__ import annotations

import logging

from app.core.config import settings
from app.integrations.notifications.base import EmailSender, SMSSender  # noqa: F401 (re-export)
from app.integrations.notifications.live import Msg91SMSSender, SMTPEmailSender
from app.integrations.notifications.mock import MockEmailSender, MockSMSSender

logger = logging.getLogger("firstaidpro")


def get_email_sender() -> EmailSender:
    """Return the email adapter for this process (mock by default)."""
    if settings.mock_notifications:
        return MockEmailSender()
    if not settings.smtp_host or not (settings.smtp_from or settings.smtp_user):
        logger.warning(
            "MOCK_NOTIFICATIONS=false but SMTP_HOST/SMTP_FROM env vars are missing — "
            "falling back to MOCK email sender (nothing will actually be delivered)"
        )
        return MockEmailSender()
    return SMTPEmailSender()


def get_sms_sender(channel: str = "sms") -> SMSSender:
    """Return the SMS/WhatsApp adapter for this process (mock by default)."""
    code = "mock_whatsapp" if channel == "whatsapp" else "mock_sms"
    if settings.mock_notifications:
        return MockSMSSender(code=code)
    if not settings.msg91_api_key or not settings.msg91_sender_id:
        logger.warning(
            "MOCK_NOTIFICATIONS=false but MSG91_SENDER_ID/MSG91_API_KEY env vars are missing — "
            "falling back to MOCK %s sender (nothing will actually be delivered)",
            channel,
        )
        return MockSMSSender(code=code)
    live_code = "msg91_whatsapp" if channel == "whatsapp" else "msg91_sms"
    return Msg91SMSSender(code=live_code)
