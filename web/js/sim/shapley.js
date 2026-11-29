// Exact 4-pillar Shapley policy attribution over the 10 USACiv policy controls.
// Pure DOM-free ES module; imports strictly within web/js/sim/.
//
// Partition P = { taxes, spending, civics, trade } (2^4 = 16 coalitions):
//   - taxes:    { labor_tax, corp_tax, consumption_tax }
//   - spending: { transfers, public_invest }
//   - civics:   { ownership, prices, money, labour }
//   - trade:    { tariff_rate }
//
// Exact telescoping identity at every turn t and metric m in { gdpVsSq, todayMedVsSq, todayQ1VsSq, tomorrowVsSq }:
//   sum_{p in P} phi_p(m) === v_t(P, m)   to < 1e-12.

import { SHAPLEY_PILLARS } from "./types.js";
import { PARAMS_V2, PRESETS } from "./params.js";
import {
  DEFAULT_HORIZON,
  MAX_HORIZON,
  clonePolicy,
  makeSchedule,
  policiesEqual,
} from "./presets.js";
import { createContext, runSinglePath } from "./engine.js";

export const SHAPLEY_METRICS = Object.freeze([
  "gdpVsSq",
  "todayMedVsSq",
  "todayQ1VsSq",
  "tomorrowVsSq",
]);

export const PILLAR_CONTROLS = Object.freeze({
  taxes: Object.freeze(["labor_tax", "corp_tax", "consumption_tax"]),
  spending: Object.freeze(["transfers", "public_invest"]),
  civics: Object.freeze(["ownership", "prices", "money", "labour"]),
  trade: Object.freeze(["tariff_rate"]),
});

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

function detectActivePillarMask(activeSchedule, sqPolicy) {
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
 * Short-circuits immediately (zero engine runs) when `schedule` matches Status Quo at every turn.
 *
 * @param {object} baseline - BaselineData or `{ nation, macro }`
 * @param {string|object|Array} schedule - PresetId, PolicyPackage, or PolicySchedule
 * @param {object} [opts]
 * @param {number} [opts.horizon=10]
 * @param {object} [opts.params=PARAMS_V2]
 * @param {import("./types.js").Trajectory|null} [opts.trajectory] - optional precomputed active+SQ trajectory (must match params)
 */
export function computeShapleyAttribution(baseline, schedule, opts = {}) {
  const rawH = opts.horizon ?? opts.trajectory?.horizon ?? DEFAULT_HORIZON;
  const horizon = Math.max(1, Math.min(MAX_HORIZON, Math.round(rawH)));
  const params = opts.params ?? PARAMS_V2;
  const normalizedSchedule = makeSchedule(schedule);
  const sqPolicy = PRESETS.status_quo.policy;

  const isStatusQuo = normalizedSchedule.every((e) => policiesEqual(e.policy, sqPolicy));
  const year0 = baseline?.year0 ?? baseline?.nation?.year ?? 2025;

  // Fast short-circuit for pure Status Quo runs (0 coalition evaluations).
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
      pillarsOrder: SHAPLEY_PILLARS,
      metrics: SHAPLEY_METRICS,
      maxResidual: 0,
      turns,
      atTurn: (t) => turns[Math.max(0, Math.min(horizon, Math.trunc(t)))],
    };
  }

  const ctx = createContext(baseline, params);
  const activeMask = detectActivePillarMask(normalizedSchedule, sqPolicy);
  const sqSchedule = [{ turn: 0, policy: clonePolicy(sqPolicy) }];

  const canReuseTraj = Boolean(
    opts.trajectory
    && Array.isArray(opts.trajectory.turns)
    && Array.isArray(opts.trajectory.sqTurns)
    && opts.trajectory.turns.length > horizon
    && opts.trajectory.sqTurns.length > horizon,
  );

  // Deduplicate coalitions that collapse to the same active-pillar subset (e.g. 1-pillar tariff_wall).
  const coalByReducedMask = new Map();
  const sqTurns = canReuseTraj ? opts.trajectory.sqTurns : runSinglePath(ctx, sqSchedule, horizon);
  coalByReducedMask.set(0, sqTurns);

  const fullTurns = canReuseTraj ? opts.trajectory.turns : runSinglePath(ctx, normalizedSchedule, horizon);
  coalByReducedMask.set(activeMask, fullTurns);

  const coalitionTurns = new Array(16);
  for (let mask = 0; mask < 16; mask++) {
    const reduced = mask & activeMask;
    let path = coalByReducedMask.get(reduced);
    if (!path) {
      const coalSched = buildCoalitionSchedule(normalizedSchedule, reduced, sqPolicy);
      path = runSinglePath(ctx, coalSched, horizon);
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
    pillarsOrder: SHAPLEY_PILLARS,
    metrics: SHAPLEY_METRICS,
    maxResidual: globalMaxResidual,
    turns,
    atTurn: (t) => turns[Math.max(0, Math.min(horizon, Math.trunc(t)))],
  };
}
