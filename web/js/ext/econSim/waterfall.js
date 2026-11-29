// Growth-accounting 8-channel waterfall, Metro Winners/Losers drawer, and inline SVG sparklines.
// Built against frozen contracts in web/js/sim/types.js (WATERFALL_KEYS, NationalTurnState).

import { WATERFALL_KEYS } from "../../sim/types.js";
import { esc } from "../../format.js";

const MINUS = "\u2212";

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
    desc: "Labor force participation, work hours, and shortage queuing time",
  }),
  demand: Object.freeze({
    label: "Short-Run Demand",
    symbol: "\u0394gap",
    desc: "Cyclical fiscal/monetary impulse relative to productive capacity",
  }),
});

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
  if (Math.abs(pts) < zeroThresh) return (0).toFixed(digits) + "%";
  const sign = pts > 0 ? "+" : MINUS;
  return `${sign}${Math.abs(pts).toFixed(digits)}%`;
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

/**
 * Collapsible Channel Waterfall + Metro Winners/Losers drawer.
 * @param {{ onSelectCity?: (cityOrItem: object) => void }} [opts]
 */
export function createWaterfallDrawer({ onSelectCity } = {}) {
  const el = document.createElement("section");
  el.id = "econsim-drawer";
  el.className = "es-drawer";
  el.hidden = true;
  el.setAttribute("aria-label", "Growth-accounting channel waterfall and metro winners and losers");

  let currentWinners = [];
  let currentLosers = [];

  const handleClick = (e) => {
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

  function update({ turnState = null, sqTurnState = null, regional = null, year = null, presetLabel = "" } = {}) {
    const wf = turnState?.waterfallVsSq ?? turnState?.waterfall ?? null;
    const vals = WATERFALL_KEYS.map((k) => {
      const v = wf && Number.isFinite(wf[k]) ? wf[k] : 0;
      return { key: k, value: v, meta: WATERFALL_META[k] };
    });

    const sumLog = vals.reduce((acc, row) => acc + row.value, 0);
    const maxAbs = Math.max(0.02, ...vals.map((r) => Math.abs(r.value)));
    const exactPct = (turnState?.gdpHat > 0 && sqTurnState?.gdpHat > 0)
      ? turnState.gdpHat / sqTurnState.gdpHat - 1
      : Math.exp(sumLog) - 1;

    const wfRowsHtml = vals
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
    const yrTag = year ?? turnState?.year ?? "";
    const wfHeaderNote = yrTag ? `Year ${yrTag} · exact log-additive decomposition` : "Exact log-additive decomposition";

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

    el.innerHTML = `<div class="es-drawer-grid">` +
      `<div class="es-drawer-sec es-wf-sec">` +
        `<h4>Channel Waterfall <span class="muted">${esc(wfHeaderNote)}${presetLabel ? ` · ${esc(presetLabel)}` : ""}</span></h4>` +
        `<div class="es-wf-list">${wfRowsHtml}</div>` +
        `<div class="es-wf-total">` +
          `<span class="es-wf-sumlbl">Sum of 8 channels (\u0394ln Y vs SQ)</span>` +
          `<span><b class="es-wf-val ${sumCls}" data-wf-sum>${esc(formatSignedLogPts(sumLog, 2))}</b> ` +
          `<span class="muted">(GDP ${esc(formatSignedPct(exactPct, 1))})</span></span>` +
        `</div>` +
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

  function clear() {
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

  return { el, update, clear, destroy };
}
