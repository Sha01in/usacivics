// Off-map Alaska & Hawaii inset tiles (#econsim-akhi-row) prepended inside #minimap-wrap.
// Inherits #minimap-wrap position, z-index (11), and responsive/dock/City-View hide rules
// automatically with zero core edits. Built once, patched in place, removed cleanly on exit.

import { dollars, int, money, pct } from "../../format.js";
import { parseHex, rampColor, css } from "../../color.js";

const CSS_HREF = new URL("../../../css/econsim-place.css", import.meta.url).href;
const NEUTRAL_HEX = "#526273";
const FALLBACK_PARCHMENT = "#efe6d2";
const SHORTAGE_CHIP_MIN = 0.02;
const SHORTAGE_SEVERE = 0.15;

const STATE_NAMES = Object.freeze({
  AK: "Alaska",
  HI: "Hawaii",
});

const OFFMAP_NOTE = "Simulated jointly as off-map AK+HI unit \u00b7 Per-state overrides unavailable in v0.5";
const OVERSEAS_BASE_B = 159.3;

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

function resolveLensMetric(lens) {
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
 * Explicitly returns `{ value: null, text: "–", color: "#526273" }` on Trade Exposure or non-sim lenses.
 */
export function readAkHiLensReadout(entry, lens) {
  const metric = resolveLensMetric(lens);
  if (!entry || !metric || metric === "trade_exposure") {
    return { value: null, text: "\u2013", color: NEUTRAL_HEX, metric };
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
    return { value: null, text: "\u2013", color: NEUTRAL_HEX, metric };
  }

  let color = FALLBACK_PARCHMENT;
  const ramp = Array.isArray(lens.ramp) && lens.ramp.length >= 2 ? lens.ramp : null;
  const domain = Array.isArray(lens.domain) && lens.domain.length === 2 ? lens.domain : null;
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
  if (!simView) return { AK: null, HI: null, overseasGovGdp: null, source: "" };
  const split = simView.akHiSplit || simView.regional?.akHiSplit || simView.akHi || null;
  const baseOverseas = simView.baseline?.akHiSplit?.overseas_gov_gdp_usd
    ?? simView.baseline?.regional?.akHiSplit?.overseas_gov_gdp_usd
    ?? null;
  if (split && (split.AK || split.HI)) {
    return {
      AK: split.AK || null,
      HI: split.HI || null,
      overseasGovGdp: Number.isFinite(split.overseasGovGdp) ? split.overseasGovGdp : baseOverseas,
      source: typeof split.source === "string" ? split.source : "",
    };
  }
  const unit = simView.regional?.akHi || null;
  if (unit) {
    return {
      AK: { ...unit, abbr: "AK", name: "Alaska" },
      HI: { ...unit, abbr: "HI", name: "Hawaii" },
      overseasGovGdp: baseOverseas,
      source: "",
    };
  }
  return { AK: null, HI: null, overseasGovGdp: baseOverseas, source: "" };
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
 * Install the off-map AK & HI inset row inside `#minimap-wrap` for the active simulation session.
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

  const getWrap = () => app?.minimapWrap || (typeof document !== "undefined" ? document.getElementById("minimap-wrap") : null);

  function buildRoot(doc) {
    const row = makeEl(doc, "div", "es-akhi-row");
    row.id = "econsim-akhi-row";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "Off-map states: Alaska and Hawaii");

    const tiles = {};
    for (const code of ["AK", "HI"]) {
      const btn = makeEl(doc, "button", "es-akhi-tile");
      btn.type = "button";
      btn.dataset.akhi = code;
      btn.setAttribute("data-akhi", code);
      btn.setAttribute("aria-expanded", "false");
      btn.setAttribute("aria-label", `${STATE_NAMES[code]} (${code}) off-map simulation details`);

      const hex = makeEl(doc, "span", "es-akhi-hex");
      hex.setAttribute("aria-hidden", "true");
      const meta = makeEl(doc, "span", "es-akhi-meta");
      const top = makeEl(doc, "span", "es-akhi-top");
      const abbr = makeEl(doc, "b", "es-akhi-abbr", code);
      const val = makeEl(doc, "span", "es-akhi-val", "\u2013");
      const sub = makeEl(doc, "span", "es-akhi-sub", "off-map");

      top.appendChild(abbr);
      top.appendChild(val);
      meta.appendChild(top);
      meta.appendChild(sub);
      btn.appendChild(hex);
      btn.appendChild(meta);
      row.appendChild(btn);

      btn.addEventListener("click", (ev) => {
        ev?.stopPropagation?.();
        activeCode = activeCode === code ? null : code;
        sync();
      });

      tiles[code] = { btn, hex, val, sub };
    }

    // EconSim-owned compact detail popover anchored cleanly above the 2-tile row.
    const pop = makeEl(doc, "section", "es-akhi-pop panel");
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Off-map state projection");
    pop.hidden = true;
    pop.addEventListener("click", (ev) => ev?.stopPropagation?.());

    const head = makeEl(doc, "div", "es-akhi-pop-head");
    const titleWrap = makeEl(doc, "div", "es-akhi-pop-tw");
    const popTitle = makeEl(doc, "h4", "es-akhi-pop-title");
    const popSub = makeEl(doc, "div", "es-akhi-pop-sub");
    titleWrap.appendChild(popTitle);
    titleWrap.appendChild(popSub);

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

    const grid = makeEl(doc, "div", "es-place-grid es-akhi-grid");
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
      grid.appendChild(cell);
      stats[s.id] = { b, d, spec: s };
    }
    pop.appendChild(grid);

    const note = makeEl(doc, "p", "es-akhi-note", OFFMAP_NOTE);
    const overseasNote = makeEl(doc, "p", "es-akhi-note es-akhi-overseas", formatOverseasNote(null));
    pop.appendChild(note);
    pop.appendChild(overseasNote);
    row.appendChild(pop);

    refs = {
      tiles,
      pop,
      popTitle,
      popSub,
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
    const wrap = getWrap();
    if (!wrap) return null;
    if (root && root.parentNode === wrap) return root;
    const existing = wrap.querySelector?.("#econsim-akhi-row")
      ?? Array.from(wrap.children ?? []).find((c) => c?.id === "econsim-akhi-row");
    if (existing) existing.remove();
    const doc = wrap.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc) return null;
    root = buildRoot(doc);
    const first = wrap.firstChild ?? wrap.children?.[0] ?? null;
    if (first && typeof wrap.insertBefore === "function") {
      wrap.insertBefore(root, first);
    } else {
      wrap.appendChild(root);
    }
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
      slot.hex.style.backgroundColor = readout.color;
      slot.hex.style.setProperty?.("--akhi-col", readout.color);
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
  const onKeyDown = (ev) => {
    if (ev?.key === "Escape" && activeCode) {
      activeCode = null;
      sync();
    }
  };

  const offSim = typeof app?.on === "function" ? app.on("sim", onSim) : null;
  const offLens = typeof app?.on === "function" ? app.on("lens", onLens) : null;
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("keydown", onKeyDown);
  }

  sync();

  return () => {
    offSim?.();
    offLens?.();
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
