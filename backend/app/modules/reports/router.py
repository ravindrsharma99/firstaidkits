"""Admin reporting: sales performance and GST summary.

Computed from the immutable order/payment/refund snapshots. Revenue counts
orders that have progressed past payment (excluding cancelled/returned/failed).
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import require_admin
from app.models.enums import OrderStatus, PaymentStatus
from app.models.order import Order
from app.models.payment import Payment, Refund
from app.models.user import User
from app.modules.orders.invoicing import compute_tax_lines
from app.modules.settings.service import invoice_settings

router = APIRouter(prefix="/admin/reports", tags=["admin-reports"])

REVENUE_STATUSES = [
    OrderStatus.PAYMENT_CONFIRMED.value,
    OrderStatus.CONFIRMED.value,
    OrderStatus.PROCESSING.value,
    OrderStatus.PACKED.value,
    OrderStatus.READY_FOR_PICKUP.value,
    OrderStatus.SHIPPED.value,
    OrderStatus.IN_TRANSIT.value,
    OrderStatus.OUT_FOR_DELIVERY.value,
    OrderStatus.DELIVERED.value,
]

REFUND_STATUSES = ("pending", "processed", "succeeded")


def _q(value) -> Decimal:
    return Decimal(str(value or 0)).quantize(Decimal("0.01"))


def _month_bounds(month: str | None) -> tuple[datetime, datetime, str]:
    now = datetime.now(timezone.utc)
    if month:
        if not re.fullmatch(r"\d{4}-\d{2}", month):
            raise HTTPException(status_code=422, detail="month must be YYYY-MM")
        year, month_number = (int(part) for part in month.split("-"))
        if not 1 <= month_number <= 12:
            raise HTTPException(status_code=422, detail="month must be YYYY-MM")
    else:
        year, month_number = now.year, now.month
    start = datetime(year, month_number, 1, tzinfo=timezone.utc)
    end = datetime(year + (month_number == 12), (month_number % 12) + 1, 1, tzinfo=timezone.utc)
    return start, end, f"{year:04d}-{month_number:02d}"


@router.get("/sales")
async def sales_report(
    days: int = Query(30, ge=1, le=365),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    now = datetime.now(timezone.utc)
    start = (now - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0, microsecond=0)

    orders = list(
        (
            await db.execute(
                select(Order)
                .options(selectinload(Order.items))
                .where(Order.created_at >= start)
                .order_by(Order.created_at)
            )
        ).scalars().all()
    )
    order_ids = [order.id for order in orders]

    payments: dict[str, dict] = {}
    if order_ids:
        rows = (
            await db.execute(
                select(Payment.order_id, Payment.method, Payment.provider, Payment.status).where(
                    Payment.order_id.in_(order_ids)
                )
            )
        ).all()
        for order_id, method, provider, status in rows:
            if status in (
                PaymentStatus.CAPTURED.value,
                PaymentStatus.PARTIALLY_REFUNDED.value,
                PaymentStatus.REFUNDED.value,
            ):
                payments.setdefault(order_id, {"method": method or provider or "online", "provider": provider})

    refund_total = (
        await db.execute(
            select(Refund).where(Refund.created_at >= start, Refund.status.in_(REFUND_STATUSES))
        )
    ).scalars().all()
    refunded = _q(sum((_q(refund.amount) for refund in refund_total), Decimal("0.00")))

    revenue_orders = [order for order in orders if order.status in REVENUE_STATUSES]

    totals = {
        "orders": len(revenue_orders),
        "units": 0,
        "revenue": Decimal("0.00"),
        "discount": Decimal("0.00"),
        "shipping_collected": Decimal("0.00"),
        "cod_fees": Decimal("0.00"),
        "tax": Decimal("0.00"),
        "courier_cost": Decimal("0.00"),
        "refunds": refunded,
    }
    by_status: dict[str, int] = {}
    by_payment: dict[str, dict] = {}
    daily: dict[str, dict] = {}
    products: dict[str, dict] = {}
    coupons: dict[str, dict] = {}

    for order in orders:
        by_status[order.status] = by_status.get(order.status, 0) + 1
        if order.status not in REVENUE_STATUSES:
            continue

        totals["units"] += sum(item.quantity for item in order.items)
        totals["revenue"] += _q(order.total)
        totals["discount"] += _q(order.discount_amount)
        totals["shipping_collected"] += _q(order.shipping_charge)
        totals["cod_fees"] += _q(order.cod_fee)
        totals["tax"] += _q(order.tax_amount)
        totals["courier_cost"] += _q(order.courier_cost)

        key = order.created_at.date().isoformat()
        bucket = daily.setdefault(key, {"date": key, "orders": 0, "revenue": Decimal("0.00")})
        bucket["orders"] += 1
        bucket["revenue"] += _q(order.total)

        method = "cod" if (order.cod_fee and order.cod_fee > 0) else payments.get(order.id, {}).get("method", "online")
        pay_bucket = by_payment.setdefault(method, {"method": method, "orders": 0, "revenue": Decimal("0.00")})
        pay_bucket["orders"] += 1
        pay_bucket["revenue"] += _q(order.total)

        if order.coupon_code:
            coupon = coupons.setdefault(order.coupon_code, {"code": order.coupon_code, "orders": 0, "discount": Decimal("0.00")})
            coupon["orders"] += 1
            coupon["discount"] += _q(order.discount_amount)

        for item in order.items:
            product = products.setdefault(
                item.product_id or item.sku,
                {"product_id": item.product_id, "name": item.product_name, "sku": item.sku, "units": 0, "revenue": Decimal("0.00")},
            )
            product["units"] += item.quantity
            product["revenue"] += _q(item.line_total)

    series = []
    cursor = start.date()
    while cursor <= now.date():
        key = cursor.isoformat()
        bucket = daily.get(key, {"orders": 0, "revenue": Decimal("0.00")})
        series.append({"date": key, "orders": bucket["orders"], "revenue": str(_q(bucket["revenue"]))})
        cursor += timedelta(days=1)

    revenue = _q(totals["revenue"])
    aov = _q(revenue / len(revenue_orders)) if revenue_orders else Decimal("0.00")
    net_revenue = _q(revenue - refunded)

    top_products = sorted(products.values(), key=lambda row: (row["revenue"], row["units"]), reverse=True)[:10]
    top_coupons = sorted(coupons.values(), key=lambda row: row["orders"], reverse=True)[:10]

    return {
        "range": {"from": start.date().isoformat(), "to": now.date().isoformat(), "days": days},
        "totals": {
            "orders": totals["orders"],
            "units": totals["units"],
            "revenue": str(revenue),
            "aov": str(aov),
            "discount": str(_q(totals["discount"])),
            "shipping_collected": str(_q(totals["shipping_collected"])),
            "cod_fees": str(_q(totals["cod_fees"])),
            "tax": str(_q(totals["tax"])),
            "courier_cost": str(_q(totals["courier_cost"])),
            "refunds": str(refunded),
            "net_revenue": str(net_revenue),
        },
        "by_status": by_status,
        "by_payment_method": [
            {"method": row["method"], "orders": row["orders"], "revenue": str(_q(row["revenue"]))}
            for row in sorted(by_payment.values(), key=lambda item: item["revenue"], reverse=True)
        ],
        "daily": series,
        "top_products": [
            {**row, "revenue": str(_q(row["revenue"]))} for row in top_products
        ],
        "top_coupons": [
            {**row, "discount": str(_q(row["discount"]))} for row in top_coupons
        ],
        "cancelled_orders": by_status.get(OrderStatus.CANCELLED.value, 0),
    }


@router.get("/gst")
async def gst_report(
    month: str | None = Query(None, description="YYYY-MM; defaults to the current month"),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
):
    start, end, label = _month_bounds(month)
    seller = await invoice_settings(db)
    seller_state = (seller.get("seller_state") or "").strip().lower()

    orders = list(
        (
            await db.execute(
                select(Order)
                .options(selectinload(Order.items))
                .where(Order.created_at >= start, Order.created_at < end, Order.status.in_(REVENUE_STATUSES))
                .order_by(Order.created_at)
            )
        ).scalars().all()
    )

    by_rate: dict[str, dict] = {}
    totals = {
        "taxable_value": Decimal("0.00"),
        "cgst": Decimal("0.00"),
        "sgst": Decimal("0.00"),
        "igst": Decimal("0.00"),
        "tax": Decimal("0.00"),
    }
    inter_state_orders = 0
    intra_state_orders = 0
    invoiced = 0

    for order in orders:
        address = json.loads(order.address_snapshot or "{}")
        inter_state = (address.get("state") or "").strip().lower() != seller_state
        if inter_state:
            inter_state_orders += 1
        else:
            intra_state_orders += 1
        if order.invoice_number and order.invoiced_at and start <= order.invoiced_at < end:
            invoiced += 1

        breakup = compute_tax_lines(order, inter_state=inter_state)
        for line in breakup["items"]:
            rate = line["gst_rate"]
            bucket = by_rate.setdefault(
                rate,
                {"rate": rate, "taxable_value": Decimal("0.00"), "cgst": Decimal("0.00"), "sgst": Decimal("0.00"), "igst": Decimal("0.00"), "tax": Decimal("0.00")},
            )
            bucket["taxable_value"] += _q(line["taxable_value"])
            bucket["cgst"] += _q(line["cgst"])
            bucket["sgst"] += _q(line["sgst"])
            bucket["igst"] += _q(line["igst"])
            bucket["tax"] += _q(line["cgst"]) + _q(line["sgst"]) + _q(line["igst"])

        totals["taxable_value"] += breakup["taxable_total"]
        totals["cgst"] += breakup["cgst_total"]
        totals["sgst"] += breakup["sgst_total"]
        totals["igst"] += breakup["igst_total"]
        totals["tax"] += breakup["tax_total"]

    return {
        "month": label,
        "seller_state": seller.get("seller_state"),
        "seller_gstin": seller.get("seller_gstin") or None,
        "orders": len(orders),
        "invoices_issued": invoiced,
        "inter_state_orders": inter_state_orders,
        "intra_state_orders": intra_state_orders,
        "totals": {key: str(_q(value)) for key, value in totals.items()},
        "by_rate": [
            {
                "rate": row["rate"],
                "taxable_value": str(_q(row["taxable_value"])),
                "cgst": str(_q(row["cgst"])),
                "sgst": str(_q(row["sgst"])),
                "igst": str(_q(row["igst"])),
                "tax": str(_q(row["tax"])),
            }
            for row in sorted(by_rate.values(), key=lambda item: Decimal(item["rate"]))
        ],
    }
