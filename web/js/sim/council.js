// Deterministic Advisor Council one-liner generator for the HUD turn report slot.
// Pure DOM-free ES module (imports strictly within web/js/sim/).
//
// Maps real USACiv advisor IDs from web/js/ext/advisors/index.js:
//   economy    -> Treasurer             (ownership, privateCap, demand)
//   commerce   -> Master of Trade       (trade, worst-hit/leading metro)
//   people     -> Keeper of the Census  (labor, unemployment, domestic migration)
//   prosperity -> Steward of the Hearth (prices, shortage, median Today, rent)
//   knowledge  -> Royal Scholar         (tech / frontier TFP)
//   energy     -> Minister of Power     (publicCap / infrastructure)

import { WATERFALL_KEYS } from "./types.js";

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

function describeChannelLine(key, logVal, turnState, sqTurnState, regional) {
  const advisorId = CHANNEL_TO_ADVISOR[key];
  const title = CHANNEL_TITLES[key] || key;
  const gdpDelta = sqTurnState.gdpHat > 0 ? (turnState.gdpHat / sqTurnState.gdpHat) - 1 : 0;

  if (key === "trade") {
    const worst = regional?.topLosers?.[0];
    const best = regional?.topWinners?.[0];
    if (logVal < 0 && worst && worst.gdpVsSq < -0.005) {
      return makeLine(
        advisorId,
        `${title} is ${fmtSignedLogPts(logVal)} vs Status Quo; largest metro impact in ${worst.name} (${fmtSignedPct(worst.gdpVsSq)}).`,
        key,
      );
    }
    if (logVal > 0 && best && best.gdpVsSq > 0.005) {
      return makeLine(
        advisorId,
        `${title} adds ${fmtSignedLogPts(logVal)} vs Status Quo; leading metro gain in ${best.name} (${fmtSignedPct(best.gdpVsSq)}).`,
        key,
      );
    }
    return makeLine(
      advisorId,
      `${title} contributes ${fmtSignedLogPts(logVal)} vs Status Quo (imports ${fmtSignedPct((turnState.importsHat ?? 1) - 1)}, exports ${fmtSignedPct((turnState.exportsHat ?? 1) - 1)}).`,
      key,
    );
  }

  if (key === "labor") {
    const hrsDelta = sqTurnState.totalHoursHat > 0 ? (turnState.totalHoursHat / sqTurnState.totalHoursHat) - 1 : 0;
    const prodDelta = sqTurnState.gdpPerHourHat > 0 ? (turnState.gdpPerHourHat / sqTurnState.gdpPerHourHat) - 1 : 0;
    return makeLine(
      advisorId,
      `${title} accounts for ${fmtSignedLogPts(logVal)} vs Status Quo (hours ${fmtSignedPct(hrsDelta)}, GDP/hr ${fmtSignedPct(prodDelta)}, unemployment ${fmtPct(turnState.unemployment)}).`,
      key,
    );
  }

  if (key === "prices") {
    if ((turnState.shortage ?? 0) >= 0.02) {
      const paperDelta = sqTurnState.paperMed > 0 ? (turnState.paperMed / sqTurnState.paperMed) - 1 : 0;
      const todayDelta = sqTurnState.todayMed > 0 ? (turnState.todayMed / sqTurnState.todayMed) - 1 : 0;
      return makeLine(
        advisorId,
        `${title} shifts output ${fmtSignedLogPts(logVal)} with ${fmtPct(turnState.shortage)} shortages; Today (${fmtSignedPct(todayDelta)}) trails paper income (${fmtSignedPct(paperDelta)}).`,
        key,
      );
    }
    return makeLine(
      advisorId,
      `${title} contributes ${fmtSignedLogPts(logVal)} vs Status Quo at ${fmtPct(turnState.inflationMkt)} market inflation.`,
      key,
    );
  }

  if (key === "publicCap") {
    const kgDelta = sqTurnState.kgHat > 0 ? (turnState.kgHat / sqTurnState.kgHat) - 1 : 0;
    return makeLine(
      advisorId,
      `${title} contributes ${fmtSignedLogPts(logVal)} vs Status Quo as public capital intensity sits ${fmtSignedPct(kgDelta)} vs SQ.`,
      key,
    );
  }

  if (key === "tech") {
    return makeLine(
      advisorId,
      `${title} shifts potential output ${fmtSignedLogPts(logVal)} vs Status Quo (overall GDP ${fmtSignedPct(gdpDelta)} vs SQ).`,
      key,
    );
  }

  // ownership, privateCap, demand -> Treasurer (economy)
  return makeLine(
    advisorId,
    `${title} moves GDP ${fmtSignedLogPts(logVal)} vs Status Quo (total GDP ${fmtSignedPct(gdpDelta)}, Debt/GDP ${fmtPct(turnState.debtGdp)}).`,
    key,
  );
}

/**
 * Build up to 3 concise, neutral Council advisor lines for the current turn.
 * Guarantees strictly one line per advisor and uses only real advisor IDs.
 *
 * @param {import("./types.js").NationalTurnState} turnState
 * @param {import("./types.js").NationalTurnState} sqTurnState
 * @param {ReturnType<typeof import("./regional.js").projectTurn>|null} [regional]
 * @returns {import("./types.js").CouncilLine[]}
 */
export function buildCouncilLines(turnState, sqTurnState, regional = null) {
  if (!turnState) return [];
  const sq = sqTurnState || turnState;

  // Turn 0 baseline briefing
  if (turnState.turn === 0) {
    return [
      makeLine(
        "economy",
        `2025 baseline: $${(turnState.gdp / 1e12).toFixed(2)}T GDP, ${fmtPct(turnState.debtGdp)} Debt/GDP, and ${fmtPct(turnState.deficitGdp)} annual deficit.`,
      ),
      makeLine(
        "people",
        `Workforce baseline: ${(turnState.population / 1e6).toFixed(1)}M U.S. residents at ${fmtPct(turnState.unemployment)} unemployment.`,
      ),
      makeLine(
        "prosperity",
        `Inflation starts at ${fmtPct(turnState.inflationMkt)} with zero shortages; advance turns to compare your regime against same-year Status Quo.`,
      ),
    ];
  }

  const gdpDelta = sq.gdpHat > 0 ? (turnState.gdpHat / sq.gdpHat) - 1 : 0;
  const isSqPath = Math.abs(gdpDelta) < 1e-6
    && Math.abs((turnState.inflationMkt ?? 0) - (sq.inflationMkt ?? 0)) < 1e-6
    && Math.abs((turnState.debtGdp ?? 0) - (sq.debtGdp ?? 0)) < 1e-6
    && Math.abs(turnState.shortage ?? 0) < 1e-6;

  // Pure Status Quo counterfactual path
  if (isSqPath) {
    const wfStep = turnState.waterfallStep || {};
    const stepSum = WATERFALL_KEYS.reduce((s, k) => s + (wfStep[k] || 0), 0);
    const stepGdpPct = Math.exp(stepSum) - 1;
    const { topIn, topOut } = findTopMigrationMovers(regional);
    const censusText = topIn && topOut && Math.abs(topIn.net_migration) >= 500
      ? `Unemployment is ${fmtPct(turnState.unemployment)}; top domestic migration flows: ${topIn.name} (${fmtSignedK(topIn.net_migration)}/yr) vs ${topOut.name} (${fmtSignedK(topOut.net_migration)}/yr).`
      : `Unemployment holds at ${fmtPct(turnState.unemployment)} with ${(turnState.population / 1e6).toFixed(1)}M total population.`;

    return [
      makeLine(
        "economy",
        `Year ${turnState.year} Status Quo grew ${fmtSignedPct(stepGdpPct)} with Debt/GDP at ${fmtPct(turnState.debtGdp)} (${fmtPct(turnState.deficitGdp)} deficit).`,
      ),
      makeLine(
        "prosperity",
        `Market inflation is ${fmtPct(turnState.inflationMkt)} with zero rationing shortages, setting the counterfactual benchmark.`,
      ),
      makeLine("people", censusText),
    ];
  }

  const lines = [];
  const used = new Set();
  const wf = turnState.waterfallVsSq || {};
  const rankedChannels = WATERFALL_KEYS
    .map((k) => ({ key: k, val: wf[k] || 0 }))
    .sort((a, b) => Math.abs(b.val) - Math.abs(a.val));

  // 1. Largest macro waterfall channel (>= 0.2% log)
  const topCh = rankedChannels[0];
  if (topCh && Math.abs(topCh.val) >= 0.002) {
    const l1 = describeChannelLine(topCh.key, topCh.val, turnState, sq, regional);
    lines.push(l1);
    used.add(l1.advisorId);
  } else {
    const l1 = makeLine(
      "economy",
      `Year ${turnState.year} GDP is ${fmtSignedPct(gdpDelta)} vs Status Quo with Debt/GDP at ${fmtPct(turnState.debtGdp)} (${fmtSignedPp(turnState.debtGdp - sq.debtGdp)} vs SQ).`,
    );
    lines.push(l1);
    used.add("economy");
  }

  // 2. Highest-salience micro / regional driver from a distinct advisor
  const hotShortage = findTopShortageMetro(regional);
  const { topIn, topOut } = findTopMigrationMovers(regional);
  const worstMetro = regional?.topLosers?.[0];
  const bestMetro = regional?.topWinners?.[0];
  const todayDelta = sq.todayMed > 0 ? (turnState.todayMed / sq.todayMed) - 1 : 0;
  const q1Delta = sq.todayQ1 > 0 ? (turnState.todayQ1 / sq.todayQ1) - 1 : 0;
  const tmrwDelta = sq.tomorrow > 0 ? (turnState.tomorrow / sq.tomorrow) - 1 : 0;

  if (!used.has("prosperity") && (turnState.shortage ?? 0) >= 0.02) {
    const hotNote = hotShortage ? `; highest local shortage in ${hotShortage.name} (${fmtPct(hotShortage.shortage)})` : "";
    lines.push(makeLine(
      "prosperity",
      `Shortages reached ${fmtPct(turnState.shortage)} nationally${hotNote}; median Today is ${fmtSignedPct(todayDelta)} vs SQ.`,
      "shortage",
    ));
    used.add("prosperity");
  } else if (!used.has("commerce") && worstMetro && worstMetro.gdpVsSq <= -0.015) {
    const spreadNote = bestMetro && bestMetro.id !== worstMetro.id
      ? ` while ${bestMetro.name} sits at ${fmtSignedPct(bestMetro.gdpVsSq)}`
      : "";
    lines.push(makeLine(
      "commerce",
      `Hardest-hit metro is ${worstMetro.name} (${fmtSignedPct(worstMetro.gdpVsSq)} GDP vs SQ)${spreadNote}.`,
      "trade",
    ));
    used.add("commerce");
  } else if (!used.has("commerce") && bestMetro && bestMetro.gdpVsSq >= 0.015) {
    const spreadNote = worstMetro && worstMetro.id !== bestMetro.id
      ? `, vs ${worstMetro.name} (${fmtSignedPct(worstMetro.gdpVsSq)})`
      : "";
    lines.push(makeLine(
      "commerce",
      `Leading metro output gain is ${bestMetro.name} (${fmtSignedPct(bestMetro.gdpVsSq)} GDP vs SQ)${spreadNote}.`,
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
    // Next distinct-advisor waterfall channel >= 0.2%
    for (let i = 1; i < rankedChannels.length; i++) {
      const ch = rankedChannels[i];
      if (Math.abs(ch.val) < 0.002) break;
      const advId = CHANNEL_TO_ADVISOR[ch.key];
      if (!used.has(advId)) {
        const l = describeChannelLine(ch.key, ch.val, turnState, sq, regional);
        lines.push(l);
        used.add(advId);
        break;
      }
    }
  }

  // 3. Household / sustainability / remaining distinct advisor summary (up to 3 total)
  if (lines.length < 3 && !used.has("prosperity")) {
    lines.push(makeLine(
      "prosperity",
      `Median Today is ${fmtSignedPct(todayDelta)} vs SQ (Bottom 20%: ${fmtSignedPct(q1Delta)}), with ${fmtPct(turnState.inflationMkt)} market inflation.`,
      "today",
    ));
    used.add("prosperity");
  }
  if (lines.length < 3 && !used.has("economy")) {
    lines.push(makeLine(
      "economy",
      `Tomorrow sustainability is ${fmtSignedPct(tmrwDelta)} vs SQ with Debt/GDP at ${fmtPct(turnState.debtGdp)} (${fmtSignedPp(turnState.debtGdp - sq.debtGdp)} vs SQ).`,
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
