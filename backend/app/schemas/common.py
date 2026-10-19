from datetime import datetime
from decimal import Decimal
from typing import Any, Generic, TypeVar

from pydantic import BaseModel, ConfigDict, Field

T = TypeVar("T")


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int
    pages: int


class Message(BaseModel):
    detail: str


# ---------------------------------------------------------------- auth
class RegisterIn(BaseModel):
    email: str = Field(max_length=255)
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=1, max_length=255)
    phone: str | None = Field(default=None, max_length=15)
    marketing_consent: bool = False


class LoginIn(BaseModel):
    email: str
    password: str


class TokenOut(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    role: str
    user_id: str


class UserOut(ORMModel):
    id: str
    email: str
    full_name: str
    phone: str | None
    role: str
    is_active: bool
    created_at: datetime


class AddressIn(BaseModel):
    full_name: str
    phone: str
    line1: str
    line2: str | None = None
    landmark: str | None = None
    city: str
    state: str
    pincode: str = Field(min_length=6, max_length=6)
    is_default: bool = False


class AddressOut(ORMModel):
    id: str
    full_name: str
    phone: str
    line1: str
    line2: str | None
    landmark: str | None
    city: str
    state: str
    pincode: str
    is_default: bool


# ---------------------------------------------------------------- catalog
class CategoryOut(ORMModel):
    id: str
    name: str
    slug: str
    description: str | None
    image_url: str | None
    parent_id: str | None


class ProductImageOut(ORMModel):
    url: str
    alt_text: str | None


class ProductContentItem(ORMModel):
    """One line of a kit's manifest (what's inside the box)."""

    qty: int
    name: str


class ProductOut(ORMModel):
    id: str
    name: str
    slug: str
    sku: str
    brand: str | None
    price: Decimal
    mrp: Decimal
    gst_rate: Decimal
    requires_prescription: bool
    is_custom_kit_component: bool
    rating_avg: Decimal
    rating_count: int
    category_id: str | None
    images: list[ProductImageOut] = []


class ProductDetailOut(ProductOut):
    description: str | None
    contents: list[ProductContentItem] | None = None
    weight_grams: int
    length_cm: int
    width_cm: int
    height_cm: int


# ---------------------------------------------------------------- cart / checkout
class CartItemIn(BaseModel):
    product_id: str
    quantity: int = Field(ge=1, le=999)


class CartItemOut(ORMModel):
    id: str
    product_id: str
    quantity: int
    unit_price: Decimal
    product: ProductOut | None = None


class CartOut(BaseModel):
    id: str
    items: list[CartItemOut]
    coupon_code: str | None
    subtotal: Decimal
    discount_amount: Decimal
    estimated_shipping: Decimal | None = None
    amount_to_free_shipping: Decimal | None = None
    free_shipping_eligible: bool


class ApplyCouponIn(BaseModel):
    code: str


class ServiceabilityIn(BaseModel):
    pincode: str = Field(min_length=6, max_length=6)
    weight_grams: int = 500


class ServiceabilityOut(BaseModel):
    pincode: str
    serviceable: bool
    delivery_options: list[dict]
    free_shipping_eligible: bool
    amount_to_free_shipping: Decimal | None
    message: str | None = None


class QuoteLine(BaseModel):
    product_id: str
    quantity: int
    unit_price: Decimal
    weight_grams: int = 500
    requires_prescription: bool = False


class ShippingQuoteIn(BaseModel):
    pincode: str = Field(min_length=6, max_length=6)
    delivery_method: str = "standard"
    lines: list[QuoteLine]


class ShippingQuoteOut(BaseModel):
    delivery_method: str
    serviceable: bool
    customer_shipping_charge: Decimal
    courier_cost: Decimal | None
    merchant_subsidy: Decimal | None
    free_shipping_applied: bool
    free_shipping_eligible: bool
    amount_to_free_shipping: Decimal | None
    courier_name: str | None
    eta_days: int | None
    quote_id: str | None
    breakdown: dict
    message: str | None = None


class CheckoutIn(BaseModel):
    address_id: str | None = None
    address: AddressIn | None = None
    delivery_method: str = "standard"
    payment_method: str = "upi"
    coupon_code: str | None = None
    quote_id: str | None = None
    guest_email: str | None = None
    po_reference: str | None = None


class OrderItemOut(ORMModel):
    id: str
    product_name: str
    sku: str
    quantity: int
    unit_price: Decimal
    line_total: Decimal
    requires_prescription: bool


class OrderOut(ORMModel):
    id: str
    order_number: str
    status: str
    delivery_method: str
    subtotal: Decimal
    discount_amount: Decimal
    shipping_charge: Decimal
    cod_fee: Decimal
    tax_amount: Decimal
    total: Decimal
    courier_provider: str | None
    awb: str | None
    estimated_delivery: datetime | None
    delivered_at: datetime | None
    created_at: datetime
    items: list[OrderItemOut] = []


class OrderStatusOut(BaseModel):
    order_number: str
    status: str
    history: list[dict]
    courier_name: str | None
    awb: str | None
    tracking: list[dict]
    estimated_delivery: datetime | None
