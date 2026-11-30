// Generic preset policy helpers, schedule builders, policy validation, baseline diffing,
// and state-by-state federalism override normalization/detection.
// Driven generically by CIVICS, CIVIC_DEFAULTS, and SLIDERS (zero hardcoded civic names).
// Pure DOM-free ES module; imports strictly within web/js/sim/.

import {
  CIVICS,
  SLIDERS,
  PRESETS,
  PRESETS_V1_FROZEN,
  PRESETS_V2_FROZEN,
  PRESET_CODES,
  CODE_TO_PRESET,
  STATE_ARCHETYPES,
  FEDERALISM_SCENARIOS,
  SHOCK_PROFILES,
  STATE_TAX_DELTA_RANGE,
} from "./params.js";
import {
  CIVIC_DEFAULTS,
  STATE_ABBRS,
  validatePolicy as validatePolicyCore,
} from "./types.js";

export const DEFAULT_HORIZON = 10;
export const MAX_HORIZON = 20;

export const CIVIC_KEYS = Object.freeze(Object.keys(CIVICS));
export const SLIDER_BY_KEY = Object.freeze(Object.fromEntries(SLIDERS.map((s) => [s.key, s])));
const CIVIC_OPTIONS_BY_KEY = Object.freeze(
  Object.fromEntries(CIVIC_KEYS.map((k) => [k, new Set(CIVICS[k].options.map((o) => o.id))])),
);
const STATE_ABBR_SET = new Set(STATE_ABBRS);

function resolveCivicVal(policy, col) {
  if (policy[col] === undefined && Object.hasOwn(CIVIC_DEFAULTS, col)) {
    return CIVIC_DEFAULTS[col];
  }
  return policy[col];
}

/** Clone a PolicyPackage cleanly across all registered CIVICS and SLIDERS. */
export function clonePolicy(policy) {
  if (!policy || typeof policy !== "object") {
    throw new TypeError("clonePolicy: policy must be an object");
  }
  const out = {};
  for (const col of CIVIC_KEYS) {
    out[col] = resolveCivicVal(policy, col);
  }
  for (const s of SLIDERS) {
    out[s.key] = policy[s.key];
  }
  return out;
}

/** Return a fresh PolicyPackage for a preset ID or short preset code (e.g., "nordic_model" or "nd"). */
export function getPresetPolicy(presetIdOrCode) {
  const id = Object.hasOwn(PRESETS, presetIdOrCode)
    ? presetIdOrCode
    : Object.hasOwn(CODE_TO_PRESET, presetIdOrCode)
      ? CODE_TO_PRESET[presetIdOrCode]
      : null;
  const def = id ? PRESETS[id] : null;
  if (!def) {
    throw new RangeError(`Unknown preset "${presetIdOrCode}". Valid presets: ${Object.keys(PRESETS).join(", ")}`);
  }
  return clonePolicy(def.policy);
}

/** Validate a PolicyPackage against CIVICS and SLIDERS (returns array of error strings; empty = valid). */
export function validatePolicy(policy, civics = CIVICS, sliders = SLIDERS) {
  return validatePolicyCore(policy, civics, sliders);
}

/** Clamp and snap a partial or full policy object onto valid civic ids and slider step grids. */
export function clampAndSnapPolicy(partial = {}, fallback = PRESETS.status_quo.policy) {
  const src = partial && typeof partial === "object" ? partial : {};
  const out = {};
  for (const col of CIVIC_KEYS) {
    const val = src[col];
    out[col] = CIVIC_OPTIONS_BY_KEY[col].has(val) ? val : resolveCivicVal(fallback, col);
  }
  for (const s of SLIDERS) {
    const raw = typeof src[s.key] === "number" && Number.isFinite(src[s.key])
      ? src[s.key]
      : fallback[s.key];
    const clamped = Math.min(s.max, Math.max(s.min, raw));
    const steps = Math.round((clamped - s.min) / s.step);
    const snapped = s.min + steps * s.step;
    out[s.key] = Number(Math.min(s.max, Math.max(s.min, snapped)).toFixed(6));
  }
  return out;
}

/** Check exact equality of two PolicyPackages within numeric tolerance across all CIVICS & SLIDERS. */
export function policiesEqual(a, b, tol = 1e-9) {
  if (!a || !b) return false;
  for (const col of CIVIC_KEYS) {
    if (resolveCivicVal(a, col) !== resolveCivicVal(b, col)) return false;
  }
  for (const s of SLIDERS) {
    if (typeof a[s.key] !== "number" || typeof b[s.key] !== "number") return false;
    if (Math.abs(a[s.key] - b[s.key]) > tol) return false;
  }
  return true;
}

/**
 * Normalize a preset id, PolicyPackage, or PolicySchedule into a sorted, validated PolicySchedule.
 * Optional `changes` array allows mid-run policy reforms: [{ turn: 5, patch: { ... } } | { turn: 5, policy: { ... } }].
 */
export function makeSchedule(input, changes = []) {
  let entries;
  if (typeof input === "string") {
    entries = [{ turn: 0, policy: getPresetPolicy(input) }];
  } else if (Array.isArray(input)) {
    if (input.length === 0) {
      throw new RangeError("PolicySchedule must contain at least one entry");
    }
    entries = input.map((item) => {
      if (!item || typeof item !== "object") throw new TypeError("Invalid schedule entry");
      const turn = Math.max(0, Math.trunc(Number(item.turn ?? 0)));
      const pol = typeof item.policy === "string" ? getPresetPolicy(item.policy) : clonePolicy(item.policy);
      return { turn, policy: pol };
    });
  } else if (input && typeof input === "object") {
    entries = [{ turn: 0, policy: clonePolicy(input) }];
  } else {
    entries = [{ turn: 0, policy: getPresetPolicy("status_quo") }];
  }

  entries.sort((a, b) => a.turn - b.turn);

  // Merge any additional mid-run changes onto the schedule
  if (Array.isArray(changes) && changes.length > 0) {
    const sortedChanges = [...changes].sort((a, b) => (a.turn ?? 0) - (b.turn ?? 0));
    for (const ch of sortedChanges) {
      const turn = Math.max(0, Math.trunc(Number(ch.turn ?? 0)));
      const prev = policyAtTurn(entries, turn);
      const nextPol = ch.policy
        ? (typeof ch.policy === "string" ? getPresetPolicy(ch.policy) : clonePolicy(ch.policy))
        : clonePolicy({ ...prev, ...(ch.patch || {}) });
      entries.push({ turn, policy: nextPol });
      entries.sort((a, b) => a.turn - b.turn);
    }
  }

  // Deduplicate same-turn entries (last write wins) and validate every policy
  const dedup = [];
  for (const item of entries) {
    const errs = validatePolicy(item.policy);
    if (errs.length > 0) {
      throw new RangeError(`Invalid policy at turn ${item.turn}: ${errs.join("; ")}`);
    }
    if (dedup.length > 0 && dedup[dedup.length - 1].turn === item.turn) {
      dedup[dedup.length - 1] = item;
    } else {
      dedup.push(item);
    }
  }

  return dedup;
}

/** Resolve the active PolicyPackage for a given integer turn. */
export function policyAtTurn(schedule, turn) {
  let active = schedule[0].policy;
  for (let i = 0; i < schedule.length; i++) {
    if (schedule[i].turn <= turn) {
      active = schedule[i].policy;
    } else {
      break;
    }
  }
  return active;
}

/** Compute structured differences between `policy` and `basePolicy` (default: Status Quo 2025). */
export function policyDiffFromBaseline(policy, basePolicy = PRESETS.status_quo.policy) {
  const diffs = [];
  for (const col of CIVIC_KEYS) {
    const curVal = resolveCivicVal(policy, col);
    const baseVal = resolveCivicVal(basePolicy, col);
    if (curVal !== baseVal) {
      const def = CIVICS[col];
      const fromOpt = def.options.find((o) => o.id === baseVal);
      const toOpt = def.options.find((o) => o.id === curVal);
      diffs.push({
        key: col,
        kind: "civic",
        label: def.label,
        from: baseVal,
        to: curVal,
        fromLabel: fromOpt ? fromOpt.label : baseVal,
        toLabel: toOpt ? toOpt.label : curVal,
        delta: null,
      });
    }
  }
  for (const s of SLIDERS) {
    const delta = policy[s.key] - basePolicy[s.key];
    if (Math.abs(delta) > 1e-9) {
      diffs.push({
        key: s.key,
        kind: "slider",
        label: s.label,
        from: basePolicy[s.key],
        to: policy[s.key],
        delta,
        format: s.format,
      });
    }
  }
  return diffs;
}

/**
 * Detect whether a PolicyPackage or PolicySchedule matches one of the 6 named presets.
 * Returns the PresetId if single-regime and identical to a preset, otherwise "custom".
 */
export function detectPresetId(policyOrSchedule) {
  let pol;
  if (Array.isArray(policyOrSchedule)) {
    if (policyOrSchedule.length === 0) return "custom";
    pol = policyOrSchedule[0].policy;
    for (let i = 1; i < policyOrSchedule.length; i++) {
      if (!policiesEqual(pol, policyOrSchedule[i].policy)) return "custom";
    }
  } else {
    pol = policyOrSchedule;
  }
  if (!pol || typeof pol !== "object") return "custom";
  for (const [id, def] of Object.entries(PRESETS)) {
    if (policiesEqual(pol, def.policy)) return id;
  }
  return "custom";
}

function snapStateTaxDelta(raw) {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return STATE_TAX_DELTA_RANGE.default;
  }
  const clamped = Math.min(STATE_TAX_DELTA_RANGE.max, Math.max(STATE_TAX_DELTA_RANGE.min, raw));
  const rawStep = Math.round((clamped - STATE_TAX_DELTA_RANGE.min) / STATE_TAX_DELTA_RANGE.step);
  const stepIdx = Math.max(0, Math.min(STATE_TAX_DELTA_RANGE.maxStep, rawStep));
  const snapped = Math.round((STATE_TAX_DELTA_RANGE.min + stepIdx * STATE_TAX_DELTA_RANGE.step) * 1e6) / 1e6;
  return snapped === 0 ? 0 : snapped;
}

function normalizeOneStateOverride(ov) {
  if (!ov || typeof ov !== "object") return null;
  const taxDelta = snapStateTaxDelta(ov.taxDelta);
  const housing = typeof ov.housing === "string" && CIVIC_OPTIONS_BY_KEY.housing.has(ov.housing)
    ? ov.housing
    : null;
  const labour = typeof ov.labour === "string" && CIVIC_OPTIONS_BY_KEY.labour.has(ov.labour)
    ? ov.labour
    : null;
  if (taxDelta === 0 && housing === null && labour === null) return null;
  return { taxDelta, housing, labour };
}

/**
 * Normalize a state policy override record or Map into a canonically sorted plain object.
 * Strictly validates keys against STATE_ABBRS (49 CONUS + DC; rejects AK/HI and unknown keys),
 * clamps/snaps `taxDelta` onto STATE_TAX_DELTA_RANGE, validates housing/labour options (null =
 * follow national), and omits neutral entries.
 *
 * @param {Record<string, import("./types.js").StatePolicyOverride>|Map<string, import("./types.js").StatePolicyOverride>|null|undefined} raw
 * @returns {Record<string, { taxDelta: number, housing: import("./types.js").HousingCivic|null, labour: import("./types.js").LabourCivic|null }>}
 */
export function normalizeStateOverrides(raw) {
  if (!raw || typeof raw !== "object") return {};
  const entries = raw instanceof Map ? [...raw.entries()] : Object.entries(raw);
  const valid = [];
  for (const [abbr, ov] of entries) {
    if (typeof abbr !== "string" || !STATE_ABBR_SET.has(abbr)) continue;
    const norm = normalizeOneStateOverride(ov);
    if (!norm) continue;
    valid.push([abbr, norm]);
  }
  valid.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const out = {};
  for (const [abbr, norm] of valid) {
    out[abbr] = norm;
  }
  return out;
}

function normalizedStateOverridesEqual(na, nb) {
  const keysA = Object.keys(na);
  const keysB = Object.keys(nb);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (k !== keysB[i]) return false;
    const oa = na[k];
    const ob = nb[k];
    if (Math.abs(oa.taxDelta - ob.taxDelta) > 1e-9) return false;
    if (oa.housing !== ob.housing || oa.labour !== ob.labour) return false;
  }
  return true;
}

/** Canonical equality check between two state override maps/records. */
export function stateOverridesEqual(a, b) {
  return normalizedStateOverridesEqual(normalizeStateOverrides(a), normalizeStateOverrides(b));
}

const CANONICAL_FEDERALISM_SCENARIOS = Object.freeze(
  Object.entries(FEDERALISM_SCENARIOS).map(([id, def]) => [
    id,
    normalizeStateOverrides(def.overrides),
  ]),
);

/**
 * Match expanded state overrides canonically against FEDERALISM_SCENARIOS.
 * Returns the scenarioId if matched, "none" when empty, otherwise "custom".
 *
 * @param {Record<string, import("./types.js").StatePolicyOverride>|Map<string, import("./types.js").StatePolicyOverride>|null|undefined} stateOverrides
 * @returns {string}
 */
export function detectFederalismScenario(stateOverrides) {
  const norm = normalizeStateOverrides(stateOverrides);
  if (Object.keys(norm).length === 0) return "none";
  for (const [id, target] of CANONICAL_FEDERALISM_SCENARIOS) {
    if (normalizedStateOverridesEqual(norm, target)) return id;
  }
  return "custom";
}

export {
  PRESETS,
  PRESETS_V1_FROZEN,
  PRESETS_V2_FROZEN,
  PRESET_CODES,
  CODE_TO_PRESET,
  STATE_ARCHETYPES,
  FEDERALISM_SCENARIOS,
  SHOCK_PROFILES,
  STATE_TAX_DELTA_RANGE,
};
