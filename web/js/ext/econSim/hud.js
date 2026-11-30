// Fixed Simulation HUD Strip (#econsim-strip) + collapsible 4-mode Waterfall/Shapley/Events drawer.
// Coexists seamlessly with Advisors & City View (never a mode, never a dock).
// Run-constant badges and fixed <= 3-line report keep #econsim-strip height stable during Play.

import {
  PARAMS_V3,
  PRESETS,
  SHOCK_PROFILES,
  FEDERALISM_SCENARIOS,
} from "../../sim/params.js";
import { BASELINE_YEAR, MODEL_VERSION } from "../../sim/types.js";
import { detectFederalismScenario } from "../../sim/presets.js";
import { normalizeShock } from "../../sim/shocks.js";
import { esc, money } from "../../format.js";
import { emblem } from "../advisors/core/emblems.js";
import { SIM_BRAND } from "./brand.js";
import { createWaterfallDrawer, renderSparklineSvg, formatSignedPct } from "./waterfall.js";

const MINUS = "\u2212";
const SHORTAGE_SPLIT_THRESHOLD = 0.005;
const MOBILE_BREAKPOINT_PX = 700;
const COMPACT_MOBILE_MAX_H = 108;

const LENS_BUTTONS = Object.freeze([
  { id: "prosperity", label: "Prosperity vs SQ" },
  { id: "growth", label: "Growth vs 2025" },
  { id: "shortage", label: "Shortage Heat" },
  { id: "trade_exposure", label: "Trade Exposure" },
  { id: "migration", label: "Net Migration" },
]);

const LENS_ALIASES = Object.freeze({
  prosperity: "prosperity",
  "sim-prosperity": "prosperity",
  growth: "growth",
  "sim-growth": "growth",
  shortage: "shortage",
  "sim-shortage": "shortage",
  trade_exposure: "trade_exposure",
  "sim-trade-exposure": "trade_exposure",
  "sim-trade_exposure": "trade_exposure",
  migration: "migration",
  "sim-migration": "migration",
});

// Real USACiv Advisor medallion palette matching web/js/ext/advisors/index.js (DOM-free lookup).
const COUNCIL_EMBLEM_META = Object.freeze({
  energy: Object.freeze({ id: "energy", role: "Minister of Power", name: "Energy & Resources", color: "#d98a2b", dark: "#3a1f08" }),
  economy: Object.freeze({ id: "economy", role: "Treasurer", name: "Economy", color: "#c9a43a", dark: "#3a2c08" }),
  people: Object.freeze({ id: "people", role: "Keeper of the Census", name: "People", color: "#c46a4f", dark: "#3a140c" }),
  prosperity: Object.freeze({ id: "prosperity", role: "Steward of the Hearth", name: "Prosperity & Housing", color: "#3f9c82", dark: "#082a22" }),
  knowledge: Object.freeze({ id: "knowledge", role: "Royal Scholar", name: "Knowledge", color: "#4a86d6", dark: "#0a1c3a" }),
  commerce: Object.freeze({ id: "commerce", role: "Master of Trade", name: "Commerce", color: "#2fa4b8", dark: "#062630" }),
});

function injectLabCss() {
  if (typeof document === "undefined" || !document.head) return;
  if (document.getElementById?.("econsim-lab-css")) return;
  const l = document.createElement("link");
  l.id = "econsim-lab-css";
  l.rel = "stylesheet";
  l.href = new URL("../../../css/econsim-lab.css", import.meta.url).href;
  document.head.appendChild(l);
}

function normalizeLensId(lensId) {
  if (lensId == null || lensId === "") return null;
  const key = String(lensId);
  return Object.hasOwn(LENS_ALIASES, key) ? LENS_ALIASES[key] : null;
}

function setBtnDisabled(btn, disabled) {
  if (!btn) return;
  const flag = Boolean(disabled);
  btn.disabled = flag;
  if (flag) btn.setAttribute?.("disabled", "");
  else btn.removeAttribute?.("disabled");
}

function readShortage(st) {
  const v = st?.shortage ?? st?.shortageIndex ?? 0;
  return Number.isFinite(v) ? v : 0;
}

function readInflationMkt(st) {
  const v = st?.inflationMkt ?? st?.inflation ?? 0;
  return Number.isFinite(v) ? v : 0;
}

function readInflationOff(st) {
  const v = st?.inflationOff;
  return Number.isFinite(v) ? v : readInflationMkt(st);
}

function readPaperMed(st) {
  const v = st?.paperMed ?? st?.todayMedPaper ?? st?.todayMed ?? 1;
  return Number.isFinite(v) ? v : 1;
}

function readTurnReport(st) {
  const list = Array.isArray(st?.turnReport)
    ? st.turnReport
    : Array.isArray(st?.drivers)
      ? st.drivers
      : [];
  return list.filter((x) => typeof x === "string" && x.trim()).slice(0, 3);
}

function relDelta(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b) < 1e-12) return 0;
  return a / b - 1;
}

function fmtPp(diff, digits = 1) {
  if (!Number.isFinite(diff)) return "\u2013";
  const pp = diff * 100;
  const zeroThresh = 0.5 * Math.pow(10, -digits);
  if (Math.abs(pp) < zeroThresh) return "0." + "0".repeat(digits) + " pp";
  const sign = pp > 0 ? "+" : MINUS;
  return `${sign}${Math.abs(pp).toFixed(digits)} pp`;
}

function deltaClass(val, deadzone = 0.001, invert = false) {
  if (!Number.isFinite(val) || Math.abs(val) < deadzone) return "";
  const good = invert ? val < 0 : val > 0;
  return good ? "pos" : "neg";
}

function sparkColorFor(cls) {
  if (cls === "pos") return "#7dc2b0";
  if (cls === "neg") return "#e89578";
  if (cls === "warn") return "#f0b65a";
  if (cls === "danger") return "#ef7464";
  return "#ecd08e";
}

function formatPipelineLabel(item) {
  if (!item) return "";
  const label = String(item.label || item.id || "Effect");
  const t = Number(item.turnsLeft);
  if (Number.isFinite(t) && t > 0 && !/\bturns?\b/i.test(label)) {
    return `${label}: ${t} ${t === 1 ? "turn" : "turns"}`;
  }
  return label;
}

function regimeDisplayName(presetId) {
  if (presetId && PRESETS[presetId]) return PRESETS[presetId].label;
  if (presetId === "custom") return "Custom Policy";
  if (presetId === "uniform") return "Uniform";
  return PRESETS.status_quo.label;
}

function formatFederalismChipLabel(stateOverrideCount, scenarioId, stateOverrides) {
  if (stateOverrideCount <= 0) return "";
  if (scenarioId && FEDERALISM_SCENARIOS[scenarioId]) {
    return FEDERALISM_SCENARIOS[scenarioId].short || FEDERALISM_SCENARIOS[scenarioId].label;
  }
  if (stateOverrideCount === 1 && stateOverrides && typeof stateOverrides === "object") {
    const first = Object.keys(stateOverrides)[0];
    if (first) return `${first} Policy`;
  }
  return `${stateOverrideCount} States`;
}

function resolveActiveEventSet(state, turnIdx) {
  const raw = state?.activeEvents
    ?? state?.simView?.activeEvents
    ?? state?.events?.activeByTurn?.[turnIdx]
    ?? state?.trajectory?.events?.activeByTurn?.[turnIdx]
    ?? null;
  if (Array.isArray(raw)) return new Set(raw);
  if (raw instanceof Set) return new Set(raw);
  return new Set();
}

function extractCompareStates(compareView, fallbackSq) {
  if (!compareView || typeof compareView !== "object") return null;
  const st = compareView.national
    || compareView.nation
    || compareView.turnState
    || (Number.isFinite(compareView.gdpHat) ? compareView : null);
  if (!st) return null;
  const sq = compareView.sqNational
    || compareView.sqNation
    || compareView.sqTurnState
    || fallbackSq
    || st;
  const label = compareView.presetLabel
    || (compareView.presetId ? regimeDisplayName(compareView.presetId) : "Regime B");
  return { st, sq, label };
}

function compareChipHtml(key, text, label) {
  if (!text) return "";
  return `<span class="es-card-b-sub" data-card-b="${esc(key)}" title="${esc(`Split View B (${label}): ${text}`)}">B ${esc(text)}</span>`;
}

/**
 * Create the fixed Simulation HUD Strip and collapsible 4-mode Waterfall/Shapley/Events drawer.
 * @param {{
 *   onStep?: () => void,
 *   onPlayToggle?: () => void,
 *   onReset?: () => void,
 *   onSetTurn?: (turn: number) => void,
 *   onOpenCivics?: () => void,
 *   onOpenStatesTab?: () => void,
 *   onOpenBook?: () => void,
 *   onOpenGallery?: () => void,
 *   onLensChange?: (lensId: "prosperity"|"growth"|"shortage"|"trade_exposure"|"migration") => void,
 *   onToggleSplit?: () => void,
 *   onOpenAdvisor?: (advisorId: string) => void,
 *   onRequestShapley?: (metric: string, ctx: { turn: number|null, year: number|string }) => any,
 *   onShare?: () => void,
 *   onClose?: () => void,
 *   onSelectCity?: (cityOrItem: object) => void,
 *   onSelectState?: (stateOrItem: object) => void,
 * }} [opts]
 */
export function createSimHud({
  onStep,
  onPlayToggle,
  onReset,
  onSetTurn,
  onOpenCivics,
  onOpenStatesTab,
  onOpenBook,
  onOpenGallery,
  onLensChange,
  onToggleSplit,
  onOpenAdvisor,
  onRequestShapley,
  onShare,
  onClose,
  onSelectCity,
  onSelectState,
} = {}) {
  injectLabCss();

  const root = document.createElement("aside");
  root.id = "econsim-strip";
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", `${SIM_BRAND.name} controls and macro telemetry`);

  const shell = document.createElement("div");
  shell.className = "es-shell";
  root.appendChild(shell);

  const drawer = createWaterfallDrawer({
    onSelectCity,
    onSelectState,
    onRequestShapley,
    onOpenBook: () => (lastState?.onOpenBook || onOpenBook)?.(),
  });
  root.appendChild(drawer.el);

  let activeLens = "prosperity";
  let playing = false;
  let splitOpen = false;
  let drawerOpen = false;
  let moreOpen = false;
  let collapsedMobileHeight = 0;
  let currentTurn = 0;
  let currentHorizon = 10;
  let lastState = null;
  let lastDrawerPayload = null;
  let drawerDirty = false;
  let resizeObserver = null;

  shell.innerHTML = `
    <div class="es-cmd-row">
      <div class="es-primary-bar">
        <div class="es-regime-wrap">
          <button type="button" class="es-regime-btn" data-act="civics" title="Change National Civics &amp; Policies">
            <span class="es-regime-dot" aria-hidden="true"></span>
            <span data-regime-name>${esc(PRESETS.status_quo.label)}</span>
          </button>
          <span class="es-year-badge" data-year-badge>
            <b>${BASELINE_YEAR}</b>
            <span class="es-year-turn">Turn 0</span>
          </span>
        </div>
        <div class="es-transport">
          <button type="button" class="es-btn es-btn-ghost es-btn-back" data-act="back" disabled title="Step back 1 year">${MINUS}1 Yr</button>
          <button type="button" class="es-btn es-btn-primary" data-act="step">Step +1 Yr</button>
          <label class="es-scrubber-wrap" title="Scrub simulated year">
            <span class="es-scrubber-yr" data-scrubber-min>${BASELINE_YEAR}</span>
            <input type="range" class="es-turn-scrubber" data-turn-scrubber min="0" max="10" step="1" value="0" aria-label="Simulated year scrubber">
            <span class="es-scrubber-yr" data-scrubber-max>${BASELINE_YEAR + 10}</span>
          </label>
          <button type="button" class="es-btn" data-act="play" aria-pressed="false">Play 10 Yrs</button>
          <button type="button" class="es-btn es-btn-ghost" data-act="reset" title="Reset simulation to ${BASELINE_YEAR}">Reset</button>
          <button type="button" class="es-btn" data-act="gallery" title="Browse curated economic policy scenarios">Scenarios</button>
          <button type="button" class="es-btn" data-act="book">Model Book</button>
        </div>
        <button type="button" class="es-btn es-more-btn" data-act="more" aria-expanded="false" aria-label="More simulation controls" title="More simulation controls">\u22ef</button>
      </div>
      <div class="es-provenance-wrap">
        <button type="button" class="es-rules-badge" data-act="book" data-rules-badge hidden title="Custom Model Book rules active \u2014 click to inspect or reset dials">Custom Rules (0)</button>
        <button type="button" class="es-lab-badge es-shock-badge" data-act="civics" data-shock-badge hidden title="External Scenario Lab shock active \u2014 click to change"></button>
        <button type="button" class="es-lab-badge es-fed-badge" data-act="states" data-fed-badge hidden title="State-by-state policy overrides active \u2014 click to edit States"></button>
        <span class="es-v1-badge" data-v1-badge hidden title="v1 link \u00b7 replayed with ${esc(MODEL_VERSION)}">v1 link</span>
        <span class="es-v1-badge es-v2-badge" data-v2-badge hidden title="v2 link \u00b7 replayed with ${esc(MODEL_VERSION)}">v2 link</span>
        <span class="es-disclaimer-pill" title="${esc(SIM_BRAND.creditLine)}">${esc(SIM_BRAND.disclaimer)}</span>
      </div>
      <div class="es-cmd-spacer"></div>
      <div class="es-lenses" role="group" aria-label="Simulation map lenses">
        ${LENS_BUTTONS.map((l) => `<button type="button" class="es-lens-pill${l.id === activeLens ? " active" : ""}" data-lens="${esc(l.id)}" aria-pressed="${l.id === activeLens}">${esc(l.label)}</button>`).join("")}
      </div>
      <div class="es-actions-right">
        <button type="button" class="es-btn" data-act="split" aria-pressed="false" title="Compare two regimes side-by-side with a swipeable divider">Split View</button>
        <button type="button" class="es-btn" data-act="share" title="Share replay link or 1600x900 card">Share</button>
        <button type="button" class="es-btn es-btn-ghost" data-act="close" title="Exit simulation and return to Explore mode">Exit</button>
      </div>
    </div>
    <div class="es-metrics-grid" data-metrics-grid></div>
    <div class="es-meta-row">
      <div class="es-pipeline" data-pipeline></div>
      <div class="es-report" data-report aria-label="Turn report"></div>
      <button type="button" class="es-btn es-drawer-toggle" data-act="drawer" aria-expanded="false" aria-controls="econsim-drawer">
        <span data-drawer-label>Waterfall &amp; Events</span><span class="es-chev" aria-hidden="true">\u25be</span>
      </button>
    </div>
    <div id="econsim-akhi-mobile-slot" class="es-akhi-mobile-slot"></div>
  `;

  const regimeNameEl = shell.querySelector("[data-regime-name]");
  const rulesBadgeEl = shell.querySelector("[data-rules-badge]");
  const shockBadgeEl = shell.querySelector("[data-shock-badge]");
  const fedBadgeEl = shell.querySelector("[data-fed-badge]");
  const v1BadgeEl = shell.querySelector("[data-v1-badge]");
  const v2BadgeEl = shell.querySelector("[data-v2-badge]");
  const yearBadgeEl = shell.querySelector("[data-year-badge]");
  const backBtnEl = shell.querySelector('[data-act="back"]');
  const playBtnEl = shell.querySelector('[data-act="play"]');
  const stepBtnEl = shell.querySelector('[data-act="step"]');
  const splitBtnEl = shell.querySelector('[data-act="split"]');
  const moreBtnEl = shell.querySelector('[data-act="more"]');
  const scrubberEl = shell.querySelector("[data-turn-scrubber]");
  const scrubberMinEl = shell.querySelector("[data-scrubber-min]");
  const scrubberMaxEl = shell.querySelector("[data-scrubber-max]");
  const drawerBtnEl = shell.querySelector('[data-act="drawer"]');
  const drawerLabelEl = shell.querySelector("[data-drawer-label]");
  const metricsGridEl = shell.querySelector("[data-metrics-grid]");
  const pipelineEl = shell.querySelector("[data-pipeline]");
  const reportEl = shell.querySelector("[data-report]");
  const akhiMobileSlotEl = shell.querySelector("#econsim-akhi-mobile-slot");

  function isMobileViewport() {
    if (typeof window !== "undefined") {
      if (typeof window.matchMedia === "function") {
        try {
          return Boolean(window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX}px)`).matches);
        } catch {
          // Fallback to innerWidth check below.
        }
      }
      if (Number.isFinite(window.innerWidth) && window.innerWidth > 0) {
        return window.innerWidth <= MOBILE_BREAKPOINT_PX;
      }
    }
    if (typeof root.getBoundingClientRect === "function") {
      const w = root.getBoundingClientRect()?.width;
      if (Number.isFinite(w) && w > 0) return w <= MOBILE_BREAKPOINT_PX;
    }
    return false;
  }

  function syncBodyMetrics() {
    if (typeof document === "undefined" || !document.body) return;
    const visible = !root.hidden && document.body.contains?.(root);
    document.body.classList?.toggle?.("econsim-open", Boolean(visible));
    if (!visible || typeof root.getBoundingClientRect !== "function") return;
    const rect = root.getBoundingClientRect();
    const rawH = Math.round(rect?.height || 0);
    if (!(rawH > 0)) return;
    const mobile = isMobileViewport();
    const isMoreExpanded = mobile && (moreOpen || Boolean(root.classList?.contains?.("is-more-open")));
    let h = rawH;
    if (mobile) {
      if (isMoreExpanded) {
        h = collapsedMobileHeight > 0
          ? Math.min(collapsedMobileHeight, COMPACT_MOBILE_MAX_H)
          : Math.min(rawH, COMPACT_MOBILE_MAX_H);
      } else {
        collapsedMobileHeight = rawH;
      }
    }
    document.documentElement?.style?.setProperty?.("--econsim-h", `${h}px`);
    document.documentElement?.style?.setProperty?.("--econsim-top", `${h}px`);
  }

  function setMoreOpen(open) {
    const next = Boolean(open);
    if (next && !moreOpen && isMobileViewport() && typeof root.getBoundingClientRect === "function") {
      const curH = Math.round(root.getBoundingClientRect()?.height || 0);
      if (curH > 0 && curH <= COMPACT_MOBILE_MAX_H) {
        collapsedMobileHeight = curH;
      }
    }
    moreOpen = next;
    root.classList?.toggle?.("is-more-open", moreOpen);
    if (moreBtnEl) moreBtnEl.setAttribute("aria-expanded", String(moreOpen));
    syncBodyMetrics();
  }

  function toggleMore() {
    setMoreOpen(!moreOpen);
  }

  function syncSplitButton() {
    if (!splitBtnEl) return;
    const disabled = activeLens === "trade_exposure";
    setBtnDisabled(splitBtnEl, disabled);
    const pressed = Boolean(splitOpen && !disabled);
    splitBtnEl.setAttribute("aria-pressed", String(pressed));
    splitBtnEl.classList.toggle("active", pressed);
    splitBtnEl.setAttribute(
      "title",
      disabled
        ? "Split View is unavailable on the Trade Exposure lens"
        : pressed
          ? "Close side-by-side Split View"
          : "Compare two regimes side-by-side with a swipeable divider",
    );
  }

  // Keep --econsim-h synced when Advisors/City View narrows the strip and rows wrap (UI-2).
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      syncBodyMetrics();
    });
    resizeObserver.observe(root);
  }

  function setLens(lensId) {
    const lensPills = Array.from(shell.querySelectorAll(".es-lens-pill") || []);
    if (lensId == null || lensId === "") {
      activeLens = null;
      lensPills.forEach((btn) => {
        btn.classList.remove("active");
        btn.setAttribute("aria-pressed", "false");
      });
      syncSplitButton();
      return;
    }
    const normalized = normalizeLensId(lensId);
    if (!normalized) {
      activeLens = null;
      lensPills.forEach((btn) => {
        btn.classList.remove("active");
        btn.setAttribute("aria-pressed", "false");
      });
      syncSplitButton();
      return;
    }
    activeLens = normalized;
    lensPills.forEach((btn) => {
      const on = btn.dataset.lens === activeLens;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    syncSplitButton();
  }

  function setPlaying(isPlaying) {
    playing = Boolean(isPlaying);
    if (playBtnEl) {
      playBtnEl.textContent = playing ? "Pause" : "Play 10 Yrs";
      playBtnEl.setAttribute("aria-pressed", String(playing));
    }
  }

  function setSplitOpen(open) {
    splitOpen = Boolean(open);
    syncSplitButton();
  }

  function setDrawerOpen(open) {
    drawerOpen = Boolean(open);
    drawer.el.hidden = !drawerOpen;
    if (drawerBtnEl) drawerBtnEl.setAttribute("aria-expanded", String(drawerOpen));
    if (drawerOpen && drawerDirty && lastDrawerPayload) {
      drawer.update(lastDrawerPayload);
      drawerDirty = false;
    }
    syncBodyMetrics();
  }

  function toggleDrawer() {
    setDrawerOpen(!drawerOpen);
  }

  function renderMetrics(turns, sqTurns, turnIdx, compareView = null, meta = {}) {
    const st = turns[turnIdx] || null;
    const sq = sqTurns[turnIdx] || st || null;

    if (!st) {
      metricsGridEl.innerHTML = [
        ["GDP", "vs SQ"],
        ["Today", "Median & Q1"],
        ["Tomorrow", "3 Factors"],
        ["Inflation", "Annual CPI"],
        ["Debt / GDP", "Endogenous"],
        ["Shortages", "Rationing"],
      ]
        .map(([lbl, tag]) =>
          `<div class="es-card">` +
            `<div class="es-card-head"><span class="es-card-lbl">${esc(lbl)}</span><span class="es-card-tag">${esc(tag)}</span></div>` +
            `<div class="es-card-main"><span class="es-card-val">\u2013</span><span class="es-spark-wrap">${renderSparklineSvg([], [])}</span></div>` +
            `<div class="es-card-sub">Ready at ${BASELINE_YEAR} baseline</div>` +
          `</div>`,
        )
        .join("");
      return;
    }

    const debtStressThresh = Number.isFinite(meta.debtStressThresh)
      ? meta.debtStressThresh
      : PARAMS_V3.tmrw_debt_thresh2.value;
    const hasShock = Boolean(meta.hasShock);
    const shockBaseDelta = Number.isFinite(meta.shockBaseDelta) ? meta.shockBaseDelta : null;
    const activeEventSet = meta.activeEventSet || new Set();
    const sqTagShort = hasShock ? "vs SQ (same shock)" : "vs SQ";

    const slicePol = turns.slice(0, turnIdx + 1);
    const sliceSq = sqTurns.length ? sqTurns.slice(0, turnIdx + 1) : slicePol;
    const cmp = extractCompareStates(compareView, sq);

    // 1. GDP vs SQ + GDP/hr & Hours split (+ Shock on baseline readout when active)
    const gdpVsSq = relDelta(st.gdpHat ?? 1, sq?.gdpHat ?? 1);
    const gdpCls = deltaClass(gdpVsSq, 0.001);
    const prodVsSq = relDelta(st.gdpPerHourHat ?? 1, sq?.gdpPerHourHat ?? 1);
    const hrsVsSq = relDelta(st.totalHoursHat ?? 1, sq?.totalHoursHat ?? 1);
    const gdpSpark = renderSparklineSvg(
      slicePol.map((t) => t.gdpHat ?? 1),
      sliceSq.map((t) => t.gdpHat ?? 1),
      { color: sparkColorFor(gdpCls), ariaLabel: `GDP trajectory ${sqTagShort}` },
    );
    const gdpTag = Number.isFinite(st.gdp) ? money(st.gdp) : sqTagShort;
    const gdpB = cmp
      ? compareChipHtml("gdp", formatSignedPct(relDelta(cmp.st.gdpHat ?? 1, cmp.sq?.gdpHat ?? 1), 1), cmp.label)
      : "";
    const gdpHeadTag = gdpB
      || (shockBaseDelta !== null
        ? `<span class="es-shock-base-tag" data-shock-baseline title="External shock impact on Status Quo baseline GDP">Shock on baseline: ${esc(formatSignedPct(shockBaseDelta, 1))}</span>`
        : hasShock
          ? `${esc(gdpTag)} \u00b7 (same shock)`
          : esc(gdpTag));

    // 2. Today (Median & Q1; Paper vs Shortage-Adjusted side-by-side when shortage > 0.005)
    const shortage = readShortage(st);
    const todayMedVsSq = relDelta(st.todayMed ?? 1, sq?.todayMed ?? 1);
    const paperMedVsSq = relDelta(readPaperMed(st), sq?.todayMed ?? 1);
    const todayQ1VsSq = relDelta(st.todayQ1 ?? 1, sq?.todayQ1 ?? 1);
    const todayCls = deltaClass(todayMedVsSq, 0.001);
    const q1Cls = deltaClass(todayQ1VsSq, 0.001);
    const showPaperSplit = shortage > SHORTAGE_SPLIT_THRESHOLD;
    const todaySpark = renderSparklineSvg(
      slicePol.map((t) => t.todayMed ?? 1),
      sliceSq.map((t) => t.todayMed ?? 1),
      { color: sparkColorFor(showPaperSplit && todayMedVsSq < -0.005 ? "danger" : todayCls), ariaLabel: `Today median purchasing power ${sqTagShort}` },
    );
    const todayB = cmp
      ? compareChipHtml("today", formatSignedPct(relDelta(cmp.st.todayMed ?? 1, cmp.sq?.todayMed ?? 1), 1), cmp.label)
      : "";

    const todayValHtml = showPaperSplit
      ? `<div class="es-paper-split" data-paper-split>` +
          `<span class="es-paper-col paper"><small>Paper</small><strong>${esc(formatSignedPct(paperMedVsSq, 1))}</strong></span>` +
          `<span class="es-paper-sep" aria-hidden="true">\u2192</span>` +
          `<span class="es-paper-col real"><small>Real</small><strong>${esc(formatSignedPct(todayMedVsSq, 1))}</strong></span>` +
        `</div>`
      : `<span class="es-card-val ${todayCls}">${esc(formatSignedPct(todayMedVsSq, 1))}</span>`;

    // 3. Tomorrow (side-by-side with Today) + 3-factor breakdown
    const tmrwVsSq = relDelta(st.tomorrow ?? 1, sq?.tomorrow ?? 1);
    const tmrwCls = deltaClass(tmrwVsSq, 0.001);
    const tp = st.tomorrowParts || { potentialOutput: 1, debtFactor: 1, stabilityFactor: 1 };
    const sqTp = sq?.tomorrowParts || { potentialOutput: 1, debtFactor: 1, stabilityFactor: 1 };
    const potVsSq = relDelta(tp.potentialOutput ?? 1, sqTp.potentialOutput ?? 1);
    const potCls = deltaClass(potVsSq, 0.002);
    const debtF = Number.isFinite(tp.debtFactor) ? tp.debtFactor : 1;
    const stabF = Number.isFinite(tp.stabilityFactor) ? tp.stabilityFactor : 1;
    const debtFCls = debtF < 0.92 ? "neg" : debtF > 0.99 ? "pos" : "";
    const stabFCls = stabF < 0.94 ? "neg" : stabF > 0.99 ? "pos" : "";
    const tmrwTitle =
      `Tomorrow = Potential Output (${(tp.potentialOutput ?? 1).toFixed(3)}, ${formatSignedPct(potVsSq, 1)} ${sqTagShort}) ` +
      `x Debt Factor (${debtF.toFixed(2)}x) x Stability Factor (${stabF.toFixed(2)}x)`;
    const tmrwSpark = renderSparklineSvg(
      slicePol.map((t) => t.tomorrow ?? 1),
      sliceSq.map((t) => t.tomorrow ?? 1),
      { color: sparkColorFor(tmrwCls), ariaLabel: `Tomorrow sustainability index ${sqTagShort}` },
    );
    const tmrwB = cmp
      ? compareChipHtml("tomorrow", formatSignedPct(relDelta(cmp.st.tomorrow ?? 1, cmp.sq?.tomorrow ?? 1), 1), cmp.label)
      : "";

    // 4. Inflation (Market vs Official when price controls bite + inflation_spiral event tag)
    const inflMkt = readInflationMkt(st);
    const inflOff = readInflationOff(st);
    const sqInfl = readInflationMkt(sq);
    const hasInflEvent = activeEventSet.has("inflation_spiral");
    const inflCls = (hasInflEvent || inflMkt >= 0.08) ? "danger" : inflMkt >= 0.045 ? "warn" : "";
    const hasPriceGap = Math.abs(inflMkt - inflOff) > 0.002;
    const inflSub = hasPriceGap
      ? `Official <b>${esc((inflOff * 100).toFixed(1))}%</b> (capped) \u00b7 SQ ${esc((sqInfl * 100).toFixed(1))}%`
      : `${esc(sqTagShort)} <b class="${deltaClass(inflMkt - sqInfl, 0.002, true)}">${esc(fmtPp(inflMkt - sqInfl, 1))}</b>` +
        (Number.isFinite(st.policyRate) ? ` \u00b7 Rate ${(st.policyRate * 100).toFixed(1)}%` : "");
    const inflSpark = renderSparklineSvg(
      slicePol.map((t) => readInflationMkt(t)),
      sliceSq.map((t) => readInflationMkt(t)),
      { color: sparkColorFor(inflCls || "pos"), ariaLabel: `Inflation trajectory ${sqTagShort}` },
    );
    const inflB = cmp
      ? compareChipHtml("inflation", `${(readInflationMkt(cmp.st) * 100).toFixed(1)}%`, cmp.label)
      : "";
    const inflHeadTag = inflB
      || (hasInflEvent
        ? `<span class="es-evt-tag danger" data-card-event="inflation_spiral">Unanchored</span>`
        : (hasPriceGap ? "Market CPI" : "Annual"));

    // 5. Debt / GDP + Deficit readout + live registry threshold & bond_stress event tag
    const debtGdp = Number.isFinite(st.debtGdp) ? st.debtGdp : 0.998;
    const sqDebt = Number.isFinite(sq?.debtGdp) ? sq.debtGdp : debtGdp;
    const debtDiff = debtGdp - sqDebt;
    const hasBondEvent = activeEventSet.has("bond_stress");
    const debtCls = (hasBondEvent || debtGdp >= debtStressThresh)
      ? "danger"
      : debtDiff > 0.08
        ? "neg"
        : debtDiff < -0.05
          ? "pos"
          : "";
    const defGdp = Number.isFinite(st.deficitGdp) ? st.deficitGdp : 0.052;
    const defLabel = defGdp >= 0
      ? `Deficit <b class="${defGdp > 0.09 ? "neg" : ""}">${esc((defGdp * 100).toFixed(1))}%</b> GDP`
      : `Surplus <b class="pos">${esc((-defGdp * 100).toFixed(1))}%</b> GDP`;
    const debtSpark = renderSparklineSvg(
      slicePol.map((t) => t.debtGdp ?? 1),
      sliceSq.map((t) => t.debtGdp ?? 1),
      { color: sparkColorFor(debtCls), ariaLabel: `Debt to GDP ratio ${sqTagShort}` },
    );
    const debtB = cmp
      ? compareChipHtml("debt", `${Math.round((Number.isFinite(cmp.st.debtGdp) ? cmp.st.debtGdp : 0.998) * 100)}%`, cmp.label)
      : "";
    const debtHeadTag = debtB
      || (hasBondEvent
        ? `<span class="es-evt-tag danger" data-card-event="bond_stress">Bond Stress</span>`
        : esc(hasShock ? `SQ (same shock) ${fmtPp(debtDiff, 0)}` : `SQ ${fmtPp(debtDiff, 0)}`));

    // 6. Shortages (amber / brick alert + acute_rationing / housing_crunch event tags)
    const hasRationEvent = activeEventSet.has("acute_rationing");
    const hasHousingEvent = activeEventSet.has("housing_crunch");
    const shortDanger = hasRationEvent || shortage >= 0.10;
    const shortWarn = !shortDanger && (hasHousingEvent || shortage > SHORTAGE_SPLIT_THRESHOLD);
    const shortCardCls = shortDanger ? " es-card-danger" : shortWarn ? " es-card-warn" : "";
    const shortValCls = shortDanger ? "danger" : shortWarn ? "warn" : "";
    const shortStatus = shortDanger
      ? "Severe rationing & queues"
      : hasHousingEvent && shortage <= SHORTAGE_SPLIT_THRESHOLD
        ? "Housing affordability squeeze"
        : shortWarn
          ? "Queues & rationing forming"
          : "None \u00b7 markets clearing";
    const shortSpark = renderSparklineSvg(
      slicePol.map((t) => readShortage(t)),
      sliceSq.map((t) => readShortage(t)),
      { color: sparkColorFor(shortValCls || "pos"), minRange: 0.05, ariaLabel: `Shortage index ${sqTagShort}` },
    );
    const shortB = cmp
      ? compareChipHtml("shortage", `${(readShortage(cmp.st) * 100).toFixed(1)}%`, cmp.label)
      : "";
    const shortHeadTag = shortB
      || (hasRationEvent
        ? `<span class="es-evt-tag danger" data-card-event="acute_rationing">Acute Rationing</span>`
        : hasHousingEvent
          ? `<span class="es-evt-tag warn" data-card-event="housing_crunch">Housing Squeeze</span>`
          : (shortDanger ? "ALERT" : shortWarn ? "ACTIVE" : "Clear"));

    metricsGridEl.innerHTML =
      `<div class="es-card" data-card="gdp" title="Real GDP ${esc(sqTagShort)} (${esc(gdpTag)}). Exact identity: GDP = (GDP/hr) x (Total Hours).">` +
        `<div class="es-card-head"><span class="es-card-lbl">GDP vs SQ</span><span class="es-card-tag">${gdpHeadTag}</span></div>` +
        `<div class="es-card-main"><span class="es-card-val ${gdpCls}">${esc(formatSignedPct(gdpVsSq, 1))}</span><span class="es-spark-wrap">${gdpSpark}</span></div>` +
        `<div class="es-card-sub" title="GDP/hr and Total Hours ${esc(sqTagShort)}">GDP/hr <b class="${deltaClass(prodVsSq, 0.001)}">${esc(formatSignedPct(prodVsSq, 1))}</b> \u00b7 Hours <b class="${deltaClass(hrsVsSq, 0.001)}">${esc(formatSignedPct(hrsVsSq, 1))}</b></div>` +
      `</div>` +

      `<div class="es-card${showPaperSplit ? " es-card-warn" : ""}" data-card="today" title="Real Median & Bottom 20% cash purchasing power ${esc(sqTagShort)}${showPaperSplit ? " (Paper vs Shortage-Adjusted)" : ""}">` +
        `<div class="es-card-head"><span class="es-card-lbl">Today</span><span class="es-card-tag">${todayB || (showPaperSplit ? "Paper vs Real" : (hasShock ? "Median vs SQ (same shock)" : "Median vs SQ"))}</span></div>` +
        `<div class="es-card-main">${todayValHtml}<span class="es-spark-wrap">${todaySpark}</span></div>` +
        `<div class="es-card-sub">Bottom 20% Q1 <b class="${q1Cls}">${esc(formatSignedPct(todayQ1VsSq, 1))}</b></div>` +
      `</div>` +

      `<div class="es-card" data-card="tomorrow" title="${esc(tmrwTitle)}">` +
        `<div class="es-card-head"><span class="es-card-lbl">Tomorrow</span><span class="es-card-tag">${tmrwB || (hasShock ? "vs SQ (same shock)" : "Sustainability")}</span></div>` +
        `<div class="es-card-main"><span class="es-card-val ${tmrwCls}">${esc(formatSignedPct(tmrwVsSq, 1))}</span><span class="es-spark-wrap">${tmrwSpark}</span></div>` +
        `<div class="es-tmrw-parts">` +
          `<span class="es-factor-chip" data-tmrw-pot title="Potential Output per capita ${esc(sqTagShort)}">Pot <b class="${potCls}">${esc(formatSignedPct(potVsSq, 0))}</b></span>` +
          `<span class="es-factor-chip" data-tmrw-debt title="Debt overhang discount factor">Debt <b class="${debtFCls}">${debtF.toFixed(2)}\u00d7</b></span>` +
          `<span class="es-factor-chip" data-tmrw-stab title="Inflation & repressed-gap stability factor">Stab <b class="${stabFCls}">${stabF.toFixed(2)}\u00d7</b></span>` +
        `</div>` +
      `</div>` +

      `<div class="es-card${inflCls === "danger" ? " es-card-danger" : inflCls === "warn" ? " es-card-warn" : ""}" data-card="inflation" title="Market-clearing annual inflation (4-quarter average) ${esc(sqTagShort)}">` +
        `<div class="es-card-head"><span class="es-card-lbl">Inflation</span><span class="es-card-tag">${inflHeadTag}</span></div>` +
        `<div class="es-card-main"><span class="es-card-val ${inflCls}">${esc((inflMkt * 100).toFixed(1))}%</span><span class="es-spark-wrap">${inflSpark}</span></div>` +
        `<div class="es-card-sub">${inflSub}</div>` +
      `</div>` +

      `<div class="es-card${hasBondEvent ? " es-card-danger" : ""}" data-card="debt" title="Public Debt to GDP and endogenous annual fiscal deficit">` +
        `<div class="es-card-head"><span class="es-card-lbl">Debt / GDP</span><span class="es-card-tag">${debtHeadTag}</span></div>` +
        `<div class="es-card-main"><span class="es-card-val ${debtCls}">${Math.round(debtGdp * 100)}%</span><span class="es-spark-wrap">${debtSpark}</span></div>` +
        `<div class="es-card-sub">${defLabel}</div>` +
      `</div>` +

      `<div class="es-card${shortCardCls}" data-card="shortage" title="Rationing & queue severity from administrative price ceilings and rent freezes">` +
        `<div class="es-card-head"><span class="es-card-lbl">Shortages</span><span class="es-card-tag">${shortHeadTag}</span></div>` +
        `<div class="es-card-main"><span class="es-card-val ${shortValCls}">${esc((shortage * 100).toFixed(1))}%</span><span class="es-spark-wrap">${shortSpark}</span></div>` +
        `<div class="es-card-sub">${esc(shortStatus)}</div>` +
      `</div>`;
  }

  function renderPipeline(st, shockBaseDelta = null, showShockChipHere = false) {
    const items = Array.isArray(st?.pipeline) ? st.pipeline : [];
    const shockChipHtml = showShockChipHere && shockBaseDelta !== null
      ? `<span class="es-pipe-chip mixed es-shock-base-chip" data-shock-baseline title="External shock impact on Status Quo baseline GDP">Shock on baseline: ${esc(formatSignedPct(shockBaseDelta, 1))}</span>`
      : "";
    if (!items.length && !shockChipHtml) {
      pipelineEl.innerHTML = `<span class="es-pipe-k">Pipeline</span><span class="es-pipe-empty">No delayed effects in transit</span>`;
      return;
    }
    pipelineEl.innerHTML =
      `<span class="es-pipe-k">Pipeline</span>` +
      shockChipHtml +
      items
        .map((it) => {
          const tone = it.tone === "positive" || it.tone === "negative" || it.tone === "mixed" ? it.tone : "mixed";
          return `<span class="es-pipe-chip ${tone}" data-pipe-id="${esc(it.id || "")}">${esc(formatPipelineLabel(it))}</span>`;
        })
        .join("");
  }

  function renderTurnReport(st, turnIdx, presetLabel, councilLines = null) {
    const validCouncil = Array.isArray(councilLines)
      ? councilLines.filter((item) => item && typeof item.text === "string" && item.text.trim()).slice(0, 3)
      : [];

    if (validCouncil.length > 0) {
      const clickable = typeof onOpenAdvisor === "function";
      reportEl.innerHTML = `<ul class="es-report-list">${validCouncil
        .map((item) => {
          const advId = String(item.advisorId || "economy");
          const meta = COUNCIL_EMBLEM_META[advId] || {
            id: advId,
            role: item.role || "Advisor",
            color: "#c9a43a",
            dark: "#3a2c08",
          };
          const role = item.role || meta.role;
          const svg = emblem(meta, 18);
          const isEvent = item.isEvent === true;
          const liCls = isEvent ? "es-council-line es-event-onset" : "es-council-line";
          const evtAttr = isEvent && item.eventId ? ` data-event-id="${esc(item.eventId)}"` : "";
          const evtPill = isEvent ? `<span class="es-event-pill" aria-hidden="true">EVENT</span>` : "";

          if (clickable) {
            return `<li class="${liCls}" data-council-advisor="${esc(meta.id)}"${evtAttr}>` +
              `<button type="button" class="es-council-btn es-council-row-btn" data-advisor-id="${esc(meta.id)}" title="Open ${esc(role)} Advisor: ${esc(item.text)}" aria-label="Open ${esc(role)} Advisor: ${esc(item.text)}">` +
                `<span class="es-council-emblem" aria-hidden="true">${svg}</span>` +
                evtPill +
                `<span class="es-council-text">${esc(item.text)}</span>` +
              `</button>` +
            `</li>`;
          }
          return `<li class="${liCls}" data-council-advisor="${esc(meta.id)}"${evtAttr} title="${esc(`${role}: ${item.text}`)}">` +
            `<span class="es-council-emblem" title="${esc(role)}" aria-hidden="true">${svg}</span>` +
            evtPill +
            `<span class="es-council-text">${esc(item.text)}</span>` +
          `</li>`;
        })
        .join("")}</ul>`;
      return;
    }

    const lines = readTurnReport(st);
    const displayLines = lines.length
      ? lines
      : turnIdx === 0
        ? [
            `${BASELINE_YEAR} baseline active (${presetLabel}). Open Civics to choose a regime or adjust fiscal/trade rates.`,
            `Press Step +1 Yr or Play 10 Yrs to compare Active Policy against Same-Year Status Quo.`,
          ]
        : [`Year ${st?.year ?? BASELINE_YEAR + turnIdx}: Tracking close to Same-Year Status Quo across all eight channels.`];

    reportEl.innerHTML = `<ul class="es-report-list">${displayLines
      .slice(0, 3)
      .map((line) => `<li title="${esc(line)}">${esc(line)}</li>`)
      .join("")}</ul>`;
  }

  /**
   * Update the HUD and 4-mode Waterfall/Shapley/Events drawer from a Trajectory + turn +
   * RegionalSnapshot + v0.5 Scenario Lab / Federalism / Events metadata.
   * Gracefully handles Turn 0, null/empty states, or partial snapshots.
   */
  function update(state = null) {
    lastState = state;
    const traj = state?.trajectory || null;
    const turns = Array.isArray(traj?.turns) ? traj.turns : [];
    const sqTurns = Array.isArray(traj?.sqTurns) ? traj.sqTurns : [];
    const maxTurn = Math.max(0, turns.length - 1);
    const requestedTurn = Number.isFinite(state?.turn) ? state.turn : maxTurn;
    const turnIdx = turns.length ? Math.max(0, Math.min(maxTurn, requestedTurn)) : Math.max(0, requestedTurn);
    const st = turns[turnIdx] || state?.turnState || null;
    const sq = sqTurns[turnIdx] || state?.sqTurnState || st || null;

    const presetId = state?.presetId ?? traj?.presetId ?? "status_quo";
    const presetLabel = regimeDisplayName(presetId);
    const year0 = turns[0]?.year ?? BASELINE_YEAR;
    const yearNow = st?.year ?? year0 + turnIdx;
    const horizon = Number.isFinite(traj?.horizon) ? traj.horizon : Math.max(10, maxTurn);
    const scrubMax = Math.max(horizon, maxTurn, turnIdx);
    const rulesCount = Math.max(0, Math.trunc(Number(state?.rulesCount ?? state?.simView?.rulesCount ?? 0) || 0));
    const isV1Legacy = Boolean(state?.isV1Legacy ?? state?.simView?.isV1Legacy ?? false);
    const isV2Legacy = Boolean(state?.isV2Legacy ?? state?.simView?.isV2Legacy ?? false);
    const compareView = state?.splitOpen === false ? null : (state?.compareView ?? null);

    const activeParams = state?.params ?? state?.activeParams ?? PARAMS_V3;
    const debtStressThresh = activeParams?.tmrw_debt_thresh2?.value ?? PARAMS_V3.tmrw_debt_thresh2.value;

    const shockSpec = normalizeShock(state?.shock ?? traj?.shock ?? state?.simView?.shock ?? null);
    const hasShock = shockSpec.id !== "none";
    const shockProfile = hasShock ? SHOCK_PROFILES[shockSpec.id] : null;
    const sqNoShockTurn = state?.sqNoShockTurn ?? traj?.sqNoShockTurns?.[turnIdx] ?? null;
    const shockBaseDelta = hasShock && sqNoShockTurn && sq?.gdpHat > 0 && sqNoShockTurn.gdpHat > 0
      ? relDelta(sq.gdpHat, sqNoShockTurn.gdpHat)
      : null;

    const stateOverrides = state?.stateOverrides ?? state?.simView?.stateOverrides ?? null;
    const rawOvCount = state?.stateOverrideCount ?? state?.simView?.stateOverrideCount;
    const stateOverrideCount = Number.isFinite(rawOvCount)
      ? Math.max(0, Math.trunc(rawOvCount))
      : (stateOverrides && typeof stateOverrides === "object" ? Object.keys(stateOverrides).length : 0);
    const fedScenarioId = state?.federalismScenarioId
      ?? state?.simView?.federalismScenarioId
      ?? (stateOverrideCount > 0 ? detectFederalismScenario(stateOverrides) : "none");

    const eventsSource = state?.events ?? traj?.events ?? state?.simView?.events ?? null;
    const activeEventSet = resolveActiveEventSet(state, turnIdx);

    currentTurn = turnIdx;
    currentHorizon = horizon;

    if (regimeNameEl) regimeNameEl.textContent = presetLabel;
    if (rulesBadgeEl) {
      rulesBadgeEl.hidden = rulesCount === 0;
      rulesBadgeEl.textContent = `Custom Rules (${rulesCount})`;
    }
    if (shockBadgeEl) {
      shockBadgeEl.hidden = !hasShock;
      if (hasShock && shockProfile) {
        const txt = `${shockProfile.short} \u00b7 Y${shockSpec.onset}`;
        shockBadgeEl.textContent = txt;
        shockBadgeEl.setAttribute("title", `${shockProfile.label} starting Turn ${shockSpec.onset} (${year0 + shockSpec.onset}) \u2014 click to change`);
      }
    }
    if (fedBadgeEl) {
      fedBadgeEl.hidden = stateOverrideCount === 0;
      if (stateOverrideCount > 0) {
        const txt = formatFederalismChipLabel(stateOverrideCount, fedScenarioId, stateOverrides);
        fedBadgeEl.textContent = txt;
        const scLabel = fedScenarioId && FEDERALISM_SCENARIOS[fedScenarioId]?.label;
        const tipPrefix = scLabel ? `${scLabel} (${stateOverrideCount} states)` : `${stateOverrideCount} ${stateOverrideCount === 1 ? "state" : "states"} with custom policy overrides`;
        fedBadgeEl.setAttribute("title", `${tipPrefix} \u2014 click to edit States`);
      }
    }
    if (v1BadgeEl) {
      v1BadgeEl.hidden = !isV1Legacy;
    }
    if (v2BadgeEl) {
      v2BadgeEl.hidden = !isV2Legacy || isV1Legacy;
    }
    if (yearBadgeEl) {
      const yearStr = turnIdx > 0 ? `${year0} \u2192 ${yearNow}` : `${yearNow}`;
      yearBadgeEl.innerHTML = `<b>${esc(yearStr)}</b><span class="es-year-turn">Turn ${turnIdx}/${horizon}</span>`;
    }
    if (backBtnEl) {
      setBtnDisabled(backBtnEl, turnIdx <= 0);
    }
    if (stepBtnEl) {
      setBtnDisabled(stepBtnEl, Boolean(turns.length && turnIdx >= horizon && horizon >= 20));
    }
    if (scrubberEl) {
      scrubberEl.setAttribute("max", String(scrubMax));
      scrubberEl.value = String(turnIdx);
      scrubberEl.setAttribute("aria-valuetext", `Year ${yearNow} (Turn ${turnIdx} of ${horizon})`);
    }
    if (scrubberMinEl) scrubberMinEl.textContent = String(year0);
    if (scrubberMaxEl) scrubberMaxEl.textContent = String(year0 + scrubMax);

    if (drawerLabelEl) {
      drawerLabelEl.textContent = activeEventSet.size > 0
        ? `Waterfall & Events (${activeEventSet.size})`
        : "Waterfall & Events";
    }

    if (typeof state?.playing === "boolean") setPlaying(state.playing);
    if (typeof state?.splitOpen === "boolean") setSplitOpen(state.splitOpen);
    else if (state && "compareView" in state) setSplitOpen(Boolean(compareView));
    if (state && "activeLens" in state) setLens(state.activeLens);
    else syncSplitButton();

    const hasCompare = Boolean(extractCompareStates(compareView, sq));

    renderMetrics(
      turns.length ? turns : (st ? [st] : []),
      sqTurns.length ? sqTurns : (sq ? [sq] : []),
      turns.length ? turnIdx : 0,
      compareView,
      {
        debtStressThresh,
        hasShock,
        shockBaseDelta,
        activeEventSet,
      },
    );
    renderPipeline(st, shockBaseDelta, hasCompare);
    renderTurnReport(st, turnIdx, presetLabel, state?.councilLines ?? null);

    const effIsStatusQuo = stateOverrideCount > 0 ? false : state?.isStatusQuo;

    lastDrawerPayload = {
      turnState: st,
      sqTurnState: sq,
      regional: state?.regional ?? null,
      year: yearNow,
      turn: turnIdx,
      presetId,
      presetLabel,
      isStatusQuo: effIsStatusQuo,
      shock: shockSpec,
      stateOverrides,
      stateOverrideCount,
      events: eventsSource,
      activeEvents: [...activeEventSet],
      shapley: state?.shapley,
      onRequestShapley: state?.onRequestShapley,
      onOpenBook: state?.onOpenBook ?? onOpenBook,
    };
    if (!drawer.el.hidden) {
      drawer.update(lastDrawerPayload);
      drawerDirty = false;
    } else {
      drawerDirty = true;
    }

    syncBodyMetrics();
  }

  const handleClick = (e) => {
    const advBtn = e.target?.closest?.("[data-advisor-id]");
    if (advBtn) {
      if (moreOpen) setMoreOpen(false);
      onOpenAdvisor?.(advBtn.dataset.advisorId);
      return;
    }
    const lensBtn = e.target?.closest?.("[data-lens]");
    if (lensBtn) {
      const id = lensBtn.dataset.lens;
      setLens(id);
      onLensChange?.(id);
      return;
    }
    const actBtn = e.target?.closest?.("[data-act]");
    if (!actBtn || actBtn.disabled) return;
    switch (actBtn.dataset.act) {
      case "back":
        if (currentTurn > 0) onSetTurn?.(currentTurn - 1);
        break;
      case "step":
        onStep?.();
        break;
      case "play":
        onPlayToggle?.();
        break;
      case "reset":
        onReset?.();
        break;
      case "civics":
        if (moreOpen) setMoreOpen(false);
        onOpenCivics?.();
        break;
      case "states":
        if (moreOpen) setMoreOpen(false);
        (lastState?.onOpenStatesTab || onOpenStatesTab || onOpenCivics)?.();
        break;
      case "gallery":
        if (moreOpen) setMoreOpen(false);
        (lastState?.onOpenGallery || onOpenGallery)?.();
        break;
      case "book":
        if (moreOpen) setMoreOpen(false);
        (lastState?.onOpenBook || onOpenBook)?.();
        break;
      case "split":
        if (activeLens !== "trade_exposure") {
          if (moreOpen) setMoreOpen(false);
          onToggleSplit?.();
        }
        break;
      case "share":
        if (moreOpen) setMoreOpen(false);
        onShare?.();
        break;
      case "close":
        if (moreOpen) setMoreOpen(false);
        onClose?.();
        break;
      case "drawer":
        toggleDrawer();
        break;
      case "more":
        toggleMore();
        break;
    }
  };

  const handleInput = (e) => {
    const inp = e.target?.closest?.("[data-turn-scrubber]");
    if (!inp) return;
    const target = Math.trunc(Number(inp.value));
    if (Number.isFinite(target)) {
      onSetTurn?.(Math.max(0, Math.min(Math.max(20, currentHorizon), target)));
    }
  };

  shell.addEventListener("click", handleClick);
  shell.addEventListener("input", handleInput);

  function mount(parent = typeof document !== "undefined" ? document.body : null) {
    if (parent && !parent.contains?.(root)) parent.appendChild(root);
    root.hidden = false;
    syncBodyMetrics();
  }

  function show() {
    root.hidden = false;
    syncBodyMetrics();
  }

  function hide() {
    if (moreOpen) {
      moreOpen = false;
      root.classList?.remove?.("is-more-open");
      if (moreBtnEl) moreBtnEl.setAttribute("aria-expanded", "false");
    }
    root.hidden = true;
    syncBodyMetrics();
  }

  function destroy() {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    shell.removeEventListener("click", handleClick);
    shell.removeEventListener("input", handleInput);
    drawer.destroy();
    root.remove?.();
    if (typeof document !== "undefined" && document.body) {
      document.body.classList?.remove?.("econsim-open");
    }
  }

  // Render initial clean empty/Turn-0 layout immediately.
  update(null);

  return {
    el: root,
    drawer,
    akhiMobileSlot: akhiMobileSlotEl,
    mount,
    show,
    hide,
    update,
    setLens,
    setPlaying,
    setSplitOpen,
    setDrawerOpen,
    toggleDrawer,
    setMoreOpen,
    toggleMore,
    get isVisible() { return !root.hidden; },
    get isDrawerOpen() { return drawerOpen; },
    get isMoreOpen() { return moreOpen; },
    get isSplitOpen() { return splitOpen; },
    get activeLens() { return activeLens; },
    get lastState() { return lastState; },
    destroy,
  };
}
