from uuid import uuid4

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import get_current_user
from app.core.exceptions import BadRequest, Forbidden, NotFound
from app.models.catalog import Product
from app.models.marketing import CustomerReview
from app.models.order import Order, OrderItem
from app.models.user import User
from app.schemas.common import Page

router = APIRouter(prefix="/reviews", tags=["reviews"])


@router.get("/product/{product_id}", response_model=Page[dict])
async def product_reviews(product_id: str, db: AsyncSession = Depends(get_db), page: int = Query(1, ge=1), page_size: int = Query(10, ge=1, le=50)):
    stmt = select(CustomerReview).where(CustomerReview.product_id == product_id, CustomerReview.is_approved.is_(True)).order_by(CustomerReview.created_at.desc())
    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar() or 0
    rows = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()
    return Page(items=[{"id": r.id, "rating": r.rating, "title": r.title, "body": r.body, "verified": r.is_verified_purchase, "created_at": r.created_at.isoformat()} for r in rows], total=total, page=page, page_size=page_size, pages=(total + page_size - 1) // page_size if total else 0)


@router.post("/product/{product_id}", status_code=201)
async def create_review(product_id: str, payload: dict, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    from app.core.exceptions import Forbidden
    from app.modules.settings.service import is_feature_enabled

    if not await is_feature_enabled(db, "reviews_enabled"):
        raise Forbidden("Product reviews are currently disabled.")
    rating = int(payload.get("rating", 0))
    if rating < 1 or rating > 5:
        raise BadRequest("Rating must be between 1 and 5")
    product = await db.get(Product, product_id)
    if not product:
        raise NotFound("Product not found")
    # Verified purchase if the user has a delivered order containing this product.
    verified = (
        await db.execute(
            select(func.count())
            .select_from(OrderItem)
            .join(Order, Order.id == OrderItem.order_id)
            .where(OrderItem.product_id == product_id, Order.user_id == user.id, Order.status == "delivered")
        )
    ).scalar() or 0
    existing = (await db.execute(select(CustomerReview).where(CustomerReview.product_id == product_id, CustomerReview.user_id == user.id))).scalar_one_or_none()
    if existing:
        raise Forbidden("You have already reviewed this product")
    review = CustomerReview(id=str(uuid4()), product_id=product_id, user_id=user.id, rating=rating, title=payload.get("title"), body=payload.get("body"), is_verified_purchase=verified > 0)
    db.add(review)
    # Recompute aggregate rating.
    agg = (await db.execute(select(func.avg(CustomerReview.rating), func.count()).where(CustomerReview.product_id == product_id, CustomerReview.is_approved.is_(True)))).one()
    if agg[0] is not None:
        from decimal import Decimal

        product.rating_avg = Decimal(str(round(float(agg[0]), 2)))
        product.rating_count = agg[1]
    await db.flush()
    return {"id": review.id, "verified": review.is_verified_purchase}
