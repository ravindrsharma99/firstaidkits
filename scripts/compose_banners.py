#!/usr/bin/env python3
"""Compose the home banners from the generated product photography.

The AI product shots have clean white backgrounds, so they are placed as rounded
"cards" with soft shadows on a branded gradient — sharp at any size, unlike
upscaling a 768px render to a 1600px banner.

    backend/.venv/bin/python scripts/compose_banners.py
"""

from __future__ import annotations

import pathlib

from PIL import Image, ImageDraw, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parents[1]
IMG = ROOT / "frontend" / "public" / "images"


def _vertical_gradient(size, top, bottom) -> Image.Image:
    canvas = Image.new("RGB", size, top)
    draw = ImageDraw.Draw(canvas)
    width, height = size
    for y in range(height):
        t = y / max(1, height - 1)
        colour = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
        draw.line([(0, y), (width, y)], fill=colour)
    return canvas


def _rounded_tile(path: pathlib.Path, size: int, radius: int = 28) -> Image.Image:
    with Image.open(path) as img:
        img = img.convert("RGB")
        img = img.resize((size, size), Image.LANCZOS)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size, size], radius=radius, fill=255)
    tile = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    tile.paste(img, (0, 0), mask)
    return tile


def _shadow(canvas: Image.Image, box, blur: int = 26, opacity: int = 90) -> None:
    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).rounded_rectangle(box, radius=30, fill=(15, 23, 42, opacity))
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(blur)))


def _glow(canvas: Image.Image, centre, radius: int, colour) -> None:
    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).ellipse(
        [centre[0] - radius, centre[1] - radius, centre[0] + radius, centre[1] + radius],
        fill=colour,
    )
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(radius // 2)))


def _require(name: str) -> pathlib.Path:
    path = IMG / name
    if not path.exists():
        raise SystemExit(f"missing source image: {path}")
    return path


def _first(*names: str) -> pathlib.Path:
    """First available image, so banners can be built while generation runs."""
    for name in names:
        path = IMG / name
        if path.exists():
            return path
    raise SystemExit(f"none of these images exist yet: {', '.join(names)}")


def compose_hero() -> None:
    canvas = _vertical_gradient((1600, 900), (238, 244, 255), (214, 231, 255)).convert("RGBA")
    _glow(canvas, (1040, 300), 420, (255, 255, 255, 160))
    _glow(canvas, (320, 760), 320, (20, 184, 166, 40))

    big = _rounded_tile(
        _first(
            "products/premium-home-first-aid-kit-80-items.jpg",
            "products/basic-home-first-aid-kit-40-items.jpg",
        ),
        560,
    )
    tall = _rounded_tile(
        _first("products/digital-thermometer.jpg", "products/travel-first-aid-kit-compact.jpg"), 280
    )
    small = _rounded_tile(
        _first(
            "products/school-first-aid-kit-classroom.jpg",
            "products/sports-first-aid-kit-team.jpg",
            "products/travel-first-aid-kit-compact.jpg",
        ),
        280,
    )

    positions = {
        "big": (730, 170),
        "tall": (450, 120),
        "small": (450, 500),
    }
    for key, (x, y) in positions.items():
        size = 560 if key == "big" else 280
        _shadow(canvas, [x + 10, y + 22, x + size + 10, y + size + 22])

    canvas.alpha_composite(tall, positions["tall"])
    canvas.alpha_composite(small, positions["small"])
    canvas.alpha_composite(big, positions["big"])

    canvas.convert("RGB").save(IMG / "hero.jpg", "JPEG", quality=90, optimize=True, progressive=True)
    print("wrote hero.jpg")


def compose_emergency() -> None:
    canvas = _vertical_gradient((1200, 700), (12, 34, 58), (15, 42, 74)).convert("RGBA")
    _glow(canvas, (930, 200), 320, (20, 184, 166, 60))
    _glow(canvas, (300, 620), 260, (239, 68, 68, 40))

    main = _rounded_tile(
        _first(
            "products/disaster-preparedness-kit-72-hour.jpg",
            "products/camping-and-outdoor-emergency-kit.jpg",
        ),
        420,
    )
    side = _rounded_tile(
        _first(
            "products/emergency-mylar-blanket.jpg",
            "products/car-and-vehicle-emergency-kit.jpg",
            "products/industrial-safety-first-aid-kit.jpg",
        ),
        230,
    )

    _shadow(canvas, [610, 150, 1050, 590], blur=30, opacity=120)
    _shadow(canvas, [450, 430, 700, 680], blur=24, opacity=120)
    canvas.alpha_composite(main, (630, 140))
    canvas.alpha_composite(side, (460, 420))

    canvas.convert("RGB").save(IMG / "emergency.jpg", "JPEG", quality=90, optimize=True, progressive=True)
    print("wrote emergency.jpg")


if __name__ == "__main__":
    compose_hero()
    compose_emergency()
