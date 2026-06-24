#!/usr/bin/env python3
"""Build a paint database from chart swatches, product imagery, and tables.

Source priority:
1. Direct chart/spreadsheet swatch colors.
2. Direct product-image derived colors from official storefront feeds.
3. HTML comparison-table swatches.
4. Compatibility table hex values.
"""

from __future__ import annotations

import colorsys
import io
import json
import math
import re
import ssl
import subprocess
from collections import defaultdict
from dataclasses import dataclass
from difflib import SequenceMatcher
from pathlib import Path
from typing import Iterable
from urllib.error import URLError
from urllib.request import Request, urlopen

import pandas as pd
from openpyxl import load_workbook
from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "paints.json"
TMP = ROOT / "tmp" / "source_fetch"
OCR_TMP = ROOT / "tmp" / "ocr"
USER_AGENT = "PigmentMatch/0.2 (+local research tool)"
SSL_CONTEXT = ssl._create_unverified_context()

GDOCK_XLSX = TMP / "paint_compatibility.xlsx"
HERRICK_HTML = TMP / "herrick.html"
DAKKA_HTML = TMP / "dakka.html"

CHARTS = {
    "army_painter_fanatic": Path("/var/folders/rj/82ns2_wx3pl3gh149pnsbyfm0000gn/T/codex-clipboard-64e3a14b-6cc0-413c-a8cb-0ab481e72f74.png"),
    "pro_acryl": Path("/var/folders/rj/82ns2_wx3pl3gh149pnsbyfm0000gn/T/codex-clipboard-e65c545f-f7b7-4ca9-99fe-b7ed97f7df01.png"),
    "two_thin_coats": Path("/var/folders/rj/82ns2_wx3pl3gh149pnsbyfm0000gn/T/codex-clipboard-05b1814d-f3f1-42b9-8b5b-7ad1ab495138.png"),
    "vallejo_game_color": Path("/var/folders/rj/82ns2_wx3pl3gh149pnsbyfm0000gn/T/codex-clipboard-7c7e828c-5928-4ff2-b563-922ece63fcb8.png"),
}

BRAND_ORDER = [
    "Games Workshop",
    "Two Thin Coats",
    "Army Painter Fanatic",
    "Pro Acryl",
    "Vallejo Game Color",
]

SOURCE_PRIORITY = {
    "chart-image-swatch": 100,
    "spreadsheet-cell-swatch": 96,
    "product-image-derived": 82,
    "html-table-swatch": 70,
    "compatibility-table-hex": 55,
}


@dataclass
class PaintEntry:
    brand: str
    name: str
    hex: str
    colorFamily: str
    sku: str | None
    source: dict


def fetch_bytes(url: str) -> bytes:
    req = Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    with urlopen(req, timeout=45, context=SSL_CONTEXT) as res:
        return res.read()


def fetch_json(url: str) -> dict:
    return json.loads(fetch_bytes(url))


def ensure_sources() -> None:
    TMP.mkdir(parents=True, exist_ok=True)
    sources = [
        (
            GDOCK_XLSX,
            "https://docs.google.com/spreadsheets/d/1xl-x9eW3bLw5eqDeNUG2JUwn2EZwn34TDKfNIg5uul4/export?format=xlsx",
        ),
        (
            HERRICK_HTML,
            "https://herrickgames.com/pages/paint-comparison-chart-between-hobby-ranges",
        ),
        (
            DAKKA_HTML,
            "https://www.dakkadakka.com/wiki/en/paint_range_compatibility_chart",
        ),
    ]
    for path, url in sources:
        if path.exists() and path.stat().st_size > 1000:
            continue
        path.write_bytes(fetch_bytes(url))


def hex_to_rgb(value: str) -> tuple[int, int, int]:
    value = value.strip().lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def rgb_to_hex(rgb: tuple[int, int, int]) -> str:
    return "#{:02x}{:02x}{:02x}".format(*[max(0, min(255, int(round(v)))) for v in rgb])


def normalize_hex(value: str | None) -> str | None:
    if not value:
        return None
    value = str(value).strip().lstrip("#")
    if len(value) == 8:
        value = value[-6:]
    if re.fullmatch(r"[0-9a-fA-F]{6}", value):
        return f"#{value.lower()}"
    return None


def family_from_hex(value: str) -> str:
    r, g, b = hex_to_rgb(value)
    h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
    deg = h * 360
    if v < 0.13:
        return "black"
    if s < 0.11 and v > 0.86:
        return "white"
    if s < 0.14:
        return "grey"
    if deg < 16 or deg >= 345:
        return "red"
    if deg < 42:
        return "orange" if v > 0.45 else "brown"
    if deg < 68:
        return "yellow"
    if deg < 165:
        return "green"
    if deg < 205:
        return "teal"
    if deg < 255:
        return "blue"
    if deg < 305:
        return "purple"
    if deg < 345:
        return "pink"
    return "unknown"


def clean_name(value: object) -> str | None:
    if value is None:
        return None
    name = str(value).strip()
    if not name or name.lower() == "nan" or name in {"-", "—", "N/A"}:
        return None
    name = re.sub(r"\s+", " ", name)
    name = re.sub(r"\s*\[[^\]]+\]\s*", " ", name)
    name = re.sub(r"\s*\((?:WP|MPA-|AK|SC-|[0-9A-Z. -]{1,12})\)\s*$", "", name)
    name = re.sub(r"\s+\d+$", "", name)
    name = name.replace("*", "").strip(" -")
    return name or None


def clean_pro_acryl_name(value: object) -> str | None:
    name = clean_name(value)
    if not name:
        return None
    name = re.sub(r"^Pro Acryl\s+", "", name, flags=re.I)
    name = re.sub(r"^[SDF]\d+\s*-\s*", "", name, flags=re.I)
    name = re.sub(
        r"^(?:Vince Venturella|Matt Cexwish|Ninjon|Ben Komets|Flameon|Adepticon|Rogue Hobbies)\s+",
        "",
        name,
        flags=re.I,
    )
    return name.strip() or None


def key_for(brand: str, name: str) -> tuple[str, str]:
    normalized = re.sub(r"[^a-z0-9]+", " ", name.lower()).strip()
    return brand.lower(), normalized


def make_entry(brand: str, name: str, hex_value: str, source: dict, sku: str | None = None) -> PaintEntry:
    return PaintEntry(
        brand=brand,
        name=name,
        hex=hex_value.lower(),
        colorFamily=family_from_hex(hex_value),
        sku=sku,
        source=source,
    )


def median_hex(image: Image.Image, x: float, y: float, radius: float = 8) -> str:
    pixels: list[tuple[int, int, int]] = []
    rgb = image.convert("RGB")
    xmin, xmax = max(0, int(x - radius)), min(rgb.width, int(x + radius + 1))
    ymin, ymax = max(0, int(y - radius)), min(rgb.height, int(y + radius + 1))
    for py in range(ymin, ymax):
        for px in range(xmin, xmax):
            if math.hypot(px - x, py - y) <= radius:
                pixels.append(rgb.getpixel((px, py)))
    if not pixels:
        return "#000000"
    channels = []
    for idx in range(3):
        vals = sorted(p[idx] for p in pixels)
        channels.append(vals[len(vals) // 2])
    return rgb_to_hex(tuple(channels))


def median_color_from_circle(image: Image.Image, cx: float, cy: float, radius: float) -> str:
    rgb = image.convert("RGB")
    pixels: list[tuple[int, int, int]] = []
    for py in range(max(0, int(cy - radius)), min(rgb.height, int(cy + radius + 1))):
        for px in range(max(0, int(cx - radius)), min(rgb.width, int(cx + radius + 1))):
            dist = math.hypot(px - cx, py - cy)
            if dist > radius * 0.82:
                continue
            r, g, b = rgb.getpixel((px, py))
            h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
            if v < 0.05:
                continue
            if v > 0.88 and s < 0.16:
                continue
            pixels.append((r, g, b))
    if not pixels:
        return median_hex(image, cx, cy, radius * 0.35)
    return rgb_to_hex(tuple(sorted(p[i] for p in pixels)[len(pixels) // 2] for i in range(3)))


def allowed_families_for_name(name: str) -> set[str] | None:
    low = name.lower()
    if "black green" in low:
        return {"green", "teal", "black", "grey"}
    if "black red" in low:
        return {"red", "brown", "black", "purple"}
    if "white gold" in low:
        return {"white", "grey", "yellow", "orange", "brown"}
    rules = [
        (r"\b(?:black|coal|satin)\b", {"black", "grey"}),
        (r"\b(?:white|ivory|bone)\b", {"white", "grey", "yellow", "teal"}),
        (r"\b(?:grey|gray|slate|neutral|silver|steel|metal|titanium|magnesium)\b", {"grey", "white", "black", "blue", "teal", "green", "brown"}),
        (r"\b(?:blue|ultramarine|navy)\b", {"blue", "teal", "purple", "grey", "black"}),
        (r"\b(?:turquoise|jade|emerald|green)\b", {"green", "teal", "yellow", "grey", "black"}),
        (r"\b(?:yellow|ochre|gold)\b", {"yellow", "orange", "green", "white"}),
        (r"\b(?:orange|rust|copper|bronze)\b", {"orange", "red", "brown", "yellow"}),
        (r"\b(?:red|scarlet|crimson|blood|burgundy|mahogany)\b", {"red", "orange", "pink", "brown", "purple", "black"}),
        (r"\b(?:pink|magenta|plum|purple|violet)\b", {"pink", "red", "purple", "blue", "black"}),
        (r"\b(?:brown|umber|flesh|skin|tan|beige|khaki|drab)\b", {"brown", "orange", "red", "yellow", "pink", "grey", "white"}),
    ]
    for pattern, families in rules:
        if re.search(pattern, low):
            return families
    return None


def chart_circle_hex(image: Image.Image, cx: float, cy: float, name: str) -> str:
    offsets = [
        (-45, -40),
        (-30, -40),
        (-15, -40),
        (-45, 0),
        (-25, -28),
        (-34, -18),
        (-32, -5),
        (-36, 8),
        (-42, 16),
        (0, 36),
        (30, 20),
    ]
    allowed = allowed_families_for_name(name)
    candidates: list[tuple[float, str]] = []
    for dx, dy in offsets:
        hex_value = median_hex(image, cx + dx, cy + dy, radius=7)
        h, s, v = colorsys.rgb_to_hsv(*(channel / 255 for channel in hex_to_rgb(hex_value)))
        family = family_from_hex(hex_value)
        if v < 0.10 and not re.search(r"\b(?:black|coal)\b", name, re.I):
            continue
        if v < 0.16 and not re.search(r"\b(?:black|coal|dark|transparent black)\b", name, re.I):
            continue
        if s < 0.08 and v > 0.65 and not re.search(r"\b(?:white|ivory|grey|gray|silver|steel|neutral|titanium)\b", name, re.I):
            continue
        if v > 0.96 and s < 0.08 and not re.search(r"\b(?:white|ivory|titanium)\b", name, re.I):
            continue
        allowed_bonus = 1.0 if allowed is None or family in allowed else -1.0
        neutral_penalty = 0.35 if s < 0.18 and allowed and family not in allowed else 0.0
        score = allowed_bonus + s * 1.4 + v * 0.18 - neutral_penalty
        if re.search(r"\bwhite\b", name, re.I):
            score += v * 0.6
        if re.search(r"\bblack\b", name, re.I) and not re.search(r"\bblack\s+(?:green|red)\b", name, re.I):
            score += 0.9 if family == "black" else -v * 0.8
        if re.search(r"\bdark\b", name, re.I):
            score -= max(0, v - 0.55) * 0.45
        candidates.append((score, hex_value))
    if not candidates:
        return median_hex(image, cx - 32, cy - 5, radius=8)
    return max(candidates, key=lambda candidate: candidate[0])[1]


def run_ocr(image_path: Path, out_name: str) -> list[dict]:
    OCR_TMP.mkdir(parents=True, exist_ok=True)
    out_path = OCR_TMP / f"{out_name}.json"
    if not out_path.exists():
        env = dict(**__import__("os").environ)
        env["CLANG_MODULE_CACHE_PATH"] = str(ROOT / "tmp" / "swift_module_cache")
        subprocess.run(
            ["swift", str(ROOT / "scripts" / "ocr_image.swift"), str(image_path), str(out_path)],
            check=True,
            env=env,
        )
    return json.loads(out_path.read_text())


def run_upscaled_ocr(image_path: Path, out_name: str, scale: int = 3) -> tuple[list[dict], float]:
    OCR_TMP.mkdir(parents=True, exist_ok=True)
    upscaled = OCR_TMP / f"{out_name}_{scale}x.png"
    if not upscaled.exists():
        image = Image.open(image_path)
        image.resize((image.width * scale, image.height * scale), Image.Resampling.LANCZOS).save(upscaled)
    return run_ocr(upscaled, f"{out_name}_{scale}x"), float(scale)


def spreadsheet_entries() -> list[PaintEntry]:
    wb = load_workbook(GDOCK_XLSX, data_only=True)
    targets = [
        ("Vallejo Game Color", "Vallejo Game Color"),
        ("Games Workshop", "Citadel Base"),
        ("Games Workshop", "Citadel Layer and Edge"),
        ("Games Workshop", "Citadel Dry"),
    ]
    entries: list[PaintEntry] = []
    for brand, sheet in targets:
        ws = wb[sheet]
        for row in range(3, ws.max_row + 1):
            name = clean_name(ws.cell(row, 2).value)
            if not name:
                continue
            code = ws.cell(row, 3).value
            fill = ws.cell(row, 1).fill
            hex_value = normalize_hex(fill.fgColor.rgb if fill and fill.fill_type == "solid" else None)
            if not hex_value:
                continue
            entries.append(
                make_entry(
                    brand,
                    name,
                    hex_value,
                    {"type": "spreadsheet-cell-swatch", "workbook": "Google compatibility sheet", "sheet": sheet},
                    sku=str(code) if code and str(code) != "-" else None,
                )
            )
    return entries


def vgc_chart_entries() -> list[PaintEntry]:
    image_path = CHARTS["vallejo_game_color"]
    if not image_path.exists():
        return []
    image = Image.open(image_path)
    ocr = run_ocr(image_path, "vallejo_game_color")
    codes = [r for r in ocr if re.fullmatch(r"7[23][.,]\d{3}", r["text"].strip())]
    names = [r for r in ocr if not re.fullmatch(r"7[23][.,]\d{3}", r["text"].strip())]
    entries: list[PaintEntry] = []
    for code in codes:
        candidates = [
            n
            for n in names
            if 0 <= n["y"] - code["y"] <= 26 and abs((n["x"] + n["width"] / 2) - (code["x"] + code["width"] / 2)) < 70
        ]
        if not candidates:
            continue
        name = clean_name(sorted(candidates, key=lambda n: (n["y"], abs(n["x"] - code["x"])))[0]["text"])
        if not name:
            continue
        sku = code["text"].replace(",", ".")
        name_fixes = {
            "72.066": "Tan",
            "72.156": "Fluorescent Orange",
            "72.610": "Galvanic Corrosion",
            "72.611": "Moss and Lichen",
        }
        name = name_fixes.get(sku, name)
        hex_value = median_hex(image, code["x"] + 50, code["y"] - 36, radius=12)
        entries.append(
            make_entry(
                "Vallejo Game Color",
                name,
                hex_value,
                {"type": "chart-image-swatch", "chart": "Vallejo Game Color Chart", "sample": [round(code["x"] + 50), round(code["y"] - 36)]},
                sku=sku,
            )
        )
    return entries


def fetch_shopify_products(url_base: str, max_pages: int = 6) -> list[dict]:
    products: list[dict] = []
    for page in range(1, max_pages + 1):
        sep = "&" if "?" in url_base else "?"
        url = f"{url_base}{sep}limit=250&page={page}"
        try:
            batch = fetch_json(url).get("products", [])
        except Exception as exc:
            print(f"warning: failed {url}: {exc}")
            break
        if not batch:
            break
        products.extend(batch)
        if len(batch) < 250:
            break
    return products


def image_color_hex(image: Image.Image, name: str) -> str | None:
    low = name.lower()
    if "black" in low:
        return "#070707"
    if "white" in low:
        return "#f4f2e9"
    img = image.convert("RGBA")
    img.thumbnail((240, 240))
    pixels = []
    pixel_data = img.get_flattened_data() if hasattr(img, "get_flattened_data") else img.getdata()
    for r, g, b, a in pixel_data:
        if a < 180:
            continue
        h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
        if v > 0.94 and s < 0.20:
            continue
        if v < 0.07:
            continue
        if s < 0.11 and not any(w in low for w in ["grey", "gray", "silver", "steel", "metal"]):
            continue
        pixels.append((s * (1 - abs(v - 0.55) * 0.3), r, g, b))
    if not pixels:
        return None
    pixels.sort(reverse=True)
    sample = pixels[: max(50, len(pixels) // 9)]
    return rgb_to_hex(tuple(sum(p[i] for p in sample) / len(sample) for i in (1, 2, 3)))


def fetch_image(url: str) -> Image.Image | None:
    try:
        return Image.open(io.BytesIO(fetch_bytes(url))).convert("RGBA")
    except (OSError, URLError, TimeoutError):
        return None


def pro_acryl_product_maps() -> tuple[dict[str, str], list[PaintEntry]]:
    products = fetch_shopify_products("https://monumenthobbies.com/collections/all/products.json")
    sku_to_name: dict[str, str] = {}
    entries: list[PaintEntry] = []
    for product in products:
        variant = (product.get("variants") or [{}])[0]
        sku = str(variant.get("sku") or "")
        if not sku.startswith("MPA-"):
            continue
        if re.search(r"\b(?:set|1-step|living legend)\b", product.get("title", ""), re.I):
            continue
        suffix = sku.replace("MPA-", "")
        if not re.fullmatch(r"(?:\d{3}|S\d{2}|F\d{2}|D\d{2})", suffix, flags=re.I):
            continue
        title = re.sub(r"^\d+\s*-\s*", "", product.get("title", ""))
        title = re.sub(r"^PRO Acryl\s+", "", title, flags=re.I)
        title = re.sub(r"^Pro Acryl\s+", "", title, flags=re.I)
        name = clean_pro_acryl_name(title)
        if not name:
            continue
        sku_to_name[suffix.upper()] = name
        hex_value = None
        image_url = None
        for image in product.get("images") or []:
            image_url = image.get("src")
            if not image_url:
                continue
            img = fetch_image(image_url)
            if img:
                hex_value = image_color_hex(img, name)
            if hex_value:
                break
        if hex_value:
            entries.append(
                make_entry(
                    "Pro Acryl",
                    name,
                    hex_value,
                    {"type": "product-image-derived", "catalogUrl": "https://monumenthobbies.com/collections/all/products.json", "imageUrl": image_url},
                    sku=sku,
                )
            )
    return sku_to_name, entries


def pro_acryl_chart_entries(sku_to_name: dict[str, str]) -> list[PaintEntry]:
    image_path = CHARTS["pro_acryl"]
    if not image_path.exists():
        return []
    image = Image.open(image_path)
    x_centers = [70 + 120 * i for i in range(9)]
    y_centers = [76 + 124 * i for i in range(17)]
    chart_rows = [
        [("009", "Mahogany"), ("S15", "Dark Burgundy"), ("S19", "Dark Crimson"), ("024", "Black Red"), ("008", "Burnt Red"), ("069", "Burgundy"), ("S37", "Red Oxide"), ("003", "Bold Pyrrole Red"), ("S31", "Orange Red")],
        [("059", "Burnt Sienna"), ("S38", "Orange Oxide"), ("037", "Burnt Orange"), ("071", "Red Orange"), ("S49", "NOVA Orange"), ("007", "Orange"), ("D01", "Orange Yellow"), ("038", "Yellow Ochre"), ("S29", "Bright Yellow Ochre")],
        [("072", "Warm Yellow"), ("006", "Golden Yellow"), ("S36", "Bismuth Yellow"), ("060", "Pale Yellow"), ("S30", "Bright Pale Yellow"), ("057", "Black Green"), ("036", "Dark Camo Green"), ("020", "Camo Green"), ("S06", "Dark Yellow Green")],
        [("065", "Yellow Green"), ("004", "Green"), ("S33", "Bright Green"), ("039", "Bright Yellow Green"), ("058", "Bright Pale Green"), ("066", "Faded Green"), ("D09", "Bright Green Blue"), ("S16", "Green Oxide"), ("S20", "Dark Emerald")],
        [("S01", "Dark Jade"), ("021", "Jade"), ("067", "Bright Jade"), ("S34", "Dark Turquoise"), ("054", "Turquoise"), ("S13", "Dark Sea Ben"), ("S02", "Payne's Grey"), ("056", "Blue Black"), ("D05", "Dark Navy Blue")],
        [("034", "Dark Blue"), ("014", "Dark Grey Blue"), ("S35", "Ultramarine"), ("005", "Blue"), ("012", "Sky Blue"), ("013", "Faded Ultramarine"), ("055", "Grey Blue"), ("S04", "White Blue"), ("035", "Dark Purple")],
        [("S11", "Dark Plum"), ("S03", "Royal Purple"), ("010", "Purple"), ("070", "Plum"), ("063", "Faded Plum"), ("S10", "Dark Magenta"), ("S32", "Dark Hot Pink"), ("011", "Magenta"), ("071", "Pink")],
        [("043", "Pale Pink"), ("068", "Dark Flesh"), ("018", "Burnt Umber"), ("042", "Shadow Flesh"), ("S17", "Advanced Flesh Tone"), ("S05", "Beige Red"), ("024", "Tan Flesh"), ("S41", "Bright Shadow Flesh"), ("008", "Peach Flesh")],
        [("S08", "Dark Warm Flesh"), ("073", "Warm Flesh"), ("041", "Olive Flesh"), ("040", "Black Brown"), ("S14", "Petroleum Brown"), ("019", "Dark Umber"), ("062", "Dark Golden Brown"), ("S09", "Warm Brown"), ("018", "Light Umber")],
        [("S40", "Drab Brown"), ("S25", "Dark Green Brown"), ("S26", "Dark Orange Brown"), ("D20", "Green Brown"), ("S28", "Caramel Brown"), ("S27", "Orange Brown"), ("017", "Golden Brown"), ("061", "Khaki"), ("S23", "Bone")],
        [("S07", "Dark Ivory"), ("023", "Ivory"), ("022", "Bright Ivory"), ("044", "Dark Neutral Grey"), ("016", "Dark Warm Grey"), ("S22", "Brown Grey"), ("013", "Slate Grey"), ("074", "Warm Grey"), ("075", "Neutral Grey")],
        [("D22", "Grey Green"), ("002", "Cool Grey"), ("S12", "Red Grey"), ("D06", "Beige Grey"), ("D21", "Bright Brown Grey"), ("015", "Bright Warm Grey"), ("045", "Bright Neutral Grey"), ("S18", "Heavy Warm White"), ("001", "Bold Titanium White")],
        [("S21", "Heavy Titanium White"), ("S39", "Satin Black"), ("002", "Coal Black"), ("046", "Transparent Blue"), ("047", "Transparent Red"), ("050", "Transparent Orange"), ("048", "Transparent Green"), ("049", "Transparent Yellow"), ("051", "Transparent Purple")],
        [("064", "Transparent White"), ("052", "Transparent Brown"), ("053", "Transparent Black"), ("033", "Metallic Medium"), ("030", "Dark Silver"), ("D10", "Steel"), ("025", "Silver"), ("S24", "Dark Bronze"), ("S42", "Magnesium")],
        [("032", "Bronze"), ("027", "Copper"), ("028", "Rich Gold"), ("031", "Bright Gold"), ("026", "Light Bronze"), ("029", "White Gold"), ("D24", "Payne's Grey Wash"), ("D12", "Petroleum Brown Wash"), ("D23", "Brown Grey Wash")],
        [("200", "Black Wash"), ("201", "Brown Wash"), ("202", "Flesh Wash"), ("D11", "Magenta Wash"), ("F05", "Fluorescent Purple"), ("F02", "Fluorescent Orange"), ("F03", "Fluorescent Yellow"), ("F01", "Fluorescent Red"), ("F06", "Fluorescent Pink")],
        [("F04", "Fluorescent Green")],
    ]

    entries: list[PaintEntry] = []
    for rix, row in enumerate(chart_rows):
        for col, (code, name) in enumerate(row):
            cx = x_centers[col]
            cy = y_centers[rix]
            hex_value = chart_circle_hex(image, cx, cy, name)
            mapped_name = sku_to_name.get(code)
            if mapped_name and SequenceMatcher(None, mapped_name.lower(), name.lower()).ratio() > 0.84:
                name = mapped_name
            entries.append(
                make_entry(
                    "Pro Acryl",
                    name,
                    hex_value,
                    {"type": "chart-image-swatch", "chart": "Pro Acryl swatch chart", "sample": [round(cx), round(cy)]},
                    sku=f"MPA-{code}",
                )
            )
    return entries


def army_painter_product_names() -> tuple[list[str], dict[str, str]]:
    products = fetch_shopify_products("https://thearmypainter.com/collections/warpaints-fanatic/products.json")
    names: list[str] = []
    name_to_sku: dict[str, str] = {}
    for product in products:
        tags = set(product.get("tags") or [])
        variant = (product.get("variants") or [{}])[0]
        sku = str(variant.get("sku") or "")
        if "WARPAINTS FANATIC" not in tags or not sku.endswith("P"):
            continue
        title = product.get("title", "")
        if any(w in title.lower() for w in [" set", "starter set", "mega set", "complete set", "masterclass"]):
            continue
        name = clean_name(
            title.replace("Warpaints Fanatic Effects: ", "")
            .replace("Warpaints Fanatic Metallic: ", "")
            .replace("Warpaints Fanatic: ", "")
        )
        if not name:
            continue
        names.append(name)
        name_to_sku[name.lower()] = sku
    return sorted(set(names)), name_to_sku


def army_painter_chart_entries(reference_names: list[str], name_to_sku: dict[str, str]) -> list[PaintEntry]:
    image_path = CHARTS["army_painter_fanatic"]
    if not image_path.exists() or not reference_names:
        return []
    image = Image.open(image_path)
    ocr, scale = run_upscaled_ocr(image_path, "army_painter_fanatic", scale=3)
    fixes = {
        "Mate White": "Matt White",
        "Amelet Agas": "Amulet Aqua",
        "Amulet Agas": "Amulet Aqua",
        "ArgisAges": "Aegis Aqua",
        "Aegis Agae": "Aegis Aqua",
        "Frost Shee": "Frost Blue",
        "Messy Grece": "Mossy Green",
        "Grotescue Green": "Grotesque Green",
        "Afterton": "Afterglow",
        "Wore Stone": "Worn Stone",
        "Alpha Rise": "Alpha Blue",
        "Olive Dias": "Olive Drab",
        "Stratos Bor": "Stratos Blue",
        "Thunderous Blee": "Thunderous Blue",
        "Leafy Greea": "Leafy Green",
        "Kokee Lavender": "Kraken Lavender",
        "Pink Fotion": "Pink Potion",
        "Violet Coren": "Violet Coven",
        "Ancieat Socae": "Ancient Stone",
    }
    blocked = re.compile(r"(?:WARPAINTS|CONVERSION|ARMY|PAINTER|fanatic|WP|AIR|GW|^\d+$)", re.I)
    entries: list[PaintEntry] = []
    used: set[str] = set()
    for row in ocr:
        text = row["text"].strip()
        if len(text) < 4 or blocked.search(text):
            continue
        if sum(c.isalpha() for c in text) < 4:
            continue
        fixed = fixes.get(text)
        if fixed:
            name = fixed
            score = 1.0
        else:
            name = max(reference_names, key=lambda n: SequenceMatcher(None, text.lower(), n.lower()).ratio())
            score = SequenceMatcher(None, text.lower(), name.lower()).ratio()
        if score < 0.72 or name in used:
            continue
        ox = row["x"] / scale
        oy = row["y"] / scale
        if oy < 60 or oy > image.height - 60:
            continue
        sample_x = max(8, ox - 26)
        sample_y = min(image.height - 8, oy + 15)
        hex_value = median_hex(image, sample_x, sample_y, radius=8)
        used.add(name)
        entries.append(
            make_entry(
                "Army Painter Fanatic",
                name,
                hex_value,
                {"type": "chart-image-swatch", "chart": "Warpaints Fanatic Conversion Chart", "ocrText": text, "ocrScore": round(score, 3), "sample": [round(sample_x), round(sample_y)]},
                sku=name_to_sku.get(name.lower()),
            )
        )
    return entries


def herrick_entries() -> list[PaintEntry]:
    df = pd.read_html(HERRICK_HTML)[0]
    columns = {
        "Citadel": "Games Workshop",
        "AP Fanatic": "Army Painter Fanatic",
        "Monument Hobbies Pro Acryl": "Pro Acryl",
        "Vallejo GC": "Vallejo Game Color",
    }
    entries: list[PaintEntry] = []
    for _, row in df.iterrows():
        hex_value = normalize_hex(row.get("Hex"))
        if not hex_value:
            continue
        for column, brand in columns.items():
            name = clean_name(row.get(column))
            if not name:
                continue
            entries.append(
                make_entry(
                    brand,
                    name,
                    hex_value,
                    {"type": "html-table-swatch", "page": "Herrick Games paint comparison chart", "colour": clean_name(row.get("Colour"))},
                )
            )
    return entries


def dakka_entries() -> tuple[list[PaintEntry], list[str]]:
    df = pd.read_html(DAKKA_HTML)[6]
    entries: list[PaintEntry] = []
    ttc_names: list[str] = []
    mappings = {
        1: "Games Workshop",
        3: "Vallejo Game Color",
        13: "Two Thin Coats",
    }
    for _, row in df.iterrows():
        hex_value = normalize_hex(row.get(14))
        if not hex_value:
            continue
        for col, brand in mappings.items():
            raw_name = row.get(col)
            if re.match(r"^\s*\d+\s+", str(raw_name)):
                continue
            name = clean_name(raw_name)
            if not name:
                continue
            if brand == "Two Thin Coats":
                ttc_names.append(name)
            entries.append(
                make_entry(
                    brand,
                    name,
                    hex_value,
                    {"type": "compatibility-table-hex", "page": "DakkaDakka paint range compatibility chart"},
                )
            )
    return entries, sorted(set(ttc_names))


def two_thin_coats_chart_entries(reference_names: list[str]) -> list[PaintEntry]:
    image_path = CHARTS["two_thin_coats"]
    if not image_path.exists() or not reference_names:
        return []
    image = Image.open(image_path)
    ocr = run_ocr(image_path, "two_thin_coats")
    title_x = [93, 361, 628, 896, 1163, 1431]
    blocked = {"PAINT COMPARISON CHART 2024", "TWO THIN COATS", "DUNCAN RHODES"}
    fixes = {
        "BERSERKER REI": "Berserker Red",
        "EMPERUR REU": "Emperor Red",
        "PANZER YELLUW": "Panzer Yellow",
        "ACKPEN EYE YELLI": "Serpent Eye Yellow",
        "FLAK GUN YELLUM": "Flak Gun Yellow",
        "EWIN SUNS YELLUS": "Twin Suns Yellow",
        "SUN KLEACH YELLUM": "Sun Bleach Yellow",
        "RAY HIN HIM": "Ray Gun Glow",
        "VUN EVILE PUKPLE": "Von Evil Purple",
        "IENCHANIKESS PUKPLE": "Enchantress Purple",
        "KUYAL CLUAK": "Royal Cloak",
        "SWUKU HIL BUKBUNUI": "Sword Hilt Burgundy",
        "NEU PA": "Neo Pink",
        "WASTELANU BHUWN": "Wasteland Brown",
    }
    reject_tokens = re.compile(r"\b(?:N/?A|VMCI|VMU|CAP|CLOUD|YELLU$|PUK|BUK|RIN-|IREN|HIN|TUNES|WASHI|NAIV|JA VM|I/A)\b", re.I)
    entries: list[PaintEntry] = []
    used: set[str] = set()
    for row in ocr:
        text = row["text"].strip()
        if text in blocked or "(" in text or len(text) < 5:
            continue
        upper_ratio = sum(c.isupper() for c in text if c.isalpha()) / max(1, sum(c.isalpha() for c in text))
        if upper_ratio < 0.78:
            continue
        cx = row["x"] + row["width"] / 2
        nearest_x = min(title_x, key=lambda x: abs(x - cx))
        if abs(nearest_x - cx) > 95:
            continue
        if row["y"] < 170 or row["y"] > 2320:
            continue
        fixed_name = fixes.get(text.upper())
        match = max(reference_names, key=lambda n: SequenceMatcher(None, text.lower(), n.lower()).ratio())
        score = SequenceMatcher(None, text.lower(), match.lower()).ratio()
        if fixed_name:
            name = fixed_name
        elif score >= 0.82:
            name = match
        elif reject_tokens.search(text) or not re.fullmatch(r"[A-Z][A-Z '&-]+", text):
            continue
        else:
            name = clean_name(text.title())
        if not name or name in used:
            continue
        swatch_x = nearest_x - 55
        swatch_y = row["y"] + 24
        hex_value = median_color_from_circle(image, swatch_x, swatch_y, 28)
        used.add(name)
        entries.append(
            make_entry(
                "Two Thin Coats",
                name,
                hex_value,
                {"type": "chart-image-swatch", "chart": "Two Thin Coats Paint Comparison Chart 2024", "ocrText": text, "ocrScore": round(score, 3), "sample": [round(swatch_x), round(swatch_y)]},
            )
        )
    return entries


def merge_entries(entries: Iterable[PaintEntry]) -> list[dict]:
    best: dict[tuple[str, str], PaintEntry] = {}
    for entry in entries:
        if entry.brand not in BRAND_ORDER:
            continue
        priority = SOURCE_PRIORITY.get(entry.source.get("type"), 0)
        key = key_for(entry.brand, entry.name)
        if key not in best or priority > SOURCE_PRIORITY.get(best[key].source.get("type"), 0):
            best[key] = entry
    rows = [entry.__dict__ for entry in best.values()]
    rows.sort(key=lambda e: (BRAND_ORDER.index(e["brand"]), e["name"].lower()))
    return rows


def main() -> None:
    ensure_sources()
    entries: list[PaintEntry] = []

    entries.extend(spreadsheet_entries())
    entries.extend(vgc_chart_entries())

    sku_to_name, pro_product_entries = pro_acryl_product_maps()
    entries.extend(pro_product_entries)
    entries.extend(pro_acryl_chart_entries(sku_to_name))

    ap_names, ap_skus = army_painter_product_names()
    entries.extend(army_painter_chart_entries(ap_names, ap_skus))
    entries.extend(herrick_entries())
    dakka, ttc_names = dakka_entries()
    entries.extend(dakka)
    entries.extend(two_thin_coats_chart_entries(ttc_names))

    rows = merge_entries(entries)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")

    counts = {brand: 0 for brand in BRAND_ORDER}
    source_counts: dict[str, int] = defaultdict(int)
    for row in rows:
        counts[row["brand"]] += 1
        source_counts[row["source"]["type"]] += 1
    print(f"wrote {OUT} with {len(rows)} paints")
    for brand in BRAND_ORDER:
        print(f"{brand}: {counts[brand]}")
    print("sources:")
    for source, count in sorted(source_counts.items()):
        print(f"  {source}: {count}")


if __name__ == "__main__":
    main()
