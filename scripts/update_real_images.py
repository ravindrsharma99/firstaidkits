#!/usr/bin/env python3
"""Point the live catalogue at the generated .jpg photography.

The seed file already uses the new paths for fresh installs; this updates an
existing database (products keep exactly one primary image, categories and the
home banner are switched in place).

Run from the repo root with the backend venv:
    backend/.venv/bin/python scripts/update_real_images.py
"""

from __future__ import annotations

import asyncio
import pathlib
import sys
from uuid import uuid4

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "backend"))

from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.catalog import Category, Product, ProductImage
from app.models.marketing import Banner

IMG_DIR = pathlib.Path(__file__).resolve().parents[1] / "frontend" / "public" / "images"


async def main() -> None:
    products_changed = 0
    products_missing = 0
    images_added = 0
    categories_changed = 0
    banners_changed = 0

    async with AsyncSessionLocal() as db:
        for product in (await db.execute(select(Product))).scalars().all():
            local = f"/images/products/{product.slug}.jpg"
            if not (IMG_DIR / "products" / f"{product.slug}.jpg").exists():
                products_missing += 1
                continue
            current = [img for img in product.images]
            if current:
                for img in current:
                    if img.url != local:
                        img.url = local
                        img.alt_text = product.name
                        products_changed += 1
            else:
                db.add(ProductImage(id=str(uuid4()), product_id=product.id, url=local, alt_text=product.name))
                images_added += 1

        for category in (await db.execute(select(Category))).scalars().all():
            local = f"/images/categories/{category.slug}.jpg"
            if (IMG_DIR / "categories" / f"{category.slug}.jpg").exists() and category.image_url != local:
                category.image_url = local
                categories_changed += 1

        for banner in (await db.execute(select(Banner))).scalars().all():
            if banner.placement == "home_hero" and (IMG_DIR / "hero.jpg").exists():
                if banner.image_url != "/images/hero.jpg":
                    banner.image_url = "/images/hero.jpg"
                    banners_changed += 1

        await db.commit()

    print(
        f"products updated: {products_changed} (new images: {images_added}, "
        f"missing files: {products_missing})"
    )
    print(f"categories updated: {categories_changed}")
    print(f"banners updated: {banners_changed}")


if __name__ == "__main__":
    asyncio.run(main())
