"""Schemas for B2B / marketing endpoints (corporate bulk quotes)."""

import re
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, field_validator

# Indian mobile numbers: 10 digits beginning 6-9, optionally prefixed with +91.
_PHONE_RE = re.compile(r"^[6-9]\d{9}$")
# GSTIN: 2-digit state code + 10-char PAN + entity code + 'Z' + checksum char.
_GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class CorporateQuoteIn(BaseModel):
    """Payload accepted by POST /api/v1/corporate/quote.

    The frontend form sends ``company`` (mapped to ``company_name`` in the DB).
    ``gstin`` and ``estimated_budget`` are optional extras.
    """

    model_config = ConfigDict(str_strip_whitespace=True)

    company: str = Field(min_length=2, max_length=255)
    contact_name: str = Field(min_length=2, max_length=200)
    email: str = Field(max_length=255)
    phone: str
    quantity: int = Field(ge=1)
    requirements: str = Field(min_length=10)
    gstin: str | None = None
    estimated_budget: Decimal | None = Field(default=None, ge=0)

    @field_validator("email")
    @classmethod
    def _valid_email(cls, value: str) -> str:
        if not _EMAIL_RE.match(value):
            raise ValueError("Enter a valid email address")
        return value

    @field_validator("phone", mode="before")
    @classmethod
    def _normalise_phone(cls, value):
        if isinstance(value, str):
            return value.strip().replace(" ", "").replace("-", "")
        return value

    @field_validator("phone")
    @classmethod
    def _valid_phone(cls, value: str) -> str:
        number = value[3:] if value.startswith("+91") else value
        if not _PHONE_RE.match(number):
            raise ValueError("Enter a valid 10-digit mobile number (optional +91 prefix)")
        return value

    @field_validator("gstin", mode="before")
    @classmethod
    def _normalise_gstin(cls, value):
        if value is None:
            return None
        value = str(value).strip().upper()
        return value or None

    @field_validator("gstin")
    @classmethod
    def _valid_gstin(cls, value: str | None) -> str | None:
        if value is not None and not _GSTIN_RE.match(value):
            raise ValueError("Enter a valid 15-character GSTIN")
        return value


class CorporateQuoteOut(BaseModel):
    id: str
    status: str
    message: str
