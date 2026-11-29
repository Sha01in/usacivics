// Growth-accounting 3-mode Waterfall / 4-Pillar Shapley / Single-Year Step drawer,
// Metro Winners/Losers panel, and inline SVG sparklines.
// Built against frozen contracts in web/js/sim/types.js (WATERFALL_KEYS, SHAPLEY_PILLARS).

import { WATERFALL_KEYS, SHAPLEY_PILLARS } from "../../sim/types.js";
import { esc } from "../../format.js";

const MINUS = "\u2212";
const SHAPLEY_RESIDUAL_TOL = 1e-9;

export const DRAWER_MODES = Object.freeze(["channel", "pillar", "step"]);

export const DRAWER_MODE_META = Object.freeze({
  channel: Object.freeze({ id: "channel", label: "By channel" }),
  pillar: Object.freeze({ id: "pillar", label: "By policy pillar" }),
  step: Object.freeze({ id: "step", label: "This year" }),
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
    desc: "Labor income/payroll, corporate, and consumption/VAT tax rates",
  }),
  spending: Object.freeze({
    label: "Spending",
    desc: "Household transfers and public infrastructure/R&D investment (% GDP)",
  }),
  civics: Object.freeze({
    label: "Civics",
    desc: "Ownership, price controls, monetary regime, and labour institutions",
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
    desc: "Frontier TFP growth, innovation incentives, and basic R&D spillovers",
  }),
  ownership: Object.freeze({
    label: "Ownership & SOE",
    symbol: "\u0394ln \u03a9_own",
    desc: "Private property rights vs. state-owned enterprise allocation drag",
  }),
  prices: Object.freeze({
    label: "Price Controls",
    symbol: "\u0394ln \u03a9_price",
    desc: "Repressed-inflation supply distortion and high-inflation dispersion",
  }),
  trade: Object.freeze({
    label: "Trade & Tariffs",
    symbol: "\u0394ln \u03a9_trade",
    desc: "Imported-intermediate costs, export retaliation, and gradual onshoring",
  }),
  privateCap: Object.freeze({
    label: "Private Capital",
    symbol: "\u03b1 \u0394ln K_p",
    desc: "Private capital deepening, tax/expropriation user cost, and debt crowding out",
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
  if (state.isStatusQuo === true) return true;
  if (state.isStatusQuo === false) return false;
  return state.presetId === "status_quo";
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
 * Collapsible 3-Mode Channel Waterfall / 4-Pillar Shapley / Single-Year Step
 * + Metro Winners/Losers drawer.
 *
 * @param {{
 *   onSelectCity?: (cityOrItem: object) => void,
 *   onRequestShapley?: (metric: "gdpVsSq"|"todayMedVsSq"|"tomorrowVsSq", ctx: { turn: number|null, year: number|string }) => any,
 *   initialMode?: "channel"|"pillar"|"step",
 * }} [opts]
 */
export function createWaterfallDrawer({
  onSelectCity,
  onRequestShapley,
  initialMode = "channel",
} = {}) {
  injectDrawerCss();

  const el = document.createElement("section");
  el.id = "econsim-drawer";
  el.className = "es-drawer";
  el.hidden = true;
  el.setAttribute("aria-label", "Growth-accounting channel waterfall, policy pillar attribution, and metro winners and losers");

  let mode = normalizeMode(initialMode);
  let metric = "gdpVsSq";
  let lastPayload = {};
  let currentWinners = [];
  let currentLosers = [];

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

  function renderModeControlsHtml() {
    const modeBtns = DRAWER_MODES.map((m) => {
      const meta = DRAWER_MODE_META[m];
      const on = mode === m;
      return `<button type="button" class="es-drawer-seg-btn${on ? " active" : ""}" data-wf-mode="${esc(m)}" aria-pressed="${on}">${esc(meta.label)}</button>`;
    }).join("");

    const metricEnabled = mode === "pillar";
    const metricBtns = SHAPLEY_METRICS.map((item) => {
      const on = metric === item.id;
      const disAttr = metricEnabled ? "" : ` disabled aria-disabled="true"`;
      return `<button type="button" class="es-drawer-metric-btn${on && metricEnabled ? " active" : ""}" data-wf-metric="${esc(item.id)}" aria-pressed="${Boolean(on && metricEnabled)}"${disAttr} title="${metricEnabled ? esc(`Attribute ${item.fullLabel}`) : "Metric selector applies to By policy pillar mode"}">${esc(item.label)}</button>`;
    }).join("");

    return `<div class="es-drawer-controls">` +
      `<div class="es-drawer-seg" role="group" aria-label="Attribution mode">${modeBtns}</div>` +
      `<div class="es-drawer-metrics${metricEnabled ? "" : " is-disabled"}" role="group" aria-label="Pillar attribution metric">${metricBtns}</div>` +
    `</div>`;
  }

  function renderChannelBarsHtml(wf, { isStep = false, turnState, sqTurnState } = {}) {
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
      : "Sum of 8 channels (\u0394ln Y vs SQ)";
    const headlineHtml = isStep
      ? `<span class="muted" data-wf-headline-yoy>(YoY GDP ${esc(formatSignedPct(exactPct, 1))})</span>`
      : `<span class="muted es-wf-headline" data-wf-headline-gdp>(GDP vs SQ ${esc(formatSignedPct(exactPct, 1))})</span>`;

    return `<div class="es-wf-list" data-wf-list="${isStep ? "step" : "channel"}">${rowsHtml}</div>` +
      stepNote +
      `<div class="es-wf-total">` +
        `<span class="es-wf-sumlbl">${esc(sumLabel)}</span>` +
        `<span><b class="es-wf-val ${sumCls}" data-wf-sum>${esc(formatSignedLogPts(sumLog, 2))}</b> ${headlineHtml}</span>` +
      `</div>`;
  }

  function renderPillarSectionHtml(payload) {
    const { turnState = null, sqTurnState = null, year = null } = payload;
    const yrTag = year ?? turnState?.year ?? "";
    const mMeta = metricMeta(metric);
    const sharedGdpVsSq = computeHeadlineVsSq(turnState, sqTurnState, "gdpVsSq");

    // Pure Status Quo short-circuit: skip 16-coalition Shapley run cleanly.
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
        ? `<span class="muted es-wf-headline" data-wf-headline-gdp>(GDP vs SQ ${esc(formatSignedPct(sharedGdpVsSq ?? 0, 1))})</span>`
        : `<span class="muted">(${esc(mMeta.fullLabel)} 0.0%)</span>`;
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
        ? `<div class="es-wf-total"><span class="es-wf-sumlbl">${esc(mMeta.fullLabel)}</span><span class="muted es-wf-headline" data-wf-headline-gdp>(GDP vs SQ ${esc(formatSignedPct(sharedGdpVsSq, 1))})</span></div>`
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
        ? `<span class="muted es-wf-headline" data-wf-headline-gdp>(GDP vs SQ ${esc(formatSignedPct(sharedGdpVsSq ?? 0, 1))})</span>`
        : `<span class="muted">(${esc(mMeta.fullLabel)} 0.0%)</span>`;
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
      ? `<span class="muted es-wf-headline" data-wf-headline-gdp>(GDP vs SQ ${esc(formatSignedPct(sharedGdpVsSq ?? parsed.total, 1))})</span>`
      : `<span class="muted" data-wf-headline-metric>(${esc(mMeta.fullLabel)} ${esc(formatSignedPct(parsed.total, 1))})</span>`;

    return `<div class="es-wf-list" data-wf-list="pillar">${rowsHtml}</div>` +
      `<div class="es-wf-total">` +
        `<span class="es-wf-sumlbl">Sum of 4 pillars (${esc(mMeta.fullLabel)})</span>` +
        `<span><b class="es-wf-val ${sumCls}" data-wf-sum>${esc(formatSignedPct(parsed.sum, 1))}</b> ${headline}</span>` +
      `</div>`;
  }

  function render() {
    const payload = lastPayload || {};
    const {
      turnState = null,
      sqTurnState = null,
      regional = null,
      year = null,
      presetLabel = "",
    } = payload;

    const yrTag = year ?? turnState?.year ?? "";
    let headingTitle = "Channel Waterfall";
    let headingSub = yrTag ? `Year ${yrTag} \u00b7 exact log-additive decomposition` : "Exact log-additive decomposition";
    let leftBodyHtml = "";

    if (mode === "pillar") {
      headingTitle = "Policy Pillar Attribution";
      headingSub = yrTag
        ? `Year ${yrTag} \u00b7 exact 4-pillar Shapley (${metricMeta(metric).label})`
        : `Exact 4-pillar Shapley (${metricMeta(metric).label})`;
      leftBodyHtml = renderPillarSectionHtml(payload);
    } else if (mode === "step") {
      headingTitle = "This Year Growth";
      headingSub = yrTag
        ? `Year ${yrTag} \u00b7 single-year log-additive step`
        : "Single-year log-additive step";
      leftBodyHtml = renderChannelBarsHtml(turnState?.waterfallStep ?? null, {
        isStep: true,
        turnState,
        sqTurnState,
      });
    } else {
      leftBodyHtml = renderChannelBarsHtml(turnState?.waterfallVsSq ?? turnState?.waterfall ?? null, {
        isStep: false,
        turnState,
        sqTurnState,
      });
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

    el.setAttribute("data-drawer-mode", mode);
    el.setAttribute("data-drawer-metric", metric);

    el.innerHTML = `<div class="es-drawer-grid">` +
      `<div class="es-drawer-sec es-wf-sec">` +
        `<div class="es-drawer-sec-head">` +
          `<h4>${esc(headingTitle)} <span class="muted">${esc(headingSub)}${presetLabel ? ` \u00b7 ${esc(presetLabel)}` : ""}</span></h4>` +
          renderModeControlsHtml() +
        `</div>` +
        leftBodyHtml +
      `</div>` +
      `<div class="es-drawer-sec es-metros-sec">` +
        `<h4>Metro Incidence <span class="muted">GDP vs Same-Year Status Quo (click to inspect)</span></h4>` +
        (hasNonZeroMetros || currentWinners.length || currentLosers.length
          ? `<div class="es-metros-cols">` +
              `<div><h5 class="es-metros-sub pos">Top 5 Winners</h5>${renderMetroList(currentWinners, "winners")}</div>` +
              `<div><h5 class="es-metros-sub neg">Bottom 5 Losers</h5>${renderMetroList(currentLosers, "losers")}</div>` +
            `</div>`
          : `<p class="es-drawer-empty">Run a policy past Turn 0 to rank metro winners and losers across 524 CBSAs.</p>`) +
      `</div>` +
    `</div>`;
  }

  function update(payload = {}) {
    lastPayload = payload || {};
    render();
  }

  function setMode(nextMode) {
    const normalized = normalizeMode(nextMode);
    mode = normalized;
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

    const metricBtn = e.target?.closest?.("[data-wf-metric]");
    if (metricBtn) {
      if (metricBtn.disabled || mode !== "pillar") return;
      setMetric(metricBtn.dataset.wfMetric);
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
    setMetric,
    getMode: () => mode,
    getMetric: () => metric,
    clear,
    destroy,
  };
}
