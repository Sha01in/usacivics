// Deterministic National 20-Sector Dynamic Macroeconomic Engine (v0.5).
// Pure DOM-free ES module; imports strictly within web/js/sim/.
// Every scalar model constant comes from PARAMS_V3 / baseline; numeric literals are limited to {0, 1, 2, DT, 1e-12}.

import { PARAMS_V3, PRESETS, paramValues } from "./params.js";
import {
  MODEL_VERSION,
  BASELINE_YEAR,
  QUARTERS_PER_TURN,
  DT,
  SECTOR_KEYS,
  SECTOR_INDEX,
} from "./types.js";
import {
  clamp,
  resolveCivics,
  stepLabourCivic,
  stepHousingCivic,
  computeBalancedGrowthRate,
  stepOwnership,
  computeOwnershipChannel,
  stepPopulation,
  stepFrontierTfp,
  stepPublicCapital,
  stepTradeChannel,
  computeFiscalRevenues,
  computeRealRate10y,
  stepFiscalAccounts,
  updateDebtRatio,
  computeFiscalStance,
  stepDemandAndMonetary,
  stepPriceControls,
  computeUserCost,
  stepPrivateCapital,
  computeLaborSupply,
  computeOutputHats,
  computeQuintileBaselines,
  computeQuintileWelfare,
  computeTomorrow,
  computeSectorProjections,
} from "./mechanisms.js";
import {
  computeLogFactors,
  computeWaterfall,
  zeroWaterfall,
  buildTurnReport,
  buildPipelineItems,
} from "./attribution.js";
import {
  DEFAULT_HORIZON,
  MAX_HORIZON,
  makeSchedule,
  policyAtTurn,
  detectPresetId,
} from "./presets.js";
import { normalizeShock, evalShockAtQuarter } from "./shocks.js";
import { evaluateTrajectoryEvents } from "./events.js";
import { normalizeStateOverrides, aggregateStateOverrides } from "./federalism.js";

const EPS = 1e-12;
const CONSTRUCTION_IDX = SECTOR_INDEX.construction;

/**
 * Compute 8-channel log factors including Labour civic reallocation (`labor`) and
 * Housing civic spatial-allocation TFP (`prices`), preserving exact `< 1e-12` waterfall additivity.
 */
function computeEngineLogFactors(factors, p) {
  const logs = computeLogFactors(factors, p);
  const omegaLab = factors.omegaLab ?? 1;
  if (omegaLab !== 1) {
    logs.labor += Math.log(omegaLab);
  }
  const omegaHousing = factors.omegaHousing ?? 1;
  if (omegaHousing !== 1) {
    logs.prices += Math.log(omegaHousing);
  }
  return logs;
}

function resolveStateAgg(ctx, policy) {
  const agg = ctx?.stateAgg;
  if (!agg) return null;
  if (typeof agg === "function") return agg(policy) || null;
  return agg;
}

/** Normalize BaselineData (or raw { nation, macro } bundle) into canonical TypedArray baseline fields. */
function normalizeBaseline(input) {
  if (input && input.sectorGdp0 instanceof Float64Array && input.macro) {
    return input;
  }
  const nationDoc = input?.nation?.nation || input?.nation;
  const macroDoc = input?.macro;
  if (!nationDoc || !macroDoc) {
    throw new TypeError("engine.run requires BaselineData (from baseline.js) or { nation, macro }");
  }
  const nSec = SECTOR_KEYS.length;
  const gdp0 = nationDoc.gdp;
  const sectorGdp0 = new Float64Array(nSec);
  const sectorGdpShares0 = new Float64Array(nSec);
  const sectorJobShares0 = new Float64Array(nSec);
  const sectorAlphaK = new Float64Array(nSec);
  const sectorImportInput = new Float64Array(nSec);
  const sectorImportComp = new Float64Array(nSec);
  const sectorExportShare = new Float64Array(nSec);
  const sectorRetalWeight = new Float64Array(nSec);
  const sectorSoeWeight = new Float64Array(nSec);
  const sectorPriceCapWeight = new Float64Array(nSec);
  const sectorCycBeta = new Float64Array(nSec);

  let totalJobs = 0;
  for (let i = 0; i < nSec; i++) {
    const k = SECTOR_KEYS[i];
    const jk = k === "government" ? "public_admin" : k;
    totalJobs += nationDoc.jobs[jk] || 0;
  }
  for (let i = 0; i < nSec; i++) {
    const k = SECTOR_KEYS[i];
    const jk = k === "government" ? "public_admin" : k;
    sectorGdp0[i] = nationDoc.gdp_by_industry[k];
    sectorGdpShares0[i] = sectorGdp0[i] / Math.max(EPS, gdp0);
    sectorJobShares0[i] = (nationDoc.jobs[jk] || 0) / Math.max(EPS, totalJobs);
    const [alphaK, impIn, impComp, expSh, retal, soe, pc, cyc] = macroDoc.sectors[k];
    sectorAlphaK[i] = alphaK;
    sectorImportInput[i] = impIn;
    sectorImportComp[i] = impComp;
    sectorExportShare[i] = expSh;
    sectorRetalWeight[i] = retal;
    sectorSoeWeight[i] = soe;
    sectorPriceCapWeight[i] = pc;
    sectorCycBeta[i] = cyc;
  }
  return {
    year0: input?.nation?.year ?? BASELINE_YEAR,
    gdp0,
    pop0: nationDoc.population,
    employed0: nationDoc.employed,
    unemp0: nationDoc.unemployment,
    rentBurden0: typeof nationDoc.rent_burden === "number" ? nationDoc.rent_burden : 0,
    sectorGdp0,
    sectorGdpShares0,
    sectorJobShares0,
    sectorAlphaK,
    sectorImportInput,
    sectorImportComp,
    sectorExportShare,
    sectorRetalWeight,
    sectorSoeWeight,
    sectorPriceCapWeight,
    sectorCycBeta,
    macro: macroDoc,
  };
}

/** Extract baseline_2025 & quintiles safely whether macro is raw macro_baseline.json or flattened. */
function extractMacroParts(macroDoc) {
  const b25 = macroDoc.baseline_2025 || macroDoc;
  const baseRates = b25.combined_rates;
  const bases = b25.tax_bases_pct_gdp;
  const fed = b25.federal_accounts_pct_gdp;
  const mac = b25.macro;
  const quintiles = macroDoc.quintiles || b25.quintiles;
  return { baseRates, bases, fed, mac, quintiles };
}

/** Build immutable simulation context holding scalar params, shock spec, optional stateAgg, and t=0 constants. */
export function createContext(baselineInput, params = PARAMS_V3, opts = {}) {
  const baseline = normalizeBaseline(baselineInput);
  const p = typeof params.alpha_k === "number" ? params : paramValues(params);
  const { baseRates, bases, fed, mac, quintiles } = extractMacroParts(baseline.macro);

  const theta0 = p.soe_target_private;
  const gBgp = computeBalancedGrowthRate(p);
  const uK0 = computeUserCost(mac.real_neutral_rate, p.exprop_private, mac.initial_inflation, baseRates.corp_tax, p);
  const keep0 = (1 - baseRates.labor_tax) / (1 + baseRates.consumption_tax);
  const revL0 = bases.labor_base * baseRates.labor_tax;
  const revK0 = bases.corp_base * baseRates.corp_tax;
  const f0 = computeFiscalStance(baseRates.public_invest, baseRates.transfers, revL0, revK0, p);
  const debt0 = fed.debt_held_by_public;
  const qBase = computeQuintileBaselines(baseRates, quintiles, p);
  const shock = normalizeShock(opts?.shock);
  const stateAgg = opts?.stateAgg ?? null;

  return {
    baseline,
    p,
    baseRates,
    bases,
    fed,
    mac,
    quintiles,
    theta0,
    gBgp,
    uK0,
    keep0,
    f0,
    debt0,
    qBase,
    shock,
    stateAgg,
  };
}

/** Construct exact Turn-0 internal state and public NationalTurnState with zero baseline drift. */
export function createInitialState(baselineInput, policy = PRESETS.status_quo.policy, ctxOrParams = PARAMS_V3) {
  const ctx = ctxOrParams && ctxOrParams.baseline ? ctxOrParams : createContext(baselineInput, ctxOrParams);
  const { baseline, p, baseRates, bases, mac, quintiles, theta0, f0, debt0 } = ctx;
  const nSec = baseline.sectorGdp0.length;

  const sectorGdp = new Float64Array(baseline.sectorGdp0);
  const sectorHats = new Float64Array(nSec);
  const sectorEmpHats = new Float64Array(nSec);
  const sectorTradeOmega = new Float64Array(nSec);
  sectorHats.fill(1);
  sectorEmpHats.fill(1);
  sectorTradeOmega.fill(1);

  const nQ = quintiles.market_income_shares.length;
  const quintileToday = new Float64Array(nQ);
  quintileToday.fill(1);
  const quintileMktShares = Float64Array.from(quintiles.market_income_shares);

  const sqPolicy = PRESETS.status_quo.policy;
  const rev0 = computeFiscalRevenues(sqPolicy, baseRates, bases, 1, p.armington_sigma_sr, p);
  const primaryOutlays0 = baseRates.transfers + baseRates.public_invest + bases.other_fixed_gov_spending;
  const interest0 = mac.avg_debt_coupon * debt0;
  const outlays0 = primaryOutlays0 + interest0;
  const deficit0 = outlays0 - rev0.revenuesGdp;
  const policyRate0 = Math.max(0, mac.real_neutral_rate + mac.inflation_target + p.taylor_pi_indep * (mac.initial_inflation - mac.inflation_target));

  const { tomorrow, tomorrowParts } = computeTomorrow(1, 1, debt0, mac.initial_inflation, 0, p);

  const factors0 = {
    aHat: 1,
    omegaOwn: 1,
    omegaPrice: 1,
    omegaTrade: 1,
    omegaLab: 1,
    omegaHousing: 1,
    kpHat: 1,
    kgHat: 1,
    hoursHat: 1,
    lPotHat: 1,
    gap: 0,
  };
  const logFactors = computeEngineLogFactors(factors0, p);

  const internal = {
    quarter: 0,
    elapsedYr: 0,
    popHat: 1,
    thetaSoe: theta0,
    omegaLab: 1,
    deltaNairu: 0,
    wageComp: 0,
    omegaHousing: 1,
    shelterWedge: 0,
    housingSupplyDelta: 0,
    housingSupplyMult: 1,
    housingShortage: 0,
    housingLock: 0,
    housingRentCapBite: 0,
    aHat: 1,
    kpHat: 1,
    kgHat: 1,
    repressedGap: 0,
    piMkt: mac.initial_inflation,
    piOff: mac.initial_inflation,
    piExp: mac.initial_inflation,
    mOverhang: 0,
    lastMMon: 0,
    lastIpRatio: 1,
    fBar: f0,
    gap: 0,
    debtGdp: debt0,
    coupon: mac.avg_debt_coupon,
    yHat: 1,
    lnPmSmooth: 0,
    onshoreLnPm: 0,
    tradeRampQ: 0,
    lastTariff: baseRates.tariff_rate,
  };

  const wfZero = zeroWaterfall();
  const turnState = {
    turn: 0,
    year: baseline.year0,
    policy,
    tariffRate: baseRates.tariff_rate,
    gdp: baseline.gdp0,
    gdpPot: baseline.gdp0,
    gdpHat: 1,
    population: baseline.pop0,
    popHat: 1,
    employed: baseline.employed0,
    unemployment: baseline.unemp0,
    lPotRaw: 1,
    hoursHat: 1,
    totalHoursHat: 1,
    gdpPerHourHat: 1,
    todayMed: 1,
    todayQ1: 1,
    paperMed: 1,
    todayMedPaper: 1,
    tomorrow,
    tomorrowParts,
    inflation: mac.initial_inflation,
    inflationMkt: mac.initial_inflation,
    inflationOff: mac.initial_inflation,
    inflationExp: mac.initial_inflation,
    policyRate: policyRate0,
    realRate10y: mac.real_neutral_rate,
    debtGdp: debt0,
    deficitGdp: deficit0,
    revenuesGdp: rev0.revenuesGdp,
    outlaysGdp: outlays0,
    shortage: 0,
    shortageIndex: 0,
    repressedGap: 0,
    chiPc: 0,
    betaCtrl: 0,
    outputGap: 0,
    thetaSoe: theta0,
    omegaLab: 1,
    deltaNairu: 0,
    wageComp: 0,
    omegaHousing: 1,
    shelterWedge: 0,
    shelterRelief: 0,
    housingSupplyMult: 1,
    housingShortage: 0,
    housingLock: 0,
    housingRentCapBite: 0,
    rentBurden: baseline.rentBurden0 ?? 0,
    shockEnvelope: 0,
    kpHat: 1,
    kgHat: 1,
    importsHat: 1,
    exportsHat: 1,
    tradeOmega: 1,
    tradeTiltStrength: 0,
    sectorTradeOmega,
    sectorHats,
    sectorYHat: sectorHats,
    sectorGdp,
    sectorEmpHats,
    quintileToday,
    quintileMktShares,
    waterfallVsSq: wfZero,
    waterfallStep: zeroWaterfall(),
    pipeline: [],
    drivers: [],
    turnReport: [],
  };

  const report0 = buildTurnReport(turnState, turnState, wfZero, wfZero);
  turnState.drivers = report0;
  turnState.turnReport = report0;

  return { internal, turnState, logFactors };
}

/**
 * Advance one deterministic quarterly sub-step (dt = DT = 0.25 yr).
 * Mandatory evaluation order: update ALL end-of-quarter stocks FIRST, then evaluate
 * Y_pot_hat, Y_hat, sector projections, welfare, and logFactors strictly from those values.
 */
export function stepQuarter(internal, policy, ctx) {
  const { baseline, p, baseRates, bases, mac, theta0, gBgp, uK0, keep0, debt0 } = ctx;
  const civics = resolveCivics(policy, p);
  const quarter = (internal.quarter ?? 0) + 1;
  const stateAgg = resolveStateAgg(ctx, policy);
  const shockImp = evalShockAtQuarter(ctx.shock, quarter, p, internal, policy);

  // 1. Demographics, ownership, labour & housing civic transitions, and frontier TFP
  const popHat = stepPopulation(internal.popHat, internal.elapsedYr, DT, p);
  const thetaSoe = stepOwnership(internal.thetaSoe, civics.thetaStar, DT, p);
  const labCiv = stepLabourCivic(internal, policy, p, DT, stateAgg);
  const housCiv = stepHousingCivic(internal, policy, p, DT, stateAgg);
  const own = computeOwnershipChannel(thetaSoe, theta0, p);
  const effCorpTax = stateAgg && stateAgg.dTaxCorp
    ? clamp(policy.corp_tax + stateAgg.dTaxCorp, 0, 1 - EPS)
    : policy.corp_tax;
  const tfp = stepFrontierTfp(
    internal.aHat,
    thetaSoe,
    theta0,
    effCorpTax,
    baseRates.corp_tax,
    policy.public_invest,
    baseRates.public_invest,
    DT,
    p,
    shockImp.tfpGrowthBoost,
  );

  // 2. RoW tariffs, retaliation, inflation pass-through, onshoring & supply-chain shocks
  const trade = stepTradeChannel(internal, policy, baseRates, baseline, mac.pce_import_share, DT, p, shockImp);

  // 3. Public capital intensity
  const kgHat = stepPublicCapital(internal.kgHat, policy.public_invest, baseRates.public_invest, gBgp, DT, p);

  // 4. Strictly federal fiscal revenues, real 10y yield, coupon rollover, deficit & monetization flow
  const rev = computeFiscalRevenues(policy, baseRates, bases, trade.pmHat, trade.sigmaM, p);
  const primaryOutlays = policy.transfers + policy.public_invest + bases.other_fixed_gov_spending + own.sSoeDrain;
  const realRate10y = computeRealRate10y(internal.debtGdp, debt0, internal.piExp, mac.real_neutral_rate, p);
  const fisc = stepFiscalAccounts(
    internal.debtGdp,
    internal.coupon,
    realRate10y,
    internal.piExp,
    primaryOutlays,
    rev.revenuesGdp,
    civics,
    DT,
    p,
  );

  // 5. Short-run demand gap, Taylor monetary policy, inflation & expectations (incl. external shocks)
  const mon = stepDemandAndMonetary(
    internal,
    policy,
    civics,
    rev.revL,
    rev.revK,
    trade.dPiTariff,
    fisc.mMon,
    mac.real_neutral_rate,
    mac.inflation_target,
    DT,
    p,
    shockImp,
  );

  // 6. Price controls, repressed inflation, inflation/shock TFP drag & combined shortages
  const pc = stepPriceControls(internal.repressedGap, mon.piMkt, mon.piOff, civics, DT, p, shockImp);
  const totalShortage = housCiv.housingShortage > 0
    ? clamp(1 - (1 - pc.shortage) * (1 - housCiv.housingShortage), 0, 1)
    : pc.shortage;

  // 7. Private capital user cost (incl. credit-crunch spread & state corp tax wedge) & Solow accumulation
  const uK = computeUserCost(realRate10y, civics.piExprop, mon.piMkt, effCorpTax, p, shockImp.userCostSpread);
  const cap = stepPrivateCapital(internal.kpHat, internal.yHat, thetaSoe, theta0, uK, uK0, gBgp, DT, p);

  // 8. Labor supply, structural NAIRU, Okun unemployment & total hours
  const lab = computeLaborSupply(
    popHat,
    policy,
    baseRates,
    keep0,
    totalShortage,
    mon.gap,
    baseline.unemp0,
    p,
    labCiv.deltaNairu,
    stateAgg,
  );

  // 9. Evaluate Y_pot_hat and Y_hat AFTER updating current-quarter stocks (guarantees < 1e-12 waterfall)
  const factors = {
    aHat: tfp.aHat,
    omegaOwn: own.omegaOwn,
    omegaPrice: pc.omegaPrice,
    omegaTrade: trade.omegaTrade,
    omegaLab: labCiv.omegaLab,
    omegaHousing: housCiv.omegaHousing,
    kpHat: cap.kpHat,
    kgHat,
    hoursHat: lab.hoursHat,
    lPotHat: lab.lPotHat,
    gap: mon.gap,
  };
  const out = computeOutputHats(factors, p);
  const gdpPerHourHat = out.yHat / Math.max(EPS, lab.totalHoursHat);
  const importsHat = out.yHat * trade.importRatio;

  // 10. Realized Debt/GDP ratio update (uses official CPI piOff so repressed black-market prices do not erase official debt)
  const debtGdp = updateDebtRatio(internal.debtGdp, fisc.deficitGdp, fisc.mMon, out.yHat, internal.yHat, mon.piOff, DT, p);

  const nextInternal = {
    quarter,
    elapsedYr: internal.elapsedYr + DT,
    popHat,
    thetaSoe,
    omegaLab: labCiv.omegaLab,
    deltaNairu: labCiv.deltaNairu,
    wageComp: labCiv.wageComp,
    omegaHousing: housCiv.omegaHousing,
    shelterWedge: housCiv.shelterWedge,
    housingSupplyDelta: housCiv.housingSupplyDelta,
    housingSupplyMult: housCiv.housingSupplyMult,
    housingShortage: housCiv.housingShortage,
    housingLock: housCiv.housingLock,
    housingRentCapBite: housCiv.housingRentCapBite,
    aHat: tfp.aHat,
    kpHat: cap.kpHat,
    kgHat,
    repressedGap: pc.repressedGap,
    piMkt: mon.piMkt,
    piOff: mon.piOff,
    piExp: mon.piExp,
    mOverhang: mon.mOverhang,
    lastMMon: fisc.mMon,
    lastIpRatio: cap.ipHat / Math.max(EPS, internal.yHat),
    fBar: mon.fBar,
    gap: mon.gap,
    debtGdp,
    coupon: fisc.coupon,
    yHat: out.yHat,
    lnPmSmooth: trade.lnPmSmooth,
    onshoreLnPm: trade.onshoreLnPm,
    tradeRampQ: trade.tradeRampQ,
    lastTariff: policy.tariff_rate,
  };

  return {
    nextInternal,
    evalState: {
      civics,
      factors,
      stateAgg,
      shockEnvelope: shockImp.envelope,
      shockSectorLogTilts: shockImp.sectorLogTilts,
      yPotHat: out.yPotHat,
      yHat: out.yHat,
      popHat,
      lPotRaw: lab.lPotRaw,
      lEmpHat: lab.lEmpHat,
      unemployment: lab.unemployment,
      hoursHat: lab.hoursHat,
      totalHoursHat: lab.totalHoursHat,
      gdpPerHourHat,
      pmHat: trade.pmHat,
      lnOmegaTrade: trade.lnOmegaTrade,
      omegaTrade: trade.omegaTrade,
      sectorTradeOmega: trade.sectorTradeOmega,
      importsHat,
      exportsHat: trade.exportsHat,
      piMkt: mon.piMkt,
      piOff: mon.piOff,
      piExp: mon.piExp,
      policyRate: mon.policyRate,
      realRate10y,
      debtGdp,
      deficitGdp: fisc.deficitGdp,
      revenuesGdp: rev.revenuesGdp,
      outlaysGdp: fisc.outlaysGdp,
      shortage: totalShortage,
      repressedGap: pc.repressedGap,
      outputGap: mon.gap,
      thetaSoe,
      omegaLab: labCiv.omegaLab,
      deltaNairu: labCiv.deltaNairu,
      wageComp: labCiv.wageComp,
      omegaHousing: housCiv.omegaHousing,
      shelterWedge: housCiv.shelterWedge,
      shelterRelief: housCiv.shelterRelief,
      housingSupplyMult: housCiv.housingSupplyMult,
      housingShortage: housCiv.housingShortage,
      housingLock: housCiv.housingLock,
      housingRentCapBite: housCiv.housingRentCapBite,
      kpHat: cap.kpHat,
      kgHat,
    },
  };
}

/**
 * Advance one full annual turn (4 quarterly sub-steps) and assemble a complete NationalTurnState.
 */
export function step(internal, policy, ctx, turn) {
  let cur = internal;
  let lastEval = null;
  let sumPiMkt = 0;
  let sumPiOff = 0;
  for (let q = 0; q < QUARTERS_PER_TURN; q++) {
    const res = stepQuarter(cur, policy, ctx);
    cur = res.nextInternal;
    lastEval = res.evalState;
    sumPiMkt += lastEval.piMkt;
    sumPiOff += lastEval.piOff;
  }

  const avgPiMkt = sumPiMkt / QUARTERS_PER_TURN;
  const avgPiOff = sumPiOff / QUARTERS_PER_TURN;

  const { baseline, p, baseRates, mac, quintiles, qBase } = ctx;
  const ev = lastEval;
  const logFactors = computeEngineLogFactors(ev.factors, p);

  const welfare = computeQuintileWelfare(
    ev.yHat,
    ev.popHat,
    policy,
    baseRates,
    ev.pmHat,
    ev.piMkt,
    ev.shortage,
    quintiles,
    mac.pce_import_share,
    qBase,
    p,
    ev.wageComp,
    ev.deltaNairu,
    ev.shelterWedge,
    ev.stateAgg,
  );
  const tmrw = computeTomorrow(ev.yPotHat, ev.popHat, ev.debtGdp, ev.piExp, ev.repressedGap, p);
  const sectors = computeSectorProjections(
    ev.yHat,
    baseline.gdp0,
    ev.lEmpHat,
    ev.factors,
    ev.sectorTradeOmega,
    baseline,
    p,
    ev.shockSectorLogTilts,
  );
  const pipeline = buildPipelineItems(cur, policy, ev.civics, baseRates, p);

  const constHat = sectors.sectorHats[CONSTRUCTION_IDX] / Math.max(EPS, ev.yHat);
  const rentSupplyFactor = Math.pow(Math.max(EPS, constHat * ev.housingSupplyMult), -p.rent_supply_elas);
  const rentCapFactor = Math.max(EPS, 1 - p.rent_cap_pass * ev.civics.chiPc * ev.repressedGap)
    * Math.max(EPS, 1 - ev.housingRentCapBite);
  const rentBurden = (baseline.rentBurden0 || 0)
    * rentSupplyFactor
    * rentCapFactor
    * Math.max(EPS, 1 + ev.shelterWedge);

  const gdp = baseline.gdp0 * ev.yHat;
  const gdpPot = baseline.gdp0 * ev.yPotHat;
  const population = baseline.pop0 * ev.popHat;
  const employed = baseline.employed0 * ev.lEmpHat;
  const wfZero = zeroWaterfall();

  const turnState = {
    turn,
    year: baseline.year0 + turn,
    policy,
    tariffRate: policy.tariff_rate,
    gdp,
    gdpPot,
    gdpHat: ev.yHat,
    population,
    popHat: ev.popHat,
    employed,
    unemployment: ev.unemployment,
    lPotRaw: ev.lPotRaw,
    hoursHat: ev.hoursHat,
    totalHoursHat: ev.totalHoursHat,
    gdpPerHourHat: ev.gdpPerHourHat,
    todayMed: welfare.todayMed,
    todayQ1: welfare.todayQ1,
    paperMed: welfare.paperMed,
    todayMedPaper: welfare.paperMed,
    tomorrow: tmrw.tomorrow,
    tomorrowParts: tmrw.tomorrowParts,
    inflation: avgPiMkt,
    inflationMkt: avgPiMkt,
    inflationOff: avgPiOff,
    inflationExp: ev.piExp,
    policyRate: ev.policyRate,
    realRate10y: ev.realRate10y,
    debtGdp: ev.debtGdp,
    deficitGdp: ev.deficitGdp,
    revenuesGdp: ev.revenuesGdp,
    outlaysGdp: ev.outlaysGdp,
    shortage: ev.shortage,
    shortageIndex: ev.shortage,
    repressedGap: ev.repressedGap,
    chiPc: ev.civics.chiPc,
    betaCtrl: ev.civics.betaCtrl,
    outputGap: ev.outputGap,
    thetaSoe: ev.thetaSoe,
    omegaLab: ev.omegaLab,
    deltaNairu: ev.deltaNairu,
    wageComp: ev.wageComp,
    omegaHousing: ev.omegaHousing,
    shelterWedge: ev.shelterWedge,
    shelterRelief: ev.shelterRelief,
    housingSupplyMult: ev.housingSupplyMult,
    housingShortage: ev.housingShortage,
    housingLock: ev.housingLock,
    housingRentCapBite: ev.housingRentCapBite,
    rentBurden,
    shockEnvelope: ev.shockEnvelope,
    kpHat: ev.kpHat,
    kgHat: ev.kgHat,
    importsHat: ev.importsHat,
    exportsHat: ev.exportsHat,
    tradeOmega: ev.omegaTrade,
    tradeTiltStrength: ev.lnOmegaTrade,
    sectorTradeOmega: ev.sectorTradeOmega,
    sectorHats: sectors.sectorHats,
    sectorYHat: sectors.sectorHats,
    sectorGdp: sectors.sectorGdp,
    sectorEmpHats: sectors.sectorEmpHats,
    quintileToday: welfare.quintileToday,
    quintileMktShares: welfare.quintileMktShares,
    waterfallVsSq: wfZero,
    waterfallStep: zeroWaterfall(),
    pipeline,
    drivers: [],
    turnReport: [],
  };

  return { nextInternal: cur, turnState, logFactors };
}

/**
 * Fast single-path simulation sharing a prebuilt `ctx` (used by shapley.js for 14 intermediate coalitions
 * and by run() for the shock-free SQ baseline readout).
 */
export function runSinglePath(ctx, schedule, horizon = DEFAULT_HORIZON, opts = {}) {
  const h = clamp(Math.round(horizon), 1, MAX_HORIZON);
  const effCtx = opts && (opts.shock !== undefined || opts.stateAgg !== undefined)
    ? {
      ...ctx,
      shock: opts.shock !== undefined ? normalizeShock(opts.shock) : ctx.shock,
      stateAgg: opts.stateAgg !== undefined ? opts.stateAgg : ctx.stateAgg,
    }
    : ctx;
  const normalizedSchedule = Array.isArray(schedule) ? schedule : makeSchedule(schedule);
  const init = createInitialState(effCtx.baseline, policyAtTurn(normalizedSchedule, 0), effCtx);
  const turns = [init.turnState];
  let cur = init.internal;

  for (let t = 1; t <= h; t++) {
    const activePolicy = policyAtTurn(normalizedSchedule, t);
    const res = step(cur, activePolicy, effCtx, t);
    cur = res.nextInternal;
    turns.push(res.turnState);
  }
  return turns;
}

/**
 * Run a deterministic national simulation for `schedule` alongside the same-year Status Quo 2025 counterfactual.
 * Custom `opts.params` and `opts.shock` apply identically to BOTH Active Policy and Status Quo paths;
 * optional `opts.stateAgg` (Federalism GDP-weighted deltas) applies to Active Policy ONLY.
 *
 * @param {object} baseline - BaselineData (from baseline.js) or { nation, macro }
 * @param {string|object|Array} schedule - PresetId, PolicyPackage, or PolicySchedule
 * @param {object} [opts] - { horizon = 10, params = PARAMS_V3, presetId, shock, stateAgg, regionalSnapshots }
 * @returns {import("./types.js").Trajectory}
 */
export function run(baseline, schedule, opts = {}) {
  const horizon = clamp(Math.round(opts.horizon ?? DEFAULT_HORIZON), 1, MAX_HORIZON);
  const paramsReg = opts.params ?? PARAMS_V3;
  const shock = normalizeShock(opts.shock);
  const sqCtx = createContext(baseline, paramsReg, { shock, stateAgg: null });
  let resolvedStateAgg = opts.stateAgg ?? null;
  if (!resolvedStateAgg && opts.stateOverrides) {
    const normOv = normalizeStateOverrides(opts.stateOverrides);
    if (Object.keys(normOv).length > 0) {
      const aggMemo = new Map();
      resolvedStateAgg = (pol) => {
        const key = `${pol?.housing || ""}|${pol?.labour || ""}`;
        let cached = aggMemo.get(key);
        if (cached === undefined) {
          cached = aggregateStateOverrides(sqCtx.baseline, normOv, pol, paramsReg);
          aggMemo.set(key, cached);
        }
        return cached;
      };
    }
  }
  const polCtx = resolvedStateAgg ? { ...sqCtx, stateAgg: resolvedStateAgg } : sqCtx;
  const normalizedSchedule = makeSchedule(schedule);
  const presetId = opts.presetId ?? detectPresetId(normalizedSchedule);
  const sqPolicy = PRESETS.status_quo.policy;

  const initPol = createInitialState(polCtx.baseline, policyAtTurn(normalizedSchedule, 0), polCtx);
  const initSq = createInitialState(sqCtx.baseline, sqPolicy, sqCtx);

  const turns = [initPol.turnState];
  const sqTurns = [initSq.turnState];

  let curPol = initPol.internal;
  let curSq = initSq.internal;
  let prevPolLogs = initPol.logFactors;
  let prevSqLogs = initSq.logFactors;

  for (let t = 1; t <= horizon; t++) {
    const activePolicy = policyAtTurn(normalizedSchedule, t);
    const sqStep = step(curSq, sqPolicy, sqCtx, t);
    const polStep = step(curPol, activePolicy, polCtx, t);

    curSq = sqStep.nextInternal;
    curPol = polStep.nextInternal;

    const sqWfStep = computeWaterfall(sqStep.logFactors, prevSqLogs);
    sqStep.turnState.waterfallVsSq = zeroWaterfall();
    sqStep.turnState.waterfallStep = sqWfStep;
    const sqReport = buildTurnReport(sqStep.turnState, sqStep.turnState, sqStep.turnState.waterfallVsSq, sqWfStep);
    sqStep.turnState.drivers = sqReport;
    sqStep.turnState.turnReport = sqReport;

    const polWfVsSq = computeWaterfall(polStep.logFactors, sqStep.logFactors);
    const polWfStep = computeWaterfall(polStep.logFactors, prevPolLogs);
    polStep.turnState.waterfallVsSq = polWfVsSq;
    polStep.turnState.waterfallStep = polWfStep;
    const polReport = buildTurnReport(polStep.turnState, sqStep.turnState, polWfVsSq, polWfStep);
    polStep.turnState.drivers = polReport;
    polStep.turnState.turnReport = polReport;

    prevSqLogs = sqStep.logFactors;
    prevPolLogs = polStep.logFactors;

    sqTurns.push(sqStep.turnState);
    turns.push(polStep.turnState);
  }

  const sqNoShockTurns = shock.id !== "none"
    ? runSinglePath(sqCtx, sqPolicy, horizon, { shock: null, stateAgg: null })
    : sqTurns;
  const events = evaluateTrajectoryEvents(turns, opts.regionalSnapshots ?? null, paramsReg);

  return {
    modelVersion: MODEL_VERSION,
    presetId,
    schedule: normalizedSchedule,
    horizon,
    shock,
    turns,
    sqTurns,
    sqNoShockTurns,
    events,
  };
}
