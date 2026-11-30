// Immutable per-turn simulation view adapter published on app.state.simView.
// Pure DOM-free ES module: never mutates, clones, or re-sorts app.data.cities or app.data.states.

import { MODEL_VERSION, SECTOR_KEYS } from "../../sim/types.js";
import { PARAMS_V3 } from "../../sim/params.js";
import { projectCells } from "../../sim/regional.js";

const N_SECTORS = SECTOR_KEYS.length;

const METRIC_ALIASES = Object.freeze({
  prosperity: "prosperity",
  "sim-prosperity": "prosperity",
  shortage: "shortage",
  "sim-shortage": "shortage",
  trade_exposure: "trade_exposure",
  "sim-trade-exposure": "trade_exposure",
  "sim-trade_exposure": "trade_exposure",
  growth: "growth",
  "sim-growth": "growth",
  migration: "migration",
  "sim-migration": "migration",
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

function freezeSectors(sectors) {
  if (!Array.isArray(sectors)) return Object.freeze([]);
  return Object.freeze(sectors.map((s) => Object.freeze({ ...s })));
}

function freezeShallow(obj) {
  return obj && typeof obj === "object" ? Object.freeze({ ...obj }) : null;
}

function freezeStateOverrides(raw) {
  if (!raw || typeof raw !== "object") return Object.freeze({});
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    out[k] = v && typeof v === "object" ? Object.freeze({ ...v }) : v;
  }
  return Object.freeze(out);
}

function freezeShock(raw) {
  if (!raw || typeof raw !== "object") {
    return Object.freeze({ id: "none", onset: 0, onsetTurn: 0 });
  }
  const id = typeof raw.id === "string" && raw.id ? raw.id : "none";
  const onsetRaw = raw.onset ?? raw.onsetTurn ?? 0;
  const onset = id === "none" ? 0 : (Number.isFinite(onsetRaw) ? Math.trunc(onsetRaw) : 0);
  return Object.freeze({ id, onset, onsetTurn: onset });
}

function freezeEvents(events) {
  if (!Array.isArray(events)) return Object.freeze([]);
  return Object.freeze(events.map((e) => (e && typeof e === "object" ? Object.freeze({ ...e }) : e)));
}

function freezeStringList(list) {
  if (!Array.isArray(list)) return Object.freeze([]);
  return Object.freeze(list.map((x) => String(x)));
}

/**
 * Create an immutable SimView snapshot for the active simulation turn.
 * Keeps `city()` and `state()` byte-identical to v0.1 for banners/pips/share card,
 * and adds lazy rev-memoized `cityMicro()`, `stateMicro()`, `nationMicro()`, plus
 * v0.5 Scenario Lab & Federalism provenance (`rulesSig`, `fedSig`, `shockSig`, `shock`,
 * `stateOverrides`, `events`, `activeEvents`, `akHiSplit`, `isV1Legacy`, `isV2Legacy`, `modelVersion`, `params`).
 *
 * @param {object} opts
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
  rulesSig,
  rulesCount,
  fedSig,
  shockSig,
  shock = null,
  stateOverrides = null,
  stateOverrideCount,
  federalismScenarioId,
  events = null,
  activeEvents = null,
  isV1Legacy = false,
  isV2Legacy = false,
  modelVersion = MODEL_VERSION,
  params = PARAMS_V3,
} = {}) {
  if (rulesSig !== undefined && typeof rulesSig !== "string") {
    throw new TypeError("SimView requires string rulesSig");
  }
  if (fedSig !== undefined && typeof fedSig !== "string") {
    throw new TypeError("SimView requires string fedSig");
  }
  if (shockSig !== undefined && typeof shockSig !== "string") {
    throw new TypeError("SimView requires string shockSig");
  }
  const nat = national ?? nation ?? null;
  const sqNat = sqNational ?? sqNation ?? nat;
  const resolvedTurn = Number.isInteger(turn) ? turn : (nat?.turn ?? regional?.turn ?? 0);
  const resolvedYear = Number.isInteger(year) ? year : (nat?.year ?? regional?.year ?? baseline?.year0 ?? 2025);
  const resolvedPolicy = policy ?? nat?.policy ?? null;
  const resolvedLabel = presetLabel ?? presetId;
  // Never coerce omitted or non-string provenance signatures to "" so shareCard's fail-closed guard stays live.
  const resolvedRulesSig = rulesSig;
  const resolvedRulesCount = Number.isInteger(rulesCount)
    ? rulesCount
    : (typeof resolvedRulesSig === "string" && resolvedRulesSig.length > 0
      ? resolvedRulesSig.split(".").length
      : 0);
  const resolvedFedSig = fedSig;
  const resolvedShockSig = shockSig;
  const resolvedShock = freezeShock(shock);
  const resolvedStateOverrides = freezeStateOverrides(stateOverrides);
  const resolvedStateOverrideCount = Number.isInteger(stateOverrideCount) && stateOverrideCount >= 0
    ? stateOverrideCount
    : Object.keys(resolvedStateOverrides).length;
  const resolvedFederalismScenarioId = typeof federalismScenarioId === "string" && federalismScenarioId
    ? federalismScenarioId
    : (resolvedStateOverrideCount > 0 ? "custom" : "none");
  const resolvedEvents = freezeEvents(events);
  const resolvedActiveEvents = freezeStringList(activeEvents);
  const resolvedAkHiSplit = regional?.akHiSplit ?? null;
  const resolvedStateCumMigRate = regional?.stateCumMigRate ?? null;
  const resolvedCityCumMigRate = regional?.cityCumMigRate ?? null;

  const cityCache = new Map();
  const stateCache = new Map();
  const cellCache = new Map();
  const cityMicroCache = new Map();
  const stateMicroCache = new Map();
  let nationMicroCached = undefined;

  function resolveStateIndex(stateOrIdx) {
    if (!regional || !Array.isArray(regional.states)) return -1;
    if (Number.isInteger(stateOrIdx)) {
      return stateOrIdx >= 0 && stateOrIdx < regional.states.length ? stateOrIdx : -1;
    }
    const reg = baseline?.regional;
    if (typeof stateOrIdx === "string") {
      if (reg?.stateByFips?.has(stateOrIdx)) return reg.stateByFips.get(stateOrIdx);
      if (reg?.stateByAbbr?.has(stateOrIdx)) return reg.stateByAbbr.get(stateOrIdx);
      const found = regional.states.findIndex((s) => s.fips === stateOrIdx || s.abbr === stateOrIdx);
      return found;
    }
    if (stateOrIdx && typeof stateOrIdx === "object") {
      if (stateOrIdx.fips != null) {
        const f = String(stateOrIdx.fips);
        if (reg?.stateByFips?.has(f)) return reg.stateByFips.get(f);
        const byF = regional.states.findIndex((s) => s.fips === f);
        if (byF >= 0) return byF;
      }
      if (stateOrIdx.abbr != null) {
        if (reg?.stateByAbbr?.has(stateOrIdx.abbr)) return reg.stateByAbbr.get(stateOrIdx.abbr);
        const byA = regional.states.findIndex((s) => s.abbr === stateOrIdx.abbr);
        if (byA >= 0) return byA;
      }
      if (Number.isInteger(stateOrIdx.idx) && stateOrIdx.idx >= 0 && stateOrIdx.idx < regional.states.length) {
        return stateOrIdx.idx;
      }
    }
    return -1;
  }

  // v0.1-identical lightweight city projection for map banners, pips, and share card.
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

  // v0.1-identical lightweight state projection.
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

  // Lazy rev-memoized full CityMicroRecord (same field names as cities.json + vsSq + sectors[20]).
  function cityMicro(cityOrId) {
    if (!regional || !regional.cityById) return null;
    const id = typeof cityOrId === "string" ? cityOrId : cityOrId?.id;
    if (id == null) return null;
    const key = String(id);
    if (cityMicroCache.has(key)) return cityMicroCache.get(key);
    const p = regional.cityById.get(key);
    if (!p) {
      cityMicroCache.set(key, null);
      return null;
    }
    const rec = Object.freeze({
      idx: p.idx,
      id: p.id,
      name: p.name,
      states: p.states,
      stateShares: p.stateShares ?? baseline?.regional?.cityStateShares?.[p.idx] ?? Object.freeze([]),
      stateOverrides: resolvedStateOverrides,
      metro: p.metro,
      gdp: p.gdp,
      gdpHat: p.gdpHat,
      gdpVsSq: p.gdpVsSq,
      population: p.population,
      net_migration: p.net_migration ?? 0,
      net_migration_rate: p.net_migration_rate ?? 0,
      cum_migration_rate: p.cum_migration_rate ?? regional?.cityCumMigRate?.[p.idx] ?? 0,
      employed: p.employed ?? null,
      unemployment: p.unemployment,
      median_income: p.median_income,
      median_rent: p.median_rent,
      home_value: p.home_value ?? null,
      rent_burden: p.rent_burden,
      shortage: p.shortage,
      vsSq: freezeShallow(p.vsSq),
      gdp_by_industry: freezeShallow(p.gdp_by_industry),
      jobs: p.jobs ? freezeShallow(p.jobs) : null,
      sectors: freezeSectors(p.sectors),
      yields: freezeYields(p.yields),
    });
    cityMicroCache.set(key, rec);
    return rec;
  }

  // Lazy rev-memoized full StateMicroRecord (accepts idx, fips, abbr, or state object).
  function stateMicro(stateOrIdx) {
    const idx = resolveStateIndex(stateOrIdx);
    if (idx < 0) return null;
    if (stateMicroCache.has(idx)) return stateMicroCache.get(idx);
    const s = regional.states[idx];
    if (!s) {
      stateMicroCache.set(idx, null);
      return null;
    }
    const rec = Object.freeze({
      idx: s.idx,
      fips: s.fips,
      abbr: s.abbr,
      name: s.name,
      gdp: s.gdp,
      gdpHat: s.gdpHat,
      gdpVsSq: s.gdpVsSq,
      population: s.population,
      net_migration: s.net_migration ?? 0,
      net_migration_rate: s.net_migration_rate ?? 0,
      cum_migration_rate: s.cum_migration_rate ?? regional?.stateCumMigRate?.[idx] ?? 0,
      employed: s.employed,
      unemployment: s.unemployment,
      median_income: s.median_income,
      median_rent: s.median_rent,
      home_value: s.home_value,
      rent_burden: s.rent_burden,
      shortage: s.shortage,
      muniSpread: s.muniSpread ?? regional?.stateMuniSpread?.[idx] ?? 0,
      hasOverride: Boolean(s.hasOverride),
      stateOverride: Object.hasOwn(resolvedStateOverrides, s.abbr) ? resolvedStateOverrides[s.abbr] : null,
      vsSq: freezeShallow(s.vsSq),
      gdp_by_industry: freezeShallow(s.gdp_by_industry),
      jobs: s.jobs ? freezeShallow(s.jobs) : null,
      sectors: freezeSectors(s.sectors),
    });
    stateMicroCache.set(idx, rec);
    return rec;
  }

  // Lazy rev-memoized NationMicroRecord so "▲ US" comparisons stay strictly sim-to-sim.
  function nationMicro() {
    if (nationMicroCached !== undefined) return nationMicroCached;
    if (!nat) {
      nationMicroCached = null;
      return null;
    }
    const sum = regional?.nationMicroSummary;
    const medInc = sum?.median_income
      ?? (baseline?.medianIncome0 != null ? baseline.medianIncome0 * (nat.paperMed ?? 1) : 84780 * (nat.paperMed ?? 1));
    const medRent = sum?.median_rent
      ?? (baseline?.medianRent0 != null ? baseline.medianRent0 * (nat.paperMed ?? 1) : 1557 * (nat.paperMed ?? 1));
    const homeVal = sum?.home_value
      ?? (baseline?.homeValue0 != null ? baseline.homeValue0 * (nat.paperMed ?? 1) : 371100 * (nat.paperMed ?? 1));
    const rentBurden = sum?.rent_burden
      ?? (resolvedTurn === 0 && baseline?.rentBurden0 != null ? baseline.rentBurden0 : (medRent * 12) / Math.max(1, medInc));

    const gdpByIndustry = {};
    const jobs = {};
    const sectors = new Array(N_SECTORS);
    const secGdp = nat.sectorGdp;
    const sqSecGdp = sqNat?.sectorGdp;
    const empHats = nat.sectorEmpHats;
    const baseJobs = baseline?.sectorJobs0;

    let rawJobSum = 0;
    const rawJobs = new Float64Array(N_SECTORS);
    for (let i = 0; i < N_SECTORS; i++) {
      const j0 = baseJobs ? baseJobs[i] : (baseline?.sectorJobShares0 ? baseline.sectorJobShares0[i] * (baseline.employed0 ?? nat.employed) : 0);
      const jv = resolvedTurn === 0 ? j0 : j0 * (empHats ? empHats[i] : 1);
      rawJobs[i] = jv;
      rawJobSum += jv;
    }
    const jobScale = resolvedTurn === 0 || rawJobSum <= 1e-12 ? 1 : (nat.employed / rawJobSum);

    for (let i = 0; i < N_SECTORS; i++) {
      const key = SECTOR_KEYS[i];
      const jk = key === "government" ? "public_admin" : key;
      const g = secGdp ? secGdp[i] : 0;
      const gSq = sqSecGdp ? sqSecGdp[i] : g;
      const jv = rawJobs[i] * jobScale;
      gdpByIndustry[key] = g;
      jobs[jk] = jv;
      sectors[i] = Object.freeze({
        key,
        gdp: g,
        gdpVsSq: gSq > 1e-12 ? (g / gSq) - 1 : 0,
        jobs: jv,
        disclosed: true,
      });
    }

    nationMicroCached = Object.freeze({
      year: resolvedYear,
      gdp: nat.gdp,
      gdpHat: nat.gdpHat,
      gdpVsSq: sqNat?.gdpHat > 1e-12 ? (nat.gdpHat / sqNat.gdpHat) - 1 : 0,
      population: nat.population,
      employed: nat.employed,
      unemployment: nat.unemployment,
      median_income: medInc,
      median_rent: medRent,
      home_value: homeVal,
      rent_burden: rentBurden,
      shortage: nat.shortage ?? 0,
      gdp_by_industry: Object.freeze(gdpByIndustry),
      jobs: Object.freeze(jobs),
      sectors: Object.freeze(sectors),
    });
    return nationMicroCached;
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
    rulesSig: resolvedRulesSig,
    rulesCount: resolvedRulesCount,
    fedSig: resolvedFedSig,
    shockSig: resolvedShockSig,
    shock: resolvedShock,
    stateOverrides: resolvedStateOverrides,
    stateOverrideCount: resolvedStateOverrideCount,
    federalismScenarioId: resolvedFederalismScenarioId,
    events: resolvedEvents,
    activeEvents: resolvedActiveEvents,
    akHiSplit: resolvedAkHiSplit,
    akHi: resolvedAkHiSplit,
    stateCumMigRate: resolvedStateCumMigRate,
    cityCumMigRate: resolvedCityCumMigRate,
    isV1Legacy: Boolean(isV1Legacy),
    isV2Legacy: Boolean(isV2Legacy),
    modelVersion,
    params,
    city,
    state,
    cityMicro,
    stateMicro,
    nationMicro,
    cells,
  });
}
