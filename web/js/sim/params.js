// Complete scalar-only parameter registry (PARAMS_V3), Civ IV Civic columns (incl. Labour & Housing),
// Fiscal/Trade Sliders, 6 Preset Loadouts, frozen v0.1.0 & v0.2.0 preset vectors, Federalism archetypes
// & scenarios, Scenario Lab shock profiles, and Model Book Dials.
// Pure DOM-free ES module (imports nothing outside web/js/sim/).
//
// Provenance rules:
// - "cited": verified against a specific published paper/table (strictly 3 scalars:
//   taylor_pi_indep, taylor_y_indep, debt_yield_slope).
// - "calibrated": structural functional-form calibration (tunable within `range` with logged diff).
// - "assumption": stylized Scenario Lab external shock profiles and stylized v0.5 assumption scalars
//   (housing, federalism, shock interactions, and threshold-event bounds).
// - Every numeric constant used by mechanisms.js / engine.js / regional.js / federalism.js /
//   shocks.js / events.js lives here so both the engine and the in-app Model Book read one registry.

function deepFreeze(obj) {
  if (obj && typeof obj === "object" && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}

const P = (value, range, basis, unit, group, label, cite) => ({
  value, range, basis, unit, group, label, cite,
});

export const PARAMS_V3 = deepFreeze({
  // --- Growth, Production, Capital & Public Investment ---
  alpha_k: P(0.34, [0.28, 0.40], "calibrated", "share", "growth",
    "Private capital income share (alpha)",
    "BEA NIPA capital-income share calibration (2024 baseline)"),
  pub_cap_elas: P(0.09, [0.05, 0.12], "calibrated", "elasticity", "growth",
    "Public capital output elasticity (alpha_g)",
    "Anchored to Bom & Ligthart (2014), J. Econ. Surveys 28(5), Table 4 public-capital meta-range (0.083-0.122)"),
  pub_cap_concavity: P(0.85, [0.65, 1.00], "calibrated", "exponent", "growth",
    "Public investment congestion concavity",
    "Calibrated diminishing-returns exponent on rapid public investment scaling"),
  depr_k: P(0.065, [0.045, 0.085], "calibrated", "rate/yr", "growth",
    "Private capital depreciation rate",
    "BEA Fixed Assets aggregate private capital depreciation calibration"),
  depr_kg: P(0.045, [0.030, 0.065], "calibrated", "rate/yr", "growth",
    "Public capital depreciation rate",
    "BEA Fixed Assets public infrastructure depreciation calibration"),
  tfp_base: P(0.0095, [0.006, 0.014], "calibrated", "rate/yr", "growth",
    "Baseline frontier TFP growth",
    "CBO Budget & Economic Outlook (Jan 2025) nonfarm business MFP trend"),
  pop_growth_yr: P(0.0052, [0.002, 0.009], "calibrated", "rate/yr", "growth",
    "Initial annual U.S. population growth",
    "CBO Demographic Outlook (Jan 2025) initial working-age/total population trend"),
  pop_growth_taper_yr: P(0.0001, [0.0, 0.0003], "calibrated", "rate/yr^2", "growth",
    "Annual demographic growth taper",
    "CBO Demographic Outlook (Jan 2025) gradual population growth slowdown"),
  innov_soe_elas: P(0.45, [0.35, 1.00], "calibrated", "elasticity", "growth",
    "Frontier innovation sensitivity to private share",
    "Calibrated private-sector entrepreneurship & R&D commercialization elasticity"),
  innov_tax_elas: P(0.30, [0.10, 0.60], "calibrated", "elasticity", "growth",
    "Frontier innovation sensitivity to corporate net-of-tax share",
    "Calibrated response of private R&D & patenting to after-tax returns (Akcigit et al. 2022)"),
  rd_spillover: P(0.0060, [0.001, 0.008], "calibrated", "rate/yr", "growth",
    "Public investment & basic R&D TFP spillover",
    "Calibrated Barro-style basic research and core infrastructure spillover into TFP growth"),
  rd_pub_floor: P(0.01, [0.005, 0.02], "calibrated", "share GDP", "growth",
    "Minimum public investment floor in log spillover",
    "Numerical safety floor preventing log(0) in basic R&D spillover"),
  inv_usercost_elas: P(0.85, [0.50, 1.20], "calibrated", "elasticity", "growth",
    "Private investment elasticity to user cost of capital",
    "Anchored to Hassett & Hubbard (2002), Handbook of Public Economics Vol. 3 consensus range (0.5-1.0)"),
  corp_tax_deduct: P(0.75, [0.50, 0.90], "calibrated", "share", "growth",
    "Effective corporate tax wedge on marginal user cost",
    "Calibrated effective marginal tax wedge accounting for partial expensing & debt interest deductibility"),
  soe_inv_replace: P(0.70, [0.35, 0.95], "calibrated", "ratio", "growth",
    "State capital replacement efficiency for nationalized share",
    "Calibrated capital formation productivity of state-directed investment relative to private investment"),

  // --- Short-Run Demand & Okun's Law ---
  fiscal_mult_neutral: P(0.70, [0.40, 1.00], "calibrated", "multiplier", "demand",
    "Neutral-economy fiscal demand multiplier",
    "Anchored to Ramey (2019), JEP 33(2) normal-times range (0.6-1.0); state-dependence from Auerbach & Gorodnichenko (2012)"),
  fiscal_mult_slack: P(1.40, [0.90, 1.80], "calibrated", "multiplier", "demand",
    "Deep-slack fiscal multiplier ceiling (2x neutral)",
    "Logistic ceiling calibrated so Psi_slack(gap=0) = fiscal_mult_neutral (0.70)"),
  fiscal_mult_slope: P(28.0, [15.0, 45.0], "calibrated", "slope", "demand",
    "Logistic steepness of slack-dependent multiplier",
    "Calibrated transition speed from slack multiplier (~1.2x) to full-employment crowding out"),
  fiscal_wt_pub_inv: P(0.90, [0.60, 1.20], "calibrated", "weight", "demand",
    "Short-run demand weight on public investment",
    "Calibrated direct-purchase demand weight for public infrastructure spending"),
  fiscal_wt_transfers: P(0.75, [0.45, 1.00], "calibrated", "weight", "demand",
    "Short-run demand weight on household transfers",
    "Calibrated marginal propensity to consume out of household transfers"),
  fiscal_wt_labor_tax: P(0.55, [0.30, 0.85], "calibrated", "weight", "demand",
    "Short-run demand offset from labor tax revenues",
    "Calibrated disposable-income demand offset of labor taxes"),
  fiscal_wt_corp_tax: P(0.60, [0.30, 0.90], "calibrated", "weight", "demand",
    "Short-run demand offset from corporate tax revenues",
    "Calibrated cash-flow investment demand offset of corporate taxes"),
  fiscal_ref_adapt: P(0.45, [0.20, 0.80], "calibrated", "rate/yr", "demand",
    "Fiscal stance reference adaptation speed",
    "Calibrated rate at which economy absorbs a new fiscal stance into baseline expectations"),
  mon_gap_sens: P(0.50, [0.25, 0.85], "calibrated", "semi-elas", "demand",
    "Output-gap sensitivity to real policy rate gap",
    "Calibrated IS-curve slope linking real interest rate gap to short-run aggregate demand"),
  gap_reversion: P(0.55, [0.30, 0.90], "calibrated", "rate/yr", "demand",
    "Output-gap nominal price-adjustment reversion speed",
    "Calibrated speed at which wage/price adjustment closes cyclical output gaps"),
  gap_min: P(-0.15, [-0.25, -0.08], "calibrated", "log-gap", "demand",
    "Lower bound on cyclical output gap",
    "Calibrated severe-recession cyclical output floor"),
  gap_max: P(0.04, [0.02, 0.08], "calibrated", "log-gap", "demand",
    "Upper bound on cyclical overheating gap",
    "Calibrated physical capacity utilization ceiling before demand spills fully into inflation"),
  okun_beta: P(0.45, [0.30, 0.65], "calibrated", "ratio", "demand",
    "Okun's Law unemployment response to output gap",
    "Calibrated U.S. Okun coefficient (Ball, Leigh & Loungani 2017, JMCB)"),
  pc_unemp_drag: P(0.08, [0.02, 0.15], "calibrated", "ratio", "demand",
    "Frictional/supply-disruption unemployment from shortages",
    "Calibrated layoffs and work-stoppage friction under severe input/goods shortages"),
  unemp_floor: P(0.025, [0.015, 0.035], "calibrated", "rate", "demand",
    "Frictional unemployment floor",
    "Calibrated U.S. post-WWII frictional unemployment lower bound"),
  unemp_cap: P(0.25, [0.18, 0.35], "calibrated", "rate", "demand",
    "Maximum unemployment ceiling",
    "Calibrated Great-Depression-scale unemployment upper bound"),

  // --- Labor Supply, Hours, Labour Civic Institutions & Quintile Purchasing Power ---
  labor_supply_total: P(0.33, [0.20, 0.50], "calibrated", "elasticity", "labor",
    "Steady-state labor supply elasticity (split across LFP & hours)",
    "Anchored to Chetty (2012), Econometrica 80(3), Table I intensive benchmark (0.33); split into extensive (labor_ext_elas) and residual intensive margins"),
  labor_ext_elas: P(0.13, [0.05, 0.25], "calibrated", "elasticity", "labor",
    "Extensive-margin LFP elasticity to net keep-share",
    "Calibrated extensive-margin split of total labor supply response (intensive margin = labor_supply_total - labor_ext_elas)"),
  transfer_work_drag: P(0.35, [0.15, 0.60], "calibrated", "ratio", "labor",
    "Implicit phase-out / income-effect work drag on excess transfers",
    "Calibrated effective marginal phase-out rate on transfer expansions above 2025 baseline"),
  queue_hours_drag: P(0.12, [0.04, 0.25], "calibrated", "ratio", "labor",
    "Effective work hours lost to shortage queuing and search",
    "Calibrated time-cost of rationing queues under price controls (Weitzman 1991)"),
  shortage_welfare_wt: P(0.60, [0.30, 0.90], "calibrated", "weight", "labor",
    "Welfare haircut per unit of Shortage Index in Today",
    "Calibrated rationing & black-market wedge reducing realized purchasing power below paper income"),
  infl_wage_drag: P(0.35, [0.15, 0.65], "calibrated", "slope", "labor",
    "Real take-home purchasing power erosion from high inflation",
    "Calibrated nominal wage-lag and shoe-leather real-income drag above 3% inflation"),
  infl_drag_thresh: P(0.03, [0.02, 0.05], "calibrated", "rate/yr", "labor",
    "Inflation threshold where high-inflation real distortions begin",
    "Calibrated threshold above Fed target where menu/shoe-leather/tax-bracket distortions bite"),
  labour_halflife_yr: P(1.5, [0.5, 3.0], "calibrated", "years", "labor",
    "Half-life of labour institution transition",
    "Calibrated institutional adjustment speed for collective bargaining or employment-mandate reforms"),
  lab_omega_flex: P(1.000, [1.0, 1.0], "calibrated", "ratio", "labor",
    "Reallocation TFP multiplier: At-Will Market civic",
    "U.S. baseline at-will labour-market reallocation normalization (1.000)"),
  lab_omega_bargain: P(0.992, [0.97, 1.00], "calibrated", "ratio", "labor",
    "Reallocation TFP multiplier: Sectoral Bargaining civic",
    "Stylized calibration; direction per Calmfors & Driffill (1988) and Andersen & Svarer (2007) coordinated-bargaining reallocation friction"),
  lab_omega_rigid: P(0.960, [0.90, 0.99], "calibrated", "ratio", "labor",
    "Reallocation TFP multiplier: Strict Job Protection civic",
    "Stylized calibration; direction per Hopenhayn & Rogerson (1993), JPE 101(5) firing-cost job-reallocation TFP drag"),
  lab_nairu_flex: P(0.000, [0.0, 0.0], "calibrated", "rate", "labor",
    "Structural NAIRU wedge: At-Will Market civic",
    "U.S. baseline structural unemployment normalization (0.0 pp)"),
  lab_nairu_bargain: P(0.005, [0.0, 0.02], "calibrated", "rate", "labor",
    "Structural NAIRU wedge: Sectoral Bargaining civic",
    "Stylized calibration; direction per Calmfors & Driffill (1988) and Andersen & Svarer (2007) coordinated-bargaining structural unemployment"),
  lab_nairu_rigid: P(0.025, [0.01, 0.06], "calibrated", "rate", "labor",
    "Structural NAIRU wedge: Strict Job Protection civic",
    "Stylized calibration; direction per Blanchard & Wolfers (2000), EJ 110(462) and Lindbeck & Snower (1988) dismissal-protection NAIRU wedge"),
  lab_comp_flex: P(0.00, [0.0, 0.0], "calibrated", "intensity", "labor",
    "Pre-tax wage compression intensity: At-Will Market civic",
    "U.S. baseline market wage-dispersion normalization (0.00)"),
  lab_comp_bargain: P(0.12, [0.04, 0.22], "calibrated", "intensity", "labor",
    "Pre-tax wage compression intensity: Sectoral Bargaining civic",
    "Stylized calibration; direction per Farber et al. (2021), QJE 136(3) union and sectoral-bargaining pre-tax wage compression"),
  lab_comp_rigid: P(0.18, [0.08, 0.30], "calibrated", "intensity", "labor",
    "Pre-tax wage compression intensity: Strict Job Protection civic",
    "Stylized calibration; direction per Lindbeck & Snower (1988) statutory wage-floor compression among employed insiders"),
  lab_unemp_q1_inc: P(2.20, [1.0, 3.5], "calibrated", "ratio", "labor",
    "Excess structural unemployment incidence on Q1 market earnings",
    "Anchored to Aaronson et al. (2019), BPEA disproportionate low-skill disemployment sensitivity"),

  // --- Ownership / SOE Civics & Soft-Budget Constraints ---
  soe_halflife_yr: P(2.2, [0.5, 2.5], "calibrated", "years", "ownership",
    "Half-life of state ownership transition",
    "Calibrated institutional implementation speed for nationalization or privatization"),
  soe_linear: P(0.10, [0.05, 0.30], "calibrated", "slope", "ownership",
    "Linear TFP misallocation drag per unit SOE share",
    "Calibrated structural form motivated by Megginson & Netter (2001, JEL) & Hsieh-Klenow (2009)"),
  soe_quad: P(0.18, [0.12, 0.45], "calibrated", "curvature", "ownership",
    "Convex information & incentive misallocation drag on high SOE share",
    "Calibrated convex information & incentive misallocation (Hayek 1945) as private price-discovery share shrinks"),
  soe_bailout_linear: P(0.025, [0.01, 0.05], "calibrated", "share GDP", "ownership",
    "Linear soft-budget fiscal subsidy per unit SOE share",
    "Calibrated Treasury loss-coverage drain (Kornai, Maskin & Roland 2003, JEL)"),
  soe_bailout_quad: P(0.055, [0.02, 0.10], "calibrated", "share GDP", "ownership",
    "Convex soft-budget fiscal subsidy at high SOE share",
    "Calibrated escalating SOE operating deficits under comprehensive state ownership"),
  soe_target_private: P(0.02, [0.0, 0.05], "calibrated", "share", "ownership",
    "Target SOE share: Private Enterprise civic",
    "U.S. baseline non-financial government enterprise share"),
  soe_target_mixed: P(0.08, [0.05, 0.15], "calibrated", "share", "ownership",
    "Target SOE share: Mixed / Public Utilities civic",
    "Nordic/OECD mixed-economy public-enterprise share benchmark"),
  soe_target_state_led: P(0.40, [0.25, 0.55], "calibrated", "share", "ownership",
    "Target SOE share: State-Led Industry civic",
    "Commanding-heights state ownership (energy, banking, healthcare, rail)"),
  soe_target_command: P(0.88, [0.70, 0.98], "calibrated", "share", "ownership",
    "Target SOE share: Command Economy civic",
    "Comprehensive state monopoly over formal production"),
  exprop_private: P(0.000, [0.0, 0.005], "calibrated", "rate/yr", "ownership",
    "Expropriation risk premium: Private Enterprise",
    "Baseline U.S. property-rights risk premium"),
  exprop_mixed: P(0.002, [0.0, 0.01], "calibrated", "rate/yr", "ownership",
    "Expropriation risk premium: Mixed / Public Utilities",
    "Minimal regulatory uncertainty premium under mixed utilities"),
  exprop_state_led: P(0.022, [0.01, 0.045], "calibrated", "rate/yr", "ownership",
    "Expropriation risk premium: State-Led Industry",
    "Calibrated investor risk spread during sector nationalizations"),
  exprop_command: P(0.095, [0.05, 0.16], "calibrated", "rate/yr", "ownership",
    "Expropriation risk premium: Command Economy",
    "Calibrated private capital flight / expropriation premium under comprehensive nationalization"),

  // --- Price Controls & Repressed Inflation ---
  pc_chi_market: P(0.00, [0.0, 0.0], "calibrated", "share", "prices",
    "Price-cap bite: Market Prices civic",
    "Free market price clearing (zero administrative cap)"),
  pc_beta_market: P(0.00, [0.0, 0.0], "calibrated", "share", "prices",
    "Controlled basket share: Market Prices civic",
    "Zero goods subject to administrative price ceilings"),
  pc_chi_targeted: P(0.48, [0.20, 0.55], "calibrated", "share", "prices",
    "Price-cap bite: Targeted Caps civic",
    "Partial suppression of market-clearing price adjustments on capped essentials"),
  pc_beta_targeted: P(0.40, [0.20, 0.50], "calibrated", "share", "prices",
    "Controlled basket share: Targeted Caps civic",
    "Housing rent, retail fuel, and staple food/drug CPI share"),
  pc_chi_general: P(0.75, [0.55, 0.90], "calibrated", "share", "prices",
    "Price-cap bite: General Price Controls civic",
    "Economy-wide administrative price freeze intensity"),
  pc_beta_general: P(0.85, [0.65, 0.95], "calibrated", "share", "prices",
    "Controlled basket share: General Price Controls civic",
    "Comprehensive controlled formal goods & services share"),
  pc_drift_kappa: P(0.15, [0.04, 0.20], "calibrated", "rate/yr", "prices",
    "Structural relative-price miscalibration drift under controls",
    "Calibrated annual wedge from static ceilings failing to track relative cost shifts"),
  pc_decay_active: P(0.14, [0.10, 0.35], "calibrated", "rate/yr", "prices",
    "Repressed-gap relief rate via grey markets while controls stay on",
    "Calibrated leakage/re-pricing relief under ongoing administrative ceilings"),
  pc_decay_market: P(0.80, [0.40, 1.50], "calibrated", "rate/yr", "prices",
    "Repressed-gap clearing speed after returning to Market Prices",
    "Calibrated rapid price-clearing adjustment once ceilings are repealed"),
  pc_gap_max: P(0.55, [0.35, 0.75], "calibrated", "fraction", "prices",
    "Maximum repressed price-gap ceiling",
    "Calibrated upper bound on official-vs-clearing price wedge"),
  pc_supply_elas: P(0.55, [0.30, 0.85], "calibrated", "exponent", "prices",
    "Output supply-loss exponent on controlled repressed gap",
    "Calibrated supply contraction & allocation friction under price caps (Weitzman 1991)"),
  pc_shortage_elas: P(1.05, [0.55, 1.30], "calibrated", "exponent", "prices",
    "Shortage index exponent on repressed price gap",
    "Calibrated mapping from price gap to visible rationing/queue severity"),
  infl_tfp_drag: P(0.18, [0.06, 0.35], "calibrated", "slope", "prices",
    "Price-dispersion TFP drag from high inflation",
    "Calibrated relative-price noise & resource misallocation drag above 3% inflation"),

  // --- Fiscal Revenues, ETI & Debt Crowding Out ---
  eti_labor_total: P(0.25, [0.12, 0.40], "calibrated", "elasticity", "fiscal",
    "Benchmark elasticity of taxable labor income (ETI)",
    "Anchored to Saez, Slemrod & Giertz (2012), JEL 50(1), Section 5 central range (0.12-0.40); avoidance margin derived as eti_labor_total - labor_ext_elas"),
  eti_corp: P(0.85, [0.45, 1.25], "calibrated", "elasticity", "fiscal",
    "Corporate taxable-base elasticity (profit shifting & incorporation)",
    "Calibrated international profit-shifting & entity-choice elasticity for corporate base"),
  eti_cons: P(0.10, [0.03, 0.20], "calibrated", "elasticity", "fiscal",
    "Consumption/VAT tax-base avoidance elasticity",
    "Calibrated informality & cross-border shopping elasticity on broad consumption taxes"),
  debt_roll: P(0.22, [0.14, 0.32], "calibrated", "rate/yr", "fiscal",
    "Annual Treasury debt maturity rollover share",
    "U.S. Treasury weighted-average maturity (~5.5 yr) effective annual coupon repricing share"),
  debt_yield_slope: P(0.030, [0.020, 0.045], "cited", "slope", "fiscal",
    "Real 10-yr Treasury yield slope per 1.0 Debt/GDP",
    "Laubach (2009), JEEA 7(4), 858–885 (3–4 bps per pp)"),
  debt_nonlinear_thresh: P(1.30, [1.10, 1.55], "calibrated", "ratio GDP", "fiscal",
    "Debt/GDP threshold where sovereign risk premium turns convex",
    "Calibrated fiscal-space inflection point above 130% Debt/GDP"),
  debt_nonlinear_slope: P(0.07, [0.03, 0.14], "calibrated", "curvature", "fiscal",
    "Quadratic sovereign risk-spread curvature above threshold",
    "Calibrated nonlinear bond-market risk premium at extreme debt ratios"),
  debt_anchor_pi_thresh: P(0.035, [0.025, 0.05], "calibrated", "rate/yr", "fiscal",
    "Expected-inflation ceiling for benefiting from lower debt ratios",
    "Prevents hyperinflationary debt repudiation from lowering real interest rates"),
  debt_crowd_floor: P(0.20, [0.05, 0.35], "calibrated", "ratio GDP", "fiscal",
    "Maximum favorable real-rate reduction from fiscal deleveraging",
    "Calibrated lower floor on (b_t - b_0) crowding-in benefit"),
  infl_usercost_risk: P(0.15, [0.05, 0.30], "calibrated", "slope", "fiscal",
    "Inflation uncertainty & unindexed-depreciation drag on user cost",
    "Calibrated Feldstein (1999) capital user-cost penalty from high inflation"),
  debt_gdp_cap: P(5.0, [3.0, 10.0], "calibrated", "ratio GDP", "fiscal",
    "Sovereign debt/GDP solvency ceiling",
    "Numerical sovereign-restructuring upper bound preventing explosive bond-yield singularity"),

  // --- Monetary Policy, Taylor Rule & Inflation Expectations ---
  taylor_pi_indep: P(1.50, [1.20, 2.00], "cited", "coeff", "money",
    "Taylor total inflation response (Phi_pi): Independent Fed",
    "Taylor (1993), Carnegie-Rochester Conference Series on Public Policy 39"),
  taylor_y_indep: P(0.50, [0.25, 0.80], "cited", "coeff", "money",
    "Taylor output-gap response (phi_y): Independent Fed",
    "Taylor (1993), Carnegie-Rochester Conference Series on Public Policy 39"),
  fed_iota_indep: P(1.00, [0.85, 1.00], "calibrated", "weight", "money",
    "Inflation-expectation anchor weight: Independent Fed",
    "Full central-bank credibility anchoring expectations near 2%"),
  fed_mon_indep: P(0.00, [0.0, 0.0], "calibrated", "share", "money",
    "Monetized excess deficit share: Independent Fed",
    "Zero fiscal dominance under independent central bank"),
  fed_dmon_indep: P(0.04, [0.03, 0.06], "calibrated", "share GDP", "money",
    "Monetization deficit threshold: Independent Fed",
    "Unused (fed_mon_indep = 0); kept for uniform civic schema"),
  fed_bias_indep: P(0.00, [0.0, 0.0], "calibrated", "rate/yr", "money",
    "Policy-rate bias: Independent Fed",
    "Zero dovish rate suppression bias"),

  taylor_pi_accomm: P(0.85, [0.60, 0.98], "calibrated", "coeff", "money",
    "Taylor total inflation response (Phi_pi): Accommodating Fed",
    "Sub-unity inflation response allowing temporary real-rate easing during inflation"),
  taylor_y_accomm: P(0.75, [0.40, 1.10], "calibrated", "coeff", "money",
    "Taylor output-gap response (phi_y): Accommodating Fed",
    "Heightened employment-priority weight under accommodating policy"),
  fed_iota_accomm: P(0.45, [0.25, 0.70], "calibrated", "weight", "money",
    "Inflation-expectation anchor weight: Accommodating Fed",
    "Partially eroded central-bank inflation credibility"),
  fed_mon_accomm: P(0.25, [0.10, 0.45], "calibrated", "share", "money",
    "Monetized excess deficit share: Accommodating Fed",
    "Partial yield-curve/deficit accommodation above 4% GDP deficit"),
  fed_dmon_accomm: P(0.04, [0.02, 0.06], "calibrated", "share GDP", "money",
    "Monetization deficit threshold: Accommodating Fed",
    "Deficit/GDP ratio above which partial monetization activates"),
  fed_bias_accomm: P(-0.01, [-0.025, 0.0], "calibrated", "rate/yr", "money",
    "Policy-rate bias: Accommodating Fed",
    "100 bps dovish rate suppression creating initial credit expansion"),

  taylor_pi_treas: P(0.20, [0.05, 0.45], "calibrated", "coeff", "money",
    "Taylor total inflation response (Phi_pi): Treasury-Directed",
    "Near-pegged nominal policy rate under direct fiscal dominance"),
  taylor_y_treas: P(0.50, [0.20, 0.80], "calibrated", "coeff", "money",
    "Taylor output-gap response (phi_y): Treasury-Directed",
    "Weak cyclical stabilization under Treasury rate peg"),
  fed_iota_treas: P(0.00, [0.0, 0.15], "calibrated", "weight", "money",
    "Inflation-expectation anchor weight: Treasury-Directed",
    "Complete loss of 2% central-bank nominal anchor"),
  fed_mon_treas: P(0.55, [0.50, 0.95], "calibrated", "share", "money",
    "Monetized excess deficit share: Treasury-Directed",
    "Heavy direct deficit monetization above 3% GDP deficit"),
  fed_dmon_treas: P(0.03, [0.01, 0.05], "calibrated", "share GDP", "money",
    "Monetization deficit threshold: Treasury-Directed",
    "Deficit/GDP threshold for direct Treasury financing"),
  fed_bias_treas: P(-0.02, [-0.04, -0.005], "calibrated", "rate/yr", "money",
    "Policy-rate bias: Treasury-Directed",
    "200 bps nominal rate suppression driving initial short-run credit stimulus"),

  phillips_slope: P(0.28, [0.15, 0.50], "calibrated", "slope", "money",
    "Phillips curve inflation slope on output gap",
    "Calibrated post-2020 U.S. Phillips slope"),
  mon_ema_rate: P(0.65, [0.35, 1.20], "calibrated", "rate/yr", "money",
    "Monetization overhang EMA pass-through speed (~5 quarters)",
    "Calibrated monetary-transmission lag from deficit monetization to broad CPI"),
  mon_infl_coeff: P(1.15, [1.00, 3.00], "calibrated", "multiplier", "money",
    "Inflation multiplier on smoothed monetized deficit overhang",
    "Calibrated seigniorage-to-inflation pass-through under fiscal dominance"),
  exp_anchor_speed: P(0.60, [0.35, 0.90], "calibrated", "rate/yr", "money",
    "Pull of inflation expectations toward 2% target when anchored",
    "Calibrated credible-regime expectations mean reversion"),
  exp_adapt_speed: P(0.45, [0.40, 1.10], "calibrated", "rate/yr", "money",
    "Adaptive inflation-expectations speed when unanchored",
    "Calibrated adaptive catch-up under lost central-bank credibility"),
  exp_high_pi_thresh: P(0.06, [0.04, 0.10], "calibrated", "rate/yr", "money",
    "High-inflation de-anchoring trigger threshold",
    "Inflation threshold above which expectations de-anchor even faster"),
  exp_high_pi_accel: P(0.15, [0.15, 0.60], "calibrated", "rate/yr", "money",
    "Additional expectations acceleration above 6% inflation",
    "Calibrated wage-price spiral acceleration in high-inflation regimes"),
  infl_min: P(-0.05, [-0.10, -0.02], "calibrated", "rate/yr", "money",
    "Annual deflation floor",
    "Numerical safety floor preventing unstable deflation spiral"),
  infl_max: P(1.50, [0.80, 2.50], "calibrated", "rate/yr", "money",
    "Annual hyperinflation cap",
    "Numerical safety cap keeping extreme command monetization bounded"),

  // --- RoW Tariffs, Retaliation & Regional Trade Tilt ---
  tariff_passthrough: P(0.92, [0.80, 1.00], "calibrated", "elasticity", "trade",
    "Tariff pass-through into domestic landed import prices",
    "Anchored to Amiti, Redding & Weinstein (2019), JEP 33(4), Fajgelbaum et al. (2020), QJE 135(1), and Cavallo et al. (2021), AER:I (~92-100% border pass-through)"),
  rer_offset: P(0.30, [0.15, 0.50], "calibrated", "elasticity", "trade",
    "Real exchange rate appreciation hitting U.S. exports under tariffs",
    "Calibrated dollar appreciation offset applied to exports (preserving dollar-invoiced import pass-through, Gopinath et al. 2020)"),
  armington_sigma: P(3.0, [2.0, 4.5], "calibrated", "elasticity", "trade",
    "Long-run Armington trade substitution elasticity",
    "Anchored to Feenstra, Luck, Obstfeld & Russ (2018), RESTAT 100(1), Fajgelbaum et al. (2020), QJE, and Bajzik et al. (2020), JIE meta-range (2.5-3.5)"),
  armington_sigma_sr: P(1.5, [0.8, 2.2], "calibrated", "elasticity", "trade",
    "Short-run (Year 0) Armington trade elasticity",
    "Calibrated short-run supply-chain rigidity ramping to long-run sigma over 8 quarters"),
  trade_ramp_quarters: P(8, [4, 16], "calibrated", "quarters", "trade",
    "Quarters for trade elasticity to ramp from short-run to long-run",
    "Calibrated 2-year supply-chain re-contracting horizon"),
  retal_ratio: P(0.85, [0.40, 1.10], "calibrated", "ratio", "trade",
    "Foreign tit-for-tat tariff retaliation ratio",
    "Calibrated bilateral retaliation share on tariff hikes above baseline"),
  onshoring_quarters: P(12, [6, 20], "calibrated", "quarters", "trade",
    "Time-to-build quarters for domestic import substitution",
    "Calibrated 3-year factory construction lag for domestic onshoring"),
  onshoring_offset_max: P(0.35, [0.15, 0.55], "calibrated", "share", "trade",
    "Maximum long-run domestic import-substitution offset",
    "Calibrated partial recovery of import-competing manufacturing output after time-to-build"),
  regional_trade_tilt: P(0.50, [0.20, 0.90], "calibrated", "coeff", "trade",
    "Mean-zero regional trade-openness incidence tilt",
    "Calibrated scaling of FAF5 regional trade exposure around national sector shocks"),
  trade_open_cap: P(2.0, [1.0, 3.0], "calibrated", "ratio GDP", "trade",
    "Upper winsorization cap on zone (import+export)/GDP",
    "Caps extreme small-zone wholesale/gateway openness ratios in FAF5"),

  // --- Forward Sustainability ('Tomorrow') Factors ---
  tmrw_debt_thresh1: P(1.00, [0.80, 1.20], "calibrated", "ratio GDP", "tomorrow",
    "Debt/GDP threshold for linear Tomorrow discount",
    "2025 baseline ~100% public Debt/GDP reference threshold"),
  tmrw_debt_slope1: P(0.30, [0.15, 0.50], "calibrated", "slope", "tomorrow",
    "Linear Tomorrow debt-overhang discount slope",
    "Calibrated forward fiscal-burden weight in Tomorrow"),
  tmrw_debt_thresh2: P(1.45, [1.25, 1.70], "calibrated", "ratio GDP", "tomorrow",
    "Debt/GDP threshold for convex Tomorrow solvency penalty",
    "Calibrated high-debt rollover-risk inflection threshold"),
  tmrw_debt_slope2: P(0.60, [0.30, 1.00], "calibrated", "curvature", "tomorrow",
    "Convex Tomorrow debt-overhang penalty above 145% GDP",
    "Calibrated fiscal-crisis solvency risk weight in Tomorrow"),
  tmrw_infl_thresh: P(0.02, [0.015, 0.03], "calibrated", "rate/yr", "tomorrow",
    "Expected-inflation target threshold in Tomorrow stability factor",
    "Federal Reserve 2% long-run inflation target"),
  tmrw_infl_wt: P(1.20, [0.60, 2.00], "calibrated", "weight", "tomorrow",
    "Tomorrow stability penalty on unanchored inflation expectations",
    "Calibrated long-run macro-instability weight on expected inflation"),
  tmrw_repressed_wt: P(1.00, [0.50, 1.80], "calibrated", "weight", "tomorrow",
    "Tomorrow stability penalty on repressed price overhang",
    "Calibrated deferred inflation & rationing-collapse overhang weight"),

  // --- Regional Migration, Housing & Micro Indicators (v0.2) ---
  mig_income_elas: P(0.35, [0.10, 0.70], "calibrated", "rate/yr", "regional",
    "Annual domestic migration elasticity to relative local output",
    "Anchored to Blanchard & Katz (1992), BPEA regional employment-shock labor mobility response"),
  mig_rent_elas: P(0.035, [0.01, 0.08], "calibrated", "rate/yr", "regional",
    "Annual domestic migration outflow sensitivity to excess rent burden",
    "Anchored to Hsieh & Moretti (2019), AEJ:Macro housing-cost spatial misallocation and coastal out-migration"),
  mig_shortage_elas: P(0.08, [0.02, 0.20], "calibrated", "rate/yr", "regional",
    "Annual domestic migration outflow sensitivity to local shortage intensity",
    "Calibrated Rosen-Roback disamenity response to localized rationing and housing queues"),
  mig_controls_lock: P(0.55, [0.20, 0.85], "calibrated", "share", "regional",
    "Domestic mobility lock-in reduction under price/rent controls",
    "Anchored to Diamond, McQuade & Qian (2019), AER 109(9) rent-control incumbent mobility lock-in"),
  mig_rate_cap: P(0.025, [0.01, 0.05], "calibrated", "rate/yr", "regional",
    "Maximum annual net domestic migration rate per region",
    "Calibrated annual metro/state domestic migration flow cap (+/-2.5%/yr) matching post-2000 Census bounds"),
  reg_okun_beta: P(0.30, [0.10, 0.50], "calibrated", "ratio", "regional",
    "Regional Okun unemployment sensitivity to relative per-capita output",
    "Calibrated sub-national unemployment dispersion response around national Okun path"),
  reg_inc_output_elas: P(0.75, [0.40, 1.00], "calibrated", "elasticity", "regional",
    "Regional median income pass-through from relative per-capita output",
    "Calibrated local wage and household-income pass-through from metro/state productivity differentials"),
  rent_mig_elas: P(0.70, [0.30, 1.20], "calibrated", "elasticity", "regional",
    "Local market rent elasticity to cumulative regional migration",
    "Anchored to Saiz (2010), QJE 125(3) inverse housing-supply demand pressure from local population inflows"),
  rent_supply_elas: P(0.35, [0.10, 0.70], "calibrated", "elasticity", "regional",
    "Market rent sensitivity to national construction-sector output share",
    "Calibrated aggregate residential-construction supply relief elasticity on real rents"),
  rent_cap_pass: P(0.50, [0.20, 0.80], "calibrated", "share", "regional",
    "Observed rent suppression pass-through under administrative price caps",
    "Calibrated partial pass-through of administrative price ceilings into statutory observed median rents"),
  home_rate_semi_elas: P(4.5, [2.0, 8.0], "calibrated", "semi-elas", "regional",
    "Real home-value semi-elasticity to real 10-year Treasury yields",
    "Anchored to Himmelberg, Mayer & Sinai (2005), JEP 19(4) user-cost capitalization of long-term real rates"),
  home_soe_disc: P(0.35, [0.10, 0.70], "calibrated", "slope", "regional",
    "Private residential valuation discount under state ownership expansion",
    "Calibrated private property-rights and asset-market capitalization discount under elevated SOE share"),

  // --- Housing & Land Civic + Geographic Supply Constraint Proxy (v0.5) ---
  housing_halflife_yr: P(2.0, [0.5, 4.0], "assumption", "years", "housing",
    "Half-life of housing and land-use civic transition",
    "Stylized assumption; direction per Ganong & Shoag (2017), JUE 102 permitting and construction supply lags"),
  housing_omega_byright: P(1.022, [1.000, 1.050], "assumption", "ratio", "housing",
    "Spatial-allocation TFP multiplier: By-Right Permitting civic",
    "Stylized assumption; direction per Hsieh & Moretti (2019), AEJ:Macro 11(2) spatial housing-supply misallocation gains"),
  housing_omega_sq: P(1.000, [1.000, 1.000], "assumption", "ratio", "housing",
    "Spatial-allocation TFP multiplier: Status Quo Zoning civic",
    "Stylized assumption; U.S. 2025 baseline zoning spatial-allocation normalization (1.000)"),
  housing_omega_excl: P(0.982, [0.940, 1.000], "assumption", "ratio", "housing",
    "Spatial-allocation TFP multiplier: Restrictive Zoning civic",
    "Stylized assumption; direction per Hsieh & Moretti (2019), AEJ:Macro 11(2) tighter land-use spatial misallocation drag"),
  housing_omega_freeze: P(0.968, [0.920, 0.990], "assumption", "ratio", "housing",
    "Spatial-allocation TFP multiplier: Rent Freeze & Allocation civic",
    "Stylized assumption; direction per Glaeser & Luttmer (2003), AER 93(4) and Diamond, McQuade & Qian (2019), AER 109(9) misallocation under rent controls"),
  housing_shelter_byright: P(-0.035, [-0.080, 0.000], "assumption", "share", "housing",
    "Real shelter cost wedge: By-Right Permitting civic",
    "Stylized assumption; direction per Mast (2023), JUE 133 and Molloy (2020) new multifamily supply rent moderation"),
  housing_shelter_sq: P(0.000, [0.000, 0.000], "assumption", "share", "housing",
    "Real shelter cost wedge: Status Quo Zoning civic",
    "Stylized assumption; U.S. 2025 baseline shelter cost normalization (0.000)"),
  housing_shelter_excl: P(0.045, [0.000, 0.100], "assumption", "share", "housing",
    "Real shelter cost wedge: Restrictive Zoning civic",
    "Stylized assumption; direction per Gyourko & Molloy (2015), Handbook of Regional & Urban Economics Vol. 5 zoning supply tax"),
  housing_shelter_freeze: P(0.020, [-0.020, 0.060], "assumption", "share", "housing",
    "Quality-adjusted shelter wedge: Rent Freeze & Allocation civic",
    "Stylized assumption; direction per Diamond, McQuade & Qian (2019), AER 109(9) maintenance and search frictions net of statutory caps"),
  housing_q1_inc: P(1.35, [1.00, 1.80], "assumption", "ratio", "housing",
    "Excess shelter-cost incidence on Q1 real purchasing power",
    "Stylized assumption; direction per BLS Consumer Expenditure Survey higher renter housing budget share in Q1"),
  housing_sup_byright: P(0.24, [0.05, 0.45], "assumption", "ratio", "housing",
    "Regional housing supply expansion shift: By-Right Permitting",
    "Stylized assumption; direction per Saiz (2010), QJE 125(3) and Mast (2023), JUE 133 upzoning supply elasticity lift"),
  housing_sup_sq: P(0.00, [0.00, 0.00], "assumption", "ratio", "housing",
    "Regional housing supply shift: Status Quo Zoning",
    "Stylized assumption; U.S. 2025 baseline regional housing supply normalization (0.00)"),
  housing_sup_excl: P(-0.22, [-0.40, -0.05], "assumption", "ratio", "housing",
    "Regional housing supply contraction shift: Restrictive Zoning",
    "Stylized assumption; direction per Gyourko & Molloy (2015) discretionary permitting restriction on local housing supply"),
  housing_sup_freeze: P(-0.28, [-0.45, -0.08], "assumption", "ratio", "housing",
    "Regional housing supply contraction shift: Rent Freeze & Allocation",
    "Stylized assumption; direction per Diamond, McQuade & Qian (2019), AER 109(9) rental stock withdrawal and conversion under binding rent freezes"),
  housing_rent_cap_bite: P(0.35, [0.15, 0.60], "assumption", "share", "housing",
    "Statutory observed rent suppression under Rent Freeze & Allocation",
    "Stylized assumption; direction per Diamond, McQuade & Qian (2019), AER 109(9) controlled-unit headline rent cap"),
  housing_shortage_freeze: P(0.10, [0.04, 0.20], "assumption", "index", "housing",
    "Local housing waitlist shortage intensity under Rent Freeze & Allocation",
    "Stylized assumption; direction per Glaeser & Luttmer (2003), AER 93(4) queue rationing in rent-frozen metros"),
  housing_lock_freeze: P(0.35, [0.10, 0.60], "assumption", "share", "housing",
    "Incumbent household mobility lock-in under Rent Freeze & Allocation",
    "Stylized assumption; direction per Diamond, McQuade & Qian (2019), AER 109(9) reduced tenant mobility in rent-controlled units"),
  housing_geo_water_wt: P(0.90, [0.50, 1.20], "assumption", "weight", "housing",
    "Hex geographic supply-constraint weight on adjacent water share",
    "Stylized assumption; direction per Saiz (2010), QJE 125(3) coastal and water-body undevelopable land proxy"),
  housing_geo_steep_wt: P(0.55, [0.25, 0.90], "assumption", "weight", "housing",
    "Hex geographic supply-constraint weight on steep-relief share",
    "Stylized assumption; direction per Saiz (2010), QJE 125(3) high-slope terrain undevelopable land proxy"),
  housing_geo_wetland_wt: P(0.65, [0.30, 1.00], "assumption", "weight", "housing",
    "Hex geographic supply-constraint weight on wetland share",
    "Stylized assumption; direction per Saiz (2010), QJE 125(3) wetland undevelopable land proxy"),
  housing_geo_dev_wt: P(0.35, [0.10, 0.65], "assumption", "weight", "housing",
    "Hex geographic supply-constraint weight on existing developed share",
    "Stylized assumption; direction per Saiz (2010), QJE 125(3) built-out urban infill scarcity proxy"),
  housing_geo_base: P(0.50, [0.25, 0.75], "assumption", "offset", "housing",
    "Baseline intercept scaling geographic supply-constraint incidence",
    "Stylized assumption; direction per Saiz (2010), QJE 125(3) baseline responsiveness in unconstrained metros"),

  // --- State-by-State Federalism & Interstate Reallocation (v0.5) ---
  fed_tax_wt_labor: P(0.85, [0.50, 1.10], "assumption", "weight", "federalism",
    "Personal income and payroll share of relative state tax delta",
    "Stylized assumption; direction per Census Annual Survey of State Government Tax Collections PIT share"),
  fed_tax_wt_corp: P(0.75, [0.40, 1.10], "assumption", "weight", "federalism",
    "Corporate and business-capital share of relative state tax delta",
    "Stylized assumption; direction per Suarez Serrato & Zidar (2016), AER 106(9) state business tax wedge"),
  fed_tax_wt_cons: P(0.25, [0.00, 0.60], "assumption", "weight", "federalism",
    "Sales and excise share of relative state tax delta",
    "Stylized assumption; direction per Census Annual Survey of State Government Tax Collections sales tax share"),
  fed_cap_halflife_yr: P(3.5, [1.5, 6.0], "assumption", "years", "federalism",
    "Half-life of interstate firm and capital competitiveness stock",
    "Stylized assumption; direction per Suarez Serrato & Zidar (2016), AER 106(9) multi-year business location adjustment"),
  fed_cap_tax_elas: P(1.30, [0.60, 2.80], "assumption", "semi-elas", "federalism",
    "Interstate capital allocation sensitivity to state tax delta",
    "Stylized assumption; direction per Suarez Serrato & Zidar (2016), AER 106(9) and Fajgelbaum et al. (2019), REStud 86(1) state tax firm mobility"),
  fed_cap_civic_wt: P(0.95, [0.50, 2.00], "assumption", "weight", "federalism",
    "Interstate capital allocation weight on state housing and labour civics",
    "Stylized assumption; direction per Hsieh & Moretti (2019), AEJ:Macro 11(2) and Hopenhayn & Rogerson (1993) local productivity reallocation"),
  fed_cap_pub_offset: P(0.30, [0.00, 1.00], "assumption", "ratio", "federalism",
    "Productive local public-service offset from auto-balanced state tax revenue",
    "Stylized assumption; direction per Fajgelbaum et al. (2019), REStud 86(1) valuation of state public services financed by own-source revenue"),
  fed_cap_clamp: P(0.30, [0.15, 0.45], "assumption", "log-cap", "federalism",
    "Symmetric log bound on centered interstate business competitiveness shift",
    "Stylized assumption; numerical stability bound on extreme state divergence"),
  fed_cap_mob_base: P(0.50, [0.25, 0.75], "assumption", "weight", "federalism",
    "Baseline sector mobility intercept for interstate capital reallocation",
    "Stylized assumption; direction per Fajgelbaum et al. (2019), REStud 86(1) higher interstate mobility in capital-intensive tradable sectors"),
  fed_mig_tax_elas: P(0.10, [0.05, 0.35], "assumption", "rate/yr", "federalism",
    "Annual household migration sensitivity to state after-tax take-home factor",
    "Stylized assumption; direction per Moretti & Wilson (2017), AER 107(7) and Kleven et al. (2020), JEP 34(2) interstate tax migration"),
  fed_mig_cap_pass: P(0.35, [0.20, 0.75], "assumption", "ratio", "federalism",
    "Damping factor on persistent state business competitiveness in annual migration",
    "Stylized assumption; direction per Blanchard & Katz (1992) and Census 2022-2024 state domestic migration flow bounds"),
  fed_muni_spread_slope: P(0.20, [0.15, 0.90], "assumption", "slope", "federalism",
    "Smooth municipal financing spread slope on lagged structural competitiveness-stock erosion",
    "Stylized assumption; direction per Poterba & Rueben (1999) balanced-budget state credit spread response to lagged structural competitiveness erosion (k_tilde_u - k_bar; -gdpVsSq_u single-turn fallback)"),
  fed_muni_stress_thresh: P(0.035, [0.02, 0.08], "assumption", "ratio", "federalism",
    "Lagged structural competitiveness-stock erosion threshold (k_tilde_u - k_bar; -gdpVsSq_u single-turn fallback) where municipal financing spread activates",
    "Stylized assumption; direction per Poterba & Rueben (1999) sub-national fiscal stress inflection on lagged competitiveness-stock erosion"),

  // --- Scenario Lab External Shock Institutional Interactions (v0.5) ---
  shock_ai_soe_elas: P(0.65, [0.00, 1.50], "assumption", "elasticity", "shocks",
    "AI productivity adoption sensitivity to private enterprise share",
    "Stylized assumption; direction per Bartelsman, Haltiwanger & Scarpetta (2013), AER 103(1) private reallocation and technology adoption"),
  shock_ai_lab_pen: P(0.45, [0.15, 0.75], "assumption", "ratio", "shocks",
    "AI adoption dampening under restrictive employment mandates",
    "Stylized assumption; direction per Acemoglu & Restrepo (2018), AER 108(6) and Bartelsman et al. (2013) labor-reallocation friction in technology adoption"),
  shock_ai_corp_elas: P(0.25, [0.05, 0.50], "assumption", "elasticity", "shocks",
    "AI capital-adoption sensitivity to corporate net-of-tax return",
    "Stylized assumption; direction per Akcigit et al. (2022) after-tax incentive response of frontier R&D and software investment"),
  shock_energy_pc_amp: P(1.35, [1.00, 2.00], "assumption", "ratio", "shocks",
    "Energy-shock repressed-gap amplification when price controls bind",
    "Stylized assumption; direction per Hamilton (2003) and Weitzman (1991) fuel-rationing intensification under supply shocks"),
  shock_sc_armington_cut: P(0.35, [0.15, 0.60], "assumption", "share", "shocks",
    "Temporary short-run Armington trade-substitution cut during supply-chain shock",
    "Stylized assumption; direction per Boehm, Flaaen & Pandalai-Nayar (2019), RESTAT 101(1) short-run imported-input complementarity"),
  shock_credit_spread_pass: P(1.00, [0.50, 1.50], "assumption", "ratio", "shocks",
    "Private user-cost pass-through multiplier for credit-crunch financing spread",
    "Stylized assumption; direction per Gilchrist & Zakrajsek (2012), AER 102(4) corporate credit-spread transmission to real investment"),

  // --- Deterministic Threshold Crisis Event Bounds (v0.5, hysteresis on/off) ---
  evt_bond_def_on: P(0.08, [0.05, 0.12], "assumption", "share GDP", "events",
    "Sovereign Bond Stress onset deficit/GDP threshold (paired with tmrw_debt_thresh2)",
    "Stylized assumption; direction per Laubach (2009) and CBO fiscal-stress monitoring benchmarks"),
  evt_bond_debt_off: P(1.38, [1.20, 1.50], "assumption", "ratio GDP", "events",
    "Sovereign Bond Stress hysteresis exit Debt/GDP threshold",
    "Stylized assumption; hysteresis exit band below tmrw_debt_thresh2 preventing ticker oscillation"),
  evt_bond_def_off: P(0.06, [0.03, 0.09], "assumption", "share GDP", "events",
    "Sovereign Bond Stress hysteresis exit deficit/GDP threshold",
    "Stylized assumption; hysteresis exit band below evt_bond_def_on preventing ticker oscillation"),
  evt_ration_on: P(0.20, [0.12, 0.30], "assumption", "index", "events",
    "Acute Rationing onset Shortage Index threshold",
    "Stylized assumption; direction per Weitzman (1991) severe goods-queue threshold"),
  evt_ration_off: P(0.14, [0.08, 0.22], "assumption", "index", "events",
    "Acute Rationing hysteresis exit Shortage Index threshold",
    "Stylized assumption; hysteresis exit band below evt_ration_on preventing ticker oscillation"),
  evt_infl_on: P(0.10, [0.06, 0.15], "assumption", "rate/yr", "events",
    "Unanchored Inflation onset expected-inflation threshold",
    "Stylized assumption; double-digit unanchored expected-inflation regime-stress monitoring threshold"),
  evt_infl_off: P(0.07, [0.04, 0.11], "assumption", "rate/yr", "events",
    "Unanchored Inflation hysteresis exit expected-inflation threshold",
    "Stylized assumption; hysteresis exit band below evt_infl_on preventing ticker oscillation"),
  evt_hous_burden_on: P(0.31, [0.27, 0.36], "assumption", "share", "events",
    "Housing Affordability Squeeze onset national rent-burden threshold",
    "Stylized assumption; direction per HUD 30%-of-income cost-burden benchmark"),
  evt_hous_burden_off: P(0.28, [0.24, 0.32], "assumption", "share", "events",
    "Housing Affordability Squeeze hysteresis exit national rent-burden threshold",
    "Stylized assumption; hysteresis exit band below evt_hous_burden_on preventing ticker oscillation"),
  evt_hous_short_on: P(0.06, [0.03, 0.12], "assumption", "index", "events",
    "Housing Affordability Squeeze onset housing waitlist shortage threshold",
    "Stylized assumption; direction per Glaeser & Luttmer (2003) binding rent-freeze waitlist severity"),
  evt_hous_short_off: P(0.03, [0.01, 0.07], "assumption", "index", "events",
    "Housing Affordability Squeeze hysteresis exit housing waitlist shortage threshold",
    "Stylized assumption; hysteresis exit band below evt_hous_short_on preventing ticker oscillation"),
  evt_state_gdp_on: P(-0.06, [-0.12, -0.03], "assumption", "ratio", "events",
    "State Fiscal Squeeze onset relative state-minus-national GDP loss threshold",
    "Stylized assumption; direction per Poterba & Rueben (1999) state revenue-base contraction stress"),
  evt_state_gdp_off: P(-0.04, [-0.08, -0.01], "assumption", "ratio", "events",
    "State Fiscal Squeeze hysteresis exit relative state-minus-national GDP threshold",
    "Stylized assumption; hysteresis exit band above evt_state_gdp_on preventing ticker oscillation"),
  evt_state_mig_on: P(-0.004, [-0.010, -0.001], "assumption", "rate/yr", "events",
    "State Fiscal Squeeze onset annual state net out-migration rate",
    "Stylized assumption; direction per Census domestic migration outflow stress benchmark"),
});

// Backward-compatible aliases so legacy callers importing PARAMS_V1 or PARAMS_V2 resolve to PARAMS_V3.
export const PARAMS_V2 = PARAMS_V3;
export const PARAMS_V1 = PARAMS_V3;

// Fixed zero-sum quintile pre-tax wage-compression shift vector (sums identically to 0.000).
// Exported outside PARAMS_V3 so PARAMS_V3 remains strictly scalar and mechanisms.js uses zero magic literals.
export const LABOUR_COMP_SHIFTS = Object.freeze([0.055, 0.075, 0.045, 0.025, -0.200]);

export const CIVICS = deepFreeze({
  ownership: {
    id: "ownership",
    label: "Ownership",
    subtitle: "Property rights & state enterprise",
    options: [
      { id: "private", label: "Private Enterprise", summary: "Competitive private markets; minimal state enterprise (~2% SOE).", soeKey: "soe_target_private", expropKey: "exprop_private" },
      { id: "mixed", label: "Mixed / Public Utilities", summary: "Private core with public utilities & transit (~8% SOE).", soeKey: "soe_target_mixed", expropKey: "exprop_mixed" },
      { id: "state_led", label: "State-Led Industry", summary: "State ownership of energy, banking, healthcare & rail (~40% SOE).", soeKey: "soe_target_state_led", expropKey: "exprop_state_led" },
      { id: "command", label: "Command Economy", summary: "Comprehensive state monopoly over formal production (~88% SOE).", soeKey: "soe_target_command", expropKey: "exprop_command" },
    ],
  },
  prices: {
    id: "prices",
    label: "Prices",
    subtitle: "Market clearing vs. administrative ceilings",
    options: [
      { id: "market", label: "Market Prices", summary: "Prices adjust freely to clear supply and demand; zero rationing.", chiKey: "pc_chi_market", betaKey: "pc_beta_market" },
      { id: "targeted_caps", label: "Targeted Caps", summary: "Price ceilings on rent, retail fuel, and staple food/drugs (40% basket).", chiKey: "pc_chi_targeted", betaKey: "pc_beta_targeted" },
      { id: "general_controls", label: "General Price Controls", summary: "Economy-wide price freezes (85% basket); suppresses official CPI but generates shortages.", chiKey: "pc_chi_general", betaKey: "pc_beta_general" },
    ],
  },
  money: {
    id: "money",
    label: "Money",
    subtitle: "Central bank independence & deficit financing",
    options: [
      { id: "independent_fed", label: "Independent Fed", summary: "Taylor-rule 2% target; zero deficit monetization.", piKey: "taylor_pi_indep", yKey: "taylor_y_indep", iotaKey: "fed_iota_indep", monKey: "fed_mon_indep", dmonKey: "fed_dmon_indep", biasKey: "fed_bias_indep" },
      { id: "accommodating_fed", label: "Accommodating Fed", summary: "Dovish rate bias (-100 bps) & 25% monetization of deficits >4% GDP.", piKey: "taylor_pi_accomm", yKey: "taylor_y_accomm", iotaKey: "fed_iota_accomm", monKey: "fed_mon_accomm", dmonKey: "fed_dmon_accomm", biasKey: "fed_bias_accomm" },
      { id: "treasury_directed", label: "Treasury-Directed", summary: "Rates pegged low (-200 bps) & 55% monetization of deficits >3% GDP.", piKey: "taylor_pi_treas", yKey: "taylor_y_treas", iotaKey: "fed_iota_treas", monKey: "fed_mon_treas", dmonKey: "fed_dmon_treas", biasKey: "fed_bias_treas" },
    ],
  },
  labour: {
    id: "labour",
    label: "Labour",
    subtitle: "Wage bargaining & employment protection",
    options: [
      {
        id: "flexible_market",
        label: "At-Will Market",
        summary: "At-will hiring and decentralized wage setting (U.S. baseline).",
        omegaKey: "lab_omega_flex",
        nairuKey: "lab_nairu_flex",
        compKey: "lab_comp_flex",
      },
      {
        id: "collective_bargaining",
        label: "Sectoral Bargaining",
        summary: "Coordinated sectoral wage agreements; compresses pre-tax wages with modest structural friction.",
        omegaKey: "lab_omega_bargain",
        nairuKey: "lab_nairu_bargain",
        compKey: "lab_comp_bargain",
      },
      {
        id: "rigid_mandates",
        label: "Strict Job Protection",
        summary: "Strong dismissal restrictions and statutory wage floors; compresses insider pay while raising structural unemployment.",
        omegaKey: "lab_omega_rigid",
        nairuKey: "lab_nairu_rigid",
        compKey: "lab_comp_rigid",
      },
    ],
  },
  housing: {
    id: "housing",
    label: "Housing",
    subtitle: "Land-use permitting & rental markets",
    options: [
      {
        id: "by_right_abundance",
        label: "By-Right Permitting",
        summary: "Ministerial multifamily and ADU permitting; expands new supply and eases rent burdens while trading off local discretionary review and neighborhood density limits.",
        omegaKey: "housing_omega_byright",
        shelterKey: "housing_shelter_byright",
        supplyKey: "housing_sup_byright",
      },
      {
        id: "status_quo_zoning",
        label: "Status Quo Zoning",
        summary: "Existing 2025 local zoning and permitting rules (U.S. baseline), preserving current land-use governance and neighborhood character.",
        omegaKey: "housing_omega_sq",
        shelterKey: "housing_shelter_sq",
        supplyKey: "housing_sup_sq",
      },
      {
        id: "exclusionary_zoning",
        label: "Restrictive Zoning",
        summary: "Tighter lot minimums, height limits, and discretionary review; preserves lower-density land use while constraining new housing supply and raising shelter costs.",
        omegaKey: "housing_omega_excl",
        shelterKey: "housing_shelter_excl",
        supplyKey: "housing_sup_excl",
      },
      {
        id: "rent_freeze_alloc",
        label: "Rent Freeze & Allocation",
        summary: "Binding rent ceilings and waitlist allocation; shields incumbent tenants from statutory rent hikes while reducing new construction, maintenance, and mobility.",
        omegaKey: "housing_omega_freeze",
        shelterKey: "housing_shelter_freeze",
        supplyKey: "housing_sup_freeze",
      },
    ],
  },
});

export const SLIDERS = deepFreeze([
  { key: "labor_tax", label: "Labor Tax", subtitle: "Combined fed/state/local effective income + payroll rate", min: 0.10, max: 0.60, step: 0.01, defaultValue: 0.28, format: "pct" },
  { key: "corp_tax", label: "Corporate Tax", subtitle: "Combined effective corporate & business capital rate", min: 0.05, max: 0.55, step: 0.01, defaultValue: 0.25, format: "pct" },
  { key: "consumption_tax", label: "Consumption / VAT", subtitle: "Combined sales & broad value-added tax rate", min: 0.00, max: 0.30, step: 0.01, defaultValue: 0.05, format: "pct" },
  { key: "transfers", label: "Transfers", subtitle: "Social safety net, entitlements & cash transfers (% GDP)", min: 0.06, max: 0.24, step: 0.005, defaultValue: 0.130, format: "pct1" },
  { key: "public_invest", label: "Public Investment", subtitle: "Core infrastructure, grid & basic R&D spending (% GDP)", min: 0.02, max: 0.12, step: 0.005, defaultValue: 0.055, format: "pct1" },
  { key: "tariff_rate", label: "Tariff Rate", subtitle: "Average effective customs duty on goods imports", min: 0.00, max: 0.60, step: 0.01, defaultValue: 0.03, format: "pct" },
]);

export const PRESET_CODES = deepFreeze({
  status_quo: "sq",
  free_market: "fm",
  nordic_model: "nd",
  tariff_wall: "tw",
  state_socialism: "ss",
  command_economy: "cm",
});

export const CODE_TO_PRESET = deepFreeze(
  Object.fromEntries(Object.entries(PRESET_CODES).map(([id, code]) => [code, id])),
);

// Frozen v0.1.0 preset policy vectors + neutral Labour ("flexible_market") & Housing ("status_quo_zoning").
// Used strictly by codec.js when decoding legacy `#sim=1.…` links so historical replay links
// preserve their exact original loadouts rather than inheriting v0.2/v0.5 preset revisions.
export const PRESETS_V1_FROZEN = deepFreeze({
  status_quo: {
    ownership: "private",
    prices: "market",
    money: "independent_fed",
    labour: "flexible_market",
    housing: "status_quo_zoning",
    labor_tax: 0.28,
    corp_tax: 0.25,
    consumption_tax: 0.05,
    transfers: 0.130,
    public_invest: 0.055,
    tariff_rate: 0.03,
  },
  free_market: {
    ownership: "private",
    prices: "market",
    money: "independent_fed",
    labour: "flexible_market",
    housing: "status_quo_zoning",
    labor_tax: 0.23,
    corp_tax: 0.15,
    consumption_tax: 0.05,
    transfers: 0.100,
    public_invest: 0.055,
    tariff_rate: 0.00,
  },
  nordic_model: {
    ownership: "mixed",
    prices: "market",
    money: "independent_fed",
    labour: "flexible_market",
    housing: "status_quo_zoning",
    labor_tax: 0.38,
    corp_tax: 0.21,
    consumption_tax: 0.22,
    transfers: 0.205,
    public_invest: 0.075,
    tariff_rate: 0.01,
  },
  tariff_wall: {
    ownership: "private",
    prices: "market",
    money: "independent_fed",
    labour: "flexible_market",
    housing: "status_quo_zoning",
    labor_tax: 0.28,
    corp_tax: 0.25,
    consumption_tax: 0.05,
    transfers: 0.130,
    public_invest: 0.055,
    tariff_rate: 0.45,
  },
  state_socialism: {
    ownership: "state_led",
    prices: "targeted_caps",
    money: "accommodating_fed",
    labour: "flexible_market",
    housing: "status_quo_zoning",
    labor_tax: 0.44,
    corp_tax: 0.45,
    consumption_tax: 0.08,
    transfers: 0.210,
    public_invest: 0.070,
    tariff_rate: 0.20,
  },
  command_economy: {
    ownership: "command",
    prices: "general_controls",
    money: "treasury_directed",
    labour: "flexible_market",
    housing: "status_quo_zoning",
    labor_tax: 0.52,
    corp_tax: 0.55,
    consumption_tax: 0.10,
    transfers: 0.225,
    public_invest: 0.080,
    tariff_rate: 0.50,
  },
});

// Frozen v0.2.0 preset policy vectors + neutral Housing civic ("status_quo_zoning").
// Used strictly by codec.js when decoding legacy `#sim=2.…` links so v0.2 replay links
// preserve their exact v0.2 loadouts rather than inheriting v0.5 Housing civic revisions.
export const PRESETS_V2_FROZEN = deepFreeze({
  status_quo: {
    ownership: "private",
    prices: "market",
    money: "independent_fed",
    labour: "flexible_market",
    housing: "status_quo_zoning",
    labor_tax: 0.28,
    corp_tax: 0.25,
    consumption_tax: 0.05,
    transfers: 0.130,
    public_invest: 0.055,
    tariff_rate: 0.03,
  },
  free_market: {
    ownership: "private",
    prices: "market",
    money: "independent_fed",
    labour: "flexible_market",
    housing: "status_quo_zoning",
    labor_tax: 0.23,
    corp_tax: 0.15,
    consumption_tax: 0.05,
    transfers: 0.100,
    public_invest: 0.055,
    tariff_rate: 0.00,
  },
  nordic_model: {
    ownership: "mixed",
    prices: "market",
    money: "independent_fed",
    labour: "collective_bargaining",
    housing: "status_quo_zoning",
    labor_tax: 0.38,
    corp_tax: 0.21,
    consumption_tax: 0.22,
    transfers: 0.205,
    public_invest: 0.075,
    tariff_rate: 0.01,
  },
  tariff_wall: {
    ownership: "private",
    prices: "market",
    money: "independent_fed",
    labour: "flexible_market",
    housing: "status_quo_zoning",
    labor_tax: 0.28,
    corp_tax: 0.25,
    consumption_tax: 0.05,
    transfers: 0.130,
    public_invest: 0.055,
    tariff_rate: 0.45,
  },
  state_socialism: {
    ownership: "state_led",
    prices: "targeted_caps",
    money: "accommodating_fed",
    labour: "rigid_mandates",
    housing: "status_quo_zoning",
    labor_tax: 0.44,
    corp_tax: 0.45,
    consumption_tax: 0.08,
    transfers: 0.210,
    public_invest: 0.070,
    tariff_rate: 0.20,
  },
  command_economy: {
    ownership: "command",
    prices: "general_controls",
    money: "treasury_directed",
    labour: "rigid_mandates",
    housing: "status_quo_zoning",
    labor_tax: 0.52,
    corp_tax: 0.55,
    consumption_tax: 0.10,
    transfers: 0.225,
    public_invest: 0.080,
    tariff_rate: 0.50,
  },
});

export const PRESETS = deepFreeze({
  status_quo: {
    id: "status_quo",
    code: "sq",
    label: "Status Quo 2025",
    short: "Status Quo",
    summary: "2025 U.S. baseline policy & CBO fiscal trajectory (counterfactual benchmark).",
    policy: {
      ownership: "private",
      prices: "market",
      money: "independent_fed",
      labour: "flexible_market",
      housing: "status_quo_zoning",
      labor_tax: 0.28,
      corp_tax: 0.25,
      consumption_tax: 0.05,
      transfers: 0.130,
      public_invest: 0.055,
      tariff_rate: 0.03,
    },
  },
  free_market: {
    id: "free_market",
    code: "fm",
    label: "Free Market",
    short: "Free Market",
    summary: "Lower labor & corporate taxes paired with transfer restraint, at-will labour, by-right permitting, open trade, and steady infrastructure.",
    policy: {
      ownership: "private",
      prices: "market",
      money: "independent_fed",
      labour: "flexible_market",
      housing: "by_right_abundance",
      labor_tax: 0.23,
      corp_tax: 0.15,
      consumption_tax: 0.05,
      transfers: 0.100,
      public_invest: 0.055,
      tariff_rate: 0.00,
    },
  },
  nordic_model: {
    id: "nordic_model",
    code: "nd",
    label: "Nordic Model",
    short: "Nordic Model",
    summary: "High VAT & labor taxes funding generous transfers and public investment, paired with sectoral bargaining, low corporate tax, open trade, and an independent Fed.",
    policy: {
      ownership: "mixed",
      prices: "market",
      money: "independent_fed",
      labour: "collective_bargaining",
      housing: "status_quo_zoning",
      labor_tax: 0.38,
      corp_tax: 0.21,
      consumption_tax: 0.22,
      transfers: 0.205,
      public_invest: 0.075,
      tariff_rate: 0.01,
    },
  },
  tariff_wall: {
    id: "tariff_wall",
    code: "tw",
    label: "Tariff Wall",
    short: "Tariff Wall",
    summary: "45% across-the-board goods tariffs with Status Quo fiscal, monetary, labour, and housing settings, isolating import-input, retaliation, and customs-revenue channels.",
    policy: {
      ownership: "private",
      prices: "market",
      money: "independent_fed",
      labour: "flexible_market",
      housing: "status_quo_zoning",
      labor_tax: 0.28,
      corp_tax: 0.25,
      consumption_tax: 0.05,
      transfers: 0.130,
      public_invest: 0.055,
      tariff_rate: 0.45,
    },
  },
  state_socialism: {
    id: "state_socialism",
    code: "ss",
    label: "State Socialism",
    short: "State Socialism",
    summary: "State-led commanding heights, targeted price caps, strict job protection, status quo zoning, accommodating central bank, high taxes & 20% tariffs.",
    policy: {
      ownership: "state_led",
      prices: "targeted_caps",
      money: "accommodating_fed",
      labour: "rigid_mandates",
      housing: "status_quo_zoning",
      labor_tax: 0.44,
      corp_tax: 0.45,
      consumption_tax: 0.08,
      transfers: 0.210,
      public_invest: 0.070,
      tariff_rate: 0.20,
    },
  },
  command_economy: {
    id: "command_economy",
    code: "cm",
    label: "Command Economy",
    short: "Command",
    summary: "Comprehensive state monopoly, economy-wide price controls, strict job protection, rent freeze & allocation, Treasury-directed deficit monetization, and 50% tariffs.",
    policy: {
      ownership: "command",
      prices: "general_controls",
      money: "treasury_directed",
      labour: "rigid_mandates",
      housing: "rent_freeze_alloc",
      labor_tax: 0.52,
      corp_tax: 0.55,
      consumption_tax: 0.10,
      transfers: 0.225,
      public_invest: 0.080,
      tariff_rate: 0.50,
    },
  },
});

// Relative per-state combined tax delta range (15 integer steps 0..14; step 6 = 0.00 default).
// Framed strictly as changes from each state's 2025 baseline (auto-balanced state operating budget).
export const STATE_TAX_DELTA_RANGE = deepFreeze({
  min: -0.06,
  max: 0.08,
  step: 0.01,
  default: 0,
  defaultStep: 6,
  maxStep: 14,
});

// 6 neutral state-level policy override archetypes (changes relative to each state's 2025 baseline).
export const STATE_ARCHETYPES = deepFreeze({
  baseline: {
    id: "baseline",
    label: "Baseline",
    summary: "Follow national policy with zero state-specific tax or civic changes.",
    override: { taxDelta: 0, housing: null, labour: null },
  },
  permitting_reform: {
    id: "permitting_reform",
    label: "Permitting Reform",
    summary: "Adopt by-right housing permitting relative to this state's 2025 baseline.",
    override: { taxDelta: 0, housing: "by_right_abundance", labour: null },
  },
  tighter_zoning: {
    id: "tighter_zoning",
    label: "Tighter Zoning",
    summary: "Adopt restrictive zoning relative to this state's 2025 baseline.",
    override: { taxDelta: 0, housing: "exclusionary_zoning", labour: null },
  },
  rent_freeze: {
    id: "rent_freeze",
    label: "Rent Freeze",
    summary: "Adopt rent freeze and waitlist allocation relative to this state's 2025 baseline.",
    override: { taxDelta: 0, housing: "rent_freeze_alloc", labour: null },
  },
  lower_taxes: {
    id: "lower_taxes",
    label: "Lower State Taxes",
    summary: "Cut state combined tax rates by 3 pp from this state's 2025 baseline (budget auto-balanced).",
    override: { taxDelta: -0.03, housing: null, labour: null },
  },
  higher_taxes: {
    id: "higher_taxes",
    label: "Higher State Taxes",
    summary: "Raise state combined tax rates by 3 pp from this state's 2025 baseline (budget auto-balanced).",
    override: { taxDelta: 0.03, housing: null, labour: null },
  },
});

const SYM_HIGH_PKG = { taxDelta: 0.03, housing: "exclusionary_zoning", labour: null };
const SYM_LOW_PKG = { taxDelta: -0.03, housing: "by_right_abundance", labour: null };

const COASTAL_7 = ["CA", "NY", "IL", "NJ", "MA", "WA", "OR"];
const SUNBELT_8 = ["TX", "FL", "TN", "NC", "AZ", "GA", "UT", "ID"];

function buildPairedOverrides(highStates, lowStates) {
  const out = {};
  for (const s of highStates) out[s] = { ...SYM_HIGH_PKG };
  for (const s of lowStates) out[s] = { ...SYM_LOW_PKG };
  return out;
}

// 4 paired symmetric curated Federalism scenarios (matched canonically by expanded overrides; no URL scenario codes).
// Pure +/-3 pp tax + 1-tier housing contrast (Restrictive Zoning vs. By-Right Permitting) with identical national labour rules.
export const FEDERALISM_SCENARIOS = deepFreeze({
  ca_tx_fl: {
    id: "ca_tx_fl",
    label: "Three-State Contrast (CA \u2191 / TX\u00b7FL \u2193)",
    short: "CA \u00b7 TX \u00b7 FL",
    pairId: "ca_tx_fl_mirror",
    summary: "Contrasts +3 pp state taxes and restrictive zoning in California against -3 pp state taxes and by-right permitting in Texas and Florida (same national labour rules, relative to each state's 2025 baseline).",
    overrides: buildPairedOverrides(["CA"], ["TX", "FL"]),
  },
  ca_tx_fl_mirror: {
    id: "ca_tx_fl_mirror",
    label: "Three-State Mirror (TX\u00b7FL \u2191 / CA \u2193)",
    short: "TX\u00b7FL \u00b7 CA",
    pairId: "ca_tx_fl",
    summary: "Exact symmetric swap: contrasts +3 pp state taxes and restrictive zoning in Texas and Florida against -3 pp state taxes and by-right permitting in California (same national labour rules, relative to each state's 2025 baseline).",
    overrides: buildPairedOverrides(["TX", "FL"], ["CA"]),
  },
  divergent_regions: {
    id: "divergent_regions",
    label: "Divergent Regions (7 \u2191 / 8 \u2193)",
    short: "7 vs. 8 States",
    pairId: "divergent_regions_mirror",
    summary: "Applies +3 pp state taxes and restrictive zoning across 7 states (CA, NY, IL, NJ, MA, WA, OR) versus -3 pp state taxes and by-right permitting across 8 states (TX, FL, TN, NC, AZ, GA, UT, ID), relative to each state's 2025 baseline.",
    overrides: buildPairedOverrides(COASTAL_7, SUNBELT_8),
  },
  divergent_regions_mirror: {
    id: "divergent_regions_mirror",
    label: "Divergent Regions Mirror (8 \u2191 / 7 \u2193)",
    short: "8 vs. 7 States",
    pairId: "divergent_regions",
    summary: "Exact symmetric swap: applies +3 pp state taxes and restrictive zoning across 8 states (TX, FL, TN, NC, AZ, GA, UT, ID) versus -3 pp state taxes and by-right permitting across 7 states (CA, NY, IL, NJ, MA, WA, OR), relative to each state's 2025 baseline.",
    overrides: buildPairedOverrides(SUNBELT_8, COASTAL_7),
  },
});

// External Scenario Lab macro shock profiles (frozen outside scalar PARAMS_V3; tagged basis: "assumption").
// Applied identically to active, compare B, and Status Quo counterfactual paths so Shapley/waterfall identities stay exact.
export const SHOCK_PROFILES = deepFreeze({
  none: {
    id: "none",
    code: "no",
    label: "No External Shock",
    short: "None",
    basis: "assumption",
    defaultOnsetTurn: 0,
    rampQuarters: 0,
    peakQuarters: 0,
    tailQuarters: 0,
    summary: "Baseline world with zero exogenous macro shocks (exact v0.2 identity).",
    note: "Neutral shared counterfactual world.",
    impulses: {
      cpiImpulse: 0,
      tfpLevelDrag: 0,
      tfpGrowthBoost: 0,
      userCostSpread: 0,
      demandImpulse: 0,
      importPriceLogSpike: 0,
      armingtonTightenWeight: 0,
      energyCapAmpWeight: 0,
      aiAdoptionSensitive: false,
    },
    sectorTilts: {},
  },
  energy_shock: {
    id: "energy_shock",
    code: "en",
    label: "Energy Price Shock",
    short: "Energy Shock",
    basis: "assumption",
    defaultOnsetTurn: 2,
    rampQuarters: 2,
    peakQuarters: 6,
    tailQuarters: 6,
    summary: "+2.2 pp cost-push CPI impulse and -1.4% energy-input TFP drag over Years 2-5; boosts energy-producing mining states while squeezing transport, utilities, and manufacturing.",
    note: "Stylized scenario assumption modeled on global oil/gas supply disruptions (Hamilton 2003); amplifies shortages when price caps bind.",
    impulses: {
      cpiImpulse: 0.022,
      tfpLevelDrag: 0.014,
      tfpGrowthBoost: 0,
      userCostSpread: 0,
      demandImpulse: 0,
      importPriceLogSpike: 0,
      armingtonTightenWeight: 0,
      energyCapAmpWeight: 1,
      aiAdoptionSensitive: false,
    },
    sectorTilts: {
      mining: 0.18,
      transportation: -0.05,
      utilities: -0.04,
      manufacturing: -0.03,
      agriculture: -0.02,
    },
  },
  ai_boom: {
    id: "ai_boom",
    code: "ai",
    label: "AI Productivity Boom",
    short: "AI Boom",
    basis: "assumption",
    defaultOnsetTurn: 2,
    rampQuarters: 4,
    peakQuarters: 28,
    tailQuarters: 8,
    summary: "+0.80%/yr frontier TFP surge over Years 2-11 tilted toward information and professional services; adoption scales with private enterprise share, labour flexibility, and after-tax corporate returns.",
    note: "Stylized scenario assumption; institutional adoption direction per Bartelsman et al. (2013), Acemoglu & Restrepo (2018), and Akcigit et al. (2022).",
    impulses: {
      cpiImpulse: 0,
      tfpLevelDrag: 0,
      tfpGrowthBoost: 0.008,
      userCostSpread: 0,
      demandImpulse: 0,
      importPriceLogSpike: 0,
      armingtonTightenWeight: 0,
      energyCapAmpWeight: 0,
      aiAdoptionSensitive: true,
    },
    sectorTilts: {
      information: 0.14,
      professional: 0.10,
      finance: 0.04,
      management: 0.03,
    },
  },
  credit_crunch: {
    id: "credit_crunch",
    code: "cc",
    label: "Credit Crunch",
    short: "Credit Crunch",
    basis: "assumption",
    defaultOnsetTurn: 2,
    rampQuarters: 2,
    peakQuarters: 4,
    tailQuarters: 6,
    summary: "+350 bps private financing spread and -2.8% aggregate demand shock over Years 2-4; activates slack-dependent fiscal multipliers and tests sovereign debt headroom.",
    note: "Stylized scenario assumption; credit-spread transmission direction per Gilchrist & Zakrajsek (2012), AER 102(4).",
    impulses: {
      cpiImpulse: 0,
      tfpLevelDrag: 0,
      tfpGrowthBoost: 0,
      userCostSpread: 0.035,
      demandImpulse: -0.028,
      importPriceLogSpike: 0,
      armingtonTightenWeight: 0,
      energyCapAmpWeight: 0,
      aiAdoptionSensitive: false,
    },
    sectorTilts: {
      construction: -0.08,
      finance: -0.06,
      real_estate: -0.05,
      manufacturing: -0.04,
    },
  },
  supply_chain: {
    id: "supply_chain",
    code: "sc",
    label: "Supply-Chain Disruption",
    short: "Supply Chain",
    basis: "assumption",
    defaultOnsetTurn: 2,
    rampQuarters: 2,
    peakQuarters: 3,
    tailQuarters: 6,
    summary: "+14% landed foreign input price spike and temporary short-run trade substitution tightening over Years 2-4, concentrated in import-intensive manufacturing and freight hubs.",
    note: "Stylized scenario assumption modeled on global container and intermediate-goods bottlenecks (Boehm et al. 2019).",
    impulses: {
      cpiImpulse: 0.012,
      tfpLevelDrag: 0,
      tfpGrowthBoost: 0,
      userCostSpread: 0,
      demandImpulse: 0,
      importPriceLogSpike: 0.14,
      armingtonTightenWeight: 1,
      energyCapAmpWeight: 0,
      aiAdoptionSensitive: false,
    },
    sectorTilts: {
      manufacturing: -0.07,
      wholesale: -0.04,
      transportation: -0.04,
      retail: -0.03,
    },
  },
});

function makeDial(code, key, min, max, step, format, label, note) {
  const spec = PARAMS_V3[key];
  const maxStep = Math.ceil((max - min) / step - 1e-9);
  return {
    code,
    key,
    min,
    max,
    step,
    maxStep,
    defaultValue: spec.value,
    unit: spec.unit,
    format,
    label,
    note,
  };
}

// 14 safe tweakable Model Book elasticity dials (frozen, append-only 2-char URL codes; v0.2's ls..as preserved).
export const MODEL_BOOK_DIALS = deepFreeze([
  makeDial("ls", "labor_supply_total", 0.20, 0.50, 0.01, "dec2",
    "Labor Supply Elasticity",
    "Hours and participation response to after-tax keep-share (Chetty micro 0.20 vs. macro 0.50)."),
  makeDial("el", "eti_labor_total", 0.13, 0.40, 0.01, "dec2",
    "Taxable Labor Income Elasticity",
    "Tax-base avoidance sensitivity governing the labor Laffer peak (Saez et al.)."),
  makeDial("iu", "inv_usercost_elas", 0.50, 1.20, 0.05, "dec2",
    "Investment User-Cost Elasticity",
    "Private capital formation response to corporate tax wedges and real yields (Hassett & Hubbard)."),
  makeDial("pc", "pub_cap_elas", 0.05, 0.12, 0.01, "dec2",
    "Public Capital Output Elasticity",
    "Output return on core infrastructure stock (Bom & Ligthart meta-range)."),
  makeDial("rd", "rd_spillover", 0.001, 0.008, 0.0005, "pct2",
    "Public R&D & Infrastructure Spillover",
    "Frontier TFP growth spillover from public investment and basic research."),
  makeDial("fm", "fiscal_mult_neutral", 0.40, 1.00, 0.05, "dec2",
    "Neutral Fiscal Demand Multiplier",
    "Short-run aggregate-demand multiplier at zero output gap (Ramey normal-times range)."),
  makeDial("sq", "soe_quad", 0.12, 0.45, 0.02, "dec2",
    "Convex State-Ownership Drag",
    "Quadratic information and incentive misallocation drag at high state ownership."),
  makeDial("ps", "pc_supply_elas", 0.30, 0.85, 0.05, "dec2",
    "Price-Control Supply Contraction",
    "Output contraction exponent from repressed price gaps under administrative ceilings."),
  makeDial("dy", "debt_yield_slope", 0.020, 0.045, 0.002, "dec3",
    "Debt-to-Yield Slope (Laubach)",
    "Real 10-year Treasury yield rise per 100 pp of Debt/GDP (Laubach 2009)."),
  makeDial("as", "armington_sigma", 2.0, 4.5, 0.1, "dec1",
    "Armington Trade Elasticity",
    "Long-run trade volume substitution elasticity for tariffs and foreign retaliation."),
  makeDial("hz", "housing_omega_byright", 1.000, 1.050, 0.002, "dec3",
    "By-Right Housing TFP Multiplier",
    "Spatial-allocation productivity gain from nationwide or state by-right permitting (Hsieh & Moretti)."),
  makeDial("ft", "fed_cap_tax_elas", 0.60, 2.80, 0.10, "dec2",
    "Interstate Tax Mobility Elasticity",
    "State business and capital reallocation sensitivity to relative state tax deltas (Suarez Serrato & Zidar)."),
  makeDial("fp", "fed_cap_pub_offset", 0.00, 1.00, 0.05, "dec2",
    "State Public-Service Tax Offset",
    "Share of auto-balanced state tax revenue valued by firms as productive local public services (0 = pure tax drag, 1 = full offset)."),
  makeDial("ai", "shock_ai_soe_elas", 0.00, 1.50, 0.05, "dec2",
    "AI Adoption Private-Share Sensitivity",
    "Elasticity of AI Productivity Boom TFP gains to private enterprise share (0 = regime-neutral AI adoption)."),
]);

export const MODEL_BOOK_DIAL_BY_CODE = deepFreeze(
  Object.fromEntries(MODEL_BOOK_DIALS.map((d) => [d.code, d])),
);

export const MODEL_BOOK_DIAL_BY_KEY = deepFreeze(
  Object.fromEntries(MODEL_BOOK_DIALS.map((d) => [d.key, d])),
);

const DIALS_SORTED_BY_CODE = Object.freeze(
  [...MODEL_BOOK_DIALS].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)),
);

const RULE_TOKEN_RE = /^([a-z]{2})([0-9a-z])$/;
const OVERRIDE_MEMO_LIMIT = 256;
const overrideMemo = new Map();

function round6(x) {
  return Math.round(x * 1e6) / 1e6;
}

function dialValueFromStep(dial, stepIdx) {
  const clampedStep = Math.max(0, Math.min(dial.maxStep, Math.trunc(stepIdx)));
  const raw = dial.min + clampedStep * dial.step;
  return round6(Math.min(dial.max, Math.max(dial.min, raw)));
}

function dialStepFromValue(dial, value) {
  const clamped = Math.min(dial.max, Math.max(dial.min, value));
  if (Math.abs(clamped - dial.max) <= 1e-12) return dial.maxStep;
  const rawStep = Math.round((clamped - dial.min) / dial.step);
  return Math.max(0, Math.min(dial.maxStep, rawStep));
}

function readOverrideEntries(overrides) {
  if (!overrides) return [];
  if (overrides instanceof Map) return [...overrides.entries()];
  if (typeof overrides === "object") return Object.entries(overrides);
  return [];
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

/**
 * Encode modified Model Book dial overrides as a deterministic rules signature:
 * dot-separated `<2-char-code><base36-step>` tokens in strictly ascending code order,
 * omitting dials equal to their PARAMS_V3 default. Returns "" when no dials differ.
 *
 * @param {Record<string, number>|Map<string, number>|null|undefined} overrides
 * @returns {string}
 */
export function formatRulesSig(overrides) {
  if (!overrides) return "";
  const isMap = overrides instanceof Map;
  const tokens = [];
  for (const dial of DIALS_SORTED_BY_CODE) {
    let raw;
    if (isMap) {
      raw = overrides.has(dial.key) ? overrides.get(dial.key) : undefined;
    } else if (typeof overrides === "object" && Object.hasOwn(overrides, dial.key)) {
      raw = overrides[dial.key];
    }
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    const stepIdx = dialStepFromValue(dial, raw);
    const snapped = dialValueFromStep(dial, stepIdx);
    if (Math.abs(snapped - dial.defaultValue) <= 1e-12) continue;
    tokens.push(`${dial.code}${stepIdx.toString(36)}`);
  }
  return tokens.join(".");
}

/**
 * Strictly parse a rules signature (`<2-char-code><base36-step>` tokens joined by `.`,
 * codes strictly ascending). Clamps valid step indices to each dial's `[min, max]`, omits
 * default-equal values, and returns `null` on any malformed, unknown, duplicate, or
 * out-of-order token.
 *
 * @param {string} sig
 * @returns {Record<string, number>|null}
 */
export function parseRulesSig(sig) {
  if (typeof sig !== "string") return null;
  if (sig.length === 0) return {};
  const tokens = sig.split(".");
  const out = {};
  let prevCode = "";
  for (const tok of tokens) {
    const m = RULE_TOKEN_RE.exec(tok);
    if (!m) return null;
    const code = m[1];
    const stepChar = m[2];
    if (!Object.hasOwn(MODEL_BOOK_DIAL_BY_CODE, code)) return null;
    if (code <= prevCode) return null;
    prevCode = code;
    const dial = MODEL_BOOK_DIAL_BY_CODE[code];
    const rawStep = parseInt(stepChar, 36);
    if (!Number.isSafeInteger(rawStep) || rawStep < 0) return null;
    const val = dialValueFromStep(dial, rawStep);
    if (Math.abs(val - dial.defaultValue) > 1e-12) {
      out[dial.key] = val;
    }
  }
  return out;
}

/**
 * Return a memoized, deeply frozen parameter registry applying clamped overrides on top of `base`
 * without ever mutating `PARAMS_V3` or `base`.
 *
 * Canonical call: `withOverrides(overrides, base = PARAMS_V3)`.
 * Also safely handles `(base, overrides)` if a registry is passed as the first argument.
 *
 * @param {Record<string, number>|Map<string, number>|null|undefined} overrides
 * @param {object} [base=PARAMS_V3]
 * @returns {typeof PARAMS_V3}
 */
export function withOverrides(overrides = null, base = PARAMS_V3) {
  let effOverrides = overrides;
  let effBase = base;
  if (isParamRegistry(overrides) && !isParamRegistry(base)) {
    effBase = overrides;
    effOverrides = base;
  }
  if (!effBase || typeof effBase !== "object") effBase = PARAMS_V3;

  const entries = readOverrideEntries(effOverrides);
  if (entries.length === 0) return effBase;

  const normalized = [];
  for (const [key, rawVal] of entries) {
    if (!Object.hasOwn(effBase, key)) continue;
    if (typeof rawVal !== "number" || !Number.isFinite(rawVal)) continue;
    const spec = effBase[key];
    const dial = Object.hasOwn(MODEL_BOOK_DIAL_BY_KEY, key) ? MODEL_BOOK_DIAL_BY_KEY[key] : null;
    const lo = dial ? dial.min : spec.range[0];
    const hi = dial ? dial.max : spec.range[1];
    const clamped = round6(Math.min(hi, Math.max(lo, rawVal)));
    if (Math.abs(clamped - spec.value) <= 1e-12) continue;
    normalized.push([key, clamped]);
  }
  if (normalized.length === 0) return effBase;

  normalized.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const useMemo = effBase === PARAMS_V3;
  const cacheKey = useMemo
    ? normalized.map(([k, v]) => `${k}=${v}`).join("|")
    : null;
  if (useMemo && overrideMemo.has(cacheKey)) {
    return overrideMemo.get(cacheKey);
  }

  const next = { ...effBase };
  for (const [key, val] of normalized) {
    const orig = effBase[key];
    next[key] = Object.freeze({
      ...orig,
      value: val,
      range: Object.freeze([...orig.range]),
    });
  }
  const frozen = Object.freeze(next);

  if (useMemo) {
    if (overrideMemo.size >= OVERRIDE_MEMO_LIMIT) {
      const oldestKey = overrideMemo.keys().next().value;
      overrideMemo.delete(oldestKey);
    }
    overrideMemo.set(cacheKey, frozen);
  }
  return frozen;
}

/** Extract a plain key -> scalar number map from PARAMS_V3 (or custom overrides). */
export function paramValues(registry = PARAMS_V3) {
  const out = {};
  for (const [k, spec] of Object.entries(registry)) out[k] = spec.value;
  return out;
}
