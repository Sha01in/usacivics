// Shift-share regional incidence, FAF5 mean-zero trade tilt, State-by-State Federalism
// (Pass 1 interstate capital reallocation + Pass 2 household tax/housing migration),
// geographic housing supply elasticity, zero-sum Rosen-Roback domestic migration,
// AK/HI display split, regional micro indicators, city yield projection, and fast hex-grid lenses.
// Pure DOM-free ES module (imports nothing outside web/js/sim/).

import { SECTOR_KEYS, SECTOR_INDEX } from "./types.js";
import { PARAMS_V3, CIVICS, paramValues } from "./params.js";
import {
  YIELD_NULL_FOOD,
  YIELD_NULL_PRODUCTION,
  YIELD_NULL_GOLD,
  YIELD_NULL_SCIENCE,
  YIELD_NULL_CULTURE,
} from "./baseline.js";
import {
  normalizeStateOverrides,
  stepStateCompetitiveness,
  blendMetroStateOverride,
} from "./federalism.js";

const N_SECTORS = SECTOR_KEYS.length;
const MAX_TILT_ABS = 0.5; // uniform per-sector cap keeping (1 + tilt) >= 0.5 while preserving zero-sum exactness
const TOP_N = 5;
const EPS = 1e-12;
const MIG_SHORTAGE_WAITLIST_WT = 0.15; // Carbon #85 §3.8: in-migration into price-capped cities intensifies local waitlists
const CONSTRUCTION_IDX = SECTOR_INDEX.construction;
const GOVERNMENT_IDX = SECTOR_INDEX.government;

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

function resolveParamMap(params) {
  if (!params) return paramValues(PARAMS_V3);
  if (typeof params.mig_income_elas === "number") return params;
  return paramValues(params);
}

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

function resolvePriceControlParams(turnState, p) {
  let chiPc = typeof turnState?.chiPc === "number" && Number.isFinite(turnState.chiPc) ? turnState.chiPc : null;
  let betaCtrl = typeof turnState?.betaCtrl === "number" && Number.isFinite(turnState.betaCtrl) ? turnState.betaCtrl : null;
  if (chiPc === null || betaCtrl === null) {
    const pricesId = turnState?.policy?.prices;
    const opt = pricesId ? CIVICS.prices.options.find((o) => o.id === pricesId) : null;
    if (chiPc === null) chiPc = opt ? p[opt.chiKey] : 0;
    if (betaCtrl === null) betaCtrl = opt ? p[opt.betaKey] : 0;
  }
  return { chiPc, betaCtrl };
}

function resolveLPotRaw(turnState, baseline, popHat, uNat) {
  if (typeof turnState?.lPotRaw === "number" && Number.isFinite(turnState.lPotRaw) && turnState.lPotRaw > 0) {
    return turnState.lPotRaw;
  }
  if (typeof turnState?.employed === "number" && Number.isFinite(turnState.employed) && baseline.employed0 > 0) {
    const empHat = turnState.employed / baseline.employed0;
    const empRateRatio = (1 - uNat) / Math.max(EPS, 1 - baseline.unemp0);
    return Math.max(EPS, empHat / Math.max(EPS, empRateRatio));
  }
  return popHat;
}

/**
 * Derive per-sector signed log trade shock vector driving the mean-zero FAF5 regional tilt.
 */
function resolveLogTradeShock(baseline, turnState, p, out) {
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

  if (Math.abs(tariffRate - baseTariff) < EPS) {
    out.fill(0);
    return out;
  }

  const pt = p.tariff_passthrough;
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
 * Zero-sum population-weighted centering with uniform cap scaling so BOTH
 *   sum_i(popNat[i] * rateOut[i]) === 0   AND   |rateOut[i]| <= rateCap
 * hold identically across every unit.
 */
function centerAndCapMigration(rawRates, popNat, targetPopSum, rateCap, rateOut, migOut, popOut) {
  const n = rawRates.length;
  let natSum = 0;
  let maxPopIdx = 0;
  for (let i = 0; i < n; i++) {
    if (popNat[i] > 0) {
      natSum += popNat[i];
      if (popNat[i] > popNat[maxPopIdx]) maxPopIdx = i;
    }
  }
  // Eliminate multi-turn IEEE-754 summation drift before centering so sum(popNat) === targetPopSum.
  if (natSum > EPS && targetPopSum > EPS && Math.abs(natSum - targetPopSum) > 0) {
    const popScale = targetPopSum / natSum;
    for (let i = 0; i < n; i++) popNat[i] *= popScale;
    natSum = targetPopSum;
  }

  let num = 0;
  for (let i = 0; i < n; i++) {
    if (popNat[i] > 0) num += popNat[i] * rawRates[i];
  }
  const mean = natSum > 0 ? num / natSum : 0;

  let maxAbs = 0;
  for (let i = 0; i < n; i++) {
    const centered = popNat[i] > 0 ? rawRates[i] - mean : 0;
    rateOut[i] = centered;
    const a = Math.abs(centered);
    if (a > maxAbs) maxAbs = a;
  }

  const maxAllowed = Math.min(rateCap, 0.45);
  const scale = maxAbs > maxAllowed && maxAbs > 0 ? maxAllowed / maxAbs : 1;
  let migSum = 0;
  let popSum = 0;
  for (let i = 0; i < n; i++) {
    const r = rateOut[i] * scale;
    const dm = popNat[i] * r;
    const pNew = Math.max(0, popNat[i] + dm);
    rateOut[i] = r;
    migOut[i] = dm;
    popOut[i] = pNew;
    migSum += dm;
    popSum += pNew;
  }
  // Absorb sub-person floating-point summation dust on the largest unit to keep < 1e-8 identity.
  if (natSum > EPS && popNat[maxPopIdx] > EPS) {
    migOut[maxPopIdx] -= migSum;
    popOut[maxPopIdx] += (targetPopSum - popSum);
  }
}

/**
 * Compute single-path regional state (50 state units + 524 CBSAs + rural aggregate) for one turn,
 * incorporating shift-share, FAF5 trade tilt, State-by-State Federalism Pass 1/2, geographic
 * housing supply elasticity, zero-sum domestic migration, labor-share GDP feedback, and regional
 * micro indicators (unemployment, employment, income, rent, home value, rent burden, shortage).
 */
function computeSinglePath(baseline, turnState, prevPath, p, stateOverrides = null, prevStateGdpVsSq = null) {
  const reg = baseline.regional;
  const {
    nStates,
    nStateUnits,
    nCities,
    stateSectorGdp0,
    stateTradeTiltWeight,
    citySectorGdp0,
    cityTradeTiltWeight,
  } = reg;

  const turn = turnState?.turn ?? 0;
  const popHat = getPopHat(turnState, baseline);
  const shortageNat = getShortageIndex(turnState);
  const natHousShortageInTurn = typeof turnState?.housingShortage === "number" && Number.isFinite(turnState.housingShortage)
    ? Math.max(0, turnState.housingShortage)
    : 0;
  const rawPcShortage = shortageNat - natHousShortageInTurn;
  const pcShortageNat = rawPcShortage > EPS ? rawPcShortage : 0;
  const sectorEmpHats = getSectorEmpHats(turnState, baseline);
  const effHats = new Float64Array(N_SECTORS);
  const logShock = new Float64Array(N_SECTORS);
  const nationalGdp = resolveNormalizedSectorHats(baseline, turnState, effHats);
  resolveLogTradeShock(baseline, turnState, p, logShock);

  const { chiPc, betaCtrl } = resolvePriceControlParams(turnState, p);
  const repressedGap = typeof turnState?.repressedGap === "number" && Number.isFinite(turnState.repressedGap)
    ? clamp(turnState.repressedGap, 0, 1)
    : 0;
  const uNat = typeof turnState?.unemployment === "number" && Number.isFinite(turnState.unemployment)
    ? turnState.unemployment
    : baseline.unemp0;
  const paperMed = typeof turnState?.paperMed === "number" && Number.isFinite(turnState.paperMed) && turnState.paperMed > 0
    ? turnState.paperMed
    : 1;
  const mac0 = baseline.macro?.baseline_2025?.macro || {};
  const realRate0 = typeof mac0.real_neutral_rate === "number" ? mac0.real_neutral_rate : 0.021;
  const realRate10y = typeof turnState?.realRate10y === "number" && Number.isFinite(turnState.realRate10y)
    ? turnState.realRate10y
    : realRate0;
  const theta0 = p.soe_target_private;
  const thetaSoe = typeof turnState?.thetaSoe === "number" && Number.isFinite(turnState.thetaSoe)
    ? turnState.thetaSoe
    : theta0;
  const gdpHatNat = nationalGdp / Math.max(EPS, baseline.gdp0);
  const lPotRaw = resolveLPotRaw(turnState, baseline, popHat, uNat);

  const statePop = new Float64Array(nStateUnits);
  const stateNetMig = new Float64Array(nStateUnits);
  const stateNetMigRate = new Float64Array(nStateUnits);
  const stateCumMigRate = new Float64Array(nStateUnits);
  const cityPop = new Float64Array(nCities);
  const cityNetMig = new Float64Array(nCities);
  const cityNetMigRate = new Float64Array(nCities);
  const cityCumMigRate = new Float64Array(nCities);
  const stateSectorGdp = new Float64Array(nStateUnits * N_SECTORS);
  const citySectorGdp = new Float64Array(nCities * N_SECTORS);
  const stateGdp = new Float64Array(nStateUnits);
  const cityGdp = new Float64Array(nCities);
  const stateGdpHat = new Float64Array(nStateUnits);
  const cityGdpHat = new Float64Array(nCities);
  const stateGrowth = new Float64Array(nStateUnits);
  const cityGrowth = new Float64Array(nCities);
  const stateUnemp = new Float64Array(nStateUnits);
  const cityUnemp = new Float64Array(nCities);
  const stateEmp = new Float64Array(nStateUnits);
  const cityEmp = new Float64Array(nCities);
  const stateMedInc = new Float64Array(nStateUnits);
  const cityMedInc = new Float64Array(nCities);
  const stateMedRent = new Float64Array(nStateUnits);
  const cityMedRent = new Float64Array(nCities);
  const stateHomeVal = new Float64Array(nStateUnits);
  const cityHomeVal = new Float64Array(nCities);
  const stateRentBurden = new Float64Array(nStateUnits);
  const cityRentBurden = new Float64Array(nCities);
  const stateShortage = new Float64Array(nStateUnits);
  const cityShortage = new Float64Array(nCities);

  // --- Turn 0 exact baseline identity (zero drift from shipped states.json / cities.json) ---
  if (turn === 0) {
    const fed0 = stepStateCompetitiveness(baseline, stateOverrides, null, turnState?.policy ?? null, p, { dt: 0 });
    statePop.set(reg.statePop0);
    cityPop.set(reg.cityPop0);
    stateSectorGdp.set(reg.stateSectorGdp0);
    citySectorGdp.set(reg.citySectorGdp0);
    stateGdp.set(reg.stateGdp0);
    cityGdp.set(reg.cityGdp0);
    stateGdpHat.fill(1);
    cityGdpHat.fill(1);
    stateUnemp.set(reg.stateUnemp0);
    cityUnemp.set(reg.cityUnemp0);
    stateEmp.set(reg.stateEmp0);
    cityEmp.set(reg.cityEmp0);
    stateMedInc.set(reg.stateMedianIncome0);
    cityMedInc.set(reg.cityMedianIncome0);
    stateMedRent.set(reg.stateMedianRent0);
    cityMedRent.set(reg.cityMedianRent0);
    stateHomeVal.set(reg.stateHomeValue0);
    cityHomeVal.set(reg.cityHomeValue0);
    stateRentBurden.set(reg.stateRentBurden0);
    cityRentBurden.set(reg.cityRentBurden0);

    return {
      turn: 0,
      popHat: 1,
      nationalGdp,
      gdpHatNat: 1,
      sectorEmpHats,
      chiPc: 0,
      betaCtrl: 0,
      repressedGap: 0,
      natRentBurden: baseline.rentBurden0,
      natMedInc: baseline.medianIncome0,
      natMedRent: baseline.medianRent0,
      natHomeVal: baseline.homeValue0,
      ruralPop: reg.ruralPop0,
      ruralNetMig: 0,
      ruralNetMigRate: 0,
      statePop,
      stateNetMig,
      stateNetMigRate,
      stateCumMigRate,
      cityPop,
      cityNetMig,
      cityNetMigRate,
      cityCumMigRate,
      stateSectorGdp,
      citySectorGdp,
      stateGdp,
      cityGdp,
      stateGdpHat,
      cityGdpHat,
      stateGrowth,
      cityGrowth,
      stateUnemp,
      cityUnemp,
      stateEmp,
      cityEmp,
      stateMedInc,
      cityMedInc,
      stateMedRent,
      cityMedRent,
      stateHomeVal,
      cityHomeVal,
      stateRentBurden,
      cityRentBurden,
      stateShortage,
      cityShortage,
      stateKStock: fed0.kStock,
      stateKCentered: fed0.kCentered,
      stateMuniSpread: fed0.muniSpread,
      stateHousSup: new Float64Array(nStateUnits),
      stateHousCap: new Float64Array(nStateUnits),
      stateHousShort: new Float64Array(nStateUnits),
      stateHousLock: new Float64Array(nStateUnits),
      stateLabNairuDelta: new Float64Array(nStateUnits),
      fedActive: fed0.isActive,
      fedOverriddenCount: fed0.overriddenCount,
      fedOverriddenAbbrs: fed0.overriddenAbbrs,
      statePolicies: fed0.statePolicies,
    };
  }

  // --- Federalism competitiveness & smooth per-state Housing/Labour civic transitions ---
  const stepYr = prevPath ? 1 : Math.max(1, turn);
  const fed = stepStateCompetitiveness(
    baseline,
    stateOverrides,
    prevPath?.stateKStock ?? null,
    turnState?.policy ?? null,
    p,
    { dt: stepYr, prevStateGdpVsSq },
  );

  const housStep = 1 - Math.pow(2, -stepYr / Math.max(EPS, p.housing_halflife_yr));
  const labStep = 1 - Math.pow(2, -stepYr / Math.max(EPS, p.labour_halflife_yr));
  const stateHousSup = new Float64Array(nStateUnits);
  const stateHousCap = new Float64Array(nStateUnits);
  const stateHousShort = new Float64Array(nStateUnits);
  const stateHousLock = new Float64Array(nStateUnits);
  const stateLabNairuDelta = new Float64Array(nStateUnits);
  const prevHousSup = prevPath?.stateHousSup || null;
  const prevHousCap = prevPath?.stateHousCap || null;
  const prevHousShort = prevPath?.stateHousShort || null;
  const prevHousLock = prevPath?.stateHousLock || null;
  const prevLabNairu = prevPath?.stateLabNairuDelta || null;

  let hasHousingShift = false;
  let hasLabDelta = false;
  for (let u = 0; u < nStateUnits; u++) {
    const pSup = prevHousSup ? prevHousSup[u] : 0;
    const pCap = prevHousCap ? prevHousCap[u] : 0;
    const pSh = prevHousShort ? prevHousShort[u] : 0;
    const pLk = prevHousLock ? prevHousLock[u] : 0;
    const pLb = prevLabNairu ? prevLabNairu[u] : 0;

    const sup = pSup + housStep * (fed.housingSup[u] - pSup);
    const cap = pCap + housStep * (fed.housingRentCapBite[u] - pCap);
    const sh = pSh + housStep * (fed.housingShortage[u] - pSh);
    const lk = pLk + housStep * (fed.housingLock[u] - pLk);
    const lb = pLb + labStep * (fed.labourNairuDelta[u] - pLb);

    stateHousSup[u] = sup;
    stateHousCap[u] = cap;
    stateHousShort[u] = sh;
    stateHousLock[u] = lk;
    stateLabNairuDelta[u] = lb;

    if (sup !== 0 || cap !== 0 || sh !== 0 || lk !== 0) hasHousingShift = true;
    if (lb !== 0) hasLabDelta = true;
  }

  // Cross-state metro blends over mapped footprint-cell state shares (NY-NJ, DC-VA-MD, KC MO-KS, etc.).
  const cityKCentered = fed.isActive ? new Float64Array(nCities) : null;
  const cityTaxMigLog = fed.isActive ? new Float64Array(nCities) : null;
  const cityHousSup = hasHousingShift ? new Float64Array(nCities) : null;
  const cityHousCap = hasHousingShift ? new Float64Array(nCities) : null;
  const cityHousShort = hasHousingShift ? new Float64Array(nCities) : null;
  const cityHousLock = hasHousingShift ? new Float64Array(nCities) : null;
  const cityLabNairuDelta = hasLabDelta ? new Float64Array(nCities) : null;

  if (fed.isActive) {
    const capLim = p.fed_cap_clamp;
    for (let c = 0; c < nCities; c++) {
      cityKCentered[c] = clamp(blendMetroStateOverride(baseline, c, fed.kCentered), -capLim, capLim);
      cityTaxMigLog[c] = blendMetroStateOverride(baseline, c, fed.taxMigLog);
    }
  }
  if (hasHousingShift) {
    for (let c = 0; c < nCities; c++) {
      cityHousSup[c] = blendMetroStateOverride(baseline, c, stateHousSup);
      cityHousCap[c] = blendMetroStateOverride(baseline, c, stateHousCap);
      cityHousShort[c] = blendMetroStateOverride(baseline, c, stateHousShort);
      cityHousLock[c] = blendMetroStateOverride(baseline, c, stateHousLock);
    }
  }
  if (hasLabDelta) {
    for (let c = 0; c < nCities; c++) {
      cityLabNairuDelta[c] = blendMetroStateOverride(baseline, c, stateLabNairuDelta);
    }
  }

  // --- Pass 1: Shift-share + mean-zero FAF5 trade-tilt + Federalism Pass 1 capital reallocation ---
  const stateGdpPre = new Float64Array(nStateUnits);
  const cityGdpPre = new Float64Array(nCities);
  const stateGdpShiftShare = fed.isActive ? new Float64Array(nStateUnits) : null;
  const cityGdpShiftShare = fed.isActive ? new Float64Array(nCities) : null;
  const citySectorShiftSum = fed.isActive ? new Float64Array(N_SECTORS) : null;
  const stateSectorPre = new Float64Array(nStateUnits * N_SECTORS);
  const citySectorPre = new Float64Array(nCities * N_SECTORS);

  for (let i = 0; i < N_SECTORS; i++) {
    const hat = effHats[i];
    const shock = logShock[i];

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
    const cEffShock = shock * cityTiltScale;

    if (!fed.isActive) {
      for (let u = 0; u < nStateUnits; u++) {
        const idx = u * N_SECTORS + i;
        const tilt = sEffShock !== 0 ? stateTradeTiltWeight[idx] * sEffShock : 0;
        const y = stateSectorGdp0[idx] * hat * (1 + tilt);
        stateSectorPre[idx] = y;
        stateGdpPre[u] += y;
      }
      for (let c = 0; c < nCities; c++) {
        const idx = c * N_SECTORS + i;
        const tilt = cEffShock !== 0 ? cityTradeTiltWeight[idx] * cEffShock : 0;
        const y = citySectorGdp0[idx] * hat * (1 + tilt);
        citySectorPre[idx] = y;
        cityGdpPre[c] += y;
      }
    } else {
      const muI = p.fed_cap_mob_base + baseline.sectorAlphaK[i];
      for (let u = 0; u < nStateUnits; u++) {
        const idx = u * N_SECTORS + i;
        const tilt = sEffShock !== 0 ? stateTradeTiltWeight[idx] * sEffShock : 0;
        const yBase = stateSectorGdp0[idx] * hat * (1 + tilt);
        stateGdpShiftShare[u] += yBase;
        const kShift = fed.kCentered[u];
        const y = kShift !== 0 ? yBase * Math.exp(muI * kShift) : yBase;
        stateSectorPre[idx] = y;
        stateGdpPre[u] += y;
      }
      let cShiftSecSum = 0;
      for (let c = 0; c < nCities; c++) {
        const idx = c * N_SECTORS + i;
        const tilt = cEffShock !== 0 ? cityTradeTiltWeight[idx] * cEffShock : 0;
        const yBase = citySectorGdp0[idx] * hat * (1 + tilt);
        cityGdpShiftShare[c] += yBase;
        cShiftSecSum += yBase;
        const kShift = cityKCentered[c];
        const y = kShift !== 0 ? yBase * Math.exp(muI * kShift) : yBase;
        citySectorPre[idx] = y;
        cityGdpPre[c] += y;
      }
      citySectorShiftSum[i] = cShiftSecSum;
    }
  }

  // --- Pass 2: Natural demographic step + zero-sum Rosen-Roback + Federalism household migration ---
  const statePopNat = new Float64Array(nStateUnits);
  const cityPopNat = new Float64Array(nCities);
  let ruralPopNat;
  let prevStateRb;
  let prevCityRb;
  let prevNatRb;

  if (prevPath) {
    const stepPopRatio = popHat / Math.max(EPS, prevPath.popHat);
    for (let u = 0; u < nStateUnits; u++) statePopNat[u] = prevPath.statePop[u] * stepPopRatio;
    for (let c = 0; c < nCities; c++) cityPopNat[c] = prevPath.cityPop[c] * stepPopRatio;
    ruralPopNat = prevPath.ruralPop * stepPopRatio;
    prevStateRb = prevPath.stateRentBurden;
    prevCityRb = prevPath.cityRentBurden;
    prevNatRb = prevPath.natRentBurden;
  } else {
    for (let u = 0; u < nStateUnits; u++) statePopNat[u] = reg.statePop0[u] * popHat;
    for (let c = 0; c < nCities; c++) cityPopNat[c] = reg.cityPop0[c] * popHat;
    ruralPopNat = reg.ruralPop0 * popHat;
    prevStateRb = reg.stateRentBurden0;
    prevCityRb = reg.cityRentBurden0;
    prevNatRb = baseline.rentBurden0;
  }

  const lockFactor = Math.max(0, 1 - p.mig_controls_lock * betaCtrl);
  const natGdpPcHat = gdpHatNat / Math.max(EPS, popHat);

  // National GDP-weighted housing waitlist shortage for centering (0 when no state uses rent_freeze_alloc).
  let natHousWaitlist = 0;
  if (hasHousingShift) {
    for (let u = 0; u < nStateUnits; u++) {
      if (stateHousShort[u] > 0) {
        natHousWaitlist += (reg.stateGdp0[u] / Math.max(EPS, baseline.gdp0))
          * stateHousShort[u]
          * reg.stateGeoElasticity[u];
      }
    }
  }
  const effNatShortage = hasHousingShift || natHousShortageInTurn > 0
    ? clamp(pcShortageNat + natHousWaitlist, 0, 1)
    : shortageNat;

  // 2a. States (49 mapped + AK_HI = 50 units)
  const stateMigRaw = new Float64Array(nStateUnits);
  let stateMigWeightedNum = 0;
  let stateMigWeightedDen = 0;
  for (let u = 0; u < nStateUnits; u++) {
    const g0 = reg.stateGdp0[u];
    let outPull;
    if (fed.isActive) {
      const gHatShift = g0 > 0 ? stateGdpShiftShare[u] / g0 : gdpHatNat;
      const relShift = Math.max(1e-6, gHatShift / Math.max(EPS, gdpHatNat));
      const fedCapRatio = stateGdpShiftShare[u] > EPS ? Math.max(1e-6, stateGdpPre[u] / stateGdpShiftShare[u]) : 1;
      outPull = p.mig_income_elas * (Math.log(relShift) + p.fed_mig_cap_pass * Math.log(fedCapRatio));
    } else {
      const gHatPre = g0 > 0 ? stateGdpPre[u] / g0 : gdpHatNat;
      const relOutPre = Math.max(1e-6, gHatPre / Math.max(EPS, gdpHatNat));
      outPull = p.mig_income_elas * Math.log(relOutPre);
    }
    const taxPull = fed.isActive ? p.fed_mig_tax_elas * fed.taxMigLog[u] : 0;
    const housShortU = hasHousingShift && stateHousShort[u] > 0
      ? stateHousShort[u] * reg.stateGeoElasticity[u]
      : 0;
    const shBase = pcShortageNat > 0 || housShortU > 0
      ? clamp(pcShortageNat * reg.statePriceCapWeight[u] + housShortU, 0, 1)
      : 0;
    const rawScore = outPull
      + taxPull
      - p.mig_rent_elas * (prevStateRb[u] - prevNatRb)
      - p.mig_shortage_elas * (shBase - effNatShortage);
    const lockU = hasHousingShift && stateHousLock[u] > 0
      ? Math.max(0.25, lockFactor * (1 - stateHousLock[u]))
      : lockFactor;
    const mRaw = lockU * clamp(rawScore, -p.mig_rate_cap, p.mig_rate_cap);
    stateMigRaw[u] = mRaw;
    if (u < nStates && statePopNat[u] > 0) {
      stateMigWeightedNum += statePopNat[u] * mRaw;
      stateMigWeightedDen += statePopNat[u];
    }
  }
  const targetNatPop = baseline.pop0 * popHat;
  centerAndCapMigration(stateMigRaw, statePopNat, targetNatPop, p.mig_rate_cap, stateNetMigRate, stateNetMig, statePop);

  // 2b. Cities (524 CBSAs) + 1 Non-CBSA Rural Aggregate (exact zero-sum across all 525 units)
  const nCityUnits = nCities + 1;
  const cityUnitMigRaw = new Float64Array(nCityUnits);
  const cityUnitPopNat = new Float64Array(nCityUnits);
  const cityUnitMigRate = new Float64Array(nCityUnits);
  const cityUnitNetMig = new Float64Array(nCityUnits);
  const cityUnitPop = new Float64Array(nCityUnits);

  for (let c = 0; c < nCities; c++) {
    const g0 = reg.cityGdp0[c];
    let outPull;
    if (fed.isActive) {
      const gHatShift = g0 > 0 ? cityGdpShiftShare[c] / g0 : gdpHatNat;
      const relShift = Math.max(1e-6, gHatShift / Math.max(EPS, gdpHatNat));
      const fedCapRatio = cityGdpShiftShare[c] > EPS ? Math.max(1e-6, cityGdpPre[c] / cityGdpShiftShare[c]) : 1;
      outPull = p.mig_income_elas * (Math.log(relShift) + p.fed_mig_cap_pass * Math.log(fedCapRatio));
    } else {
      const gHatPre = g0 > 0 ? cityGdpPre[c] / g0 : gdpHatNat;
      const relOutPre = Math.max(1e-6, gHatPre / Math.max(EPS, gdpHatNat));
      outPull = p.mig_income_elas * Math.log(relOutPre);
    }
    const taxPull = fed.isActive ? p.fed_mig_tax_elas * cityTaxMigLog[c] : 0;
    const housShortC = hasHousingShift && cityHousShort[c] > 0
      ? cityHousShort[c] * reg.cityGeoElasticity[c]
      : 0;
    const shBase = pcShortageNat > 0 || housShortC > 0
      ? clamp(pcShortageNat * reg.cityPriceCapWeight[c] + housShortC, 0, 1)
      : 0;
    const rawScore = outPull
      + taxPull
      - p.mig_rent_elas * (prevCityRb[c] - prevNatRb)
      - p.mig_shortage_elas * (shBase - effNatShortage);
    const lockC = hasHousingShift && cityHousLock[c] > 0
      ? Math.max(0.25, lockFactor * (1 - cityHousLock[c]))
      : lockFactor;
    cityUnitMigRaw[c] = lockC * clamp(rawScore, -p.mig_rate_cap, p.mig_rate_cap);
    cityUnitPopNat[c] = cityPopNat[c];
  }
  // Rural residual raw rate = state population-weighted mean raw migration rate
  cityUnitMigRaw[nCities] = stateMigWeightedDen > 0 ? stateMigWeightedNum / stateMigWeightedDen : 0;
  cityUnitPopNat[nCities] = ruralPopNat;

  centerAndCapMigration(cityUnitMigRaw, cityUnitPopNat, targetNatPop, p.mig_rate_cap, cityUnitMigRate, cityUnitNetMig, cityUnitPop);
  for (let c = 0; c < nCities; c++) {
    cityNetMigRate[c] = cityUnitMigRate[c];
    cityNetMig[c] = cityUnitNetMig[c];
    cityPop[c] = cityUnitPop[c];
  }
  const ruralNetMigRate = cityUnitMigRate[nCities];
  const ruralNetMig = cityUnitNetMig[nCities];
  const ruralPop = cityUnitPop[nCities];

  // --- Pass 3: Labor-share output feedback preserving exact per-sector state+AK_HI conservation ---
  const stateMigRatio = new Float64Array(nStateUnits);
  const stateLnMig = new Float64Array(nStateUnits);
  for (let u = 0; u < nStateUnits; u++) {
    const r = reg.statePop0[u] > 0
      ? Math.max(1e-6, (statePop[u] / reg.statePop0[u]) / Math.max(EPS, popHat))
      : 1;
    stateMigRatio[u] = r;
    stateCumMigRate[u] = r - 1;
    stateLnMig[u] = Math.log(r);
  }
  const cityMigRatio = new Float64Array(nCities);
  const cityLnMig = new Float64Array(nCities);
  for (let c = 0; c < nCities; c++) {
    const r = reg.cityPop0[c] > 0
      ? Math.max(1e-6, (cityPop[c] / reg.cityPop0[c]) / Math.max(EPS, popHat))
      : 1;
    cityMigRatio[c] = r;
    cityCumMigRate[c] = r - 1;
    cityLnMig[c] = Math.log(r);
  }

  for (let i = 0; i < N_SECTORS; i++) {
    const labExp = 1 - baseline.sectorAlphaK[i];
    const targetSecGdp = baseline.sectorGdp0[i] * effHats[i];

    let stateSecSum = 0;
    for (let u = 0; u < nStateUnits; u++) {
      const idx = u * N_SECTORS + i;
      const lnM = stateLnMig[u];
      const val = lnM !== 0 ? stateSectorPre[idx] * Math.exp(labExp * lnM) : stateSectorPre[idx];
      stateSectorGdp[idx] = val;
      stateSecSum += val;
    }
    const stateNorm = stateSecSum > EPS ? targetSecGdp / stateSecSum : 1;
    for (let u = 0; u < nStateUnits; u++) {
      const idx = u * N_SECTORS + i;
      const val = stateSectorGdp[idx] * stateNorm;
      stateSectorGdp[idx] = val;
      stateGdp[u] += val;
    }

    let cityPreSum = 0;
    let cityPostSum = 0;
    for (let c = 0; c < nCities; c++) {
      const idx = c * N_SECTORS + i;
      const pre = citySectorPre[idx];
      const lnM = cityLnMig[c];
      const post = lnM !== 0 ? pre * Math.exp(labExp * lnM) : pre;
      citySectorGdp[idx] = post;
      cityPreSum += pre;
      cityPostSum += post;
    }
    // Keep city aggregate neutral to pure population-feedback and federalism-tilt convexity drift
    const cityNormBase = fed.isActive ? citySectorShiftSum[i] : cityPreSum;
    const cityNorm = cityPostSum > EPS && cityNormBase > EPS ? cityNormBase / cityPostSum : 1;
    for (let c = 0; c < nCities; c++) {
      const idx = c * N_SECTORS + i;
      const val = citySectorGdp[idx] * cityNorm;
      citySectorGdp[idx] = val;
      cityGdp[c] += val;
    }
  }

  // --- Pass 4: Regional micro indicators (incl. geographic Housing supply & rent-freeze waitlists) ---
  const constRatio = Math.max(1e-6, effHats[CONSTRUCTION_IDX] / Math.max(EPS, gdpHatNat));
  const rentSupplyFactor = Math.pow(constRatio, -p.rent_supply_elas);
  const rentCapFactor = Math.max(0.1, 1 - p.rent_cap_pass * chiPc * repressedGap);
  const homeRateFactor = Math.exp(-p.home_rate_semi_elas * (realRate10y - realRate0));
  const homeSoeFactor = Math.max(0.1, 1 - p.home_soe_disc * (thetaSoe - theta0));
  const empScaleBase = lPotRaw / Math.max(EPS, popHat);
  const uDeltaNat = uNat - baseline.unemp0;

  let natHousSupGeo = 0;
  let natHousCap = 0;

  for (let u = 0; u < nStateUnits; u++) {
    const g0 = reg.stateGdp0[u];
    const p0 = reg.statePop0[u];
    const gHat = g0 > 0 ? stateGdp[u] / g0 : gdpHatNat;
    const pRatio = p0 > 0 ? statePop[u] / p0 : popHat;
    const yPcRatio = Math.max(1e-6, (gHat / Math.max(EPS, pRatio)) / Math.max(EPS, natGdpPcHat));
    const nMig = stateMigRatio[u];

    stateGdpHat[u] = gHat;
    stateGrowth[u] = gHat - 1;

    const u0 = reg.stateUnemp0[u];
    const labDelta = hasLabDelta ? stateLabNairuDelta[u] : 0;
    const unemp = clamp(u0 + uDeltaNat + labDelta - p.reg_okun_beta * Math.log(yPcRatio), p.unemp_floor, p.unemp_cap);
    stateUnemp[u] = unemp;
    stateEmp[u] = reg.stateEmp0[u] * pRatio * empScaleBase * ((1 - unemp) / Math.max(EPS, 1 - u0));

    const inc0 = reg.stateMedianIncome0[u];
    const inc = Math.max(1, inc0 * paperMed * Math.pow(yPcRatio, p.reg_inc_output_elas));
    stateMedInc[u] = inc;

    let rentMktHat = (inc / Math.max(EPS, inc0)) * Math.pow(nMig, p.rent_mig_elas) * rentSupplyFactor;
    let housCapFactor = 1;
    let homeCapFactor = 1;
    let housWaitlist = 0;
    if (hasHousingShift) {
      const geoElas = reg.stateGeoElasticity[u];
      const supU = stateHousSup[u];
      const capU = stateHousCap[u];
      const shU = stateHousShort[u];
      if (supU !== 0) {
        rentMktHat *= 1 / Math.max(0.25, 1 + supU * geoElas);
        natHousSupGeo += (g0 / Math.max(EPS, baseline.gdp0)) * supU * geoElas;
      }
      if (capU > 0) {
        housCapFactor = Math.max(0.2, 1 - capU);
        homeCapFactor = Math.max(0.5, 1 - 0.5 * capU);
        natHousCap += (g0 / Math.max(EPS, baseline.gdp0)) * capU;
      }
      if (shU > 0) housWaitlist = shU * geoElas;
    }

    const rent = Math.max(1, reg.stateMedianRent0[u] * rentMktHat * rentCapFactor * housCapFactor);
    stateMedRent[u] = rent;
    stateHomeVal[u] = Math.max(1, reg.stateHomeValue0[u] * rentMktHat * homeRateFactor * homeSoeFactor * homeCapFactor);
    stateRentBurden[u] = (rent * 12) / Math.max(EPS, inc);

    const waitlist = MIG_SHORTAGE_WAITLIST_WT * chiPc * repressedGap * Math.max(0, nMig - 1);
    stateShortage[u] = pcShortageNat > 0 || waitlist > 0 || housWaitlist > 0
      ? clamp(pcShortageNat * reg.statePriceCapWeight[u] + waitlist + housWaitlist, 0, 1)
      : 0;
  }

  for (let c = 0; c < nCities; c++) {
    const g0 = reg.cityGdp0[c];
    const p0 = reg.cityPop0[c];
    const gHat = g0 > 0 ? cityGdp[c] / g0 : gdpHatNat;
    const pRatio = p0 > 0 ? cityPop[c] / p0 : popHat;
    const yPcRatio = Math.max(1e-6, (gHat / Math.max(EPS, pRatio)) / Math.max(EPS, natGdpPcHat));
    const nMig = cityMigRatio[c];

    cityGdpHat[c] = gHat;
    cityGrowth[c] = gHat - 1;

    const u0 = reg.cityUnemp0[c];
    const labDelta = hasLabDelta ? cityLabNairuDelta[c] : 0;
    const unemp = clamp(u0 + uDeltaNat + labDelta - p.reg_okun_beta * Math.log(yPcRatio), p.unemp_floor, p.unemp_cap);
    cityUnemp[c] = unemp;
    cityEmp[c] = reg.cityEmp0[c] * pRatio * empScaleBase * ((1 - unemp) / Math.max(EPS, 1 - u0));

    const inc0 = reg.cityMedianIncome0[c];
    const inc = Math.max(1, inc0 * paperMed * Math.pow(yPcRatio, p.reg_inc_output_elas));
    cityMedInc[c] = inc;

    let rentMktHat = (inc / Math.max(EPS, inc0)) * Math.pow(nMig, p.rent_mig_elas) * rentSupplyFactor;
    let housCapFactor = 1;
    let homeCapFactor = 1;
    let housWaitlist = 0;
    if (hasHousingShift) {
      const geoElas = reg.cityGeoElasticity[c];
      const supC = cityHousSup[c];
      const capC = cityHousCap[c];
      const shC = cityHousShort[c];
      if (supC !== 0) rentMktHat *= 1 / Math.max(0.25, 1 + supC * geoElas);
      if (capC > 0) {
        housCapFactor = Math.max(0.2, 1 - capC);
        homeCapFactor = Math.max(0.5, 1 - 0.5 * capC);
      }
      if (shC > 0) housWaitlist = shC * geoElas;
    }

    const rent = Math.max(1, reg.cityMedianRent0[c] * rentMktHat * rentCapFactor * housCapFactor);
    cityMedRent[c] = rent;
    cityHomeVal[c] = reg.cityHasHomeValue[c]
      ? Math.max(1, reg.cityHomeValue0[c] * rentMktHat * homeRateFactor * homeSoeFactor * homeCapFactor)
      : NaN;
    cityRentBurden[c] = (rent * 12) / Math.max(EPS, inc);

    const waitlist = MIG_SHORTAGE_WAITLIST_WT * chiPc * repressedGap * Math.max(0, nMig - 1);
    cityShortage[c] = pcShortageNat > 0 || waitlist > 0 || housWaitlist > 0
      ? clamp(pcShortageNat * reg.cityPriceCapWeight[c] + waitlist + housWaitlist, 0, 1)
      : 0;
  }

  // National micro summary for next-turn rent-burden centering and nationMicro()
  const natMedInc = Math.max(1, baseline.medianIncome0 * paperMed);
  let natRentMktHat = paperMed * rentSupplyFactor;
  let natHousCapFactor = 1;
  let natHomeCapFactor = 1;
  if (hasHousingShift) {
    if (natHousSupGeo !== 0) natRentMktHat *= 1 / Math.max(0.25, 1 + natHousSupGeo);
    if (natHousCap > 0) {
      natHousCapFactor = Math.max(0.2, 1 - natHousCap);
      natHomeCapFactor = Math.max(0.5, 1 - 0.5 * natHousCap);
    }
  }
  const natMedRent = Math.max(1, baseline.medianRent0 * natRentMktHat * rentCapFactor * natHousCapFactor);
  const natHomeVal = Math.max(1, baseline.homeValue0 * natRentMktHat * homeRateFactor * homeSoeFactor * natHomeCapFactor);
  const natRentBurden = (natMedRent * 12) / Math.max(EPS, natMedInc);

  return {
    turn,
    popHat,
    nationalGdp,
    gdpHatNat,
    sectorEmpHats,
    chiPc,
    betaCtrl,
    repressedGap,
    natRentBurden,
    natMedInc,
    natMedRent,
    natHomeVal,
    ruralPop,
    ruralNetMig,
    ruralNetMigRate,
    statePop,
    stateNetMig,
    stateNetMigRate,
    stateCumMigRate,
    cityPop,
    cityNetMig,
    cityNetMigRate,
    cityCumMigRate,
    stateSectorGdp,
    citySectorGdp,
    stateGdp,
    cityGdp,
    stateGdpHat,
    cityGdpHat,
    stateGrowth,
    cityGrowth,
    stateUnemp,
    cityUnemp,
    stateEmp,
    cityEmp,
    stateMedInc,
    cityMedInc,
    stateMedRent,
    cityMedRent,
    stateHomeVal,
    cityHomeVal,
    stateRentBurden,
    cityRentBurden,
    stateShortage,
    cityShortage,
    stateKStock: fed.kStock,
    stateKCentered: fed.kCentered,
    stateMuniSpread: fed.muniSpread,
    stateHousSup,
    stateHousCap,
    stateHousShort,
    stateHousLock,
    stateLabNairuDelta,
    fedActive: fed.isActive,
    fedOverriddenCount: fed.overriddenCount,
    fedOverriddenAbbrs: fed.overriddenAbbrs,
    statePolicies: fed.statePolicies,
  };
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
 * Build conserved 20-sector job dictionary and sector micro array lazily for a single city or state.
 */
function buildRegionSectorDetail(isCity, idx, reg, path, sqPath, hasSeparateSq) {
  const off = idx * N_SECTORS;
  const turn = path.turn;
  const normBase = isCity ? reg.citySectorGdp0 : reg.stateSectorGdp0;
  const rawBase = isCity ? reg.cityRawSectorGdp0 : reg.stateRawSectorGdp0;
  const disclosedMask = isCity ? reg.citySectorDisclosedMask[idx] : reg.stateSectorDisclosedMask[idx];
  const simSec = isCity ? path.citySectorGdp : path.stateSectorGdp;
  const sqSec = isCity ? sqPath.citySectorGdp : sqPath.stateSectorGdp;
  const baseJobs = isCity ? reg.citySectorJobs0 : reg.stateSectorJobs0;
  const hasEmp = isCity ? reg.cityHasEmployed[idx] === 1 : true;
  const targetEmp = isCity ? path.cityEmp[idx] : path.stateEmp[idx];
  const empHats = path.sectorEmpHats;

  // Build jobs (null for the 4 null-employed micros!)
  let jobsObj = null;
  let sectorJobsArr = null;
  if (hasEmp) {
    jobsObj = {};
    sectorJobsArr = new Float64Array(N_SECTORS);
    if (turn === 0) {
      for (let i = 0; i < N_SECTORS; i++) {
        const j0 = baseJobs[off + i];
        const v = Number.isFinite(j0) ? j0 : 0;
        sectorJobsArr[i] = v;
        const jk = SECTOR_KEYS[i] === "government" ? "public_admin" : SECTOR_KEYS[i];
        jobsObj[jk] = v;
      }
    } else {
      let rawJobSum = 0;
      for (let i = 0; i < N_SECTORS; i++) {
        const j0 = baseJobs[off + i];
        const v = Number.isFinite(j0) && j0 > 0 ? j0 * empHats[i] : 0;
        sectorJobsArr[i] = v;
        rawJobSum += v;
      }
      const jScale = rawJobSum > EPS && targetEmp > 0 ? targetEmp / rawJobSum : 1;
      for (let i = 0; i < N_SECTORS; i++) {
        const v = sectorJobsArr[i] * jScale;
        sectorJobsArr[i] = v;
        const jk = SECTOR_KEYS[i] === "government" ? "public_admin" : SECTOR_KEYS[i];
        jobsObj[jk] = v;
      }
    }
  }

  const gdpByIndustry = {};
  const sectors = new Array(N_SECTORS);
  for (let i = 0; i < N_SECTORS; i++) {
    const key = SECTOR_KEYS[i];
    const disclosed = (disclosedMask & (1 << i)) !== 0;
    const raw0 = rawBase[off + i];
    const norm0 = normBase[off + i];
    const simVal = simSec[off + i];
    const sqVal = sqSec[off + i];
    let dispGdp;
    if (turn === 0) {
      dispGdp = raw0;
    } else if (disclosed && norm0 > EPS) {
      dispGdp = raw0 * (simVal / norm0);
    } else if (disclosed && raw0 < 0) {
      dispGdp = raw0 * path.gdpHatNat;
    } else {
      dispGdp = 0;
    }
    const gdpVsSq = hasSeparateSq && sqVal > EPS ? (simVal / sqVal) - 1 : 0;
    gdpByIndustry[key] = dispGdp;
    sectors[i] = {
      key,
      gdp: dispGdp,
      gdpVsSq,
      jobs: sectorJobsArr ? sectorJobsArr[i] : null,
      disclosed,
    };
  }

  return { gdp_by_industry: gdpByIndustry, jobs: jobsObj, sectors };
}

// Prototype-backed lazy detail accessors (zero per-city Object.defineProperties / closure allocation).
const RegionMicroProto = {
  _getDetail() {
    if (!this._detail) {
      const ctx = this._ctx;
      this._detail = buildRegionSectorDetail(this._isCity, this.idx, ctx.reg, ctx.activePath, ctx.sqPath, ctx.hasSeparateSq);
    }
    return this._detail;
  },
  get gdp_by_industry() {
    return this._getDetail().gdp_by_industry;
  },
  get jobs() {
    return this._getDetail().jobs;
  },
  get sectors() {
    return this._getDetail().sectors;
  },
};

function createLazyRegionObj(isCity, ctx, fields) {
  const obj = Object.create(RegionMicroProto);
  Object.assign(obj, fields);
  obj._isCity = isCity;
  obj._ctx = ctx;
  obj._detail = null;
  return obj;
}

function makeVsSq(hasSeparateSq, gdp, sqGdp, pop, sqPop, inc, sqInc, rent, sqRent, home, sqHome, unemp, sqUnemp, rb, sqRb) {
  if (!hasSeparateSq) {
    return {
      gdp: 0,
      population: 0,
      median_income: 0,
      median_rent: 0,
      home_value: home != null ? 0 : null,
      unemploymentPp: 0,
      rentBurdenPp: 0,
    };
  }
  return {
    gdp: sqGdp > EPS ? (gdp / sqGdp) - 1 : 0,
    population: sqPop > EPS ? (pop / sqPop) - 1 : 0,
    median_income: sqInc > EPS ? (inc / sqInc) - 1 : 0,
    median_rent: sqRent > EPS ? (rent / sqRent) - 1 : 0,
    home_value: home != null && sqHome != null && sqHome > EPS ? (home / sqHome) - 1 : null,
    unemploymentPp: unemp - sqUnemp,
    rentBurdenPp: rb - sqRb,
  };
}

/**
 * Split single off-map `akHi` conservation unit into display-only `{ AK, HI }` StateMicroRecords
 * via `baseline.akHiSplit` with HI as exact remainder so:
 *   AK.population + HI.population === akHi.population (< 1e-12)
 *   AK.gdp + HI.gdp + overseasGovGdp === akHi.gdp (< 1e-12)
 */
function splitAkHiSectors(secArr, akOff, akSectorShares, ovShare) {
  const akSec = new Float64Array(N_SECTORS);
  const hiSec = new Float64Array(N_SECTORS);
  let akGdp = 0;
  let hiGdp = 0;
  let overseasGov = 0;
  for (let i = 0; i < N_SECTORS; i++) {
    const val = secArr[akOff + i];
    if (i === GOVERNMENT_IDX) {
      overseasGov = val * ovShare;
      const pool = val - overseasGov;
      const akVal = pool * akSectorShares[i];
      const hiVal = pool - akVal;
      akSec[i] = akVal;
      hiSec[i] = hiVal;
      akGdp += akVal;
      hiGdp += hiVal;
    } else {
      const akVal = val * akSectorShares[i];
      const hiVal = val - akVal;
      akSec[i] = akVal;
      hiSec[i] = hiVal;
      akGdp += akVal;
      hiGdp += hiVal;
    }
  }
  return { akSec, hiSec, akGdp, hiGdp, overseasGov };
}

/**
 * Step nested conserved `{ AK, HI }` pair state for one path (active or SQ) from the
 * unchanged outer 50-unit `akHi` ledger, computing distinct 20-sector output, civilian
 * price-cap shortage (excluding $159.3B overseas military/diplomatic gov GDP), schematic
 * terrain/archipelago housing supply response, and conserved within-pair migration:
 *   AK.population + HI.population === akHi.population (< 1e-12)
 *   AK.net_migration + HI.net_migration === akHi.net_migration (< 1e-12)
 *   AK.employed + HI.employed === akHi.employed (< 1e-12)
 *   AK.gdp + HI.gdp + overseasGovGdp === akHi.gdp (< 1e-12)
 */
function stepAkHiPair(baseline, reg, sp, path, turnState, prevPair, p) {
  const akHiIdx = reg.akHiIdx;
  const akOff = akHiIdx * N_SECTORS;
  const akHiGov0 = reg.stateSectorGdp0[akOff + GOVERNMENT_IDX];
  const ovShare = akHiGov0 > EPS ? clamp(sp.overseas_gov_gdp_usd / akHiGov0, 0, 1) : 0;

  const baseSplit = splitAkHiSectors(reg.stateSectorGdp0, akOff, sp.akSectorShares, ovShare);
  const akPop0 = reg.statePop0[akHiIdx] * sp.pop_share.AK;
  const hiPop0 = reg.statePop0[akHiIdx] - akPop0;
  const akEmp0 = reg.stateEmp0[akHiIdx] * sp.emp_share.AK;
  const hiEmp0 = reg.stateEmp0[akHiIdx] - akEmp0;

  const wPcAk = sp.priceCapWeight?.AK ?? 1;
  const wPcHi = sp.priceCapWeight?.HI ?? 1;
  const phiAk = sp.phiGeo?.AK ?? reg.stateGeoConstraint[akHiIdx];
  const phiHi = sp.phiGeo?.HI ?? reg.stateGeoConstraint[akHiIdx];
  const geoElasAk = p.housing_geo_base + phiAk;
  const geoElasHi = p.housing_geo_base + phiHi;

  if (path.turn === 0) {
    return {
      turn: 0,
      overseasGov: baseSplit.overseasGov,
      akSec: baseSplit.akSec,
      hiSec: baseSplit.hiSec,
      akGdp0: baseSplit.akGdp,
      hiGdp0: baseSplit.hiGdp,
      akGdp: baseSplit.akGdp,
      hiGdp: baseSplit.hiGdp,
      akPop: akPop0,
      hiPop: hiPop0,
      akNetMig: 0,
      hiNetMig: 0,
      akNetMigRate: 0,
      hiNetMigRate: 0,
      akCumMigRate: 0,
      hiCumMigRate: 0,
      akEmp: akEmp0,
      hiEmp: hiEmp0,
      akUnemp: sp.AK.unemployment,
      hiUnemp: sp.HI.unemployment,
      akInc: sp.AK.median_income,
      hiInc: sp.HI.median_income,
      akRent: sp.AK.median_rent,
      hiRent: sp.HI.median_rent,
      akHome: sp.AK.home_value,
      hiHome: sp.HI.home_value,
      akRb: sp.AK.rent_burden,
      hiRb: sp.HI.rent_burden,
      akShortage: 0,
      hiShortage: 0,
      wPcAk,
      wPcHi,
      phiAk,
      phiHi,
    };
  }

  // 1. Pre-migration civilian sector split (overseas federal military/diplomatic excluded first).
  const preSplit = splitAkHiSectors(path.stateSectorGdp, akOff, sp.akSectorShares, ovShare);
  const gTildeAk = baseSplit.akGdp > EPS ? preSplit.akGdp / baseSplit.akGdp : path.gdpHatNat;
  const gTildeHi = baseSplit.hiGdp > EPS ? preSplit.hiGdp / baseSplit.hiGdp : path.gdpHatNat;
  const pairGdp0 = baseSplit.akGdp + baseSplit.hiGdp;
  const gTildePair = pairGdp0 > EPS ? (preSplit.akGdp + preSplit.hiGdp) / pairGdp0 : path.gdpHatNat;

  // 2. Differential within-pair Rosen-Roback migration conserving outer akHi pop & net_migration.
  const pairNetMig = path.stateNetMig[akHiIdx];
  const pairPopNat = path.statePop[akHiIdx] - pairNetMig;
  const prevAkPop = prevPair ? prevPair.akPop : akPop0;
  const prevHiPop = prevPair ? prevPair.hiPop : hiPop0;
  const prevPairPop = prevAkPop + prevHiPop;
  const akNatShare = prevPairPop > EPS ? prevAkPop / prevPairPop : sp.pop_share.AK;
  const akPopNat = pairPopNat * akNatShare;
  const hiPopNat = pairPopNat - akPopNat;

  const shortageNat = getShortageIndex(turnState);
  const natHousShortageInTurn = typeof turnState?.housingShortage === "number" && Number.isFinite(turnState.housingShortage)
    ? Math.max(0, turnState.housingShortage)
    : 0;
  const rawPcShortage = shortageNat - natHousShortageInTurn;
  const pcShortageNat = rawPcShortage > EPS ? rawPcShortage : 0;

  const supU = path.stateHousSup[akHiIdx];
  const capU = path.stateHousCap[akHiIdx];
  const shU = path.stateHousShort[akHiIdx];
  const lkU = path.stateHousLock[akHiIdx];
  const labDelta = path.stateLabNairuDelta[akHiIdx];

  const housWaitAk = shU > 0 ? shU * geoElasAk : 0;
  const housWaitHi = shU > 0 ? shU * geoElasHi : 0;
  const s0Ak = pcShortageNat > 0 || housWaitAk > 0 ? clamp(pcShortageNat * wPcAk + housWaitAk, 0, 1) : 0;
  const s0Hi = pcShortageNat > 0 || housWaitHi > 0 ? clamp(pcShortageNat * wPcHi + housWaitHi, 0, 1) : 0;
  const s0Bar = pairPopNat > EPS ? (akPopNat * s0Ak + hiPopNat * s0Hi) / pairPopNat : 0;

  const prevRbAk = prevPair ? prevPair.akRb : sp.AK.rent_burden;
  const prevRbHi = prevPair ? prevPair.hiRb : sp.HI.rent_burden;
  const prevRbBar = pairPopNat > EPS ? (akPopNat * prevRbAk + hiPopNat * prevRbHi) / pairPopNat : 0;

  const lockFactor = Math.max(0, 1 - p.mig_controls_lock * path.betaCtrl);
  const lockT = lkU > 0 ? Math.max(0.25, lockFactor * (1 - lkU)) : lockFactor;
  const rMax = Math.min(p.mig_rate_cap, 0.45);

  const rawScoreAk = p.mig_income_elas * Math.log(Math.max(1e-6, gTildeAk / Math.max(EPS, gTildePair)))
    - p.mig_rent_elas * (prevRbAk - prevRbBar)
    - p.mig_shortage_elas * (s0Ak - s0Bar);
  const rawScoreHi = p.mig_income_elas * Math.log(Math.max(1e-6, gTildeHi / Math.max(EPS, gTildePair)))
    - p.mig_rent_elas * (prevRbHi - prevRbBar)
    - p.mig_shortage_elas * (s0Hi - s0Bar);
  const mRawAk = lockT * clamp(rawScoreAk, -p.mig_rate_cap, p.mig_rate_cap);
  const mRawHi = lockT * clamp(rawScoreHi, -p.mig_rate_cap, p.mig_rate_cap);
  const mBar = pairPopNat > EPS ? (akPopNat * mRawAk + hiPopNat * mRawHi) / pairPopNat : 0;

  const rBar = pairPopNat > EPS ? pairNetMig / pairPopNat : 0;
  const akMigRaw = akPopNat * (rBar + mRawAk - mBar);
  const loMig = Math.max(-rMax * akPopNat, pairNetMig - rMax * hiPopNat);
  const hiMig = Math.min(rMax * akPopNat, pairNetMig + rMax * hiPopNat);
  const akNetMig = loMig <= hiMig ? clamp(akMigRaw, loMig, hiMig) : akPopNat * rBar;
  const hiNetMig = pairNetMig - akNetMig;

  const akPop = Math.max(0, akPopNat + akNetMig);
  const hiPop = Math.max(0, path.statePop[akHiIdx] - akPop);
  const akNetMigRate = akPopNat > EPS ? akNetMig / akPopNat : 0;
  const hiNetMigRate = hiPopNat > EPS ? hiNetMig / hiPopNat : 0;
  const nMigAk = akPop0 > EPS ? Math.max(1e-6, (akPop / akPop0) / Math.max(EPS, path.popHat)) : 1;
  const nMigHi = hiPop0 > EPS ? Math.max(1e-6, (hiPop / hiPop0) / Math.max(EPS, path.popHat)) : 1;
  const akCumMigRate = nMigAk - 1;
  const hiCumMigRate = nMigHi - 1;

  // 3. Sector labor-share feedback conserving every civilian sector pool identically.
  const akSec = new Float64Array(N_SECTORS);
  const hiSec = new Float64Array(N_SECTORS);
  let akGdp = 0;
  let hiGdp = 0;
  const lnMigAk = Math.log(nMigAk);
  const lnMigHi = Math.log(nMigHi);
  for (let i = 0; i < N_SECTORS; i++) {
    const pool = preSplit.akSec[i] + preSplit.hiSec[i];
    if (pool <= 0) continue;
    const labExp = 1 - baseline.sectorAlphaK[i];
    const wAk = preSplit.akSec[i] * (lnMigAk !== 0 ? Math.exp(labExp * lnMigAk) : 1);
    const wHi = preSplit.hiSec[i] * (lnMigHi !== 0 ? Math.exp(labExp * lnMigHi) : 1);
    const denom = wAk + wHi;
    const yAk = denom > EPS ? pool * (wAk / denom) : preSplit.akSec[i];
    const yHi = pool - yAk;
    akSec[i] = yAk;
    hiSec[i] = yHi;
    akGdp += yAk;
    hiGdp += yHi;
  }

  // 4. Distinct per-state micro indicators (unemployment, employment, income, rent, home, shortage).
  const effHats = new Float64Array(N_SECTORS);
  resolveNormalizedSectorHats(baseline, turnState, effHats);
  const constRatio = Math.max(1e-6, effHats[CONSTRUCTION_IDX] / Math.max(EPS, path.gdpHatNat));
  const rentSupplyFactor = Math.pow(constRatio, -p.rent_supply_elas);
  const rentCapFactor = Math.max(0.1, 1 - p.rent_cap_pass * path.chiPc * path.repressedGap);
  const mac0 = baseline.macro?.baseline_2025?.macro || {};
  const realRate0 = typeof mac0.real_neutral_rate === "number" ? mac0.real_neutral_rate : 0.021;
  const realRate10y = typeof turnState?.realRate10y === "number" && Number.isFinite(turnState.realRate10y)
    ? turnState.realRate10y
    : realRate0;
  const homeRateFactor = Math.exp(-p.home_rate_semi_elas * (realRate10y - realRate0));
  const theta0 = p.soe_target_private;
  const thetaSoe = typeof turnState?.thetaSoe === "number" && Number.isFinite(turnState.thetaSoe)
    ? turnState.thetaSoe
    : theta0;
  const homeSoeFactor = Math.max(0.1, 1 - p.home_soe_disc * (thetaSoe - theta0));
  const uNat = typeof turnState?.unemployment === "number" && Number.isFinite(turnState.unemployment)
    ? turnState.unemployment
    : baseline.unemp0;
  const paperMed = typeof turnState?.paperMed === "number" && Number.isFinite(turnState.paperMed) && turnState.paperMed > 0
    ? turnState.paperMed
    : 1;
  const lPotRaw = resolveLPotRaw(turnState, baseline, path.popHat, uNat);
  const empScaleBase = lPotRaw / Math.max(EPS, path.popHat);
  const uDeltaNat = uNat - baseline.unemp0;
  const natGdpPcHat = path.gdpHatNat / Math.max(EPS, path.popHat);

  const akGHat = baseSplit.akGdp > EPS ? akGdp / baseSplit.akGdp : path.gdpHatNat;
  const hiGHat = baseSplit.hiGdp > EPS ? hiGdp / baseSplit.hiGdp : path.gdpHatNat;
  const akPRatio = akPop0 > EPS ? akPop / akPop0 : path.popHat;
  const hiPRatio = hiPop0 > EPS ? hiPop / hiPop0 : path.popHat;
  const akYPcRatio = Math.max(1e-6, (akGHat / Math.max(EPS, akPRatio)) / Math.max(EPS, natGdpPcHat));
  const hiYPcRatio = Math.max(1e-6, (hiGHat / Math.max(EPS, hiPRatio)) / Math.max(EPS, natGdpPcHat));

  const akUnemp = clamp(sp.AK.unemployment + uDeltaNat + labDelta - p.reg_okun_beta * Math.log(akYPcRatio), p.unemp_floor, p.unemp_cap);
  const hiUnemp = clamp(sp.HI.unemployment + uDeltaNat + labDelta - p.reg_okun_beta * Math.log(hiYPcRatio), p.unemp_floor, p.unemp_cap);
  const rawAkEmp = akEmp0 * akPRatio * empScaleBase * ((1 - akUnemp) / Math.max(EPS, 1 - sp.AK.unemployment));
  const rawHiEmp = hiEmp0 * hiPRatio * empScaleBase * ((1 - hiUnemp) / Math.max(EPS, 1 - sp.HI.unemployment));
  const rawEmpSum = rawAkEmp + rawHiEmp;
  const akEmp = rawEmpSum > EPS ? path.stateEmp[akHiIdx] * (rawAkEmp / rawEmpSum) : path.stateEmp[akHiIdx] * sp.emp_share.AK;
  const hiEmp = path.stateEmp[akHiIdx] - akEmp;

  const akInc = Math.max(1, sp.AK.median_income * paperMed * Math.pow(akYPcRatio, p.reg_inc_output_elas));
  const hiInc = Math.max(1, sp.HI.median_income * paperMed * Math.pow(hiYPcRatio, p.reg_inc_output_elas));

  const housCapFactor = capU > 0 ? Math.max(0.2, 1 - capU) : 1;
  const homeCapFactor = capU > 0 ? Math.max(0.5, 1 - 0.5 * capU) : 1;

  let akRentMktHat = (akInc / Math.max(EPS, sp.AK.median_income)) * Math.pow(nMigAk, p.rent_mig_elas) * rentSupplyFactor;
  let hiRentMktHat = (hiInc / Math.max(EPS, sp.HI.median_income)) * Math.pow(nMigHi, p.rent_mig_elas) * rentSupplyFactor;
  if (supU !== 0) {
    akRentMktHat *= 1 / Math.max(0.25, 1 + supU * geoElasAk);
    hiRentMktHat *= 1 / Math.max(0.25, 1 + supU * geoElasHi);
  }

  const akRent = Math.max(1, sp.AK.median_rent * akRentMktHat * rentCapFactor * housCapFactor);
  const hiRent = Math.max(1, sp.HI.median_rent * hiRentMktHat * rentCapFactor * housCapFactor);
  const akHome = Math.max(1, sp.AK.home_value * akRentMktHat * homeRateFactor * homeSoeFactor * homeCapFactor);
  const hiHome = Math.max(1, sp.HI.home_value * hiRentMktHat * homeRateFactor * homeSoeFactor * homeCapFactor);
  const akRb = (akRent * 12) / Math.max(EPS, akInc);
  const hiRb = (hiRent * 12) / Math.max(EPS, hiInc);

  const akWaitlist = MIG_SHORTAGE_WAITLIST_WT * path.chiPc * path.repressedGap * Math.max(0, nMigAk - 1);
  const hiWaitlist = MIG_SHORTAGE_WAITLIST_WT * path.chiPc * path.repressedGap * Math.max(0, nMigHi - 1);
  const akShortage = pcShortageNat > 0 || akWaitlist > 0 || housWaitAk > 0
    ? clamp(pcShortageNat * wPcAk + akWaitlist + housWaitAk, 0, 1)
    : 0;
  const hiShortage = pcShortageNat > 0 || hiWaitlist > 0 || housWaitHi > 0
    ? clamp(pcShortageNat * wPcHi + hiWaitlist + housWaitHi, 0, 1)
    : 0;

  return {
    turn: path.turn,
    overseasGov: preSplit.overseasGov,
    akSec,
    hiSec,
    akGdp0: baseSplit.akGdp,
    hiGdp0: baseSplit.hiGdp,
    akGdp,
    hiGdp,
    akPop,
    hiPop,
    akNetMig,
    hiNetMig,
    akNetMigRate,
    hiNetMigRate,
    akCumMigRate,
    hiCumMigRate,
    akEmp,
    hiEmp,
    akUnemp,
    hiUnemp,
    akInc,
    hiInc,
    akRent,
    hiRent,
    akHome,
    hiHome,
    akRb,
    hiRb,
    akShortage,
    hiShortage,
    wPcAk,
    wPcHi,
    phiAk,
    phiHi,
  };
}

function buildAkHiDisplaySplit(baseline, reg, activePath, sqPath, turnState, sqTurnState, prevAkHiPair, sqPrevAkHiPair, hasSeparateSq, p) {
  const sp = baseline.akHiSplit || reg.akHiSplit;
  if (!sp) return { akHiSplit: null, pairState: null };

  const akHiIdx = reg.akHiIdx;
  const akHiTrade = reg.stateTradeOpen[akHiIdx];
  const act = stepAkHiPair(baseline, reg, sp, activePath, turnState, prevAkHiPair, p);
  const sq = hasSeparateSq
    ? stepAkHiPair(baseline, reg, sp, sqPath, sqTurnState || turnState, sqPrevAkHiPair, p)
    : act;

  const makeEntry = (code, base0, isAk) => {
    const gdp0 = isAk ? act.akGdp0 : act.hiGdp0;
    const gdp = isAk ? act.akGdp : act.hiGdp;
    const sqGdp = isAk ? sq.akGdp : sq.hiGdp;
    const secArr = isAk ? act.akSec : act.hiSec;
    const sqSecArr = isAk ? sq.akSec : sq.hiSec;
    const pop = isAk ? act.akPop : act.hiPop;
    const sqPop = isAk ? sq.akPop : sq.hiPop;
    const emp = isAk ? act.akEmp : act.hiEmp;
    const netMig = isAk ? act.akNetMig : act.hiNetMig;
    const netMigRate = isAk ? act.akNetMigRate : act.hiNetMigRate;
    const cumMigRate = isAk ? act.akCumMigRate : act.hiCumMigRate;
    const unemp = isAk ? act.akUnemp : act.hiUnemp;
    const sqUnemp = isAk ? sq.akUnemp : sq.hiUnemp;
    const inc = isAk ? act.akInc : act.hiInc;
    const sqInc = isAk ? sq.akInc : sq.hiInc;
    const rent = isAk ? act.akRent : act.hiRent;
    const sqRent = isAk ? sq.akRent : sq.hiRent;
    const home = isAk ? act.akHome : act.hiHome;
    const sqHome = isAk ? sq.akHome : sq.hiHome;
    const rb = isAk ? act.akRb : act.hiRb;
    const sqRb = isAk ? sq.akRb : sq.hiRb;
    const shortage = isAk ? act.akShortage : act.hiShortage;
    const wPc = isAk ? act.wPcAk : act.wPcHi;
    const phiGeo = isAk ? act.phiAk : act.phiHi;

    const gdpHat = gdp0 > EPS ? gdp / gdp0 : activePath.stateGdpHat[akHiIdx];
    const gdpVsSq = hasSeparateSq && sqGdp > EPS ? (gdp / sqGdp) - 1 : 0;

    const gdpByIndustry = {};
    const sectors = new Array(N_SECTORS);
    for (let i = 0; i < N_SECTORS; i++) {
      const key = SECTOR_KEYS[i];
      const v = secArr[i];
      const vSq = sqSecArr[i];
      gdpByIndustry[key] = v;
      sectors[i] = {
        key,
        gdp: v,
        gdpVsSq: hasSeparateSq && vSq > EPS ? (v / vSq) - 1 : 0,
        jobs: null,
        disclosed: v > 0,
      };
    }

    return {
      idx: akHiIdx,
      fips: base0.fips,
      abbr: base0.abbr,
      name: base0.name,
      isOffMap: true,
      simulatedJointlyWith: code === "AK" ? "HI" : "AK",
      gdp,
      gdpHat,
      gdpVsSq,
      prosperity_vs_sq: gdpVsSq,
      growth: gdpHat - 1,
      population: pop,
      net_migration: netMig,
      net_migration_rate: netMigRate,
      cum_migration_rate: cumMigRate,
      employed: emp,
      unemployment: unemp,
      median_income: inc,
      median_rent: rent,
      home_value: home,
      rent_burden: rb,
      shortage,
      tradeOpen: akHiTrade,
      tradeExposureAvailable: false,
      phiGeo,
      priceCapWeight: wPc,
      gdp_by_industry: gdpByIndustry,
      jobs: null,
      sectors,
      vsSq: makeVsSq(
        hasSeparateSq,
        gdp, sqGdp,
        pop, sqPop,
        inc, sqInc,
        rent, sqRent,
        home, sqHome,
        unemp, sqUnemp,
        rb, sqRb,
      ),
    };
  };

  return {
    akHiSplit: {
      AK: makeEntry("AK", sp.AK, true),
      HI: makeEntry("HI", sp.HI, false),
      overseasGovGdp: act.overseasGov,
      source: sp.source,
      distinctMetrics: sp.distinctMetrics || Object.freeze(["prosperity", "growth", "shortage", "migration"]),
      tradeExposureAvailable: false,
    },
    pairState: { active: act, sq },
  };
}

/**
 * Project a national turn state (and same-year Status Quo counterfactual) onto all
 * 49 states, off-map AK_HI (with display-only AK/HI split), and all 524 CBSAs with
 * State-by-State Federalism, Housing geographic supply elasticity, zero-sum migration,
 * and regional micro indicators.
 *
 * Backward-compatible call signatures:
 *   projectTurn(baseline, turnState, sqTurnState)
 *   projectTurn(baseline, turnState, sqTurnState, prevSnapshot, params)
 *   projectTurn(baseline, turnState, sqTurnState, { prevSnapshot, sqPrevSnapshot, params, stateOverrides })
 */
export function projectTurn(baseline, turnState, sqTurnState = null, optsOrPrev = null, paramsArg = null) {
  if (!baseline || !baseline.regional) {
    throw new Error("projectTurn: baseline.regional is missing (pass states/cities/trade/world to buildBaseline)");
  }

  let prevSnap = null;
  let sqPrevSnap = null;
  let params = paramsArg;
  let rawStateOverrides = turnState?.stateOverrides ?? null;
  if (optsOrPrev && typeof optsOrPrev === "object") {
    if (optsOrPrev._activePath || optsOrPrev.states) {
      prevSnap = optsOrPrev;
    } else {
      prevSnap = optsOrPrev.prevSnapshot ?? optsOrPrev.prevSnap ?? null;
      sqPrevSnap = optsOrPrev.sqPrevSnapshot ?? null;
      if (params == null) params = optsOrPrev.params ?? null;
      if (optsOrPrev.stateOverrides !== undefined) rawStateOverrides = optsOrPrev.stateOverrides;
    }
  }
  const p = resolveParamMap(params);
  const normOverrides = normalizeStateOverrides(rawStateOverrides);
  const hasFedOverrides = Object.keys(normOverrides).length > 0;

  const reg = baseline.regional;
  const { nStates, akHiIdx, nStateUnits, nCities, workerYieldSectorIndices } = reg;

  const prevActivePath = prevSnap?._activePath ?? null;
  const prevStateGdpVsSq = prevSnap?.stateGdpVsSq ?? null;
  const activePath = computeSinglePath(
    baseline,
    turnState,
    prevActivePath,
    p,
    hasFedOverrides ? normOverrides : null,
    prevStateGdpVsSq,
  );

  const hasSeparateSq = Boolean((sqTurnState && sqTurnState !== turnState) || hasFedOverrides);
  const prevSqPath = sqPrevSnap?._sqPath ?? sqPrevSnap?._activePath ?? prevSnap?._sqPath ?? null;
  const sqPath = hasSeparateSq
    ? computeSinglePath(baseline, sqTurnState || turnState, prevSqPath, p, null, null)
    : activePath;

  const stateGdpVsSq = new Float64Array(nStateUnits);
  const cityGdpVsSq = new Float64Array(nCities);
  const detailCtx = { reg, activePath, sqPath, hasSeparateSq };

  // --- States (49) ---
  const states = new Array(nStates);
  for (let s = 0; s < nStates; s++) {
    const meta = reg.stateMeta[s];
    const g = activePath.stateGdp[s];
    const gSq = sqPath.stateGdp[s];
    const gdpHat = activePath.stateGdpHat[s];
    const gdpVsSq = hasSeparateSq && gSq > EPS ? (g / gSq) - 1 : 0;
    const sh = activePath.stateShortage[s];
    const stPol = activePath.statePolicies[s];
    stateGdpVsSq[s] = gdpVsSq;

    states[s] = createLazyRegionObj(false, detailCtx, {
      idx: s,
      fips: meta.fips,
      abbr: meta.abbr,
      name: meta.name,
      gdp: g,
      gdpHat,
      gdpVsSq,
      prosperity_vs_sq: gdpVsSq,
      growth: gdpHat - 1,
      population: activePath.statePop[s],
      net_migration: activePath.stateNetMig[s],
      net_migration_rate: activePath.stateNetMigRate[s],
      cum_migration_rate: activePath.stateCumMigRate[s],
      employed: activePath.stateEmp[s],
      unemployment: activePath.stateUnemp[s],
      median_income: activePath.stateMedInc[s],
      median_rent: activePath.stateMedRent[s],
      home_value: activePath.stateHomeVal[s],
      rent_burden: activePath.stateRentBurden[s],
      shortage: sh,
      tradeOpen: reg.stateTradeOpen[s],
      muniSpread: activePath.stateMuniSpread[s],
      hasOverride: Boolean(stPol?.hasOverride),
      vsSq: makeVsSq(
        hasSeparateSq,
        g, gSq,
        activePath.statePop[s], sqPath.statePop[s],
        activePath.stateMedInc[s], sqPath.stateMedInc[s],
        activePath.stateMedRent[s], sqPath.stateMedRent[s],
        activePath.stateHomeVal[s], sqPath.stateHomeVal[s],
        activePath.stateUnemp[s], sqPath.stateUnemp[s],
        activePath.stateRentBurden[s], sqPath.stateRentBurden[s],
      ),
    });
  }

  // --- Off-map AK_HI residual + display-only AK / HI split ---
  const akG = activePath.stateGdp[akHiIdx];
  const akGSq = sqPath.stateGdp[akHiIdx];
  const akGdpHat = activePath.stateGdpHat[akHiIdx];
  const akGdpVsSq = hasSeparateSq && akGSq > EPS ? (akG / akGSq) - 1 : 0;
  const akSh = activePath.stateShortage[akHiIdx];
  stateGdpVsSq[akHiIdx] = akGdpVsSq;

  const akHi = {
    id: "AK_HI",
    name: "Alaska & Hawaii (off-map)",
    gdp: akG,
    gdpHat: akGdpHat,
    gdpVsSq: akGdpVsSq,
    growth: akGdpHat - 1,
    population: activePath.statePop[akHiIdx],
    net_migration: activePath.stateNetMig[akHiIdx],
    net_migration_rate: activePath.stateNetMigRate[akHiIdx],
    cum_migration_rate: activePath.stateCumMigRate[akHiIdx],
    employed: activePath.stateEmp[akHiIdx],
    unemployment: activePath.stateUnemp[akHiIdx],
    median_income: activePath.stateMedInc[akHiIdx],
    median_rent: activePath.stateMedRent[akHiIdx],
    home_value: activePath.stateHomeVal[akHiIdx],
    rent_burden: activePath.stateRentBurden[akHiIdx],
    shortage: akSh,
    tradeOpen: reg.stateTradeOpen[akHiIdx],
  };

  const prevAkHiActive = prevSnap?._akHiPair?.active ?? null;
  const prevAkHiSq = sqPrevSnap?._akHiPair?.sq ?? sqPrevSnap?._akHiPair?.active ?? prevSnap?._akHiPair?.sq ?? null;
  const { akHiSplit, pairState: akHiPairState } = buildAkHiDisplaySplit(
    baseline,
    reg,
    activePath,
    sqPath,
    turnState,
    sqTurnState,
    prevAkHiActive,
    prevAkHiSq,
    hasSeparateSq,
    p,
  );

  // --- Cities (524 CBSAs) ---
  const cities = new Array(nCities);
  const cityById = new Map();
  const metroCandidates = [];
  const sectorEmpHats = activePath.sectorEmpHats;

  for (let c = 0; c < nCities; c++) {
    const meta = reg.cityMeta[c];
    const g = activePath.cityGdp[c];
    const gSq = sqPath.cityGdp[c];
    const gdpHat = activePath.cityGdpHat[c];
    const gdpVsSq = hasSeparateSq && gSq > EPS ? (g / gSq) - 1 : 0;
    const sh = activePath.cityShortage[c];
    cityGdpVsSq[c] = gdpVsSq;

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

    const hasEmp = reg.cityHasEmployed[c] === 1;
    const hasHome = reg.cityHasHomeValue[c] === 1;
    const homeVal = hasHome ? activePath.cityHomeVal[c] : null;
    const sqHomeVal = hasHome ? sqPath.cityHomeVal[c] : null;

    const proj = createLazyRegionObj(true, detailCtx, {
      idx: c,
      id: meta.id,
      name: meta.name,
      states: meta.states,
      stateShares: reg.cityStateShares[c],
      metro: meta.metro,
      gdp: g,
      gdpHat,
      gdpVsSq,
      prosperity_vs_sq: gdpVsSq,
      growth: gdpVsSq, // preserved for v0.1 city banner chevron contract
      gdpGrowthSince2025: gdpHat - 1,
      population: activePath.cityPop[c],
      net_migration: activePath.cityNetMig[c],
      net_migration_rate: activePath.cityNetMigRate[c],
      cum_migration_rate: activePath.cityCumMigRate[c],
      employed: hasEmp ? activePath.cityEmp[c] : null,
      unemployment: activePath.cityUnemp[c],
      median_income: activePath.cityMedInc[c],
      median_rent: activePath.cityMedRent[c],
      home_value: homeVal,
      rent_burden: activePath.cityRentBurden[c],
      shortage: sh,
      tradeOpen: reg.cityTradeOpen[c],
      yields,
      vsSq: makeVsSq(
        hasSeparateSq,
        g, gSq,
        activePath.cityPop[c], sqPath.cityPop[c],
        activePath.cityMedInc[c], sqPath.cityMedInc[c],
        activePath.cityMedRent[c], sqPath.cityMedRent[c],
        homeVal, sqHomeVal,
        activePath.cityUnemp[c], sqPath.cityUnemp[c],
        activePath.cityRentBurden[c], sqPath.cityRentBurden[c],
      ),
    });

    cities[c] = proj;
    cityById.set(meta.id, proj);
    if (meta.metro) metroCandidates.push(proj);
  }

  // --- Top 5 Metro Winners & Bottom 5 Metro Losers ---
  const pool = metroCandidates.length >= TOP_N ? metroCandidates : cities;
  const toRankItem = (item) => ({
    idx: item.idx,
    id: item.id,
    name: item.name,
    states: item.states,
    gdp: item.gdp,
    gdpHat: item.gdpHat,
    gdpVsSq: item.gdpVsSq,
    shortage: item.shortage,
    net_migration: item.net_migration,
    net_migration_rate: item.net_migration_rate,
    cum_migration_rate: item.cum_migration_rate,
  });

  const sortedDesc = pool.slice().sort((a, b) => (b.gdpVsSq - a.gdpVsSq) || (a.idx - b.idx));
  const sortedAsc = pool.slice().sort((a, b) => (a.gdpVsSq - b.gdpVsSq) || (a.idx - b.idx));
  const topWinners = sortedDesc.slice(0, TOP_N).map(toRankItem);
  const topLosers = sortedAsc.slice(0, TOP_N).map(toRankItem);

  const statePolicyByAbbr = {};
  for (let s = 0; s < nStates; s++) {
    const sp = activePath.statePolicies[s];
    if (sp) {
      statePolicyByAbbr[sp.abbr] = {
        ...sp,
        muniSpread: activePath.stateMuniSpread[s],
        kCentered: activePath.stateKCentered[s],
      };
    }
  }
  const statePolicySummary = {
    overriddenCount: activePath.fedOverriddenCount,
    overriddenAbbrs: activePath.fedOverriddenAbbrs,
    overrides: normOverrides,
    byAbbr: statePolicyByAbbr,
  };

  return {
    turn: turnState?.turn ?? 0,
    year: turnState?.year ?? baseline.year0,
    nationalGdp: activePath.nationalGdp,
    sqNationalGdp: sqPath.nationalGdp,
    nationMicroSummary: {
      median_income: activePath.natMedInc,
      median_rent: activePath.natMedRent,
      home_value: activePath.natHomeVal,
      rent_burden: activePath.natRentBurden,
    },
    states,
    akHi,
    akHiSplit,
    rural: {
      population: activePath.ruralPop,
      net_migration: activePath.ruralNetMig,
      net_migration_rate: activePath.ruralNetMigRate,
    },
    cities,
    cityById,
    stateGdp: activePath.stateGdp,
    stateGdpHat: activePath.stateGdpHat,
    stateGrowth: activePath.stateGrowth,
    stateGdpVsSq,
    stateShortage: activePath.stateShortage,
    statePop: activePath.statePop,
    stateNetMig: activePath.stateNetMig,
    stateCumMigRate: activePath.stateCumMigRate,
    stateMuniSpread: activePath.stateMuniSpread,
    statePolicySummary,
    cityGdp: activePath.cityGdp,
    cityGdpHat: activePath.cityGdpHat,
    cityGrowth: activePath.cityGrowth,
    cityGdpVsSq,
    cityShortage: activePath.cityShortage,
    cityPop: activePath.cityPop,
    cityNetMig: activePath.cityNetMig,
    cityCumMigRate: activePath.cityCumMigRate,
    topWinners,
    topLosers,
    _activePath: activePath,
    _sqPath: sqPath,
    _akHiPair: akHiPairState,
  };
}

/**
 * Step cumulative zero-sum migration & regional projection across every turn `0..horizon`
 * of a `Trajectory` (both Active and Status Quo counterfactual paths).
 *
 * @param {import("./types.js").BaselineData} baseline
 * @param {import("./types.js").Trajectory} trajectory
 * @param {object} [opts] - `{ params = PARAMS_V3, stateOverrides = null }` or a PARAMS registry directly
 */
export function projectTrajectory(baseline, trajectory, opts = {}) {
  if (!baseline || !baseline.regional) {
    throw new Error("projectTrajectory: baseline.regional is missing");
  }
  if (!trajectory || !Array.isArray(trajectory.turns) || trajectory.turns.length === 0) {
    throw new Error("projectTrajectory: valid Trajectory with turns[] required");
  }
  const isRegistryDirect = opts && typeof opts.mig_income_elas === "object";
  const params = isRegistryDirect ? opts : (opts?.params ?? PARAMS_V3);
  const stateOverrides = isRegistryDirect
    ? (trajectory.stateOverrides ?? null)
    : (opts?.stateOverrides !== undefined ? opts.stateOverrides : (trajectory.stateOverrides ?? null));
  const nTurns = trajectory.turns.length;
  const turns = new Array(nTurns);
  let prev = null;
  for (let t = 0; t < nTurns; t++) {
    const polTurn = trajectory.turns[t];
    const sqTurn = trajectory.sqTurns?.[t] ?? polTurn;
    const snap = projectTurn(baseline, polTurn, sqTurn, {
      prevSnapshot: prev,
      params,
      stateOverrides,
    });
    turns[t] = snap;
    prev = snap;
  }
  return {
    horizon: trajectory.horizon ?? (nTurns - 1),
    turns,
  };
}

/**
 * Project regional metrics across all hex cells (length world.n = 10,530) in < 2 ms.
 * Non-US cells (water/foreign, where world.owner[i] < 0) always receive null.
 *
 * Supported metrics:
 *   "prosperity" (gdpVsSq), "shortage", "trade_exposure", "growth" (gdpHat - 1),
 *   "migration" (cumulative net domestic migration rate since 2025: cityCumMigRate / stateCumMigRate).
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
  } else if (metric === "growth") {
    if (!snapshot) throw new Error("projectCells: snapshot is required for metric \"growth\"");
    cityArr = snapshot.cityGrowth;
    stateArr = snapshot.stateGrowth;
  } else if (metric === "migration") {
    if (!snapshot) throw new Error("projectCells: snapshot is required for metric \"migration\"");
    cityArr = snapshot.cityCumMigRate;
    stateArr = snapshot.stateCumMigRate;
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
