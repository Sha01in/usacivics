// Fail-closed 1600x900 Share Card decorator for the Economic Simulator.
// Hooks into app.registerShareDecorator (main.js) and composeImage (share.js).
// Zero impact on Explore mode when app.state.simView == null.

import { PRESETS } from "../../sim/params.js";
import { BASELINE_YEAR, MODEL_VERSION } from "../../sim/types.js";
import { SIM_BRAND, getShareBrandOverrides } from "./brand.js";
import { formatSignedPct } from "./waterfall.js";

const SERIF = '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
const SANS = '-apple-system, "Segoe UI", system-ui, sans-serif';
const SHORTAGE_SPLIT_THRESHOLD = 0.005;

const COLORS = Object.freeze({
  gold: "#c9a45c",
  goldBright: "#ecd08e",
  ink: "#efe4c6",
  inkDim: "#b9ab88",
  pos: "#7dc2b0",
  neg: "#e89578",
  warn: "#f0b65a",
  danger: "#ef7464",
  tileBg: "rgba(10, 17, 25, 0.72)",
  tileBorder: "rgba(201, 164, 92, 0.34)",
  warnBg: "rgba(240, 182, 90, 0.16)",
  warnBorder: "rgba(240, 182, 90, 0.78)",
  dangerBg: "rgba(194, 70, 61, 0.26)",
  dangerBorder: "rgba(239, 116, 100, 0.85)",
  hairline: "rgba(201, 164, 92, 0.32)",
});

function relDelta(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b) < 1e-12) return 0;
  return a / b - 1;
}

function readShortage(st) {
  const v = st?.shortage ?? st?.shortageIndex ?? 0;
  return Number.isFinite(v) ? v : 0;
}

function readInflMkt(st) {
  const v = st?.inflationMkt ?? st?.inflation ?? 0;
  return Number.isFinite(v) ? v : 0;
}

function readInflOff(st) {
  const v = st?.inflationOff;
  return Number.isFinite(v) ? v : readInflMkt(st);
}

function readPaperMed(st) {
  const v = st?.paperMed ?? st?.todayMedPaper ?? st?.todayMed ?? 1;
  return Number.isFinite(v) ? v : 1;
}

function slugPreset(id) {
  const s = String(id || "custom").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-|-$/g, "");
  return s || "custom";
}

function shortMetroName(item) {
  const raw = String(item?.short || item?.name || item?.label || item?.id || "Metro");
  const primary = raw.split(/[,-]/)[0].trim() || raw;
  const st = Array.isArray(item?.states) && item.states.length
    ? item.states[0]
    : typeof item?.states === "string" && item.states
      ? item.states.split(/[-\s,]/)[0]
      : typeof item?.state === "string" && item.state
        ? item.state
        : "";
  return st ? `${primary}, ${st}` : primary;
}

function deltaColor(val, deadzone = 0.001) {
  if (!Number.isFinite(val) || Math.abs(val) < deadzone) return COLORS.goldBright;
  return val > 0 ? COLORS.pos : COLORS.neg;
}

function fitText(ctx, geom, text, maxW) {
  const s = String(text ?? "");
  if (typeof geom?.fit === "function") return geom.fit(ctx, s, maxW);
  if (!ctx?.measureText || ctx.measureText(s).width <= maxW) return s;
  let t = s;
  while (t.length > 3 && ctx.measureText(t + "\u2026").width > maxW) t = t.slice(0, -1);
  return t + "\u2026";
}

function compactShareCredit(brand) {
  // Compact attribution (~44 chars, <= 340 px at 14px sans) stays strictly inside the
  // right-hand caption column (x >= 1210) so it never touches the Shortages tile (x <= 1172).
  if (typeof brand?.credit === "string" && brand.credit.length > 0 && brand.credit.length <= 50) {
    return brand.credit;
  }
  const ver = brand?.modelVersion || MODEL_VERSION;
  return `Model sim (${ver}) \u00b7 Fork of usaciv (MIT)`;
}

function resolveSnapshot(simView, extra, app, origSelection) {
  const national = simView?.national ?? simView?.nation ?? extra?.turnState ?? extra?.national ?? null;
  const sqNational = simView?.sqNational ?? simView?.sqNation ?? extra?.sqTurnState ?? extra?.sqNational ?? national;
  const regional = simView?.regional ?? extra?.regional ?? null;
  const presetId = simView?.presetId ?? extra?.presetId ?? "status_quo";
  const presetLabel =
    simView?.presetLabel ||
    PRESETS[presetId]?.label ||
    (presetId === "custom" ? "Custom Policy" : PRESETS.status_quo.label);
  const turn = Number.isFinite(simView?.turn)
    ? simView.turn
    : Number.isFinite(national?.turn)
      ? national.turn
      : Number.isFinite(extra?.turn)
        ? extra.turn
        : 0;
  const year = Number.isFinite(simView?.year)
    ? simView.year
    : Number.isFinite(national?.year)
      ? national.year
      : Number.isFinite(extra?.year)
        ? extra.year
        : BASELINE_YEAR + turn;

  const selectedCity = app?.state?.selectedCity ?? null;
  const selectedState = app?.state?.selectedState ?? null;
  const cityProj = selectedCity && typeof simView?.city === "function" ? simView.city(selectedCity) : null;
  const stateProj = selectedState != null && typeof simView?.state === "function" ? simView.state(selectedState) : null;

  return {
    presetId,
    presetLabel,
    turn,
    year,
    national,
    sqNational,
    regional,
    selectedCity,
    selectedState,
    cityProj,
    stateProj,
    origSelection,
  };
}

/**
 * Paint the uncrowded simulation telemetry strip strictly inside the share-card
 * caption band (`y ∈ [geom.captionY, geom.captionY + geom.captionH]`).
 */
export function paintSimShareCaption(ctx, geom, snap, lens = null) {
  const W = geom?.width || 1600;
  const y0 = geom?.captionY ?? 782;
  const capH = geom?.captionH ?? 118;
  const bottomLimit = y0 + capH - 4;

  const nat = snap.national;
  const sq = snap.sqNational || nat;
  const gdpVsSq = relDelta(nat?.gdpHat ?? 1, sq?.gdpHat ?? 1);
  const prodVsSq = relDelta(nat?.gdpPerHourHat ?? 1, sq?.gdpPerHourHat ?? 1);
  const todayMedVsSq = relDelta(nat?.todayMed ?? 1, sq?.todayMed ?? 1);
  const paperMedVsSq = relDelta(readPaperMed(nat), sq?.todayMed ?? 1);
  const todayQ1VsSq = relDelta(nat?.todayQ1 ?? 1, sq?.todayQ1 ?? 1);
  const tmrwVsSq = relDelta(nat?.tomorrow ?? 1, sq?.tomorrow ?? 1);
  const inflMkt = readInflMkt(nat);
  const inflOff = readInflOff(nat);
  const sqInfl = readInflMkt(sq);
  const shortage = readShortage(nat);
  const showPaper = shortage > SHORTAGE_SPLIT_THRESHOLD;
  const hasPriceGap = Math.abs(inflMkt - inflOff) > 0.002;

  // Vertical bronze dividers separating Left Brand | Center Stats | Right Metros/Credits
  const centerX = 598;
  const centerW = 574;
  const rightX = 1188;
  const rx = W - 44;

  ctx.save();
  ctx.fillStyle = COLORS.hairline;
  ctx.fillRect(centerX - 10, y0 + 14, 1, capH - 26);
  ctx.fillRect(rightX - 8, y0 + 14, 1, capH - 26);

  // --- Center Header: Regime + Year vs Status Quo + Model Version (+ mini lens ramp) ---
  const hasRamp = Array.isArray(lens?.ramp) && lens.ramp.length >= 2;
  const headerMaxW = hasRamp ? centerW - 148 : centerW;
  const headerLabel = `${snap.presetLabel.toUpperCase()} \u00b7 YEAR ${snap.turn} (${snap.year}) VS. STATUS QUO ${snap.year} \u00b7 ${SIM_BRAND.modelVersion}`;

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = `700 11px ${SANS}`;
  ctx.fillStyle = COLORS.goldBright;
  ctx.fillText(fitText(ctx, geom, headerLabel, headerMaxW), centerX, y0 + 25);

  if (hasRamp) {
    const rw = 128;
    const rh = 7;
    const rampX = centerX + centerW - rw;
    const rampY = y0 + 17;
    const grad = ctx.createLinearGradient(rampX, 0, rampX + rw, 0);
    lens.ramp.forEach((c, i) => grad.addColorStop(i / (lens.ramp.length - 1), c));
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
    ctx.fillRect(rampX - 1, rampY - 1, rw + 2, rh + 2);
    ctx.fillStyle = grad;
    ctx.fillRect(rampX, rampY, rw, rh);
  }

  // --- 5 Counterfactual Stat Tiles inside Center Panel ---
  const shortDanger = shortage >= 0.10;
  const shortWarn = !shortDanger && shortage > SHORTAGE_SPLIT_THRESHOLD;
  const inflColor = inflMkt >= 0.08 ? COLORS.danger : inflMkt >= 0.045 ? COLORS.warn : COLORS.ink;
  const shortColor = shortDanger ? COLORS.danger : shortWarn ? COLORS.warn : COLORS.inkDim;
  const todayColor = showPaper && todayMedVsSq < -0.005 ? COLORS.danger : deltaColor(todayMedVsSq);

  const tiles = [
    {
      label: "GDP",
      value: formatSignedPct(gdpVsSq, 1),
      color: deltaColor(gdpVsSq),
      sub: `GDP/h ${formatSignedPct(prodVsSq, 1)}`,
      subPx: 10.5,
      tone: "normal",
    },
    {
      label: "TODAY",
      value: formatSignedPct(todayMedVsSq, 1),
      color: todayColor,
      sub: showPaper
        ? `P ${formatSignedPct(paperMedVsSq, 0)} \u00b7 Q1 ${formatSignedPct(todayQ1VsSq, 0)}`
        : `Med \u00b7 Q1 ${formatSignedPct(todayQ1VsSq, 1)}`,
      subPx: showPaper ? 10 : 10.5,
      tone: showPaper ? "warn" : "normal",
    },
    {
      label: "TOMORROW",
      value: formatSignedPct(tmrwVsSq, 1),
      color: deltaColor(tmrwVsSq),
      sub: nat?.tomorrowParts?.debtFactor != null && nat.tomorrowParts.debtFactor < 0.95
        ? `Debt ${nat.tomorrowParts.debtFactor.toFixed(2)}\u00d7`
        : "vs Status Quo",
      subPx: 10.5,
      tone: "normal",
    },
    {
      label: "INFLATION",
      value: `${(inflMkt * 100).toFixed(1)}%`,
      color: inflColor,
      sub: hasPriceGap ? `Off ${(inflOff * 100).toFixed(1)}%` : `SQ ${(sqInfl * 100).toFixed(1)}%`,
      subPx: 10.5,
      tone: inflMkt >= 0.08 ? "danger" : inflMkt >= 0.045 ? "warn" : "normal",
    },
    {
      label: "SHORTAGES",
      value: `${(shortage * 100).toFixed(1)}%`,
      color: shortColor,
      sub: shortDanger ? "Rationing" : shortWarn ? "Queues" : "Clear",
      subPx: 10.5,
      tone: shortDanger ? "danger" : shortWarn ? "warn" : "normal",
    },
  ];

  const gap = 6;
  const tileW = Math.floor((centerW - gap * (tiles.length - 1)) / tiles.length);
  const tileY = y0 + 34;
  const tileH = Math.min(70, bottomLimit - tileY);

  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const tx = centerX + i * (tileW + gap);
    ctx.fillStyle = t.tone === "danger" ? COLORS.dangerBg : t.tone === "warn" ? COLORS.warnBg : COLORS.tileBg;
    ctx.fillRect(tx, tileY, tileW, tileH);
    ctx.strokeStyle = t.tone === "danger" ? COLORS.dangerBorder : t.tone === "warn" ? COLORS.warnBorder : COLORS.tileBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(tx + 0.5, tileY + 0.5, tileW - 1, tileH - 1);

    ctx.textAlign = "left";
    ctx.font = `700 10px ${SANS}`;
    ctx.fillStyle = COLORS.gold;
    ctx.fillText(t.label, tx + 6, tileY + 15);

    ctx.font = `bold 20px ${SERIF}`;
    ctx.fillStyle = t.color;
    ctx.fillText(fitText(ctx, geom, t.value, tileW - 10), tx + 6, tileY + 41);

    ctx.font = `${t.subPx}px ${SANS}`;
    ctx.fillStyle = COLORS.inkDim;
    ctx.fillText(fitText(ctx, geom, t.sub, tileW - 10), tx + 6, tileY + 59);
  }

  // --- Right-Top Slot: Selected City/State Delta OR Top Winner / Worst Loser ---
  const rightMaxW = Math.max(120, rx - rightX);
  ctx.textAlign = "right";

  if (snap.selectedCity && snap.cityProj) {
    const cname = snap.selectedCity.name || snap.origSelection?.name || "Selected Metro";
    const d = Number.isFinite(snap.cityProj.gdpVsSq) ? snap.cityProj.gdpVsSq : snap.cityProj.growth;
    const sVal = Number(snap.cityProj.shortage ?? 0);
    ctx.font = `700 10.5px ${SANS}`;
    ctx.fillStyle = COLORS.gold;
    ctx.fillText("SELECTED CITY \u00b7 GDP VS SQ", rx, y0 + 24);

    ctx.font = `bold 18px ${SERIF}`;
    ctx.fillStyle = deltaColor(d);
    const line = `${cname}  ${formatSignedPct(d, 1)}`;
    ctx.fillText(fitText(ctx, geom, line, rightMaxW), rx, y0 + 45);

    if (sVal > SHORTAGE_SPLIT_THRESHOLD) {
      ctx.font = `11.5px ${SANS}`;
      ctx.fillStyle = COLORS.warn;
      ctx.fillText(`Regional shortages ${(sVal * 100).toFixed(0)}%`, rx, y0 + 60);
    }
  } else if (snap.selectedState != null && snap.stateProj) {
    const sname = snap.origSelection?.name || snap.stateProj.name || "Selected State";
    const d = Number.isFinite(snap.stateProj.gdpVsSq) ? snap.stateProj.gdpVsSq : 0;
    ctx.font = `700 10.5px ${SANS}`;
    ctx.fillStyle = COLORS.gold;
    ctx.fillText("SELECTED STATE \u00b7 GDP VS SQ", rx, y0 + 24);

    ctx.font = `bold 18px ${SERIF}`;
    ctx.fillStyle = deltaColor(d);
    ctx.fillText(fitText(ctx, geom, `${sname}  ${formatSignedPct(d, 1)}`, rightMaxW), rx, y0 + 45);
  } else {
    const winners = Array.isArray(snap.regional?.topWinners) ? snap.regional.topWinners : [];
    const losers = Array.isArray(snap.regional?.topLosers) ? snap.regional.topLosers : [];
    const topWin = winners[0] || null;
    const topLose = losers[0] || null;
    const hasDivergence =
      (topWin && Math.abs(topWin.gdpVsSq ?? 0) > 1e-4) ||
      (topLose && Math.abs(topLose.gdpVsSq ?? 0) > 1e-4);

    if (topWin && topLose && hasDivergence) {
      ctx.font = `700 10.5px ${SANS}`;
      ctx.fillStyle = COLORS.gold;
      ctx.fillText("METRO WINNERS & LOSERS VS SQ", rx, y0 + 23);

      ctx.font = `600 13.5px ${SANS}`;
      ctx.fillStyle = COLORS.pos;
      const winLine = `\u25b2 ${shortMetroName(topWin)}  ${formatSignedPct(topWin.gdpVsSq, 1)}`;
      ctx.fillText(fitText(ctx, geom, winLine, rightMaxW), rx, y0 + 42);

      ctx.fillStyle = COLORS.neg;
      const loseLine = `\u25bc ${shortMetroName(topLose)}  ${formatSignedPct(topLose.gdpVsSq, 1)}`;
      ctx.fillText(fitText(ctx, geom, loseLine, rightMaxW), rx, y0 + 59);
    } else {
      ctx.font = `700 10.5px ${SANS}`;
      ctx.fillStyle = COLORS.gold;
      ctx.fillText("SAME-YEAR COUNTERFACTUAL", rx, y0 + 24);

      ctx.font = `italic 14px ${SERIF}`;
      ctx.fillStyle = COLORS.inkDim;
      ctx.fillText(fitText(ctx, geom, `Baseline ${snap.year} \u00b7 Status Quo reference`, rightMaxW), rx, y0 + 45);
    }
  }

  ctx.restore();
}

/**
 * Pure share-info decorator step invoked by registerSimShareDecorator.
 * Returns `info` untouched when app.state.simView == null.
 */
export function decorateSimShareInfo(info, app, getState) {
  const simView = app?.state?.simView;
  if (!simView) return info;

  const extra = typeof getState === "function" ? getState() : null;
  const origSelection = info?.selection ?? null;
  const snap = resolveSnapshot(simView, extra, app, origSelection);
  const brand = getShareBrandOverrides({ regimeLabel: snap.presetLabel, year: snap.year });

  return {
    ...info,
    isSim: true,
    simClaimed: true,
    hideDefaultLens: true,
    selection: null,
    title: brand.title,
    subtitle: brand.subtitle,
    badge: brand.badge,
    site: brand.site,
    credit: compactShareCredit(brand),
    fileName: `usaciv-sim-${slugPreset(snap.presetId)}-${snap.year}.png`,
    decorate(ctx, geom) {
      paintSimShareCaption(ctx, geom, snap, info?.lens ?? null);
    },
  };
}

/**
 * Register the simulator share-card decorator on `app`.
 * @param {object} app - USACiv extension API (must expose `registerShareDecorator` and `state`)
 * @param {() => object} [getState] - optional accessor returning current session state
 * @returns {() => void} cleanup function unregistering the decorator
 */
export function registerSimShareDecorator(app, getState) {
  if (!app || typeof app.registerShareDecorator !== "function") {
    return () => {};
  }
  return app.registerShareDecorator((info) => decorateSimShareInfo(info, app, getState));
}
