#!/usr/bin/env python3
"""Generate cohesive SVG illustrations for FirstAid Pro (stdlib only).

Outputs (under frontend/public/images):
  products/<slug>.svg     600x600  one per seeded product
  categories/<slug>.svg   800x500  one per seeded category
  hero.svg                1600x900
  emergency.svg           1200x700

Run:  python3 scripts/generate_images.py
"""

from __future__ import annotations

import ast
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[1]
SEED_PATH = ROOT / "backend" / "app" / "seed.py"
IMG_DIR = ROOT / "frontend" / "public" / "images"

FONT = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"

DEFS_COMMON = (
    '<filter id="soft" x="-40%" y="-40%" width="180%" height="180%">'
    '<feDropShadow dx="0" dy="14" stdDeviation="16" flood-color="#0f172a" flood-opacity="0.22"/></filter>'
    '<filter id="soft2" x="-40%" y="-40%" width="180%" height="180%">'
    '<feDropShadow dx="0" dy="6" stdDeviation="9" flood-color="#0f172a" flood-opacity="0.20"/></filter>'
    '<filter id="blur1" x="-50%" y="-80%" width="200%" height="260%">'
    '<feGaussianBlur stdDeviation="18"/></filter>'
    '<filter id="blur2" x="-50%" y="-50%" width="200%" height="200%">'
    '<feGaussianBlur stdDeviation="26"/></filter>'
)

PALETTES = {
    "blue":   dict(bg1="#eef4ff", bg2="#d7e6ff", main="#2563eb", dark="#1d4ed8", deep="#1e40af", light="#93c5fd", accent="#14b8a6"),
    "teal":   dict(bg1="#e7faf6", bg2="#c3f0e6", main="#14b8a6", dark="#0d9488", deep="#0f766e", light="#5eead4", accent="#2563eb"),
    "indigo": dict(bg1="#eef0ff", bg2="#dee1ff", main="#4f46e5", dark="#4338ca", deep="#3730a3", light="#a5b4fc", accent="#f59e0b"),
    "red":    dict(bg1="#ffefef", bg2="#ffdddd", main="#ef4444", dark="#dc2626", deep="#b91c1c", light="#fca5a5", accent="#1e40af"),
    "amber":  dict(bg1="#fff5e7", bg2="#ffe7c6", main="#f59e0b", dark="#d97706", deep="#b45309", light="#fcd34d", accent="#ef4444"),
    "green":  dict(bg1="#eafaf0", bg2="#d1f4de", main="#16a34a", dark="#15803d", deep="#166534", light="#86efac", accent="#0d9488"),
    "forest": dict(bg1="#f2f8e7", bg2="#ddefc7", main="#65a30d", dark="#4d7c0f", deep="#3f6212", light="#bef264", accent="#0d9488"),
    "coral":  dict(bg1="#fff1ec", bg2="#ffe0d4", main="#f97362", dark="#ea5f4e", deep="#c2410c", light="#fdba8c", accent="#2563eb"),
    "sky":    dict(bg1="#eaf7ff", bg2="#d0eeff", main="#0ea5e9", dark="#0284c7", deep="#0369a1", light="#7dd3fc", accent="#2563eb"),
    "night":  dict(bg1="#17304e", bg2="#122740", main="#e2e8f0", dark="#f8fafc", deep="#94a3b8", light="#f1f5f9",
                   accent="#ef4444", onbody="#ef4444"),
}


# ---------------------------------------------------------------- primitives

def n(v) -> str:
    s = f"{float(v):.2f}".rstrip("0").rstrip(".")
    return s if s not in ("-0", "") else "0"


def rr(x, y, w, h, r, fill, extra=""):
    r = max(0, min(r, w / 2, h / 2))
    e = f" {extra}" if extra else ""
    return f'<rect x="{n(x)}" y="{n(y)}" width="{n(w)}" height="{n(h)}" rx="{n(r)}" fill="{fill}"{e}/>'


def circle(cx, cy, r, fill, extra=""):
    e = f" {extra}" if extra else ""
    return f'<circle cx="{n(cx)}" cy="{n(cy)}" r="{n(r)}" fill="{fill}"{e}/>'


def ellipse(cx, cy, rx, ry, fill, extra=""):
    e = f" {extra}" if extra else ""
    return f'<ellipse cx="{n(cx)}" cy="{n(cy)}" rx="{n(rx)}" ry="{n(ry)}" fill="{fill}"{e}/>'


def path(d, fill="none", extra=""):
    e = f" {extra}" if extra else ""
    return f'<path d="{d}" fill="{fill}"{e}/>'


def stroke_path(d, stroke, w, extra=""):
    e = f" {extra}" if extra else ""
    return f'<path d="{d}" fill="none" stroke="{stroke}" stroke-width="{n(w)}"{e}/>'


def esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def text_el(x, y, s, size, fill, weight=700, anchor="middle", extra=""):
    e = f" {extra}" if extra else ""
    return (
        f'<text x="{n(x)}" y="{n(y)}" font-family="{FONT}" font-size="{n(size)}" '
        f'font-weight="{weight}" fill="{fill}" text-anchor="{anchor}"{e}>{esc(s)}</text>'
    )


def cross(cx, cy, size, thick, fill, opacity=None):
    o = f' opacity="{opacity}"' if opacity is not None else ""
    h, t = size / 2, thick / 2
    r = max(2, thick * 0.22)
    return rr(cx - t, cy - h, thick, size, r, fill, o.strip()) + rr(cx - h, cy - t, size, thick, r, fill, o.strip())


def cross_badge(cx, cy, r, mark_fill, bg="#ffffff"):
    """White circular badge with a medical cross — recurring motif."""
    return (
        f'<g filter="url(#soft2)">{circle(cx, cy, r, bg)}</g>'
        + cross(cx, cy, r * 1.05, r * 0.38, mark_fill)
    )


def sparkle(cx, cy, s, fill="#ffffff", opacity=0.9):
    d = (f"M {n(cx)} {n(cy - s)} Q {n(cx + s * 0.18)} {n(cy - s * 0.18)} {n(cx + s)} {n(cy)} "
         f"Q {n(cx + s * 0.18)} {n(cy + s * 0.18)} {n(cx)} {n(cy + s)} "
         f"Q {n(cx - s * 0.18)} {n(cy + s * 0.18)} {n(cx - s)} {n(cy)} "
         f"Q {n(cx - s * 0.18)} {n(cy - s * 0.18)} {n(cx)} {n(cy - s)} Z")
    return path(d, fill, f'opacity="{opacity}"')


def heart_path(cx, cy, s):
    d = (f"M {n(cx)} {n(cy + 0.9 * s)} "
         f"C {n(cx - 1.5 * s)} {n(cy - 0.1 * s)} {n(cx - 1.05 * s)} {n(cy - 1.1 * s)} {n(cx - 0.45 * s)} {n(cy - 0.75 * s)} "
         f"C {n(cx - 0.15 * s)} {n(cy - 0.55 * s)} {n(cx)} {n(cy - 0.3 * s)} {n(cx)} {n(cy - 0.15 * s)} "
         f"C {n(cx)} {n(cy - 0.3 * s)} {n(cx + 0.15 * s)} {n(cy - 0.55 * s)} {n(cx + 0.45 * s)} {n(cy - 0.75 * s)} "
         f"C {n(cx + 1.05 * s)} {n(cy - 1.1 * s)} {n(cx + 1.5 * s)} {n(cy - 0.1 * s)} {n(cx)} {n(cy + 0.9 * s)} Z")
    return d


def brand_chip(brand, mark_fill, y=506):
    size = 21
    tw = len(brand) * size * 0.60
    w = 52 + tw + 24
    x = 300 - w / 2
    return (
        f'<g filter="url(#soft2)">{rr(x, y, w, 46, 23, "#ffffff")}</g>'
        + cross(x + 27, y + 23, 19, 7, mark_fill)
        + text_el(x + 46, y + 30, brand, size, mark_fill, weight=800, anchor="start", extra='letter-spacing="0.4"')
    )


def label_pill(cx, y, h, label, mark_fill, size=38):
    tw = len(label) * size * 0.58
    w = tw + 96
    x = cx - w / 2
    return (
        f'<g filter="url(#soft2)">{rr(x, y, w, h, h / 2, "#ffffff")}</g>'
        + cross(x + 40, y + h / 2, 30, 11, mark_fill)
        + text_el(x + 66, y + h / 2 + size * 0.36, label, size, "#0f172a", weight=800, anchor="start")
    )


def doc(w, h, body, defs="", label=""):
    aria = f' role="img" aria-label="{esc(label)}"' if label else ""
    # Next.js image optimizer sniffs `<?xml` to recognise SVG — keep this prologue.
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" '
        f'viewBox="0 0 {w} {h}" preserveAspectRatio="xMidYMid meet"{aria}>\n'
        f"<defs>{DEFS_COMMON}{defs}</defs>\n{body}\n</svg>\n"
    )


def bg_gradient(gid, c1, c2):
    return (f'<linearGradient id="{gid}" x1="0" y1="0" x2="1" y2="1">'
            f'<stop offset="0" stop-color="{c1}"/><stop offset="1" stop-color="{c2}"/></linearGradient>')


def ground(cx, cy, rx, ry=26, opacity=0.13):
    return ellipse(cx, cy, rx, ry, "#0f172a", f'opacity="{opacity}" filter="url(#blur1)"')


# ------------------------------------------------------- product renderers
# Every renderer draws centred on (0,0), roughly within ±170 x (-170..150).

def draw_kit_box(st, p):
    on = p.get("onbody", "#ffffff")
    o = [stroke_path("M -48 -116 a 48 44 0 0 1 96 0", p["deep"], 22, 'stroke-linecap="round"'),
         rr(-150, -74, 300, 196, 30, p["main"]),
         rr(-142, -112, 284, 14, 7, "#ffffff", 'opacity="0.25"'),
         rr(116, -60, 16, 168, 8, "#ffffff", 'opacity="0.14"')]
    if st == "child":
        o = [stroke_path("M -48 -116 a 48 44 0 0 1 96 0", p["deep"], 22, 'stroke-linecap="round"'),
             rr(-152, -74, 304, 196, 44, p["main"]),
             rr(-144, -112, 288, 14, 7, "#ffffff", 'opacity="0.25"')]
    o += [rr(-160, -122, 320, 76, 26, p["dark"]),
          rr(-104, -66, 52, 44, 10, "#eef2f7"), rr(52, -66, 52, 44, 10, "#eef2f7"),
          rr(-96, -50, 36, 8, 4, p["deep"], 'opacity="0.5"'),
          rr(60, -50, 36, 8, 4, p["deep"], 'opacity="0.5"'),
          rr(-118, 112, 56, 18, 9, p["deep"]), rr(62, 112, 56, 18, 9, p["deep"]),
          cross(0, 24, 92, 32, on)]
    if st == "premium":
        o += [rr(-150, 82, 300, 20, 10, p["accent"], 'opacity="0.9"'),
              circle(-108, -84, 15, "#ffffff", 'opacity="0.55"'),
              circle(108, -84, 15, "#ffffff", 'opacity="0.55"')]
    if st == "child":
        o += [path(heart_path(-106, -84, 17), "#ffffff", 'opacity="0.85"'),
              circle(106, -84, 15, "#fbbf24")]
    return "".join(o)


def draw_cabinet(st, p):
    o = [rr(-74, -168, 44, 26, 10, p["deep"]), rr(30, -168, 44, 26, 10, p["deep"]),
         rr(-154, -150, 308, 300, 26, p["dark"]),
         rr(-142, -138, 284, 276, 20, "#f8fafc"),
         '<path d="M -142 -118 a 20 20 0 0 1 20 -20 h 244 a 20 20 0 0 1 20 20 v 58 h -284 z" fill="%s"/>' % p["main"],
         cross(0, -112, 36, 13, p.get("onbody", "#ffffff")),
         rr(-150, -96, 14, 44, 7, "#94a3b8"), rr(-150, 34, 14, 44, 7, "#94a3b8"),
         rr(102, -6, 14, 96, 7, p["deep"]),
         cross(16, 44, 96, 34, p["main"]),
         rr(-40, 112, 96, 10, 5, "#cbd5e1")]
    if st == "safety":
        o += [rr(-142, 92, 284, 16, 0, p["accent"], 'opacity="0.95"')]
    if st == "school":
        o = o[:-1] + [circle(-34, 118, 11, "#f59e0b"), circle(0, 118, 11, "#ef4444"), circle(34, 118, 11, "#14b8a6")]
    return "".join(o)


def draw_pouch(st, p):
    on = p.get("onbody", "#ffffff")
    defs = f'<defs><clipPath id="pclip{st}">{rr(-146, -86, 292, 196, 42, "#fff")}</clipPath></defs>'
    o = [defs,
         stroke_path("M -40 -84 a 40 34 0 0 1 80 0", p["deep"], 18, 'stroke-linecap="round"'),
         rr(-146, -86, 292, 196, 42, p["main"]),
         f'<g clip-path="url(#pclip{st})">',
         rr(-146, 46, 292, 64, 0, p["dark"], 'opacity="0.5"')]
    if st == "sports":
        o += [rr(-180, -20, 40, 260, 0, p["accent"], 'opacity="0.85" transform="rotate(24 0 40)"'),
              rr(-70, -20, 26, 260, 0, p["accent"], 'opacity="0.85" transform="rotate(24 0 40)"')]
    o += ["</g>",
          rr(-134, -66, 268, 14, 7, p["deep"]),
          rr(120, -70, 36, 18, 9, "#eef2f7"), circle(116, -59, 12, "#eef2f7"),
          stroke_path("M -126 86 h 252", "#ffffff", 4, 'stroke-dasharray="14 12" stroke-linecap="round" opacity="0.5"'),
          cross(0, -6, 84, 30, on)]
    return "".join(o)


def draw_hard_case(st, p):
    on = p.get("onbody", "#ffffff")
    o = [stroke_path("M -52 -116 a 52 40 0 0 1 104 0", p["deep"], 24, 'stroke-linecap="round"'),
         rr(-156, -108, 312, 226, 28, p["main"]),
         rr(-138, -96, 276, 16, 8, "#ffffff", 'opacity="0.22"'),
         rr(-156, -34, 312, 14, 7, p["deep"], 'opacity="0.7"'),
         rr(-140, -6, 24, 104, 12, p["deep"], 'opacity="0.32"'),
         rr(116, -6, 24, 104, 12, p["deep"], 'opacity="0.32"'),
         rr(-108, -52, 56, 48, 12, "#eef2f7"), rr(52, -52, 56, 48, 12, "#eef2f7"),
         rr(-98, -34, 36, 10, 5, p["deep"], 'opacity="0.6"'),
         rr(62, -34, 36, 10, 5, p["deep"], 'opacity="0.6"'),
         cross(0, 44, 72, 26, on)]
    return "".join(o)


def draw_refill_box(st, p):
    on = p.get("onbody", "#ffffff")
    o = [circle(-54, -78, 36, "#f8fafc", 'stroke="#dbe3ee" stroke-width="4"'),
         rr(4, -122, 80, 100, 16, "#f1f5f9"),
         cross(44, -74, 42, 15, p["main"]),
         path("M -136 -18 L -170 -100 L -44 -100 L -12 -18 Z", p["dark"]),
         path("M 136 -18 L 170 -100 L 44 -100 L 12 -18 Z", p["deep"]),
         rr(-136, -18, 272, 168, 22, p["main"]),
         rr(-136, 22, 272, 16, 8, p["dark"], 'opacity="0.55"'),
         cross(0, 96, 66, 24, on)]
    return "".join(o)


def draw_gauze_stack(st, p):
    o = []
    for y, dx in ((56, 8), (6, -6), (-44, 4)):
        o += [rr(-142 + dx, y, 284, 58, 16, "#ffffff", 'stroke="#d9e2ef" stroke-width="4"'),
              rr(-116 + dx, y + 16, 232, 5, 2.5, "#e6edf7")]
        for i in range(6):
            o.append(circle(-100 + dx + i * 40, y + 38, 4, "#dbe3ee"))
    o += [rr(-36, -56, 72, 194, 10, p["main"], 'opacity="0.95"'),
          cross(0, 14, 46, 17, "#ffffff"),
          rr(-36, -56, 20, 194, 10, "#ffffff", 'opacity="0.15"')]
    return "".join(o)


def draw_bandages(st, p):
    def bandage():
        g = [rr(-172, -34, 344, 68, 34, "#f6cdaa"),
             rr(-172, -34, 344, 22, 11, "#ffffff", 'opacity="0.35"'),
             rr(-54, -30, 108, 60, 16, "#fdf3e7", 'stroke="#ecc9a6" stroke-width="4"')]
        for ix in (-30, -10, 10, 30):
            for iy in (-12, 8):
                g.append(circle(ix, iy, 4.5, "#d9b48f"))
        return "".join(g)
    o = [f'<g transform="rotate(38)">{bandage()}</g>',
         f'<g transform="rotate(-34)" filter="url(#soft)">{bandage()}</g>']
    if st == "sports":
        stripe = rr(-172, -12, 344, 24, 12, p["main"], 'opacity="0.55"')
        o.append(f'<g transform="rotate(38)">{stripe}</g>')
    return "".join(o)


def draw_thermometer(st, p):
    o = [f'<g transform="rotate(-38)">',
         rr(-176, -26, 352, 52, 26, "#f8fafc", 'stroke="#cbd5e1" stroke-width="4"'),
         rr(-210, -15, 48, 30, 14, "#64748b"),
         rr(-74, -17, 116, 34, 8, "#0f172a"),
         text_el(-16, 7, "36.7", 21, "#5eead4", weight=700, anchor="middle", extra='letter-spacing="1"'),
         circle(66, 0, 15, p["main"]),
         rr(94, -26, 82, 52, 26, p["dark"]),
         "</g>"]
    return "".join(o)


def draw_bottle(st, p):
    on = p.get("onbody", "#ffffff")
    o = [rr(-46, -170, 92, 52, 12, p["deep"])]
    for i in range(4):
        o.append(rr(-36 + i * 24, -164, 9, 40, 4, "#ffffff", 'opacity="0.28"'))
    o += [rr(-34, -124, 68, 34, 8, p["dark"]),
          rr(-92, -98, 184, 240, 30, p["main"]),
          rr(-74, -84, 26, 214, 13, "#ffffff", 'opacity="0.3"'),
          rr(-92, 96, 184, 46, 30, p["deep"], 'opacity="0.55"'),
          rr(-78, -44, 156, 134, 16, "#ffffff")]
    if st == "eyewash":
        o += [path("M -50 6 C -30 -26 30 -26 50 6 C 30 38 -30 38 -50 6 Z", "none",
                   f'stroke="{p["main"]}" stroke-width="9" stroke-linejoin="round"'),
              circle(0, 6, 16, p["main"]),
              circle(-6, 0, 5, "#ffffff")]
    else:
        o += [cross(-2, 4, 56, 20, p["main"]),
              rr(-52, 56, 104, 11, 5.5, "#cbd5e1"), rr(-30, 76, 60, 11, 5.5, "#dbe3ee")]
    return "".join(o)


def draw_bandage_roll(st, p):
    body = "#e9c8a4" if st != "sport" else p["light"]
    edge = "#d3ab84" if st != "sport" else p["dark"]
    o = [circle(-20, 0, 104, body),
         stroke_path("M 62 52 C 120 88 172 72 198 96", edge, 52, 'stroke-linecap="round"'),
         stroke_path("M 62 52 C 120 88 172 72 198 96", body, 40, 'stroke-linecap="round"'),
         circle(-20, 0, 76, "none", f'stroke="{edge}" stroke-width="5" stroke-dasharray="34 26" opacity="0.7"'),
         circle(-20, 0, 46, edge),
         circle(-20, 0, 34, p["bg2"] if "bg2" in p else "#f1f5f9"),
         circle(-20, -8, 104, "#ffffff", 'opacity="0.22"')]
    return "".join(o)


def draw_foil_blanket(st, p):
    defs = ('<linearGradient id="foil" x1="0" y1="0" x2="1" y2="1">'
            '<stop offset="0" stop-color="#f8fafc"/><stop offset="0.5" stop-color="#cbd5e1"/>'
            '<stop offset="1" stop-color="#94a3b8"/></linearGradient>')
    o = [f"<defs>{defs}</defs>",
         rr(-150, 6, 300, 128, 18, "#b6c2d3"),
         rr(-142, -58, 284, 128, 18, "#d7e0ec"),
         rr(-132, -122, 264, 132, 18, "url(#foil)"),
         stroke_path("M -132 -46 L 132 -78", "#ffffff", 8, 'opacity="0.7"'),
         stroke_path("M -120 6 L 120 -24", "#ffffff", 6, 'opacity="0.55"'),
         stroke_path("M -100 64 L 116 44", "#94a3b8", 6, 'opacity="0.5"'),
         rr(-40, -122, 80, 270, 10, p["main"], 'opacity="0.95"'),
         cross(0, -56, 46, 17, "#ffffff"),
         rr(-40, -122, 22, 270, 10, "#ffffff", 'opacity="0.16"')]
    return "".join(o)


def draw_burn_sachet(st, p):
    on = p.get("onbody", "#ffffff")
    o = []
    for yy in (-160, 130):
        o.append(rr(-98, yy, 196, 30, 8, p["deep"]))
        for i in range(7):
            o.append(rr(-84 + i * 28, yy + 4, 8, 22, 4, "#ffffff", 'opacity="0.3"'))
    o += [rr(-98, -154, 196, 284, 18, p["main"]),
          rr(-80, -140, 26, 256, 13, "#ffffff", 'opacity="0.25"'),
          path("M 0 -104 C 30 -66 62 -44 62 -4 C 62 36 34 64 0 64 C -34 64 -62 36 -62 -4 "
               "C -62 -36 -34 -50 -22 -82 C -12 -62 0 -68 0 -104 Z", "#fb923c"),
          path("M 0 -66 C 16 -42 34 -30 34 -4 C 34 18 18 34 0 34 C -18 34 -34 18 -34 -4 "
               "C -34 -22 -18 -30 -10 -48 C -4 -36 0 -40 0 -66 Z", "#fde047"),
          path("M 0 78 C 14 92 22 102 22 114 C 22 128 12 138 0 138 C -12 138 -22 128 -22 114 "
               "C -22 102 -14 92 0 78 Z", "#e0f2fe")]
    return "".join(o)


def draw_n95(st, p):
    on = p.get("onbody", "#ffffff")
    o = [stroke_path("M -40 -62 C -140 -84 -172 -18 -152 56", "#d3dbe8", 15, 'stroke-linecap="round"'),
         stroke_path("M 40 -62 C 140 -84 172 -18 152 56", "#d3dbe8", 15, 'stroke-linecap="round"'),
         path("M -118 26 C -118 -44 -72 -96 0 -96 C 72 -96 118 -44 118 26 C 118 82 72 112 0 112 "
              "C -72 112 -118 82 -118 26 Z", "#f8fafc", 'stroke="#d3dbe8" stroke-width="5"'),
         rr(-70, -98, 140, 30, 15, p["main"]),
         stroke_path("M -104 12 Q 0 46 104 12", "#d3dbe8", 8, 'stroke-linecap="round"'),
         stroke_path("M -100 54 Q 0 84 100 54", "#d3dbe8", 8, 'stroke-linecap="round"'),
         stroke_path("M 0 -84 V 108", "#e2e8f0", 5, 'opacity="0.9"'),
         circle(0, 62, 26, p["dark"]),
         circle(0, 62, 14, "#ffffff", 'opacity="0.9"')]
    return "".join(o)


def draw_glove(st, p):
    fingers = [(-72, 108), (-34, 128), (4, 124), (42, 100)]
    o = []
    o.append(path("M -72 46 C -112 36 -142 12 -148 -24 C -152 -50 -126 -60 -112 -38 "
                  "C -100 -18 -86 -2 -64 8 Z", "#f8fafc", 'stroke="#d3dbe8" stroke-width="5"'))
    o.append(rr(-72, -20, 148, 124, 34, "#f8fafc", 'stroke="#d3dbe8" stroke-width="5"'))
    for fx, fh in fingers:
        o.append(rr(fx, -20 - fh + 4, 34, fh, 17, "#f8fafc", 'stroke="#d3dbe8" stroke-width="5"'))
    o += [stroke_path("M -46 6 V 40 M -8 2 V 40 M 30 6 V 40", "#e2e8f0", 4, 'opacity="0.9"'),
          rr(-72, 84, 148, 62, 18, p["main"]),
          rr(-72, 84, 148, 18, 9, p["deep"]),
          stroke_path("M -60 122 h 124", "#ffffff", 5, 'stroke-dasharray="12 10" stroke-linecap="round" opacity="0.7"')]
    return "".join(o)


def draw_tablet_tube(st, p):
    o = [f'<g transform="translate(-26,0)">',
         rr(-64, -158, 128, 54, 14, p["deep"])]
    for i in range(5):
        o.append(rr(-50 + i * 25, -150, 10, 38, 5, "#ffffff", 'opacity="0.28"'))
    o += [rr(-58, -110, 116, 224, 22, p["main"]),
          rr(-44, -96, 26, 196, 13, "#ffffff", 'opacity="0.3"'),
          rr(-52, -50, 104, 124, 14, "#ffffff"),
          cross(0, -14, 50, 18, p["main"]),
          rr(-32, 34, 64, 10, 5, "#cbd5e1"),
          "</g>",
          circle(96, 66, 40, "#f8fafc", 'stroke="#cbd5e1" stroke-width="5"'),
          stroke_path("M 78 82 L 114 50", "#cbd5e1", 5),
          circle(142, 4, 34, "#f1f5f9", 'stroke="#cbd5e1" stroke-width="5"'),
          stroke_path("M 127 17 L 157 -9", "#cbd5e1", 5)]
    return "".join(o)


def draw_book(st, p):
    on = p.get("onbody", "#ffffff")
    o = [rr(-86, -124, 226, 262, 12, "#f1f5f9", 'stroke="#d9e2ef" stroke-width="4"'),
         rr(-116, -140, 226, 272, 16, p["main"]),
         rr(-116, -140, 46, 272, 16, p["deep"]),
         stroke_path("M -74 -140 V 132", "#0f172a", 4, 'opacity="0.18"'),
         cross(14, -66, 58, 21, on),
         rr(-46, 16, 124, 15, 7, "#ffffff", 'opacity="0.9"'),
         rr(-46, 44, 96, 13, 6.5, "#ffffff", 'opacity="0.65"'),
         rr(-46, 70, 110, 13, 6.5, "#ffffff", 'opacity="0.5"'),
         path("M 66 -140 h 34 v 78 l -17 -15 l -17 15 z", p["accent"])]
    return "".join(o)


def draw_tourniquet(st, p):
    o = [f'<g transform="rotate(-13)">',
         rr(-176, -36, 352, 72, 36, "#334155"),
         rr(-176, -12, 352, 24, 12, "#475569"),
         stroke_path("M -160 0 h 320", "#94a3b8", 5, 'stroke-dasharray="16 14" stroke-linecap="round" opacity="0.8"'),
         rr(-158, -52, 88, 104, 18, "#e2e8f0"),
         rr(-142, -34, 56, 68, 10, "#334155"),
         "</g>",
         f'<g transform="rotate(34 46 0)">',
         rr(24, -128, 44, 256, 22, "#f1f5f9", 'stroke="#cbd5e1" stroke-width="4"'),
         rr(16, -136, 60, 34, 14, p["main"]),
         rr(16, 102, 60, 34, 14, p["main"]),
         "</g>",
         rr(-16, -22, 74, 44, 12, p["dark"], 'opacity="0.95"'),
         cross(21, 0, 24, 9, "#ffffff")]
    return "".join(o)


def draw_splint_roll(st, p):
    o = [f'<g transform="translate(-14,0)">',
         path("M -100 -112 V 76 A 100 40 0 0 0 100 76 V -112 Z", p["main"]),
         ellipse(0, -112, 100, 40, p["light"]),
         ellipse(0, -112, 46, 18, p["deep"]),
         ellipse(0, -112, 34, 13, p["bg2"] if "bg2" in p else "#f1f5f9"),
         rr(-100, -6, 200, 52, 0, p["accent"], 'opacity="0.9"'),
         stroke_path("M -88 20 h 176", "#ffffff", 5, 'stroke-dasharray="14 12" stroke-linecap="round" opacity="0.8"'),
         stroke_path("M -76 -96 V 60 M -30 -104 V 70 M 30 -104 V 70 M 76 -96 V 60",
                     p["deep"], 5, 'opacity="0.35"'),
         circle(-52, 66, 10, "#ffffff", 'opacity="0.7"'),
         circle(52, 66, 10, "#ffffff", 'opacity="0.7"'),
         "</g>",
         cross(124, 24, 46, 17, p["main"])]
    return "".join(o)


def draw_cpr_mask(st, p):
    on = p.get("onbody", "#ffffff")
    o = [stroke_path("M -46 -74 C -150 -96 -176 -24 -156 58", "#d3dbe8", 15, 'stroke-linecap="round"'),
         stroke_path("M 44 -78 C 150 -96 178 -30 158 52", "#d3dbe8", 15, 'stroke-linecap="round"'),
         path("M -120 4 C -112 -66 -52 -106 18 -106 C 88 -106 126 -58 126 8 C 126 70 74 106 6 106 "
              "C -60 106 -126 68 -120 4 Z", "#e8f3fb", 'stroke="%s" stroke-width="7"' % p["main"]),
         stroke_path("M -98 6 C -90 -54 -44 -84 16 -84 C 76 -84 106 -46 106 8 C 106 56 64 84 6 84 "
                     "C -50 84 -104 52 -98 6", "#ffffff", 6, 'opacity="0.85"'),
         rr(-44, -112, 88, 22, 11, "#94a3b8"),
         f'<g transform="rotate(-24 92 56)">',
         rr(56, 30, 92, 54, 27, p["dark"]),
         ellipse(148, 57, 16, 27, p["deep"]),
         circle(148, 57, 12, "#ffffff", 'opacity="0.85"'),
         "</g>",
         stroke_path("M -74 -50 Q 10 -74 88 -40", "#ffffff", 6, 'opacity="0.8"')]
    return "".join(o)


def draw_vehicle(st, p):
    on = p.get("onbody", "#ffffff")
    tri = ('<g transform="translate(-8,-54) scale(0.9)">'
           + path("M 0 -132 L 118 70 H -118 Z", p["main"],
                  f'stroke="{p["main"]}" stroke-width="30" stroke-linejoin="round"')
           + path("M 0 -72 L 72 34 H -72 Z", "#ffffff",
                  'stroke="#ffffff" stroke-width="24" stroke-linejoin="round"')
           + rr(-9, -44, 18, 44, 9, p["deep"]) + circle(0, 16, 11, p["deep"])
           + "</g>")
    box = [rr(-124, 46, 248, 134, 26, p["dark"]),
           rr(-132, -8, 264, 62, 22, p["deep"]),
           rr(-116, 4, 232, 14, 7, "#ffffff", 'opacity="0.25"'),
           rr(-104, 168, 48, 16, 8, p["deep"]), rr(56, 168, 48, 16, 8, p["deep"]),
           cross(0, 112, 62, 22, on)]
    return "".join(tri + "".join(box))


RENDERERS = {
    "kit_box": draw_kit_box,
    "cabinet": draw_cabinet,
    "pouch": draw_pouch,
    "hard_case": draw_hard_case,
    "refill_box": draw_refill_box,
    "gauze": draw_gauze_stack,
    "bandages": draw_bandages,
    "thermometer": draw_thermometer,
    "bottle": draw_bottle,
    "roll": draw_bandage_roll,
    "foil": draw_foil_blanket,
    "burn_sachet": draw_burn_sachet,
    "n95": draw_n95,
    "glove": draw_glove,
    "tablet_tube": draw_tablet_tube,
    "book": draw_book,
    "tourniquet": draw_tourniquet,
    "splint": draw_splint_roll,
    "cpr_mask": draw_cpr_mask,
    "vehicle": draw_vehicle,
}


# ------------------------------------------------------------- glyph badges
# Stroke line-icons drawn around (0,0) within ±24.

def draw_glyph(name, color):
    sw = 'stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round"'
    g = {"home": [path("M -20 1 L 0 -17 L 20 1 V 19 H -20 Z", "none", f'stroke="{color}" {sw}'),
                  stroke_path("M -7 19 V 6 H 7 V 19", color, 4.6, f'stroke-linecap="round" stroke-linejoin="round"')],
         "building": [rr(-15, -17, 30, 36, 4, "none", f'stroke="{color}" {sw}'),
                      rr(-9, -11, 7, 7, 1.5, color), rr(2, -11, 7, 7, 1.5, color),
                      rr(-9, 0, 7, 7, 1.5, color), rr(2, 0, 7, 7, 1.5, color),
                      rr(-5, 9, 10, 10, 2, "none", f'stroke="{color}" stroke-width="4"')],
         "plane": [path("M -21 6 L 22 -16 L 8 18 L 1 5 Z", "none", f'stroke="{color}" {sw}'),
                   stroke_path("M 1 5 L 22 -16", color, 4.6)],
         "car": [path("M -21 8 L -17 -5 L -9 -13 H 9 L 17 -5 L 21 8 V 14 H -21 Z", "none",
                      f'stroke="{color}" {sw}'),
                 circle(-11, 14, 5, color), circle(11, 14, 5, color),
                 stroke_path("M -14 -1 H 14", color, 4)],
         "gear": [circle(0, 0, 9.5, "none", f'stroke="{color}" stroke-width="4.6"')]
                + [rr(-4, -20, 8, 9, 2, color, f'transform="rotate({i * 45})"') for i in range(8)],
         "book": [path("M 0 -12 C -6 -17 -13 -18 -19 -16 V 13 C -13 11 -6 11 0 15 "
                       "C 6 11 13 11 19 13 V -16 C 13 -18 6 -17 0 -12 Z", "none",
                       f'stroke="{color}" {sw}'),
                  stroke_path("M 0 -12 V 15", color, 4.2)],
         "ball": [circle(0, 0, 15, "none", f'stroke="{color}" stroke-width="4.6"'),
                  path("M -6 -12 L 6 -12 L 10 -3 L 3 6 L -3 6 L -10 -3 Z", "none",
                       f'stroke="{color}" stroke-width="4" stroke-linejoin="round"'),
                  stroke_path("M -6 -12 L -11 -19 M 6 -12 L 11 -19 M 10 -3 L 19 -6 "
                              "M 3 6 L 6 15 M -3 6 L -6 15 M -10 -3 L -19 -6", color, 4)],
         "tent": [path("M 0 -17 L 19 14 H -19 Z", "none", f'stroke="{color}" {sw}'),
                  stroke_path("M 0 -17 V 14", color, 4.2),
                  stroke_path("M -24 14 H 24", color, 4.6),
                  path("M 0 14 L -9 -1 L 9 14 Z", color)],
         "warning": [path("M 0 -17 L 17 13 H -17 Z", "none", f'stroke="{color}" {sw}'),
                     stroke_path("M 0 -7 V 3", color, 4.6), circle(0, 9, 2.8, color)],
         "helmet": [path("M -15 5 A 15 15 0 0 1 15 5", "none", f'stroke="{color}" {sw}'),
                    stroke_path("M -21 5 H 21", color, 4.6),
                    stroke_path("M 0 -10 V 5", color, 4.4),
                    stroke_path("M -8 -8 L -12 5 M 8 -8 L 12 5", color, 4)],
         "heart": [path(heart_path(0, 1, 13), color)],
         "refill": [stroke_path("M -14 -2 A 14 14 0 1 1 -9 12", color, 4.6, 'stroke-linecap="round"'),
                    path("M -20 -8 L -13 -1 L -6 -8 Z", color),
                    circle(-9, 12, 3, color)],
         "pill": [rr(-17, -9, 34, 18, 9, "none", f'stroke="{color}" {sw} transform="rotate(-30)"'),
                  stroke_path("M -8 9 L 8 -9", color, 4.6, 'transform="rotate(-30)"')],
         }
    return "".join(g.get(name, g["warning"]))


def glyph_badge(cx, cy, size, glyph, color):
    r = size * 0.28
    return (f'<g filter="url(#soft2)">{rr(cx - size / 2, cy - size / 2, size, size, r, "#ffffff")}</g>'
            f'<g transform="translate({n(cx)},{n(cy)}) scale({n(size / 60)})">{draw_glyph(glyph, color)}</g>')


# ------------------------------------------------------------- composition

def product_art(renderer, style, pal):
    return RENDERERS[renderer](style, PALETTES[pal])


def product_svg(name, slug, brand, renderer, style, pal):
    p = PALETTES[pal]
    defs = bg_gradient("bg", p["bg1"], p["bg2"])
    b = [rr(0, 0, 600, 600, 0, "url(#bg)"),
         circle(84, 546, 186, "#ffffff", 'opacity="0.35"'),
         circle(544, 66, 124, "#ffffff", 'opacity="0.4"'),
         circle(552, 524, 74, p["accent"], 'opacity="0.15"'),
         circle(58, 108, 46, p["main"], 'opacity="0.10"'),
         ground(300, 456, 172),
         f'<g transform="translate(300,280)" filter="url(#soft)">{product_art(renderer, style, pal)}</g>',
         cross_badge(518, 106, 38, p["main"]),
         brand_chip(brand, p["main"])]
    return doc(600, 600, "".join(b), defs, name)


def category_svg(slug, renderer, style, pal, glyph, label):
    p = PALETTES[pal]
    defs = bg_gradient("bg", p["bg1"], p["bg2"])
    b = [rr(0, 0, 800, 500, 0, "url(#bg)"),
         circle(716, 430, 170, "#ffffff", 'opacity="0.3"'),
         circle(86, 78, 130, "#ffffff", 'opacity="0.35"'),
         circle(736, 74, 60, p["accent"], 'opacity="0.18"'),
         ground(400, 402, 232, 30),
         f'<g transform="translate(400,234) scale(0.92)" filter="url(#soft)">{product_art(renderer, style, pal)}</g>',
         cross_badge(690, 88, 44, p["main"]),
         glyph_badge(118, 336, 104, glyph, p["main"]),
         label_pill(400, 404, 66, label, p["main"]),
         sparkle(608, 176, 16, "#ffffff", 0.9),
         sparkle(232, 132, 13, p["main"], 0.45)]
    return doc(800, 500, "".join(b), defs, label)


def hero_svg():
    blue = PALETTES["blue"]
    teal = PALETTES["teal"]
    defs = (bg_gradient("bg", "#eef5ff", "#dcf6f0")
            + bg_gradient("card", "#ffffff", "#eef4ff"))
    b = [rr(0, 0, 1600, 900, 0, "url(#bg)"),
         circle(1360, 170, 270, "#ffffff", 'opacity="0.55"'),
         circle(150, 780, 230, "#bfdbfe", 'opacity="0.5"'),
         circle(258, 156, 92, "#99f6e4", 'opacity="0.5"'),
         circle(1470, 700, 120, "#fde68a", 'opacity="0.45"'),
         ground(800, 700, 400, 54, 0.14),
         # floating product cards
         f'<g transform="translate(340,296) rotate(-7)" filter="url(#soft)">'
         f'{rr(-146, -146, 292, 292, 44, "url(#card)")}</g>',
         f'<g transform="translate(340,296) rotate(-7) scale(0.72)">{draw_bandages("", PALETTES["coral"])}</g>',
         f'<g transform="translate(1256,236) rotate(6)" filter="url(#soft)">'
         f'{rr(-136, -136, 272, 272, 42, "url(#card)")}</g>',
         f'<g transform="translate(1256,236) rotate(6) scale(0.82)">{draw_n95("", blue)}</g>',
         f'<g transform="translate(1272,608) rotate(5)" filter="url(#soft)">'
         f'{rr(-132, -132, 264, 264, 42, "url(#card)")}</g>',
         f'<g transform="translate(1272,608) rotate(5) scale(0.8)">{draw_bottle("", teal)}</g>',
         f'<g transform="translate(330,640) scale(0.9)" filter="url(#soft)">{draw_bandage_roll("", blue)}</g>',
         # hero kit
         f'<g transform="translate(800,432) scale(1.58)" filter="url(#soft)">{draw_kit_box("premium", blue)}</g>',
         cross_badge(1104, 726, 62, "#2563eb"),
         sparkle(566, 132, 22, "#2563eb", 0.5),
         sparkle(1128, 138, 18, "#14b8a6", 0.6),
         sparkle(180, 470, 20, "#2563eb", 0.4),
         sparkle(1452, 452, 16, "#14b8a6", 0.55),
         sparkle(676, 796, 17, "#14b8a6", 0.5)]
    return doc(1600, 900, "".join(b), defs, "First-aid kit illustration")


def emergency_svg():
    night = PALETTES["night"]
    defs = (bg_gradient("bg", "#17304e", "#10253d")
            + bg_gradient("casebg", "#f8fafc", "#e2e8f0"))
    b = [rr(0, 0, 1200, 700, 0, "url(#bg)"),
         circle(974, 156, 230, "#14b8a6", 'opacity="0.16" filter="url(#blur2)"'),
         circle(206, 540, 250, "#2563eb", 'opacity="0.28" filter="url(#blur2)"'),
         circle(600, 360, 330, "#3b82f6", 'opacity="0.10" filter="url(#blur2)"'),
         ellipse(600, 566, 360, 52, "#07131f", 'opacity="0.5" filter="url(#blur1)"'),
         ellipse(600, 546, 300, 34, "#14b8a6", 'opacity="0.35" filter="url(#blur2)"'),
         # left: warning triangle
         f'<g transform="translate(232,318) scale(1.05)">'
         + path("M 0 -132 L 118 70 H -118 Z", "#f59e0b",
                'stroke="#f59e0b" stroke-width="30" stroke-linejoin="round"')
         + path("M 0 -72 L 72 34 H -72 Z", "#17304e",
                'stroke="#17304e" stroke-width="24" stroke-linejoin="round"')
         + rr(-9, -44, 18, 44, 9, "#f59e0b") + circle(0, 16, 11, "#f59e0b")
         + "</g>",
         # right: small emergency kit
         f'<g transform="translate(954,438) scale(0.78)" filter="url(#soft)">{draw_kit_box("classic", PALETTES["red"])}</g>',
         # centre: heavy case, light on dark
         f'<g transform="translate(600,330) scale(1.42)" filter="url(#soft)">{draw_hard_case("", night)}</g>',
         cross_badge(168, 148, 56, "#ef4444"),
         sparkle(870, 350, 22, "#ffffff", 0.75),
         sparkle(380, 148, 18, "#5eead4", 0.8),
         sparkle(1064, 546, 17, "#ffffff", 0.6),
         sparkle(402, 546, 15, "#fde68a", 0.7),
         stroke_path("M 60 640 H 1140", "#14b8a6", 4, 'opacity="0.35" stroke-dasharray="18 16" stroke-linecap="round"')]
    return doc(1200, 700, "".join(b), defs, "Emergency preparedness illustration")


# ------------------------------------------------------------------- maps
# name -> (renderer, style, palette)

PRODUCT_ART = {
    "Basic Home First-Aid Kit — 40 Items": ("kit_box", "classic", "blue"),
    "Premium Home First-Aid Kit — 80 Items": ("kit_box", "premium", "teal"),
    "Family & Child Safety Kit": ("kit_box", "child", "coral"),
    "Office First-Aid Kit — 25 Person": ("cabinet", "office", "blue"),
    "Office First-Aid Kit — 50 Person": ("cabinet", "office", "indigo"),
    "Travel First-Aid Kit — Compact": ("pouch", "classic", "teal"),
    "Car & Vehicle Emergency Kit": ("vehicle", "classic", "red"),
    "Industrial Safety First-Aid Kit": ("hard_case", "classic", "amber"),
    "School First-Aid Kit — Classroom": ("cabinet", "school", "sky"),
    "Sports First-Aid Kit — Team": ("pouch", "sports", "green"),
    "Camping & Outdoor Emergency Kit": ("hard_case", "classic", "forest"),
    "Disaster Preparedness Kit — 72 Hour": ("hard_case", "classic", "red"),
    "Workplace Safety Kit — Heavy": ("cabinet", "safety", "amber"),
    "Home Kit Refill Pack": ("refill_box", "classic", "teal"),
    "Sterile Gauze Swabs (Pack of 20)": ("gauze", "classic", "sky"),
    "Adhesive Bandages Assorted (100 ct)": ("bandages", "classic", "coral"),
    "Digital Thermometer": ("thermometer", "classic", "blue"),
    "Antiseptic Liquid 100ml": ("bottle", "antiseptic", "amber"),
    "Crepe Bandage 10cm": ("roll", "classic", "teal"),
    "Emergency Mylar Blanket": ("foil", "classic", "indigo"),
    "Burn Gel Sachet (Pack of 6)": ("burn_sachet", "classic", "red"),
    "N95 Respirator Mask (Pack of 5)": ("n95", "n95", "blue"),
    "Disposable Gloves Nitrile (Pair)": ("glove", "classic", "teal"),
    "Pocket CPR Mask with Filter": ("cpr_mask", "classic", "indigo"),
    "Glucose Tablets (Tube of 10)": ("tablet_tube", "classic", "amber"),
    "Sterile Saline Eyewash 250ml": ("bottle", "eyewash", "sky"),
    "Emergency First-Aid Manual": ("book", "classic", "indigo"),
    "Tourniquet — Windlass Type": ("tourniquet", "classic", "red"),
    "Splint Roll — Mouldable": ("splint", "classic", "green"),
}

# slug -> (renderer, style, palette, glyph, label)

CATEGORY_ART = {
    "home-first-aid-kits": ("kit_box", "classic", "blue", "home", "Home Kits"),
    "office-first-aid-kits": ("cabinet", "office", "blue", "building", "Office Kits"),
    "travel-first-aid-kits": ("pouch", "classic", "teal", "plane", "Travel Kits"),
    "car-vehicle-first-aid-kits": ("vehicle", "classic", "red", "car", "Vehicle Kits"),
    "industrial-first-aid-kits": ("hard_case", "classic", "amber", "gear", "Industrial Kits"),
    "school-first-aid-kits": ("kit_box", "child", "sky", "book", "School Kits"),
    "sports-first-aid-kits": ("pouch", "sports", "green", "ball", "Sports Kits"),
    "camping-outdoor-kits": ("hard_case", "classic", "forest", "tent", "Outdoor Kits"),
    "emergency-disaster-kits": ("hard_case", "classic", "red", "warning", "Emergency Kits"),
    "workplace-safety-kits": ("cabinet", "safety", "amber", "helmet", "Safety Kits"),
    "family-child-safety-kits": ("kit_box", "child", "coral", "heart", "Family & Child"),
    "first-aid-kit-refills": ("refill_box", "classic", "teal", "refill", "Kit Refills"),
    "individual-medical-supplies": ("bottle", "antiseptic", "sky", "pill", "Medical Supplies"),
}


# --------------------------------------------------------------------- main

def slugify(text: str) -> str:
    text = text.lower().replace("&", "and")
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return text


def load_seed():
    tree = ast.parse(SEED_PATH.read_text(encoding="utf-8"))
    out = {}
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for t in node.targets:
                if isinstance(t, ast.Name) and t.id in ("CATEGORIES", "PRODUCTS"):
                    out[t.id] = ast.literal_eval(node.value)
    return out["CATEGORIES"], out["PRODUCTS"]


def main() -> None:
    categories, products = load_seed()
    (IMG_DIR / "products").mkdir(parents=True, exist_ok=True)
    (IMG_DIR / "categories").mkdir(parents=True, exist_ok=True)

    written = 0
    missing = []
    for name, _cat, *_rest in products:
        slug = slugify(name)
        art = PRODUCT_ART.get(name)
        if not art:
            missing.append(name)
            art = ("kit_box", "classic", "blue")
        brand = _rest[2]
        (IMG_DIR / "products" / f"{slug}.svg").write_text(
            product_svg(name, slug, brand, *art), encoding="utf-8")
        written += 1

    for name, slug in categories:
        art = CATEGORY_ART.get(slug)
        if not art:
            missing.append(f"category:{slug}")
            art = ("kit_box", "classic", "blue", "home", name)
        (IMG_DIR / "categories" / f"{slug}.svg").write_text(
            category_svg(slug, *art), encoding="utf-8")
        written += 1

    (IMG_DIR / "hero.svg").write_text(hero_svg(), encoding="utf-8")
    (IMG_DIR / "emergency.svg").write_text(emergency_svg(), encoding="utf-8")
    written += 2

    print(f"Generated {written} SVGs in {IMG_DIR}")
    if missing:
        print("Fallback used for (not in map):", missing)


if __name__ == "__main__":
    main()
