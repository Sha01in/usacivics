import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import { PARAMS_V1, CIVICS, SLIDERS, PRESETS, paramValues } from "../../web/js/sim/params.js";
import { SECTOR_KEYS, SECTOR_INDEX, WATERFALL_KEYS, DT } from "../../web/js/sim/types.js";
import {
  laborRevenueUnclamped,
  corpRevenueUnclamped,
  tariffRevenueUnclamped,
} from "../../web/js/sim/mechanisms.js";
import { run, step, createContext, createInitialState } from "../../web/js/sim/engine.js";
import { buildModelBook, summarizeProvenance, MODEL_DISCLOSURES } from "../../web/js/sim/book.js";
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
const BASELINE = { nation: NATION, macro: MACRO };
const P_VALS = paramValues(PARAMS_V1);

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

test("Zero magic numeric literals in mechanisms.js & engine.js and DOM-free sim imports", () => {
  const allowed = new Set([0, 1, 2, DT, 1e-12]);
  for (const rel of ["web/js/sim/mechanisms.js", "web/js/sim/engine.js"]) {
    const src = readSrc(rel);
    const nums = extractNumericLiterals(src);
    const illegal = nums.filter((x) => !allowed.has(x));
    assert.deepEqual(illegal, [], `${rel} contains unregistered numeric literals: ${illegal.join(", ")}`);
  }

  // All 5 authored sim modules must be DOM-free and import only within web/js/sim/
  const simFiles = [
    "web/js/sim/mechanisms.js",
    "web/js/sim/engine.js",
    "web/js/sim/attribution.js",
    "web/js/sim/book.js",
    "web/js/sim/presets.js",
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

test("Balanced channel (a): Sugar High boosts Year 1-2 GDP & Today, then hurts Year 5-10 Tomorrow/Today/Inflation", () => {
  const sugarPol = {
    ...getPresetPolicy("status_quo"),
    money: "treasury_directed",
    transfers: 0.170, // +4.0% GDP spending binge
  };
  const traj = run(BASELINE, sugarPol, { horizon: 10 });

  // Years 1-2 Sugar High
  for (const yr of [1, 2]) {
    assert.ok(traj.turns[yr].gdpHat > traj.sqTurns[yr].gdpHat, `Sugar Y${yr} GDP should exceed SQ`);
    assert.ok(traj.turns[yr].todayMed > traj.sqTurns[yr].todayMed, `Sugar Y${yr} Today should exceed SQ`);
  }

  // Years 5-10 Hangover (Tomorrow & inflation by Year 5; Today & GDP below SQ by Years 7-10)
  for (const yr of [5, 7, 10]) {
    assert.ok(traj.turns[yr].tomorrow < traj.sqTurns[yr].tomorrow, `Sugar Y${yr} Tomorrow should fall below SQ`);
    assert.ok(traj.turns[yr].inflationMkt > 0.08, `Sugar Y${yr} inflation should exceed 8%`);
  }
  for (const yr of [7, 10]) {
    assert.ok(traj.turns[yr].todayMed < traj.sqTurns[yr].todayMed, `Sugar Y${yr} Today should fall below SQ`);
    assert.ok(traj.turns[yr].gdpHat < traj.sqTurns[yr].gdpHat, `Sugar Y${yr} GDP should fall below SQ`);
  }

  // Deep sudden austerity creates realistic Year 1 demand contraction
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
  const cutSqPol = {
    ...getPresetPolicy("status_quo"),
    public_invest: 0.020,
  };
  const trajSq = run(BASELINE, cutSqPol, { horizon: 15 });
  const a15 = trajSq.turns[15];
  const s15 = trajSq.sqTurns[15];

  assert.ok(a15.kgHat < s15.kgHat, "Public capital intensity must fall");
  assert.ok(a15.gdpPerHourHat < s15.gdpPerHourHat, `Y15 GDP/hr ${a15.gdpPerHourHat} should be < SQ ${s15.gdpPerHourHat}`);
  assert.ok(a15.tomorrow < s15.tomorrow, `Y15 Tomorrow ${a15.tomorrow} should be < SQ ${s15.tomorrow}`);

  // Uncompensated public_invest cut inside Free Market also lowers Year-15 GDP/hr and Tomorrow
  const fmBase = run(BASELINE, "free_market", { horizon: 15 }).turns[15];
  const fmCut = run(BASELINE, { ...getPresetPolicy("free_market"), public_invest: 0.020 }, { horizon: 15 }).turns[15];
  assert.ok(fmCut.gdpPerHourHat < fmBase.gdpPerHourHat, `FM cut Y15 GDP/hr ${fmCut.gdpPerHourHat} < FM ${fmBase.gdpPerHourHat}`);
  assert.ok(fmCut.tomorrow < fmBase.tomorrow, `FM cut Y15 Tomorrow ${fmCut.tomorrow} < FM ${fmBase.tomorrow}`);
});

test("Balanced channel (c): Honest Nordic Litmus Test passes cleanly at Year 10", () => {
  const traj = run(BASELINE, "nordic_model", { horizon: 10 });
  const nd = traj.turns[10];
  const sq = traj.sqTurns[10];

  assert.ok(nd.todayQ1 > sq.todayQ1, `Nordic Q1 ${nd.todayQ1} must beat SQ ${sq.todayQ1}`);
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
    // Strict discrete concavity around the grid
    for (let i = 1; i < vals.length - 1; i++) {
      const d2 = vals[i + 1] - 2 * vals[i] + vals[i - 1];
      assert.ok(d2 < 0, `${name} non-concave at x=${grid[i].toFixed(2)}: d2=${d2}`);
    }
  }

  const rateGrid01 = Array.from({ length: 17 }, (_, i) => 0.05 + i * 0.05); // 0.05..0.85
  const tariffGrid = Array.from({ length: 19 }, (_, i) => 0.05 + i * 0.05); // 0.05..0.95

  checkConcavePeak((r) => laborRevenueUnclamped(r, baseRates, bases, P_VALS), rateGrid01, [0.50, 0.78], "labor_tax static");
  checkConcavePeak((r) => corpRevenueUnclamped(r, baseRates, bases, P_VALS), rateGrid01, [0.35, 0.65], "corp_tax static");
  checkConcavePeak((r) => tariffRevenueUnclamped(r, baseRates, bases, P_VALS), tariffGrid, [0.35, 0.75], "tariff_rate static");

  // Also verify full 10-year dynamic engine real revenue peaks (using step() directly without slider clamping)
  const ctx = createContext(BASELINE, PARAMS_V1);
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

  // Sweep dynamic real total revenue delta from each tax lever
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
  assert.ok(cm.debtGdp > 1.0, `Command Economy Y10 Debt/GDP ${cm.debtGdp} must not artificially collapse below 100% under official-CPI accounting`);
  assert.ok(fm.gdpPerHourHat > ss.gdpPerHourHat && ss.gdpPerHourHat > cm.gdpPerHourHat,
    `gdpPerHour ordering failed: fm=${fm.gdpPerHourHat} ss=${ss.gdpPerHourHat} cm=${cm.gdpPerHourHat}`);
  assert.ok(fm.todayMed > ss.todayMed && ss.todayMed > cm.todayMed,
    `todayMed ordering failed: fm=${fm.todayMed} ss=${ss.todayMed} cm=${cm.todayMed}`);
  assert.ok(cm.todayMed < cm.paperMed, "Command shortages must push Today below Paper income");

  // Tariff wall clean controlled isolation, 4-quarter average Y1 inflation & sectoral checks
  assert.equal(PRESETS.tariff_wall.policy.transfers, PRESETS.status_quo.policy.transfers, "Tariff Wall transfers must match Status Quo");
  assert.equal(PRESETS.tariff_wall.policy.public_invest, PRESETS.status_quo.policy.public_invest, "Tariff Wall public_invest must match Status Quo");
  assert.ok(tw1.inflationMkt > 0.032, `Tariff wall Y1 4-quarter avg inflation ${(tw1.inflationMkt * 100).toFixed(2)}% should capture pass-through (>3.2%)`);
  assert.ok(tw1.pipeline.some((item) => item.id === "onshoring"), "Tariff wall Y1 must surface onshoring pipeline item");
  assert.ok(tw10.tradeTiltStrength < 0, "Tariff wall tradeTiltStrength must be negative");
  const agRel = tw10.sectorHats[SECTOR_INDEX.agriculture] / sq10.sectorHats[SECTOR_INDEX.agriculture];
  const mfgRel = tw10.sectorHats[SECTOR_INDEX.manufacturing] / sq10.sectorHats[SECTOR_INDEX.manufacturing];
  const govRel = tw10.sectorHats[SECTOR_INDEX.government] / sq10.sectorHats[SECTOR_INDEX.government];
  assert.ok(agRel < govRel && mfgRel < govRel, `Agriculture (${agRel}) and Manufacturing (${mfgRel}) must lose more under Tariff Wall than Government (${govRel})`);
});

test("Dead-key guardrail: every PARAMS_V1 key is used in engine/regional/baseline or CIVICS", () => {
  const simCode = [
    "web/js/sim/mechanisms.js",
    "web/js/sim/engine.js",
    "web/js/sim/regional.js",
    "web/js/sim/baseline.js",
  ].map((rel) => readSrc(rel)).join("\n");

  const civicKeys = new Set();
  for (const col of Object.values(CIVICS)) {
    for (const opt of col.options) {
      for (const [prop, val] of Object.entries(opt)) {
        if (prop.endsWith("Key")) civicKeys.add(val);
      }
    }
  }

  const unused = [];
  for (const key of Object.keys(PARAMS_V1)) {
    const re = new RegExp(`\\b${key}\\b`);
    if (!civicKeys.has(key) && !re.test(simCode)) {
      unused.push(key);
    }
  }
  assert.deepEqual(unused, [], `Unused PARAMS_V1 keys detected: ${unused.join(", ")}`);
});

test("Mid-run policy reform, presets.js helpers, and Model Book single-source-of-truth coverage", () => {
  const schedule = makeSchedule("command_economy", [{ turn: 6, policy: "free_market" }]);
  assert.equal(detectPresetId(schedule), "custom");
  assert.equal(detectPresetId("nordic_model"), "custom"); // raw string not a policy/schedule
  assert.equal(detectPresetId(getPresetPolicy("nordic_model")), "nordic_model");
  assert.equal(detectPresetId(makeSchedule("nordic_model")), "nordic_model");
  assert.equal(policyAtTurn(schedule, 3).ownership, "command");
  assert.equal(policyAtTurn(schedule, 6).ownership, "private");

  const diffs = policyDiffFromBaseline(getPresetPolicy("nordic_model"));
  assert.ok(diffs.length >= 6, "Nordic should differ from Status Quo across multiple controls");
  assert.deepEqual(validatePolicy(clampAndSnapPolicy({ labor_tax: 0.99, ownership: "bogus" })), []);

  const traj = run(BASELINE, schedule, { horizon: 10 });
  assert.equal(traj.presetId, "custom");
  assert.ok(traj.turns[10].shortage === 0, "Lifting price controls at T6 must eliminate shortages");
  assert.ok(traj.turns[10].repressedGap < traj.turns[5].repressedGap, "Repressed gap must unwind after T6 reform");
  assert.ok(traj.turns[6].pipeline.some((item) => item.id === "price_clearing"), "T6 pipeline should surface price controls unwinding");

  for (let t = 0; t <= 10; t++) {
    const resid = Math.abs(sumWaterfall(traj.turns[t].waterfallVsSq) - Math.log(traj.turns[t].gdpHat / traj.sqTurns[t].gdpHat));
    assert.ok(resid < 1e-12, `Mid-run reform T${t} waterfall residual ${resid}`);
  }

  // Model Book coverage, dynamic interpolation, provenance tightening & disclosures
  const sections = buildModelBook(PARAMS_V1);
  assert.ok(Array.isArray(sections));
  assert.ok(Array.isArray(sections.disclosures) && sections.disclosures.length >= 6);
  assert.equal(sections.disclosures.length, MODEL_DISCLOSURES.length);

  const ownSec = sections.find((s) => s.id === "ownership");
  assert.ok(ownSec.summary.includes("2.2-year half-life"), `ownership prose should interpolate soe_halflife_yr=2.2: ${ownSec.summary}`);
  const customBook = buildModelBook({ ...PARAMS_V1, soe_halflife_yr: { ...PARAMS_V1.soe_halflife_yr, value: 1.5 } });
  assert.ok(customBook.find((s) => s.id === "ownership").summary.includes("1.5-year half-life"));

  const seen = new Set();
  for (const sec of sections) {
    assert.ok(sec.title.length > 0);
    assert.ok(sec.summary.length > 0);
    assert.ok(sec.equations.length > 0, `section ${sec.id} should document its equations`);
    for (const entry of sec.params) {
      assert.ok(!seen.has(entry.key), `duplicate param ${entry.key} in Model Book`);
      seen.add(entry.key);
      assert.equal(entry.value, PARAMS_V1[entry.key].value);
      assert.equal(entry.basis, PARAMS_V1[entry.key].basis);
    }
  }
  assert.equal(seen.size, Object.keys(PARAMS_V1).length, "Model Book must include 100% of PARAMS_V1");
  const prov = summarizeProvenance(PARAMS_V1);
  assert.equal(prov.total, Object.keys(PARAMS_V1).length);
  const citedKeys = Object.entries(PARAMS_V1).filter(([, s]) => s.basis === "cited").map(([k]) => k).sort();
  assert.deepEqual(citedKeys, ["debt_yield_slope", "taylor_pi_indep", "taylor_y_indep"]);
  assert.equal(prov.cited, 3);
  assert.equal(prov.cited + prov.calibrated + prov.assumption, prov.total);

  // Neutral copy check across params.js and book.js
  for (const rel of ["web/js/sim/params.js", "web/js/sim/book.js"]) {
    const txt = readSrc(rel);
    for (const banned of [/sugar high/i, /\bbinges?\b/i, /\bhangover\b/i, /money printing/i, /\bautarkic\b/i, /breeds shortages/i, /Zwick & Mahon/i]) {
      assert.ok(!banned.test(txt), `${rel} contains disallowed phrase matching ${banned}`);
    }
  }
});

test("200-case deterministic fuzz torture test over 20 turns (< 5 ms/run, zero NaN/negative stocks)", () => {
  // Deterministic xorshift32 PRNG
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

  function randomPolicy(extreme) {
    const pol = {
      ownership: pick(ownOpts),
      prices: pick(pcOpts),
      money: pick(monOpts),
    };
    for (const s of SLIDERS) {
      const u = extreme ? (rand() < 0.5 ? 0 : 1) : rand();
      const raw = s.min + u * (s.max - s.min);
      const steps = Math.round((raw - s.min) / s.step);
      pol[s.key] = Number(Math.min(s.max, Math.max(s.min, s.min + steps * s.step)).toFixed(6));
    }
    return pol;
  }

  // Warmup JIT briefly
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

  // Determinism check: identical re-run
  const rerun = run(BASELINE, sampleSchedule, { horizon: 20 });
  assert.equal(rerun.turns[20].gdp, sampleFirstRun.turns[20].gdp);
  assert.equal(rerun.turns[20].todayMed, sampleFirstRun.turns[20].todayMed);
  assert.equal(rerun.turns[20].tomorrow, sampleFirstRun.turns[20].tomorrow);
  assert.equal(rerun.turns[20].debtGdp, sampleFirstRun.turns[20].debtGdp);

  assert.ok(avgMs < 5.0, `20-turn average runtime ${avgMs.toFixed(3)} ms exceeds 5 ms budget`);
});
