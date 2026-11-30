// Hydrates the precomputed 0.0-drift slim baseline (`./generated/slim_baseline.json`)
// into the exact TypedArray BaselineData structure expected by `web/js/sim/engine.js`
// (`run`) and `web/js/sim/regional.js` (`projectTrajectory`).

import { PARAMS_V3 } from "../../web/js/sim/params.js";
import { SECTOR_INDEX, SECTOR_KEYS, WORKER_YIELD_SECTORS } from "../../web/js/sim/types.js";
import slimBaselineJson from "./generated/slim_baseline.json" with { type: "json" };

const N_SECTORS = SECTOR_KEYS.length;

export interface SlimStateMeta {
  readonly idx: number;
  readonly fips: string;
  readonly abbr: string;
  readonly name: string;
}

export interface SlimAkHiStateBaseline {
  readonly fips: string;
  readonly abbr: string;
  readonly name: string;
  readonly population: number;
  readonly gdp_usd: number;
  readonly median_income: number;
  readonly median_rent: number;
  readonly home_value: number;
  readonly unemployment: number;
  readonly rent_burden: number;
}

export interface SlimBaselineJson {
  schemaVersion: number;
  modelVersion: string;
  sourceSha256: string;
  year0: number;
  gdp0: number;
  pop0: number;
  employed0: number;
  unemp0: number;
  medianIncome0: number;
  medianRent0: number;
  homeValue0: number;
  rentBurden0: number;
  sectorGdp0: (number | null)[];
  sectorGdpShares0: (number | null)[];
  sectorJobs0: (number | null)[];
  sectorJobShares0: (number | null)[];
  sectorAlphaK: (number | null)[];
  sectorImportInput: (number | null)[];
  sectorImportComp: (number | null)[];
  sectorExportShare: (number | null)[];
  sectorRetalWeight: (number | null)[];
  sectorSoeWeight: (number | null)[];
  sectorPriceCapWeight: (number | null)[];
  sectorCycBeta: (number | null)[];
  macro: Record<string, unknown>;
  akHiSplit: {
    source: string;
    pop_share: { AK: number; HI: number };
    gdp_share: { AK: number; HI: number };
    emp_share: { AK: number; HI: number };
    overseas_gov_gdp_usd: number;
    ak_sector_shares: Record<string, number>;
    akSectorShares: (number | null)[];
    priceCapWeight: { AK: number; HI: number };
    phiGeo: { AK: number; HI: number };
    geoElasticity: { AK: number; HI: number };
    distinctMetrics: string[];
    tradeExposureAvailable: boolean;
    AK: SlimAkHiStateBaseline;
    HI: SlimAkHiStateBaseline;
  };
  regional: {
    nStates: number;
    akHiIdx: number;
    nStateUnits: number;
    ruralPop0: number;
    nationalPriceCapWeight: number;
    nationalMeanTradeOpen: number;
    stateMeta: SlimStateMeta[];
    stateGdp0: (number | null)[];
    statePop0: (number | null)[];
    stateEmp0: (number | null)[];
    stateUnemp0: (number | null)[];
    stateMedianIncome0: (number | null)[];
    stateMedianRent0: (number | null)[];
    stateHomeValue0: (number | null)[];
    stateRentBurden0: (number | null)[];
    stateSectorGdp0: (number | null)[];
    statePriceCapWeight: (number | null)[];
    stateRawPriceCapWeight: (number | null)[];
    stateTradeOpen: (number | null)[];
    stateGeoConstraint: (number | null)[];
  };
}

function toF64(arr: readonly (number | null)[]): Float64Array {
  return Float64Array.from(arr, (v) => (typeof v === "number" ? v : NaN));
}

function rebuildDerivedStateArrays(
  nStateUnits: number,
  stateSectorGdp0: Float64Array,
  stateTradeOpen: Float64Array,
  nationalMeanTradeOpen: number,
  stateGeoConstraint: Float64Array,
): { stateTradeTiltWeight: Float64Array; stateGeoElasticity: Float64Array } {
  // Exact summation order matching web/js/sim/baseline.js (lines 766-778 & 964-969).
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

export function hydrateSlimBaseline(doc: SlimBaselineJson) {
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
  const stateByAbbr = new Map<string, number>();
  const stateByFips = new Map<string, number>();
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
    food: Object.freeze(WORKER_YIELD_SECTORS.food.map((k: string) => SECTOR_INDEX[k])),
    production: Object.freeze(WORKER_YIELD_SECTORS.production.map((k: string) => SECTOR_INDEX[k])),
    science: Object.freeze(WORKER_YIELD_SECTORS.science.map((k: string) => SECTOR_INDEX[k])),
    culture: Object.freeze(WORKER_YIELD_SECTORS.culture.map((k: string) => SECTOR_INDEX[k])),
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
    cityMeta: [] as readonly unknown[],
    cityById: new Map<string, number>(),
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
    cityStateShares: [] as readonly unknown[],
    cityGeoConstraint: EMPTY_F64,
    cityGeoElasticity: EMPTY_F64,
    zoneMeta: [] as readonly unknown[],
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
    schemaVersion: doc.schemaVersion,
    modelVersion: doc.modelVersion,
    sourceSha256: doc.sourceSha256,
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

export type HydratedSlimBaseline = ReturnType<typeof hydrateSlimBaseline>;

let cachedBaseline: HydratedSlimBaseline | null = null;

/** Return the memoized hydrated slim baseline for the current Worker isolate. */
export function getSlimBaseline(): HydratedSlimBaseline {
  if (!cachedBaseline) {
    cachedBaseline = hydrateSlimBaseline(slimBaselineJson as SlimBaselineJson);
  }
  return cachedBaseline;
}
