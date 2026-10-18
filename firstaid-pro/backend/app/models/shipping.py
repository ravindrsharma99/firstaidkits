from datetime import datetime
from decimal import Decimal

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.base import TimestampMixin, utcnow


class ShippingProvider(Base, TimestampMixin):
    __tablename__ = "shipping_providers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    code: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)  # shiprocket|delhivery|borzo|inhouse
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    supports_cod: Mapped[bool] = mapped_column(Boolean, default=False)
    supports_same_day: Mapped[bool] = mapped_column(Boolean, default=False)
    supports_express: Mapped[bool] = mapped_column(Boolean, default=False)
    config: Mapped[str | None] = mapped_column(Text)  # JSON blob for provider config


class DeliveryQuote(Base, TimestampMixin):
    """Stored provider quote with expiry so checkout revalidates safely."""

    __tablename__ = "delivery_quotes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    provider_code: Mapped[str] = mapped_column(String(40), nullable=False)
    provider_quote_ref: Mapped[str | None] = mapped_column(String(120))
    destination_pincode: Mapped[str] = mapped_column(String(6), index=True)
    delivery_method: Mapped[str] = mapped_column(String(30), nullable=False)
    courier_name: Mapped[str | None] = mapped_column(String(120))
    provider_rate: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    surcharge: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"))
    customer_charge: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    merchant_subsidy: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"))
    eta_days: Mapped[int | None] = mapped_column(Integer)
    eta_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    serviceable: Mapped[bool] = mapped_column(Boolean, default=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=utcnow)
    raw_response: Mapped[str | None] = mapped_column(Text)
    is_mock: Mapped[bool] = mapped_column(Boolean, default=False)

    @property
    def is_expired(self) -> bool:
        if not self.expires_at:
            return True
        exp = self.expires_at
        if exp.tzinfo is None:
            from datetime import timezone
            exp = exp.replace(tzinfo=timezone.utc)
        return exp < utcnow()


class Shipment(Base, TimestampMixin):
    __tablename__ = "shipments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), index=True)
    provider_code: Mapped[str] = mapped_column(String(40), nullable=False)
    courier_name: Mapped[str | None] = mapped_column(String(120))
    awb: Mapped[str | None] = mapped_column(String(100), index=True)
    status: Mapped[str] = mapped_column(String(40), default="created", index=True)
    label_url: Mapped[str | None] = mapped_column(String(500))
    pickup_scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_return: Mapped[bool] = mapped_column(Boolean, default=False)
    is_mock: Mapped[bool] = mapped_column(Boolean, default=False)


class ShipmentTrackingEvent(Base):
    __tablename__ = "shipment_tracking_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    shipment_id: Mapped[str] = mapped_column(ForeignKey("shipments.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(40), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    location: Mapped[str | None] = mapped_column(String(200))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    raw_status: Mapped[str | None] = mapped_column(String(120))


class PickupLocation(Base, TimestampMixin):
    __tablename__ = "pickup_locations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    address_line: Mapped[str] = mapped_column(String(255))
    city: Mapped[str] = mapped_column(String(100))
    state: Mapped[str] = mapped_column(String(100))
    pincode: Mapped[str] = mapped_column(String(6), index=True)
    phone: Mapped[str | None] = mapped_column(String(15))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class DeliveryZone(Base):
    """PIN-code serviceability rules configured by admin."""

    __tablename__ = "delivery_zones"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    pincode_prefix: Mapped[str] = mapped_column(String(3), index=True)  # e.g. "110"
    delivery_method: Mapped[str] = mapped_column(String(30), nullable=False)
    base_charge: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    per_kg_charge: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"))
    cod_allowed: Mapped[bool] = mapped_column(Boolean, default=False)
    eta_days_min: Mapped[int] = mapped_column(Integer, default=2)
    eta_days_max: Mapped[int] = mapped_column(Integer, default=5)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
