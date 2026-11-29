// Civ IV-inspired 4-Column National Civics & Policy Modal + Interactive Model Book.
// Uses a capture-phase window keydown listener to close on Escape, trap Tab focus inside
// the open dialog, and swallow map hotkeys so core main.js never pans behind the modal.

import {
  PARAMS_V2,
  CIVICS,
  SLIDERS,
  PRESETS,
  MODEL_BOOK_DIALS,
  withOverrides,
} from "../../sim/params.js";
import {
  clonePolicy as clonePolicyCore,
  detectPresetId,
  CIVIC_KEYS,
} from "../../sim/presets.js";
import { MODEL_VERSION, BASELINE_YEAR } from "../../sim/types.js";
import { esc } from "../../format.js";
import { SIM_BRAND } from "./brand.js";
import { createModelBookDials } from "./dials.js";

const MINUS = "\u2212";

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
  if (!paramsOrOverrides) return PARAMS_V2;
  if (isParamRegistry(paramsOrOverrides)) return paramsOrOverrides;
  return withOverrides(paramsOrOverrides, PARAMS_V2);
}

function extractOverridesFromParams(params) {
  const out = {};
  if (!isParamRegistry(params) || params === PARAMS_V2) return out;
  for (const dial of MODEL_BOOK_DIALS) {
    const spec = params[dial.key];
    if (spec && typeof spec.value === "number" && Math.abs(spec.value - dial.defaultValue) > 1e-12) {
      out[dial.key] = spec.value;
    }
  }
  return out;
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

function civicParamVal(key, params = PARAMS_V2) {
  return params?.[key]?.value ?? PARAMS_V2[key]?.value ?? 0;
}

export function civicOptionEffectLine(colId, opt, params = PARAMS_V2) {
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
  return "";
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
  paramsOrOverrides = PARAMS_V2,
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

/** Build structured Model Book sections directly from `params` (default PARAMS_V2) as a fallback. */
export function buildFallbackModelBook(params = PARAMS_V2) {
  const P = resolveParams(params);
  const grouped = new Map();
  for (const [key, spec] of Object.entries(P)) {
    const grp = spec.group || "other";
    if (!grouped.has(grp)) grouped.set(grp, []);
    grouped.get(grp).push({ key, ...spec });
  }
  const sections = [];
  for (const [id, list] of grouped.entries()) {
    const meta = BOOK_GROUP_META[id] || { title: id, summary: "" };
    sections.push({
      id,
      title: meta.title,
      summary: meta.summary,
      equations: [],
      params: list,
    });
  }
  sections.disclosures = [...DEFAULT_DISCLOSURES];
  return sections;
}

function normalizeBookPayload(raw, activeParams = PARAMS_V2) {
  if (Array.isArray(raw) && raw.length) {
    const disclosures = Array.isArray(raw.disclosures) && raw.disclosures.length
      ? raw.disclosures
      : DEFAULT_DISCLOSURES;
    return { sections: raw, channels: BALANCED_CHANNELS, disclosures };
  }
  if (raw && typeof raw === "object" && Array.isArray(raw.sections) && raw.sections.length) {
    return {
      sections: raw.sections,
      channels: Array.isArray(raw.channels) && raw.channels.length ? raw.channels : BALANCED_CHANNELS,
      disclosures: Array.isArray(raw.disclosures) && raw.disclosures.length
        ? raw.disclosures
        : DEFAULT_DISCLOSURES,
    };
  }
  return {
    sections: buildFallbackModelBook(activeParams),
    channels: BALANCED_CHANNELS,
    disclosures: DEFAULT_DISCLOSURES,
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

/**
 * Create the 4-Column Civ IV Civics & Interactive Model Book modal.
 * @param {{
 *   onApply?: (policy: object, meta: { mode: "enact"|"restart", resetTurn?: boolean, presetId: string }) => void,
 *   onCompare?: (policy: object, meta: { mode: "compare", resetTurn?: boolean, presetId: string }) => void,
 *   onPreset?: (presetId: string, policy: object) => void,
 *   onClose?: () => void,
 *   onApplyRules?: (overrides: Record<string, number>, meta: { rulesSig: string, modifiedCount: number }) => void,
 *   onResetRules?: () => void,
 *   getBookData?: (params?: object) => any,
 * }} [opts]
 */
export function createCivicsModal({
  onApply,
  onCompare,
  onPreset,
  onClose,
  onApplyRules,
  onResetRules,
  getBookData,
} = {}) {
  const modal = document.createElement("div");
  modal.id = "econsim-modal";
  modal.className = "modal";
  modal.hidden = true;

  let activeTab = "civics";
  let draft = clonePolicy(PRESETS.status_quo.policy);
  let committed = clonePolicy(PRESETS.status_quo.policy);
  let activeOverrides = {};
  let activeParams = PARAMS_V2;
  let currentTurn = 0;
  let currentYear = BASELINE_YEAR;
  let baselineDeficitGdp = DEFAULT_TURN0_DEFICIT_GDP;
  let isOpen = false;
  let restoreFocus = null;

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
          <button type="button" class="es-modal-tab" role="tab" data-tab="civics" aria-selected="true">Civics &amp; Policies</button>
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

  const dials = createModelBookDials({
    onApplyRules: (nextOverrides, meta) => {
      activeOverrides = { ...nextOverrides };
      activeParams = withOverrides(activeOverrides, PARAMS_V2);
      syncHeaderRulesBadge();
      onApplyRules?.(activeOverrides, meta);
      if (isOpen) render();
    },
    onResetRules: () => {
      activeOverrides = {};
      activeParams = PARAMS_V2;
      syncHeaderRulesBadge();
      onResetRules?.();
      if (isOpen) render();
    },
  });

  function syncHeaderRulesBadge() {
    if (!modalRulesBadgeEl) return;
    const count = Object.keys(activeOverrides).length;
    modalRulesBadgeEl.hidden = count === 0;
    modalRulesBadgeEl.textContent = `Custom Rules (${count})`;
  }

  function syncTabButtons() {
    modal.querySelectorAll(".es-modal-tab").forEach((btn) => {
      const on = btn.dataset.tab === activeTab;
      btn.setAttribute("aria-selected", String(on));
    });
    if (titleEl) {
      titleEl.textContent = activeTab === "book"
        ? "Model Book \u2014 Rules & Sources"
        : "National Civics & Policies";
    }
    syncHeaderRulesBadge();
  }

  function detachDialsBeforeInnerHtml() {
    if (dials.el.parentNode && bodyEl.contains?.(dials.el)) {
      dials.el.remove?.();
    }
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
              `<span class="es-civic-card-top"><span class="es-civic-name">${esc(opt.label)}</span><span class="es-civic-radio" aria-hidden="true"></span></span>` +
              `<span class="es-civic-desc">${esc(opt.summary)}</span>` +
              `<span class="es-civic-fx">${esc(fx)}</span>` +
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
        `<span class="es-presets-lbl">Presets</span>${presetsHtml}` +
      `</div>` +
      `<p class="es-preset-summary" data-preset-summary>${esc(presetObj ? presetObj.summary : "Custom national policy mix \u2014 inspect fiscal balance preview below before committing.")}</p>` +
      `<div class="es-civics-grid">${civicsHtml}</div>` +
      `<h3 class="es-sec-heading">Combined Effective Fiscal &amp; Trade Rates</h3>` +
      `<div class="es-sliders-grid">${slidersHtml}</div>`;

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

    renderFooter();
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

  function renderBookTab() {
    detachDialsBeforeInnerHtml();

    let raw = null;
    try {
      raw = typeof getBookData === "function" ? getBookData(activeParams) : null;
    } catch {
      raw = null;
    }
    const { sections, channels, disclosures } = normalizeBookPayload(raw, activeParams);

    function resolveParamDisplay(p) {
      const baseSpec = p.key ? PARAMS_V2[p.key] : null;
      const liveVal = p.key && activeParams[p.key] ? activeParams[p.key].value : p.value;
      const isModified = Boolean(
        baseSpec && typeof liveVal === "number" && Math.abs(liveVal - baseSpec.value) > 1e-12,
      );
      const effectiveBasis = isModified ? "custom" : (p.basis || "calibrated");
      return { liveVal, isModified, effectiveBasis };
    }

    let citedParams = 0;
    let calibratedParams = 0;
    let customParams = 0;
    for (const sec of sections) {
      for (const p of sec.params || []) {
        const { effectiveBasis } = resolveParamDisplay(p);
        if (effectiveBasis === "cited") citedParams++;
        else if (effectiveBasis === "custom") customParams++;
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

    const sectionsHtml = sections
      .map((sec) => {
        const eqsHtml = Array.isArray(sec.equations) && sec.equations.length
          ? sec.equations.map((eq) => `<code class="es-channel-eq">${esc(eq)}</code>`).join("")
          : "";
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
          `<table class="es-book-table">` +
            `<thead><tr><th>Parameter</th><th class="num">Value</th><th class="num">Range</th><th>Basis</th><th>Source / Calibration Note</th></tr></thead>` +
            `<tbody>${rowsHtml}</tbody>` +
          `</table>` +
        `</section>`;
      })
      .join("");

    const customLegendHtml = customParams > 0
      ? `<span><span class="es-basis-badge custom">custom</span> User-overridden dial value (${customParams})</span>`
      : "";

    bodyEl.innerHTML =
      `<div data-dials-host></div>` +
      `<div class="es-book-intro">` +
        `<p><b>Dynamic 20-Sector U.S. Macroeconomic Model with Shift-Share Regional Incidence</b> (${esc(MODEL_VERSION)}). ` +
        `All structural parameters used by the simulation engine are exposed below (20-sector &amp; quintile baseline tables live in <code>web/data/macro_baseline.json</code>). Every trajectory is 100% deterministic.</p>` +
        `<p class="muted">${esc(SIM_BRAND.creditLine)}</p>` +
        `<div class="es-book-legend">` +
          `<span><span class="es-basis-badge cited">cited</span> Direct published parameter value (${citedParams})</span>` +
          `<span><span class="es-basis-badge calibrated">calibrated</span> Structural calibration / literature-anchored (${calibratedParams})</span>` +
          customLegendHtml +
        `</div>` +
      `</div>` +
      renderDisclosuresHtml(disclosures) +
      `<h3 class="es-sec-heading">Eight Balanced Economic Channels</h3>` +
      `<div class="es-channels-grid">${channelsHtml}</div>` +
      sectionsHtml;

    const dialsHost = bodyEl.querySelector("[data-dials-host]");
    if (dialsHost) dialsHost.appendChild(dials.el);

    renderFooter();
  }

  function render() {
    syncTabButtons();
    if (activeTab === "book") renderBookTab();
    else renderCivicsTab();
  }

  function setTab(tab) {
    activeTab = tab === "book" ? "book" : "civics";
    render();
  }

  function applyRulesState({ overrides, params } = {}) {
    if (overrides !== undefined) {
      dials.setOverrides(overrides);
      activeOverrides = dials.getCommittedOverrides();
      activeParams = isParamRegistry(params) ? params : withOverrides(activeOverrides, PARAMS_V2);
    } else if (isParamRegistry(params)) {
      activeParams = params;
      activeOverrides = extractOverridesFromParams(params);
      dials.setOverrides(activeOverrides);
    }
    syncHeaderRulesBadge();
  }

  function setOverrides(overrides = null) {
    applyRulesState({ overrides: overrides || {} });
    if (isOpen) render();
  }

  function setParams(params = PARAMS_V2) {
    applyRulesState({ params: resolveParams(params) });
    if (isOpen) render();
  }

  function setPolicy(policy, _presetId, opts = {}) {
    draft = clonePolicy(policy);
    committed = clonePolicy(policy);
    if (Number.isFinite(opts?.baselineDeficitGdp)) {
      baselineDeficitGdp = opts.baselineDeficitGdp;
    }
    if (opts?.overrides !== undefined || opts?.ruleOverrides !== undefined || opts?.params !== undefined) {
      applyRulesState({
        overrides: opts.overrides ?? opts.ruleOverrides,
        params: opts.params,
      });
    }
    if (isOpen && activeTab === "civics") updateCivicsControlsInPlace();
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

    activeTab = normalized.tab === "book" ? "book" : "civics";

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

    // Let focused sliders/inputs inside the modal process navigation/slider keys natively;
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

  // Bubble-phase guard on modal stops form-control keys (e.g. Arrow keys on sliders)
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
      setTab(tabBtn.dataset.tab);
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
    const actBtn = e.target?.closest?.("[data-act]");
    if (actBtn) {
      const act = actBtn.dataset.act;
      const applied = clonePolicy(draft);
      const presetId = detectMatchingPreset(applied);
      committed = clonePolicy(applied);
      close();
      if (act === "enact") {
        onApply?.(applied, { mode: "enact", presetId });
      } else if (act === "compare") {
        if (typeof onCompare === "function") {
          onCompare(applied, { mode: "compare", resetTurn: false, presetId });
        } else {
          onApply?.(applied, { mode: "restart", resetTurn: false, presetId });
        }
      } else {
        onApply?.(applied, { mode: "restart", resetTurn: true, presetId });
      }
    }
  };

  const onModalInput = (e) => {
    const inp = e.target?.closest?.("input[data-slider]");
    if (!inp) return;
    const key = inp.dataset.slider;
    const num = Number(inp.value);
    if (key && Number.isFinite(num)) {
      draft[key] = Number(num.toFixed(6));
      updateCivicsControlsInPlace();
    }
  };

  modal.addEventListener("click", onModalClick);
  modal.addEventListener("input", onModalInput);

  function destroy() {
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("keydown", onWindowKeyDown, true);
    }
    modal.removeEventListener("keydown", onModalKeyDown);
    modal.removeEventListener("click", onModalClick);
    modal.removeEventListener("input", onModalInput);
    dials.destroy();
    modal.remove?.();
  }

  return {
    el: modal,
    dials,
    open,
    close,
    setTab,
    setPolicy,
    setOverrides,
    setParams,
    getDraftPolicy: () => clonePolicy(draft),
    getDraftOverrides: () => dials.getDraftOverrides(),
    getActiveParams: () => activeParams,
    get activeTab() { return activeTab; },
    get isOpen() { return isOpen; },
    destroy,
  };
}
