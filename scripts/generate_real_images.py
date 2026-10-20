#!/usr/bin/env python3
"""Generate photorealistic product/category imagery for FirstAid Pro.

The Pollinations free tier allows one image every 45 seconds per IP, so this
script paces itself, retries with the server's ``Retry after`` hint and is
resumable (existing files are skipped unless --force). The provider stamps a
small logo into the bottom-right corner, which is cropped off afterwards.

Usage (from the repo root):
    backend/.venv/bin/python scripts/generate_real_images.py
    backend/.venv/bin/python scripts/generate_real_images.py --only products
    backend/.venv/bin/python scripts/generate_real_images.py --only hero --force

Requires Pillow (already in backend/requirements.txt).
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[1]
IMG_DIR = ROOT / "frontend" / "public" / "images"

BASE = "https://image.pollinations.ai/prompt/"
STYLE = (
    "professional e-commerce product photography, pure white seamless background, "
    "soft diffused studio lighting, gentle realistic shadow, centered composition, "
    "sharp focus, high detail, catalog photo, no people, no text, no watermark, no logo"
)

# slug -> (prompt subject, seed)
PRODUCTS: dict[str, tuple[str, int]] = {
    "basic-home-first-aid-kit-40-items": (
        "an open compact red plastic first-aid case with a white cross symbol, neatly packed with "
        "beige adhesive plasters, rolled gauze, a small scissors and antiseptic wipes",
        1101,
    ),
    "premium-home-first-aid-kit-80-items": (
        "a large open first-aid hard case with two trays pulled out, filled with bandages, gauze pads, "
        "a digital thermometer, tape and medical scissors",
        1102,
    ),
    "family-and-child-safety-kit": (
        "a small red zippered first-aid pouch with a white cross, open and showing colourful children's "
        "plasters, antiseptic wipes and a small thermometer",
        1103,
    ),
    "office-first-aid-kit-25-person": (
        "a white metal wall-mounted first-aid cabinet with its door open, shelves holding boxes of "
        "plasters, gauze, nitrile gloves and a checklist",
        1104,
    ),
    "office-first-aid-kit-50-person": (
        "a large white first-aid wall cabinet open and fully stocked with bandages, gauze, gloves, "
        "an eyewash bottle and burn dressings",
        1105,
    ),
    "travel-first-aid-kit-compact": (
        "a small red zippered travel first-aid pouch with a white cross, open with plasters, "
        "antiseptic sachets and a tiny scissors inside",
        1106,
    ),
    "car-and-vehicle-emergency-kit": (
        "a black car emergency kit bag with an orange reflective warning triangle, a small torch and "
        "a hi-vis vest arranged beside it",
        1107,
    ),
    "industrial-safety-first-aid-kit": (
        "a large green industrial first-aid box with a white cross, open showing burn gel, an eyewash "
        "bottle, protective gloves and bandages",
        1108,
    ),
    "school-first-aid-kit-classroom": (
        "a white classroom first-aid box with a red cross, open with plasters, gauze pads and a small "
        "booklet, on a light wooden desk",
        1109,
    ),
    "sports-first-aid-kit-team": (
        "a red sports first-aid bag open with instant cold packs, cream crepe bandages, sports tape "
        "and bandage scissors",
        1110,
    ),
    "camping-and-outdoor-emergency-kit": (
        "a waterproof first-aid dry bag with a folded silver emergency blanket, a whistle and bandages "
        "beside it on weathered wood",
        1111,
    ),
    "disaster-preparedness-kit-72-hour": (
        "a large emergency preparedness backpack with water bottles, a torch, ration bars and a "
        "first-aid pouch arranged in front of it",
        1112,
    ),
    "workplace-safety-kit-heavy": (
        "a workplace safety station with a wall-mounted white case, an eyewash bottle, burn treatment "
        "kit, nitrile gloves and bandages",
        1113,
    ),
    "home-kit-refill-pack": (
        "a flat lay of first-aid refill supplies: stacks of beige plasters, white gauze pads, "
        "antiseptic wipes and a roll of surgical tape in clear packaging",
        1114,
    ),
    "sterile-gauze-swabs-pack-of-20": (
        "a neat stack of individually wrapped white sterile gauze pads in clear plastic packaging",
        1115,
    ),
    "adhesive-bandages-assorted-100-ct": (
        "a pile of beige adhesive plasters in several sizes, fanned out neatly on a white surface",
        1116,
    ),
    "digital-thermometer": (
        "a slim white digital fever thermometer with a pointed silver metal tip and a small LCD screen, "
        "lying diagonally on a white surface, close-up",
        1117,
    ),
    "antiseptic-liquid-100ml": (
        "a clear amber plastic bottle with a white flip cap and a blank white label, antiseptic solution, "
        "standing upright with a few cotton pads beside it",
        1118,
    ),
    "crepe-bandage-10cm": (
        "a rolled cream-coloured elastic crepe bandage with a small metal clip, neatly rolled",
        1119,
    ),
    "emergency-mylar-blanket": (
        "a folded silver reflective emergency foil blanket with one corner unfolded, metallic crinkled "
        "surface",
        1120,
    ),
    "burn-gel-sachet-pack-of-6": (
        "six small white and teal foil sachets of burn gel in two rows, one sachet squeezed with clear "
        "gel on the surface",
        1121,
    ),
    "n95-respirator-mask-pack-of-5": (
        "five white cup-shaped N95 respirator masks stacked, showing the elastic straps",
        1122,
    ),
    "disposable-gloves-nitrile-pair": (
        "a pair of light blue nitrile examination gloves neatly laid out and slightly overlapping",
        1123,
    ),
    "pocket-cpr-mask-with-filter": (
        "a compact round CPR pocket mask with a one-way filter valve inside a small green semi-transparent "
        "plastic case",
        1124,
    ),
    "glucose-tablets-tube-of-10": (
        "a small white plastic tube with an orange cap, round orange glucose tablets spilling out",
        1125,
    ),
    "sterile-saline-eyewash-250ml": (
        "a clear plastic squeeze bottle with a blue cap filled with saline solution, blank label",
        1126,
    ),
    "emergency-first-aid-manual": (
        "a closed paperback booklet with a plain solid red cover and a simple white cross symbol",
        1127,
    ),
    "tourniquet-windlass-type": (
        "a black tactical windlass tourniquet with a red tab, webbing strap, plastic buckle and "
        "windlass rod, laid flat",
        1128,
    ),
    "splint-roll-mouldable": (
        "a beige foam mouldable splint roll partially unrolled, showing the flexible metal core",
        1129,
    ),
}

# slug -> (prompt subject, seed)
CATEGORIES: dict[str, tuple[str, int]] = {
    "home-first-aid-kits": ("a home first-aid kit open on a bright kitchen counter with bandages and gauze", 2101),
    "office-first-aid-kits": ("a first-aid cabinet mounted on a clean modern office wall", 2102),
    "travel-first-aid-kits": ("a compact first-aid pouch next to a passport and sunglasses on a suitcase", 2103),
    "car-vehicle-first-aid-kits": ("a car emergency kit and warning triangle in the open boot of a car", 2104),
    "industrial-first-aid-kits": ("an industrial first-aid station with safety gear in a factory workshop", 2105),
    "school-first-aid-kits": ("a school first-aid box on a classroom desk with books in the background", 2106),
    "sports-first-aid-kits": ("a sports first-aid bag beside a football on a pitch sideline", 2107),
    "camping-outdoor-kits": ("a camping first-aid kit and a backpack in a forest campsite", 2108),
    "emergency-disaster-kits": ("an emergency preparedness kit with a torch, water and a first-aid box", 2109),
    "workplace-safety-kits": ("a workplace safety station with gloves, eyewash and a first-aid box", 2110),
    "family-child-safety-kits": ("family first-aid supplies with child-friendly plasters on a light table", 2111),
    "first-aid-kit-refills": ("a flat lay of first-aid refill supplies: bandages, gauze and wipes", 2112),
    "individual-medical-supplies": ("a flat lay of individual medical supplies: thermometer, bandages, saline", 2113),
}

SPECIALS: dict[str, tuple[str, tuple[int, int], int]] = {
    "hero": (
        "wide flat lay of first-aid supplies on a soft off-white surface: an open red first-aid case, "
        "rolled bandages, gauze pads, plasters, a thermometer and scissors, generous empty copy space "
        "on the left side, top-down view",
        (1600, 900),
        3101,
    ),
    "emergency": (
        "an open first-aid kit on a wooden table in a warm home interior, soft evening window light, "
        "shallow depth of field, calm and reassuring mood",
        (1200, 700),
        3102,
    ),
}

MIN_INTERVAL = 47.0  # seconds between request starts (free tier: 1 / 45s)
RETRIES = 8


def _fetch(url: str, timeout: int = 300) -> tuple[bytes, str]:
    request = urllib.request.Request(url, headers={"User-Agent": "FirstAidPro-image-gen/1.0"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read(), response.headers.get_content_type()


def _generate(prompt: str, width: int, height: int, seed: int) -> bytes:
    query = urllib.parse.urlencode(
        {
            "width": width,
            "height": height,
            "model": "flux",
            "nologo": "true",
            "safe": "true",
            "seed": seed,
        }
    )
    url = f"{BASE}{urllib.parse.quote(prompt)}?{query}"
    last_error = "unknown error"
    for attempt in range(1, RETRIES + 1):
        try:
            body, content_type = _fetch(url)
            if content_type.startswith("image/"):
                return body
            # The free tier answers 402 with a JSON body when it is cooling down.
            try:
                payload = json.loads(body)
                last_error = payload.get("error", {}).get("message", str(payload))[:200]
            except json.JSONDecodeError:
                last_error = body[:200].decode("utf-8", "ignore")
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            try:
                last_error = json.loads(raw).get("error", {}).get("message", "")[:200]
            except Exception:
                last_error = f"HTTP {exc.code}: {raw[:120]!r}"
        except Exception as exc:  # network hiccup
            last_error = str(exc)
        wait = 50
        match = re.search(r"Retry after (\d+)s", last_error or "")
        if match:
            wait = int(match.group(1)) + 3
        print(f"    retry {attempt}/{RETRIES} in {wait}s ({last_error})", flush=True)
        time.sleep(wait)
    raise RuntimeError(f"Could not generate image: {last_error}")


def _save(body: bytes, dest: pathlib.Path, crop_bottom: int) -> tuple[int, int]:
    tmp = dest.with_suffix(".part")
    tmp.write_bytes(body)
    with Image.open(tmp) as img:
        img = img.convert("RGB")
        width, height = img.size
        crop = min(crop_bottom, height // 8)
        img = img.crop((0, 0, width, height - crop))
        img.save(dest, "JPEG", quality=88, optimize=True, progressive=True)
    tmp.unlink(missing_ok=True)
    return Image.open(dest).size


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", choices=["products", "categories", "specials", "all"], default="all")
    parser.add_argument("--force", action="store_true", help="regenerate existing files")
    parser.add_argument("--interval", type=float, default=MIN_INTERVAL)
    args = parser.parse_args()

    jobs: list[tuple[pathlib.Path, str, int, int, int, int]] = []
    if args.only in ("products", "all"):
        for slug, (subject, seed) in PRODUCTS.items():
            jobs.append(
                (IMG_DIR / "products" / f"{slug}.jpg", subject, 1024, 1024, seed, 66)
            )
    if args.only in ("categories", "all"):
        for slug, (subject, seed) in CATEGORIES.items():
            jobs.append(
                (IMG_DIR / "categories" / f"{slug}.jpg", subject, 1200, 750, seed, 66)
            )
    if args.only in ("specials", "all"):
        for name, (subject, (width, height), seed) in SPECIALS.items():
            jobs.append((IMG_DIR / f"{name}.jpg", subject, width, height, seed, 66))

    pending = [job for job in jobs if args.force or not job[0].exists()]
    print(f"{len(pending)} of {len(jobs)} images to generate", flush=True)
    failures: list[tuple[pathlib.Path, str]] = []
    last_started = 0.0

    for index, (dest, subject, width, height, seed, crop) in enumerate(pending, start=1):
        dest.parent.mkdir(parents=True, exist_ok=True)
        gap = time.monotonic() - last_started
        if gap < args.interval:
            time.sleep(args.interval - gap)
        prompt = f"{subject}, {STYLE}"
        print(f"[{index}/{len(pending)}] {dest.relative_to(ROOT)}", flush=True)
        last_started = time.monotonic()
        try:
            body = _generate(prompt, width, height, seed)
            size = _save(body, dest, crop)
            print(f"    saved {size[0]}x{size[1]} ({dest.stat().st_size // 1024} KB)", flush=True)
        except Exception as exc:
            print(f"    FAILED: {exc}", flush=True)
            failures.append((dest, str(exc)))

    if failures:
        print("\nFailures (rerun the same command to retry only missing files):", flush=True)
        for dest, error in failures:
            print(f"  - {dest.relative_to(ROOT)}: {error}", flush=True)
        return 1
    print("\nAll images generated.", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
