"""Checkout orchestration.

Responsibilities:
  * validate inventory and create short-lived reservations (prevents overselling)
  * gate the order when it contains prescription-only items
  * compute the authoritative money breakdown server-side (never trust the client)
  * create the order + immutable order-item snapshots
  * handle COD eligibility

The final payable amount is always derived here from current product prices,
discounts, taxes, and the ShippingPricingService shipping charge.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.exceptions import BadRequest, NotFound
from app.models.catalog import Product
from app.models.enums import OrderStatus, StockMovementType
from app.models.inventory import Inventory, InventoryReservation, StockMovement
from app.models.order import Order, OrderItem, OrderStatusHistory
from app.models.prescription import Prescription
from app.modules.coupons.service import CouponService
from app.modules.shipping.pricing import CartLine, ShippingPricingService
from app.modules.shipping.service import ShippingService


def _money(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _order_number() -> str:
    # Human-friendly, collision-resistant-ish order number.
    return "FA" + datetime.now(timezone.utc).strftime("%y%m%d") + uuid4().hex[:6].upper()


class CheckoutService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.pricing = ShippingPricingService()

    async def _resolve_address(self, address_id: str | None, address_in) -> dict:
        if address_id:
            from app.models.user import Address

            addr = await self.db.get(Address, address_id)
            if not addr:
                raise NotFound("Address not found")
            return {
                "full_name": addr.full_name,
                "phone": addr.phone,
                "line1": addr.line1,
                "line2": addr.line2,
                "city": addr.city,
                "state": addr.state,
                "pincode": addr.pincode,
            }
        if address_in:
            return address_in.model_dump()
        raise BadRequest("A shipping address is required")

    async def _available_inventory(self, product_id: str) -> Inventory | None:
        result = await self.db.execute(
            select(Inventory)
            .where(Inventory.product_id == product_id)
            .order_by(Inventory.quantity_on_hand - Inventory.quantity_reserved)
        )
        invs = result.scalars().all()
        for inv in invs:
            if inv.quantity_available > 0:
                return inv
        return None

    async def create_order(
        self,
        *,
        user_id: str | None,
        guest_email: str | None,
        cart_items: list,
        coupon_code: str | None,
        address_id: str | None,
        address_in,
        delivery_method: str,
        payment_method: str,
        quote_id: str | None,
        po_reference: str | None = None,
    ) -> Order:
        """Create a pending order with inventory reserved.

        ``cart_items`` is a list of ORM CartItem (with .product loaded).
        """
        # Admin feature switches (maintenance, guest checkout, COD) are enforced
        # here so the storefront cannot bypass them client-side.
        from app.modules.settings.service import get_flags

        flags = await get_flags(self.db)
        if flags.get("maintenance_mode"):
            raise BadRequest("The store is briefly in maintenance mode. Please try again shortly.")
        if user_id is None and not flags.get("guest_checkout", True):
            raise BadRequest("Please sign in to complete your order.")
        if payment_method == "cod" and not flags.get("cod_enabled", True):
            raise BadRequest("Cash on Delivery is currently unavailable. Please choose an online payment method.")

        address = await self._resolve_address(address_id, address_in)

        # --- Build priced lines + validate stock + prescription flag -------
        lines: list[CartLine] = []
        order_items_spec: list[dict] = []
        prescription_required = False
        reservations: list[InventoryReservation] = []
        subtotal = Decimal("0.00")

        for item in cart_items:
            product: Product | None = item.product
            if not product or not product.is_active:
                raise BadRequest(f"A product in your cart is no longer available")
            qty = item.quantity
            inv = await self._available_inventory(product.id)
            if not inv or inv.quantity_available < qty:
                raise BadRequest(f"Insufficient stock for {product.name}")
            inv.quantity_reserved += qty
            reservations.append(
                InventoryReservation(
                    id=str(uuid4()),
                    product_id=product.id,
                    warehouse_id=inv.warehouse_id,
                    quantity=qty,
                    expires_at=datetime.now(timezone.utc) + timedelta(minutes=settings.inventory_reservation_ttl_minutes),
                )
            )
            unit = _money(product.price)
            line_total = _money(unit * qty)
            subtotal += line_total
            if product.requires_prescription:
                prescription_required = True
            lines.append(CartLine(product_id=product.id, quantity=qty, unit_price=unit, weight_grams=product.weight_grams, requires_prescription=product.requires_prescription))
            order_items_spec.append(
                {
                    "product_id": product.id,
                    "product_name": product.name,
                    "sku": product.sku,
                    "quantity": qty,
                    "unit_price": unit,
                    "gst_rate": product.gst_rate,
                    "line_total": line_total,
                    "requires_prescription": product.requires_prescription,
                }
            )

        # --- Discount (product-level via coupon, applied to subtotal) ------
        discount = await CouponService.resolve_discount(self.db, coupon_code, subtotal)
        net_subtotal = subtotal - discount

        # --- Shipping ------------------------------------------------------
        shipping = await ShippingService(self.db, self.pricing).get_quotes(
            lines=lines,
            pincode=address["pincode"],
            delivery_method=delivery_method,
            coupon_code=coupon_code,
        )
        if delivery_method != "store_pickup" and (shipping is None):
            for r in reservations:
                r.released_at = datetime.now(timezone.utc)
            raise BadRequest("No courier currently services this PIN code. Please choose a different delivery option.")
        shipping_charge = shipping.customer_charge if shipping else Decimal("0.00")
        courier_cost = shipping.provider_rate if shipping else None
        merchant_subsidy = shipping.merchant_subsidy if shipping else None

        # --- COD fee (courier cash-handling only; store pickup has no courier) --
        cod_fee = Decimal("0.00")
        if payment_method == "cod" and delivery_method != "store_pickup":
            cod_fee = Decimal("30.00")

        # --- Tax: prices are stored tax-inclusive; derive the GST component --
        tax_amount = Decimal("0.00")
        for spec in order_items_spec:
            rate = spec["gst_rate"] or Decimal("0")
            tax_amount += spec["line_total"] - (spec["line_total"] / (Decimal("1") + rate / Decimal("100")))
        tax_amount = _money(tax_amount)

        total = _money(net_subtotal + shipping_charge + cod_fee)

        order = Order(
            id=str(uuid4()),
            order_number=_order_number(),
            user_id=user_id,
            guest_email=guest_email,
            status=OrderStatus.PLACED.value,
            delivery_method=delivery_method,
            subtotal=subtotal,
            discount_amount=discount,
            shipping_charge=shipping_charge,
            cod_fee=cod_fee,
            tax_amount=tax_amount,
            total=total,
            courier_cost=courier_cost,
            merchant_subsidy=merchant_subsidy,
            address_snapshot=__import__("json").dumps(address),
            courier_provider=shipping.provider_code if shipping else None,
            estimated_delivery=None,
            coupon_code=coupon_code,
            prescription_required=prescription_required,
            is_corporate=bool(po_reference),
            po_reference=po_reference,
        )
        self.db.add(order)

        for spec in order_items_spec:
            self.db.add(OrderItem(id=str(uuid4()), order_id=order.id, **spec))

        for r in reservations:
            r.order_id = order.id
            self.db.add(r)

        self.db.add(
            OrderStatusHistory(
                id=str(uuid4()),
                order_id=order.id,
                to_status=OrderStatus.PLACED.value,
                note="Order placed",
                actor="system",
            )
        )

        await self.db.flush()

        # If prescription review is required, hold the order there.
        if prescription_required:
            order.status = OrderStatus.PRESCRIPTION_PENDING.value
            self.db.add(
                OrderStatusHistory(
                    id=str(uuid4()),
                    order_id=order.id,
                    from_status=OrderStatus.PLACED.value,
                    to_status=OrderStatus.PRESCRIPTION_PENDING.value,
                    note="Awaiting prescription review",
                    actor="system",
                )
            )
            await self.db.flush()

        # Transactional notification (mock adapters by default). Two layers of
        # protection ensure a notification problem can never fail the order:
        # the trigger itself is try/except-wrapped and so is this call.
        try:
            from app.modules.notifications.triggers import notify_order_confirmed

            await notify_order_confirmed(
                self.db,
                order,
                payment_method=payment_method,
                items_count=sum(i.quantity for i in cart_items),
            )
        except Exception:
            logging.getLogger("firstaidpro").exception("order_confirmed notification failed safely")

        return order

    async def confirm_payment(self, order_id: str) -> Order:
        # Eagerly load status_history: _advance() appends to it, and a lazy load
        # in async SQLAlchemy would raise MissingGreenlet.
        order = (
            await self.db.execute(select(Order).options(selectinload(Order.status_history)).where(Order.id == order_id))
        ).scalars().first()
        if not order:
            raise NotFound("Order not found")
        # Consume reservations + decrement stock.
        result = await self.db.execute(select(InventoryReservation).where(InventoryReservation.order_id == order_id, InventoryReservation.consumed_at.is_(None), InventoryReservation.released_at.is_(None)))
        for r in result.scalars():
            inv = (await self.db.execute(select(Inventory).where(Inventory.product_id == r.product_id, Inventory.warehouse_id == r.warehouse_id))).scalars().first()
            if inv:
                inv.quantity_on_hand -= r.quantity
                inv.quantity_reserved = max(inv.quantity_reserved - r.quantity, 0)
                self.db.add(StockMovement.record(r.product_id, r.warehouse_id, StockMovementType.SALE, -r.quantity, reference=order.order_number))
            r.consumed_at = datetime.now(timezone.utc)

        if order.prescription_required:
            self._advance(order, OrderStatus.PRESCRIPTION_PENDING, OrderStatus.CONFIRMED, "Payment confirmed; awaiting prescription clearance")
        else:
            self._advance(order, OrderStatus.PLACED, OrderStatus.PAYMENT_CONFIRMED, "Payment confirmed")
        await self.db.flush()
        return order

    @staticmethod
    def _advance(order: Order, from_status: OrderStatus, to_status: OrderStatus, note: str, actor: str = "system") -> None:
        prev = order.status
        order.status = to_status.value
        order.status_history.append(
            OrderStatusHistory(id=str(uuid4()), order_id=order.id, from_status=prev, to_status=to_status.value, note=note, actor=actor)
        )
