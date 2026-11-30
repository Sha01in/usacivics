// Growth-accounting 4-mode Waterfall / 4-Pillar Shapley / Single-Year Step / Events drawer,
// Metro & State Movers panel (with live zero-sum state migration ledger footer), and inline SVG sparklines.
// Built against frozen contracts in web/js/sim/types.js (WATERFALL_KEYS, SHAPLEY_PILLARS).

import { WATERFALL_KEYS, SHAPLEY_PILLARS, BASELINE_YEAR, STATE_ABBRS } from "../../sim/types.js";
import { eventsUpTo } from "../../sim/events.js";
import { esc } from "../../format.js";

const STATE_ABBR_SET = new Set(STATE_ABBRS);

const MINUS = "\u2212";
const SHAPLEY_RESIDUAL_TOL = 1e-9;

export const DRAWER_MODES = Object.freeze(["channel", "pillar", "step", "events"]);

export const DRAWER_MODE_META = Object.freeze({
  channel: Object.freeze({ id: "channel", label: "By channel" }),
  pillar: Object.freeze({ id: "pillar", label: "By policy pillar" }),
  step: Object.freeze({ id: "step", label: "This year" }),
  events: Object.freeze({ id: "events", label: "Events" }),
});

export const SHAPLEY_METRICS = Object.freeze([
  Object.freeze({ id: "gdpVsSq", label: "GDP", fullLabel: "GDP vs SQ" }),
  Object.freeze({ id: "todayMedVsSq", label: "Today (Med)", fullLabel: "Today (Med) vs SQ" }),
  Object.freeze({ id: "tomorrowVsSq", label: "Tomorrow", fullLabel: "Tomorrow vs SQ" }),
]);

const METRIC_ALIASES = Object.freeze({
  gdpVsSq: "gdpVsSq",
  gdp: "gdpVsSq",
  todayMedVsSq: "todayMedVsSq",
  todayMed: "todayMedVsSq",
  today: "todayMedVsSq",
  tomorrowVsSq: "tomorrowVsSq",
  tomorrow: "tomorrowVsSq",
});

export const SHAPLEY_PILLAR_META = Object.freeze({
  taxes: Object.freeze({
    label: "Taxes",
    desc: "Labor income/payroll, corporate, consumption/VAT rates, and state tax overrides",
  }),
  spending: Object.freeze({
    label: "Spending",
    desc: "Household transfers and public infrastructure/R&D investment (% GDP)",
  }),
  civics: Object.freeze({
    label: "Civics",
    desc: "Ownership, price controls, monetary regime, labour, housing, and state civic overrides",
  }),
  trade: Object.freeze({
    label: "Trade & Tariffs",
    desc: "Average effective goods tariff rate, pass-through, and foreign retaliation",
  }),
});

export const WATERFALL_META = Object.freeze({
  tech: Object.freeze({
    label: "Tech & R&D",
    symbol: "\u0394ln A_tech",
    desc: "Frontier TFP growth, innovation incentives, AI adoption, and basic R&D spillovers",
  }),
  ownership: Object.freeze({
    label: "Ownership & SOE",
    symbol: "\u0394ln \u03a9_own",
    desc: "Private property rights vs. state-owned enterprise allocation drag",
  }),
  prices: Object.freeze({
    label: "Prices & Housing",
    symbol: "\u0394ln(\u03a9_price \u00b7 \u03a9_hous)",
    desc: "Repressed-inflation supply distortion, inflation dispersion, and housing spatial allocation",
  }),
  trade: Object.freeze({
    label: "Trade & Tariffs",
    symbol: "\u0394ln \u03a9_trade",
    desc: "Imported-intermediate costs, export retaliation, supply chains, and gradual onshoring",
  }),
  privateCap: Object.freeze({
    label: "Private Capital",
    symbol: "\u03b1 \u0394ln K_p",
    desc: "Private capital deepening, tax/expropriation/credit user cost, and debt crowding out",
  }),
  publicCap: Object.freeze({
    label: "Public Capital",
    symbol: "\u03b1_g \u0394ln K_g",
    desc: "Core infrastructure, power grid, and public capital intensity",
  }),
  labor: Object.freeze({
    label: "Labor & Hours",
    symbol: "(1\u2212\u03b1) \u0394ln(hL)",
    desc: "Labor force participation, work hours, labour institutions, and shortage queuing time",
  }),
  demand: Object.freeze({
    label: "Short-Run Demand",
    symbol: "\u0394gap",
    desc: "Cyclical fiscal/monetary impulse relative to productive capacity",
  }),
});

function injectDrawerCss() {
  if (typeof document === "undefined" || !document.head) return;
  if (document.getElementById?.("econsim-drawer-css")) return;
  const l = document.createElement("link");
  l.id = "econsim-drawer-css";
  l.rel = "stylesheet";
  l.href = new URL("../../../css/econsim-drawer.css", import.meta.url).href;
  document.head.appendChild(l);
}

export function formatSignedPct(val, digits = 1) {
  if (val == null || !Number.isFinite(val)) return "\u2013";
  const pct = val * 100;
  const zeroThresh = 0.5 * Math.pow(10, -digits);
  if (Math.abs(pct) < zeroThresh) return (0).toFixed(digits) + "%";
  const sign = pct > 0 ? "+" : MINUS;
  return `${sign}${Math.abs(pct).toFixed(digits)}%`;
}

export function formatSignedLogPts(val, digits = 2) {
  if (val == null || !Number.isFinite(val)) return "\u2013";
  const pts = val * 100;
  const zeroThresh = 0.5 * Math.pow(10, -digits);
  if (Math.abs(pts) < zeroThresh) return (0).toFixed(digits) + " log pts";
  const sign = pts > 0 ? "+" : MINUS;
  return `${sign}${Math.abs(pts).toFixed(digits)} log pts`;
}

function toFiniteList(series) {
  if (!series || typeof series.length !== "number") return [];
  const out = [];
  for (let i = 0; i < series.length; i++) {
    const v = Number(series[i]);
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

/**
 * Render a compact inline SVG sparkline with an active policy curve and a dotted
 * Status Quo ghost curve. Pure string generator (safe in Node & browser).
 */
export function renderSparklineSvg(activeSeries, sqSeries = [], opts = {}) {
  const width = Number.isFinite(opts.width) && opts.width > 0 ? opts.width : 88;
  const height = Number.isFinite(opts.height) && opts.height > 0 ? opts.height : 24;
  const color = opts.color || "#7dc2b0";
  const sqColor = opts.sqColor || "rgba(239,228,198,0.48)";
  const minRange = Number.isFinite(opts.minRange) && opts.minRange > 0 ? opts.minRange : 0.01;
  const zeroLine = Boolean(opts.zeroLine);
  const aria = opts.ariaLabel
    ? ` role="img" aria-label="${esc(opts.ariaLabel)}"`
    : ` aria-hidden="true"`;

  const active = toFiniteList(activeSeries);
  const sq = toFiniteList(sqSeries);
  const padX = 3;
  const padY = 3;
  const innerW = Math.max(1, width - padX * 2);
  const innerH = Math.max(1, height - padY * 2);

  if (!active.length && !sq.length) {
    const midY = (height / 2).toFixed(1);
    return `<svg class="es-spark" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"${aria}>` +
      `<line class="es-spark-sq" x1="${padX}" y1="${midY}" x2="${width - padX}" y2="${midY}" stroke="${esc(sqColor)}" stroke-width="1.2" stroke-dasharray="2.5 2"/>` +
      `</svg>`;
  }

  let lo = Infinity;
  let hi = -Infinity;
  for (const v of active) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (const v of sq) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (zeroLine) { if (0 < lo) lo = 0; if (0 > hi) hi = 0; }

  const span = hi - lo;
  if (span < minRange) {
    const mid = (hi + lo) / 2;
    lo = mid - minRange / 2;
    hi = mid + minRange / 2;
  } else {
    const pad = span * 0.1;
    lo -= pad;
    hi += pad;
  }

  const n = Math.max(active.length, sq.length, 1);
  const xAt = (i, len) => {
    if (n <= 1) return padX + innerW;
    const denom = Math.max(1, (len > 1 ? len : n) - 1);
    return padX + (i / denom) * innerW;
  };
  const yAt = (v) => padY + (1 - (v - lo) / (hi - lo)) * innerH;
  const f = (num) => num.toFixed(1);

  const parts = [];

  if (zeroLine && lo < 0 && hi > 0) {
    const zy = f(yAt(0));
    parts.push(
      `<line class="es-spark-zero" x1="${padX}" y1="${zy}" x2="${width - padX}" y2="${zy}" stroke="rgba(201,164,92,0.32)" stroke-width="1"/>`,
    );
  }

  if (sq.length === 1) {
    const sy = f(yAt(sq[0]));
    parts.push(
      `<polyline class="es-spark-sq" fill="none" stroke="${esc(sqColor)}" stroke-width="1.25" stroke-dasharray="2.5 2" points="${padX},${sy} ${width - padX},${sy}"/>`,
    );
  } else if (sq.length > 1) {
    const pts = sq.map((v, i) => `${f(xAt(i, n))},${f(yAt(v))}`).join(" ");
    parts.push(
      `<polyline class="es-spark-sq" fill="none" stroke="${esc(sqColor)}" stroke-width="1.25" stroke-dasharray="2.5 2" points="${pts}"/>`,
    );
  }

  if (active.length === 1) {
    const ay = f(yAt(active[0]));
    const ax = f(width - padX);
    parts.push(
      `<polyline class="es-spark-active" fill="none" stroke="${esc(color)}" stroke-width="1.75" stroke-linecap="round" points="${padX},${ay} ${ax},${ay}"/>`,
    );
    parts.push(`<circle class="es-spark-dot" cx="${ax}" cy="${ay}" r="2.2" fill="${esc(color)}"/>`);
  } else if (active.length > 1) {
    const coords = active.map((v, i) => [xAt(i, n), yAt(v)]);
    const pts = coords.map(([x, y]) => `${f(x)},${f(y)}`).join(" ");
    const baseY = f(height - padY);
    const areaPts = `${f(coords[0][0])},${baseY} ${pts} ${f(coords[coords.length - 1][0])},${baseY}`;
    parts.push(`<polygon class="es-spark-area" fill="${esc(color)}" fill-opacity="0.13" points="${areaPts}"/>`);
    parts.push(
      `<polyline class="es-spark-active" fill="none" stroke="${esc(color)}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/>`,
    );
    const [lx, ly] = coords[coords.length - 1];
    parts.push(`<circle class="es-spark-dot" cx="${f(lx)}" cy="${f(ly)}" r="2.2" fill="${esc(color)}"/>`);
  }

  return `<svg class="es-spark" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"${aria}>${parts.join("")}</svg>`;
}

function stateTag(item) {
  if (!item) return "";
  if (Array.isArray(item.states) && item.states.length) return item.states.join("-");
  if (typeof item.states === "string" && item.states) return item.states;
  if (typeof item.state === "string" && item.state) return item.state;
  return "";
}

function metroName(item) {
  return item?.short || item?.name || item?.label || item?.id || "Metro";
}

function metroDelta(item) {
  const v = item?.gdpVsSq ?? item?.delta ?? 0;
  return Number.isFinite(v) ? v : 0;
}

function normalizeMode(mode) {
  return DRAWER_MODES.includes(mode) ? mode : "channel";
}

function normalizeMoversTab(tab) {
  return tab === "states" ? "states" : "metros";
}

function normalizeMetric(metric) {
  return Object.hasOwn(METRIC_ALIASES, metric) ? METRIC_ALIASES[metric] : "gdpVsSq";
}

function metricMeta(metric) {
  return SHAPLEY_METRICS.find((m) => m.id === metric) || SHAPLEY_METRICS[0];
}

function computeHeadlineVsSq(turnState, sqTurnState, metric) {
  if (metric === "todayMedVsSq") {
    if (turnState?.todayMed > 0 && sqTurnState?.todayMed > 0) {
      return turnState.todayMed / sqTurnState.todayMed - 1;
    }
    return null;
  }
  if (metric === "tomorrowVsSq") {
    if (turnState?.tomorrow > 0 && sqTurnState?.tomorrow > 0) {
      return turnState.tomorrow / sqTurnState.tomorrow - 1;
    }
    return null;
  }
  if (turnState?.gdpHat > 0 && sqTurnState?.gdpHat > 0) {
    return turnState.gdpHat / sqTurnState.gdpHat - 1;
  }
  return null;
}

function isPureStatusQuo(state) {
  if (!state) return false;
  if ((state.stateOverrideCount ?? 0) > 0) return false;
  if (state.stateOverrides && typeof state.stateOverrides === "object" && Object.keys(state.stateOverrides).length > 0) {
    return false;
  }
  if (state.isStatusQuo === true) return true;
  if (state.isStatusQuo === false) return false;
  return state.presetId === "status_quo";
}

function hasActiveShock(payload) {
  const s = payload?.shock;
  if (!s) return false;
  if (typeof s === "string") return s !== "none" && s.length > 0;
  return Boolean(s.id && s.id !== "none");
}

function resolveEventsList(rawEvents, turnIdx) {
  if (!rawEvents) return [];
  const tMax = Number.isFinite(turnIdx) ? Math.trunc(turnIdx) : 0;
  if (typeof rawEvents === "object" && !Array.isArray(rawEvents) && Array.isArray(rawEvents.all)) {
    return eventsUpTo(rawEvents, tMax);
  }
  if (Array.isArray(rawEvents)) {
    const out = [];
    for (let i = 0; i < rawEvents.length; i++) {
      const e = rawEvents[i];
      if (!e || typeof e !== "object") continue;
      const onset = Number.isFinite(e.onsetTurn) ? e.onsetTurn : 0;
      if (onset > tMax) continue;
      const isResolved = e.resolvedTurn != null && Number.isFinite(e.resolvedTurn) && e.resolvedTurn <= tMax;
      out.push({
        ...e,
        status: isResolved ? "resolved" : (e.status === "resolved" && e.resolvedTurn == null ? "resolved" : "active"),
        resolvedTurn: isResolved ? e.resolvedTurn : null,
      });
    }
    return out;
  }
  return [];
}

function resolveSummaryOverrideSet(summary) {
  const out = new Set();
  if (!summary || typeof summary !== "object") return out;
  const list = Array.isArray(summary.overriddenAbbrs)
    ? summary.overriddenAbbrs
    : (summary.overrides && typeof summary.overrides === "object"
      ? Object.keys(summary.overrides)
      : Object.keys(summary).filter((k) => STATE_ABBR_SET.has(k)));
  for (let i = 0; i < list.length; i++) {
    if (STATE_ABBR_SET.has(list[i])) out.add(list[i]);
  }
  return out;
}

function buildStateMovers(regional, stateOverrides = null) {
  if (!regional || !Array.isArray(regional.states) || regional.states.length === 0) {
    return { winners: [], losers: [], ledgerSum: 0, hasLedger: false, unitCount: 0 };
  }
  const cumArr = regional.stateCumMigRate || null;
  const spreadArr = regional.stateMuniSpread || null;
  const summaryOvSet = resolveSummaryOverrideSet(regional.statePolicySummary);
  const items = [];
  let ledgerSum = 0;
  let maxAbsCum = 0;

  for (let i = 0; i < regional.states.length; i++) {
    const st = regional.states[i];
    if (!st) continue;
    const netMig = Number.isFinite(st.net_migration) ? st.net_migration : 0;
    ledgerSum += netMig;
    const cumMig = cumArr && Number.isFinite(cumArr[i])
      ? cumArr[i]
      : (Number.isFinite(st.cum_migration_rate)
        ? st.cum_migration_rate
        : (Number.isFinite(st.net_migration_rate) ? st.net_migration_rate : 0));
    if (Math.abs(cumMig) > maxAbsCum) maxAbsCum = Math.abs(cumMig);
    const gdpVsSq = Number.isFinite(st.gdpVsSq) ? st.gdpVsSq : 0;
    const muniSpread = spreadArr && Number.isFinite(spreadArr[i])
      ? spreadArr[i]
      : (Number.isFinite(st.muniSpread) ? st.muniSpread : 0);
    const muniBps = muniSpread > 1e-6 ? Math.round(muniSpread * 10000) : 0;
    const hasOverride = Boolean(
      st.hasOverride === true
      || (stateOverrides && st.abbr && Object.hasOwn(stateOverrides, st.abbr))
      || (st.abbr && summaryOvSet.has(st.abbr)),
    );
    items.push({
      idx: st.idx ?? i,
      abbr: st.abbr || "",
      name: st.name || st.abbr || `State ${i + 1}`,
      cumMig,
      gdpVsSq,
      netMig,
      muniBps,
      hasOverride,
      state: st,
    });
  }

  if (regional.akHi && Number.isFinite(regional.akHi.net_migration)) {
    ledgerSum += regional.akHi.net_migration;
  }

  const useCum = maxAbsCum > 1e-6;
  const cmpDesc = (a, b) => {
    const primary = useCum ? (b.cumMig - a.cumMig) : (b.gdpVsSq - a.gdpVsSq);
    if (Math.abs(primary) > 1e-12) return primary;
    const secondary = useCum ? (b.gdpVsSq - a.gdpVsSq) : (b.cumMig - a.cumMig);
    if (Math.abs(secondary) > 1e-12) return secondary;
    return a.abbr < b.abbr ? -1 : a.abbr > b.abbr ? 1 : 0;
  };
  const cmpAsc = (a, b) => -cmpDesc(a, b);

  const winners = items.slice().sort(cmpDesc).slice(0, 5);
  const losers = items.slice().sort(cmpAsc).slice(0, 5);

  return {
    winners,
    losers,
    ledgerSum,
    hasLedger: true,
    unitCount: items.length,
  };
}

function unwrapShapleyTurn(raw, turnIdx) {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    const idx = Number.isFinite(turnIdx) ? turnIdx : raw.length - 1;
    return raw[idx] ?? raw[raw.length - 1] ?? null;
  }
  if (Array.isArray(raw.turns)) {
    const idx = Number.isFinite(turnIdx) ? turnIdx : raw.turns.length - 1;
    return raw.turns[idx] ?? raw.turns[raw.turns.length - 1] ?? null;
  }
  return raw;
}

function extractPillarAttribution(rawInput, metric, turnState, sqTurnState) {
  const rec = unwrapShapleyTurn(rawInput, turnState?.turn);
  if (!rec || typeof rec !== "object") return { ok: false, isStatusQuo: false };
  if (rec.isStatusQuo === true) {
    return {
      ok: true,
      isStatusQuo: true,
      rows: SHAPLEY_PILLARS.map((key) => ({ key, value: 0, meta: SHAPLEY_PILLAR_META[key] })),
      sum: 0,
      total: 0,
    };
  }

  const pillarSource = rec.pillars && typeof rec.pillars === "object" ? rec.pillars : rec;
  const rows = [];
  let sum = 0;
  for (const key of SHAPLEY_PILLARS) {
    const entry = pillarSource[key];
    const val = typeof entry === "number"
      ? entry
      : (entry && typeof entry === "object" ? entry[metric] : NaN);
    if (typeof val !== "number" || !Number.isFinite(val)) {
      return { ok: false, isStatusQuo: false };
    }
    sum += val;
    rows.push({ key, value: val, meta: SHAPLEY_PILLAR_META[key] });
  }

  const rawTotal = rec.totals && typeof rec.totals === "object" && Number.isFinite(rec.totals[metric])
    ? rec.totals[metric]
    : (Number.isFinite(rec.total) ? rec.total : null);
  const headlineTotal = computeHeadlineVsSq(turnState, sqTurnState, metric);
  const expectedTotal = headlineTotal != null ? headlineTotal : rawTotal;

  if (expectedTotal == null || !Number.isFinite(expectedTotal)) {
    return { ok: false, isStatusQuo: false };
  }
  if (rawTotal != null && Math.abs(sum - rawTotal) > SHAPLEY_RESIDUAL_TOL) {
    return { ok: false, isStatusQuo: false };
  }
  if (Math.abs(sum - expectedTotal) > SHAPLEY_RESIDUAL_TOL) {
    return { ok: false, isStatusQuo: false };
  }
  if (Number.isFinite(rec.maxResidual) && rec.maxResidual > SHAPLEY_RESIDUAL_TOL) {
    return { ok: false, isStatusQuo: false };
  }

  return {
    ok: true,
    isStatusQuo: false,
    rows,
    sum,
    total: expectedTotal,
  };
}

/**
 * Collapsible 4-Mode Channel Waterfall / 4-Pillar Shapley / Single-Year Step / Events
 * + Metro / State Movers drawer.
 *
 * @param {{
 *   onSelectCity?: (cityOrItem: object) => void,
 *   onSelectState?: (stateOrItem: object) => void,
 *   onRequestShapley?: (metric: "gdpVsSq"|"todayMedVsSq"|"tomorrowVsSq", ctx: { turn: number|null, year: number|string }) => any,
 *   onOpenBook?: () => void,
 *   initialMode?: "channel"|"pillar"|"step"|"events",
 *   initialMoversTab?: "metros"|"states",
 * }} [opts]
 */
export function createWaterfallDrawer({
  onSelectCity,
  onSelectState,
  onRequestShapley,
  onOpenBook,
  initialMode = "channel",
  initialMoversTab = "metros",
} = {}) {
  injectDrawerCss();

  const el = document.createElement("section");
  el.id = "econsim-drawer";
  el.className = "es-drawer";
  el.hidden = true;
  el.setAttribute("aria-label", "Growth-accounting channel waterfall, policy pillar attribution, threshold events, and metro or state movers");

  let mode = normalizeMode(initialMode);
  let moversTab = normalizeMoversTab(initialMoversTab);
  let metric = "gdpVsSq";
  let lastPayload = {};
  let currentWinners = [];
  let currentLosers = [];
  let currentStateWinners = [];
  let currentStateLosers = [];

  function renderMetroList(items, group) {
    if (!items.length) {
      return `<p class="es-drawer-empty">Advance past Turn 0 with an active policy change to compare metros.</p>`;
    }
    return `<div class="es-metro-list">${items
      .map((item, i) => {
        const d = metroDelta(item);
        const cls = d > 0.0005 ? "pos" : d < -0.0005 ? "neg" : "";
        const st = stateTag(item);
        const sVal = Number(item?.shortage ?? 0);
        const shortPill = sVal > 0.005
          ? `<span class="es-metro-short" title="Regional shortage intensity">S ${(sVal * 100).toFixed(0)}%</span>`
          : "";
        return `<button type="button" class="es-metro-row" data-group="${group}" data-idx="${i}" title="${esc(metroName(item))}${st ? ` (${esc(st)})` : ""}: ${esc(formatSignedPct(d, 1))} GDP vs Status Quo">` +
          `<span class="es-metro-rk">${i + 1}</span>` +
          `<span class="es-metro-nm">${esc(metroName(item))}${st ? `<span class="st">${esc(st)}</span>` : ""}</span>` +
          `<span class="es-metro-delta ${cls}">${esc(formatSignedPct(d, 1))}${shortPill}</span>` +
          `</button>`;
      })
      .join("")}</div>`;
  }

  function renderStateList(items, group) {
    if (!items.length) {
      return `<p class="es-drawer-empty">Advance past Turn 0 to rank state domestic migration and GDP movers.</p>`;
    }
    return `<div class="es-metro-list es-state-list">${items
      .map((item, i) => {
        const migCls = item.cumMig > 0.0005 ? "pos" : item.cumMig < -0.0005 ? "neg" : "";
        const gdpCls = item.gdpVsSq > 0.0005 ? "pos" : item.gdpVsSq < -0.0005 ? "neg" : "";
        const ovDot = item.hasOverride
          ? `<span class="es-state-ov-dot" title="State policy override active" aria-label="Overridden state"></span>`
          : "";
        const muniPill = item.muniBps > 0
          ? `<span class="es-muni-pill" title="Municipal financing spread">+${item.muniBps} bps</span>`
          : "";
        const title = `${item.name} (${item.abbr}): ${formatSignedPct(item.cumMig, 1)} cum. migration, ${formatSignedPct(item.gdpVsSq, 1)} GDP vs SQ${item.muniBps > 0 ? `, +${item.muniBps} bps muni spread` : ""}`;
        return `<button type="button" class="es-metro-row es-state-row" data-state-group="${group}" data-state-idx="${i}" data-state-abbr="${esc(item.abbr)}" title="${esc(title)}">` +
          `<span class="es-metro-rk">${i + 1}</span>` +
          `<span class="es-metro-nm">${ovDot}${esc(item.name)}<span class="st">${esc(item.abbr)}</span></span>` +
          `<span class="es-state-metrics">` +
            `<span class="es-metro-delta ${migCls}" title="Cumulative net domestic migration since 2025">${esc(formatSignedPct(item.cumMig, 1))}</span>` +
            `<span class="es-state-gdp ${gdpCls}" title="State GDP vs Status Quo">GDP ${esc(formatSignedPct(item.gdpVsSq, 1))}</span>` +
            muniPill +
          `</span>` +
          `</button>`;
      })
      .join("")}</div>`;
  }

  function renderModeControlsHtml(activeEventCount = 0) {
    const modeBtns = DRAWER_MODES.map((m) => {
      const meta = DRAWER_MODE_META[m];
      const on = mode === m;
      const badge = m === "events" && activeEventCount > 0
        ? ` <span class="es-evt-tab-cnt" data-wf-events-count>${activeEventCount}</span>`
        : "";
      return `<button type="button" class="es-drawer-seg-btn${on ? " active" : ""}" data-wf-mode="${esc(m)}" aria-pressed="${on}">${esc(meta.label)}${badge}</button>`;
    }).join("");

    const metricEnabled = mode === "pillar";
    const metricBtns = SHAPLEY_METRICS.map((item) => {
      const on = metric === item.id;
      const disAttr = metricEnabled ? "" : ` disabled aria-disabled="true"`;
      return `<button type="button" class="es-drawer-metric-btn${on && metricEnabled ? " active" : ""}" data-wf-metric="${esc(item.id)}" aria-pressed="${Boolean(on && metricEnabled)}"${disAttr} title="${metricEnabled ? esc(`Attribute ${item.fullLabel}`) : "Metric selector applies to By policy pillar mode"}">${esc(item.label)}</button>`;
    }).join("");

    return `<div class="es-drawer-controls">` +
      `<div class="es-drawer-seg" role="group" aria-label="Attribution and events mode">${modeBtns}</div>` +
      `<div class="es-drawer-metrics${metricEnabled ? "" : " is-disabled"}" role="group" aria-label="Pillar attribution metric">${metricBtns}</div>` +
    `</div>`;
  }

  function formatGdpHeadlineHtml(exactPct, sameShock) {
    const lbl = sameShock ? "GDP vs SQ (same shock)" : "GDP vs SQ";
    return `<span class="muted es-wf-headline" data-wf-headline-gdp>(${esc(lbl)} ${esc(formatSignedPct(exactPct, 1))})</span>`;
  }

  function renderChannelBarsHtml(wf, { isStep = false, turnState, sqTurnState, sameShock = false } = {}) {
    const vals = WATERFALL_KEYS.map((k) => {
      const v = wf && Number.isFinite(wf[k]) ? wf[k] : 0;
      return { key: k, value: v, meta: WATERFALL_META[k] };
    });

    const sumLog = vals.reduce((acc, row) => acc + row.value, 0);
    const maxAbs = Math.max(0.02, ...vals.map((r) => Math.abs(r.value)));
    const exactPct = isStep
      ? Math.exp(sumLog) - 1
      : (computeHeadlineVsSq(turnState, sqTurnState, "gdpVsSq") ?? (Math.exp(sumLog) - 1));

    const rowsHtml = vals
      .map(({ key, value, meta }) => {
        const w = Math.min(49, (Math.abs(value) / maxAbs) * 48);
        const dir = value > 1e-6 ? "pos" : value < -1e-6 ? "neg" : "";
        const barHtml = dir
          ? `<span class="es-wf-bar ${dir}" style="width:${w.toFixed(2)}%"></span>`
          : "";
        return `<div class="es-wf-row" data-channel="${esc(key)}" title="${esc(`${meta.label} (${meta.symbol}): ${meta.desc}`)}">` +
          `<span class="es-wf-lbl">${esc(meta.label)}</span>` +
          `<span class="es-wf-track"><span class="es-wf-axis"></span>${barHtml}</span>` +
          `<span class="es-wf-val ${dir}">${esc(formatSignedLogPts(value, 2))}</span>` +
          `</div>`;
      })
      .join("");

    const sumCls = sumLog > 1e-4 ? "pos" : sumLog < -1e-4 ? "neg" : "";
    const stepNote = isStep && (turnState?.turn ?? 0) === 0 && Math.abs(sumLog) < 1e-6
      ? `<p class="es-drawer-note" data-wf-step-note>Turn 0 baseline \u2014 step to Turn 1+ to inspect single-year growth contributions.</p>`
      : "";

    const sumLabel = isStep
      ? "Sum of 8 channels (This year \u0394ln Y)"
      : sameShock
        ? "Sum of 8 channels (\u0394ln Y vs SQ, same shock)"
        : "Sum of 8 channels (\u0394ln Y vs SQ)";
    const headlineHtml = isStep
      ? `<span class="muted" data-wf-headline-yoy>(YoY GDP ${esc(formatSignedPct(exactPct, 1))})</span>`
      : formatGdpHeadlineHtml(exactPct, sameShock);

    return `<div class="es-wf-list" data-wf-list="${isStep ? "step" : "channel"}">${rowsHtml}</div>` +
      stepNote +
      `<div class="es-wf-total">` +
        `<span class="es-wf-sumlbl">${esc(sumLabel)}</span>` +
        `<span><b class="es-wf-val ${sumCls}" data-wf-sum>${esc(formatSignedLogPts(sumLog, 2))}</b> ${headlineHtml}</span>` +
      `</div>`;
  }

  function renderPillarSectionHtml(payload, sameShock = false) {
    const { turnState = null, sqTurnState = null, year = null } = payload;
    const yrTag = year ?? turnState?.year ?? "";
    const mMeta = metricMeta(metric);
    const sharedGdpVsSq = computeHeadlineVsSq(turnState, sqTurnState, "gdpVsSq");

    // Pure Status Quo short-circuit (requires zero state overrides too).
    if (isPureStatusQuo(payload)) {
      const zeroRowsHtml = SHAPLEY_PILLARS.map((key) => {
        const meta = SHAPLEY_PILLAR_META[key];
        return `<div class="es-wf-row es-wf-row-pillar" data-pillar="${esc(key)}" title="${esc(`${meta.label}: ${meta.desc}`)}">` +
          `<span class="es-wf-lbl">${esc(meta.label)}</span>` +
          `<span class="es-wf-track"><span class="es-wf-axis"></span></span>` +
          `<span class="es-wf-val">0.0%</span>` +
          `</div>`;
      }).join("");
      const headline = metric === "gdpVsSq"
        ? formatGdpHeadlineHtml(sharedGdpVsSq ?? 0, sameShock)
        : `<span class="muted">(${esc(mMeta.fullLabel)}${sameShock ? " (same shock)" : ""} 0.0%)</span>`;
      return `<div class="es-wf-list" data-wf-list="pillar">${zeroRowsHtml}</div>` +
        `<p class="es-drawer-note es-drawer-sq-note" data-wf-sq-note>Active regime equals Status Quo; nothing to attribute</p>` +
        `<div class="es-wf-total">` +
          `<span class="es-wf-sumlbl">Sum of 4 pillars (${esc(mMeta.fullLabel)})</span>` +
          `<span><b class="es-wf-val" data-wf-sum>0.0%</b> ${headline}</span>` +
        `</div>`;
    }

    let rawShapley = payload.shapley ?? null;
    if (rawShapley == null) {
      const requester = typeof payload.onRequestShapley === "function"
        ? payload.onRequestShapley
        : onRequestShapley;
      if (typeof requester === "function") {
        try {
          rawShapley = requester(metric, { turn: turnState?.turn ?? null, year: yrTag });
        } catch {
          rawShapley = null;
        }
      }
    }

    const parsed = extractPillarAttribution(rawShapley, metric, turnState, sqTurnState);
    if (!parsed.ok) {
      const fallbackHeadline = sharedGdpVsSq != null
        ? `<div class="es-wf-total"><span class="es-wf-sumlbl">${esc(mMeta.fullLabel)}</span>${formatGdpHeadlineHtml(sharedGdpVsSq, sameShock)}</div>`
        : "";
      return `<p class="es-drawer-unavailable" data-wf-unavailable>Attribution unavailable</p>${fallbackHeadline}`;
    }

    if (parsed.isStatusQuo) {
      const zeroRowsHtml = parsed.rows.map(({ key, meta }) =>
        `<div class="es-wf-row es-wf-row-pillar" data-pillar="${esc(key)}" title="${esc(`${meta.label}: ${meta.desc}`)}">` +
          `<span class="es-wf-lbl">${esc(meta.label)}</span>` +
          `<span class="es-wf-track"><span class="es-wf-axis"></span></span>` +
          `<span class="es-wf-val">0.0%</span>` +
        `</div>`,
      ).join("");
      const headline = metric === "gdpVsSq"
        ? formatGdpHeadlineHtml(sharedGdpVsSq ?? 0, sameShock)
        : `<span class="muted">(${esc(mMeta.fullLabel)}${sameShock ? " (same shock)" : ""} 0.0%)</span>`;
      return `<div class="es-wf-list" data-wf-list="pillar">${zeroRowsHtml}</div>` +
        `<p class="es-drawer-note es-drawer-sq-note" data-wf-sq-note>Active regime equals Status Quo; nothing to attribute</p>` +
        `<div class="es-wf-total">` +
          `<span class="es-wf-sumlbl">Sum of 4 pillars (${esc(mMeta.fullLabel)})</span>` +
          `<span><b class="es-wf-val" data-wf-sum>0.0%</b> ${headline}</span>` +
        `</div>`;
    }

    const maxAbs = Math.max(0.02, ...parsed.rows.map((r) => Math.abs(r.value)));
    const rowsHtml = parsed.rows
      .map(({ key, value, meta }) => {
        const w = Math.min(49, (Math.abs(value) / maxAbs) * 48);
        const dir = value > 1e-6 ? "pos" : value < -1e-6 ? "neg" : "";
        const barHtml = dir
          ? `<span class="es-wf-bar ${dir}" style="width:${w.toFixed(2)}%"></span>`
          : "";
        return `<div class="es-wf-row es-wf-row-pillar" data-pillar="${esc(key)}" title="${esc(`${meta.label}: ${meta.desc} (${formatSignedPct(value, 2)})`)}">` +
          `<span class="es-wf-lbl">${esc(meta.label)}</span>` +
          `<span class="es-wf-track"><span class="es-wf-axis"></span>${barHtml}</span>` +
          `<span class="es-wf-val ${dir}">${esc(formatSignedPct(value, 1))}</span>` +
          `</div>`;
      })
      .join("");

    const sumCls = parsed.sum > 1e-4 ? "pos" : parsed.sum < -1e-4 ? "neg" : "";
    const headline = metric === "gdpVsSq"
      ? formatGdpHeadlineHtml(sharedGdpVsSq ?? parsed.total, sameShock)
      : `<span class="muted" data-wf-headline-metric>(${esc(mMeta.fullLabel)}${sameShock ? " (same shock)" : ""} ${esc(formatSignedPct(parsed.total, 1))})</span>`;

    return `<div class="es-wf-list" data-wf-list="pillar">${rowsHtml}</div>` +
      `<div class="es-wf-total">` +
        `<span class="es-wf-sumlbl">Sum of 4 pillars (${esc(mMeta.fullLabel)})</span>` +
        `<span><b class="es-wf-val ${sumCls}" data-wf-sum>${esc(formatSignedPct(parsed.sum, 1))}</b> ${headline}</span>` +
      `</div>`;
  }

  function renderEventsSectionHtml(payload, eventsList) {
    const yrTag = payload.year ?? payload.turnState?.year ?? BASELINE_YEAR;
    const year0 = (payload.turnState && Number.isFinite(payload.turnState.year) && Number.isFinite(payload.turnState.turn))
      ? payload.turnState.year - payload.turnState.turn
      : BASELINE_YEAR;

    const listHtml = eventsList.length === 0
      ? `<p class="es-drawer-note" data-wf-events-empty>No threshold stress events triggered through ${esc(String(yrTag))}.</p>`
      : `<div class="es-events-list" data-wf-events-list>${eventsList
          .map((evt) => {
            const isActive = evt.status !== "resolved";
            const statusCls = isActive ? "active" : "resolved";
            const statusText = isActive
              ? "ACTIVE"
              : (evt.resolvedTurn != null ? `RESOLVED (${year0 + evt.resolvedTurn})` : "RESOLVED");
            const yr = Number.isFinite(evt.onsetYear) ? evt.onsetYear : year0 + (evt.onsetTurn ?? 0);
            const title = evt.stateAbbr ? `${evt.label || evt.id} (${evt.stateAbbr})` : (evt.label || evt.id);
            return `<article class="es-event-card ${statusCls}" data-event-row="${esc(evt.id || "")}" data-event-status="${statusCls}">` +
              `<div class="es-event-head">` +
                `<span class="es-event-yr">${esc(String(yr))}</span>` +
                `<span class="es-event-title">${esc(title)}</span>` +
                `<span class="es-evt-pill ${statusCls}">${esc(statusText)}</span>` +
              `</div>` +
              `<div class="es-event-desc">${esc(evt.summary || evt.metricLabel || "")}</div>` +
            `</article>`;
          })
          .join("")}</div>`;

    return listHtml +
      `<div class="es-events-foot">` +
        `<span class="muted">Deterministic hysteresis thresholds (zero RNG; scrub-safe).</span>` +
        `<button type="button" class="es-btn es-btn-ghost es-events-book-btn" data-wf-open-book>Model Book rules</button>` +
      `</div>`;
  }

  function renderMoversSectionHtml(payload) {
    const { regional = null, stateOverrides = null } = payload;
    const sameShock = hasActiveShock(payload);
    const moversToggleHtml =
      `<div class="es-drawer-seg es-movers-seg" role="group" aria-label="Regional movers view">` +
        `<button type="button" class="es-drawer-seg-btn${moversTab === "metros" ? " active" : ""}" data-movers-tab="metros" aria-pressed="${moversTab === "metros"}">Metros</button>` +
        `<button type="button" class="es-drawer-seg-btn${moversTab === "states" ? " active" : ""}" data-movers-tab="states" aria-pressed="${moversTab === "states"}">States</button>` +
      `</div>`;

    if (moversTab === "states") {
      const stateMovers = buildStateMovers(regional, stateOverrides);
      currentStateWinners = stateMovers.winners;
      currentStateLosers = stateMovers.losers;

      const absSum = Math.abs(stateMovers.ledgerSum);
      const sumText = absSum < 0.5
        ? "0"
        : `${stateMovers.ledgerSum > 0 ? "+" : MINUS}${Math.round(absSum).toLocaleString("en-US")}`;
      const ledgerFooterHtml = stateMovers.hasLedger
        ? `<div class="es-ledger-foot" data-state-ledger-foot title="${esc(`State domestic migration sum across 49 CONUS states + DC + off-map AK/HI: ${stateMovers.ledgerSum.toFixed(4)}`)}">` +
            `<span>State domestic migration ledger</span>` +
            `<b data-state-ledger-sum>\u03a3 49 states + AK/HI = ${esc(sumText)}</b>` +
          `</div>`
        : "";

      return `<div class="es-movers-head">` +
          `<h4>State Movers <span class="muted">Cum. migration &amp; GDP${sameShock ? " (same shock)" : ""}</span></h4>` +
          moversToggleHtml +
        `</div>` +
        (stateMovers.hasLedger
          ? `<div class="es-metros-cols">` +
              `<div><h5 class="es-metros-sub pos">Top 5 Inflows / Gainers</h5>${renderStateList(currentStateWinners, "winners")}</div>` +
              `<div><h5 class="es-metros-sub neg">Bottom 5 Outflows / Losers</h5>${renderStateList(currentStateLosers, "losers")}</div>` +
            `</div>` +
            ledgerFooterHtml
          : `<p class="es-drawer-empty">Run a policy past Turn 0 to rank state migration and GDP movers across 49 states + AK/HI.</p>`);
    }

    currentWinners = Array.isArray(regional?.topWinners)
      ? regional.topWinners.slice(0, 5)
      : Array.isArray(regional?.winners)
        ? regional.winners.slice(0, 5)
        : [];
    currentLosers = Array.isArray(regional?.topLosers)
      ? regional.topLosers.slice(0, 5)
      : Array.isArray(regional?.losers)
        ? regional.losers.slice(0, 5)
        : [];

    const hasNonZeroMetros =
      currentWinners.some((m) => Math.abs(metroDelta(m)) > 1e-4) ||
      currentLosers.some((m) => Math.abs(metroDelta(m)) > 1e-4);

    return `<div class="es-movers-head">` +
        `<h4>Metro Incidence <span class="muted">GDP vs Same-Year SQ${sameShock ? " (same shock)" : ""} (click to inspect)</span></h4>` +
        moversToggleHtml +
      `</div>` +
      (hasNonZeroMetros || currentWinners.length || currentLosers.length
        ? `<div class="es-metros-cols">` +
            `<div><h5 class="es-metros-sub pos">Top 5 Winners</h5>${renderMetroList(currentWinners, "winners")}</div>` +
            `<div><h5 class="es-metros-sub neg">Bottom 5 Losers</h5>${renderMetroList(currentLosers, "losers")}</div>` +
          `</div>`
        : `<p class="es-drawer-empty">Run a policy past Turn 0 to rank metro winners and losers across 524 CBSAs.</p>`);
  }

  function render() {
    const payload = lastPayload || {};
    const {
      turnState = null,
      sqTurnState = null,
      year = null,
      presetLabel = "",
    } = payload;

    const turnIdx = Number.isFinite(payload.turn) ? payload.turn : (turnState?.turn ?? 0);
    const yrTag = year ?? turnState?.year ?? "";
    const sameShock = hasActiveShock(payload);
    const eventsList = resolveEventsList(payload.events, turnIdx);
    const activeEventCount = Array.isArray(payload.activeEvents)
      ? payload.activeEvents.length
      : eventsList.filter((e) => e.status !== "resolved").length;

    let headingTitle = "Channel Waterfall";
    let headingSub = yrTag ? `Year ${yrTag} \u00b7 exact log-additive decomposition` : "Exact log-additive decomposition";
    let leftBodyHtml = "";

    if (mode === "pillar") {
      headingTitle = "Policy Pillar Attribution";
      headingSub = yrTag
        ? `Year ${yrTag} \u00b7 exact 4-pillar Shapley (${metricMeta(metric).label})`
        : `Exact 4-pillar Shapley (${metricMeta(metric).label})`;
      leftBodyHtml = renderPillarSectionHtml(payload, sameShock);
    } else if (mode === "step") {
      headingTitle = "This Year Growth";
      headingSub = yrTag
        ? `Year ${yrTag} \u00b7 single-year log-additive step`
        : "Single-year log-additive step";
      leftBodyHtml = renderChannelBarsHtml(turnState?.waterfallStep ?? null, {
        isStep: true,
        turnState,
        sqTurnState,
        sameShock,
      });
    } else if (mode === "events") {
      headingTitle = "Threshold Stress Events";
      headingSub = yrTag
        ? `Through Year ${yrTag} \u00b7 ${eventsList.length} ${eventsList.length === 1 ? "event" : "events"} (${activeEventCount} active)`
        : "Deterministic hysteresis event log";
      leftBodyHtml = renderEventsSectionHtml(payload, eventsList);
    } else {
      leftBodyHtml = renderChannelBarsHtml(turnState?.waterfallVsSq ?? turnState?.waterfall ?? null, {
        isStep: false,
        turnState,
        sqTurnState,
        sameShock,
      });
    }

    el.setAttribute("data-drawer-mode", mode);
    el.setAttribute("data-drawer-metric", metric);
    el.setAttribute("data-drawer-movers", moversTab);

    el.innerHTML = `<div class="es-drawer-grid">` +
      `<div class="es-drawer-sec es-wf-sec">` +
        `<div class="es-drawer-sec-head">` +
          `<h4>${esc(headingTitle)} <span class="muted">${esc(headingSub)}${presetLabel ? ` \u00b7 ${esc(presetLabel)}` : ""}</span></h4>` +
          renderModeControlsHtml(activeEventCount) +
        `</div>` +
        leftBodyHtml +
      `</div>` +
      `<div class="es-drawer-sec es-metros-sec">` +
        renderMoversSectionHtml(payload) +
      `</div>` +
    `</div>`;
  }

  function update(payload = {}) {
    lastPayload = payload || {};
    render();
  }

  function setMode(nextMode) {
    mode = normalizeMode(nextMode);
    render();
  }

  function setMoversTab(nextTab) {
    moversTab = normalizeMoversTab(nextTab);
    render();
  }

  function setMetric(nextMetric) {
    metric = normalizeMetric(nextMetric);
    if (mode === "pillar") render();
  }

  const handleClick = (e) => {
    const modeBtn = e.target?.closest?.("[data-wf-mode]");
    if (modeBtn) {
      setMode(modeBtn.dataset.wfMode);
      return;
    }

    const moversBtn = e.target?.closest?.("[data-movers-tab]");
    if (moversBtn) {
      setMoversTab(moversBtn.dataset.moversTab);
      return;
    }

    const bookBtn = e.target?.closest?.("[data-wf-open-book]");
    if (bookBtn) {
      const fn = typeof lastPayload?.onOpenBook === "function" ? lastPayload.onOpenBook : onOpenBook;
      fn?.();
      return;
    }

    const metricBtn = e.target?.closest?.("[data-wf-metric]");
    if (metricBtn) {
      if (metricBtn.disabled || mode !== "pillar") return;
      setMetric(metricBtn.dataset.wfMetric);
      return;
    }

    const stateBtn = e.target?.closest?.(".es-state-row");
    if (stateBtn) {
      const grp = stateBtn.dataset?.stateGroup;
      const idx = Number(stateBtn.dataset?.stateIdx);
      const list = grp === "winners" ? currentStateWinners : currentStateLosers;
      const item = list[idx];
      if (item && typeof onSelectState === "function") {
        onSelectState(item.state ?? item);
      }
      return;
    }

    const btn = e.target?.closest?.(".es-metro-row");
    if (!btn) return;
    const grp = btn.dataset?.group;
    const idx = Number(btn.dataset?.idx);
    const list = grp === "winners" ? currentWinners : currentLosers;
    const item = list[idx];
    if (item && typeof onSelectCity === "function") {
      onSelectCity(item.city ?? item);
    }
  };
  el.addEventListener("click", handleClick);

  function clear() {
    lastPayload = {};
    currentWinners = [];
    currentLosers = [];
    currentStateWinners = [];
    currentStateLosers = [];
    el.innerHTML = "";
  }

  function destroy() {
    el.removeEventListener("click", handleClick);
    el.remove?.();
  }

  // Render initial empty/turn-0 state cleanly.
  update({});

  return {
    el,
    update,
    setMode,
    setMoversTab,
    setMetric,
    getMode: () => mode,
    getMoversTab: () => moversTab,
    getMetric: () => metric,
    clear,
    destroy,
  };
}
