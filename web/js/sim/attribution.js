// Exact per-turn log-additive growth accounting (WATERFALL_KEYS),
// 3-line human-readable Turn Report generator, and Policy Pipeline queue builder.
// Pure DOM-free ES module; imports strictly within web/js/sim/.

import { WATERFALL_KEYS, DT } from "./types.js";

const CHANNEL_LABELS = Object.freeze({
  tech: { name: "Frontier TFP & R&D", pos: "innovation and public R&D spillovers lifted productivity", neg: "weaker innovation and R&D slowed frontier TFP" },
  ownership: { name: "Ownership & Property Rights", pos: "private enterprise efficiency supported output", neg: "state-enterprise misallocation weighed on productivity" },
  prices: { name: "Price Signals & Inflation", pos: "clean price clearing supported allocation", neg: "price controls and inflation dispersion distorted supply" },
  trade: { name: "Trade & Tariffs", pos: "lower trade barriers reduced input costs and lifted exports", neg: "tariff input costs and foreign retaliation cut trade efficiency" },
  privateCap: { name: "Private Capital", pos: "stronger private investment deepened the capital stock", neg: "higher capital costs and risk eroded private investment" },
  publicCap: { name: "Public Infrastructure", pos: "higher public investment strengthened infrastructure capacity", neg: "underinvestment eroded public capital intensity" },
  labor: { name: "Labor Supply & Hours", pos: "higher after-tax work incentives expanded hours worked", neg: "higher labor/consumption tax wedges reduced hours worked" },
  demand: { name: "Short-Run Demand", pos: "fiscal/monetary stimulus pushed output above potential", neg: "demand restraint cooled cyclical output below potential" },
});

/** Compute the 8 exact log-factor contributions summing identically to ln(yHat). */
export function computeLogFactors(factors, p) {
  return {
    tech: Math.log(factors.aHat),
    ownership: Math.log(factors.omegaOwn),
    prices: Math.log(factors.omegaPrice),
    trade: Math.log(factors.omegaTrade),
    privateCap: p.alpha_k * Math.log(factors.kpHat),
    publicCap: p.pub_cap_elas * Math.log(factors.kgHat),
    labor: (1 - p.alpha_k) * Math.log(factors.hoursHat * factors.lPotHat),
    demand: factors.gap,
  };
}

/** Exact log-additive waterfall difference between active and reference log factors. */
export function computeWaterfall(activeLogs, refLogs) {
  const out = {};
  for (const k of WATERFALL_KEYS) {
    out[k] = activeLogs[k] - refLogs[k];
  }
  return out;
}

/** Zero-initialized WaterfallChannels object (Turn 0 or Status Quo vs itself). */
export function zeroWaterfall() {
  const out = {};
  for (const k of WATERFALL_KEYS) out[k] = 0;
  return out;
}

function fmtSignedPct(val) {
  const pct = val * 100;
  if (Math.abs(pct) < 0.05) return "0.0%";
  return `${pct > 0 ? "+" : "-"}${Math.abs(pct).toFixed(1)}%`;
}

function fmtPct(val) {
  return `${(val * 100).toFixed(1)}%`;
}

/**
 * Generate exactly 3 concise human-readable Turn Report lines driven by the largest
 * exact waterfall channel contributions and macro state.
 */
export function buildTurnReport(turnState, sqTurnState, waterfallVsSq, waterfallStep) {
  if (turnState.turn === 0) {
    return [
      `2025 real-data baseline: $${(turnState.gdp / 1e12).toFixed(2)}T GDP, ${fmtPct(turnState.unemployment)} unemployment, ${fmtPct(turnState.debtGdp)} Debt/GDP.`,
      "Select a preset or customize Civics & fiscal/trade sliders, then advance turns to compare against Status Quo.",
      "All metrics compare your active regime against the same-year Status Quo 2025 counterfactual.",
    ];
  }

  const gdpDelta = turnState.gdpHat / sqTurnState.gdpHat - 1;
  const isSqPath = Math.abs(gdpDelta) < 1e-6
    && Math.abs(turnState.inflationMkt - sqTurnState.inflationMkt) < 1e-6
    && Math.abs(turnState.debtGdp - sqTurnState.debtGdp) < 1e-6
    && Math.abs(turnState.shortage) < 1e-6;

  if (isSqPath) {
    const stepRanked = WATERFALL_KEYS
      .map((k) => ({ key: k, val: waterfallStep[k] }))
      .sort((a, b) => Math.abs(b.val) - Math.abs(a.val));
    const top1 = stepRanked[0];
    const top2 = stepRanked[1];
    const stepGdpPct = Math.exp(WATERFALL_KEYS.reduce((s, k) => s + waterfallStep[k], 0)) - 1;
    return [
      `Year ${turnState.year} Status Quo grew ${fmtSignedPct(stepGdpPct)}, led by ${CHANNEL_LABELS[top1.key].name} (${fmtSignedPct(top1.val)} log) and ${CHANNEL_LABELS[top2.key].name} (${fmtSignedPct(top2.val)} log).`,
      `Inflation held at ${fmtPct(turnState.inflationMkt)} with ${fmtPct(turnState.unemployment)} unemployment and zero rationing shortages.`,
      `Federal debt reached ${fmtPct(turnState.debtGdp)} of GDP on a ${fmtPct(turnState.deficitGdp)} annual deficit, setting the benchmark counterfactual.`,
    ];
  }

  const ranked = WATERFALL_KEYS
    .map((k) => ({ key: k, val: waterfallVsSq[k] }))
    .sort((a, b) => Math.abs(b.val) - Math.abs(a.val));

  const d1 = ranked[0];
  const d2 = ranked[1];
  const c1 = CHANNEL_LABELS[d1.key];
  const c2 = CHANNEL_LABELS[d2.key];

  const line1 = `Real GDP is ${fmtSignedPct(gdpDelta)} vs Status Quo (${fmtSignedPct(turnState.gdpPerHourHat / sqTurnState.gdpPerHourHat - 1)} GDP/hr, ${fmtSignedPct(turnState.totalHoursHat / sqTurnState.totalHoursHat - 1)} hours): ${d1.val >= 0 ? c1.pos : c1.neg} (${fmtSignedPct(d1.val)} log).`;

  let line2;
  if (Math.abs(d2.val) >= 0.002) {
    line2 = `Second largest driver: ${c2.name} (${fmtSignedPct(d2.val)} log) — ${d2.val >= 0 ? c2.pos : c2.neg}.`;
  } else {
    line2 = `Other channels stayed close to Status Quo while Debt/GDP reached ${fmtPct(turnState.debtGdp)} (${fmtSignedPct(turnState.debtGdp - sqTurnState.debtGdp)} pp vs SQ).`;
  }

  const todayDelta = turnState.todayMed / sqTurnState.todayMed - 1;
  const q1Delta = turnState.todayQ1 / sqTurnState.todayQ1 - 1;
  const tmrwDelta = turnState.tomorrow / sqTurnState.tomorrow - 1;

  let line3;
  if (turnState.shortage > 0.01) {
    const paperDelta = turnState.paperMed / sqTurnState.paperMed - 1;
    line3 = `Shortages reached ${fmtPct(turnState.shortage)}, cutting realized Today (${fmtSignedPct(todayDelta)}) below paper income (${fmtSignedPct(paperDelta)}); market inflation is ${fmtPct(turnState.inflationMkt)}.`;
  } else if (turnState.inflationMkt > 0.05) {
    line3 = `Market inflation climbed to ${fmtPct(turnState.inflationMkt)}, eroding Today (${fmtSignedPct(todayDelta)}) and Tomorrow (${fmtSignedPct(tmrwDelta)}) vs Status Quo.`;
  } else if (q1Delta > 0.03 && todayDelta < 0) {
    line3 = `Transfers lifted Bottom 20% purchasing power ${fmtSignedPct(q1Delta)} vs Status Quo while median Today is ${fmtSignedPct(todayDelta)} and Tomorrow is ${fmtSignedPct(tmrwDelta)}.`;
  } else {
    line3 = `Median Today is ${fmtSignedPct(todayDelta)} (Bottom 20%: ${fmtSignedPct(q1Delta)}), Tomorrow is ${fmtSignedPct(tmrwDelta)}, and Debt/GDP is ${fmtPct(turnState.debtGdp)}.`;
  }

  return [line1, line2, line3];
}

/**
 * Build Policy Pipeline queue items showing delayed economic effects still in transit.
 * Returns at most 4 prioritized PipelineItems: { id, label, turnsLeft, tone }.
 */
export function buildPipelineItems(internal, policy, civics, baseRates, p) {
  const items = [];

  // 1. Domestic onshoring time-to-build
  const lnPm = Math.log(Math.pow((1 + policy.tariff_rate) / (1 + baseRates.tariff_rate), p.tariff_passthrough));
  const onshoreGap = Math.max(0, lnPm) - internal.onshoreLnPm;
  if (onshoreGap > 0.015) {
    const fracLeft = Math.min(1, onshoreGap / Math.max(1e-6, Math.max(0, lnPm)));
    const turnsLeft = Math.max(1, Math.ceil(fracLeft * p.onshoring_quarters * DT));
    items.push({
      id: "onshoring",
      label: `Domestic onshoring: ${turnsLeft} ${turnsLeft === 1 ? "turn" : "turns"}`,
      turnsLeft,
      tone: "positive",
    });
  }

  // 2. SOE ownership transition
  const soeGap = Math.abs(civics.thetaStar - internal.thetaSoe);
  if (soeGap > 0.015) {
    const turnsLeft = Math.max(1, Math.ceil(p.soe_halflife_yr * Math.log2(soeGap / 0.015)));
    items.push({
      id: "soe_transition",
      label: `Ownership transition: ${Math.min(turnsLeft, 5)} ${Math.min(turnsLeft, 5) === 1 ? "turn" : "turns"}`,
      turnsLeft: Math.min(turnsLeft, 5),
      tone: civics.thetaStar > internal.thetaSoe ? "negative" : "positive",
    });
  }

  // 3. Price control repressed inflation buildup or market clearing
  if (civics.chiPc > 0 && internal.repressedGap < p.pc_gap_max * 0.92) {
    items.push({
      id: "price_repression",
      label: "Repressed price shortages building",
      turnsLeft: Math.max(1, Math.round(1 / p.pc_decay_active)),
      tone: "negative",
    });
  } else if (civics.chiPc === 0 && internal.repressedGap > 0.01) {
    items.push({
      id: "price_clearing",
      label: "Price controls unwinding",
      turnsLeft: Math.max(1, Math.ceil(1 / p.pc_decay_market)),
      tone: "positive",
    });
  }

  // 4. Deficit monetization inflation overhang
  if (internal.mOverhang > 0.004 || internal.lastMMon > 0.005) {
    items.push({
      id: "mon_overhang",
      label: "Monetization inflation building",
      turnsLeft: Math.max(1, Math.round(1 / p.mon_ema_rate)),
      tone: "negative",
    });
  }

  // 5. Trade supply-chain elasticity ramp
  if (Math.abs(policy.tariff_rate - baseRates.tariff_rate) > 0.005 && internal.tradeRampQ < p.trade_ramp_quarters) {
    const qLeft = p.trade_ramp_quarters - internal.tradeRampQ;
    const turnsLeft = Math.max(1, Math.ceil(qLeft * DT));
    items.push({
      id: "trade_ramp",
      label: `Supply-chain repricing: ${turnsLeft} ${turnsLeft === 1 ? "turn" : "turns"}`,
      turnsLeft,
      tone: policy.tariff_rate > baseRates.tariff_rate ? "negative" : "positive",
    });
  }

  // 6. Tariff inflation pass-through
  const tariffPassGap = Math.abs(lnPm - internal.lnPmSmooth);
  if (tariffPassGap > 0.02) {
    items.push({
      id: "tariff_cpi",
      label: lnPm > internal.lnPmSmooth ? "Tariff inflation pass-through" : "Tariff-cut disinflation pass-through",
      turnsLeft: 1,
      tone: lnPm > internal.lnPmSmooth ? "negative" : "positive",
    });
  }

  // 7. Public capital stock adjusting
  const pubTarget = Math.pow(policy.public_invest / baseRates.public_invest, p.pub_cap_concavity);
  if (Math.abs(pubTarget - internal.kgHat) > 0.03) {
    items.push({
      id: "public_cap",
      label: pubTarget > internal.kgHat ? "Public infrastructure building" : "Public infrastructure eroding",
      turnsLeft: Math.max(1, Math.min(8, Math.round(1 / (p.depr_kg * 2)))),
      tone: pubTarget > internal.kgHat ? "positive" : "negative",
    });
  }

  // 8. Private capital stock adjusting
  if (Math.abs(internal.lastIpRatio - 1) > 0.05) {
    items.push({
      id: "private_cap",
      label: internal.lastIpRatio > 1 ? "Private capital deepening" : "Private capital stock shrinking",
      turnsLeft: Math.max(1, Math.min(6, Math.round(1 / (p.depr_k * 2)))),
      tone: internal.lastIpRatio > 1 ? "positive" : "negative",
    });
  }

  return items.slice(0, 4);
}
