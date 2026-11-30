// Off-map Alaska & Hawaii multi-hex geographic canvas insets (#econsim-akhi-row).
// Desktop: prepended inside #minimap-wrap (inherits position, z-index 11, and hide rules).
// Phone (app.isMobile()): hosted inside #econsim-akhi-mobile-slot inside the HUD "⋯" panel
// with an inline popover (falls back safely to #minimap-wrap if absent). Zero core edits.

import { dollars, int, money, pct } from "../../format.js";
import { parseHex, rampColor, css } from "../../color.js";
import { AK_HEX_GRID, HI_HEX_GRID, AKHI_CAPTION } from "../../sim/akhiGeo.js";
import {
  PROSPERITY_DOMAIN,
  PROSPERITY_RAMP,
  SHORTAGE_DOMAIN,
  SHORTAGE_RAMP,
  GROWTH_DOMAIN,
  GROWTH_RAMP,
  MIGRATION_DOMAIN,
  MIGRATION_RAMP,
} from "./lenses.js";

const CSS_HREF = new URL("../../../css/econsim-place.css", import.meta.url).href;
export const AKHI_NEUTRAL_HEX = "#526273";
const FALLBACK_PARCHMENT = "#efe6d2";
const SHORTAGE_CHIP_MIN = 0.02;
const SHORTAGE_SEVERE = 0.15;
const CANVAS_CSS_W = 92;
const CANVAS_CSS_H = 38;
const SQRT3 = Math.sqrt(3);

// Pointy-top unit-radius hex corners matching web/js/hex.js.
const UNIT_CORNERS = Object.freeze(
  Array.from({ length: 6 }, (_, k) => {
    const a = ((60 * k - 30) * Math.PI) / 180;
    return Object.freeze([Math.cos(a), Math.sin(a)]);
  }),
);

// Pointy-top "odd-r" neighbour offsets matching web/js/hex.js and web/js/sim/akhiGeo.js.
const HEX_NEIGHBOURS = Object.freeze([
  Object.freeze([
    Object.freeze([1, 0]),
    Object.freeze([0, 1]),
    Object.freeze([-1, 1]),
    Object.freeze([-1, 0]),
    Object.freeze([-1, -1]),
    Object.freeze([0, -1]),
  ]),
  Object.freeze([
    Object.freeze([1, 0]),
    Object.freeze([1, 1]),
    Object.freeze([0, 1]),
    Object.freeze([-1, 0]),
    Object.freeze([0, -1]),
    Object.freeze([1, -1]),
  ]),
]);

const DEFAULT_LENS_SCALES = Object.freeze({
  prosperity: Object.freeze({ domain: PROSPERITY_DOMAIN, ramp: PROSPERITY_RAMP }),
  growth: Object.freeze({ domain: GROWTH_DOMAIN, ramp: GROWTH_RAMP }),
  shortage: Object.freeze({ domain: SHORTAGE_DOMAIN, ramp: SHORTAGE_RAMP }),
  migration: Object.freeze({ domain: MIGRATION_DOMAIN, ramp: MIGRATION_RAMP }),
});

const STATE_NAMES = Object.freeze({
  AK: "Alaska",
  HI: "Hawaii",
});

const STATE_GRIDS = Object.freeze({
  AK: AK_HEX_GRID,
  HI: HI_HEX_GRID,
});

export const OFFMAP_NOTE =
  "Read-only off-map state (distinct 20-sector, housing & migration model inside conserved AK+HI ledger; per-state policy overrides not available).";
const OVERSEAS_BASE_B = 159.3;

const SILHOUETTE_META = new WeakMap();

function getSilhouetteMeta(grid) {
  let cached = SILHOUETTE_META.get(grid);
  if (cached) return cached;

  const cells = Array.isArray(grid?.cells) ? grid.cells : [];
  const halfW = SQRT3 / 2;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const landSet = new Set();

  for (let i = 0; i < cells.length; i++) {
    const { c, r } = cells[i];
    landSet.add(`${c},${r}`);
    const ux = SQRT3 * (c + 0.5 * (r & 1));
    const uy = 1.5 * r;
    if (ux - halfW < minX) minX = ux - halfW;
    if (ux + halfW > maxX) maxX = ux + halfW;
    if (uy - 1 < minY) minY = uy - 1;
    if (uy + 1 > maxY) maxY = uy + 1;
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = 1;
    minY = 0;
    maxY = 1;
  }

  const outerEdges = [];
  for (let i = 0; i < cells.length; i++) {
    const { c, r } = cells[i];
    const dirs = HEX_NEIGHBOURS[r & 1];
    for (let d = 0; d < 6; d++) {
      const [dc, dr] = dirs[d];
      if (!landSet.has(`${c + dc},${r + dr}`)) {
        outerEdges.push({ c, r, d });
      }
    }
  }

  cached = {
    minX,
    maxX,
    minY,
    maxY,
    spanX: Math.max(1e-6, maxX - minX),
    spanY: Math.max(1e-6, maxY - minY),
    outerEdges,
  };
  SILHOUETTE_META.set(grid, cached);
  return cached;
}

/**
 * Paint a crisp pointy-top odd-r multi-hex silhouette (AK 24-hex or HI 7-hex) onto any Canvas 2D
 * context with uniform per-state fill, subtle dark inner hex stroke, warm gold outer border,
 * and unlabeled-value city dots (Fairbanks/Anchorage/Juneau or Honolulu).
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {typeof AK_HEX_GRID} grid
 * @param {string} fillColor
 * @param {{ x?: number, y?: number, w: number, h: number, pad?: number, strokeColor?: string, borderColor?: string, dotColor?: string, dotHaloColor?: string, drawCities?: boolean }} opts
 */
export function paintHexSilhouette(ctx, grid, fillColor, opts = {}) {
  const cells = Array.isArray(grid?.cells) ? grid.cells : [];
  if (!ctx || cells.length === 0) {
    return { hexCount: 0, cityCount: 0, radius: 0, fillColor: fillColor || AKHI_NEUTRAL_HEX };
  }

  const x = Number.isFinite(opts.x) ? opts.x : 0;
  const y = Number.isFinite(opts.y) ? opts.y : 0;
  const w = Number.isFinite(opts.w) ? opts.w : CANVAS_CSS_W;
  const h = Number.isFinite(opts.h) ? opts.h : CANVAS_CSS_H;
  const pad = Number.isFinite(opts.pad) ? opts.pad : 2;
  const fill = fillColor || AKHI_NEUTRAL_HEX;
  const strokeColor = opts.strokeColor || "rgba(10, 17, 25, 0.58)";
  const borderColor = opts.borderColor || "rgba(236, 208, 142, 0.72)";
  const dotColor = opts.dotColor || "#f8f0d8";
  const dotHaloColor = opts.dotHaloColor || "rgba(10, 16, 24, 0.88)";
  const drawCities = opts.drawCities !== false;

  const meta = getSilhouetteMeta(grid);
  const availW = Math.max(4, w - pad * 2);
  const availH = Math.max(4, h - pad * 2);
  const R = Math.min(availW / meta.spanX, availH / meta.spanY);
  const ox = x + (w - meta.spanX * R) / 2 - meta.minX * R;
  const oy = y + (h - meta.spanY * R) / 2 - meta.minY * R;

  ctx.save?.();

  // 1. Uniform state fill + subtle dark cell seam stroke on every hex cell.
  const cellLineW = Math.max(0.55, R * 0.14);
  ctx.fillStyle = fill;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = cellLineW;
  ctx.lineJoin = "round";

  for (let i = 0; i < cells.length; i++) {
    const { c, r } = cells[i];
    const cx = ox + SQRT3 * R * (c + 0.5 * (r & 1));
    const cy = oy + 1.5 * R * r;
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const vx = cx + UNIT_CORNERS[k][0] * R;
      const vy = cy + UNIT_CORNERS[k][1] * R;
      if (k === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke?.();
  }

  // 2. Warm gold outer coast/border stroke (never violet: AK & HI are read-only in v1.0).
  if (meta.outerEdges.length > 0 && typeof ctx.stroke === "function") {
    ctx.beginPath();
    for (let i = 0; i < meta.outerEdges.length; i++) {
      const { c, r, d } = meta.outerEdges[i];
      const cx = ox + SQRT3 * R * (c + 0.5 * (r & 1));
      const cy = oy + 1.5 * R * r;
      const c0 = UNIT_CORNERS[d];
      const c1 = UNIT_CORNERS[(d + 1) % 6];
      ctx.moveTo(cx + c0[0] * R, cy + c0[1] * R);
      ctx.lineTo(cx + c1[0] * R, cy + c1[1] * R);
    }
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = Math.max(0.85, R * 0.22);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
  }

  // 3. Unlabeled-value city dots (Fairbanks, Anchorage, Juneau for AK; Honolulu for HI).
  const cities = drawCities && Array.isArray(grid.cities) ? grid.cities : [];
  const haloR = Math.max(1.5, R * 0.44);
  const dotR = Math.max(1.0, R * 0.28);
  for (let i = 0; i < cities.length; i++) {
    const { c, r } = cities[i];
    const cx = ox + SQRT3 * R * (c + 0.5 * (r & 1));
    const cy = oy + 1.5 * R * r;
    if (typeof ctx.arc === "function") {
      ctx.beginPath();
      ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
      ctx.fillStyle = dotHaloColor;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, dotR, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();
    }
  }

  ctx.restore?.();
  return { hexCount: cells.length, cityCount: cities.length, radius: R, fillColor: fill };
}

function paintTileCanvas(canvas, grid, fillColor) {
  if (!canvas || !grid) return;
  const color = fillColor || AKHI_NEUTRAL_HEX;
  canvas.dataset.akhi = grid.abbr;
  canvas.dataset.hexCount = String(grid.count);
  canvas.dataset.color = color;
  canvas.style?.setProperty?.("--akhi-col", color);

  const dpr =
    typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio)
      ? Math.min(2, Math.max(1, window.devicePixelRatio))
      : 1;
  const targetW = Math.round(CANVAS_CSS_W * dpr);
  const targetH = Math.round(CANVAS_CSS_H * dpr);
  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;

  const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  if (!ctx) return;
  ctx.setTransform?.(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect?.(0, 0, CANVAS_CSS_W, CANVAS_CSS_H);
  paintHexSilhouette(ctx, grid, color, {
    x: 0,
    y: 0,
    w: CANVAS_CSS_W,
    h: CANVAS_CSS_H,
    pad: 2,
  });
}

function formatOverseasNote(overseasGovGdp) {
  if (Number.isFinite(overseasGovGdp) && overseasGovGdp > 0) {
    const curB = overseasGovGdp / 1e9;
    if (Math.abs(curB - OVERSEAS_BASE_B) >= 0.5) {
      return `Excludes BEA overseas federal military/diplomatic residual ($${OVERSEAS_BASE_B.toFixed(1)}B 2025 baseline; $${curB.toFixed(1)}B simulated).`;
    }
  }
  return `Excludes $${OVERSEAS_BASE_B.toFixed(1)}B BEA overseas federal military/diplomatic residual (counted in U.S. total).`;
}

function injectCss() {
  if (typeof document === "undefined" || !document.head) return;
  if (document.getElementById("econsim-place-css")) return;
  const link = document.createElement("link");
  link.id = "econsim-place-css";
  link.rel = "stylesheet";
  link.href = CSS_HREF;
  document.head.appendChild(link);
}

function fmtSignedPct(v, d = 1) {
  if (v == null || !Number.isFinite(v)) return "\u2013";
  if (Math.abs(v) < 0.0005) return `0.${"0".repeat(d)}%`;
  return `${v >= 0 ? "+" : "\u2212"}${Math.abs(v * 100).toFixed(d)}%`;
}

function fmtSignedPp(v, d = 1) {
  if (v == null || !Number.isFinite(v)) return "\u2013";
  if (Math.abs(v) < 0.0005) return `0.${"0".repeat(d)} pp`;
  return `${v >= 0 ? "+" : "\u2212"}${Math.abs(v * 100).toFixed(d)} pp`;
}

function deltaTone(v, higherIsGood = true, deadzone = 0.002) {
  if (v == null || !Number.isFinite(v) || Math.abs(v) < deadzone || higherIsGood == null) return "";
  const good = higherIsGood ? v > 0 : v < 0;
  return good ? "pos" : "neg";
}

function chipTone(v, higherIsGood = true, deadzone = 0.002) {
  const t = deltaTone(v, higherIsGood, deadzone);
  return t === "pos" ? "es-chip es-chip-pos" : t === "neg" ? "es-chip es-chip-neg" : "es-chip";
}

export function resolveAkHiLensMetric(lens) {
  if (!lens || !lens.isSim) return null;
  if (typeof lens.metric === "string" && lens.metric) return lens.metric;
  switch (lens.id) {
    case "sim-prosperity": return "prosperity";
    case "sim-shortage": return "shortage";
    case "sim-trade-exposure": return "trade_exposure";
    case "sim-growth": return "growth";
    case "sim-migration": return "migration";
    default: return null;
  }
}

/**
 * Extract the active sim-lens numeric value & formatted readout for an AK or HI display-split record.
 * All 4 model lenses (prosperity, growth, shortage, migration) resolve independently per state;
 * Trade Exposure has no FAF5 data for AK/HI and strictly returns `{ value: null, text: "–", color: "#526273" }`.
 */
export function readAkHiLensReadout(entry, lens) {
  const metric = resolveAkHiLensMetric(lens);
  if (!entry || !metric || metric === "trade_exposure") {
    return { value: null, text: "\u2013", color: AKHI_NEUTRAL_HEX, metric };
  }

  let value = null;
  let text = "\u2013";
  if (metric === "prosperity") {
    value = entry.gdpVsSq ?? entry.vsSq?.gdp ?? null;
    if (Number.isFinite(value)) text = fmtSignedPct(value, 1);
  } else if (metric === "growth") {
    value = entry.growth ?? (Number.isFinite(entry.gdpHat) ? entry.gdpHat - 1 : null);
    if (Number.isFinite(value)) text = fmtSignedPct(value, 1);
  } else if (metric === "shortage") {
    value = entry.shortage ?? null;
    if (Number.isFinite(value)) text = `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`;
  } else if (metric === "migration") {
    value = entry.cum_migration_rate ?? null;
    if (Number.isFinite(value)) text = fmtSignedPct(value, 1);
  }

  if (value == null || !Number.isFinite(value)) {
    return { value: null, text: "\u2013", color: AKHI_NEUTRAL_HEX, metric };
  }

  let color = FALLBACK_PARCHMENT;
  const fallbackScale = Object.hasOwn(DEFAULT_LENS_SCALES, metric) ? DEFAULT_LENS_SCALES[metric] : null;
  const ramp = Array.isArray(lens.ramp) && lens.ramp.length >= 2
    ? lens.ramp
    : (fallbackScale?.ramp || null);
  const domain = Array.isArray(lens.domain) && lens.domain.length === 2
    ? lens.domain
    : (fallbackScale?.domain || null);
  if (ramp && domain) {
    const [d0, d1] = domain;
    const span = d1 - d0;
    const t = span > 0 ? Math.max(0, Math.min(1, (value - d0) / span)) : 0.5;
    const stops = ramp.map(parseHex);
    color = css(rampColor(stops, t));
  }

  return { value, text, color, metric };
}

function resolveAkHiEntries(simView) {
  if (!simView) {
    return {
      AK: null,
      HI: null,
      overseasGovGdp: null,
      source: "",
      distinctMetrics: null,
      tradeExposureAvailable: false,
    };
  }
  const split = simView.akHiSplit || simView.regional?.akHiSplit || simView.akHi || null;
  const baseOverseas = simView.baseline?.akHiSplit?.overseas_gov_gdp_usd
    ?? simView.baseline?.regional?.akHiSplit?.overseas_gov_gdp_usd
    ?? null;
  if (split && (split.AK || split.HI)) {
    const distinctMetrics = Array.isArray(split.distinctMetrics)
      ? split.distinctMetrics
      : ["prosperity", "growth", "shortage", "migration"];
    return {
      AK: split.AK || null,
      HI: split.HI || null,
      overseasGovGdp: Number.isFinite(split.overseasGovGdp) ? split.overseasGovGdp : baseOverseas,
      source: typeof split.source === "string" ? split.source : "",
      distinctMetrics,
      tradeExposureAvailable: split.tradeExposureAvailable === true,
    };
  }
  const unit = simView.regional?.akHi || null;
  if (unit) {
    return {
      AK: { ...unit, abbr: "AK", name: "Alaska" },
      HI: { ...unit, abbr: "HI", name: "Hawaii" },
      overseasGovGdp: baseOverseas,
      source: "",
      distinctMetrics: [],
      tradeExposureAvailable: false,
    };
  }
  return {
    AK: null,
    HI: null,
    overseasGovGdp: baseOverseas,
    source: "",
    distinctMetrics: null,
    tradeExposureAvailable: false,
  };
}

function makeEl(doc, tag, cls, text = "") {
  const el = doc.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

const POPOVER_STATS = [
  { id: "gdp", label: "GDP", fmt: money, deltaKey: "gdp", kind: "pct", good: true },
  { id: "population", label: "Population", fmt: int, deltaKey: "population", kind: "pct", good: null },
  { id: "median_income", label: "Median Income", fmt: dollars, deltaKey: "median_income", kind: "pct", good: true },
  { id: "median_rent", label: "Rent", fmt: dollars, deltaKey: "median_rent", kind: "pct", good: false },
  { id: "unemployment", label: "Unemployment", fmt: (x) => pct(x), deltaKey: "unemploymentPp", kind: "pp", good: false },
  { id: "shortage", label: "Shortage", fmt: (x) => `${Math.round(x * 100)}%`, deltaKey: null, kind: null, good: false },
];

/**
 * Install the off-map AK & HI multi-hex inset row inside `#minimap-wrap` (desktop) or
 * `#econsim-akhi-mobile-slot` inside the HUD "⋯" panel (phones via `app.isMobile?.()`,
 * falling back safely to `#minimap-wrap` if absent).
 * Returns a cleanup function that unsubscribes all listeners and removes `#econsim-akhi-row`.
 *
 * @param {object} app
 * @returns {() => void}
 */
export function installAkHiInset(app) {
  injectCss();
  let activeCode = null;
  let root = null;
  let refs = null;

  const isMobileMode = () => Boolean(typeof app?.isMobile === "function" && app.isMobile());

  const getDoc = () =>
    app?.akhiMobileSlot?.ownerDocument
    || app?.minimapWrap?.ownerDocument
    || (typeof document !== "undefined" ? document : null);

  function resolveHost() {
    const doc = getDoc();
    if (isMobileMode()) {
      const mobileSlot = app?.akhiMobileSlot || doc?.getElementById?.("econsim-akhi-mobile-slot") || null;
      if (mobileSlot) return { host: mobileSlot, inline: true };
    }
    const wrap = app?.minimapWrap || doc?.getElementById?.("minimap-wrap") || null;
    if (wrap) return { host: wrap, inline: false };
    return { host: null, inline: false };
  }

  function buildRoot(doc) {
    const row = makeEl(doc, "div", "es-akhi-row");
    row.id = "econsim-akhi-row";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "Off-map states: Alaska and Hawaii");

    const tiles = {};
    for (const code of ["AK", "HI"]) {
      const grid = STATE_GRIDS[code];
      const btn = makeEl(doc, "button", "es-akhi-tile");
      btn.type = "button";
      btn.dataset.akhi = code;
      btn.setAttribute("data-akhi", code);
      btn.setAttribute("aria-expanded", "false");
      btn.setAttribute("aria-label", `${STATE_NAMES[code]} (${code}) off-map simulation details`);
      btn.title = `${STATE_NAMES[code]} (${code}) \u00b7 ${AKHI_CAPTION}`;

      const top = makeEl(doc, "span", "es-akhi-top");
      const abbr = makeEl(doc, "b", "es-akhi-abbr", code);
      const val = makeEl(doc, "span", "es-akhi-val", "\u2013");
      const canvas = makeEl(doc, "canvas", "es-akhi-canvas");
      canvas.setAttribute("aria-hidden", "true");
      canvas.dataset.akhi = code;
      canvas.dataset.hexCount = String(grid.count);
      const sub = makeEl(doc, "span", "es-akhi-sub", "off-map");

      top.appendChild(abbr);
      top.appendChild(val);
      btn.appendChild(top);
      btn.appendChild(canvas);
      btn.appendChild(sub);
      row.appendChild(btn);

      btn.addEventListener("click", (ev) => {
        ev?.stopPropagation?.();
        activeCode = activeCode === code ? null : code;
        sync();
      });

      tiles[code] = { btn, canvas, val, sub, grid };
    }

    const scaleCap = makeEl(doc, "div", "es-akhi-scale-cap", AKHI_CAPTION);
    row.appendChild(scaleCap);

    // EconSim-owned compact detail popover anchored cleanly above the 2-tile row on desktop,
    // or rendered inline below the tiles when mounted inside #econsim-akhi-mobile-slot on phones.
    const pop = makeEl(doc, "section", "es-akhi-pop panel");
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Off-map state projection");
    pop.hidden = true;
    pop.addEventListener("click", (ev) => ev?.stopPropagation?.());

    const head = makeEl(doc, "div", "es-akhi-pop-head");
    const titleWrap = makeEl(doc, "div", "es-akhi-pop-tw");
    const popTitle = makeEl(doc, "h4", "es-akhi-pop-title");
    const popSub = makeEl(doc, "div", "es-akhi-pop-sub");
    const popCap = makeEl(doc, "div", "es-akhi-pop-cap", AKHI_CAPTION);
    titleWrap.appendChild(popTitle);
    titleWrap.appendChild(popSub);
    titleWrap.appendChild(popCap);

    const closeBtn = makeEl(doc, "button", "es-akhi-pop-close icon-btn", "\u2715");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close off-map state details");
    closeBtn.addEventListener("click", (ev) => {
      ev?.stopPropagation?.();
      activeCode = null;
      sync();
    });
    head.appendChild(titleWrap);
    head.appendChild(closeBtn);
    pop.appendChild(head);

    const chips = makeEl(doc, "div", "es-place-chips es-akhi-chips");
    const chipGdp = makeEl(doc, "span", "es-chip");
    const chipMig = makeEl(doc, "span", "es-chip");
    const chipShortage = makeEl(doc, "span", "es-chip");
    chips.appendChild(chipGdp);
    chips.appendChild(chipMig);
    chips.appendChild(chipShortage);
    pop.appendChild(chips);

    const gridEl = makeEl(doc, "div", "es-place-grid es-akhi-grid");
    const stats = {};
    for (const s of POPOVER_STATS) {
      const cell = makeEl(doc, "div", "es-place-stat");
      const lbl = makeEl(doc, "span", "es-place-lbl", s.label);
      const valWrap = makeEl(doc, "span", "es-place-val");
      const b = makeEl(doc, "b", "", "\u2013");
      const d = makeEl(doc, "span", "es-place-delta");
      valWrap.appendChild(b);
      valWrap.appendChild(d);
      cell.appendChild(lbl);
      cell.appendChild(valWrap);
      gridEl.appendChild(cell);
      stats[s.id] = { b, d, spec: s };
    }
    pop.appendChild(gridEl);

    const note = makeEl(doc, "p", "es-akhi-note", OFFMAP_NOTE);
    const overseasNote = makeEl(doc, "p", "es-akhi-note es-akhi-overseas", formatOverseasNote(null));
    pop.appendChild(note);
    pop.appendChild(overseasNote);
    row.appendChild(pop);

    refs = {
      tiles,
      scaleCap,
      pop,
      popTitle,
      popSub,
      popCap,
      chipGdp,
      chipMig,
      chipShortage,
      stats,
      note,
      overseasNote,
      closeBtn,
    };
    row._esRefs = refs;
    return row;
  }

  function ensureMounted() {
    const { host, inline } = resolveHost();
    if (!host) return null;

    if (!root) {
      const doc = host.ownerDocument || getDoc();
      if (!doc) return null;
      root = buildRoot(doc);
    }

    if (root.parentNode !== host) {
      const existing = host.querySelector?.("#econsim-akhi-row")
        ?? Array.from(host.children ?? []).find((c) => c?.id === "econsim-akhi-row");
      if (existing && existing !== root) existing.remove();

      if (inline) {
        host.appendChild(root);
      } else {
        const first = host.firstChild ?? Array.from(host.children ?? [])[0] ?? null;
        if (first && typeof host.insertBefore === "function") {
          host.insertBefore(root, first);
        } else {
          host.appendChild(root);
        }
      }
    }

    root.classList.toggle("es-akhi-inline", inline);
    root.dataset.host = inline ? "mobile" : "minimap";
    if (refs?.pop) refs.pop.dataset.layout = inline ? "inline" : "popover";
    return root;
  }

  function sync() {
    const simView = app?.state?.simView || null;
    if (!simView) {
      activeCode = null;
      if (root) {
        root.hidden = true;
        if (refs?.pop) refs.pop.hidden = true;
      }
      return;
    }

    const row = ensureMounted();
    if (!row || !refs) return;
    row.hidden = false;

    const lens = app?.state?.lens || null;
    const entries = resolveAkHiEntries(simView);

    for (const code of ["AK", "HI"]) {
      const slot = refs.tiles[code];
      const entry = entries[code];
      const readout = readAkHiLensReadout(entry, lens);
      slot.val.textContent = readout.text;
      paintTileCanvas(slot.canvas, slot.grid, readout.color);
      if (readout.metric === "trade_exposure" && !entries.tradeExposureAvailable) {
        slot.sub.textContent = "no FAF5";
      } else if (
        readout.metric
        && Array.isArray(entries.distinctMetrics)
        && !entries.distinctMetrics.includes(readout.metric)
      ) {
        slot.sub.textContent = "joint AK+HI";
      } else {
        slot.sub.textContent = "off-map";
      }
      const isSelected = activeCode === code;
      slot.btn.setAttribute("aria-expanded", String(isSelected));
      slot.btn.classList.toggle("active", isSelected);
    }

    if (!activeCode || !entries[activeCode]) {
      refs.pop.hidden = true;
      return;
    }

    const entry = entries[activeCode];
    const name = entry.name || STATE_NAMES[activeCode];
    const regime = simView.presetLabel || simView.presetId || "Simulation";
    refs.pop.hidden = false;
    refs.pop.dataset.state = activeCode;
    refs.popTitle.textContent = `${name} (${activeCode}) \u00b7 Off-map`;
    refs.popSub.textContent = `Simulated \u00b7 ${simView.year ?? ""} \u00b7 ${regime}`;
    refs.popCap.textContent = STATE_GRIDS[activeCode]?.caption || AKHI_CAPTION;

    const gdpVsSq = entry.vsSq?.gdp ?? entry.gdpVsSq ?? null;
    refs.chipGdp.textContent = `${fmtSignedPct(gdpVsSq, 1)} vs SQ`;
    refs.chipGdp.className = chipTone(gdpVsSq, true, 0.001);
    refs.chipGdp.hidden = gdpVsSq == null || !Number.isFinite(gdpVsSq);

    const cumMig = entry.cum_migration_rate;
    const showMig = Number.isFinite(cumMig) && Math.abs(cumMig) >= 0.0005;
    refs.chipMig.textContent = `Cum mig ${fmtSignedPct(cumMig, 1)}`;
    refs.chipMig.className = "es-chip";
    refs.chipMig.hidden = !showMig;

    const sh = Number.isFinite(entry.shortage) ? entry.shortage : 0;
    refs.chipShortage.textContent = `Shortage ${Math.round(sh * 100)}%`;
    refs.chipShortage.className = sh >= SHORTAGE_SEVERE ? "es-chip es-chip-danger" : "es-chip es-chip-warn";
    refs.chipShortage.hidden = !(sh > SHORTAGE_CHIP_MIN);

    for (const s of POPOVER_STATS) {
      const slot = refs.stats[s.id];
      const v = entry[s.id];
      slot.b.textContent = v == null || !Number.isFinite(v) ? "\u2013" : s.fmt(v);
      const dv = s.deltaKey ? entry.vsSq?.[s.deltaKey] : null;
      if (dv == null || !Number.isFinite(dv) || v == null) {
        slot.d.textContent = "";
        slot.d.className = "es-place-delta";
      } else {
        slot.d.textContent = s.kind === "pp" ? fmtSignedPp(dv, 1) : fmtSignedPct(dv, 1);
        const tone = deltaTone(dv, s.good, s.kind === "pp" ? 0.0005 : 0.001);
        slot.d.className = tone ? `es-place-delta ${tone}` : "es-place-delta";
      }
    }

    refs.note.textContent = OFFMAP_NOTE;
    refs.overseasNote.textContent = formatOverseasNote(entries.overseasGovGdp);
    if (entries.source) refs.note.title = entries.source;
  }

  const onSim = () => sync();
  const onLens = () => sync();
  const onResize = () => sync();
  const onKeyDown = (ev) => {
    if (ev?.key === "Escape" && activeCode) {
      activeCode = null;
      sync();
    }
  };

  const offSim = typeof app?.on === "function" ? app.on("sim", onSim) : null;
  const offLens = typeof app?.on === "function" ? app.on("lens", onLens) : null;
  const offResize = typeof app?.on === "function" ? app.on("resize", onResize) : null;
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("resize", onResize);
  }
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("keydown", onKeyDown);
  }

  sync();

  return () => {
    offSim?.();
    offLens?.();
    offResize?.();
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("resize", onResize);
    }
    if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("keydown", onKeyDown);
    }
    activeCode = null;
    if (root) {
      root.remove();
      root = null;
      refs = null;
    }
  };
}
