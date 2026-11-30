// State-by-State Federalism engine for USACiv v0.5 (3-control overrides, GDP-weighted
// national incentive aggregation, interstate firm/capital competitiveness, municipal credit
// spreads, and cross-state metro footprint blending).
// Pure DOM-free ES module; imports strictly within web/js/sim/.
// Every scalar constant comes from PARAMS_V3 / STATE_TAX_DELTA_RANGE; literals stay in {0, 1, 2, DT, 1e-12}.

import {
  STATE_ABBRS,
  HOUSING_OPTIONS,
  LABOUR_OPTIONS,
  DEFAULT_HOUSING_CIVIC,
  DEFAULT_LABOUR_CIVIC,
} from "./types.js";
import {
  PARAMS_V3,
  CIVICS,
  STATE_TAX_DELTA_RANGE,
  paramValues,
} from "./params.js";

const EPS = 1e-12;
const VALID_STATE_SET = new Set(STATE_ABBRS);
const VALID_HOUSING_SET = new Set(HOUSING_OPTIONS);
const VALID_LABOUR_SET = new Set(LABOUR_OPTIONS);
const HOUSING_OPT_BY_ID = new Map(CIVICS.housing.options.map((o) => [o.id, o]));
const LABOUR_OPT_BY_ID = new Map(CIVICS.labour.options.map((o) => [o.id, o]));

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

function resolveParamMap(params) {
  if (!params) return paramValues(PARAMS_V3);
  if (typeof params.fed_tax_wt_labor === "number") return params;
  return paramValues(params);
}

/** Clamp and snap a relative state combined tax delta onto STATE_TAX_DELTA_RANGE. */
function snapTaxDelta(rawVal) {
  if (typeof rawVal !== "number" || !Number.isFinite(rawVal)) {
    return STATE_TAX_DELTA_RANGE.default;
  }
  const clamped = clamp(rawVal, STATE_TAX_DELTA_RANGE.min, STATE_TAX_DELTA_RANGE.max);
  const rawStep = Math.round((clamped - STATE_TAX_DELTA_RANGE.min) / STATE_TAX_DELTA_RANGE.step);
  const stepIdx = clamp(rawStep, 0, STATE_TAX_DELTA_RANGE.maxStep);
  if (stepIdx === STATE_TAX_DELTA_RANGE.defaultStep) return 0;
  const snapped = Number((STATE_TAX_DELTA_RANGE.min + stepIdx * STATE_TAX_DELTA_RANGE.step).toFixed(2));
  return snapped === 0 ? 0 : snapped;
}

/** Return an all-zero StateAgg representing zero active state overrides. */
export function zeroStateAgg() {
  return {
    dTaxLabor: 0,
    dTaxCorp: 0,
    dTaxCons: 0,
    dHousingOmega: 0,
    dHousingShelter: 0,
    dHousingSup: 0,
    dHousingShortage: 0,
    dHousingLock: 0,
    dLabourOmega: 0,
    dNairu: 0,
    dWageComp: 0,
    overriddenCount: 0,
    overriddenGdpShare: 0,
    isEmpty: true,
  };
}

/** Resolve scalar Housing civic targets from PARAMS_V3 for a given HousingCivic option ID. */
export function resolveHousingCivicTargets(housingId, params = PARAMS_V3) {
  const p = resolveParamMap(params);
  const opt = HOUSING_OPT_BY_ID.get(housingId) ?? HOUSING_OPT_BY_ID.get(DEFAULT_HOUSING_CIVIC);
  const isFreeze = opt.id === "rent_freeze_alloc";
  return {
    id: opt.id,
    omega: p[opt.omegaKey],
    shelter: p[opt.shelterKey],
    sup: p[opt.supplyKey],
    rentCapBite: isFreeze ? p.housing_rent_cap_bite : 0,
    shortage: isFreeze ? p.housing_shortage_freeze : 0,
    lock: isFreeze ? p.housing_lock_freeze : 0,
  };
}

/** Resolve scalar Labour civic targets from PARAMS_V3 for a given LabourCivic option ID. */
export function resolveLabourCivicTargets(labourId, params = PARAMS_V3) {
  const p = resolveParamMap(params);
  const opt = LABOUR_OPT_BY_ID.get(labourId) ?? LABOUR_OPT_BY_ID.get(DEFAULT_LABOUR_CIVIC);
  return {
    id: opt.id,
    omega: p[opt.omegaKey],
    nairu: p[opt.nairuKey],
    comp: p[opt.compKey],
  };
}

/**
 * Validate and canonicalize per-state policy overrides against the frozen 49-state
 * CONUS+DC table (explicitly rejecting off-map AK/HI and unknown codes).
 * Clamps/snaps `taxDelta` onto STATE_TAX_DELTA_RANGE and omits neutral entries.
 *
 * @param {Record<string, import("./types.js").StatePolicyOverride>|Map<string, any>|null|undefined} raw
 * @returns {Record<string, { taxDelta: number, housing: string|null, labour: string|null }>}
 */
export function normalizeStateOverrides(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  const isMap = raw instanceof Map;

  for (let i = 0; i < STATE_ABBRS.length; i++) {
    const abbr = STATE_ABBRS[i];
    const entry = isMap
      ? (raw.has(abbr) ? raw.get(abbr) : null)
      : (Object.hasOwn(raw, abbr) ? raw[abbr] : null);
    if (!entry || typeof entry !== "object") continue;

    const taxDelta = snapTaxDelta(entry.taxDelta);
    const housing = typeof entry.housing === "string" && VALID_HOUSING_SET.has(entry.housing)
      ? entry.housing
      : null;
    const labour = typeof entry.labour === "string" && VALID_LABOUR_SET.has(entry.labour)
      ? entry.labour
      : null;

    if (taxDelta === 0 && housing === null && labour === null) continue;
    out[abbr] = { taxDelta, housing, labour };
  }
  return out;
}

/**
 * Resolve one state's effective 3-control policy by overlaying its override (if any)
 * onto the national PolicyPackage. Rejects off-map/unknown abbreviations back to national.
 */
export function resolveEffectiveStatePolicy(abbr, stateOverrides, nationalPolicy) {
  const natHousing = nationalPolicy && VALID_HOUSING_SET.has(nationalPolicy.housing)
    ? nationalPolicy.housing
    : DEFAULT_HOUSING_CIVIC;
  const natLabour = nationalPolicy && VALID_LABOUR_SET.has(nationalPolicy.labour)
    ? nationalPolicy.labour
    : DEFAULT_LABOUR_CIVIC;

  const validAbbr = typeof abbr === "string" && VALID_STATE_SET.has(abbr);
  let rawOv = null;
  if (validAbbr && stateOverrides && typeof stateOverrides === "object") {
    rawOv = stateOverrides instanceof Map
      ? (stateOverrides.has(abbr) ? stateOverrides.get(abbr) : null)
      : (Object.hasOwn(stateOverrides, abbr) ? stateOverrides[abbr] : null);
  }

  const taxDelta = rawOv && typeof rawOv === "object" ? snapTaxDelta(rawOv.taxDelta) : 0;
  const housingOverride = rawOv && typeof rawOv.housing === "string" && VALID_HOUSING_SET.has(rawOv.housing)
    ? rawOv.housing
    : null;
  const labourOverride = rawOv && typeof rawOv.labour === "string" && VALID_LABOUR_SET.has(rawOv.labour)
    ? rawOv.labour
    : null;

  const hasOverride = taxDelta !== 0 || housingOverride !== null || labourOverride !== null;
  return {
    abbr: validAbbr ? abbr : "",
    taxDelta,
    housing: housingOverride ?? natHousing,
    labour: labourOverride ?? natLabour,
    housingOverride,
    labourOverride,
    hasOverride,
  };
}

/**
 * Compute GDP-weighted national incentive deltas across overridden CONUS+DC states.
 * Strictly returns all zeros when `stateOverrides` is empty (preserving exact 0.0 v0.2 identity).
 * State tax wedges shift national work/investment/consumption incentives only; Federal Treasury
 * revenues, outlays, and debt remain strictly federal (states auto-balance operating budgets).
 *
 * @param {import("./types.js").BaselineData} baseline
 * @param {Record<string, import("./types.js").StatePolicyOverride>|null|undefined} stateOverrides
 * @param {import("./types.js").PolicyPackage|null|undefined} nationalPolicy
 * @param {object} [params=PARAMS_V3]
 */
export function aggregateStateOverrides(baseline, stateOverrides, nationalPolicy, params = PARAMS_V3) {
  const ovMap = normalizeStateOverrides(stateOverrides);
  const abbrs = Object.keys(ovMap);
  if (abbrs.length === 0 || !baseline || !baseline.regional) {
    return zeroStateAgg();
  }

  const p = resolveParamMap(params);
  const reg = baseline.regional;
  const gdp0 = Math.max(EPS, baseline.gdp0);
  const natHousingId = nationalPolicy && VALID_HOUSING_SET.has(nationalPolicy.housing)
    ? nationalPolicy.housing
    : DEFAULT_HOUSING_CIVIC;
  const natLabourId = nationalPolicy && VALID_LABOUR_SET.has(nationalPolicy.labour)
    ? nationalPolicy.labour
    : DEFAULT_LABOUR_CIVIC;
  const natH = resolveHousingCivicTargets(natHousingId, p);
  const natL = resolveLabourCivicTargets(natLabourId, p);

  let dTaxLabor = 0;
  let dTaxCorp = 0;
  let dTaxCons = 0;
  let dHousingOmega = 0;
  let dHousingShelter = 0;
  let dHousingSup = 0;
  let dHousingShortage = 0;
  let dHousingLock = 0;
  let dLabourOmega = 0;
  let dNairu = 0;
  let dWageComp = 0;
  let overriddenCount = 0;
  let overriddenGdpShare = 0;

  for (let i = 0; i < abbrs.length; i++) {
    const abbr = abbrs[i];
    const s = reg.stateByAbbr.get(abbr);
    if (s == null) continue;
    const ov = ovMap[abbr];
    const w = reg.stateGdp0[s] / gdp0;
    overriddenCount += 1;
    overriddenGdpShare += w;

    if (ov.taxDelta !== 0) {
      dTaxLabor += w * ov.taxDelta * p.fed_tax_wt_labor;
      dTaxCorp += w * ov.taxDelta * p.fed_tax_wt_corp;
      dTaxCons += w * ov.taxDelta * p.fed_tax_wt_cons;
    }
    if (ov.housing !== null) {
      const stH = resolveHousingCivicTargets(ov.housing, p);
      dHousingOmega += w * (stH.omega - natH.omega);
      dHousingShelter += w * (stH.shelter - natH.shelter);
      dHousingSup += w * (stH.sup - natH.sup);
      dHousingShortage += w * (stH.shortage - natH.shortage);
      dHousingLock += w * (stH.lock - natH.lock);
    }
    if (ov.labour !== null) {
      const stL = resolveLabourCivicTargets(ov.labour, p);
      dLabourOmega += w * (stL.omega - natL.omega);
      dNairu += w * (stL.nairu - natL.nairu);
      dWageComp += w * (stL.comp - natL.comp);
    }
  }

  if (overriddenCount === 0) return zeroStateAgg();

  return {
    dTaxLabor,
    dTaxCorp,
    dTaxCons,
    dHousingOmega,
    dHousingShelter,
    dHousingSup,
    dHousingShortage,
    dHousingLock,
    dLabourOmega,
    dNairu,
    dWageComp,
    overriddenCount,
    overriddenGdpShare,
    isEmpty: false,
  };
}

/**
 * Step per-state business competitiveness stock (half-life `fed_cap_halflife_yr`),
 * smooth municipal financing spreads (`fed_muni_spread_slope`, `fed_muni_stress_thresh`),
 * zero-GDP-weighted centered capital reallocation shift (clamped to `+-fed_cap_clamp`),
 * household net-of-tax take-home log wedges, and per-state housing/labour targets.
 *
 * When `stateOverrides` is empty, every federalism shift is strictly 0.0 (`isActive: false`).
 *
 * @param {import("./types.js").BaselineData} baseline
 * @param {Record<string, import("./types.js").StatePolicyOverride>|null|undefined} stateOverrides
 * @param {Float64Array|null|undefined} prevK
 * @param {import("./types.js").PolicyPackage|null|undefined} nationalPolicy
 * @param {object} [params=PARAMS_V3]
 * @param {object} [opts={}] - `{ dt = 1, prevStateGdpVsSq = null }`
 */
export function stepStateCompetitiveness(
  baseline,
  stateOverrides,
  prevK,
  nationalPolicy,
  params = PARAMS_V3,
  opts = {},
) {
  const reg = baseline.regional;
  const { nStates, nStateUnits } = reg;
  const p = resolveParamMap(params);
  const ovMap = normalizeStateOverrides(stateOverrides);
  const overriddenAbbrs = Object.keys(ovMap);
  const isActive = overriddenAbbrs.length > 0;

  const natHousingId = nationalPolicy && VALID_HOUSING_SET.has(nationalPolicy.housing)
    ? nationalPolicy.housing
    : DEFAULT_HOUSING_CIVIC;
  const natLabourId = nationalPolicy && VALID_LABOUR_SET.has(nationalPolicy.labour)
    ? nationalPolicy.labour
    : DEFAULT_LABOUR_CIVIC;
  const natH = resolveHousingCivicTargets(natHousingId, p);
  const natL = resolveLabourCivicTargets(natLabourId, p);

  const kStock = new Float64Array(nStateUnits);
  const kCentered = new Float64Array(nStateUnits);
  const muniSpread = new Float64Array(nStateUnits);
  const taxDelta = new Float64Array(nStateUnits);
  const dTauL = new Float64Array(nStateUnits);
  const dTauK = new Float64Array(nStateUnits);
  const dTauC = new Float64Array(nStateUnits);
  const taxMigLog = new Float64Array(nStateUnits);
  const housingSup = new Float64Array(nStateUnits);
  const housingRentCapBite = new Float64Array(nStateUnits);
  const housingShortage = new Float64Array(nStateUnits);
  const housingLock = new Float64Array(nStateUnits);
  const labourNairuDelta = new Float64Array(nStateUnits);
  const labourOmegaRel = new Float64Array(nStateUnits);

  housingSup.fill(natH.sup);
  housingRentCapBite.fill(natH.rentCapBite);
  housingShortage.fill(natH.shortage);
  housingLock.fill(natH.lock);
  labourOmegaRel.fill(1);

  const statePolicies = new Array(nStates);
  if (!isActive) {
    for (let s = 0; s < nStates; s++) {
      statePolicies[s] = resolveEffectiveStatePolicy(reg.stateMeta[s].abbr, null, nationalPolicy);
    }
    return {
      isActive: false,
      overriddenCount: 0,
      overriddenAbbrs,
      kStock,
      kCentered,
      muniSpread,
      taxDelta,
      dTauL,
      dTauK,
      dTauC,
      taxMigLog,
      housingSup,
      housingRentCapBite,
      housingShortage,
      housingLock,
      labourNairuDelta,
      labourOmegaRel,
      statePolicies,
    };
  }

  const gdp0 = Math.max(EPS, baseline.gdp0);
  const stepYr = typeof opts?.dt === "number" && Number.isFinite(opts.dt) && opts.dt >= 0 ? opts.dt : 1;
  const rhoK = stepYr > 0 ? 1 - Math.pow(2, -stepYr / Math.max(EPS, p.fed_cap_halflife_yr)) : 0;
  const baseRates = baseline.macro?.baseline_2025?.combined_rates;
  const baseLabor = typeof nationalPolicy?.labor_tax === "number" && Number.isFinite(nationalPolicy.labor_tax)
    ? nationalPolicy.labor_tax
    : (baseRates?.labor_tax ?? 0);
  const baseCons = typeof nationalPolicy?.consumption_tax === "number" && Number.isFinite(nationalPolicy.consumption_tax)
    ? nationalPolicy.consumption_tax
    : (baseRates?.consumption_tax ?? 0);
  const prevGdpVsSq = opts?.prevStateGdpVsSq || null;

  // Compute previous GDP-weighted mean of kStock for standalone muni-spread fallback.
  let prevKMean = 0;
  if (prevK && prevK.length >= nStateUnits) {
    for (let u = 0; u < nStateUnits; u++) {
      prevKMean += (reg.stateGdp0[u] / gdp0) * prevK[u];
    }
  }

  let kMean = 0;
  for (let u = 0; u < nStateUnits; u++) {
    const isMapped = u < nStates;
    const abbr = isMapped ? reg.stateMeta[u].abbr : "";
    const eff = isMapped
      ? resolveEffectiveStatePolicy(abbr, ovMap, nationalPolicy)
      : resolveEffectiveStatePolicy("", null, nationalPolicy);
    if (isMapped) statePolicies[u] = eff;

    const prevVal = prevK && u < prevK.length ? prevK[u] : 0;
    const td = eff.taxDelta;
    taxDelta[u] = td;
    const dl = td * p.fed_tax_wt_labor;
    const dk = td * p.fed_tax_wt_corp;
    const dc = td * p.fed_tax_wt_cons;
    dTauL[u] = dl;
    dTauK[u] = dk;
    dTauC[u] = dc;

    if (td !== 0) {
      // Auto-balanced state budgets fund local public services that partially offset household tax wedges
      // (Fajgelbaum et al. (2019), REStud 86(1) valuation via fed_cap_pub_offset).
      const netServiceMult = Math.max(0, 1 - p.fed_cap_pub_offset);
      const keepNum = Math.max(EPS, 1 - baseLabor - dl * netServiceMult);
      const keepDen = Math.max(EPS, 1 - baseLabor);
      const consNum = Math.max(EPS, 1 + baseCons);
      const consDen = Math.max(EPS, 1 + baseCons + dc * netServiceMult);
      taxMigLog[u] = Math.log(Math.max(EPS, (keepNum / keepDen) * (consNum / consDen)));
    }

    const stH = eff.housingOverride !== null ? resolveHousingCivicTargets(eff.housing, p) : natH;
    const stL = eff.labourOverride !== null ? resolveLabourCivicTargets(eff.labour, p) : natL;
    housingSup[u] = stH.sup;
    housingRentCapBite[u] = stH.rentCapBite;
    housingShortage[u] = stH.shortage;
    housingLock[u] = stH.lock;
    labourNairuDelta[u] = stL.nairu - natL.nairu;
    labourOmegaRel[u] = stL.omega / Math.max(EPS, natL.omega);

    let muni = 0;
    if (eff.hasOverride) {
      // Non-circular structural tax-base erosion (capped by prevK - prevKMean, or bounded prevGdpVsSq if prevK absent).
      const structErosion = Math.max(0, -(prevVal - prevKMean));
      const erosion = prevK && prevK.length >= nStateUnits
        ? structErosion
        : (prevGdpVsSq && u < prevGdpVsSq.length ? Math.max(0, -prevGdpVsSq[u]) : structErosion);
      const excessStress = Math.max(0, erosion - p.fed_muni_stress_thresh);
      muni = p.fed_muni_spread_slope * excessStress;
    }
    muniSpread[u] = muni;

    const dLnOmegaCiv = Math.log(stH.omega / Math.max(EPS, natH.omega))
      + Math.log(stL.omega / Math.max(EPS, natL.omega));
    const zK = -p.fed_cap_tax_elas * (1 - p.fed_cap_pub_offset) * td
      + p.fed_cap_civic_wt * dLnOmegaCiv
      - muni;
    const nextK = prevVal + rhoK * (zK - prevVal);
    kStock[u] = nextK;
    kMean += (reg.stateGdp0[u] / gdp0) * nextK;
  }

  // Center around GDP-weighted national mean and clamp symmetrically to +-fed_cap_clamp.
  const capLim = p.fed_cap_clamp;
  let clampedMean = 0;
  for (let u = 0; u < nStateUnits; u++) {
    const cVal = clamp(kStock[u] - kMean, -capLim, capLim);
    kCentered[u] = cVal;
    clampedMean += (reg.stateGdp0[u] / gdp0) * cVal;
  }
  if (Math.abs(clampedMean) > EPS) {
    for (let u = 0; u < nStateUnits; u++) {
      kCentered[u] = clamp(kCentered[u] - clampedMean, -capLim, capLim);
    }
  }

  return {
    isActive: true,
    overriddenCount: overriddenAbbrs.length,
    overriddenAbbrs,
    kStock,
    kCentered,
    muniSpread,
    taxDelta,
    dTauL,
    dTauK,
    dTauC,
    taxMigLog,
    housingSup,
    housingRentCapBite,
    housingShortage,
    housingLock,
    labourNairuDelta,
    labourOmegaRel,
    statePolicies,
  };
}

/**
 * Blend any per-state scalar array (indexed by stateIdx) or abbr-keyed record onto a CBSA
 * using its mapped footprint-cell state shares (`baseline.regional.cityStateShares`), so
 * cross-state metros (NY-NJ, DC-VA-MD-WV, KC MO-KS) inherit overrides proportionally across
 * all their mapped states. Falls back to `cityMeta[cityIdx].stateIdx` when shares are absent.
 *
 * @param {import("./types.js").BaselineData} baseline
 * @param {number} cityIdx
 * @param {Float64Array|Array<number>|Record<string, number>} stateValues
 * @returns {number}
 */
export function blendMetroStateOverride(baseline, cityIdx, stateValues) {
  if (!baseline || !baseline.regional || stateValues == null) return 0;
  const reg = baseline.regional;
  const isIndexed = ArrayBuffer.isView(stateValues) || Array.isArray(stateValues);
  const shares = reg.cityStateShares?.[cityIdx];

  if (Array.isArray(shares) && shares.length > 0) {
    let acc = 0;
    for (let k = 0; k < shares.length; k++) {
      const entry = shares[k];
      const val = isIndexed ? stateValues[entry.stateIdx] : stateValues[entry.abbr];
      if (typeof val === "number" && Number.isFinite(val)) {
        acc += entry.share * val;
      }
    }
    return acc;
  }

  const meta = reg.cityMeta?.[cityIdx];
  if (!meta) return 0;
  const fallbackVal = isIndexed
    ? (meta.stateIdx >= 0 ? stateValues[meta.stateIdx] : 0)
    : (meta.states?.[0] ? stateValues[meta.states[0]] : 0);
  return typeof fallbackVal === "number" && Number.isFinite(fallbackVal) ? fallbackVal : 0;
}
