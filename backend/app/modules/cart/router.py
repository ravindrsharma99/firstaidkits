from fastapi import APIRouter, Depends, Header, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import get_optional_user
from app.models.user import User
from app.modules.cart.service import CartService
from app.schemas.common import ApplyCouponIn, CartItemIn, CartOut, Message

router = APIRouter(prefix="/cart", tags=["cart"])


def _guest_token(x_guest_token: str | None) -> str:
    return x_guest_token or "guest-anon"


async def _cart(service: CartService, user: User | None, guest_token: str):
    return await service.get_or_create(user.id if user else None, None if user else guest_token)


def _to_out(cart, totals: dict) -> CartOut:
    return CartOut(
        id=cart.id,
        items=cart.items,
        coupon_code=cart.coupon_code,
        subtotal=totals["subtotal"],
        discount_amount=totals["discount_amount"],
        amount_to_free_shipping=totals["amount_to_free_shipping"],
        free_shipping_eligible=totals["free_shipping_eligible"],
    )


@router.get("", response_model=CartOut)
async def get_cart(
    request: Request,
    db: AsyncSession = Depends(get_db),
    x_guest_token: str | None = Header(default=None),
    user: User | None = Depends(get_optional_user),
):
    svc = CartService(db)
    cart = await _cart(svc, user, _guest_token(x_guest_token))
    totals = await svc.compute_totals(cart)
    return _to_out(cart, totals)


@router.post("/items", response_model=CartOut)
async def add_item(
    data: CartItemIn,
    db: AsyncSession = Depends(get_db),
    x_guest_token: str | None = Header(default=None),
    user: User | None = Depends(get_optional_user),
):
    svc = CartService(db)
    cart = await _cart(svc, user, _guest_token(x_guest_token))
    cart = await svc.add_item(cart, data)
    totals = await svc.compute_totals(cart)
    return _to_out(cart, totals)


@router.put("/items/{item_id}", response_model=CartOut)
async def update_item(
    item_id: str,
    data: CartItemIn,
    db: AsyncSession = Depends(get_db),
    x_guest_token: str | None = Header(default=None),
    user: User | None = Depends(get_optional_user),
):
    svc = CartService(db)
    cart = await _cart(svc, user, _guest_token(x_guest_token))
    cart = await svc.update_item(cart, item_id, data.quantity)
    totals = await svc.compute_totals(cart)
    return _to_out(cart, totals)


@router.delete("/items/{item_id}", response_model=CartOut)
async def remove_item(
    item_id: str,
    db: AsyncSession = Depends(get_db),
    x_guest_token: str | None = Header(default=None),
    user: User | None = Depends(get_optional_user),
):
    svc = CartService(db)
    cart = await _cart(svc, user, _guest_token(x_guest_token))
    cart = await svc.remove_item(cart, item_id)
    totals = await svc.compute_totals(cart)
    return _to_out(cart, totals)


@router.post("/coupon", response_model=CartOut)
async def apply_coupon(
    data: ApplyCouponIn,
    db: AsyncSession = Depends(get_db),
    x_guest_token: str | None = Header(default=None),
    user: User | None = Depends(get_optional_user),
):
    svc = CartService(db)
    cart = await _cart(svc, user, _guest_token(x_guest_token))
    cart = await svc.apply_coupon(cart, data)
    totals = await svc.compute_totals(cart)
    return _to_out(cart, totals)


@router.delete("/coupon", response_model=Message)
async def remove_coupon(
    db: AsyncSession = Depends(get_db),
    x_guest_token: str | None = Header(default=None),
    user: User | None = Depends(get_optional_user),
):
    svc = CartService(db)
    cart = await _cart(svc, user, _guest_token(x_guest_token))
    cart.coupon_code = None
    await svc.compute_totals(cart)
    return Message(detail="Coupon removed")
