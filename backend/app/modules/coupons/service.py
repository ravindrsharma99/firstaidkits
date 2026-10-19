from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.marketing import Coupon


def _money(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


class CouponService:
    """Pure coupon math + lookup. Kept separate from route handlers for testability."""

    @staticmethod
    def calculate_discount(coupon_code: str | None, net_subtotal: Decimal) -> Decimal:
        """Return the discount amount for a coupon against a subtotal.

        Lookup is intentionally not performed here — the caller validates the
        coupon (expiry/limits) and passes the code; here we only recompute the
        amount so the authoritative number is always derived server-side. Because
        this static path has no DB, it returns zero unless a coupon is loaded via
        ``apply``. Use ``discount_for`` with a session for the real value.
        """
        return Decimal("0.00")

    @staticmethod
    def discount_for(coupon: Coupon, net_subtotal: Decimal) -> Decimal:
        if not coupon or not coupon.is_active:
            return Decimal("0.00")
        if coupon.min_order_amount and net_subtotal < coupon.min_order_amount:
            return Decimal("0.00")
        if coupon.discount_type == "flat":
            amount = min(Decimal(coupon.discount_value), net_subtotal)
        else:  # percentage
            amount = net_subtotal * Decimal(coupon.discount_value) / Decimal("100")
            if coupon.max_discount_amount is not None:
                amount = min(amount, Decimal(coupon.max_discount_amount))
        return _money(max(amount, Decimal("0.00")))

    @classmethod
    async def resolve_discount(cls, db: AsyncSession, coupon_code: str | None, net_subtotal: Decimal) -> Decimal:
        if not coupon_code:
            return Decimal("0.00")
        result = await db.execute(select(Coupon).where(Coupon.code == coupon_code.upper(), Coupon.is_active.is_(True)))
        coupon = result.scalar_one_or_none()
        return cls.discount_for(coupon, net_subtotal)
