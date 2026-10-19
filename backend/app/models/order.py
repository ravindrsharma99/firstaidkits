from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import TimestampMixin, utcnow


class Cart(Base, TimestampMixin):
    __tablename__ = "carts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    guest_token: Mapped[str | None] = mapped_column(String(64), index=True)
    coupon_code: Mapped[str | None] = mapped_column(String(60))
    custom_kit_id: Mapped[str | None] = mapped_column(String(36))

    items = relationship("CartItem", back_populates="cart", lazy="selectin", cascade="all, delete-orphan")


class CartItem(Base, TimestampMixin):
    __tablename__ = "cart_items"
    __table_args__ = (UniqueConstraint("cart_id", "product_id", name="uq_cart_product"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    cart_id: Mapped[str] = mapped_column(ForeignKey("carts.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    # Immutable unit price snapshot for display; authoritative total computed server-side at checkout.
    unit_price: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)

    cart = relationship("Cart", back_populates="items")
    product = relationship("Product", lazy="selectin")


class Order(Base, TimestampMixin):
    __tablename__ = "orders"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    order_number: Mapped[str] = mapped_column(String(30), unique=True, index=True, nullable=False)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    guest_email: Mapped[str | None] = mapped_column(String(255))
    status: Mapped[str] = mapped_column(String(30), default="placed", index=True)
    delivery_method: Mapped[str] = mapped_column(String(30), nullable=False)

    # Money — immutable financial snapshot
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    discount_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"))
    shipping_charge: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"))
    cod_fee: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"))
    tax_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"))
    total: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    # What the courier actually cost us vs what we charged; used for subsidy reporting.
    courier_cost: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    merchant_subsidy: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))

    # Shipping snapshot
    address_snapshot: Mapped[str | None] = mapped_column(Text)  # JSON
    courier_provider: Mapped[str | None] = mapped_column(String(50))
    awb: Mapped[str | None] = mapped_column(String(100), index=True)
    estimated_delivery: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    coupon_code: Mapped[str | None] = mapped_column(String(60))
    prescription_required: Mapped[bool] = mapped_column(Boolean, default=False)
    is_corporate: Mapped[bool] = mapped_column(Boolean, default=False)
    po_reference: Mapped[str | None] = mapped_column(String(100))

    # GST tax invoice — allocated lazily (and once) when the invoice is first
    # opened, so numbers are sequential per financial year.
    invoice_number: Mapped[str | None] = mapped_column(String(40), unique=True, index=True)
    invoiced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    items = relationship("OrderItem", back_populates="order", lazy="selectin", cascade="all, delete-orphan")
    status_history = relationship("OrderStatusHistory", back_populates="order", cascade="all, delete-orphan")


class OrderItem(Base):
    __tablename__ = "order_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[str | None] = mapped_column(String(36))
    product_name: Mapped[str] = mapped_column(String(255), nullable=False)  # snapshot
    sku: Mapped[str] = mapped_column(String(60), nullable=False)  # snapshot
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)  # snapshot, tax-inclusive
    gst_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("12.00"))
    line_total: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    requires_prescription: Mapped[bool] = mapped_column(Boolean, default=False)
    prescription_id: Mapped[str | None] = mapped_column(String(36))

    order = relationship("Order", back_populates="items")


class OrderStatusHistory(Base):
    __tablename__ = "order_status_history"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), index=True)
    from_status: Mapped[str | None] = mapped_column(String(30))
    to_status: Mapped[str] = mapped_column(String(30), nullable=False)
    note: Mapped[str | None] = mapped_column(Text)
    actor: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)

    order = relationship("Order", back_populates="status_history")
