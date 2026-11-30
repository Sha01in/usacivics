// Deterministic External Macro Shock Engine (v0.5 Scenario Lab).
// Pure DOM-free ES module; imports strictly within web/js/sim/.
// Applies identically to Active, Compare B, and Status Quo paths so Shapley and 8-bar
// waterfall identities hold to < 1e-12 while institutional interactions drive divergence.
// Numeric literals restricted strictly to {0, 1, 2, DT, 1e-12}.

import {
  QUARTERS_PER_TURN,
  SECTOR_KEYS,
  SECTOR_INDEX,
  DEFAULT_LABOUR_CIVIC,
  DEFAULT_SHOCK_ID,
  DEFAULT_SHOCK_ONSET,
  CODE_TO_SHOCK,
} from "./types.js";
import {
  PARAMS_V3,
  CIVICS,
  PRESETS,
  SHOCK_PROFILES,
  paramValues,
} from "./params.js";
import { MAX_HORIZON } from "./presets.js";

const EPS = 1e-12;
const ZERO_SECTOR_TILTS = new Float64Array(SECTOR_KEYS.length);

const NEUTRAL_SHOCK = Object.freeze({
  id: DEFAULT_SHOCK_ID,
  onset: 0,
  onsetTurn: 0,
});

function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

function resolveShockId(rawId) {
  if (typeof rawId !== "string" || rawId.length === 0) return DEFAULT_SHOCK_ID;
  if (Object.hasOwn(SHOCK_PROFILES, rawId)) return rawId;
  if (Object.hasOwn(CODE_TO_SHOCK, rawId)) return CODE_TO_SHOCK[rawId];
  return DEFAULT_SHOCK_ID;
}

/**
 * Normalize a raw ShockSpec, shock id, or short shock code into canonical `{ id, onset, onsetTurn }`.
 * Returns `{ id: "none", onset: 0, onsetTurn: 0 }` when null/empty/unknown.
 *
 * @param {string|object|null|undefined} shock
 * @returns {{ id: import("./types.js").ShockId, onset: number, onsetTurn: number }}
 */
export function normalizeShock(shock) {
  if (!shock) return NEUTRAL_SHOCK;
  let id = DEFAULT_SHOCK_ID;
  let rawOnset;
  if (typeof shock === "string") {
    id = resolveShockId(shock);
  } else if (typeof shock === "object") {
    id = resolveShockId(shock.id ?? shock.code);
    rawOnset = shock.onset ?? shock.onsetTurn;
  }
  if (id === DEFAULT_SHOCK_ID) return NEUTRAL_SHOCK;
  const profile = SHOCK_PROFILES[id];
  const fallbackOnset = profile.defaultOnsetTurn > 0 ? profile.defaultOnsetTurn : DEFAULT_SHOCK_ONSET;
  const parsed = typeof rawOnset === "number" && Number.isFinite(rawOnset)
    ? Math.trunc(rawOnset)
    : fallbackOnset;
  const onset = clamp(parsed, 1, MAX_HORIZON);
  return Object.freeze({ id, onset, onsetTurn: onset });
}

/**
 * Smooth trapezoid-with-tail quarterly shock envelope in [0, 1].
 * Returns strictly 0 when profile is "none" or quarter precedes onset.
 *
 * @param {object|string} profileOrId - entry from SHOCK_PROFILES or shock id
 * @param {number} quarter - 1-based quarter index (turn 1 = q 1..4, turn 2 = q 5..8, ...)
 * @param {number} onset - 1-based onset turn
 * @returns {number}
 */
export function computeShockEnvelope(profileOrId, quarter, onset) {
  const profile = typeof profileOrId === "string"
    ? (Object.hasOwn(SHOCK_PROFILES, profileOrId) ? SHOCK_PROFILES[profileOrId] : null)
    : profileOrId;
  if (!profile || profile.id === DEFAULT_SHOCK_ID) return 0;
  if (typeof quarter !== "number" || !Number.isFinite(quarter)) return 0;
  if (typeof onset !== "number" || !Number.isFinite(onset) || onset < 1) return 0;

  const onsetQuarter = (Math.trunc(onset) - 1) * QUARTERS_PER_TURN + 1;
  const rel = quarter - onsetQuarter;
  if (rel < 0) return 0;

  const ramp = profile.rampQuarters;
  const peak = profile.peakQuarters;
  const tail = profile.tailQuarters;

  if (ramp > 0 && rel < ramp) {
    return (rel + 1) / ramp;
  }
  const peakEnd = ramp + peak;
  if (rel < peakEnd) {
    return 1;
  }
  const tailEnd = peakEnd + tail;
  if (tail > 0 && rel < tailEnd) {
    const tailStep = rel - peakEnd + 1;
    return clamp(1 - tailStep / (tail + 1), 0, 1);
  }
  return 0;
}

/**
 * Evaluate the active exogenous macro shock impulse at 1-based quarter `quarter`,
 * incorporating institutional interaction elasticities from PARAMS_V3.
 *
 * @param {string|object|null|undefined} shock
 * @param {number} quarter
 * @param {object} [params=PARAMS_V3] - PARAMS_V3 registry or plain scalar map
 * @param {object|null} [state=null] - current internal engine state
 * @param {object|null} [policy=null] - active PolicyPackage
 * @returns {{
 *   id: string,
 *   onset: number,
 *   envelope: number,
 *   cpiImpulse: number,
 *   tfpLevelDrag: number,
 *   tfpGrowthBoost: number,
 *   userCostSpread: number,
 *   demandImpulse: number,
 *   importPriceLogSpike: number,
 *   armingtonScale: number,
 *   energyCapAmp: number,
 *   aiFlexMult: number,
 *   sectorLogTilts: Float64Array,
 * }}
 */
export function evalShockAtQuarter(shock, quarter, params = PARAMS_V3, state = null, policy = null) {
  const spec = normalizeShock(shock);
  if (spec.id === DEFAULT_SHOCK_ID) {
    return {
      id: spec.id,
      onset: 0,
      envelope: 0,
      cpiImpulse: 0,
      tfpLevelDrag: 0,
      tfpGrowthBoost: 0,
      userCostSpread: 0,
      demandImpulse: 0,
      importPriceLogSpike: 0,
      armingtonScale: 1,
      energyCapAmp: 1,
      aiFlexMult: 1,
      sectorLogTilts: ZERO_SECTOR_TILTS,
    };
  }

  const profile = SHOCK_PROFILES[spec.id];
  const env = computeShockEnvelope(profile, quarter, spec.onset);
  if (env <= 0) {
    return {
      id: spec.id,
      onset: spec.onset,
      envelope: 0,
      cpiImpulse: 0,
      tfpLevelDrag: 0,
      tfpGrowthBoost: 0,
      userCostSpread: 0,
      demandImpulse: 0,
      importPriceLogSpike: 0,
      armingtonScale: 1,
      energyCapAmp: 1,
      aiFlexMult: 1,
      sectorLogTilts: ZERO_SECTOR_TILTS,
    };
  }

  const p = typeof params?.alpha_k === "number" ? params : paramValues(params ?? PARAMS_V3);
  const imp = profile.impulses;

  let aiFlexMult = 1;
  if (imp.aiAdoptionSensitive) {
    const theta0 = p.soe_target_private;
    const thetaSoe = typeof state?.thetaSoe === "number" ? state.thetaSoe : theta0;
    const privRatio = Math.max(EPS, (1 - thetaSoe) / Math.max(EPS, 1 - theta0));

    const baseCorpTax = PRESETS.status_quo.policy.corp_tax;
    const corpTax = typeof policy?.corp_tax === "number" ? policy.corp_tax : baseCorpTax;
    const corpRatio = Math.max(EPS, (1 - corpTax) / Math.max(EPS, 1 - baseCorpTax));

    const labId = policy?.labour === undefined ? DEFAULT_LABOUR_CIVIC : policy.labour;
    const labOpt = CIVICS.labour.options.find((o) => o.id === labId);
    const targetNairu = labOpt ? p[labOpt.nairuKey] : 0;
    const curNairu = typeof state?.deltaNairu === "number" ? state.deltaNairu : targetNairu;
    const effNairu = (curNairu + targetNairu) / 2;
    const labRigidity = p.lab_nairu_rigid > EPS ? clamp(effNairu / p.lab_nairu_rigid, 0, 1) : 0;
    const labFactor = Math.max(EPS, 1 - p.shock_ai_lab_pen * labRigidity);

    aiFlexMult = Math.pow(privRatio, p.shock_ai_soe_elas)
      * Math.pow(corpRatio, p.shock_ai_corp_elas)
      * labFactor;
  }

  const cpiImpulse = env * imp.cpiImpulse;
  const tfpLevelDrag = env * imp.tfpLevelDrag;
  const tfpGrowthBoost = env * imp.tfpGrowthBoost * aiFlexMult;
  const userCostSpread = env * imp.userCostSpread * p.shock_credit_spread_pass;
  const demandImpulse = env * imp.demandImpulse;
  const importPriceLogSpike = env * imp.importPriceLogSpike;
  const armingtonScale = Math.max(EPS, 1 - env * imp.armingtonTightenWeight * p.shock_sc_armington_cut);
  const energyCapAmp = 1 + env * imp.energyCapAmpWeight * (p.shock_energy_pc_amp - 1);

  const sectorLogTilts = new Float64Array(SECTOR_KEYS.length);
  const tiltScale = imp.aiAdoptionSensitive ? aiFlexMult : 1;
  for (const [secKey, rawTilt] of Object.entries(profile.sectorTilts)) {
    const idx = SECTOR_INDEX[secKey];
    if (idx !== undefined) {
      sectorLogTilts[idx] = env * rawTilt * tiltScale;
    }
  }

  return {
    id: spec.id,
    onset: spec.onset,
    envelope: env,
    cpiImpulse,
    tfpLevelDrag,
    tfpGrowthBoost,
    userCostSpread,
    demandImpulse,
    importPriceLogSpike,
    armingtonScale,
    energyCapAmp,
    aiFlexMult,
    sectorLogTilts,
  };
}
