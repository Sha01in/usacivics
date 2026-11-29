// Shift-share regional incidence, FAF5 mean-zero trade tilt, zero-sum Rosen-Roback domestic
// migration, regional housing/micro indicators, city yield projection, and fast hex-grid lenses.
// Pure DOM-free ES module (imports nothing outside web/js/sim/).

import { SECTOR_KEYS, SECTOR_INDEX } from "./types.js";
import { PARAMS_V2, CIVICS, paramValues } from "./params.js";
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
const EPS = 1e-12;
const MIG_SHORTAGE_WAITLIST_WT = 0.15; // Carbon #85 §3.8: in-migration into price-capped cities intensifies local waitlists
const CONSTRUCTION_IDX = SECTOR_INDEX.construction;

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

function resolveParamMap(params) {
  if (!params) return paramValues(PARAMS_V2);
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
 * incorporating shift-share, FAF5 trade tilt, zero-sum domestic migration, labor-share GDP feedback,
 * and regional micro indicators (unemployment, employment, income, rent, home value, rent burden, shortage).
 */
function computeSinglePath(baseline, turnState, prevPath, p) {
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
  const cityPop = new Float64Array(nCities);
  const cityNetMig = new Float64Array(nCities);
  const cityNetMigRate = new Float64Array(nCities);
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
      cityPop,
      cityNetMig,
      cityNetMigRate,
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
    };
  }

  // --- Pass 1: Shift-share + mean-zero FAF5 trade-tilt pre-migration sector GDPs ---
  const stateGdpPre = new Float64Array(nStateUnits);
  const cityGdpPre = new Float64Array(nCities);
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
    for (let u = 0; u < nStateUnits; u++) {
      const idx = u * N_SECTORS + i;
      const tilt = sEffShock !== 0 ? stateTradeTiltWeight[idx] * sEffShock : 0;
      const y = stateSectorGdp0[idx] * hat * (1 + tilt);
      stateSectorPre[idx] = y;
      stateGdpPre[u] += y;
    }

    const cEffShock = shock * cityTiltScale;
    for (let c = 0; c < nCities; c++) {
      const idx = c * N_SECTORS + i;
      const tilt = cEffShock !== 0 ? cityTradeTiltWeight[idx] * cEffShock : 0;
      const y = citySectorGdp0[idx] * hat * (1 + tilt);
      citySectorPre[idx] = y;
      cityGdpPre[c] += y;
    }
  }

  // --- Pass 2: Natural demographic step + zero-sum Rosen-Roback domestic migration ---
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

  // 2a. States (49 mapped + AK_HI = 50 units)
  const stateMigRaw = new Float64Array(nStateUnits);
  let stateMigWeightedNum = 0;
  let stateMigWeightedDen = 0;
  for (let u = 0; u < nStateUnits; u++) {
    const g0 = reg.stateGdp0[u];
    const gHatPre = g0 > 0 ? stateGdpPre[u] / g0 : gdpHatNat;
    const relOutPre = Math.max(1e-6, gHatPre / Math.max(EPS, gdpHatNat));
    const shBase = shortageNat > 0 ? clamp(shortageNat * reg.statePriceCapWeight[u], 0, 1) : 0;
    const rawScore = p.mig_income_elas * Math.log(relOutPre)
      - p.mig_rent_elas * (prevStateRb[u] - prevNatRb)
      - p.mig_shortage_elas * (shBase - shortageNat);
    const mRaw = lockFactor * clamp(rawScore, -p.mig_rate_cap, p.mig_rate_cap);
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
    const gHatPre = g0 > 0 ? cityGdpPre[c] / g0 : gdpHatNat;
    const relOutPre = Math.max(1e-6, gHatPre / Math.max(EPS, gdpHatNat));
    const shBase = shortageNat > 0 ? clamp(shortageNat * reg.cityPriceCapWeight[c], 0, 1) : 0;
    const rawScore = p.mig_income_elas * Math.log(relOutPre)
      - p.mig_rent_elas * (prevCityRb[c] - prevNatRb)
      - p.mig_shortage_elas * (shBase - shortageNat);
    cityUnitMigRaw[c] = lockFactor * clamp(rawScore, -p.mig_rate_cap, p.mig_rate_cap);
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
    stateLnMig[u] = Math.log(r);
  }
  const cityMigRatio = new Float64Array(nCities);
  const cityLnMig = new Float64Array(nCities);
  for (let c = 0; c < nCities; c++) {
    const r = reg.cityPop0[c] > 0
      ? Math.max(1e-6, (cityPop[c] / reg.cityPop0[c]) / Math.max(EPS, popHat))
      : 1;
    cityMigRatio[c] = r;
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
    // Keep city aggregate neutral to pure population-feedback normalization drift
    const cityNorm = cityPostSum > EPS && cityPreSum > EPS ? cityPreSum / cityPostSum : 1;
    for (let c = 0; c < nCities; c++) {
      const idx = c * N_SECTORS + i;
      const val = citySectorGdp[idx] * cityNorm;
      citySectorGdp[idx] = val;
      cityGdp[c] += val;
    }
  }

  // --- Pass 4: Regional micro indicators (Carbon #85 §3) ---
  const constRatio = Math.max(1e-6, effHats[CONSTRUCTION_IDX] / Math.max(EPS, gdpHatNat));
  const rentSupplyFactor = Math.pow(constRatio, -p.rent_supply_elas);
  const rentCapFactor = Math.max(0.1, 1 - p.rent_cap_pass * chiPc * repressedGap);
  const homeRateFactor = Math.exp(-p.home_rate_semi_elas * (realRate10y - realRate0));
  const homeSoeFactor = Math.max(0.1, 1 - p.home_soe_disc * (thetaSoe - theta0));
  const empScaleBase = lPotRaw / Math.max(EPS, popHat);
  const uDeltaNat = uNat - baseline.unemp0;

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
    const unemp = clamp(u0 + uDeltaNat - p.reg_okun_beta * Math.log(yPcRatio), p.unemp_floor, p.unemp_cap);
    stateUnemp[u] = unemp;
    stateEmp[u] = reg.stateEmp0[u] * pRatio * empScaleBase * ((1 - unemp) / Math.max(EPS, 1 - u0));

    const inc0 = reg.stateMedianIncome0[u];
    const inc = Math.max(1, inc0 * paperMed * Math.pow(yPcRatio, p.reg_inc_output_elas));
    stateMedInc[u] = inc;

    const rentMktHat = (inc / Math.max(EPS, inc0)) * Math.pow(nMig, p.rent_mig_elas) * rentSupplyFactor;
    const rent = Math.max(1, reg.stateMedianRent0[u] * rentMktHat * rentCapFactor);
    stateMedRent[u] = rent;
    stateHomeVal[u] = Math.max(1, reg.stateHomeValue0[u] * rentMktHat * homeRateFactor * homeSoeFactor);
    stateRentBurden[u] = (rent * 12) / Math.max(EPS, inc);

    const waitlist = MIG_SHORTAGE_WAITLIST_WT * chiPc * repressedGap * Math.max(0, nMig - 1);
    stateShortage[u] = shortageNat > 0 || waitlist > 0
      ? clamp(shortageNat * reg.statePriceCapWeight[u] + waitlist, 0, 1)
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
    const unemp = clamp(u0 + uDeltaNat - p.reg_okun_beta * Math.log(yPcRatio), p.unemp_floor, p.unemp_cap);
    cityUnemp[c] = unemp;
    cityEmp[c] = reg.cityEmp0[c] * pRatio * empScaleBase * ((1 - unemp) / Math.max(EPS, 1 - u0));

    const inc0 = reg.cityMedianIncome0[c];
    const inc = Math.max(1, inc0 * paperMed * Math.pow(yPcRatio, p.reg_inc_output_elas));
    cityMedInc[c] = inc;

    const rentMktHat = (inc / Math.max(EPS, inc0)) * Math.pow(nMig, p.rent_mig_elas) * rentSupplyFactor;
    const rent = Math.max(1, reg.cityMedianRent0[c] * rentMktHat * rentCapFactor);
    cityMedRent[c] = rent;
    cityHomeVal[c] = reg.cityHasHomeValue[c]
      ? Math.max(1, reg.cityHomeValue0[c] * rentMktHat * homeRateFactor * homeSoeFactor)
      : NaN;
    cityRentBurden[c] = (rent * 12) / Math.max(EPS, inc);

    const waitlist = MIG_SHORTAGE_WAITLIST_WT * chiPc * repressedGap * Math.max(0, nMig - 1);
    cityShortage[c] = shortageNat > 0 || waitlist > 0
      ? clamp(shortageNat * reg.cityPriceCapWeight[c] + waitlist, 0, 1)
      : 0;
  }

  // National micro summary for next-turn rent-burden centering and nationMicro()
  const natMedInc = Math.max(1, baseline.medianIncome0 * paperMed);
  const natRentMktHat = paperMed * rentSupplyFactor;
  const natMedRent = Math.max(1, baseline.medianRent0 * natRentMktHat * rentCapFactor);
  const natHomeVal = Math.max(1, baseline.homeValue0 * natRentMktHat * homeRateFactor * homeSoeFactor);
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
    cityPop,
    cityNetMig,
    cityNetMigRate,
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
 * Project a national turn state (and same-year Status Quo counterfactual) onto all
 * 49 states, off-map AK_HI, and all 524 CBSAs with zero-sum migration and micro indicators.
 *
 * Backward-compatible call signatures:
 *   projectTurn(baseline, turnState, sqTurnState)
 *   projectTurn(baseline, turnState, sqTurnState, prevSnapshot, params)
 *   projectTurn(baseline, turnState, sqTurnState, { prevSnapshot, sqPrevSnapshot, params })
 */
export function projectTurn(baseline, turnState, sqTurnState = null, optsOrPrev = null, paramsArg = null) {
  if (!baseline || !baseline.regional) {
    throw new Error("projectTurn: baseline.regional is missing (pass states/cities/trade/world to buildBaseline)");
  }

  let prevSnap = null;
  let sqPrevSnap = null;
  let params = paramsArg;
  if (optsOrPrev && typeof optsOrPrev === "object") {
    if (optsOrPrev._activePath || optsOrPrev.states) {
      prevSnap = optsOrPrev;
    } else {
      prevSnap = optsOrPrev.prevSnapshot ?? optsOrPrev.prevSnap ?? null;
      sqPrevSnap = optsOrPrev.sqPrevSnapshot ?? null;
      if (params == null) params = optsOrPrev.params ?? null;
    }
  }
  const p = resolveParamMap(params);

  const reg = baseline.regional;
  const { nStates, akHiIdx, nStateUnits, nCities, workerYieldSectorIndices } = reg;

  const prevActivePath = prevSnap?._activePath ?? null;
  const activePath = computeSinglePath(baseline, turnState, prevActivePath, p);

  const hasSeparateSq = Boolean(sqTurnState && sqTurnState !== turnState);
  const prevSqPath = sqPrevSnap?._sqPath ?? sqPrevSnap?._activePath ?? prevSnap?._sqPath ?? null;
  const sqPath = hasSeparateSq
    ? computeSinglePath(baseline, sqTurnState, prevSqPath, p)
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
      employed: activePath.stateEmp[s],
      unemployment: activePath.stateUnemp[s],
      median_income: activePath.stateMedInc[s],
      median_rent: activePath.stateMedRent[s],
      home_value: activePath.stateHomeVal[s],
      rent_burden: activePath.stateRentBurden[s],
      shortage: sh,
      tradeOpen: reg.stateTradeOpen[s],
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

  // --- Off-map AK_HI residual ---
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
    employed: activePath.stateEmp[akHiIdx],
    unemployment: activePath.stateUnemp[akHiIdx],
    median_income: activePath.stateMedInc[akHiIdx],
    median_rent: activePath.stateMedRent[akHiIdx],
    home_value: activePath.stateHomeVal[akHiIdx],
    rent_burden: activePath.stateRentBurden[akHiIdx],
    shortage: akSh,
    tradeOpen: reg.stateTradeOpen[akHiIdx],
  };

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
  });

  const sortedDesc = pool.slice().sort((a, b) => (b.gdpVsSq - a.gdpVsSq) || (a.idx - b.idx));
  const sortedAsc = pool.slice().sort((a, b) => (a.gdpVsSq - b.gdpVsSq) || (a.idx - b.idx));
  const topWinners = sortedDesc.slice(0, TOP_N).map(toRankItem);
  const topLosers = sortedAsc.slice(0, TOP_N).map(toRankItem);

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
    cityGdp: activePath.cityGdp,
    cityGdpHat: activePath.cityGdpHat,
    cityGrowth: activePath.cityGrowth,
    cityGdpVsSq,
    cityShortage: activePath.cityShortage,
    cityPop: activePath.cityPop,
    cityNetMig: activePath.cityNetMig,
    topWinners,
    topLosers,
    _activePath: activePath,
    _sqPath: sqPath,
  };
}

/**
 * Step cumulative zero-sum migration & regional projection across every turn `0..horizon`
 * of a `Trajectory` (both Active and Status Quo counterfactual paths).
 *
 * @param {import("./types.js").BaselineData} baseline
 * @param {import("./types.js").Trajectory} trajectory
 * @param {object} [opts] - `{ params = PARAMS_V2 }` or a PARAMS registry directly
 */
export function projectTrajectory(baseline, trajectory, opts = {}) {
  if (!baseline || !baseline.regional) {
    throw new Error("projectTrajectory: baseline.regional is missing");
  }
  if (!trajectory || !Array.isArray(trajectory.turns) || trajectory.turns.length === 0) {
    throw new Error("projectTrajectory: valid Trajectory with turns[] required");
  }
  const params = opts && typeof opts.mig_income_elas === "object"
    ? opts
    : (opts?.params ?? PARAMS_V2);
  const nTurns = trajectory.turns.length;
  const turns = new Array(nTurns);
  let prev = null;
  for (let t = 0; t < nTurns; t++) {
    const polTurn = trajectory.turns[t];
    const sqTurn = trajectory.sqTurns?.[t] ?? polTurn;
    const snap = projectTurn(baseline, polTurn, sqTurn, { prevSnapshot: prev, params });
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
 * Supported metrics: "prosperity" (gdpVsSq), "shortage", "trade_exposure", "growth" (gdpHat - 1).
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
