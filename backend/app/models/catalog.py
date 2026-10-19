from decimal import Decimal

from sqlalchemy import (
    JSON,
    Boolean,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import TimestampMixin


class Category(Base, TimestampMixin):
    __tablename__ = "categories"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    slug: Mapped[str] = mapped_column(String(150), unique=True, index=True, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    parent_id: Mapped[str | None] = mapped_column(ForeignKey("categories.id", ondelete="SET NULL"), index=True)
    image_url: Mapped[str | None] = mapped_column(String(500))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)

    children = relationship("Category", backref="parent", remote_side=[id], lazy="selectin")
    products = relationship("Product", back_populates="category")


class Product(Base, TimestampMixin):
    __tablename__ = "products"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    category_id: Mapped[str | None] = mapped_column(ForeignKey("categories.id", ondelete="SET NULL"), index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    slug: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    # Kit manifest: what the customer actually gets inside the box, e.g.
    # [{"qty": 20, "name": "Adhesive bandages (100 ct)"}, ...]. NULL for plain
    # single-item supplies where a manifest adds no information.
    contents: Mapped[list | None] = mapped_column(JSON, nullable=True)
    sku: Mapped[str] = mapped_column(String(60), unique=True, index=True, nullable=False)
    brand: Mapped[str | None] = mapped_column(String(120), index=True)
    # Pricing (single-currency INR). price is what customer pays; mrp is reference.
    price: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    mrp: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    gst_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("12.00"))
    # HSN code printed on the GST tax invoice (optional; required for some filings).
    hsn_code: Mapped[str | None] = mapped_column(String(8), index=True)
    weight_grams: Mapped[int] = mapped_column(Integer, default=500)
    length_cm: Mapped[int] = mapped_column(Integer, default=20)
    width_cm: Mapped[int] = mapped_column(Integer, default=15)
    height_cm: Mapped[int] = mapped_column(Integer, default=10)
    # Requirements
    requires_prescription: Mapped[bool] = mapped_column(Boolean, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_custom_kit_component: Mapped[bool] = mapped_column(Boolean, default=False)
    rating_avg: Mapped[Decimal] = mapped_column(Numeric(3, 2), default=Decimal("0.00"))
    rating_count: Mapped[int] = mapped_column(Integer, default=0)

    category = relationship("Category", back_populates="products")
    images = relationship("ProductImage", back_populates="product", lazy="selectin")
    variants = relationship("ProductVariant", back_populates="product", lazy="selectin")
    kit_contents = relationship("KitComponent", back_populates="product", lazy="selectin")


class ProductImage(Base, TimestampMixin):
    __tablename__ = "product_images"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    url: Mapped[str] = mapped_column(String(500), nullable=False)
    alt_text: Mapped[str | None] = mapped_column(String(255))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)

    product = relationship("Product", back_populates="images")


class ProductVariant(Base, TimestampMixin):
    __tablename__ = "product_variants"
    __table_args__ = (UniqueConstraint("product_id", "name", name="uq_product_variant"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)  # e.g. "Small", "Large"
    sku: Mapped[str] = mapped_column(String(60), unique=True, nullable=False)
    price: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    mrp: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)

    product = relationship("Product", back_populates="variants")


class ProductFAQ(Base):
    __tablename__ = "product_faqs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    question: Mapped[str] = mapped_column(String(500), nullable=False)
    answer: Mapped[str] = mapped_column(Text, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class KitTemplate(Base, TimestampMixin):
    """Admin-defined kit bundle (e.g. 'Office Kit — 50 Person')."""

    __tablename__ = "kit_templates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    slug: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    description: Mapped[str | None] = mapped_column(Text)
    container_type: Mapped[str] = mapped_column(String(50), default="box")  # bag|box|kit
    image_url: Mapped[str | None] = mapped_column(String(500))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)

    components = relationship("KitComponent", back_populates="kit", lazy="selectin")


class KitComponent(Base):
    __tablename__ = "kit_components"
    __table_args__ = (UniqueConstraint("kit_id", "product_id", name="uq_kit_component"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    kit_id: Mapped[str] = mapped_column(ForeignKey("kit_templates.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    is_mandatory: Mapped[bool] = mapped_column(Boolean, default=False)

    kit = relationship("KitTemplate", back_populates="components")
    product = relationship("Product", back_populates="kit_contents")
