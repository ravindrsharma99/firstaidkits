#!/usr/bin/env python3
"""One-off: point live product/category/banner image URLs at the local SVGs.

Run from the backend directory so `app` imports resolve:
  cd firstaid-pro/backend && .venv/bin/python ../scripts/update_image_urls.py
"""

from __future__ import annotations

import asyncio
import pathlib
import sys
from uuid import uuid4

# Allow running as `backend/.venv/bin/python ../scripts/update_image_urls.py`
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "backend"))

from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.catalog import Category, Product, ProductImage
from app.models.marketing import Banner


async def main() -> None:
    products_touched = 0
    images_updated = 0
    images_created = 0
    cats_updated = 0
    banners_updated = 0

    async with AsyncSessionLocal() as db:
        products = (await db.execute(select(Product))).scalars().all()
        for p in products:
            url = f"/images/products/{p.slug}.svg"
            imgs = list(p.images)
            touched = False
            if not imgs:
                db.add(ProductImage(id=str(uuid4()), product_id=p.id, url=url, alt_text=p.name))
                images_created += 1
                touched = True
            else:
                for i, img in enumerate(imgs):
                    if img.url != url and (i == 0 or "picsum" in (img.url or "")):
                        img.url = url
                        images_updated += 1
                        touched = True
            if touched:
                products_touched += 1

        cats = (await db.execute(select(Category))).scalars().all()
        for c in cats:
            url = f"/images/categories/{c.slug}.svg"
            if c.image_url != url:
                c.image_url = url
                cats_updated += 1

        banners = (await db.execute(select(Banner).where(Banner.placement == "home_hero"))).scalars().all()
        for b in banners:
            if b.image_url != "/images/hero.svg":
                b.image_url = "/images/hero.svg"
                banners_updated += 1

        await db.commit()

    print(f"Products touched:        {products_touched}")
    print(f"ProductImage updated:    {images_updated}")
    print(f"ProductImage created:    {images_created}")
    print(f"Category updated:        {cats_updated}")
    print(f"Banner (home_hero) updated: {banners_updated}")


if __name__ == "__main__":
    asyncio.run(main())
