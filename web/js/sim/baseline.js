// Baseline normalizer for the USACiv Economic Strategy Simulator (v0.5).
// Pure DOM-free ES module (imports nothing outside web/js/sim/).
//
// Converts shipped static JSON datasets (nation, states, cities, counties, trade,
// world, districts, macro_baseline) into fast Float64Array / Int16Array / Uint32Array tables
// without ever mutating input objects.

import {
  BASELINE_YEAR,
  SECTOR_KEYS,
  SECTOR_INDEX,
  WORKER_YIELD_SECTORS,
  validateMacroBaseline,
} from "./types.js";
import { PARAMS_V3 } from "./params.js";
import { AK_HEX_GRID, HI_HEX_GRID, computeInsetGeoConstraint } from "./akhiGeo.js";

const N_SECTORS = SECTOR_KEYS.length;
const GOVERNMENT_IDX = SECTOR_INDEX.government;
const YIELD_KEYS = Object.freeze(["food", "production", "gold", "science", "culture"]);

// Pointy-top "odd-r" hex neighbour offsets matching web/js/hex.js (kept self-contained so sim/ has zero external imports).
const HEX_NEIGHBOURS = [
  [[1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1]], // even rows
  [[1, 0], [1, 1], [0, 1], [-1, 0], [0, -1], [1, -1]],   // odd rows
];

function hexNeighbour(idx, dir, cols, rows) {
  const c = idx % cols;
  const r = (idx / cols) | 0;
  const [dc, dr] = HEX_NEIGHBOURS[r & 1][dir];
  const nc = c + dc;
  const nr = r + dr;
  return nc < 0 || nr < 0 || nc >= cols || nr >= rows ? -1 : nr * cols + nc;
}

/**
 * Calibrated geographic housing supply constraint proxy phi_geo in [0.05, 0.95] from shipped
 * world.json water (1-ring + footprint), relief, pct.wetland, and pct.developed.
 * Higher phi_geo = tighter geographic buildable-land constraints (direction per Saiz 2010 QJE).
 */
function computeGeoConstraintForCells(cells, rawWorld, weights) {
  if (!Array.isArray(cells) || cells.length === 0 || !rawWorld) return null;
  const water = rawWorld.water;
  const relief = rawWorld.relief;
  const pct = rawWorld.pct;
  const cols = rawWorld.grid?.cols ?? 0;
  const rows = rawWorld.grid?.rows ?? 0;
  const nCells = rawWorld.owner?.length ?? water?.length ?? 0;
  if (!Array.isArray(water) || !Array.isArray(relief) || nCells <= 0) return null;

  const fSet = new Set();
  for (let k = 0; k < cells.length; k++) {
    const idx = cells[k];
    if (typeof idx === "number" && idx >= 0 && idx < nCells) fSet.add(idx);
  }
  if (fSet.size === 0) return null;

  const ring = new Set(fSet);
  if (cols > 0 && rows > 0) {
    for (const idx of fSet) {
      for (let d = 0; d < 6; d++) {
        const nb = hexNeighbour(idx, d, cols, rows);
        if (nb >= 0 && nb < nCells) ring.add(nb);
      }
    }
  }

  let waterCount = 0;
  for (const idx of ring) {
    if (water[idx] > 0) waterCount++;
  }
  const fracWater = ring.size > 0 ? waterCount / ring.size : 0;

  const wetland = Array.isArray(pct?.wetland) ? pct.wetland : null;
  const developed = Array.isArray(pct?.developed) ? pct.developed : null;
  let steepSum = 0;
  let wetSum = 0;
  let devSum = 0;
  for (const idx of fSet) {
    const r = relief[idx] || 0;
    steepSum += r >= 2 ? 1 : r === 1 ? 0.55 : 0;
    if (wetland) wetSum += (wetland[idx] || 0) / 100;
    if (developed) devSum += (developed[idx] || 0) / 100;
  }

  const n = fSet.size;
  const raw = weights.water * fracWater
    + weights.steep * (steepSum / n)
    + weights.wetland * (wetSum / n)
    + weights.dev * (devSum / n);
  return clamp(raw, 0.05, 0.95);
}

/** Freeze and normalize macro_baseline.json `ak_hi_split` metadata for nested conserved AK/HI sub-ledger. */
function buildAkHiSplit(rawSplit, ctx = null) {
  if (!rawSplit || typeof rawSplit !== "object") return null;
  const akSectorShares = new Float64Array(N_SECTORS);
  for (let i = 0; i < N_SECTORS; i++) {
    const k = SECTOR_KEYS[i];
    const v = rawSplit.ak_sector_shares?.[k];
    akSectorShares[i] = typeof v === "number" && Number.isFinite(v) ? clamp(v, 0, 1) : 0.5;
  }
  const akPop = finiteOr(rawSplit.AK?.population, 0);
  const hiPop = finiteOr(rawSplit.HI?.population, 0);
  const exactPopShareAk = akPop + hiPop > 0
    ? akPop / (akPop + hiPop)
    : finiteOr(rawSplit.pop_share?.AK, 0.341061);
  const overseasGov = finiteOr(rawSplit.overseas_gov_gdp_usd, 0);

  const geoWeights = ctx?.geoWeights || {
    water: PARAMS_V3.housing_geo_water_wt.value,
    steep: PARAMS_V3.housing_geo_steep_wt.value,
  };
  const geoBase = typeof ctx?.geoBase === "number" ? ctx.geoBase : PARAMS_V3.housing_geo_base.value;
  const phiAk = computeInsetGeoConstraint(AK_HEX_GRID, geoWeights);
  const phiHi = computeInsetGeoConstraint(HI_HEX_GRID, geoWeights);

  // True civilian sector price-cap weights (excluding $159.3B BEA overseas military/diplomatic residual first).
  let wPcAk = 1;
  let wPcHi = 1;
  if (ctx?.akHiSectorGdp0 && ctx?.sectorPriceCapWeight && ctx?.nationalPriceCapWeight > 0) {
    const akOff = ctx.akOff || 0;
    const akHiGov0 = ctx.akHiSectorGdp0[akOff + GOVERNMENT_IDX];
    const ovShare = akHiGov0 > 1e-12 ? clamp(overseasGov / akHiGov0, 0, 1) : 0;
    let akGdp0 = 0;
    let hiGdp0 = 0;
    let akPcNum = 0;
    let hiPcNum = 0;
    for (let i = 0; i < N_SECTORS; i++) {
      const val = ctx.akHiSectorGdp0[akOff + i];
      const pool = i === GOVERNMENT_IDX ? val * (1 - ovShare) : val;
      const akV = pool * akSectorShares[i];
      const hiV = pool - akV;
      akGdp0 += akV;
      hiGdp0 += hiV;
      const wPc = ctx.sectorPriceCapWeight[i];
      akPcNum += akV * wPc;
      hiPcNum += hiV * wPc;
    }
    if (akGdp0 > 1e-12) wPcAk = akPcNum / (akGdp0 * ctx.nationalPriceCapWeight);
    if (hiGdp0 > 1e-12) wPcHi = hiPcNum / (hiGdp0 * ctx.nationalPriceCapWeight);
  }

  return Object.freeze({
    source: String(rawSplit.source || ""),
    pop_share: Object.freeze({ AK: exactPopShareAk, HI: 1 - exactPopShareAk }),
    gdp_share: Object.freeze({
      AK: finiteOr(rawSplit.gdp_share?.AK, 0.38),
      HI: finiteOr(rawSplit.gdp_share?.HI, 0.62),
    }),
    emp_share: Object.freeze({
      AK: finiteOr(rawSplit.emp_share?.AK, 0.348),
      HI: finiteOr(rawSplit.emp_share?.HI, 0.652),
    }),
    overseas_gov_gdp_usd: overseasGov,
    ak_sector_shares: Object.freeze({ ...rawSplit.ak_sector_shares }),
    akSectorShares,
    priceCapWeight: Object.freeze({ AK: wPcAk, HI: wPcHi }),
    phiGeo: Object.freeze({ AK: phiAk, HI: phiHi }),
    geoElasticity: Object.freeze({ AK: geoBase + phiAk, HI: geoBase + phiHi }),
    distinctMetrics: Object.freeze(["prosperity", "growth", "shortage", "migration"]),
    tradeExposureAvailable: false,
    AK: Object.freeze({ ...rawSplit.AK }),
    HI: Object.freeze({ ...rawSplit.HI }),
  });
}

// Bitmask indices for baseline-null yields on each CBSA (e.g. 4 employed:null micros).
export const YIELD_NULL_FOOD = 1 << 0;
export const YIELD_NULL_PRODUCTION = 1 << 1;
export const YIELD_NULL_GOLD = 1 << 2;
export const YIELD_NULL_SCIENCE = 1 << 3;
export const YIELD_NULL_CULTURE = 1 << 4;

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

function finiteOr(val, fallback = 0) {
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

/**
 * Fill normalized sector GDP weights into `out[offset..offset+19]` (reconciled to `totalGdp`)
 * while recording exact raw shipped sector values into `rawOut` and returning a 20-bit disclosure
 * bitmask (bit `1 << i` set iff shipped `gbi[SECTOR_KEYS[i]]` is finite and > 0).
 */
function normalizeSectorGdpVector(gbi, totalGdp, fallbackShares, out, rawOut, offset) {
  let rawPosSum = 0;
  let disclosedMask = 0;
  for (let i = 0; i < N_SECTORS; i++) {
    const rawVal = gbi ? gbi[SECTOR_KEYS[i]] : null;
    const isFiniteNum = typeof rawVal === "number" && Number.isFinite(rawVal);
    const isDisclosed = isFiniteNum && rawVal !== 0;
    const pos = isFiniteNum && rawVal > 0 ? rawVal : 0;
    out[offset + i] = pos;
    if (rawOut) rawOut[offset + i] = isFiniteNum ? rawVal : 0;
    if (isDisclosed) disclosedMask |= (1 << i);
    rawPosSum += pos;
  }
  const target = totalGdp > 0 ? totalGdp : rawPosSum;
  if (rawPosSum > 0 && target > 0) {
    // Reconciles BEA CAGDP2 $1,000 rounding / undisclosed shares so sum_i(Y_{r,i,0}) === Y_{r,0} to < 1e-15.
    const scale = target / rawPosSum;
    for (let i = 0; i < N_SECTORS; i++) out[offset + i] *= scale;
  } else if (target > 0) {
    for (let i = 0; i < N_SECTORS; i++) out[offset + i] = target * fallbackShares[i];
  } else {
    for (let i = 0; i < N_SECTORS; i++) out[offset + i] = 0;
  }
  return { gdp: target, disclosedMask };
}

function buildCountySummary(counties, stateByAbbr, cityById, stateMedianIncome, nationMedianIncome) {
  if (!counties || !Array.isArray(counties.columns) || !Array.isArray(counties.rows)) {
    return null;
  }
  const cols = counties.columns;
  const colIdx = (name) => cols.indexOf(name);
  const iGeoid = colIdx("geoid");
  const iState = colIdx("state");
  const iPop = colIdx("population");
  const iIncome = colIdx("income");
  const iCbsa = colIdx("cbsa");
  const iCell = colIdx("cell");

  const n = counties.rows.length;
  const geoid = new Array(n);
  const stateIdx = new Int16Array(n);
  const cityIdx = new Int16Array(n);
  const cell = new Int32Array(n);
  const population = new Float64Array(n);
  const income = new Float64Array(n);
  const hasIncome = new Uint8Array(n);
  const byGeoid = new Map();

  for (let r = 0; r < n; r++) {
    const row = counties.rows[r];
    const id = iGeoid >= 0 && row[iGeoid] != null ? String(row[iGeoid]) : "";
    geoid[r] = id;
    if (id) byGeoid.set(id, r);

    const abbr = iState >= 0 ? row[iState] : null;
    const sIdx = abbr != null && stateByAbbr.has(abbr) ? stateByAbbr.get(abbr) : -1;
    stateIdx[r] = sIdx;

    const cbsa = iCbsa >= 0 && row[iCbsa] != null ? String(row[iCbsa]) : null;
    cityIdx[r] = cbsa && cityById.has(cbsa) ? cityById.get(cbsa) : -1;

    const cellVal = iCell >= 0 ? row[iCell] : null;
    cell[r] = typeof cellVal === "number" && Number.isInteger(cellVal) && cellVal >= 0 ? cellVal : -1;

    const pop = iPop >= 0 ? finiteOr(row[iPop], 0) : 0;
    population[r] = pop > 0 ? pop : 0;

    const rawInc = iIncome >= 0 ? row[iIncome] : null;
    if (typeof rawInc === "number" && Number.isFinite(rawInc) && rawInc > 0) {
      income[r] = rawInc;
      hasIncome[r] = 1;
    } else {
      // Null-safe fallback for counties with suppressed income (e.g. 35011 De Baca NM)
      // or sparse micro-counties (e.g. 48301 Loving TX).
      const stInc = sIdx >= 0 ? stateMedianIncome[sIdx] : 0;
      income[r] = stInc > 0 ? stInc : nationMedianIncome;
      hasIncome[r] = 0;
    }
  }

  return {
    count: n,
    geoid,
    byGeoid,
    stateIdx,
    cityIdx,
    cell,
    population,
    income,
    hasIncome,
  };
}

/**
 * Normalize shipped static JSON datasets into a fast, DOM-free BaselineData structure.
 * Input objects are never mutated. Optional regional inputs (states, cities, counties,
 * trade, world, districts) may be omitted for national-only simulation runs.
 *
 * @param {object} inputs
 * @param {object} inputs.nation
 * @param {object} inputs.macro
 * @param {Array<object>} [inputs.states]
 * @param {Array<object>} [inputs.cities]
 * @param {object} [inputs.counties]
 * @param {object} [inputs.trade]
 * @param {object} [inputs.world]
 * @param {object} [inputs.districts]
 * @returns {import("./types.js").BaselineData}
 */
export function buildBaseline({
  nation,
  states = null,
  cities = null,
  counties = null,
  trade = null,
  world = null,
  districts = null,
  macro,
} = {}) {
  if (!nation || !nation.nation) {
    throw new Error("buildBaseline: missing nation.nation data");
  }
  const nat = nation.nation;
  const macroErrs = validateMacroBaseline(macro, nat.gdp_by_industry);
  if (macroErrs.length > 0) {
    throw new Error(`buildBaseline: invalid macro_baseline (${macroErrs.join("; ")})`);
  }

  const macroCopy = structuredClone(macro);
  const year0 = Number.isFinite(nation.year) ? nation.year : BASELINE_YEAR;
  const gdp0 = finiteOr(nat.gdp, macroCopy.baseline_2025.gdp_usd);
  const pop0 = finiteOr(nat.population, 0);
  const employed0 = finiteOr(nat.employed, 0);
  const unemp0 = finiteOr(nat.unemployment, 0.0488);
  const medianIncome0 = finiteOr(nat.median_income, 84780);
  const medianRent0 = finiteOr(nat.median_rent, 1557);
  const homeValue0 = finiteOr(nat.home_value, 371100);
  const rentBurden0 = finiteOr(nat.rent_burden, (medianRent0 * 12) / Math.max(1, medianIncome0));
  if (!(gdp0 > 0) || !(pop0 > 0) || !(employed0 > 0)) {
    throw new Error("buildBaseline: nation gdp, population, and employed must be > 0");
  }

  // --- National 20-sector GDP & job shares ---
  const sectorGdp0 = new Float64Array(N_SECTORS);
  const sectorGdpShares0 = new Float64Array(N_SECTORS);
  const sectorJobs0 = new Float64Array(N_SECTORS);
  const sectorJobShares0 = new Float64Array(N_SECTORS);

  let natGbiSum = 0;
  for (let i = 0; i < N_SECTORS; i++) {
    const v = finiteOr(nat.gdp_by_industry?.[SECTOR_KEYS[i]], 0);
    sectorGdp0[i] = v > 0 ? v : 0;
    natGbiSum += sectorGdp0[i];
  }
  if (natGbiSum > 0 && Math.abs(natGbiSum - gdp0) > 1e-6) {
    const scale = gdp0 / natGbiSum;
    for (let i = 0; i < N_SECTORS; i++) sectorGdp0[i] *= scale;
  }
  for (let i = 0; i < N_SECTORS; i++) {
    sectorGdpShares0[i] = sectorGdp0[i] / gdp0;
  }

  // Note: nation.nation.jobs uses "public_admin" for SECTOR_KEYS[19] ("government").
  let natJobsSum = 0;
  for (let i = 0; i < N_SECTORS; i++) {
    const k = SECTOR_KEYS[i];
    const jobKey = k === "government" ? "public_admin" : k;
    const v = finiteOr(nat.jobs?.[jobKey] ?? nat.jobs?.[k], 0);
    const pos = v > 0 ? v : 0;
    sectorJobs0[i] = pos;
    sectorJobShares0[i] = pos;
    natJobsSum += pos;
  }
  if (natJobsSum > 0) {
    for (let i = 0; i < N_SECTORS; i++) sectorJobShares0[i] /= natJobsSum;
  } else {
    for (let i = 0; i < N_SECTORS; i++) sectorJobShares0[i] = sectorGdpShares0[i];
  }

  // --- 8 macro_baseline sector parameter columns ---
  const sectorAlphaK = new Float64Array(N_SECTORS);
  const sectorImportInput = new Float64Array(N_SECTORS);
  const sectorImportComp = new Float64Array(N_SECTORS);
  const sectorExportShare = new Float64Array(N_SECTORS);
  const sectorRetalWeight = new Float64Array(N_SECTORS);
  const sectorSoeWeight = new Float64Array(N_SECTORS);
  const sectorPriceCapWeight = new Float64Array(N_SECTORS);
  const sectorCycBeta = new Float64Array(N_SECTORS);

  for (let i = 0; i < N_SECTORS; i++) {
    const row = macroCopy.sectors[SECTOR_KEYS[i]];
    sectorAlphaK[i] = row[0];
    sectorImportInput[i] = row[1];
    sectorImportComp[i] = row[2];
    sectorExportShare[i] = row[3];
    sectorRetalWeight[i] = row[4];
    sectorSoeWeight[i] = row[5];
    sectorPriceCapWeight[i] = row[6];
    sectorCycBeta[i] = row[7];
  }

  // National GDP-weighted average price-cap weight (\bar{w}_{pc} in PLAN_AND_ROADMAP §3.6).
  let nationalPriceCapWeight = 0;
  for (let i = 0; i < N_SECTORS; i++) {
    nationalPriceCapWeight += sectorGdpShares0[i] * sectorPriceCapWeight[i];
  }
  if (!(nationalPriceCapWeight > 0)) nationalPriceCapWeight = 1;

  // --- Optional regional tables (states, AK_HI, cities, FAF5 trade, hex grid, counties) ---
  const stateList = Array.isArray(states) ? states : Array.isArray(states?.states) ? states.states : null;
  const cityList = Array.isArray(cities) ? cities : Array.isArray(cities?.cities) ? cities.cities : null;

  let regional = null;
  if (stateList || cityList || world || trade || counties) {
    const nStates = stateList ? stateList.length : 0;
    const akHiIdx = nStates;
    const nStateUnits = nStates + 1; // 49 states + 1 off-map AK_HI residual
    const nCities = cityList ? cityList.length : 0;

    // 1. States + exact AK_HI residual
    const stateMeta = new Array(nStates);
    const stateByAbbr = new Map();
    const stateByFips = new Map();
    const stateGdp0 = new Float64Array(nStateUnits);
    const statePop0 = new Float64Array(nStateUnits);
    const stateEmp0 = new Float64Array(nStateUnits);
    const stateUnemp0 = new Float64Array(nStateUnits);
    const stateMedianIncome0 = new Float64Array(nStateUnits);
    const stateMedianRent0 = new Float64Array(nStateUnits);
    const stateHomeValue0 = new Float64Array(nStateUnits);
    const stateRentBurden0 = new Float64Array(nStateUnits);
    const stateSectorGdp0 = new Float64Array(nStateUnits * N_SECTORS);
    const stateRawSectorGdp0 = new Float64Array(nStateUnits * N_SECTORS);
    const stateSectorDisclosedMask = new Uint32Array(nStateUnits);
    const stateSectorJobs0 = new Float64Array(nStateUnits * N_SECTORS);
    const statePriceCapWeight = new Float64Array(nStateUnits);
    const stateRawPriceCapWeight = new Float64Array(nStateUnits);

    let sumStatePop = 0;
    let sumStateEmp = 0;
    const sumStateSectorGdp = new Float64Array(N_SECTORS);
    const empToPopRatio = employed0 / pop0;

    for (let s = 0; s < nStates; s++) {
      const st = stateList[s];
      stateMeta[s] = Object.freeze({
        idx: s,
        fips: st.fips ?? "",
        abbr: st.abbr ?? "",
        name: st.name ?? "",
      });
      if (st.abbr) stateByAbbr.set(st.abbr, s);
      if (st.fips) stateByFips.set(String(st.fips), s);

      const sGdp = finiteOr(st.gdp, 0);
      const sPop = finiteOr(st.population, 0);
      const sEmp = typeof st.employed === "number" && Number.isFinite(st.employed) && st.employed > 0
        ? st.employed
        : sPop * empToPopRatio;

      const normRes = normalizeSectorGdpVector(
        st.gdp_by_industry,
        sGdp,
        sectorGdpShares0,
        stateSectorGdp0,
        stateRawSectorGdp0,
        s * N_SECTORS,
      );
      stateGdp0[s] = normRes.gdp;
      stateSectorDisclosedMask[s] = normRes.disclosedMask;
      statePop0[s] = sPop;
      stateEmp0[s] = sEmp;
      stateUnemp0[s] = finiteOr(st.unemployment, unemp0);
      stateMedianIncome0[s] = finiteOr(st.median_income, medianIncome0);
      stateMedianRent0[s] = finiteOr(st.median_rent, medianRent0);
      stateHomeValue0[s] = finiteOr(st.home_value, homeValue0);
      stateRentBurden0[s] = finiteOr(
        st.rent_burden,
        (stateMedianRent0[s] * 12) / Math.max(1, stateMedianIncome0[s]),
      );

      // Baseline state sector jobs (mapping government -> public_admin)
      const jobOff = s * N_SECTORS;
      const stJobs = st.jobs || null;
      for (let i = 0; i < N_SECTORS; i++) {
        const k = SECTOR_KEYS[i];
        const jobKey = k === "government" ? "public_admin" : k;
        const jv = stJobs ? stJobs[jobKey] ?? stJobs[k] : null;
        stateSectorJobs0[jobOff + i] = typeof jv === "number" && Number.isFinite(jv) && jv >= 0 ? jv : NaN;
      }

      sumStatePop += sPop;
      sumStateEmp += sEmp;

      let rawPc = 0;
      const off = s * N_SECTORS;
      for (let i = 0; i < N_SECTORS; i++) {
        const v = stateSectorGdp0[off + i];
        sumStateSectorGdp[i] += v;
        rawPc += v * sectorPriceCapWeight[i];
      }
      const meanPc = stateGdp0[s] > 0 ? rawPc / stateGdp0[s] : nationalPriceCapWeight;
      stateRawPriceCapWeight[s] = meanPc;
      statePriceCapWeight[s] = meanPc / nationalPriceCapWeight;
    }

    // Exact AK_HI residual across all 20 sectors: nation - sum49(states).
    let akHiGdpSum = 0;
    let akHiRawPc = 0;
    let akHiMask = 0;
    const akOff = akHiIdx * N_SECTORS;
    for (let i = 0; i < N_SECTORS; i++) {
      const res = sectorGdp0[i] - sumStateSectorGdp[i];
      stateSectorGdp0[akOff + i] = res;
      stateRawSectorGdp0[akOff + i] = res > 0 ? res : 0;
      if (res > 0) akHiMask |= (1 << i);
      akHiGdpSum += res;
      akHiRawPc += res * sectorPriceCapWeight[i];
      stateSectorJobs0[akOff + i] = NaN;
    }
    stateGdp0[akHiIdx] = akHiGdpSum;
    stateSectorDisclosedMask[akHiIdx] = akHiMask;
    statePop0[akHiIdx] = Math.max(0, pop0 - sumStatePop);
    stateEmp0[akHiIdx] = Math.max(0, employed0 - sumStateEmp);
    stateUnemp0[akHiIdx] = unemp0;
    stateMedianIncome0[akHiIdx] = medianIncome0;
    stateMedianRent0[akHiIdx] = medianRent0;
    stateHomeValue0[akHiIdx] = homeValue0;
    stateRentBurden0[akHiIdx] = rentBurden0;
    const akMeanPc = akHiGdpSum > 0 ? akHiRawPc / akHiGdpSum : nationalPriceCapWeight;
    stateRawPriceCapWeight[akHiIdx] = akMeanPc;
    statePriceCapWeight[akHiIdx] = akMeanPc / nationalPriceCapWeight;

    // 2. Cities (524 CBSAs) with null-safe employment, yield & disclosure preservation
    const cityMeta = new Array(nCities);
    const cityById = new Map();
    const cityGdp0 = new Float64Array(nCities);
    const cityPop0 = new Float64Array(nCities);
    const cityEmp0 = new Float64Array(nCities);
    const cityHasEmployed = new Uint8Array(nCities);
    const cityUnemp0 = new Float64Array(nCities);
    const cityMedianIncome0 = new Float64Array(nCities);
    const cityMedianRent0 = new Float64Array(nCities);
    const cityHomeValue0 = new Float64Array(nCities);
    const cityHasHomeValue = new Uint8Array(nCities);
    const cityRentBurden0 = new Float64Array(nCities);
    const citySectorGdp0 = new Float64Array(nCities * N_SECTORS);
    const cityRawSectorGdp0 = new Float64Array(nCities * N_SECTORS);
    const citySectorDisclosedMask = new Uint32Array(nCities);
    const citySectorJobs0 = new Float64Array(nCities * N_SECTORS);
    const cityYields0 = new Float64Array(nCities * YIELD_KEYS.length);
    const cityYieldNullMask = new Uint8Array(nCities);
    const cityPriceCapWeight = new Float64Array(nCities);
    const cityRawPriceCapWeight = new Float64Array(nCities);
    const stateCbsaGdp = new Float64Array(nStates);

    const districtCities = districts?.cities || null;
    const gdpPerWorker0 = gdp0 / employed0;
    let sumCityPop = 0;

    for (let c = 0; c < nCities; c++) {
      const city = cityList[c];
      const id = String(city.id ?? c);
      const statesArr = Array.isArray(city.states) ? Object.freeze([...city.states]) : Object.freeze([]);
      const primaryAbbr = statesArr[0] ?? null;
      const primaryStateIdx = primaryAbbr && stateByAbbr.has(primaryAbbr) ? stateByAbbr.get(primaryAbbr) : -1;

      cityMeta[c] = Object.freeze({
        idx: c,
        id,
        name: city.name ?? "",
        full: city.full ?? city.name ?? "",
        states: statesArr,
        metro: Boolean(city.metro),
        capital: Boolean(city.capital),
        cell: typeof city.cell === "number" && Number.isInteger(city.cell) ? city.cell : -1,
        stateIdx: primaryStateIdx,
      });
      cityById.set(id, c);

      const cGdp = finiteOr(city.gdp, 0);
      const cPop = finiteOr(city.population, 0);
      const cNorm = normalizeSectorGdpVector(
        city.gdp_by_industry,
        cGdp,
        sectorGdpShares0,
        citySectorGdp0,
        cityRawSectorGdp0,
        c * N_SECTORS,
      );
      cityGdp0[c] = cNorm.gdp;
      citySectorDisclosedMask[c] = cNorm.disclosedMask;
      cityPop0[c] = cPop;
      sumCityPop += cPop;
      if (primaryStateIdx >= 0) stateCbsaGdp[primaryStateIdx] += cityGdp0[c];

      const fallbackUnemp = primaryStateIdx >= 0 ? stateUnemp0[primaryStateIdx] : unemp0;
      const fallbackInc = primaryStateIdx >= 0 ? stateMedianIncome0[primaryStateIdx] : medianIncome0;
      const fallbackRent = primaryStateIdx >= 0 ? stateMedianRent0[primaryStateIdx] : medianRent0;
      cityUnemp0[c] = finiteOr(city.unemployment, fallbackUnemp);
      cityMedianIncome0[c] = finiteOr(city.median_income, fallbackInc);
      cityMedianRent0[c] = finiteOr(city.median_rent, fallbackRent);
      if (typeof city.home_value === "number" && Number.isFinite(city.home_value) && city.home_value > 0) {
        cityHomeValue0[c] = city.home_value;
        cityHasHomeValue[c] = 1;
      } else {
        cityHomeValue0[c] = NaN;
        cityHasHomeValue[c] = 0;
      }
      cityRentBurden0[c] = finiteOr(
        city.rent_burden,
        (cityMedianRent0[c] * 12) / Math.max(1, cityMedianIncome0[c]),
      );

      // Impute internal sim employment for null-employed micros (e.g. Palatka, Lake City,
      // Columbus MS, Eagle Pass) without mutating city objects or fabricating missing yields.
      if (typeof city.employed === "number" && Number.isFinite(city.employed) && city.employed > 0) {
        cityEmp0[c] = city.employed;
        cityHasEmployed[c] = 1;
      } else {
        cityHasEmployed[c] = 0;
        const distEmp = districtCities?.[id]?.emp;
        if (typeof distEmp === "number" && Number.isFinite(distEmp) && distEmp > 0) {
          cityEmp0[c] = distEmp;
        } else if (cPop > 0) {
          cityEmp0[c] = cPop * empToPopRatio;
        } else {
          cityEmp0[c] = cityGdp0[c] > 0 ? cityGdp0[c] / gdpPerWorker0 : 0;
        }
      }

      // Baseline sector jobs (used to scale food/production/science/culture by sectorEmpHats).
      const jobOff = c * N_SECTORS;
      const jobsObj = city.jobs || null;
      for (let i = 0; i < N_SECTORS; i++) {
        const k = SECTOR_KEYS[i];
        const jobKey = k === "government" ? "public_admin" : k;
        const jv = jobsObj ? jobsObj[jobKey] ?? jobsObj[k] : null;
        citySectorJobs0[jobOff + i] = typeof jv === "number" && Number.isFinite(jv) && jv >= 0 ? jv : NaN;
      }

      // Baseline yields + null bitmask so null worker yields remain null when projected.
      const yOff = c * YIELD_KEYS.length;
      const yObj = city.yields || null;
      let nullMask = 0;
      for (let yk = 0; yk < YIELD_KEYS.length; yk++) {
        const key = YIELD_KEYS[yk];
        const yv = yObj ? yObj[key] : null;
        if (typeof yv === "number" && Number.isFinite(yv)) {
          cityYields0[yOff + yk] = yv;
        } else {
          cityYields0[yOff + yk] = NaN;
          nullMask |= 1 << yk;
        }
      }
      cityYieldNullMask[c] = nullMask;

      // City price-cap weight.
      const gOff = c * N_SECTORS;
      let rawPc = 0;
      for (let i = 0; i < N_SECTORS; i++) {
        rawPc += citySectorGdp0[gOff + i] * sectorPriceCapWeight[i];
      }
      const meanPc = cityGdp0[c] > 0 ? rawPc / cityGdp0[c] : nationalPriceCapWeight;
      cityRawPriceCapWeight[c] = meanPc;
      cityPriceCapWeight[c] = meanPc / nationalPriceCapWeight;
    }

    const ruralPop0 = Math.max(0, pop0 - sumCityPop);

    // 3. FAF5 merchandise trade exposure per zone, CBSA, state, and AK_HI
    const tradeOpenCap = PARAMS_V3.trade_open_cap.value;
    const gammaTilt = PARAMS_V3.regional_trade_tilt.value;
    const zones = Array.isArray(trade?.zones) ? trade.zones : [];
    const nZones = zones.length;
    const zoneMeta = new Array(nZones);
    const zoneGdp0 = new Float64Array(nZones);
    const zoneTradeUsd0 = new Float64Array(nZones);
    const zoneTradeOpen = new Float64Array(nZones);

    const cityTradeOpen = new Float64Array(nCities);
    const cityZoneIdx = new Int16Array(nCities).fill(-1);
    const stateTradeOpen = new Float64Array(nStateUnits);
    const stateOpenNum = new Float64Array(nStates);
    const stateOpenDen = new Float64Array(nStates);

    for (let z = 0; z < nZones; z++) {
      const zone = zones[z];
      let zGdp = 0;
      const zCities = Array.isArray(zone.cities) ? zone.cities : [];
      for (let j = 0; j < zCities.length; j++) {
        const ci = cityById.get(String(zCities[j]));
        if (ci != null) zGdp += cityGdp0[ci];
      }

      // Fallback for FAF5 zones with no mapped CBSAs (e.g. zone 471 Memphis TN):
      // sum of rest-of-state GDP across zone states, floored at 0.1 * sum(state GDP).
      const zStates = Array.isArray(zone.states) ? zone.states : [];
      if (!(zGdp > 0) && zStates.length > 0) {
        let ros = 0;
        let stSum = 0;
        for (let j = 0; j < zStates.length; j++) {
          const si = stateByAbbr.get(zStates[j]);
          if (si == null) continue;
          stSum += stateGdp0[si];
          ros += Math.max(0, stateGdp0[si] - stateCbsaGdp[si]);
        }
        zGdp = Math.max(ros, 0.1 * stSum);
      }

      const impUsd = finiteOr(zone.totals_musd?.import, 0) * 1e6;
      const expUsd = finiteOr(zone.totals_musd?.export, 0) * 1e6;
      const tradeUsd = Math.max(0, impUsd) + Math.max(0, expUsd);
      const open = zGdp > 0 ? clamp(tradeUsd / zGdp, 0, tradeOpenCap) : 0;

      zoneGdp0[z] = zGdp;
      zoneTradeUsd0[z] = tradeUsd;
      zoneTradeOpen[z] = open;
      zoneMeta[z] = Object.freeze({
        idx: z,
        id: String(zone.id ?? z),
        name: zone.name ?? "",
        kind: zone.kind ?? "",
        states: Object.freeze([...zStates]),
      });

      // Each CBSA inherits its FAF5 zone's trade openness.
      for (let j = 0; j < zCities.length; j++) {
        const ci = cityById.get(String(zCities[j]));
        if (ci != null) {
          cityTradeOpen[ci] = open;
          cityZoneIdx[ci] = z;
        }
      }

      // Each state takes the GDP-weighted mean of its zones (split evenly across multi-state zones).
      if (zStates.length > 0 && zGdp > 0) {
        const wt = zGdp / zStates.length;
        for (let j = 0; j < zStates.length; j++) {
          const si = stateByAbbr.get(zStates[j]);
          if (si == null) continue;
          stateOpenNum[si] += open * wt;
          stateOpenDen[si] += wt;
        }
      }
    }

    // National GDP-weighted mean trade openness across the 49 states.
    let natOpenNum = 0;
    let natOpenDen = 0;
    for (let s = 0; s < nStates; s++) {
      if (stateOpenDen[s] > 0) {
        stateTradeOpen[s] = stateOpenNum[s] / stateOpenDen[s];
        natOpenNum += stateTradeOpen[s] * stateGdp0[s];
        natOpenDen += stateGdp0[s];
      }
    }
    const nationalMeanTradeOpen = natOpenDen > 0 ? natOpenNum / natOpenDen : 0;
    for (let s = 0; s < nStates; s++) {
      if (!(stateOpenDen[s] > 0)) stateTradeOpen[s] = nationalMeanTradeOpen;
    }
    // Off-map AK_HI takes the national mean trade openness.
    stateTradeOpen[akHiIdx] = nationalMeanTradeOpen;

    // Fallback for any CBSA not listed in a FAF5 zone.
    for (let c = 0; c < nCities; c++) {
      if (cityZoneIdx[c] < 0) {
        const si = cityMeta[c].stateIdx;
        cityTradeOpen[c] = si >= 0 ? stateTradeOpen[si] : nationalMeanTradeOpen;
      }
    }

    // Precompute centered mean-zero trade-exposure tilt weights per sector:
    //   sum_{u=0..49} stateSectorGdp0[u*20 + i] * stateTradeTiltWeight[u*20 + i] === 0
    //   sum_{c=0..C-1} citySectorGdp0[c*20 + i] * cityTradeTiltWeight[c*20 + i] === 0
    const stateTradeTiltWeight = new Float64Array(nStateUnits * N_SECTORS);
    const cityTradeTiltWeight = new Float64Array(nCities * N_SECTORS);

    for (let i = 0; i < N_SECTORS; i++) {
      let sNum = 0;
      let sDen = 0;
      for (let u = 0; u < nStateUnits; u++) {
        const w = stateSectorGdp0[u * N_SECTORS + i];
        sNum += w * (stateTradeOpen[u] - nationalMeanTradeOpen);
        sDen += w;
      }
      const sMeanDev = sDen > 0 ? sNum / sDen : 0;
      for (let u = 0; u < nStateUnits; u++) {
        const rawDev = stateTradeOpen[u] - nationalMeanTradeOpen;
        stateTradeTiltWeight[u * N_SECTORS + i] = gammaTilt * (rawDev - sMeanDev);
      }

      let cNum = 0;
      let cDen = 0;
      for (let c = 0; c < nCities; c++) {
        const w = citySectorGdp0[c * N_SECTORS + i];
        cNum += w * (cityTradeOpen[c] - nationalMeanTradeOpen);
        cDen += w;
      }
      const cMeanDev = cDen > 0 ? cNum / cDen : 0;
      for (let c = 0; c < nCities; c++) {
        const rawDev = cityTradeOpen[c] - nationalMeanTradeOpen;
        cityTradeTiltWeight[c * N_SECTORS + i] = gammaTilt * (rawDev - cMeanDev);
      }
    }

    // 4. Precomputed hex-grid lookup tables (cellToState, cellToCity) without waiting on counties.json
    const rawWorld = world?.raw || world || null;
    const owner = rawWorld?.owner || null;
    const nCells = typeof world?.n === "number"
      ? world.n
      : typeof rawWorld?.n === "number"
        ? rawWorld.n
        : owner
          ? owner.length
          : 0;

    const cellToState = new Int16Array(nCells).fill(-1);
    const cellToCity = new Int16Array(nCells).fill(-1);
    let usCellCount = 0;

    if (owner && nCells > 0) {
      for (let i = 0; i < nCells; i++) {
        const o = owner[i];
        if (typeof o === "number" && o >= 0 && o < nStates) {
          cellToState[i] = o;
          usCellCount++;
        }
      }
    }

    if (nCities > 0 && nCells > 0) {
      // Pass 1: assign each city's own center cell first (in population-descending order)
      // so smaller metros near a large metro keep their own center hex.
      for (let c = 0; c < nCities; c++) {
        const center = cityMeta[c].cell;
        if (center >= 0 && center < nCells && cellToState[center] >= 0 && cellToCity[center] < 0) {
          cellToCity[center] = c;
        }
      }
      // Pass 2: assign remaining footprint cells in descending population order.
      for (let c = 0; c < nCities; c++) {
        const fp = cityList[c].footprint;
        if (!Array.isArray(fp)) continue;
        for (let k = 0; k < fp.length; k++) {
          const cell = fp[k];
          if (cell >= 0 && cell < nCells && cellToState[cell] >= 0 && cellToCity[cell] < 0) {
            cellToCity[cell] = c;
          }
        }
      }
    }

    // 4b. Cross-state metro footprint-cell shares (by mapped hex area in world.owner)
    // and calibrated geographic housing supply constraint/elasticity proxy from world.json.
    const geoWeights = {
      water: PARAMS_V3.housing_geo_water_wt.value,
      steep: PARAMS_V3.housing_geo_steep_wt.value,
      wetland: PARAMS_V3.housing_geo_wetland_wt.value,
      dev: PARAMS_V3.housing_geo_dev_wt.value,
    };
    const geoBase = PARAMS_V3.housing_geo_base.value;
    const fallbackGeoConstraint = 0.25;

    const cityStateShares = new Array(nCities);
    const cityGeoConstraint = new Float64Array(nCities);
    const cityGeoElasticity = new Float64Array(nCities);

    for (let c = 0; c < nCities; c++) {
      const meta = cityMeta[c];
      const fp = Array.isArray(cityList[c].footprint) ? cityList[c].footprint : [];
      const listed = meta.states;
      const listedRank = new Map();
      for (let j = 0; j < listed.length; j++) listedRank.set(listed[j], j);

      // Count mapped US hex cells in this CBSA's footprint per state.
      const listedCounts = new Map();
      const anyCounts = new Map();
      let listedTotal = 0;
      let anyTotal = 0;
      if (nCells > 0) {
        for (let k = 0; k < fp.length; k++) {
          const cell = fp[k];
          if (cell < 0 || cell >= nCells) continue;
          const st = cellToState[cell];
          if (st < 0 || st >= nStates) continue;
          anyCounts.set(st, (anyCounts.get(st) || 0) + 1);
          anyTotal++;
          const ab = stateMeta[st].abbr;
          if (listedRank.size === 0 || listedRank.has(ab)) {
            listedCounts.set(st, (listedCounts.get(st) || 0) + 1);
            listedTotal++;
          }
        }
      }

      const useCounts = listedTotal > 0 ? listedCounts : anyCounts;
      const useTotal = listedTotal > 0 ? listedTotal : anyTotal;
      if (useTotal > 0) {
        const entries = [];
        for (const [stIdx, cnt] of useCounts.entries()) {
          entries.push({
            stateIdx: stIdx,
            abbr: stateMeta[stIdx].abbr,
            share: cnt / useTotal,
          });
        }
        entries.sort((a, b) => {
          if (b.share !== a.share) return b.share - a.share;
          const ra = listedRank.has(a.abbr) ? listedRank.get(a.abbr) : 999;
          const rb = listedRank.has(b.abbr) ? listedRank.get(b.abbr) : 999;
          if (ra !== rb) return ra - rb;
          return a.abbr < b.abbr ? -1 : a.abbr > b.abbr ? 1 : 0;
        });
        // Reconcile sub-ULP rounding dust on the largest share so shares sum identically to 1.0.
        let sumShare = 0;
        for (let k = 0; k < entries.length; k++) sumShare += entries[k].share;
        if (entries.length > 0 && Math.abs(sumShare - 1) > 0) {
          entries[0].share += 1 - sumShare;
        }
        cityStateShares[c] = Object.freeze(entries.map((e) => Object.freeze(e)));
      } else if (meta.stateIdx >= 0) {
        cityStateShares[c] = Object.freeze([
          Object.freeze({
            stateIdx: meta.stateIdx,
            abbr: stateMeta[meta.stateIdx].abbr,
            share: 1,
          }),
        ]);
      } else {
        cityStateShares[c] = Object.freeze([]);
      }

      const geoCells = fp.length > 0 ? fp : (meta.cell >= 0 ? [meta.cell] : []);
      const phi = computeGeoConstraintForCells(geoCells, rawWorld, geoWeights);
      const phiVal = phi !== null ? phi : fallbackGeoConstraint;
      cityGeoConstraint[c] = phiVal;
      cityGeoElasticity[c] = geoBase + phiVal;
    }

    const stateCells = Array.from({ length: nStates }, () => []);
    for (let i = 0; i < nCells; i++) {
      const st = cellToState[i];
      if (st >= 0 && st < nStates) stateCells[st].push(i);
    }

    const stateGeoConstraint = new Float64Array(nStateUnits);
    const stateGeoElasticity = new Float64Array(nStateUnits);
    let natGeoNum = 0;
    let natGeoDen = 0;
    const stateHasGeo = new Uint8Array(nStates);

    for (let s = 0; s < nStates; s++) {
      let phi = computeGeoConstraintForCells(stateCells[s], rawWorld, geoWeights);
      if (phi === null) {
        // Fallback for states with 0 mapped hex cells (e.g. DC): GDP-weighted average of CBSAs listing this state.
        const abbr = stateMeta[s].abbr;
        let cNum = 0;
        let cDen = 0;
        for (let c = 0; c < nCities; c++) {
          if (cityMeta[c].stateIdx === s || cityMeta[c].states.includes(abbr)) {
            const w = cityGdp0[c] > 0 ? cityGdp0[c] : 1;
            cNum += cityGeoConstraint[c] * w;
            cDen += w;
          }
        }
        if (cDen > 0) phi = cNum / cDen;
      }
      if (phi !== null) {
        stateGeoConstraint[s] = phi;
        stateHasGeo[s] = 1;
        natGeoNum += phi * stateGdp0[s];
        natGeoDen += stateGdp0[s];
      }
    }
    const natMeanGeoConstraint = natGeoDen > 0 ? natGeoNum / natGeoDen : fallbackGeoConstraint;
    for (let s = 0; s < nStates; s++) {
      if (!stateHasGeo[s]) stateGeoConstraint[s] = natMeanGeoConstraint;
      stateGeoElasticity[s] = geoBase + stateGeoConstraint[s];
    }
    stateGeoConstraint[akHiIdx] = natMeanGeoConstraint;
    stateGeoElasticity[akHiIdx] = geoBase + natMeanGeoConstraint;

    // 5. Optional null-safe county summary (never required for hex projection)
    const countySummary = buildCountySummary(
      counties,
      stateByAbbr,
      cityById,
      stateMedianIncome0,
      medianIncome0,
    );

    // Precompute worker-yield sector index lists from WORKER_YIELD_SECTORS.
    const workerYieldSectorIndices = Object.freeze({
      food: Object.freeze(WORKER_YIELD_SECTORS.food.map((k) => SECTOR_INDEX[k])),
      production: Object.freeze(WORKER_YIELD_SECTORS.production.map((k) => SECTOR_INDEX[k])),
      science: Object.freeze(WORKER_YIELD_SECTORS.science.map((k) => SECTOR_INDEX[k])),
      culture: Object.freeze(WORKER_YIELD_SECTORS.culture.map((k) => SECTOR_INDEX[k])),
    });

    const akHiSplitReg = buildAkHiSplit(macroCopy.ak_hi_split, {
      akHiSectorGdp0: stateSectorGdp0,
      akOff: akHiIdx * N_SECTORS,
      sectorPriceCapWeight,
      nationalPriceCapWeight,
      geoWeights,
      geoBase,
    });

    regional = {
      nStates,
      akHiIdx,
      nStateUnits,
      nCities,
      nZones,
      nCells,
      usCellCount,
      ruralPop0,
      nationalPriceCapWeight,
      nationalMeanTradeOpen,
      stateMeta,
      stateByAbbr,
      stateByFips,
      stateGdp0,
      statePop0,
      stateEmp0,
      stateUnemp0,
      stateMedianIncome0,
      stateMedianRent0,
      stateHomeValue0,
      stateRentBurden0,
      stateSectorGdp0,
      stateRawSectorGdp0,
      stateSectorDisclosedMask,
      stateSectorJobs0,
      statePriceCapWeight,
      stateRawPriceCapWeight,
      stateTradeOpen,
      stateTradeTiltWeight,
      stateGeoConstraint,
      stateGeoElasticity,
      cityMeta,
      cityById,
      cityGdp0,
      cityPop0,
      cityEmp0,
      cityHasEmployed,
      cityUnemp0,
      cityMedianIncome0,
      cityMedianRent0,
      cityHomeValue0,
      cityHasHomeValue,
      cityRentBurden0,
      citySectorGdp0,
      cityRawSectorGdp0,
      citySectorDisclosedMask,
      citySectorJobs0,
      cityYields0,
      cityYieldNullMask,
      cityPriceCapWeight,
      cityRawPriceCapWeight,
      cityTradeOpen,
      cityZoneIdx,
      cityTradeTiltWeight,
      cityStateShares,
      cityGeoConstraint,
      cityGeoElasticity,
      zoneMeta,
      zoneGdp0,
      zoneTradeUsd0,
      zoneTradeOpen,
      cellToState,
      cellToCity,
      counties: countySummary,
      workerYieldSectorIndices,
      akHiSplit: akHiSplitReg,
    };
  }

  const akHiSplit = regional ? regional.akHiSplit : buildAkHiSplit(macroCopy.ak_hi_split);

  return {
    year0,
    gdp0,
    pop0,
    employed0,
    unemp0,
    medianIncome0,
    medianRent0,
    homeValue0,
    rentBurden0,
    sectorGdp0,
    sectorGdpShares0,
    sectorJobs0,
    sectorJobShares0,
    sectorAlphaK,
    sectorImportInput,
    sectorImportComp,
    sectorExportShare,
    sectorRetalWeight,
    sectorSoeWeight,
    sectorPriceCapWeight,
    sectorCycBeta,
    macro: macroCopy,
    akHiSplit,
    regional,
  };
}
