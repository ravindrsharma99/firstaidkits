from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy import select

from app.core.database import get_db
from app.core.deps import get_optional_user
from app.core.exceptions import BadRequest
from app.models.order import Cart, CartItem, Order
from app.models.user import User
from app.modules.cart.service import CartService
from app.modules.checkout.service import CheckoutService
from app.schemas.common import CheckoutIn, OrderOut

router = APIRouter(prefix="/checkout", tags=["checkout"])


async def _load_cart(db: AsyncSession, user: User | None, x_guest_token: str | None) -> Cart:
    if user:
        stmt = select(Cart).where(Cart.user_id == user.id)
    else:
        stmt = select(Cart).where(Cart.guest_token == (x_guest_token or "guest-anon"))
    cart = (await db.execute(stmt.options(selectinload(Cart.items).selectinload(CartItem.product)))).scalar_one_or_none()
    if not cart or not cart.items:
        raise BadRequest("Your cart is empty")
    return cart


@router.post("/order", response_model=OrderOut, status_code=201)
async def create_order(
    data: CheckoutIn,
    db: AsyncSession = Depends(get_db),
    x_guest_token: str | None = Header(default=None),
    user: User | None = Depends(get_optional_user),
):
    if not user and not data.guest_email:
        raise BadRequest("Guest checkout requires an email address")
    cart = await _load_cart(db, user, x_guest_token)
    if data.coupon_code and data.coupon_code != cart.coupon_code:
        cart.coupon_code = data.coupon_code
    service = CheckoutService(db)
    order = await service.create_order(
        user_id=user.id if user else None,
        guest_email=data.guest_email if not user else None,
        cart_items=cart.items,
        coupon_code=cart.coupon_code,
        address_id=data.address_id,
        address_in=data.address,
        delivery_method=data.delivery_method,
        payment_method=data.payment_method,
        quote_id=data.quote_id,
        po_reference=data.po_reference,
    )
    await CartService(db).clear(cart)
    # Re-fetch so relationship snapshots (items) are eagerly loaded for serialization.
    from sqlalchemy import select as _select
    from sqlalchemy.orm import selectinload as _sel

    order = (
        await db.execute(_select(Order).where(Order.id == order.id).options(_sel(Order.items)))
    ).scalar_one()
    return order
