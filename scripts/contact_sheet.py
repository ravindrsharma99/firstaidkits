#!/usr/bin/env python3
"""Build a labelled contact sheet of the catalogue imagery for visual QA.

    backend/.venv/bin/python scripts/contact_sheet.py            # all products
    backend/.venv/bin/python scripts/contact_sheet.py --kind categories --out /tmp/cats.jpg
"""

from __future__ import annotations

import argparse
import pathlib

from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parents[1]
IMG = ROOT / "frontend" / "public" / "images"

THUMB = 220
LABEL_H = 26
COLUMNS = 6


def _font(size: int = 12):
    for candidate in ("/System/Library/Fonts/Supplemental/Arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        if pathlib.Path(candidate).exists():
            return ImageFont.truetype(candidate, size)
    return ImageFont.load_default()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--kind", default="products", choices=["products", "categories"])
    parser.add_argument("--out", default="/tmp/firstaidpro-contact-sheet.jpg")
    args = parser.parse_args()

    paths = sorted((IMG / args.kind).glob("*.jpg"))
    if not paths:
        raise SystemExit(f"no jpg images in {IMG / args.kind}")

    rows = (len(paths) + COLUMNS - 1) // COLUMNS
    sheet = Image.new("RGB", (COLUMNS * THUMB, rows * (THUMB + LABEL_H)), (245, 245, 245))
    draw = ImageDraw.Draw(sheet)
    font = _font(11)

    for index, path in enumerate(paths):
        row, column = divmod(index, COLUMNS)
        x = column * THUMB
        y = row * (THUMB + LABEL_H)
        with Image.open(path) as img:
            img = img.convert("RGB")
            img.thumbnail((THUMB - 8, THUMB - 8))
            sheet.paste(img, (x + (THUMB - img.width) // 2, y + (THUMB - img.height) // 2))
        label = path.stem[:31]
        draw.text((x + 6, y + THUMB + 4), label, fill=(30, 30, 30), font=font)

    sheet.save(args.out, "JPEG", quality=88)
    print(f"{len(paths)} images -> {args.out} ({sheet.width}x{sheet.height})")


if __name__ == "__main__":
    main()
