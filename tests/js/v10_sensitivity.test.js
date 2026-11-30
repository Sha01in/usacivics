import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import { buildBaseline } from "../../web/js/sim/baseline.js";
import { run } from "../../web/js/sim/engine.js";
import { projectTrajectory } from "../../web/js/sim/regional.js";
import {
  PARAMS_V3,
  PRESETS,
  FEDERALISM_SCENARIOS,
  MODEL_BOOK_DIALS,
  withOverrides,
  formatRulesSig,
  parseRulesSig,
} from "../../web/js/sim/params.js";
import { DT } from "../../web/js/sim/types.js";
import { encodeSimHash, decodeSimHash } from "../../web/js/sim/codec.js";
import {
  AK_HEX_GRID,
  HI_HEX_GRID,
  AKHI_CAPTION,
  computeInsetGeoConstraint,
} from "../../web/js/sim/akhiGeo.js";
import {
  computeSensitivity,
  STRESS_BUNDLES,
  EMPIRICAL_BENCHMARKS,
  evaluateBenchmarks,
  SENSITIVITY_METRICS,
} from "../../web/js/sim/sensitivity.js";
import {
  FLAGSHIP_SCENARIOS,
  SCENARIO_BY_SLUG,
  SCENARIO_CATEGORIES,
  getScenarioHash,
  findScenarioByHash,
  evaluateScenarioSummary,
} from "../../web/js/sim/scenarios.js";
import { SITE_ORIGIN } from "../../web/js/ext/econSim/site.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const NATION = readJson("web/data/nation.json");
const MACRO = readJson("web/data/macro_baseline.json");
const BASELINE = buildBaseline({
  nation: NATION,
  states: readJson("web/data/states.json"),
  cities: readJson("web/data/cities.json"),
  counties: readJson("web/data/counties.json"),
  trade: readJson("web/data/trade.json"),
  world: readJson("web/data/world.json"),
  macro: MACRO,
});
const NATIONAL_ONLY_BASELINE = buildBaseline({ nation: NATION, macro: MACRO });

function extractNumericLiterals(source) {
  const cleaned = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i++;
      cleaned.push(" ");
    } else if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i++;
      i += 2;
      cleaned.push(" ");
    } else if (ch === "\"" || ch === "'" || ch === "`") {
      const quote = ch;
      i++;
      while (i < n && source[i] !== quote) {
        if (source[i] === "\\") i++;
        i++;
      }
      i++;
      cleaned.push(" ");
    } else {
      cleaned.push(ch);
      i++;
    }
  }
  const code = cleaned.join("");
  const found = [];
  const re = /(?<![A-Za-z0-9_$])(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![A-Za-z0-9_$])/g;
  let m;
  while ((m = re.exec(code)) !== null) found.push(Number(m[1]));
  return found;
}

// ---------------------------------------------------------------------------
// 1. Sub-30ms computeSensitivity latency & < 1e-12 parity with engine.run()
// ---------------------------------------------------------------------------
test("computeSensitivity runs < 30 ms national (< 60 ms worst-case) and matches brute-force engine.run() to < 1e-12 across all 28 endpoints", () => {
  // Warm up JIT once
  computeSensitivity(BASELINE, "nordic_model", { turn: 10 });
  computeSensitivity(BASELINE, "command_economy", {
    turn: 10,
    shock: { id: "ai_boom", onset: 2 },
    stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
    includeStressBundles: true,
  });

  // 1. National latency budget (< 30 ms) across all active presets
  for (const presetId of ["free_market", "nordic_model", "tariff_wall", "state_socialism", "command_economy"]) {
    const t0 = performance.now();
    const res = computeSensitivity(BASELINE, presetId, { turn: 10 });
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 30.0, `computeSensitivity(${presetId}) took ${elapsedMs.toFixed(2)} ms (budget < 30 ms)`);
    assert.equal(res.dials.length, 14);
    const skippedCount = res.dials.filter((d) => d.skipped).length;
    assert.equal(res.inertDialCount, skippedCount);
    assert.equal(res.activeEndpoints, (14 - skippedCount) * 2);
    for (const m of SENSITIVITY_METRICS) {
      const acc = res.metrics[m];
      assert.ok(acc.min <= acc.base + 1e-12 && acc.base <= acc.max + 1e-12, `${presetId}.${m} base outside [min, max]`);
      assert.equal(acc.totalEndpoints, 28);
      assert.equal(acc.inertDialCount, skippedCount);
      assert.equal(acc.activeEndpoints, (14 - skippedCount) * 2);
      assert.equal(acc.activeEndpoints + acc.inertDialCount * 2, 28);
      assert.equal(acc.holdsCount + acc.flippedBy.length, acc.activeEndpoints);
    }
  }

  // Fable S1 explicit check: tariff_wall does NOT count 8 inert dials (16 endpoints) as holding 28/28
  const twSens = computeSensitivity(BASELINE, "tariff_wall", { turn: 10 });
  assert.equal(twSens.inertDialCount, 8);
  assert.equal(twSens.activeEndpoints, 12);
  assert.equal(twSens.metrics.gdpVsSq.holdsCount, 12);
  assert.equal(twSens.metrics.gdpVsSq.activeEndpoints, 12);
  assert.equal(twSens.metrics.gdpVsSq.inertDialCount, 8);
  assert.equal(twSens.metrics.gdpVsSq.totalEndpoints, 28);

  // 2. Worst-case latency budget (< 60 ms): command_economy + AI boom + Federalism + stress bundles
  const tWorst0 = performance.now();
  const worst = computeSensitivity(BASELINE, "command_economy", {
    turn: 10,
    shock: { id: "ai_boom", onset: 2 },
    stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
    includeStressBundles: true,
  });
  const worstMs = performance.now() - tWorst0;
  assert.ok(worstMs < 60.0, `worst-case computeSensitivity took ${worstMs.toFixed(2)} ms (budget < 60 ms)`);
  assert.ok(worst.federalismSpread && worst.federalismSpread.byDial.ft && worst.federalismSpread.byDial.fp && worst.federalismSpread.byDial.hz);
  assert.ok(worst.stressBundles && worst.stressBundles.skeptical_left && worst.stressBundles.skeptical_supply);

  // 3. Exact < 1e-12 parity vs brute-force engine.run() across ALL 14 dials x 2 bounds
  //    covering: pure national preset, shock-active run, and federalism-active run.
  const parityCases = [
    { name: "nordic_model", sched: "nordic_model", opts: { turn: 10 } },
    { name: "command_ai", sched: "command_economy", opts: { turn: 10, shock: { id: "ai_boom", onset: 2 } } },
    { name: "sq_fed", sched: "status_quo", opts: { turn: 10, stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides } },
  ];

  for (const { name, sched, opts } of parityCases) {
    const sens = computeSensitivity(BASELINE, sched, opts);
    let maxDiff = 0;

    for (const dial of MODEL_BOOK_DIALS) {
      const entry = sens.byDialCode[dial.code];
      for (const [boundName, boundVal, got] of [
        ["min", dial.min, entry.minMetrics],
        ["max", dial.max, entry.maxMetrics],
      ]) {
        const regP = withOverrides({ [dial.key]: boundVal });
        const tr = run(BASELINE, sched, {
          horizon: opts.turn,
          shock: opts.shock ?? null,
          stateOverrides: opts.stateOverrides ?? null,
          params: regP,
        });
        const st = tr.turns[opts.turn];
        const sq = tr.sqTurns[opts.turn];
        const expected = {
          gdpVsSq: st.gdpHat / sq.gdpHat - 1,
          todayMedVsSq: st.todayMed / sq.todayMed - 1,
          tomorrowVsSq: st.tomorrow / sq.tomorrow - 1,
          shortage: st.shortage,
          todayQ1VsSq: st.todayQ1 / sq.todayQ1 - 1,
          gdpPerHourVsSq: st.gdpPerHourHat / sq.gdpPerHourHat - 1,
        };
        for (const m of Object.keys(expected)) {
          const d = Math.abs(got[m] - expected[m]);
          if (d > maxDiff) maxDiff = d;
          assert.ok(d < 1e-12, `parity mismatch ${name} dial=${dial.code}.${boundName}.${m}: diff=${d}`);
        }
      }
    }
    assert.ok(maxDiff < 1e-12, `${name} max parity diff=${maxDiff}`);
  }
});

// ---------------------------------------------------------------------------
// 2. All 6 Carbon #203 §1.3 invariants across all 28 OAT endpoints + 2 stress bundles
// ---------------------------------------------------------------------------
test("All 6 Carbon #203 §1.3 structural invariants hold across all 14 OAT dials (28 endpoints + base) and both adversarial STRESS_BUNDLES", () => {
  // Verify exact canonical stress bundle tokens & round-trip
  assert.equal(STRESS_BUNDLES.skeptical_left.rulesSig, "ai0.as0.dy0.el0.fmc.fpk.ft0.hz0.iu0.ls0.pc7.ps0.rde.sq0");
  assert.equal(STRESS_BUNDLES.skeptical_supply.rulesSig, "aiu.asp.dyd.elr.fm0.fp0.ftm.hzp.iue.lsu.pc0.psb.rd0.sqh");
  for (const bundle of Object.values(STRESS_BUNDLES)) {
    assert.equal(formatRulesSig(parseRulesSig(bundle.rulesSig)), bundle.rulesSig);
    assert.equal(bundle.rulesHashToken, `!${bundle.rulesSig}`);
  }

  // Build list of parameter points: PARAMS_V3 default + 28 OAT endpoints + 2 adversarial stress bundles
  const paramPoints = [{ label: "PARAMS_V3", params: PARAMS_V3 }];
  for (const d of MODEL_BOOK_DIALS) {
    paramPoints.push({ label: `${d.code}:min`, params: withOverrides({ [d.key]: d.min }) });
    paramPoints.push({ label: `${d.code}:max`, params: withOverrides({ [d.key]: d.max }) });
  }
  for (const [bId, bundle] of Object.entries(STRESS_BUNDLES)) {
    paramPoints.push({ label: `bundle:${bId}`, params: withOverrides(bundle.overrides) });
  }

  // Invariants (1)-(4) across all 31 parameter points (base + 28 OAT + 2 stress bundles)
  for (const { label, params } of paramPoints) {
    const sq = run(BASELINE, "status_quo", { horizon: 10, params }).turns[10];
    const fm = run(BASELINE, "free_market", { horizon: 10, params }).turns[10];
    const nd = run(BASELINE, "nordic_model", { horizon: 10, params }).turns[10];
    const tw = run(BASELINE, "tariff_wall", { horizon: 10, params }).turns[10];
    const ss = run(BASELINE, "state_socialism", { horizon: 10, params }).turns[10];
    const cm = run(BASELINE, "command_economy", { horizon: 10, params }).turns[10];

    // (1) GDP(sq) > GDP(ss) > GDP(cm) AND GDP(nd) > GDP(ss) > GDP(cm)
    assert.ok(sq.gdpHat > ss.gdpHat && ss.gdpHat > cm.gdpHat, `${label}: GDP(sq)>GDP(ss)>GDP(cm) failed`);
    assert.ok(nd.gdpHat > ss.gdpHat && ss.gdpHat > cm.gdpHat, `${label}: GDP(nd)>GDP(ss)>GDP(cm) failed`);

    // (2) Shortage(cm) > Shortage(ss) > 5% and Shortage(sq)=Shortage(fm)=Shortage(nd)=Shortage(tw)=0
    assert.ok(cm.shortage > ss.shortage && ss.shortage > 0.05, `${label}: Shortage(cm)>Shortage(ss)>5% failed (${cm.shortage}, ${ss.shortage})`);
    assert.equal(sq.shortage, 0, `${label}: SQ shortage must be 0`);
    assert.equal(fm.shortage, 0, `${label}: FM shortage must be 0`);
    assert.equal(nd.shortage, 0, `${label}: ND shortage must be 0`);
    assert.equal(tw.shortage, 0, `${label}: TW shortage must be 0`);

    // (3) nordic_model GDP/hr > SQ AND Today_Q1 > +10%
    assert.ok(nd.gdpPerHourHat > sq.gdpPerHourHat, `${label}: nordic GDP/hr (${nd.gdpPerHourHat}) <= SQ (${sq.gdpPerHourHat})`);
    const ndQ1VsSq = nd.todayQ1 / sq.todayQ1 - 1;
    assert.ok(ndQ1VsSq > 0.10, `${label}: nordic Today_Q1 vs SQ (${ndQ1VsSq}) <= +10%`);

    // (4) tariff_wall GDP < SQ AND Today_med < SQ
    assert.ok(tw.gdpHat < sq.gdpHat, `${label}: tariff_wall GDP >= SQ`);
    assert.ok(tw.todayMed < sq.todayMed, `${label}: tariff_wall Today_med >= SQ`);
  }

  // Anti-"rigged" check under skeptical_left: nordic_model outperforms free_market on Tomorrow, GDP/hr, and Today (Q1)
  const leftP = withOverrides(STRESS_BUNDLES.skeptical_left.overrides);
  const fmLeft = run(BASELINE, "free_market", { horizon: 10, params: leftP }).turns[10];
  const ndLeft = run(BASELINE, "nordic_model", { horizon: 10, params: leftP }).turns[10];
  assert.ok(ndLeft.tomorrow > fmLeft.tomorrow, "skeptical_left: Nordic must beat Free Market on Tomorrow");
  assert.ok(ndLeft.gdpPerHourHat > fmLeft.gdpPerHourHat, "skeptical_left: Nordic must beat Free Market on GDP/hr");
  assert.ok(ndLeft.todayQ1 > fmLeft.todayQ1, "skeptical_left: Nordic must beat Free Market on Q1");

  // (5) ca_tx_fl vs ca_tx_fl_mirror opposite signs on CA, TX, FL across default, federalism OAT dials, and both stress bundles
  const fedPoints = [
    { label: "PARAMS_V3", params: PARAMS_V3 },
    { label: "ft:min", params: withOverrides({ fed_cap_tax_elas: 0.60 }) },
    { label: "ft:max", params: withOverrides({ fed_cap_tax_elas: 2.80 }) },
    { label: "fp:min", params: withOverrides({ fed_cap_pub_offset: 0.00 }) },
    { label: "fp:max", params: withOverrides({ fed_cap_pub_offset: 1.00 }) },
    { label: "hz:min", params: withOverrides({ housing_omega_byright: 1.000 }) },
    { label: "hz:max", params: withOverrides({ housing_omega_byright: 1.050 }) },
    { label: "bundle:skeptical_left", params: withOverrides(STRESS_BUNDLES.skeptical_left.overrides) },
    { label: "bundle:skeptical_supply", params: withOverrides(STRESS_BUNDLES.skeptical_supply.overrides) },
  ];
  const ovFwd = FEDERALISM_SCENARIOS.ca_tx_fl.overrides;
  const ovMir = FEDERALISM_SCENARIOS.ca_tx_fl_mirror.overrides;
  for (const { label, params } of fedPoints) {
    const fwdProj = projectTrajectory(BASELINE, run(BASELINE, "status_quo", { horizon: 10, stateOverrides: ovFwd, params }), { stateOverrides: ovFwd, params });
    const mirProj = projectTrajectory(BASELINE, run(BASELINE, "status_quo", { horizon: 10, stateOverrides: ovMir, params }), { stateOverrides: ovMir, params });
    const fwdBy = new Map(fwdProj.turns[10].states.map((s) => [s.abbr, s]));
    const mirBy = new Map(mirProj.turns[10].states.map((s) => [s.abbr, s]));
    assert.ok(fwdBy.get("CA").gdpVsSq < 0 && mirBy.get("CA").gdpVsSq > 0, `${label}: CA sign flip failed`);
    assert.ok(fwdBy.get("TX").gdpVsSq > 0 && mirBy.get("TX").gdpVsSq < 0, `${label}: TX sign flip failed`);
    assert.ok(fwdBy.get("FL").gdpVsSq > 0 && mirBy.get("FL").gdpVsSq < 0, `${label}: FL sign flip failed`);
  }
});

// ---------------------------------------------------------------------------
// 3. 6/6 Empirical Reference Benchmarks
// ---------------------------------------------------------------------------
test("evaluateBenchmarks returns all 6 Carbon #203 §1.2 episodes, 6/6 inside corridor on full baseline, and uses accurate non-'validated' wording", () => {
  assert.equal(EMPIRICAL_BENCHMARKS.length, 6);
  const fullRes = evaluateBenchmarks(BASELINE);
  assert.equal(fullRes.totalCount, 6);
  assert.equal(fullRes.evaluatedCount, 6);
  assert.equal(fullRes.insideCount, 6);
  assert.equal(fullRes.summaryLabel, "6 of 6 inside reference corridor");
  assert.equal(fullRes.calibrationBasis, "stylized_in_sample");
  assert.ok(/in-sample/i.test(fullRes.note), "benchmark note must mark corridors as in-sample calibration targets");
  assert.equal(/\bvalidated\b/i.test(fullRes.summaryLabel), false);
  assert.equal(fullRes.items.length, 6);

  // Fable S8: Benchmark #3 relabeled accurately as Universal Tariff Corridors (15% & 45%)
  const tariffBm = fullRes.items.find((r) => r.id === "tariffs_2018_smoot_hawley");
  assert.equal(tariffBm.episode, "Universal Tariff Corridors (15% & 45%)");
  assert.ok(tariffBm.source.includes("Costinot & Rodr\u00edguez-Clare (2014)"));
  assert.ok(tariffBm.source.includes("Pass-through: Amiti et al. (2019), Fajgelbaum et al. (2020)"));
  assert.equal(tariffBm.episode.includes("2018"), false);

  for (const item of fullRes.items) {
    assert.equal(item.calibrationBasis, "stylized_in_sample");
    assert.ok(typeof item.id === "string" && item.id.length > 0);
    assert.ok(typeof item.episode === "string" && item.episode.length > 0);
    assert.ok(typeof item.source === "string" && item.source.length > 0);
    assert.ok(typeof item.metricLabel === "string" && item.metricLabel.length > 0);
    assert.ok(typeof item.corridorLabel === "string" && item.corridorLabel.length > 0);
    assert.ok(typeof item.simulatedLabel === "string" && item.simulatedLabel.length > 0);
    assert.equal(item.insideCorridor, true, `benchmark ${item.id} exited corridor: ${item.simulatedLabel}`);
  }

  // National-only baseline degrades gracefully without fabricating interstate migration
  const natRes = evaluateBenchmarks(NATIONAL_ONLY_BASELINE);
  assert.equal(natRes.evaluatedCount, 5);
  assert.equal(natRes.insideCount, 5);
  assert.equal(natRes.items.find((r) => r.id === "interstate_migration").insideCorridor, null);
});

// ---------------------------------------------------------------------------
// 4. 10/10 Flagship Scenarios: canonical hash round-trip, findScenarioByHash & two-sided up/down
// ---------------------------------------------------------------------------
test("FLAGSHIP_SCENARIOS exports 10 scenarios across 4 categories with canonical hash round-trip, strict lookup, no numbers in OG text, and two-sided up/down", () => {
  assert.equal(FLAGSHIP_SCENARIOS.length, 10);
  assert.deepEqual(SCENARIO_CATEGORIES, ["Core Regimes", "Trade & Money", "External Shocks", "State Federalism"]);
  const catSet = new Set(SCENARIO_CATEGORIES);
  const seenCats = new Set();
  const seenSlugs = new Set();
  const seenHashes = new Set();

  for (const sc of FLAGSHIP_SCENARIOS) {
    assert.ok(catSet.has(sc.category), `invalid category ${sc.category}`);
    seenCats.add(sc.category);
    assert.equal(seenSlugs.has(sc.slug), false, `duplicate slug ${sc.slug}`);
    seenSlugs.add(sc.slug);
    assert.equal(SCENARIO_BY_SLUG[sc.slug], sc);

    // Zero hardcoded digits in title, shortTitle, thesis, ogDesc; ogDesc includes "not a forecast" & avoids "Calibrated"
    for (const field of ["title", "shortTitle", "thesis", "ogDesc"]) {
      assert.equal(/\d/.test(sc[field]), false, `scenario ${sc.slug}.${field} must not contain hardcoded numbers: "${sc[field]}"`);
    }
    assert.ok(/not a forecast/i.test(sc.ogDesc), `scenario ${sc.slug}.ogDesc must include "not a forecast"`);
    assert.equal(/\bcalibrated\b/i.test(sc.ogDesc), false, `scenario ${sc.slug}.ogDesc must not use "Calibrated"`);

    // Canonical hash derived dynamically via encodeSimHash & exact round-trip
    const derived = getScenarioHash(sc);
    assert.equal(derived, sc.hash);
    assert.equal(getScenarioHash(sc.slug), derived);
    assert.equal(seenHashes.has(derived), false, `duplicate scenario hash ${derived}`);
    seenHashes.add(derived);

    const dec = decodeSimHash(derived);
    assert.ok(dec !== null, `decodeSimHash("${derived}") failed for ${sc.slug}`);
    const reEncoded = encodeSimHash({
      presetId: dec.presetId,
      schedule: dec.schedule,
      turn: dec.turn,
      lens: dec.lens,
      rules: dec.rules,
      shock: dec.shock,
      stateOverrides: dec.stateOverrides,
      comparePreset: dec.comparePreset,
    });
    assert.equal(reEncoded, derived, `canonical round-trip mismatch for ${sc.slug}`);

    // Strict findScenarioByHash matching
    assert.equal(findScenarioByHash(derived), sc);
    assert.equal(findScenarioByHash(`#sim=${derived}`), sc);
    assert.equal(findScenarioByHash(`sim=${derived}`), sc);

    // Mutating turn or rules must fail strict match -> null
    const mutated = encodeSimHash({ ...sc.simSpec, turn: sc.turn === 10 ? 9 : 10 });
    assert.equal(findScenarioByHash(mutated), null, `mutated turn hash "${mutated}" must not match ${sc.slug}`);

    // Two-sided trade-off check under frozen PARAMS_V3: up > 0 AND down < 0
    const summary = evaluateScenarioSummary(BASELINE, sc);
    assert.ok(
      typeof summary.upValue === "number" && summary.upValue > 0,
      `scenario ${sc.slug} up metric (${sc.up.key}) must be > 0, got ${summary.upValue}`,
    );
    assert.ok(
      typeof summary.downValue === "number" && summary.downValue < 0,
      `scenario ${sc.slug} down metric (${sc.down.key}) must be < 0, got ${summary.downValue}`,
    );
  }

  assert.equal(seenCats.size, 4, "all 4 categories must be populated");
  assert.equal(SCENARIO_BY_SLUG["three-state-contrast"].pairSlug, "three-state-mirror");
  assert.equal(SCENARIO_BY_SLUG["three-state-mirror"].pairSlug, "three-state-contrast");

  // Fable B3 / Carbon S1: amber warn tone + unsigned pp1 on both CPI-gap scenarios
  const cmdSc = SCENARIO_BY_SLUG["command-economy"];
  assert.equal(cmdSc.up.tone, "warn");
  assert.equal(cmdSc.up.format, "pp1");
  assert.equal(cmdSc.up.label, "Hidden inflation (market \u2212 official CPI)");
  const enSc = SCENARIO_BY_SLUG["energy-shock-caps-vs-markets"];
  assert.equal(enSc.up.tone, "warn");
  assert.equal(enSc.up.format, "pp1");
  assert.equal(enSc.up.label, "Suppressed official CPI gap");

  // Fable S7: labelA populated on both custom-policy curated scenarios
  assert.equal(enSc.labelA, "Targeted Price Caps");
  assert.equal(SCENARIO_BY_SLUG["sugar-high-hangover"].labelA, "Monetized Stimulus");

  // Fable S9 & N7: paired mirror reference + kickerNote + no "proving"
  const tsc = SCENARIO_BY_SLUG["three-state-contrast"];
  const tsm = SCENARIO_BY_SLUG["three-state-mirror"];
  assert.equal(tsc.kickerNote, "Paired with mirror");
  assert.equal(tsm.kickerNote, "Paired with mirror");
  assert.ok(/mirror/i.test(tsc.ogDesc), "three-state-contrast ogDesc must reference mirror");
  assert.ok(/contrast/i.test(tsm.ogDesc), "three-state-mirror ogDesc must reference paired contrast");
  assert.equal(/\bproving\b/i.test(tsm.ogDesc), false, "three-state-mirror ogDesc must use 'showing', not 'proving'");
  assert.equal(/\bproving\b/i.test(tsm.thesis), false);

  assert.equal(findScenarioByHash(""), null);
  assert.equal(findScenarioByHash(null), null);
  assert.equal(findScenarioByHash("3.sq.10"), null);
});

// ---------------------------------------------------------------------------
// 5. AK/HI schematic hex silhouettes, distinct economics & < 1e-12 conservation
// ---------------------------------------------------------------------------
test("akhiGeo.js masks & upgraded nested AK/HI sub-ledger: distinct incidence and < 1e-12 conservation", () => {
  // Exact Fable #204 §3 masks & city dot coordinates
  assert.equal(AK_HEX_GRID.count, 24);
  assert.equal(AK_HEX_GRID.cells.length, 24);
  assert.equal(AK_HEX_GRID.caption, AKHI_CAPTION);
  assert.equal(AK_HEX_GRID.caption, "schematic \u00b7 not to scale");
  assert.deepEqual(
    AK_HEX_GRID.cities.map((c) => [c.name, c.c, c.r]),
    [["Fairbanks", 4, 1], ["Anchorage", 4, 3], ["Juneau", 7, 4]],
  );

  assert.equal(HI_HEX_GRID.count, 7);
  assert.equal(HI_HEX_GRID.cells.length, 7);
  assert.equal(HI_HEX_GRID.caption, AKHI_CAPTION);
  assert.deepEqual(
    HI_HEX_GRID.cities.map((c) => [c.name, c.c, c.r]),
    [["Honolulu", 1, 1]],
  );

  // Geographic constraints computed purely from grid topology & relief metadata
  const phiAk = computeInsetGeoConstraint(AK_HEX_GRID);
  const phiHi = computeInsetGeoConstraint(HI_HEX_GRID);
  assert.ok(phiAk >= 0.38 && phiAk <= 0.46, `phiAk=${phiAk} expected ~0.42`);
  assert.ok(phiHi >= 0.80 && phiHi <= 0.90, `phiHi=${phiHi} expected ~0.84-0.85`);
  assert.ok(phiHi > phiAk + 0.35, `HI island constraint (${phiHi}) must strongly exceed AK (${phiAk})`);

  // Civilian price-cap weights excluding $159.3B overseas residual
  assert.ok(BASELINE.akHiSplit.priceCapWeight.AK > 1.04 && BASELINE.akHiSplit.priceCapWeight.AK < 1.07);
  assert.ok(BASELINE.akHiSplit.priceCapWeight.HI > 0.99 && BASELINE.akHiSplit.priceCapWeight.HI < 1.02);

  // 1. tariff_wall Y10: AK < 0 vs HI > 0
  const twProj = projectTrajectory(BASELINE, run(BASELINE, "tariff_wall", { horizon: 10 }));
  const tw10 = twProj.turns[10].akHiSplit;
  assert.ok(tw10.AK.gdpVsSq < -0.005, `tariff_wall AK gdpVsSq=${tw10.AK.gdpVsSq} must be < 0`);
  assert.ok(tw10.HI.gdpVsSq > 0.01, `tariff_wall HI gdpVsSq=${tw10.HI.gdpVsSq} must be > 0`);

  // 2. free_market Y10: HI rent drop strictly deeper than AK rent drop
  const fmProj = projectTrajectory(BASELINE, run(BASELINE, "free_market", { horizon: 10 }));
  const fm10 = fmProj.turns[10].akHiSplit;
  assert.ok(
    fm10.HI.vsSq.median_rent < fm10.AK.vsSq.median_rent - 0.04,
    `free_market HI rent (${fm10.HI.vsSq.median_rent}) must fall further than AK (${fm10.AK.vsSq.median_rent})`,
  );

  // 3. energy_shock + free_market Y10: AK positive migration vs HI negative migration
  const enFmProj = projectTrajectory(BASELINE, run(BASELINE, "free_market", { horizon: 10, shock: { id: "energy_shock", onset: 2 } }));
  const enFm10 = enFmProj.turns[10].akHiSplit;
  assert.ok(enFm10.AK.cum_migration_rate > 0, `energy_shock+fm AK cumMig=${enFm10.AK.cum_migration_rate} > 0`);
  assert.ok(enFm10.HI.cum_migration_rate < -0.01, `energy_shock+fm HI cumMig=${enFm10.HI.cum_migration_rate} < 0`);

  // 4. command_economy Y10: AK & HI shortages both > 50% (fixing v0.5's 32.5% dilution) and distinct
  const cmProj = projectTrajectory(BASELINE, run(BASELINE, "command_economy", { horizon: 10 }));
  const cm10 = cmProj.turns[10].akHiSplit;
  assert.ok(cm10.AK.shortage > 0.50, `command_economy AK shortage (${cm10.AK.shortage}) must exceed 50%`);
  assert.ok(cm10.HI.shortage > 0.50, `command_economy HI shortage (${cm10.HI.shortage}) must exceed 50%`);
  assert.ok(cm10.HI.shortage > cm10.AK.shortage, `command_economy HI shortage (${cm10.HI.shortage}) > AK (${cm10.AK.shortage})`);

  // Metadata honesty
  assert.deepEqual([...cm10.distinctMetrics], ["prosperity", "growth", "shortage", "migration"]);
  assert.equal(cm10.tradeExposureAvailable, false);
  assert.equal(cm10.AK.tradeExposureAvailable, false);
  assert.equal(cm10.HI.tradeExposureAvailable, false);

  // < 1e-12 conservation across all 4 trajectories and turns 0..10
  for (const [label, proj] of [["tw", twProj], ["fm", fmProj], ["enFm", enFmProj], ["cm", cmProj]]) {
    for (let t = 0; t <= 10; t++) {
      const snap = proj.turns[t];
      const sp = snap.akHiSplit;
      const popRel = Math.abs(sp.AK.population + sp.HI.population - snap.akHi.population) / snap.akHi.population;
      const gdpRel = Math.abs(sp.AK.gdp + sp.HI.gdp + sp.overseasGovGdp - snap.akHi.gdp) / snap.akHi.gdp;
      const empRel = Math.abs(sp.AK.employed + sp.HI.employed - snap.akHi.employed) / snap.akHi.employed;
      const migRel = Math.abs(sp.AK.net_migration + sp.HI.net_migration - snap.akHi.net_migration) / Math.max(1, snap.akHi.population);
      assert.ok(popRel < 1e-12, `${label} T${t} pop conservation err=${popRel}`);
      assert.ok(gdpRel < 1e-12, `${label} T${t} gdp conservation err=${gdpRel}`);
      assert.ok(empRel < 1e-12, `${label} T${t} emp conservation err=${empRel}`);
      assert.ok(migRel < 1e-12, `${label} T${t} mig conservation err=${migRel}`);
    }
  }
});

// ---------------------------------------------------------------------------
// 6. Wave 0 Hygiene: DOM-free sim modules, pure LF, zero magic literals in akhiGeo, site.js
// ---------------------------------------------------------------------------
test("Wave 0 modules are DOM-free, sim-only imports, pure LF (0 CRLF), and SITE_ORIGIN matches canonical production origin", () => {
  assert.equal(SITE_ORIGIN, "https://civics.playxtechnologies.com");

  for (const rel of [
    "web/js/sim/akhiGeo.js",
    "web/js/sim/sensitivity.js",
    "web/js/sim/scenarios.js",
  ]) {
    const src = readSrc(rel);
    assert.equal(src.includes("\r"), false, `${rel} must be pure LF (0 CRLF)`);
    assert.ok(!/\b(document|window)\s*\./.test(src), `${rel} must be 100% DOM-free`);
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    for (const spec of imports) {
      assert.ok(spec.startsWith("./"), `${rel} imports outside web/js/sim/: ${spec}`);
    }
  }

  // Zero magic numeric literals in akhiGeo.js outside {0, 1, 2, DT, 1e-12}
  const akhiAllowed = new Set([0, 1, 2, DT, 1e-12]);
  const akhiNums = extractNumericLiterals(readSrc("web/js/sim/akhiGeo.js"));
  const akhiIllegal = akhiNums.filter((x) => !akhiAllowed.has(x));
  assert.deepEqual(akhiIllegal, [], `akhiGeo.js contains unregistered numeric literals: ${akhiIllegal.join(", ")}`);

  // Pure LF on all other Wave 0 files
  for (const rel of [
    "web/js/sim/baseline.js",
    "web/js/sim/regional.js",
    "web/js/sim/book.js",
    "web/js/ext/econSim/site.js",
    "docs/MODEL_VALIDATION.md",
    "tests/js/v10_sensitivity.test.js",
  ]) {
    const src = readSrc(rel);
    assert.equal(src.includes("\r"), false, `${rel} must be pure LF (0 CRLF)`);
  }

  // docs/MODEL_VALIDATION.md never claims "halved distortions", "49 CONUS states + DC", or "Proofs"
  const docTxt = readSrc("docs/MODEL_VALIDATION.md");
  assert.equal(/halv(?:ed|ing)\s+distortion/i.test(docTxt), false, "MODEL_VALIDATION.md must not claim halved distortions");
  assert.equal(docTxt.includes("49 CONUS states + DC"), false, "MODEL_VALIDATION.md must say 48 contiguous states + DC (49 mapped units)");
  assert.ok(docTxt.includes("48 contiguous states + DC (49 mapped units) plus off-map AK & HI"));
  assert.equal(/##\s+[45]\..*Proofs/i.test(docTxt), false, "MODEL_VALIDATION.md headings should use Checks, not Proofs");
  assert.equal(/genuine two-sided/i.test(docTxt), false, "MODEL_VALIDATION.md must not claim command-economy CPI gap is a two-sided upside");
  assert.ok(docTxt.includes("Universal Tariff Corridors (15% & 45%)"));
  assert.ok(docTxt.includes("12/12` active (`8` dials inert)"));
  assert.ok(docTxt.includes("PARAMS_V3"));
  assert.ok(docTxt.includes("!ai0.as0.dy0.el0.fmc.fpk.ft0.hz0.iu0.ls0.pc7.ps0.rde.sq0"));
  assert.ok(docTxt.includes("!aiu.asp.dyd.elr.fm0.fp0.ftm.hzp.iue.lsu.pc0.psb.rd0.sqh"));
});
