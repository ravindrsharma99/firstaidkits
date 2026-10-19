"""MOCK notification senders — clearly labelled, log-only, never deliver.

These are the DEFAULT senders (``MOCK_NOTIFICATIONS=true`` / unset). They make
the whole transactional notification flow observable in local development and
tests without any real email/SMS ever leaving the machine. Every mock send
logs a prominent "MOCK EMAIL" / "MOCK SMS" line and returns a fake provider
reference beginning with ``mock_`` so it can never be mistaken for a real
delivery id.
"""

from __future__ import annotations

import logging
from uuid import uuid4

logger = logging.getLogger("firstaidpro")


class MockEmailSender:
    """MOCK email adapter — logs the message, delivers nothing."""

    code = "mock_email"
    is_mock = True

    async def send(self, recipient: str, subject: str, body: str) -> str:
        logger.info(
            "MOCK EMAIL (not delivered) -> to=%s subject=%r body_len=%d",
            recipient,
            subject,
            len(body or ""),
        )
        return f"mock_email_{uuid4().hex[:12]}"


class MockSMSSender:
    """MOCK SMS adapter — logs the message, delivers nothing."""

    is_mock = True

    def __init__(self, code: str = "mock_sms"):
        self.code = code

    async def send(self, recipient: str, subject: str, body: str) -> str:
        logger.info("MOCK %s (not delivered) -> to=%s text=%r", self.code.upper(), recipient, body)
        return f"{self.code}_{uuid4().hex[:12]}"
