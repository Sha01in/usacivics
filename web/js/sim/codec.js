// Deterministic RFC-3986 URL hash codec for `#sim=` replay links (v3 primary + v2/v1 backward replay).
// Pure DOM-free ES module (imports nothing outside web/js/sim/).
//
// Single-key v3 grammar (RFC-3986 fragment-safe: unreserved + sub-delims ! ~ *; zero percent-encoding; no commas/spaces):
//   sim3     = "3." head [ "." lens ] *( "~" turn "." pol ) [ "!" rules ] [ "-" shock ] *( "_" group ) [ "*" compare ]
//   head     = preset "." turn  |  "c." packed11 "." turn
//   pol      = packed11 | preset
//   packed11 = ownership prices money labour housing + 6 slider steps (11 base-62 chars)
//   lens     = pr | sh | tr | gr | mg
//   rules    = dialTok *( "." dialTok )                               (<2-char-code><base36-step>, strictly ascending)
//   shock    = ( en | ai | cc | sc ) onsetTurn                        (onsetTurn = 1 base-36 char, 1..20)
//   group    = pkg3 1*stateCode                                       (pkg3 = taxStep[0..14] housing+1[0..4] labour+1[0..3]; 0 = follow national)
//   stateCode= 2 uppercase postal letters from STATE_ABBRS (49 entries; AK/HI rejected)
//   compare  = sq | fm | nd | tw | ss | cm | u                        ("u" = Uniform baseline; valid ONLY when >= 1 state group exists)
//
// Examples:
//   "3.nd.10"                                (v3, nordic_model, turn 10, default prosperity lens)
//   "3.sq.10.mg-en2_310FLTX_930CA*u"         (v3, migration lens, Energy Shock Y2, CA vs FL/TX, Split View B=Uniform)
//
// Backward-compatible decode-only grammars (encoder always writes v3 `3.…`):
//   sim2 = "2." head10 [ "." lensV2 ] *( "~" turn "." pol10 ) [ "!" rules ] [ "*" comparePreset ]
//          Resolves presets via PRESETS_V2_FROZEN (neutral housing: "status_quo_zoning"), sets isV2Legacy: true.
//          Rejects mg, -, _, *u, and v3-only dial codes (hz, ft, fp, ai).
//   sim1 = "1." head9  [ "." lensV1 ] *( "~" turn "." pol9 )
//          Resolves presets via PRESETS_V1_FROZEN (neutral labour & housing), sets isV1Legacy: true.
//          Rejects gr, mg, !, -, _, *.

import {
  SIM_VERSION,
  CIVIC_DEFAULTS,
  LABOUR_OPTIONS,
  HOUSING_OPTIONS,
  SIM_LENS_CODES,
  CODE_TO_SIM_LENS,
  SIM_LENS_ID_TO_CODE,
  DEFAULT_SHOCK_ID,
  DEFAULT_SHOCK_ONSET,
  SHOCK_CODES,
  CODE_TO_SHOCK,
  STATE_ABBRS,
} from "./types.js";
import {
  CIVICS,
  SLIDERS,
  PRESETS,
  PRESETS_V1_FROZEN,
  PRESETS_V2_FROZEN,
  PRESET_CODES,
  CODE_TO_PRESET,
  SHOCK_PROFILES,
  STATE_TAX_DELTA_RANGE,
  formatRulesSig,
  parseRulesSig,
} from "./params.js";
import { clonePolicy, normalizeStateOverrides, MAX_HORIZON } from "./presets.js";

const BASE62 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const BASE62_MAP = new Map([...BASE62].map((ch, idx) => [ch, idx]));

const CIVIC_COLS_V1 = Object.freeze(["ownership", "prices", "money"]);
const CIVIC_COLS_V2 = Object.freeze(["ownership", "prices", "money", "labour"]);
const CIVIC_COLS_V3 = Object.freeze(Object.keys(CIVICS));
const CIVIC_OPTIONS_V1 = Object.freeze(
  CIVIC_COLS_V1.map((col) => Object.freeze(CIVICS[col].options.map((o) => o.id))),
);
const CIVIC_OPTIONS_V2 = Object.freeze(
  CIVIC_COLS_V2.map((col) => Object.freeze(CIVICS[col].options.map((o) => o.id))),
);
const CIVIC_OPTIONS_V3 = Object.freeze(
  CIVIC_COLS_V3.map((col) => Object.freeze(CIVICS[col].options.map((o) => o.id))),
);
const SLIDER_MAX_STEPS = Object.freeze(
  SLIDERS.map((s) => Math.round((s.max - s.min) / s.step)),
);
const PACKED_LEN_V1 = CIVIC_COLS_V1.length + SLIDERS.length; // 9
const PACKED_LEN_V2 = CIVIC_COLS_V2.length + SLIDERS.length; // 10
const PACKED_LEN_V3 = CIVIC_COLS_V3.length + SLIDERS.length; // 11

const V1_CODE_TO_SIM_LENS = Object.freeze({
  pr: "prosperity",
  sh: "shortage",
  tr: "trade_exposure",
});
const V2_CODE_TO_SIM_LENS = Object.freeze({
  pr: "prosperity",
  sh: "shortage",
  tr: "trade_exposure",
  gr: "growth",
});

const V2_RULE_CODES = Object.freeze(new Set([
  "ls", "el", "iu", "pc", "rd", "fm", "sq", "ps", "dy", "as",
]));

const STATE_ABBR_SET = new Set(STATE_ABBRS);

const DEFAULT_LENS = "prosperity";
const MAX_TURN = MAX_HORIZON;
const MIN_SHOCK_ONSET = 1;
const MAX_SHOCK_ONSET = MAX_HORIZON;
export const MAX_FED_GROUPS = 8;
const MAX_RAW_LEN = 2048;

const STRICT_INT_RE = /^(?:0|[1-9][0-9]*)$/;
const SHOCK_SIG_RE = /^([a-z]{2})([1-9a-k])$/;
const STATE_CODE_RE = /^[A-Z]{2}$/;
const VALID_HASH_CHARS_RE = /^[0-9a-zA-Z.~!*_-]+$/;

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
  if (compareInput === "uniform" || compareInput === "u") return "u";
  if (Object.hasOwn(PRESET_CODES, compareInput)) return PRESET_CODES[compareInput];
  if (Object.hasOwn(CODE_TO_PRESET, compareInput)) return compareInput;
  throw new Error(`encodeSimHash: invalid comparePreset "${compareInput}"`);
}

function encodeStatePkg3(ov) {
  const rawStep = Math.round((ov.taxDelta - STATE_TAX_DELTA_RANGE.min) / STATE_TAX_DELTA_RANGE.step);
  const taxStep = Math.max(0, Math.min(STATE_TAX_DELTA_RANGE.maxStep, rawStep));
  const hCode = ov.housing === null ? 0 : HOUSING_OPTIONS.indexOf(ov.housing) + 1;
  const lCode = ov.labour === null ? 0 : LABOUR_OPTIONS.indexOf(ov.labour) + 1;
  return `${BASE62[taxStep]}${BASE62[hCode]}${BASE62[lCode]}`;
}

/**
 * Format state overrides into a canonical provenance/URL signature:
 * `""` when empty, otherwise `_`-joined groups sorted strictly ascending by `pkg3`
 * with state codes sorted strictly ascending within each group (e.g. `"311FLTX_a43CA"`).
 *
 * @param {Record<string, import("./types.js").StatePolicyOverride>|Map<string, import("./types.js").StatePolicyOverride>|null|undefined} stateOverrides
 * @returns {string}
 */
export function formatFedSig(stateOverrides) {
  const norm = normalizeStateOverrides(stateOverrides);
  const abbrs = Object.keys(norm);
  if (abbrs.length === 0) return "";
  const groups = new Map();
  for (const abbr of abbrs) {
    const pkg3 = encodeStatePkg3(norm[abbr]);
    if (!groups.has(pkg3)) groups.set(pkg3, []);
    groups.get(pkg3).push(abbr);
  }
  const sortedPkgs = [...groups.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sortedPkgs.map((pkg3) => `${pkg3}${groups.get(pkg3).join("")}`).join("_");
}

/**
 * Strictly parse a canonical `_`-joined state override signature (without leading `_`).
 * Rejects unsorted groups, duplicate `pkg3`, unsorted or duplicate state codes, `AK`/`HI`,
 * neutral groups (`600`), malformed tokens, or > 8 distinct groups. Returns `null` on error.
 *
 * @param {string} sig
 * @returns {Record<string, { taxDelta: number, housing: import("./types.js").HousingCivic|null, labour: import("./types.js").LabourCivic|null }>|null}
 */
export function parseFedSig(sig) {
  if (typeof sig !== "string") return null;
  if (sig.length === 0) return {};
  const groupTokens = sig.split("_");
  if (groupTokens.length > MAX_FED_GROUPS) return null;

  const seenStates = new Set();
  const collected = [];
  let prevPkg3 = "";

  for (const g of groupTokens) {
    if (g.length < 5 || (g.length - 3) % 2 !== 0) return null;
    const pkg3 = g.slice(0, 3);
    const taxStep = BASE62_MAP.get(pkg3[0]);
    const hCode = BASE62_MAP.get(pkg3[1]);
    const lCode = BASE62_MAP.get(pkg3[2]);
    if (taxStep === undefined || taxStep > STATE_TAX_DELTA_RANGE.maxStep) return null;
    if (hCode === undefined || hCode > HOUSING_OPTIONS.length) return null;
    if (lCode === undefined || lCode > LABOUR_OPTIONS.length) return null;
    if (taxStep === STATE_TAX_DELTA_RANGE.defaultStep && hCode === 0 && lCode === 0) return null;
    if (pkg3 <= prevPkg3) return null;
    prevPkg3 = pkg3;

    const rawTax = Math.round((STATE_TAX_DELTA_RANGE.min + taxStep * STATE_TAX_DELTA_RANGE.step) * 1e6) / 1e6;
    const taxDelta = rawTax === 0 ? 0 : rawTax;
    const housing = hCode === 0 ? null : HOUSING_OPTIONS[hCode - 1];
    const labour = lCode === 0 ? null : LABOUR_OPTIONS[lCode - 1];

    let prevAbbr = "";
    for (let i = 3; i < g.length; i += 2) {
      const abbr = g.slice(i, i + 2);
      if (!STATE_CODE_RE.test(abbr) || !STATE_ABBR_SET.has(abbr)) return null;
      if (abbr <= prevAbbr) return null;
      if (seenStates.has(abbr)) return null;
      prevAbbr = abbr;
      seenStates.add(abbr);
      collected.push([abbr, { taxDelta, housing, labour }]);
    }
  }

  collected.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const out = {};
  for (const [abbr, ov] of collected) {
    out[abbr] = ov;
  }
  return out;
}

/**
 * Format an external macro shock spec into a canonical provenance/URL token:
 * `""` when inactive (`"none"` / null), otherwise `<2-char-code><base36-onset>` (e.g. `"en2"`).
 *
 * @param {import("./types.js").ShockSpec|{ id?: string, onsetTurn?: number, onset?: number }|string|null|undefined} shock
 * @returns {string}
 */
export function formatShockSig(shock) {
  if (shock == null || shock === "") return "";
  let rawId;
  let rawOnset;
  if (typeof shock === "string") {
    rawId = shock;
    rawOnset = undefined;
  } else if (typeof shock === "object") {
    rawId = shock.id;
    rawOnset = shock.onsetTurn !== undefined ? shock.onsetTurn : shock.onset;
  } else {
    return "";
  }
  if (!rawId || rawId === DEFAULT_SHOCK_ID || rawId === "no") return "";
  const id = Object.hasOwn(SHOCK_CODES, rawId)
    ? rawId
    : Object.hasOwn(CODE_TO_SHOCK, rawId)
      ? CODE_TO_SHOCK[rawId]
      : null;
  if (!id) return "";
  const fallbackOnset = SHOCK_PROFILES[id]?.defaultOnsetTurn || DEFAULT_SHOCK_ONSET;
  const onset = typeof rawOnset === "number" && Number.isFinite(rawOnset)
    ? Math.max(MIN_SHOCK_ONSET, Math.min(MAX_SHOCK_ONSET, Math.round(rawOnset)))
    : fallbackOnset;
  return `${SHOCK_CODES[id]}${onset.toString(36)}`;
}

/**
 * Strictly parse a canonical shock token (`(en|ai|cc|sc)<base36 1..20>`, without leading `-`).
 * Empty string parses to `{ id: "none", onsetTurn: 0 }`. Any invalid token returns `null`.
 *
 * @param {string} sig
 * @returns {import("./types.js").ShockSpec|null}
 */
export function parseShockSig(sig) {
  if (typeof sig !== "string") return null;
  if (sig.length === 0) return { id: DEFAULT_SHOCK_ID, onsetTurn: 0 };
  const m = SHOCK_SIG_RE.exec(sig);
  if (!m) return null;
  const code = m[1];
  if (!Object.hasOwn(CODE_TO_SHOCK, code)) return null;
  const onsetTurn = parseInt(m[2], 36);
  if (!Number.isSafeInteger(onsetTurn) || onsetTurn < MIN_SHOCK_ONSET || onsetTurn > MAX_SHOCK_ONSET) {
    return null;
  }
  return { id: CODE_TO_SHOCK[code], onsetTurn };
}

function resolveShockSigForEncode(shockInput) {
  if (shockInput == null || shockInput === "") return "";
  if (typeof shockInput === "string") {
    if (shockInput === DEFAULT_SHOCK_ID || shockInput === "no") return "";
    if (!Object.hasOwn(SHOCK_CODES, shockInput) && !Object.hasOwn(CODE_TO_SHOCK, shockInput)) {
      throw new Error(`encodeSimHash: invalid shock "${shockInput}"`);
    }
    return formatShockSig(shockInput);
  }
  if (typeof shockInput !== "object") {
    throw new Error(`encodeSimHash: invalid shock "${shockInput}"`);
  }
  const rawId = shockInput.id;
  if (rawId == null || rawId === "" || rawId === DEFAULT_SHOCK_ID || rawId === "no") return "";
  if (typeof rawId !== "string" || (!Object.hasOwn(SHOCK_CODES, rawId) && !Object.hasOwn(CODE_TO_SHOCK, rawId))) {
    throw new Error(`encodeSimHash: invalid shock "${rawId}"`);
  }
  const hasOnset = shockInput.onsetTurn !== undefined || shockInput.onset !== undefined;
  if (hasOnset) {
    const onset = shockInput.onsetTurn !== undefined ? shockInput.onsetTurn : shockInput.onset;
    if (!Number.isInteger(onset) || onset < MIN_SHOCK_ONSET || onset > MAX_SHOCK_ONSET) {
      throw new Error(`encodeSimHash: shock onsetTurn must be an integer in [${MIN_SHOCK_ONSET}, ${MAX_SHOCK_ONSET}], got ${onset}`);
    }
  }
  return formatShockSig(shockInput);
}

/**
 * Pack a PolicyPackage into a deterministic 11-char base-62 integer-step string (v3).
 * Any omitted civic defaults cleanly via CIVIC_DEFAULTS.
 * @param {import("./types.js").PolicyPackage} policy
 * @returns {string}
 */
export function packPolicy(policy) {
  if (!policy || typeof policy !== "object") {
    throw new Error("codec: policy must be an object");
  }
  let out = "";
  for (let c = 0; c < CIVIC_COLS_V3.length; c++) {
    const col = CIVIC_COLS_V3[c];
    const val = policy[col] === undefined && Object.hasOwn(CIVIC_DEFAULTS, col)
      ? CIVIC_DEFAULTS[col]
      : policy[col];
    const idx = CIVIC_OPTIONS_V3[c].indexOf(val);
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
 * Unpack a base-62 integer-step string into a canonical 11-field PolicyPackage, or null if invalid.
 * - Version 3 expects 11 chars (5 civics + 6 sliders).
 * - Version 2 expects 10 chars (4 civics + 6 sliders; fills omitted civics via CIVIC_DEFAULTS).
 * - Version 1 expects 9 chars (3 civics + 6 sliders; fills omitted civics via CIVIC_DEFAULTS).
 *
 * @param {string} packed
 * @param {number} [version=SIM_VERSION]
 * @returns {import("./types.js").PolicyPackage|null}
 */
export function unpackPolicy(packed, version = SIM_VERSION) {
  if (typeof packed !== "string") return null;
  let cols;
  let opts;
  let expectedLen;
  if (version === 3) {
    cols = CIVIC_COLS_V3;
    opts = CIVIC_OPTIONS_V3;
    expectedLen = PACKED_LEN_V3;
  } else if (version === 2) {
    cols = CIVIC_COLS_V2;
    opts = CIVIC_OPTIONS_V2;
    expectedLen = PACKED_LEN_V2;
  } else if (version === 1) {
    cols = CIVIC_COLS_V1;
    opts = CIVIC_OPTIONS_V1;
    expectedLen = PACKED_LEN_V1;
  } else {
    return null;
  }
  if (packed.length !== expectedLen) return null;

  const policy = {};
  for (let c = 0; c < CIVIC_COLS_V3.length; c++) {
    const col = CIVIC_COLS_V3[c];
    if (c < cols.length) {
      const idx = BASE62_MAP.get(packed[c]);
      if (idx === undefined || idx >= opts[c].length) return null;
      policy[col] = opts[c][idx];
    } else {
      policy[col] = CIVIC_DEFAULTS[col];
    }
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
 * Encode simulation state into a deterministic RFC-3986 v3 `#sim=` value string (without `#sim=` prefix).
 * Always writes version 3 (`3.…`).
 *
 * @param {object} state
 * @param {string} [state.presetId]
 * @param {import("./types.js").PolicySchedule} [state.schedule]
 * @param {import("./types.js").PolicyPackage} [state.policy]
 * @param {number} [state.turn]
 * @param {import("./types.js").SimLensMetric|string} [state.lens]
 * @param {Record<string, number>|Map<string, number>|null} [state.rules]
 * @param {Record<string, number>|Map<string, number>|null} [state.overrides]
 * @param {import("./types.js").ShockSpec|string|null} [state.shock]
 * @param {Record<string, import("./types.js").StatePolicyOverride>|Map<string, import("./types.js").StatePolicyOverride>|null} [state.stateOverrides]
 * @param {import("./types.js").PresetId|import("./types.js").PresetCode|"uniform"|"u"|null} [state.comparePreset]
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

  // Use short preset code unless explicitly custom or turn-0 policy doesn't match any v3 preset.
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

  const shockSig = resolveShockSigForEncode(state.shock);
  if (shockSig.length > 0) {
    out += `-${shockSig}`;
  }

  const fedSig = formatFedSig(state.stateOverrides);
  if (fedSig.length > 0) {
    const groupCount = fedSig.split("_").length;
    if (groupCount > MAX_FED_GROUPS) {
      throw new Error(`encodeSimHash: at most ${MAX_FED_GROUPS} distinct state override groups supported, got ${groupCount}`);
    }
    out += `_${fedSig}`;
  }

  const compareCode = resolveComparePresetCode(state.comparePreset);
  if (compareCode) {
    if (compareCode === "u" && fedSig.length === 0) {
      throw new Error('encodeSimHash: comparePreset "uniform" requires at least one state override');
    }
    out += `*${compareCode}`;
  }

  return out;
}

/**
 * Strictly decode a v3 (`3.…`), legacy v2 (`2.…`), or legacy v1 (`1.…`) `#sim=` value string.
 * Enforces canonical group/state sorting, uniqueness, neutral-group exclusion, max 8 groups,
 * AK/HI rejection, and per-version feature gating. Never throws; returns `null` on any invalid input.
 *
 * @param {string} raw
 * @returns {{
 *   version: number,
 *   isV1Legacy: boolean,
 *   isV2Legacy: boolean,
 *   presetId: string,
 *   schedule: import("./types.js").PolicySchedule,
 *   turn: number,
 *   lens: import("./types.js").SimLensMetric,
 *   rules: Record<string, number>,
 *   rulesSig: string,
 *   shock: import("./types.js").ShockSpec,
 *   shockSig: string,
 *   stateOverrides: Record<string, { taxDelta: number, housing: import("./types.js").HousingCivic|null, labour: import("./types.js").LabourCivic|null }>,
 *   fedSig: string,
 *   comparePreset: import("./types.js").PresetId|"uniform"|null,
 * } | null}
 */
export function decodeSimHash(raw) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_RAW_LEN) return null;
  if (!VALID_HASH_CHARS_RE.test(raw)) return null;

  let rest = raw;

  // 1. Peel optional `*compare` suffix (v2/v3; `*u` strictly v3 + >= 1 state group).
  let comparePreset = null;
  const starIdx = rest.indexOf("*");
  if (starIdx >= 0) {
    if (rest.indexOf("*", starIdx + 1) >= 0) return null;
    const compareCode = rest.slice(starIdx + 1);
    if (!compareCode) return null;
    if (compareCode === "u") {
      comparePreset = "uniform";
    } else if (Object.hasOwn(CODE_TO_PRESET, compareCode)) {
      comparePreset = CODE_TO_PRESET[compareCode];
    } else {
      return null;
    }
    rest = rest.slice(0, starIdx);
  }

  // 2. Peel optional `*( "_" group )` federalism state overrides (v3 only).
  let stateOverrides = {};
  let fedSig = "";
  let hasFed = false;
  const underIdx = rest.indexOf("_");
  if (underIdx >= 0) {
    hasFed = true;
    const rawFed = rest.slice(underIdx + 1);
    if (!rawFed) return null;
    const parsedFed = parseFedSig(rawFed);
    if (parsedFed === null) return null;
    stateOverrides = parsedFed;
    fedSig = rawFed;
    rest = rest.slice(0, underIdx);
  }

  // 3. Peel optional `-shock` external macro shock (v3 only; at most one `-`).
  let shock = { id: DEFAULT_SHOCK_ID, onsetTurn: 0 };
  let shockSig = "";
  let hasShock = false;
  const dashIdx = rest.indexOf("-");
  if (dashIdx >= 0) {
    hasShock = true;
    if (rest.indexOf("-", dashIdx + 1) >= 0) return null;
    const rawShock = rest.slice(dashIdx + 1);
    if (!rawShock) return null;
    const parsedShock = parseShockSig(rawShock);
    if (parsedShock === null) return null;
    shock = parsedShock;
    shockSig = rawShock;
    rest = rest.slice(0, dashIdx);
  }

  // 4. Peel optional `!rules` Model Book dial overrides (v2/v3; at most one `!`).
  let rules = {};
  let rulesSig = "";
  let rawRules = "";
  let hasBang = false;
  const bangIdx = rest.indexOf("!");
  if (bangIdx >= 0) {
    hasBang = true;
    if (rest.indexOf("!", bangIdx + 1) >= 0) return null;
    rawRules = rest.slice(bangIdx + 1);
    if (!rawRules) return null;
    const parsedRules = parseRulesSig(rawRules);
    if (parsedRules === null) return null;
    rules = parsedRules;
    rulesSig = formatRulesSig(parsedRules);
    rest = rest.slice(0, bangIdx);
  }

  const segments = rest.split("~");
  const head = segments[0];
  if (!head) return null;

  const parts = head.split(".");
  if (parts.length < 3 || parts.length > 5) return null;

  // 5. Version field ("3" current, "2" legacy, "1" legacy).
  let version;
  if (parts[0] === "3") version = 3;
  else if (parts[0] === "2") version = 2;
  else if (parts[0] === "1") version = 1;
  else return null;

  const isV1Legacy = version === 1;
  const isV2Legacy = version === 2;

  // Enforce strict per-version feature gating (incl. rejecting v3-only dial codes on v2).
  if (isV1Legacy && (hasBang || hasShock || hasFed || comparePreset !== null)) return null;
  if (isV2Legacy && (hasShock || hasFed || comparePreset === "uniform")) return null;
  if (isV2Legacy && hasBang) {
    for (const tok of rawRules.split(".")) {
      if (!V2_RULE_CODES.has(tok.slice(0, 2))) return null;
    }
  }
  if (comparePreset === "uniform" && !hasFed) return null;

  const expectedPackedLen = isV1Legacy ? PACKED_LEN_V1 : isV2Legacy ? PACKED_LEN_V2 : PACKED_LEN_V3;
  const lensMap = isV1Legacy ? V1_CODE_TO_SIM_LENS : isV2Legacy ? V2_CODE_TO_SIM_LENS : CODE_TO_SIM_LENS;

  const resolvePresetPolicy = (code) => {
    if (!Object.hasOwn(CODE_TO_PRESET, code)) return null;
    const id = CODE_TO_PRESET[code];
    if (isV1Legacy) {
      return Object.hasOwn(PRESETS_V1_FROZEN, id) ? { id, policy: clonePolicy(PRESETS_V1_FROZEN[id]) } : null;
    }
    if (isV2Legacy) {
      return Object.hasOwn(PRESETS_V2_FROZEN, id) ? { id, policy: clonePolicy(PRESETS_V2_FROZEN[id]) } : null;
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

  // 6. Parse optional mid-run policy changes: ~<turn>.<packedOrPresetCode>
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
    isV2Legacy,
    presetId,
    schedule,
    turn,
    lens,
    rules,
    rulesSig,
    shock,
    shockSig,
    stateOverrides,
    fedSig,
    comparePreset,
  };
}
