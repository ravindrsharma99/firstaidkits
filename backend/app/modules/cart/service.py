from decimal import Decimal
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import BadRequest, NotFound
from app.models.catalog import Product
from app.models.order import Cart, CartItem
from app.modules.shipping.config import apply_free_shipping_config
from app.modules.shipping.pricing import ShippingPricingService
from app.schemas.common import ApplyCouponIn, CartItemIn


class CartService:
    def __init__(self, db: AsyncSession, pricing: ShippingPricingService | None = None):
        self.db = db
        self.pricing = pricing or ShippingPricingService()

    async def get_or_create(self, user_id: str | None, guest_token: str | None) -> Cart:
        if user_id:
            result = await self.db.execute(select(Cart).where(Cart.user_id == user_id).options(selectinload(Cart.items).selectinload(CartItem.product)))
        else:
            result = await self.db.execute(select(Cart).where(Cart.guest_token == guest_token).options(selectinload(Cart.items).selectinload(CartItem.product)))
        cart = result.scalar_one_or_none()
        if not cart:
            cart = Cart(id=str(uuid4()), user_id=user_id, guest_token=guest_token)
            self.db.add(cart)
            await self.db.flush()
        return cart

    async def add_item(self, cart: Cart, data: CartItemIn) -> Cart:
        product = await self.db.get(Product, data.product_id)
        if not product or not product.is_active:
            raise NotFound("Product not found or unavailable")
        result = await self.db.execute(select(CartItem).where(CartItem.cart_id == cart.id, CartItem.product_id == data.product_id))
        existing = result.scalar_one_or_none()
        if existing:
            existing.quantity = min(existing.quantity + data.quantity, 999)
        else:
            self.db.add(CartItem(id=str(uuid4()), cart_id=cart.id, product_id=data.product_id, quantity=data.quantity, unit_price=product.price))
        await self.db.flush()
        return await self._reload(cart)

    async def update_item(self, cart: Cart, item_id: str, quantity: int) -> Cart:
        result = await self.db.execute(select(CartItem).where(CartItem.id == item_id, CartItem.cart_id == cart.id))
        item = result.scalar_one_or_none()
        if not item:
            raise NotFound("Cart item not found")
        if quantity <= 0:
            await self.db.delete(item)
        else:
            item.quantity = quantity
        await self.db.flush()
        return await self._reload(cart)

    async def remove_item(self, cart: Cart, item_id: str) -> Cart:
        return await self.update_item(cart, item_id, 0)

    async def apply_coupon(self, cart: Cart, data: ApplyCouponIn) -> Cart:
        from app.models.marketing import Coupon
        from datetime import datetime, timezone

        result = await self.db.execute(select(Coupon).where(Coupon.code == data.code.upper(), Coupon.is_active.is_(True)))
        coupon = result.scalar_one_or_none()
        now = datetime.now(timezone.utc)
        if not coupon:
            raise BadRequest("Invalid coupon code")
        if coupon.valid_from and coupon.valid_from > now:
            raise BadRequest("This coupon is not yet active")
        if coupon.valid_until and coupon.valid_until < now:
            raise BadRequest("This coupon has expired")
        if coupon.usage_limit is not None and coupon.used_count >= coupon.usage_limit:
            raise BadRequest("This coupon has reached its usage limit")
        cart.coupon_code = coupon.code
        await self.db.flush()
        return await self._reload(cart)

    async def clear(self, cart: Cart) -> None:
        for item in list(cart.items):
            await self.db.delete(item)
        cart.coupon_code = None
        await self.db.flush()

    async def _reload(self, cart: Cart) -> Cart:
        result = await self.db.execute(select(Cart).where(Cart.id == cart.id).options(selectinload(Cart.items).selectinload(CartItem.product)))
        return result.scalar_one()

    async def compute_totals(self, cart: Cart, pricing: ShippingPricingService | None = None) -> dict:
        """Compute the eligible subtotal (after product-level prices) plus coupon
        discount and free-shipping state. Final shipping cost is only authoritative
        once a destination PIN code is known (see ShippingPricingService.price)."""
        pricing = pricing or self.pricing
        # The free-delivery promotion (enabled flag + threshold) is admin-configurable
        # at runtime — load it from AdminSetting before computing eligibility.
        await apply_free_shipping_config(self.db, pricing)
        eligible = Decimal("0.00")
        for item in cart.items:
            if item.product:
                eligible += item.unit_price * item.quantity
        eligible = pricing.eligible_subtotal(
            [
                type(
                    "L",
                    (),
                    {
                        "eligible_subtotal": it.unit_price * it.quantity,
                        "quantity": it.quantity,
                        "total_weight_grams": (it.product.weight_grams if it.product else 500) * it.quantity,
                    },
                )()
                for it in cart.items
                if it.product
            ]
        )
        from app.modules.coupons.service import CouponService

        discount = await CouponService.resolve_discount(self.db, cart.coupon_code, eligible)
        net = eligible - discount
        return {
            "subtotal": eligible,
            "discount_amount": discount,
            "net_subtotal": net,
            "amount_to_free_shipping": pricing.amount_to_free_shipping(net),
            "free_shipping_eligible": pricing.is_free_shipping_eligible(net),
        }
