// Shift-share regional incidence, FAF5 mean-zero trade tilt, regional shortage
// intensity, city yield projection, and fast hex-grid lens projection.
// Pure DOM-free ES module (imports nothing outside web/js/sim/).

import { SECTOR_KEYS } from "./types.js";
import { PARAMS_V1 } from "./params.js";
import {
  YIELD_NULL_FOOD,
  YIELD_NULL_PRODUCTION,
  YIELD_NULL_GOLD,
  YIELD_NULL_SCIENCE,
  YIELD_NULL_CULTURE,
} from "./baseline.js";

const N_SECTORS = SECTOR_KEYS.length;
const MAX_TILT_ABS = 0.5; // uniform per-sector cap keeping (1 + tilt) >= 0.5 while preserving zero-sum exactness
const TOP_N = 5;

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

function getSectorHats(turnState) {
  const raw = turnState?.sectorYHat || turnState?.sectorHats || null;
  if (raw && raw.length === N_SECTORS) return raw;
  const fallbackHat = typeof turnState?.gdpHat === "number" && Number.isFinite(turnState.gdpHat)
    ? turnState.gdpHat
    : 1;
  const out = new Float64Array(N_SECTORS);
  out.fill(fallbackHat);
  return out;
}

function getSectorEmpHats(turnState, baseline) {
  const raw = turnState?.sectorEmpHats || turnState?.sectorEmpHat || null;
  if (raw && raw.length === N_SECTORS) return raw;
  const empHat = typeof turnState?.employed === "number" && Number.isFinite(turnState.employed) && baseline.employed0 > 0
    ? turnState.employed / baseline.employed0
    : typeof turnState?.popHat === "number" && Number.isFinite(turnState.popHat)
      ? turnState.popHat
      : 1;
  const out = new Float64Array(N_SECTORS);
  out.fill(empHat);
  return out;
}

function getShortageIndex(turnState) {
  const s = turnState?.shortage ?? turnState?.shortageIndex ?? 0;
  return typeof s === "number" && Number.isFinite(s) ? clamp(s, 0, 1) : 0;
}

function getPopHat(turnState, baseline) {
  if (typeof turnState?.popHat === "number" && Number.isFinite(turnState.popHat) && turnState.popHat > 0) {
    return turnState.popHat;
  }
  if (typeof turnState?.population === "number" && Number.isFinite(turnState.population) && baseline.pop0 > 0) {
    return turnState.population / baseline.pop0;
  }
  return 1;
}

/**
 * Derive per-sector signed log trade shock vector driving the mean-zero FAF5 regional tilt.
 * Convention (matches PLAN_AND_ROADMAP §3.6 & engine.js):
 *   0 when tariff equals baseline;
 *   negative when tariffs rise above baseline (hurting high-trade-exposure regions more);
 *   positive when tariffs fall below baseline.
 */
function resolveLogTradeShock(baseline, turnState, out) {
  const omega = turnState?.sectorTradeOmega;
  if (omega && omega.length === N_SECTORS) {
    for (let i = 0; i < N_SECTORS; i++) {
      const w = typeof omega[i] === "number" && Number.isFinite(omega[i]) && omega[i] > 1e-6 ? omega[i] : 1;
      out[i] = Math.log(w);
    }
    return out;
  }

  if (typeof turnState?.tradeTiltStrength === "number" && Number.isFinite(turnState.tradeTiltStrength)) {
    const s = turnState.tradeTiltStrength;
    for (let i = 0; i < N_SECTORS; i++) out[i] = s;
    return out;
  }

  const baseTariff = baseline.macro?.baseline_2025?.combined_rates?.tariff_rate ?? 0.03;
  const tariffRate = typeof turnState?.tariffRate === "number" && Number.isFinite(turnState.tariffRate)
    ? turnState.tariffRate
    : typeof turnState?.policy?.tariff_rate === "number" && Number.isFinite(turnState.policy.tariff_rate)
      ? turnState.policy.tariff_rate
      : baseTariff;

  if (Math.abs(tariffRate - baseTariff) < 1e-12) {
    out.fill(0);
    return out;
  }

  const pt = PARAMS_V1.tariff_passthrough.value;
  const lnPm = pt * Math.log((1 + tariffRate) / (1 + baseTariff));
  for (let i = 0; i < N_SECTORS; i++) {
    const expMult = lnPm >= 0 ? baseline.sectorRetalWeight[i] : 1;
    const tradeSens = baseline.sectorImportInput[i] + baseline.sectorExportShare[i] * expMult;
    out[i] = -tradeSens * lnPm;
  }
  return out;
}

/**
 * Normalize sector output hats so sum_i(sectorGdp0[i] * effHat[i]) === targetNationalGdp.
 * When turnState.sectorYHat is already normalized by engine.js, scale === 1.0 exactly.
 */
function resolveNormalizedSectorHats(baseline, turnState, out) {
  const raw = getSectorHats(turnState);
  let rawNatGdp = 0;
  for (let i = 0; i < N_SECTORS; i++) {
    const h = typeof raw[i] === "number" && Number.isFinite(raw[i]) && raw[i] >= 0 ? raw[i] : 1;
    out[i] = h;
    rawNatGdp += baseline.sectorGdp0[i] * h;
  }

  let targetGdp = rawNatGdp;
  if (typeof turnState?.gdp === "number" && Number.isFinite(turnState.gdp) && turnState.gdp > 0) {
    targetGdp = turnState.gdp;
  } else if (typeof turnState?.gdpHat === "number" && Number.isFinite(turnState.gdpHat) && turnState.gdpHat > 0) {
    targetGdp = baseline.gdp0 * turnState.gdpHat;
  }

  if (rawNatGdp > 0 && targetGdp > 0 && rawNatGdp !== targetGdp) {
    const scale = targetGdp / rawNatGdp;
    for (let i = 0; i < N_SECTORS; i++) out[i] *= scale;
  }
  return targetGdp;
}

/**
 * Compute projected regional GDPs for state units (49 states + AK_HI) and 524 CBSAs
 * using shift-share sector hats plus uniformly bounded mean-zero FAF5 trade tilts.
 * Exact identity: sum_{u=0..49} stateGdpOut[u] === targetGdp to < 1e-12.
 */
function computeRegionalGdps(baseline, turnState, stateGdpOut, cityGdpOut) {
  const reg = baseline.regional;
  const effHats = new Float64Array(N_SECTORS);
  const logShock = new Float64Array(N_SECTORS);
  const targetGdp = resolveNormalizedSectorHats(baseline, turnState, effHats);
  resolveLogTradeShock(baseline, turnState, logShock);

  const {
    nStateUnits,
    nCities,
    stateSectorGdp0,
    stateTradeTiltWeight,
    citySectorGdp0,
    cityTradeTiltWeight,
  } = reg;

  stateGdpOut.fill(0);
  cityGdpOut.fill(0);

  for (let i = 0; i < N_SECTORS; i++) {
    const hat = effHats[i];
    const shock = logShock[i];

    // Uniformly bound tilt magnitude per sector if needed (preserves exact zero-sum identity).
    let stateTiltScale = 1;
    let cityTiltScale = 1;
    if (shock !== 0) {
      let maxStateAbs = 0;
      for (let u = 0; u < nStateUnits; u++) {
        const v = Math.abs(stateTradeTiltWeight[u * N_SECTORS + i] * shock);
        if (v > maxStateAbs) maxStateAbs = v;
      }
      if (maxStateAbs > MAX_TILT_ABS) stateTiltScale = MAX_TILT_ABS / maxStateAbs;

      let maxCityAbs = 0;
      for (let c = 0; c < nCities; c++) {
        const v = Math.abs(cityTradeTiltWeight[c * N_SECTORS + i] * shock);
        if (v > maxCityAbs) maxCityAbs = v;
      }
      if (maxCityAbs > MAX_TILT_ABS) cityTiltScale = MAX_TILT_ABS / maxCityAbs;
    }

    const sEffShock = shock * stateTiltScale;
    for (let u = 0; u < nStateUnits; u++) {
      const idx = u * N_SECTORS + i;
      const y0 = stateSectorGdp0[idx];
      const tilt = sEffShock !== 0 ? stateTradeTiltWeight[idx] * sEffShock : 0;
      stateGdpOut[u] += y0 * hat * (1 + tilt);
    }

    const cEffShock = shock * cityTiltScale;
    for (let c = 0; c < nCities; c++) {
      const idx = c * N_SECTORS + i;
      const y0 = citySectorGdp0[idx];
      const tilt = cEffShock !== 0 ? cityTradeTiltWeight[idx] * cEffShock : 0;
      cityGdpOut[c] += y0 * hat * (1 + tilt);
    }
  }

  return targetGdp;
}

function projectWorkerYield(cityIdx, sectorIndices, fallbackBaseYield, reg, sectorEmpHats) {
  const jobOff = cityIdx * N_SECTORS;
  let sum = 0;
  let allJobsFinite = true;
  for (let k = 0; k < sectorIndices.length; k++) {
    const si = sectorIndices[k];
    const j0 = reg.citySectorJobs0[jobOff + si];
    if (!Number.isFinite(j0)) {
      allJobsFinite = false;
      break;
    }
    sum += j0 * sectorEmpHats[si];
  }
  if (allJobsFinite) return sum;

  let avgHat = 0;
  for (let k = 0; k < sectorIndices.length; k++) avgHat += sectorEmpHats[sectorIndices[k]];
  avgHat = sectorIndices.length > 0 ? avgHat / sectorIndices.length : 1;
  return fallbackBaseYield * avgHat;
}

/**
 * Project a national turn state (and same-year Status Quo counterfactual) onto all
 * 49 states, off-map AK_HI, and all 524 CBSAs.
 *
 * @param {import("./types.js").BaselineData} baseline
 * @param {import("./types.js").NationalTurnState} turnState
 * @param {import("./types.js").NationalTurnState|null} [sqTurnState]
 */
export function projectTurn(baseline, turnState, sqTurnState = null) {
  if (!baseline || !baseline.regional) {
    throw new Error("projectTurn: baseline.regional is missing (pass states/cities/trade/world to buildBaseline)");
  }
  const reg = baseline.regional;
  const { nStates, akHiIdx, nStateUnits, nCities, workerYieldSectorIndices } = reg;

  const stateGdp = new Float64Array(nStateUnits);
  const cityGdp = new Float64Array(nCities);
  const nationalGdp = computeRegionalGdps(baseline, turnState, stateGdp, cityGdp);

  const hasSeparateSq = Boolean(sqTurnState && sqTurnState !== turnState);
  const sqStateGdp = hasSeparateSq ? new Float64Array(nStateUnits) : stateGdp;
  const sqCityGdp = hasSeparateSq ? new Float64Array(nCities) : cityGdp;
  const sqNationalGdp = hasSeparateSq
    ? computeRegionalGdps(baseline, sqTurnState, sqStateGdp, sqCityGdp)
    : nationalGdp;

  const popHat = getPopHat(turnState, baseline);
  const shortageNat = getShortageIndex(turnState);
  const sectorEmpHats = getSectorEmpHats(turnState, baseline);

  const stateGdpVsSq = new Float64Array(nStateUnits);
  const stateShortage = new Float64Array(nStateUnits);
  const cityGdpVsSq = new Float64Array(nCities);
  const cityShortage = new Float64Array(nCities);

  // --- States (49) ---
  const states = new Array(nStates);
  for (let s = 0; s < nStates; s++) {
    const meta = reg.stateMeta[s];
    const g0 = reg.stateGdp0[s];
    const g = stateGdp[s];
    const gSq = sqStateGdp[s];
    const gdpHat = g0 > 0 ? g / g0 : 1;
    const gdpVsSq = hasSeparateSq && gSq > 0 ? (g / gSq) - 1 : 0;
    const sh = shortageNat > 0 ? clamp(shortageNat * reg.statePriceCapWeight[s], 0, 1) : 0;

    stateGdpVsSq[s] = gdpVsSq;
    stateShortage[s] = sh;

    states[s] = {
      idx: s,
      fips: meta.fips,
      abbr: meta.abbr,
      name: meta.name,
      gdp: g,
      gdpHat,
      gdpVsSq,
      population: reg.statePop0[s] * popHat,
      shortage: sh,
      tradeOpen: reg.stateTradeOpen[s],
    };
  }

  // --- Off-map AK_HI residual ---
  const akG0 = reg.stateGdp0[akHiIdx];
  const akG = stateGdp[akHiIdx];
  const akGSq = sqStateGdp[akHiIdx];
  const akGdpHat = akG0 > 0 ? akG / akG0 : 1;
  const akGdpVsSq = hasSeparateSq && akGSq > 0 ? (akG / akGSq) - 1 : 0;
  const akSh = shortageNat > 0 ? clamp(shortageNat * reg.statePriceCapWeight[akHiIdx], 0, 1) : 0;

  stateGdpVsSq[akHiIdx] = akGdpVsSq;
  stateShortage[akHiIdx] = akSh;

  const akHi = {
    id: "AK_HI",
    name: "Alaska & Hawaii (off-map)",
    gdp: akG,
    gdpHat: akGdpHat,
    gdpVsSq: akGdpVsSq,
    population: reg.statePop0[akHiIdx] * popHat,
    shortage: akSh,
    tradeOpen: reg.stateTradeOpen[akHiIdx],
  };

  // --- Cities (524 CBSAs) ---
  const cities = new Array(nCities);
  const cityById = new Map();
  const metroCandidates = [];

  for (let c = 0; c < nCities; c++) {
    const meta = reg.cityMeta[c];
    const g0 = reg.cityGdp0[c];
    const g = cityGdp[c];
    const gSq = sqCityGdp[c];
    const gdpHat = g0 > 0 ? g / g0 : 1;
    const gdpVsSq = hasSeparateSq && gSq > 0 ? (g / gSq) - 1 : 0;
    const sh = shortageNat > 0 ? clamp(shortageNat * reg.cityPriceCapWeight[c], 0, 1) : 0;

    cityGdpVsSq[c] = gdpVsSq;
    cityShortage[c] = sh;

    const mask = reg.cityYieldNullMask[c];
    const yOff = c * 5;
    const yields = {
      food: (mask & YIELD_NULL_FOOD)
        ? null
        : projectWorkerYield(c, workerYieldSectorIndices.food, reg.cityYields0[yOff + 0], reg, sectorEmpHats),
      production: (mask & YIELD_NULL_PRODUCTION)
        ? null
        : projectWorkerYield(c, workerYieldSectorIndices.production, reg.cityYields0[yOff + 1], reg, sectorEmpHats),
      gold: (mask & YIELD_NULL_GOLD)
        ? null
        : reg.cityYields0[yOff + 2] * gdpHat,
      science: (mask & YIELD_NULL_SCIENCE)
        ? null
        : projectWorkerYield(c, workerYieldSectorIndices.science, reg.cityYields0[yOff + 3], reg, sectorEmpHats),
      culture: (mask & YIELD_NULL_CULTURE)
        ? null
        : projectWorkerYield(c, workerYieldSectorIndices.culture, reg.cityYields0[yOff + 4], reg, sectorEmpHats),
    };

    const proj = {
      idx: c,
      id: meta.id,
      name: meta.name,
      states: meta.states,
      metro: meta.metro,
      gdp: g,
      gdpHat,
      gdpVsSq,
      growth: gdpVsSq,
      population: reg.cityPop0[c] * popHat,
      shortage: sh,
      tradeOpen: reg.cityTradeOpen[c],
      yields,
    };

    cities[c] = proj;
    cityById.set(meta.id, proj);
    if (meta.metro) metroCandidates.push(proj);
  }

  // --- Top 5 Metro Winners & Bottom 5 Metro Losers ---
  const pool = metroCandidates.length >= TOP_N ? metroCandidates : cities;
  const toRankItem = (p) => ({
    idx: p.idx,
    id: p.id,
    name: p.name,
    states: p.states,
    gdp: p.gdp,
    gdpHat: p.gdpHat,
    gdpVsSq: p.gdpVsSq,
    shortage: p.shortage,
  });

  const sortedDesc = pool.slice().sort((a, b) => (b.gdpVsSq - a.gdpVsSq) || (a.idx - b.idx));
  const sortedAsc = pool.slice().sort((a, b) => (a.gdpVsSq - b.gdpVsSq) || (a.idx - b.idx));
  const topWinners = sortedDesc.slice(0, TOP_N).map(toRankItem);
  const topLosers = sortedAsc.slice(0, TOP_N).map(toRankItem);

  return {
    turn: turnState?.turn ?? 0,
    year: turnState?.year ?? baseline.year0,
    nationalGdp,
    sqNationalGdp,
    states,
    akHi,
    cities,
    cityById,
    stateGdp,
    stateGdpVsSq,
    stateShortage,
    cityGdp,
    cityGdpVsSq,
    cityShortage,
    topWinners,
    topLosers,
  };
}

/**
 * Project regional metrics across all hex cells (length world.n = 10,530) in < 0.5 ms.
 * Non-US cells (water/foreign, where world.owner[i] < 0) always receive null.
 *
 * @param {import("./types.js").BaselineData} baseline
 * @param {ReturnType<typeof projectTurn>|null} snapshot
 * @param {import("./types.js").SimLensMetric} metric
 * @returns {Array<number|null>}
 */
export function projectCells(baseline, snapshot, metric) {
  if (!baseline || !baseline.regional) {
    throw new Error("projectCells: baseline.regional is missing");
  }
  const reg = baseline.regional;
  const { nCells, cellToState, cellToCity } = reg;
  const out = new Array(nCells);

  let cityArr;
  let stateArr;
  if (metric === "prosperity") {
    if (!snapshot) throw new Error("projectCells: snapshot is required for metric \"prosperity\"");
    cityArr = snapshot.cityGdpVsSq;
    stateArr = snapshot.stateGdpVsSq;
  } else if (metric === "shortage") {
    if (!snapshot) throw new Error("projectCells: snapshot is required for metric \"shortage\"");
    cityArr = snapshot.cityShortage;
    stateArr = snapshot.stateShortage;
  } else if (metric === "trade_exposure") {
    cityArr = reg.cityTradeOpen;
    stateArr = reg.stateTradeOpen;
  } else {
    throw new Error(`projectCells: unknown sim lens metric "${metric}"`);
  }

  for (let i = 0; i < nCells; i++) {
    const st = cellToState[i];
    if (st < 0) {
      out[i] = null;
      continue;
    }
    const ci = cellToCity[i];
    out[i] = ci >= 0 ? cityArr[ci] : stateArr[st];
  }

  return out;
}
