// Civ IV-inspired 5-Column National Civics & Policy Modal, State Policy Lab (Federalism),
// Scenario Lab External Shock Selector, and Interactive Model Book.
// Uses a capture-phase window keydown listener to close on Escape, trap Tab focus inside
// the open dialog, and swallow map hotkeys so core main.js never pans behind the modal.

import {
  PARAMS_V3,
  CIVICS,
  SLIDERS,
  PRESETS,
  MODEL_BOOK_DIALS,
  SHOCK_PROFILES,
  STATE_ARCHETYPES,
  FEDERALISM_SCENARIOS,
  STATE_TAX_DELTA_RANGE,
  withOverrides,
} from "../../sim/params.js";
import {
  clonePolicy as clonePolicyCore,
  detectPresetId,
  CIVIC_KEYS,
  normalizeStateOverrides,
  detectFederalismScenario,
} from "../../sim/presets.js";
import {
  MODEL_VERSION,
  BASELINE_YEAR,
  DEFAULT_SHOCK_ID,
  DEFAULT_SHOCK_ONSET,
  STATE_ABBRS,
} from "../../sim/types.js";
import { esc } from "../../format.js";
import { SIM_BRAND } from "./brand.js";
import { createModelBookDials } from "./dials.js";
import { createRobustnessPanel } from "./robustness.js";

const MINUS = "\u2212";
const SHOCK_ONSET_MIN = 1;
const SHOCK_ONSET_MAX = 9;

const STATE_NAMES = Object.freeze({
  AL: "Alabama", AR: "Arkansas", AZ: "Arizona", CA: "California", CO: "Colorado",
  CT: "Connecticut", DC: "District of Columbia", DE: "Delaware", FL: "Florida", GA: "Georgia",
  IA: "Iowa", ID: "Idaho", IL: "Illinois", IN: "Indiana", KS: "Kansas",
  KY: "Kentucky", LA: "Louisiana", MA: "Massachusetts", MD: "Maryland", ME: "Maine",
  MI: "Michigan", MN: "Minnesota", MO: "Missouri", MS: "Mississippi", MT: "Montana",
  NC: "North Carolina", ND: "North Dakota", NE: "Nebraska", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NV: "Nevada", NY: "New York", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota",
  TN: "Tennessee", TX: "Texas", UT: "Utah", VA: "Virginia", VT: "Vermont",
  WA: "Washington", WI: "Wisconsin", WV: "West Virginia", WY: "Wyoming",
});

// 2025 baseline fiscal anchors matching web/data/macro_baseline.json & engine.js Turn-0 deficit.
const PREVIEW_BASE = Object.freeze({
  labor_base: 0.54,
  corp_base: 0.11,
  consumption_base: 0.42,
  goods_import_base: 0.107,
  other_fixed_rev: 0.0661,
  other_fixed_gov_spending: 0.1035,
  avg_debt_coupon: 0.0326,
  debt_held_by_public: 0.998,
});

const DEFAULT_TURN0_DEFICIT_GDP = (() => {
  const b = PRESETS.status_quo.policy;
  const rev0 =
    PREVIEW_BASE.labor_base * b.labor_tax +
    PREVIEW_BASE.corp_base * b.corp_tax +
    PREVIEW_BASE.consumption_base * b.consumption_tax +
    PREVIEW_BASE.goods_import_base * b.tariff_rate +
    PREVIEW_BASE.other_fixed_rev;
  const outlays0 =
    b.transfers +
    b.public_invest +
    PREVIEW_BASE.other_fixed_gov_spending +
    PREVIEW_BASE.avg_debt_coupon * PREVIEW_BASE.debt_held_by_public;
  return outlays0 - rev0;
})();

const BOOK_GROUP_META = Object.freeze({
  growth: { title: "Growth, Capital & Public Investment", summary: "Frontier TFP growth, Solow private capital law, and Barro public infrastructure intensity." },
  demand: { title: "Short-Run Demand & Okun's Law", summary: "State-dependent fiscal multipliers, monetary real-rate stimulus, and cyclical unemployment." },
  labor: { title: "Labor Supply, Labour Civics & Quintile Purchasing Power", summary: "Extensive/intensive labor supply, labour bargaining & mandate institutions, transfer phase-outs, queue time loss, and inflation wage drag." },
  ownership: { title: "Ownership Civics & Soft-Budget Constraints", summary: "Target state-owned enterprise share, expropriation risk spreads, and allocative efficiency drag." },
  prices: { title: "Price Controls & Repressed Inflation", summary: "Administrative price ceilings, repressed price gap accumulation, rationing shortages, and inflation dispersion." },
  fiscal: { title: "Fiscal Accounts, Taxable-Income Elasticities & Debt", summary: "Laffer-concave tax bases, debt rollover, Laubach yield slope, and sovereign risk curvature." },
  money: { title: "Monetary Policy, Taylor Rule & Expectations", summary: "Central-bank independence, Taylor total-response coefficients, and deficit monetization pass-through." },
  trade: { title: "Rest-of-World Tariffs, Retaliation & Onshoring", summary: "Import pass-through, Armington substitution ramp, export RER offset, and domestic onshoring lag." },
  tomorrow: { title: "Forward Sustainability ('Tomorrow') Factors", summary: "Potential output per capita discounted by debt-overhang and inflation/repressed-gap stability." },
  regional: { title: "Regional Migration, Housing & Micro Indicators", summary: "Zero-sum domestic mobility, housing rent pressure, interest-rate capitalization, and sub-national Okun responses." },
  housing: { title: "Housing & Land-Use Civics and Geographic Supply Proxy", summary: "Permitting, zoning, and rent-freeze spatial TFP, shelter wedges, waitlist queues, and calibrated geographic supply constraints." },
  federalism: { title: "State-by-State Federalism & Interstate Reallocation", summary: "Per-state relative tax deltas, state housing/labour overrides, interstate business capital mobility, and municipal spreads." },
  shocks: { title: "Scenario Lab External Macro Shocks", summary: "Institutional interaction elasticities governing AI adoption, energy price-cap amplification, credit spreads, and supply-chain substitution." },
  events: { title: "Deterministic Threshold Stress Events (Hysteresis)", summary: "Pure trajectory-observer onset and hysteresis exit thresholds for macro and state stress alerts." },
});

export const BALANCED_CHANNELS = Object.freeze([
  {
    id: "demand",
    title: "1. Short-Run Aggregate Demand & Cyclical Dynamics",
    summary: "Expansionary fiscal or monetary stimulus lifts near-term output and Today when economic slack exists, before inflation and debt crowding out create delayed adjustment in later years. Rapid fiscal tightening produces a realistic short-run downturn.",
    equation: "gap' = clamp((1 - gap_reversion*dt)*gap + dt*Psi_slack(gap)*df - dt*mon_gap_sens*((i_pol - pi_e) - r_0*), gap_min, gap_max)",
  },
  {
    id: "public_capital",
    title: "2. Productive Public Capital & Basic R&D",
    summary: "Core infrastructure and public R&D carry genuine output elasticity (Barro interior optimum): cutting public investment below baseline erodes GDP per hour and Tomorrow, while rapid expansion faces diminishing congestion returns.",
    equation: "Kg_hat' = (1 - (depr_kg + g_bgp)*dt)*Kg_hat + (depr_kg + g_bgp)*dt*(s_pub / s_pub0)^pub_cap_concavity ; g_A += rd_spillover*ln(max(rd_pub_floor, s_pub) / s_pub0)",
  },
  {
    id: "labor_quintiles",
    title: "3. Labor Supply, Labour Civics & Quintile Today",
    summary: "Taxes, transfer phase-outs, and labour institutions shape structural NAIRU, reallocation TFP, and pre-tax wage compression separately from frontier technology. Cash disposable purchasing power is tracked separately for Median and Bottom 20% households, adjusted for inflation drag and rationing shortages.",
    equation: "gdpHat = gdpPerHourHat * totalHoursHat ; Today_q = (W_paper_q / W_paper_q0) * (1 - shortage_welfare_wt * S_t)",
  },
  {
    id: "ownership",
    title: "4. Ownership / SOE Misallocation & Soft Budgets",
    summary: "State ownership adjusts gradually toward civic targets with half-life soe_halflife_yr, while expropriation risk prices into private capital cost immediately. High SOE shares incur convex allocative drag and soft-budget Treasury subsidies.",
    equation: "Omega_own = (1 - soe_linear*theta - soe_quad*theta^2) / Omega_own(theta_0) ; s_SOE = soe_bailout_linear*theta + soe_bailout_quad*theta^2",
  },
  {
    id: "prices",
    title: "5. Price Controls, Repressed Inflation & Shortages",
    summary: "Administrative ceilings suppress official headline inflation but accumulate a repressed clearing-price gap, generating rationing shortages and supply loss across price-capped sectors.",
    equation: "Omega_price = (1 - beta_ctrl*d_t)^pc_supply_elas / (1 + infl_tfp_drag*max(0, pi_mkt - infl_drag_thresh)) ; S_t = beta_ctrl*(1 - (1 - d_t)^pc_shortage_elas)",
  },
  {
    id: "capital_fiscal",
    title: "6. Private Capital, Laffer Tax Bases & Debt Crowding Out",
    summary: "Tax revenues respond endogenously via taxable-income elasticities; deficits compound public debt and raise real 10-year yields, crowding out private investment and reducing Tomorrow's debt factor.",
    equation: "u_K = [r_real_10y + depr_k + pi_exprop + infl_usercost_risk*max(0, pi_mkt - infl_drag_thresh)] / (1 - corp_tax_deduct*tau_corp)",
  },
  {
    id: "money",
    title: "7. Monetary Policy, Taylor Rule & Deficit Monetization",
    summary: "An independent central bank anchors expectations near 2%. Sub-unity Taylor responses and Treasury-directed deficit monetization temporarily lower nominal rates before unanchoring inflation expectations.",
    equation: "i_pol = max(0, r_0* + pi* + Phi_pi*(pi_mkt - pi*) + phi_y*gap + bias) ; pi_mkt = pi_e + phillips_slope*gap + mon_infl_coeff*m_over + dPi_tariff",
  },
  {
    id: "trade",
    title: "8. RoW Tariffs, Retaliation & Time-to-Build Onshoring",
    summary: "Tariffs pass through into landed import costs, trigger foreign export retaliation and dollar appreciation, and only partially offset via gradual domestic onshoring.",
    equation: "P_M_hat = ((1 + tau_m)/(1 + tau_m0))^tariff_passthrough ; X_i_hat = [(1 + beta_retal_i*tau_x)*e_RER]^(-sigma_M(t))",
  },
]);

const DEFAULT_DISCLOSURES = Object.freeze([
  {
    id: "cash_today",
    title: "Cash Purchasing Power Scope",
    text: "Today measures real cash disposable purchasing power (wages net of labor/consumption taxes plus cash transfers); it excludes non-cash in-kind public services and values leisure at zero.",
  },
  {
    id: "price_caps_stylized",
    title: "Stylized Price-Control Magnitudes",
    text: "Price-cap shortage elasticities and ceilings are stylized for scenario legibility and do not model incumbent gains to buyers who successfully obtain capped goods without rationing.",
  },
  {
    id: "labor_adjustment",
    title: "Within-Period Labor Supply & Baseline Tables",
    text: "Labor supply responds within-period without multi-year habit lags; Tomorrow's 100% Debt/GDP discount threshold is a structural benchmark. 20-sector and 5-quintile baseline tables live in web/data/macro_baseline.json.",
  },
]);

const MAP_HOTKEYS = new Set([
  "l", "r", "/", "?", "+", "=", "-", "_", "w", "a", "s", "d",
]);
const NAV_KEYS = new Set([
  "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown",
]);
const FOCUSABLE_SELECTOR = "button, input, select, textarea, a[href], [tabindex]";

function isFormControl(target) {
  const tag = target?.tagName?.toUpperCase?.();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(target?.isContentEditable);
}

function isParamRegistry(obj) {
  return Boolean(
    obj
    && typeof obj === "object"
    && !(obj instanceof Map)
    && Object.hasOwn(obj, "alpha_k")
    && obj.alpha_k
    && typeof obj.alpha_k === "object"
    && typeof obj.alpha_k.value === "number",
  );
}

function resolveParams(paramsOrOverrides) {
  if (!paramsOrOverrides) return PARAMS_V3;
  if (isParamRegistry(paramsOrOverrides)) return paramsOrOverrides;
  return withOverrides(paramsOrOverrides, PARAMS_V3);
}

function extractOverridesFromParams(params) {
  const out = {};
  if (!isParamRegistry(params) || params === PARAMS_V3) return out;
  for (const dial of MODEL_BOOK_DIALS) {
    const spec = params[dial.key];
    if (spec && typeof spec.value === "number" && Math.abs(spec.value - dial.defaultValue) > 1e-12) {
      out[dial.key] = spec.value;
    }
  }
  return out;
}

function normalizeShockDraft(shock) {
  if (!shock) return { id: DEFAULT_SHOCK_ID, onsetTurn: 0, onset: 0 };
  const rawId = typeof shock === "string" ? shock : shock.id;
  if (!rawId || rawId === DEFAULT_SHOCK_ID || !Object.hasOwn(SHOCK_PROFILES, rawId)) {
    return { id: DEFAULT_SHOCK_ID, onsetTurn: 0, onset: 0 };
  }
  const rawOnset = typeof shock === "object"
    ? (shock.onsetTurn !== undefined ? shock.onsetTurn : shock.onset)
    : undefined;
  const fallback = SHOCK_PROFILES[rawId]?.defaultOnsetTurn || DEFAULT_SHOCK_ONSET;
  const onsetTurn = typeof rawOnset === "number" && Number.isFinite(rawOnset) && rawOnset >= 1
    ? Math.max(1, Math.min(20, Math.round(rawOnset)))
    : fallback;
  return { id: rawId, onsetTurn, onset: onsetTurn };
}

function normalizeTab(tab) {
  if (tab === "book") return "book";
  if (tab === "states") return "states";
  return "civics";
}

function isVisibleInModal(el, modal) {
  if (!el || el.disabled || el.hasAttribute?.("disabled")) return false;
  if (el.getAttribute?.("tabindex") === "-1") return false;
  let cur = el;
  while (cur && cur !== modal) {
    if (cur.hidden) return false;
    cur = cur.parentNode;
  }
  return true;
}

function getFocusableElements(modal) {
  const nodes = modal.querySelectorAll(FOCUSABLE_SELECTOR);
  const out = [];
  for (const node of nodes) {
    if (isVisibleInModal(node, modal)) out.push(node);
  }
  return out;
}

export function clonePolicy(policy) {
  const base = PRESETS.status_quo.policy;
  if (!policy || typeof policy !== "object") {
    return clonePolicyCore(base);
  }
  const merged = {};
  for (const col of CIVIC_KEYS) {
    merged[col] = policy[col] !== undefined ? policy[col] : base[col];
  }
  for (const s of SLIDERS) {
    const raw = policy[s.key];
    merged[s.key] = typeof raw === "number" && Number.isFinite(raw)
      ? Number(raw.toFixed(6))
      : base[s.key];
  }
  return clonePolicyCore(merged);
}

export function detectMatchingPreset(policy) {
  if (!policy || typeof policy !== "object") return "status_quo";
  return detectPresetId(clonePolicy(policy));
}

function fmtSliderVal(slider, value) {
  if (!Number.isFinite(value)) return "\u2013";
  return slider.format === "pct1"
    ? (value * 100).toFixed(1) + "%"
    : Math.round(value * 100) + "%";
}

function fmtPpDelta(delta, digits = 1) {
  const pp = delta * 100;
  if (Math.abs(pp) < 0.05) return "Baseline";
  const sign = pp > 0 ? "+" : MINUS;
  return `${sign}${Math.abs(pp).toFixed(digits)} pp`;
}

function fmtSignedPp(delta, digits = 1) {
  const pp = delta * 100;
  if (Math.abs(pp) < 0.05) return "0.0 pp";
  const sign = pp > 0 ? "+" : MINUS;
  return `${sign}${Math.abs(pp).toFixed(digits)} pp`;
}

function fmtStateTaxPp(delta) {
  const pp = Math.round((Number(delta) || 0) * 100);
  if (pp === 0) return "0 pp (baseline)";
  return `${pp > 0 ? "+" : MINUS}${Math.abs(pp)} pp`;
}

function fmtStateTaxShort(delta) {
  const pp = Math.round((Number(delta) || 0) * 100);
  if (pp === 0) return "0 pp";
  return `${pp > 0 ? "+" : MINUS}${Math.abs(pp)} pp`;
}

function civicParamVal(key, params = PARAMS_V3) {
  return params?.[key]?.value ?? PARAMS_V3[key]?.value ?? 0;
}

function civicLabel(colId, val) {
  if (!val) return "Follow national";
  const opt = CIVICS[colId]?.options?.find((o) => o.id === val);
  return opt ? opt.label : val;
}

export function civicOptionEffectLine(colId, opt, params = PARAMS_V3) {
  if (colId === "ownership") {
    const soe = Math.round(civicParamVal(opt.soeKey, params) * 100);
    const exprop = (civicParamVal(opt.expropKey, params) * 100).toFixed(1);
    return `Target SOE ${soe}% \u00b7 Exprop spread +${exprop}%`;
  }
  if (colId === "prices") {
    const chi = Math.round(civicParamVal(opt.chiKey, params) * 100);
    const beta = Math.round(civicParamVal(opt.betaKey, params) * 100);
    return chi === 0 ? "Market clearing \u00b7 0% basket capped" : `Cap bite ${chi}% \u00b7 ${beta}% CPI basket`;
  }
  if (colId === "money") {
    const pi = civicParamVal(opt.piKey, params).toFixed(2);
    const mon = Math.round(civicParamVal(opt.monKey, params) * 100);
    const dmon = Math.round(civicParamVal(opt.dmonKey, params) * 100);
    return mon === 0
      ? `Taylor \u03a6_\u03c0 ${pi} \u00b7 0% monetization`
      : `Taylor \u03a6_\u03c0 ${pi} \u00b7 Monetize ${mon}% (> ${dmon}% def)`;
  }
  if (colId === "labour") {
    const omega = civicParamVal(opt.omegaKey, params);
    const tfpDeltaPct = (omega - 1) * 100;
    const nairuPp = civicParamVal(opt.nairuKey, params) * 100;
    const compPct = Math.round(civicParamVal(opt.compKey, params) * 100);
    if (Math.abs(tfpDeltaPct) < 0.05 && Math.abs(nairuPp) < 0.05 && compPct === 0) {
      return "Baseline NAIRU \u00b7 0% TFP \u00b7 Wage comp 0%";
    }
    const nairuStr = `NAIRU +${nairuPp.toFixed(1)} pp`;
    const tfpStr = `TFP ${tfpDeltaPct < 0 ? MINUS : "+"}${Math.abs(tfpDeltaPct).toFixed(1)}%`;
    return `${nairuStr} \u00b7 ${tfpStr} \u00b7 Wage comp ${compPct}%`;
  }
  if (colId === "housing") {
    const omega = civicParamVal(opt.omegaKey, params);
    const tfpDeltaPct = (omega - 1) * 100;
    const shelterPct = civicParamVal(opt.shelterKey, params) * 100;
    const supPct = Math.round(civicParamVal(opt.supplyKey, params) * 100);
    if (Math.abs(tfpDeltaPct) < 0.05 && Math.abs(shelterPct) < 0.05 && supPct === 0) {
      return "Baseline zoning \u00b7 0% TFP \u00b7 0% shelter";
    }
    const tfpStr = `TFP ${tfpDeltaPct < 0 ? MINUS : "+"}${Math.abs(tfpDeltaPct).toFixed(1)}%`;
    const sheltStr = `Shelter ${shelterPct < 0 ? MINUS : "+"}${Math.abs(shelterPct).toFixed(1)}%`;
    const supStr = `Supply ${supPct < 0 ? MINUS : "+"}${Math.abs(supPct)}%`;
    return `${tfpStr} \u00b7 ${sheltStr} \u00b7 ${supStr}`;
  }
  return "";
}

function renderEffectLinesHtml(fxText) {
  const parts = String(fxText || "")
    .split(" \u00b7 ")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return "";
  return parts.map((part) => `<span class="es-civic-fx-line">${esc(part)}</span>`).join("");
}

/**
 * Compute an instant Year-1 behavioral fiscal preview for a draft PolicyPackage
 * relative to the engine's Turn-0 baseline deficit using the active `params` registry.
 *
 * @param {object} policy
 * @param {number|{ baselineDeficitGdp?: number, params?: object, overrides?: object }} [baselineDeficitOrOpts]
 * @param {object} [paramsOrOverrides]
 */
export function estimateFiscalPreview(
  policy,
  baselineDeficitOrOpts = DEFAULT_TURN0_DEFICIT_GDP,
  paramsOrOverrides = PARAMS_V3,
) {
  let baselineDeficitGdp = DEFAULT_TURN0_DEFICIT_GDP;
  let resolvedParamInput = paramsOrOverrides;

  if (baselineDeficitOrOpts && typeof baselineDeficitOrOpts === "object") {
    if (isParamRegistry(baselineDeficitOrOpts)) {
      resolvedParamInput = baselineDeficitOrOpts;
    } else {
      if (Number.isFinite(baselineDeficitOrOpts.baselineDeficitGdp)) {
        baselineDeficitGdp = baselineDeficitOrOpts.baselineDeficitGdp;
      }
      if (baselineDeficitOrOpts.params) {
        resolvedParamInput = baselineDeficitOrOpts.params;
      } else if (baselineDeficitOrOpts.overrides) {
        resolvedParamInput = baselineDeficitOrOpts.overrides;
      }
    }
  } else if (Number.isFinite(baselineDeficitOrOpts)) {
    baselineDeficitGdp = baselineDeficitOrOpts;
  }

  const P = resolveParams(resolvedParamInput);
  const p = clonePolicy(policy);
  const b = PRESETS.status_quo.policy;
  const baseDeficit = Number.isFinite(baselineDeficitGdp)
    ? baselineDeficitGdp
    : DEFAULT_TURN0_DEFICIT_GDP;

  const etiLaborAvoid =
    P.eti_labor_avoid?.value ??
    Math.max(0, P.eti_labor_total.value - P.labor_ext_elas.value);
  const etiL = etiLaborAvoid + P.labor_supply_total.value * 0.5;
  const etiK = P.eti_corp.value;
  const etiC = P.eti_cons.value;
  const pass = P.tariff_passthrough.value;
  const sigma = P.armington_sigma_sr.value;

  const revL = PREVIEW_BASE.labor_base * p.labor_tax * Math.pow((1 - p.labor_tax) / (1 - b.labor_tax), etiL);
  const revL0 = PREVIEW_BASE.labor_base * b.labor_tax;

  const revK = PREVIEW_BASE.corp_base * p.corp_tax * Math.pow((1 - p.corp_tax) / (1 - b.corp_tax), etiK);
  const revK0 = PREVIEW_BASE.corp_base * b.corp_tax;

  const revC = PREVIEW_BASE.consumption_base * p.consumption_tax * Math.pow((1 + b.consumption_tax) / (1 + p.consumption_tax), etiC);
  const revC0 = PREVIEW_BASE.consumption_base * b.consumption_tax;

  const pmHat = Math.pow((1 + p.tariff_rate) / (1 + b.tariff_rate), pass);
  const mHat = Math.pow(pmHat, -sigma);
  const revM = PREVIEW_BASE.goods_import_base * p.tariff_rate * mHat;
  const revM0 = PREVIEW_BASE.goods_import_base * b.tariff_rate;

  const revDelta = (revL - revL0) + (revK - revK0) + (revC - revC0) + (revM - revM0);

  const ownOpt = CIVICS.ownership.options.find((o) => o.id === p.ownership) || CIVICS.ownership.options[0];
  const theta = civicParamVal(ownOpt.soeKey, P);
  const theta0 = P.soe_target_private.value;
  const soeSub = (t) => P.soe_bailout_linear.value * t + P.soe_bailout_quad.value * t * t;
  const soeDelta = soeSub(theta) - soeSub(theta0);

  const outlayDelta = (p.transfers - b.transfers) + (p.public_invest - b.public_invest) + soeDelta;
  const deficitDelta = outlayDelta - revDelta;
  const estDeficitGdp = baseDeficit + deficitDelta;

  const moneyOpt = CIVICS.money.options.find((o) => o.id === p.money) || CIVICS.money.options[0];
  const monShare = civicParamVal(moneyOpt.monKey, P);
  const monThresh = civicParamVal(moneyOpt.dmonKey, P);
  const monetizedGdp = monShare > 0 ? monShare * Math.max(0, estDeficitGdp - monThresh) : 0;

  return {
    baseDeficitGdp: baseDeficit,
    estDeficitGdp,
    deficitDelta,
    revDelta,
    outlayDelta,
    soeDelta,
    monetizedGdp,
  };
}

function summarizeDiffs(draft, reference) {
  const changes = [];
  for (const [colId, col] of Object.entries(CIVICS)) {
    if (draft[colId] !== reference[colId]) {
      const opt = col.options.find((o) => o.id === draft[colId]);
      changes.push(`${col.label}: ${opt ? opt.label : draft[colId]}`);
    }
  }
  for (const s of SLIDERS) {
    if (Math.abs(draft[s.key] - reference[s.key]) > 1e-4) {
      changes.push(`${s.label} ${fmtSliderVal(s, draft[s.key])}`);
    }
  }
  return changes;
}

function buildFallbackShockProfiles() {
  return Object.values(SHOCK_PROFILES).map((pr) => {
    const tilts = Object.entries(pr.sectorTilts || {})
      .map(([sec, val]) => `${sec.replace(/_/g, " ")} ${val >= 0 ? "+" : MINUS}${Math.abs(Math.round(val * 100))}%`)
      .join(", ");
    return {
      id: pr.id,
      code: pr.code,
      label: pr.label,
      short: pr.short,
      basis: pr.basis || "assumption",
      years: pr.id === "none" ? "None (baseline)" : `Starts Yr ${pr.defaultOnsetTurn || 2} (${pr.rampQuarters}q/${pr.peakQuarters}q/${pr.tailQuarters}q)`,
      magnitude: pr.summary,
      sectorIncidenceText: tilts || "Uniform across all 20 sectors (0% tilt)",
      summary: pr.summary,
      note: pr.note,
    };
  });
}

function buildFallbackEventRules(P) {
  const pct = (k, fb) => `${Math.round(civicParamVal(k, P) * 100)}%`;
  const pct1 = (k, fb) => `${(civicParamVal(k, P) * 100).toFixed(1)}%`;
  const spct1 = (k, fb) => {
    const v = (P?.[k]?.value ?? fb) * 100;
    return `${v < 0 ? MINUS : "+"}${Math.abs(v).toFixed(1)}%`;
  };
  return [
    {
      id: "bond_stress",
      label: "Sovereign Bond Stress",
      advisorId: "economy",
      onsetCondition: `Debt/GDP >= ${pct("tmrw_debt_thresh2", 1.45)} and Deficit/GDP >= ${pct1("evt_bond_def_on", 0.08)}`,
      exitCondition: `Debt/GDP <= ${pct("evt_bond_debt_off", 1.38)} or Deficit/GDP <= ${pct1("evt_bond_def_off", 0.06)}`,
    },
    {
      id: "acute_rationing",
      label: "Acute Rationing",
      advisorId: "prosperity",
      onsetCondition: `Shortage Index >= ${pct1("evt_ration_on", 0.20)}`,
      exitCondition: `Shortage Index <= ${pct1("evt_ration_off", 0.14)}`,
    },
    {
      id: "inflation_spiral",
      label: "Unanchored Inflation",
      advisorId: "economy",
      onsetCondition: `Expected inflation >= ${pct1("evt_infl_on", 0.10)}`,
      exitCondition: `Expected inflation <= ${pct1("evt_infl_off", 0.07)}`,
    },
    {
      id: "housing_crunch",
      label: "Housing Affordability Squeeze",
      advisorId: "prosperity",
      onsetCondition: `National rent burden >= ${pct1("evt_hous_burden_on", 0.31)} or waitlist >= ${pct1("evt_hous_short_on", 0.06)}`,
      exitCondition: `National rent burden <= ${pct1("evt_hous_burden_off", 0.28)} and waitlist <= ${pct1("evt_hous_short_off", 0.03)}`,
    },
    {
      id: "state_fiscal_squeeze",
      label: "State Fiscal Squeeze",
      advisorId: "commerce",
      onsetCondition: `Overridden state relative GDP (vs national) <= ${spct1("evt_state_gdp_on", -0.06)} and annual net migration <= ${spct1("evt_state_mig_on", -0.004)}/yr`,
      exitCondition: `Overridden state relative GDP (vs national) >= ${spct1("evt_state_gdp_off", -0.04)}`,
    },
  ];
}

/** Build structured Model Book sections directly from `params` (default PARAMS_V3) as a fallback. */
export function buildFallbackModelBook(params = PARAMS_V3) {
  const P = resolveParams(params);
  const grouped = new Map();
  for (const [key, spec] of Object.entries(P)) {
    const grp = spec.group || "other";
    if (!grouped.has(grp)) grouped.set(grp, []);
    grouped.get(grp).push({ key, ...spec });
  }
  const shockProfiles = buildFallbackShockProfiles();
  const eventRules = buildFallbackEventRules(P);
  const sections = [];
  for (const [id, list] of grouped.entries()) {
    const meta = BOOK_GROUP_META[id] || { title: id, summary: "" };
    const sec = {
      id,
      title: meta.title,
      summary: meta.summary,
      equations: [],
      params: list,
    };
    if (id === "shocks") sec.shockProfiles = shockProfiles;
    if (id === "events") sec.eventRules = eventRules;
    sections.push(sec);
  }
  sections.disclosures = [...DEFAULT_DISCLOSURES];
  sections.shockProfiles = shockProfiles;
  sections.eventRules = eventRules;
  return sections;
}

function normalizeBookPayload(raw, activeParams = PARAMS_V3) {
  const extractAux = (src, sections) => {
    const shockSec = sections.find((s) => Array.isArray(s.shockProfiles));
    const eventSec = sections.find((s) => Array.isArray(s.eventRules));
    const shockProfiles = Array.isArray(src?.shockProfiles) && src.shockProfiles.length
      ? src.shockProfiles
      : (shockSec ? shockSec.shockProfiles : []);
    const eventRules = Array.isArray(src?.eventRules) && src.eventRules.length
      ? src.eventRules
      : (eventSec ? eventSec.eventRules : []);
    return { shockProfiles, eventRules };
  };

  if (Array.isArray(raw) && raw.length) {
    const disclosures = Array.isArray(raw.disclosures) && raw.disclosures.length
      ? raw.disclosures
      : DEFAULT_DISCLOSURES;
    const { shockProfiles, eventRules } = extractAux(raw, raw);
    return { sections: raw, channels: BALANCED_CHANNELS, disclosures, shockProfiles, eventRules };
  }
  if (raw && typeof raw === "object" && Array.isArray(raw.sections) && raw.sections.length) {
    const { shockProfiles, eventRules } = extractAux(raw, raw.sections);
    return {
      sections: raw.sections,
      channels: Array.isArray(raw.channels) && raw.channels.length ? raw.channels : BALANCED_CHANNELS,
      disclosures: Array.isArray(raw.disclosures) && raw.disclosures.length
        ? raw.disclosures
        : DEFAULT_DISCLOSURES,
      shockProfiles,
      eventRules,
    };
  }
  const fb = buildFallbackModelBook(activeParams);
  return {
    sections: fb,
    channels: BALANCED_CHANNELS,
    disclosures: DEFAULT_DISCLOSURES,
    shockProfiles: fb.shockProfiles,
    eventRules: fb.eventRules,
  };
}

function fmtParamNumber(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "\u2013";
  if (Number.isInteger(n)) return String(n);
  const abs = Math.abs(n);
  if (abs < 0.01) return n.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  if (abs < 1) return n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  return n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function matchesArchetype(ed, ov) {
  return (
    Math.abs((ed.taxDelta || 0) - (ov.taxDelta || 0)) < 1e-6
    && (ed.housing || null) === (ov.housing || null)
    && (ed.labour || null) === (ov.labour || null)
  );
}

/**
 * Create the 5-Column Civ IV Civics, State Policy Lab (Federalism), Scenario Lab Shock,
 * and Interactive Model Book modal.
 *
 * @param {{
 *   shock?: { id: string, onsetTurn?: number, onset?: number }|string|null,
 *   stateOverrides?: Record<string, import("../../sim/types.js").StatePolicyOverride>|null,
 *   onApply?: (policy: object, meta: { mode: "enact"|"restart", resetTurn?: boolean, presetId: string, shock: object, stateOverrides: object }) => void,
 *   onCompare?: (policy: object, meta: { mode: "compare", resetTurn?: boolean, presetId: string, shock: object, stateOverrides: object }) => void,
 *   onPreset?: (presetId: string, policy: object) => void,
 *   onClose?: () => void,
 *   onApplyRules?: (overrides: Record<string, number>, meta: { rulesSig: string, modifiedCount: number }) => void,
 *   onResetRules?: () => void,
 *   onChangeShock?: (shock: { id: string, onsetTurn: number, onset: number }) => void,
 *   onSetStateOverride?: (abbr: string, pkg: { taxDelta: number, housing: string|null, labour: string|null }|null) => void,
 *   onApplyFederalismScenario?: (scenarioId: string, overrides: Record<string, object>) => void,
 *   onClearStateOverrides?: () => void,
 *   getBookData?: (params?: object) => any,
 *   onRequestSensitivity?: (ctx: { turn: number, year: number, params: object, overrides: Record<string, number>, shock: object, stateOverrides: object }) => any,
 * }} [opts]
 */
export function createCivicsModal({
  shock: initialShock,
  stateOverrides: initialStateOverrides,
  onApply,
  onCompare,
  onPreset,
  onClose,
  onApplyRules,
  onResetRules,
  onChangeShock,
  onSetStateOverride,
  onApplyFederalismScenario,
  onClearStateOverrides,
  getBookData,
  onRequestSensitivity,
} = {}) {
  const modal = document.createElement("div");
  modal.id = "econsim-modal";
  modal.className = "modal";
  modal.hidden = true;

  let activeTab = "civics";
  let draft = clonePolicy(PRESETS.status_quo.policy);
  let committed = clonePolicy(PRESETS.status_quo.policy);
  let draftShock = normalizeShockDraft(initialShock);
  let committedShock = normalizeShockDraft(initialShock);
  let activeStateOverrides = normalizeStateOverrides(initialStateOverrides);
  let selectedState = "CA";
  let stateEditor = { taxDelta: 0, housing: null, labour: null };
  let activeOverrides = {};
  let activeParams = PARAMS_V3;
  let currentTurn = 0;
  let currentYear = BASELINE_YEAR;
  let baselineDeficitGdp = DEFAULT_TURN0_DEFICIT_GDP;
  let isOpen = false;
  let restoreFocus = null;

  function loadStateEditorFor(abbr) {
    selectedState = STATE_ABBRS.includes(abbr) ? abbr : "CA";
    const cur = activeStateOverrides[selectedState];
    stateEditor = cur
      ? { taxDelta: cur.taxDelta, housing: cur.housing, labour: cur.labour }
      : { taxDelta: 0, housing: null, labour: null };
  }
  loadStateEditorFor(selectedState);

  modal.innerHTML = `
    <div class="es-modal-card panel" role="dialog" aria-modal="true" aria-labelledby="es-modal-title">
      <header class="es-modal-head">
        <div class="es-modal-title-wrap">
          <span class="es-modal-crest" aria-hidden="true">\u2605</span>
          <div>
            <div class="es-modal-kicker">${esc(SIM_BRAND.name)} \u00b7 ${esc(MODEL_VERSION)}</div>
            <h2 id="es-modal-title">National Civics &amp; Policies</h2>
          </div>
        </div>
        <span class="es-rules-badge es-modal-rules-badge" data-modal-rules-badge hidden>Custom Rules (0)</span>
        <div class="es-modal-tabs" role="tablist" aria-label="Simulator Reference">
          <button type="button" class="es-modal-tab" role="tab" data-tab="civics" aria-selected="true">Civics<span class="es-tab-long"> &amp; Policies</span></button>
          <button type="button" class="es-modal-tab" role="tab" data-tab="states" aria-selected="false">States<span class="es-tab-count" data-states-tab-count hidden></span></button>
          <button type="button" class="es-modal-tab" role="tab" data-tab="book" aria-selected="false">Model Book</button>
        </div>
        <span class="es-disclaimer-pill">${esc(SIM_BRAND.disclaimer)}</span>
        <button type="button" class="icon-btn" data-close aria-label="Close simulator modal (Esc)" title="Close (Esc)">\u2715</button>
      </header>
      <div class="es-modal-body" data-modal-body tabindex="0"></div>
      <footer class="es-modal-foot" data-modal-foot></footer>
    </div>
  `;

  const bodyEl = modal.querySelector("[data-modal-body]");
  const footEl = modal.querySelector("[data-modal-foot]");
  const titleEl = modal.querySelector("#es-modal-title");
  const modalRulesBadgeEl = modal.querySelector("[data-modal-rules-badge]");
  const statesTabCountEl = modal.querySelector("[data-states-tab-count]");

  let inRulesCallback = false;

  const dials = createModelBookDials({
    onApplyRules: (nextOverrides, meta) => {
      activeOverrides = { ...nextOverrides };
      activeParams = withOverrides(activeOverrides, PARAMS_V3);
      robustness.setSelectedBundle(null);
      syncHeaderBadges();
      inRulesCallback = true;
      try {
        onApplyRules?.(activeOverrides, meta);
      } finally {
        inRulesCallback = false;
      }
      if (isOpen) render();
    },
    onResetRules: () => {
      activeOverrides = {};
      activeParams = PARAMS_V3;
      robustness.setSelectedBundle(null);
      syncHeaderBadges();
      inRulesCallback = true;
      try {
        onResetRules?.();
      } finally {
        inRulesCallback = false;
      }
      if (isOpen) render();
    },
  });

  const robustness = createRobustnessPanel({
    onApplyBundle: (bundleOverrides, bundleId) => {
      dials.applyDraftBundle(bundleOverrides);
      robustness.setSelectedBundle(bundleId);
    },
  });

  function getDraftShock() {
    return { id: draftShock.id, onsetTurn: draftShock.onsetTurn, onset: draftShock.onsetTurn };
  }

  function getCommittedShock() {
    return { id: committedShock.id, onsetTurn: committedShock.onsetTurn, onset: committedShock.onsetTurn };
  }

  function getStateOverrides() {
    return normalizeStateOverrides(activeStateOverrides);
  }

  function syncHeaderBadges() {
    if (modalRulesBadgeEl) {
      const count = Object.keys(activeOverrides).length;
      modalRulesBadgeEl.hidden = count === 0;
      modalRulesBadgeEl.textContent = `Custom Rules (${count})`;
    }
    if (statesTabCountEl) {
      const stCount = Object.keys(activeStateOverrides).length;
      statesTabCountEl.hidden = stCount === 0;
      statesTabCountEl.textContent = stCount > 0 ? String(stCount) : "";
    }
  }

  function syncTabButtons() {
    modal.querySelectorAll(".es-modal-tab").forEach((btn) => {
      const on = btn.dataset.tab === activeTab;
      btn.setAttribute("aria-selected", String(on));
    });
    if (titleEl) {
      if (activeTab === "book") {
        titleEl.textContent = "Model Book \u2014 Rules & Sources";
      } else if (activeTab === "states") {
        titleEl.textContent = "State Policy Lab \u2014 Federalism";
      } else {
        titleEl.textContent = "National Civics & Policies";
      }
    }
    syncHeaderBadges();
  }

  function detachDialsBeforeInnerHtml() {
    if (robustness.el.parentNode && bodyEl.contains?.(robustness.el)) {
      robustness.el.remove?.();
    }
    if (dials.el.parentNode && bodyEl.contains?.(dials.el)) {
      dials.el.remove?.();
    }
  }

  function buildShockPickerHtml() {
    const isActive = draftShock.id !== DEFAULT_SHOCK_ID;
    const shockOptionsHtml = Object.values(SHOCK_PROFILES)
      .map((pr) => {
        const label = pr.id === DEFAULT_SHOCK_ID ? pr.short : pr.label;
        const sel = pr.id === draftShock.id ? " selected" : "";
        return `<option value="${esc(pr.id)}"${sel}>${esc(label)}</option>`;
      })
      .join("");

    const onsetVal = isActive ? draftShock.onsetTurn : DEFAULT_SHOCK_ONSET;
    const onsetValues = [];
    for (let t = SHOCK_ONSET_MIN; t <= SHOCK_ONSET_MAX; t++) onsetValues.push(t);
    if (isActive && onsetVal > SHOCK_ONSET_MAX) onsetValues.push(onsetVal);

    const onsetOptionsHtml = onsetValues
      .map((t) => {
        const yr = BASELINE_YEAR + t;
        const sel = t === onsetVal ? " selected" : "";
        return `<option value="${t}"${sel}>${yr} (Y${t})</option>`;
      })
      .join("");

    return `<div class="es-shock-picker" data-shock-picker>` +
      `<label class="es-shock-lbl" for="es-shock-select">External shock</label>` +
      `<select id="es-shock-select" class="es-shock-select${isActive ? " active" : ""}" data-shock-select aria-label="External shock">${shockOptionsHtml}</select>` +
      `<span class="es-shock-onset-wrap" data-shock-onset-wrap${isActive ? "" : " hidden"}>` +
        `<label class="es-shock-lbl" for="es-shock-onset">Starts</label>` +
        `<select id="es-shock-onset" class="es-shock-select es-shock-onset-select" data-shock-onset aria-label="Shock start year"${isActive ? "" : " disabled"}>${onsetOptionsHtml}</select>` +
      `</span>` +
    `</div>`;
  }

  function buildFederalismInlineSummaryHtml() {
    const abbrs = Object.keys(activeStateOverrides);
    const count = abbrs.length;
    if (count === 0) {
      return `<div class="es-fed-inline-summary" data-fed-inline-summary hidden></div>`;
    }
    const scId = detectFederalismScenario(activeStateOverrides);
    const scName = scId !== "none" && scId !== "custom" && FEDERALISM_SCENARIOS[scId]
      ? ` \u2014 ${FEDERALISM_SCENARIOS[scId].label}`
      : ` (${abbrs.slice(0, 5).join(", ")}${count > 5 ? ` +${count - 5}` : ""})`;
    return `<div class="es-fed-inline-summary" data-fed-inline-summary>` +
      `<span class="es-fed-inline-dot" aria-hidden="true"></span>` +
      `<span><b>${count} ${count === 1 ? "state" : "states"} with own policy</b>${esc(scName)}</span>` +
      `<button type="button" class="es-inline-link" data-tab="states">Edit in States tab</button>` +
    `</div>`;
  }

  function renderCivicsTab() {
    detachDialsBeforeInnerHtml();
    const activePresetId = detectMatchingPreset(draft);
    const presetObj = PRESETS[activePresetId] || null;

    const presetsHtml = Object.values(PRESETS)
      .map((pr) => {
        const on = pr.id === activePresetId;
        return `<button type="button" class="es-preset-pill${on ? " active" : ""}" data-preset="${esc(pr.id)}" aria-pressed="${on}" title="${esc(pr.summary)}">${esc(pr.label)}</button>`;
      })
      .join("") +
      `<span class="es-custom-badge" data-custom-badge${activePresetId === "custom" ? "" : " hidden"}>Custom Package</span>`;

    const civicsHtml = Object.values(CIVICS)
      .map((col) => {
        const cardsHtml = col.options
          .map((opt) => {
            const sel = draft[col.id] === opt.id;
            const fx = civicOptionEffectLine(col.id, opt, activeParams);
            return `<button type="button" class="es-civic-card${sel ? " selected" : ""}" role="radio" aria-checked="${sel}" data-civic-col="${esc(col.id)}" data-civic-val="${esc(opt.id)}">` +
              `<span class="es-civic-card-top"><span class="es-civic-name" title="${esc(opt.label)}">${esc(opt.label)}</span><span class="es-civic-radio" aria-hidden="true"></span></span>` +
              `<span class="es-civic-desc" title="${esc(opt.summary)}">${esc(opt.summary)}</span>` +
              `<span class="es-civic-fx">${renderEffectLinesHtml(fx)}</span>` +
              `</button>`;
          })
          .join("");
        return `<div class="es-civic-col" role="radiogroup" aria-label="${esc(col.label)}" data-civic-group="${esc(col.id)}">` +
          `<div class="es-civic-col-head"><h3>${esc(col.label)}</h3><p>${esc(col.subtitle)}</p></div>` +
          cardsHtml +
          `</div>`;
      })
      .join("");

    const slidersHtml = SLIDERS.map((s) => {
      const val = draft[s.key];
      const tickPct = ((s.defaultValue - s.min) / (s.max - s.min)) * 100;
      const diff = val - s.defaultValue;
      const changed = Math.abs(diff) > 1e-4;
      return `<div class="es-slider-card" data-slider-card="${esc(s.key)}">` +
        `<div class="es-slider-top">` +
          `<label for="es-sl-${esc(s.key)}">${esc(s.label)}</label>` +
          `<span class="es-slider-vals">` +
            `<span class="es-slider-val" data-slider-val="${esc(s.key)}">${esc(fmtSliderVal(s, val))}</span>` +
            `<span class="es-slider-diff${changed ? " changed" : ""}" data-slider-diff="${esc(s.key)}">${esc(fmtPpDelta(diff))}</span>` +
          `</span>` +
        `</div>` +
        `<div class="es-slider-sub">${esc(s.subtitle)}</div>` +
        `<div class="es-slider-track-wrap">` +
          `<span class="es-baseline-tick" style="left:${tickPct.toFixed(2)}%" title="2025 Baseline: ${esc(fmtSliderVal(s, s.defaultValue))}"></span>` +
          `<input id="es-sl-${esc(s.key)}" type="range" data-slider="${esc(s.key)}" min="${s.min}" max="${s.max}" step="${s.step}" value="${val}">` +
        `</div>` +
        `<div class="es-slider-bounds"><span>${esc(fmtSliderVal(s, s.min))}</span><span>2025: ${esc(fmtSliderVal(s, s.defaultValue))}</span><span>${esc(fmtSliderVal(s, s.max))}</span></div>` +
      `</div>`;
    }).join("");

    bodyEl.innerHTML =
      `<div class="es-scope-banner"><b>Scope &amp; Definitions:</b> ${esc(SIM_BRAND.scopeBanner)}</div>` +
      `<div class="es-presets-bar" role="group" aria-label="Policy Presets">` +
        `<div class="es-presets-pills"><span class="es-presets-lbl">Presets</span>${presetsHtml}</div>` +
        buildShockPickerHtml() +
      `</div>` +
      `<p class="es-preset-summary" data-preset-summary>${esc(presetObj ? presetObj.summary : "Custom national policy mix \u2014 inspect fiscal balance preview below before committing.")}</p>` +
      buildFederalismInlineSummaryHtml() +
      `<div class="es-civics-grid">${civicsHtml}</div>` +
      `<h3 class="es-sec-heading">Combined Effective Fiscal &amp; Trade Rates</h3>` +
      `<div class="es-sliders-grid">${slidersHtml}</div>`;

    renderFooter();
  }

  function renderStatesTab() {
    detachDialsBeforeInnerHtml();
    const abbrs = Object.keys(activeStateOverrides);
    const count = abbrs.length;
    const matchedScenario = detectFederalismScenario(activeStateOverrides);

    const allScenarios = Object.values(FEDERALISM_SCENARIOS);
    const seenSc = new Set();
    const scenarioGroupsHtml = [];
    const renderScenarioBtn = (sc) => {
      const on = matchedScenario === sc.id;
      return `<button type="button" class="es-preset-pill es-fed-scenario-pill${on ? " active" : ""}" data-fed-scenario="${esc(sc.id)}" aria-pressed="${on}" title="${esc(sc.summary)}">${esc(sc.label)}</button>`;
    };
    for (const sc of allScenarios) {
      if (seenSc.has(sc.id)) continue;
      seenSc.add(sc.id);
      const mirror = sc.pairId
        ? FEDERALISM_SCENARIOS[sc.pairId]
        : FEDERALISM_SCENARIOS[`${sc.id}_mirror`];
      if (mirror && !seenSc.has(mirror.id)) {
        seenSc.add(mirror.id);
        scenarioGroupsHtml.push(`<span class="es-fed-pair">${renderScenarioBtn(sc)}${renderScenarioBtn(mirror)}</span>`);
      } else {
        scenarioGroupsHtml.push(renderScenarioBtn(sc));
      }
    }
    const scenarioBtnsHtml =
      `<div class="es-fed-scenarios-list">${scenarioGroupsHtml.join("")}</div>` +
      `<button type="button" class="es-btn es-btn-ghost es-states-clear-btn" data-fed-clear${count === 0 ? " disabled" : ""}>Uniform (Clear All)</button>`;

    const stateOptionsHtml = STATE_ABBRS.map((abbr) => {
      const hasOv = Object.hasOwn(activeStateOverrides, abbr);
      const name = STATE_NAMES[abbr] || abbr;
      const sel = abbr === selectedState ? " selected" : "";
      return `<option value="${esc(abbr)}"${sel}>${esc(abbr)} \u2014 ${esc(name)}${hasOv ? " \u2022" : ""}</option>`;
    }).join("");

    const archBtnsHtml = Object.values(STATE_ARCHETYPES)
      .map((arch) => {
        const on = matchesArchetype(stateEditor, arch.override);
        return `<button type="button" class="es-state-arch-pill${on ? " active" : ""}" data-state-arch="${esc(arch.id)}" aria-pressed="${on}" title="${esc(arch.summary)}">${esc(arch.label)}</button>`;
      })
      .join("");

    const housingOptionsHtml = `<option value=""${stateEditor.housing === null ? " selected" : ""}>Follow national (${esc(civicLabel("housing", draft.housing))})</option>` +
      CIVICS.housing.options
        .map((opt) => `<option value="${esc(opt.id)}"${stateEditor.housing === opt.id ? " selected" : ""}>${esc(opt.label)}</option>`)
        .join("");

    const labourOptionsHtml = `<option value=""${stateEditor.labour === null ? " selected" : ""}>Follow national (${esc(civicLabel("labour", draft.labour))})</option>` +
      CIVICS.labour.options
        .map((opt) => `<option value="${esc(opt.id)}"${stateEditor.labour === opt.id ? " selected" : ""}>${esc(opt.label)}</option>`)
        .join("");

    const taxTickPct = ((STATE_TAX_DELTA_RANGE.default - STATE_TAX_DELTA_RANGE.min) / (STATE_TAX_DELTA_RANGE.max - STATE_TAX_DELTA_RANGE.min)) * 100;
    const isEditorNeutral = Math.abs(stateEditor.taxDelta || 0) < 1e-6 && stateEditor.housing === null && stateEditor.labour === null;
    const stateIsOverridden = Object.hasOwn(activeStateOverrides, selectedState);

    let tableBodyHtml;
    if (count === 0) {
      tableBodyHtml = `<div class="es-states-empty" data-states-empty>All 49 mapped states follow national policy. Pick a curated scenario above or configure any state on the left.</div>`;
    } else {
      const rows = abbrs
        .map((abbr) => {
          const ov = activeStateOverrides[abbr];
          const isSel = abbr === selectedState;
          return `<tr data-state-row="${esc(abbr)}"${isSel ? ` class="es-book-row-modified"` : ""}>` +
            `<td><button type="button" class="es-state-chip-btn" data-state-pick="${esc(abbr)}" title="Edit ${esc(STATE_NAMES[abbr] || abbr)}"><b>${esc(abbr)}</b> <span class="muted">${esc(STATE_NAMES[abbr] || "")}</span></button></td>` +
            `<td class="num">${esc(fmtStateTaxShort(ov.taxDelta))}</td>` +
            `<td>${esc(civicLabel("housing", ov.housing))}</td>` +
            `<td>${esc(civicLabel("labour", ov.labour))}</td>` +
            `<td class="num"><button type="button" class="es-state-rm-btn" data-state-remove="${esc(abbr)}" aria-label="Remove override for ${esc(abbr)}" title="Reset ${esc(abbr)} to national policy">\u2715</button></td>` +
          `</tr>`;
        })
        .join("");
      tableBodyHtml =
        `<table class="es-book-table es-states-table" data-states-table>` +
          `<thead><tr><th>State</th><th class="num">Tax \u0394</th><th>Housing</th><th>Labour</th><th class="num"></th></tr></thead>` +
          `<tbody>${rows}</tbody>` +
        `</table>`;
    }

    const scenarioBadgeHtml = matchedScenario !== "none"
      ? `<span class="es-dials-count-badge">${esc(matchedScenario === "custom" ? "Custom Lab" : FEDERALISM_SCENARIOS[matchedScenario].label)}</span>`
      : "";

    bodyEl.innerHTML =
      `<div class="es-scope-banner"><b>State Policy Lab:</b> Overrides apply relative changes from each state's 2025 baseline (auto-balanced state operating budgets) and stay run-constant across all years. Monetary policy, tariffs, ownership, and Federal Treasury accounts remain national. Alaska &amp; Hawaii are modeled off-map (read-only).</div>` +
      `<div class="es-presets-bar es-states-scenarios" role="group" aria-label="Curated Federalism Scenarios">` +
        `<span class="es-presets-lbl">Scenarios</span>${scenarioBtnsHtml}` +
      `</div>` +
      `<div class="es-states-layout">` +
        `<section class="es-state-editor" data-state-editor aria-label="Edit single state policy">` +
          `<h3 class="es-sec-heading">Configure State</h3>` +
          `<div class="es-state-form-row">` +
            `<label for="es-state-select">State (48 CONUS + DC)</label>` +
            `<select id="es-state-select" class="es-state-select" data-state-select>${stateOptionsHtml}</select>` +
          `</div>` +
          `<div class="es-state-form-row">` +
            `<span class="es-state-sub-lbl">Quick Archetypes</span>` +
            `<div class="es-state-arch-bar" role="group" aria-label="State policy archetypes">${archBtnsHtml}</div>` +
          `</div>` +
          `<div class="es-state-form-row">` +
            `<div class="es-slider-top">` +
              `<label for="es-state-tax">State Tax \u0394 (vs. state 2025 baseline)</label>` +
              `<span class="es-slider-val" data-state-tax-val>${esc(fmtStateTaxPp(stateEditor.taxDelta))}</span>` +
            `</div>` +
            `<div class="es-slider-track-wrap es-state-tax-track">` +
              `<span class="es-baseline-tick es-state-tax-tick" style="left:${taxTickPct.toFixed(2)}%" title="State 2025 baseline (0 pp)"></span>` +
              `<input id="es-state-tax" type="range" data-state-tax min="${STATE_TAX_DELTA_RANGE.min}" max="${STATE_TAX_DELTA_RANGE.max}" step="${STATE_TAX_DELTA_RANGE.step}" value="${stateEditor.taxDelta}">` +
            `</div>` +
            `<div class="es-slider-bounds"><span>${MINUS}6 pp</span><span>0 pp</span><span>+8 pp</span></div>` +
          `</div>` +
          `<div class="es-state-form-grid">` +
            `<div class="es-state-form-row">` +
              `<label for="es-state-housing">Housing Civic</label>` +
              `<select id="es-state-housing" class="es-state-select" data-state-housing>${housingOptionsHtml}</select>` +
            `</div>` +
            `<div class="es-state-form-row">` +
              `<label for="es-state-labour">Labour Civic</label>` +
              `<select id="es-state-labour" class="es-state-select" data-state-labour>${labourOptionsHtml}</select>` +
            `</div>` +
          `</div>` +
          `<div class="es-state-editor-actions">` +
            `<button type="button" class="es-btn es-btn-primary" data-state-apply>Set State (${esc(selectedState)})</button>` +
            `<button type="button" class="es-btn es-btn-ghost" data-state-reset${!stateIsOverridden && isEditorNeutral ? " disabled" : ""}>Reset ${esc(selectedState)}</button>` +
          `</div>` +
        `</section>` +
        `<section class="es-states-table-wrap" aria-label="Active state overrides">` +
          `<div class="es-states-table-head">` +
            `<h3 class="es-sec-heading">Overridden States (${count})</h3>` +
            scenarioBadgeHtml +
          `</div>` +
          tableBodyHtml +
        `</section>` +
      `</div>`;

    renderFooter();
  }

  function renderFooter() {
    if (activeTab === "book") {
      footEl.innerHTML =
        `<div class="es-preview-changes es-book-foot-credit">${esc(SIM_BRAND.creditLine)}</div>` +
        `<div class="es-modal-actions">` +
          `<button type="button" class="es-btn" data-tab="civics">Back to Civics</button>` +
          `<button type="button" class="es-btn es-btn-ghost" data-close>Close</button>` +
        `</div>`;
      return;
    }

    if (activeTab === "states") {
      const count = Object.keys(activeStateOverrides).length;
      const summary = count > 0
        ? `${count} ${count === 1 ? "state" : "states"} with own policy \u00b7 Run-constant overrides recompute immediately at ${currentYear}.`
        : "All 49 mapped states currently follow national policy.";
      footEl.innerHTML =
        `<div class="es-preview-changes es-book-foot-credit">${esc(summary)}</div>` +
        `<div class="es-modal-actions">` +
          `<button type="button" class="es-btn" data-tab="civics">Back to Civics</button>` +
          `<button type="button" class="es-btn es-btn-primary" data-close>Done</button>` +
        `</div>`;
      return;
    }

    const preview = estimateFiscalPreview(draft, baselineDeficitGdp, activeParams);
    const defCls = preview.estDeficitGdp > 0.09 ? "neg" : preview.estDeficitGdp < 0.045 ? "pos" : "warn";
    const deltaCls = preview.deficitDelta > 0.005 ? "neg" : preview.deficitDelta < -0.005 ? "pos" : "";
    const changes = summarizeDiffs(draft, committed);
    const changesText = changes.length
      ? `Pending (${changes.length}): ${changes.join(" \u00b7 ")}`
      : "Matches active regime (no pending changes)";
    const monNote = preview.monetizedGdp > 0.001
      ? `<div class="es-preview-stat"><span>Monetized</span><b class="neg">${esc((preview.monetizedGdp * 100).toFixed(1))}% GDP</b></div>`
      : "";
    const basePctLabel = `${(preview.baseDeficitGdp * 100).toFixed(1)}%`;

    const actionsHtml = currentTurn > 0
      ? `<button type="button" class="es-btn es-btn-ghost" data-close>Cancel</button>` +
        `<button type="button" class="es-btn" data-act="enact" title="Keep history up to ${currentYear} and enact this policy from ${currentYear + 1}">Enact for ${currentYear + 1}</button>` +
        `<button type="button" class="es-btn es-btn-primary" data-act="compare" title="Compare this regime side-by-side in Split View at ${currentYear}">Compare at ${currentYear}</button>` +
        `<button type="button" class="es-btn" data-act="restart" title="Start fresh from ${BASELINE_YEAR} (Turn 0) with this policy package">Restart from ${BASELINE_YEAR}</button>`
      : `<button type="button" class="es-btn es-btn-ghost" data-close>Cancel</button>` +
        `<button type="button" class="es-btn" data-act="enact" title="Apply this policy for the next simulated turn">Enact for Next Turn</button>` +
        `<button type="button" class="es-btn es-btn-primary" data-act="restart" title="Start a clean simulation from ${BASELINE_YEAR} (Turn 0) with this policy package">Restart from ${BASELINE_YEAR}</button>`;

    footEl.innerHTML =
      `<div class="es-preview-box" data-fiscal-preview>` +
        `<div class="es-preview-stat"><span>Est. Yr-1 Deficit</span><b class="${defCls}" data-preview-deficit>${esc((preview.estDeficitGdp * 100).toFixed(1))}% GDP</b></div>` +
        `<div class="es-preview-stat"><span>vs 2025 (${esc(basePctLabel)})</span><b class="${deltaCls}" data-preview-delta>${esc(fmtSignedPp(preview.deficitDelta))}</b></div>` +
        monNote +
        `<div class="es-preview-changes" data-preview-changes title="${esc(changesText)}">${esc(changesText)}</div>` +
      `</div>` +
      `<div class="es-modal-actions">${actionsHtml}</div>`;
  }

  function syncShockPickerInPlace() {
    const shockSel = bodyEl.querySelector("[data-shock-select]");
    const onsetWrap = bodyEl.querySelector("[data-shock-onset-wrap]");
    const onsetSel = bodyEl.querySelector("[data-shock-onset]");
    const isActive = draftShock.id !== DEFAULT_SHOCK_ID;
    if (shockSel) {
      if (shockSel.value !== draftShock.id) shockSel.value = draftShock.id;
      shockSel.classList.toggle("active", isActive);
    }
    if (onsetWrap) onsetWrap.hidden = !isActive;
    if (onsetSel) {
      onsetSel.disabled = !isActive;
      if (isActive) onsetSel.removeAttribute?.("disabled");
      else onsetSel.setAttribute?.("disabled", "");
      if (isActive) {
        const targetVal = String(draftShock.onsetTurn);
        if (!onsetSel.querySelector(`option[value="${targetVal}"]`)) {
          const optEl = document.createElement("option");
          optEl.setAttribute("value", targetVal);
          optEl.textContent = `${BASELINE_YEAR + draftShock.onsetTurn} (Y${draftShock.onsetTurn})`;
          onsetSel.appendChild(optEl);
        }
        if (String(onsetSel.value) !== targetVal) {
          onsetSel.value = targetVal;
        }
      }
    }
  }

  function updateCivicsControlsInPlace() {
    const activePresetId = detectMatchingPreset(draft);
    const presetObj = PRESETS[activePresetId] || null;

    bodyEl.querySelectorAll(".es-preset-pill").forEach((btn) => {
      const on = btn.dataset.preset === activePresetId;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    const customBadge = bodyEl.querySelector("[data-custom-badge]");
    if (customBadge) customBadge.hidden = activePresetId !== "custom";
    const summaryEl = bodyEl.querySelector("[data-preset-summary]");
    if (summaryEl) {
      summaryEl.textContent = presetObj
        ? presetObj.summary
        : "Custom national policy mix \u2014 inspect fiscal balance preview below before committing.";
    }

    bodyEl.querySelectorAll(".es-civic-card").forEach((card) => {
      const sel = draft[card.dataset.civicCol] === card.dataset.civicVal;
      card.classList.toggle("selected", sel);
      card.setAttribute("aria-checked", String(sel));
    });

    for (const s of SLIDERS) {
      const val = draft[s.key];
      const inp = bodyEl.querySelector(`input[data-slider="${s.key}"]`);
      if (inp && Math.abs(Number(inp.value) - val) > 1e-6) inp.value = String(val);
      const valEl = bodyEl.querySelector(`[data-slider-val="${s.key}"]`);
      if (valEl) valEl.textContent = fmtSliderVal(s, val);
      const diffEl = bodyEl.querySelector(`[data-slider-diff="${s.key}"]`);
      if (diffEl) {
        const diff = val - s.defaultValue;
        diffEl.textContent = fmtPpDelta(diff);
        diffEl.classList.toggle("changed", Math.abs(diff) > 1e-4);
      }
    }

    syncShockPickerInPlace();
    renderFooter();
  }

  function syncStateEditorInPlace() {
    const taxInp = bodyEl.querySelector("[data-state-tax]");
    const taxVal = bodyEl.querySelector("[data-state-tax-val]");
    const hSel = bodyEl.querySelector("[data-state-housing]");
    const lSel = bodyEl.querySelector("[data-state-labour]");
    if (taxInp && Math.abs(Number(taxInp.value) - stateEditor.taxDelta) > 1e-6) {
      taxInp.value = String(stateEditor.taxDelta);
    }
    if (taxVal) taxVal.textContent = fmtStateTaxPp(stateEditor.taxDelta);
    if (hSel) hSel.value = stateEditor.housing || "";
    if (lSel) lSel.value = stateEditor.labour || "";
    bodyEl.querySelectorAll("[data-state-arch]").forEach((btn) => {
      const arch = STATE_ARCHETYPES[btn.dataset.stateArch];
      const on = Boolean(arch && matchesArchetype(stateEditor, arch.override));
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    const resetBtn = bodyEl.querySelector("[data-state-reset]");
    if (resetBtn) {
      const isNeutral = Math.abs(stateEditor.taxDelta || 0) < 1e-6 && stateEditor.housing === null && stateEditor.labour === null;
      const disabled = !Object.hasOwn(activeStateOverrides, selectedState) && isNeutral;
      resetBtn.disabled = disabled;
      if (disabled) resetBtn.setAttribute?.("disabled", "");
      else resetBtn.removeAttribute?.("disabled");
    }
  }

  function renderDisclosuresHtml(disclosures) {
    if (!Array.isArray(disclosures) || !disclosures.length) return "";
    const items = disclosures
      .map((d) => {
        if (typeof d === "string") return `<li>${esc(d)}</li>`;
        const title = d?.title ? `<b>${esc(d.title)}:</b> ` : "";
        const text = d?.text || d?.summary || "";
        return `<li>${title}${esc(text)}</li>`;
      })
      .join("");
    return `<section class="es-disclosures" data-book-disclosures>` +
      `<h4>Model Scope &amp; Calibration Disclosures</h4>` +
      `<ul>${items}</ul>` +
    `</section>`;
  }

  function renderShockProfilesTableHtml(profiles) {
    if (!Array.isArray(profiles) || !profiles.length) return "";
    const rows = profiles
      .map((pr) =>
        `<tr data-shock-profile="${esc(pr.id || "")}">` +
          `<td><b>${esc(pr.label || pr.id)}</b><span class="es-book-key">${esc(pr.code || pr.id)}</span></td>` +
          `<td>${esc(pr.years || "")}</td>` +
          `<td>${esc(pr.magnitude || pr.summary || "")}</td>` +
          `<td>${esc(pr.sectorIncidenceText || "")}</td>` +
          `<td><span class="es-basis-badge ${esc(pr.basis || "assumption")}">${esc(pr.basis || "assumption")}</span></td>` +
        `</tr>`,
      )
      .join("");
    return `<div class="es-book-subtable-wrap" data-book-shocks>` +
      `<h4 class="es-book-subhead">Frozen External Shock Profiles (SHOCK_PROFILES)</h4>` +
      `<table class="es-book-table es-book-subtable">` +
        `<thead><tr><th>Shock</th><th>Timing</th><th>Magnitude &amp; Interactions</th><th>Sector Incidence</th><th>Basis</th></tr></thead>` +
        `<tbody>${rows}</tbody>` +
      `</table>` +
    `</div>`;
  }

  function renderEventRulesTableHtml(rules) {
    if (!Array.isArray(rules) || !rules.length) return "";
    const rows = rules
      .map((ev) =>
        `<tr data-event-rule="${esc(ev.id || "")}">` +
          `<td><b>${esc(ev.label || ev.id)}</b><span class="es-book-key">${esc(ev.id || "")}</span></td>` +
          `<td>${esc(ev.onsetCondition || "")}</td>` +
          `<td>${esc(ev.exitCondition || "")}</td>` +
          `<td><span class="es-basis-badge calibrated">${esc(ev.advisorId || "")}</span></td>` +
        `</tr>`,
      )
      .join("");
    return `<div class="es-book-subtable-wrap" data-book-events>` +
      `<h4 class="es-book-subhead">Live Threshold Event Rules (Hysteresis On/Off)</h4>` +
      `<table class="es-book-table es-book-subtable">` +
        `<thead><tr><th>Event</th><th>Onset Trigger</th><th>Hysteresis Exit</th><th>Advisor</th></tr></thead>` +
        `<tbody>${rows}</tbody>` +
      `</table>` +
    `</div>`;
  }

  function renderBookTab() {
    detachDialsBeforeInnerHtml();

    let raw = null;
    try {
      raw = typeof getBookData === "function" ? getBookData(activeParams) : null;
    } catch {
      raw = null;
    }
    const { sections, channels, disclosures, shockProfiles, eventRules } = normalizeBookPayload(raw, activeParams);

    function resolveParamDisplay(p) {
      const baseSpec = p.key ? PARAMS_V3[p.key] : null;
      const liveVal = p.key && activeParams[p.key] ? activeParams[p.key].value : p.value;
      const isModified = Boolean(
        baseSpec && typeof liveVal === "number" && Math.abs(liveVal - baseSpec.value) > 1e-12,
      );
      const effectiveBasis = isModified ? "custom" : (p.basis || "calibrated");
      return { liveVal, isModified, effectiveBasis };
    }

    let citedParams = 0;
    let calibratedParams = 0;
    let assumptionParams = 0;
    let customParams = 0;
    for (const sec of sections) {
      for (const p of sec.params || []) {
        const { effectiveBasis } = resolveParamDisplay(p);
        if (effectiveBasis === "cited") citedParams++;
        else if (effectiveBasis === "custom") customParams++;
        else if (effectiveBasis === "assumption") assumptionParams++;
        else calibratedParams++;
      }
    }

    const channelsHtml = channels
      .map((ch) =>
        `<article class="es-channel-card" data-book-channel="${esc(ch.id || "")}">` +
          `<h4>${esc(ch.title)}</h4>` +
          `<p>${esc(ch.summary)}</p>` +
          (ch.equation ? `<code class="es-channel-eq">${esc(ch.equation)}</code>` : "") +
        `</article>`,
      )
      .join("");

    let renderedShockProfiles = false;
    let renderedEventRules = false;

    const sectionsHtml = sections
      .map((sec) => {
        const eqsHtml = Array.isArray(sec.equations) && sec.equations.length
          ? sec.equations.map((eq) => `<code class="es-channel-eq">${esc(eq)}</code>`).join("")
          : "";
        let extraHtml = "";
        if (sec.id === "shocks" || Array.isArray(sec.shockProfiles)) {
          const list = Array.isArray(sec.shockProfiles) ? sec.shockProfiles : shockProfiles;
          if (list.length) {
            extraHtml += renderShockProfilesTableHtml(list);
            renderedShockProfiles = true;
          }
        }
        if (sec.id === "events" || Array.isArray(sec.eventRules)) {
          const list = Array.isArray(sec.eventRules) ? sec.eventRules : eventRules;
          if (list.length) {
            extraHtml += renderEventRulesTableHtml(list);
            renderedEventRules = true;
          }
        }
        const rowsHtml = (sec.params || [])
          .map((p) => {
            const { liveVal, isModified, effectiveBasis } = resolveParamDisplay(p);
            const rangeStr = Array.isArray(p.range) && p.range.length === 2
              ? `[${fmtParamNumber(p.range[0])}, ${fmtParamNumber(p.range[1])}]`
              : "\u2013";
            const modBadge = isModified ? ` <span class="es-dial-custom-pill">Custom</span>` : "";
            return `<tr data-param-key="${esc(p.key || "")}"${isModified ? ` class="es-book-row-modified"` : ""}>` +
              `<td><b>${esc(p.label || p.key)}</b>${modBadge}<span class="es-book-key">${esc(p.key || "")}</span></td>` +
              `<td class="num"><b>${esc(fmtParamNumber(liveVal))}</b>${p.unit ? ` <span class="muted">${esc(p.unit)}</span>` : ""}</td>` +
              `<td class="num">${esc(rangeStr)}</td>` +
              `<td><span class="es-basis-badge ${esc(effectiveBasis)}">${esc(effectiveBasis)}</span></td>` +
              `<td>${esc(p.cite || "")}</td>` +
            `</tr>`;
          })
          .join("");
        return `<section class="es-book-sec" data-book-sec="${esc(sec.id || "")}">` +
          `<h3 class="es-sec-heading">${esc(sec.title)}</h3>` +
          (sec.summary ? `<p class="es-book-sec-desc">${esc(sec.summary)}</p>` : "") +
          eqsHtml +
          extraHtml +
          `<table class="es-book-table">` +
            `<thead><tr><th>Parameter</th><th class="num">Value</th><th class="num">Range</th><th>Basis</th><th>Source / Calibration Note</th></tr></thead>` +
            `<tbody>${rowsHtml}</tbody>` +
          `</table>` +
        `</section>`;
      })
      .join("");

    let trailingAuxHtml = "";
    if (!renderedShockProfiles && shockProfiles.length) {
      trailingAuxHtml += `<section class="es-book-sec" data-book-sec="shock-profiles">` +
        `<h3 class="es-sec-heading">Scenario Lab External Macro Shocks</h3>` +
        renderShockProfilesTableHtml(shockProfiles) +
      `</section>`;
    }
    if (!renderedEventRules && eventRules.length) {
      trailingAuxHtml += `<section class="es-book-sec" data-book-sec="event-rules">` +
        `<h3 class="es-sec-heading">Deterministic Threshold Stress Events</h3>` +
        renderEventRulesTableHtml(eventRules) +
      `</section>`;
    }

    const assumptionLegendHtml = (assumptionParams > 0 || shockProfiles.length > 0)
      ? `<span><span class="es-basis-badge assumption">assumption</span> Stylized assumption (${assumptionParams > 0 ? `${assumptionParams} scalars${shockProfiles.length > 0 ? ` + ${shockProfiles.length} shock profiles` : ""}` : `${shockProfiles.length} shock profiles`})</span>`
      : "";
    const customLegendHtml = customParams > 0
      ? `<span><span class="es-basis-badge custom">custom</span> User-overridden dial value (${customParams})</span>`
      : "";

    bodyEl.innerHTML =
      `<div data-robustness-host></div>` +
      `<div data-dials-host></div>` +
      `<div class="es-book-intro">` +
        `<p><b>Dynamic 20-Sector U.S. Macroeconomic Model with Shift-Share Regional Incidence &amp; Federalism</b> (${esc(MODEL_VERSION)}). ` +
        `All structural parameters used by the simulation engine are exposed below (20-sector, quintile, and AK/HI split baseline tables live in <code>web/data/macro_baseline.json</code>). Every trajectory is 100% deterministic.</p>` +
        `<p class="muted">${esc(SIM_BRAND.creditLine)}</p>` +
        `<div class="es-book-legend">` +
          `<span><span class="es-basis-badge cited">cited</span> Direct published parameter value (${citedParams})</span>` +
          `<span><span class="es-basis-badge calibrated">calibrated</span> Structural calibration / literature-anchored (${calibratedParams})</span>` +
          assumptionLegendHtml +
          customLegendHtml +
        `</div>` +
      `</div>` +
      renderDisclosuresHtml(disclosures) +
      `<h3 class="es-sec-heading">Eight Balanced Economic Channels</h3>` +
      `<div class="es-channels-grid">${channelsHtml}</div>` +
      sectionsHtml +
      trailingAuxHtml;

    const robHost = bodyEl.querySelector("[data-robustness-host]");
    if (robHost) robHost.appendChild(robustness.el);
    const dialsHost = bodyEl.querySelector("[data-dials-host]");
    if (dialsHost) dialsHost.appendChild(dials.el);

    refreshSensitivity();
    renderFooter();
  }

  function refreshSensitivity() {
    if (!isOpen || activeTab !== "book") return null;
    let payload = null;
    if (typeof onRequestSensitivity === "function") {
      try {
        payload = onRequestSensitivity({
          turn: currentTurn,
          year: currentYear,
          params: activeParams,
          overrides: { ...activeOverrides },
          shock: getCommittedShock(),
          stateOverrides: getStateOverrides(),
        });
      } catch {
        payload = null;
      }
    }
    const sens = payload && typeof payload === "object"
      ? (payload.sensitivity !== undefined ? payload.sensitivity : (payload.metrics ? payload : null))
      : null;
    robustness.render(payload, {
      params: activeParams,
      overrides: { ...activeOverrides },
      hasStateOverrides: Object.keys(activeStateOverrides).length > 0,
      turn: currentTurn,
      year: currentYear,
    });
    dials.setSensitivity(sens);
    return payload;
  }

  function render() {
    syncTabButtons();
    if (activeTab === "book") renderBookTab();
    else if (activeTab === "states") renderStatesTab();
    else renderCivicsTab();
  }

  function setTab(tab) {
    activeTab = normalizeTab(tab);
    render();
  }

  function applyRulesState({ overrides, params } = {}) {
    if (overrides !== undefined) {
      dials.setOverrides(overrides);
      activeOverrides = dials.getCommittedOverrides();
      activeParams = isParamRegistry(params) ? params : withOverrides(activeOverrides, PARAMS_V3);
    } else if (isParamRegistry(params)) {
      activeParams = params;
      activeOverrides = extractOverridesFromParams(params);
      dials.setOverrides(activeOverrides);
    }
    syncHeaderBadges();
  }

  function setOverrides(overrides = null) {
    applyRulesState({ overrides: overrides || {} });
    if (isOpen && !inRulesCallback) render();
  }

  function setParams(params = PARAMS_V3) {
    applyRulesState({ params: resolveParams(params) });
    if (isOpen && !inRulesCallback) render();
  }

  function setShock(shock) {
    const norm = normalizeShockDraft(shock);
    draftShock = { ...norm };
    committedShock = { ...norm };
    if (isOpen && activeTab === "civics") syncShockPickerInPlace();
    else if (isOpen && activeTab === "book") refreshSensitivity();
  }

  function setTurn(turn, year) {
    if (Number.isFinite(turn)) currentTurn = turn;
    if (Number.isFinite(year)) currentYear = year;
    else if (Number.isFinite(turn)) currentYear = BASELINE_YEAR + turn;
    if (isOpen && activeTab === "book") {
      refreshSensitivity();
    } else if (isOpen && (activeTab === "civics" || activeTab === "states")) {
      renderFooter();
    }
  }

  function setStateOverrides(stateOverrides) {
    activeStateOverrides = normalizeStateOverrides(stateOverrides);
    loadStateEditorFor(selectedState);
    syncHeaderBadges();
    if (isOpen) render();
  }

  function setPolicy(policy, _presetId, opts = {}) {
    draft = clonePolicy(policy);
    committed = clonePolicy(policy);
    if (Number.isFinite(opts?.turn)) currentTurn = opts.turn;
    if (Number.isFinite(opts?.year)) currentYear = opts.year;
    if (Number.isFinite(opts?.baselineDeficitGdp)) {
      baselineDeficitGdp = opts.baselineDeficitGdp;
    }
    if (opts?.shock !== undefined) {
      const norm = normalizeShockDraft(opts.shock);
      draftShock = { ...norm };
      committedShock = { ...norm };
    }
    if (opts?.stateOverrides !== undefined) {
      activeStateOverrides = normalizeStateOverrides(opts.stateOverrides);
      loadStateEditorFor(selectedState);
      syncHeaderBadges();
    }
    if (opts?.overrides !== undefined || opts?.ruleOverrides !== undefined || opts?.params !== undefined) {
      applyRulesState({
        overrides: opts.overrides ?? opts.ruleOverrides,
        params: opts.params,
      });
    }
    if (isOpen && activeTab === "civics") updateCivicsControlsInPlace();
    else if (isOpen && activeTab === "states") renderStatesTab();
    else if (isOpen && activeTab === "book") renderBookTab();
  }

  function focusInitialElement() {
    const focusables = getFocusableElements(modal);
    if (focusables.length > 0) {
      focusables[0].focus?.();
    }
  }

  function open(opts = {}) {
    const normalized = typeof opts === "string" ? { tab: opts } : (opts || {});
    if (normalized.policy) {
      draft = clonePolicy(normalized.policy);
      committed = clonePolicy(normalized.policy);
    } else if (normalized.presetId && PRESETS[normalized.presetId]) {
      draft = clonePolicy(PRESETS[normalized.presetId].policy);
      committed = clonePolicy(PRESETS[normalized.presetId].policy);
    }
    if (Number.isFinite(normalized.turn)) currentTurn = normalized.turn;
    if (Number.isFinite(normalized.year)) currentYear = normalized.year;
    if (Number.isFinite(normalized.baselineDeficitGdp)) {
      baselineDeficitGdp = normalized.baselineDeficitGdp;
    }
    if (normalized.shock !== undefined) {
      const norm = normalizeShockDraft(normalized.shock);
      draftShock = { ...norm };
      committedShock = { ...norm };
    } else {
      draftShock = { ...committedShock };
    }
    if (normalized.stateOverrides !== undefined) {
      activeStateOverrides = normalizeStateOverrides(normalized.stateOverrides);
    }
    if (typeof normalized.stateAbbr === "string" && STATE_ABBRS.includes(normalized.stateAbbr)) {
      loadStateEditorFor(normalized.stateAbbr);
    } else {
      loadStateEditorFor(selectedState);
    }
    if (
      normalized.overrides !== undefined
      || normalized.ruleOverrides !== undefined
      || normalized.params !== undefined
    ) {
      applyRulesState({
        overrides: normalized.overrides ?? normalized.ruleOverrides,
        params: normalized.params,
      });
    } else {
      // Discard stale unapplied dial edits on fresh modal open.
      dials.setOverrides(activeOverrides);
    }
    robustness.setSelectedBundle(null);

    activeTab = normalizeTab(normalized.initialTab ?? normalized.tab);

    if (!isOpen && typeof document !== "undefined") {
      restoreFocus = document.activeElement || null;
    }
    isOpen = true;
    modal.hidden = false;
    render();
    focusInitialElement();
  }

  function close() {
    if (!isOpen && modal.hidden) return;
    isOpen = false;
    modal.hidden = true;
    if (restoreFocus && typeof document !== "undefined" && document.contains?.(restoreFocus)) {
      restoreFocus.focus?.();
    }
    restoreFocus = null;
    onClose?.();
  }

  // Capture-phase keydown handler: Escape closes the modal; Tab traps focus strictly inside
  // the dialog; non-Escape map hotkeys are swallowed while open so core main.js never pans behind it.
  const onWindowKeyDown = (e) => {
    if (!isOpen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
      close();
      return;
    }

    const rawKey = typeof e.key === "string" ? e.key : "";

    // Focus trap must run BEFORE form-control early returns so range sliders cannot escape the modal.
    if (rawKey === "Tab") {
      const focusables = getFocusableElements(modal);
      if (focusables.length === 0) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = typeof document !== "undefined" ? document.activeElement : null;
      const idx = active ? focusables.indexOf(active) : -1;

      if (e.shiftKey) {
        if (idx <= 0) {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
          last.focus?.();
        }
      } else if (idx === -1 || idx === focusables.length - 1) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
        first.focus?.();
      }
      return;
    }

    const lowKey = rawKey.length === 1 ? rawKey.toLowerCase() : rawKey;
    const inModal = Boolean(e.target && modal.contains?.(e.target));
    const onForm = inModal && isFormControl(e.target);

    // Let focused sliders/selects/inputs inside the modal process navigation keys natively;
    // onModalKeyDown will stop them in bubble phase before window/main.js sees them.
    if (onForm && (NAV_KEYS.has(rawKey) || rawKey === "Enter")) {
      return;
    }
    // Let focused buttons inside the modal activate on Space/Enter natively.
    if (inModal && e.target?.tagName?.toUpperCase?.() === "BUTTON" && (rawKey === " " || rawKey === "Enter")) {
      return;
    }

    // S11: Allow Arrow, PageUp/PageDown, Home/End, and Space keys to scroll .es-modal-body
    // cleanly while stopping propagation so core main.js never pans behind the modal.
    if (inModal && (NAV_KEYS.has(rawKey) || rawKey === " ")) {
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
      return;
    }

    const isSearchShortcut = (e.ctrlKey || e.metaKey) && !e.altKey && lowKey === "k";
    if (isSearchShortcut || MAP_HOTKEYS.has(lowKey) || NAV_KEYS.has(rawKey) || rawKey === " ") {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
    }
  };

  // Bubble-phase guard on modal stops form-control keys (e.g. Arrow keys on sliders/selects)
  // after the control handles them, before they reach window/main.js.
  const onModalKeyDown = (e) => {
    if (!isOpen) return;
    if (e.key !== "Tab") {
      e.stopPropagation();
    }
  };

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("keydown", onWindowKeyDown, true);
  }
  modal.addEventListener("keydown", onModalKeyDown);

  const onModalClick = (e) => {
    if (e.target === modal || e.target?.closest?.("[data-close]")) {
      close();
      return;
    }
    const tabBtn = e.target?.closest?.("[data-tab]");
    if (tabBtn) {
      const nextTab = normalizeTab(tabBtn.dataset.tab);
      if (nextTab !== activeTab || !isOpen) setTab(nextTab);
      return;
    }
    const presetBtn = e.target?.closest?.("[data-preset]");
    if (presetBtn) {
      const id = presetBtn.dataset.preset;
      if (PRESETS[id]) {
        draft = clonePolicy(PRESETS[id].policy);
        updateCivicsControlsInPlace();
        onPreset?.(id, clonePolicy(draft));
      }
      return;
    }
    const civicBtn = e.target?.closest?.("[data-civic-col]");
    if (civicBtn) {
      const col = civicBtn.dataset.civicCol;
      const val = civicBtn.dataset.civicVal;
      if (col && val && CIVICS[col]) {
        draft[col] = val;
        updateCivicsControlsInPlace();
      }
      return;
    }
    const fedScenarioBtn = e.target?.closest?.("[data-fed-scenario]");
    if (fedScenarioBtn) {
      const scId = fedScenarioBtn.dataset.fedScenario;
      const sc = FEDERALISM_SCENARIOS[scId];
      if (sc) {
        activeStateOverrides = normalizeStateOverrides(sc.overrides);
        loadStateEditorFor(selectedState);
        syncHeaderBadges();
        renderStatesTab();
        onApplyFederalismScenario?.(scId, getStateOverrides());
      }
      return;
    }
    const fedClearBtn = e.target?.closest?.("[data-fed-clear]");
    if (fedClearBtn) {
      if (fedClearBtn.disabled) return;
      activeStateOverrides = {};
      loadStateEditorFor(selectedState);
      syncHeaderBadges();
      renderStatesTab();
      onClearStateOverrides?.();
      return;
    }
    const archBtn = e.target?.closest?.("[data-state-arch]");
    if (archBtn) {
      const arch = STATE_ARCHETYPES[archBtn.dataset.stateArch];
      if (arch) {
        stateEditor = {
          taxDelta: arch.override.taxDelta,
          housing: arch.override.housing,
          labour: arch.override.labour,
        };
        syncStateEditorInPlace();
      }
      return;
    }
    const statePickBtn = e.target?.closest?.("[data-state-pick]");
    if (statePickBtn) {
      loadStateEditorFor(statePickBtn.dataset.statePick);
      renderStatesTab();
      return;
    }
    const stateRemoveBtn = e.target?.closest?.("[data-state-remove]");
    if (stateRemoveBtn) {
      const abbr = stateRemoveBtn.dataset.stateRemove;
      if (abbr && Object.hasOwn(activeStateOverrides, abbr)) {
        const next = { ...activeStateOverrides };
        delete next[abbr];
        activeStateOverrides = normalizeStateOverrides(next);
        if (abbr === selectedState) loadStateEditorFor(selectedState);
        syncHeaderBadges();
        renderStatesTab();
        onSetStateOverride?.(abbr, null);
      }
      return;
    }
    const stateApplyBtn = e.target?.closest?.("[data-state-apply]");
    if (stateApplyBtn) {
      const nextMap = { ...activeStateOverrides, [selectedState]: { ...stateEditor } };
      activeStateOverrides = normalizeStateOverrides(nextMap);
      const committedPkg = activeStateOverrides[selectedState]
        ? { ...activeStateOverrides[selectedState] }
        : null;
      loadStateEditorFor(selectedState);
      syncHeaderBadges();
      renderStatesTab();
      onSetStateOverride?.(selectedState, committedPkg);
      return;
    }
    const stateResetBtn = e.target?.closest?.("[data-state-reset]");
    if (stateResetBtn) {
      if (stateResetBtn.disabled) return;
      const had = Object.hasOwn(activeStateOverrides, selectedState);
      const next = { ...activeStateOverrides };
      delete next[selectedState];
      activeStateOverrides = normalizeStateOverrides(next);
      loadStateEditorFor(selectedState);
      syncHeaderBadges();
      renderStatesTab();
      if (had) onSetStateOverride?.(selectedState, null);
      return;
    }
    const actBtn = e.target?.closest?.("[data-act]");
    if (actBtn) {
      const act = actBtn.dataset.act;
      const applied = clonePolicy(draft);
      const presetId = detectMatchingPreset(applied);
      const shockPayload = getDraftShock();
      const fedPayload = getStateOverrides();
      committed = clonePolicy(applied);
      committedShock = normalizeShockDraft(shockPayload);
      close();
      if (act === "enact") {
        onApply?.(applied, { mode: "enact", presetId, shock: shockPayload, stateOverrides: fedPayload });
      } else if (act === "compare") {
        if (typeof onCompare === "function") {
          onCompare(applied, { mode: "compare", resetTurn: false, presetId, shock: shockPayload, stateOverrides: fedPayload });
        } else {
          onApply?.(applied, { mode: "restart", resetTurn: false, presetId, shock: shockPayload, stateOverrides: fedPayload });
        }
      } else {
        onApply?.(applied, { mode: "restart", resetTurn: true, presetId, shock: shockPayload, stateOverrides: fedPayload });
      }
    }
  };

  const onModalInput = (e) => {
    const inp = e.target?.closest?.("input[data-slider]");
    if (inp) {
      const key = inp.dataset.slider;
      const num = Number(inp.value);
      if (key && Number.isFinite(num)) {
        draft[key] = Number(num.toFixed(6));
        updateCivicsControlsInPlace();
      }
      return;
    }
    const stTax = e.target?.closest?.("input[data-state-tax]");
    if (stTax) {
      const num = Number(stTax.value);
      if (Number.isFinite(num)) {
        const clamped = Math.min(STATE_TAX_DELTA_RANGE.max, Math.max(STATE_TAX_DELTA_RANGE.min, num));
        const snapped = Math.round(clamped * 100) / 100;
        stateEditor.taxDelta = snapped === 0 ? 0 : snapped;
        syncStateEditorInPlace();
      }
    }
  };

  const onModalChange = (e) => {
    const shockSel = e.target?.closest?.("[data-shock-select]");
    if (shockSel) {
      const nextId = shockSel.value;
      if (nextId === DEFAULT_SHOCK_ID || !Object.hasOwn(SHOCK_PROFILES, nextId)) {
        draftShock = { id: DEFAULT_SHOCK_ID, onsetTurn: 0, onset: 0 };
      } else {
        const prevOnset = draftShock.onsetTurn >= 1
          ? draftShock.onsetTurn
          : (SHOCK_PROFILES[nextId]?.defaultOnsetTurn || DEFAULT_SHOCK_ONSET);
        draftShock = { id: nextId, onsetTurn: prevOnset, onset: prevOnset };
      }
      syncShockPickerInPlace();
      onChangeShock?.(getDraftShock());
      return;
    }
    const onsetSel = e.target?.closest?.("[data-shock-onset]");
    if (onsetSel) {
      const parsed = Math.round(Number(onsetSel.value));
      if (draftShock.id !== DEFAULT_SHOCK_ID && Number.isFinite(parsed) && parsed >= 1 && parsed <= 20) {
        draftShock = { id: draftShock.id, onsetTurn: parsed, onset: parsed };
        syncShockPickerInPlace();
        onChangeShock?.(getDraftShock());
      }
      return;
    }
    const stateSel = e.target?.closest?.("[data-state-select]");
    if (stateSel) {
      loadStateEditorFor(stateSel.value);
      renderStatesTab();
      return;
    }
    const hSel = e.target?.closest?.("[data-state-housing]");
    if (hSel) {
      stateEditor.housing = hSel.value || null;
      syncStateEditorInPlace();
      return;
    }
    const lSel = e.target?.closest?.("[data-state-labour]");
    if (lSel) {
      stateEditor.labour = lSel.value || null;
      syncStateEditorInPlace();
    }
  };

  modal.addEventListener("click", onModalClick);
  modal.addEventListener("input", onModalInput);
  modal.addEventListener("change", onModalChange);

  function destroy() {
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("keydown", onWindowKeyDown, true);
    }
    modal.removeEventListener("keydown", onModalKeyDown);
    modal.removeEventListener("click", onModalClick);
    modal.removeEventListener("input", onModalInput);
    modal.removeEventListener("change", onModalChange);
    robustness.destroy();
    dials.destroy();
    modal.remove?.();
  }

  return {
    el: modal,
    dials,
    robustness,
    open,
    close,
    setTab,
    setPolicy,
    setTurn,
    setOverrides,
    setParams,
    setShock,
    setStateOverrides,
    refreshSensitivity,
    getDraftPolicy: () => clonePolicy(draft),
    getDraftShock,
    getStateOverrides,
    getDraftOverrides: () => dials.getDraftOverrides(),
    getActiveParams: () => activeParams,
    get activeTab() { return activeTab; },
    get isOpen() { return isOpen; },
    destroy,
  };
}
