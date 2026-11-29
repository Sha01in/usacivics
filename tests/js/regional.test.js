import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import {
  SIM_VERSION,
  SECTOR_KEYS,
  SECTOR_INDEX,
  WORKER_YIELD_SECTORS,
  SIM_LENS_METRICS,
} from "../../web/js/sim/types.js";
import {
  CIVICS,
  SLIDERS,
  PRESETS,
  PRESET_CODES,
} from "../../web/js/sim/params.js";
import { buildBaseline } from "../../web/js/sim/baseline.js";
import { projectTurn, projectCells } from "../../web/js/sim/regional.js";
import { encodeSimHash, decodeSimHash, packPolicy, unpackPolicy } from "../../web/js/sim/codec.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

const DATA = {
  nation: readJson("web/data/nation.json"),
  states: readJson("web/data/states.json"),
  cities: readJson("web/data/cities.json"),
  counties: readJson("web/data/counties.json"),
  trade: readJson("web/data/trade.json"),
  world: readJson("web/data/world.json"),
  districts: readJson("web/data/districts.json"),
  macro: readJson("web/data/macro_baseline.json"),
};

const BASELINE = buildBaseline(DATA);

function makeTurnState(baseline, overrides = {}) {
  const sectorYHat = overrides.sectorYHat
    ? Float64Array.from(overrides.sectorYHat)
    : new Float64Array(SECTOR_KEYS.length).fill(1);
  const sectorEmpHats = overrides.sectorEmpHats
    ? Float64Array.from(overrides.sectorEmpHats)
    : new Float64Array(SECTOR_KEYS.length).fill(1);

  let gdp = overrides.gdp;
  if (gdp === undefined) {
    gdp = 0;
    for (let i = 0; i < SECTOR_KEYS.length; i++) gdp += baseline.sectorGdp0[i] * sectorYHat[i];
  }
  const gdpHat = gdp / baseline.gdp0;
  const popHat = overrides.popHat ?? 1;

  return {
    turn: overrides.turn ?? 0,
    year: overrides.year ?? baseline.year0 + (overrides.turn ?? 0),
    gdp,
    gdpHat,
    population: baseline.pop0 * popHat,
    popHat,
    employed: baseline.employed0 * popHat,
    shortage: overrides.shortage ?? 0,
    sectorYHat,
    sectorHats: sectorYHat,
    sectorEmpHats,
    ...(overrides.sectorTradeOmega ? { sectorTradeOmega: Float64Array.from(overrides.sectorTradeOmega) } : {}),
    ...(overrides.tradeTiltStrength !== undefined ? { tradeTiltStrength: overrides.tradeTiltStrength } : {}),
    ...(overrides.tariffRate !== undefined ? { tariffRate: overrides.tariffRate } : {}),
  };
}

test("buildBaseline loads real datasets cleanly with zero NaN/Infinity, zero input mutation, and null-safe micros/counties", () => {
  // Verify input immutability on critical objects.
  const palatkaRaw = DATA.cities.find((c) => c.id === "37260");
  const lakeCityRaw = DATA.cities.find((c) => c.id === "29380");
  const columbusRaw = DATA.cities.find((c) => c.id === "18060");
  const eaglePassRaw = DATA.cities.find((c) => c.id === "20580");
  for (const rawMicro of [palatkaRaw, lakeCityRaw, columbusRaw, eaglePassRaw]) {
    assert.equal(rawMicro.employed, null, `${rawMicro.name} input employed must remain null`);
    assert.equal(rawMicro.yields.food, null, `${rawMicro.name} input yields.food must remain null`);
  }

  const reg = BASELINE.regional;
  assert.equal(BASELINE.year0, 2025);
  assert.equal(BASELINE.gdp0, DATA.nation.nation.gdp);
  assert.equal(reg.nStates, 49);
  assert.equal(reg.nStateUnits, 50);
  assert.equal(reg.nCities, 524);
  assert.equal(reg.nZones, 115);
  assert.equal(reg.nCells, 10530);
  assert.equal(reg.usCellCount, 4807);

  // Verify zero NaN/Infinity across all non-nullable numeric typed arrays.
  const finiteArrays = [
    ["sectorGdp0", BASELINE.sectorGdp0],
    ["sectorGdpShares0", BASELINE.sectorGdpShares0],
    ["sectorJobShares0", BASELINE.sectorJobShares0],
    ["stateGdp0", reg.stateGdp0],
    ["statePop0", reg.statePop0],
    ["stateEmp0", reg.stateEmp0],
    ["stateSectorGdp0", reg.stateSectorGdp0],
    ["statePriceCapWeight", reg.statePriceCapWeight],
    ["stateTradeOpen", reg.stateTradeOpen],
    ["stateTradeTiltWeight", reg.stateTradeTiltWeight],
    ["cityGdp0", reg.cityGdp0],
    ["cityPop0", reg.cityPop0],
    ["cityEmp0", reg.cityEmp0],
    ["citySectorGdp0", reg.citySectorGdp0],
    ["cityPriceCapWeight", reg.cityPriceCapWeight],
    ["cityTradeOpen", reg.cityTradeOpen],
    ["cityTradeTiltWeight", reg.cityTradeTiltWeight],
    ["zoneGdp0", reg.zoneGdp0],
    ["zoneTradeOpen", reg.zoneTradeOpen],
    ["counties.population", reg.counties.population],
    ["counties.income", reg.counties.income],
  ];
  for (const [name, arr] of finiteArrays) {
    for (let i = 0; i < arr.length; i++) {
      assert.ok(Number.isFinite(arr[i]), `${name}[${i}] must be finite, got ${arr[i]}`);
    }
  }

  // Exact sector share normalization (including government <-> public_admin job mapping).
  const gdpShareSum = BASELINE.sectorGdpShares0.reduce((a, b) => a + b, 0);
  const jobShareSum = BASELINE.sectorJobShares0.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(gdpShareSum - 1) < 1e-12, `sectorGdpShares0 sum=${gdpShareSum}`);
  assert.ok(Math.abs(jobShareSum - 1) < 1e-12, `sectorJobShares0 sum=${jobShareSum}`);
  assert.ok(BASELINE.sectorJobShares0[SECTOR_INDEX.government] > 0.04, "government job share mapped from public_admin");

  // Explicit check of the 4 employed:null micropolitan CBSAs imputed from districts.json.
  const expectedMicroEmps = {
    "37260": 17617,
    "29380": 24847,
    "18060": 28357,
    "20580": 18991,
  };
  for (const [id, expectedEmp] of Object.entries(expectedMicroEmps)) {
    const ci = reg.cityById.get(id);
    assert.ok(ci != null, `missing micro ${id}`);
    assert.equal(reg.cityHasEmployed[ci], 0);
    assert.equal(reg.cityEmp0[ci], expectedEmp, `micro ${id} imputed emp from districts`);
    assert.ok(reg.cityGdp0[ci] > 0);
  }

  // Also verify buildBaseline without lazy counties & districts still imputes finite positive employment.
  const leanBaseline = buildBaseline({
    nation: DATA.nation,
    states: DATA.states,
    cities: DATA.cities,
    trade: DATA.trade,
    world: { raw: DATA.world, n: DATA.world.owner.length },
    macro: DATA.macro,
  });
  assert.equal(leanBaseline.regional.counties, null);
  assert.equal(leanBaseline.regional.nCells, 10530);
  for (const id of Object.keys(expectedMicroEmps)) {
    const ci = leanBaseline.regional.cityById.get(id);
    assert.ok(leanBaseline.regional.cityEmp0[ci] > 10000, `lean fallback emp for ${id}`);
  }

  // Explicit check of Loving County TX (48301) and De Baca County NM (35011, income:null).
  assert.equal(reg.counties.count, 3109);
  const lovingIdx = reg.counties.byGeoid.get("48301");
  assert.ok(lovingIdx != null);
  assert.equal(reg.counties.population[lovingIdx], 33);
  assert.ok(reg.counties.income[lovingIdx] > 0);

  const deBacaIdx = reg.counties.byGeoid.get("35011");
  assert.ok(deBacaIdx != null);
  assert.equal(reg.counties.hasIncome[deBacaIdx], 0);
  assert.ok(reg.counties.income[deBacaIdx] > 40000, "De Baca NM falls back to NM state median income");

  // FAF5 trade openness checks (including Memphis zone 471 with cities:[]).
  const z471 = reg.zoneMeta.find((z) => z.id === "471");
  assert.ok(z471 != null);
  assert.ok(reg.zoneGdp0[z471.idx] > 1e10, "zone 471 fallback GDP denominator > $10B");
  assert.ok(reg.zoneTradeOpen[z471.idx] > 0 && reg.zoneTradeOpen[z471.idx] <= 2.0);
  for (let z = 0; z < reg.nZones; z++) {
    assert.ok(reg.zoneTradeOpen[z] >= 0 && reg.zoneTradeOpen[z] <= 2.0);
  }
  const detroitIdx = reg.cityById.get("19820");
  const dcIdx = reg.cityById.get("47900");
  assert.ok(
    reg.cityTradeOpen[detroitIdx] > reg.cityTradeOpen[dcIdx] * 3,
    `Detroit tradeOpen (${reg.cityTradeOpen[detroitIdx]}) >> DC (${reg.cityTradeOpen[dcIdx]})`,
  );

  // Verify precomputed centered trade-tilt weights sum identically to 0 per sector.
  for (let i = 0; i < SECTOR_KEYS.length; i++) {
    let stateWeighted = 0;
    for (let u = 0; u < reg.nStateUnits; u++) {
      stateWeighted += reg.stateSectorGdp0[u * 20 + i] * reg.stateTradeTiltWeight[u * 20 + i];
    }
    assert.ok(
      Math.abs(stateWeighted) / BASELINE.sectorGdp0[i] < 1e-14,
      `state trade tilt not mean-zero for sector ${SECTOR_KEYS[i]}: ${stateWeighted}`,
    );

    let cityWeighted = 0;
    let citySecSum = 0;
    for (let c = 0; c < reg.nCities; c++) {
      const y0 = reg.citySectorGdp0[c * 20 + i];
      cityWeighted += y0 * reg.cityTradeTiltWeight[c * 20 + i];
      citySecSum += y0;
    }
    assert.ok(
      Math.abs(cityWeighted) / citySecSum < 1e-14,
      `city trade tilt not mean-zero for sector ${SECTOR_KEYS[i]}: ${cityWeighted}`,
    );
  }

  // National-only buildBaseline({ nation, macro }) works cleanly.
  const natOnly = buildBaseline({ nation: DATA.nation, macro: DATA.macro });
  assert.equal(natOnly.gdp0, DATA.nation.nation.gdp);
  assert.equal(natOnly.regional, null);
});

test("Turn-0 exact identity: sum49(states) + AK_HI === nation.gdp (< 1e-12) and every city gdpHat === 1, gdpVsSq === 0", () => {
  const t0 = makeTurnState(BASELINE, { turn: 0, tariffRate: 0.03 });
  const snap = projectTurn(BASELINE, t0, t0);

  let sum49 = 0;
  for (const st of snap.states) {
    sum49 += st.gdp;
    assert.ok(Math.abs(st.gdpHat - 1) < 1e-12, `state ${st.abbr} gdpHat=${st.gdpHat}`);
    assert.equal(st.gdpVsSq, 0);
    assert.equal(st.shortage, 0);
  }
  const total = sum49 + snap.akHi.gdp;
  const relErr = Math.abs(total - DATA.nation.nation.gdp) / DATA.nation.nation.gdp;
  assert.ok(relErr < 1e-12, `Turn-0 state+AK_HI conservation relErr=${relErr}`);
  assert.ok(snap.akHi.gdp > 3e11 && snap.akHi.gdp < 4e11, `AK_HI GDP=${snap.akHi.gdp}`);
  assert.ok(Math.abs(snap.akHi.gdpHat - 1) < 1e-12);

  assert.equal(snap.cities.length, 524);
  for (let c = 0; c < snap.cities.length; c++) {
    const proj = snap.cities[c];
    const orig = DATA.cities[c];
    assert.ok(Math.abs(proj.gdpHat - 1) < 1e-12, `city ${proj.id} gdpHat=${proj.gdpHat}`);
    assert.equal(proj.gdpVsSq, 0);
    assert.equal(proj.growth, 0);
    assert.equal(proj.shortage, 0);
    assert.ok(Math.abs(proj.gdp - orig.gdp) / orig.gdp < 1e-12);
    assert.ok(Math.abs(proj.population - orig.population) < 1e-6);

    if (orig.employed == null) {
      assert.equal(proj.yields.food, null);
      assert.equal(proj.yields.production, null);
      assert.equal(proj.yields.science, null);
      assert.equal(proj.yields.culture, null);
      assert.ok(Math.abs(proj.yields.gold - orig.yields.gold) / orig.yields.gold < 1e-12);
    } else {
      for (const yk of ["food", "production", "gold", "science", "culture"]) {
        assert.ok(
          Math.abs(proj.yields[yk] - orig.yields[yk]) <= Math.max(1e-6, 1e-12 * Math.abs(orig.yields[yk])),
          `city ${proj.id} yield.${yk}: ${proj.yields[yk]} vs ${orig.yields[yk]}`,
        );
      }
    }
  }

  assert.equal(snap.topWinners.length, 5);
  assert.equal(snap.topLosers.length, 5);
});

test("Conservation under multi-sector shocks + strong tariff tilts (< 1e-12 across all tilt modes & extreme stress)", () => {
  // Deterministic PRNG for 20 varied multi-sector shocks.
  let seed = 0x51a7beef;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  const sqHats = new Float64Array(20).fill(1.18);
  const sqTurn = makeTurnState(BASELINE, { turn: 10, sectorYHat: sqHats, popHat: 1.05, tariffRate: 0.03 });

  for (let k = 0; k < 20; k++) {
    const hats = new Float64Array(20);
    const omega = new Float64Array(20);
    for (let i = 0; i < 20; i++) {
      hats[i] = 0.65 + 0.70 * rand();
      omega[i] = 0.70 + 0.40 * rand();
    }

    // Mode 1: per-sector sectorTradeOmega
    const pol1 = makeTurnState(BASELINE, { turn: 10, sectorYHat: hats, sectorTradeOmega: omega, popHat: 1.05 });
    const snap1 = projectTurn(BASELINE, pol1, sqTurn);
    const tot1 = snap1.states.reduce((a, s) => a + s.gdp, 0) + snap1.akHi.gdp;
    assert.ok(
      Math.abs(tot1 - pol1.gdp) / pol1.gdp < 1e-12,
      `sectorTradeOmega run ${k}: relErr=${Math.abs(tot1 - pol1.gdp) / pol1.gdp}`,
    );

    // Mode 2: scalar tradeTiltStrength (including extreme -4.0 stress test exercising MAX_TILT_ABS bound)
    const tiltVal = k === 19 ? -4.0 : -0.35 + 0.50 * rand();
    const pol2 = makeTurnState(BASELINE, { turn: 10, sectorYHat: hats, tradeTiltStrength: tiltVal, popHat: 1.05 });
    const snap2 = projectTurn(BASELINE, pol2, sqTurn);
    const tot2 = snap2.states.reduce((a, s) => a + s.gdp, 0) + snap2.akHi.gdp;
    assert.ok(
      Math.abs(tot2 - pol2.gdp) / pol2.gdp < 1e-12,
      `tradeTiltStrength(${tiltVal}) run ${k}: relErr=${Math.abs(tot2 - pol2.gdp) / pol2.gdp}`,
    );
    for (const st of snap2.states) assert.ok(st.gdp > 0 && Number.isFinite(st.gdp));
    for (const ct of snap2.cities) assert.ok(ct.gdp > 0 && Number.isFinite(ct.gdp));

    // Mode 3: tariffRate fallback
    const pol3 = makeTurnState(BASELINE, { turn: 10, sectorYHat: hats, tariffRate: 0.45, popHat: 1.05 });
    const snap3 = projectTurn(BASELINE, pol3, sqTurn);
    const tot3 = snap3.states.reduce((a, s) => a + s.gdp, 0) + snap3.akHi.gdp;
    assert.ok(
      Math.abs(tot3 - pol3.gdp) / pol3.gdp < 1e-12,
      `tariffRate fallback run ${k}: relErr=${Math.abs(tot3 - pol3.gdp) / pol3.gdp}`,
    );
  }
});

test("Regional heterogeneity under Tariff Wall: Farm Belt & Detroit lose more vs SQ than Washington DC; worker yields track sectorEmpHats", () => {
  const sqTurn = makeTurnState(BASELINE, {
    turn: 10,
    sectorYHat: new Float64Array(20).fill(1.20),
    sectorEmpHats: new Float64Array(20).fill(1.05),
    popHat: 1.05,
    tariffRate: 0.03,
  });

  // Synthetic 45% Tariff Wall following PLAN_AND_ROADMAP §3.4(8) import-input & export-retaliation channels.
  const tau0 = 0.03;
  const tau = 0.45;
  const lnPm = 0.92 * Math.log((1 + tau) / (1 + tau0));
  const eRer = Math.pow((1 + tau) / (1 + tau0), 0.30);
  const tauX = 0.85 * (tau - tau0);
  const twHats = new Float64Array(20);
  const twEmp = new Float64Array(20);
  const twOmega = new Float64Array(20);
  for (let i = 0; i < 20; i++) {
    const xHat = Math.pow((1 + BASELINE.sectorRetalWeight[i] * tauX) * eRer, -3.0);
    const inputDrag = -BASELINE.sectorImportInput[i] * lnPm;
    const expDrag = BASELINE.sectorExportShare[i] * Math.log(xHat) * 0.35;
    twOmega[i] = Math.exp(inputDrag + expDrag);
    twHats[i] = 1.20 * twOmega[i];
    twEmp[i] = 1.05 * Math.pow(twOmega[i], 0.8);
  }
  const twTurn = makeTurnState(BASELINE, {
    turn: 10,
    sectorYHat: twHats,
    sectorEmpHats: twEmp,
    sectorTradeOmega: twOmega,
    popHat: 1.05,
    tariffRate: tau,
  });

  const snap = projectTurn(BASELINE, twTurn, sqTurn);

  // Conservation exact under Tariff Wall.
  const totalGdp = snap.states.reduce((a, s) => a + s.gdp, 0) + snap.akHi.gdp;
  assert.ok(Math.abs(totalGdp - twTurn.gdp) / twTurn.gdp < 1e-12);

  // Metro comparison: Detroit (19820) vs Washington DC (47900).
  const detroit = snap.cityById.get("19820");
  const dcMetro = snap.cityById.get("47900");
  assert.ok(
    detroit.gdpVsSq < dcMetro.gdpVsSq - 0.015,
    `Detroit (${(detroit.gdpVsSq * 100).toFixed(2)}%) should lose noticeably more than DC (${(dcMetro.gdpVsSq * 100).toFixed(2)}%)`,
  );

  // State comparison: Farm Belt (IA, NE, ND, SD, KS) & Manufacturing Belt (MI, IN) vs DC.
  const byAbbr = new Map(snap.states.map((s) => [s.abbr, s]));
  const dcState = byAbbr.get("DC");
  for (const abbr of ["IA", "NE", "ND", "SD", "KS", "MI", "IN"]) {
    const st = byAbbr.get(abbr);
    assert.ok(
      st.gdpVsSq < dcState.gdpVsSq - 0.015,
      `${abbr} (${(st.gdpVsSq * 100).toFixed(2)}%) must lose more than DC (${(dcState.gdpVsSq * 100).toFixed(2)}%)`,
    );
  }

  // Top Winners vs Top Losers strict ordering.
  assert.ok(snap.topWinners[0].gdpVsSq > snap.topLosers[0].gdpVsSq);
  for (let i = 1; i < 5; i++) {
    assert.ok(snap.topWinners[i - 1].gdpVsSq >= snap.topWinners[i].gdpVsSq);
    assert.ok(snap.topLosers[i - 1].gdpVsSq <= snap.topLosers[i].gdpVsSq);
  }

  // City yields scale with sectorEmpHats (food/production/science/culture) and gdpHat (gold),
  // while preserving null worker yields on the 4 employed:null micros.
  const nyc = snap.cityById.get("35620");
  const nycRaw = DATA.cities.find((c) => c.id === "35620");
  const expectedNycProd = WORKER_YIELD_SECTORS.production.reduce(
    (sum, sec) => sum + nycRaw.jobs[sec] * twEmp[SECTOR_INDEX[sec]],
    0,
  );
  assert.ok(Math.abs(nyc.yields.production - expectedNycProd) < 1e-6);
  assert.ok(Math.abs(nyc.yields.gold - nycRaw.yields.gold * nyc.gdpHat) / nyc.yields.gold < 1e-12);

  for (const microId of ["37260", "29380", "18060", "20580"]) {
    const micro = snap.cityById.get(microId);
    assert.equal(micro.yields.food, null);
    assert.equal(micro.yields.production, null);
    assert.equal(micro.yields.science, null);
    assert.equal(micro.yields.culture, null);
    assert.ok(micro.yields.gold > 0 && Number.isFinite(micro.yields.gold));
  }

  // When tariff equals baseline (0.03), trade tilt is zero: identical sector hats => identical state gdpHat.
  const uniformTurn = makeTurnState(BASELINE, {
    turn: 5,
    sectorYHat: new Float64Array(20).fill(1.10),
    tariffRate: 0.03,
  });
  const uniformSnap = projectTurn(BASELINE, uniformTurn, sqTurn);
  for (const st of uniformSnap.states) {
    assert.ok(Math.abs(st.gdpHat - 1.10) < 1e-12, `baseline tariff must have zero tilt on ${st.abbr}`);
  }
});

test("Regional shortage under synthetic Command Economy (S_t = 0.30) is heterogeneous and bounded", () => {
  const sqTurn = makeTurnState(BASELINE, { turn: 10, shortage: 0 });
  const cmTurn = makeTurnState(BASELINE, { turn: 10, shortage: 0.30 });
  const snap = projectTurn(BASELINE, cmTurn, sqTurn);

  const byAbbr = new Map(snap.states.map((s) => [s.abbr, s]));
  const dcState = byAbbr.get("DC");
  const ndState = byAbbr.get("ND");
  const detroit = snap.cityById.get("19820");
  const dcMetro = snap.cityById.get("47900");

  // All regions experience non-zero bounded shortage heat.
  for (const st of snap.states) {
    assert.ok(st.shortage > 0.10 && st.shortage <= 1.0, `state ${st.abbr} shortage=${st.shortage}`);
  }
  assert.ok(snap.akHi.shortage > 0.15 && snap.akHi.shortage <= 1.0);
  for (const ct of snap.cities) {
    assert.ok(ct.shortage > 0.05 && ct.shortage <= 1.0, `city ${ct.id} shortage=${ct.shortage}`);
  }

  // Price-cap-heavy regions hotter than government/services hubs.
  assert.ok(ndState.shortage > dcState.shortage + 0.10, `ND (${ndState.shortage}) > DC (${dcState.shortage})`);
  assert.ok(detroit.shortage > dcMetro.shortage + 0.05, `Detroit (${detroit.shortage}) > DC (${dcMetro.shortage})`);
});

test("projectCells maps all 10,530 hexes in < 2 ms per lens with exact null on non-US cells", () => {
  const sqTurn = makeTurnState(BASELINE, { turn: 10, sectorYHat: new Float64Array(20).fill(1.15) });
  const polTurn = makeTurnState(BASELINE, {
    turn: 10,
    sectorYHat: new Float64Array(20).fill(1.05),
    tradeTiltStrength: -0.10,
    shortage: 0.25,
  });
  const snap = projectTurn(BASELINE, polTurn, sqTurn);
  const owner = DATA.world.owner;

  for (const metric of SIM_LENS_METRICS) {
    // Warm up JIT once, then measure average over 20 runs.
    const cells = projectCells(BASELINE, metric === "trade_exposure" ? null : snap, metric);
    assert.equal(cells.length, 10530);

    let usCount = 0;
    let nonUsCount = 0;
    for (let i = 0; i < cells.length; i++) {
      if (owner[i] < 0) {
        assert.equal(cells[i], null, `${metric}: non-US cell ${i} (owner=${owner[i]}) must be null`);
        nonUsCount++;
      } else {
        assert.equal(typeof cells[i], "number", `${metric}: US cell ${i} must be numeric`);
        assert.ok(Number.isFinite(cells[i]), `${metric}: US cell ${i} must be finite`);
        usCount++;
      }
    }
    assert.equal(usCount, 4807);
    assert.equal(nonUsCount, 10530 - 4807);

    const N_RUNS = 20;
    const t0 = performance.now();
    for (let r = 0; r < N_RUNS; r++) {
      projectCells(BASELINE, snap, metric);
    }
    const avgMs = (performance.now() - t0) / N_RUNS;
    assert.ok(avgMs < 2.0, `projectCells("${metric}") took ${avgMs.toFixed(3)} ms (budget < 2 ms)`);
  }

  assert.throws(() => projectCells(BASELINE, snap, "unknown_lens"), /unknown sim lens metric/);
});

test("codec.js round-trips all 6 presets, custom policies, mid-run changes, and every slider step boundary", () => {
  // 1. All 6 presets across turns and lenses.
  for (const [presetId, def] of Object.entries(PRESETS)) {
    for (const turn of [0, 1, 10, 20]) {
      for (const lens of SIM_LENS_METRICS) {
        const hash = encodeSimHash({
          presetId,
          schedule: [{ turn: 0, policy: def.policy }],
          turn,
          lens,
        });
        // Strict URL safety: zero percent-encoding.
        assert.equal(encodeURIComponent(hash), hash, `hash must not need URL encoding: ${hash}`);

        if (lens === "prosperity") {
          assert.equal(hash, `${SIM_VERSION}.${PRESET_CODES[presetId]}.${turn}`);
        } else {
          assert.ok(hash.startsWith(`${SIM_VERSION}.${PRESET_CODES[presetId]}.${turn}.`));
        }

        const decoded = decodeSimHash(hash);
        assert.ok(decoded, `failed to decode ${hash}`);
        assert.equal(decoded.version, SIM_VERSION);
        assert.equal(decoded.presetId, presetId);
        assert.equal(decoded.turn, turn);
        assert.equal(decoded.lens, lens);
        assert.equal(decoded.schedule.length, 1);
        assert.equal(decoded.schedule[0].turn, 0);
        assert.deepEqual(decoded.schedule[0].policy, def.policy);
        // Canonical re-encode identity.
        assert.equal(encodeSimHash(decoded), hash);
      }
    }
  }

  // Explicit .pr suffix decodes identically to omitted default lens.
  const explicitPr = decodeSimHash("1.nd.10.pr");
  assert.ok(explicitPr);
  assert.equal(explicitPr.presetId, "nordic_model");
  assert.equal(explicitPr.turn, 10);
  assert.equal(explicitPr.lens, "prosperity");
  assert.equal(encodeSimHash(explicitPr), "1.nd.10");

  // 2. Custom policies + multi-step mid-run schedule.
  const p0 = {
    ownership: "mixed",
    prices: "targeted_caps",
    money: "accommodating_fed",
    labor_tax: 0.33,
    corp_tax: 0.29,
    consumption_tax: 0.14,
    transfers: 0.175,
    public_invest: 0.085,
    tariff_rate: 0.18,
  };
  const p4 = {
    ownership: "private",
    prices: "market",
    money: "independent_fed",
    labor_tax: 0.21,
    corp_tax: 0.14,
    consumption_tax: 0.04,
    transfers: 0.095,
    public_invest: 0.065,
    tariff_rate: 0.02,
  };
  const p9 = {
    ownership: "command",
    prices: "general_controls",
    money: "treasury_directed",
    labor_tax: 0.60,
    corp_tax: 0.55,
    consumption_tax: 0.30,
    transfers: 0.240,
    public_invest: 0.120,
    tariff_rate: 0.60,
  };
  const customHash = encodeSimHash({
    presetId: "custom",
    schedule: [
      { turn: 0, policy: p0 },
      { turn: 4, policy: p4 },
      { turn: 9, policy: p9 },
    ],
    turn: 12,
    lens: "shortage",
  });
  assert.equal(encodeURIComponent(customHash), customHash);
  assert.ok(customHash.startsWith("1.c."));
  assert.ok(customHash.includes("~4.") && customHash.includes("~9."));

  const decodedCustom = decodeSimHash(customHash);
  assert.ok(decodedCustom);
  assert.equal(decodedCustom.presetId, "custom");
  assert.equal(decodedCustom.turn, 12);
  assert.equal(decodedCustom.lens, "shortage");
  assert.deepEqual(decodedCustom.schedule, [
    { turn: 0, policy: p0 },
    { turn: 4, policy: p4 },
    { turn: 9, policy: p9 },
  ]);
  assert.equal(encodeSimHash(decodedCustom), customHash);

  // Mid-run change from preset + mid-run preset-code shorthand (~4.cm).
  const presetMid = decodeSimHash("1.nd.10.pr~4.cm");
  assert.ok(presetMid);
  assert.equal(presetMid.presetId, "nordic_model");
  assert.equal(presetMid.schedule.length, 2);
  assert.equal(presetMid.schedule[1].turn, 4);
  assert.deepEqual(presetMid.schedule[1].policy, PRESETS.command_economy.policy);

  // 3. Exhaustive slider step boundary test across ALL steps of ALL 6 sliders + ALL civic combos.
  const basePol = { ...PRESETS.status_quo.policy };
  for (const s of SLIDERS) {
    const maxStep = Math.round((s.max - s.min) / s.step);
    for (let step = 0; step <= maxStep; step++) {
      const val = Math.round((s.min + step * s.step) * 1e6) / 1e6;
      const testPol = { ...basePol, [s.key]: val };
      const packed = packPolicy(testPol);
      const unpacked = unpackPolicy(packed);
      assert.ok(unpacked, `unpack failed for ${s.key} step ${step} (${val})`);
      assert.equal(unpacked[s.key], val, `float drift on ${s.key} step ${step}: ${unpacked[s.key]} vs ${val}`);
    }
  }
  for (const own of CIVICS.ownership.options) {
    for (const pr of CIVICS.prices.options) {
      for (const mon of CIVICS.money.options) {
        const testPol = { ...basePol, ownership: own.id, prices: pr.id, money: mon.id };
        assert.deepEqual(unpackPolicy(packPolicy(testPol)), testPol);
      }
    }
  }
});

test("codec.js decodeSimHash strictly rejects malformed/fuzz inputs without ever throwing", () => {
  const validPacked = packPolicy(PRESETS.status_quo.policy);
  const badInputs = [
    null,
    undefined,
    0,
    42,
    NaN,
    {},
    [],
    "",
    " ",
    "1",
    "1.nd",
    "2.nd.10",
    "0.nd.10",
    "1.unknown.10",
    "1.toString.10",
    "1.constructor.10",
    "1.__proto__.10",
    "1.nd.10.toString",
    "1.nd.10.zz",
    "1.nd.10.pr.extra",
    "1.nd.-1",
    "1.nd.01",
    "1.nd.1.5",
    "1.nd.999",
    "1.nd.NaN",
    "1.nd.Infinity",
    "#sim=1.nd.10",
    "sim=1.nd.10",
    "1.nd.10&lens=pop",
    "1.nd.10 ",
    " 1.nd.10",
    "1.c.short.10",
    `1.c.${validPacked}`,
    `1.c.${validPacked}.10.sh.extra`,
    `1.c.9${validPacked.slice(1)}.10`,   // ownership idx 9 > 3
    `1.c.05${validPacked.slice(2)}.10`,  // prices idx 5 > 2
    `1.c.005${validPacked.slice(3)}.10`, // money idx 5 > 2
    `1.c.000Z${validPacked.slice(4)}.10`, // labor_tax step 61 > 50
    `1.c.00000000Z.10`,                  // tariff_rate step 61 > 60
    `1.c.00000000!.10`,                  // non-base62 char
    "1.nd.10~",
    "1.nd.10~0." + validPacked,          // mid-run turn 0 not allowed
    "1.nd.10~4." + validPacked + "~4." + validPacked, // duplicate mid-run turn
    "1.nd.10~6." + validPacked + "~4." + validPacked, // decreasing mid-run turn
    "1.nd.10~4.toString",
    "1.nd.10~4.bad",
    "1.nd.10~4." + validPacked + ".extra",
    "1.nd.10~~4." + validPacked,
    "1.nd.10" + "~1.".repeat(800),
  ];

  for (const input of badInputs) {
    assert.equal(decodeSimHash(input), null, `expected null for malformed input: ${String(input).slice(0, 60)}`);
  }

  // Deterministic fuzz loop: 300 random strings must never throw.
  let seed = 0x1337c0de;
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.~-_#&=!@ \n\t";
  for (let k = 0; k < 300; k++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const len = seed % 40;
    let s = "";
    for (let j = 0; j < len; j++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      s += alphabet[seed % alphabet.length];
    }
    const res = decodeSimHash(s);
    assert.ok(res === null || typeof res === "object");
  }

  // Out-of-range slider on encodeSimHash throws clearly instead of silently clamping.
  assert.throws(
    () => encodeSimHash({
      policy: { ...PRESETS.status_quo.policy, labor_tax: 0.096 },
      turn: 1,
    }),
    /out of range/,
  );
});
