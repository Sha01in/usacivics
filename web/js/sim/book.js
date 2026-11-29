// Dynamic Model Book data builder sourced directly from PARAMS_V2 (or custom withOverrides registry).
// Guarantees the in-app Model Book and simulation engine share the exact same parameter registry.
// Pure DOM-free ES module; imports strictly within web/js/sim/.

import { PARAMS_V2, CIVICS } from "./params.js";

/** Explicit Model Limitations & Calibration Disclosures surfaced in the Model Book UI. */
export const MODEL_DISCLOSURES = Object.freeze([
  Object.freeze({
    id: "price_controls",
    title: "Stylized Price-Control Shortages & Regime Bounds",
    text: "Price-control shortage magnitudes (pc_chi_targeted, pc_beta_targeted, pc_drift_kappa, pc_shortage_elas) are stylized for simulation legibility rather than econometrically estimated and do not credit incumbent gains from lower capped prices. Two Command Economy headline figures reflect explicit model bounds: the ~48% shortage reflects the pc_gap_max repressed-gap ceiling, and headline unemployment (~9.4%) reflects the +4% cyclical output-gap ceiling (gap_max) alongside structural NAIRU and shortage frictions.",
  }),
  Object.freeze({
    id: "today_scope",
    title: "Cash-Only Purchasing Power ('Today')",
    text: "'Today' tracks real after-tax cash disposable purchasing power only. It excludes the consumption value of in-kind public services (healthcare, education, childcare, transit) and values additional leisure at zero when hours worked decline.",
  }),
  Object.freeze({
    id: "labor_timing",
    title: "Labor Supply & Labour Civic Transition",
    text: "Extensive and intensive hours respond within-period to after-tax keep-shares (transfer_work_drag applies only above baseline), while Labour civic reforms (Sectoral Bargaining, Strict Job Protection) transition gradually with a labour_halflife_yr half-life and preserve aggregate labor-income conservation.",
  }),
  Object.freeze({
    id: "labour_civic",
    title: "Stylized Labour Civic Benchmarks",
    text: "Labour civic parameters (lab_omega_*, lab_nairu_*, lab_comp_*, lab_unemp_q1_inc) are stylized institutional benchmarks calibrated for qualitative direction (Calmfors & Driffill, Hopenhayn & Rogerson, Blanchard & Wolfers, Farber et al.) rather than direct econometric point estimates.",
  }),
  Object.freeze({
    id: "tomorrow_benchmark",
    title: "Forward Sustainability ('Tomorrow') Benchmarks",
    text: "'Tomorrow's 100% Debt/GDP linear threshold (tmrw_debt_thresh1) and 145% convex inflection (tmrw_debt_thresh2) are structural fiscal-space benchmarks rather than sharp empirical cliffs.",
  }),
  Object.freeze({
    id: "trade_invoicing",
    title: "Dominant-Currency Trade Invoicing & Reallocation",
    text: "Dollar appreciation (rer_offset) reduces U.S. export competitiveness without lowering dollar-invoiced import prices (Gopinath et al. 2020). Export-sector output losses assume half of displaced export resources reallocate domestically (1/2 factor), and tariff CPI pass-through smooths at a 1/yr rate.",
  }),
  Object.freeze({
    id: "regional_migration",
    title: "Zero-Sum Domestic Migration & BEA Disclosure Masking",
    text: "Domestic inter-state and inter-metro migration is strictly nationally zero-sum across 49 states + AK_HI and 524 CBSAs + non-CBSA rural residual (capped at +/-mig_rate_cap/yr). Simulated metro views preserve null employment on the 4 suppressed micro areas and mask BEA-undisclosed industry cells.",
  }),
  Object.freeze({
    id: "baseline_tables",
    title: "Baseline Sector, Quintile & Regional Tables",
    text: "All 20-sector BEA/CBO structural coefficients, 5-quintile income/transfer/import shares, and FY2025 fiscal bases live in web/data/macro_baseline.json. Regional FAF5 trade-tilt bounds (MAX_TILT_ABS = 0.50) live in web/js/sim/regional.js.",
  }),
]);

function pv(params, key, fallback) {
  const spec = params?.[key];
  return spec && typeof spec.value === "number" ? spec.value : fallback;
}

function fmtPct(v) {
  return `${Math.round(v * 100)}%`;
}

function fmtPct1(v) {
  return `${(v * 100).toFixed(1)}%`;
}

function fmtDec(v, digits = 2) {
  return Number(v).toFixed(digits);
}

function buildSectionMeta(params) {
  const pubElas = fmtDec(pv(params, "pub_cap_elas", 0.09), 2);
  const invElas = fmtDec(pv(params, "inv_usercost_elas", 0.85), 2);
  const rdSpillPct = fmtPct1(pv(params, "rd_spillover", 0.006));
  const neutralMult = fmtDec(pv(params, "fiscal_mult_neutral", 0.70), 2);
  const laborElas = fmtDec(pv(params, "labor_supply_total", 0.33), 2);
  const labHalf = fmtDec(pv(params, "labour_halflife_yr", 1.5), 1);
  const soeHalf = fmtDec(pv(params, "soe_halflife_yr", 2.2), 1);
  const soeQuad = fmtDec(pv(params, "soe_quad", 0.18), 2);
  const inflThreshPct = fmtPct(pv(params, "infl_drag_thresh", 0.03));
  const pcSupply = fmtDec(pv(params, "pc_supply_elas", 0.55), 2);
  const etiLabor = fmtDec(pv(params, "eti_labor_total", 0.25), 2);
  const debtRollPct = fmtPct(pv(params, "debt_roll", 0.22));
  const debtYieldBps = Math.round(pv(params, "debt_yield_slope", 0.030) * 10000);
  const debtNonlinPct = fmtPct(pv(params, "debt_nonlinear_thresh", 1.30));
  const highPiPct = fmtPct(pv(params, "exp_high_pi_thresh", 0.06));
  const passPct = fmtPct(pv(params, "tariff_passthrough", 0.92));
  const armSigma = fmtDec(pv(params, "armington_sigma", 3.0), 1);
  const tradeRampQ = pv(params, "trade_ramp_quarters", 8);
  const onshoreYr = Number((pv(params, "onshoring_quarters", 12) / 4).toFixed(1));
  const migCapPct = fmtPct1(pv(params, "mig_rate_cap", 0.025));
  const migLockPct = fmtPct(pv(params, "mig_controls_lock", 0.55));
  const homeSemi = fmtDec(pv(params, "home_rate_semi_elas", 4.5), 1);

  return [
    {
      id: "growth",
      title: "1. Aggregate Output, Capital & Public Investment",
      summary:
        `National potential output combines frontier technology (A_tech), institutional efficiency multipliers (ownership, price clearing, trade, labour), private capital (K_p, user-cost elasticity ${invElas}), public capital intensity (K_g, output elasticity ${pubElas}), and effective labor (h * L_pot) in exact hat form (X_t / X_0). Basic R&D spillovers (${rdSpillPct} log slope) and public capital depreciation create a Barro interior optimum rather than a monotonic austerity bias.`,
      equations: [
        "Y_pot_hat = A_tech * Omega_own * Omega_price * Omega_trade * Omega_lab * (K_p ^ alpha_k) * (K_g ^ pub_cap_elas) * ((h * L_pot_eff) ^ (1 - alpha_k))",
        "Y_hat = Y_pot_hat * exp(gap)   [exact 8-channel log-additive decomposition vs. Status Quo]",
        "g_A = tfp_base * ((1 - theta_SOE) / (1 - theta_0))^innov_soe_elas * ((1 - tau_corp) / (1 - tau_corp0))^innov_tax_elas + rd_spillover * ln(max(rd_pub_floor, s_pub) / s_pub0)",
        "K_p(t+dt) = (1 - depr_k*dt)*K_p(t) + (depr_k + g_bgp)*dt * Y_hat * [(1 - theta_SOE)*(u_K0/u_K)^inv_usercost_elas + soe_inv_replace*theta_SOE] / norm_0",
        "K_g(t+dt) = (1 - (depr_kg + g_bgp)*dt)*K_g(t) + (depr_kg + g_bgp)*dt * (s_pub / s_pub0)^pub_cap_concavity",
      ],
    },
    {
      id: "demand",
      title: "2. Short-Run Aggregate Demand & Okun's Law",
      summary:
        `Fiscal impulses (spending minus tax revenues relative to an adapting stance reference) and real policy interest-rate gaps drive cyclical output gaps through a logistic slack-dependent multiplier (${neutralMult} at gap = 0). Expansionary fiscal-monetary stimulus lifts Year 1-2 output and Today before inflation and crowding-out create delayed Year 5-10 adjustment; sudden fiscal contraction creates a short-run downturn.`,
      equations: [
        "f_t = fiscal_wt_pub_inv*s_pub + fiscal_wt_transfers*s_tr - fiscal_wt_labor_tax*(R_L/PY) - fiscal_wt_corp_tax*(R_K/PY);   df = f_t - f_bar;   f_bar(t+dt) = f_bar + dt*fiscal_ref_adapt*df",
        "Psi_slack(gap) = (fiscal_mult_neutral * slackCap) / (fiscal_mult_neutral + (slackCap - fiscal_mult_neutral) * exp(fiscal_mult_slope * gap))",
        "gap(t+dt) = clamp((1 - gap_reversion*dt)*gap + dt*Psi_slack(gap)*df - dt*mon_gap_sens*((i_pol - pi_e) - r_0*), gap_min, gap_max)",
        "u_t = clamp(u_t* - okun_beta*gap + pc_unemp_drag*S_t, unemp_floor, unemp_cap);   L_emp_hat = L_pot_raw * (1 - u_t) / (1 - u_0)",
      ],
    },
    {
      id: "labor",
      title: "3. Labor Supply, Labour Civic Institutions & Quintile 'Today'",
      summary:
        `Labor, consumption, and transfer phase-out wedges govern participation and hours (total elasticity ${laborElas}), preserving GDP_hat = GDP_per_hour_hat * Total_Hours_hat. The Labour civic (At-Will Market, Sectoral Bargaining, Strict Job Protection) transitions with a ${labHalf}-year half-life, shifting reallocation TFP (Omega_lab), structural NAIRU (u_t*), zero-sum pre-tax wage compression (c_w), and Q1 excess-unemployment incidence while conserving aggregate labor income.`,
      equations: [
        "1 - tau_L_eff = (1 - tau_L - transfer_work_drag * max(0, s_tr - s_tr0)) / (1 + tau_C)",
        "u_t* = clamp(u_0 + delta_u_lab, unemp_floor, unemp_cap);   L_pot_eff = L_pot_raw * (1 - u_t*) / (1 - u_0)",
        "Omega_lab, delta_u_lab, c_w step toward CIVICS.labour targets by (1 - 2^(-dt / labour_halflife_yr))",
        "w_y_q(t) = w_y_q0 + c_w * delta_w_q   [zero-sum wage compression + Q1 disemployment incidence lab_unemp_q1_inc]",
        "Today_q = (W_paper_q / W_paper_q0) * (1 - shortage_welfare_wt * S_t)   [Today = Q3 median; Bottom 20% = Q1]",
      ],
    },
    {
      id: "ownership",
      title: "4. State Ownership, Property Rights & Soft-Budget Drain",
      summary:
        `Distinguishes tax-and-transfer social democracy (Mixed Utilities, ~8% SOE) from State-Led Industry (~40% SOE) and Command Economy (~88% SOE). Effective state share adjusts with a ${soeHalf}-year half-life while expropriation risk enters private investment user cost immediately, generating convex information and incentive misallocation (curvature ${soeQuad}) and Kornai soft-budget Treasury subsidies at high state ownership.`,
      equations: [
        "theta_SOE(t+dt) = theta_SOE(t) + (1 - 2^(-dt / soe_halflife_yr)) * (theta_SOE* - theta_SOE(t))",
        "Omega_own = (1 - soe_linear*theta_SOE - soe_quad*theta_SOE^2) / Omega_own(theta_0)",
        "s_SOE(theta) = soe_bailout_linear*theta + soe_bailout_quad*theta^2   [added net of baseline to primary outlays]",
      ],
    },
    {
      id: "prices",
      title: "5. Price Controls, Repressed Inflation & Shortages",
      summary:
        `Administrative ceilings suppress official CPI below market-clearing inflation across the controlled basket share (beta_ctrl), building a repressed price gap (d_t) that drives rationing shortages (S_t) and supply contraction (exponent ${pcSupply}). Shortage magnitudes are stylized for simulation legibility rather than econometrically estimated and do not credit incumbent gains from capped prices; high inflation above ${inflThreshPct} independently degrades allocative TFP.`,
      equations: [
        "pi_off = (1 - chi_pc * beta_ctrl) * pi_mkt",
        "d(t+dt) = clamp(d(t)*(1 - dec_d*dt) + dt*[(pi_mkt - pi_off) + pc_drift_kappa*chi_pc*beta_ctrl], 0, pc_gap_max)",
        "Omega_price = (1 - beta_ctrl*d_t)^pc_supply_elas / (1 + infl_tfp_drag * max(0, pi_mkt - infl_drag_thresh))",
        "S_t = beta_ctrl * (1 - (1 - d_t)^pc_shortage_elas)   [S_t === 0 identically under Market Prices]",
      ],
    },
    {
      id: "fiscal",
      title: "6. Fiscal Revenues, Tax Bases & Sovereign Debt Crowding Out",
      summary:
        `Combines federal, state, and local effective tax rates over explicit 2025 BEA/CBO taxable-base shares (macro_baseline.json), deriving labor tax avoidance net of extensive labor supply from taxable income elasticity (${etiLabor}). Debt rolls over at a ${debtRollPct}/yr maturity share; higher Debt/GDP pushes up real 10-year yields linearly (${debtYieldBps} bps per 100 pp Debt/GDP) and convexly above ${debtNonlinPct} GDP, with an unanchored-inflation crowding-in floor and Feldstein inflation user-cost risk.`,
      equations: [
        "R_L/PY = B_L0 * tau_L * ((1 - tau_L)/(1 - tau_L0))^(eti_labor_total - labor_ext_elas);   R_K/PY = B_K0 * tau_K * ((1 - tau_K)/(1 - tau_K0))^eti_corp",
        "R_C/PY = B_C0 * tau_C * ((1 + tau_C0)/(1 + tau_C))^eti_cons;   R_tariff/PY = B_M0 * tau_m * P_M^(-sigma_M)",
        "b_crowd = (pi_e < debt_anchor_pi_thresh ? max(-debt_crowd_floor, b_t - b_0) : max(0, b_t - b_0))",
        "r_real_10y = min(infl_max, r_0* + debt_yield_slope*b_crowd + debt_nonlinear_slope*max(0, b_t - debt_nonlinear_thresh)^2)",
        "u_K = [r_real_10y + depr_k + pi_exprop + infl_usercost_risk*max(0, pi_mkt - infl_drag_thresh)] / (1 - corp_tax_deduct*tau_corp)",
        "b(t+dt) = clamp((b_t + dt*(deficitGdp - m_mon)) / (1 + dt*(g_real + pi_off)), 0, debt_gdp_cap)",
      ],
    },
    {
      id: "money",
      title: "7. Central Bank Independence, Taylor Rule & Inflation",
      summary:
        `Implements the standard Taylor (1993) total-response rule where Phi_pi already includes the 1.0 Fisher response (1.50 Independent Fed vs. 0.85 Accommodating vs. 0.20 Treasury-Directed). Monetized deficits above threshold flow through a smoothed overhang EMA into market inflation and adaptive expectations (accelerating above ${highPiPct}); reported annual inflation averages all 4 quarterly sub-steps.`,
      equations: [
        "i_pol = max(0, r_0* + pi* + Phi_pi*(pi_mkt - pi*) + phi_y*gap + bias_money)",
        "m_mon = mu_mon * max(0, deficitGdp - d_mon);   m_over(t+dt) = m_over + dt*mon_ema_rate*(m_mon - m_over)",
        "pi_mkt = clamp(pi_e + phillips_slope*gap + mon_infl_coeff*m_over + dPi_tariff, infl_min, infl_max)   [annual readout = 4-quarter average]",
        "pi_e(t+dt) = pi_e + dt*[exp_anchor_speed*iota_Fed*(pi* - pi_e) + (exp_adapt_speed*(1 - iota_Fed) + exp_high_pi_accel*I[pi_mkt > exp_high_pi_thresh])*(pi_mkt - pi_e)]",
      ],
    },
    {
      id: "trade",
      title: "8. Rest-of-World Tariffs, Retaliation & Onshoring",
      summary:
        `Models U.S. international trade as a Rest-of-World boundary: landed import prices reflect calibrated ~${passPct} border pass-through under dollar invoicing (Gopinath et al. 2020) while dollar appreciation (RER offset) reduces U.S. export competitiveness. Armington elasticity ramps to ${armSigma} over ${tradeRampQ} quarters, foreign retaliation hits export-exposed sectors (with 1/2 domestic factor reallocation), and domestic import-substitution ramps over a ${onshoreYr}-year time-to-build lag.`,
      equations: [
        "P_M_hat = ((1 + tau_m)/(1 + tau_m0))^tariff_passthrough;   e_RER = ((1 + tau_m)/(1 + tau_m0))^rer_offset",
        "M_hat = Y_hat * P_M_hat^(-sigma_M(t));   X_i_hat = [(1 + beta_retal_i * retal_ratio * max(0, tau_m - tau_m0)) * e_RER]^(-sigma_M(t))",
        "ln(Omega_trade_i) = -mu_imp_in_i * ln(P_M_hat) + (s_exp_i/2)*(X_i_hat - 1) + onshoring_offset_max * mu_imp_comp_i * onshore_lnPm(t)",
        "Omega_trade = prod_i (Omega_trade_i ^ s_Y_i0)",
      ],
    },
    {
      id: "tomorrow",
      title: "9. Forward Sustainability ('Tomorrow' Decomposition)",
      summary:
        "Evaluates long-run economic capacity left for future years transparently as the product of three exposed sub-factors: per-capita potential output, sovereign debt overhang discount, and nominal/price-clearing stability. Shown side-by-side with Today so short-run demand booms cannot mask structural debt or stability decay.",
      equations: [
        "potentialOutput = Y_pot_hat / N_hat",
        "debtFactor = exp(-tmrw_debt_slope1*max(0, b_t - tmrw_debt_thresh1) - tmrw_debt_slope2*max(0, b_t - tmrw_debt_thresh2)^2)",
        "stabilityFactor = 1 / (1 + tmrw_infl_wt*max(0, pi_e - tmrw_infl_thresh) + tmrw_repressed_wt*d_t)",
        "Tomorrow = potentialOutput * debtFactor * stabilityFactor",
      ],
    },
    {
      id: "regional",
      title: "10. Domestic Migration, Housing & Metro Micro Indicators",
      summary:
        `Projects 20-sector national trajectories onto 49 states + AK_HI and 524 CBSAs using Rosen-Roback domestic migration driven by relative per-capita output, excess rent burden, and localized shortages (capped at +/-${migCapPct}/yr, damped up to ${migLockPct} by price-control mobility lock-in, and strictly nationally zero-sum). Local rents, home values (real-rate semi-elasticity ${homeSemi}), incomes, and unemployment update coherently from Turn-0 shipped baselines while conserving national GDP and population.`,
      equations: [
        "m_raw_r = (1 - mig_controls_lock*beta_ctrl) * clamp(mig_income_elas*ln(y_pc_rel) - mig_rent_elas*(rb_r - rb_US) - mig_shortage_elas*(S_r - S_US), -mig_rate_cap, +mig_rate_cap)",
        "delta_N_mig_r = N_nat_r * (m_raw_r - m_bar)   [sum_u delta_N_mig_u === 0; sum_u N_u === N_US]",
        "Y_r,i scaled by ((N_r / N_r0) / N_hat_US)^(1 - alpha_i) and normalized per sector so sum_u Y_u,i === Y_US,i",
        "R_mkt_hat_r = (medInc_r / medInc_r0) * n_mig_r^rent_mig_elas * (Y_const_hat / Y_hat)^(-rent_supply_elas)",
        "medRent_r = medRent_r0 * R_mkt_hat_r * (1 - rent_cap_pass*chi_pc*d_t);   homeVal_r = homeVal_r0 * R_mkt_hat_r * exp(-home_rate_semi_elas*(r10y - r10y0)) * (1 - home_soe_disc*(theta_SOE - theta_0))",
      ],
    },
  ];
}

/**
 * Build the complete structured Model Book straight from `params` (default: PARAMS_V2).
 * Returns an Array of section objects with `.disclosures` attached directly onto the array.
 *
 * @param {object} [params=PARAMS_V2]
 */
export function buildModelBook(params = PARAMS_V2) {
  const byGroup = new Map();
  for (const [key, spec] of Object.entries(params)) {
    const grp = spec.group || "other";
    if (!byGroup.has(grp)) byGroup.set(grp, []);
    byGroup.get(grp).push({
      key,
      value: spec.value,
      range: [...spec.range],
      basis: spec.basis,
      unit: spec.unit,
      label: spec.label,
      group: spec.group,
      cite: spec.cite,
    });
  }

  const sections = [];
  const covered = new Set();
  for (const meta of buildSectionMeta(params)) {
    covered.add(meta.id);
    const secParams = byGroup.get(meta.id) || [];
    const sec = {
      id: meta.id,
      title: meta.title,
      summary: meta.summary,
      equations: [...meta.equations],
      params: secParams,
    };
    const civicKey = meta.id === "labor" ? "labour" : meta.id;
    if (CIVICS[civicKey]) {
      sec.civics = CIVICS[civicKey];
    }
    sections.push(sec);
  }

  // Defensive catch-all if any custom registry introduces a new group
  for (const [grp, list] of byGroup.entries()) {
    if (!covered.has(grp)) {
      sections.push({
        id: grp,
        title: grp,
        summary: `Additional registered parameters in group "${grp}".`,
        equations: [],
        params: list,
      });
    }
  }

  sections.disclosures = MODEL_DISCLOSURES.map((d) => ({ ...d }));
  return sections;
}

/** Summarize cited vs. calibrated provenance counts across a parameter registry. */
export function summarizeProvenance(params = PARAMS_V2) {
  const counts = { total: 0, cited: 0, calibrated: 0, assumption: 0, byGroup: {} };
  for (const spec of Object.values(params)) {
    counts.total++;
    if (spec.basis === "cited") counts.cited++;
    else if (spec.basis === "calibrated") counts.calibrated++;
    else counts.assumption++;
    const g = spec.group || "other";
    if (!counts.byGroup[g]) counts.byGroup[g] = { total: 0, cited: 0, calibrated: 0 };
    counts.byGroup[g].total++;
    if (spec.basis === "cited") counts.byGroup[g].cited++;
    else counts.byGroup[g].calibrated++;
  }
  return counts;
}
