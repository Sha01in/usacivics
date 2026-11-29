// Civ IV-inspired National Civics & Policy Modal + Read-Only Model Book.
// Uses a capture-phase window keydown listener to close on Escape and swallow
// map hotkeys so core main.js never pans or switches lenses behind the modal.

import { PARAMS_V1, CIVICS, SLIDERS, PRESETS } from "../../sim/params.js";
import { MODEL_VERSION, BASELINE_YEAR } from "../../sim/types.js";
import { esc } from "../../format.js";
import { SIM_BRAND } from "./brand.js";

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
  labor: { title: "Labor Supply, Hours & Quintile Purchasing Power", summary: "Extensive/intensive labor supply, transfer phase-outs, queue time loss, and inflation wage drag." },
  ownership: { title: "Ownership Civics & Soft-Budget Constraints", summary: "Target state-owned enterprise share, expropriation risk spreads, and allocative efficiency drag." },
  prices: { title: "Price Controls & Repressed Inflation", summary: "Administrative price ceilings, repressed price gap accumulation, rationing shortages, and inflation dispersion." },
  fiscal: { title: "Fiscal Accounts, Taxable-Income Elasticities & Debt", summary: "Laffer-concave tax bases, debt rollover, Laubach yield slope, and sovereign risk curvature." },
  money: { title: "Monetary Policy, Taylor Rule & Expectations", summary: "Central-bank independence, Taylor total-response coefficients, and deficit monetization pass-through." },
  trade: { title: "Rest-of-World Tariffs, Retaliation & Onshoring", summary: "Import pass-through, Armington substitution ramp, export RER offset, and domestic onshoring lag." },
  tomorrow: { title: "Forward Sustainability ('Tomorrow') Factors", summary: "Potential output per capita discounted by debt-overhang and inflation/repressed-gap stability." },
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
    title: "3. Labor Supply, Productivity/Hours Split & Quintile Today",
    summary: "Taxes and transfer phase-outs reduce hours worked separately from frontier technology. Cash disposable purchasing power is tracked separately for Median and Bottom 20% households, adjusted for inflation drag and rationing shortages.",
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

function isFormControl(target) {
  const tag = target?.tagName?.toUpperCase?.();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(target?.isContentEditable);
}

export function clonePolicy(policy) {
  const src = policy || PRESETS.status_quo.policy;
  return {
    ownership: src.ownership ?? "private",
    prices: src.prices ?? "market",
    money: src.money ?? "independent_fed",
    labor_tax: Number(src.labor_tax ?? PRESETS.status_quo.policy.labor_tax),
    corp_tax: Number(src.corp_tax ?? PRESETS.status_quo.policy.corp_tax),
    consumption_tax: Number(src.consumption_tax ?? PRESETS.status_quo.policy.consumption_tax),
    transfers: Number(src.transfers ?? PRESETS.status_quo.policy.transfers),
    public_invest: Number(src.public_invest ?? PRESETS.status_quo.policy.public_invest),
    tariff_rate: Number(src.tariff_rate ?? PRESETS.status_quo.policy.tariff_rate),
  };
}

export function detectMatchingPreset(policy) {
  if (!policy) return "status_quo";
  for (const [id, def] of Object.entries(PRESETS)) {
    const p = def.policy;
    const sameCivics =
      policy.ownership === p.ownership &&
      policy.prices === p.prices &&
      policy.money === p.money;
    if (!sameCivics) continue;
    let sameSliders = true;
    for (const s of SLIDERS) {
      if (Math.abs((policy[s.key] ?? 0) - p[s.key]) > 1e-4) {
        sameSliders = false;
        break;
      }
    }
    if (sameSliders) return id;
  }
  return "custom";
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

function civicParamVal(key) {
  return PARAMS_V1[key]?.value ?? 0;
}

function civicOptionEffectLine(colId, opt) {
  if (colId === "ownership") {
    const soe = Math.round(civicParamVal(opt.soeKey) * 100);
    const exprop = (civicParamVal(opt.expropKey) * 100).toFixed(1);
    return `Target SOE ${soe}% \u00b7 Exprop spread +${exprop}%`;
  }
  if (colId === "prices") {
    const chi = Math.round(civicParamVal(opt.chiKey) * 100);
    const beta = Math.round(civicParamVal(opt.betaKey) * 100);
    return chi === 0 ? "Market clearing \u00b7 0% basket capped" : `Cap bite ${chi}% \u00b7 ${beta}% CPI basket`;
  }
  if (colId === "money") {
    const pi = civicParamVal(opt.piKey).toFixed(2);
    const mon = Math.round(civicParamVal(opt.monKey) * 100);
    const dmon = Math.round(civicParamVal(opt.dmonKey) * 100);
    return mon === 0
      ? `Taylor \u03a6_\u03c0 ${pi} \u00b7 0% monetization`
      : `Taylor \u03a6_\u03c0 ${pi} \u00b7 Monetize ${mon}% (> ${dmon}% def)`;
  }
  return "";
}

/**
 * Compute an instant Year-1 behavioral fiscal preview for a draft PolicyPackage
 * relative to the engine's Turn-0 baseline deficit using PARAMS_V1 elasticities.
 */
export function estimateFiscalPreview(policy, baselineDeficitGdp = DEFAULT_TURN0_DEFICIT_GDP) {
  const p = clonePolicy(policy);
  const b = PRESETS.status_quo.policy;
  const baseDeficit = Number.isFinite(baselineDeficitGdp)
    ? baselineDeficitGdp
    : DEFAULT_TURN0_DEFICIT_GDP;

  const etiLaborAvoid =
    PARAMS_V1.eti_labor_avoid?.value ??
    Math.max(0, PARAMS_V1.eti_labor_total.value - PARAMS_V1.labor_ext_elas.value);
  const etiL = etiLaborAvoid + PARAMS_V1.labor_supply_total.value * 0.5;
  const etiK = PARAMS_V1.eti_corp.value;
  const etiC = PARAMS_V1.eti_cons.value;
  const pass = PARAMS_V1.tariff_passthrough.value;
  const sigma = PARAMS_V1.armington_sigma_sr.value;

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
  const theta = civicParamVal(ownOpt.soeKey);
  const theta0 = PARAMS_V1.soe_target_private.value;
  const soeSub = (t) => PARAMS_V1.soe_bailout_linear.value * t + PARAMS_V1.soe_bailout_quad.value * t * t;
  const soeDelta = soeSub(theta) - soeSub(theta0);

  const outlayDelta = (p.transfers - b.transfers) + (p.public_invest - b.public_invest) + soeDelta;
  const deficitDelta = outlayDelta - revDelta;
  const estDeficitGdp = baseDeficit + deficitDelta;

  const moneyOpt = CIVICS.money.options.find((o) => o.id === p.money) || CIVICS.money.options[0];
  const monShare = civicParamVal(moneyOpt.monKey);
  const monThresh = civicParamVal(moneyOpt.dmonKey);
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

/** Build structured Model Book sections directly from PARAMS_V1 as a read-only fallback. */
export function buildFallbackModelBook(params = PARAMS_V1) {
  const grouped = new Map();
  for (const [key, spec] of Object.entries(params)) {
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

function normalizeBookPayload(raw) {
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
    sections: buildFallbackModelBook(PARAMS_V1),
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
 * Create the Civ IV Civics & Read-Only Model Book modal.
 * @param {{
 *   onApply?: (policy: object, meta: { mode: "enact"|"restart", resetTurn?: boolean, presetId: string }) => void,
 *   onPreset?: (presetId: string, policy: object) => void,
 *   onClose?: () => void,
 *   getBookData?: () => any,
 * }} [opts]
 */
export function createCivicsModal({ onApply, onPreset, onClose, getBookData } = {}) {
  const modal = document.createElement("div");
  modal.id = "econsim-modal";
  modal.className = "modal";
  modal.hidden = true;

  let activeTab = "civics";
  let draft = clonePolicy(PRESETS.status_quo.policy);
  let committed = clonePolicy(PRESETS.status_quo.policy);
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
        <div class="es-modal-tabs" role="tablist" aria-label="Simulator Reference">
          <button type="button" class="es-modal-tab" role="tab" data-tab="civics" aria-selected="true">Civics &amp; Policies</button>
          <button type="button" class="es-modal-tab" role="tab" data-tab="book" aria-selected="false">Model Book</button>
        </div>
        <span class="es-disclaimer-pill">${esc(SIM_BRAND.disclaimer)}</span>
        <button type="button" class="icon-btn" data-close aria-label="Close simulator modal (Esc)" title="Close (Esc)">\u2715</button>
      </header>
      <div class="es-modal-body" data-modal-body></div>
      <footer class="es-modal-foot" data-modal-foot></footer>
    </div>
  `;

  const bodyEl = modal.querySelector("[data-modal-body]");
  const footEl = modal.querySelector("[data-modal-foot]");
  const titleEl = modal.querySelector("#es-modal-title");

  function syncTabButtons() {
    modal.querySelectorAll(".es-modal-tab").forEach((btn) => {
      const on = btn.dataset.tab === activeTab;
      btn.setAttribute("aria-selected", String(on));
    });
    if (titleEl) {
      titleEl.textContent = activeTab === "book"
        ? "Model Book \u2014 Equations & Sources"
        : "National Civics & Policies";
    }
  }

  function renderCivicsTab() {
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
            const fx = civicOptionEffectLine(col.id, opt);
            return `<button type="button" class="es-civic-card${sel ? " selected" : ""}" role="radio" aria-checked="${sel}" data-civic-col="${esc(col.id)}" data-civic-val="${esc(opt.id)}">` +
              `<span class="es-civic-card-top"><span class="es-civic-name">${esc(opt.label)}</span><span class="es-civic-radio" aria-hidden="true"></span></span>` +
              `<span class="es-civic-desc">${esc(opt.summary)}</span>` +
              `<span class="es-civic-fx">${esc(fx)}</span>` +
              `</button>`;
          })
          .join("");
        return `<div class="es-civic-col" role="radiogroup" aria-label="${esc(col.label)}">` +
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

    const preview = estimateFiscalPreview(draft, baselineDeficitGdp);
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
        `<button type="button" class="es-btn es-btn-primary" data-act="compare" title="Re-run from ${BASELINE_YEAR} with this regime and view Year ${currentYear} immediately for A/B comparison">Compare at ${currentYear}</button>` +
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
    let raw = null;
    try {
      raw = typeof getBookData === "function" ? getBookData() : null;
    } catch {
      raw = null;
    }
    const { sections, channels, disclosures } = normalizeBookPayload(raw);

    let totalParams = 0;
    let citedParams = 0;
    for (const sec of sections) {
      for (const p of sec.params || []) {
        totalParams++;
        if (p.basis === "cited") citedParams++;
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
            const basis = p.basis || "calibrated";
            const rangeStr = Array.isArray(p.range) && p.range.length === 2
              ? `[${fmtParamNumber(p.range[0])}, ${fmtParamNumber(p.range[1])}]`
              : "\u2013";
            return `<tr data-param-key="${esc(p.key || "")}">` +
              `<td><b>${esc(p.label || p.key)}</b><span class="es-book-key">${esc(p.key || "")}</span></td>` +
              `<td class="num"><b>${esc(fmtParamNumber(p.value))}</b>${p.unit ? ` <span class="muted">${esc(p.unit)}</span>` : ""}</td>` +
              `<td class="num">${esc(rangeStr)}</td>` +
              `<td><span class="es-basis-badge ${esc(basis)}">${esc(basis)}</span></td>` +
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

    bodyEl.innerHTML =
      `<div class="es-book-intro">` +
        `<p><b>Dynamic 20-Sector U.S. Macroeconomic Model with Shift-Share Regional Incidence</b> (${esc(MODEL_VERSION)}). ` +
        `All structural parameters used by the simulation engine are exposed below (20-sector &amp; quintile baseline tables live in <code>web/data/macro_baseline.json</code>). Every trajectory is 100% deterministic.</p>` +
        `<p class="muted">${esc(SIM_BRAND.creditLine)}</p>` +
        `<div class="es-book-legend">` +
          `<span><span class="es-basis-badge cited">cited</span> Direct published parameter value (${citedParams})</span>` +
          `<span><span class="es-basis-badge calibrated">calibrated</span> Structural calibration / literature-anchored (${totalParams - citedParams})</span>` +
        `</div>` +
      `</div>` +
      renderDisclosuresHtml(disclosures) +
      `<h3 class="es-sec-heading">Eight Balanced Economic Channels</h3>` +
      `<div class="es-channels-grid">${channelsHtml}</div>` +
      sectionsHtml;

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

  function setPolicy(policy, _presetId, opts = {}) {
    draft = clonePolicy(policy);
    committed = clonePolicy(policy);
    if (Number.isFinite(opts?.baselineDeficitGdp)) {
      baselineDeficitGdp = opts.baselineDeficitGdp;
    }
    if (isOpen && activeTab === "civics") updateCivicsControlsInPlace();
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
    activeTab = normalized.tab === "book" ? "book" : "civics";

    if (!isOpen && typeof document !== "undefined") {
      restoreFocus = document.activeElement || null;
    }
    isOpen = true;
    modal.hidden = false;
    render();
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

  // Capture-phase keydown handler: Escape closes the modal; non-Escape map hotkeys
  // are swallowed while open so core main.js never pans or switches lenses behind it (S5).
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
    const lowKey = rawKey.length === 1 ? rawKey.toLowerCase() : rawKey;
    const inModal = Boolean(e.target && modal.contains?.(e.target));
    const onForm = inModal && isFormControl(e.target);

    // Let focused sliders/inputs inside the modal process navigation/slider keys natively;
    // onModalKeyDown will stop them in bubble phase before window/main.js sees them.
    if (onForm && (NAV_KEYS.has(rawKey) || rawKey === "Tab" || rawKey === "Enter")) {
      return;
    }
    // Let focused buttons inside the modal activate on Space/Enter natively.
    if (inModal && e.target?.tagName?.toUpperCase?.() === "BUTTON" && (rawKey === " " || rawKey === "Enter")) {
      return;
    }
    if (rawKey === "Tab") return;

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
        onApply?.(applied, { mode: "restart", resetTurn: false, presetId });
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
      draft[key] = num;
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
    modal.remove?.();
  }

  return {
    el: modal,
    open,
    close,
    setTab,
    setPolicy,
    getDraftPolicy: () => clonePolicy(draft),
    get activeTab() { return activeTab; },
    get isOpen() { return isOpen; },
    destroy,
  };
}
