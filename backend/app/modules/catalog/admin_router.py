"""Admin CRUD for the catalogue: products and categories.

Everything the storefront sells is created/edited here — no redeploy, no seed
script. Products are *archived* rather than hard-deleted so historical orders
and invoices keep resolving their line items.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import require_admin
from app.models.catalog import Category, Product, ProductImage
from app.models.inventory import Inventory, StockMovement, Warehouse
from app.models.enums import StockMovementType
from app.models.order import OrderItem
from app.models.user import User
from app.modules.admin.common import (
    audit,
    manifest_conflict,
    normalise_contents,
    parse_int,
    parse_money,
    slugify,
)


def _parse_hsn(value, create: bool = False) -> str | None:
    """HSN codes are 4–8 digits; blank clears the field."""
    from fastapi import HTTPException

    if value in (None, ""):
        return None
    text = str(value).strip()
    if not text.isdigit() or not (4 <= len(text) <= 8):
        raise HTTPException(status_code=422, detail="hsn_code must be 4–8 digits")
    return text


router = APIRouter(prefix="/admin", tags=["admin-catalog"])

PRODUCT_STATUSES = {"active", "inactive", "prescription", "kit_component", "out_of_stock"}


# ------------------------------------------------------------------ helpers
def _product_summary(product: Product, stock: int, category_name: str | None) -> dict:
    return {
        "id": product.id,
        "name": product.name,
        "slug": product.slug,
        "sku": product.sku,
        "brand": product.brand,
        "category_id": product.category_id,
        "category_name": category_name,
        "price": str(product.price),
        "mrp": str(product.mrp),
        "gst_rate": str(product.gst_rate),
        "hsn_code": product.hsn_code,
        "weight_grams": product.weight_grams,
        "is_active": product.is_active,
        "requires_prescription": product.requires_prescription,
        "is_custom_kit_component": product.is_custom_kit_component,
        "rating_avg": str(product.rating_avg),
        "rating_count": product.rating_count,
        "stock": stock,
        "content_items": len(product.contents or []),
        "updated_at": product.updated_at.isoformat() if product.updated_at else None,
    }


async def _stock_map(db: AsyncSession, product_ids: list[str]) -> dict[str, int]:
    if not product_ids:
        return {}
    rows = (
        await db.execute(
            select(
                Inventory.product_id,
                func.coalesce(func.sum(Inventory.quantity_on_hand - Inventory.quantity_reserved), 0),
            )
            .where(Inventory.product_id.in_(product_ids))
            .group_by(Inventory.product_id)
        )
    ).all()
    return {pid: int(total or 0) for pid, total in rows}


async def _default_warehouse(db: AsyncSession) -> Warehouse | None:
    return (await db.execute(select(Warehouse).order_by(Warehouse.created_at))).scalars().first()


async def _product_detail(db: AsyncSession, product: Product) -> dict:
    # Explicitly load the gallery: an object that was just added/updated has an
    # unloaded relationship, and a lazy load under async SQLAlchemy raises
    # MissingGreenlet.
    await db.refresh(product, ["images"])
    stock = await _stock_map(db, [product.id])
    category_name = None
    if product.category_id:
        category = await db.get(Category, product.category_id)
        category_name = category.name if category else None
    inventory_rows = (
        await db.execute(select(Inventory, Warehouse).join(Warehouse, Warehouse.id == Inventory.warehouse_id).where(Inventory.product_id == product.id))
    ).all()
    detail = _product_summary(product, stock.get(product.id, 0), category_name)
    detail.update(
        {
            "description": product.description,
            "contents": product.contents,
            "length_cm": product.length_cm,
            "width_cm": product.width_cm,
            "height_cm": product.height_cm,
            "images": [{"id": i.id, "url": i.url, "alt_text": i.alt_text, "sort_order": i.sort_order} for i in product.images],
            "inventory": [
                {
                    "warehouse_id": inv.warehouse_id,
                    "warehouse_name": wh.name,
                    "quantity_on_hand": inv.quantity_on_hand,
                    "quantity_reserved": inv.quantity_reserved,
                    "reorder_level": inv.reorder_level,
                    "available": inv.quantity_on_hand - inv.quantity_reserved,
                }
                for inv, wh in inventory_rows
            ],
        }
    )
    return detail


# ----------------------------------------------------------------- products
@router.get("/products")
async def list_products(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
    q: str | None = None,
    category_id: str | None = None,
    status: str | None = Query(None, description="active|inactive|prescription|kit_component|out_of_stock"),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200),
):
    if status and status not in PRODUCT_STATUSES:
        from fastapi import HTTPException

        raise HTTPException(status_code=422, detail=f"status must be one of {sorted(PRODUCT_STATUSES)}")

    stmt = select(Product)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Product.name.ilike(like), Product.sku.ilike(like), Product.brand.ilike(like)))
    if category_id:
        stmt = stmt.where(Product.category_id == category_id)
    if status == "active":
        stmt = stmt.where(Product.is_active.is_(True))
    elif status == "inactive":
        stmt = stmt.where(Product.is_active.is_(False))
    elif status == "prescription":
        stmt = stmt.where(Product.requires_prescription.is_(True))
    elif status == "kit_component":
        stmt = stmt.where(Product.is_custom_kit_component.is_(True))

    stmt = stmt.order_by(Product.updated_at.desc().nullslast(), Product.name)
    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar() or 0
    products = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()

    stock = await _stock_map(db, [p.id for p in products])
    if status == "out_of_stock":
        products = [p for p in products if stock.get(p.id, 0) <= 0]
        total = len(products)

    category_ids = {p.category_id for p in products if p.category_id}
    names: dict[str, str] = {}
    if category_ids:
        rows = (await db.execute(select(Category.id, Category.name).where(Category.id.in_(category_ids)))).all()
        names = {cid: cname for cid, cname in rows}

    return {
        "items": [_product_summary(p, stock.get(p.id, 0), names.get(p.category_id or "")) for p in products],
        "total": total,
        "page": page,
        "page_size": page_size,
        "pages": (total + page_size - 1) // page_size if total else 0,
    }


@router.get("/products/{product_id}")
async def get_product(product_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    product = await db.get(Product, product_id)
    if not product:
        from fastapi import HTTPException

        raise HTTPException(status_code=404, detail="Product not found")
    return await _product_detail(db, product)


@router.post("/products", status_code=201)
async def create_product(payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    if not isinstance(payload, dict) or not payload:
        raise HTTPException(status_code=422, detail="Provide at least a product name")

    name = str(payload.get("name") or "").strip()
    if len(name) < 2:
        raise HTTPException(status_code=422, detail="name is required")

    category_id = payload.get("category_id") or None
    if category_id and not await db.get(Category, category_id):
        raise HTTPException(status_code=422, detail="Unknown category_id")

    contents = normalise_contents(payload.get("contents"))
    conflict = manifest_conflict(name, contents)
    if conflict:
        raise HTTPException(status_code=422, detail=conflict)

    slug = slugify(str(payload.get("slug") or name))
    sku = str(payload.get("sku") or "").strip() or f"FAP-{uuid4().hex[:8].upper()}"
    if (await db.execute(select(Product.id).where(Product.slug == slug))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="A product with this slug already exists")
    if (await db.execute(select(Product.id).where(Product.sku == sku))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="A product with this SKU already exists")

    price = parse_money(payload.get("price", "0.00"), "price")
    mrp = parse_money(payload.get("mrp", price), "mrp")

    product = Product(
        id=str(uuid4()),
        category_id=category_id,
        name=name,
        slug=slug,
        sku=sku,
        description=payload.get("description"),
        contents=contents,
        brand=payload.get("brand"),
        price=price,
        mrp=mrp,
        gst_rate=parse_money(payload.get("gst_rate", "12.00"), "gst_rate", max_value=Decimal("99.99")),
        hsn_code=_parse_hsn(payload.get("hsn_code"), create=True),
        weight_grams=parse_int(payload.get("weight_grams", 500), "weight_grams", min_value=1, max_value=100000),
        length_cm=parse_int(payload.get("length_cm", 20), "length_cm", min_value=1, max_value=500),
        width_cm=parse_int(payload.get("width_cm", 15), "width_cm", min_value=1, max_value=500),
        height_cm=parse_int(payload.get("height_cm", 10), "height_cm", min_value=1, max_value=500),
        requires_prescription=bool(payload.get("requires_prescription", False)),
        is_custom_kit_component=bool(payload.get("is_custom_kit_component", False)),
        is_active=bool(payload.get("is_active", True)),
    )
    db.add(product)

    await _sync_images(db, product, payload.get("images"))

    # Optional opening stock so a brand-new SKU is immediately sellable.
    initial_stock = payload.get("initial_stock")
    if initial_stock not in (None, ""):
        qty = parse_int(initial_stock, "initial_stock", min_value=0, max_value=1000000)
        warehouse_id = payload.get("warehouse_id")
        warehouse = await db.get(Warehouse, warehouse_id) if warehouse_id else await _default_warehouse(db)
        if not warehouse:
            raise HTTPException(status_code=422, detail="No warehouse configured; create one before setting stock")
        db.add(
            Inventory(
                id=str(uuid4()),
                product_id=product.id,
                warehouse_id=warehouse.id,
                quantity_on_hand=qty,
                quantity_reserved=0,
                reorder_level=parse_int(payload.get("reorder_level", 5), "reorder_level"),
            )
        )
        if qty:
            db.add(
                StockMovement.record(
                    product.id, warehouse.id, StockMovementType.PURCHASE, qty, reference="admin:create", note="Opening stock"
                )
            )

    audit(db, admin, "create_product", "product", product.id, f"{name} (sku={sku}, price={price})")
    await db.flush()
    return await _product_detail(db, product)


@router.put("/products/{product_id}")
async def update_product(product_id: str, payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    product = await db.get(Product, product_id)
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    if not isinstance(payload, dict) or not payload:
        raise HTTPException(status_code=422, detail="No fields provided")

    changed: list[str] = []

    if "name" in payload:
        name = str(payload["name"] or "").strip()
        if len(name) < 2:
            raise HTTPException(status_code=422, detail="name must be at least 2 characters")
        product.name = name
        changed.append("name")

    if "category_id" in payload:
        category_id = payload["category_id"] or None
        if category_id and not await db.get(Category, category_id):
            raise HTTPException(status_code=422, detail="Unknown category_id")
        product.category_id = category_id
        changed.append("category_id")

    if "contents" in payload:
        contents = normalise_contents(payload["contents"])
        conflict = manifest_conflict(product.name, contents)
        if conflict:
            raise HTTPException(status_code=422, detail=conflict)
        product.contents = contents
        changed.append("contents")

    # Re-check the manifest whenever the name changes (the count lives in the name).
    if "name" in payload and "contents" not in payload:
        conflict = manifest_conflict(product.name, product.contents)
        if conflict:
            raise HTTPException(status_code=422, detail=conflict)

    if "slug" in payload:
        slug = slugify(str(payload["slug"]))
        if slug != product.slug:
            if (await db.execute(select(Product.id).where(Product.slug == slug, Product.id != product.id))).scalar_one_or_none():
                raise HTTPException(status_code=409, detail="A product with this slug already exists")
            product.slug = slug
            changed.append("slug")

    if "sku" in payload:
        sku = str(payload["sku"] or "").strip()
        if not sku:
            raise HTTPException(status_code=422, detail="sku cannot be empty")
        if sku != product.sku:
            if (await db.execute(select(Product.id).where(Product.sku == sku, Product.id != product.id))).scalar_one_or_none():
                raise HTTPException(status_code=409, detail="A product with this SKU already exists")
            product.sku = sku
            changed.append("sku")

    for field, label, kwargs in (
        ("price", "price", {}),
        ("mrp", "mrp", {}),
        ("gst_rate", "gst_rate", {"max_value": Decimal("99.99")}),
    ):
        if field in payload:
            setattr(product, field, parse_money(payload[field], label, **kwargs))
            changed.append(field)

    for field in ("weight_grams", "length_cm", "width_cm", "height_cm"):
        if field in payload:
            setattr(product, field, parse_int(payload[field], field, min_value=1, max_value=100000))
            changed.append(field)

    if "hsn_code" in payload:
        product.hsn_code = _parse_hsn(payload["hsn_code"])
        changed.append("hsn_code")

    for field in ("description", "brand"):
        if field in payload:
            setattr(product, field, payload[field])
            changed.append(field)

    for field in ("requires_prescription", "is_custom_kit_component", "is_active"):
        if field in payload:
            if not isinstance(payload[field], bool):
                raise HTTPException(status_code=422, detail=f"{field} must be a boolean")
            setattr(product, field, payload[field])
            changed.append(f"{field}={str(payload[field]).lower()}")

    if "images" in payload:
        await _sync_images(db, product, payload["images"])
        changed.append("images")

    if not changed:
        raise HTTPException(status_code=422, detail="No valid fields provided")

    audit(db, admin, "update_product", "product", product.id, ", ".join(changed))
    await db.flush()
    return await _product_detail(db, product)


@router.delete("/products/{product_id}")
async def archive_product(product_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    """Archive (soft-delete). Products referenced by orders are never hard-deleted."""
    from fastapi import HTTPException

    product = await db.get(Product, product_id)
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    order_lines = (await db.execute(select(func.count()).select_from(OrderItem).where(OrderItem.product_id == product.id))).scalar() or 0
    product.is_active = False
    audit(db, admin, "archive_product", "product", product.id, f"archived (order_lines={order_lines})")
    await db.flush()
    return {"id": product.id, "is_active": False, "order_lines": order_lines, "archived": True}


async def _sync_images(db: AsyncSession, product: Product, images) -> None:
    """Replace the product's gallery with the provided list of urls/objects."""
    from fastapi import HTTPException

    if images is None:
        return
    if not isinstance(images, list):
        raise HTTPException(status_code=422, detail="images must be a list")
    existing = (await db.execute(select(ProductImage).where(ProductImage.product_id == product.id))).scalars().all()
    for image in existing:
        await db.delete(image)
    for index, entry in enumerate(images):
        if isinstance(entry, str):
            url, alt = entry, None
        elif isinstance(entry, dict):
            url, alt = entry.get("url"), entry.get("alt_text")
        else:
            raise HTTPException(status_code=422, detail=f"images[{index}] must be a url string or object")
        if not url:
            raise HTTPException(status_code=422, detail=f"images[{index}].url is required")
        db.add(ProductImage(id=str(uuid4()), product_id=product.id, url=str(url)[:500], alt_text=alt, sort_order=index))
    await db.flush()
    await db.refresh(product, ["images"])


# --------------------------------------------------------------- categories
def _category_payload(category: Category, product_count: int) -> dict:
    return {
        "id": category.id,
        "name": category.name,
        "slug": category.slug,
        "description": category.description,
        "parent_id": category.parent_id,
        "image_url": category.image_url,
        "is_active": category.is_active,
        "sort_order": category.sort_order,
        "product_count": product_count,
    }


@router.get("/categories")
async def list_categories(db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    rows = (await db.execute(select(Category).order_by(Category.sort_order, Category.name))).scalars().all()
    counts = dict((await db.execute(select(Product.category_id, func.count()).group_by(Product.category_id))).all())
    return [_category_payload(c, int(counts.get(c.id, 0))) for c in rows]


@router.post("/categories", status_code=201)
async def create_category(payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    name = str((payload or {}).get("name") or "").strip()
    if len(name) < 2:
        raise HTTPException(status_code=422, detail="name is required")
    slug = slugify(str(payload.get("slug") or name))
    if (await db.execute(select(Category.id).where(Category.slug == slug))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="A category with this slug already exists")
    parent_id = payload.get("parent_id") or None
    if parent_id and not await db.get(Category, parent_id):
        raise HTTPException(status_code=422, detail="Unknown parent_id")

    category = Category(
        id=str(uuid4()),
        name=name,
        slug=slug,
        description=payload.get("description"),
        parent_id=parent_id,
        image_url=payload.get("image_url"),
        is_active=bool(payload.get("is_active", True)),
        sort_order=parse_int(payload.get("sort_order", 0), "sort_order", max_value=10000),
    )
    db.add(category)
    audit(db, admin, "create_category", "category", category.id, f"{name} (slug={slug})")
    await db.flush()
    return _category_payload(category, 0)


@router.put("/categories/{category_id}")
async def update_category(category_id: str, payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    category = await db.get(Category, category_id)
    if not category:
        raise HTTPException(status_code=404, detail="Category not found")

    changed: list[str] = []
    if "name" in payload:
        name = str(payload["name"] or "").strip()
        if len(name) < 2:
            raise HTTPException(status_code=422, detail="name must be at least 2 characters")
        category.name = name
        changed.append("name")
    if "slug" in payload:
        slug = slugify(str(payload["slug"]))
        if slug != category.slug and (await db.execute(select(Category.id).where(Category.slug == slug, Category.id != category.id))).scalar_one_or_none():
            raise HTTPException(status_code=409, detail="A category with this slug already exists")
        category.slug = slug
        changed.append("slug")
    if "parent_id" in payload:
        parent_id = payload["parent_id"] or None
        if parent_id == category.id:
            raise HTTPException(status_code=422, detail="A category cannot be its own parent")
        if parent_id and not await db.get(Category, parent_id):
            raise HTTPException(status_code=422, detail="Unknown parent_id")
        category.parent_id = parent_id
        changed.append("parent_id")
    for field in ("description", "image_url"):
        if field in payload:
            setattr(category, field, payload[field])
            changed.append(field)
    if "is_active" in payload:
        if not isinstance(payload["is_active"], bool):
            raise HTTPException(status_code=422, detail="is_active must be a boolean")
        category.is_active = payload["is_active"]
        changed.append(f"is_active={str(payload['is_active']).lower()}")
    if "sort_order" in payload:
        category.sort_order = parse_int(payload["sort_order"], "sort_order", max_value=10000)
        changed.append("sort_order")

    if not changed:
        raise HTTPException(status_code=422, detail="No valid fields provided")

    audit(db, admin, "update_category", "category", category.id, ", ".join(changed))
    await db.flush()
    count = (await db.execute(select(func.count()).select_from(Product).where(Product.category_id == category.id))).scalar() or 0
    return _category_payload(category, int(count))


@router.delete("/categories/{category_id}")
async def delete_category(category_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    category = await db.get(Category, category_id)
    if not category:
        raise HTTPException(status_code=404, detail="Category not found")

    attached = (await db.execute(select(func.count()).select_from(Product).where(Product.category_id == category.id))).scalar() or 0
    if attached:
        raise HTTPException(
            status_code=409,
            detail=f"{attached} product(s) still use this category. Move them first, or deactivate the category instead.",
        )
    children = (await db.execute(select(func.count()).select_from(Category).where(Category.parent_id == category.id))).scalar() or 0
    if children:
        raise HTTPException(status_code=409, detail=f"{children} sub-category(ies) still reference this category.")

    await db.delete(category)
    audit(db, admin, "delete_category", "category", category_id, f"deleted {category.name}")
    await db.flush()
    return {"id": category_id, "deleted": True}
