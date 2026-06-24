# Pigment Match

A local, static web app for matching a picked color to nearby miniature paints.

## Run locally

```bash
python3 -m http.server 5173
```

Then open `http://localhost:5173`.

## Paint database

The checked-in `data/paints.json` is generated from `scripts/build_paint_database.py`.
The current database has 849 paints:

- Games Workshop: 187
- Two Thin Coats: 168
- Army Painter Fanatic: 143
- Pro Acryl: 159
- Vallejo Game Color: 192

The builder merges sources by evidence quality. Direct chart/spreadsheet swatches
win first, then official product-image derived colors, then HTML table swatches,
then compatibility-table hex values as a final fallback. Every paint entry has
`source.type` metadata so weaker values can be replaced later.

Current source mix:

- `chart-image-swatch`: 512
- `spreadsheet-cell-swatch`: 152
- `html-table-swatch`: 133
- `compatibility-table-hex`: 46
- `product-image-derived`: 6

Run `scripts/audit_paint_database.py` after rebuilding to regenerate
`reports/paint_database_audit.md` and the CSV detail report.

## Rebuild the paint database

```bash
/Users/mercury/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3 scripts/build_paint_database.py
```

The script uses the user-provided chart images/PDF-derived assets, the public
Herrick and DakkaDakka charts, the linked Google Sheet export, and official
Shopify product feeds for Army Painter Fanatic and Pro Acryl.
