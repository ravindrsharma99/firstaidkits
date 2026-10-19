from decimal import Decimal

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.modules.shipping.pricing import CartLine
from app.modules.shipping.service import ShippingService
from app.schemas.common import ServiceabilityIn, ServiceabilityOut, ShippingQuoteIn, ShippingQuoteOut

router = APIRouter(prefix="/shipping", tags=["shipping"])


@router.get("/policy")
async def shipping_policy(db: AsyncSession = Depends(get_db)):
    """Public free-delivery policy for the storefront copy.

    The storefront renders its 'free delivery above ₹X' messaging from this
    endpoint instead of hardcoding the amount — so an admin threshold change
    (or disabling the promotion entirely) is reflected site-wide instantly.
    The charge itself is still decided exclusively by ShippingPricingService.
    """
    from app.modules.shipping.config import load_free_shipping_config

    cfg = await load_free_shipping_config(db)
    return {
        "free_shipping_enabled": cfg.enabled,
        "free_shipping_threshold": str(cfg.threshold),
        "comparison_operator": "gt",
        "rule": "eligible_subtotal_strictly_greater_than_threshold",
    }


@router.post("/serviceability", response_model=ServiceabilityOut)
async def check_serviceability(data: ServiceabilityIn, db: AsyncSession = Depends(get_db)):
    svc = ShippingService(db)
    res = await svc.serviceability(data.pincode, data.weight_grams)
    # Free-shipping state depends on subtotal, which the caller surfaces separately.
    return ServiceabilityOut(
        pincode=res["pincode"],
        serviceable=res["serviceable"],
        delivery_options=res["options"],
        free_shipping_eligible=False,
        amount_to_free_shipping=None,
        message=None if res["serviceable"] else "We currently do not deliver to this PIN code.",
    )


@router.post("/quotes", response_model=ShippingQuoteOut)
async def get_shipping_quotes(data: ShippingQuoteIn, db: AsyncSession = Depends(get_db)):
    svc = ShippingService(db)
    lines = [
        CartLine(
            product_id=l.product_id,
            quantity=l.quantity,
            unit_price=l.unit_price,
            weight_grams=l.weight_grams,
            requires_prescription=l.requires_prescription,
        )
        for l in data.lines
    ]
    subtotal = svc.pricing.eligible_subtotal(lines)
    quote = await svc.get_quotes(lines=lines, pincode=data.pincode, delivery_method=data.delivery_method)
    if not quote:
        return ShippingQuoteOut(
            delivery_method=data.delivery_method,
            serviceable=False,
            customer_shipping_charge=Decimal("0.00"),
            courier_cost=None,
            merchant_subsidy=None,
            free_shipping_applied=False,
            free_shipping_eligible=svc.pricing.is_free_shipping_eligible(subtotal),
            amount_to_free_shipping=svc.pricing.amount_to_free_shipping(subtotal),
            courier_name=None,
            eta_days=None,
            quote_id=None,
            breakdown={},
            message="No courier currently services this PIN code.",
        )
    return ShippingQuoteOut(
        delivery_method=quote.delivery_method,
        serviceable=True,
        customer_shipping_charge=quote.customer_charge,
        courier_cost=quote.provider_rate,
        merchant_subsidy=quote.merchant_subsidy,
        free_shipping_applied=quote.customer_charge == 0 and svc.pricing.is_free_shipping_eligible(subtotal),
        free_shipping_eligible=svc.pricing.is_free_shipping_eligible(subtotal),
        amount_to_free_shipping=svc.pricing.amount_to_free_shipping(subtotal),
        courier_name=quote.courier_name,
        eta_days=quote.eta_days,
        quote_id=quote.id,
        breakdown={
            "eligible_subtotal": str(subtotal),
            "courier_cost": str(quote.provider_rate),
            "customer_charge": str(quote.customer_charge),
            "merchant_subsidy": str(quote.merchant_subsidy),
        },
    )
