#!/usr/bin/env python3
"""Audit paint database entries for common-sense name/color mismatches."""

from __future__ import annotations

import colorsys
import csv
import json
import re
from collections import defaultdict
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "paints.json"
REPORT_DIR = ROOT / "reports"
CSV_OUT = REPORT_DIR / "paint_database_audit.csv"
MD_OUT = REPORT_DIR / "paint_database_audit.md"


def hex_to_rgb(value: str) -> tuple[int, int, int]:
    value = value.strip().lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def hsv(value: str) -> tuple[float, float, float]:
    r, g, b = hex_to_rgb(value)
    return colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)


def family_from_hex(value: str) -> str:
    h, s, v = hsv(value)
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


EXPECTED_RULES: list[tuple[str, set[str], str]] = [
    (r"\b(?:black(?!\s+(?:green|red))|obsidian|coal|noir|abaddon|nuln|chaos)\b", {"black", "grey", "brown"}, "black name should be black/grey"),
    (r"\b(?:white|ivory|wraithbone|off-?white|pallid|pale sand)\b", {"white", "grey", "yellow", "orange", "teal"}, "white/ivory name should be pale"),
    (r"\b(?:grey|gray|slate|stone|dungeon|carcharodon|dawnstone|administratum|mechanicus|neutral)\b", {"grey", "black", "blue", "teal", "green", "brown", "yellow", "orange", "red", "white"}, "grey/stone name should be neutral-ish"),
    (r"\b(?:blue|ultramarine|navy|sapphire|kantor|caledor|macragge|celestial|lothern|nightshade)\b", {"blue", "teal", "purple", "grey", "black", "white"}, "blue name should be blue/teal/purple/grey"),
    (r"\b(?:turquoise|aqua|teal|sotek|ahriman|hydra)\b", {"teal", "blue", "green", "grey"}, "turquoise/aqua name should be teal/blue/green"),
    (r"\b(?:green|goblin|moot|warpstone|caliban|forest|orc|ork|jade|emerald|nurgling|deathworld|straken|ghoul)\b", {"green", "teal", "yellow", "grey", "black", "brown", "orange", "red"}, "green/jade name should be green/teal/yellow-green"),
    (r"\b(?:yellow|sun|moon|dorn|yriel|flash gitz|averland|skulker|ochre|daemonic|bile|olive)\b", {"yellow", "orange", "green", "white", "teal", "brown", "black"}, "yellow/ochre name should be yellow/orange/green"),
    (r"\b(?:orange|jokaero|troll slayer|squig|fire dragon|inferno|lava|flame|rust)\b", {"orange", "red", "brown", "yellow", "green", "teal"}, "orange/fire/rust name should be orange/red/brown"),
    (r"\b(?:red|scarlet|crimson|khorne|mephiston|wazdakka|evil sunz|blood|gory|demon|berserker|dragon)\b", {"red", "orange", "pink", "brown", "purple", "black"}, "red/blood name should be red/orange/pink/brown"),
    (r"\b(?:pink|rose|fuchsia|magenta|fulgrim|squid)\b", {"pink", "red", "purple", "white"}, "pink/magenta name should be pink/red/purple"),
    (r"\b(?:purple|violet|plum|xereus|xerus|naggaroth|amethyst|sorcerer|royal cloak)\b", {"purple", "pink", "blue", "red", "black", "grey"}, "purple/violet name should be purple/pink/blue"),
    (r"\b(?:brown|leather|umber|mournfang|rhinox|doombull|dryad|bark|soil|mud|earth|drab|fur|wood|boar|cork|cuirass|chestnut)\b", {"brown", "orange", "red", "yellow", "grey", "black"}, "brown/leather/earth name should be brown/orange/red/grey"),
    (r"\b(?:flesh|skin|skintone|barbarian|dwarf|elf|cadian|kislev|bugman|ratskin|paladin)\b", {"orange", "red", "yellow", "brown", "pink", "white", "green", "grey"}, "flesh/skin name should be flesh-toned"),
    (r"\b(?:gold|brass|bronze|copper|metal|steel|silver|chainmail|gunmetal|mithril|leadbelcher|ironbreaker|tinny|sir coates)\b", {"grey", "yellow", "orange", "brown", "black", "white", "red", "teal"}, "metallic name should be metallic neutral/yellow/orange/brown"),
]

WEAK_SOURCE = {"compatibility-table-hex", "product-image-derived"}


def expected_issues(row: dict) -> list[str]:
    name = row["name"].lower()
    family = row["colorFamily"]
    h, s, v = hsv(row["hex"])
    issues: list[str] = []
    for pattern, allowed, reason in EXPECTED_RULES:
        if re.search(pattern, name, re.I) and family not in allowed:
            issues.append(f"{reason}; got {family}")
    if "white" in name and v < 0.65:
        issues.append(f"white name is too dark; value={v:.2f}")
    if "black" in name and not re.search(r"\bblack\s+(?:green|red)\b", name) and v > 0.42:
        issues.append(f"black name is too light; value={v:.2f}")
    if re.search(r"\b(?:fluorescent|fluo|bright|vivid|flash|sun|moon|yellow|orange)\b", name) and v < 0.30:
        issues.append(f"bright/fluo name is very dark; value={v:.2f}")
    if re.search(r"\b(?:grey|gray|black|white|silver|steel|neutral)\b", name) and s > 0.62 and not re.search(r"\b(?:blue|green|red|brown|yellow|purple|pink|gold|bronze|copper)\b", name):
        issues.append(f"neutral name is highly saturated; saturation={s:.2f}")
    if row["source"]["type"] in WEAK_SOURCE:
        issues.append(f"weak source: {row['source']['type']}")
    return issues


def main() -> None:
    rows = json.loads(DATA.read_text())
    issues = []

    by_name: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for row in rows:
        by_name[(row["brand"], re.sub(r"[^a-z0-9]+", " ", row["name"].lower()).strip())].append(row)

    for row in rows:
        row_issues = expected_issues(row)
        if len(by_name[(row["brand"], re.sub(r"[^a-z0-9]+", " ", row["name"].lower()).strip())]) > 1:
            row_issues.append("duplicate normalized brand+name")
        severity = "ok"
        if any("got" in issue or "too" in issue or "conflicting" in issue for issue in row_issues):
            severity = "review"
        elif row_issues:
            severity = "weak"
        if row_issues:
            issues.append(
                {
                    "severity": severity,
                    "brand": row["brand"],
                    "name": row["name"],
                    "sku": row.get("sku") or "",
                    "hex": row["hex"],
                    "family": row["colorFamily"],
                    "source": row["source"]["type"],
                    "issues": "; ".join(row_issues),
                }
            )

    issues.sort(key=lambda r: ({"review": 0, "weak": 1, "ok": 2}[r["severity"]], r["brand"], r["name"]))

    REPORT_DIR.mkdir(exist_ok=True)
    with CSV_OUT.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=["severity", "brand", "name", "sku", "hex", "family", "source", "issues"])
        writer.writeheader()
        writer.writerows(issues)

    review = [r for r in issues if r["severity"] == "review"]
    weak = [r for r in issues if r["severity"] == "weak"]
    lines = [
        "# Paint Database Audit",
        "",
        f"Rows audited: {len(rows)}",
        f"Review findings: {len(review)}",
        f"Weak-source notes: {len(weak)}",
        "",
        "## Review Findings",
        "",
    ]
    for item in review[:200]:
        lines.append(f"- `{item['brand']}` / `{item['name']}` / `{item['hex']}` / `{item['source']}`: {item['issues']}")
    if len(review) > 200:
        lines.append(f"- ... {len(review) - 200} more in `{CSV_OUT}`")
    lines.extend(["", "## Weak Source Summary", ""])
    source_counts = defaultdict(int)
    for item in weak:
        source_counts[item["source"]] += 1
    for source, count in sorted(source_counts.items()):
        lines.append(f"- `{source}`: {count}")
    MD_OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(f"audited {len(rows)} rows")
    print(f"review findings: {len(review)}")
    print(f"weak-source notes: {len(weak)}")
    print(CSV_OUT)
    print(MD_OUT)


if __name__ == "__main__":
    main()
