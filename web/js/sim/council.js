// Deterministic Advisor Council one-liner & event-aware headline report generator
// for the fixed HUD turn report slot (always <= 3 lines, 1 line per advisor).
// Pure DOM-free ES module (imports strictly within web/js/sim/).
//
// Maps real USACiv advisor IDs from web/js/ext/advisors/index.js:
//   economy    -> Treasurer             (ownership, privateCap, demand, debt/inflation/credit)
//   commerce   -> Master of Trade       (trade, federalism state movers, supply chain, worst/best metro)
//   people     -> Keeper of the Census  (labor, unemployment, domestic migration)
//   prosperity -> Steward of the Hearth (prices, shortage, housing civics, median Today, rent)
//   knowledge  -> Royal Scholar         (tech / frontier TFP, AI productivity boom)
//   energy     -> Minister of Power     (publicCap / infrastructure, energy price shock)

import {
  WATERFALL_KEYS,
  EVENT_IDS,
  DEFAULT_HOUSING_CIVIC,
  QUARTERS_PER_TURN,
  STATE_ABBRS,
} from "./types.js";
import { CIVICS, SHOCK_PROFILES } from "./params.js";
import { normalizeShock, computeShockEnvelope } from "./shocks.js";
import { EVENT_META, formatEventHeadline } from "./events.js";

const STATE_ABBR_SET = new Set(STATE_ABBRS);

export const COUNCIL_ADVISORS = Object.freeze({
  economy: Object.freeze({ id: "economy", role: "Treasurer", name: "Economy" }),
  commerce: Object.freeze({ id: "commerce", role: "Master of Trade", name: "Commerce" }),
  people: Object.freeze({ id: "people", role: "Keeper of the Census", name: "People" }),
  prosperity: Object.freeze({ id: "prosperity", role: "Steward of the Hearth", name: "Prosperity & Housing" }),
  knowledge: Object.freeze({ id: "knowledge", role: "Royal Scholar", name: "Knowledge" }),
  energy: Object.freeze({ id: "energy", role: "Minister of Power", name: "Energy & Resources" }),
});

export const CHANNEL_TO_ADVISOR = Object.freeze({
  ownership: "economy",
  privateCap: "economy",
  demand: "economy",
  trade: "commerce",
  labor: "people",
  prices: "prosperity",
  tech: "knowledge",
  publicCap: "energy",
});

export const EVENT_PRIORITY = Object.freeze([...EVENT_IDS]);

const SHOCK_TO_ADVISOR = Object.freeze({
  energy_shock: "energy",
  ai_boom: "knowledge",
  credit_crunch: "economy",
  supply_chain: "commerce",
});

const CHANNEL_TITLES = Object.freeze({
  tech: "Frontier TFP & R&D",
  ownership: "Ownership & enterprise",
  prices: "Price clearing & inflation",
  trade: "Trade & tariffs",
  privateCap: "Private capital",
  publicCap: "Public infrastructure",
  labor: "Labor & hours",
  demand: "Short-run demand",
});

function fmtSignedPct(val) {
  const pct = val * 100;
  if (Math.abs(pct) < 0.05) return "0.0%";
  return `${pct > 0 ? "+" : "-"}${Math.abs(pct).toFixed(1)}%`;
}

function fmtSignedLogPts(val) {
  const pts = val * 100;
  if (Math.abs(pts) < 0.05) return "0.0 log pts";
  return `${pts > 0 ? "+" : "-"}${Math.abs(pts).toFixed(1)} log pts`;
}

function fmtPct(val) {
  return `${(val * 100).toFixed(1)}%`;
}

function fmtSignedPp(val) {
  const pp = val * 100;
  if (Math.abs(pp) < 0.05) return "0.0 pp";
  return `${pp > 0 ? "+" : "-"}${Math.abs(pp).toFixed(1)} pp`;
}

function fmtSignedK(val) {
  const k = val / 1000;
  if (Math.abs(k) < 0.5) return "0k";
  return `${k > 0 ? "+" : "-"}${Math.abs(k).toFixed(1)}k`;
}

function makeLine(advisorId, text, channel = null) {
  const adv = COUNCIL_ADVISORS[advisorId] || COUNCIL_ADVISORS.economy;
  return {
    advisorId: adv.id,
    role: adv.role,
    text,
    ...(channel ? { channel } : {}),
  };
}

function isShockActiveOnTurn(shockSpec, turn) {
  if (!shockSpec || shockSpec.id === "none" || !Number.isFinite(turn) || turn <= 0) return false;
  const startQ = (Math.trunc(turn) - 1) * QUARTERS_PER_TURN + 1;
  for (let q = startQ; q < startQ + QUARTERS_PER_TURN; q++) {
    if (computeShockEnvelope(shockSpec.id, q, shockSpec.onset) > 0) return true;
  }
  return false;
}

function resolveOverriddenAbbrs(regional, opts) {
  const abbrs = new Set();
  const raw = opts?.stateOverrides ?? regional?.stateOverrides ?? null;
  if (raw && typeof raw === "object") {
    for (const [abbr, ov] of Object.entries(raw)) {
      if (!STATE_ABBR_SET.has(abbr) || !ov || typeof ov !== "object") continue;
      const td = ov.taxDelta ?? ov.stateTaxDelta;
      const hasTax = typeof td === "number" && Number.isFinite(td) && Math.abs(td) > 1e-9;
      const hasHous = typeof ov.housing === "string" && ov.housing.length > 0;
      const hasLab = typeof ov.labour === "string" && ov.labour.length > 0;
      if (hasTax || hasHous || hasLab) abbrs.add(abbr);
    }
  }
  const sum = regional?.statePolicySummary;
  if (sum && typeof sum === "object") {
    const list = Array.isArray(sum.overriddenAbbrs)
      ? sum.overriddenAbbrs
      : (sum.overrides && typeof sum.overrides === "object"
        ? Object.keys(sum.overrides)
        : Object.keys(sum).filter((k) => STATE_ABBR_SET.has(k)));
    for (let i = 0; i < list.length; i++) {
      if (STATE_ABBR_SET.has(list[i])) abbrs.add(list[i]);
    }
  }
  if (Array.isArray(regional?.states)) {
    for (let i = 0; i < regional.states.length; i++) {
      const st = regional.states[i];
      if (st?.hasOverride === true && STATE_ABBR_SET.has(st.abbr)) abbrs.add(st.abbr);
    }
  }
  return abbrs;
}

function hasStateHousingOverrides(regional, opts, nationalHousingId) {
  const sources = [
    opts?.stateOverrides,
    regional?.stateOverrides,
    regional?.statePolicySummary?.overrides,
    regional?.statePolicySummary?.byAbbr,
  ];
  for (let s = 0; s < sources.length; s++) {
    const src = sources[s];
    if (!src || typeof src !== "object") continue;
    for (const [abbr, ov] of Object.entries(src)) {
      if (!STATE_ABBR_SET.has(abbr) || !ov || typeof ov !== "object") continue;
      const h = ov.housingOverride !== undefined ? ov.housingOverride : ov.housing;
      if (typeof h === "string" && h.length > 0 && h !== nationalHousingId) {
        return true;
      }
    }
  }
  return false;
}

function findTopOverriddenStates(regional, overriddenAbbrs) {
  if (!regional || !Array.isArray(regional.states) || !overriddenAbbrs || overriddenAbbrs.size === 0) {
    return { count: overriddenAbbrs ? overriddenAbbrs.size : 0, topGainer: null, topLoser: null };
  }
  const matched = [];
  for (let i = 0; i < regional.states.length; i++) {
    const st = regional.states[i];
    if (!st || !overriddenAbbrs.has(st.abbr)) continue;
    if (typeof st.gdpVsSq !== "number" || !Number.isFinite(st.gdpVsSq)) continue;
    matched.push(st);
  }
  if (matched.length === 0) {
    return { count: overriddenAbbrs.size, topGainer: null, topLoser: null };
  }
  matched.sort((a, b) => (b.gdpVsSq - a.gdpVsSq) || (a.abbr < b.abbr ? -1 : a.abbr > b.abbr ? 1 : 0));
  return {
    count: matched.length,
    topGainer: matched[0],
    topLoser: matched[matched.length - 1],
  };
}

function findTopMigrationMovers(regional) {
  if (!regional || !Array.isArray(regional.cities) || regional.cities.length === 0) {
    return { topIn: null, topOut: null };
  }
  let topIn = null;
  let topOut = null;
  for (let i = 0; i < regional.cities.length; i++) {
    const c = regional.cities[i];
    if (!c.metro || typeof c.net_migration !== "number" || !Number.isFinite(c.net_migration)) continue;
    if (!topIn || c.net_migration > topIn.net_migration) topIn = c;
    if (!topOut || c.net_migration < topOut.net_migration) topOut = c;
  }
  return { topIn, topOut };
}

function findTopShortageMetro(regional) {
  if (!regional || !Array.isArray(regional.cities)) return null;
  let hot = null;
  for (let i = 0; i < regional.cities.length; i++) {
    const c = regional.cities[i];
    if (!c.metro || typeof c.shortage !== "number") continue;
    if (!hot || c.shortage > hot.shortage) hot = c;
  }
  return hot && hot.shortage >= 0.02 ? hot : null;
}

function housingOptionLabel(housingId) {
  const opt = CIVICS.housing?.options?.find((o) => o.id === housingId);
  return opt ? opt.label : "Housing policy";
}

function describeFederalismLine(fedMovers, sqRef) {
  if (!fedMovers || !fedMovers.topGainer) return null;
  const g = fedMovers.topGainer;
  const l = fedMovers.topLoser;
  const gMig = typeof g.net_migration === "number" && Number.isFinite(g.net_migration)
    ? ` (${fmtSignedK(g.net_migration)}/yr mig)`
    : "";
  if (l && l.abbr !== g.abbr) {
    const lMig = typeof l.net_migration === "number" && Number.isFinite(l.net_migration)
      ? ` (${fmtSignedK(l.net_migration)}/yr)`
      : "";
    return makeLine(
      "commerce",
      `Overridden states diverge: ${g.name} (${g.abbr}) leads at ${fmtSignedPct(g.gdpVsSq)} GDP vs ${sqRef}${gMig} while ${l.name} (${l.abbr}) is ${fmtSignedPct(l.gdpVsSq)}${lMig}.`,
      "federalism",
    );
  }
  return makeLine(
    "commerce",
    `State override in ${g.name} (${g.abbr}) shifts state GDP ${fmtSignedPct(g.gdpVsSq)} vs ${sqRef}${gMig}.`,
    "federalism",
  );
}

function describeHousingLine(housingId, turnState, sqTurnState, regional, sqRef, stateHousingDriven = false) {
  const label = housingOptionLabel(housingId);
  const todayDelta = sqTurnState.todayMed > 0 ? (turnState.todayMed / sqTurnState.todayMed) - 1 : 0;
  const q1Delta = sqTurnState.todayQ1 > 0 ? (turnState.todayQ1 / sqTurnState.todayQ1) - 1 : 0;
  const hShort = turnState.housingShortage ?? 0;
  const natRb = regional?.nationMicroSummary?.rent_burden ?? regional?.nation?.rent_burden ?? null;
  const rbNote = typeof natRb === "number" && Number.isFinite(natRb) && natRb > 0
    ? ` (national rent burden ${fmtPct(natRb)})`
    : "";

  if (housingId === DEFAULT_HOUSING_CIVIC) {
    if (hShort >= 0.005) {
      return makeLine(
        "prosperity",
        `State housing overrides generate ${fmtPct(hShort)} national housing waitlist pressure${rbNote}; median Today is ${fmtSignedPct(todayDelta)} vs ${sqRef}.`,
        "housing",
      );
    }
    return makeLine(
      "prosperity",
      `State housing overrides shift regional supply and rent pressure${rbNote}; median Today is ${fmtSignedPct(todayDelta)} and Bottom 20% is ${fmtSignedPct(q1Delta)} vs ${sqRef}.`,
      "housing",
    );
  }
  if (housingId !== "rent_freeze_alloc" && stateHousingDriven && hShort >= 0.005) {
    return makeLine(
      "prosperity",
      `State housing overrides add ${fmtPct(hShort)} housing waitlist pressure alongside ${label}${rbNote}; median Today is ${fmtSignedPct(todayDelta)} vs ${sqRef}.`,
      "housing",
    );
  }
  if (housingId === "rent_freeze_alloc") {
    const totShort = Math.max(hShort, turnState.shortage ?? 0);
    return makeLine(
      "prosperity",
      `${label} caps statutory rents with ${fmtPct(totShort)} shortage pressure${rbNote}; median Today is ${fmtSignedPct(todayDelta)} vs ${sqRef}.`,
      "housing",
    );
  }
  if (housingId === "by_right_abundance") {
    return makeLine(
      "prosperity",
      `${label} expands residential supply${rbNote}; median Today is ${fmtSignedPct(todayDelta)} and Bottom 20% is ${fmtSignedPct(q1Delta)} vs ${sqRef}.`,
      "housing",
    );
  }
  return makeLine(
    "prosperity",
    `${label} constrains housing supply${rbNote}; median Today is ${fmtSignedPct(todayDelta)} and Bottom 20% is ${fmtSignedPct(q1Delta)} vs ${sqRef}.`,
    "housing",
  );
}

function describeShockLine(shockSpec, shockProfile, turnState, sqTurnState) {
  const advId = SHOCK_TO_ADVISOR[shockSpec.id] || "economy";
  const prodDelta = sqTurnState.gdpPerHourHat > 0
    ? (turnState.gdpPerHourHat / sqTurnState.gdpPerHourHat) - 1
    : 0;
  const gdpDelta = sqTurnState.gdpHat > 0
    ? (turnState.gdpHat / sqTurnState.gdpHat) - 1
    : 0;

  if (shockSpec.id === "energy_shock") {
    const shortNote = (turnState.shortage ?? 0) >= 0.01
      ? ` and ${fmtPct(turnState.shortage)} shortages under binding caps`
      : " with clearing markets";
    return makeLine(
      advId,
      `${shockProfile.label} is active (same-shock SQ benchmark); market inflation sits at ${fmtPct(turnState.inflationMkt)}${shortNote}.`,
      "shock",
    );
  }
  if (shockSpec.id === "ai_boom") {
    return makeLine(
      advId,
      `${shockProfile.label} lifts frontier TFP (same-shock SQ benchmark); GDP/hr is ${fmtSignedPct(prodDelta)} and GDP is ${fmtSignedPct(gdpDelta)} vs same-shock SQ.`,
      "shock",
    );
  }
  if (shockSpec.id === "credit_crunch") {
    return makeLine(
      advId,
      `${shockProfile.label} widens private financing spreads (same-shock SQ benchmark); output gap is ${fmtSignedPct(turnState.outputGap ?? 0)} and Debt/GDP is ${fmtPct(turnState.debtGdp)}.`,
      "shock",
    );
  }
  return makeLine(
    advId,
    `${shockProfile.label} pressures imported inputs (same-shock SQ benchmark); imports are ${fmtSignedPct((turnState.importsHat ?? 1) - 1)} vs 2025.`,
    "shock",
  );
}

function describeChannelLine(
  key,
  logVal,
  turnState,
  sqTurnState,
  regional,
  sqRef,
  housingId = DEFAULT_HOUSING_CIVIC,
  stateHousingDriven = false,
) {
  const advisorId = CHANNEL_TO_ADVISOR[key];
  const title = CHANNEL_TITLES[key] || key;
  const gdpDelta = sqTurnState.gdpHat > 0 ? (turnState.gdpHat / sqTurnState.gdpHat) - 1 : 0;

  if (key === "trade") {
    const worst = regional?.topLosers?.[0];
    const best = regional?.topWinners?.[0];
    if (logVal < 0 && worst && worst.gdpVsSq < -0.005) {
      return makeLine(
        advisorId,
        `${title} is ${fmtSignedLogPts(logVal)} vs ${sqRef}; largest metro impact in ${worst.name} (${fmtSignedPct(worst.gdpVsSq)}).`,
        key,
      );
    }
    if (logVal > 0 && best && best.gdpVsSq > 0.005) {
      return makeLine(
        advisorId,
        `${title} adds ${fmtSignedLogPts(logVal)} vs ${sqRef}; leading metro gain in ${best.name} (${fmtSignedPct(best.gdpVsSq)}).`,
        key,
      );
    }
    return makeLine(
      advisorId,
      `${title} contributes ${fmtSignedLogPts(logVal)} vs ${sqRef} (imports ${fmtSignedPct((turnState.importsHat ?? 1) - 1)}, exports ${fmtSignedPct((turnState.exportsHat ?? 1) - 1)}).`,
      key,
    );
  }

  if (key === "labor") {
    const hrsDelta = sqTurnState.totalHoursHat > 0 ? (turnState.totalHoursHat / sqTurnState.totalHoursHat) - 1 : 0;
    const prodDelta = sqTurnState.gdpPerHourHat > 0 ? (turnState.gdpPerHourHat / sqTurnState.gdpPerHourHat) - 1 : 0;
    return makeLine(
      advisorId,
      `${title} accounts for ${fmtSignedLogPts(logVal)} vs ${sqRef} (hours ${fmtSignedPct(hrsDelta)}, GDP/hr ${fmtSignedPct(prodDelta)}, unemployment ${fmtPct(turnState.unemployment)}).`,
      key,
    );
  }

  if (key === "prices") {
    const lnOmegaHous = Math.log(Math.max(1e-12, turnState.omegaHousing ?? 1));
    const isMarketPrices = turnState.policy?.prices === undefined || turnState.policy?.prices === "market";
    const housingDominates = housingId !== DEFAULT_HOUSING_CIVIC
      && Math.abs(lnOmegaHous) >= 0.45 * Math.abs(logVal)
      && isMarketPrices;
    const stateHousingDominates = !housingDominates
      && housingId === DEFAULT_HOUSING_CIVIC
      && (stateHousingDriven || (turnState.housingShortage ?? 0) >= 0.005)
      && Math.abs(lnOmegaHous) >= 0.45 * Math.abs(logVal)
      && isMarketPrices;
    if ((turnState.shortage ?? 0) >= 0.02) {
      const paperDelta = sqTurnState.paperMed > 0 ? (turnState.paperMed / sqTurnState.paperMed) - 1 : 0;
      const todayDelta = sqTurnState.todayMed > 0 ? (turnState.todayMed / sqTurnState.todayMed) - 1 : 0;
      const head = housingDominates
        ? housingOptionLabel(housingId)
        : (stateHousingDominates ? "State housing overrides" : title);
      const verb = stateHousingDominates ? "shift" : "shifts";
      return makeLine(
        advisorId,
        `${head} ${verb} output ${fmtSignedLogPts(logVal)} with ${fmtPct(turnState.shortage)} shortages; Today (${fmtSignedPct(todayDelta)}) trails paper income (${fmtSignedPct(paperDelta)}).`,
        key,
      );
    }
    if (housingDominates || stateHousingDominates) {
      const todayDelta = sqTurnState.todayMed > 0 ? (turnState.todayMed / sqTurnState.todayMed) - 1 : 0;
      const q1Delta = sqTurnState.todayQ1 > 0 ? (turnState.todayQ1 / sqTurnState.todayQ1) - 1 : 0;
      const head = housingDominates ? housingOptionLabel(housingId) : "State housing overrides";
      const verb = stateHousingDominates ? "shift" : "shifts";
      return makeLine(
        advisorId,
        `${head} ${verb} spatial output ${fmtSignedLogPts(logVal)} vs ${sqRef} (median Today ${fmtSignedPct(todayDelta)}, Bottom 20% ${fmtSignedPct(q1Delta)}).`,
        key,
      );
    }
    return makeLine(
      advisorId,
      `${title} contributes ${fmtSignedLogPts(logVal)} vs ${sqRef} at ${fmtPct(turnState.inflationMkt)} market inflation.`,
      key,
    );
  }

  if (key === "publicCap") {
    const kgDelta = sqTurnState.kgHat > 0 ? (turnState.kgHat / sqTurnState.kgHat) - 1 : 0;
    return makeLine(
      advisorId,
      `${title} contributes ${fmtSignedLogPts(logVal)} vs ${sqRef} as public capital intensity sits ${fmtSignedPct(kgDelta)} vs SQ.`,
      key,
    );
  }

  if (key === "tech") {
    return makeLine(
      advisorId,
      `${title} shifts potential output ${fmtSignedLogPts(logVal)} vs ${sqRef} (overall GDP ${fmtSignedPct(gdpDelta)} vs SQ).`,
      key,
    );
  }

  // ownership, privateCap, demand -> Treasurer (economy)
  return makeLine(
    advisorId,
    `${title} moves GDP ${fmtSignedLogPts(logVal)} vs ${sqRef} (total GDP ${fmtSignedPct(gdpDelta)}, Debt/GDP ${fmtPct(turnState.debtGdp)}).`,
    key,
  );
}

/**
 * Build up to 3 concise, neutral Council advisor lines for the current turn.
 * Guarantees strictly one line per advisor and uses only real advisor IDs.
 * Aware of Housing civics, State-by-State Federalism overrides, and External Macro Shocks.
 *
 * @param {import("./types.js").NationalTurnState} turnState
 * @param {import("./types.js").NationalTurnState} sqTurnState
 * @param {ReturnType<typeof import("./regional.js").projectTurn>|null} [regional]
 * @param {{ shock?: any, stateOverrides?: Record<string, any>, policy?: any }} [opts]
 * @returns {import("./types.js").CouncilLine[]}
 */
export function buildCouncilLines(turnState, sqTurnState, regional = null, opts = {}) {
  if (!turnState) return [];
  const sq = sqTurnState || turnState;
  const shockSpec = normalizeShock(opts?.shock ?? turnState.shock ?? null);
  const shockProfile = shockSpec.id !== "none" ? SHOCK_PROFILES[shockSpec.id] : null;
  const hasShock = Boolean(shockProfile);
  const shockActive = hasShock && isShockActiveOnTurn(shockSpec, turnState.turn);
  const sqRef = hasShock ? "Status Quo (same shock)" : "Status Quo";

  const overriddenAbbrs = resolveOverriddenAbbrs(regional, opts);
  const hasOverrides = overriddenAbbrs.size > 0;
  const fedMovers = findTopOverriddenStates(regional, overriddenAbbrs);

  const housingId = opts?.policy?.housing ?? turnState.policy?.housing ?? DEFAULT_HOUSING_CIVIC;
  const stateHousingDriven = hasStateHousingOverrides(regional, opts, housingId);
  const hasActiveHousing = housingId !== DEFAULT_HOUSING_CIVIC
    || (turnState.housingShortage ?? 0) >= 0.005
    || stateHousingDriven;

  // Turn 0 baseline briefing
  if (turnState.turn === 0) {
    const stWord = overriddenAbbrs.size === 1 ? "state" : "states";
    const ovWord = overriddenAbbrs.size === 1 ? "override" : "overrides";
    let prosText = `Inflation starts at ${fmtPct(turnState.inflationMkt)} with zero shortages; advance turns to compare your regime against same-year Status Quo.`;
    if (hasShock && hasOverrides) {
      prosText = `Inflation starts at ${fmtPct(turnState.inflationMkt)}; ${shockProfile.label} starts in ${turnState.year + shockSpec.onset} alongside ${overriddenAbbrs.size} overridden ${stWord}.`;
    } else if (hasShock) {
      prosText = `Inflation starts at ${fmtPct(turnState.inflationMkt)} with zero shortages; ${shockProfile.label} begins in ${turnState.year + shockSpec.onset} (same-shock SQ benchmark).`;
    } else if (hasOverrides) {
      prosText = `Inflation starts at ${fmtPct(turnState.inflationMkt)} with ${overriddenAbbrs.size} state policy ${ovWord} active; advance turns to compare against uniform Status Quo.`;
    }
    return [
      makeLine(
        "economy",
        `2025 baseline: $${(turnState.gdp / 1e12).toFixed(2)}T GDP, ${fmtPct(turnState.debtGdp)} Debt/GDP, and ${fmtPct(turnState.deficitGdp)} annual deficit.`,
      ),
      makeLine(
        "people",
        `Workforce baseline: ${(turnState.population / 1e6).toFixed(1)}M U.S. residents at ${fmtPct(turnState.unemployment)} unemployment.`,
      ),
      makeLine("prosperity", prosText),
    ];
  }

  const gdpDelta = sq.gdpHat > 0 ? (turnState.gdpHat / sq.gdpHat) - 1 : 0;
  const isSqPath = !hasOverrides
    && Math.abs(gdpDelta) < 1e-6
    && Math.abs((turnState.inflationMkt ?? 0) - (sq.inflationMkt ?? 0)) < 1e-6
    && Math.abs((turnState.debtGdp ?? 0) - (sq.debtGdp ?? 0)) < 1e-6
    && Math.abs(turnState.shortage ?? 0) < 1e-6
    && !hasActiveHousing;

  // Pure Status Quo counterfactual path (with optional external shock)
  if (isSqPath) {
    const wfStep = turnState.waterfallStep || {};
    const stepSum = WATERFALL_KEYS.reduce((s, k) => s + (wfStep[k] || 0), 0);
    const stepGdpPct = Math.exp(stepSum) - 1;
    const { topIn, topOut } = findTopMigrationMovers(regional);
    const censusText = topIn && topOut && Math.abs(topIn.net_migration) >= 500
      ? `Unemployment is ${fmtPct(turnState.unemployment)}; top domestic migration flows: ${topIn.name} (${fmtSignedK(topIn.net_migration)}/yr) vs ${topOut.name} (${fmtSignedK(topOut.net_migration)}/yr).`
      : `Unemployment holds at ${fmtPct(turnState.unemployment)} with ${(turnState.population / 1e6).toFixed(1)}M total population.`;

    const lines = [];
    const used = new Set();
    const shockSuffix = shockActive ? ` under ${shockProfile.label}` : "";
    lines.push(makeLine(
      "economy",
      `Year ${turnState.year} Status Quo${shockSuffix} grew ${fmtSignedPct(stepGdpPct)} with Debt/GDP at ${fmtPct(turnState.debtGdp)} (${fmtPct(turnState.deficitGdp)} deficit).`,
    ));
    used.add("economy");

    if (shockActive) {
      const shockAdv = SHOCK_TO_ADVISOR[shockSpec.id] || "energy";
      if (!used.has(shockAdv)) {
        lines.push(describeShockLine(shockSpec, shockProfile, turnState, sq));
        used.add(shockAdv);
      }
    }

    if (lines.length < 3 && !used.has("prosperity")) {
      lines.push(makeLine(
        "prosperity",
        `Market inflation is ${fmtPct(turnState.inflationMkt)} with zero rationing shortages, setting the counterfactual benchmark.`,
      ));
      used.add("prosperity");
    }
    if (lines.length < 3 && !used.has("people")) {
      lines.push(makeLine("people", censusText));
      used.add("people");
    }
    return lines.slice(0, 3);
  }

  const lines = [];
  const used = new Set();
  const wf = turnState.waterfallVsSq || {};
  const rankedChannels = WATERFALL_KEYS
    .map((k) => ({ key: k, val: wf[k] || 0 }))
    .sort((a, b) => Math.abs(b.val) - Math.abs(a.val));

  // 1. Largest macro waterfall channel (>= 0.2 log pts, or >= 0.05 log pts when federalism shifts national totals)
  const topCh = rankedChannels[0];
  const minChannelThresh = hasOverrides ? 0.0005 : 0.002;
  if (topCh && Math.abs(topCh.val) >= minChannelThresh) {
    const l1 = describeChannelLine(topCh.key, topCh.val, turnState, sq, regional, sqRef, housingId, stateHousingDriven);
    lines.push(l1);
    used.add(l1.advisorId);
  } else if (hasOverrides && fedMovers.topGainer) {
    const l1 = describeFederalismLine(fedMovers, sqRef);
    lines.push(l1);
    used.add(l1.advisorId);
  } else {
    const l1 = makeLine(
      "economy",
      `Year ${turnState.year} GDP is ${fmtSignedPct(gdpDelta)} vs ${sqRef} with Debt/GDP at ${fmtPct(turnState.debtGdp)} (${fmtSignedPp(turnState.debtGdp - sq.debtGdp)} vs SQ).`,
    );
    lines.push(l1);
    used.add("economy");
  }

  // 2. Highest-salience v0.5 (federalism / shock / housing) or regional driver from a distinct advisor
  const hotShortage = findTopShortageMetro(regional);
  const { topIn, topOut } = findTopMigrationMovers(regional);
  const worstMetro = regional?.topLosers?.[0];
  const bestMetro = regional?.topWinners?.[0];
  const todayDelta = sq.todayMed > 0 ? (turnState.todayMed / sq.todayMed) - 1 : 0;
  const q1Delta = sq.todayQ1 > 0 ? (turnState.todayQ1 / sq.todayQ1) - 1 : 0;
  const tmrwDelta = sq.tomorrow > 0 ? (turnState.tomorrow / sq.tomorrow) - 1 : 0;
  const shockAdv = shockActive ? (SHOCK_TO_ADVISOR[shockSpec.id] || "economy") : null;

  if (hasOverrides && fedMovers.topGainer && !used.has("commerce")) {
    lines.push(describeFederalismLine(fedMovers, sqRef));
    used.add("commerce");
  } else if (shockActive && shockAdv && !used.has(shockAdv)) {
    lines.push(describeShockLine(shockSpec, shockProfile, turnState, sq));
    used.add(shockAdv);
  } else if (!used.has("prosperity") && (turnState.shortage ?? 0) >= 0.02) {
    const hotNote = hotShortage ? `; highest local shortage in ${hotShortage.name} (${fmtPct(hotShortage.shortage)})` : "";
    lines.push(makeLine(
      "prosperity",
      `Shortages reached ${fmtPct(turnState.shortage)} nationally${hotNote}; median Today is ${fmtSignedPct(todayDelta)} vs ${sqRef}.`,
      "shortage",
    ));
    used.add("prosperity");
  } else if (!used.has("prosperity") && hasActiveHousing) {
    lines.push(describeHousingLine(housingId, turnState, sq, regional, sqRef, stateHousingDriven));
    used.add("prosperity");
  } else if (!used.has("commerce") && worstMetro && worstMetro.gdpVsSq <= -0.015) {
    const spreadNote = bestMetro && bestMetro.id !== worstMetro.id
      ? ` while ${bestMetro.name} sits at ${fmtSignedPct(bestMetro.gdpVsSq)}`
      : "";
    lines.push(makeLine(
      "commerce",
      `Hardest-hit metro is ${worstMetro.name} (${fmtSignedPct(worstMetro.gdpVsSq)} GDP vs ${sqRef})${spreadNote}.`,
      "trade",
    ));
    used.add("commerce");
  } else if (!used.has("commerce") && bestMetro && bestMetro.gdpVsSq >= 0.015) {
    const spreadNote = worstMetro && worstMetro.id !== bestMetro.id
      ? `, vs ${worstMetro.name} (${fmtSignedPct(worstMetro.gdpVsSq)})`
      : "";
    lines.push(makeLine(
      "commerce",
      `Leading metro output gain is ${bestMetro.name} (${fmtSignedPct(bestMetro.gdpVsSq)} GDP vs ${sqRef})${spreadNote}.`,
      "trade",
    ));
    used.add("commerce");
  } else if (!used.has("people") && topIn && topOut && Math.max(Math.abs(topIn.net_migration_rate), Math.abs(topOut.net_migration_rate)) >= 0.002) {
    lines.push(makeLine(
      "people",
      `Domestic migration leads into ${topIn.name} (${fmtSignedK(topIn.net_migration)}/yr) and out of ${topOut.name} (${fmtSignedK(topOut.net_migration)}/yr); unemployment is ${fmtPct(turnState.unemployment)}.`,
      "migration",
    ));
    used.add("people");
  } else {
    // Next distinct-advisor waterfall channel >= 0.2 log pts
    for (let i = 1; i < rankedChannels.length; i++) {
      const ch = rankedChannels[i];
      if (Math.abs(ch.val) < 0.002) break;
      const advId = CHANNEL_TO_ADVISOR[ch.key];
      if (!used.has(advId)) {
        const l = describeChannelLine(ch.key, ch.val, turnState, sq, regional, sqRef, housingId, stateHousingDriven);
        lines.push(l);
        used.add(advId);
        break;
      }
    }
  }

  // 3. Remaining v0.5 salience (shock / housing) or household / sustainability / labor summary (up to 3 total)
  if (lines.length < 3 && shockActive && shockAdv && !used.has(shockAdv)) {
    lines.push(describeShockLine(shockSpec, shockProfile, turnState, sq));
    used.add(shockAdv);
  }
  if (lines.length < 3 && hasActiveHousing && !used.has("prosperity")) {
    lines.push(describeHousingLine(housingId, turnState, sq, regional, sqRef, stateHousingDriven));
    used.add("prosperity");
  }
  if (lines.length < 3 && !used.has("prosperity")) {
    lines.push(makeLine(
      "prosperity",
      `Median Today is ${fmtSignedPct(todayDelta)} vs ${sqRef} (Bottom 20%: ${fmtSignedPct(q1Delta)}), with ${fmtPct(turnState.inflationMkt)} market inflation.`,
      "today",
    ));
    used.add("prosperity");
  }
  if (lines.length < 3 && !used.has("economy")) {
    lines.push(makeLine(
      "economy",
      `Tomorrow sustainability is ${fmtSignedPct(tmrwDelta)} vs ${sqRef} with Debt/GDP at ${fmtPct(turnState.debtGdp)} (${fmtSignedPp(turnState.debtGdp - sq.debtGdp)} vs SQ).`,
      "debt",
    ));
    used.add("economy");
  }
  if (lines.length < 3 && !used.has("people")) {
    const unempPp = turnState.unemployment - sq.unemployment;
    const migSuffix = topIn && Math.abs(topIn.net_migration) >= 500
      ? `; top inflow ${topIn.name} (${fmtSignedK(topIn.net_migration)}/yr)`
      : "";
    lines.push(makeLine(
      "people",
      `Unemployment is ${fmtPct(turnState.unemployment)} (${fmtSignedPp(unempPp)} vs SQ)${migSuffix}.`,
      "labor",
    ));
    used.add("people");
  }

  return lines.slice(0, 3);
}

function extractEventCandidates(turnEvents, turn) {
  if (!turnEvents) return [];
  if (Array.isArray(turnEvents)) return turnEvents;
  if (typeof turnEvents === "object") {
    if (Array.isArray(turnEvents.byTurn) && Array.isArray(turnEvents.byTurn[turn])) {
      return turnEvents.byTurn[turn];
    }
    if (Array.isArray(turnEvents.all)) return turnEvents.all;
  }
  return [];
}

function eventSortRank(evt) {
  const idx = EVENT_PRIORITY.indexOf(evt?.id);
  const metaPri = EVENT_META[evt?.id]?.priority ?? 99;
  return {
    metaPri,
    orderIdx: idx >= 0 ? idx : EVENT_PRIORITY.length,
    mag: Math.abs(Number(evt?.metricValue) || 0),
    abbr: String(evt?.stateAbbr || ""),
  };
}

/**
 * Build the fixed-height headline report (strictly <= 3 lines, 1 line per advisor).
 * If one or more deterministic threshold events have their onset on `turnState.turn`,
 * places the highest-priority onset event cleanly in slot 1 (`isEvent: true, eventId`)
 * followed by up to 2 distinct-advisor Council lines so `#econsim-strip` height never jumps.
 *
 * @param {import("./types.js").NationalTurnState} turnState
 * @param {import("./types.js").NationalTurnState} sqTurnState
 * @param {ReturnType<typeof import("./regional.js").projectTurn>|null} [regional]
 * @param {import("./types.js").ThresholdEvent[]|{ all?: any[], byTurn?: any[] }} [turnEvents]
 * @param {{ shock?: any, stateOverrides?: Record<string, any>, policy?: any }} [opts]
 * @returns {import("./types.js").CouncilLine[]}
 */
export function buildHeadlineReport(turnState, sqTurnState, regional = null, turnEvents = [], opts = {}) {
  if (!turnState) return [];
  const councilLines = buildCouncilLines(turnState, sqTurnState, regional, opts);
  const candidates = extractEventCandidates(turnEvents, turnState.turn);
  const onsets = candidates.filter((evt) => evt && evt.onsetTurn === turnState.turn);

  if (onsets.length === 0) {
    return councilLines.slice(0, 3);
  }

  onsets.sort((a, b) => {
    const ra = eventSortRank(a);
    const rb = eventSortRank(b);
    if (ra.metaPri !== rb.metaPri) return ra.metaPri - rb.metaPri;
    if (ra.orderIdx !== rb.orderIdx) return ra.orderIdx - rb.orderIdx;
    if (rb.mag !== ra.mag) return rb.mag - ra.mag;
    return ra.abbr < rb.abbr ? -1 : ra.abbr > rb.abbr ? 1 : 0;
  });

  const topEvt = onsets[0];
  const adv = COUNCIL_ADVISORS[topEvt.advisorId] || COUNCIL_ADVISORS.economy;
  const eventLine = {
    advisorId: adv.id,
    role: adv.role,
    text: formatEventHeadline(topEvt),
    isEvent: true,
    eventId: topEvt.id,
    ...(topEvt.stateAbbr ? { stateAbbr: topEvt.stateAbbr } : {}),
  };

  const remaining = councilLines.filter((line) => line.advisorId !== eventLine.advisorId).slice(0, 2);
  return [eventLine, ...remaining];
}
