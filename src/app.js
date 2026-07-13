const BRANDS = [
  "Games Workshop",
  "Two Thin Coats",
  "Army Painter Fanatic",
  "Pro Acryl",
  "Vallejo Game Color",
];

const SAMPLE_CHARTS = [
  {
    brand: "Games Workshop",
    title: "Games Workshop",
    description: "Citadel conversion chart",
    src: "assets/charts/games-workshop.png",
  },
  {
    brand: "Two Thin Coats",
    title: "Two Thin Coats",
    description: "Paint comparison chart",
    src: "assets/charts/two-thin-coats.png",
  },
  {
    brand: "Army Painter Fanatic",
    title: "Army Painter Fanatic",
    description: "Warpaints Fanatic chart",
    src: "assets/charts/army-painter-fanatic.png",
  },
  {
    brand: "Pro Acryl",
    title: "Pro Acryl",
    description: "Swatch chart",
    src: "assets/charts/pro-acryl.png",
  },
  {
    brand: "Vallejo Game Color",
    title: "Vallejo Game Color",
    description: "Game Color chart",
    src: "assets/charts/vallejo-game-color.png",
  },
];

const els = {
  databaseStatus: document.querySelector("#databaseStatus"),
  resultSummary: document.querySelector("#resultSummary"),
  results: document.querySelector("#results"),
  hexInput: document.querySelector("#hexInput"),
  selectedSwatch: document.querySelector("#selectedSwatch"),
  selectedMeta: document.querySelector("#selectedMeta"),
  paintPicker: document.querySelector("#paintPicker"),
  paintSearch: document.querySelector("#paintSearch"),
  paintPickerList: document.querySelector("#paintPickerList"),
  sameFamily: document.querySelector("#sameFamily"),
  hideEffects: document.querySelector("#hideEffects"),
  hideMetallics: document.querySelector("#hideMetallics"),
  showSource: document.querySelector("#showSource"),
  brandFilterSummary: document.querySelector("#brandFilterSummary"),
  brandFilterOptions: document.querySelector("#brandFilterOptions"),
  resultsTitle: document.querySelector("#resultsTitle"),
  matchesTab: document.querySelector("#matchesTab"),
  blendLabTab: document.querySelector("#blendLabTab"),
  blendLab: document.querySelector("#blendLab"),
  canvas: document.querySelector("#imageCanvas"),
  dropZone: document.querySelector("#dropZone"),
  imageViewport: document.querySelector("#imageViewport"),
  emptyState: document.querySelector("#emptyState"),
  fileInput: document.querySelector("#fileInput"),
  urlForm: document.querySelector("#urlForm"),
  imageUrl: document.querySelector("#imageUrl"),
  loupe: document.querySelector("#loupe"),
  nativeEyeDropper: document.querySelector("#nativeEyeDropper"),
  sampleMenu: document.querySelector("#sampleMenu"),
  sampleMenuOptions: document.querySelector("#sampleMenuOptions"),
  zoomOut: document.querySelector("#zoomOut"),
  zoomIn: document.querySelector("#zoomIn"),
  zoomReset: document.querySelector("#zoomReset"),
  zoomLabel: document.querySelector("#zoomLabel"),
};

const ctx = els.canvas.getContext("2d", { willReadFrequently: true });
let paints = [];
let currentHex = "#2d6f91";
let hasImage = false;
let activeImage = null;
let zoomLevel = 1;
let selectedBrands = new Set(BRANDS);
let blendBrands = new Set();
let activeView = "matches";
let blendRows = [];
let blendResultMode = "target";
let blendFilterOpen = false;
let nearestBrands = new Set(BRANDS);
let nearestFilterOpen = false;
let paintPickerOpen = false;
let paintPickerActiveIndex = -1;
let paintPickerResults = [];
let suppressBlendLabClickUntil = 0;

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 8;
const ZOOM_STEP = 1.25;
const BLEND_RATIOS = [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7, 0.25, 0.75];
const EFFECT_PAINT_RE = /\b(?:wash|shade|contrast|speed\s*paint|speedpaint|transparent|translucent|ink)\b/i;
const METALLIC_PAINT_RE = /\b(?:metallic|metal|gold|silver|bronze|copper|brass|chainmail|gunmetal|mithril|leadbelcher|ironbreaker|tinny|runefang|auric|gehennas?|hashut)\b/i;

function clamp01(n) {
  return Math.min(1, Math.max(0, n));
}

function hexToRgb(hex) {
  const value = hex.trim().replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(value)) return null;
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }) {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

function srgbToLinear(value) {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value) {
  const clamped = Math.min(1, Math.max(0, value));
  const srgb = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
  return Math.round(srgb * 255);
}

function rgbToOklab(rgb) {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const lRoot = Math.cbrt(l);
  const mRoot = Math.cbrt(m);
  const sRoot = Math.cbrt(s);
  return {
    l: 0.2104542553 * lRoot + 0.793617785 * mRoot - 0.0040720468 * sRoot,
    a: 1.9779984951 * lRoot - 2.428592205 * mRoot + 0.4505937099 * sRoot,
    b: 0.0259040371 * lRoot + 0.7827717662 * mRoot - 0.808675766 * sRoot,
  };
}

function oklabDistance(a, b) {
  return Math.hypot(a.l - b.l, a.a - b.a, a.b - b.b);
}

function colorFamily(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return "unknown";
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let hue = 0;
  if (delta !== 0) {
    if (max === r) hue = 60 * (((g - b) / delta) % 6);
    if (max === g) hue = 60 * ((b - r) / delta + 2);
    if (max === b) hue = 60 * ((r - g) / delta + 4);
  }
  if (hue < 0) hue += 360;
  const sat = max === 0 ? 0 : delta / max;
  if (max < 0.13) return "black";
  if (sat < 0.11 && max > 0.86) return "white";
  if (sat < 0.14) return "grey";
  if (hue < 16 || hue >= 345) return "red";
  if (hue < 42) return max > 0.45 ? "orange" : "brown";
  if (hue < 68) return "yellow";
  if (hue < 165) return "green";
  if (hue < 205) return "teal";
  if (hue < 255) return "blue";
  if (hue < 305) return "purple";
  return "pink";
}

function normalizeHex(value) {
  const raw = value.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw.split("").map((c) => c + c).join("").toLowerCase()}`;
  }
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw.toLowerCase()}`;
  return null;
}

function sourceLabel(source) {
  if (!source) return "unknown source";
  if (source.type === "scraped-image-derived") return "image-derived from product feed";
  if (source.type === "curated-seed") return "curated seed";
  return source.type;
}

function isEffectPaint(paint) {
  return EFFECT_PAINT_RE.test(paint.name);
}

function isMetallicPaint(paint) {
  if (/\b(?:steel legion drab|steel grey|steel gray)\b/i.test(paint.name)) return false;
  return METALLIC_PAINT_RE.test(paint.name);
}

function paintPassesFilters(paint) {
  if (!selectedBrands.has(paint.brand)) return false;
  if (els.hideEffects.checked && isEffectPaint(paint)) return false;
  if (els.hideMetallics.checked && isMetallicPaint(paint)) return false;
  return true;
}

function selectablePaints() {
  return paints.filter(paintPassesFilters);
}

function paintPassesNearestFilters(paint) {
  if (!nearestBrands.has(paint.brand)) return false;
  if (els.hideEffects.checked && isEffectPaint(paint)) return false;
  if (els.hideMetallics.checked && isMetallicPaint(paint)) return false;
  return true;
}

function nearestSelectablePaints() {
  return paints.filter(paintPassesNearestFilters);
}

function findPaintById(id) {
  return paints.find((paint) => paint.id === Number(id));
}

function findSelectablePaintById(id) {
  const paint = findPaintById(id);
  return paint && paintPassesFilters(paint) ? paint : null;
}

function rankMatches(hex) {
  const rgb = hexToRgb(hex);
  const targetLab = rgbToOklab(rgb);
  const targetFamily = colorFamily(hex);
  const byBrand = new Map();
  for (const paint of selectablePaints()) {
    const distance = oklabDistance(targetLab, paint.lab);
    const familyPenalty =
      els.sameFamily.checked && paint.colorFamily !== targetFamily ? 0.025 : 0;
    const scored = { ...paint, distance, score: distance + familyPenalty };
    if (!byBrand.has(paint.brand)) byBrand.set(paint.brand, []);
    byBrand.get(paint.brand).push(scored);
  }
  return BRANDS.filter((brand) => selectedBrands.has(brand)).map((brand) => ({
    brand,
    matches: (byBrand.get(brand) || []).sort((a, b) => a.score - b.score).slice(0, 2),
  }));
}

function nearestPaintsForHex(hex, limit = 5) {
  const targetLab = rgbToOklab(hexToRgb(hex));
  return nearestSelectablePaints()
    .map((paint) => {
      const distance = oklabDistance(targetLab, paint.lab);
      return { ...paint, distance, score: distance };
    })
    .sort((a, b) => a.distance - b.distance)
    .slice(0, limit);
}

function blendHex(firstHex, secondHex, firstRatio) {
  const first = hexToRgb(firstHex);
  const second = hexToRgb(secondHex);
  const blended = {
    r: linearToSrgb(srgbToLinear(first.r) * firstRatio + srgbToLinear(second.r) * (1 - firstRatio)),
    g: linearToSrgb(srgbToLinear(first.g) * firstRatio + srgbToLinear(second.g) * (1 - firstRatio)),
    b: linearToSrgb(srgbToLinear(first.b) * firstRatio + srgbToLinear(second.b) * (1 - firstRatio)),
  };
  return rgbToHex(blended);
}

function blendPaints(rows) {
  const activeRows = rows
    .map((row) => ({ ...row, paint: findSelectablePaintById(row.paintId), ratio: Number(row.ratio) || 0 }))
    .filter((row) => row.paint && row.ratio > 0);
  const total = activeRows.reduce((sum, row) => sum + row.ratio, 0);
  if (!activeRows.length || total <= 0) return null;
  const blended = activeRows.reduce(
    (mix, row) => {
      const weight = row.ratio / total;
      const rgb = hexToRgb(row.paint.hex);
      return {
        r: mix.r + srgbToLinear(rgb.r) * weight,
        g: mix.g + srgbToLinear(rgb.g) * weight,
        b: mix.b + srgbToLinear(rgb.b) * weight,
      };
    },
    { r: 0, g: 0, b: 0 },
  );
  return rgbToHex({
    r: linearToSrgb(blended.r),
    g: linearToSrgb(blended.g),
    b: linearToSrgb(blended.b),
  });
}

function blendRowsHex(rows) {
  const activeRows = rows
    .map((row) => ({ ...row, paint: findSelectablePaintById(row.paintId), ratio: Number(row.ratio) || 0 }))
    .filter((row) => row.paint && row.ratio > 0);
  const total = activeRows.reduce((sum, row) => sum + row.ratio, 0);
  if (!activeRows.length || total <= 0) return null;
  const blended = activeRows.reduce(
    (mix, row) => {
      const weight = row.ratio / total;
      const rgb = hexToRgb(row.paint.hex);
      return {
        r: mix.r + srgbToLinear(rgb.r) * weight,
        g: mix.g + srgbToLinear(rgb.g) * weight,
        b: mix.b + srgbToLinear(rgb.b) * weight,
      };
    },
    { r: 0, g: 0, b: 0 },
  );
  return rgbToHex({
    r: linearToSrgb(blended.r),
    g: linearToSrgb(blended.g),
    b: linearToSrgb(blended.b),
  });
}

function suggestLockedBlend() {
  const targetLab = rgbToOklab(hexToRgb(currentHex));
  const normalizedRows = blendRows
    .map((row) => ({
      ...row,
      paintLocked: Boolean(row.paintLocked || row.locked),
      ratioLocked: Boolean(row.ratioLocked || row.locked),
      ratio: Math.max(0, Math.round(Number(row.ratio) || 0)),
    }))
    .filter((row) => findSelectablePaintById(row.paintId));
  const fixedRows = normalizedRows.filter((row) => row.ratioLocked);
  const fixedTotal = fixedRows.reduce((sum, row) => sum + row.ratio, 0);
  if (fixedTotal > 100) return null;

  const variableLockedRows = normalizedRows.filter((row) => row.paintLocked && !row.ratioLocked);
  const remaining = 100 - fixedTotal;
  const lockedIds = new Set([...fixedRows, ...variableLockedRows].map((row) => row.paintId));
  const candidates = selectablePaints()
    .filter((paint) => !lockedIds.has(paint.id))
    .map((paint) => ({
      ...paint,
      targetDistance: oklabDistance(targetLab, paint.lab),
    }))
    .sort((a, b) => a.targetDistance - b.targetDistance)
    .slice(0, 120);

  let best = null;
  const consider = (extraRows, splitPenalty = 0) => {
    const rows = [...fixedRows, ...extraRows];
    const hex = blendRowsHex(rows);
    if (!hex) return;
    const distance = oklabDistance(targetLab, rgbToOklab(hexToRgb(hex)));
    const score = distance + splitPenalty + (extraRows.length > 1 ? 0.001 : 0);
    if (!best || score < best.score) best = { rows, distance, score };
  };

  if (variableLockedRows.length === 1) {
    consider([{ ...variableLockedRows[0], ratio: remaining }]);
  } else if (variableLockedRows.length === 2) {
    for (let firstRatio = 0; firstRatio <= remaining; firstRatio += 1) {
      consider([
        { ...variableLockedRows[0], ratio: firstRatio },
        { ...variableLockedRows[1], ratio: remaining - firstRatio },
      ]);
    }
  } else if (variableLockedRows.length > 2) {
    const baseRatio = Math.floor(remaining / variableLockedRows.length);
    let remainder = remaining - baseRatio * variableLockedRows.length;
    consider(variableLockedRows.map((row) => ({
      ...row,
      ratio: baseRatio + (remainder-- > 0 ? 1 : 0),
    })));
  } else {
    if (!candidates.length) return null;
    for (const paint of candidates) {
      consider([{ paintId: paint.id, ratio: remaining, paintLocked: false, ratioLocked: false }]);
    }

    if (remaining >= 2 && candidates.length > 1) {
      const ratioSteps = [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7, 0.25, 0.75];
    for (let i = 0; i < candidates.length - 1; i += 1) {
      for (let j = i + 1; j < candidates.length; j += 1) {
        for (const step of ratioSteps) {
          const firstRatio = Math.max(1, Math.min(remaining - 1, Math.round(remaining * step)));
          const secondRatio = remaining - firstRatio;
          consider(
            [
              { paintId: candidates[i].id, ratio: firstRatio, paintLocked: false, ratioLocked: false },
              { paintId: candidates[j].id, ratio: secondRatio, paintLocked: false, ratioLocked: false },
            ],
            Math.abs(step - 0.5) * 0.004,
          );
        }
      }
    }
    }
  }

  return best;
}

function suggestBlendForBrand(brand, targetHex) {
  const targetLab = rgbToOklab(hexToRgb(targetHex));
  const brandPaints = selectablePaints()
    .filter((paint) => paint.brand === brand)
    .map((paint) => ({
      ...paint,
      targetDistance: oklabDistance(targetLab, paint.lab),
    }))
    .sort((a, b) => a.targetDistance - b.targetDistance);
  if (brandPaints.length < 2) return null;

  let best = null;
  for (let i = 0; i < brandPaints.length - 1; i += 1) {
    for (let j = i + 1; j < brandPaints.length; j += 1) {
      const bestRankInPair = Math.min(i, j);
      const topAnchorInPair = i < 2 || j < 2;
      for (const ratio of BLEND_RATIOS) {
        const hex = blendHex(brandPaints[i].hex, brandPaints[j].hex, ratio);
        const distance = oklabDistance(targetLab, rgbToOklab(hexToRgb(hex)));
        const topAnchorShare = Math.max(i < 2 ? ratio : 0, j < 2 ? 1 - ratio : 0);
        const closestPaintShare = i < j ? ratio : 1 - ratio;
        const ratioPenalty = Math.abs(ratio - 0.5) * 0.014;
        const topAnchorPenalty = topAnchorInPair ? 0 : 0.018 + Math.min(0.02, bestRankInPair * 0.002);
        const thinAnchorPenalty = topAnchorInPair && topAnchorShare <= 0.25 ? 0.012 : 0;
        const closestSharePenalty = closestPaintShare <= 0.25 ? 0.008 : closestPaintShare < 0.35 ? 0.003 : 0;
        const rankPenalty = bestRankInPair * 0.0012 + (i + j) * 0.00008;
        const score =
          distance +
          ratioPenalty +
          topAnchorPenalty +
          thinAnchorPenalty +
          closestSharePenalty +
          rankPenalty;
        if (!best || score < best.score) {
          best = {
            first: brandPaints[i],
            second: brandPaints[j],
            firstRatio: ratio,
            secondRatio: 1 - ratio,
            hex,
            family: colorFamily(hex),
            distance,
            score,
          };
        }
      }
    }
  }

  if (!best) return null;
  best.firstDistance = oklabDistance(targetLab, best.first.lab);
  best.secondDistance = oklabDistance(targetLab, best.second.lab);
  return best;
}

function selectedPaintCount() {
  return selectablePaints().length;
}

function renderBrandFilters() {
  els.brandFilterOptions.innerHTML = BRANDS.map(
    (brand) => `
      <label class="filter-option">
        <input type="checkbox" value="${brand}" ${selectedBrands.has(brand) ? "checked" : ""} />
        <span>${brand}</span>
      </label>
    `,
  ).join("");
}

function renderBrandFilterSummary() {
  const selectedCount = selectedBrands.size;
  els.brandFilterSummary.textContent =
    selectedCount === BRANDS.length ? "All ranges" : `${selectedCount} selected`;
}

function renderSampleMenu() {
  els.sampleMenuOptions.innerHTML = SAMPLE_CHARTS.map(
    (chart) => `
      <button class="sample-menu-option" type="button" data-src="${chart.src}">
        <span class="sample-menu-title">${chart.title}</span>
        <span class="sample-menu-description">${chart.description}</span>
      </button>
    `,
  ).join("");
}

function searchablePaintText(paint) {
  return `${paint.brand} ${paint.name} ${paint.hex} ${paint.colorFamily} ${paint.sku || ""}`.toLowerCase();
}

function paintSearchResults(query) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const source = terms.length
    ? selectablePaints().filter((paint) => terms.every((term) => searchablePaintText(paint).includes(term)))
    : selectablePaints();
  return source.slice(0, 160);
}

function renderPaintPicker() {
  if (!paintPickerOpen) {
    els.paintPickerList.hidden = true;
    return;
  }

  const query = els.paintSearch.value;
  paintPickerResults = paintSearchResults(query);
  paintPickerActiveIndex = Math.min(paintPickerActiveIndex, paintPickerResults.length - 1);
  if (paintPickerActiveIndex < 0 && paintPickerResults.length) paintPickerActiveIndex = 0;

  if (!paintPickerResults.length) {
    els.paintPickerList.innerHTML = `<div class="paint-picker-empty">No paints found</div>`;
    els.paintPickerList.hidden = false;
    return;
  }

  let index = 0;
  els.paintPickerList.innerHTML = BRANDS.map((brand) => {
    const brandPaints = paintPickerResults.filter((paint) => paint.brand === brand);
    if (!brandPaints.length) return "";
    const items = brandPaints
      .map((paint) => {
        const activeClass = index === paintPickerActiveIndex ? " is-active" : "";
        const item = `
          <button class="paint-picker-option${activeClass}" type="button" data-index="${index}">
            <span class="paint-picker-swatch" style="background:${paint.hex}"></span>
            <span class="paint-picker-copy">
              <span class="paint-picker-name">${paint.name}</span>
              <span class="paint-picker-meta">${paint.hex} · ${paint.colorFamily}</span>
            </span>
          </button>
        `;
        index += 1;
        return item;
      })
      .join("");
    return `
      <section class="paint-picker-group">
        <div class="paint-picker-heading">${brand}</div>
        ${items}
      </section>
    `;
  }).join("");
  els.paintPickerList.hidden = false;
}

function openPaintPicker() {
  paintPickerOpen = true;
  paintPickerActiveIndex = -1;
  renderPaintPicker();
}

function closePaintPicker() {
  paintPickerOpen = false;
  paintPickerActiveIndex = -1;
  els.paintPickerList.hidden = true;
}

function choosePaint(index) {
  const paint = paintPickerResults[index];
  if (!paint) return;
  els.paintSearch.value = `${paint.brand} · ${paint.name}`;
  setColor(paint.hex);
  closePaintPicker();
}

function blendPaintLabel(paint) {
  return `${paint.brand} · ${paint.name} (${paint.hex})`;
}

function exactPaintFromBlendSearch(value) {
  const query = value.trim().toLowerCase();
  if (!query) return null;
  return selectablePaints().find((paint) => blendPaintLabel(paint).toLowerCase() === query) || null;
}

function blendPaintSearchResults(query) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const source = terms.length
    ? selectablePaints().filter((paint) => terms.every((term) => searchablePaintText(paint).includes(term)))
    : selectablePaints();
  return source.slice(0, 60);
}

function closeBlendPaintPicker(input, restoreSelection = false) {
  const picker = input?.closest(".blend-paint-picker");
  const list = picker?.querySelector(".blend-paint-options");
  if (!input || !list) return;
  if (restoreSelection) {
    const row = input.closest(".blend-row");
    const paint = row ? findSelectablePaintById(blendRows[Number(row.dataset.index)]?.paintId) : null;
    if (paint) input.value = blendPaintLabel(paint);
  }
  input.setAttribute("aria-expanded", "false");
  input.dataset.activeIndex = "-1";
  list.hidden = true;
}

function positionBlendPaintPicker(input, list) {
  const rect = input.getBoundingClientRect();
  const margin = 12;
  const width = Math.min(Math.max(rect.width, 420), window.innerWidth - margin * 2);
  const left = Math.min(Math.max(rect.left, margin), window.innerWidth - width - margin);
  const spaceBelow = window.innerHeight - rect.bottom - margin;
  const openAbove = spaceBelow < 180 && rect.top > spaceBelow;
  const maxHeight = Math.min(320, Math.max(140, openAbove ? rect.top - margin - 6 : spaceBelow - 6));
  const top = openAbove ? Math.max(margin, rect.top - maxHeight - 6) : rect.bottom + 6;
  Object.assign(list.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    maxHeight: `${maxHeight}px`,
  });
}

function renderBlendPaintPicker(input, showAll = false) {
  const picker = input.closest(".blend-paint-picker");
  const list = picker?.querySelector(".blend-paint-options");
  if (!list) return;
  const results = blendPaintSearchResults(showAll ? "" : input.value);
  const requestedIndex = Number(input.dataset.activeIndex ?? -1);
  const activeIndex = results.length ? Math.min(Math.max(requestedIndex, 0), results.length - 1) : -1;
  input.dataset.activeIndex = String(activeIndex);

  list.innerHTML = results.length
    ? results.map((paint, index) => `
        <button
          class="blend-paint-option${index === activeIndex ? " is-active" : ""}"
          type="button"
          role="option"
          aria-selected="${index === activeIndex}"
          data-index="${index}"
          data-paint-id="${paint.id}"
        >
          <span class="blend-paint-option-swatch" style="background:${paint.hex}"></span>
          <span class="blend-paint-option-copy">
            <span class="blend-paint-option-name">${paint.name}</span>
            <span class="blend-paint-option-meta">${paint.brand} · ${paint.hex}</span>
          </span>
        </button>
      `).join("")
    : `<div class="blend-paint-empty">No paints match “${input.value}”</div>`;
  positionBlendPaintPicker(input, list);
  input.setAttribute("aria-expanded", "true");
  list.hidden = false;
}

function chooseBlendPaint(input, paintId) {
  const row = input.closest(".blend-row");
  const paint = findSelectablePaintById(paintId);
  if (!row || !paint) return;
  blendRows[Number(row.dataset.index)].paintId = paint.id;
  render();
}

function chooseBlendPaintOption(paintOption) {
  const input = paintOption.closest(".blend-paint-picker")?.querySelector(".blend-paint-search");
  if (input) chooseBlendPaint(input, paintOption.dataset.paintId);
}

function closeOtherBlendPaintPickers(target) {
  els.blendLab.querySelectorAll('.blend-paint-search[aria-expanded="true"]').forEach((input) => {
    const picker = input.closest(".blend-paint-picker");
    if (!picker?.contains(target)) closeBlendPaintPicker(input, true);
  });
}

function blendFilterMarkup() {
  return `
    <div class="blend-filter-strip">
      <details class="filter-menu blend-filter-menu" ${blendFilterOpen ? "open" : ""}>
        <summary>
          <span>Paint ranges</span>
          <span>${selectedBrands.size === BRANDS.length ? "All ranges" : `${selectedBrands.size} selected`}</span>
        </summary>
        <div class="filter-options">
          ${BRANDS.map(
            (brand) => `
              <label class="filter-option">
                <input class="blend-brand-filter" type="checkbox" value="${brand}" ${selectedBrands.has(brand) ? "checked" : ""} />
                <span>${brand}</span>
              </label>
            `,
          ).join("")}
        </div>
      </details>
      <label class="toggle-row blend-filter-toggle">
        <input class="blend-hide-effects" type="checkbox" ${els.hideEffects.checked ? "checked" : ""} />
        Hide washes/effects
      </label>
      <label class="toggle-row blend-filter-toggle">
        <input class="blend-hide-metallics" type="checkbox" ${els.hideMetallics.checked ? "checked" : ""} />
        Hide metallics
      </label>
    </div>
  `;
}

function nearestFilterMarkup() {
  return `
    <details class="filter-menu nearest-filter-menu" ${nearestFilterOpen ? "open" : ""}>
      <summary>
        <span>Match ranges</span>
        <span>${nearestBrands.size === BRANDS.length ? "All ranges" : `${nearestBrands.size} selected`}</span>
      </summary>
      <div class="filter-options">
        ${BRANDS.map(
          (brand) => `
            <label class="filter-option">
              <input class="nearest-brand-filter" type="checkbox" value="${brand}" ${nearestBrands.has(brand) ? "checked" : ""} />
              <span>${brand}</span>
            </label>
          `,
        ).join("")}
      </div>
    </details>
  `;
}

function ensureBlendRows() {
  const available = selectablePaints();
  if (blendRows.length || available.length < 2) return;
  blendRows = [
    { paintId: available[0].id, ratio: 50, paintLocked: false, ratioLocked: false },
    { paintId: available[1].id, ratio: 50, paintLocked: false, ratioLocked: false },
  ];
}

function reconcileBlendRows() {
  const available = selectablePaints();
  if (available.length < 2) return;
  const usedIds = new Set();
  blendRows = blendRows.filter((row) => {
    if (!findSelectablePaintById(row.paintId) || usedIds.has(row.paintId)) return false;
    usedIds.add(row.paintId);
    return true;
  });
  while (blendRows.length < 2) {
    const nextPaint = available.find((paint) => !usedIds.has(paint.id));
    if (!nextPaint) break;
    usedIds.add(nextPaint.id);
    blendRows.push({ paintId: nextPaint.id, ratio: 50, paintLocked: false, ratioLocked: false });
  }
  if (blendRows.length === 2) {
    blendRows[0].ratio = Number(blendRows[0].ratio) || 50;
    blendRows[1].ratio = 100 - blendRows[0].ratio;
  }
}

function normalizeBlendRows() {
  const total = blendRows.reduce((sum, row) => sum + (Number(row.ratio) || 0), 0);
  if (total <= 0) return;
  let running = 0;
  blendRows = blendRows.map((row, index) => {
    const ratio = index === blendRows.length - 1
      ? Math.max(0, 100 - running)
      : Math.max(0, Math.round(((Number(row.ratio) || 0) / total) * 100));
    running += ratio;
    return { ...row, ratio };
  });
}

function setBlendRatio(index, ratio) {
  const nextRatio = Math.min(100, Math.max(0, Math.round(Number(ratio) || 0)));
  blendRows[index].ratio = nextRatio;
  if (blendRows.length === 2) {
    const otherIndex = index === 0 ? 1 : 0;
    if (!blendRows[otherIndex].ratioLocked) blendRows[otherIndex].ratio = 100 - nextRatio;
  }
}

function openBlendLab(rows = blendRows) {
  blendRows = rows.map((row) => ({
    paintId: row.paintId,
    ratio: row.ratio,
    paintLocked: Boolean(row.paintLocked || row.locked),
    ratioLocked: Boolean(row.ratioLocked || row.locked),
  }));
  activeView = "blend";
  render();
}

function renderViewTabs() {
  const isBlend = activeView === "blend";
  els.resultsTitle.textContent = isBlend ? "Blend Lab" : "Closest Matches";
  els.matchesTab.classList.toggle("is-active", !isBlend);
  els.matchesTab.setAttribute("aria-selected", String(!isBlend));
  els.blendLabTab.classList.toggle("is-active", isBlend);
  els.blendLabTab.setAttribute("aria-selected", String(isBlend));
  els.results.hidden = isBlend;
  els.blendLab.hidden = !isBlend;
}

function renderBlendLab() {
  reconcileBlendRows();
  ensureBlendRows();
  const available = selectablePaints();
  if (available.length < 2) {
    els.blendLab.innerHTML = `
      ${blendFilterMarkup()}
      <p class="empty-results">Select at least two paints to blend.</p>
    `;
    return;
  }

  blendRows = blendRows.filter((row) => findSelectablePaintById(row.paintId));
  ensureBlendRows();
  const total = blendRows.reduce((sum, row) => sum + (Number(row.ratio) || 0), 0);
  const predictedHex = blendPaints(blendRows);
  const targetLab = rgbToOklab(hexToRgb(currentHex));
  const distance = predictedHex ? oklabDistance(targetLab, rgbToOklab(hexToRgb(predictedHex))) : null;
  const nearestBlendPaints = predictedHex ? nearestPaintsForHex(predictedHex, 5) : [];
  const totalClass = total === 100 ? "is-balanced" : "is-off";
  const formula = blendRows
    .map((row) => {
      const paint = findSelectablePaintById(row.paintId);
      return paint ? `${Number(row.ratio) || 0}% ${paint.name}` : "";
    })
    .filter(Boolean)
    .join(" + ");

  els.blendLab.innerHTML = `
    ${blendFilterMarkup()}
    <div class="blend-lab-summary">
      <div class="blend-target">
        <span class="mini-label">Target</span>
        <span class="blend-chip" style="background:${currentHex}"></span>
        <strong>${currentHex}</strong>
      </div>
      <div class="blend-total ${totalClass}">
        <span>Total</span>
        <strong>${total}%</strong>
      </div>
    </div>
    <div class="blend-builder">
      ${blendRows
        .map((row, index) => {
          const paint = findSelectablePaintById(row.paintId) || available[0];
          return `
            <div class="blend-row" data-index="${index}">
              <span class="blend-row-swatch" style="background:${paint.hex}"></span>
              <div class="blend-paint-picker">
                <input
                  class="blend-paint-search"
                  type="search"
                  value="${blendPaintLabel(paint)}"
                  role="combobox"
                  aria-label="Blend paint ${index + 1}"
                  aria-autocomplete="list"
                  aria-expanded="false"
                  aria-controls="blendPaintOptions-${index}"
                  autocomplete="off"
                  spellcheck="false"
                />
                <div id="blendPaintOptions-${index}" class="blend-paint-options" role="listbox" hidden></div>
              </div>
              <input class="blend-ratio-range" type="range" min="0" max="100" step="1" value="${row.ratio}" aria-label="Blend ratio ${index + 1}" />
              <input class="blend-ratio-input" type="number" min="0" max="100" step="1" value="${row.ratio}" aria-label="Blend percent ${index + 1}" />
              <div class="blend-locks">
                <label class="blend-lock" title="Lock this paint for suggestions">
                  <input class="blend-lock-paint" type="checkbox" ${row.paintLocked || row.locked ? "checked" : ""} />
                  <span>Paint</span>
                </label>
                <label class="blend-lock" title="Lock this percentage for suggestions">
                  <input class="blend-lock-ratio" type="checkbox" ${row.ratioLocked || row.locked ? "checked" : ""} />
                  <span>%</span>
                </label>
              </div>
              <button class="blend-remove" type="button" aria-label="Remove paint" ${blendRows.length <= 2 ? "disabled" : ""}>&times;</button>
            </div>
          `;
        })
        .join("")}
    </div>
    <div class="blend-lab-actions">
      <button id="addBlendPaint" class="secondary-button" type="button">Add Paint</button>
      <button id="suggestLockedBlend" class="secondary-button" type="button">Suggest Fill</button>
      <button id="normalizeBlend" class="secondary-button" type="button">Normalize</button>
    </div>
    <div class="blend-result-mode" role="group" aria-label="Blend comparison mode">
      <button class="blend-mode-button ${blendResultMode === "target" ? "is-active" : ""}" type="button" data-mode="target">
        Target Distance
      </button>
      <button class="blend-mode-button ${blendResultMode === "nearest" ? "is-active" : ""}" type="button" data-mode="nearest">
        Nearest Paints
      </button>
    </div>
    <button class="blend-lab-result" type="button" data-hex="${predictedHex || currentHex}" data-paint-name="Manual blend" data-paint-brand="Blend Lab">
      <span class="blend-result-swatch" style="background:${predictedHex || currentHex}"></span>
        <span class="match-copy">
          <span class="match-name">Predicted Color</span>
        <span class="match-meta">
          ${predictedHex || "No blend"} · ${predictedHex ? colorFamily(predictedHex) : "unknown"} · ${
            blendResultMode === "target"
              ? `target Δ ${distance === null ? "&mdash;" : distance.toFixed(4)}`
              : `${nearestBlendPaints.length ? `nearest Δ ${nearestBlendPaints[0].distance.toFixed(4)}` : "nearest &mdash;"}`
          }
        </span>
        <span class="source-line">${formula}</span>
      </span>
    </button>
    ${
      blendResultMode === "nearest"
        ? `
          <div class="blend-nearest-list">
            <div class="blend-nearest-title">
              <span>Closest to Blend</span>
              <span>top ${nearestBlendPaints.length}</span>
            </div>
            ${nearestFilterMarkup()}
            ${nearestBlendPaints.map((paint) => matchCardMarkup(paint)).join("")}
          </div>
        `
        : ""
    }
  `;
}

function rerenderBlendFiltersOpen() {
  blendFilterOpen = true;
  renderBrandFilters();
  renderPaintPicker();
  render();
  requestAnimationFrame(() => {
    const menu = els.blendLab.querySelector(".blend-filter-menu");
    if (!menu) return;
    blendFilterOpen = true;
    menu.open = true;
  });
}

function matchCardMarkup(paint, distance = paint.distance) {
  return `
    <button class="match-card" type="button" data-hex="${paint.hex}" data-paint-name="${paint.name}" data-paint-brand="${paint.brand}">
      <span class="match-swatch" style="background:${paint.hex}"></span>
      <span class="match-copy">
        <span class="match-name">${paint.name}</span>
        <span class="match-meta">${paint.hex} · ${paint.colorFamily} · Δ ${distance.toFixed(4)}</span>
        <span class="source-line" ${els.showSource.checked ? "" : "hidden"}>${sourceLabel(paint.source)}</span>
      </span>
    </button>
  `;
}

function blendMarkup(brand) {
  const blend = suggestBlendForBrand(brand, currentHex);
  if (!blend) return `<p class="empty-results">Need at least two active paints for this blend.</p>`;
  const firstPercent = Math.round(blend.firstRatio * 100);
  const secondPercent = 100 - firstPercent;
  const formula = `${firstPercent}% ${blend.first.name} + ${secondPercent}% ${blend.second.name}`;
  return `
    <div class="blend-panel">
      <div class="blend-paints">
        ${matchCardMarkup(blend.first, blend.firstDistance)}
        ${matchCardMarkup(blend.second, blend.secondDistance)}
      </div>
      <button class="blend-result-card" type="button" data-hex="${blend.hex}" data-paint-name="Predicted blend" data-paint-brand="${brand}">
        <span class="blend-result-swatch" style="background:${blend.hex}"></span>
        <span class="match-copy">
          <span class="match-name">Predicted Blend</span>
          <span class="match-meta">${blend.hex} · ${blend.family} · Δ ${blend.distance.toFixed(4)}</span>
          <span class="source-line">${formula}</span>
        </span>
      </button>
      <button class="open-blend-lab" type="button" data-first-id="${blend.first.id}" data-second-id="${blend.second.id}" data-first-ratio="${firstPercent}" data-second-ratio="${secondPercent}">
        Open in Blend Lab
      </button>
    </div>
  `;
}

function render() {
  const family = colorFamily(currentHex);
  els.selectedSwatch.style.background = currentHex;
  els.hexInput.value = currentHex;
  els.selectedMeta.textContent = `${family} · OKLab`;

  const groups = rankMatches(currentHex);
  renderViewTabs();
  renderBrandFilterSummary();
  const filteredCount = selectedPaintCount();
  els.resultSummary.textContent = activeView === "blend" ? `${blendRows.length || 2} paints` : `${filteredCount} paints`;
  els.results.innerHTML = groups.length
    ? groups
    .map(
      (group) => `
        <article class="brand-group">
          <div class="brand-title">
            <span>${group.brand}</span>
            <span class="brand-actions">
              <button class="blend-toggle" type="button" data-brand="${group.brand}">
                ${blendBrands.has(group.brand) ? "Top 2" : "Suggest Blend"}
              </button>
              <span>${blendBrands.has(group.brand) ? "blend" : `top ${group.matches.length}`}</span>
            </span>
          </div>
          ${blendBrands.has(group.brand) ? blendMarkup(group.brand) : group.matches.map((paint) => matchCardMarkup(paint)).join("")}
        </article>
      `,
    )
    .join("")
    : `<p class="empty-results">Select at least one paint range.</p>`;
  if (activeView === "blend") renderBlendLab();
}

function setColor(hex) {
  const normalized = normalizeHex(hex);
  if (!normalized) return;
  currentHex = normalized;
  render();
}

function setEmptyState(title, detail) {
  els.emptyState.querySelector("strong").textContent = title;
  els.emptyState.querySelector("span").textContent = detail;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

function containedSize(sourceWidth, sourceHeight, boxWidth, boxHeight, allowUpscale = false) {
  const ratio = Math.min(boxWidth / sourceWidth, boxHeight / sourceHeight, allowUpscale ? Infinity : 1);
  return {
    width: Math.max(1, Math.round(sourceWidth * ratio)),
    height: Math.max(1, Math.round(sourceHeight * ratio)),
  };
}

function setZoom(nextZoom) {
  zoomLevel = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom));
  setCanvasDisplaySize(els.canvas.width, els.canvas.height, true);
}

function setCanvasDisplaySize(sourceWidth, sourceHeight, preserveCenter = false) {
  const viewport = els.imageViewport;
  const oldWidth = els.canvas.getBoundingClientRect().width || sourceWidth;
  const oldHeight = els.canvas.getBoundingClientRect().height || sourceHeight;
  const centerX = (viewport.scrollLeft + viewport.clientWidth / 2) / oldWidth;
  const centerY = (viewport.scrollTop + viewport.clientHeight / 2) / oldHeight;
  const size = containedSize(sourceWidth, sourceHeight, viewport.clientWidth, viewport.clientHeight);
  const displayWidth = Math.max(1, Math.round(size.width * zoomLevel));
  const displayHeight = Math.max(1, Math.round(size.height * zoomLevel));
  els.canvas.style.width = `${displayWidth}px`;
  els.canvas.style.height = `${displayHeight}px`;
  const naturalScale = Math.round((displayWidth / sourceWidth) * 100);
  els.zoomLabel.textContent = zoomLevel === 1 ? "Fit" : `${naturalScale}%`;
  if (preserveCenter) {
    requestAnimationFrame(() => {
      viewport.scrollLeft = Math.max(0, centerX * displayWidth - viewport.clientWidth / 2);
      viewport.scrollTop = Math.max(0, centerY * displayHeight - viewport.clientHeight / 2);
    });
  }
}

function drawImage(image) {
  activeImage = image;
  zoomLevel = 1;
  els.canvas.width = image.naturalWidth;
  els.canvas.height = image.naturalHeight;
  els.imageViewport.scrollLeft = 0;
  els.imageViewport.scrollTop = 0;
  setCanvasDisplaySize(image.naturalWidth, image.naturalHeight);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, els.canvas.width, els.canvas.height);
  ctx.drawImage(image, 0, 0);
  hasImage = true;
  setEmptyState("Drop an image here", "or enter a hex code to match directly");
  els.emptyState.hidden = true;
}

function canvasPoint(event) {
  const rect = els.canvas.getBoundingClientRect();
  return {
    x: Math.floor(((event.clientX - rect.left) / rect.width) * els.canvas.width),
    y: Math.floor(((event.clientY - rect.top) / rect.height) * els.canvas.height),
    cssX: event.clientX - els.dropZone.getBoundingClientRect().left,
    cssY: event.clientY - els.dropZone.getBoundingClientRect().top,
  };
}

function pickCanvasColor(event) {
  if (!hasImage) return;
  const point = canvasPoint(event);
  const pixel = ctx.getImageData(point.x, point.y, 1, 1).data;
  if (pixel[3] === 0) return;
  setColor(rgbToHex({ r: pixel[0], g: pixel[1], b: pixel[2] }));
}

async function handleFile(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  try {
    drawImage(await loadImage(url));
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadSampleChart(src) {
  els.imageUrl.value = src;
  drawImage(await loadImage(src));
  els.sampleMenu.open = false;
}

window.addEventListener("resize", () => {
  if (hasImage) {
    setCanvasDisplaySize(els.canvas.width, els.canvas.height, true);
  }
});

async function init() {
  const response = await fetch("data/paints.json");
  const data = await response.json();
  paints = data.map((paint, index) => ({ ...paint, id: index, lab: rgbToOklab(hexToRgb(paint.hex)) }));
  const counts = BRANDS.map((brand) => `${brand}: ${paints.filter((p) => p.brand === brand).length}`);
  els.databaseStatus.textContent = counts.join(" · ");
  renderSampleMenu();
  renderBrandFilters();
  render();
}

els.hexInput.addEventListener("input", (event) => {
  const normalized = normalizeHex(event.target.value);
  if (normalized) setColor(normalized);
});

els.sameFamily.addEventListener("change", render);
els.showSource.addEventListener("change", render);
els.hideEffects.addEventListener("change", () => {
  render();
  renderPaintPicker();
});
els.hideMetallics.addEventListener("change", () => {
  render();
  renderPaintPicker();
});

els.matchesTab.addEventListener("click", () => {
  activeView = "matches";
  render();
});

els.blendLabTab.addEventListener("click", () => {
  activeView = "blend";
  render();
});

els.results.addEventListener("click", (event) => {
  const toggle = event.target.closest(".blend-toggle");
  if (toggle) {
    const brand = toggle.dataset.brand;
    if (blendBrands.has(brand)) {
      blendBrands.delete(brand);
    } else {
      blendBrands.add(brand);
    }
    render();
    return;
  }

  const openMixer = event.target.closest(".open-blend-lab");
  if (openMixer) {
    openBlendLab([
      { paintId: Number(openMixer.dataset.firstId), ratio: Number(openMixer.dataset.firstRatio) },
      { paintId: Number(openMixer.dataset.secondId), ratio: Number(openMixer.dataset.secondRatio) },
    ]);
    return;
  }

  const card = event.target.closest(".match-card, .blend-result-card");
  if (!card) return;
  els.paintSearch.value = `${card.dataset.paintBrand} · ${card.dataset.paintName}`;
  setColor(card.dataset.hex);
});

els.blendLab.addEventListener("input", (event) => {
  if (event.target.matches(".blend-paint-search")) {
    event.target.dataset.activeIndex = "0";
    renderBlendPaintPicker(event.target);
    return;
  }

  const row = event.target.closest(".blend-row");
  if (!row || !event.target.matches(".blend-ratio-range, .blend-ratio-input")) return;
  setBlendRatio(Number(row.dataset.index), event.target.value);
  render();
});

els.blendLab.addEventListener("change", (event) => {
  if (event.target.matches(".nearest-brand-filter")) {
    nearestFilterOpen = true;
    nearestBrands = new Set(
      [...els.blendLab.querySelectorAll('.nearest-brand-filter:checked')].map(
        (input) => input.value,
      ),
    );
    render();
    requestAnimationFrame(() => {
      const menu = els.blendLab.querySelector(".nearest-filter-menu");
      if (!menu) return;
      nearestFilterOpen = true;
      menu.open = true;
    });
    return;
  }

  if (event.target.matches(".blend-brand-filter")) {
    blendFilterOpen = true;
    selectedBrands = new Set(
      [...els.blendLab.querySelectorAll('.blend-brand-filter:checked')].map(
        (input) => input.value,
      ),
    );
    rerenderBlendFiltersOpen();
    return;
  }

  if (event.target.matches(".blend-hide-effects")) {
    blendFilterOpen = true;
    els.hideEffects.checked = event.target.checked;
    rerenderBlendFiltersOpen();
    return;
  }

  if (event.target.matches(".blend-hide-metallics")) {
    blendFilterOpen = true;
    els.hideMetallics.checked = event.target.checked;
    rerenderBlendFiltersOpen();
    return;
  }

  if (event.target.matches(".blend-lock-paint, .blend-lock-ratio")) {
    const row = event.target.closest(".blend-row");
    if (!row) return;
    const index = Number(row.dataset.index);
    if (event.target.matches(".blend-lock-paint")) {
      blendRows[index].paintLocked = event.target.checked;
    } else {
      blendRows[index].ratioLocked = event.target.checked;
    }
    render();
    return;
  }

});

els.blendLab.addEventListener("keydown", (event) => {
  if (!event.target.matches(".blend-paint-search")) return;
  const input = event.target;
  const list = input.closest(".blend-paint-picker")?.querySelector(".blend-paint-options");
  const options = list ? [...list.querySelectorAll(".blend-paint-option")] : [];

  if (["ArrowDown", "ArrowUp"].includes(event.key)) {
    event.preventDefault();
    if (!list || list.hidden) renderBlendPaintPicker(input, true);
    const nextOptions = [...input.closest(".blend-paint-picker").querySelectorAll(".blend-paint-option")];
    if (!nextOptions.length) return;
    const current = Number(input.dataset.activeIndex ?? -1);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const next = (current + delta + nextOptions.length) % nextOptions.length;
    input.dataset.activeIndex = String(next);
    nextOptions.forEach((option, index) => {
      option.classList.toggle("is-active", index === next);
      option.setAttribute("aria-selected", String(index === next));
    });
    nextOptions[next].scrollIntoView({ block: "nearest" });
    return;
  }

  if (event.key === "Escape") {
    event.preventDefault();
    closeBlendPaintPicker(input, true);
    return;
  }

  if (event.key !== "Enter") return;
  event.preventDefault();
  const active = options[Number(input.dataset.activeIndex ?? -1)];
  const exactPaint = exactPaintFromBlendSearch(input.value);
  if (active) chooseBlendPaint(input, active.dataset.paintId);
  else if (exactPaint) chooseBlendPaint(input, exactPaint.id);
});

els.blendLab.addEventListener("focusin", (event) => {
  if (!event.target.matches(".blend-paint-search")) return;
  event.target.select();
  event.target.dataset.activeIndex = "0";
  renderBlendPaintPicker(event.target, true);
});

function handleBlendPaintOptionPress(event) {
  const paintOption = event.target.closest(".blend-paint-option");
  if (!paintOption) return;
  event.preventDefault();
  suppressBlendLabClickUntil = Date.now() + 500;
  chooseBlendPaintOption(paintOption);
}

els.blendLab.addEventListener("mousedown", handleBlendPaintOptionPress);
els.blendLab.addEventListener("touchstart", handleBlendPaintOptionPress, { passive: false });

els.blendLab.addEventListener("click", (event) => {
  if (Date.now() < suppressBlendLabClickUntil) {
    suppressBlendLabClickUntil = 0;
    event.preventDefault();
    return;
  }

  const paintOption = event.target.closest(".blend-paint-option");
  if (paintOption) {
    chooseBlendPaintOption(paintOption);
    return;
  }

  const nearestSummary = event.target.closest(".nearest-filter-menu summary");
  if (nearestSummary) {
    const menu = nearestSummary.closest(".nearest-filter-menu");
    nearestFilterOpen = !menu.open;
    return;
  }

  const filterSummary = event.target.closest(".blend-filter-menu summary");
  if (filterSummary) {
    const menu = filterSummary.closest(".blend-filter-menu");
    blendFilterOpen = !menu.open;
    return;
  }

  const modeButton = event.target.closest(".blend-mode-button");
  if (modeButton) {
    blendResultMode = modeButton.dataset.mode;
    render();
    return;
  }

  const addButton = event.target.closest("#addBlendPaint");
  if (addButton) {
    const usedIds = new Set(blendRows.map((row) => row.paintId));
    const nextPaint = selectablePaints().find((paint) => !usedIds.has(paint.id)) || selectablePaints()[0];
    if (nextPaint) blendRows.push({ paintId: nextPaint.id, ratio: 0, paintLocked: false, ratioLocked: false });
    render();
    return;
  }

  const suggestButton = event.target.closest("#suggestLockedBlend");
  if (suggestButton) {
    const suggestion = suggestLockedBlend();
    if (suggestion) {
      blendRows = suggestion.rows;
      normalizeBlendRows();
    }
    render();
    return;
  }

  const normalizeButton = event.target.closest("#normalizeBlend");
  if (normalizeButton) {
    normalizeBlendRows();
    render();
    return;
  }

  const removeButton = event.target.closest(".blend-remove");
  if (removeButton) {
    const row = removeButton.closest(".blend-row");
    if (row && blendRows.length > 2) {
      blendRows.splice(Number(row.dataset.index), 1);
      normalizeBlendRows();
      render();
    }
    return;
  }

  const result = event.target.closest(".blend-lab-result, .match-card");
  if (!result) return;
  els.paintSearch.value =
    result.dataset.paintBrand && result.dataset.paintName
      ? `${result.dataset.paintBrand} · ${result.dataset.paintName}`
      : "Blend Lab · Manual blend";
  setColor(result.dataset.hex);
});

els.paintSearch.addEventListener("focus", openPaintPicker);

els.paintSearch.addEventListener("input", () => {
  paintPickerOpen = true;
  paintPickerActiveIndex = -1;
  renderPaintPicker();
});

els.paintSearch.addEventListener("keydown", (event) => {
  if (!paintPickerOpen && ["ArrowDown", "ArrowUp"].includes(event.key)) {
    openPaintPicker();
  }
  if (event.key === "Escape") {
    closePaintPicker();
    return;
  }
  if (!paintPickerResults.length) return;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    paintPickerActiveIndex = (paintPickerActiveIndex + 1) % paintPickerResults.length;
    renderPaintPicker();
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    paintPickerActiveIndex =
      (paintPickerActiveIndex - 1 + paintPickerResults.length) % paintPickerResults.length;
    renderPaintPicker();
  }
  if (event.key === "Enter") {
    event.preventDefault();
    choosePaint(paintPickerActiveIndex);
  }
});

els.paintPickerList.addEventListener("mousedown", (event) => {
  const option = event.target.closest(".paint-picker-option");
  if (!option) return;
  event.preventDefault();
  choosePaint(Number(option.dataset.index));
});

document.addEventListener("mousedown", (event) => {
  if (!els.paintPicker.contains(event.target)) closePaintPicker();
  closeOtherBlendPaintPickers(event.target);
});

document.addEventListener("focusin", (event) => {
  closeOtherBlendPaintPickers(event.target);
});

els.brandFilterOptions.addEventListener("change", (event) => {
  if (event.target.type !== "checkbox") return;
  selectedBrands = new Set(
    [...els.brandFilterOptions.querySelectorAll('input[type="checkbox"]:checked')].map(
      (input) => input.value,
    ),
  );
  render();
  renderPaintPicker();
});

els.fileInput.addEventListener("change", (event) => {
  handleFile(event.target.files[0]);
  event.target.value = "";
});

els.urlForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!els.imageUrl.value.trim()) return;
  try {
    drawImage(await loadImage(els.imageUrl.value.trim()));
  } catch (error) {
    els.emptyState.hidden = false;
    setEmptyState("Image failed to load", error.message || "Try another file or URL");
  }
});

function handleImageDragOver(event) {
  event.preventDefault();
  els.dropZone.classList.add("drag-over");
}

function handleImageDragLeave(event) {
  if (!els.dropZone.contains(event.relatedTarget)) {
    els.dropZone.classList.remove("drag-over");
  }
}

function handleImageDrop(event) {
  event.preventDefault();
  els.dropZone.classList.remove("drag-over");
  handleFile(event.dataTransfer.files[0]);
}

[els.dropZone, els.imageViewport, els.canvas].forEach((target) => {
  target.addEventListener("dragover", handleImageDragOver);
  target.addEventListener("dragleave", handleImageDragLeave);
  target.addEventListener("drop", handleImageDrop);
});

els.canvas.addEventListener("mousemove", (event) => {
  if (!hasImage) return;
  const point = canvasPoint(event);
  const pixel = ctx.getImageData(point.x, point.y, 1, 1).data;
  els.loupe.hidden = false;
  els.loupe.style.left = `${point.cssX}px`;
  els.loupe.style.top = `${point.cssY}px`;
  els.loupe.style.background = rgbToHex({ r: pixel[0], g: pixel[1], b: pixel[2] });
});

els.canvas.addEventListener("mouseleave", () => {
  els.loupe.hidden = true;
});

els.canvas.addEventListener("click", pickCanvasColor);

els.zoomOut.addEventListener("click", () => {
  if (hasImage) setZoom(zoomLevel / ZOOM_STEP);
});

els.zoomIn.addEventListener("click", () => {
  if (hasImage) setZoom(zoomLevel * ZOOM_STEP);
});

els.zoomReset.addEventListener("click", () => {
  if (!hasImage) return;
  zoomLevel = 1;
  setCanvasDisplaySize(els.canvas.width, els.canvas.height);
  els.imageViewport.scrollLeft = 0;
  els.imageViewport.scrollTop = 0;
});

els.nativeEyeDropper.addEventListener("click", async () => {
  if (!("EyeDropper" in window)) {
    els.nativeEyeDropper.title = "Browser EyeDropper API is not available here";
    return;
  }
  const dropper = new window.EyeDropper();
  const result = await dropper.open();
  setColor(result.sRGBHex);
});

els.sampleMenuOptions.addEventListener("click", (event) => {
  const option = event.target.closest(".sample-menu-option");
  if (!option) return;
  loadSampleChart(option.dataset.src);
});

init().catch((error) => {
  els.databaseStatus.textContent = `Database failed to load: ${error.message}`;
});
