// Immutable per-turn simulation view adapter published on app.state.simView.
// Pure DOM-free ES module: never mutates, clones, or re-sorts app.data.cities or app.data.states.

import { projectCells } from "../../sim/regional.js";

const METRIC_ALIASES = Object.freeze({
  prosperity: "prosperity",
  "sim-prosperity": "prosperity",
  shortage: "shortage",
  "sim-shortage": "shortage",
  trade_exposure: "trade_exposure",
  "sim-trade-exposure": "trade_exposure",
  "sim-trade_exposure": "trade_exposure",
});

function normalizeMetric(metric) {
  return Object.hasOwn(METRIC_ALIASES, metric) ? METRIC_ALIASES[metric] : metric;
}

function freezeYields(y) {
  if (!y || typeof y !== "object") {
    return Object.freeze({ food: null, production: null, gold: null, science: null, culture: null });
  }
  return Object.freeze({
    food: y.food ?? null,
    production: y.production ?? null,
    gold: y.gold ?? null,
    science: y.science ?? null,
    culture: y.culture ?? null,
  });
}

/**
 * Create an immutable SimView snapshot for the active simulation turn.
 *
 * @param {object} opts
 * @param {number} [opts.rev=0]
 * @param {number} [opts.turn]
 * @param {number} [opts.year]
 * @param {string} [opts.presetId="status_quo"]
 * @param {string} [opts.presetLabel]
 * @param {import("../../sim/types.js").PolicyPackage|null} [opts.policy]
 * @param {import("../../sim/types.js").NationalTurnState|null} [opts.national]
 * @param {import("../../sim/types.js").NationalTurnState|null} [opts.nation]
 * @param {import("../../sim/types.js").NationalTurnState|null} [opts.sqNational]
 * @param {import("../../sim/types.js").NationalTurnState|null} [opts.sqNation]
 * @param {ReturnType<typeof import("../../sim/regional.js").projectTurn>|null} [opts.regional]
 * @param {import("../../sim/types.js").BaselineData|null} [opts.baseline]
 * @returns {import("../../sim/types.js").SimView}
 */
export function createSimView({
  rev = 0,
  turn,
  year,
  presetId = "status_quo",
  presetLabel,
  policy,
  national,
  nation,
  sqNational,
  sqNation,
  regional = null,
  baseline = null,
} = {}) {
  const nat = national ?? nation ?? null;
  const sqNat = sqNational ?? sqNation ?? nat;
  const resolvedTurn = Number.isInteger(turn) ? turn : (nat?.turn ?? regional?.turn ?? 0);
  const resolvedYear = Number.isInteger(year) ? year : (nat?.year ?? regional?.year ?? baseline?.year0 ?? 2025);
  const resolvedPolicy = policy ?? nat?.policy ?? null;
  const resolvedLabel = presetLabel ?? presetId;

  const cityCache = new Map();
  const stateCache = new Map();
  const cellCache = new Map();

  function city(cityOrId) {
    if (!regional || !regional.cityById) return null;
    const id = typeof cityOrId === "string" ? cityOrId : cityOrId?.id;
    if (id == null) return null;
    const key = String(id);
    if (cityCache.has(key)) return cityCache.get(key);
    const p = regional.cityById.get(key);
    if (!p) {
      cityCache.set(key, null);
      return null;
    }
    const projected = Object.freeze({
      id: p.id,
      name: p.name,
      population: p.population,
      growth: p.gdpVsSq,
      yields: freezeYields(p.yields),
      shortage: p.shortage,
      gdp: p.gdp,
      gdpHat: p.gdpHat,
      gdpVsSq: p.gdpVsSq,
      tradeOpen: p.tradeOpen,
    });
    cityCache.set(key, projected);
    return projected;
  }

  function state(stateIdx) {
    if (!regional || !Array.isArray(regional.states)) return null;
    if (!Number.isInteger(stateIdx) || stateIdx < 0 || stateIdx >= regional.states.length) return null;
    if (stateCache.has(stateIdx)) return stateCache.get(stateIdx);
    const s = regional.states[stateIdx];
    if (!s) return null;
    const projected = Object.freeze({
      idx: s.idx,
      fips: s.fips,
      abbr: s.abbr,
      name: s.name,
      population: s.population,
      gdp: s.gdp,
      gdpHat: s.gdpHat,
      gdpVsSq: s.gdpVsSq,
      shortage: s.shortage,
      tradeOpen: s.tradeOpen,
    });
    stateCache.set(stateIdx, projected);
    return projected;
  }

  function cells(metric) {
    const canonical = normalizeMetric(metric);
    if (cellCache.has(canonical)) return cellCache.get(canonical);
    const arr = projectCells(baseline, regional, canonical);
    cellCache.set(canonical, arr);
    return arr;
  }

  return Object.freeze({
    rev,
    turn: resolvedTurn,
    year: resolvedYear,
    presetId,
    presetLabel: resolvedLabel,
    policy: resolvedPolicy,
    national: nat,
    nation: nat,
    sqNational: sqNat,
    sqNation: sqNat,
    regional,
    baseline,
    city,
    state,
    cells,
  });
}
