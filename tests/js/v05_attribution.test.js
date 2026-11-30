import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import {
  PARAMS_V3,
  CIVICS,
  PRESETS,
  FEDERALISM_SCENARIOS,
  SHOCK_PROFILES,
  withOverrides,
} from "../../web/js/sim/params.js";
import {
  SHAPLEY_PILLARS,
  EVENT_IDS,
  SHOCK_IDS,
} from "../../web/js/sim/types.js";
import { buildBaseline } from "../../web/js/sim/baseline.js";
import { run } from "../../web/js/sim/engine.js";
import { projectTurn } from "../../web/js/sim/regional.js";
import { computeShockEnvelope } from "../../web/js/sim/shocks.js";
import { getPresetPolicy, makeSchedule } from "../../web/js/sim/presets.js";
import { aggregateStateOverrides } from "../../web/js/sim/federalism.js";
import { formatEventHeadline } from "../../web/js/sim/events.js";
import {
  computeShapleyAttribution,
  PILLAR_CONTROLS,
  SHAPLEY_METRICS,
} from "../../web/js/sim/shapley.js";
import {
  buildCouncilLines,
  buildHeadlineReport,
  COUNCIL_ADVISORS,
  EVENT_PRIORITY,
} from "../../web/js/sim/council.js";
import {
  buildModelBook,
  buildShockProfiles,
  buildEventRules,
  summarizeProvenance,
  MODEL_DISCLOSURES,
} from "../../web/js/sim/book.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const RAW_DATA = {
  nation: readJson("web/data/nation.json"),
  states: readJson("web/data/states.json"),
  cities: readJson("web/data/cities.json"),
  trade: readJson("web/data/trade.json"),
  world: readJson("web/data/world.json"),
  districts: readJson("web/data/districts.json"),
  macro: readJson("web/data/macro_baseline.json"),
};

const BASELINE = buildBaseline(RAW_DATA);

const BANNED_COPY = [
  /sugar high/i,
  /\bbinges?\b/i,
  /\bhangover\b/i,
  /money printing/i,
  /\bautarkic\b/i,
  /breeds shortages/i,
  /Zwick & Mahon/i,
  /Hayekian/i,
];

function assertNoBannedCopy(text, contextLabel) {
  for (const re of BANNED_COPY) {
    assert.ok(!re.test(text), `${contextLabel} contains banned phrase ${re}: ${text}`);
  }
}

function assertShapleyMatchesTrajectory(shap, traj, label, turnsToCheck = [1, 5, 10]) {
  assert.ok(shap.maxResidual < 1e-12, `${label}: maxResidual=${shap.maxResidual}`);
  for (const turn of turnsToCheck) {
    const entry = shap.atTurn(turn);
    const st = traj.turns[turn];
    const sq = traj.sqTurns[turn];
    const expected = {
      gdpVsSq: st.gdpHat / sq.gdpHat - 1,
      todayMedVsSq: st.todayMed / sq.todayMed - 1,
      todayQ1VsSq: st.todayQ1 / sq.todayQ1 - 1,
      tomorrowVsSq: st.tomorrow / sq.tomorrow - 1,
    };
    for (const m of SHAPLEY_METRICS) {
      assert.ok(
        Math.abs(entry.totals[m] - expected[m]) < 1e-12,
        `${label} T${turn}.${m}: total=${entry.totals[m]} expected=${expected[m]}`,
      );
      const sumPhi = SHAPLEY_PILLARS.reduce((s, p) => s + entry.pillars[p][m], 0);
      assert.ok(
        Math.abs(sumPhi - entry.totals[m]) < 1e-12,
        `${label} T${turn}.${m}: telescoping residual=${Math.abs(sumPhi - entry.totals[m])}`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 1. shapley.js: Housing civic pillar + < 1e-12 telescoping
// ---------------------------------------------------------------------------
test("shapley.js includes housing in PILLAR_CONTROLS.civics and telescopes to < 1e-12 under Housing civics", () => {
  assert.deepEqual(
    [...PILLAR_CONTROLS.civics],
    ["ownership", "prices", "money", "labour", "housing"],
  );

  const sqPol = getPresetPolicy("status_quo");

  for (const housingId of ["by_right_abundance", "exclusionary_zoning", "rent_freeze_alloc"]) {
    const pol = { ...sqPol, housing: housingId };
    const traj = run(BASELINE, pol, { horizon: 10 });
    const shap = computeShapleyAttribution(BASELINE, pol, { horizon: 10, trajectory: traj });

    assert.equal(shap.isStatusQuo, false, `${housingId} must not short-circuit as SQ`);
    assertShapleyMatchesTrajectory(shap, traj, `housing:${housingId}`);

    const t10 = shap.atTurn(10);
    // Isolated housing change attributes 100% to civics pillar and 0 to taxes/spending/trade.
    for (const m of SHAPLEY_METRICS) {
      assert.equal(t10.pillars.taxes[m], 0, `${housingId} taxes.${m}`);
      assert.equal(t10.pillars.spending[m], 0, `${housingId} spending.${m}`);
      assert.equal(t10.pillars.trade[m], 0, `${housingId} trade.${m}`);
      assert.ok(Math.abs(t10.pillars.civics[m] - t10.totals[m]) < 1e-12, `${housingId} civics.${m}`);
    }
    if (housingId === "by_right_abundance") {
      assert.ok(t10.pillars.civics.gdpVsSq > 0.005, `by_right_abundance civics GDP=${t10.pillars.civics.gdpVsSq}`);
      assert.ok(t10.pillars.civics.todayMedVsSq > 0.005, `by_right_abundance civics Today=${t10.pillars.civics.todayMedVsSq}`);
    } else if (housingId === "rent_freeze_alloc") {
      assert.ok(t10.pillars.civics.gdpVsSq < -0.005, `rent_freeze_alloc civics GDP=${t10.pillars.civics.gdpVsSq}`);
      assert.ok(t10.pillars.civics.todayMedVsSq < -0.005, `rent_freeze_alloc civics Today=${t10.pillars.civics.todayMedVsSq}`);
    }
  }
});

// ---------------------------------------------------------------------------
// 2. shapley.js: External Macro Shocks (shared counterfactual world)
// ---------------------------------------------------------------------------
test("shapley.js applies opts.shock identically to all 16 coalitions & SQ with < 1e-12 telescoping", () => {
  const shocks = [
    { id: "energy_shock", onset: 2 },
    { id: "ai_boom", onset: 2 },
    { id: "credit_crunch", onset: 2 },
    { id: "supply_chain", onset: 2 },
  ];

  // Pure Status Quo under an external shock vs same-shock Status Quo short-circuits cleanly to 0.
  const sqEnergy = computeShapleyAttribution(BASELINE, "status_quo", {
    horizon: 10,
    shock: { id: "energy_shock", onset: 2 },
  });
  assert.equal(sqEnergy.isStatusQuo, true);
  assert.equal(sqEnergy.shock.id, "energy_shock");
  assert.equal(sqEnergy.maxResidual, 0);

  for (const shock of shocks) {
    for (const presetId of ["free_market", "nordic_model", "state_socialism", "command_economy"]) {
      const traj = run(BASELINE, presetId, { horizon: 10, shock });
      const shap = computeShapleyAttribution(BASELINE, presetId, {
        horizon: 10,
        shock,
        trajectory: traj,
      });
      assert.equal(shap.isStatusQuo, false);
      assert.equal(shap.shock.id, shock.id);
      assert.equal(shap.shock.onset, shock.onset);
      assertShapleyMatchesTrajectory(shap, traj, `${presetId}+${shock.id}`);
    }
  }

  // Verify energy_shock + command_economy actually differs from no-shock Shapley (shock flowed into coalitions).
  const cmNoShock = computeShapleyAttribution(BASELINE, "command_economy", { horizon: 10 });
  const cmEnergy = computeShapleyAttribution(BASELINE, "command_economy", {
    horizon: 10,
    shock: { id: "energy_shock", onset: 2 },
  });
  assert.ok(
    Math.abs(cmEnergy.atTurn(3).totals.gdpVsSq - cmNoShock.atTurn(3).totals.gdpVsSq) > 1e-5,
    "energy_shock must affect coalition evaluations relative to no-shock",
  );
});

// ---------------------------------------------------------------------------
// 3. shapley.js: State-by-State Federalism (critical pure-Federalism trap fix!)
// ---------------------------------------------------------------------------
test("shapley.js attributes pure Federalism (national SQ + ca_tx_fl) without short-circuiting and telescopes < 1e-12", () => {
  const caTxFl = FEDERALISM_SCENARIOS.ca_tx_fl.overrides;
  const traj = run(BASELINE, "status_quo", {
    horizon: 10,
    stateAgg: (pol) => aggregateStateOverrides(BASELINE, caTxFl, pol, PARAMS_V3),
  });

  const t0 = performance.now();
  const shap = computeShapleyAttribution(BASELINE, "status_quo", {
    horizon: 10,
    stateOverrides: caTxFl,
  });
  const elapsedMs = performance.now() - t0;

  // Critical Fable trap: MUST NOT short-circuit to Status Quo!
  assert.equal(shap.isStatusQuo, false, "pure Federalism on national SQ must NOT short-circuit to isStatusQuo");
  assert.equal(shap.hasStateOverrides, true);
  assert.ok(elapsedMs < 30, `Federalism Shapley took ${elapsedMs.toFixed(2)} ms`);
  assertShapleyMatchesTrajectory(shap, traj, "pure_fed:ca_tx_fl");

  const y10 = shap.atTurn(10);
  // State tax overrides fold into taxes; state housing/labour fold into civics; spending & trade stay 0.
  assert.ok(Math.abs(y10.pillars.taxes.gdpVsSq) > 1e-5, `expected non-zero state taxes pillar: ${y10.pillars.taxes.gdpVsSq}`);
  assert.ok(Math.abs(y10.pillars.civics.gdpVsSq) > 1e-5, `expected non-zero state civics pillar: ${y10.pillars.civics.gdpVsSq}`);
  assert.equal(y10.pillars.spending.gdpVsSq, 0);
  assert.equal(y10.pillars.trade.gdpVsSq, 0);

  // Tax-only single-state override attributes 100% to taxes pillar.
  const taxOnly = { CA: { taxDelta: 0.04, housing: null, labour: null } };
  const taxOnlyTraj = run(BASELINE, "status_quo", {
    horizon: 10,
    stateAgg: (pol) => aggregateStateOverrides(BASELINE, taxOnly, pol, PARAMS_V3),
  });
  const taxOnlyShap = computeShapleyAttribution(BASELINE, "status_quo", {
    horizon: 10,
    stateOverrides: taxOnly,
  });
  assert.equal(taxOnlyShap.isStatusQuo, false);
  assertShapleyMatchesTrajectory(taxOnlyShap, taxOnlyTraj, "fed:tax_only");
  assert.ok(taxOnlyShap.atTurn(10).pillars.taxes.gdpVsSq < -1e-4);
  assert.equal(taxOnlyShap.atTurn(10).pillars.civics.gdpVsSq, 0);
  assert.equal(taxOnlyShap.atTurn(10).pillars.spending.gdpVsSq, 0);
  assert.equal(taxOnlyShap.atTurn(10).pillars.trade.gdpVsSq, 0);

  // Civic-only single-state override attributes 100% to civics pillar.
  const civicOnly = { TX: { taxDelta: 0, housing: "by_right_abundance", labour: null } };
  const civicOnlyTraj = run(BASELINE, "status_quo", {
    horizon: 10,
    stateAgg: (pol) => aggregateStateOverrides(BASELINE, civicOnly, pol, PARAMS_V3),
  });
  const civicOnlyShap = computeShapleyAttribution(BASELINE, "status_quo", {
    horizon: 10,
    stateOverrides: civicOnly,
  });
  assert.equal(civicOnlyShap.isStatusQuo, false);
  assertShapleyMatchesTrajectory(civicOnlyShap, civicOnlyTraj, "fed:civic_only");
  assert.ok(civicOnlyShap.atTurn(10).pillars.civics.gdpVsSq > 1e-4);
  assert.equal(civicOnlyShap.atTurn(10).pillars.taxes.gdpVsSq, 0);

  // Neutral-only & rejected off-map AK/HI overrides still short-circuit cleanly.
  const neutralOnly = computeShapleyAttribution(BASELINE, "status_quo", {
    horizon: 10,
    stateOverrides: {
      CA: { taxDelta: 0, housing: null, labour: null },
      AK: { taxDelta: 0.04, housing: "rent_freeze_alloc", labour: null },
    },
  });
  assert.equal(neutralOnly.isStatusQuo, true);
  assert.equal(neutralOnly.hasStateOverrides, false);

  // Combined: Nordic national + divergent_regions Federalism + ai_boom shock + custom rules dials.
  const divOverrides = FEDERALISM_SCENARIOS.divergent_regions.overrides;
  const customP = withOverrides({ housing_omega_byright: 1.036, fed_cap_tax_elas: 2.20 });
  const comboShock = { id: "ai_boom", onset: 2 };
  const comboTraj = run(BASELINE, "nordic_model", {
    horizon: 10,
    params: customP,
    shock: comboShock,
    stateOverrides: divOverrides,
  });
  const comboShap = computeShapleyAttribution(BASELINE, "nordic_model", {
    horizon: 10,
    params: customP,
    shock: comboShock,
    stateOverrides: divOverrides,
    trajectory: comboTraj,
  });
  assert.equal(comboShap.isStatusQuo, false);
  assertShapleyMatchesTrajectory(comboShap, comboTraj, "combo:nordic+divergent+ai_boom+custom");

  // Mid-run reform + ca_tx_fl Federalism + energy_shock: exact < 1e-12 telescoping before & after Turn 5 reform.
  const midSched = makeSchedule("status_quo", [{ turn: 5, policy: "nordic_model" }]);
  const midShock = { id: "energy_shock", onset: 2 };
  const midTraj = run(BASELINE, midSched, {
    horizon: 10,
    shock: midShock,
    stateOverrides: caTxFl,
  });
  const midShap = computeShapleyAttribution(BASELINE, midSched, {
    horizon: 10,
    shock: midShock,
    stateOverrides: caTxFl,
    trajectory: midTraj,
  });
  assert.equal(midShap.isStatusQuo, false);
  assertShapleyMatchesTrajectory(midShap, midTraj, "midrun+ca_tx_fl+energy", [1, 3, 5, 8, 10]);
});

// ---------------------------------------------------------------------------
// 4. council.js: buildHeadlineReport <= 3 lines, event slot 1, housing/fed/shock, neutral copy
// ---------------------------------------------------------------------------
test("council.js buildHeadlineReport caps strictly at 3 lines with onset event in slot 1, neutral copy, and log pts", () => {
  const validIds = new Set(Object.keys(COUNCIL_ADVISORS));

  // Real Command Economy trajectory triggers deterministic threshold events.
  const cmTraj = run(BASELINE, "command_economy", { horizon: 10 });
  assert.ok(cmTraj.events.all.length > 0, "Command Economy should fire threshold events");

  let sawOnsetInSlot1 = false;
  let sawLogPts = false;
  for (let t = 0; t <= 10; t++) {
    const lines = buildHeadlineReport(cmTraj.turns[t], cmTraj.sqTurns[t], null, cmTraj.events);
    assert.ok(lines.length >= 1 && lines.length <= 3, `CM T${t} headline length=${lines.length} must be 1..3`);

    const seenAdv = new Set();
    for (const line of lines) {
      assert.ok(validIds.has(line.advisorId), `invalid advisorId "${line.advisorId}"`);
      assert.ok(!seenAdv.has(line.advisorId), `duplicate advisorId "${line.advisorId}" on CM T${t}`);
      seenAdv.add(line.advisorId);
      assert.ok(typeof line.role === "string" && line.role.length > 0);
      assert.ok(typeof line.text === "string" && line.text.length > 10);
      assert.equal(line.text.includes("% log"), false, `disallowed % log unit: ${line.text}`);
      if (line.text.includes("log pts")) sawLogPts = true;
      assertNoBannedCopy(line.text, `CM T${t}`);
    }

    const turnOnsets = cmTraj.events.byTurn[t] || [];
    if (turnOnsets.length > 0) {
      sawOnsetInSlot1 = true;
      assert.equal(lines[0].isEvent, true, `CM T${t} must place onset event in slot 1`);
      assert.ok(EVENT_IDS.includes(lines[0].eventId));
      // No duplicate event lines beyond slot 1.
      for (let i = 1; i < lines.length; i++) {
        assert.notEqual(lines[i].isEvent, true, `only slot 1 may carry isEvent on CM T${t}`);
      }
    } else {
      assert.notEqual(lines[0].isEvent, true, `CM T${t} has no onset so slot 1 must not be isEvent`);
    }
  }
  assert.ok(sawOnsetInSlot1, "expected at least one Command Economy turn with an onset event in slot 1");
  assert.ok(sawLogPts, "expected log pts unit in council report lines");

  // Simultaneous multi-event onset test: highest priority wins slot 1, total strictly === 3.
  const synthEvents = [
    {
      id: "state_fiscal_squeeze",
      label: "State Fiscal Squeeze",
      advisorId: "commerce",
      status: "active",
      onsetTurn: 5,
      onsetYear: 2030,
      resolvedTurn: null,
      stateAbbr: "CA",
      summary: "State output -7.2% vs baseline with net outflow",
      metricLabel: "State GDP vs Baseline",
      metricValue: -0.072,
    },
    {
      id: "acute_rationing",
      label: "Acute Rationing",
      advisorId: "prosperity",
      status: "active",
      onsetTurn: 5,
      onsetYear: 2030,
      resolvedTurn: null,
      stateAbbr: null,
      summary: "Shortage Index reached 24%",
      metricLabel: "Shortage Index",
      metricValue: 0.24,
    },
    {
      id: "bond_stress",
      label: "Sovereign Bond Stress",
      advisorId: "economy",
      status: "active",
      onsetTurn: 5,
      onsetYear: 2030,
      resolvedTurn: null,
      stateAbbr: null,
      summary: "Debt/GDP crossed 145%",
      metricLabel: "Debt/GDP",
      metricValue: 1.48,
    },
    // Earlier-turn event must NOT trigger slot 1 on turn 5.
    {
      id: "housing_crunch",
      label: "Housing Affordability Squeeze",
      advisorId: "prosperity",
      status: "active",
      onsetTurn: 3,
      onsetYear: 2028,
      resolvedTurn: null,
      stateAbbr: null,
      summary: "Housing waitlist shortage reached 8.0%",
      metricLabel: "Housing Shortage",
      metricValue: 0.08,
    },
  ];
  assert.equal(EVENT_PRIORITY[0], "bond_stress");
  const multi = buildHeadlineReport(cmTraj.turns[5], cmTraj.sqTurns[5], null, synthEvents);
  assert.equal(multi.length, 3, "multi-event onset must stay strictly 3 lines");
  assert.equal(multi[0].isEvent, true);
  assert.equal(multi[0].eventId, "bond_stress");
  assert.equal(multi[0].advisorId, "economy");
  assert.equal(multi[0].role, COUNCIL_ADVISORS.economy.role);
  assert.equal(multi[0].text, formatEventHeadline(synthEvents[2]));
  assert.equal(new Set(multi.map((l) => l.advisorId)).size, multi.length, "1 advisor per line");

  // Housing, Federalism, and External Shock awareness in buildCouncilLines.
  const sqPol = getPresetPolicy("status_quo");
  for (const [housingId, expectedLabel] of [
    ["by_right_abundance", "By-Right Permitting"],
    ["exclusionary_zoning", "Restrictive Zoning"],
    ["rent_freeze_alloc", "Rent Freeze & Allocation"],
  ]) {
    const hTraj = run(BASELINE, { ...sqPol, housing: housingId }, { horizon: 10 });
    const hLines = buildCouncilLines(hTraj.turns[5], hTraj.sqTurns[5], null);
    assert.ok(hLines.length >= 1 && hLines.length <= 3);
    assert.ok(
      hLines.some((l) => l.text.includes(expectedLabel)),
      `expected "${expectedLabel}" in council lines: ${hLines.map((l) => l.text).join(" | ")}`,
    );
    assert.equal(new Set(hLines.map((l) => l.advisorId)).size, hLines.length);
    for (const l of hLines) assertNoBannedCopy(l.text, `housing:${housingId}`);
  }

  // Carbon B1 / Fable B2 regression: real projectTurn() snapshot on uniform Status Quo MUST report 0 overrides
  // (never misread statePolicySummary wrapper keys overriddenCount/overriddenAbbrs/overrides/byAbbr as 4 states!).
  const sqTraj = run(BASELINE, "status_quo", { horizon: 10 });
  const sqReg0 = projectTurn(BASELINE, sqTraj, 0);
  const sqReg10 = projectTurn(BASELINE, sqTraj, 10);
  assert.equal(sqReg0.statePolicySummary.overriddenCount, 0);
  assert.deepEqual(sqReg0.statePolicySummary.overriddenAbbrs, []);

  const sqLines0 = buildCouncilLines(sqTraj.turns[0], sqTraj.sqTurns[0], sqReg0);
  assert.equal(sqLines0.length, 3);
  for (const l of sqLines0) {
    assert.ok(!/overrid/i.test(l.text), `uniform SQ T0 must not claim phantom state overrides: ${l.text}`);
  }
  assert.ok(
    sqLines0.some((l) => l.text.includes("zero shortages")),
    `uniform SQ T0 must keep neutral zero-shortage briefing: ${sqLines0.map((l) => l.text).join(" | ")}`,
  );

  const sqLines10 = buildCouncilLines(sqTraj.turns[10], sqTraj.sqTurns[10], sqReg10);
  assert.equal(sqLines10.length, 3);
  assert.ok(
    sqLines10.some((l) => l.text.includes("Year 2035 Status Quo")),
    `uniform SQ T10 must emit real Status Quo briefing (isSqPath === true): ${sqLines10.map((l) => l.text).join(" | ")}`,
  );
  assert.ok(
    sqLines10.some((l) => l.text.includes("counterfactual benchmark")),
    `uniform SQ T10 must emit counterfactual benchmark line: ${sqLines10.map((l) => l.text).join(" | ")}`,
  );

  const caTxFl = FEDERALISM_SCENARIOS.ca_tx_fl.overrides;
  const fedTraj = run(BASELINE, "status_quo", {
    horizon: 10,
    stateOverrides: caTxFl,
  });
  const fedReg0 = projectTurn(BASELINE, fedTraj, 0, { stateOverrides: caTxFl });
  const fedLines0 = buildCouncilLines(fedTraj.turns[0], fedTraj.sqTurns[0], fedReg0, {
    stateOverrides: caTxFl,
  });
  assert.ok(
    fedLines0.some((l) => l.text.includes("3 state policy overrides")),
    `ca_tx_fl T0 with real projectTurn() must report exact 3 overrides (not 7): ${fedLines0.map((l) => l.text).join(" | ")}`,
  );

  // Fable S4 regression: state rent-freeze override under national Status Quo Zoning must NEVER blame "Status Quo Zoning".
  const stateFreezeOv = { CA: { taxDelta: 0, housing: "rent_freeze_alloc", labour: null } };
  const stFreezeTraj = run(BASELINE, "status_quo", { horizon: 10, stateOverrides: stateFreezeOv });
  const stFreezeReg = projectTurn(BASELINE, stFreezeTraj, 5, { stateOverrides: stateFreezeOv });
  assert.ok(stFreezeTraj.turns[5].housingShortage > 0, "CA rent freeze must generate national housing waitlist shortage");
  const stFreezeLines = buildCouncilLines(stFreezeTraj.turns[5], stFreezeTraj.sqTurns[5], stFreezeReg, {
    stateOverrides: stateFreezeOv,
  });
  assert.ok(stFreezeLines.length >= 1 && stFreezeLines.length <= 3);
  for (const l of stFreezeLines) {
    assert.ok(
      !l.text.includes("Status Quo Zoning"),
      `state-driven housing pressure must not blame Status Quo Zoning: ${l.text}`,
    );
    assertNoBannedCopy(l.text, "state_rent_freeze");
  }
  assert.ok(
    stFreezeLines.some((l) => /State housing overrides/i.test(l.text)),
    `expected State housing overrides attribution: ${stFreezeLines.map((l) => l.text).join(" | ")}`,
  );

  // Also test with real state rent-freeze shortage >= 0.005 (multi-state freeze under national Status Quo Zoning).
  const multiFreezeOv = {
    CA: { taxDelta: 0, housing: "rent_freeze_alloc", labour: null },
    TX: { taxDelta: 0, housing: "rent_freeze_alloc", labour: null },
    NY: { taxDelta: 0, housing: "rent_freeze_alloc", labour: null },
  };
  const mfTraj = run(BASELINE, "status_quo", { horizon: 10, stateOverrides: multiFreezeOv });
  const mfReg = projectTurn(BASELINE, mfTraj, 5, { stateOverrides: multiFreezeOv });
  assert.ok(mfTraj.turns[5].housingShortage >= 0.005, `expected housingShortage >= 0.005, got ${mfTraj.turns[5].housingShortage}`);
  const mfLines = buildCouncilLines(mfTraj.turns[5], mfTraj.sqTurns[5], mfReg, {
    stateOverrides: multiFreezeOv,
  });
  for (const l of mfLines) {
    assert.ok(!l.text.includes("Status Quo Zoning"), `multi-state freeze must not blame Status Quo Zoning: ${l.text}`);
  }
  assert.ok(
    mfLines.some((l) => /State housing overrides/i.test(l.text)),
    `expected State housing overrides line for multi-state freeze: ${mfLines.map((l) => l.text).join(" | ")}`,
  );

  const fedReg5 = projectTurn(BASELINE, fedTraj, 5, { stateOverrides: caTxFl });
  const fedLines = buildCouncilLines(fedTraj.turns[5], fedTraj.sqTurns[5], fedReg5, {
    stateOverrides: caTxFl,
  });
  assert.ok(fedLines.length >= 1 && fedLines.length <= 3);
  assert.ok(
    fedLines.some((l) => (l.text.includes("Texas") || l.text.includes("Florida")) && l.text.includes("California")),
    `expected top gaining/losing overridden states in council lines: ${fedLines.map((l) => l.text).join(" | ")}`,
  );
  assert.equal(new Set(fedLines.map((l) => l.advisorId)).size, fedLines.length);
  for (const l of fedLines) assertNoBannedCopy(l.text, "federalism council");

  // External shock awareness across all 4 shocks (including SQ under shock and active preset under shock).
  for (const shockId of ["energy_shock", "ai_boom", "credit_crunch", "supply_chain"]) {
    const shock = { id: shockId, onset: 2 };
    const trSq = run(BASELINE, "status_quo", { horizon: 10, shock });
    const trNd = run(BASELINE, "nordic_model", { horizon: 10, shock });
    const lSq = buildCouncilLines(trSq.turns[3], trSq.sqTurns[3], null, { shock });
    const lNd = buildCouncilLines(trNd.turns[3], trNd.sqTurns[3], null, { shock });
    const expectedLabel = SHOCK_PROFILES[shockId].label;
    assert.ok(
      lSq.some((l) => l.text.includes(expectedLabel)),
      `SQ under ${shockId} should mention ${expectedLabel}: ${lSq.map((l) => l.text).join(" | ")}`,
    );
    assert.ok(
      lNd.some((l) => l.text.includes(expectedLabel) || l.text.includes("same shock")),
      `Nordic under ${shockId} should mention shock/same-shock: ${lNd.map((l) => l.text).join(" | ")}`,
    );
    for (const l of [...lSq, ...lNd]) {
      assert.equal(l.text.includes("% log"), false);
      assertNoBannedCopy(l.text, `shock:${shockId}`);
    }
  }
});

// ---------------------------------------------------------------------------
// 5. book.js: 100% PARAMS_V3 coverage, SHOCK_PROFILES, live events, disclosures
// ---------------------------------------------------------------------------
test("book.js covers 100% of PARAMS_V3, renders SHOCK_PROFILES as assumption, interpolates live events, and includes all v0.5 disclosures", () => {
  const sections = buildModelBook(PARAMS_V3);
  assert.ok(Array.isArray(sections));
  assert.equal(sections.length, 14, `expected 14 dedicated sections (10 v0.2 + 4 v0.5), got ${sections.length}`);

  const sectionIds = sections.map((s) => s.id);
  for (const reqId of ["growth", "demand", "labor", "ownership", "prices", "fiscal", "money", "trade", "tomorrow", "regional", "housing", "federalism", "shocks", "events"]) {
    assert.ok(sectionIds.includes(reqId), `missing dedicated section "${reqId}"`);
  }

  // 100% of PARAMS_V3 covered with zero missing keys and zero duplicates.
  const seen = new Set();
  for (const sec of sections) {
    assert.ok(sec.title.length > 0);
    assert.ok(sec.summary.length > 0);
    assert.ok(sec.equations.length > 0, `section ${sec.id} must document equations`);
    assertNoBannedCopy(sec.title + " " + sec.summary + " " + sec.equations.join(" "), `book:${sec.id}`);
    for (const entry of sec.params) {
      assert.ok(!seen.has(entry.key), `duplicate param ${entry.key}`);
      seen.add(entry.key);
      assert.equal(entry.value, PARAMS_V3[entry.key].value);
      assert.equal(entry.basis, PARAMS_V3[entry.key].basis);
      assert.deepEqual(entry.range, [...PARAMS_V3[entry.key].range]);
    }
  }
  assert.equal(seen.size, Object.keys(PARAMS_V3).length, "Model Book must cover 100% of PARAMS_V3");

  // Housing section attaches CIVICS.housing; Federalism/Shocks/Events have exact counts.
  const housingSec = sections.find((s) => s.id === "housing");
  const fedSec = sections.find((s) => s.id === "federalism");
  const shocksSec = sections.find((s) => s.id === "shocks");
  const eventsSec = sections.find((s) => s.id === "events");

  assert.equal(housingSec.civics, CIVICS.housing);
  assert.equal(housingSec.params.length, 22);
  assert.equal(fedSec.params.length, 13);
  assert.equal(shocksSec.params.length, 6);
  assert.equal(eventsSec.params.length, 14);

  // Provenance summary preserves strictly 3 cited keys + exposes assumption shock profile count.
  const prov = summarizeProvenance(PARAMS_V3);
  assert.equal(prov.total, 197);
  assert.equal(prov.total, Object.keys(PARAMS_V3).length);
  assert.equal(prov.cited, 3);
  assert.ok(prov.assumption > 0, "v0.5 assumption-tagged scalars must be counted");
  assert.equal(prov.cited + prov.calibrated + prov.assumption, prov.total);
  assert.equal(prov.shockProfiles.total, SHOCK_IDS.length);
  assert.equal(prov.shockProfiles.assumption, SHOCK_IDS.length);

  // SHOCK_PROFILES rendered with basis === "assumption", exact envelope year ranges, magnitude, and sector incidence.
  const shockList = shocksSec.shockProfiles;
  assert.ok(Array.isArray(shockList) && shockList.length === SHOCK_IDS.length);
  assert.deepEqual(sections.shockProfiles, shockList);
  assert.deepEqual(buildShockProfiles(PARAMS_V3), shockList);
  for (const sp of shockList) {
    assert.equal(sp.basis, "assumption", `shock ${sp.id} must be tagged assumption`);
    assert.ok(sp.years.length > 0, `shock ${sp.id} missing years`);
    assert.ok(sp.magnitude.length > 0, `shock ${sp.id} missing magnitude`);
    assert.ok(sp.sectorIncidenceText.length > 0, `shock ${sp.id} missing sector incidence`);
    if (sp.id !== "none") {
      // Verify formatted year range matches actual last active quarter of shocks.js computeShockEnvelope.
      let lastActiveTurn = 0;
      for (let q = 1; q <= 80; q++) {
        if (computeShockEnvelope(sp.id, q, sp.defaultOnsetTurn) > 0) {
          lastActiveTurn = Math.ceil(q / 4);
        }
      }
      assert.ok(
        sp.years.startsWith(`Years ${sp.defaultOnsetTurn}-${lastActiveTurn}`),
        `shock ${sp.id} years "${sp.years}" must match envelope Years ${sp.defaultOnsetTurn}-${lastActiveTurn}`,
      );
    }
    const rawTilts = Object.keys(SHOCK_PROFILES[sp.id].sectorTilts);
    for (const secKey of rawTilts) {
      assert.ok(
        sp.sectorIncidence.some((it) => it.sector === secKey),
        `shock ${sp.id} missing sector tilt ${secKey}`,
      );
    }
    assertNoBannedCopy(`${sp.label} ${sp.summary} ${sp.note} ${sp.magnitude}`, `shock:${sp.id}`);
  }

  // Wave 3C Model Book equation & prose sync assertions (Carbon S1/N1/N2, Fable S2).
  const pricesSec = sections.find((s) => s.id === "prices");
  assert.match(pricesSec.equations.join(" "), /zero under Market Prices without rent freezes/i);
  assert.match(fedSec.equations.join(" "), /k_tilde_u\(t-1\) - k_bar\(t-1\)/);
  assert.match(fedSec.summary, /lagged structural competitiveness-stock erosion/i);
  assert.match(shocksSec.summary, /corporate after-tax keep-share/i);
  assert.match(shocksSec.summary, /repressed-gap inflow/i);
  assert.match(shocksSec.equations.join(" "), /exp\(-psi_en\(q\)\*tfpLevelDrag\)/);
  assert.match(shocksSec.equations.join(" "), /repressed-gap inflow/i);
  assert.match(eventsSec.summary, /state-minus-national relative GDP/i);
  assert.match(eventsSec.equations.join(" "), /stateGdpVsSq - natGdpVsSq/);
  assert.ok(!/muniSpread/i.test(eventsSec.equations.join(" ")));

  // All 15 threshold event parameters + new v0.5 Model Book dials interpolate live from `params`.
  const tweakedParams = withOverrides({
    housing_omega_byright: 1.044,
    fed_cap_tax_elas: 2.50,
    tmrw_debt_thresh2: 1.60,
    evt_bond_def_on: 0.11,
    evt_bond_debt_off: 1.48,
    evt_bond_def_off: 0.08,
    evt_ration_on: 0.26,
    evt_ration_off: 0.19,
    evt_infl_on: 0.13,
    evt_infl_off: 0.09,
    evt_hous_burden_on: 0.34,
    evt_hous_burden_off: 0.30,
    evt_hous_short_on: 0.09,
    evt_hous_short_off: 0.05,
    evt_state_gdp_on: -0.09,
    evt_state_gdp_off: -0.05,
    evt_state_mig_on: -0.008,
  }, PARAMS_V3);

  const customBook = buildModelBook(tweakedParams);
  assert.ok(customBook.find((s) => s.id === "housing").summary.includes("1.044"));
  assert.ok(customBook.find((s) => s.id === "federalism").summary.includes("2.50"));

  const customEvtSec = customBook.find((s) => s.id === "events");
  const evtText = `${customEvtSec.summary} ${customEvtSec.equations.join(" ")}`;
  for (const expectedSubstr of ["160%", "11.0%", "148%", "8.0%", "26.0%", "19.0%", "13.0%", "9.0%", "34.0%", "30.0%", "5.0%", "-9.0%", "-5.0%", "-0.8%"]) {
    assert.ok(evtText.includes(expectedSubstr), `events section failed to interpolate live threshold "${expectedSubstr}": ${evtText}`);
  }
  const rules = buildEventRules(tweakedParams);
  assert.equal(rules.length, EVENT_IDS.length);
  assert.equal(rules.find((r) => r.id === "bond_stress").thresholds.bondDebtOn, 1.60);
  assert.equal(rules.find((r) => r.id === "acute_rationing").thresholds.rationOn, 0.26);
  assert.equal(rules.find((r) => r.id === "inflation_spiral").thresholds.inflOn, 0.13);
  assert.equal(rules.find((r) => r.id === "housing_crunch").thresholds.housBurdenOn, 0.34);
  assert.equal(rules.find((r) => r.id === "state_fiscal_squeeze").thresholds.stateGdpOn, -0.09);

  // All 5 new honest disclosures present in MODEL_DISCLOSURES & sections.disclosures.
  assert.equal(sections.disclosures.length, MODEL_DISCLOSURES.length);
  const discById = Object.fromEntries(sections.disclosures.map((d) => [d.id, d]));

  assert.match(discById.price_controls.text, /~53%/, "Carbon S1: Command combined shortage ~53%");
  assert.match(discById.price_controls.text, /~9\.8%/, "Carbon S1: Command unemployment ~9.8%");

  assert.ok(discById.housing_geo_proxy, "missing housing_geo_proxy disclosure");
  assert.match(discById.housing_geo_proxy.text, /world\.json/i);
  assert.match(discById.housing_geo_proxy.text, /(?:not|rather than) exact Saiz \(2010\) GIS/i);

  assert.ok(discById.cross_state_metros, "missing cross_state_metros disclosure");
  assert.match(discById.cross_state_metros.text, /area/i);
  assert.match(discById.cross_state_metros.text, /population/i);

  assert.ok(discById.migration_ledgers, "missing migration_ledgers disclosure");
  assert.match(discById.migration_ledgers.text, /two separate ledgers/i);

  assert.ok(discById.ak_hi_offmap, "missing ak_hi_offmap disclosure");
  assert.match(discById.ak_hi_offmap.text, /AK_HI/);
  assert.match(discById.ak_hi_offmap.text, /overseas/i);

  assert.ok(discById.threshold_events_scope, "missing threshold_events_scope disclosure");
  assert.match(discById.threshold_events_scope.text, /default rules, no external shock, 10-year horizon/i);

  for (const d of sections.disclosures) {
    assertNoBannedCopy(`${d.title} ${d.text}`, `disclosure:${d.id}`);
  }
});

// ---------------------------------------------------------------------------
// 6. Hygiene: DOM-free, sim-only imports, zero banned words across owned files
// ---------------------------------------------------------------------------
test("Owned v0.5 attribution modules are DOM-free, sim-only imports, pure LF, and neutral", () => {
  for (const rel of [
    "web/js/sim/shapley.js",
    "web/js/sim/council.js",
    "web/js/sim/book.js",
  ]) {
    const src = readSrc(rel);
    assert.equal(src.includes("\r"), false, `${rel} must be pure LF (0 CRLF)`);
    assert.ok(!/\b(document|window)\s*\./.test(src), `${rel} must be 100% DOM-free`);
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    for (const spec of imports) {
      assert.ok(spec.startsWith("./"), `${rel} imports outside web/js/sim/: ${spec}`);
    }
    assertNoBannedCopy(src, rel);
  }
});
