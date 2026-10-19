"""Admin review moderation.

Approving/unapproving a review recomputes the product's aggregate rating so the
storefront badge and the catalogue filter stay truthful.
"""

from __future__ import annotations

from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import require_admin
from app.models.catalog import Product
from app.models.marketing import CustomerReview
from app.models.user import User
from app.modules.admin.common import audit

router = APIRouter(prefix="/admin", tags=["admin-reviews"])


async def _recompute_rating(db: AsyncSession, product_id: str) -> None:
    product = await db.get(Product, product_id)
    if not product:
        return
    row = (
        await db.execute(
            select(func.avg(CustomerReview.rating), func.count()).where(
                CustomerReview.product_id == product_id, CustomerReview.is_approved.is_(True)
            )
        )
    ).one()
    product.rating_avg = Decimal(str(round(float(row[0]), 2))) if row[0] is not None else Decimal("0.00")
    product.rating_count = int(row[1] or 0)


def _review_payload(review: CustomerReview, product_name: str | None, user_email: str | None) -> dict:
    return {
        "id": review.id,
        "product_id": review.product_id,
        "product_name": product_name,
        "user_id": review.user_id,
        "user_email": user_email,
        "rating": review.rating,
        "title": review.title,
        "body": review.body,
        "is_approved": review.is_approved,
        "is_verified_purchase": review.is_verified_purchase,
        "created_at": review.created_at.isoformat() if review.created_at else None,
    }


@router.get("/reviews")
async def list_reviews(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
    is_approved: bool | None = None,
    product_id: str | None = None,
    rating: int | None = Query(None, ge=1, le=5),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200),
):
    stmt = select(CustomerReview)
    if is_approved is not None:
        stmt = stmt.where(CustomerReview.is_approved.is_(is_approved))
    if product_id:
        stmt = stmt.where(CustomerReview.product_id == product_id)
    if rating:
        stmt = stmt.where(CustomerReview.rating == rating)

    stmt = stmt.order_by(CustomerReview.created_at.desc())
    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar() or 0
    reviews = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()

    product_ids = {r.product_id for r in reviews}
    user_ids = {r.user_id for r in reviews}
    products: dict[str, str] = {}
    emails: dict[str, str] = {}
    if product_ids:
        products = dict((await db.execute(select(Product.id, Product.name).where(Product.id.in_(product_ids)))).all())
    if user_ids:
        emails = dict((await db.execute(select(User.id, User.email).where(User.id.in_(user_ids)))).all())

    pending = (await db.execute(select(func.count()).select_from(CustomerReview).where(CustomerReview.is_approved.is_(False)))).scalar() or 0

    return {
        "items": [_review_payload(r, products.get(r.product_id), emails.get(r.user_id)) for r in reviews],
        "total": total,
        "pending_count": int(pending),
        "page": page,
        "page_size": page_size,
        "pages": (total + page_size - 1) // page_size if total else 0,
    }


@router.put("/reviews/{review_id}")
async def moderate_review(review_id: str, payload: dict, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    review = await db.get(CustomerReview, review_id)
    if not review:
        raise HTTPException(status_code=404, detail="Review not found")
    approved = (payload or {}).get("is_approved")
    if not isinstance(approved, bool):
        raise HTTPException(status_code=422, detail="is_approved must be a boolean")

    review.is_approved = approved
    await _recompute_rating(db, review.product_id)
    audit(db, admin, "moderate_review", "customer_review", review.id, f"is_approved={str(approved).lower()}")
    await db.flush()

    product = await db.get(Product, review.product_id)
    user = await db.get(User, review.user_id)
    return {
        **_review_payload(review, product.name if product else None, user.email if user else None),
        "product_rating_avg": str(product.rating_avg) if product else None,
        "product_rating_count": product.rating_count if product else None,
    }


@router.delete("/reviews/{review_id}", status_code=204)
async def delete_review(review_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    from fastapi import HTTPException

    review = await db.get(CustomerReview, review_id)
    if not review:
        raise HTTPException(status_code=404, detail="Review not found")
    product_id = review.product_id
    await db.delete(review)
    await db.flush()
    await _recompute_rating(db, product_id)
    audit(db, admin, "delete_review", "customer_review", review_id, f"product={product_id}")
    await db.flush()
    return None
