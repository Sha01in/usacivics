// Deterministic URL hash codec for `#sim=` replay links.
// Pure DOM-free ES module (imports nothing outside web/js/sim/).
//
// Non-colliding grammar (no commas, spaces, or URL-encoded chars):
//   Preset run:  "1.nd.10"               (v1, nordic_model, turn 10, default prosperity lens)
//                "1.nd.10.sh"            (v1, nordic_model, turn 10, shortage lens)
//   Custom run:  "1.c.<9-char-packed>.10"
//                "1.c.<9-char-packed>.10.sh"
//   Mid-run:     "<base>~4.<packed>~7.<packed>"  (also accepts preset code e.g. "~4.cm" on decode)
//
// Each <9-char-packed> token stores exact integer indices (base-62, 0-9a-zA-Z):
//   [0] ownership civic (0..3)
//   [1] prices civic    (0..2)
//   [2] money civic     (0..2)
//   [3..8] 6 SLIDERS integer step indices (0..maxStep, maxStep <= 60 < 62) -> zero float drift.

import {
  SIM_VERSION,
  SIM_LENS_CODES,
  CODE_TO_SIM_LENS,
} from "./types.js";
import {
  CIVICS,
  SLIDERS,
  PRESETS,
  PRESET_CODES,
  CODE_TO_PRESET,
} from "./params.js";

const BASE62 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const BASE62_MAP = new Map([...BASE62].map((ch, idx) => [ch, idx]));

const CIVIC_COLS = Object.freeze(["ownership", "prices", "money"]);
const CIVIC_OPTIONS = Object.freeze(
  CIVIC_COLS.map((col) => Object.freeze(CIVICS[col].options.map((o) => o.id))),
);
const SLIDER_MAX_STEPS = Object.freeze(
  SLIDERS.map((s) => Math.round((s.max - s.min) / s.step)),
);
const PACKED_LEN = CIVIC_COLS.length + SLIDERS.length; // 9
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

function clonePolicy(policy) {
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

/**
 * Pack a PolicyPackage into a deterministic 9-char base-62 integer-step string.
 * @param {import("./types.js").PolicyPackage} policy
 * @returns {string}
 */
export function packPolicy(policy) {
  if (!policy || typeof policy !== "object") {
    throw new Error("codec: policy must be an object");
  }
  let out = "";
  for (let c = 0; c < CIVIC_COLS.length; c++) {
    const col = CIVIC_COLS[c];
    const idx = CIVIC_OPTIONS[c].indexOf(policy[col]);
    if (idx < 0) throw new Error(`codec: invalid civic ${col}="${policy[col]}"`);
    out += BASE62[idx];
  }
  for (let s = 0; s < SLIDERS.length; s++) {
    const stepIdx = sliderStepFromValue(SLIDERS[s], SLIDER_MAX_STEPS[s], policy[SLIDERS[s].key]);
    out += BASE62[stepIdx];
  }
  return out;
}

/**
 * Unpack a 9-char base-62 integer-step string into a canonical PolicyPackage, or null if invalid.
 * @param {string} packed
 * @returns {import("./types.js").PolicyPackage|null}
 */
export function unpackPolicy(packed) {
  if (typeof packed !== "string" || packed.length !== PACKED_LEN) return null;
  const policy = {};
  for (let c = 0; c < CIVIC_COLS.length; c++) {
    const idx = BASE62_MAP.get(packed[c]);
    if (idx === undefined || idx >= CIVIC_OPTIONS[c].length) return null;
    policy[CIVIC_COLS[c]] = CIVIC_OPTIONS[c][idx];
  }
  for (let s = 0; s < SLIDERS.length; s++) {
    const stepIdx = BASE62_MAP.get(packed[CIVIC_COLS.length + s]);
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
 * Encode simulation state into a deterministic `#sim=` value string (without `#sim=` prefix).
 *
 * @param {object} state
 * @param {string} [state.presetId]
 * @param {import("./types.js").PolicySchedule} [state.schedule]
 * @param {import("./types.js").PolicyPackage} [state.policy]
 * @param {number} [state.turn]
 * @param {import("./types.js").SimLensMetric} [state.lens]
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

  const lens = state.lens ?? DEFAULT_LENS;
  const lensCode = Object.hasOwn(SIM_LENS_CODES, lens) ? SIM_LENS_CODES[lens] : null;
  if (!lensCode) {
    throw new Error(`encodeSimHash: invalid lens "${lens}"`);
  }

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
  } else if (state.presetId && PRESETS[state.presetId]) {
    byTurn.set(0, PRESETS[state.presetId].policy);
  } else {
    throw new Error("encodeSimHash: provide schedule, policy, or valid presetId");
  }

  let t0Policy = byTurn.get(0);
  if (!t0Policy) {
    if (state.presetId && PRESETS[state.presetId]) {
      t0Policy = PRESETS[state.presetId].policy;
    } else {
      throw new Error("encodeSimHash: schedule must include a turn-0 policy");
    }
  }
  const t0Packed = packPolicy(t0Policy);

  // Use short preset code unless explicitly custom or turn-0 policy doesn't match any preset.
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

  if (lens !== DEFAULT_LENS) {
    head += `.${lensCode}`;
  }

  const midTurns = [...byTurn.keys()].filter((t) => t > 0).sort((a, b) => a - b);
  if (midTurns.length === 0) return head;

  let tail = "";
  for (const mt of midTurns) {
    const packed = packPolicy(byTurn.get(mt));
    tail += `~${mt}.${packed}`;
  }
  return head + tail;
}

/**
 * Strictly decode a `#sim=` value string into `{ version, presetId, schedule, turn, lens }`.
 * Never throws; returns `null` on any invalid or malformed input.
 *
 * @param {string} raw
 * @returns {{ version: number, presetId: string, schedule: import("./types.js").PolicySchedule, turn: number, lens: import("./types.js").SimLensMetric } | null}
 */
export function decodeSimHash(raw) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_RAW_LEN) return null;
  if (/[\s#&=]/.test(raw)) return null;

  const segments = raw.split("~");
  const head = segments[0];
  if (!head) return null;

  const parts = head.split(".");
  if (parts.length < 3 || parts.length > 5) return null;

  // Version field
  if (parts[0] !== String(SIM_VERSION)) return null;

  const mode = parts[1];
  let presetId;
  let t0Policy;
  let turnIdx;

  if (mode === "c") {
    // Custom format: 1.c.<packed>.<turn>[.<lens>]
    if (parts.length !== 4 && parts.length !== 5) return null;
    t0Policy = unpackPolicy(parts[2]);
    if (!t0Policy) return null;
    presetId = "custom";
    turnIdx = 3;
  } else {
    // Preset format: 1.<presetCode>.<turn>[.<lens>]
    if (parts.length !== 3 && parts.length !== 4) return null;
    const mapped = Object.hasOwn(CODE_TO_PRESET, mode) ? CODE_TO_PRESET[mode] : null;
    if (!mapped || !Object.hasOwn(PRESETS, mapped)) return null;
    presetId = mapped;
    t0Policy = clonePolicy(PRESETS[mapped].policy);
    turnIdx = 2;
  }

  const turn = parseStrictTurn(parts[turnIdx]);
  if (turn === null) return null;

  let lens = DEFAULT_LENS;
  if (parts.length === turnIdx + 2) {
    const lensCode = parts[turnIdx + 1];
    const mappedLens = Object.hasOwn(CODE_TO_SIM_LENS, lensCode) ? CODE_TO_SIM_LENS[lensCode] : null;
    if (!mappedLens) return null;
    lens = mappedLens;
  }

  const schedule = [{ turn: 0, policy: t0Policy }];

  // Parse optional mid-run policy changes: ~<turn>.<packedOrPresetCode>
  let prevTurn = 0;
  for (let s = 1; s < segments.length; s++) {
    const seg = segments[s];
    if (!seg) return null;
    const sp = seg.split(".");
    if (sp.length !== 2) return null;
    const changeTurn = parseStrictTurn(sp[0]);
    if (changeTurn === null || changeTurn <= prevTurn) return null;

    let changePolicy = null;
    if (sp[1].length === PACKED_LEN) {
      changePolicy = unpackPolicy(sp[1]);
    } else if (Object.hasOwn(CODE_TO_PRESET, sp[1]) && Object.hasOwn(PRESETS, CODE_TO_PRESET[sp[1]])) {
      changePolicy = clonePolicy(PRESETS[CODE_TO_PRESET[sp[1]]].policy);
    }
    if (!changePolicy) return null;

    schedule.push({ turn: changeTurn, policy: changePolicy });
    prevTurn = changeTurn;
  }

  return {
    version: SIM_VERSION,
    presetId,
    schedule,
    turn,
    lens,
  };
}
