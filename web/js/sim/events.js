// Deterministic Threshold Crisis & Stress Events (v0.5).
// Pure DOM-free ES module; imports strictly within web/js/sim/.
// Pure function of trajectory + optional regional snapshots (zero RNG; scrub-safe).
// All trigger/exit thresholds read strictly from PARAMS_V3; numeric literals restricted to {0, 1, 2, DT, 1e-12}.

import { BASELINE_YEAR, EVENT_IDS, STATE_ABBRS } from "./types.js";
import { PARAMS_V3, paramValues } from "./params.js";

const EPS = 1e-12;
const STATE_ABBR_SET = new Set(STATE_ABBRS);

const FMT_PCT0 = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 0,
});
const FMT_PCT1 = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const FMT_SIGNED_PCT1 = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  signDisplay: "always",
});

export const EVENT_META = Object.freeze({
  bond_stress: Object.freeze({
    id: "bond_stress",
    label: "Sovereign Bond Stress",
    advisorId: "economy",
    metricLabel: "Debt/GDP",
    priority: 1,
  }),
  acute_rationing: Object.freeze({
    id: "acute_rationing",
    label: "Acute Rationing",
    advisorId: "prosperity",
    metricLabel: "Shortage Index",
    priority: 2,
  }),
  inflation_spiral: Object.freeze({
    id: "inflation_spiral",
    label: "Unanchored Inflation",
    advisorId: "economy",
    metricLabel: "Expected Inflation",
    priority: 2,
  }),
  housing_crunch: Object.freeze({
    id: "housing_crunch",
    label: "Housing Affordability Squeeze",
    advisorId: "prosperity",
    metricLabel: "Housing Stress",
    priority: 2,
  }),
  state_fiscal_squeeze: Object.freeze({
    id: "state_fiscal_squeeze",
    label: "State Fiscal Squeeze",
    advisorId: "commerce",
    metricLabel: "State GDP vs National",
    priority: 2,
  }),
});

function resolveParamMap(params) {
  if (!params) return paramValues(PARAMS_V3);
  if (typeof params.evt_bond_def_on === "number") return params;
  return paramValues(params);
}

function getOverriddenStateAbbrs(snap) {
  if (!snap || !Array.isArray(snap.states)) return null;
  const set = new Set();
  const sum = snap.statePolicySummary;
  if (sum && typeof sum === "object") {
    const list = Array.isArray(sum.overriddenAbbrs)
      ? sum.overriddenAbbrs
      : (sum.overrides && typeof sum.overrides === "object"
        ? Object.keys(sum.overrides)
        : Object.keys(sum).filter((k) => STATE_ABBR_SET.has(k)));
    for (let i = 0; i < list.length; i++) {
      const abbr = list[i];
      if (STATE_ABBR_SET.has(abbr)) set.add(abbr);
    }
  }
  for (let i = 0; i < snap.states.length; i++) {
    const st = snap.states[i];
    if (!st) continue;
    if (st.hasOverride === true && STATE_ABBR_SET.has(st.abbr)) set.add(st.abbr);
  }
  return set.size > 0 ? set : null;
}

/**
 * Format a concise single-line ticker headline for a ThresholdEvent.
 * Example: "2031: Sovereign Bond Stress — Debt/GDP crossed 145%"
 *
 * @param {import("./types.js").ThresholdEvent} evt
 * @returns {string}
 */
export function formatEventHeadline(evt) {
  if (!evt || typeof evt !== "object") return "";
  const yr = Number.isFinite(evt.onsetYear) ? evt.onsetYear : BASELINE_YEAR + (evt.onsetTurn ?? 0);
  const meta = EVENT_META[evt.id];
  const label = evt.label || meta?.label || evt.id;
  const tag = evt.stateAbbr ? `${label} (${evt.stateAbbr})` : label;
  const detail = evt.summary || `${evt.metricLabel} ${FMT_PCT1.format(evt.metricValue ?? 0)}`;
  return `${yr}: ${tag} \u2014 ${detail}`;
}

/**
 * Pure scrub-safe filter returning all ThresholdEvents with `onsetTurn <= turn`,
 * projecting each event's active/resolved status as of `turn`.
 *
 * @param {{ all: import("./types.js").ThresholdEvent[], byTurn: Array<import("./types.js").ThresholdEvent[]>, activeByTurn: Array<string[]> }|null} eventLog
 * @param {number} turn
 * @returns {import("./types.js").ThresholdEvent[]}
 */
export function eventsUpTo(eventLog, turn) {
  if (!eventLog || !Array.isArray(eventLog.all)) return [];
  const tMax = typeof turn === "number" && Number.isFinite(turn) ? Math.trunc(turn) : 0;
  const out = [];
  for (let i = 0; i < eventLog.all.length; i++) {
    const e = eventLog.all[i];
    if (e.onsetTurn > tMax) continue;
    const isResolvedByTurn = e.resolvedTurn !== null && e.resolvedTurn <= tMax;
    out.push({
      ...e,
      status: isResolvedByTurn ? "resolved" : "active",
      resolvedTurn: isResolvedByTurn ? e.resolvedTurn : null,
    });
  }
  return out;
}

/**
 * Evaluate deterministic threshold stress/crisis events across all turns `0..horizon`
 * using strict on/off hysteresis so events never flicker across consecutive turns.
 *
 * @param {import("./types.js").NationalTurnState[]} turns
 * @param {Array<object>|null} [regionalSnapshots=null]
 * @param {object} [params=PARAMS_V3]
 * @returns {{
 *   all: import("./types.js").ThresholdEvent[],
 *   byTurn: Array<import("./types.js").ThresholdEvent[]>,
 *   activeByTurn: Array<string[]>,
 * }}
 */
export function evaluateTrajectoryEvents(turns, regionalSnapshots = null, params = PARAMS_V3) {
  if (!Array.isArray(turns) || turns.length === 0) {
    return { all: [], byTurn: [], activeByTurn: [] };
  }
  const p = resolveParamMap(params);
  const nTurns = turns.length;
  const all = [];
  const byTurn = new Array(nTurns);
  const activeByTurn = new Array(nTurns);

  // Track active hysteresis records keyed by eventId (or "state_fiscal_squeeze:<ABBR>").
  const activeMap = new Map();

  for (let t = 0; t < nTurns; t++) {
    byTurn[t] = [];
    activeByTurn[t] = [];
    if (t === 0) continue;

    const st = turns[t];
    if (!st) continue;
    const year = Number.isFinite(st.year) ? st.year : BASELINE_YEAR + t;
    const snap = Array.isArray(regionalSnapshots) ? regionalSnapshots[t] : null;

    const stepEvent = (key, id, stateAbbr, onCond, offCond, summary, metricLabel, metricValue) => {
      const current = activeMap.get(key);
      if (!current) {
        if (onCond) {
          const meta = EVENT_META[id];
          const rec = {
            id,
            label: meta.label,
            advisorId: meta.advisorId,
            status: "active",
            onsetTurn: t,
            onsetYear: year,
            resolvedTurn: null,
            stateAbbr: stateAbbr ?? null,
            summary,
            metricLabel: metricLabel || meta.metricLabel,
            metricValue,
          };
          activeMap.set(key, rec);
          all.push(rec);
          byTurn[t].push(rec);
        }
      } else if (offCond) {
        current.status = "resolved";
        current.resolvedTurn = t;
        activeMap.delete(key);
      }
    };

    // 1. Sovereign Bond Stress (Debt/GDP >= tmrw_debt_thresh2 && deficitGdp >= evt_bond_def_on)
    const debtGdp = st.debtGdp ?? 0;
    const deficitGdp = st.deficitGdp ?? 0;
    stepEvent(
      "bond_stress",
      "bond_stress",
      null,
      debtGdp >= p.tmrw_debt_thresh2 && deficitGdp >= p.evt_bond_def_on,
      debtGdp <= p.evt_bond_debt_off || deficitGdp <= p.evt_bond_def_off,
      `Debt/GDP crossed ${FMT_PCT0.format(p.tmrw_debt_thresh2)}`,
      "Debt/GDP",
      debtGdp,
    );

    // 2. Acute Rationing (shortage >= evt_ration_on)
    const shortage = st.shortage ?? 0;
    stepEvent(
      "acute_rationing",
      "acute_rationing",
      null,
      shortage >= p.evt_ration_on,
      shortage <= p.evt_ration_off,
      `Shortage Index reached ${FMT_PCT0.format(shortage)}`,
      "Shortage Index",
      shortage,
    );

    // 3. Unanchored Inflation (inflationExp >= evt_infl_on)
    const inflExp = st.inflationExp ?? 0;
    stepEvent(
      "inflation_spiral",
      "inflation_spiral",
      null,
      inflExp >= p.evt_infl_on,
      inflExp <= p.evt_infl_off,
      `Expected inflation crossed ${FMT_PCT0.format(p.evt_infl_on)}`,
      "Expected Inflation",
      inflExp,
    );

    // 4. Housing Affordability Squeeze (rentBurden >= evt_hous_burden_on || housingShortage >= evt_hous_short_on)
    const rentBurden = snap?.nationMicroSummary?.rent_burden ?? st.rentBurden ?? 0;
    const housingShortage = st.housingShortage ?? 0;
    const housOnShort = housingShortage >= p.evt_hous_short_on;
    const housOnBurden = rentBurden >= p.evt_hous_burden_on;
    const housSummary = housOnShort
      ? `Housing waitlist shortage reached ${FMT_PCT1.format(housingShortage)}`
      : `National rent burden crossed ${FMT_PCT0.format(p.evt_hous_burden_on)}`;
    stepEvent(
      "housing_crunch",
      "housing_crunch",
      null,
      housOnBurden || housOnShort,
      rentBurden <= p.evt_hous_burden_off && housingShortage <= p.evt_hous_short_off,
      housSummary,
      housOnShort ? "Housing Shortage" : "Rent Burden",
      housOnShort ? housingShortage : rentBurden,
    );

    // 5. State Fiscal Squeeze (scans overridden states when regional snapshots exist)
    const overriddenAbbrs = getOverriddenStateAbbrs(snap);
    if (overriddenAbbrs && Array.isArray(snap?.states)) {
      const natGdp = snap.nationalGdp;
      const sqNatGdp = snap.sqNationalGdp;
      const natGdpVsSq = typeof natGdp === "number" && typeof sqNatGdp === "number" && sqNatGdp > EPS
        ? (natGdp / sqNatGdp) - 1
        : 0;
      for (let i = 0; i < snap.states.length; i++) {
        const stRec = snap.states[i];
        if (!stRec || !overriddenAbbrs.has(stRec.abbr)) continue;
        const relGdp = (stRec.gdpVsSq ?? 0) - natGdpVsSq;
        const migRate = stRec.net_migration_rate ?? 0;
        const onState = relGdp <= p.evt_state_gdp_on && migRate <= p.evt_state_mig_on;
        const offState = relGdp >= p.evt_state_gdp_off;
        const stSummary = `State output ${FMT_SIGNED_PCT1.format(relGdp)} relative to national path with net domestic outflow`;
        stepEvent(
          `state_fiscal_squeeze:${stRec.abbr}`,
          "state_fiscal_squeeze",
          stRec.abbr,
          onState,
          offState,
          stSummary,
          "State GDP vs National",
          relGdp,
        );
      }
    }

    // Collect deduplicated active EventIds in canonical EVENT_IDS order for turn t
    const activeIds = new Set();
    for (const rec of activeMap.values()) activeIds.add(rec.id);
    for (let i = 0; i < EVENT_IDS.length; i++) {
      if (activeIds.has(EVENT_IDS[i])) activeByTurn[t].push(EVENT_IDS[i]);
    }
  }

  return { all, byTurn, activeByTurn };
}
