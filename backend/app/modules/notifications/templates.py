"""Customer-facing notification templates (pure stdlib rendering).

Every transactional event provides an *email* variant (subject + body) and an
*SMS* variant (single body, always clamped to <= 300 characters). Bodies are
short, customer-friendly English written for Indian shoppers; money is always
rendered with the Indian ₹ grouping convention (e.g. ₹1,23,456.50).

Rendering must never raise: unknown templates fall back to a generic message
and a bad payload value degrades to its raw string form.
"""

from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP

MAX_SMS_LENGTH = 300

BRAND = "FirstAid Pro"

_PAYMENT_LABELS = {
    "upi": "UPI",
    "cod": "Cash on Delivery",
    "card": "Card",
    "netbanking": "Net Banking",
    "wallet": "Wallet",
    "online": "Online payment",
}


def inr(value) -> str:
    """Format a number as Indian rupees with lakh/crore grouping: ₹1,23,456.50."""
    try:
        amount = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except Exception:
        return f"₹{value}"
    negative = amount < 0
    amount = abs(amount)
    whole = str(int(amount))
    if len(whole) > 3:
        last3 = whole[-3:]
        rest = whole[:-3]
        parts: list[str] = []
        while len(rest) > 2:
            parts.insert(0, rest[-2:])
            rest = rest[:-2]
        if rest:
            parts.insert(0, rest)
        whole = ",".join(parts) + "," + last3
    fraction = f"{amount - Decimal(int(amount)):.2f}"[1:]  # ".50"
    return ("-" if negative else "") + "₹" + whole + fraction


def payment_label(method) -> str:
    if not method:
        return "Online payment"
    raw = str(method)
    return _PAYMENT_LABELS.get(raw.lower(), raw.upper())


def _eta(value) -> str | None:
    if not value:
        return None
    text = str(value)
    return text[:10] if len(text) >= 10 else text  # ISO date part


def _greeting(name) -> str:
    first = str(name or "").strip().split(" ")[0] if name else ""
    return f"Hi {first}," if first else "Hi,"


def _clamp(body: str) -> str:
    """SMS bodies must never exceed 300 characters."""
    if len(body) <= MAX_SMS_LENGTH:
        return body
    return body[: MAX_SMS_LENGTH - 1].rstrip() + "…"


# --------------------------------------------------------------- renderers

def _order_confirmed_email(p: dict) -> tuple[str, str]:
    subject = f"Order {p.get('order_number', '')} confirmed"
    body = (
        f"{_greeting(p.get('customer_name'))}\n\n"
        f"Thank you for shopping with {BRAND}! Your order {p.get('order_number', '')} has been confirmed.\n\n"
        f"Items: {p.get('items_count', '')}\n"
        f"Total: {inr(p.get('total'))}\n"
        f"Payment method: {payment_label(p.get('payment_method'))}\n\n"
        f"We'll email you again as soon as your order ships.\n\n"
        f"— Team {BRAND}"
    )
    return subject, body


def _order_confirmed_sms(p: dict) -> str:
    return _clamp(
        f"{BRAND}: Order {p.get('order_number', '')} confirmed "
        f"({p.get('items_count', '')} items, {inr(p.get('total'))}, "
        f"{payment_label(p.get('payment_method'))}). We'll update you when it ships."
    )


def _payment_captured_email(p: dict) -> tuple[str, str]:
    subject = f"Payment received for order {p.get('order_number', '')}"
    body = (
        f"{_greeting(p.get('customer_name'))}\n\n"
        f"We've received your payment of {inr(p.get('amount'))} for order "
        f"{p.get('order_number', '')} via {payment_label(p.get('method'))}.\n\n"
        f"Your order is now being prepared.\n\n"
        f"— Team {BRAND}"
    )
    return subject, body


def _payment_captured_sms(p: dict) -> str:
    return _clamp(
        f"{BRAND}: {inr(p.get('amount'))} received for order "
        f"{p.get('order_number', '')} via {payment_label(p.get('method'))}. Thank you!"
    )


def _order_shipped_email(p: dict) -> tuple[str, str]:
    subject = f"Order {p.get('order_number', '')} has shipped"
    lines = [
        f"{_greeting(p.get('customer_name'))}",
        "",
        f"Good news — your order {p.get('order_number', '')} is on its way!",
        "",
    ]
    if p.get("courier"):
        lines.append(f"Courier: {p['courier']}")
    if p.get("awb"):
        lines.append(f"Tracking number (AWB): {p['awb']}")
    if _eta(p.get("eta")):
        lines.append(f"Expected delivery: {_eta(p.get('eta'))}")
    lines += ["", f"— Team {BRAND}"]
    return subject, "\n".join(lines)


def _order_shipped_sms(p: dict) -> str:
    msg = f"{BRAND}: Order {p.get('order_number', '')} shipped"
    if p.get("courier"):
        msg += f" via {p['courier']}"
    if p.get("awb"):
        msg += f". AWB: {p['awb']}"
    if _eta(p.get("eta")):
        msg += f". ETA: {_eta(p.get('eta'))}"
    return _clamp(msg)


def _order_delivered_email(p: dict) -> tuple[str, str]:
    subject = f"Order {p.get('order_number', '')} delivered"
    body = (
        f"{_greeting(p.get('customer_name'))}\n\n"
        f"Your order {p.get('order_number', '')} has been delivered. "
        f"We hope it helps you be prepared for life's little emergencies.\n\n"
        f"If anything isn't right, just reply to this email — we're happy to help.\n\n"
        f"— Team {BRAND}"
    )
    return subject, body


def _order_delivered_sms(p: dict) -> str:
    return _clamp(f"{BRAND}: Order {p.get('order_number', '')} has been delivered. Stay prepared!")


def _order_cancelled_email(p: dict) -> tuple[str, str]:
    subject = f"Order {p.get('order_number', '')} cancelled"
    body = (
        f"{_greeting(p.get('customer_name'))}\n\n"
        f"Your order {p.get('order_number', '')} has been cancelled. "
        f"If you've already paid, any refund will be initiated to your original payment method.\n\n"
        f"— Team {BRAND}"
    )
    return subject, body


def _order_cancelled_sms(p: dict) -> str:
    return _clamp(f"{BRAND}: Order {p.get('order_number', '')} has been cancelled.")


def _prescription_approved_email(p: dict) -> tuple[str, str]:
    subject = "Your prescription has been approved"
    lines = [
        f"{_greeting(p.get('customer_name'))}",
        "",
        "Great news — your prescription has been reviewed and approved.",
    ]
    if p.get("order_number"):
        lines.append(f"Order: {p['order_number']}")
    if p.get("notes"):
        lines.append(f"Reviewer notes: {p['notes']}")
    lines += ["", "Your order can now proceed to packing and dispatch.", "", f"— Team {BRAND}"]
    return subject, "\n".join(lines)


def _prescription_approved_sms(p: dict) -> str:
    msg = f"{BRAND}: Your prescription was approved"
    if p.get("order_number"):
        msg += f" (order {p['order_number']})"
    return _clamp(msg + ". Your order will now move forward.")


def _prescription_rejected_email(p: dict) -> tuple[str, str]:
    subject = "Your prescription could not be approved"
    lines = [
        f"{_greeting(p.get('customer_name'))}",
        "",
        "Unfortunately we couldn't approve the prescription you uploaded.",
    ]
    if p.get("order_number"):
        lines.append(f"Order: {p['order_number']}")
    if p.get("notes"):
        lines.append(f"Reviewer notes: {p['notes']}")
    lines += [
        "",
        "Please upload a clearer image of a valid prescription from a registered "
        "medical practitioner and we'll review it again.",
        "",
        f"— Team {BRAND}",
    ]
    return subject, "\n".join(lines)


def _prescription_rejected_sms(p: dict) -> str:
    msg = f"{BRAND}: Your prescription wasn't approved"
    if p.get("notes"):
        msg += f". Reason: {p['notes']}"
    return _clamp(msg + ". Please re-upload a valid prescription.")


def _refund_processed_email(p: dict) -> tuple[str, str]:
    subject = f"Refund processed for order {p.get('order_number', '')}"
    body = (
        f"{_greeting(p.get('customer_name'))}\n\n"
        f"Your refund of {inr(p.get('amount'))} for order {p.get('order_number', '')} "
        f"has been processed to your {payment_label(p.get('method'))} method. "
        f"It typically reflects in your account within 5-7 working days.\n\n"
        f"— Team {BRAND}"
    )
    return subject, body


def _refund_processed_sms(p: dict) -> str:
    return _clamp(
        f"{BRAND}: Refund of {inr(p.get('amount'))} processed for order "
        f"{p.get('order_number', '')} to {payment_label(p.get('method'))} (5-7 days)."
    )


EMAIL_TEMPLATES = {
    "order_confirmed": _order_confirmed_email,
    "payment_captured": _payment_captured_email,
    "order_shipped": _order_shipped_email,
    "order_delivered": _order_delivered_email,
    "order_cancelled": _order_cancelled_email,
    "prescription_approved": _prescription_approved_email,
    "prescription_rejected": _prescription_rejected_email,
    "refund_processed": _refund_processed_email,
}

SMS_TEMPLATES = {
    "order_confirmed": _order_confirmed_sms,
    "payment_captured": _payment_captured_sms,
    "order_shipped": _order_shipped_sms,
    "order_delivered": _order_delivered_sms,
    "order_cancelled": _order_cancelled_sms,
    "prescription_approved": _prescription_approved_sms,
    "prescription_rejected": _prescription_rejected_sms,
    "refund_processed": _refund_processed_sms,
}


def render_email(template: str, payload: dict) -> tuple[str, str]:
    """Return (subject, body) for the email channel. Never raises."""
    payload = payload or {}
    renderer = EMAIL_TEMPLATES.get(template)
    if renderer is None:
        return f"{BRAND} update", f"We have an update for you: {template}."
    try:
        return renderer(payload)
    except Exception:  # pragma: no cover - defensive: rendering must never break a request
        return f"{BRAND} update", f"We have an update for you: {template}."


def render_sms(template: str, payload: dict) -> str:
    """Return the <=300-char SMS body. Never raises."""
    payload = payload or {}
    renderer = SMS_TEMPLATES.get(template)
    if renderer is None:
        return _clamp(f"{BRAND}: We have an update for you: {template}.")
    try:
        return _clamp(renderer(payload))
    except Exception:  # pragma: no cover - defensive
        return _clamp(f"{BRAND}: We have an update for you: {template}.")
