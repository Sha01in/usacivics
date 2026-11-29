// Screen-space shortage pip overlay for USACiv EconSim.
// Registered at z = 95 (< 100) with snapshot: true so pips render below banners
// and appear inside off-screen 1600x900 Share Cards (main.js).
// Split-View-aware: reads shortage from compare.simView when a city's screen X
// anchor sits at or right of compare.x, preventing A/B pips from bleeding across.
// Never mutates app.state.cityBadges (owned by City View) or baseline cities.

export const SHORTAGE_OVERLAY_ID = "sim-shortage-pips";
export const SHORTAGE_OVERLAY_Z = 95;
export const SHORTAGE_MIN_THRESHOLD = 0.02;
export const SHORTAGE_MAX_SCALE = 0.50;
const SEVERE_MARK_THRESHOLD = 0.15;

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

// Population floor matched to render/banners.js popFloor(Rpx) so national zoom
// highlights major metros instead of scattering confetti across 524 CBSAs.
function popFloor(Rpx) {
  return Rpx < 5 ? 2e6
    : Rpx < 8 ? 7e5
      : Rpx < 14 ? 2.5e5
        : Rpx < 24 ? 1.5e5
          : Rpx < 40 ? 1e5
            : Rpx < 70 ? 4e4
              : 0;
}

function lerpChannel(a, b, t) {
  return Math.round(a + (b - a) * t);
}

/** Smooth warm-amber -> burnt-orange -> deep-crimson fill for shortage in [0.02, 0.50]. */
export function shortagePipColor(shortage) {
  const t = clamp(
    (shortage - SHORTAGE_MIN_THRESHOLD) / (SHORTAGE_MAX_SCALE - SHORTAGE_MIN_THRESHOLD),
    0,
    1,
  );
  // Stop 0: #f4c55c (244, 197, 92) -> Stop 0.45: #e0632c (224, 99, 44) -> Stop 1: #9e1726 (158, 23, 38)
  let r;
  let g;
  let b;
  if (t <= 0.45) {
    const u = t / 0.45;
    r = lerpChannel(244, 224, u);
    g = lerpChannel(197, 99, u);
    b = lerpChannel(92, 44, u);
  } else {
    const u = (t - 0.45) / 0.55;
    r = lerpChannel(224, 158, u);
    g = lerpChannel(99, 23, u);
    b = lerpChannel(44, 38, u);
  }
  return `rgb(${r},${g},${b})`;
}

function drawDiamondPip(ctx, px, py, r, shortage) {
  ctx.beginPath();
  ctx.moveTo(px, py - r);
  ctx.lineTo(px + r, py);
  ctx.lineTo(px, py + r);
  ctx.lineTo(px - r, py);
  ctx.closePath();

  // Crisp dark halo for contrast against both pale parchment and teal/red lenses.
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = "rgba(18, 12, 10, 0.86)";
  ctx.stroke();

  ctx.fillStyle = shortagePipColor(shortage);
  ctx.fill();

  // Subtle inner warm cream rim.
  ctx.lineWidth = 0.85;
  ctx.strokeStyle = "rgba(255, 244, 220, 0.72)";
  ctx.stroke();

  // At severe rationing (>= 15%), add a sharp centered exclamation glyph.
  if (shortage >= SEVERE_MARK_THRESHOLD && r >= 5.2) {
    const stemTop = py - r * 0.44;
    const stemBot = py + r * 0.14;
    ctx.beginPath();
    ctx.moveTo(px, stemTop);
    ctx.lineTo(px, stemBot);
    ctx.lineWidth = Math.max(1.2, r * 0.22);
    ctx.strokeStyle = "#fff7e6";
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(px, py + r * 0.42, Math.max(0.8, r * 0.13), 0, Math.PI * 2);
    ctx.fillStyle = "#fff7e6";
    ctx.fill();
  }
}

/**
 * Register the simulation shortage-pips overlay on `app`.
 * Returns the unregister cleanup function.
 *
 * @param {object} app
 * @returns {() => void}
 */
export function registerShortageOverlay(app) {
  if (!app || typeof app.registerOverlay !== "function") {
    throw new Error("registerShortageOverlay: app.registerOverlay is required");
  }

  function draw(ctx, cam, appArg) {
    const activeApp = appArg || app;
    const state = activeApp?.state;
    const simView = state?.simView;
    const compare = state?.compare || null;
    const compareX = compare && Number.isFinite(compare.x) ? compare.x : null;
    const simViewA = simView && typeof simView.city === "function" ? simView : null;
    const simViewB = compare?.simView && typeof compare.simView.city === "function" ? compare.simView : null;
    if (!simViewA && !simViewB) return;

    const cities = state.cities || activeApp.data?.cities;
    if (!Array.isArray(cities) || cities.length === 0) return;

    const grid = activeApp.w?.grid || null;
    const hexR = grid?.R ?? 25;
    const camScale = cam?.scale ?? 1;
    const camW = cam?.w ?? 1280;
    const camH = cam?.h ?? 720;
    const Rpx = hexR * camScale;
    const minPop = popFloor(Rpx);
    const maxPips = clamp(Math.round((camW * camH) / 14000), 12, 80);
    const minDistSq = (Rpx < 10 ? 15 : 12) ** 2;
    const zoomFactor = clamp(0.85 + Rpx / 60, 0.85, 1.35);
    const pipOffset = clamp(Rpx * 0.34, 5, 14);

    const sel = state.selectedCity || null;
    const placed = [];
    let saved = false;

    for (let k = sel ? -1 : 0; k < cities.length; k++) {
      const pinned = k < 0;
      const city = pinned ? sel : cities[k];
      if (!city) continue;
      if (!pinned) {
        if (city === sel) continue;
        if ((city.population ?? 0) < minPop || placed.length >= maxPips) break;
      }

      const wx = grid && typeof grid.cx === "function" && city.cell != null ? grid.cx(city.cell) : city.x;
      const wy = grid && typeof grid.cy === "function" && city.cell != null ? grid.cy(city.cell) : city.y;
      if (typeof wx !== "number" || typeof wy !== "number") continue;

      const [sx, sy] = typeof cam?.toScreen === "function" ? cam.toScreen(wx, wy) : [wx, wy];
      if (sx < -24 || sy < -24 || sx > camW + 24 || sy > camH + 24) continue;

      const isB = compareX != null && sx >= compareX;
      const activeView = isB ? simViewB : simViewA;
      const proj = activeView ? activeView.city(city) : null;
      const shortage = proj?.shortage;
      if (typeof shortage !== "number" || !Number.isFinite(shortage) || shortage < SHORTAGE_MIN_THRESHOLD) {
        continue;
      }

      // Offset slightly below-right of the city tile so pips stay clear of banner plates above.
      const px = sx + pipOffset;
      const py = sy + pipOffset * 0.6;

      if (!pinned) {
        let crowded = false;
        for (let p = 0; p < placed.length; p++) {
          const dx = px - placed[p][0];
          const dy = py - placed[p][1];
          if (dx * dx + dy * dy < minDistSq) {
            crowded = true;
            break;
          }
        }
        if (crowded) continue;
      }

      if (!saved) {
        ctx.save();
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        saved = true;
      }

      const intensity = clamp(
        (shortage - SHORTAGE_MIN_THRESHOLD) / (SHORTAGE_MAX_SCALE - SHORTAGE_MIN_THRESHOLD),
        0,
        1,
      );
      const r = (3.8 + 4.4 * intensity) * zoomFactor;
      drawDiamondPip(ctx, px, py, r, shortage);
      placed.push([px, py]);
    }

    if (saved) ctx.restore();
  }

  return app.registerOverlay({
    id: SHORTAGE_OVERLAY_ID,
    z: SHORTAGE_OVERLAY_Z,
    space: "screen",
    snapshot: true,
    draw,
  });
}
