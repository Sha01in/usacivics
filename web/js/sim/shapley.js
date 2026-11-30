// Exact 4-pillar Shapley policy attribution over the 11 USACiv v0.5 national controls
// plus per-state Federalism overrides under a shared external macro shock world.
// Pure DOM-free ES module; imports strictly within web/js/sim/.
//
// Partition P = { taxes, spending, civics, trade } (2^4 = 16 coalitions):
//   - taxes:    { labor_tax, corp_tax, consumption_tax } + state taxDelta overrides
//   - spending: { transfers, public_invest }
//   - civics:   { ownership, prices, money, labour, housing } + state housing/labour overrides
//   - trade:    { tariff_rate }
//
// Shared-world invariant:
//   - opts.shock applies identically to all 16 coalitions AND the Status Quo baseline.
//   - opts.stateOverrides applies ONLY to coalitions with the relevant pillar bit set
//     (taxes bit -> state taxDelta; civics bit -> state housing & labour); baseline SQ
//     (coalition 0) always has zero state overrides.
//
// Exact telescoping identity at every turn t and metric m in { gdpVsSq, todayMedVsSq, todayQ1VsSq, tomorrowVsSq }:
//   sum_{p in P} phi_p(m) === v_t(P, m)   to < 1e-12.

import { SHAPLEY_PILLARS } from "./types.js";
import { PARAMS_V3, PRESETS } from "./params.js";
import {
  DEFAULT_HORIZON,
  MAX_HORIZON,
  clonePolicy,
  makeSchedule,
  policiesEqual,
} from "./presets.js";
import { createContext, runSinglePath } from "./engine.js";
import { normalizeShock } from "./shocks.js";
import { normalizeStateOverrides, aggregateStateOverrides } from "./federalism.js";

export const SHAPLEY_METRICS = Object.freeze([
  "gdpVsSq",
  "todayMedVsSq",
  "todayQ1VsSq",
  "tomorrowVsSq",
]);

export const PILLAR_CONTROLS = Object.freeze({
  taxes: Object.freeze(["labor_tax", "corp_tax", "consumption_tax"]),
  spending: Object.freeze(["transfers", "public_invest"]),
  civics: Object.freeze(["ownership", "prices", "money", "labour", "housing"]),
  trade: Object.freeze(["tariff_rate"]),
});

const TAXES_BIT = 1 << SHAPLEY_PILLARS.indexOf("taxes");
const CIVICS_BIT = 1 << SHAPLEY_PILLARS.indexOf("civics");

// Shapley weights w(|S|) = |S|! (n - |S| - 1)! / n! for n = 4:
// w(0) = 1/4, w(1) = 1/12, w(2) = 1/12, w(3) = 1/4.
const SHAPLEY_WEIGHTS = Object.freeze([1 / 4, 1 / 12, 1 / 12, 1 / 4]);
const POPCOUNT = Object.freeze([0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4]);
const EPS = 1e-12;

function zeroMetrics() {
  return {
    gdpVsSq: 0,
    todayMedVsSq: 0,
    todayQ1VsSq: 0,
    tomorrowVsSq: 0,
  };
}

function buildCoalitionSchedule(activeSchedule, mask, sqPolicy) {
  const out = new Array(activeSchedule.length);
  for (let e = 0; e < activeSchedule.length; e++) {
    const entry = activeSchedule[e];
    const pol = clonePolicy(sqPolicy);
    for (let pIdx = 0; pIdx < SHAPLEY_PILLARS.length; pIdx++) {
      if ((mask & (1 << pIdx)) === 0) continue;
      const keys = PILLAR_CONTROLS[SHAPLEY_PILLARS[pIdx]];
      for (let k = 0; k < keys.length; k++) {
        pol[keys[k]] = entry.policy[keys[k]];
      }
    }
    out[e] = { turn: entry.turn, policy: pol };
  }
  return out;
}

function buildCoalitionStateOverrides(normalizedOverrides, mask) {
  const includeTaxes = (mask & TAXES_BIT) !== 0;
  const includeCivics = (mask & CIVICS_BIT) !== 0;
  if (!includeTaxes && !includeCivics) return null;

  const out = {};
  let count = 0;
  for (const [abbr, ov] of Object.entries(normalizedOverrides)) {
    const taxDelta = includeTaxes ? (ov.taxDelta || 0) : 0;
    const housing = includeCivics ? (ov.housing ?? null) : null;
    const labour = includeCivics ? (ov.labour ?? null) : null;
    if (Math.abs(taxDelta) > 1e-9 || housing !== null || labour !== null) {
      out[abbr] = { taxDelta, housing, labour };
      count++;
    }
  }
  return count > 0 ? out : null;
}

function makeCoalitionStateAgg(baseline, coalOverrides, params) {
  if (!coalOverrides) return null;
  const memo = new Map();
  return (policy) => {
    const cacheKey = `${policy?.housing || ""}|${policy?.labour || ""}`;
    let agg = memo.get(cacheKey);
    if (agg === undefined) {
      agg = aggregateStateOverrides(baseline, coalOverrides, policy, params);
      memo.set(cacheKey, agg);
    }
    return agg;
  };
}

function detectActivePillarMask(activeSchedule, sqPolicy, normalizedOverrides) {
  let mask = 0;
  for (let pIdx = 0; pIdx < SHAPLEY_PILLARS.length; pIdx++) {
    const keys = PILLAR_CONTROLS[SHAPLEY_PILLARS[pIdx]];
    let differs = false;
    for (let e = 0; e < activeSchedule.length && !differs; e++) {
      const pol = activeSchedule[e].policy;
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        const a = pol[key];
        const b = sqPolicy[key];
        if (typeof a === "number" && typeof b === "number") {
          if (Math.abs(a - b) > 1e-9) { differs = true; break; }
        } else if (a !== b) {
          differs = true;
          break;
        }
      }
    }
    if (differs) mask |= (1 << pIdx);
  }

  for (const ov of Object.values(normalizedOverrides)) {
    if (Math.abs(ov.taxDelta || 0) > 1e-9) mask |= TAXES_BIT;
    if (ov.housing !== null || ov.labour !== null) mask |= CIVICS_BIT;
  }
  return mask;
}

function evalCoalitionMetrics(turnState, sqTurnState) {
  return {
    gdpVsSq: sqTurnState.gdpHat > EPS ? (turnState.gdpHat / sqTurnState.gdpHat) - 1 : 0,
    todayMedVsSq: sqTurnState.todayMed > EPS ? (turnState.todayMed / sqTurnState.todayMed) - 1 : 0,
    todayQ1VsSq: sqTurnState.todayQ1 > EPS ? (turnState.todayQ1 / sqTurnState.todayQ1) - 1 : 0,
    tomorrowVsSq: sqTurnState.tomorrow > EPS ? (turnState.tomorrow / sqTurnState.tomorrow) - 1 : 0,
  };
}

/**
 * Compute exact 4-pillar Shapley attributions across all turns `0..horizon`.
 * Short-circuits immediately (zero engine runs) ONLY when `schedule` matches Status Quo
 * at every turn AND `opts.stateOverrides` has zero active state overrides.
 *
 * @param {object} baseline - BaselineData (required for stateOverrides aggregation) or `{ nation, macro }`
 * @param {string|object|Array} schedule - PresetId, PolicyPackage, or PolicySchedule
 * @param {object} [opts]
 * @param {number} [opts.horizon=10]
 * @param {object} [opts.params=PARAMS_V3]
 * @param {string|import("./types.js").ShockSpec|null} [opts.shock] - shared external macro shock
 * @param {Record<string, import("./types.js").StatePolicyOverride>|Map<string, any>|null} [opts.stateOverrides]
 * @param {import("./types.js").Trajectory|null} [opts.trajectory] - optional precomputed active+SQ trajectory
 */
export function computeShapleyAttribution(baseline, schedule, opts = {}) {
  const rawH = opts.horizon ?? opts.trajectory?.horizon ?? DEFAULT_HORIZON;
  const horizon = Math.max(1, Math.min(MAX_HORIZON, Math.round(rawH)));
  const params = opts.params ?? PARAMS_V3;
  const normalizedSchedule = makeSchedule(schedule);
  const sqPolicy = PRESETS.status_quo.policy;

  const shockSpec = normalizeShock(opts.shock ?? opts.trajectory?.shock ?? null);
  const normalizedOverrides = normalizeStateOverrides(opts.stateOverrides ?? null);
  const hasStateOverrides = Object.keys(normalizedOverrides).length > 0;

  // Critical guard: pure Federalism runs (national SQ + active stateOverrides) MUST NOT short-circuit!
  const isStatusQuo = !hasStateOverrides && normalizedSchedule.every((e) => policiesEqual(e.policy, sqPolicy));
  const year0 = baseline?.year0 ?? baseline?.nation?.year ?? 2025;

  // Fast short-circuit for pure Status Quo runs with zero state overrides (0 coalition evaluations).
  if (isStatusQuo) {
    const turns = new Array(horizon + 1);
    for (let t = 0; t <= horizon; t++) {
      turns[t] = {
        turn: t,
        year: year0 + t,
        isStatusQuo: true,
        totals: zeroMetrics(),
        pillars: {
          taxes: zeroMetrics(),
          spending: zeroMetrics(),
          civics: zeroMetrics(),
          trade: zeroMetrics(),
        },
        maxResidual: 0,
      };
    }
    return {
      horizon,
      isStatusQuo: true,
      shock: shockSpec,
      hasStateOverrides: false,
      pillarsOrder: SHAPLEY_PILLARS,
      metrics: SHAPLEY_METRICS,
      maxResidual: 0,
      turns,
      atTurn: (t) => turns[Math.max(0, Math.min(horizon, Math.trunc(t)))],
    };
  }

  const ctx = createContext(baseline, params, { shock: shockSpec, stateAgg: null });
  const activeMask = detectActivePillarMask(normalizedSchedule, sqPolicy, normalizedOverrides);
  const sqSchedule = [{ turn: 0, policy: clonePolicy(sqPolicy) }];

  const trajShock = normalizeShock(opts.trajectory?.shock ?? null);
  const shockMatchesTraj = trajShock.id === shockSpec.id && trajShock.onset === shockSpec.onset;
  const hasTrajBounds = Boolean(
    opts.trajectory
    && shockMatchesTraj
    && Array.isArray(opts.trajectory.turns)
    && Array.isArray(opts.trajectory.sqTurns)
    && opts.trajectory.turns.length > horizon
    && opts.trajectory.sqTurns.length > horizon,
  );
  const canReuseSq = hasTrajBounds;
  const canReuseFull = hasTrajBounds && !hasStateOverrides;

  // Deduplicate coalitions that collapse to the same active-pillar subset (e.g. 1-pillar tariff_wall
  // or 2-pillar pure Federalism). Baseline SQ (mask 0) always has zero overrides and same shock.
  const coalByReducedMask = new Map();
  const sqTurns = canReuseSq
    ? opts.trajectory.sqTurns
    : runSinglePath(ctx, sqSchedule, horizon, { shock: shockSpec, stateAgg: null });
  coalByReducedMask.set(0, sqTurns);

  const fullStateAgg = hasStateOverrides
    ? makeCoalitionStateAgg(ctx.baseline, normalizedOverrides, params)
    : null;
  const fullTurns = canReuseFull
    ? opts.trajectory.turns
    : runSinglePath(ctx, normalizedSchedule, horizon, { shock: shockSpec, stateAgg: fullStateAgg });
  coalByReducedMask.set(activeMask, fullTurns);

  const coalitionTurns = new Array(16);
  for (let mask = 0; mask < 16; mask++) {
    const reduced = mask & activeMask;
    let path = coalByReducedMask.get(reduced);
    if (!path) {
      const coalSched = buildCoalitionSchedule(normalizedSchedule, reduced, sqPolicy);
      const coalOv = hasStateOverrides ? buildCoalitionStateOverrides(normalizedOverrides, reduced) : null;
      const coalAgg = coalOv ? makeCoalitionStateAgg(ctx.baseline, coalOv, params) : null;
      path = runSinglePath(ctx, coalSched, horizon, { shock: shockSpec, stateAgg: coalAgg });
      coalByReducedMask.set(reduced, path);
    }
    coalitionTurns[mask] = path;
  }

  const turns = new Array(horizon + 1);
  let globalMaxResidual = 0;

  for (let t = 0; t <= horizon; t++) {
    const sqSt = sqTurns[t];
    const vByMask = new Array(16);
    vByMask[0] = zeroMetrics();
    for (let mask = 1; mask < 16; mask++) {
      vByMask[mask] = t === 0 ? zeroMetrics() : evalCoalitionMetrics(coalitionTurns[mask][t], sqSt);
    }

    const pillars = {
      taxes: zeroMetrics(),
      spending: zeroMetrics(),
      civics: zeroMetrics(),
      trade: zeroMetrics(),
    };

    for (let pIdx = 0; pIdx < 4; pIdx++) {
      const bit = 1 << pIdx;
      const pName = SHAPLEY_PILLARS[pIdx];
      const target = pillars[pName];
      for (let mask = 0; mask < 16; mask++) {
        if ((mask & bit) !== 0) continue;
        const w = SHAPLEY_WEIGHTS[POPCOUNT[mask]];
        const vWithout = vByMask[mask];
        const vWith = vByMask[mask | bit];
        target.gdpVsSq += w * (vWith.gdpVsSq - vWithout.gdpVsSq);
        target.todayMedVsSq += w * (vWith.todayMedVsSq - vWithout.todayMedVsSq);
        target.todayQ1VsSq += w * (vWith.todayQ1VsSq - vWithout.todayQ1VsSq);
        target.tomorrowVsSq += w * (vWith.tomorrowVsSq - vWithout.tomorrowVsSq);
      }
    }

    const totals = vByMask[15];
    let turnMaxResidual = 0;
    for (let m = 0; m < SHAPLEY_METRICS.length; m++) {
      const key = SHAPLEY_METRICS[m];
      const sum = pillars.taxes[key] + pillars.spending[key] + pillars.civics[key] + pillars.trade[key];
      const resid = Math.abs(sum - totals[key]);
      if (resid > turnMaxResidual) turnMaxResidual = resid;
    }
    if (turnMaxResidual > globalMaxResidual) globalMaxResidual = turnMaxResidual;

    turns[t] = {
      turn: t,
      year: sqSt.year,
      isStatusQuo: false,
      totals,
      pillars,
      maxResidual: turnMaxResidual,
    };
  }

  return {
    horizon,
    isStatusQuo: false,
    shock: shockSpec,
    hasStateOverrides,
    pillarsOrder: SHAPLEY_PILLARS,
    metrics: SHAPLEY_METRICS,
    maxResidual: globalMaxResidual,
    turns,
    atTurn: (t) => turns[Math.max(0, Math.min(horizon, Math.trunc(t)))],
  };
}
