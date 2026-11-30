// Static map visual cues for USACiv EconSim.
// Registered as static layers (automatically baked into the cached map and 1600x900 Share Cards):
//   z 52   State override outlines (minRpx: 0): violet inner band + dark casing + label pill for overridden states
//   z 59   Footprint prosperity border (Rpx >= 14): 3 teal / 3 crimson buckets by gdpVsSq
//   z 61   Distress wash & shortage hatch (Rpx >= 10): dims distressed footprints + 45° hatch at shortage >= 15%
//   z 65.5 Port throughput ring (Rpx >= 10): arc beside USACE port glyphs (never rescaling glyphs) + label at Rpx >= 30
//   z 66   Migration chevrons (Rpx >= 10): subtle ▲ / ▼ beside city tiles at |net_migration_rate| >= 0.3%/yr
//
// Zero per-frame cost, zero animation loop, zero mutation of city sprites, zero Explore impact (visible: false).
// Respects o.simView so Split View renders A on the left half and B on the right half automatically.

import { stateIndex, stateOutline } from "../../world.js";
import { edgePath, fillPath } from "../cityView/mapLayer.js";

export const STATE_OVERRIDE_LAYER_ID = "sim-state-override";
export const STATE_OVERRIDE_LAYER_Z = 52;
export const STATE_OVERRIDE_COLOR = "#a78bfa";

const SANS = "-apple-system, 'Segoe UI', system-ui, sans-serif";
const BORDER_MIN_RPX = 14;
const CUE_MIN_RPX = 10;
const PORT_LABEL_MIN_RPX = 30;
const DISTRESS_MIN_LOSS = 0.03;
const SHORTAGE_HATCH_MIN = 0.15;
const PORT_DELTA_MIN = 0.01;
const MIG_RATE_MIN = 0.003;
const MIG_RATE_FAST = 0.01;
const STATE_PILL_MIN_LABEL_PX = 11;
const STATE_PILL_BANNER_PAD = 8;

const HOUSING_SHORT_TAGS = Object.freeze({
  by_right_abundance: "By-Right",
  status_quo_zoning: "SQ Zone",
  exclusionary_zoning: "Zoning",
  rent_freeze_alloc: "Rent Frz",
});

const HOUSING_COMPACT_TAGS = Object.freeze({
  by_right_abundance: "BR",
  status_quo_zoning: "SQ",
  exclusionary_zoning: "RZ",
  rent_freeze_alloc: "RF",
});

const LABOUR_SHORT_TAGS = Object.freeze({
  flexible_market: "At-Will",
  collective_bargaining: "Bargain",
  rigid_mandates: "Mandates",
});

const LABOUR_COMPACT_TAGS = Object.freeze({
  flexible_market: "AW",
  collective_bargaining: "SB",
  rigid_mandates: "JP",
});

/** Format a compact violet pill tag for a state's active policy override. */
export function formatStateOverridePill(abbr, override) {
  if (!override || typeof override !== "object") return String(abbr || "");
  const hasTax = typeof override.taxDelta === "number" && Number.isFinite(override.taxDelta) && Math.abs(override.taxDelta) > 1e-9;
  const hasHousing = typeof override.housing === "string" && Object.hasOwn(HOUSING_SHORT_TAGS, override.housing);
  const hasLabour = typeof override.labour === "string" && Object.hasOwn(LABOUR_SHORT_TAGS, override.labour);
  const count = (hasTax ? 1 : 0) + (hasHousing ? 1 : 0) + (hasLabour ? 1 : 0);
  if (count === 0) return "";

  const parts = [];
  if (hasTax) {
    const pp = Math.round(override.taxDelta * 100);
    parts.push(`${pp > 0 ? "+" : "\u2212"}${Math.abs(pp)}pp`);
  }
  if (hasHousing) {
    parts.push(count === 1 ? HOUSING_SHORT_TAGS[override.housing] : HOUSING_COMPACT_TAGS[override.housing]);
  }
  if (hasLabour) {
    parts.push(count === 1 ? LABOUR_SHORT_TAGS[override.labour] : LABOUR_COMPACT_TAGS[override.labour]);
  }
  return abbr ? `${abbr} \u00b7 ${parts.join(" ")}` : parts.join(" ");
}

// Three teal buckets (prosperity vs SQ) and three crimson buckets (loss vs SQ).
const POS_BUCKETS = Object.freeze([
  [0.08, "#2dd4bf"],
  [0.035, "#4ecdc4"],
  [0.01, "#78bfb2"],
]);
const NEG_BUCKETS = Object.freeze([
  [-0.10, "#e04f47"],
  [-0.04, "#e47864"],
  [-0.01, "#d8967c"],
]);

/** Return the bucket hex colour for a city's gdpVsSq, or null when within ±1% of Status Quo. */
export function prosperityBucketColor(gdpVsSq) {
  if (gdpVsSq == null || !Number.isFinite(gdpVsSq)) return null;
  if (gdpVsSq >= 0.01) {
    for (const [thr, col] of POS_BUCKETS) if (gdpVsSq >= thr) return col;
  } else if (gdpVsSq <= -0.01) {
    for (const [thr, col] of NEG_BUCKETS) if (gdpVsSq <= thr) return col;
  }
  return null;
}

/**
 * Compute foreign port throughput ratio from real USACE port import/export mix and national trade hats.
 * Returns null when required fields are missing or foreign tonnage is non-positive.
 */
export function portThroughputRatio(port, importsHat, exportsHat) {
  if (!port || !(port.foreign > 0)) return null;
  if (!Number.isFinite(port.imports) || !Number.isFinite(port.exports)) return null;
  if (!Number.isFinite(importsHat) || !Number.isFinite(exportsHat)) return null;
  return (port.imports * importsHat + port.exports * exportsHat) / port.foreign;
}

const geomByWorld = new WeakMap();

function cityFootprintGeom(w, city) {
  let map = geomByWorld.get(w);
  if (!map) {
    map = new Map();
    geomByWorld.set(w, map);
  }
  const key = city.id;
  if (map.has(key)) return map.get(key);

  const cells = (Array.isArray(city.footprint) && city.footprint.length ? city.footprint : [city.cell])
    .filter((c) => c != null && c >= 0);
  if (!cells.length) {
    map.set(key, null);
    return null;
  }
  const { grid } = w;
  const mask = new Set(cells);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const c of cells) {
    const x = grid.cx(c);
    const y = grid.cy(c);
    if (x - grid.R < x0) x0 = x - grid.R;
    if (x + grid.R > x1) x1 = x + grid.R;
    if (y - grid.R < y0) y0 = y - grid.R;
    if (y + grid.R > y1) y1 = y + grid.R;
  }
  const geom = {
    mask,
    edge: edgePath(grid, mask),
    fill: fillPath(grid, mask),
    bbox: { x0, y0, x1, y1 },
  };
  map.set(key, geom);
  return geom;
}

function bboxIntersects(b, vp, pad = 0) {
  return b.x1 >= vp.x0 - pad && b.x0 <= vp.x1 + pad && b.y1 >= vp.y0 - pad && b.y0 <= vp.y1 + pad;
}

function rectsOverlap(a, b, pad = 2) {
  return a.x0 < b.x1 + pad && a.x1 + pad > b.x0 && a.y0 < b.y1 + pad && a.y1 + pad > b.y0;
}

function bannerPopFloor(Rpx) {
  return Rpx < 5 ? 2e6 : Rpx < 8 ? 7e5 : Rpx < 14 ? 2.5e5 : Rpx < 24 ? 1.5e5 : Rpx < 40 ? 1e5 : Rpx < 70 ? 4e4 : 0;
}

function cityIsDotAt(city, Rpx) {
  const pop = city?.population ?? 0;
  return Rpx < 9 || (Rpx < 18 && pop < 2.5e5) || (Rpx < 26 && pop < 1e5);
}

/**
 * Predict screen-space bounding boxes of visible city banners matching render/banners.js
 * greedy de-cluttering so state override pills nudge clear of or yield to city banners.
 */
export function collectVisibleBannerRects(cities, w, vp, s, Rpx, toScreen, selectedCity = null) {
  if (!Array.isArray(cities) || !cities.length || typeof toScreen !== "function") return [];
  const grid = w?.grid;
  const minPop = bannerPopFloor(Rpx);
  const compact = Rpx < 8;
  const baseH = compact ? 18 : 22;
  const h = Rpx > 24 ? baseH + 15 : baseH;
  const [vx0, vy0] = toScreen(vp.x0, vp.y0);
  const [vx1, vy1] = toScreen(vp.x1, vp.y1);
  const left = Math.min(vx0, vx1);
  const right = Math.max(vx0, vx1);
  const top = Math.min(vy0, vy1);
  const bottom = Math.max(vy0, vy1);
  const vpW = Math.max(320, right - left);
  const vpH = Math.max(240, bottom - top);
  const unit = compact ? 170 * 50 : 320 * 90;
  const budget = Math.max(8, Math.round(((vpW * vpH) / unit) * 0.35));

  const placed = [];
  const blocked = (r) => placed.some((p) => r.x0 < p.x1 && p.x0 < r.x1 && r.y0 < p.y1 && p.y0 < r.y1);
  let shown = 0;

  for (let k = selectedCity ? -1 : 0; k < cities.length; k++) {
    const pinned = k < 0;
    const city = pinned ? selectedCity : cities[k];
    if (!pinned) {
      if (city === selectedCity) continue;
      if (shown >= budget) break;
      if ((city?.population ?? 0) < minPop) continue;
    }
    if (!city) continue;
    let wx = null;
    let wy = null;
    if (city.cell != null && grid && typeof grid.cx === "function" && typeof grid.cy === "function") {
      wx = grid.cx(city.cell);
      wy = grid.cy(city.cell);
    } else if (Number.isFinite(city.x) && Number.isFinite(city.y)) {
      wx = city.x;
      wy = city.y;
    }
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) continue;

    const [sx, sy] = toScreen(wx, wy);
    if (sx < left - 200 || sy < top - 80 || sx > right + 200 || sy > bottom + 100) continue;

    const nameLen = typeof city.name === "string" ? city.name.length : 8;
    const width = Math.ceil((compact ? 78 : 92) + nameLen * (compact ? 7.6 : 8.8));
    let x = Math.round(sx - width / 2);
    if (sx >= left - 24 && sx <= right + 24 && vpW > width + 16) {
      x = Math.max(left + 8, Math.min(right - 8 - width, x));
    }
    const lift = Math.max(10, Rpx * (cityIsDotAt(city, Rpx) ? 0.55 : 0.75));
    const y = Math.round(sy - lift - baseH);
    const rect = {
      x0: x - 5,
      y0: y - 4,
      x1: x + width + 5,
      y1: Math.max(y + h + 8, sy + Math.max(4, Rpx * 0.35)),
    };
    if (blocked(rect)) continue;
    placed.push(rect);
    if (!pinned && x + width > left && x < right && y + baseH > top && y < bottom) shown++;
  }
  return placed;
}

/**
 * Find an in-state screen position for a state override pill that avoids visible city banners
 * and previously placed pills; returns null to skip the pill cleanly when all positions collide.
 */
function findPillPlacement(lbl, stIdx, tw, th, s, w, toScreen, bannerRects, placedPills) {
  const labelPx = lbl.size * s;
  const [sx, sy] = toScreen(lbl.x, lbl.y);
  const dy = Math.min(24, Math.max(11, labelPx * 0.56));
  const nudgeX = Math.max(24, tw * 0.52);
  const candidates = [
    [0, dy],
    [-nudgeX, dy],
    [nudgeX, dy],
    [0, -dy],
    [-nudgeX, -dy],
    [nudgeX, -dy],
    [-nudgeX, dy + th + 6],
    [0, dy + th + 6],
  ];
  const cellAt = w?.grid && typeof w.grid.cellAt === "function" ? w.grid.cellAt : null;
  const owner = w?.raw?.owner || null;

  for (let i = 0; i < candidates.length; i++) {
    const [dx, cdy] = candidates[i];
    if (cellAt && owner && s > 0) {
      const cell = cellAt(lbl.x + dx / s, lbl.y + cdy / s);
      if (cell < 0 || owner[cell] !== stIdx) continue;
    }
    const cx = sx + dx;
    const cy = sy + cdy;
    const rect = { x0: cx - tw / 2, y0: cy - th / 2, x1: cx + tw / 2, y1: cy + th / 2 };
    if (placedPills.some((r) => rectsOverlap(rect, r, 3))) continue;
    if (bannerRects.some((b) => rectsOverlap(rect, b, STATE_PILL_BANNER_PAD))) continue;
    return { cx, cy, rect };
  }
  return null;
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function collectPorts(app, w, Rpx) {
  if (app?.mapArt) {
    if (app.mapArt.on && app.mapArt.on.hubs === false) return [];
    const hubs = (app.mapArt.layers || []).find((l) => l && l.id === "hubs" && typeof l.list === "function");
    if (hubs) {
      return hubs.list(Rpx)
        .filter((it) => it && it.kind === "port" && it.data)
        .map((it) => ({
          data: it.data,
          x: it.x,
          y: it.y,
          tier: it.tier ?? 1,
          k: it.k ?? 1,
        }));
    }
  }
  const rawPorts = app?.data?.infrastructure?.ports;
  if (!Array.isArray(rawPorts) || !rawPorts.length) return [];
  const grid = w?.grid;
  const out = [];
  for (const p of rawPorts) {
    if (!p) continue;
    const minRpx = p.rank <= 12 ? 10 : p.rank <= 50 ? 22 : 40;
    if (Rpx < minRpx) continue;
    const x = Number.isFinite(p.x) ? p.x : (grid && p.cell != null ? grid.cx(p.cell) : null);
    const y = Number.isFinite(p.y) ? p.y : (grid && p.cell != null ? grid.cy(p.cell) : null);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const tier = p.rank <= 12 ? 0 : p.rank <= 50 ? 1 : 2;
    out.push({ data: p, x, y, tier, k: 1 });
  }
  return out;
}

function drawChevron(ctx, cx, cy, size, up, count) {
  const hw = size * 0.55;
  const h = size * (count > 1 ? 0.42 : 0.62);
  const t = h * 0.52;
  const dir = up ? -1 : 1;
  const one = (oy) => {
    const Y = (v) => cy + oy + dir * (h / 2 - v);
    ctx.moveTo(cx, Y(0));
    ctx.lineTo(cx + hw, Y(h - t));
    ctx.lineTo(cx + hw, Y(h));
    ctx.lineTo(cx, Y(t));
    ctx.lineTo(cx - hw, Y(h));
    ctx.lineTo(cx - hw, Y(h - t));
    ctx.closePath();
  };
  ctx.beginPath();
  if (count > 1) {
    one(-h * 0.55);
    one(h * 0.55);
  } else {
    one(0);
  }
  ctx.lineJoin = "round";
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = "rgba(10, 14, 20, 0.88)";
  ctx.stroke();
  ctx.fillStyle = up ? "#7fe8c6" : "#f28b74";
  ctx.fill();
}

/**
 * Register the five simulation map cue static layers on `app`:
 *   z 52   sim-state-override (visible at all zooms, Split-View-aware)
 *   z 59   sim-footprint-border
 *   z 61   sim-distress-wash
 *   z 65.5 sim-port-rings
 *   z 66   sim-migration-chevrons
 * Returns an unregister cleanup function.
 *
 * @param {object} app
 * @returns {() => void}
 */
export function registerMapCues(app) {
  if (!app || typeof app.registerStaticLayer !== "function") {
    throw new Error("registerMapCues: app.registerStaticLayer is required");
  }

  const isVisible = () => !!(app?.state?.simView || app?.state?.compare?.simView);
  const cueSig = () => {
    const sv = app?.state?.simView;
    const cmp = app?.state?.compare?.simView;
    const infVer = app?.mapArt?.model?.version ?? (app?.data?.infrastructure ? 1 : 0);
    return `${sv?.rev ?? 0}|${sv?.fedSig ?? ""}|${cmp?.rev ?? 0}|${cmp?.fedSig ?? ""}|${infVer}`;
  };
  const activeSimView = (o) => (o && o.simView !== undefined ? o.simView : (app?.state?.simView ?? null));
  const citiesOf = () => app?.state?.cities || app?.data?.cities || [];

  // 0. State policy override outlines & label pills (z 52, minRpx: 0, Split-View-aware)
  const stateOverrideOutlines = {
    id: STATE_OVERRIDE_LAYER_ID,
    z: STATE_OVERRIDE_LAYER_Z,
    minRpx: 0,
    visible: isVisible,
    sig: cueSig,
    draw(ctx, vp, w, o) {
      const sv = activeSimView(o);
      const ovMap = sv?.stateOverrides;
      if (!ovMap || typeof ovMap !== "object" || !w?.raw?.states) return;

      const resolved = [];
      for (const [abbr, ov] of Object.entries(ovMap)) {
        if (!ov || typeof ov !== "object") continue;
        const hasTax = typeof ov.taxDelta === "number" && Number.isFinite(ov.taxDelta) && Math.abs(ov.taxDelta) > 1e-9;
        const hasHous = typeof ov.housing === "string" && ov.housing.length > 0;
        const hasLab = typeof ov.labour === "string" && ov.labour.length > 0;
        if (!hasTax && !hasHous && !hasLab) continue;
        const stIdx = stateIndex(w, abbr);
        if (stIdx < 0) continue;
        resolved.push({ abbr, stIdx, ov });
      }
      if (!resolved.length) return;

      const s = vp.s || 1;
      const Rpx = o?.Rpx ?? (w.grid?.R ? w.grid.R * s : 6);
      const pad = 2 * (w.grid?.R ?? 25);
      const canPath2D = typeof Path2D !== "undefined";

      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      for (const { stIdx } of resolved) {
        const segs = w.bands?.get?.(stIdx);
        let outline = null;
        if (canPath2D) {
          outline = stateOutline(w, stIdx);
          if (outline?.bbox && !bboxIntersects(outline.bbox, vp, pad)) continue;
        } else if (!segs || !segs.length) {
          continue;
        }

        // Inner violet band (inset quads from w.bands keep adjacent overridden states distinct).
        if (segs && segs.length) {
          ctx.beginPath();
          for (let k = 0; k < segs.length; k += 8) {
            ctx.moveTo(segs[k], segs[k + 1]);
            ctx.lineTo(segs[k + 2], segs[k + 3]);
            ctx.lineTo(segs[k + 6], segs[k + 7]);
            ctx.lineTo(segs[k + 4], segs[k + 5]);
            ctx.closePath();
          }
          ctx.fillStyle = "rgba(167, 139, 250, 0.36)";
          ctx.fill();
        }

        // Dark outer casing + crisp violet boundary stroke via stateOutline(w, s).path (or w.bands fallback).
        const casingW = Math.max(2.6, Math.min(4.6, Rpx * 0.24)) / s;
        const strokeW = Math.max(1.3, Math.min(2.4, Rpx * 0.12)) / s;
        if (outline?.path) {
          ctx.strokeStyle = "rgba(14, 10, 24, 0.84)";
          ctx.lineWidth = casingW;
          ctx.stroke(outline.path);
          ctx.strokeStyle = STATE_OVERRIDE_COLOR;
          ctx.lineWidth = strokeW;
          ctx.stroke(outline.path);
        } else if (segs && segs.length) {
          ctx.beginPath();
          for (let k = 0; k < segs.length; k += 8) {
            ctx.moveTo(segs[k], segs[k + 1]);
            ctx.lineTo(segs[k + 2], segs[k + 3]);
          }
          ctx.strokeStyle = "rgba(14, 10, 24, 0.84)";
          ctx.lineWidth = casingW;
          ctx.stroke();
          ctx.strokeStyle = STATE_OVERRIDE_COLOR;
          ctx.lineWidth = strokeW;
          ctx.stroke();
        }
      }

      // Compact violet pill tag near the state label anchor, nudged clear of or yielding to
      // visible city banners (while the z=52 violet state outline & inner band always render).
      const labels = Array.isArray(w.stateLabels) ? w.stateLabels : [];
      if (labels.length && typeof o?.screen === "function" && typeof o?.toScreen === "function" && typeof ctx.fillText === "function") {
        const labelByState = new Map(labels.map((l) => [l.state, l]));
        const bannerRects = collectVisibleBannerRects(
          citiesOf(),
          w,
          vp,
          s,
          Rpx,
          o.toScreen,
          o?.selectedCity ?? app?.state?.selectedCity ?? null,
        );
        const placedPills = [];
        o.screen();
        ctx.font = `600 9.5px ${SANS}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const th = 14;
        for (const { abbr, stIdx, ov } of resolved) {
          const lbl = labelByState.get(stIdx);
          if (!lbl) continue;
          const labelPx = lbl.size * s;
          if (labelPx < STATE_PILL_MIN_LABEL_PX || (lbl.depth ?? 0) < 1) continue;
          const txt = formatStateOverridePill(abbr, ov);
          if (!txt) continue;
          const measuredW = typeof ctx.measureText === "function" ? ctx.measureText(txt).width : txt.length * 5.6;
          const tw = measuredW + 10;
          const hit = findPillPlacement(lbl, stIdx, tw, th, s, w, o.toScreen, bannerRects, placedPills);
          if (!hit) continue;
          placedPills.push(hit.rect);

          roundRect(ctx, hit.rect.x0, hit.rect.y0, tw, th, 4);
          ctx.fillStyle = "rgba(18, 12, 34, 0.90)";
          ctx.fill();
          ctx.lineWidth = 1.1;
          ctx.strokeStyle = STATE_OVERRIDE_COLOR;
          ctx.stroke();
          ctx.fillStyle = "#ede9fe";
          ctx.fillText(txt, hit.cx, hit.cy + 0.5);
        }
        o.world?.();
      }
    },
  };

  // 1. Footprint prosperity border (z 59, Rpx >= 14)
  const footprintBorder = {
    id: "sim-footprint-border",
    z: 59,
    minRpx: BORDER_MIN_RPX,
    visible: isVisible,
    sig: cueSig,
    draw(ctx, vp, w, o) {
      const sv = activeSimView(o);
      if (!sv || typeof sv.city !== "function") return;
      const cities = citiesOf();
      const s = vp.s;
      const pad = 2 * w.grid.R;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      for (const city of cities) {
        if (!city || city.cell == null) continue;
        const proj = sv.city(city);
        const col = prosperityBucketColor(proj?.gdpVsSq);
        if (!col) continue;
        const geom = cityFootprintGeom(w, city);
        if (!geom || !bboxIntersects(geom.bbox, vp, pad)) continue;

        ctx.strokeStyle = "rgba(10, 14, 20, 0.78)";
        ctx.lineWidth = 3.4 / s;
        ctx.stroke(geom.edge);
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.7 / s;
        ctx.stroke(geom.edge);
      }
    },
  };

  // 2. Distress wash & 45° shortage hatch (z 61, just above city tiles)
  const distressWash = {
    id: "sim-distress-wash",
    z: 61,
    minRpx: CUE_MIN_RPX,
    visible: isVisible,
    sig: cueSig,
    draw(ctx, vp, w, o) {
      const sv = activeSimView(o);
      if (!sv || typeof sv.city !== "function") return;
      const cities = citiesOf();
      const s = vp.s;
      const pad = 2 * w.grid.R;
      const step = Math.max(6, Math.min(12, o.Rpx * 0.34)) / s;
      for (const city of cities) {
        if (!city || city.cell == null) continue;
        const proj = sv.city(city);
        const loss = Math.max(0, -(proj?.gdpVsSq ?? 0));
        const shortage = Number.isFinite(proj?.shortage) ? proj.shortage : 0;
        if (loss < DISTRESS_MIN_LOSS && shortage < SHORTAGE_HATCH_MIN) continue;
        const geom = cityFootprintGeom(w, city);
        if (!geom || !bboxIntersects(geom.bbox, vp, pad)) continue;

        if (loss >= DISTRESS_MIN_LOSS) {
          const alpha = Math.min(0.38, 0.08 + (loss - DISTRESS_MIN_LOSS) * 0.95);
          ctx.fillStyle = `rgba(14, 12, 18, ${alpha.toFixed(3)})`;
          ctx.fill(geom.fill);
        }

        if (shortage >= SHORTAGE_HATCH_MIN) {
          const b = geom.bbox;
          const bw = b.x1 - b.x0;
          const bh = b.y1 - b.y0;
          const span = bw + bh;
          const alpha = Math.min(0.55, 0.24 + (shortage - SHORTAGE_HATCH_MIN) * 0.65);
          ctx.save();
          ctx.clip(geom.fill);
          ctx.beginPath();
          for (let d = -bh; d <= span; d += step) {
            ctx.moveTo(b.x0 + d, b.y0);
            ctx.lineTo(b.x0 + d - bh, b.y1);
          }
          ctx.strokeStyle = `rgba(235, 118, 92, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 1.15 / s;
          ctx.stroke();
          ctx.restore();
        }
      }
    },
  };

  // 3. Port throughput ring beside USACE port glyphs (z 65.5, never rescaling glyphs)
  const portRings = {
    id: "sim-port-rings",
    z: 65.5,
    minRpx: CUE_MIN_RPX,
    visible: isVisible,
    sig: cueSig,
    draw(ctx, vp, w, o) {
      const sv = activeSimView(o);
      const nat = sv?.national ?? sv?.nation ?? null;
      const importsHat = nat?.importsHat;
      const exportsHat = nat?.exportsHat;
      if (!Number.isFinite(importsHat) || !Number.isFinite(exportsHat)) return;

      const ports = collectPorts(app, w, o.Rpx);
      if (!ports.length) return;

      // Sort a shallow copy by foreign tonnage descending (tie-break by rank ascending) so the
      // largest port wins screen-space pill collision culling in dense clusters (e.g. Houston/Galveston).
      const ordered = [...ports].sort((a, b) => {
        const fa = Number.isFinite(a?.data?.foreign) ? a.data.foreign : 0;
        const fb = Number.isFinite(b?.data?.foreign) ? b.data.foreign : 0;
        if (fb !== fa) return fb - fa;
        const ra = Number.isFinite(a?.data?.rank) ? a.data.rank : 9999;
        const rb = Number.isFinite(b?.data?.rank) ? b.data.rank : 9999;
        return ra - rb;
      });

      const padKm = 90 / vp.s;
      o.screen();
      const showLabel = o.Rpx >= PORT_LABEL_MIN_RPX;
      const rr = Math.max(5.5, Math.min(10, o.Rpx * 0.22));
      ctx.font = `600 10px ${SANS}`;
      ctx.textBaseline = "middle";

      const ringEntries = [];
      for (const it of ordered) {
        if (it.x < vp.x0 - padKm || it.x > vp.x1 + padKm || it.y < vp.y0 - padKm || it.y > vp.y1 + padKm) continue;
        const ratio = portThroughputRatio(it.data, importsHat, exportsHat);
        if (ratio == null) continue;
        const delta = ratio - 1;
        if (Math.abs(delta) < PORT_DELTA_MIN) continue;

        const [sx, sy] = o.toScreen(it.x, it.y);
        const glyphPx = Math.max(13, Math.min(60, o.Rpx * [1.0, 0.86, 0.72][it.tier ?? 1] * (it.k ?? 1)));
        const cx = sx + glyphPx * 0.44 + rr * 0.6;
        const cy = sy - glyphPx * 0.26;
        const col = delta > 0 ? "#5fd3bc" : "#ef7d63";

        // Backing disc + subtle full track
        ctx.beginPath();
        ctx.arc(cx, cy, rr + 1.4, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(10, 15, 22, 0.88)";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, cy, rr, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(255, 240, 210, 0.22)";
        ctx.lineWidth = 2;
        ctx.stroke();

        // Throughput sweep arc (100% 2025 baseline = full circle; capped cleanly at 1.25 turns)
        const sweep = Math.max(0.12, Math.min(1.25, ratio)) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, -Math.PI / 2, -Math.PI / 2 + sweep);
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.4;
        ctx.lineCap = "round";
        ctx.stroke();

        // Center dot in signal colour
        ctx.beginPath();
        ctx.arc(cx, cy, 1.8, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();

        if (showLabel) ringEntries.push({ cx, cy, delta, col });
      }

      if (showLabel && ringEntries.length) {
        const placedPills = [];
        const th = 14;
        for (const { cx, cy, delta, col } of ringEntries) {
          const txt = `${delta >= 0 ? "+" : "−"}${Math.round(Math.abs(delta) * 100)}% vs '25`;
          const tw = ctx.measureText(txt).width + 8;
          const lx = cx + rr + 4;
          const ly = cy - th / 2;
          const rect = { x0: lx, y0: ly, x1: lx + tw, y1: ly + th };
          if (placedPills.some((r) => rectsOverlap(rect, r, 2))) continue;
          placedPills.push(rect);

          roundRect(ctx, lx, ly, tw, th, 4);
          ctx.fillStyle = "rgba(10, 15, 22, 0.9)";
          ctx.fill();
          ctx.lineWidth = 1;
          ctx.strokeStyle = col;
          ctx.stroke();
          ctx.textAlign = "left";
          ctx.fillStyle = "#f4ead2";
          ctx.fillText(txt, lx + 4, cy + 0.5);
        }
      }
      o.world();
    },
  };

  // 4. Migration chevrons beside city tiles (z 66, |net_migration_rate| >= 0.3%/yr)
  const migrationChevrons = {
    id: "sim-migration-chevrons",
    z: 66,
    minRpx: CUE_MIN_RPX,
    visible: isVisible,
    sig: cueSig,
    draw(ctx, vp, w, o) {
      const sv = activeSimView(o);
      if (!sv || typeof sv.cityMicro !== "function") return;
      const cities = citiesOf();
      const { grid } = w;
      const pad = 2 * grid.R;
      const chevSize = Math.max(7.5, Math.min(13, o.Rpx * 0.28));
      const offset = Math.max(7, Math.min(18, o.Rpx * 0.42));

      o.screen();
      for (const city of cities) {
        if (!city || city.cell == null) continue;
        const wx = grid.cx(city.cell);
        const wy = grid.cy(city.cell);
        if (wx < vp.x0 - pad || wx > vp.x1 + pad || wy < vp.y0 - pad || wy > vp.y1 + pad) continue;

        const micro = sv.cityMicro(city);
        const rate = micro?.net_migration_rate;
        if (!Number.isFinite(rate) || Math.abs(rate) < MIG_RATE_MIN) continue;

        const [sx, sy] = o.toScreen(wx, wy);
        // Place lower-left of city tile so chevrons stay clear of city banners (above) and shortage pips (lower-right).
        drawChevron(ctx, sx - offset, sy + offset * 0.45, chevSize, rate > 0, Math.abs(rate) >= MIG_RATE_FAST ? 2 : 1);
      }
      o.world();
    },
  };

  const layers = [footprintBorder, distressWash, portRings, migrationChevrons, stateOverrideOutlines];
  const offs = layers.map((l) => app.registerStaticLayer(l));
  return () => {
    for (const off of offs) off?.();
  };
}
