// Simulated Place Card for the quick city & state panel (#city-panel).
// Listens to the Wave 0 `panel:render` CustomEvent on #city-panel and `app.on("sim")` / `app.on("compare")`,
// inserting or patching ONE `.cp-section.es-place` section under `.cp-head` strictly in place
// (text nodes & control values only, never re-calling showPanel so scrollTop never jumps during Play).
// Zero Explore impact when app.state.simView == null.

import { compact, dollars, int, money, pct } from "../../format.js";
import { MODEL_VERSION } from "../../sim/types.js";
import {
  CIVICS,
  STATE_ARCHETYPES,
  STATE_TAX_DELTA_RANGE,
  SHOCK_PROFILES,
} from "../../sim/params.js";
import { normalizeStateOverrides } from "../../sim/presets.js";

const CSS_HREF = new URL("../../../css/econsim-place.css", import.meta.url).href;
const SHORTAGE_CHIP_MIN = 0.02;
const SHORTAGE_SEVERE = 0.15;
const MAX_METRO_STATE_CHIPS = 4;

const TAX_MIN_PP = Math.round(STATE_TAX_DELTA_RANGE.min * 100);
const TAX_MAX_PP = Math.round(STATE_TAX_DELTA_RANGE.max * 100);

const HOUSING_LABEL_BY_ID = Object.freeze(
  Object.fromEntries(CIVICS.housing.options.map((o) => [o.id, o.label])),
);
const LABOUR_LABEL_BY_ID = Object.freeze(
  Object.fromEntries(CIVICS.labour.options.map((o) => [o.id, o.label])),
);
const HOUSING_SHORT_BY_ID = Object.freeze({
  by_right_abundance: "By-Right",
  status_quo_zoning: "SQ Zoning",
  exclusionary_zoning: "Restrictive Zoning",
  rent_freeze_alloc: "Rent Freeze",
});
const LABOUR_SHORT_BY_ID = Object.freeze({
  flexible_market: "At-Will",
  collective_bargaining: "Sectoral Barg.",
  rigid_mandates: "Strict Job Prot.",
});

const SECTOR_SHORT = Object.freeze({
  agriculture: "Agriculture",
  mining: "Mining",
  construction: "Construction",
  manufacturing: "Manufacturing",
  wholesale: "Wholesale",
  retail: "Retail",
  transportation: "Logistics",
  utilities: "Utilities",
  information: "Information",
  finance: "Finance",
  real_estate: "Real estate",
  professional: "Professional",
  management: "Management",
  admin: "Admin services",
  education: "Education",
  health: "Health care",
  arts: "Arts",
  accommodation: "Hospitality",
  other: "Other services",
  government: "Government",
  public_admin: "Government",
});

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

function fmtTaxDeltaPp(taxDelta) {
  const pp = Math.round((Number.isFinite(taxDelta) ? taxDelta : 0) * 100);
  if (pp === 0) return "0 pp";
  return `${pp > 0 ? "+" : "\u2212"}${Math.abs(pp)} pp`;
}

function fmtSignedMig(v) {
  if (v == null || !Number.isFinite(v)) return "\u2013";
  if (Math.abs(v) < 50) return "0/yr";
  return `${v >= 0 ? "+" : "\u2212"}${compact(Math.abs(v))}/yr`;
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

function largestRemainderPercents(shares) {
  const raw = shares.map((s) => Math.max(0, Number(s.share) || 0) * 100);
  const floors = raw.map((v) => Math.floor(v));
  let rem = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, b) => (b.frac - a.frac) || (a.i - b.i));
  for (let k = 0; k < order.length && rem > 0; k++) {
    floors[order[k].i] += 1;
    rem -= 1;
  }
  return floors;
}

/**
 * Format honest area-share disclosure for cross-state metros:
 * e.g. `"State policy mix: NJ 55% · NY 45% (by mapped area)"`.
 * Returns `""` for single-state metros.
 */
export function formatCrossStateMixLine(stateShares) {
  if (!Array.isArray(stateShares) || stateShares.length <= 1) return "";
  const valid = stateShares.filter((s) => s && typeof s.abbr === "string" && Number.isFinite(s.share) && s.share > 0);
  if (valid.length <= 1) return "";
  const pcts = largestRemainderPercents(valid);
  const parts = valid.map((s, i) => `${s.abbr} ${pcts[i]}%`);
  return `State policy mix: ${parts.join(" \u00b7 ")} (by mapped area)`;
}

/** Format one concise read-only chip string for an overridden state inside a metro. */
export function formatStateOverrideChipText(abbr, ov) {
  if (!abbr || !ov) return "";
  const parts = [];
  if (Number.isFinite(ov.taxDelta) && Math.abs(ov.taxDelta) >= 0.005) {
    parts.push(fmtTaxDeltaPp(ov.taxDelta));
  }
  if (ov.housing) {
    parts.push(HOUSING_SHORT_BY_ID[ov.housing] || HOUSING_LABEL_BY_ID[ov.housing] || ov.housing);
  }
  if (ov.labour) {
    parts.push(LABOUR_SHORT_BY_ID[ov.labour] || LABOUR_LABEL_BY_ID[ov.labour] || ov.labour);
  }
  return parts.length ? `${abbr}: ${parts.join(" \u00b7 ")}` : "";
}

function getNormalizedOverrides(simView) {
  const raw =
    simView?.stateOverrides ??
    simView?.regional?.statePolicySummary?.overrides ??
    null;
  return normalizeStateOverrides(raw);
}

function resolveMuniSpreadBps(simView, micro) {
  const raw = Number.isFinite(micro?.muniSpread)
    ? micro.muniSpread
    : (Number.isInteger(micro?.idx) ? simView?.regional?.stateMuniSpread?.[micro.idx] : null);
  return Number.isFinite(raw) && raw > 1e-6 ? Math.round(raw * 10000) : 0;
}

function isStateFiscalSqueezeActive(simView, abbr) {
  if (!abbr || !simView) return false;
  const list = Array.isArray(simView.events)
    ? simView.events
    : (Array.isArray(simView.events?.all) ? simView.events.all : null);
  if (!list) return false;
  return list.some(
    (e) => e && e.id === "state_fiscal_squeeze" && e.stateAbbr === abbr && e.status === "active",
  );
}

function resolveStateAbbr(app, simView, targetIdx, micro, detail) {
  if (typeof micro?.abbr === "string" && micro.abbr) return micro.abbr;
  const regSt = Number.isInteger(targetIdx) ? simView?.regional?.states?.[targetIdx] : null;
  if (typeof regSt?.abbr === "string" && regSt.abbr) return regSt.abbr;
  const dataSt = Number.isInteger(targetIdx) ? app?.data?.states?.[targetIdx] : null;
  if (typeof dataSt?.abbr === "string" && dataSt.abbr) return dataSt.abbr;
  const geoSt = Number.isInteger(targetIdx) ? app?.w?.raw?.states?.[targetIdx] : null;
  if (typeof geoSt?.abbr === "string" && geoSt.abbr) return geoSt.abbr;
  if (typeof detail?.data?.abbr === "string" && detail.data.abbr) return detail.data.abbr;
  if (typeof detail?.data?.sub === "string") {
    const m = detail.data.sub.match(/^([A-Z]{2})\b/);
    if (m) return m[1];
  }
  return "";
}

function resolveCityStateShares(simView, micro, targetCity) {
  if (Array.isArray(micro?.stateShares) && micro.stateShares.length > 0) return micro.stateShares;
  const regCity = targetCity?.id != null ? simView?.regional?.cityById?.get?.(String(targetCity.id)) : null;
  if (Array.isArray(regCity?.stateShares) && regCity.stateShares.length > 0) return regCity.stateShares;
  if (Number.isInteger(micro?.idx) && Array.isArray(simView?.baseline?.regional?.cityStateShares?.[micro.idx])) {
    return simView.baseline.regional.cityStateShares[micro.idx];
  }
  return [];
}

/**
 * Resolve a state's index by FIPS first (never trusting a potentially misaligned array index),
 * falling back to app.state.selectedState only when no FIPS is available.
 */
export function resolveStateIndexByFips(app, detail = null) {
  const dataStates = app?.data?.states || [];
  const geoStates = app?.w?.raw?.states || dataStates;
  const selIdx = app?.state?.selectedState;

  let fips = detail?.data?.fips ?? null;
  if (!fips && typeof detail?.data?.sub === "string") {
    const m = detail.data.sub.match(/FIPS\s+(\d{1,2})/i);
    if (m) fips = m[1];
  }
  if (!fips && Number.isInteger(selIdx) && selIdx >= 0) {
    fips = geoStates[selIdx]?.fips ?? dataStates[selIdx]?.fips ?? null;
  }

  if (fips != null) {
    const want = String(fips).padStart(2, "0");
    const regStates = app?.state?.simView?.regional?.states;
    if (Array.isArray(regStates)) {
      const ri = regStates.findIndex((s) => s && String(s.fips ?? "").padStart(2, "0") === want);
      if (ri >= 0) return ri;
    }
    const di = dataStates.findIndex((s) => s && String(s.fips ?? "").padStart(2, "0") === want);
    if (di >= 0) return di;
    const gi = geoStates.findIndex((s) => s && String(s.fips ?? "").padStart(2, "0") === want);
    if (gi >= 0) return gi;
  }
  return Number.isInteger(selIdx) && selIdx >= 0 ? selIdx : -1;
}

function resolvePlaceMicro(simView, kind, target) {
  if (!simView || target == null) return null;
  if (kind === "city") {
    const micro = typeof simView.cityMicro === "function" ? simView.cityMicro(target) : null;
    if (micro) return micro;
    const basic = typeof simView.city === "function" ? simView.city(target) : null;
    if (!basic) return null;
    return {
      gdp: basic.gdp ?? null,
      gdpVsSq: basic.gdpVsSq ?? basic.growth ?? null,
      population: basic.population ?? null,
      employed: null,
      unemployment: null,
      median_income: null,
      median_rent: null,
      home_value: null,
      rent_burden: null,
      net_migration: null,
      net_migration_rate: null,
      shortage: basic.shortage ?? 0,
      vsSq: { gdp: basic.gdpVsSq ?? basic.growth ?? null },
      sectors: [],
    };
  }
  if (kind === "state") {
    const micro = typeof simView.stateMicro === "function" ? simView.stateMicro(target) : null;
    if (micro) return micro;
    const basic = typeof simView.state === "function" ? simView.state(target) : null;
    if (!basic) return null;
    return {
      abbr: basic.abbr ?? "",
      idx: basic.idx ?? target,
      gdp: basic.gdp ?? null,
      gdpVsSq: basic.gdpVsSq ?? null,
      population: basic.population ?? null,
      employed: null,
      unemployment: null,
      median_income: null,
      median_rent: null,
      home_value: null,
      rent_burden: null,
      net_migration: null,
      net_migration_rate: null,
      shortage: basic.shortage ?? 0,
      vsSq: { gdp: basic.gdpVsSq ?? null },
      sectors: [],
    };
  }
  return null;
}

function topSectorMovers(micro, limit = 3) {
  if (!Array.isArray(micro?.sectors)) return [];
  return micro.sectors
    .filter((s) => s && s.disclosed !== false && Number.isFinite(s.gdpVsSq) && Math.abs(s.gdpVsSq) >= 0.001)
    .sort((a, b) => Math.abs(b.gdpVsSq) - Math.abs(a.gdpVsSq))
    .slice(0, limit);
}

function makeEl(doc, tag, cls, text = "") {
  const el = doc.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

const SINGLE_STATS = [
  { id: "gdp", label: "GDP", fmt: money, deltaKey: "gdp", kind: "pct", good: true },
  { id: "population", label: "Population", fmt: int, deltaKey: "population", kind: "pct", good: null },
  { id: "employed", label: "Employed", fmt: int, deltaKey: null, kind: null, good: null },
  { id: "unemployment", label: "Unemployment", fmt: (x) => pct(x), deltaKey: "unemploymentPp", kind: "pp", good: false },
  { id: "median_income", label: "Median income", fmt: dollars, deltaKey: "median_income", kind: "pct", good: true },
  { id: "median_rent", label: "Median rent / mo", fmt: dollars, deltaKey: "median_rent", kind: "pct", good: false },
  { id: "home_value", label: "Home value", fmt: dollars, deltaKey: "home_value", kind: "pct", good: null },
  { id: "rent_burden", label: "Rent \u00f7 income", fmt: (x) => pct(x), deltaKey: "rentBurdenPp", kind: "pp", good: false },
];

const COMPARE_ROWS = [
  { id: "gdpVsSq", label: "GDP vs SQ", read: (m) => m?.gdpVsSq ?? m?.vsSq?.gdp ?? null, fmt: (v) => fmtSignedPct(v, 1), tone: (v) => deltaTone(v, true) },
  { id: "population", label: "Population", read: (m) => m?.population ?? null, fmt: (v) => (v == null ? "\u2013" : compact(v)), tone: () => "" },
  { id: "unemployment", label: "Unemployment", read: (m) => m?.unemployment ?? null, fmt: (v) => (v == null ? "\u2013" : pct(v)), tone: (v, m) => deltaTone(m?.vsSq?.unemploymentPp, false, 0.001) },
  { id: "median_income", label: "Median income", read: (m) => m?.median_income ?? null, fmt: (v) => (v == null ? "\u2013" : dollars(v)), tone: (_v, m) => deltaTone(m?.vsSq?.median_income, true) },
  { id: "median_rent", label: "Rent / mo", read: (m) => m?.median_rent ?? null, fmt: (v) => (v == null ? "\u2013" : dollars(v)), tone: (_v, m) => deltaTone(m?.vsSq?.median_rent, false) },
  { id: "shortage", label: "Shortage", read: (m) => m?.shortage ?? null, fmt: (v) => (v == null || !Number.isFinite(v) ? "\u2013" : `${Math.round(v * 100)}%`), tone: (v) => (v >= SHORTAGE_SEVERE ? "neg" : v > SHORTAGE_CHIP_MIN ? "warn" : "") },
  { id: "net_migration", label: "Net mig / yr", read: (m) => m?.net_migration ?? null, fmt: (v) => fmtSignedMig(v), tone: (v) => deltaTone(v, null, 50) },
];

function syncArchetypeHighlights(refs) {
  const taxDelta = (Number(refs.spTaxInput.value) || 0) / 100;
  const housing = refs.spHousingSel.value || null;
  const labour = refs.spLabourSel.value || null;
  for (const item of refs.spArchBtns) {
    const ov = item.override;
    const match = Math.abs((ov.taxDelta || 0) - taxDelta) < 1e-6
      && (ov.housing || null) === housing
      && (ov.labour || null) === labour;
    item.btn.classList.toggle("active", match);
    item.btn.setAttribute("aria-pressed", String(match));
  }
}

function setExpanderDraft(refs, ov) {
  const taxPp = ov && Number.isFinite(ov.taxDelta) ? Math.round(ov.taxDelta * 100) : 0;
  const clampedPp = Math.max(TAX_MIN_PP, Math.min(TAX_MAX_PP, taxPp));
  refs.spTaxInput.value = String(clampedPp);
  refs.spTaxVal.textContent = fmtTaxDeltaPp(clampedPp / 100);
  refs.spHousingSel.value = ov?.housing || "";
  refs.spLabourSel.value = ov?.labour || "";
  syncArchetypeHighlights(refs);
}

function buildSingleCard(doc, opts = {}) {
  const sec = makeEl(doc, "section", "cp-section es-place");
  sec.dataset.mode = "single";
  const refs = {
    mode: "single",
    stats: {},
    movers: [],
    spArchBtns: [],
    cityMixChips: [],
    currentStateAbbr: "",
    spExpanded: false,
    draftDirty: false,
  };

  refs.title = makeEl(doc, "h3");
  refs.sub = makeEl(doc, "div", "es-place-sub");
  refs.sub.hidden = true;
  sec.appendChild(refs.title);
  sec.appendChild(refs.sub);

  const chips = makeEl(doc, "div", "es-place-chips");
  refs.chipGdp = makeEl(doc, "span", "es-chip");
  refs.chipUnemp = makeEl(doc, "span", "es-chip");
  refs.chipShortage = makeEl(doc, "span", "es-chip");
  refs.chipMig = makeEl(doc, "span", "es-chip");
  refs.chipSqueeze = makeEl(doc, "span", "es-chip es-chip-danger", "State Fiscal Squeeze");
  refs.chipSqueeze.hidden = true;
  refs.chipMuni = makeEl(doc, "span", "es-chip es-chip-warn");
  refs.chipMuni.hidden = true;
  chips.appendChild(refs.chipGdp);
  chips.appendChild(refs.chipUnemp);
  chips.appendChild(refs.chipShortage);
  chips.appendChild(refs.chipMig);
  chips.appendChild(refs.chipSqueeze);
  chips.appendChild(refs.chipMuni);
  sec.appendChild(chips);

  // --- State Policy Row + Collapsible Expander (built once, shown strictly on state cards) ---
  refs.statePolicyWrap = makeEl(doc, "div", "es-state-pol");
  refs.statePolicyWrap.hidden = true;

  const spBar = makeEl(doc, "div", "es-sp-bar");
  spBar.appendChild(makeEl(doc, "span", "es-sp-lbl", "State policy"));
  const spActs = makeEl(doc, "div", "es-sp-acts");

  refs.allStatesBtn = makeEl(doc, "button", "es-sp-all", "All states \u203a");
  refs.allStatesBtn.type = "button";
  refs.allStatesBtn.setAttribute("data-sp-all", "");
  refs.allStatesBtn.hidden = typeof opts.onOpenStatesTab !== "function";
  refs.allStatesBtn.addEventListener("click", () => opts.onOpenStatesTab?.());
  spActs.appendChild(refs.allStatesBtn);

  refs.spToggleBtn = makeEl(doc, "button", "es-sp-toggle", "Set state policy");
  refs.spToggleBtn.type = "button";
  refs.spToggleBtn.setAttribute("data-sp-toggle", "");
  refs.spToggleBtn.setAttribute("aria-expanded", "false");
  spActs.appendChild(refs.spToggleBtn);
  spBar.appendChild(spActs);
  refs.statePolicyWrap.appendChild(spBar);

  refs.spSummary = makeEl(doc, "div", "es-sp-summary");
  refs.spFollowText = makeEl(doc, "span", "es-sp-follow", "Following national policy");
  refs.spChipTax = makeEl(doc, "span", "es-chip es-chip-fed");
  refs.spChipTax.hidden = true;
  refs.spChipHousing = makeEl(doc, "span", "es-chip es-chip-fed");
  refs.spChipHousing.hidden = true;
  refs.spChipLabour = makeEl(doc, "span", "es-chip es-chip-fed");
  refs.spChipLabour.hidden = true;
  refs.spSummary.appendChild(refs.spFollowText);
  refs.spSummary.appendChild(refs.spChipTax);
  refs.spSummary.appendChild(refs.spChipHousing);
  refs.spSummary.appendChild(refs.spChipLabour);
  refs.statePolicyWrap.appendChild(refs.spSummary);

  refs.spExpander = makeEl(doc, "div", "es-sp-exp");
  refs.spExpander.setAttribute("data-sp-expander", "");
  refs.spExpander.hidden = true;

  refs.spExpander.appendChild(
    makeEl(doc, "p", "es-sp-note", "Changes from this state's 2025 baseline (auto-balanced state budget; run-constant)."),
  );

  const archRow = makeEl(doc, "div", "es-sp-archs");
  for (const arch of Object.values(STATE_ARCHETYPES)) {
    const ab = makeEl(doc, "button", "es-sp-arch", arch.label);
    ab.type = "button";
    ab.dataset.arch = arch.id;
    ab.setAttribute("data-arch", arch.id);
    ab.setAttribute("aria-pressed", "false");
    ab.title = arch.summary;
    ab.addEventListener("click", () => {
      refs.draftDirty = true;
      setExpanderDraft(refs, arch.override);
    });
    archRow.appendChild(ab);
    refs.spArchBtns.push({ id: arch.id, override: arch.override, btn: ab });
  }
  refs.spExpander.appendChild(archRow);

  const controls = makeEl(doc, "div", "es-sp-controls");

  // Control 1: Tax Δ (-6..+8 pp)
  const taxField = makeEl(doc, "label", "es-sp-field");
  const taxTop = makeEl(doc, "span", "es-sp-fhead");
  taxTop.appendChild(makeEl(doc, "span", "", "Tax \u0394"));
  refs.spTaxVal = makeEl(doc, "b", "es-sp-fval", "0 pp");
  taxTop.appendChild(refs.spTaxVal);
  refs.spTaxInput = makeEl(doc, "input", "es-sp-range");
  refs.spTaxInput.type = "range";
  refs.spTaxInput.min = String(TAX_MIN_PP);
  refs.spTaxInput.max = String(TAX_MAX_PP);
  refs.spTaxInput.step = "1";
  refs.spTaxInput.value = "0";
  refs.spTaxInput.setAttribute("min", String(TAX_MIN_PP));
  refs.spTaxInput.setAttribute("max", String(TAX_MAX_PP));
  refs.spTaxInput.setAttribute("step", "1");
  refs.spTaxInput.setAttribute("data-sp-tax", "");
  const onTaxChange = () => {
    const pp = Number(refs.spTaxInput.value) || 0;
    refs.spTaxVal.textContent = fmtTaxDeltaPp(pp / 100);
    refs.draftDirty = true;
    syncArchetypeHighlights(refs);
  };
  refs.spTaxInput.addEventListener("input", onTaxChange);
  refs.spTaxInput.addEventListener("change", onTaxChange);
  taxField.appendChild(taxTop);
  taxField.appendChild(refs.spTaxInput);
  controls.appendChild(taxField);

  // Control 2: Housing civic select
  const housField = makeEl(doc, "label", "es-sp-field");
  housField.appendChild(makeEl(doc, "span", "es-sp-fhead", "Housing"));
  refs.spHousingSel = makeEl(doc, "select", "es-sp-select");
  refs.spHousingSel.setAttribute("data-sp-housing", "");
  const hDefault = makeEl(doc, "option", "", "Follow national");
  hDefault.value = "";
  refs.spHousingSel.appendChild(hDefault);
  for (const opt of CIVICS.housing.options) {
    const o = makeEl(doc, "option", "", opt.label);
    o.value = opt.id;
    refs.spHousingSel.appendChild(o);
  }
  refs.spHousingSel.value = "";
  refs.spHousingSel.addEventListener("change", () => {
    refs.draftDirty = true;
    syncArchetypeHighlights(refs);
  });
  housField.appendChild(refs.spHousingSel);
  controls.appendChild(housField);

  // Control 3: Labour civic select
  const labField = makeEl(doc, "label", "es-sp-field");
  labField.appendChild(makeEl(doc, "span", "es-sp-fhead", "Labour"));
  refs.spLabourSel = makeEl(doc, "select", "es-sp-select");
  refs.spLabourSel.setAttribute("data-sp-labour", "");
  const lDefault = makeEl(doc, "option", "", "Follow national");
  lDefault.value = "";
  refs.spLabourSel.appendChild(lDefault);
  for (const opt of CIVICS.labour.options) {
    const o = makeEl(doc, "option", "", opt.label);
    o.value = opt.id;
    refs.spLabourSel.appendChild(o);
  }
  refs.spLabourSel.value = "";
  refs.spLabourSel.addEventListener("change", () => {
    refs.draftDirty = true;
    syncArchetypeHighlights(refs);
  });
  labField.appendChild(refs.spLabourSel);
  controls.appendChild(labField);

  refs.spExpander.appendChild(controls);

  const btnRow = makeEl(doc, "div", "es-sp-btns");
  refs.spApplyBtn = makeEl(doc, "button", "es-sp-apply", "Apply");
  refs.spApplyBtn.type = "button";
  refs.spApplyBtn.setAttribute("data-sp-apply", "");
  refs.spResetBtn = makeEl(doc, "button", "es-sp-reset", "Reset");
  refs.spResetBtn.type = "button";
  refs.spResetBtn.setAttribute("data-sp-reset", "");
  btnRow.appendChild(refs.spApplyBtn);
  btnRow.appendChild(refs.spResetBtn);
  refs.spExpander.appendChild(btnRow);

  refs.spToggleBtn.addEventListener("click", () => {
    refs.spExpanded = !refs.spExpanded;
    refs.spExpander.hidden = !refs.spExpanded;
    refs.spToggleBtn.setAttribute("aria-expanded", String(refs.spExpanded));
  });

  refs.spApplyBtn.addEventListener("click", () => {
    if (!refs.currentStateAbbr) return;
    const taxPp = Number(refs.spTaxInput.value) || 0;
    const taxDelta = taxPp === 0 ? 0 : Number((taxPp / 100).toFixed(2));
    const housing = refs.spHousingSel.value || null;
    const labour = refs.spLabourSel.value || null;
    const isNeutral = taxDelta === 0 && housing === null && labour === null;
    refs.draftDirty = false;
    opts.onSetStateOverride?.(refs.currentStateAbbr, isNeutral ? null : { taxDelta, housing, labour });
  });

  refs.spResetBtn.addEventListener("click", () => {
    if (!refs.currentStateAbbr) return;
    refs.draftDirty = false;
    setExpanderDraft(refs, null);
    opts.onSetStateOverride?.(refs.currentStateAbbr, null);
  });

  refs.statePolicyWrap.appendChild(refs.spExpander);
  sec.appendChild(refs.statePolicyWrap);

  // --- City Cross-State Mix + Read-Only Overridden State Chips (built once, shown strictly on city cards) ---
  refs.cityMixWrap = makeEl(doc, "div", "es-city-mix");
  refs.cityMixWrap.hidden = true;
  refs.cityMixLine = makeEl(doc, "div", "es-city-mix-line");
  refs.cityMixLine.hidden = true;
  refs.cityMixWrap.appendChild(refs.cityMixLine);

  refs.cityMixChipsWrap = makeEl(doc, "div", "es-city-mix-chips");
  refs.cityMixChipsWrap.hidden = true;
  for (let i = 0; i < MAX_METRO_STATE_CHIPS; i++) {
    const c = makeEl(doc, "span", "es-chip es-chip-fed");
    c.hidden = true;
    refs.cityMixChipsWrap.appendChild(c);
    refs.cityMixChips.push(c);
  }
  refs.cityMixWrap.appendChild(refs.cityMixChipsWrap);
  sec.appendChild(refs.cityMixWrap);

  // --- 8-stat grid ---
  const grid = makeEl(doc, "div", "es-place-grid");
  for (const s of SINGLE_STATS) {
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
    refs.stats[s.id] = { b, d, spec: s };
  }
  sec.appendChild(grid);

  refs.moversWrap = makeEl(doc, "div", "es-place-movers");
  refs.moversWrap.appendChild(makeEl(doc, "div", "es-place-mh", "Top sector movers vs SQ"));
  for (let i = 0; i < 3; i++) {
    const row = makeEl(doc, "div", "es-place-mrow");
    const name = makeEl(doc, "span", "es-mn");
    const val = makeEl(doc, "span", "es-mv");
    row.appendChild(name);
    row.appendChild(val);
    row.hidden = true;
    refs.moversWrap.appendChild(row);
    refs.movers.push({ row, name, val });
  }
  refs.moversWrap.hidden = true;
  sec.appendChild(refs.moversWrap);

  sec._esRefs = refs;
  return sec;
}

function buildCompareCard(doc) {
  const sec = makeEl(doc, "section", "cp-section es-place");
  sec.dataset.mode = "compare";
  const refs = { mode: "compare", rows: {} };

  refs.title = makeEl(doc, "h3");
  sec.appendChild(refs.title);

  const head = makeEl(doc, "div", "es-cmp-head");
  head.appendChild(makeEl(doc, "span", "", "Metric"));
  refs.colA = makeEl(doc, "span", "", "Regime A");
  refs.colB = makeEl(doc, "span", "", "Regime B");
  head.appendChild(refs.colA);
  head.appendChild(refs.colB);
  sec.appendChild(head);

  for (const r of COMPARE_ROWS) {
    const row = makeEl(doc, "div", "es-cmp-row");
    row.appendChild(makeEl(doc, "span", "es-cl", r.label));
    const valA = makeEl(doc, "span", "", "\u2013");
    const valB = makeEl(doc, "span", "", "\u2013");
    row.appendChild(valA);
    row.appendChild(valB);
    sec.appendChild(row);
    refs.rows[r.id] = { valA, valB, spec: r };
  }

  sec._esRefs = refs;
  return sec;
}

function patchSingleCard(sec, simView, micro, nationMicro, ctx = {}) {
  const refs = sec._esRefs;
  const { kind, stateAbbr = "", stateShares = [], opts = {} } = ctx;
  const regime = simView.presetLabel || simView.presetId || "Simulation";
  const modelVer = simView.modelVersion || MODEL_VERSION;
  refs.title.textContent = `Simulated \u00b7 ${simView.year} \u00b7 ${regime}`;

  const subParts = [];
  if (simView.rulesCount > 0) subParts.push(`Custom Rules (${simView.rulesCount})`);
  if (simView.isV1Legacy) subParts.push(`v1 link \u00b7 ${modelVer}`);
  else if (simView.isV2Legacy) subParts.push(`v2 link \u00b7 ${modelVer}`);
  if (simView.shock && simView.shock.id && simView.shock.id !== "none") {
    const sh = SHOCK_PROFILES[simView.shock.id];
    const onset = simView.shock.onset ?? simView.shock.onsetTurn ?? sh?.defaultOnsetTurn ?? 2;
    subParts.push(`${sh?.short || simView.shock.id} (Y${onset})`);
  }
  if (nationMicro?.gdp != null) subParts.push(`US GDP ${money(nationMicro.gdp)}`);
  refs.sub.textContent = subParts.join(" \u00b7 ");
  refs.sub.hidden = subParts.length === 0;

  const gdpVsSq = micro.vsSq?.gdp ?? micro.gdpVsSq ?? null;
  refs.chipGdp.textContent = `${fmtSignedPct(gdpVsSq, 1)} vs SQ`;
  refs.chipGdp.className = chipTone(gdpVsSq, true, 0.001);
  refs.chipGdp.hidden = gdpVsSq == null || !Number.isFinite(gdpVsSq);

  const uPp = micro.vsSq?.unemploymentPp ?? null;
  refs.chipUnemp.textContent = `Unemp ${fmtSignedPp(uPp, 1)} vs SQ`;
  refs.chipUnemp.className = chipTone(uPp, false, 0.0005);
  refs.chipUnemp.hidden = uPp == null || !Number.isFinite(uPp) || Math.abs(uPp) < 0.0005;

  const shortage = Number.isFinite(micro.shortage) ? micro.shortage : 0;
  refs.chipShortage.textContent = `Shortage ${Math.round(shortage * 100)}%`;
  refs.chipShortage.className = shortage >= SHORTAGE_SEVERE ? "es-chip es-chip-danger" : "es-chip es-chip-warn";
  refs.chipShortage.hidden = !(shortage > SHORTAGE_CHIP_MIN);

  const mig = micro.net_migration;
  const showMig = Number.isFinite(mig) && (Math.abs(mig) >= 50 || Math.abs(micro.net_migration_rate ?? 0) >= 0.0005);
  refs.chipMig.textContent = `Net mig ${fmtSignedMig(mig)}`;
  refs.chipMig.className = "es-chip";
  refs.chipMig.hidden = !showMig;

  const overridesMap = getNormalizedOverrides(simView);

  if (kind === "state" && stateAbbr) {
    // State Fiscal Squeeze & Municipal spread chips
    const squeezeActive = isStateFiscalSqueezeActive(simView, stateAbbr);
    refs.chipSqueeze.hidden = !squeezeActive;
    const muniBps = resolveMuniSpreadBps(simView, micro);
    refs.chipMuni.textContent = `Muni spread +${muniBps} bps`;
    refs.chipMuni.hidden = !(muniBps > 0);

    // State Policy row & collapsible expander (patched strictly in place!)
    refs.statePolicyWrap.hidden = false;
    refs.cityMixWrap.hidden = true;
    refs.allStatesBtn.hidden = typeof opts.onOpenStatesTab !== "function";

    const activeOv = overridesMap[stateAbbr] || null;
    const hasOv = Boolean(activeOv);
    refs.spFollowText.hidden = hasOv;

    const showTax = hasOv && Number.isFinite(activeOv.taxDelta) && Math.abs(activeOv.taxDelta) >= 0.005;
    refs.spChipTax.textContent = showTax ? `Tax ${fmtTaxDeltaPp(activeOv.taxDelta)}` : "";
    refs.spChipTax.hidden = !showTax;

    const showHous = hasOv && Boolean(activeOv.housing);
    refs.spChipHousing.textContent = showHous ? (HOUSING_LABEL_BY_ID[activeOv.housing] || activeOv.housing) : "";
    refs.spChipHousing.hidden = !showHous;

    const showLab = hasOv && Boolean(activeOv.labour);
    refs.spChipLabour.textContent = showLab ? (LABOUR_LABEL_BY_ID[activeOv.labour] || activeOv.labour) : "";
    refs.spChipLabour.hidden = !showLab;

    if (refs.currentStateAbbr !== stateAbbr) {
      refs.currentStateAbbr = stateAbbr;
      refs.draftDirty = false;
      refs.spExpanded = false;
      refs.spExpander.hidden = true;
      refs.spToggleBtn.setAttribute("aria-expanded", "false");
      setExpanderDraft(refs, activeOv);
    } else if (!refs.draftDirty) {
      setExpanderDraft(refs, activeOv);
    }
  } else {
    refs.chipSqueeze.hidden = true;
    refs.chipMuni.hidden = true;
    refs.statePolicyWrap.hidden = true;
    refs.currentStateAbbr = "";

    // City cross-state policy mix + read-only overridden state chips
    const mixLine = kind === "city" ? formatCrossStateMixLine(stateShares) : "";
    const stateAbbrs = kind === "city"
      ? (stateShares.length > 0
        ? stateShares.map((s) => s.abbr)
        : (Array.isArray(micro.states) ? micro.states : []))
      : [];
    const seen = new Set();
    const ovChipTexts = [];
    for (const ab of stateAbbrs) {
      if (!ab || seen.has(ab)) continue;
      seen.add(ab);
      const ov = overridesMap[ab];
      if (!ov) continue;
      const txt = formatStateOverrideChipText(ab, ov);
      if (txt) ovChipTexts.push(txt);
    }

    const showCityMix = Boolean(mixLine) || ovChipTexts.length > 0;
    refs.cityMixWrap.hidden = !showCityMix;
    refs.cityMixLine.textContent = mixLine;
    refs.cityMixLine.hidden = !mixLine;
    refs.cityMixChipsWrap.hidden = ovChipTexts.length === 0;
    for (let i = 0; i < refs.cityMixChips.length; i++) {
      const slot = refs.cityMixChips[i];
      const txt = ovChipTexts[i] || "";
      slot.textContent = txt;
      slot.hidden = !txt;
    }
  }

  for (const s of SINGLE_STATS) {
    const slot = refs.stats[s.id];
    const v = micro[s.id];
    slot.b.textContent = v == null || !Number.isFinite(v) ? "\u2013" : s.fmt(v);

    const dv = s.deltaKey ? micro.vsSq?.[s.deltaKey] : null;
    if (dv == null || !Number.isFinite(dv) || v == null) {
      slot.d.textContent = "";
      slot.d.className = "es-place-delta";
    } else {
      slot.d.textContent = s.kind === "pp" ? fmtSignedPp(dv, 1) : fmtSignedPct(dv, 1);
      const tone = deltaTone(dv, s.good, s.kind === "pp" ? 0.0005 : 0.001);
      slot.d.className = tone ? `es-place-delta ${tone}` : "es-place-delta";
    }
  }

  const movers = topSectorMovers(micro, 3);
  refs.moversWrap.hidden = movers.length === 0;
  for (let i = 0; i < refs.movers.length; i++) {
    const mSlot = refs.movers[i];
    const item = movers[i];
    if (!item) {
      mSlot.row.hidden = true;
      continue;
    }
    mSlot.row.hidden = false;
    mSlot.name.textContent = SECTOR_SHORT[item.key] || item.key;
    mSlot.val.textContent = fmtSignedPct(item.gdpVsSq, 1);
    const tone = deltaTone(item.gdpVsSq, true, 0.001);
    mSlot.val.className = tone ? `es-mv ${tone}` : "es-mv";
  }
}

function patchCompareCard(sec, simViewA, microA, compare, microB) {
  const refs = sec._esRefs;
  const labelA = simViewA.presetLabel || simViewA.presetId || "Regime A";
  const labelB = compare.presetId === "uniform"
    ? "Uniform"
    : (compare.label || compare.simView?.presetLabel || compare.presetId || "Regime B");
  refs.title.textContent = `Simulated \u00b7 ${simViewA.year} \u00b7 A vs. B`;
  refs.colA.textContent = `A: ${labelA}`;
  refs.colB.textContent = `B: ${labelB}`;

  for (const r of COMPARE_ROWS) {
    const slot = refs.rows[r.id];
    const vA = r.read(microA);
    const vB = r.read(microB);
    slot.valA.textContent = r.fmt(vA);
    slot.valA.className = r.tone(vA, microA);
    slot.valB.textContent = r.fmt(vB);
    slot.valB.className = r.tone(vB, microB);
  }
}

function insertAfterHead(panel, sec) {
  const head = panel.querySelector?.(".cp-head");
  if (head && typeof head.insertAdjacentElement === "function") {
    head.insertAdjacentElement("afterend", sec);
  } else if (head && head.parentNode && typeof head.parentNode.insertBefore === "function") {
    head.parentNode.insertBefore(sec, head.nextSibling ?? null);
  } else if (typeof panel.appendChild === "function") {
    panel.appendChild(sec);
  }
}

/**
 * Install the live simulation Place Card observer on `#city-panel`.
 * Returns a cleanup function that unsubscribes all listeners and removes any injected `.es-place` node.
 *
 * @param {object} app
 * @param {{ onSetStateOverride?: (abbr: string, pkg: object|null) => void, onOpenStatesTab?: () => void }} [opts]
 * @returns {() => void}
 */
export function installPlaceCard(app, opts = {}) {
  injectCss();
  let lastDetail = null;

  const getPanel = () => app?.panels?.element || (typeof document !== "undefined" ? document.getElementById("city-panel") : null);

  function removeCard(panel) {
    const existing = panel?.querySelector?.(".es-place");
    if (existing) existing.remove();
  }

  function sync(detail = lastDetail) {
    const panel = detail?.el || getPanel();
    if (!panel) return;
    const simView = app?.state?.simView || null;
    if (!simView || panel.hidden) {
      removeCard(panel);
      return;
    }

    const kind = detail?.type || detail?.kind || panel.dataset?.kind || null;
    if (kind !== "city" && kind !== "state") {
      removeCard(panel);
      return;
    }

    const target = kind === "city"
      ? (detail?.data?.id && detail?.data?.population != null ? detail.data : app?.state?.selectedCity)
      : resolveStateIndexByFips(app, detail);

    if (kind === "city" && !target) { removeCard(panel); return; }
    if (kind === "state" && !(target >= 0)) { removeCard(panel); return; }

    const microA = resolvePlaceMicro(simView, kind, target);
    if (!microA) {
      removeCard(panel);
      return;
    }

    const compare = app?.state?.compare || null;
    const microB = compare?.simView ? resolvePlaceMicro(compare.simView, kind, target) : null;
    const wantMode = microB ? "compare" : "single";

    const doc = panel.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc) return;

    let card = panel.querySelector?.(".es-place") || null;
    if (card && card._esRefs?.mode !== wantMode) {
      card.remove();
      card = null;
    }
    if (!card) {
      card = wantMode === "compare" ? buildCompareCard(doc) : buildSingleCard(doc, opts);
      insertAfterHead(panel, card);
    }

    if (wantMode === "compare") {
      patchCompareCard(card, simView, microA, compare, microB);
    } else {
      const natMicro = typeof simView.nationMicro === "function" ? simView.nationMicro() : null;
      const stateAbbr = kind === "state" ? resolveStateAbbr(app, simView, target, microA, detail) : "";
      const stateShares = kind === "city" ? resolveCityStateShares(simView, microA, target) : [];
      patchSingleCard(card, simView, microA, natMicro, { kind, stateAbbr, stateShares, opts });
    }
  }

  const onPanelRender = (ev) => {
    lastDetail = ev?.detail || null;
    sync(lastDetail);
  };
  const onSim = () => sync(lastDetail);
  const onCompare = () => sync(lastDetail);

  const panel = getPanel();
  panel?.addEventListener?.("panel:render", onPanelRender);
  const offSim = typeof app?.on === "function" ? app.on("sim", onSim) : null;
  const offCompare = typeof app?.on === "function" ? app.on("compare", onCompare) : null;

  // Sync immediately if the panel is already open when installed.
  if (panel && !panel.hidden) sync();

  return () => {
    panel?.removeEventListener?.("panel:render", onPanelRender);
    offSim?.();
    offCompare?.();
    removeCard(getPanel());
  };
}
