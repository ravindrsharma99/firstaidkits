"""Notification sender interfaces.

Every delivery channel (email, SMS, WhatsApp) is expressed as a small async
protocol so the notification service depends only on the abstraction, never on
a concrete provider SDK. Both protocols share the same ``send`` signature to
keep the service generic:

    await sender.send(recipient, subject, body) -> provider_ref

(SMS has no subject; SMSSender implementations simply ignore it.)
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable


@runtime_checkable
class EmailSender(Protocol):
    """Delivers an email and returns a provider reference id."""

    code: str
    is_mock: bool

    async def send(self, recipient: str, subject: str, body: str) -> str:
        ...


@runtime_checkable
class SMSSender(Protocol):
    """Delivers an SMS (or SMS-like message) and returns a provider reference.

    ``subject`` is accepted for interface parity with EmailSender and is
    ignored by SMS gateways.
    """

    code: str
    is_mock: bool

    async def send(self, recipient: str, subject: str, body: str) -> str:
        ...
