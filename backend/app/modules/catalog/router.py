from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.exceptions import NotFound
from app.models.catalog import Category, Product, ProductFAQ
from app.schemas.common import CategoryOut, Page, ProductDetailOut, ProductOut

router = APIRouter(prefix="/products", tags=["products"])
catalog_router = APIRouter(prefix="/categories", tags=["categories"])


@catalog_router.get("", response_model=list[CategoryOut])
async def list_categories(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Category).where(Category.is_active.is_(True)).order_by(Category.sort_order))
    return result.scalars().all()


def _apply_filters(
    stmt,
    search: str | None,
    category_id: str | None,
    brand: str | None,
    min_price: Decimal | None,
    max_price: Decimal | None,
    requires_prescription: bool | None,
    in_stock_only: bool,
):
    if search:
        like = f"%{search}%"
        stmt = stmt.where(or_(Product.name.ilike(like), Product.brand.ilike(like), Product.sku.ilike(like)))
    if category_id:
        stmt = stmt.where(Product.category_id == category_id)
    if brand:
        stmt = stmt.where(Product.brand == brand)
    if min_price is not None:
        stmt = stmt.where(Product.price >= min_price)
    if max_price is not None:
        stmt = stmt.where(Product.price <= max_price)
    if requires_prescription is not None:
        stmt = stmt.where(Product.requires_prescription.is_(requires_prescription))
    if in_stock_only:
        from app.models.inventory import Inventory

        stmt = stmt.where(
            Product.id.in_(select(Inventory.product_id).where(Inventory.quantity_on_hand > Inventory.quantity_reserved))
        )
    return stmt


@router.get("", response_model=Page[ProductOut])
async def list_products(
    db: AsyncSession = Depends(get_db),
    search: str | None = None,
    category_id: str | None = None,
    brand: str | None = None,
    min_price: Decimal | None = None,
    max_price: Decimal | None = None,
    requires_prescription: bool | None = None,
    in_stock_only: bool = False,
    sort: str = Query("popularity", pattern="^(price_asc|price_desc|newest|popularity|rating)$"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
):
    base = select(Product).where(Product.is_active.is_(True))
    base = _apply_filters(base, search, category_id, brand, min_price, max_price, requires_prescription, in_stock_only)

    count_stmt = select(func.count()).select_from(base.subquery())
    total = (await db.execute(count_stmt)).scalar() or 0

    order_map = {
        "price_asc": Product.price.asc(),
        "price_desc": Product.price.desc(),
        "newest": Product.created_at.desc(),
        "popularity": Product.rating_count.desc(),
        "rating": Product.rating_avg.desc(),
    }
    stmt = base.options(selectinload(Product.images)).order_by(order_map[sort]).offset((page - 1) * page_size).limit(page_size)
    items = (await db.execute(stmt)).scalars().all()
    pages = (total + page_size - 1) // page_size if total else 0
    return Page(items=items, total=total, page=page, page_size=page_size, pages=pages)


@router.get("/featured", response_model=list[ProductOut])
async def featured_products(db: AsyncSession = Depends(get_db), limit: int = 8):
    stmt = select(Product).where(Product.is_active.is_(True)).options(selectinload(Product.images)).order_by(Product.rating_count.desc(), Product.rating_avg.desc()).limit(limit)
    return (await db.execute(stmt)).scalars().all()


@router.get("/{slug}/related", response_model=list[ProductOut])
async def related_products(slug: str, db: AsyncSession = Depends(get_db), limit: int = Query(8, ge=1, le=8)):
    """Products related to ``slug``: same category first (in-stock preferred),
    padded with top-rated products from other categories."""
    from app.models.inventory import Inventory

    product = (
        await db.execute(select(Product).where(Product.slug == slug, Product.is_active.is_(True)))
    ).scalar_one_or_none()
    if not product:
        raise NotFound("Product not found")

    in_stock = select(Inventory.product_id).where(Inventory.quantity_on_hand > Inventory.quantity_reserved)
    in_stock_case = case((Product.id.in_(in_stock), 0), else_=1)

    items: list[Product] = []
    if product.category_id:
        stmt = (
            select(Product)
            .where(Product.is_active.is_(True), Product.category_id == product.category_id, Product.id != product.id)
            .options(selectinload(Product.images))
            .order_by(in_stock_case, Product.rating_count.desc(), Product.price.asc())
            .limit(limit)
        )
        items = list((await db.execute(stmt)).scalars().all())

    # Pad with top-rated products from other categories when we have too few.
    if len(items) < 4:
        exclude = {product.id, *(p.id for p in items)}
        pad_stmt = (
            select(Product)
            .where(Product.is_active.is_(True), Product.id.notin_(exclude))
            .options(selectinload(Product.images))
            .order_by(Product.rating_count.desc(), Product.rating_avg.desc(), Product.price.asc())
            .limit(limit - len(items))
        )
        if product.category_id:
            pad_stmt = pad_stmt.where(or_(Product.category_id != product.category_id, Product.category_id.is_(None)))
        items = items + list((await db.execute(pad_stmt)).scalars().all())

    return items[:limit]


@router.get("/{slug}", response_model=ProductDetailOut)
async def get_product(slug: str, db: AsyncSession = Depends(get_db)):
    stmt = select(Product).where(Product.slug == slug, Product.is_active.is_(True)).options(selectinload(Product.images), selectinload(Product.variants))
    product = (await db.execute(stmt)).scalar_one_or_none()
    if not product:
        raise NotFound("Product not found")
    return product


@router.get("/{slug}/faqs")
async def product_faqs(slug: str, db: AsyncSession = Depends(get_db)):
    product = (await db.execute(select(Product).where(Product.slug == slug))).scalar_one_or_none()
    if not product:
        raise NotFound("Product not found")
    rows = (await db.execute(select(ProductFAQ).where(ProductFAQ.product_id == product.id).order_by(ProductFAQ.sort_order))).scalars().all()
    return [{"question": r.question, "answer": r.answer} for r in rows]
