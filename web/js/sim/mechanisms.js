// Pure economic mechanism functions for all balanced channels (v0.5 incl. Labour & Housing civics,
// external macro shocks, and GDP-weighted federalism incentive wedges).
// DOM-free ES module; imports strictly within web/js/sim/.
// Every scalar model constant is read from `p` (paramValues(PARAMS_V3)) or baseline data;
// numeric literals in code are restricted to {0, 1, 2, DT, 1e-12}.

import { CIVICS, LABOUR_COMP_SHIFTS } from "./params.js";
import { DT, DEFAULT_LABOUR_CIVIC, DEFAULT_HOUSING_CIVIC } from "./types.js";

const EPS = 1e-12;

export function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

/** Resolve active civic options (ownership, prices, money, labour, housing) to registered PARAMS_V3 scalars. */
export function resolveCivics(policy, p) {
  const ownOpt = CIVICS.ownership.options.find((o) => o.id === policy.ownership);
  const pcOpt = CIVICS.prices.options.find((o) => o.id === policy.prices);
  const monOpt = CIVICS.money.options.find((o) => o.id === policy.money);
  const labId = policy.labour === undefined ? DEFAULT_LABOUR_CIVIC : policy.labour;
  const labOpt = CIVICS.labour.options.find((o) => o.id === labId);
  const housId = policy.housing === undefined ? DEFAULT_HOUSING_CIVIC : policy.housing;
  const housOpt = CIVICS.housing.options.find((o) => o.id === housId);
  if (!ownOpt) throw new RangeError(`Unknown ownership civic: ${policy.ownership}`);
  if (!pcOpt) throw new RangeError(`Unknown prices civic: ${policy.prices}`);
  if (!monOpt) throw new RangeError(`Unknown money civic: ${policy.money}`);
  if (!labOpt) throw new RangeError(`Unknown labour civic: ${policy.labour}`);
  if (!housOpt) throw new RangeError(`Unknown housing civic: ${policy.housing}`);
  return {
    thetaStar: p[ownOpt.soeKey],
    piExprop: p[ownOpt.expropKey],
    chiPc: p[pcOpt.chiKey],
    betaCtrl: p[pcOpt.betaKey],
    phiPi: p[monOpt.piKey],
    phiY: p[monOpt.yKey],
    iotaFed: p[monOpt.iotaKey],
    muMon: p[monOpt.monKey],
    dMon: p[monOpt.dmonKey],
    rateBias: p[monOpt.biasKey],
    omegaLabStar: p[labOpt.omegaKey],
    deltaNairuStar: p[labOpt.nairuKey],
    wageCompStar: p[labOpt.compKey],
    omegaHousingStar: p[housOpt.omegaKey],
    shelterWedgeStar: p[housOpt.shelterKey],
    housingSupStar: p[housOpt.supplyKey],
  };
}

/** Step Labour civic state (reallocation TFP, structural NAIRU wedge, pre-tax wage compression) exponentially. */
export function stepLabourCivic(state, policy, p, dt, stateAgg = null) {
  const labId = policy.labour === undefined ? DEFAULT_LABOUR_CIVIC : policy.labour;
  const labOpt = CIVICS.labour.options.find((o) => o.id === labId);
  if (!labOpt) throw new RangeError(`Unknown labour civic: ${policy.labour}`);
  const dLabOm = stateAgg && stateAgg.dLabourOmega ? stateAgg.dLabourOmega : 0;
  const dNairuAgg = stateAgg && stateAgg.dNairu ? stateAgg.dNairu : 0;
  const dCompAgg = stateAgg && stateAgg.dWageComp ? stateAgg.dWageComp : 0;
  const omegaStar = Math.max(EPS, p[labOpt.omegaKey] + dLabOm);
  const nairuStar = Math.max(0, p[labOpt.nairuKey] + dNairuAgg);
  const compStar = Math.max(0, p[labOpt.compKey] + dCompAgg);
  const stepFrac = 1 - Math.pow(2, -dt / Math.max(EPS, p.labour_halflife_yr));
  const omegaLab = state.omegaLab + stepFrac * (omegaStar - state.omegaLab);
  const deltaNairu = state.deltaNairu + stepFrac * (nairuStar - state.deltaNairu);
  const wageComp = state.wageComp + stepFrac * (compStar - state.wageComp);
  return { omegaLab, deltaNairu, wageComp };
}

/**
 * Step Housing & Land civic state (spatial-allocation TFP, shelter wedge, regional supply multiplier,
 * housing waitlist shortage, incumbent mobility lock-in, and statutory rent-cap bite) exponentially.
 * Exact 1.0 / 0.0 no-op under "status_quo_zoning" with zero state overrides.
 */
export function stepHousingCivic(state, policy, p, dt, stateAgg = null) {
  const housId = policy.housing === undefined ? DEFAULT_HOUSING_CIVIC : policy.housing;
  const housOpt = CIVICS.housing.options.find((o) => o.id === housId);
  if (!housOpt) throw new RangeError(`Unknown housing civic: ${policy.housing}`);

  const dHousOm = stateAgg && stateAgg.dHousingOmega ? stateAgg.dHousingOmega : 0;
  const dHousSh = stateAgg && stateAgg.dHousingShelter ? stateAgg.dHousingShelter : 0;
  const dHousSup = stateAgg && stateAgg.dHousingSup ? stateAgg.dHousingSup : 0;
  const dHousShort = stateAgg && stateAgg.dHousingShortage ? stateAgg.dHousingShortage : 0;
  const dHousLock = stateAgg && stateAgg.dHousingLock ? stateAgg.dHousingLock : 0;

  const isFreeze = housId === "rent_freeze_alloc" ? 1 : 0;
  const omegaStar = Math.max(EPS, p[housOpt.omegaKey] + dHousOm);
  const shelterStar = p[housOpt.shelterKey] + dHousSh;
  const supplyDeltaStar = p[housOpt.supplyKey] + dHousSup;
  const shortageStar = clamp(isFreeze * p.housing_shortage_freeze + dHousShort, 0, 1);
  const lockStar = clamp(isFreeze * p.housing_lock_freeze + dHousLock, 0, 1);
  const stateFreezeShare = p.housing_shortage_freeze > EPS ? clamp(dHousShort / p.housing_shortage_freeze, 0, 1) : 0;
  const rentCapBiteStar = clamp((isFreeze + stateFreezeShare) * p.housing_rent_cap_bite, 0, 1);

  const prevOmega = state.omegaHousing ?? 1;
  const prevShelter = state.shelterWedge ?? 0;
  const prevSupDelta = state.housingSupplyDelta ?? 0;
  const prevShortage = state.housingShortage ?? 0;
  const prevLock = state.housingLock ?? 0;
  const prevRentCap = state.housingRentCapBite ?? 0;

  const stepFrac = 1 - Math.pow(2, -dt / Math.max(EPS, p.housing_halflife_yr));
  const omegaHousing = prevOmega + stepFrac * (omegaStar - prevOmega);
  const shelterWedge = prevShelter + stepFrac * (shelterStar - prevShelter);
  const housingSupplyDelta = prevSupDelta + stepFrac * (supplyDeltaStar - prevSupDelta);
  const housingSupplyMult = Math.max(EPS, 1 + housingSupplyDelta);
  // Repealing rent ceilings clears formal waitlists immediately, matching stepPriceControls.
  const housingShortage = shortageStar > 0
    ? clamp(prevShortage + stepFrac * (shortageStar - prevShortage), 0, 1)
    : 0;
  const housingLock = lockStar > 0
    ? clamp(prevLock + stepFrac * (lockStar - prevLock), 0, 1)
    : 0;
  const housingRentCapBite = rentCapBiteStar > 0
    ? clamp(prevRentCap + stepFrac * (rentCapBiteStar - prevRentCap), 0, 1)
    : 0;

  return {
    omegaHousing,
    shelterWedge,
    shelterRelief: -shelterWedge,
    housingSupplyDelta,
    housingSupplyMult,
    housingShortage,
    housingLock,
    housingRentCapBite,
  };
}

/** Solow balanced-growth trend rate g_bgp = g_A0 / (1 - alpha_k) + n_0. */
export function computeBalancedGrowthRate(p) {
  return p.tfp_base / (1 - p.alpha_k) + p.pop_growth_yr;
}

/** Raw SOE efficiency multiplier Omega_own(theta) = 1 - c1*theta - c2*theta^2. */
export function omegaOwnRaw(theta, p) {
  return Math.max(EPS, 1 - p.soe_linear * theta - p.soe_quad * theta * theta);
}

/** Soft-budget Treasury subsidy drain s_SOE(theta) = b1*theta + b2*theta^2 (share of GDP). */
export function soeSubsidyShare(theta, p) {
  return p.soe_bailout_linear * theta + p.soe_bailout_quad * theta * theta;
}

/** Step effective SOE share toward target with half-life soe_halflife_yr. */
export function stepOwnership(thetaSoe, thetaStar, dt, p) {
  const stepFrac = 1 - Math.pow(2, -dt / p.soe_halflife_yr);
  return thetaSoe + stepFrac * (thetaStar - thetaSoe);
}

/** Ownership TFP efficiency hat and excess soft-budget drain vs baseline theta0. */
export function computeOwnershipChannel(thetaSoe, theta0, p) {
  const omegaOwn = omegaOwnRaw(thetaSoe, p) / omegaOwnRaw(theta0, p);
  const sSoe = soeSubsidyShare(thetaSoe, p);
  const sSoeDrain = sSoe - soeSubsidyShare(theta0, p);
  return { omegaOwn, sSoe, sSoeDrain };
}

/** Step demographic population hat N_hat with CBO linear growth taper. */
export function stepPopulation(popHat, elapsedYr, dt, p) {
  const nRate = Math.max(0, p.pop_growth_yr - p.pop_growth_taper_yr * elapsedYr);
  return popHat * Math.exp(nRate * dt);
}

/** Step frontier TFP hat A_tech with private-share, corporate-tax, basic R&D, and optional shock growth channels. */
export function stepFrontierTfp(
  aHat,
  thetaSoe,
  theta0,
  corpTax,
  baseCorpTax,
  pubInvest,
  basePubInvest,
  dt,
  p,
  shockTfpGrowth = 0,
) {
  const privRatio = Math.max(EPS, (1 - thetaSoe) / Math.max(EPS, 1 - theta0));
  const corpRatio = Math.max(EPS, (1 - corpTax) / Math.max(EPS, 1 - baseCorpTax));
  const pubRatio = Math.max(p.rd_pub_floor, pubInvest) / Math.max(EPS, basePubInvest);
  let gA = p.tfp_base * Math.pow(privRatio, p.innov_soe_elas) * Math.pow(corpRatio, p.innov_tax_elas)
    + p.rd_spillover * Math.log(pubRatio);
  if (shockTfpGrowth !== 0) gA += shockTfpGrowth;
  return { aHat: aHat * Math.exp(gA * dt), gA };
}

/** Step public capital intensity hat K_g relative to balanced-growth trend (identically 1 on SQ). */
export function stepPublicCapital(kgHat, pubInvest, basePubInvest, gBgp, dt, p) {
  const kgRate = p.depr_kg + gBgp;
  const target = Math.pow(Math.max(EPS, pubInvest / Math.max(EPS, basePubInvest)), p.pub_cap_concavity);
  return Math.max(EPS, (1 - kgRate * dt) * kgHat + kgRate * dt * target);
}

/**
 * Step RoW trade & tariff channel:
 * - Landed import price hat keeps calibrated pass-through (0.92), plus optional supply-chain log spike.
 * - RER appreciation hits exports only (0.30).
 * - Armington sigma ramps from short-run to long-run over trade_ramp_quarters (scaled during supply-chain shocks).
 * - Sector efficiency combines immediate intermediate cost drag, export retaliation/RER loss
 *   (with 1/2 domestic factor reallocation), and 3-year time-to-build domestic onshoring.
 */
export function stepTradeChannel(state, policy, baseRates, baseline, pceImportShare, dt, p, shockImpulse = null) {
  const tauM = policy.tariff_rate;
  const tauM0 = baseRates.tariff_rate;
  let tradeRampQ = Math.abs(tauM - state.lastTariff) > EPS ? 0 : state.tradeRampQ;
  if (Math.abs(tauM - tauM0) > EPS || tradeRampQ > 0) {
    tradeRampQ = Math.min(p.trade_ramp_quarters, tradeRampQ + 1);
  }
  const rampFrac = p.trade_ramp_quarters > 0 ? tradeRampQ / p.trade_ramp_quarters : 1;
  const baseSigmaM = p.armington_sigma_sr + (p.armington_sigma - p.armington_sigma_sr) * rampFrac;
  const armScale = shockImpulse && shockImpulse.armingtonScale !== 1 ? shockImpulse.armingtonScale : 1;
  const sigmaM = armScale !== 1 ? baseSigmaM * armScale : baseSigmaM;

  const tariffRatio = (1 + tauM) / (1 + tauM0);
  const basePmHat = Math.pow(Math.max(EPS, tariffRatio), p.tariff_passthrough);
  const shockLnPm = shockImpulse && shockImpulse.importPriceLogSpike ? shockImpulse.importPriceLogSpike : 0;
  const pmHat = shockLnPm !== 0 ? basePmHat * Math.exp(shockLnPm) : basePmHat;
  const lnPm = Math.log(pmHat);
  const eRer = Math.pow(Math.max(EPS, tariffRatio), p.rer_offset);
  const tauX = p.retal_ratio * Math.max(0, tauM - tauM0);

  // One-time PCE import price pass-through into annualized CPI inflation (integrates to pceImportShare * lnPm)
  const dPiTariff = pceImportShare * (lnPm - state.lnPmSmooth);
  const lnPmSmooth = state.lnPmSmooth + dt * (lnPm - state.lnPmSmooth);

  // Gradual time-to-build domestic import-substitution progress
  const onshoreRate = 1 / Math.max(EPS, p.onshoring_quarters * DT);
  const onshoreLnPm = state.onshoreLnPm + dt * onshoreRate * (Math.max(0, lnPm) - state.onshoreLnPm);

  const nSec = baseline.sectorGdpShares0.length;
  const sectorTradeOmega = new Float64Array(nSec);
  let lnOmegaTrade = 0;
  let exportsNum = 0;
  let exportsDen = 0;
  for (let i = 0; i < nSec; i++) {
    const xHat = Math.pow(Math.max(EPS, (1 + baseline.sectorRetalWeight[i] * tauX) * eRer), -sigmaM);
    const lnOm = -baseline.sectorImportInput[i] * lnPm
      + (baseline.sectorExportShare[i] * (xHat - 1)) / 2
      + p.onshoring_offset_max * baseline.sectorImportComp[i] * onshoreLnPm;
    sectorTradeOmega[i] = Math.exp(lnOm);
    lnOmegaTrade += baseline.sectorGdpShares0[i] * lnOm;
    const expW = baseline.sectorGdpShares0[i] * baseline.sectorExportShare[i];
    exportsNum += expW * xHat;
    exportsDen += expW;
  }

  const omegaTrade = Math.exp(lnOmegaTrade);
  const exportsHat = exportsDen > 0 ? exportsNum / exportsDen : 1;
  const importRatio = Math.pow(pmHat, -sigmaM);

  return {
    tradeRampQ,
    sigmaM,
    pmHat,
    lnPm,
    eRer,
    tauX,
    dPiTariff,
    lnPmSmooth,
    onshoreLnPm,
    sectorTradeOmega,
    lnOmegaTrade,
    omegaTrade,
    importRatio,
    exportsHat,
  };
}

/** Taxable fiscal revenue shares of GDP (strictly federal policy rates; states auto-balance separately). */
export function computeFiscalRevenues(policy, baseRates, bases, pmHat, sigmaM, p) {
  const laborKeepRel = Math.max(EPS, (1 - policy.labor_tax) / Math.max(EPS, 1 - baseRates.labor_tax));
  const corpKeepRel = Math.max(EPS, (1 - policy.corp_tax) / Math.max(EPS, 1 - baseRates.corp_tax));
  const consRel = (1 + baseRates.consumption_tax) / (1 + policy.consumption_tax);
  const etiLaborAvoid = Math.max(0, p.eti_labor_total - p.labor_ext_elas);

  const revL = bases.labor_base * policy.labor_tax * Math.pow(laborKeepRel, etiLaborAvoid);
  const revK = bases.corp_base * policy.corp_tax * Math.pow(corpKeepRel, p.eti_corp);
  const revC = bases.consumption_base * policy.consumption_tax * Math.pow(consRel, p.eti_cons);
  const revT = bases.goods_import_base * policy.tariff_rate * Math.pow(Math.max(EPS, pmHat), -sigmaM);
  const revenuesGdp = revL + revK + revC + revT + bases.other_fixed_rev;

  return { revL, revK, revC, revT, revenuesGdp };
}

/**
 * Unclamped steady-state Laffer revenue functions (real revenue index per baseline GDP)
 * sharing the exact elasticity structure of computeFiscalRevenues + computeLaborSupply + stepTradeChannel.
 */
export function laborRevenueUnclamped(tauL, baseRates, bases, p) {
  if (tauL <= 0 || tauL >= 1) return 0;
  const keepRel = (1 - tauL) / (1 - baseRates.labor_tax);
  const laborIntElas = Math.max(0, p.labor_supply_total - p.labor_ext_elas);
  const etiLaborAvoid = Math.max(0, p.eti_labor_total - p.labor_ext_elas);
  const realLaborBase = Math.pow(keepRel, p.labor_ext_elas + laborIntElas);
  const taxShare = bases.labor_base * tauL * Math.pow(keepRel, etiLaborAvoid);
  return realLaborBase * taxShare;
}

export function corpRevenueUnclamped(tauK, baseRates, bases, p) {
  if (tauK <= 0 || tauK >= 1) return 0;
  const keepRel = (1 - tauK) / (1 - baseRates.corp_tax);
  return bases.corp_base * tauK * Math.pow(keepRel, p.eti_corp);
}

export function tariffRevenueUnclamped(tauM, baseRates, bases, p) {
  if (tauM <= 0) return 0;
  const pmHat = Math.pow((1 + tauM) / (1 + baseRates.tariff_rate), p.tariff_passthrough);
  return bases.goods_import_base * tauM * Math.pow(pmHat, -p.armington_sigma);
}

/** Real 10-year Treasury yield with Laubach slope, convex risk premium & hyperinflation floor. */
export function computeRealRate10y(debtGdp, debt0, piExp, neutralRate, p) {
  const bCrowd = piExp < p.debt_anchor_pi_thresh
    ? Math.max(-p.debt_crowd_floor, debtGdp - debt0)
    : Math.max(0, debtGdp - debt0);
  const debtExcess = Math.max(0, debtGdp - p.debt_nonlinear_thresh);
  const raw = neutralRate
    + p.debt_yield_slope * bCrowd
    + p.debt_nonlinear_slope * debtExcess * debtExcess;
  return Math.min(p.infl_max, raw);
}

/** Compute interest coupon rollover, outlays, deficit, and monetized deficit flow. */
export function stepFiscalAccounts(debtGdp, coupon, realRate10y, piExp, primaryOutlays, revenuesGdp, civics, dt, p) {
  const nomRate10y = Math.max(0, realRate10y + piExp);
  const nextCoupon = coupon + dt * p.debt_roll * (nomRate10y - coupon);
  const interestGdp = nextCoupon * debtGdp;
  const outlaysGdp = primaryOutlays + interestGdp;
  const deficitGdp = outlaysGdp - revenuesGdp;
  const mMon = civics.muMon * Math.max(0, deficitGdp - civics.dMon);
  return { coupon: nextCoupon, interestGdp, outlaysGdp, deficitGdp, mMon };
}

/** Update end-of-quarter Debt/GDP ratio accounting for seigniorage, official nominal GDP growth & sovereign solvency cap. */
export function updateDebtRatio(debtGdp, deficitGdp, mMon, yHat, yHatPrev, piOff, dt, p) {
  const gRealQ = (yHat / Math.max(EPS, yHatPrev) - 1) / dt;
  const denom = Math.max(EPS, 1 + dt * (gRealQ + piOff));
  return clamp((debtGdp + dt * (deficitGdp - mMon)) / denom, 0, p.debt_gdp_cap);
}

/** Fiscal demand stance f_t from spending & tax revenue shares. */
export function computeFiscalStance(pubInvest, transfers, revL, revK, p) {
  return p.fiscal_wt_pub_inv * pubInvest
    + p.fiscal_wt_transfers * transfers
    - p.fiscal_wt_labor_tax * revL
    - p.fiscal_wt_corp_tax * revK;
}

/**
 * Step short-run aggregate demand (output gap), standard Taylor total-response monetary rule,
 * market/official inflation, monetization overhang EMA, and inflation expectations.
 */
export function stepDemandAndMonetary(
  state,
  policy,
  civics,
  revL,
  revK,
  dPiTariff,
  mMon,
  neutralRate,
  piTarget,
  dt,
  p,
  shockImpulse = null,
) {
  const policyRate = Math.max(
    0,
    neutralRate + piTarget
      + civics.phiPi * (state.piMkt - piTarget)
      + civics.phiY * state.gap
      + civics.rateBias,
  );

  const fStance = computeFiscalStance(policy.public_invest, policy.transfers, revL, revK, p);
  const df = fStance - state.fBar;
  const fBar = state.fBar + dt * p.fiscal_ref_adapt * df;
  const slackCap = Math.max(p.fiscal_mult_neutral, p.fiscal_mult_slack);
  const psiSlack = (p.fiscal_mult_neutral * slackCap)
    / Math.max(EPS, p.fiscal_mult_neutral + (slackCap - p.fiscal_mult_neutral) * Math.exp(p.fiscal_mult_slope * state.gap));
  const dmEase = -p.mon_gap_sens * ((policyRate - state.piExp) - neutralRate);
  const shockDemand = shockImpulse && shockImpulse.demandImpulse ? shockImpulse.demandImpulse : 0;
  const rawGap = (1 - p.gap_reversion * dt) * state.gap + dt * psiSlack * df + dt * dmEase
    + (shockDemand !== 0 ? dt * shockDemand : 0);
  const gap = clamp(rawGap, p.gap_min, p.gap_max);

  // Market inflation uses current-quarter overhang m_over_t, then EMA updates m_over_{t+dt}
  const shockCpi = shockImpulse && shockImpulse.cpiImpulse ? shockImpulse.cpiImpulse : 0;
  const rawPiMkt = state.piExp + p.phillips_slope * gap + p.mon_infl_coeff * state.mOverhang + dPiTariff
    + (shockCpi !== 0 ? shockCpi : 0);
  const piMkt = clamp(rawPiMkt, p.infl_min, p.infl_max);
  const piOff = (1 - civics.chiPc * civics.betaCtrl) * piMkt;
  const mOverhang = state.mOverhang + dt * p.mon_ema_rate * (mMon - state.mOverhang);

  const highPiFlag = piMkt > p.exp_high_pi_thresh ? 1 : 0;
  const piExp = clamp(
    state.piExp + dt * (
      p.exp_anchor_speed * civics.iotaFed * (piTarget - state.piExp)
      + (p.exp_adapt_speed * (1 - civics.iotaFed) + p.exp_high_pi_accel * highPiFlag) * (piMkt - state.piExp)
    ),
    p.infl_min,
    p.infl_max,
  );

  return { policyRate, fStance, fBar, gap, piMkt, piOff, piExp, mOverhang };
}

/** Step price-control repressed gap, supply distortion Omega_price (incl. inflation & shock TFP drag), and shortages. */
export function stepPriceControls(repressedGapPrev, piMkt, piOff, civics, dt, p, shockImpulse = null) {
  const decayRate = civics.chiPc > 0 ? p.pc_decay_active : p.pc_decay_market;
  const capAmp = shockImpulse && shockImpulse.energyCapAmp && civics.chiPc > 0
    ? shockImpulse.energyCapAmp
    : 1;
  const gapFlow = capAmp !== 1 ? (piMkt - piOff) * capAmp : (piMkt - piOff);
  const repressedGap = clamp(
    repressedGapPrev * (1 - decayRate * dt)
      + dt * (gapFlow + p.pc_drift_kappa * civics.chiPc * civics.betaCtrl),
    0,
    p.pc_gap_max,
  );
  const inflExcess = Math.max(0, piMkt - p.infl_drag_thresh);
  let omegaPrice = Math.pow(Math.max(EPS, 1 - civics.betaCtrl * repressedGap), p.pc_supply_elas)
    / (1 + p.infl_tfp_drag * inflExcess);
  const tfpDrag = shockImpulse && shockImpulse.tfpLevelDrag ? shockImpulse.tfpLevelDrag : 0;
  if (tfpDrag !== 0) {
    omegaPrice *= Math.exp(-tfpDrag);
  }
  const shortage = civics.betaCtrl * (1 - Math.pow(Math.max(EPS, 1 - repressedGap), p.pc_shortage_elas));
  return { repressedGap, omegaPrice, shortage };
}

/** Compute user cost of private capital including Feldstein inflation risk and optional credit-crunch spread. */
export function computeUserCost(realRate10y, piExprop, piMkt, corpTax, p, shockSpread = 0) {
  const inflExcess = Math.max(0, piMkt - p.infl_drag_thresh);
  const num = Math.max(
    EPS,
    realRate10y + p.depr_k + piExprop + p.infl_usercost_risk * inflExcess
      + (shockSpread !== 0 ? shockSpread : 0),
  );
  const den = Math.max(EPS, 1 - p.corp_tax_deduct * corpTax);
  return num / den;
}

/** Step Solow balanced-growth private capital stock hat K_p. */
export function stepPrivateCapital(kpHat, yHatPrev, thetaSoe, theta0, uK, uK0, gBgp, dt, p) {
  const norm0 = (1 - theta0) + p.soe_inv_replace * theta0;
  const invFactor = ((1 - thetaSoe) * Math.pow(uK0 / Math.max(EPS, uK), p.inv_usercost_elas)
    + p.soe_inv_replace * thetaSoe) / Math.max(EPS, norm0);
  const ipHat = yHatPrev * invFactor;
  const nextKp = Math.max(EPS, (1 - p.depr_k * dt) * kpHat + (p.depr_k + gBgp) * dt * ipHat);
  return { kpHat: nextKp, ipHat };
}

/** Compute effective labor keep-share, extensive LFP, structural NAIRU, intensive hours, Okun unemployment, and total hours. */
export function computeLaborSupply(
  popHat,
  policy,
  baseRates,
  keep0,
  shortage,
  gap,
  unemp0,
  p,
  deltaNairu = 0,
  stateAgg = null,
) {
  const effLaborTax = stateAgg && stateAgg.dTaxLabor
    ? clamp(policy.labor_tax + stateAgg.dTaxLabor, 0, 1 - EPS)
    : policy.labor_tax;
  const effConsTax = stateAgg && stateAgg.dTaxCons
    ? Math.max(0, policy.consumption_tax + stateAgg.dTaxCons)
    : policy.consumption_tax;
  const excessTr = Math.max(0, policy.transfers - baseRates.transfers);
  const keepEff = Math.max(
    EPS,
    (1 - effLaborTax - p.transfer_work_drag * excessTr) / (1 + effConsTax),
  );
  const keepRatio = keepEff / Math.max(EPS, keep0);
  const laborIntElas = Math.max(0, p.labor_supply_total - p.labor_ext_elas);
  const uStar = clamp(unemp0 + deltaNairu, p.unemp_floor, p.unemp_cap);
  const lPotRaw = popHat * Math.pow(keepRatio, p.labor_ext_elas);
  const lPotHat = lPotRaw * ((1 - uStar) / Math.max(EPS, 1 - unemp0));
  const hoursHat = Math.max(EPS, Math.pow(keepRatio, laborIntElas) * (1 - p.queue_hours_drag * shortage));
  const unemployment = clamp(
    uStar - p.okun_beta * gap + p.pc_unemp_drag * shortage,
    p.unemp_floor,
    p.unemp_cap,
  );
  const lEmpHat = lPotRaw * ((1 - unemployment) / Math.max(EPS, 1 - unemp0));
  const totalHoursHat = Math.max(EPS, lEmpHat * hoursHat);
  return { keepEff, lPotRaw, lPotHat, hoursHat, uStar, unemployment, lEmpHat, totalHoursHat };
}

/** Evaluate Y_pot_hat and Y_hat strictly from current end-of-quarter stocks so logs sum with zero residual. */
export function computeOutputHats(factors, p) {
  const omegaLab = factors.omegaLab ?? 1;
  const omegaHousing = factors.omegaHousing ?? 1;
  let yPotHat = factors.aHat
    * factors.omegaOwn
    * factors.omegaPrice
    * factors.omegaTrade
    * omegaLab
    * Math.pow(factors.kpHat, p.alpha_k)
    * Math.pow(factors.kgHat, p.pub_cap_elas)
    * Math.pow(factors.hoursHat * factors.lPotHat, 1 - p.alpha_k);
  if (omegaHousing !== 1) yPotHat *= omegaHousing;
  const yHat = yPotHat * Math.exp(factors.gap);
  return { yPotHat, yHat };
}

/** Compute per-quintile baseline (t=0) paper income normalizing denominators. */
export function computeQuintileBaselines(baseRates, quintiles, p) {
  const nQ = quintiles.market_income_shares.length;
  const qBase = new Float64Array(nQ);
  const laborShare = 1 - p.alpha_k;
  for (let i = 0; i < nQ; i++) {
    const mkt = quintiles.market_income_shares[i] * laborShare
      * (1 - quintiles.labor_tax_rel_mult[i] * baseRates.labor_tax);
    const tr = quintiles.transfer_shares[i] * baseRates.transfers;
    qBase[i] = Math.max(EPS, mkt + tr);
  }
  return qBase;
}

/**
 * Compute real purchasing power across all 5 quintiles (both pre-shortage paper and shortage-adjusted Today),
 * incorporating zero-sum Labour civic wage compression, Q1 structural unemployment incidence,
 * Housing civic shelter-cost relief/burden (with housing_q1_inc on Q1), and state tax wedges.
 */
export function computeQuintileWelfare(
  yHat,
  popHat,
  policy,
  baseRates,
  pmHat,
  piMkt,
  shortage,
  quintiles,
  pceImportShare,
  qBase,
  p,
  wageComp = 0,
  deltaNairu = 0,
  shelterWedge = 0,
  stateAgg = null,
) {
  const nQ = qBase.length;
  const quintileToday = new Float64Array(nQ);
  const quintilePaper = new Float64Array(nQ);
  const quintileMktShares = new Float64Array(nQ);
  const laborShare = 1 - p.alpha_k;
  const yPerCap = yHat / Math.max(EPS, popHat);
  const effLaborTax = stateAgg && stateAgg.dTaxLabor
    ? clamp(policy.labor_tax + stateAgg.dTaxLabor, 0, 1 - EPS)
    : policy.labor_tax;
  const effConsTax = stateAgg && stateAgg.dTaxCons
    ? Math.max(0, policy.consumption_tax + stateAgg.dTaxCons)
    : policy.consumption_tax;
  const consPriceFactor = (1 + effConsTax) / (1 + baseRates.consumption_tax);
  const inflExcess = Math.max(0, piMkt - p.infl_drag_thresh);
  const inflWageFactor = 1 + p.infl_wage_drag * inflExcess;
  const shortageHaircut = Math.max(0, 1 - p.shortage_welfare_wt * shortage);

  let shareSum = 0;
  for (let i = 0; i < nQ; i++) {
    const shift = i < LABOUR_COMP_SHIFTS.length ? LABOUR_COMP_SHIFTS[i] : 0;
    const wi = Math.max(0, quintiles.market_income_shares[i] + wageComp * shift);
    quintileMktShares[i] = wi;
    shareSum += wi;
  }
  if (shareSum > EPS && Math.abs(shareSum - 1) > EPS) {
    for (let i = 0; i < nQ; i++) quintileMktShares[i] /= shareSum;
  }

  // Low-skill excess structural unemployment incidence on Q1 market earnings (conserving sum_q w_q === 1)
  const excessNairu = Math.max(0, deltaNairu);
  if (excessNairu > 0 && nQ > 2) {
    const q1Haircut = clamp(p.lab_unemp_q1_inc * excessNairu, 0, 1);
    const q1Loss = quintileMktShares[0] * q1Haircut;
    quintileMktShares[0] -= q1Loss;
    const lastIdx = nQ - 1;
    const prevIdx = lastIdx - 1;
    const upperSum = quintileMktShares[prevIdx] + quintileMktShares[lastIdx];
    if (upperSum > EPS) {
      quintileMktShares[prevIdx] += q1Loss * (quintileMktShares[prevIdx] / upperSum);
      quintileMktShares[lastIdx] += q1Loss * (quintileMktShares[lastIdx] / upperSum);
    } else {
      quintileMktShares[prevIdx] += q1Loss / 2;
      quintileMktShares[lastIdx] += q1Loss / 2;
    }
  }

  for (let i = 0; i < nQ; i++) {
    const gammaM = pceImportShare * quintiles.tradable_spend_rel_mult[i];
    const mkt = quintileMktShares[i] * laborShare * yPerCap
      * Math.max(0, 1 - quintiles.labor_tax_rel_mult[i] * effLaborTax);
    const tr = quintiles.transfer_shares[i] * policy.transfers * yPerCap;
    let denom = consPriceFactor * Math.pow(Math.max(EPS, pmHat), gammaM) * inflWageFactor;
    if (shelterWedge !== 0) {
      const qShelterMult = i === 0 ? p.housing_q1_inc : 1;
      denom *= Math.max(EPS, 1 + qShelterMult * shelterWedge);
    }
    const paper = Math.max(0, (mkt + tr) / Math.max(EPS, denom * qBase[i]));
    quintilePaper[i] = paper;
    quintileToday[i] = paper * shortageHaircut;
  }

  // Quintile indices: 0 = Bottom 20% (Q1), 2 = Middle 20% (Q3 / median)
  return {
    quintileToday,
    quintilePaper,
    quintileMktShares,
    todayQ1: quintileToday[0],
    todayMed: quintileToday[2],
    paperMed: quintilePaper[2],
  };
}

/** Compute decomposed Tomorrow sustainability indicator and its three transparent factors. */
export function computeTomorrow(yPotHat, popHat, debtGdp, piExp, repressedGap, p) {
  const potentialOutput = yPotHat / Math.max(EPS, popHat);
  const d1 = Math.max(0, debtGdp - p.tmrw_debt_thresh1);
  const d2 = Math.max(0, debtGdp - p.tmrw_debt_thresh2);
  const debtFactor = Math.exp(-p.tmrw_debt_slope1 * d1 - p.tmrw_debt_slope2 * d2 * d2);
  const piExcess = Math.max(0, piExp - p.tmrw_infl_thresh);
  const stabilityFactor = 1 / (1 + p.tmrw_infl_wt * piExcess + p.tmrw_repressed_wt * repressedGap);
  const tomorrow = potentialOutput * debtFactor * stabilityFactor;
  return {
    tomorrow,
    tomorrowParts: { potentialOutput, debtFactor, stabilityFactor },
  };
}

/**
 * Compute conserved 20-sector output hats (sectorHats), dollar GDP (sectorGdp summing exactly to gdp),
 * and employment hats (sectorEmpHats summing to lEmpHat under baseline job shares).
 */
export function computeSectorProjections(
  yHat,
  gdp0,
  lEmpHat,
  factors,
  sectorTradeOmega,
  baseline,
  p,
  shockSectorLogTilts = null,
) {
  const nSec = baseline.sectorGdp0.length;
  const rawGdp = new Float64Array(nSec);
  const sectorGdp = new Float64Array(nSec);
  const sectorHats = new Float64Array(nSec);
  const sectorEmpHats = new Float64Array(nSec);
  const omegaLab = factors.omegaLab ?? 1;
  const omegaHousing = factors.omegaHousing ?? 1;
  const hL = factors.hoursHat * factors.lPotHat;
  const kgPow = Math.pow(factors.kgHat, p.pub_cap_elas);

  let rawSum = 0;
  for (let i = 0; i < nSec; i++) {
    const alphaI = baseline.sectorAlphaK[i];
    let yTilde = factors.aHat
      * Math.pow(factors.omegaOwn, baseline.sectorSoeWeight[i])
      * Math.pow(factors.omegaPrice, baseline.sectorPriceCapWeight[i])
      * omegaLab
      * sectorTradeOmega[i]
      * Math.pow(factors.kpHat, alphaI)
      * kgPow
      * Math.pow(hL, 1 - alphaI)
      * Math.exp(baseline.sectorCycBeta[i] * factors.gap);
    if (omegaHousing !== 1) yTilde *= omegaHousing;
    if (shockSectorLogTilts && shockSectorLogTilts[i] !== 0) {
      yTilde *= Math.exp(shockSectorLogTilts[i]);
    }
    const val = baseline.sectorGdp0[i] * yTilde;
    rawGdp[i] = val;
    rawSum += val;
  }

  const gdp = gdp0 * yHat;
  const scale = gdp / Math.max(EPS, rawSum);
  let empDen = 0;
  for (let i = 0; i < nSec; i++) {
    const g = rawGdp[i] * scale;
    sectorGdp[i] = g;
    const hat = g / Math.max(EPS, baseline.sectorGdp0[i]);
    sectorHats[i] = hat;
    empDen += baseline.sectorJobShares0[i] * (hat / Math.max(EPS, yHat));
  }

  const empScale = lEmpHat / Math.max(EPS, empDen * Math.max(EPS, yHat));
  for (let i = 0; i < nSec; i++) {
    sectorEmpHats[i] = sectorHats[i] * empScale;
  }

  return { sectorHats, sectorGdp, sectorEmpHats };
}
