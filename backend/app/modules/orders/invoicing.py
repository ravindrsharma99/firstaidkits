"""GST tax invoices.

Prices in the catalogue are tax-inclusive, so the taxable value and the GST
component are *derived* per line. Invoice numbers are allocated once and stored
on the order, sequentially per Indian financial year (April–March), using a
Postgres advisory lock so concurrent requests cannot collide.

The HTML renderer produces a print-ready page (browser → Print → Save as PDF)
without adding a PDF dependency.
"""

from __future__ import annotations

import html
import json
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.catalog import Product
from app.models.marketing import AdminSetting, CorporateAccount
from app.models.order import Order
from app.modules.settings.service import invoice_settings


def _q(value) -> Decimal:
    return Decimal(str(value or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def financial_year(moment: datetime) -> str:
    """Indian FY label: 2026-04-01 → '2026-27'; 2026-02-01 → '2025-26'."""
    start = moment.year if moment.month >= 4 else moment.year - 1
    return f"{start}-{str(start + 1)[-2:]}"


# ------------------------------------------------------------------ number
async def _next_sequence(db: AsyncSession, fy: str) -> int:
    key = f"invoice.counter.{fy}"
    # Transaction-scoped lock: serialises allocation without a separate table.
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": key})
    row = await db.get(AdminSetting, key)
    if row is None:
        db.add(AdminSetting(key=key, value="1", description=f"GST invoice counter for FY {fy}"))
        await db.flush()
        return 1
    sequence = int(row.value or "0") + 1
    row.value = str(sequence)
    await db.flush()
    return sequence


async def ensure_invoice_number(db: AsyncSession, order: Order, seller: dict) -> tuple[str, datetime]:
    if order.invoice_number:
        return order.invoice_number, order.invoiced_at or datetime.now(timezone.utc)
    now = datetime.now(timezone.utc)
    fy = financial_year(now)
    sequence = await _next_sequence(db, fy)
    prefix = (seller.get("number_prefix") or "FAP").strip("/ ")
    order.invoice_number = f"{prefix}/{fy}/{sequence:05d}"
    order.invoiced_at = now
    await db.flush()
    return order.invoice_number, now


# ------------------------------------------------------------------- words
_ONES = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
    "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
]
_TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]


def _below_hundred(number: int) -> str:
    if number < 20:
        return _ONES[number]
    return (_TENS[number // 10] + (" " + _ONES[number % 10] if number % 10 else "")).strip()


def _below_thousand(number: int) -> str:
    if number < 100:
        return _below_hundred(number)
    remainder = number % 100
    return (_ONES[number // 100] + " Hundred" + (" " + _below_hundred(remainder) if remainder else "")).strip()


def _indian_words(number: int) -> str:
    if number == 0:
        return "Zero"
    parts: list[str] = []
    for divisor, label in ((10_000_000, "Crore"), (100_000, "Lakh"), (1_000, "Thousand")):
        chunk, number = divmod(number, divisor)
        if chunk:
            parts.append(f"{_below_thousand(chunk)} {label}")
    if number:
        parts.append(_below_thousand(number))
    return " ".join(parts)


def amount_in_words(amount: Decimal) -> str:
    rupees = int(amount)
    paise = int((amount - rupees) * 100)
    words = f"{_indian_words(rupees)} Rupees"
    if paise:
        words += f" and {_indian_words(paise)} Paise"
    return f"{words} Only"



def compute_tax_lines(order, *, inter_state: bool, hsn: dict[str, str | None] | None = None) -> dict:
    """Per-line taxable value + GST split for an order (prices are inclusive).

    Invoice discount is spread proportionally across lines, so the invoice and
    the GST report always reconcile with the order's net subtotal.
    """
    hsn = hsn or {}
    subtotal = _q(order.subtotal)
    discount = _q(order.discount_amount)
    net_subtotal = subtotal - discount
    scale = (net_subtotal / subtotal) if subtotal > 0 else Decimal("1")

    items = []
    taxable_total = Decimal("0.00")
    cgst_total = Decimal("0.00")
    sgst_total = Decimal("0.00")
    igst_total = Decimal("0.00")

    for item in order.items:
        rate = _q(item.gst_rate)
        gross_line = _q(item.line_total)
        taxable = _q(gross_line / (Decimal("1") + rate / Decimal("100")) * scale)
        tax = _q(taxable * rate / Decimal("100"))
        if inter_state:
            cgst = sgst = Decimal("0.00")
            igst = tax
        else:
            cgst = _q(tax / 2)
            sgst = tax - cgst
            igst = Decimal("0.00")

        taxable_total += taxable
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst

        items.append(
            {
                "description": item.product_name,
                "sku": item.sku,
                "hsn_code": hsn.get(item.product_id or "") or "",
                "quantity": item.quantity,
                "unit_price": str(_q(item.unit_price)),
                "gross_amount": str(gross_line),
                "taxable_value": str(taxable),
                "gst_rate": str(rate),
                "cgst": str(cgst),
                "sgst": str(sgst),
                "igst": str(igst),
                "line_total": str(_q(taxable + tax)),
            }
        )

    return {
        "items": items,
        "taxable_total": _q(taxable_total),
        "cgst_total": _q(cgst_total),
        "sgst_total": _q(sgst_total),
        "igst_total": _q(igst_total),
        "tax_total": _q(cgst_total + sgst_total + igst_total),
    }



# ------------------------------------------------------------------ invoice
async def build_invoice(db: AsyncSession, order: Order) -> dict:
    seller = await invoice_settings(db)
    number, invoiced_at = await ensure_invoice_number(db, order, seller)

    address = json.loads(order.address_snapshot or "{}")
    buyer_gstin = None
    buyer_email = order.guest_email
    buyer_name = address.get("full_name")
    if order.user_id:
        from app.models.user import User

        user = await db.get(User, order.user_id)
        if user:
            buyer_email = buyer_email or user.email
            buyer_name = buyer_name or user.full_name
        corporate = (
            await db.execute(select(CorporateAccount).where(CorporateAccount.user_id == order.user_id))
        ).scalars().first()
        if corporate:
            buyer_gstin = corporate.gstin

    inter_state = (seller.get("seller_state") or "").strip().lower() != (address.get("state") or "").strip().lower()

    product_ids = [item.product_id for item in order.items if item.product_id]
    hsn: dict[str, str | None] = {}
    if product_ids:
        hsn = dict((await db.execute(select(Product.id, Product.hsn_code).where(Product.id.in_(product_ids)))).all())

    subtotal = _q(order.subtotal)
    discount = _q(order.discount_amount)
    breakup = compute_tax_lines(order, inter_state=inter_state, hsn=hsn)
    items = breakup["items"]
    taxable_total = breakup["taxable_total"]
    cgst_total = breakup["cgst_total"]
    sgst_total = breakup["sgst_total"]
    igst_total = breakup["igst_total"]

    shipping = _q(order.shipping_charge)
    cod_fee = _q(order.cod_fee)
    tax_total = breakup["tax_total"]
    computed = _q(taxable_total + tax_total + shipping + cod_fee)
    grand_total = _q(order.total)
    round_off = _q(grand_total - computed)

    return {
        "invoice_number": number,
        "invoice_date": invoiced_at.isoformat(),
        "order_id": order.id,
        "order_number": order.order_number,
        "order_date": order.created_at.isoformat() if order.created_at else None,
        "place_of_supply": address.get("state"),
        "is_inter_state": inter_state,
        "seller": {
            "name": seller.get("seller_name"),
            "address": seller.get("seller_address"),
            "gstin": seller.get("seller_gstin"),
            "pan": seller.get("seller_pan"),
            "state": seller.get("seller_state"),
            "email": seller.get("seller_email"),
            "phone": seller.get("seller_phone"),
        },
        "buyer": {
            "name": buyer_name,
            "line1": address.get("line1"),
            "line2": address.get("line2"),
            "city": address.get("city"),
            "state": address.get("state"),
            "pincode": address.get("pincode"),
            "phone": address.get("phone"),
            "email": buyer_email,
            "gstin": buyer_gstin,
        },
        "items": items,
        "totals": {
            "gross": str(subtotal),
            "discount": str(discount),
            "coupon_code": order.coupon_code,
            "taxable_value": str(_q(taxable_total)),
            "cgst": str(_q(cgst_total)),
            "sgst": str(_q(sgst_total)),
            "igst": str(_q(igst_total)),
            "total_tax": str(tax_total),
            "shipping": str(shipping),
            "cod_fee": str(cod_fee),
            "round_off": str(round_off),
            "grand_total": str(grand_total),
        },
        "amount_in_words": amount_in_words(grand_total),
        "terms": seller.get("terms"),
        "payment": {
            "is_cod": bool(order.cod_fee and order.cod_fee > 0),
            "status": order.status,
        },
    }


# --------------------------------------------------------------------- html
def render_invoice_html(invoice: dict) -> str:
    e = html.escape
    seller = invoice["seller"]
    buyer = invoice["buyer"]
    totals = invoice["totals"]

    def address_block(parts: list[str | None]) -> str:
        return "<br/>".join(e(str(part)) for part in parts if part)

    inter = invoice["is_inter_state"]
    tax_headers = (
        '<th class="num">IGST</th>'
        if inter
        else '<th class="num">CGST</th><th class="num">SGST</th>'
    )

    rows = []
    for index, item in enumerate(invoice["items"], start=1):
        tax_cells = (
            f'<td class="num">{e(item["igst"])}</td>'
            if inter
            else f'<td class="num">{e(item["cgst"])}</td><td class="num">{e(item["sgst"])}</td>'
        )
        rows.append(
            "<tr>"
            f'<td class="num">{index}</td>'
            f'<td>{e(item["description"])}<div class="muted">SKU {e(item["sku"])}</div></td>'
            f'<td class="num">{e(item["hsn_code"] or "—")}</td>'
            f'<td class="num">{item["quantity"]}</td>'
            f'<td class="num">{e(item["unit_price"])}</td>'
            f'<td class="num">{e(item["taxable_value"])}</td>'
            f'<td class="num">{e(item["gst_rate"])}%</td>'
            f"{tax_cells}"
            f'<td class="num">{e(item["line_total"])}</td>'
            "</tr>"
        )

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Tax Invoice {e(invoice["invoice_number"])}</title>
<style>
  :root {{ --ink:#111827; --muted:#6b7280; --line:#d1d5db; --brand:#0f766e; }}
  * {{ box-sizing: border-box; }}
  body {{ font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: var(--ink); margin: 0; background: #f3f4f6; }}
  .sheet {{ max-width: 860px; margin: 24px auto; background: #fff; padding: 40px; border: 1px solid var(--line); }}
  .top {{ display: flex; justify-content: space-between; gap: 24px; border-bottom: 3px solid var(--brand); padding-bottom: 16px; }}
  h1 {{ font-size: 20px; margin: 0 0 4px; letter-spacing: .04em; text-transform: uppercase; }}
  h2 {{ font-size: 13px; margin: 0 0 6px; color: var(--brand); text-transform: uppercase; letter-spacing: .08em; }}
  .muted {{ color: var(--muted); font-size: 11px; }}
  .parties {{ display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin: 20px 0 24px; }}
  table {{ width: 100%; border-collapse: collapse; font-size: 12px; }}
  th, td {{ border: 1px solid var(--line); padding: 8px; vertical-align: top; }}
  th {{ background: #f9fafb; text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }}
  .num {{ text-align: right; white-space: nowrap; }}
  .totals {{ margin-top: 18px; display: flex; justify-content: flex-end; }}
  .totals table {{ width: 340px; }}
  .totals td {{ border: none; padding: 4px 8px; }}
  .totals tr.grand td {{ border-top: 2px solid var(--ink); font-weight: 700; font-size: 14px; padding-top: 8px; }}
  .words {{ margin-top: 18px; font-size: 12px; }}
  .terms {{ margin-top: 22px; font-size: 11px; color: var(--muted); }}
  .print {{ margin: 0 auto 24px; display: block; padding: 10px 18px; border: 0; border-radius: 8px; background: var(--brand); color: #fff; font-weight: 600; cursor: pointer; }}
  @media print {{
    body {{ background: #fff; }}
    .sheet {{ margin: 0; border: 0; padding: 0; max-width: none; }}
    .print {{ display: none; }}
  }}
</style>
</head>
<body>
<button class="print" onclick="window.print()">Print / Save as PDF</button>
<div class="sheet">
  <div class="top">
    <div>
      <h1>Tax Invoice</h1>
      <div class="muted">{e(seller.get("name") or "")}</div>
      <div class="muted">{address_block([seller.get("address")])}</div>
      <div class="muted">GSTIN: {e(seller.get("gstin") or "—")}{(" · PAN: " + e(seller.get("pan"))) if seller.get("pan") else ""}</div>
    </div>
    <div style="text-align:right">
      <h2>Invoice</h2>
      <div><strong>{e(invoice["invoice_number"])}</strong></div>
      <div class="muted">Dated {e((invoice["invoice_date"] or "")[:10])}</div>
      <div class="muted">Order {e(invoice["order_number"])}</div>
      <div class="muted">Place of supply: {e(str(invoice.get("place_of_supply") or "—"))}</div>
    </div>
  </div>

  <div class="parties">
    <div>
      <h2>Billed to</h2>
      <div><strong>{e(buyer.get("name") or "Customer")}</strong></div>
      <div class="muted">{address_block([buyer.get("line1"), buyer.get("line2"), buyer.get("city"), buyer.get("state"), buyer.get("pincode")])}</div>
      <div class="muted">{e(buyer.get("phone") or "")} {("· " + e(buyer["email"])) if buyer.get("email") else ""}</div>
      <div class="muted">GSTIN: {e(buyer.get("gstin") or "—")}</div>
    </div>
    <div>
      <h2>Payment</h2>
      <div class="muted">{"Cash on Delivery" if invoice["payment"]["is_cod"] else "Prepaid"}</div>
      <div class="muted">Order status: {e(invoice["payment"]["status"])}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th class="num">#</th>
        <th>Description</th>
        <th class="num">HSN</th>
        <th class="num">Qty</th>
        <th class="num">Rate</th>
        <th class="num">Taxable</th>
        <th class="num">GST</th>
        {tax_headers}
        <th class="num">Amount</th>
      </tr>
    </thead>
    <tbody>
      {"".join(rows)}
    </tbody>
  </table>

  <div class="totals">
    <table>
      <tr><td>Gross amount</td><td class="num">{e(totals["gross"])}</td></tr>
      <tr><td>Discount{(" (" + e(totals["coupon_code"]) + ")") if totals.get("coupon_code") else ""}</td><td class="num">-{e(totals["discount"])}</td></tr>
      <tr><td>Taxable value</td><td class="num">{e(totals["taxable_value"])}</td></tr>
      {"" if inter else f'<tr><td>CGST</td><td class="num">{e(totals["cgst"])}</td></tr><tr><td>SGST</td><td class="num">{e(totals["sgst"])}</td></tr>'}
      {f'<tr><td>IGST</td><td class="num">{e(totals["igst"])}</td></tr>' if inter else ""}
      <tr><td>Shipping</td><td class="num">{e(totals["shipping"])}</td></tr>
      {f'<tr><td>COD fee</td><td class="num">{e(totals["cod_fee"])}</td></tr>' if Decimal(totals["cod_fee"]) > 0 else ""}
      {f'<tr><td>Round off</td><td class="num">{e(totals["round_off"])}</td></tr>' if Decimal(totals["round_off"]) != 0 else ""}
      <tr class="grand"><td>Total</td><td class="num">₹ {e(totals["grand_total"])}</td></tr>
    </table>
  </div>

  <div class="words"><strong>Amount in words:</strong> {e(invoice["amount_in_words"])}</div>
  {f'<div class="terms">{e(invoice["terms"])}</div>' if invoice.get("terms") else ""}
  <div class="terms">This is a computer-generated invoice. Prices are inclusive of GST; the tax component is shown above.</div>
</div>
</body>
</html>"""
