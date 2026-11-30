#!/usr/bin/env node
// Zero-dependency Node ESM generator & verifier for worker/src/generated/slim_baseline.json.
// Runs the real web/js/sim/baseline.js buildBaseline() over all 8 shipped web/data/*.json
// datasets so stateTradeOpen, stateTradeTiltWeight, and stateGeoConstraint match the browser
// with exact 0.0 drift, then strips 524 CBSAs, world.json hexes, counties, and districts.
//
// Usage:
//   node tools/build_worker_baseline.js
//   node tools/build_worker_baseline.js --check

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildBaseline } from "../web/js/sim/baseline.js";
import { decodeSimHash, encodeSimHash } from "../web/js/sim/codec.js";
import { run } from "../web/js/sim/engine.js";
import { FEDERALISM_SCENARIOS, PARAMS_V3, PRESETS, withOverrides } from "../web/js/sim/params.js";
import { projectTrajectory } from "../web/js/sim/regional.js";
import { FLAGSHIP_SCENARIOS } from "../web/js/sim/scenarios.js";
import { MODEL_VERSION, SECTOR_INDEX, SECTOR_KEYS, WORKER_YIELD_SECTORS } from "../web/js/sim/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");
export const SLIM_OUTPUT_REL = "worker/src/generated/slim_baseline.json";
export const MAX_SLIM_BYTES = 100_000;

const N_SECTORS = SECTOR_KEYS.length;

const DATA_FILES = Object.freeze([
  "nation.json",
  "states.json",
  "cities.json",
  "counties.json",
  "trade.json",
  "world.json",
  "districts.json",
  "macro_baseline.json",
]);

export function loadFullInputs(repoRoot = REPO_ROOT) {
  const dataDir = path.join(repoRoot, "web", "data");
  const hash = crypto.createHash("sha256");
  const parsed = {};
  for (const name of DATA_FILES) {
    const filePath = path.join(dataDir, name);
    const raw = fs.readFileSync(filePath);
    hash.update(name);
    hash.update("\0");
    hash.update(raw);
    hash.update("\0");
    parsed[name] = JSON.parse(raw.toString("utf8"));
  }
  return {
    sourceSha256: hash.digest("hex"),
    inputs: {
      nation: parsed["nation.json"],
      states: parsed["states.json"],
      cities: parsed["cities.json"],
      counties: parsed["counties.json"],
      trade: parsed["trade.json"],
      world: parsed["world.json"],
      districts: parsed["districts.json"],
      macro: parsed["macro_baseline.json"],
    },
  };
}

function serializeFloatArray(ta) {
  return Array.from(ta, (v) => (Number.isFinite(v) ? v : null));
}

/**
 * Serialize full BaselineData (computed from all 8 web/data/*.json files) into a compact
 * (~33 KB raw), lossless JSON payload containing national macro baseline + 50-state/DC regional
 * arrays + AK/HI sub-ledger. `stateTradeTiltWeight` (1,000 floats) and `stateGeoElasticity`
 * (50 floats) are reconstructed identically at hydration using baseline.js's exact summation order.
 */
export function serializeSlimBaseline(fullBaseline, sourceSha256) {
  const reg = fullBaseline.regional;
  if (!reg) {
    throw new Error("serializeSlimBaseline: baseline.regional is missing");
  }
  const sp = fullBaseline.akHiSplit;
  if (!sp) {
    throw new Error("serializeSlimBaseline: baseline.akHiSplit is missing");
  }

  return {
    schemaVersion: 1,
    modelVersion: MODEL_VERSION,
    sourceSha256,
    year0: fullBaseline.year0,
    gdp0: fullBaseline.gdp0,
    pop0: fullBaseline.pop0,
    employed0: fullBaseline.employed0,
    unemp0: fullBaseline.unemp0,
    medianIncome0: fullBaseline.medianIncome0,
    medianRent0: fullBaseline.medianRent0,
    homeValue0: fullBaseline.homeValue0,
    rentBurden0: fullBaseline.rentBurden0,
    sectorGdp0: serializeFloatArray(fullBaseline.sectorGdp0),
    sectorGdpShares0: serializeFloatArray(fullBaseline.sectorGdpShares0),
    sectorJobs0: serializeFloatArray(fullBaseline.sectorJobs0),
    sectorJobShares0: serializeFloatArray(fullBaseline.sectorJobShares0),
    sectorAlphaK: serializeFloatArray(fullBaseline.sectorAlphaK),
    sectorImportInput: serializeFloatArray(fullBaseline.sectorImportInput),
    sectorImportComp: serializeFloatArray(fullBaseline.sectorImportComp),
    sectorExportShare: serializeFloatArray(fullBaseline.sectorExportShare),
    sectorRetalWeight: serializeFloatArray(fullBaseline.sectorRetalWeight),
    sectorSoeWeight: serializeFloatArray(fullBaseline.sectorSoeWeight),
    sectorPriceCapWeight: serializeFloatArray(fullBaseline.sectorPriceCapWeight),
    sectorCycBeta: serializeFloatArray(fullBaseline.sectorCycBeta),
    macro: fullBaseline.macro,
    akHiSplit: {
      source: sp.source,
      pop_share: { AK: sp.pop_share.AK, HI: sp.pop_share.HI },
      gdp_share: { AK: sp.gdp_share.AK, HI: sp.gdp_share.HI },
      emp_share: { AK: sp.emp_share.AK, HI: sp.emp_share.HI },
      overseas_gov_gdp_usd: sp.overseas_gov_gdp_usd,
      ak_sector_shares: { ...sp.ak_sector_shares },
      akSectorShares: serializeFloatArray(sp.akSectorShares),
      priceCapWeight: { AK: sp.priceCapWeight.AK, HI: sp.priceCapWeight.HI },
      phiGeo: { AK: sp.phiGeo.AK, HI: sp.phiGeo.HI },
      geoElasticity: { AK: sp.geoElasticity.AK, HI: sp.geoElasticity.HI },
      distinctMetrics: [...sp.distinctMetrics],
      tradeExposureAvailable: sp.tradeExposureAvailable,
      AK: { ...sp.AK },
      HI: { ...sp.HI },
    },
    regional: {
      nStates: reg.nStates,
      akHiIdx: reg.akHiIdx,
      nStateUnits: reg.nStateUnits,
      ruralPop0: reg.ruralPop0,
      nationalPriceCapWeight: reg.nationalPriceCapWeight,
      nationalMeanTradeOpen: reg.nationalMeanTradeOpen,
      stateMeta: reg.stateMeta.map((m) => ({
        idx: m.idx,
        fips: m.fips,
        abbr: m.abbr,
        name: m.name,
      })),
      stateGdp0: serializeFloatArray(reg.stateGdp0),
      statePop0: serializeFloatArray(reg.statePop0),
      stateEmp0: serializeFloatArray(reg.stateEmp0),
      stateUnemp0: serializeFloatArray(reg.stateUnemp0),
      stateMedianIncome0: serializeFloatArray(reg.stateMedianIncome0),
      stateMedianRent0: serializeFloatArray(reg.stateMedianRent0),
      stateHomeValue0: serializeFloatArray(reg.stateHomeValue0),
      stateRentBurden0: serializeFloatArray(reg.stateRentBurden0),
      stateSectorGdp0: serializeFloatArray(reg.stateSectorGdp0),
      statePriceCapWeight: serializeFloatArray(reg.statePriceCapWeight),
      stateRawPriceCapWeight: serializeFloatArray(reg.stateRawPriceCapWeight),
      stateTradeOpen: serializeFloatArray(reg.stateTradeOpen),
      stateGeoConstraint: serializeFloatArray(reg.stateGeoConstraint),
    },
  };
}

function toF64(arr) {
  return Float64Array.from(arr, (v) => (typeof v === "number" ? v : NaN));
}

/**
 * Rebuild `stateTradeTiltWeight` and `stateGeoElasticity` from the slim arrays using the
 * exact summation order in web/js/sim/baseline.js (lines 766-778 & 964-969).
 */
export function rebuildDerivedStateArrays(nStateUnits, stateSectorGdp0, stateTradeOpen, nationalMeanTradeOpen, stateGeoConstraint) {
  const gammaTilt = PARAMS_V3.regional_trade_tilt.value;
  const stateTradeTiltWeight = new Float64Array(nStateUnits * N_SECTORS);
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
  }

  const geoBase = PARAMS_V3.housing_geo_base.value;
  const stateGeoElasticity = new Float64Array(nStateUnits);
  for (let u = 0; u < nStateUnits; u++) {
    stateGeoElasticity[u] = geoBase + stateGeoConstraint[u];
  }

  return { stateTradeTiltWeight, stateGeoElasticity };
}

/**
 * Hydrate slim_baseline.json back into the exact typed-array BaselineData shape expected by
 * web/js/sim/engine.js (`run`) and web/js/sim/regional.js (`projectTrajectory`).
 */
export function hydrateSlimBaseline(doc) {
  const EMPTY_F64 = new Float64Array(0);
  const EMPTY_U8 = new Uint8Array(0);
  const EMPTY_U32 = new Uint32Array(0);
  const EMPTY_I16 = new Int16Array(0);

  const spRaw = doc.akHiSplit;
  const akHiSplit = Object.freeze({
    source: spRaw.source,
    pop_share: Object.freeze({ ...spRaw.pop_share }),
    gdp_share: Object.freeze({ ...spRaw.gdp_share }),
    emp_share: Object.freeze({ ...spRaw.emp_share }),
    overseas_gov_gdp_usd: spRaw.overseas_gov_gdp_usd,
    ak_sector_shares: Object.freeze({ ...spRaw.ak_sector_shares }),
    akSectorShares: toF64(spRaw.akSectorShares),
    priceCapWeight: Object.freeze({ ...spRaw.priceCapWeight }),
    phiGeo: Object.freeze({ ...spRaw.phiGeo }),
    geoElasticity: Object.freeze({ ...spRaw.geoElasticity }),
    distinctMetrics: Object.freeze([...spRaw.distinctMetrics]),
    tradeExposureAvailable: Boolean(spRaw.tradeExposureAvailable),
    AK: Object.freeze({ ...spRaw.AK }),
    HI: Object.freeze({ ...spRaw.HI }),
  });

  const regRaw = doc.regional;
  const nStateUnits = regRaw.nStateUnits;
  const stateMeta = regRaw.stateMeta.map((m) => Object.freeze({ ...m }));
  const stateByAbbr = new Map();
  const stateByFips = new Map();
  for (let s = 0; s < stateMeta.length; s++) {
    if (stateMeta[s].abbr) stateByAbbr.set(stateMeta[s].abbr, s);
    if (stateMeta[s].fips) stateByFips.set(String(stateMeta[s].fips), s);
  }

  const stateSectorGdp0 = toF64(regRaw.stateSectorGdp0);
  const stateTradeOpen = toF64(regRaw.stateTradeOpen);
  const stateGeoConstraint = toF64(regRaw.stateGeoConstraint);
  const { stateTradeTiltWeight, stateGeoElasticity } = rebuildDerivedStateArrays(
    nStateUnits,
    stateSectorGdp0,
    stateTradeOpen,
    regRaw.nationalMeanTradeOpen,
    stateGeoConstraint,
  );

  const stateSectorDisclosedMask = new Uint32Array(nStateUnits);
  stateSectorDisclosedMask.fill((1 << N_SECTORS) - 1);
  const stateSectorJobs0 = new Float64Array(nStateUnits * N_SECTORS);
  stateSectorJobs0.fill(NaN);

  const workerYieldSectorIndices = Object.freeze({
    food: Object.freeze(WORKER_YIELD_SECTORS.food.map((k) => SECTOR_INDEX[k])),
    production: Object.freeze(WORKER_YIELD_SECTORS.production.map((k) => SECTOR_INDEX[k])),
    science: Object.freeze(WORKER_YIELD_SECTORS.science.map((k) => SECTOR_INDEX[k])),
    culture: Object.freeze(WORKER_YIELD_SECTORS.culture.map((k) => SECTOR_INDEX[k])),
  });

  const regional = {
    nStates: regRaw.nStates,
    akHiIdx: regRaw.akHiIdx,
    nStateUnits,
    nCities: 0,
    nZones: 0,
    nCells: 0,
    usCellCount: 0,
    ruralPop0: regRaw.ruralPop0,
    nationalPriceCapWeight: regRaw.nationalPriceCapWeight,
    nationalMeanTradeOpen: regRaw.nationalMeanTradeOpen,
    stateMeta,
    stateByAbbr,
    stateByFips,
    stateGdp0: toF64(regRaw.stateGdp0),
    statePop0: toF64(regRaw.statePop0),
    stateEmp0: toF64(regRaw.stateEmp0),
    stateUnemp0: toF64(regRaw.stateUnemp0),
    stateMedianIncome0: toF64(regRaw.stateMedianIncome0),
    stateMedianRent0: toF64(regRaw.stateMedianRent0),
    stateHomeValue0: toF64(regRaw.stateHomeValue0),
    stateRentBurden0: toF64(regRaw.stateRentBurden0),
    stateSectorGdp0,
    stateRawSectorGdp0: stateSectorGdp0,
    stateSectorDisclosedMask,
    stateSectorJobs0,
    statePriceCapWeight: toF64(regRaw.statePriceCapWeight),
    stateRawPriceCapWeight: toF64(regRaw.stateRawPriceCapWeight),
    stateTradeOpen,
    stateTradeTiltWeight,
    stateGeoConstraint,
    stateGeoElasticity,
    cityMeta: [],
    cityById: new Map(),
    cityGdp0: EMPTY_F64,
    cityPop0: EMPTY_F64,
    cityEmp0: EMPTY_F64,
    cityHasEmployed: EMPTY_U8,
    cityUnemp0: EMPTY_F64,
    cityMedianIncome0: EMPTY_F64,
    cityMedianRent0: EMPTY_F64,
    cityHomeValue0: EMPTY_F64,
    cityHasHomeValue: EMPTY_U8,
    cityRentBurden0: EMPTY_F64,
    citySectorGdp0: EMPTY_F64,
    cityRawSectorGdp0: EMPTY_F64,
    citySectorDisclosedMask: EMPTY_U32,
    citySectorJobs0: EMPTY_F64,
    cityYields0: EMPTY_F64,
    cityYieldNullMask: EMPTY_U8,
    cityPriceCapWeight: EMPTY_F64,
    cityRawPriceCapWeight: EMPTY_F64,
    cityTradeOpen: EMPTY_F64,
    cityZoneIdx: EMPTY_I16,
    cityTradeTiltWeight: EMPTY_F64,
    cityStateShares: [],
    cityGeoConstraint: EMPTY_F64,
    cityGeoElasticity: EMPTY_F64,
    zoneMeta: [],
    zoneGdp0: EMPTY_F64,
    zoneTradeUsd0: EMPTY_F64,
    zoneTradeOpen: EMPTY_F64,
    cellToState: EMPTY_I16,
    cellToCity: EMPTY_I16,
    counties: null,
    workerYieldSectorIndices,
    akHiSplit,
  };

  return {
    year0: doc.year0,
    gdp0: doc.gdp0,
    pop0: doc.pop0,
    employed0: doc.employed0,
    unemp0: doc.unemp0,
    medianIncome0: doc.medianIncome0,
    medianRent0: doc.medianRent0,
    homeValue0: doc.homeValue0,
    rentBurden0: doc.rentBurden0,
    sectorGdp0: toF64(doc.sectorGdp0),
    sectorGdpShares0: toF64(doc.sectorGdpShares0),
    sectorJobs0: toF64(doc.sectorJobs0),
    sectorJobShares0: toF64(doc.sectorJobShares0),
    sectorAlphaK: toF64(doc.sectorAlphaK),
    sectorImportInput: toF64(doc.sectorImportInput),
    sectorImportComp: toF64(doc.sectorImportComp),
    sectorExportShare: toF64(doc.sectorExportShare),
    sectorRetalWeight: toF64(doc.sectorRetalWeight),
    sectorSoeWeight: toF64(doc.sectorSoeWeight),
    sectorPriceCapWeight: toF64(doc.sectorPriceCapWeight),
    sectorCycBeta: toF64(doc.sectorCycBeta),
    macro: structuredClone(doc.macro),
    akHiSplit,
    regional,
  };
}

export function buildParityVectors() {
  const vectors = FLAGSHIP_SCENARIOS.map((sc) => ({
    label: `flagship:${sc.slug}`,
    hash: sc.hash,
  }));

  for (const [id, sc] of Object.entries(FEDERALISM_SCENARIOS)) {
    vectors.push({
      label: `federalism:${id}`,
      hash: encodeSimHash({
        presetId: "status_quo",
        turn: 10,
        lens: "migration",
        stateOverrides: sc.overrides,
        comparePreset: "uniform",
      }),
    });
  }

  vectors.push(
    {
      label: "shock:credit_crunch_nordic",
      hash: encodeSimHash({
        presetId: "nordic_model",
        turn: 10,
        lens: "prosperity",
        shock: { id: "credit_crunch", onsetTurn: 3 },
      }),
    },
    {
      label: "shock:supply_chain_tariff",
      hash: encodeSimHash({
        presetId: "tariff_wall",
        turn: 10,
        lens: "trade_exposure",
        shock: { id: "supply_chain", onsetTurn: 2 },
      }),
    },
    {
      label: "dials_fed_shock_combo",
      hash: encodeSimHash({
        presetId: "free_market",
        turn: 20,
        lens: "migration",
        rules: {
          debt_yield_slope: 0.05,
          fed_cap_tax_elas: 2.0,
          fed_cap_pub_offset: 0.1,
          housing_omega_byright: 1.035,
          shock_ai_soe_elas: 1.1,
        },
        shock: { id: "ai_boom", onsetTurn: 2 },
        stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
        comparePreset: "uniform",
      }),
    },
    {
      label: "midrun_switch_rent_freeze",
      hash: encodeSimHash({
        schedule: [
          { turn: 0, policy: { ...PRESETS.status_quo.policy, housing: "rent_freeze_alloc", prices: "targeted_caps" } },
          { turn: 5, policy: PRESETS.free_market.policy },
        ],
        turn: 10,
        lens: "shortage",
      }),
    },
    {
      label: "legacy_v2_dials_compare",
      hash: "2.nd.10.gr!dy5.ls5*fm",
    },
    {
      label: "legacy_v1_tariff",
      hash: "1.tw.10.tr",
    },
  );

  return vectors;
}

function trackDiff(stats, pathLabel, a, b) {
  if (typeof a === "number" && typeof b === "number") {
    if (Number.isNaN(a) && Number.isNaN(b)) return;
    stats.comparisons += 1;
    const d = Math.abs(a - b);
    if (!Number.isFinite(d) || d > stats.maxAbsDiff) {
      stats.maxAbsDiff = Number.isFinite(d) ? d : Infinity;
      stats.worstPath = pathLabel;
    }
    return;
  }
  if (a !== b) {
    stats.maxAbsDiff = Infinity;
    stats.worstPath = `${pathLabel} (${String(a)} !== ${String(b)})`;
  }
}

const NAT_FIELDS = [
  "gdp", "gdpPot", "gdpHat", "population", "popHat", "employed", "unemployment",
  "hoursHat", "totalHoursHat", "gdpPerHourHat", "todayMed", "todayQ1", "paperMed",
  "tomorrow", "inflationMkt", "inflationOff", "inflationExp", "policyRate",
  "realRate10y", "debtGdp", "deficitGdp", "revenuesGdp", "outlaysGdp",
  "shortage", "repressedGap", "outputGap", "rentBurden", "kpHat", "kgHat",
];

const STATE_FIELDS = [
  "gdp", "gdpHat", "gdpVsSq", "growth", "population", "net_migration",
  "net_migration_rate", "cum_migration_rate", "employed", "unemployment",
  "median_income", "median_rent", "home_value", "rent_burden", "shortage",
  "tradeOpen", "muniSpread",
];

const AKHI_FIELDS = [
  "gdp", "gdpHat", "gdpVsSq", "growth", "population", "net_migration",
  "net_migration_rate", "cum_migration_rate", "employed", "unemployment",
  "median_income", "median_rent", "home_value", "rent_burden", "shortage",
  "tradeOpen",
];

const VSSQ_FIELDS = [
  "gdp", "population", "median_income", "median_rent",
  "home_value", "unemploymentPp", "rentBurdenPp",
];

/**
 * Verify exact 0.0 parity between full buildBaseline() and hydrated slim baseline
 * across derived regional arrays + all flagship, federalism, shock, dial, and legacy vectors.
 */
export function verifySlimParity(fullBaseline, slimBaseline) {
  const vectors = buildParityVectors();
  const stats = {
    vectorCount: vectors.length,
    comparisons: 0,
    maxAbsDiff: 0,
    worstPath: "",
  };

  // First verify rebuilt derived arrays match full buildBaseline() bit-for-bit.
  const fReg = fullBaseline.regional;
  const sReg = slimBaseline.regional;
  for (let i = 0; i < fReg.stateTradeTiltWeight.length; i++) {
    trackDiff(stats, `regional.stateTradeTiltWeight[${i}]`, fReg.stateTradeTiltWeight[i], sReg.stateTradeTiltWeight[i]);
  }
  for (let u = 0; u < fReg.stateGeoElasticity.length; u++) {
    trackDiff(stats, `regional.stateGeoElasticity[${u}]`, fReg.stateGeoElasticity[u], sReg.stateGeoElasticity[u]);
  }

  for (const vec of vectors) {
    const decoded = decodeSimHash(vec.hash);
    if (!decoded) {
      throw new Error(`verifySlimParity: failed to decode ${vec.label} (${vec.hash})`);
    }
    const params = Object.keys(decoded.rules).length > 0
      ? withOverrides(decoded.rules, PARAMS_V3)
      : PARAMS_V3;
    const hasFed = Object.keys(decoded.stateOverrides).length > 0;
    const runOpts = {
      horizon: decoded.turn,
      shock: decoded.shock,
      stateOverrides: hasFed ? decoded.stateOverrides : null,
      params,
    };

    const fullTraj = run(fullBaseline, decoded.schedule, runOpts);
    const slimTraj = run(slimBaseline, decoded.schedule, runOpts);
    const projOpts = {
      stateOverrides: hasFed ? decoded.stateOverrides : null,
      params,
    };
    const fullProj = projectTrajectory(fullBaseline, fullTraj, projOpts);
    const slimProj = projectTrajectory(slimBaseline, slimTraj, projOpts);

    for (const t of [0, decoded.turn]) {
      const ft = fullTraj.turns[t];
      const st = slimTraj.turns[t];
      for (const f of NAT_FIELDS) {
        trackDiff(stats, `${vec.label}:t${t}.nation.${f}`, ft[f], st[f]);
      }
      for (let i = 0; i < ft.sectorGdp.length; i++) {
        trackDiff(stats, `${vec.label}:t${t}.sectorGdp[${i}]`, ft.sectorGdp[i], st.sectorGdp[i]);
        trackDiff(stats, `${vec.label}:t${t}.sectorHats[${i}]`, ft.sectorHats[i], st.sectorHats[i]);
      }
      for (let q = 0; q < ft.quintileToday.length; q++) {
        trackDiff(stats, `${vec.label}:t${t}.quintileToday[${q}]`, ft.quintileToday[q], st.quintileToday[q]);
      }

      const fp = fullProj.turns[t];
      const sp = slimProj.turns[t];
      for (let s = 0; s < fp.states.length; s++) {
        const fsRec = fp.states[s];
        const ssRec = sp.states[s];
        for (const f of STATE_FIELDS) {
          trackDiff(stats, `${vec.label}:t${t}.state[${fsRec.abbr}].${f}`, fsRec[f], ssRec[f]);
        }
        for (const f of VSSQ_FIELDS) {
          trackDiff(stats, `${vec.label}:t${t}.state[${fsRec.abbr}].vsSq.${f}`, fsRec.vsSq[f], ssRec.vsSq[f]);
        }
      }

      for (const f of AKHI_FIELDS) {
        trackDiff(stats, `${vec.label}:t${t}.akHi.${f}`, fp.akHi[f], sp.akHi[f]);
      }
      trackDiff(stats, `${vec.label}:t${t}.akHiSplit.overseasGovGdp`, fp.akHiSplit.overseasGovGdp, sp.akHiSplit.overseasGovGdp);
      for (const code of ["AK", "HI"]) {
        const fa = fp.akHiSplit[code];
        const sa = sp.akHiSplit[code];
        for (const f of AKHI_FIELDS) {
          trackDiff(stats, `${vec.label}:t${t}.akHiSplit.${code}.${f}`, fa[f], sa[f]);
        }
        for (const f of VSSQ_FIELDS) {
          trackDiff(stats, `${vec.label}:t${t}.akHiSplit.${code}.vsSq.${f}`, fa.vsSq[f], sa.vsSq[f]);
        }
        for (let i = 0; i < fa.sectors.length; i++) {
          trackDiff(stats, `${vec.label}:t${t}.akHiSplit.${code}.sectors[${i}].gdp`, fa.sectors[i].gdp, sa.sectors[i].gdp);
        }
      }
    }
  }

  return stats;
}

export function generateSlimBaselineJson(repoRoot = REPO_ROOT) {
  const { sourceSha256, inputs } = loadFullInputs(repoRoot);
  const fullBaseline = buildBaseline(inputs);
  const payload = serializeSlimBaseline(fullBaseline, sourceSha256);
  const json = `${JSON.stringify(payload)}\n`;
  if (json.includes("\r")) {
    throw new Error("generateSlimBaselineJson: CR/CRLF detected in output");
  }
  const bytes = Buffer.byteLength(json, "utf8");
  if (bytes >= MAX_SLIM_BYTES) {
    throw new Error(`generateSlimBaselineJson: slim_baseline.json is ${bytes} bytes (must be < ${MAX_SLIM_BYTES})`);
  }
  const hydrated = hydrateSlimBaseline(JSON.parse(json));
  const parity = verifySlimParity(fullBaseline, hydrated);
  if (parity.maxAbsDiff !== 0) {
    throw new Error(
      `generateSlimBaselineJson: parity failed (maxAbsDiff=${parity.maxAbsDiff} at ${parity.worstPath})`,
    );
  }
  return { json, bytes, parity, sourceSha256 };
}

function parseArgs(argv) {
  const opts = { check: false };
  for (const a of argv) {
    if (a === "--check") opts.check = true;
    else if (a === "--help" || a === "-h") {
      console.log("Usage: node tools/build_worker_baseline.js [--check]");
      process.exit(0);
    } else {
      throw new Error(`Unknown flag "${a}"`);
    }
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const outPath = path.join(REPO_ROOT, SLIM_OUTPUT_REL);
  const { json, bytes, parity, sourceSha256 } = generateSlimBaselineJson(REPO_ROOT);

  if (opts.check) {
    if (!fs.existsSync(outPath)) {
      console.error(`[build_worker_baseline] --check FAILED: missing ${SLIM_OUTPUT_REL}`);
      process.exit(1);
    }
    const actual = fs.readFileSync(outPath, "utf8");
    if (actual.includes("\r")) {
      console.error(`[build_worker_baseline] --check FAILED: CRLF detected in ${SLIM_OUTPUT_REL}`);
      process.exit(1);
    }
    if (actual !== json) {
      console.error(`[build_worker_baseline] --check FAILED: ${SLIM_OUTPUT_REL} is out of date — re-run node tools/build_worker_baseline.js`);
      process.exit(1);
    }
    console.log(
      `[build_worker_baseline] --check OK (${bytes} bytes, sha256=${sourceSha256.slice(0, 12)}, parity maxAbsDiff=${parity.maxAbsDiff} across ${parity.vectorCount} vectors / ${parity.comparisons} checks)`,
    );
    return;
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, json, "utf8");
  console.log(
    `[build_worker_baseline] Wrote ${SLIM_OUTPUT_REL} (${bytes} bytes, sha256=${sourceSha256.slice(0, 12)}, parity maxAbsDiff=${parity.maxAbsDiff} across ${parity.vectorCount} vectors / ${parity.comparisons} checks)`,
  );
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (err) {
    console.error("[build_worker_baseline] ERROR:", err?.message || err);
    process.exit(1);
  }
}
