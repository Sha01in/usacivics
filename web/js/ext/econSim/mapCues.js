// Zoomed-in static map visual cues for USACiv EconSim.
// Registered as static layers (automatically baked into the cached map and 1600x900 Share Cards):
//   z 59   Footprint prosperity border (Rpx >= 14): 3 teal / 3 crimson buckets by gdpVsSq
//   z 61   Distress wash & shortage hatch (Rpx >= 10): dims distressed footprints + 45° hatch at shortage >= 15%
//   z 65.5 Port throughput ring (Rpx >= 10): arc beside USACE port glyphs (never rescaling glyphs) + label at Rpx >= 30
//   z 66   Migration chevrons (Rpx >= 10): subtle ▲ / ▼ beside city tiles at |net_migration_rate| >= 0.3%/yr
//
// Zero per-frame cost, zero animation loop, zero mutation of city sprites, zero Explore impact (visible: false).
// Respects o.simView so Split View renders A on the left half and B on the right half automatically.

import { edgePath, fillPath } from "../cityView/mapLayer.js";

const SANS = "-apple-system, 'Segoe UI', system-ui, sans-serif";
const BORDER_MIN_RPX = 14;
const CUE_MIN_RPX = 10;
const PORT_LABEL_MIN_RPX = 30;
const DISTRESS_MIN_LOSS = 0.03;
const SHORTAGE_HATCH_MIN = 0.15;
const PORT_DELTA_MIN = 0.01;
const MIG_RATE_MIN = 0.003;
const MIG_RATE_FAST = 0.01;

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
 * Register the four zoomed-in simulation map cue static layers on `app`.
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
    return `${sv?.rev ?? 0}|${cmp?.rev ?? 0}|${infVer}`;
  };
  const activeSimView = (o) => (o && o.simView !== undefined ? o.simView : (app?.state?.simView ?? null));
  const citiesOf = () => app?.state?.cities || app?.data?.cities || [];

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

  const layers = [footprintBorder, distressWash, portRings, migrationChevrons];
  const offs = layers.map((l) => app.registerStaticLayer(l));
  return () => {
    for (const off of offs) off?.();
  };
}
