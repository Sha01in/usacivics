import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import {
  PARAMS_V3,
  PARAMS_V2,
  CIVICS,
  SLIDERS,
  PRESETS,
  PRESETS_V1_FROZEN,
  PRESETS_V2_FROZEN,
  SHOCK_PROFILES,
  MODEL_BOOK_DIALS,
  withOverrides,
  formatRulesSig,
  parseRulesSig,
  paramValues,
} from "../../web/js/sim/params.js";
import {
  SECTOR_KEYS,
  SECTOR_INDEX,
  WATERFALL_KEYS,
  SHAPLEY_PILLARS,
  HOUSING_OPTIONS,
  SHOCK_IDS,
  DT,
} from "../../web/js/sim/types.js";
import {
  laborRevenueUnclamped,
  corpRevenueUnclamped,
  tariffRevenueUnclamped,
} from "../../web/js/sim/mechanisms.js";
import { run, step, createContext, createInitialState } from "../../web/js/sim/engine.js";
import { normalizeShock, computeShockEnvelope, evalShockAtQuarter } from "../../web/js/sim/shocks.js";
import { evaluateTrajectoryEvents, eventsUpTo, formatEventHeadline } from "../../web/js/sim/events.js";
import { buildModelBook, summarizeProvenance, MODEL_DISCLOSURES } from "../../web/js/sim/book.js";
import { computeShapleyAttribution, SHAPLEY_METRICS } from "../../web/js/sim/shapley.js";
import { buildCouncilLines, COUNCIL_ADVISORS } from "../../web/js/sim/council.js";
import { createSimView } from "../../web/js/ext/econSim/projection.js";
import {
  getPresetPolicy,
  makeSchedule,
  policyAtTurn,
  policyDiffFromBaseline,
  detectPresetId,
  validatePolicy,
  clampAndSnapPolicy,
} from "../../web/js/sim/presets.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const NATION = readJson("web/data/nation.json");
const MACRO = readJson("web/data/macro_baseline.json");
const GOLDEN_V01 = readJson("tests/js/v01_golden.json");
const GOLDEN_V02 = readJson("tests/js/v02_golden.json");
const BASELINE = { nation: NATION, macro: MACRO };
const P_VALS = paramValues(PARAMS_V3);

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

/** Strip JS comments and string/template literals, returning all standalone numeric literal tokens. */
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
  while ((m = re.exec(code)) !== null) {
    found.push(Number(m[1]));
  }
  return found;
}

function sumWaterfall(wf) {
  let s = 0;
  for (const k of WATERFALL_KEYS) s += wf[k];
  return s;
}

test("Zero magic numeric literals in mechanisms/engine/shocks/events and DOM-free sim imports", () => {
  const allowed = new Set([0, 1, 2, DT, 1e-12]);
  for (const rel of [
    "web/js/sim/mechanisms.js",
    "web/js/sim/engine.js",
    "web/js/sim/shocks.js",
    "web/js/sim/events.js",
  ]) {
    const src = readSrc(rel);
    const nums = extractNumericLiterals(src);
    const illegal = nums.filter((x) => !allowed.has(x));
    assert.deepEqual(illegal, [], `${rel} contains unregistered numeric literals: ${illegal.join(", ")}`);
  }

  // All authored sim modules must be DOM-free and import only within web/js/sim/
  const simFiles = [
    "web/js/sim/mechanisms.js",
    "web/js/sim/engine.js",
    "web/js/sim/shocks.js",
    "web/js/sim/events.js",
    "web/js/sim/attribution.js",
    "web/js/sim/book.js",
    "web/js/sim/presets.js",
    "web/js/sim/shapley.js",
    "web/js/sim/council.js",
  ];
  for (const rel of simFiles) {
    const src = readSrc(rel);
    assert.ok(!/\b(document|window)\s*\./.test(src), `${rel} must be 100% DOM-free`);
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    for (const spec of imports) {
      assert.ok(spec.startsWith("./"), `${rel} imports outside web/js/sim/: ${spec}`);
    }
  }
});

test("v0.1.0 & v0.2.0 golden backward identity (< 1e-12) under neutral v0.5 settings", () => {
  // 1. All 6 frozen v0.1.0 presets (neutral labour + neutral housing) match v01_golden.json to < 1e-12
  for (const [id, v1Policy] of Object.entries(PRESETS_V1_FROZEN)) {
    const traj = run(BASELINE, v1Policy, { horizon: 10 });
    for (const t of GOLDEN_V01.sampleTurns) {
      const expected = GOLDEN_V01.presets[id].turns[String(t)];
      for (const f of GOLDEN_V01.fields) {
        const diff = Math.abs(traj.turns[t][f] - expected[f]);
        assert.ok(diff < 1e-12, `v1 frozen ${id} T${t}.${f}: diff=${diff}`);
      }
    }
  }

  // 2. All 6 frozen v0.2.0 presets (neutral housing: status_quo_zoning, shock: none, empty stateOverrides)
  // match v02_golden.json national rows to < 1e-12
  for (const [id, v2Policy] of Object.entries(PRESETS_V2_FROZEN)) {
    const traj = run(BASELINE, v2Policy, { horizon: 10 });
    for (const t of GOLDEN_V02.sampleTurns) {
      const expected = GOLDEN_V02.presets[id].turns[String(t)];
      for (const f of GOLDEN_V02.fields) {
        const diff = Math.abs(traj.turns[t][f] - expected[f]);
        assert.ok(diff < 1e-12, `v2 frozen ${id} T${t}.${f}: diff=${diff}`);
      }
    }
  }

  // 3. Live v0.5 presets retaining neutral housing (status_quo, nordic_model, tariff_wall, state_socialism) match v0.2.0 to < 1e-12
  for (const id of ["status_quo", "nordic_model", "tariff_wall", "state_socialism"]) {
    const traj = run(BASELINE, id, { horizon: 10 });
    for (const t of GOLDEN_V02.sampleTurns) {
      const expected = GOLDEN_V02.presets[id].turns[String(t)];
      for (const f of GOLDEN_V02.fields) {
        const diff = Math.abs(traj.turns[t][f] - expected[f]);
        assert.ok(diff < 1e-12, `v0.5 ${id} T${t}.${f}: diff=${diff}`);
      }
    }
  }
});

test("Labour civic comparative statics, zero-sum quintile shares, and < 1e-12 waterfall preservation", () => {
  const sqBase = getPresetPolicy("status_quo");
  const flex = run(BASELINE, { ...sqBase, labour: "flexible_market" }, { horizon: 10 });
  const barg = run(BASELINE, { ...sqBase, labour: "collective_bargaining" }, { horizon: 10 });
  const rigid = run(BASELINE, { ...sqBase, labour: "rigid_mandates" }, { horizon: 10 });

  const f10 = flex.turns[10];
  const b10 = barg.turns[10];
  const r10 = rigid.turns[10];

  assert.ok(
    r10.unemployment > b10.unemployment && b10.unemployment > f10.unemployment,
    `unemployment ordering failed: rigid=${r10.unemployment} barg=${b10.unemployment} flex=${f10.unemployment}`,
  );
  assert.ok(
    f10.gdpPerHourHat > b10.gdpPerHourHat && b10.gdpPerHourHat > r10.gdpPerHourHat,
    `gdpPerHourHat ordering failed: flex=${f10.gdpPerHourHat} barg=${b10.gdpPerHourHat} rigid=${r10.gdpPerHourHat}`,
  );
  assert.ok(
    b10.todayQ1 > f10.todayQ1,
    `collective_bargaining todayQ1 (${b10.todayQ1}) must beat flexible_market (${f10.todayQ1})`,
  );

  for (const [name, traj] of [["flex", flex], ["barg", barg], ["rigid", rigid]]) {
    for (let t = 0; t <= 10; t++) {
      const st = traj.turns[t];
      const sq = traj.sqTurns[t];
      const mktSum = st.quintileMktShares.reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(mktSum - 1) < 1e-12, `${name} T${t} quintileMktShares sum=${mktSum}`);
      const wfErr = Math.abs(sumWaterfall(st.waterfallVsSq) - Math.log(st.gdpHat / sq.gdpHat));
      assert.ok(wfErr < 1e-12, `${name} T${t} waterfall residual=${wfErr}`);
    }
  }
});

test("Turn-0 exact identity and < 1e-12 accounting identities across all 6 presets (20 turns)", () => {
  for (const presetId of Object.keys(PRESETS)) {
    const traj = run(BASELINE, presetId, { horizon: 20 });
    assert.equal(traj.presetId, presetId);
    assert.equal(traj.horizon, 20);
    assert.equal(traj.turns.length, 21);
    assert.equal(traj.sqTurns.length, 21);

    // Turn 0 exact baseline identity
    const t0 = traj.turns[0];
    assert.equal(t0.turn, 0);
    assert.equal(t0.year, 2025);
    assert.equal(t0.gdp, NATION.nation.gdp);
    assert.equal(t0.gdpHat, 1);
    assert.equal(t0.shortage, 0);
    assert.equal(t0.shortageIndex, 0);
    assert.equal(t0.unemployment, NATION.nation.unemployment);
    assert.equal(t0.todayMed, 1);
    assert.equal(t0.todayQ1, 1);
    assert.equal(t0.paperMed, 1);
    assert.equal(t0.todayMedPaper, 1);
    assert.equal(t0.tradeTiltStrength, 0);
    assert.equal(t0.sectorHats, t0.sectorYHat);
    assert.equal(t0.sectorHats.length, SECTOR_KEYS.length);
    assert.equal(t0.sectorEmpHats.length, SECTOR_KEYS.length);
    for (let i = 0; i < SECTOR_KEYS.length; i++) {
      assert.equal(t0.sectorHats[i], 1);
      assert.equal(t0.sectorEmpHats[i], 1);
      assert.equal(t0.sectorTradeOmega[i], 1);
    }
    assert.equal(sumWaterfall(t0.waterfallVsSq), 0);

    // Exact identities for turns 0..20
    for (let t = 0; t <= 20; t++) {
      const pol = traj.turns[t];
      const sq = traj.sqTurns[t];

      let secSum = 0;
      for (let i = 0; i < SECTOR_KEYS.length; i++) secSum += pol.sectorGdp[i];
      assert.ok(Math.abs(secSum - pol.gdp) / pol.gdp < 1e-12, `${presetId} T${t}: sectorGdp conservation`);

      assert.ok(
        Math.abs(pol.gdpHat - pol.gdpPerHourHat * pol.totalHoursHat) < 1e-12,
        `${presetId} T${t}: gdpHat === gdpPerHourHat * totalHoursHat`,
      );

      const tmrwProd = pol.tomorrowParts.potentialOutput
        * pol.tomorrowParts.debtFactor
        * pol.tomorrowParts.stabilityFactor;
      assert.ok(
        Math.abs(pol.tomorrow - tmrwProd) < 1e-12,
        `${presetId} T${t}: tomorrowParts exact product`,
      );

      const wfSum = sumWaterfall(pol.waterfallVsSq);
      const exactLn = Math.log(pol.gdpHat / sq.gdpHat);
      assert.ok(
        Math.abs(wfSum - exactLn) < 1e-12,
        `${presetId} T${t}: waterfallVsSq residual ${Math.abs(wfSum - exactLn)}`,
      );

      if (t > 0) {
        const prev = traj.turns[t - 1];
        const stepSum = sumWaterfall(pol.waterfallStep);
        const exactStepLn = Math.log(pol.gdpHat / prev.gdpHat);
        assert.ok(
          Math.abs(stepSum - exactStepLn) < 1e-12,
          `${presetId} T${t}: waterfallStep residual ${Math.abs(stepSum - exactStepLn)}`,
        );
      }

      assert.equal(pol.drivers.length, 3);
      assert.equal(pol.turnReport, pol.drivers);
      assert.equal(pol.shortageIndex, pol.shortage);
      assert.equal(pol.todayMedPaper, pol.paperMed);
      assert.equal(pol.inflation, pol.inflationMkt);
    }
  }
});

test("Status Quo 10-year trajectory tracks CBO 2025-2035 corridors cleanly", () => {
  const traj = run(BASELINE, "status_quo", { horizon: 10 });
  const t10 = traj.turns[10];
  const cagr10 = Math.pow(t10.gdpHat, 1 / 10) - 1;

  assert.ok(cagr10 >= 0.016 && cagr10 <= 0.022, `SQ 10-yr CAGR ${(cagr10 * 100).toFixed(2)}% outside [1.6%, 2.2%]`);
  assert.ok(t10.debtGdp >= 1.14 && t10.debtGdp <= 1.24, `SQ Yr10 Debt/GDP ${(t10.debtGdp * 100).toFixed(1)}% outside [114%, 124%]`);

  for (let t = 0; t <= 10; t++) {
    const s = traj.turns[t];
    assert.equal(s.shortage, 0, `SQ T${t} shortage must be 0`);
    assert.ok(Math.abs(s.kgHat - 1) < 1e-12, `SQ T${t} kgHat must equal 1.0, got ${s.kgHat}`);
    assert.ok(s.unemployment >= 0.038 && s.unemployment <= 0.052, `SQ T${t} unemp ${(s.unemployment * 100).toFixed(2)}%`);
    assert.ok(s.inflationMkt >= 0.017 && s.inflationMkt <= 0.025, `SQ T${t} infl ${(s.inflationMkt * 100).toFixed(2)}%`);
    assert.equal(s.gdpHat, traj.sqTurns[t].gdpHat);
  }
});

test("Balanced channel (a): Expansionary stimulus lifts Year 1-2 GDP & Today, then hurts Year 5-10 Tomorrow/Today/Inflation", () => {
  const stimPol = {
    ...getPresetPolicy("status_quo"),
    money: "treasury_directed",
    transfers: 0.170,
  };
  const traj = run(BASELINE, stimPol, { horizon: 10 });

  for (const yr of [1, 2]) {
    assert.ok(traj.turns[yr].gdpHat > traj.sqTurns[yr].gdpHat, `Stimulus Y${yr} GDP should exceed SQ`);
    assert.ok(traj.turns[yr].todayMed > traj.sqTurns[yr].todayMed, `Stimulus Y${yr} Today should exceed SQ`);
  }
  for (const yr of [5, 7, 10]) {
    assert.ok(traj.turns[yr].tomorrow < traj.sqTurns[yr].tomorrow, `Stimulus Y${yr} Tomorrow should fall below SQ`);
    assert.ok(traj.turns[yr].inflationMkt > 0.08, `Stimulus Y${yr} inflation should exceed 8%`);
  }
  for (const yr of [7, 10]) {
    assert.ok(traj.turns[yr].todayMed < traj.sqTurns[yr].todayMed, `Stimulus Y${yr} Today should fall below SQ`);
    assert.ok(traj.turns[yr].gdpHat < traj.sqTurns[yr].gdpHat, `Stimulus Y${yr} GDP should fall below SQ`);
  }

  const austerityPol = {
    ...getPresetPolicy("status_quo"),
    transfers: 0.06,
    public_invest: 0.02,
    labor_tax: 0.36,
    corp_tax: 0.35,
  };
  const aust = run(BASELINE, austerityPol, { horizon: 5 });
  assert.ok(aust.turns[1].outputGap < -0.005, `Austerity Y1 outputGap should contract, got ${aust.turns[1].outputGap}`);
  assert.ok(aust.turns[1].gdpHat < aust.sqTurns[1].gdpHat, "Austerity Y1 GDP should dip below SQ");
});

test("Balanced channel (b): Barro public-investment cut to 2.0% hurts Year-15 GDP/hr and Tomorrow (SQ & Free Market)", () => {
  const cutSqPol = { ...getPresetPolicy("status_quo"), public_invest: 0.020 };
  const trajSq = run(BASELINE, cutSqPol, { horizon: 15 });
  const a15 = trajSq.turns[15];
  const s15 = trajSq.sqTurns[15];

  assert.ok(a15.kgHat < s15.kgHat, "Public capital intensity must fall");
  assert.ok(a15.gdpPerHourHat < s15.gdpPerHourHat, `Y15 GDP/hr ${a15.gdpPerHourHat} should be < SQ ${s15.gdpPerHourHat}`);
  assert.ok(a15.tomorrow < s15.tomorrow, `Y15 Tomorrow ${a15.tomorrow} should be < SQ ${s15.tomorrow}`);

  const fmBase = run(BASELINE, "free_market", { horizon: 15 }).turns[15];
  const fmCut = run(BASELINE, { ...getPresetPolicy("free_market"), public_invest: 0.020 }, { horizon: 15 }).turns[15];
  assert.ok(fmCut.gdpPerHourHat < fmBase.gdpPerHourHat, `FM cut Y15 GDP/hr ${fmCut.gdpPerHourHat} < FM ${fmBase.gdpPerHourHat}`);
  assert.ok(fmCut.tomorrow < fmBase.tomorrow, `FM cut Y15 Tomorrow ${fmCut.tomorrow} < FM ${fmBase.tomorrow}`);
});

test("Balanced channel (c): Honest Nordic Litmus Test passes cleanly at Year 10 with Sectoral Bargaining", () => {
  const traj = run(BASELINE, "nordic_model", { horizon: 10 });
  const nd = traj.turns[10];
  const sq = traj.sqTurns[10];

  assert.equal(PRESETS.nordic_model.policy.labour, "collective_bargaining");
  assert.ok(nd.todayQ1 > sq.todayQ1 * 1.18, `Nordic Q1 ratio ${(nd.todayQ1 / sq.todayQ1).toFixed(4)} must beat SQ strongly`);
  assert.equal(nd.shortage, 0, "Nordic market prices must have zero shortages");
  assert.ok(
    nd.gdpPerHourHat >= 0.98 * sq.gdpPerHourHat,
    `Nordic GDP/hr ratio ${(nd.gdpPerHourHat / sq.gdpPerHourHat).toFixed(4)} must be >= 0.98`,
  );
  assert.ok(
    nd.totalHoursHat < sq.totalHoursHat,
    `Nordic totalHoursHat ${nd.totalHoursHat} must be < SQ ${sq.totalHoursHat}`,
  );
});

test("Unclamped Laffer concavity and interior peaks inside literature corridors (static + dynamic)", () => {
  const baseRates = MACRO.baseline_2025.combined_rates;
  const bases = MACRO.baseline_2025.tax_bases_pct_gdp;

  function checkConcavePeak(fn, grid, corridor, name) {
    const vals = grid.map((x) => fn(x));
    let peakIdx = 0;
    for (let i = 1; i < vals.length; i++) {
      if (vals[i] > vals[peakIdx]) peakIdx = i;
    }
    const peakRate = grid[peakIdx];
    assert.ok(peakIdx > 0 && peakIdx < vals.length - 1, `${name} peak must be strictly interior`);
    assert.ok(
      peakRate >= corridor[0] && peakRate <= corridor[1],
      `${name} peak ${peakRate.toFixed(3)} outside [${corridor[0]}, ${corridor[1]}]`,
    );
    for (let i = 1; i < vals.length - 1; i++) {
      const d2 = vals[i + 1] - 2 * vals[i] + vals[i - 1];
      assert.ok(d2 < 0, `${name} non-concave at x=${grid[i].toFixed(2)}: d2=${d2}`);
    }
  }

  const rateGrid01 = Array.from({ length: 17 }, (_, i) => 0.05 + i * 0.05);
  const tariffGrid = Array.from({ length: 19 }, (_, i) => 0.05 + i * 0.05);

  checkConcavePeak((r) => laborRevenueUnclamped(r, baseRates, bases, P_VALS), rateGrid01, [0.50, 0.78], "labor_tax static");
  checkConcavePeak((r) => corpRevenueUnclamped(r, baseRates, bases, P_VALS), rateGrid01, [0.35, 0.65], "corp_tax static");
  checkConcavePeak((r) => tariffRevenueUnclamped(r, baseRates, bases, P_VALS), tariffGrid, [0.35, 0.75], "tariff_rate static");

  const ctx = createContext(BASELINE, PARAMS_V2);
  const sqPol = getPresetPolicy("status_quo");
  function runUnclampedYr10(pol) {
    let cur = createInitialState(BASELINE, pol, ctx).internal;
    let st = null;
    for (let t = 1; t <= 10; t++) {
      const res = step(cur, pol, ctx, t);
      cur = res.nextInternal;
      st = res.turnState;
    }
    return st;
  }

  const sweepPeak = (key, grid, revFn) => {
    let bestR = grid[0];
    let bestV = -Infinity;
    for (const r of grid) {
      const st = runUnclampedYr10({ ...sqPol, [key]: r });
      const val = revFn(r, st);
      if (val > bestV) {
        bestV = val;
        bestR = r;
      }
    }
    return bestR;
  };

  const dynLaborPeak = sweepPeak("labor_tax", [0.25, 0.45, 0.60, 0.70, 0.75, 0.85], (r, st) => {
    const keepRel = (1 - r) / (1 - baseRates.labor_tax);
    const etiLaborAvoid = Math.max(0, P_VALS.eti_labor_total - P_VALS.labor_ext_elas);
    return st.gdpHat * bases.labor_base * r * Math.pow(keepRel, etiLaborAvoid);
  });
  const dynCorpPeak = sweepPeak("corp_tax", [0.20, 0.35, 0.45, 0.50, 0.60, 0.75], (r, st) => {
    const keepRel = (1 - r) / (1 - baseRates.corp_tax);
    return st.gdpHat * bases.corp_base * r * Math.pow(keepRel, P_VALS.eti_corp);
  });
  const dynTariffPeak = sweepPeak("tariff_rate", [0.15, 0.35, 0.50, 0.55, 0.70, 0.90], (r, st) => {
    const pm = Math.pow((1 + r) / (1 + baseRates.tariff_rate), P_VALS.tariff_passthrough);
    return st.gdpHat * bases.goods_import_base * r * Math.pow(pm, -P_VALS.armington_sigma);
  });

  assert.ok(dynLaborPeak >= 0.50 && dynLaborPeak <= 0.78, `dynamic labor peak ${dynLaborPeak}`);
  assert.ok(dynCorpPeak >= 0.35 && dynCorpPeak <= 0.65, `dynamic corp peak ${dynCorpPeak}`);
  assert.ok(dynTariffPeak >= 0.35 && dynTariffPeak <= 0.75, `dynamic tariff peak ${dynTariffPeak}`);
});

test("Qualitative cross-regime orderings at Year 10 and Tariff Wall sectoral heterogeneity", () => {
  const fm = run(BASELINE, "free_market", { horizon: 10 }).turns[10];
  const sq = run(BASELINE, "status_quo", { horizon: 10 }).turns[10];
  const ss = run(BASELINE, "state_socialism", { horizon: 10 }).turns[10];
  const cm = run(BASELINE, "command_economy", { horizon: 10 }).turns[10];
  const twTraj = run(BASELINE, "tariff_wall", { horizon: 10 });
  const tw1 = twTraj.turns[1];
  const tw10 = twTraj.turns[10];
  const sq10 = twTraj.sqTurns[10];

  assert.ok(cm.shortage > ss.shortage && ss.shortage > sq.shortage && sq.shortage === 0,
    `shortage ordering failed: cm=${cm.shortage} ss=${ss.shortage} sq=${sq.shortage}`);
  assert.ok(ss.shortage >= 0.05, `State Socialism Y10 shortage ${ss.shortage} should be legible (>= 5%)`);
  assert.ok(cm.inflationMkt < P_VALS.infl_max - 1e-6, `Command Economy Y10 inflation ${cm.inflationMkt} must stay below infl_max clamp`);
  assert.ok(cm.debtGdp > 1.0, `Command Economy Y10 Debt/GDP ${cm.debtGdp} must stay above 100% under official-CPI accounting`);
  assert.ok(fm.gdpPerHourHat > ss.gdpPerHourHat && ss.gdpPerHourHat > cm.gdpPerHourHat,
    `gdpPerHour ordering failed: fm=${fm.gdpPerHourHat} ss=${ss.gdpPerHourHat} cm=${cm.gdpPerHourHat}`);
  assert.ok(fm.todayMed > ss.todayMed && ss.todayMed > cm.todayMed,
    `todayMed ordering failed: fm=${fm.todayMed} ss=${ss.todayMed} cm=${cm.todayMed}`);
  assert.ok(cm.todayMed < cm.paperMed, "Command shortages must push Today below Paper income");

  assert.equal(PRESETS.tariff_wall.policy.transfers, PRESETS.status_quo.policy.transfers);
  assert.equal(PRESETS.tariff_wall.policy.public_invest, PRESETS.status_quo.policy.public_invest);
  assert.ok(tw1.inflationMkt > 0.032, `Tariff wall Y1 4-quarter avg inflation ${(tw1.inflationMkt * 100).toFixed(2)}% > 3.2%`);
  assert.ok(tw1.pipeline.some((item) => item.id === "onshoring"), "Tariff wall Y1 must surface onshoring pipeline item");
  assert.ok(tw10.tradeTiltStrength < 0, "Tariff wall tradeTiltStrength must be negative");
  const agRel = tw10.sectorHats[SECTOR_INDEX.agriculture] / sq10.sectorHats[SECTOR_INDEX.agriculture];
  const mfgRel = tw10.sectorHats[SECTOR_INDEX.manufacturing] / sq10.sectorHats[SECTOR_INDEX.manufacturing];
  const govRel = tw10.sectorHats[SECTOR_INDEX.government] / sq10.sectorHats[SECTOR_INDEX.government];
  assert.ok(agRel < govRel && mfgRel < govRel, `Ag (${agRel}) & Mfg (${mfgRel}) must lose more under Tariff Wall than Gov (${govRel})`);
});

test("Dead-key guardrail: 100% of PARAMS_V3 keys are used in sim engine/regional/baseline/federalism/shocks/events or CIVICS", () => {
  const simRelPaths = [
    "web/js/sim/mechanisms.js",
    "web/js/sim/engine.js",
    "web/js/sim/regional.js",
    "web/js/sim/baseline.js",
    "web/js/sim/shocks.js",
    "web/js/sim/events.js",
    "web/js/sim/federalism.js",
  ];
  const simCode = simRelPaths
    .filter((rel) => fs.existsSync(path.join(ROOT, rel)))
    .map((rel) => readSrc(rel))
    .join("\n");

  const civicKeys = new Set();
  for (const col of Object.values(CIVICS)) {
    for (const opt of col.options) {
      for (const [prop, val] of Object.entries(opt)) {
        if (prop.endsWith("Key")) civicKeys.add(val);
      }
    }
  }

  const unused = [];
  for (const key of Object.keys(PARAMS_V3)) {
    const re = new RegExp(`\\b${key}\\b`);
    if (!civicKeys.has(key) && !re.test(simCode)) {
      unused.push(key);
    }
  }
  assert.deepEqual(unused, [], `Unused PARAMS_V3 keys detected: ${unused.join(", ")}`);
});

test("Mid-run policy reform, presets.js helpers, and Model Book single-source-of-truth coverage (PARAMS_V2)", () => {
  const schedule = makeSchedule("command_economy", [{ turn: 6, policy: "free_market" }]);
  assert.equal(detectPresetId(schedule), "custom");
  assert.equal(detectPresetId("nordic_model"), "custom");
  assert.equal(detectPresetId(getPresetPolicy("nordic_model")), "nordic_model");
  assert.equal(detectPresetId(makeSchedule("nordic_model")), "nordic_model");
  assert.equal(policyAtTurn(schedule, 3).ownership, "command");
  assert.equal(policyAtTurn(schedule, 6).ownership, "private");
  assert.equal(policyAtTurn(schedule, 6).labour, "flexible_market");

  const diffs = policyDiffFromBaseline(getPresetPolicy("nordic_model"));
  assert.ok(diffs.length >= 7, "Nordic should differ from Status Quo across >= 7 controls incl. labour");
  assert.deepEqual(validatePolicy(clampAndSnapPolicy({ labor_tax: 0.99, ownership: "bogus", labour: "bogus" })), []);

  const traj = run(BASELINE, schedule, { horizon: 10 });
  assert.equal(traj.presetId, "custom");
  assert.ok(traj.turns[10].shortage === 0, "Lifting price controls at T6 must eliminate shortages");
  assert.ok(traj.turns[10].repressedGap < traj.turns[5].repressedGap, "Repressed gap must unwind after T6 reform");
  assert.ok(traj.turns[6].pipeline.some((item) => item.id === "price_clearing"), "T6 pipeline should surface price controls unwinding");

  for (let t = 0; t <= 10; t++) {
    const resid = Math.abs(sumWaterfall(traj.turns[t].waterfallVsSq) - Math.log(traj.turns[t].gdpHat / traj.sqTurns[t].gdpHat));
    assert.ok(resid < 1e-12, `Mid-run reform T${t} waterfall residual ${resid}`);
  }

  // Model Book coverage, dynamic interpolation with custom dials, provenance & disclosures
  const sections = buildModelBook(PARAMS_V2);
  assert.ok(Array.isArray(sections));
  assert.ok(Array.isArray(sections.disclosures) && sections.disclosures.length >= 7);
  assert.equal(sections.disclosures.length, MODEL_DISCLOSURES.length);

  const ownSec = sections.find((s) => s.id === "ownership");
  assert.ok(ownSec.summary.includes("2.2-year half-life"), `ownership prose should interpolate soe_halflife_yr=2.2: ${ownSec.summary}`);
  const regSec = sections.find((s) => s.id === "regional");
  assert.ok(regSec && regSec.equations.length >= 4 && regSec.params.length === 12, "regional section must document all 12 regional params");
  const labSec = sections.find((s) => s.id === "labor");
  assert.equal(labSec.civics, CIVICS.labour, "labor section should attach CIVICS.labour");

  const customParams = withOverrides({ labor_supply_total: 0.48, armington_sigma: 4.2, soe_quad: 0.36 });
  const customBook = buildModelBook(customParams);
  assert.ok(customBook.find((s) => s.id === "labor").summary.includes("0.48"));
  assert.ok(customBook.find((s) => s.id === "trade").summary.includes("4.2"));
  assert.ok(customBook.find((s) => s.id === "ownership").summary.includes("0.36"));

  const seen = new Set();
  for (const sec of sections) {
    assert.ok(sec.title.length > 0);
    assert.ok(sec.summary.length > 0);
    assert.ok(sec.equations.length > 0, `section ${sec.id} should document its equations`);
    for (const entry of sec.params) {
      assert.ok(!seen.has(entry.key), `duplicate param ${entry.key} in Model Book`);
      seen.add(entry.key);
      assert.equal(entry.value, PARAMS_V2[entry.key].value);
      assert.equal(entry.basis, PARAMS_V2[entry.key].basis);
    }
  }
  assert.equal(seen.size, Object.keys(PARAMS_V3).length, "Model Book must include 100% of PARAMS_V3");
  const prov = summarizeProvenance(PARAMS_V3);
  assert.equal(prov.total, Object.keys(PARAMS_V3).length);
  const citedKeys = Object.entries(PARAMS_V3).filter(([, s]) => s.basis === "cited").map(([k]) => k).sort();
  assert.deepEqual(citedKeys, ["debt_yield_slope", "taylor_pi_indep", "taylor_y_indep"]);
  assert.equal(prov.cited, 3);
  assert.ok(prov.assumption >= 50, `expected v0.5 stylized scalars tagged assumption, got ${prov.assumption}`);
  assert.equal(prov.cited + prov.calibrated + prov.assumption, prov.total);

  // Wave 3C S5/S6 provenance & 14-dial checks
  for (const k of [
    "shock_ai_soe_elas", "shock_ai_lab_pen", "shock_ai_corp_elas",
    "shock_energy_pc_amp", "shock_sc_armington_cut", "shock_credit_spread_pass",
    "fed_cap_tax_elas", "fed_cap_pub_offset", "housing_omega_byright", "evt_infl_on",
  ]) {
    assert.equal(PARAMS_V3[k].basis, "assumption", `${k} must be tagged basis: "assumption"`);
  }
  for (const k of ["fed_cap_tax_elas", "fed_cap_pub_offset", "fed_cap_mob_base"]) {
    assert.ok(PARAMS_V3[k].cite.includes("REStud 86(1)"), `${k} must cite Fajgelbaum et al. (2019), REStud 86(1)`);
    assert.equal(PARAMS_V3[k].cite.includes("QJE 134(1)"), false);
  }
  assert.equal(PARAMS_V3.evt_infl_on.cite.includes("Taylor"), false, "evt_infl_on must not cite Taylor (1993)");
  assert.equal(MODEL_BOOK_DIALS.length, 14);
  const fpDial = MODEL_BOOK_DIALS.find((d) => d.code === "fp");
  const aiDial = MODEL_BOOK_DIALS.find((d) => d.code === "ai");
  assert.ok(fpDial && fpDial.key === "fed_cap_pub_offset" && fpDial.min === 0 && fpDial.max === 1 && fpDial.step === 0.05);
  assert.ok(aiDial && aiDial.key === "shock_ai_soe_elas" && aiDial.min === 0 && aiDial.max === 1.5 && aiDial.step === 0.05);
  for (const d of MODEL_BOOK_DIALS) {
    const spec = PARAMS_V3[d.key];
    assert.ok(d.min >= spec.range[0] - 1e-12 && d.max <= spec.range[1] + 1e-12, `dial ${d.code} outside PARAMS_V3 range`);
    const defStep = (d.defaultValue - d.min) / d.step;
    assert.ok(Math.abs(defStep - Math.round(defStep)) < 1e-9, `dial ${d.code} default ${d.defaultValue} not on step grid`);
  }

  // Neutral copy check across params.js, book.js, and council.js
  for (const rel of ["web/js/sim/params.js", "web/js/sim/book.js", "web/js/sim/council.js"]) {
    const txt = readSrc(rel);
    for (const banned of BANNED_COPY) {
      assert.ok(!banned.test(txt), `${rel} contains disallowed phrase matching ${banned}`);
    }
  }
});

test("Exact 4-pillar Shapley attribution (< 1e-12 telescoping additivity & < 20 ms runtime)", () => {
  // Warm up JIT once
  computeShapleyAttribution(BASELINE, "nordic_model", { horizon: 10 });

  // 1. Pure Status Quo short-circuits with exact 0 across all turns
  const sqRes = computeShapleyAttribution(BASELINE, "status_quo", { horizon: 10 });
  assert.equal(sqRes.isStatusQuo, true);
  assert.equal(sqRes.maxResidual, 0);
  for (const t of [0, 1, 5, 10]) {
    for (const p of SHAPLEY_PILLARS) {
      for (const m of SHAPLEY_METRICS) {
        assert.equal(sqRes.turns[t].pillars[p][m], 0);
      }
    }
  }

  // 2. All 6 presets + a mid-run reform schedule at turns 1, 5, 10
  const cases = [
    ...Object.keys(PRESETS).map((id) => ({ name: id, sched: id })),
    { name: "midrun_reform", sched: makeSchedule("command_economy", [{ turn: 5, policy: "nordic_model" }]) },
  ];

  for (const { name, sched } of cases) {
    const traj = run(BASELINE, sched, { horizon: 10 });
    const t0 = performance.now();
    const shap = computeShapleyAttribution(BASELINE, sched, { horizon: 10, trajectory: traj });
    const elapsedMs = performance.now() - t0;

    assert.ok(elapsedMs < 20.0, `Shapley(${name}) took ${elapsedMs.toFixed(2)} ms (budget < 20 ms)`);
    assert.ok(shap.maxResidual < 1e-12, `Shapley(${name}) maxResidual=${shap.maxResidual}`);

    for (const turn of [1, 5, 10]) {
      const entry = shap.atTurn(turn);
      const st = traj.turns[turn];
      const sq = traj.sqTurns[turn];
      const expectedTotals = {
        gdpVsSq: st.gdpHat / sq.gdpHat - 1,
        todayMedVsSq: st.todayMed / sq.todayMed - 1,
        todayQ1VsSq: st.todayQ1 / sq.todayQ1 - 1,
        tomorrowVsSq: st.tomorrow / sq.tomorrow - 1,
      };
      for (const m of SHAPLEY_METRICS) {
        assert.ok(
          Math.abs(entry.totals[m] - expectedTotals[m]) < 1e-12,
          `Shapley(${name}) T${turn}.${m} total mismatch`,
        );
        const sumPhi = SHAPLEY_PILLARS.reduce((s, p) => s + entry.pillars[p][m], 0);
        assert.ok(
          Math.abs(sumPhi - entry.totals[m]) < 1e-12,
          `Shapley(${name}) T${turn}.${m} telescoping residual ${Math.abs(sumPhi - entry.totals[m])}`,
        );
      }
    }
  }

  // 3. Tariff Wall attributes 100% to trade pillar and 0 to taxes/spending/civics
  const twShap = computeShapleyAttribution(BASELINE, "tariff_wall", { horizon: 10 });
  const tw10 = twShap.atTurn(10);
  assert.equal(tw10.pillars.taxes.gdpVsSq, 0);
  assert.equal(tw10.pillars.spending.gdpVsSq, 0);
  assert.equal(tw10.pillars.civics.gdpVsSq, 0);
  assert.ok(Math.abs(tw10.pillars.trade.gdpVsSq - tw10.totals.gdpVsSq) < 1e-12);

  // 4. Custom Model Book overrides flow consistently across all 16 coalitions
  const customP = withOverrides({ armington_sigma: 4.5, labor_supply_total: 0.50, soe_quad: 0.40 });
  const customShap = computeShapleyAttribution(BASELINE, "nordic_model", { horizon: 10, params: customP });
  assert.ok(customShap.maxResidual < 1e-12, `custom rules Shapley maxResidual=${customShap.maxResidual}`);
});

test("Council advisor one-liners map to real advisor IDs, enforce 1 line/advisor, use log pts, and use neutral copy", () => {
  const validIds = new Set(Object.keys(COUNCIL_ADVISORS));
  let sawLogPts = false;
  for (const id of Object.keys(PRESETS)) {
    const traj = run(BASELINE, id, { horizon: 10 });
    for (const turn of [0, 1, 10]) {
      const lines = buildCouncilLines(traj.turns[turn], traj.sqTurns[turn], null);
      assert.ok(lines.length >= 1 && lines.length <= 3, `${id} T${turn} council count=${lines.length}`);
      const seenAdv = new Set();
      for (const line of lines) {
        assert.ok(validIds.has(line.advisorId), `invalid advisorId "${line.advisorId}"`);
        assert.ok(!seenAdv.has(line.advisorId), `duplicate advisorId "${line.advisorId}" in ${id} T${turn}`);
        seenAdv.add(line.advisorId);
        assert.ok(typeof line.role === "string" && line.role.length > 0);
        assert.ok(typeof line.text === "string" && line.text.length > 10);
        assert.equal(line.text.includes("% log"), false, `council line must use log pts, not % log: ${line.text}`);
        assert.equal(line.text.includes("residents across 524 metros"), false, `council line must not conflate US pop with 524 metros: ${line.text}`);
        if (line.text.includes("log pts")) sawLogPts = true;
        if (turn === 0 && line.advisorId === "people") {
          assert.ok(line.text.includes("U.S. residents"), `Turn-0 people line should say U.S. residents: ${line.text}`);
        }
        for (const banned of BANNED_COPY) {
          assert.ok(!banned.test(line.text), `council line for ${id} T${turn} failed neutral check: ${line.text}`);
        }
      }
    }
  }
  assert.ok(sawLogPts, "expected active-regime council lines to report log pts");
});

test("Wave 3 provenance & credibility fixes (B1, S1, S3, S4, S6): JEEA cite, Labour disclosures/labels, fail-closed rulesSig", () => {
  // B1: debt_yield_slope cites Laubach (2009), JEEA 7(4) — never RESTAT
  assert.ok(PARAMS_V2.debt_yield_slope.cite.includes("JEEA 7(4)"), `unexpected cite: ${PARAMS_V2.debt_yield_slope.cite}`);
  assert.equal(PARAMS_V2.debt_yield_slope.cite.includes("RESTAT"), false);

  // S1: Labour-civic citations clearly labeled as stylized calibration; labour_civic disclosure present
  for (const key of [
    "lab_omega_bargain", "lab_omega_rigid",
    "lab_nairu_bargain", "lab_nairu_rigid",
    "lab_comp_bargain", "lab_comp_rigid",
  ]) {
    assert.ok(
      PARAMS_V2[key].cite.startsWith("Stylized calibration; direction per "),
      `${key} cite should use stylized wording: ${PARAMS_V2[key].cite}`,
    );
  }
  assert.ok(MODEL_DISCLOSURES.some((d) => d.id === "labour_civic"), "missing labour_civic disclosure");

  // S3: Command Economy ceiling disclosures mention both pc_gap_max and gap_max
  const pcDisc = MODEL_DISCLOSURES.find((d) => d.id === "price_controls");
  assert.ok(pcDisc && pcDisc.text.includes("pc_gap_max") && pcDisc.text.includes("gap_max"));

  // S4: Neutral CIVICS.labour labels while keeping IDs & order unchanged
  assert.deepEqual(
    CIVICS.labour.options.map((o) => [o.id, o.label]),
    [
      ["flexible_market", "At-Will Market"],
      ["collective_bargaining", "Sectoral Bargaining"],
      ["rigid_mandates", "Strict Job Protection"],
    ],
  );

  // S6: createSimView throws TypeError on non-string rulesSig and never coerces omitted rulesSig to ""
  assert.throws(() => createSimView({ rev: 1, rulesSig: null }), TypeError);
  assert.throws(() => createSimView({ rev: 1, rulesSig: 123 }), TypeError);
  assert.throws(() => createSimView({ rev: 1, rulesSig: {} }), TypeError);
  const omitted = createSimView({ rev: 1 });
  assert.equal(omitted.rulesSig, undefined);
  const explicitDefault = createSimView({ rev: 1, rulesSig: "" });
  assert.equal(explicitDefault.rulesSig, "");
  assert.equal(explicitDefault.rulesCount, 0);
  const explicitCustom = createSimView({ rev: 1, rulesSig: "as5.ls0" });
  assert.equal(explicitCustom.rulesSig, "as5.ls0");
  assert.equal(explicitCustom.rulesCount, 2);
});

test("200-corner extreme Model Book dial fuzzing produces zero NaN/negative stocks and exact identities", () => {
  let seed = 0x9e3779b9;
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0x100000000;
  };
  const presetIds = Object.keys(PRESETS);

  for (let c = 0; c < 200; c++) {
    const overrides = {};
    for (const d of MODEL_BOOK_DIALS) {
      if (c === 0) {
        overrides[d.key] = d.min;
      } else if (c === 1) {
        overrides[d.key] = d.max;
      } else if (c < 100) {
        // Random extreme corners
        overrides[d.key] = rand() < 0.5 ? d.min : d.max;
      } else {
        // Random step inside [0, maxStep]
        const st = Math.floor(rand() * (d.maxStep + 1));
        overrides[d.key] = Math.round(Math.min(d.max, d.min + st * d.step) * 1e6) / 1e6;
      }
    }
    const sig = formatRulesSig(overrides);
    const parsed = parseRulesSig(sig);
    assert.ok(parsed !== null, `case ${c}: parseRulesSig("${sig}") failed`);
    assert.equal(formatRulesSig(parsed), sig, `case ${c}: rulesSig round-trip failed`);

    const regP = withOverrides(parsed);
    const pid = presetIds[c % presetIds.length];
    const traj = run(BASELINE, pid, { horizon: 10, params: regP });

    // Status Quo run under custom dials must stay identical between active & sqTurns
    if (pid === "status_quo") {
      assert.equal(traj.turns[10].gdpHat, traj.sqTurns[10].gdpHat);
    }

    for (let t = 0; t <= 10; t++) {
      const s = traj.turns[t];
      const sq = traj.sqTurns[t];
      for (const f of ["gdp", "gdpPot", "gdpHat", "population", "employed", "hoursHat", "totalHoursHat", "gdpPerHourHat", "tomorrow", "kpHat", "kgHat"]) {
        assert.ok(Number.isFinite(s[f]) && s[f] > 0, `dial case ${c} (${pid}) T${t} ${f}=${s[f]}`);
      }
      for (const f of ["todayMed", "todayQ1", "paperMed", "debtGdp", "shortage", "repressedGap"]) {
        assert.ok(Number.isFinite(s[f]) && s[f] >= 0, `dial case ${c} (${pid}) T${t} ${f}=${s[f]}`);
      }
      assert.ok(s.shortage <= 1 + 1e-12);
      assert.ok(Math.abs(s.gdpHat - s.gdpPerHourHat * s.totalHoursHat) < 1e-12);
      assert.ok(Math.abs(sumWaterfall(s.waterfallVsSq) - Math.log(s.gdpHat / sq.gdpHat)) < 1e-12);
    }
  }
});

test("200-case deterministic policy fuzz torture test over 20 turns (< 5 ms/run, zero NaN/negative stocks)", () => {
  let seed = 0x5eed1234;
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0x100000000;
  };
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const ownOpts = CIVICS.ownership.options.map((o) => o.id);
  const pcOpts = CIVICS.prices.options.map((o) => o.id);
  const monOpts = CIVICS.money.options.map((o) => o.id);
  const labOpts = CIVICS.labour.options.map((o) => o.id);
  const housOpts = CIVICS.housing.options.map((o) => o.id);

  function randomPolicy(extreme) {
    const pol = {
      ownership: pick(ownOpts),
      prices: pick(pcOpts),
      money: pick(monOpts),
      labour: pick(labOpts),
      housing: pick(housOpts),
    };
    for (const s of SLIDERS) {
      const u = extreme ? (rand() < 0.5 ? 0 : 1) : rand();
      const raw = s.min + u * (s.max - s.min);
      const steps = Math.round((raw - s.min) / s.step);
      pol[s.key] = Number(Math.min(s.max, Math.max(s.min, s.min + steps * s.step)).toFixed(6));
    }
    return pol;
  }

  run(BASELINE, "command_economy", { horizon: 20 });

  const CASES = 200;
  let sampleSchedule = null;
  let sampleFirstRun = null;

  const tStart = performance.now();
  for (let c = 0; c < CASES; c++) {
    const extreme = c < 40;
    const pol0 = randomPolicy(extreme);
    const schedule = c % 3 === 0
      ? makeSchedule(pol0, [{ turn: 1 + Math.floor(rand() * 15), policy: randomPolicy(extreme) }])
      : makeSchedule(pol0);
    const traj = run(BASELINE, schedule, { horizon: 20 });

    if (c === 0) {
      sampleSchedule = schedule;
      sampleFirstRun = traj;
    }

    for (let t = 0; t <= 20; t++) {
      const s = traj.turns[t];
      const sq = traj.sqTurns[t];
      for (const field of [
        "gdp", "gdpPot", "gdpHat", "population", "popHat", "employed",
        "hoursHat", "totalHoursHat", "gdpPerHourHat", "tomorrow", "kpHat", "kgHat",
      ]) {
        assert.ok(Number.isFinite(s[field]) && s[field] > 0, `case ${c} T${t} ${field}=${s[field]}`);
      }
      for (const field of ["todayMed", "todayQ1", "paperMed", "debtGdp", "shortage", "repressedGap"]) {
        assert.ok(Number.isFinite(s[field]) && s[field] >= 0, `case ${c} T${t} ${field}=${s[field]}`);
      }
      assert.ok(s.shortage <= 1 + 1e-12, `case ${c} T${t} shortage=${s.shortage}`);
      assert.ok(s.unemployment >= P_VALS.unemp_floor - 1e-12 && s.unemployment <= P_VALS.unemp_cap + 1e-12);
      assert.ok(Number.isFinite(s.inflationMkt) && Number.isFinite(s.deficitGdp));
      assert.ok(Math.abs(s.gdpHat - s.gdpPerHourHat * s.totalHoursHat) < 1e-12, `case ${c} T${t} product identity`);
      const wfErr = Math.abs(sumWaterfall(s.waterfallVsSq) - Math.log(s.gdpHat / sq.gdpHat));
      assert.ok(wfErr < 1e-12, `case ${c} T${t} waterfall residual ${wfErr}`);
    }
  }
  const elapsedMs = performance.now() - tStart;
  const avgMs = elapsedMs / CASES;

  const rerun = run(BASELINE, sampleSchedule, { horizon: 20 });
  assert.equal(rerun.turns[20].gdp, sampleFirstRun.turns[20].gdp);
  assert.equal(rerun.turns[20].todayMed, sampleFirstRun.turns[20].todayMed);
  assert.equal(rerun.turns[20].tomorrow, sampleFirstRun.turns[20].tomorrow);
  assert.equal(rerun.turns[20].debtGdp, sampleFirstRun.turns[20].debtGdp);

  assert.ok(avgMs < 5.0, `20-turn average runtime ${avgMs.toFixed(3)} ms exceeds 5 ms budget`);
});

test("v0.5 Housing civic comparative statics, waitlist clearance on repeal, and < 1e-12 waterfall identity", () => {
  const sqBase = getPresetPolicy("status_quo");
  const runs = {};
  for (const h of HOUSING_OPTIONS) {
    runs[h] = run(BASELINE, { ...sqBase, housing: h }, { horizon: 10 });
  }

  const br10 = runs.by_right_abundance.turns[10];
  const sq10 = runs.status_quo_zoning.turns[10];
  const ex10 = runs.exclusionary_zoning.turns[10];
  const fr10 = runs.rent_freeze_alloc.turns[10];

  assert.ok(
    br10.gdpHat > sq10.gdpHat && sq10.gdpHat > ex10.gdpHat && ex10.gdpHat > fr10.gdpHat,
    `Housing GDP ordering failed: br=${br10.gdpHat} sq=${sq10.gdpHat} ex=${ex10.gdpHat} fr=${fr10.gdpHat}`,
  );
  assert.ok(
    br10.todayMed > sq10.todayMed && sq10.todayMed > ex10.todayMed && br10.todayMed > fr10.todayMed,
    `Housing Today ordering failed: br=${br10.todayMed} sq=${sq10.todayMed} ex=${ex10.todayMed} fr=${fr10.todayMed}`,
  );
  assert.ok(
    br10.todayQ1 > sq10.todayQ1 && sq10.todayQ1 > ex10.todayQ1 && br10.todayQ1 > fr10.todayQ1,
    `Housing Q1 ordering failed: br=${br10.todayQ1} sq=${sq10.todayQ1} ex=${ex10.todayQ1} fr=${fr10.todayQ1}`,
  );
  assert.ok(
    br10.rentBurden < sq10.rentBurden && sq10.rentBurden < ex10.rentBurden,
    `Housing rentBurden ordering failed: br=${br10.rentBurden} sq=${sq10.rentBurden} ex=${ex10.rentBurden}`,
  );

  // Rent Freeze generates measurable housing waitlist shortages while market-clearing zoning stays at 0
  assert.equal(br10.shortage, 0);
  assert.equal(sq10.shortage, 0);
  assert.equal(ex10.shortage, 0);
  assert.ok(fr10.housingShortage > 0.06, `rent_freeze_alloc Y10 housingShortage=${fr10.housingShortage} > 0.06`);
  assert.ok(fr10.shortage > 0.06, `rent_freeze_alloc Y10 shortage=${fr10.shortage} > 0.06`);
  assert.ok(fr10.todayMed < fr10.paperMed, "rent_freeze_alloc shortages must push Today below Paper income");

  // Repealing rent_freeze_alloc clears waitlists cleanly
  const repealSched = makeSchedule({ ...sqBase, housing: "rent_freeze_alloc" }, [
    { turn: 6, patch: { housing: "by_right_abundance" } },
  ]);
  const repealTraj = run(BASELINE, repealSched, { horizon: 10 });
  assert.ok(repealTraj.turns[5].housingShortage > 0.05);
  assert.equal(repealTraj.turns[6].housingShortage, 0);
  assert.equal(repealTraj.turns[10].shortage, 0);

  // Exact < 1e-12 8-bar waterfall identity across every turn for all 4 housing options
  for (const h of HOUSING_OPTIONS) {
    const traj = runs[h];
    for (let t = 0; t <= 10; t++) {
      const st = traj.turns[t];
      const sq = traj.sqTurns[t];
      const err = Math.abs(sumWaterfall(st.waterfallVsSq) - Math.log(st.gdpHat / sq.gdpHat));
      assert.ok(err < 1e-12, `housing ${h} T${t} waterfall residual=${err}`);
    }
  }
});

test("v0.5 External Macro Shocks: envelopes, institutional interactions, shared-world < 1e-12 waterfall & sqNoShockTurns", () => {
  // 1. Envelope shape & normalization
  assert.deepEqual(normalizeShock(null), { id: "none", onset: 0, onsetTurn: 0 });
  assert.deepEqual(normalizeShock("en"), { id: "energy_shock", onset: 2, onsetTurn: 2 });
  assert.deepEqual(normalizeShock({ id: "ai_boom", onsetTurn: 4 }), { id: "ai_boom", onset: 4, onsetTurn: 4 });
  assert.equal(computeShockEnvelope(SHOCK_PROFILES.none, 5, 2), 0);
  assert.equal(computeShockEnvelope(SHOCK_PROFILES.energy_shock, 4, 2), 0, "before onset quarter 5 must be 0");
  assert.equal(computeShockEnvelope(SHOCK_PROFILES.energy_shock, 5, 2), 0.5, "ramp q1 of 2");
  assert.equal(computeShockEnvelope(SHOCK_PROFILES.energy_shock, 6, 2), 1, "peak onset");
  assert.equal(computeShockEnvelope(SHOCK_PROFILES.energy_shock, 100, 2), 0, "after tail must return to 0");
  assert.equal(evalShockAtQuarter("none", 8, PARAMS_V3).envelope, 0);

  // 2. Energy shock + price caps endogenously amplifies shortages; lifts mining under Status Quo
  const sqNoShock = run(BASELINE, "status_quo", { horizon: 10 });
  const sqEnergy = run(BASELINE, "status_quo", { horizon: 10, shock: { id: "energy_shock", onset: 2 } });
  assert.ok(sqEnergy.turns[2].inflationMkt > sqNoShock.turns[2].inflationMkt + 0.01, "energy shock lifts Y2 CPI");
  const mineRel = sqEnergy.turns[3].sectorHats[SECTOR_INDEX.mining] / sqNoShock.turns[3].sectorHats[SECTOR_INDEX.mining];
  const utilRel = sqEnergy.turns[3].sectorHats[SECTOR_INDEX.utilities] / sqNoShock.turns[3].sectorHats[SECTOR_INDEX.utilities];
  assert.ok(mineRel > utilRel, `energy shock mining (${mineRel}) must outperform utilities (${utilRel})`);

  const capPol = { ...getPresetPolicy("status_quo"), prices: "targeted_caps" };
  const capNoShock = run(BASELINE, capPol, { horizon: 10 });
  const capEnergy = run(BASELINE, capPol, { horizon: 10, shock: { id: "energy_shock", onset: 2 } });
  assert.ok(
    capEnergy.turns[3].shortage > capNoShock.turns[3].shortage,
    `energy shock + targeted_caps must amplify shortage (${capEnergy.turns[3].shortage} > ${capNoShock.turns[3].shortage})`,
  );

  // 3. AI boom amplifies flexible free_market strictly more than command_economy
  const fmNo = run(BASELINE, "free_market", { horizon: 10 });
  const fmAi = run(BASELINE, "free_market", { horizon: 10, shock: { id: "ai_boom", onset: 2 } });
  const cmNo = run(BASELINE, "command_economy", { horizon: 10 });
  const cmAi = run(BASELINE, "command_economy", { horizon: 10, shock: { id: "ai_boom", onset: 2 } });
  const fmGain = fmAi.turns[10].gdpHat / fmNo.turns[10].gdpHat - 1;
  const cmGain = cmAi.turns[10].gdpHat / cmNo.turns[10].gdpHat - 1;
  assert.ok(fmGain > 0.04, `AI boom free_market Y10 gain=${fmGain}`);
  assert.ok(fmGain > cmGain * 2, `AI boom must reward free_market (${fmGain}) far more than command_economy (${cmGain})`);
  const infoRel = fmAi.turns[6].sectorHats[SECTOR_INDEX.information] / fmNo.turns[6].sectorHats[SECTOR_INDEX.information];
  const agRelAi = fmAi.turns[6].sectorHats[SECTOR_INDEX.agriculture] / fmNo.turns[6].sectorHats[SECTOR_INDEX.agriculture];
  assert.ok(infoRel > agRelAi, `AI boom tilts toward information (${infoRel}) vs agriculture (${agRelAi})`);

  // 4. Credit crunch pushes outputGap < 0 and hits construction/finance
  const sqCredit = run(BASELINE, "status_quo", { horizon: 10, shock: { id: "credit_crunch", onset: 2 } });
  assert.ok(sqCredit.turns[2].outputGap < -0.015, `credit_crunch Y2 outputGap=${sqCredit.turns[2].outputGap} < -0.015`);
  assert.ok(sqCredit.turns[3].gdpHat < sqNoShock.turns[3].gdpHat, "credit_crunch lowers Y3 GDP below no-shock SQ");

  // 5. Supply-chain disruption hits import-intensive manufacturing harder than government
  const sqSupply = run(BASELINE, "status_quo", { horizon: 10, shock: { id: "supply_chain", onset: 2 } });
  assert.ok(sqSupply.turns[2].inflationMkt > sqNoShock.turns[2].inflationMkt, "supply_chain raises Y2 CPI");
  assert.ok(sqSupply.turns[2].tradeOmega < sqNoShock.turns[2].tradeOmega, "supply_chain lowers Y2 tradeOmega");
  const mfgRelSc = sqSupply.turns[2].sectorHats[SECTOR_INDEX.manufacturing] / sqNoShock.turns[2].sectorHats[SECTOR_INDEX.manufacturing];
  const govRelSc = sqSupply.turns[2].sectorHats[SECTOR_INDEX.government] / sqNoShock.turns[2].sectorHats[SECTOR_INDEX.government];
  assert.ok(mfgRelSc < govRelSc, `supply_chain hits manufacturing (${mfgRelSc}) harder than government (${govRelSc})`);

  // 6. Shared-world invariant: < 1e-12 8-bar waterfall & sqNoShockTurns under ALL 5 shocks
  for (const shockId of SHOCK_IDS) {
    const shockSpec = shockId === "none" ? null : { id: shockId, onset: 2 };
    for (const presetId of ["status_quo", "free_market", "nordic_model", "command_economy"]) {
      const traj = run(BASELINE, presetId, { horizon: 10, shock: shockSpec });
      assert.equal(traj.sqNoShockTurns.length, 11);
      if (shockId !== "none") {
        assert.equal(traj.sqTurns[1].gdpHat, traj.sqNoShockTurns[1].gdpHat, `${shockId} pre-onset SQ matches no-shock`);
        assert.notEqual(traj.sqTurns[3].gdpHat, traj.sqNoShockTurns[3].gdpHat, `${shockId} post-onset SQ differs from no-shock`);
      }
      for (let t = 0; t <= 10; t++) {
        const st = traj.turns[t];
        const sq = traj.sqTurns[t];
        if (presetId === "status_quo") {
          assert.equal(st.gdpHat, sq.gdpHat, `${shockId} SQ turns must equal sqTurns at T${t}`);
        }
        const err = Math.abs(sumWaterfall(st.waterfallVsSq) - Math.log(st.gdpHat / sq.gdpHat));
        assert.ok(err < 1e-12, `shock=${shockId} preset=${presetId} T${t} waterfall residual=${err}`);
      }
    }
  }
});

test("v0.5 Federalism stateAgg national incentive pass keeps federal Treasury isolated and waterfall < 1e-12", () => {
  const zeroAgg = {
    dTaxLabor: 0, dTaxCorp: 0, dTaxCons: 0,
    dHousingOmega: 0, dHousingShelter: 0, dHousingSup: 0, dHousingShortage: 0, dHousingLock: 0,
    dLabourOmega: 0, dNairu: 0, dWageComp: 0, overriddenCount: 0,
  };
  const baseRun = run(BASELINE, "status_quo", { horizon: 10 });
  const zeroRun = run(BASELINE, "status_quo", { horizon: 10, stateAgg: zeroAgg });
  assert.equal(zeroRun.turns[10].gdpHat, baseRun.turns[10].gdpHat, "all-zero stateAgg must match null bit-for-bit");

  const taxCutAgg = {
    ...zeroAgg,
    dTaxLabor: -0.015,
    dTaxCorp: -0.012,
    dTaxCons: -0.004,
    dHousingOmega: 0.006,
    dHousingShelter: -0.009,
    overriddenCount: 3,
  };
  const fedRun = run(BASELINE, "status_quo", { horizon: 10, stateAgg: taxCutAgg });
  assert.ok(fedRun.turns[10].gdpHat > fedRun.sqTurns[10].gdpHat, "pro-growth stateAgg lifts national GDP above uniform SQ");
  assert.equal(fedRun.sqTurns[10].gdpHat, baseRun.turns[10].gdpHat, "sqTurns must remain strictly uniform");
  assert.equal(
    fedRun.turns[10].revenuesGdp,
    fedRun.sqTurns[10].revenuesGdp,
    "state tax overrides must not alter strictly federal revenuesGdp share",
  );
  for (let t = 0; t <= 10; t++) {
    const err = Math.abs(sumWaterfall(fedRun.turns[t].waterfallVsSq) - Math.log(fedRun.turns[t].gdpHat / fedRun.sqTurns[t].gdpHat));
    assert.ok(err < 1e-12, `stateAgg T${t} waterfall residual=${err}`);
  }
});

test("v0.5 Deterministic Threshold Crisis Events: zero false positives on SQ/FM/ND/TW, hysteresis & scrub safety", () => {
  // 1. Zero crisis events fire on status_quo, free_market, nordic_model, tariff_wall (default rules, no shock, 10 yr)
  for (const id of ["status_quo", "free_market", "nordic_model", "tariff_wall"]) {
    const traj = run(BASELINE, id, { horizon: 10 });
    assert.equal(traj.events.all.length, 0, `${id} must fire 0 crisis events over t=0..10, got: ${JSON.stringify(traj.events.all)}`);
    assert.deepEqual(eventsUpTo(traj.events, 10), []);
  }

  // 2. Command Economy fires bond_stress, acute_rationing, inflation_spiral, housing_crunch with zero flicker
  const cmTraj = run(BASELINE, "command_economy", { horizon: 10 });
  const cmIds = cmTraj.events.all.map((e) => e.id);
  for (const expectedId of ["bond_stress", "acute_rationing", "inflation_spiral", "housing_crunch"]) {
    const matches = cmIds.filter((x) => x === expectedId);
    assert.equal(matches.length, 1, `command_economy should fire ${expectedId} exactly once (no flicker), got ${matches.length}`);
  }
  assert.equal(cmTraj.events.byTurn[0].length, 0, "turn 0 never fires onset events");
  assert.ok(cmTraj.events.activeByTurn[10].includes("bond_stress"));

  // Format check & neutral copy
  const bondEvt = cmTraj.events.all.find((e) => e.id === "bond_stress");
  const headline = formatEventHeadline(bondEvt);
  assert.match(headline, /^\d{4}: Sovereign Bond Stress — Debt\/GDP crossed 145%$/);
  for (const evt of cmTraj.events.all) {
    const h = formatEventHeadline(evt);
    for (const banned of BANNED_COPY) {
      assert.ok(!banned.test(h), `event headline failed neutral copy: ${h}`);
    }
  }

  // 3. Backward-scrub safety with mid-run reform (command_economy -> free_market at turn 6 resolves active events)
  const reformTraj = run(BASELINE, makeSchedule("command_economy", [{ turn: 6, policy: "free_market" }]), { horizon: 10 });
  const rationEvt = reformTraj.events.all.find((e) => e.id === "acute_rationing");
  assert.ok(rationEvt && rationEvt.onsetTurn < 6 && rationEvt.resolvedTurn === 6, `acute_rationing should resolve at T6: ${JSON.stringify(rationEvt)}`);
  const atT4 = eventsUpTo(reformTraj.events, 4).find((e) => e.id === "acute_rationing");
  const atT7 = eventsUpTo(reformTraj.events, 7).find((e) => e.id === "acute_rationing");
  assert.equal(atT4.status, "active");
  assert.equal(atT4.resolvedTurn, null);
  assert.equal(atT7.status, "resolved");
  assert.equal(atT7.resolvedTurn, 6);

  // 4. Synthetic hysteresis band test (no flicker when metric oscillates between off and on thresholds)
  const synthTurns = [
    { turn: 0, year: 2025, debtGdp: 1.0, deficitGdp: 0.05, shortage: 0, inflationExp: 0.02, rentBurden: 0.22, housingShortage: 0 },
    { turn: 1, year: 2026, debtGdp: 1.46, deficitGdp: 0.09, shortage: 0.22, inflationExp: 0.11, rentBurden: 0.32, housingShortage: 0 },
    { turn: 2, year: 2027, debtGdp: 1.42, deficitGdp: 0.07, shortage: 0.17, inflationExp: 0.085, rentBurden: 0.295, housingShortage: 0 },
    { turn: 3, year: 2028, debtGdp: 1.47, deficitGdp: 0.09, shortage: 0.23, inflationExp: 0.12, rentBurden: 0.33, housingShortage: 0 },
    { turn: 4, year: 2029, debtGdp: 1.35, deficitGdp: 0.05, shortage: 0.10, inflationExp: 0.06, rentBurden: 0.26, housingShortage: 0 },
  ];
  const synthLog = evaluateTrajectoryEvents(synthTurns, null, PARAMS_V3);
  assert.equal(synthLog.all.length, 4, "each of 4 national events must fire once without flickering on T2->T3");
  for (const e of synthLog.all) {
    assert.equal(e.onsetTurn, 1);
    assert.equal(e.resolvedTurn, 4);
  }

  // 5. state_fiscal_squeeze uses real statePolicySummary shape, state-minus-national GDP (no muni-spread bypass),
  //    never fires on uniform wrapper keys or a tax-cut state outperforming a national downturn
  const caSummary = {
    overriddenCount: 2,
    overriddenAbbrs: ["CA", "TX"],
    overrides: {
      CA: { taxDelta: 0.03, housing: "exclusionary_zoning", labour: null },
      TX: { taxDelta: -0.03, housing: "by_right_abundance", labour: null },
    },
    byAbbr: {},
  };
  const synthSnaps = [
    {
      nationalGdp: 1.00,
      sqNationalGdp: 1.00,
      states: [
        { abbr: "CA", gdpVsSq: 0, net_migration_rate: 0, hasOverride: true },
        { abbr: "TX", gdpVsSq: 0, net_migration_rate: 0, hasOverride: true },
      ],
      statePolicySummary: caSummary,
      stateMuniSpread: [0, 0],
    },
    {
      // National downturn -20% vs SQ: TX (-17% vs SQ -> +3% relative) must NOT fire; CA (-27% vs SQ -> -7% relative) fires!
      nationalGdp: 0.80,
      sqNationalGdp: 1.00,
      states: [
        { abbr: "CA", gdpVsSq: -0.27, net_migration_rate: -0.006, hasOverride: true },
        { abbr: "TX", gdpVsSq: -0.17, net_migration_rate: -0.005, hasOverride: true },
      ],
      statePolicySummary: caSummary,
      stateMuniSpread: [0.01, 0.005],
    },
    {
      nationalGdp: 0.80,
      sqNationalGdp: 1.00,
      states: [
        { abbr: "CA", gdpVsSq: -0.25, net_migration_rate: -0.002, hasOverride: true },
        { abbr: "TX", gdpVsSq: -0.18, net_migration_rate: 0, hasOverride: true },
      ],
      statePolicySummary: caSummary,
      stateMuniSpread: [0.005, 0],
    },
    {
      // Even with nonzero muniSpread, relGdp = -0.03 >= evt_state_gdp_off (-0.04) resolves the event cleanly!
      nationalGdp: 0.80,
      sqNationalGdp: 1.00,
      states: [
        { abbr: "CA", gdpVsSq: -0.23, net_migration_rate: 0, hasOverride: true },
        { abbr: "TX", gdpVsSq: -0.19, net_migration_rate: 0, hasOverride: true },
      ],
      statePolicySummary: caSummary,
      stateMuniSpread: [0.004, 0],
    },
    {
      nationalGdp: 0.80,
      sqNationalGdp: 1.00,
      states: [
        { abbr: "CA", gdpVsSq: -0.22, net_migration_rate: 0, hasOverride: true },
        { abbr: "TX", gdpVsSq: -0.20, net_migration_rate: 0, hasOverride: true },
      ],
      statePolicySummary: caSummary,
      stateMuniSpread: [0, 0],
    },
  ];
  const stateLog = evaluateTrajectoryEvents(synthTurns, synthSnaps, PARAMS_V3);
  const stEvts = stateLog.all.filter((e) => e.id === "state_fiscal_squeeze");
  assert.equal(stEvts.length, 1, "only CA (relGdp=-7% + outflow) fires; TX (+3% relGdp) does not");
  assert.equal(stEvts[0].stateAbbr, "CA");
  assert.equal(stEvts[0].onsetTurn, 1);
  assert.equal(stEvts[0].resolvedTurn, 3);
  assert.ok(stEvts[0].summary.includes("relative to national path"));
  assert.ok(stEvts[0].summary.includes("net domestic outflow"));
  assert.ok(formatEventHeadline(stEvts[0]).includes("(CA)"));

  // Real empty statePolicySummary wrapper keys must NOT fire any state event (B1/B2 regression)
  const emptySummary = { overriddenCount: 0, overriddenAbbrs: [], overrides: {}, byAbbr: {} };
  const noOverrideSnaps = synthSnaps.map((s) => ({
    nationalGdp: s.nationalGdp,
    sqNationalGdp: s.sqNationalGdp,
    states: s.states.map((st) => ({ ...st, hasOverride: false })),
    statePolicySummary: emptySummary,
    stateMuniSpread: [0.01, 0],
  }));
  const noOverrideLog = evaluateTrajectoryEvents(synthTurns, noOverrideSnaps, PARAMS_V3);
  assert.equal(noOverrideLog.all.filter((e) => e.id === "state_fiscal_squeeze").length, 0);

  // Muni spread alone without relGdp <= evt_state_gdp_on && migRate <= evt_state_mig_on must NOT trigger
  const muniOnlySnaps = synthSnaps.map((s) => ({
    nationalGdp: 1.0,
    sqNationalGdp: 1.0,
    states: [{ abbr: "CA", gdpVsSq: -0.03, net_migration_rate: -0.002, hasOverride: true }],
    statePolicySummary: { overriddenCount: 1, overriddenAbbrs: ["CA"], overrides: { CA: { taxDelta: 0.03, housing: null, labour: null } }, byAbbr: {} },
    stateMuniSpread: [0.02],
  }));
  const muniOnlyLog = evaluateTrajectoryEvents(synthTurns, muniOnlySnaps, PARAMS_V3);
  assert.equal(muniOnlyLog.all.filter((e) => e.id === "state_fiscal_squeeze").length, 0);
});
