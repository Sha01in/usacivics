// Preset policy helpers, schedule builders, policy validation, and baseline diffing.
// Pure DOM-free ES module; imports strictly within web/js/sim/.

import { CIVICS, SLIDERS, PRESETS, PRESET_CODES, CODE_TO_PRESET } from "./params.js";
import { validatePolicy as validatePolicyCore } from "./types.js";

export const DEFAULT_HORIZON = 10;
export const MAX_HORIZON = 20;

const CIVIC_KEYS = Object.freeze(Object.keys(CIVICS));
const SLIDER_BY_KEY = Object.freeze(Object.fromEntries(SLIDERS.map((s) => [s.key, s])));
const CIVIC_OPTIONS_BY_KEY = Object.freeze(
  Object.fromEntries(CIVIC_KEYS.map((k) => [k, new Set(CIVICS[k].options.map((o) => o.id))])),
);

/** Clone a PolicyPackage cleanly. */
export function clonePolicy(policy) {
  return {
    ownership: policy.ownership,
    prices: policy.prices,
    money: policy.money,
    labor_tax: policy.labor_tax,
    corp_tax: policy.corp_tax,
    consumption_tax: policy.consumption_tax,
    transfers: policy.transfers,
    public_invest: policy.public_invest,
    tariff_rate: policy.tariff_rate,
  };
}

/** Return a fresh PolicyPackage for a preset ID or short preset code (e.g., "nordic_model" or "nd"). */
export function getPresetPolicy(presetIdOrCode) {
  const id = PRESETS[presetIdOrCode] ? presetIdOrCode : CODE_TO_PRESET[presetIdOrCode];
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
  const out = {};
  for (const col of CIVIC_KEYS) {
    const val = partial[col];
    out[col] = CIVIC_OPTIONS_BY_KEY[col].has(val) ? val : fallback[col];
  }
  for (const s of SLIDERS) {
    const raw = typeof partial[s.key] === "number" && Number.isFinite(partial[s.key])
      ? partial[s.key]
      : fallback[s.key];
    const clamped = Math.min(s.max, Math.max(s.min, raw));
    const steps = Math.round((clamped - s.min) / s.step);
    const snapped = s.min + steps * s.step;
    out[s.key] = Number(Math.min(s.max, Math.max(s.min, snapped)).toFixed(6));
  }
  return out;
}

/** Check exact equality of two PolicyPackages within numeric tolerance. */
export function policiesEqual(a, b, tol = 1e-9) {
  if (!a || !b) return false;
  for (const col of CIVIC_KEYS) {
    if (a[col] !== b[col]) return false;
  }
  for (const s of SLIDERS) {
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
    if (policy[col] !== basePolicy[col]) {
      const def = CIVICS[col];
      const fromOpt = def.options.find((o) => o.id === basePolicy[col]);
      const toOpt = def.options.find((o) => o.id === policy[col]);
      diffs.push({
        key: col,
        kind: "civic",
        label: def.label,
        from: basePolicy[col],
        to: policy[col],
        fromLabel: fromOpt ? fromOpt.label : basePolicy[col],
        toLabel: toOpt ? toOpt.label : policy[col],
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

export { PRESETS, PRESET_CODES, CODE_TO_PRESET, SLIDER_BY_KEY };
