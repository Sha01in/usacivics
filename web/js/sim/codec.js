// Deterministic URL hash codec for `#sim=` replay links (v2 primary + v1 backward replay).
// Pure DOM-free ES module (imports nothing outside web/js/sim/).
//
// Single-key v2 grammar (100% URL-safe; zero percent-encoding; no commas/spaces):
//   sim2     = "2." head [ "." lens ] *( "~" turn "." pol ) [ "!" rules ] [ "*" comparePreset ]
//   head     = preset "." turn  |  "c." packed10 "." turn
//   pol      = packed10 | preset
//   packed10 = ownership prices money labour + 6 slider steps     (10 base-62 chars)
//   rules    = dialTok *( "." dialTok )                           (<2-char-code><base36-step>, strictly ascending)
//   compare  = sq | fm | nd | tw | ss | cm
//
// Examples:
//   "2.nd.10"                             (v2, nordic_model, turn 10, default prosperity lens)
//   "2.nd.10.gr"                          (v2, nordic_model, turn 10, growth lens)
//   "2.tw.10.sh~4.0102abcdef!as5.ls0*sq"  (v2, mid-run reform + custom Model Book rules + Split View B=sq)
//
// Backward-compatible v1 grammar (decode-only; encoder always writes v2):
//   sim1     = "1." ( preset "." turn | "c." packed9 "." turn ) [ "." lensV1 ] *( "~" turn "." ( packed9 | preset ) )
//   Resolves preset codes through PRESETS_V1_FROZEN (with neutral labour: "flexible_market") and sets isV1Legacy: true.

import {
  SIM_VERSION,
  DEFAULT_LABOUR_CIVIC,
  SIM_LENS_CODES,
  CODE_TO_SIM_LENS,
  SIM_LENS_ID_TO_CODE,
} from "./types.js";
import {
  CIVICS,
  SLIDERS,
  PRESETS,
  PRESETS_V1_FROZEN,
  PRESET_CODES,
  CODE_TO_PRESET,
  formatRulesSig,
  parseRulesSig,
} from "./params.js";
import { clonePolicy } from "./presets.js";

const BASE62 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const BASE62_MAP = new Map([...BASE62].map((ch, idx) => [ch, idx]));

const CIVIC_COLS_V1 = Object.freeze(["ownership", "prices", "money"]);
const CIVIC_COLS_V2 = Object.freeze(["ownership", "prices", "money", "labour"]);
const CIVIC_OPTIONS_V1 = Object.freeze(
  CIVIC_COLS_V1.map((col) => Object.freeze(CIVICS[col].options.map((o) => o.id))),
);
const CIVIC_OPTIONS_V2 = Object.freeze(
  CIVIC_COLS_V2.map((col) => Object.freeze(CIVICS[col].options.map((o) => o.id))),
);
const SLIDER_MAX_STEPS = Object.freeze(
  SLIDERS.map((s) => Math.round((s.max - s.min) / s.step)),
);
const PACKED_LEN_V1 = CIVIC_COLS_V1.length + SLIDERS.length; // 9
const PACKED_LEN_V2 = CIVIC_COLS_V2.length + SLIDERS.length; // 10

const V1_CODE_TO_SIM_LENS = Object.freeze({
  pr: "prosperity",
  sh: "shortage",
  tr: "trade_exposure",
});

const DEFAULT_LENS = "prosperity";
const MAX_TURN = 50;
const STRICT_INT_RE = /^(?:0|[1-9][0-9]*)$/;
const MAX_RAW_LEN = 2048;

function sliderValueFromStep(slider, stepIdx) {
  // All slider mins and steps are exact multiples of 0.005 (thousandths);
  // rounding at 1e6 eliminates IEEE-754 representation drift completely.
  return Math.round((slider.min + stepIdx * slider.step) * 1e6) / 1e6;
}

function sliderStepFromValue(slider, maxStep, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`codec: slider ${slider.key} must be a finite number`);
  }
  if (value < slider.min - 1e-9 || value > slider.max + 1e-9) {
    throw new Error(`codec: slider ${slider.key}=${value} out of range [${slider.min}, ${slider.max}]`);
  }
  const stepIdx = Math.round((value - slider.min) / slider.step);
  if (stepIdx < 0 || stepIdx > maxStep) {
    throw new Error(`codec: slider ${slider.key}=${value} out of range [${slider.min}, ${slider.max}]`);
  }
  return stepIdx;
}

function resolveLensCode(lensInput) {
  if (typeof lensInput !== "string") return null;
  if (Object.hasOwn(SIM_LENS_CODES, lensInput)) return SIM_LENS_CODES[lensInput];
  if (Object.hasOwn(SIM_LENS_ID_TO_CODE, lensInput)) return SIM_LENS_ID_TO_CODE[lensInput];
  return null;
}

function resolveComparePresetCode(compareInput) {
  if (compareInput == null || compareInput === "") return null;
  if (typeof compareInput !== "string") {
    throw new Error(`encodeSimHash: invalid comparePreset "${compareInput}"`);
  }
  if (Object.hasOwn(PRESET_CODES, compareInput)) return PRESET_CODES[compareInput];
  if (Object.hasOwn(CODE_TO_PRESET, compareInput)) return compareInput;
  throw new Error(`encodeSimHash: invalid comparePreset "${compareInput}"`);
}

/**
 * Pack a PolicyPackage into a deterministic 10-char base-62 integer-step string (v2).
 * Missing `policy.labour` defaults safely to "flexible_market".
 * @param {import("./types.js").PolicyPackage} policy
 * @returns {string}
 */
export function packPolicy(policy) {
  if (!policy || typeof policy !== "object") {
    throw new Error("codec: policy must be an object");
  }
  let out = "";
  for (let c = 0; c < CIVIC_COLS_V2.length; c++) {
    const col = CIVIC_COLS_V2[c];
    const val = col === "labour" && policy[col] === undefined ? DEFAULT_LABOUR_CIVIC : policy[col];
    const idx = CIVIC_OPTIONS_V2[c].indexOf(val);
    if (idx < 0) throw new Error(`codec: invalid civic ${col}="${val}"`);
    out += BASE62[idx];
  }
  for (let s = 0; s < SLIDERS.length; s++) {
    const stepIdx = sliderStepFromValue(SLIDERS[s], SLIDER_MAX_STEPS[s], policy[SLIDERS[s].key]);
    out += BASE62[stepIdx];
  }
  return out;
}

/**
 * Unpack a base-62 integer-step string into a canonical 10-field PolicyPackage, or null if invalid.
 * Version 2 expects 10 chars (4 civics + 6 sliders); version 1 expects 9 chars (3 civics + 6 sliders,
 * filling `labour: "flexible_market"`).
 *
 * @param {string} packed
 * @param {number} [version=SIM_VERSION]
 * @returns {import("./types.js").PolicyPackage|null}
 */
export function unpackPolicy(packed, version = SIM_VERSION) {
  if (typeof packed !== "string") return null;
  const cols = version === 1 ? CIVIC_COLS_V1 : version === 2 ? CIVIC_COLS_V2 : null;
  const opts = version === 1 ? CIVIC_OPTIONS_V1 : version === 2 ? CIVIC_OPTIONS_V2 : null;
  const expectedLen = version === 1 ? PACKED_LEN_V1 : version === 2 ? PACKED_LEN_V2 : -1;
  if (!cols || packed.length !== expectedLen) return null;

  const policy = {};
  for (let c = 0; c < cols.length; c++) {
    const idx = BASE62_MAP.get(packed[c]);
    if (idx === undefined || idx >= opts[c].length) return null;
    policy[cols[c]] = opts[c][idx];
  }
  if (version === 1) {
    policy.labour = DEFAULT_LABOUR_CIVIC;
  }
  for (let s = 0; s < SLIDERS.length; s++) {
    const stepIdx = BASE62_MAP.get(packed[cols.length + s]);
    if (stepIdx === undefined || stepIdx > SLIDER_MAX_STEPS[s]) return null;
    policy[SLIDERS[s].key] = sliderValueFromStep(SLIDERS[s], stepIdx);
  }
  return policy;
}

const PRESET_PACKED = Object.freeze(
  Object.fromEntries(Object.entries(PRESETS).map(([id, def]) => [id, packPolicy(def.policy)])),
);
const PACKED_TO_PRESET = Object.freeze(
  Object.fromEntries(Object.entries(PRESET_PACKED).map(([id, pk]) => [pk, id])),
);

function parseStrictTurn(token) {
  if (typeof token !== "string" || !STRICT_INT_RE.test(token)) return null;
  const n = Number(token);
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_TURN) return null;
  return n;
}

/**
 * Encode simulation state into a deterministic v2 `#sim=` value string (without `#sim=` prefix).
 * Always writes version 2 (`2.…`).
 *
 * @param {object} state
 * @param {string} [state.presetId]
 * @param {import("./types.js").PolicySchedule} [state.schedule]
 * @param {import("./types.js").PolicyPackage} [state.policy]
 * @param {number} [state.turn]
 * @param {import("./types.js").SimLensMetric|string} [state.lens]
 * @param {Record<string, number>|Map<string, number>|null} [state.rules]
 * @param {Record<string, number>|Map<string, number>|null} [state.overrides]
 * @param {import("./types.js").PresetId|import("./types.js").PresetCode|null} [state.comparePreset]
 * @returns {string}
 */
export function encodeSimHash(state) {
  if (!state || typeof state !== "object") {
    throw new Error("encodeSimHash: state object required");
  }

  const turn = state.turn ?? 0;
  if (!Number.isInteger(turn) || turn < 0 || turn > MAX_TURN) {
    throw new Error(`encodeSimHash: turn must be an integer in [0, ${MAX_TURN}], got ${turn}`);
  }

  const lensInput = state.lens ?? DEFAULT_LENS;
  const lensCode = resolveLensCode(lensInput);
  if (!lensCode) {
    throw new Error(`encodeSimHash: invalid lens "${lensInput}"`);
  }
  const canonicalLens = CODE_TO_SIM_LENS[lensCode];

  // Normalize schedule into turn-0 base policy + sorted mid-run entries (turn > 0).
  const byTurn = new Map();
  if (Array.isArray(state.schedule) && state.schedule.length > 0) {
    for (const entry of state.schedule) {
      if (!entry || typeof entry !== "object") {
        throw new Error("encodeSimHash: invalid schedule entry");
      }
      const t = entry.turn;
      if (!Number.isInteger(t) || t < 0 || t > MAX_TURN) {
        throw new Error(`encodeSimHash: invalid schedule turn ${t}`);
      }
      byTurn.set(t, entry.policy);
    }
  } else if (state.policy) {
    byTurn.set(0, state.policy);
  } else if (state.presetId && Object.hasOwn(PRESETS, state.presetId)) {
    byTurn.set(0, PRESETS[state.presetId].policy);
  } else {
    throw new Error("encodeSimHash: provide schedule, policy, or valid presetId");
  }

  let t0Policy = byTurn.get(0);
  if (!t0Policy) {
    if (state.presetId && Object.hasOwn(PRESETS, state.presetId)) {
      t0Policy = PRESETS[state.presetId].policy;
    } else {
      throw new Error("encodeSimHash: schedule must include a turn-0 policy");
    }
  }
  const t0Packed = packPolicy(t0Policy);

  // Use short preset code unless explicitly custom or turn-0 policy doesn't match any v2 preset.
  let head;
  if (
    state.presetId
    && state.presetId !== "custom"
    && Object.hasOwn(PRESET_CODES, state.presetId)
    && PRESET_PACKED[state.presetId] === t0Packed
  ) {
    head = `${SIM_VERSION}.${PRESET_CODES[state.presetId]}.${turn}`;
  } else if (state.presetId === "custom") {
    head = `${SIM_VERSION}.c.${t0Packed}.${turn}`;
  } else if (!state.presetId && Object.hasOwn(PACKED_TO_PRESET, t0Packed)) {
    const detected = PACKED_TO_PRESET[t0Packed];
    head = `${SIM_VERSION}.${PRESET_CODES[detected]}.${turn}`;
  } else {
    head = `${SIM_VERSION}.c.${t0Packed}.${turn}`;
  }

  if (canonicalLens !== DEFAULT_LENS) {
    head += `.${lensCode}`;
  }

  const midTurns = [...byTurn.keys()].filter((t) => t > 0).sort((a, b) => a - b);
  let out = head;
  for (const mt of midTurns) {
    const packed = packPolicy(byTurn.get(mt));
    out += `~${mt}.${packed}`;
  }

  const rulesInput = state.rules !== undefined ? state.rules : state.overrides;
  const rulesSig = formatRulesSig(rulesInput);
  if (rulesSig.length > 0) {
    out += `!${rulesSig}`;
  }

  const compareCode = resolveComparePresetCode(state.comparePreset);
  if (compareCode) {
    out += `*${compareCode}`;
  }

  return out;
}

/**
 * Strictly decode a v2 (`2.…`) or legacy v1 (`1.…`) `#sim=` value string.
 * Never throws; returns `null` on any invalid, malformed, or corrupt input (including corrupt `!rules`).
 *
 * @param {string} raw
 * @returns {{
 *   version: number,
 *   isV1Legacy: boolean,
 *   presetId: string,
 *   schedule: import("./types.js").PolicySchedule,
 *   turn: number,
 *   lens: import("./types.js").SimLensMetric,
 *   rules: Record<string, number>,
 *   rulesSig: string,
 *   comparePreset: import("./types.js").PresetId|null,
 * } | null}
 */
export function decodeSimHash(raw) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_RAW_LEN) return null;
  if (/[\s#&=?/%]/.test(raw)) return null;

  // 1. Peel optional `*comparePreset` suffix (v2 only; at most one `*`).
  let beforeStar = raw;
  let comparePreset = null;
  const starIdx = raw.indexOf("*");
  if (starIdx >= 0) {
    if (raw.indexOf("*", starIdx + 1) >= 0) return null;
    const compareCode = raw.slice(starIdx + 1);
    if (!compareCode || !Object.hasOwn(CODE_TO_PRESET, compareCode)) return null;
    comparePreset = CODE_TO_PRESET[compareCode];
    beforeStar = raw.slice(0, starIdx);
  }

  // 2. Peel optional `!rules` suffix (v2 only; at most one `!`; fails whole decode on corrupt rules).
  let mainPart = beforeStar;
  let rules = {};
  let rulesSig = "";
  let hasBang = false;
  const bangIdx = beforeStar.indexOf("!");
  if (bangIdx >= 0) {
    hasBang = true;
    if (beforeStar.indexOf("!", bangIdx + 1) >= 0) return null;
    const rawRules = beforeStar.slice(bangIdx + 1);
    if (!rawRules) return null;
    const parsed = parseRulesSig(rawRules);
    if (parsed === null) return null;
    rules = parsed;
    rulesSig = formatRulesSig(parsed);
    mainPart = beforeStar.slice(0, bangIdx);
  }

  const segments = mainPart.split("~");
  const head = segments[0];
  if (!head) return null;

  const parts = head.split(".");
  if (parts.length < 3 || parts.length > 5) return null;

  // 3. Version field ("1" legacy or "2" current).
  let version;
  if (parts[0] === "2") version = 2;
  else if (parts[0] === "1") version = 1;
  else return null;

  const isV1Legacy = version === 1;
  // v1 hashes cannot carry v2 `!rules` or `*comparePreset` suffixes.
  if (isV1Legacy && (hasBang || comparePreset !== null)) return null;

  const expectedPackedLen = isV1Legacy ? PACKED_LEN_V1 : PACKED_LEN_V2;
  const lensMap = isV1Legacy ? V1_CODE_TO_SIM_LENS : CODE_TO_SIM_LENS;

  const resolvePresetPolicy = (code) => {
    if (!Object.hasOwn(CODE_TO_PRESET, code)) return null;
    const id = CODE_TO_PRESET[code];
    if (isV1Legacy) {
      return Object.hasOwn(PRESETS_V1_FROZEN, id) ? { id, policy: clonePolicy(PRESETS_V1_FROZEN[id]) } : null;
    }
    return Object.hasOwn(PRESETS, id) ? { id, policy: clonePolicy(PRESETS[id].policy) } : null;
  };

  const mode = parts[1];
  let presetId;
  let t0Policy;
  let turnIdx;

  if (mode === "c") {
    // Custom format: <ver>.c.<packed>.<turn>[.<lens>]
    if (parts.length !== 4 && parts.length !== 5) return null;
    t0Policy = unpackPolicy(parts[2], version);
    if (!t0Policy) return null;
    presetId = "custom";
    turnIdx = 3;
  } else {
    // Preset format: <ver>.<presetCode>.<turn>[.<lens>]
    if (parts.length !== 3 && parts.length !== 4) return null;
    const resolved = resolvePresetPolicy(mode);
    if (!resolved) return null;
    presetId = resolved.id;
    t0Policy = resolved.policy;
    turnIdx = 2;
  }

  const turn = parseStrictTurn(parts[turnIdx]);
  if (turn === null) return null;

  let lens = DEFAULT_LENS;
  if (parts.length === turnIdx + 2) {
    const lensCode = parts[turnIdx + 1];
    const mappedLens = Object.hasOwn(lensMap, lensCode) ? lensMap[lensCode] : null;
    if (!mappedLens) return null;
    lens = mappedLens;
  }

  const schedule = [{ turn: 0, policy: t0Policy }];

  // 4. Parse optional mid-run policy changes: ~<turn>.<packedOrPresetCode>
  let prevTurn = 0;
  for (let s = 1; s < segments.length; s++) {
    const seg = segments[s];
    if (!seg) return null;
    const sp = seg.split(".");
    if (sp.length !== 2) return null;
    const changeTurn = parseStrictTurn(sp[0]);
    if (changeTurn === null || changeTurn <= prevTurn) return null;

    let changePolicy = null;
    if (sp[1].length === expectedPackedLen) {
      changePolicy = unpackPolicy(sp[1], version);
    } else {
      const resolved = resolvePresetPolicy(sp[1]);
      if (resolved) changePolicy = resolved.policy;
    }
    if (!changePolicy) return null;

    schedule.push({ turn: changeTurn, policy: changePolicy });
    prevTurn = changeTurn;
  }

  return {
    version,
    isV1Legacy,
    presetId,
    schedule,
    turn,
    lens,
    rules,
    rulesSig,
    comparePreset,
  };
}
