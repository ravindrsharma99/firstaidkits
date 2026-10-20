"""Every catalogue entity must have the photography/illustration it references.

Catches the classic "seed points at a file nobody added" bug at CI time instead
of as a broken image on the storefront.
"""

from __future__ import annotations

import pathlib

import pytest

from app.seed import CATEGORIES, PRODUCTS, _slugify

PUBLIC = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "public" / "images"


def test_every_product_has_an_image():
    missing = [
        f"/images/products/{_slugify(name)}.jpg"
        for name, *_rest in PRODUCTS
        if not (PUBLIC / "products" / f"{_slugify(name)}.jpg").exists()
    ]
    assert missing == [], f"missing product images: {missing}"


def test_every_category_has_an_image():
    missing = [
        f"/images/categories/{slug}.jpg"
        for _name, slug in CATEGORIES
        if not (PUBLIC / "categories" / f"{slug}.jpg").exists()
    ]
    assert missing == [], f"missing category images: {missing}"


@pytest.mark.parametrize("name", ["hero.jpg", "emergency.jpg"])
def test_banner_images_exist(name: str):
    path = PUBLIC / name
    assert path.exists(), f"missing banner image: {path}"
    assert path.stat().st_size > 20_000, f"{name} looks like a placeholder ({path.stat().st_size} bytes)"
