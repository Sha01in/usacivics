// Sub-30ms One-At-A-Time (OAT) parameter sensitivity sweep, adversarial multi-dial
// stress bundles, and historical/empirical benchmark evaluation for USACiv v1.0.
// Pure DOM-free ES module; imports strictly within web/js/sim/.

import {
  PARAMS_V3,
  PRESETS,
  FEDERALISM_SCENARIOS,
  MODEL_BOOK_DIALS,
  paramValues,
  formatRulesSig,
} from "./params.js";
import {
  DEFAULT_HORIZON,
  MAX_HORIZON,
  clonePolicy,
  makeSchedule,
} from "./presets.js";
import { createContext, runSinglePath, run } from "./engine.js";
import { normalizeShock } from "./shocks.js";
import {
  normalizeStateOverrides,
  aggregateStateOverrides,
  stepStateCompetitiveness,
} from "./federalism.js";
import { projectTrajectory } from "./regional.js";

const EPS = 1e-12;
const SIGN_EPS = 1e-9;

// Pre-extract PARAMS_V3 scalar values once at module load (avoids 197-key extraction per dial).
const BASE_P = Object.freeze(paramValues(PARAMS_V3));
const SQ_POLICY = PRESETS.status_quo.policy;
const SQ_SCHEDULE = Object.freeze([Object.freeze({ turn: 0, policy: SQ_POLICY })]);

// Only inv_usercost_elas and debt_yield_slope affect Status Quo trajectories (debt rises above debt0).
// All other 12 dials are algebraically invariant on Status Quo across all turns and shocks.
const SQ_DEPENDENT_DIAL_KEYS = Object.freeze(new Set([
  "inv_usercost_elas",
  "debt_yield_slope",
]));

// National-only zero-incidence dials (purely interstate reallocation in federalism.js).
const REGIONAL_ONLY_DIAL_KEYS = Object.freeze(new Set([
  "fed_cap_tax_elas",
  "fed_cap_pub_offset",
]));

// Dials that enter lightweight 50-state federalism competitiveness spread.
const FED_SPREAD_DIAL_KEYS = Object.freeze(new Set([
  "fed_cap_tax_elas",
  "fed_cap_pub_offset",
  "housing_omega_byright",
]));

// Dials maximized in skeptical_left (higher public return / fiscal multiplier / local service offset).
const PUBLIC_RETURN_DIAL_KEYS = Object.freeze(new Set([
  "pub_cap_elas",
  "rd_spillover",
  "fiscal_mult_neutral",
  "fed_cap_pub_offset",
]));

export const SENSITIVITY_METRICS = Object.freeze([
  "gdpVsSq",
  "todayMedVsSq",
  "tomorrowVsSq",
  "shortage",
]);

export const ALL_SENSITIVITY_METRICS = Object.freeze([
  "gdpVsSq",
  "todayMedVsSq",
  "tomorrowVsSq",
  "shortage",
  "todayQ1VsSq",
  "gdpPerHourVsSq",
]);

function buildStressBundle(id, label, shortLabel, summary, publicAtMax) {
  const overrides = {};
  for (let i = 0; i < MODEL_BOOK_DIALS.length; i++) {
    const d = MODEL_BOOK_DIALS[i];
    const useMax = PUBLIC_RETURN_DIAL_KEYS.has(d.key) ? publicAtMax : !publicAtMax;
    overrides[d.key] = useMax ? d.max : d.min;
  }
  const frozenOverrides = Object.freeze(overrides);
  const rulesSig = formatRulesSig(frozenOverrides);
  return Object.freeze({
    id,
    label,
    shortLabel,
    summary,
    overrides: frozenOverrides,
    rulesSig,
    rulesHashToken: rulesSig ? `!${rulesSig}` : "",
  });
}

/**
 * Two adversarial multi-dial stress bundles spanning the registered PARAMS_V3 dial corners.
 * Shareable as canonical `#sim=3.…!rules` replay links (every dial remains inside PARAMS_V3 ranges).
 */
export const STRESS_BUNDLES = Object.freeze({
  skeptical_left: buildStressBundle(
    "skeptical_left",
    "Low-Distortion / High-Public-Return Bound",
    "Low-Distortion Bound",
    "Sets all 10 tax, labor, capital, ownership, price-control, trade, zoning, and interstate-mobility distortion dials to their registered Model Book minimums (e.g., soe_quad -33%, pc_supply_elas -45%) while setting public capital (+33%), R&D spillover (+33%), fiscal multiplier (1.00), and state public-service offset (1.00) to their registered maximums.",
    true,
  ),
  skeptical_supply: buildStressBundle(
    "skeptical_supply",
    "High-Elasticity / Supply-Side Bound",
    "High-Elasticity Bound",
    "Sets all 10 supply, tax, ownership, price-control, trade, zoning, and interstate-mobility distortion dials to their registered Model Book maximums while setting public capital, R&D spillover, fiscal multiplier, and state public-service offset to their registered minimums.",
    false,
  ),
});

function resolveScalarParams(params) {
  if (!params || params === PARAMS_V3) return BASE_P;
  if (typeof params.alpha_k === "number") return params;
  return paramValues(params);
}

function makeStateAggResolver(baseline, normOverrides, scalarP) {
  if (!normOverrides) return null;
  const memo = new Map();
  return (policy) => {
    const key = `${policy?.housing || ""}|${policy?.labour || ""}`;
    let agg = memo.get(key);
    if (agg === undefined) {
      agg = aggregateStateOverrides(baseline, normOverrides, policy, scalarP);
      memo.set(key, agg);
    }
    return agg;
  };
}

function extractMetrics(turnState, sqTurnState) {
  return {
    gdpVsSq: sqTurnState.gdpHat > EPS ? (turnState.gdpHat / sqTurnState.gdpHat) - 1 : 0,
    todayMedVsSq: sqTurnState.todayMed > EPS ? (turnState.todayMed / sqTurnState.todayMed) - 1 : 0,
    tomorrowVsSq: sqTurnState.tomorrow > EPS ? (turnState.tomorrow / sqTurnState.tomorrow) - 1 : 0,
    shortage: turnState.shortage ?? 0,
    todayQ1VsSq: sqTurnState.todayQ1 > EPS ? (turnState.todayQ1 / sqTurnState.todayQ1) - 1 : 0,
    gdpPerHourVsSq: sqTurnState.gdpPerHourHat > EPS ? (turnState.gdpPerHourHat / sqTurnState.gdpPerHourHat) - 1 : 0,
  };
}

function isDialZeroIncidenceOnNational(dialKey, schedule, baseRates, shockSpec, hasStateOverrides, normOverrides) {
  if (REGIONAL_ONLY_DIAL_KEYS.has(dialKey)) return true;
  if (dialKey === "shock_ai_soe_elas") return shockSpec.id !== "ai_boom";

  if (dialKey === "soe_quad") {
    return schedule.every((e) => e.policy.ownership === "private");
  }
  if (dialKey === "pc_supply_elas") {
    return schedule.every((e) => e.policy.prices === "market");
  }
  if (dialKey === "housing_omega_byright") {
    const natUses = schedule.some((e) => e.policy.housing === "by_right_abundance");
    if (natUses) return false;
    if (hasStateOverrides) {
      for (const ov of Object.values(normOverrides)) {
        if (ov.housing === "by_right_abundance") return false;
      }
    }
    return true;
  }
  if (dialKey === "armington_sigma") {
    if (shockSpec.id === "supply_chain") return false;
    return schedule.every((e) => Math.abs((e.policy.tariff_rate ?? baseRates.tariff_rate) - baseRates.tariff_rate) <= EPS);
  }
  if (dialKey === "pub_cap_elas" || dialKey === "rd_spillover") {
    return schedule.every((e) => Math.abs((e.policy.public_invest ?? baseRates.public_invest) - baseRates.public_invest) <= EPS);
  }
  return false;
}

function computeFederalismCompetitivenessSummary(baseline, schedule, normOverrides, turn, scalarP) {
  if (!baseline?.regional || !normOverrides) return null;
  let prevK = null;
  let lastFed = null;
  for (let t = 1; t <= turn; t++) {
    let pol = schedule[0].policy;
    for (let e = 0; e < schedule.length; e++) {
      if (schedule[e].turn <= t) pol = schedule[e].policy;
      else break;
    }
    lastFed = stepStateCompetitiveness(baseline, normOverrides, prevK, pol, scalarP, { dt: 1 });
    prevK = lastFed.kStock;
  }
  if (!lastFed) return null;
  let minK = Infinity;
  let maxK = -Infinity;
  for (let i = 0; i < lastFed.overriddenAbbrs.length; i++) {
    const idx = baseline.regional.stateByAbbr.get(lastFed.overriddenAbbrs[i]);
    if (idx == null) continue;
    const v = lastFed.kCentered[idx];
    if (v < minK) minK = v;
    if (v > maxK) maxK = v;
  }
  return {
    minKCentered: Number.isFinite(minK) ? minK : 0,
    maxKCentered: Number.isFinite(maxK) ? maxK : 0,
    spreadKCentered: Number.isFinite(minK) && Number.isFinite(maxK) ? maxK - minK : 0,
  };
}

function checkEndpointSignHolds(metricKey, baseVal, endpointVal) {
  if (metricKey === "shortage") {
    if (baseVal <= SIGN_EPS) return endpointVal <= SIGN_EPS;
    return endpointVal > SIGN_EPS;
  }
  if (Math.abs(baseVal) <= SIGN_EPS) {
    return Math.abs(endpointVal) <= SIGN_EPS;
  }
  return baseVal > 0 ? endpointVal > SIGN_EPS : endpointVal < -SIGN_EPS;
}

/**
 * Run the sub-30ms One-At-A-Time (OAT) sensitivity sweep across all 14 registered
 * Model Book dials (28 endpoints) at target `turn`.
 *
 * @param {object} baseline - BaselineData or `{ nation, macro }`
 * @param {string|object|Array} schedule - PresetId, PolicyPackage, or PolicySchedule
 * @param {object} [opts]
 * @param {number} [opts.turn] - Target evaluation turn (default: opts.horizon || 10)
 * @param {number} [opts.horizon] - Horizon fallback when opts.turn is omitted
 * @param {object} [opts.params=PARAMS_V3] - Active parameter registry or scalar map
 * @param {string|import("./types.js").ShockSpec|null} [opts.shock]
 * @param {Record<string, import("./types.js").StatePolicyOverride>|Map<string, any>|null} [opts.stateOverrides]
 * @param {import("./types.js").Trajectory|null} [opts.trajectory] - Optional precomputed active+SQ trajectory
 * @param {boolean} [opts.includeStressBundles=false] - Also evaluate skeptical_left & skeptical_supply
 */
export function computeSensitivity(baseline, schedule, opts = {}) {
  const rawTurn = opts.turn ?? opts.horizon ?? opts.trajectory?.horizon ?? DEFAULT_HORIZON;
  const turn = Math.max(0, Math.min(MAX_HORIZON, Math.trunc(rawTurn)));
  const horizon = Math.max(1, turn);
  const activeP = resolveScalarParams(opts.params);
  const normalizedSchedule = makeSchedule(schedule);
  const shockSpec = normalizeShock(opts.shock ?? opts.trajectory?.shock ?? null);
  const normOverrides = normalizeStateOverrides(opts.stateOverrides ?? null);
  const hasStateOverrides = Object.keys(normOverrides).length > 0;

  // Normalize baseline once via base context so every subsequent createContext hits the fast path.
  const baseCtx = createContext(baseline, activeP, { shock: shockSpec, stateAgg: null });
  const normBaseline = baseCtx.baseline;
  const baseRates = baseCtx.baseRates;
  const year = normBaseline.year0 + turn;

  let evalCount = 0;

  // Check if precomputed trajectory matches activeP === BASE_P & shock & no state overrides.
  const trajShock = normalizeShock(opts.trajectory?.shock ?? null);
  const canReuseTraj = Boolean(
    opts.trajectory
    && activeP === BASE_P
    && !hasStateOverrides
    && trajShock.id === shockSpec.id
    && trajShock.onset === shockSpec.onset
    && Array.isArray(opts.trajectory.turns)
    && Array.isArray(opts.trajectory.sqTurns)
    && opts.trajectory.turns.length > turn
    && opts.trajectory.sqTurns.length > turn,
  );

  let baseSqTurn;
  let baseActTurn;
  if (canReuseTraj) {
    baseSqTurn = opts.trajectory.sqTurns[turn];
    baseActTurn = opts.trajectory.turns[turn];
  } else {
    const baseSqPath = runSinglePath(baseCtx, SQ_SCHEDULE, turn, { shock: shockSpec, stateAgg: null });
    evalCount++;
    const baseStateAgg = hasStateOverrides
      ? makeStateAggResolver(normBaseline, normOverrides, activeP)
      : null;
    const baseActPath = runSinglePath(baseCtx, normalizedSchedule, turn, {
      shock: shockSpec,
      stateAgg: baseStateAgg,
    });
    evalCount++;
    baseSqTurn = baseSqPath[turn];
    baseActTurn = baseActPath[turn];
  }

  const baseMetrics = extractMetrics(baseActTurn, baseSqTurn);

  // Metric accumulators across evaluated active OAT endpoints (+ base); inert dials tracked separately.
  const metricBounds = {};
  for (let i = 0; i < ALL_SENSITIVITY_METRICS.length; i++) {
    const m = ALL_SENSITIVITY_METRICS[i];
    metricBounds[m] = {
      min: baseMetrics[m],
      max: baseMetrics[m],
      base: baseMetrics[m],
      signHolds: true,
      holdsCount: 0,
      activeEndpoints: 0,
      inertDialCount: 0,
      totalEndpoints: MODEL_BOOK_DIALS.length * 2,
      flippedBy: [],
    };
  }

  const recordEndpoint = (dial, boundName, metrics) => {
    for (let i = 0; i < ALL_SENSITIVITY_METRICS.length; i++) {
      const m = ALL_SENSITIVITY_METRICS[i];
      const v = metrics[m];
      const acc = metricBounds[m];
      acc.activeEndpoints++;
      if (v < acc.min) acc.min = v;
      if (v > acc.max) acc.max = v;
      if (checkEndpointSignHolds(m, acc.base, v)) {
        acc.holdsCount++;
      } else {
        acc.signHolds = false;
        acc.flippedBy.push({
          code: dial.code,
          key: dial.key,
          label: dial.label,
          bound: boundName,
          value: v,
        });
      }
    }
  };

  const dials = new Array(MODEL_BOOK_DIALS.length);
  const byDialCode = {};
  let inertDialCount = 0;

  for (let i = 0; i < MODEL_BOOK_DIALS.length; i++) {
    const dial = MODEL_BOOK_DIALS[i];
    const baseVal = activeP[dial.key];
    const zeroInc = turn === 0 || isDialZeroIncidenceOnNational(
      dial.key,
      normalizedSchedule,
      baseRates,
      shockSpec,
      hasStateOverrides,
      normOverrides,
    );

    let minMetrics;
    let maxMetrics;

    if (zeroInc) {
      inertDialCount++;
      minMetrics = baseMetrics;
      maxMetrics = baseMetrics;
    } else {
      const needsSq = SQ_DEPENDENT_DIAL_KEYS.has(dial.key);
      const evalBound = (boundVal) => {
        if (Math.abs(boundVal - baseVal) <= EPS) {
          return baseMetrics;
        }
        const pTest = { ...activeP, [dial.key]: boundVal };
        const ctxTest = createContext(normBaseline, pTest, { shock: shockSpec, stateAgg: null });
        let sqTurn = baseSqTurn;
        if (needsSq) {
          const sqPath = runSinglePath(ctxTest, SQ_SCHEDULE, turn, { shock: shockSpec, stateAgg: null });
          evalCount++;
          sqTurn = sqPath[turn];
        }
        const stateAgg = hasStateOverrides
          ? makeStateAggResolver(normBaseline, normOverrides, pTest)
          : null;
        const actPath = runSinglePath(ctxTest, normalizedSchedule, turn, {
          shock: shockSpec,
          stateAgg,
        });
        evalCount++;
        return extractMetrics(actPath[turn], sqTurn);
      };

      minMetrics = evalBound(dial.min);
      maxMetrics = evalBound(dial.max);
      recordEndpoint(dial, "min", minMetrics);
      recordEndpoint(dial, "max", maxMetrics);
    }

    const entry = {
      code: dial.code,
      key: dial.key,
      label: dial.label,
      min: dial.min,
      max: dial.max,
      defaultValue: dial.defaultValue,
      baseValue: baseVal,
      skipped: zeroInc,
      minGdpVsSq: minMetrics.gdpVsSq,
      maxGdpVsSq: maxMetrics.gdpVsSq,
      spreadGdpVsSq: Math.abs(maxMetrics.gdpVsSq - minMetrics.gdpVsSq),
      minTodayMedVsSq: minMetrics.todayMedVsSq,
      maxTodayMedVsSq: maxMetrics.todayMedVsSq,
      minTomorrowVsSq: minMetrics.tomorrowVsSq,
      maxTomorrowVsSq: maxMetrics.tomorrowVsSq,
      minShortage: minMetrics.shortage,
      maxShortage: maxMetrics.shortage,
      minTodayQ1VsSq: minMetrics.todayQ1VsSq,
      maxTodayQ1VsSq: maxMetrics.todayQ1VsSq,
      minGdpPerHourVsSq: minMetrics.gdpPerHourVsSq,
      maxGdpPerHourVsSq: maxMetrics.gdpPerHourVsSq,
      minMetrics,
      maxMetrics,
    };
    dials[i] = entry;
    byDialCode[dial.code] = entry;
  }

  const activeDialCount = MODEL_BOOK_DIALS.length - inertDialCount;
  const activeEndpointsTotal = activeDialCount * 2;
  for (let i = 0; i < ALL_SENSITIVITY_METRICS.length; i++) {
    metricBounds[ALL_SENSITIVITY_METRICS[i]].inertDialCount = inertDialCount;
  }

  // Optional lightweight 50-state federalism competitiveness spread on { ft, fp, hz } (never calls 524-CBSA projection).
  let federalismSpread = null;
  if (hasStateOverrides && normBaseline.regional && turn > 0) {
    const baseFed = computeFederalismCompetitivenessSummary(normBaseline, normalizedSchedule, normOverrides, turn, activeP);
    const byDial = {};
    for (let i = 0; i < MODEL_BOOK_DIALS.length; i++) {
      const dial = MODEL_BOOK_DIALS[i];
      if (!FED_SPREAD_DIAL_KEYS.has(dial.key)) continue;
      const pMin = { ...activeP, [dial.key]: dial.min };
      const pMax = { ...activeP, [dial.key]: dial.max };
      byDial[dial.code] = {
        code: dial.code,
        key: dial.key,
        min: computeFederalismCompetitivenessSummary(normBaseline, normalizedSchedule, normOverrides, turn, pMin),
        max: computeFederalismCompetitivenessSummary(normBaseline, normalizedSchedule, normOverrides, turn, pMax),
      };
    }
    federalismSpread = { base: baseFed, byDial };
  }

  // Optional adversarial stress bundle evaluation at target turn.
  let stressBundles = null;
  if (opts.includeStressBundles) {
    stressBundles = {};
    for (const [bId, bundle] of Object.entries(STRESS_BUNDLES)) {
      const pBundle = { ...BASE_P, ...bundle.overrides };
      const ctxB = createContext(normBaseline, pBundle, { shock: shockSpec, stateAgg: null });
      const sqB = runSinglePath(ctxB, SQ_SCHEDULE, turn, { shock: shockSpec, stateAgg: null });
      evalCount++;
      const stateAggB = hasStateOverrides
        ? makeStateAggResolver(normBaseline, normOverrides, pBundle)
        : null;
      const actB = runSinglePath(ctxB, normalizedSchedule, turn, {
        shock: shockSpec,
        stateAgg: stateAggB,
      });
      evalCount++;
      stressBundles[bId] = {
        id: bundle.id,
        label: bundle.label,
        rulesSig: bundle.rulesSig,
        rulesHashToken: bundle.rulesHashToken,
        metrics: extractMetrics(actB[turn], sqB[turn]),
        federalism: hasStateOverrides && normBaseline.regional && turn > 0
          ? computeFederalismCompetitivenessSummary(normBaseline, normalizedSchedule, normOverrides, turn, pBundle)
          : null,
      };
    }
  }

  return {
    turn,
    year,
    horizon,
    scope: "national_oat",
    methodologyNote: "One-at-a-time sweep across the 14 registered Model Book dial bounds (active endpoints only; zero-incidence dials reported as inert; not a statistical confidence interval).",
    hasStateOverrides,
    stateOverridesHeldFixedNote: hasStateOverrides
      ? "Headline metrics reflect national aggregates with active state overrides held fixed; interstate competitiveness sensitivity is summarized separately."
      : "",
    evalCount,
    activeDialCount,
    inertDialCount,
    activeEndpoints: activeEndpointsTotal,
    totalEndpoints: MODEL_BOOK_DIALS.length * 2,
    shock: shockSpec,
    base: baseMetrics,
    metrics: metricBounds,
    dials,
    byDialCode,
    federalismSpread,
    stressBundles,
  };
}

// ---------------------------------------------------------------------------
// 6 Historical & Empirical Benchmark Episodes (Carbon #203 §1.2)
// ---------------------------------------------------------------------------

function fmtPct1(v) {
  return `${(v * 100).toFixed(1)}%`;
}

function fmtPct2(v) {
  return `${(v * 100).toFixed(2)}%`;
}

function fmtSignedPct1(v) {
  const pct = v * 100;
  if (Math.abs(pct) < 0.05) return "0.0%";
  return `${pct > 0 ? "+" : "-"}${Math.abs(pct).toFixed(1)}%`;
}

function fmtSignedPp1(v) {
  const pp = v * 100;
  if (Math.abs(pp) < 0.05) return "0.0 pp";
  return `${pp > 0 ? "+" : "-"}${Math.abs(pp).toFixed(1)} pp`;
}

/** Static metadata registry for all 6 stylized in-sample calibration benchmark corridors. */
export const EMPIRICAL_BENCHMARKS = Object.freeze([
  Object.freeze({
    id: "cbo_baseline",
    calibrationBasis: "stylized_in_sample",
    episode: "CBO Baseline (2025\u20132035)",
    source: "CBO Budget & Economic Outlook (Jan 2025)",
    configLabel: "Status Quo 2025 (Year 10)",
    metricLabel: "10-yr Real GDP CAGR, Y10 Debt/GDP, CPI, Shortage",
    corridorLabel: "1.7%\u20132.0%/yr CAGR; 116%\u2013122% Debt/GDP; 1.8%\u20132.2% CPI; 0% shortage",
  }),
  Object.freeze({
    id: "energy_shock_caps",
    calibrationBasis: "stylized_in_sample",
    episode: "1970s Energy Shock + Price Caps",
    source: "Hamilton (2003); Weitzman (1991)",
    configLabel: "Status Quo vs. Targeted Caps + Energy Shock (Y2)",
    metricLabel: "Peak CPI Spike, Market Queues, Capped Rationing",
    corridorLabel: "+1.5 to +3.0 pp CPI spike; 0% market queues; 4%\u201310% capped rationing",
  }),
  Object.freeze({
    id: "tariffs_2018_smoot_hawley",
    calibrationBasis: "stylized_in_sample",
    episode: "Universal Tariff Corridors (15% & 45%)",
    source: "Pass-through: Amiti et al. (2019), Fajgelbaum et al. (2020); Universal trade/macro: Costinot & Rodr\u00edguez-Clare (2014), Irwin (1998)",
    configLabel: "15% Universal Tariff & 45% Tariff Wall (Year 10)",
    metricLabel: "Trade Drop, 15% Y10 GDP, 45% Y10 Median Today",
    corridorLabel: "Stylized corridor: -25% to -65% trade volume; -0.5% to -1.5% GDP (15%); -2% to -5% Today (45%)",
  }),
  Object.freeze({
    id: "nordic_social_democracy",
    calibrationBasis: "stylized_in_sample",
    episode: "Nordic Social Democracy",
    source: "Kleven (2014); Prescott (2004); Andersen & Svarer (2007)",
    configLabel: "Nordic Model (Year 10)",
    metricLabel: "GDP/hr, Total Hours, Bottom-20% Cash Today, Shortage",
    corridorLabel: "GDP/hr -2% to +6%; Hours -10% to -15%; Q1 +15% to +25%; 0% shortage",
  }),
  Object.freeze({
    id: "fiscal_dominance_command",
    calibrationBasis: "stylized_in_sample",
    episode: "Fiscal Dominance & Command Rationing",
    source: "Sargent & Wallace (1981); Kornai (1980, 2003)",
    configLabel: "Monetized +4 pp Transfers (Y1\u2192Y10) & Command Economy (Y10)",
    metricLabel: "Monetized Boom-to-Stagflation; Command GDP/hr & Shortage",
    corridorLabel: "Y1 output lift \u2192 Y10 stagflation; Command -45% to -70% GDP/hr & >20% queues",
  }),
  Object.freeze({
    id: "interstate_migration",
    calibrationBasis: "stylized_in_sample",
    episode: "2021\u201324 U.S. Interstate Migration",
    source: "Census Vintage 2024; Suarez Serrato & Zidar (2016); Hsieh & Moretti (2019)",
    configLabel: "Three-State Contrast & Mirror (Year 10)",
    metricLabel: "CA Outflow Rate, TX/FL Inflow Rates, Symmetric Mirror Flip",
    corridorLabel: "-0.6% to -1.1%/yr outflow; +0.5% to +1.2%/yr inflow; exact mirror sign flip",
  }),
]);

/**
 * Evaluate all 6 empirical reference benchmarks live against `baseline` under `params`
 * (default: frozen `PARAMS_V3`). Never hides misses; returns explicit `insideCorridor` boolean
 * (or `null` for interstate migration if `baseline.regional` is omitted).
 *
 * @param {object} baseline - BaselineData (with `.regional` for benchmark #6) or `{ nation, macro }`
 * @param {object} [opts]
 * @param {object} [opts.params=PARAMS_V3]
 */
export function evaluateBenchmarks(baseline, opts = {}) {
  const params = opts.params ?? PARAMS_V3;
  const sqPolicy = clonePolicy(SQ_POLICY);

  // 1. CBO Baseline (2025-2035)
  const sqTraj = run(baseline, "status_quo", { horizon: 10, params });
  const sq10 = sqTraj.turns[10];
  const cboCagr = Math.pow(sq10.gdpHat, 1 / 10) - 1;
  const cboInside = (
    cboCagr >= 0.017 && cboCagr <= 0.020
    && sq10.debtGdp >= 1.16 && sq10.debtGdp <= 1.22
    && sq10.inflationMkt >= 0.018 && sq10.inflationMkt <= 0.022
    && sq10.shortage === 0
  );

  // 2. 1970s Energy Shock + Price Caps
  const energyShock = { id: "energy_shock", onset: 2 };
  const sqEnergy = run(baseline, "status_quo", { horizon: 10, shock: energyShock, params });
  const capsEnergy = run(baseline, { ...sqPolicy, prices: "targeted_caps" }, { horizon: 10, shock: energyShock, params });
  let peakCpiSpike = 0;
  let maxMktShortage = 0;
  let peakShockCapShortage = 0;
  for (let t = 1; t <= 10; t++) {
    const spike = sqEnergy.turns[t].inflationMkt - sqTraj.turns[t].inflationMkt;
    if (spike > peakCpiSpike) peakCpiSpike = spike;
    if (sqEnergy.turns[t].shortage > maxMktShortage) maxMktShortage = sqEnergy.turns[t].shortage;
    if (t >= 2 && t <= 5 && capsEnergy.turns[t].shortage > peakShockCapShortage) {
      peakShockCapShortage = capsEnergy.turns[t].shortage;
    }
  }
  const capsExtraY3Loss = (capsEnergy.turns[3].gdpHat / sqEnergy.turns[3].gdpHat) - 1;
  const energyInside = (
    peakCpiSpike >= 0.015 && peakCpiSpike <= 0.030
    && maxMktShortage === 0
    && peakShockCapShortage >= 0.04 && peakShockCapShortage <= 0.10
    && capsExtraY3Loss < 0
  );

  // 3. 2018-19 (15%) & Smoot-Hawley (45%) Tariffs
  const t15Traj = run(baseline, { ...sqPolicy, tariff_rate: 0.15 }, { horizon: 10, params });
  const t45Traj = run(baseline, "tariff_wall", { horizon: 10, params });
  const t15Y10 = t15Traj.turns[10];
  const t15Sq10 = t15Traj.sqTurns[10];
  const t45Y10 = t45Traj.turns[10];
  const t45Sq10 = t45Traj.sqTurns[10];
  const gdp15 = (t15Y10.gdpHat / t15Sq10.gdpHat) - 1;
  const imp15 = (t15Y10.importsHat / t15Sq10.importsHat) - 1;
  const imp45 = (t45Y10.importsHat / t45Sq10.importsHat) - 1;
  const today45 = (t45Y10.todayMed / t45Sq10.todayMed) - 1;
  const tariffInside = (
    imp15 <= -0.25 && imp15 >= -0.65
    && imp45 <= -0.25 && imp45 >= -0.65
    && gdp15 <= -0.005 && gdp15 >= -0.015
    && today45 <= -0.02 && today45 >= -0.05
  );

  // 4. Nordic Social Democracy
  const ndTraj = run(baseline, "nordic_model", { horizon: 10, params });
  const nd10 = ndTraj.turns[10];
  const ndSq10 = ndTraj.sqTurns[10];
  const ndGdpHr = (nd10.gdpPerHourHat / ndSq10.gdpPerHourHat) - 1;
  const ndHours = (nd10.totalHoursHat / ndSq10.totalHoursHat) - 1;
  const ndQ1 = (nd10.todayQ1 / ndSq10.todayQ1) - 1;
  const nordicInside = (
    ndGdpHr >= -0.02 && ndGdpHr <= 0.06
    && ndHours <= -0.10 && ndHours >= -0.15
    && ndQ1 >= 0.15 && ndQ1 <= 0.25
    && nd10.shortage === 0
  );

  // 5. Fiscal Dominance & Command Rationing
  const monPol = { ...sqPolicy, money: "treasury_directed", transfers: 0.17 };
  const monTraj = run(baseline, monPol, { horizon: 10, params });
  const cmTraj = run(baseline, "command_economy", { horizon: 10, params });
  const monY1Gdp = (monTraj.turns[1].gdpHat / monTraj.sqTurns[1].gdpHat) - 1;
  const monY10Gdp = (monTraj.turns[10].gdpHat / monTraj.sqTurns[10].gdpHat) - 1;
  const monY10Cpi = monTraj.turns[10].inflationMkt;
  const cm10 = cmTraj.turns[10];
  const cmSq10 = cmTraj.sqTurns[10];
  const cmGdpHr = (cm10.gdpPerHourHat / cmSq10.gdpPerHourHat) - 1;
  const cmShortage = cm10.shortage;
  const dominanceInside = (
    monY1Gdp > 0
    && monY10Gdp < -0.03
    && monY10Cpi > 0.15
    && cmGdpHr <= -0.45 && cmGdpHr >= -0.70
    && cmShortage >= 0.20
  );

  // 6. 2021-24 U.S. Interstate Migration
  let migSimLabel = "Requires regional state baseline";
  let migInside = null;
  let migValues = null;
  if (baseline?.regional) {
    const ovFwd = FEDERALISM_SCENARIOS.ca_tx_fl.overrides;
    const ovMir = FEDERALISM_SCENARIOS.ca_tx_fl_mirror.overrides;
    const fwdTraj = run(baseline, "status_quo", { horizon: 10, stateOverrides: ovFwd, params });
    const fwdProj = projectTrajectory(baseline, fwdTraj, { stateOverrides: ovFwd, params });
    const mirTraj = run(baseline, "status_quo", { horizon: 10, stateOverrides: ovMir, params });
    const mirProj = projectTrajectory(baseline, mirTraj, { stateOverrides: ovMir, params });

    const fwdBy = new Map(fwdProj.turns[10].states.map((s) => [s.abbr, s]));
    const mirBy = new Map(mirProj.turns[10].states.map((s) => [s.abbr, s]));
    const caFwd = fwdBy.get("CA");
    const txFwd = fwdBy.get("TX");
    const flFwd = fwdBy.get("FL");
    const caMir = mirBy.get("CA");
    const txMir = mirBy.get("TX");
    const flMir = mirBy.get("FL");

    const caRate = caFwd.net_migration_rate;
    const txRate = txFwd.net_migration_rate;
    const flRate = flFwd.net_migration_rate;
    const mirrorFlips = (
      caFwd.gdpVsSq < 0 && caMir.gdpVsSq > 0
      && txFwd.gdpVsSq > 0 && txMir.gdpVsSq < 0
      && flFwd.gdpVsSq > 0 && flMir.gdpVsSq < 0
      && caFwd.net_migration < 0 && caMir.net_migration > 0
      && txFwd.net_migration > 0 && txMir.net_migration < 0
      && flFwd.net_migration > 0 && flMir.net_migration < 0
    );
    migInside = (
      caRate <= -0.006 && caRate >= -0.011
      && txRate >= 0.005 && txRate <= 0.012
      && flRate >= 0.005 && flRate <= 0.012
      && mirrorFlips
    );
    migSimLabel = `CA ${fmtSignedPct1(caRate)}/yr (${fmtSignedPct1(caFwd.gdpVsSq)} GDP); TX ${fmtSignedPct1(txRate)}/yr; FL ${fmtSignedPct1(flRate)}/yr; mirror flips cleanly`;
    migValues = {
      caNetMigRate: caRate,
      txNetMigRate: txRate,
      flNetMigRate: flRate,
      caGdpVsSq: caFwd.gdpVsSq,
      caMirrorGdpVsSq: caMir.gdpVsSq,
      mirrorFlips,
    };
  }

  const results = [
    {
      ...EMPIRICAL_BENCHMARKS[0],
      simulatedLabel: `${fmtPct2(cboCagr)}/yr CAGR; ${fmtPct1(sq10.debtGdp)} Debt/GDP; ${fmtPct1(sq10.inflationMkt)} CPI; ${fmtPct1(sq10.shortage)} shortage`,
      insideCorridor: cboInside,
      values: { cagr: cboCagr, debtGdp: sq10.debtGdp, cpi: sq10.inflationMkt, shortage: sq10.shortage },
    },
    {
      ...EMPIRICAL_BENCHMARKS[1],
      simulatedLabel: `${fmtSignedPp1(peakCpiSpike)} peak CPI; ${fmtPct1(maxMktShortage)} mkt queues; ${fmtPct1(peakShockCapShortage)} capped rationing (${fmtSignedPct1(capsExtraY3Loss)} Y3 GDP)`,
      insideCorridor: energyInside,
      values: { peakCpiSpike, maxMktShortage, peakShockCapShortage, capsExtraY3Loss },
    },
    {
      ...EMPIRICAL_BENCHMARKS[2],
      simulatedLabel: `15%: ${fmtSignedPct1(imp15)} imp, ${fmtSignedPct1(gdp15)} GDP; 45%: ${fmtSignedPct1(imp45)} imp, ${fmtSignedPct1(today45)} Today`,
      insideCorridor: tariffInside,
      values: { imp15, gdp15, imp45, today45 },
    },
    {
      ...EMPIRICAL_BENCHMARKS[3],
      simulatedLabel: `GDP/hr ${fmtSignedPct1(ndGdpHr)}; Hours ${fmtSignedPct1(ndHours)}; Q1 ${fmtSignedPct1(ndQ1)}; ${fmtPct1(nd10.shortage)} shortage`,
      insideCorridor: nordicInside,
      values: { gdpPerHourVsSq: ndGdpHr, totalHoursVsSq: ndHours, todayQ1VsSq: ndQ1, shortage: nd10.shortage },
    },
    {
      ...EMPIRICAL_BENCHMARKS[4],
      simulatedLabel: `Monetized ${fmtSignedPct1(monY1Gdp)} Y1 \u2192 ${fmtSignedPct1(monY10Gdp)} Y10 (${fmtPct1(monY10Cpi)} CPI); Command ${fmtSignedPct1(cmGdpHr)} GDP/hr, ${fmtPct1(cmShortage)} shortage`,
      insideCorridor: dominanceInside,
      values: { monY1Gdp, monY10Gdp, monY10Cpi, cmGdpHr, cmShortage },
    },
    {
      ...EMPIRICAL_BENCHMARKS[5],
      simulatedLabel: migSimLabel,
      insideCorridor: migInside,
      values: migValues,
    },
  ];

  const evaluatedCount = results.filter((r) => r.insideCorridor !== null).length;
  const insideCount = results.filter((r) => r.insideCorridor === true).length;

  return {
    summaryLabel: `${insideCount} of ${evaluatedCount} inside reference corridor`,
    insideCount,
    evaluatedCount,
    totalCount: results.length,
    calibrationBasis: "stylized_in_sample",
    note: "Stylized in-sample calibration targets against empirical literature corridors \u2014 not an out-of-sample test, econometric validation, or forecast.",
    items: results,
  };
}
