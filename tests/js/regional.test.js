import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import {
  SIM_VERSION,
  MODEL_VERSION,
  SECTOR_KEYS,
  SECTOR_INDEX,
  WORKER_YIELD_SECTORS,
  SIM_LENS_METRICS,
  STATE_ABBRS,
  DT,
} from "../../web/js/sim/types.js";
import {
  PARAMS_V3,
  PARAMS_V2,
  CIVICS,
  SLIDERS,
  PRESETS,
  PRESETS_V1_FROZEN,
  PRESETS_V2_FROZEN,
  PRESET_CODES,
  FEDERALISM_SCENARIOS,
  STATE_TAX_DELTA_RANGE,
  withOverrides,
} from "../../web/js/sim/params.js";
import { buildBaseline } from "../../web/js/sim/baseline.js";
import { run } from "../../web/js/sim/engine.js";
import { projectTurn, projectTrajectory, projectCells } from "../../web/js/sim/regional.js";
import {
  normalizeStateOverrides,
  aggregateStateOverrides,
  resolveEffectiveStatePolicy,
  stepStateCompetitiveness,
  blendMetroStateOverride,
} from "../../web/js/sim/federalism.js";
import { createSimView } from "../../web/js/ext/econSim/projection.js";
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
    unemployment: overrides.unemployment ?? baseline.unemp0,
    paperMed: overrides.paperMed ?? 1,
    shortage: overrides.shortage ?? 0,
    repressedGap: overrides.repressedGap ?? 0,
    chiPc: overrides.chiPc ?? 0,
    betaCtrl: overrides.betaCtrl ?? 0,
    sectorYHat,
    sectorHats: sectorYHat,
    sectorEmpHats,
    ...(overrides.sectorTradeOmega ? { sectorTradeOmega: Float64Array.from(overrides.sectorTradeOmega) } : {}),
    ...(overrides.tradeTiltStrength !== undefined ? { tradeTiltStrength: overrides.tradeTiltStrength } : {}),
    ...(overrides.tariffRate !== undefined ? { tariffRate: overrides.tariffRate } : {}),
  };
}

test("buildBaseline loads real datasets cleanly with zero NaN/Infinity, disclosure masks, and null-safe micros/counties", () => {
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
  assert.ok(reg.ruralPop0 > 0, "non-CBSA rural residual population > 0");

  // Sector disclosure bitmasks track BEA withheld/zero sectors cleanly (e.g. DC mining = 0)
  const dcStateIdx = reg.stateByAbbr.get("DC");
  assert.equal((reg.stateSectorDisclosedMask[dcStateIdx] & (1 << SECTOR_INDEX.mining)), 0);
  assert.notEqual((reg.stateSectorDisclosedMask[dcStateIdx] & (1 << SECTOR_INDEX.government)), 0);

  const nycIdx = reg.cityById.get("35620");
  assert.equal(reg.citySectorDisclosedMask[nycIdx], (1 << 20) - 1, "NYC discloses all 20 BEA sectors");

  // Verify zero NaN/Infinity across all non-nullable numeric typed arrays.
  const finiteArrays = [
    ["sectorGdp0", BASELINE.sectorGdp0],
    ["sectorGdpShares0", BASELINE.sectorGdpShares0],
    ["sectorJobShares0", BASELINE.sectorJobShares0],
    ["stateGdp0", reg.stateGdp0],
    ["statePop0", reg.statePop0],
    ["stateEmp0", reg.stateEmp0],
    ["stateUnemp0", reg.stateUnemp0],
    ["stateMedianIncome0", reg.stateMedianIncome0],
    ["stateMedianRent0", reg.stateMedianRent0],
    ["stateHomeValue0", reg.stateHomeValue0],
    ["stateRentBurden0", reg.stateRentBurden0],
    ["stateSectorGdp0", reg.stateSectorGdp0],
    ["statePriceCapWeight", reg.statePriceCapWeight],
    ["stateTradeOpen", reg.stateTradeOpen],
    ["stateTradeTiltWeight", reg.stateTradeTiltWeight],
    ["cityGdp0", reg.cityGdp0],
    ["cityPop0", reg.cityPop0],
    ["cityEmp0", reg.cityEmp0],
    ["cityUnemp0", reg.cityUnemp0],
    ["cityMedianIncome0", reg.cityMedianIncome0],
    ["cityMedianRent0", reg.cityMedianRent0],
    ["cityRentBurden0", reg.cityRentBurden0],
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

  const gdpShareSum = BASELINE.sectorGdpShares0.reduce((a, b) => a + b, 0);
  const jobShareSum = BASELINE.sectorJobShares0.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(gdpShareSum - 1) < 1e-12);
  assert.ok(Math.abs(jobShareSum - 1) < 1e-12);
  assert.ok(BASELINE.sectorJobShares0[SECTOR_INDEX.government] > 0.04);

  const expectedMicroEmps = {
    "37260": 17617,
    "29380": 24847,
    "18060": 28357,
    "20580": 18991,
  };
  for (const [id, expectedEmp] of Object.entries(expectedMicroEmps)) {
    const ci = reg.cityById.get(id);
    assert.ok(ci != null);
    assert.equal(reg.cityHasEmployed[ci], 0);
    assert.equal(reg.cityEmp0[ci], expectedEmp);
  }

  const natOnly = buildBaseline({ nation: DATA.nation, macro: DATA.macro });
  assert.equal(natOnly.gdp0, DATA.nation.nation.gdp);
  assert.equal(natOnly.regional, null);
});

test("Turn-0 exactness (< 1e-12) across all 524 cities & 49 states, plus null-micro safety across turns 0..20", () => {
  const t0 = makeTurnState(BASELINE, { turn: 0, tariffRate: 0.03 });
  const snap = projectTurn(BASELINE, t0, t0);

  let sum49 = 0;
  for (let s = 0; s < snap.states.length; s++) {
    const st = snap.states[s];
    const orig = DATA.states[s];
    sum49 += st.gdp;
    assert.ok(Math.abs(st.gdpHat - 1) < 1e-12);
    assert.equal(st.gdpVsSq, 0);
    assert.equal(st.shortage, 0);
    assert.equal(st.net_migration, 0);
    assert.ok(Math.abs(st.gdp - orig.gdp) / orig.gdp < 1e-12);
    assert.ok(Math.abs(st.population - orig.population) < 1e-6);
    assert.ok(Math.abs(st.median_income - orig.median_income) < 1e-12);
    assert.ok(Math.abs(st.median_rent - orig.median_rent) < 1e-12);
    assert.ok(Math.abs(st.home_value - orig.home_value) < 1e-12);
    assert.ok(Math.abs(st.unemployment - orig.unemployment) < 1e-12);
    assert.ok(Math.abs(st.rent_burden - orig.rent_burden) < 1e-12);
    for (const k of SECTOR_KEYS) {
      const exp = orig.gdp_by_industry?.[k] ?? 0;
      const got = st.gdp_by_industry[k];
      assert.ok(Math.abs(got - exp) <= Math.max(1e-6, 1e-12 * Math.abs(exp)), `state ${st.abbr} gbi.${k}`);
    }
  }
  const total = sum49 + snap.akHi.gdp;
  assert.ok(Math.abs(total - DATA.nation.nation.gdp) / DATA.nation.nation.gdp < 1e-12);

  assert.equal(snap.cities.length, 524);
  for (let c = 0; c < snap.cities.length; c++) {
    const proj = snap.cities[c];
    const orig = DATA.cities[c];
    assert.ok(Math.abs(proj.gdpHat - 1) < 1e-12);
    assert.equal(proj.gdpVsSq, 0);
    assert.equal(proj.growth, 0);
    assert.equal(proj.shortage, 0);
    assert.equal(proj.net_migration, 0);
    assert.ok(Math.abs(proj.gdp - orig.gdp) / orig.gdp < 1e-12);
    assert.ok(Math.abs(proj.population - orig.population) < 1e-6);
    assert.ok(Math.abs(proj.median_income - orig.median_income) < 1e-12);
    assert.ok(Math.abs(proj.median_rent - orig.median_rent) < 1e-12);
    assert.ok(Math.abs(proj.home_value - orig.home_value) < 1e-12);
    assert.ok(Math.abs(proj.unemployment - orig.unemployment) < 1e-12);
    assert.ok(Math.abs(proj.rent_burden - orig.rent_burden) < 1e-12);

    for (const k of SECTOR_KEYS) {
      const exp = orig.gdp_by_industry?.[k] ?? 0;
      const got = proj.gdp_by_industry[k];
      assert.ok(Math.abs(got - exp) <= Math.max(1e-6, 1e-12 * Math.abs(exp)), `city ${proj.id} gbi.${k}`);
    }

    if (orig.employed == null) {
      assert.equal(proj.employed, null);
      assert.equal(proj.jobs, null);
      assert.equal(proj.yields.food, null);
      assert.equal(proj.yields.production, null);
      assert.equal(proj.yields.science, null);
      assert.equal(proj.yields.culture, null);
      assert.ok(Math.abs(proj.yields.gold - orig.yields.gold) / orig.yields.gold < 1e-12);
    } else {
      assert.ok(Math.abs(proj.employed - orig.employed) < 1e-6);
      for (const yk of ["food", "production", "gold", "science", "culture"]) {
        assert.ok(
          Math.abs(proj.yields[yk] - orig.yields[yk]) <= Math.max(1e-6, 1e-12 * Math.abs(orig.yields[yk])),
          `city ${proj.id} yield.${yk}`,
        );
      }
    }
  }

  // Verify the 4 employed:null micros stay employed===null & jobs===null across ALL turns 0..20
  const cmTraj = run(BASELINE, "command_economy", { horizon: 20 });
  const cmProj = projectTrajectory(BASELINE, cmTraj);
  for (let t = 0; t <= 20; t++) {
    for (const microId of ["37260", "29380", "18060", "20580"]) {
      const m = cmProj.turns[t].cityById.get(microId);
      assert.equal(m.employed, null, `micro ${microId} T${t} employed must stay null`);
      assert.equal(m.jobs, null, `micro ${microId} T${t} jobs must stay null`);
      assert.equal(m.sectors[0].jobs, null, `micro ${microId} T${t} sector jobs must stay null`);
      assert.equal(m.yields.food, null);
      assert.ok(m.yields.gold > 0 && Number.isFinite(m.yields.gold));
    }
  }
});

test("Zero-sum domestic migration (< 1e-6), GDP conservation (< 1e-12), coastal outflow & price-cap lock-in (20 turns, all 6 presets)", () => {
  const rateCap = PARAMS_V2.mig_rate_cap.value;

  for (const presetId of Object.keys(PRESETS)) {
    const traj = run(BASELINE, presetId, { horizon: 20 });
    const proj = projectTrajectory(BASELINE, traj);
    assert.equal(proj.turns.length, 21);

    for (let t = 0; t <= 20; t++) {
      const snap = proj.turns[t];
      const nat = traj.turns[t];

      const stateMigSum = snap.states.reduce((a, s) => a + s.net_migration, 0) + snap.akHi.net_migration;
      assert.ok(Math.abs(stateMigSum) < 1e-6, `${presetId} T${t} state+AK_HI net_migration sum=${stateMigSum}`);

      const statePopSum = snap.states.reduce((a, s) => a + s.population, 0) + snap.akHi.population;
      assert.ok(Math.abs(statePopSum - nat.population) < 1e-6, `${presetId} T${t} state+AK_HI pop conservation err=${Math.abs(statePopSum - nat.population)}`);

      const cityMigSum = snap.cities.reduce((a, c) => a + c.net_migration, 0) + snap.rural.net_migration;
      assert.ok(Math.abs(cityMigSum) < 1e-6, `${presetId} T${t} city+rural net_migration sum=${cityMigSum}`);

      const cityPopSum = snap.cities.reduce((a, c) => a + c.population, 0) + snap.rural.population;
      assert.ok(Math.abs(cityPopSum - nat.population) < 1e-6, `${presetId} T${t} city+rural pop conservation err=${Math.abs(cityPopSum - nat.population)}`);

      const stateGdpSum = snap.states.reduce((a, s) => a + s.gdp, 0) + snap.akHi.gdp;
      assert.ok(Math.abs(stateGdpSum - nat.gdp) / nat.gdp < 1e-12, `${presetId} T${t} GDP conservation`);

      for (const st of snap.states) {
        assert.ok(Math.abs(st.net_migration_rate) <= rateCap + 1e-12, `${presetId} T${t} ${st.abbr} mig rate ${st.net_migration_rate}`);
      }
      assert.ok(Math.abs(snap.akHi.net_migration_rate) <= rateCap + 1e-12);
      for (const ct of snap.cities) {
        assert.ok(Math.abs(ct.net_migration_rate) <= rateCap + 1e-12, `${presetId} T${t} ${ct.id} mig rate ${ct.net_migration_rate}`);
      }
      assert.ok(Math.abs(snap.rural.net_migration_rate) <= rateCap + 1e-12);
    }
  }

  // High-rent-burden coastal metros lose net domestic migrants on Status Quo
  const sqProj = projectTrajectory(BASELINE, run(BASELINE, "status_quo", { horizon: 10 }));
  const sq10 = sqProj.turns[10];
  const miami = sq10.cityById.get("33100");
  const la = sq10.cityById.get("31080");
  assert.ok(miami.net_migration < 0, `Miami (31% rent burden) must lose net migrants on SQ, got ${miami.net_migration}`);
  assert.ok(la.net_migration < 0, `Los Angeles (26% rent burden) must lose net migrants on SQ, got ${la.net_migration}`);

  // Mobility lock-in under general_controls: holding shock constant, betaCtrl=0.85 shrinks migration magnitude
  const baseTurn = makeTurnState(BASELINE, { turn: 1, sectorYHat: new Float64Array(20).fill(1.02), betaCtrl: 0, chiPc: 0 });
  const ctrlTurn = makeTurnState(BASELINE, { turn: 1, sectorYHat: new Float64Array(20).fill(1.02), betaCtrl: 0.85, chiPc: 0.75 });
  const snapFree = projectTurn(BASELINE, baseTurn, baseTurn);
  const snapCtrl = projectTurn(BASELINE, ctrlTurn, ctrlTurn);
  const freeMag = snapFree.cities.reduce((a, c) => a + Math.abs(c.net_migration), 0);
  const ctrlMag = snapCtrl.cities.reduce((a, c) => a + Math.abs(c.net_migration), 0);
  assert.ok(ctrlMag < freeMag * 0.60, `general_controls lock-in should cut migration magnitude (${ctrlMag} vs ${freeMag})`);
});

test("Conservation under multi-sector shocks + strong tariff tilts (< 1e-12 across all tilt modes & extreme stress)", () => {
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

    const pol1 = makeTurnState(BASELINE, { turn: 10, sectorYHat: hats, sectorTradeOmega: omega, popHat: 1.05 });
    const snap1 = projectTurn(BASELINE, pol1, sqTurn);
    const tot1 = snap1.states.reduce((a, s) => a + s.gdp, 0) + snap1.akHi.gdp;
    assert.ok(Math.abs(tot1 - pol1.gdp) / pol1.gdp < 1e-12);

    const tiltVal = k === 19 ? -4.0 : -0.35 + 0.50 * rand();
    const pol2 = makeTurnState(BASELINE, { turn: 10, sectorYHat: hats, tradeTiltStrength: tiltVal, popHat: 1.05 });
    const snap2 = projectTurn(BASELINE, pol2, sqTurn);
    const tot2 = snap2.states.reduce((a, s) => a + s.gdp, 0) + snap2.akHi.gdp;
    assert.ok(Math.abs(tot2 - pol2.gdp) / pol2.gdp < 1e-12);
    for (const st of snap2.states) assert.ok(st.gdp > 0 && Number.isFinite(st.gdp));
    for (const ct of snap2.cities) assert.ok(ct.gdp > 0 && Number.isFinite(ct.gdp));

    const pol3 = makeTurnState(BASELINE, { turn: 10, sectorYHat: hats, tariffRate: 0.45, popHat: 1.05 });
    const snap3 = projectTurn(BASELINE, pol3, sqTurn);
    const tot3 = snap3.states.reduce((a, s) => a + s.gdp, 0) + snap3.akHi.gdp;
    assert.ok(Math.abs(tot3 - pol3.gdp) / pol3.gdp < 1e-12);
  }
});

test("Regional heterogeneity under Tariff Wall: Farm Belt & Detroit lose more vs SQ than Washington DC; yields track sectorEmpHats", () => {
  const sqTurn = makeTurnState(BASELINE, {
    turn: 10,
    sectorYHat: new Float64Array(20).fill(1.20),
    sectorEmpHats: new Float64Array(20).fill(1.05),
    popHat: 1.05,
    tariffRate: 0.03,
  });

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
  const totalGdp = snap.states.reduce((a, s) => a + s.gdp, 0) + snap.akHi.gdp;
  assert.ok(Math.abs(totalGdp - twTurn.gdp) / twTurn.gdp < 1e-12);

  const detroit = snap.cityById.get("19820");
  const dcMetro = snap.cityById.get("47900");
  assert.ok(detroit.gdpVsSq < dcMetro.gdpVsSq - 0.015);

  const byAbbr = new Map(snap.states.map((s) => [s.abbr, s]));
  const dcState = byAbbr.get("DC");
  for (const abbr of ["IA", "NE", "ND", "SD", "KS", "MI", "IN"]) {
    assert.ok(byAbbr.get(abbr).gdpVsSq < dcState.gdpVsSq - 0.015);
  }

  assert.ok(snap.topWinners[0].gdpVsSq > snap.topLosers[0].gdpVsSq);
  const nyc = snap.cityById.get("35620");
  const nycRaw = DATA.cities.find((c) => c.id === "35620");
  const expectedNycProd = WORKER_YIELD_SECTORS.production.reduce(
    (sum, sec) => sum + nycRaw.jobs[sec] * twEmp[SECTOR_INDEX[sec]],
    0,
  );
  assert.ok(Math.abs(nyc.yields.production - expectedNycProd) < 1e-6);
  assert.ok(Math.abs(nyc.yields.gold - nycRaw.yields.gold * nyc.gdpHat) / nyc.yields.gold < 1e-12);

  // Zero trade tilt check isolating trade channel (with zero migration params)
  const zeroMigParams = { ...Object.fromEntries(Object.entries(PARAMS_V2).map(([k, v]) => [k, v.value])), mig_income_elas: 0, mig_rent_elas: 0, mig_shortage_elas: 0 };
  const uniformTurn = makeTurnState(BASELINE, { turn: 5, sectorYHat: new Float64Array(20).fill(1.10), tariffRate: 0.03 });
  const uniformSnap = projectTurn(BASELINE, uniformTurn, sqTurn, { params: zeroMigParams });
  for (const st of uniformSnap.states) {
    assert.ok(Math.abs(st.gdpHat - 1.10) < 1e-12, `baseline tariff must have zero tilt on ${st.abbr}`);
  }
});

test("Regional shortage under synthetic Command Economy (S_t = 0.30) is heterogeneous and bounded", () => {
  const sqTurn = makeTurnState(BASELINE, { turn: 10, shortage: 0 });
  const cmTurn = makeTurnState(BASELINE, { turn: 10, shortage: 0.30 });
  const snap = projectTurn(BASELINE, cmTurn, sqTurn);

  const byAbbr = new Map(snap.states.map((s) => [s.abbr, s]));
  assert.ok(byAbbr.get("ND").shortage > byAbbr.get("DC").shortage + 0.10);
  assert.ok(snap.cityById.get("19820").shortage > snap.cityById.get("47900").shortage + 0.05);
  for (const st of snap.states) assert.ok(st.shortage > 0.10 && st.shortage <= 1.0);
  for (const ct of snap.cities) assert.ok(ct.shortage > 0.05 && ct.shortage <= 1.0);
});

test("projectCells maps all 10,530 hexes across all 5 lenses (incl. growth & migration) in < 2 ms with exact null on non-US cells", () => {
  const sqTurn = makeTurnState(BASELINE, { turn: 10, sectorYHat: new Float64Array(20).fill(1.15) });
  const polTurn = makeTurnState(BASELINE, {
    turn: 10,
    sectorYHat: new Float64Array(20).fill(1.05),
    tradeTiltStrength: -0.10,
    shortage: 0.25,
  });
  const snap = projectTurn(BASELINE, polTurn, sqTurn);
  const owner = DATA.world.owner;

  assert.deepEqual([...SIM_LENS_METRICS], ["prosperity", "shortage", "trade_exposure", "growth", "migration"]);
  for (const metric of SIM_LENS_METRICS) {
    const cells = projectCells(BASELINE, metric === "trade_exposure" ? null : snap, metric);
    assert.equal(cells.length, 10530);

    let usCount = 0;
    let nonUsCount = 0;
    for (let i = 0; i < cells.length; i++) {
      if (owner[i] < 0) {
        assert.equal(cells[i], null, `${metric}: non-US cell ${i} must be null`);
        nonUsCount++;
      } else {
        assert.equal(typeof cells[i], "number");
        assert.ok(Number.isFinite(cells[i]));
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

test("projection.js createSimView keeps city()/state() v0.1-identical and exposes memoized micro resolvers & rules metadata", () => {
  const customParams = withOverrides({ armington_sigma: 4.0, labor_supply_total: 0.45 });
  const traj = run(BASELINE, "nordic_model", { horizon: 10, params: customParams });
  const regProj = projectTrajectory(BASELINE, traj, { params: customParams });
  const snap10 = regProj.turns[10];

  const sv = createSimView({
    rev: 7,
    turn: 10,
    year: 2035,
    presetId: "nordic_model",
    presetLabel: "Nordic Model",
    policy: traj.turns[10].policy,
    national: traj.turns[10],
    sqNational: traj.sqTurns[10],
    regional: snap10,
    baseline: BASELINE,
    rulesSig: "ask.lsp",
    rulesCount: 2,
    isV1Legacy: false,
    params: customParams,
  });

  assert.equal(sv.rev, 7);
  assert.equal(sv.rulesSig, "ask.lsp");
  assert.equal(sv.rulesCount, 2);
  assert.equal(sv.isV1Legacy, false);
  assert.equal(sv.modelVersion, MODEL_VERSION);
  assert.equal(sv.params, customParams);

  // v0.1 lightweight city()/state() exact keys preserved
  const nycLight = sv.city("35620");
  assert.deepEqual(
    Object.keys(nycLight).sort(),
    ["gdp", "gdpHat", "gdpVsSq", "growth", "id", "name", "population", "shortage", "tradeOpen", "yields"],
  );
  const caIdx = BASELINE.regional.stateByAbbr.get("CA");
  const caLight = sv.state(caIdx);
  assert.deepEqual(
    Object.keys(caLight).sort(),
    ["abbr", "fips", "gdp", "gdpHat", "gdpVsSq", "idx", "name", "population", "shortage", "tradeOpen"],
  );

  // Lazy rev-memoized micro resolvers return identical frozen references on repeat calls
  const nycMicro1 = sv.cityMicro(DATA.cities.find((c) => c.id === "35620"));
  const nycMicro2 = sv.cityMicro("35620");
  assert.equal(nycMicro1, nycMicro2);
  assert.ok(Object.isFrozen(nycMicro1));
  assert.equal(nycMicro1.sectors.length, 20);
  assert.ok(nycMicro1.median_income > 0 && nycMicro1.median_rent > 0 && nycMicro1.home_value > 0);
  assert.ok(typeof nycMicro1.net_migration === "number" && Number.isFinite(nycMicro1.net_migration));

  // Null-employed micro keeps employed === null and jobs === null in cityMicro
  const palatkaMicro = sv.cityMicro("37260");
  assert.equal(palatkaMicro.employed, null);
  assert.equal(palatkaMicro.jobs, null);

  // stateMicro resolves by idx, fips, abbr, or state object and memoizes identically
  const caRaw = DATA.states[caIdx];
  const caMicro1 = sv.stateMicro(caIdx);
  const caMicro2 = sv.stateMicro(caRaw.fips);
  const caMicro3 = sv.stateMicro({ fips: caRaw.fips });
  assert.equal(caMicro1, caMicro2);
  assert.equal(caMicro1, caMicro3);
  assert.equal(caMicro1.sectors.length, 20);

  // nationMicro memoizes and provides complete 20-sector sim-to-sim baseline
  const natMicro1 = sv.nationMicro();
  const natMicro2 = sv.nationMicro();
  assert.equal(natMicro1, natMicro2);
  assert.equal(natMicro1.year, 2035);
  assert.equal(natMicro1.sectors.length, 20);
  assert.equal(natMicro1.gdp, traj.turns[10].gdp);

  // cells("sim-growth") and cells("growth") alias cleanly
  const growthCells = sv.cells("sim-growth");
  assert.equal(growthCells, sv.cells("growth"));
  assert.equal(growthCells.length, 10530);
});

test("codec.js v2 round-trips all 6 presets, all 4 lenses, custom 10-control schedules, and v1 legacy replay", () => {
  for (const [presetId, def] of Object.entries(PRESETS)) {
    for (const turn of [0, 1, 10, 20]) {
      for (const lens of SIM_LENS_METRICS) {
        const hash = encodeSimHash({
          presetId,
          schedule: [{ turn: 0, policy: def.policy }],
          turn,
          lens,
        });
        assert.equal(encodeURIComponent(hash), hash);
        const decoded = decodeSimHash(hash);
        assert.ok(decoded);
        assert.equal(decoded.version, SIM_VERSION);
        assert.equal(decoded.isV1Legacy, false);
        assert.equal(decoded.presetId, presetId);
        assert.equal(decoded.turn, turn);
        assert.equal(decoded.lens, lens);
        assert.deepEqual(decoded.schedule[0].policy, def.policy);
        assert.equal(encodeSimHash(decoded), hash);
      }
    }
  }

  // Legacy v1 replay preserves exact PRESETS_V1_FROZEN loadouts (flexible_market)
  const v1Nd = decodeSimHash("1.nd.10.pr~4.cm");
  assert.ok(v1Nd);
  assert.equal(v1Nd.version, 1);
  assert.equal(v1Nd.isV1Legacy, true);
  assert.deepEqual(v1Nd.schedule[0].policy, PRESETS_V1_FROZEN.nordic_model);
  assert.deepEqual(v1Nd.schedule[1].policy, PRESETS_V1_FROZEN.command_economy);

  // Exhaustive slider + 4-civic packing sanity
  const basePol = { ...PRESETS.status_quo.policy };
  for (const lab of CIVICS.labour.options) {
    const tp = { ...basePol, labour: lab.id };
    assert.deepEqual(unpackPolicy(packPolicy(tp)), tp);
  }
  assert.equal(decodeSimHash("4.nd.10"), null);
  assert.equal(decodeSimHash("2.nd.10!zz0"), null);
});

/** Strip JS comments and string/template literals, returning all standalone numeric literals. */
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

test("v0.5 golden identity: exact (< 1e-12) match against tests/js/v02_golden.json regional checksums across all 6 presets", () => {
  const goldenV02 = readJson("tests/js/v02_golden.json");
  let maxRelDiff = 0;

  for (const [presetId, frozenPolicy] of Object.entries(PRESETS_V2_FROZEN)) {
    assert.equal(frozenPolicy.housing, "status_quo_zoning");
    const traj = run(BASELINE, frozenPolicy, { horizon: 10 });
    const proj = projectTrajectory(BASELINE, traj);

    for (const t of goldenV02.sampleTurns) {
      const snap = proj.turns[t];
      const expected = goldenV02.presets[presetId].regional[String(t)];
      const actual = {
        stateGdpSum: snap.states.reduce((a, s) => a + s.gdp, 0),
        akHiGdp: snap.akHi.gdp,
        cityGdpSum: snap.cities.reduce((a, c) => a + c.gdp, 0),
        txPop: snap.states.find((s) => s.abbr === "TX").population,
        caPop: snap.states.find((s) => s.abbr === "CA").population,
        houstonGdp: snap.cityById.get("26420").gdp,
      };
      for (const field of goldenV02.regionalFields) {
        const relDiff = Math.abs(actual[field] - expected[field]) / Math.max(1, Math.abs(expected[field]));
        if (relDiff > maxRelDiff) maxRelDiff = relDiff;
        assert.ok(
          relDiff < 1e-12,
          `v02_golden regional mismatch ${presetId} T${t}.${field}: got=${actual[field]} exp=${expected[field]} rel=${relDiff}`,
        );
      }
      // Zero overrides means zero municipal spreads across all 50 units
      for (let u = 0; u < snap.stateMuniSpread.length; u++) {
        assert.equal(snap.stateMuniSpread[u], 0);
      }
      assert.equal(snap.statePolicySummary.overriddenCount, 0);
    }
  }
  assert.ok(maxRelDiff < 1e-12, `max regional golden relDiff=${maxRelDiff}`);
});

test("v0.5 federalism.js: strict normalization (49 CONUS+DC, rejects AK/HI), zero-literal & DOM-free guard, and StateAgg", () => {
  // Zero magic numeric literals and DOM-free sim-only imports in federalism.js
  const fedSrc = fs.readFileSync(path.join(ROOT, "web/js/sim/federalism.js"), "utf8");
  const allowed = new Set([0, 1, 2, DT, 1e-12]);
  const illegal = extractNumericLiterals(fedSrc).filter((x) => !allowed.has(x));
  assert.deepEqual(illegal, [], `federalism.js contains unregistered numeric literals: ${illegal.join(", ")}`);
  assert.ok(!/\b(document|window)\s*\./.test(fedSrc), "federalism.js must be DOM-free");
  for (const m of fedSrc.matchAll(/from\s+["']([^"']+)["']/g)) {
    assert.ok(m[1].startsWith("./"), `federalism.js imports outside web/js/sim/: ${m[1]}`);
  }

  // normalizeStateOverrides rejects AK/HI/bogus, clamps/snaps taxDelta, and drops neutral entries
  const norm = normalizeStateOverrides({
    CA: { taxDelta: 0.99, housing: "rent_freeze_alloc", labour: "rigid_mandates" },
    TX: { taxDelta: -0.026, housing: "by_right_abundance", labour: null },
    FL: { taxDelta: 0, housing: null, labour: null },
    NY: { taxDelta: 0.004, housing: "invalid_housing", labour: "invalid_labour" },
    AK: { taxDelta: -0.04, housing: "by_right_abundance", labour: null },
    HI: { taxDelta: 0.04, housing: "exclusionary_zoning", labour: null },
    ZZ: { taxDelta: 0.02, housing: null, labour: null },
  });
  assert.deepEqual(Object.keys(norm), ["CA", "TX"]);
  assert.equal(norm.CA.taxDelta, STATE_TAX_DELTA_RANGE.max);
  assert.equal(norm.TX.taxDelta, -0.03);
  assert.equal(norm.AK, undefined);
  assert.equal(norm.HI, undefined);

  // Empty overrides produce strictly zero StateAgg
  const emptyAgg = aggregateStateOverrides(BASELINE, {}, PRESETS.status_quo.policy);
  assert.equal(emptyAgg.overriddenCount, 0);
  assert.equal(emptyAgg.isEmpty, true);
  for (const k of [
    "dTaxLabor", "dTaxCorp", "dTaxCons",
    "dHousingOmega", "dHousingShelter", "dHousingSup", "dHousingShortage", "dHousingLock",
    "dLabourOmega", "dNairu", "dWageComp", "overriddenGdpShare",
  ]) {
    assert.equal(emptyAgg[k], 0, `empty StateAgg.${k} must be strictly 0`);
  }

  // Active CA-only override produces exact GDP-weighted deltas
  const caIdx = BASELINE.regional.stateByAbbr.get("CA");
  const wCa = BASELINE.regional.stateGdp0[caIdx] / BASELINE.gdp0;
  const caOv = { CA: { taxDelta: 0.04, housing: "rent_freeze_alloc", labour: "rigid_mandates" } };
  const caAgg = aggregateStateOverrides(BASELINE, caOv, PRESETS.status_quo.policy);
  assert.equal(caAgg.overriddenCount, 1);
  assert.equal(caAgg.isEmpty, false);
  assert.ok(Math.abs(caAgg.dTaxLabor - wCa * 0.04 * PARAMS_V3.fed_tax_wt_labor.value) < 1e-12);
  assert.ok(Math.abs(caAgg.dTaxCorp - wCa * 0.04 * PARAMS_V3.fed_tax_wt_corp.value) < 1e-12);
  assert.ok(Math.abs(caAgg.dTaxCons - wCa * 0.04 * PARAMS_V3.fed_tax_wt_cons.value) < 1e-12);
  assert.ok(caAgg.dHousingOmega < 0 && caAgg.dLabourOmega < 0 && caAgg.dNairu > 0 && caAgg.dHousingShortage > 0);

  // resolveEffectiveStatePolicy rejects AK/HI back to national defaults
  const effAk = resolveEffectiveStatePolicy("AK", { AK: { taxDelta: -0.05 } }, PRESETS.status_quo.policy);
  assert.equal(effAk.hasOverride, false);
  assert.equal(effAk.taxDelta, 0);
  assert.equal(STATE_ABBRS.includes("AK"), false);
  assert.equal(STATE_ABBRS.includes("HI"), false);

  // stepStateCompetitiveness centers kCentered to zero GDP-weighted mean
  const fedStep = stepStateCompetitiveness(BASELINE, FEDERALISM_SCENARIOS.ca_tx_fl.overrides, null, PRESETS.status_quo.policy);
  let kWeightedMean = 0;
  for (let u = 0; u < BASELINE.regional.nStateUnits; u++) {
    kWeightedMean += (BASELINE.regional.stateGdp0[u] / BASELINE.gdp0) * fedStep.kCentered[u];
  }
  assert.ok(Math.abs(kWeightedMean) < 1e-12, `centered k weighted mean=${kWeightedMean}`);
});

test("v0.5 Federalism scenarios (ca_tx_fl, ca_tx_fl_mirror, divergent_regions, divergent_regions_mirror): symmetric comparative statics, state rent-freeze shortage, & 20-turn conservation", () => {
  const checkConservation = (scenarioId, traj, proj) => {
    assert.equal(proj.turns.length, 21);
    for (let t = 0; t <= 20; t++) {
      const snap = proj.turns[t];
      const nat = traj.turns[t];

      // Zero-sum domestic migration & population conservation (< 1e-6) on BOTH ledgers
      const stateMigSum = snap.states.reduce((a, s) => a + s.net_migration, 0) + snap.akHi.net_migration;
      assert.ok(Math.abs(stateMigSum) < 1e-6, `${scenarioId} T${t} state+AK_HI net_migration sum=${stateMigSum}`);

      const statePopSum = snap.states.reduce((a, s) => a + s.population, 0) + snap.akHi.population;
      assert.ok(
        Math.abs(statePopSum - nat.population) < 1e-6,
        `${scenarioId} T${t} state+AK_HI pop conservation err=${Math.abs(statePopSum - nat.population)}`,
      );

      const cityMigSum = snap.cities.reduce((a, c) => a + c.net_migration, 0) + snap.rural.net_migration;
      assert.ok(Math.abs(cityMigSum) < 1e-6, `${scenarioId} T${t} city+rural net_migration sum=${cityMigSum}`);

      const cityPopSum = snap.cities.reduce((a, c) => a + c.population, 0) + snap.rural.population;
      assert.ok(
        Math.abs(cityPopSum - nat.population) < 1e-6,
        `${scenarioId} T${t} city+rural pop conservation err=${Math.abs(cityPopSum - nat.population)}`,
      );

      // Exact GDP conservation (< 1e-12)
      const stateGdpSum = snap.states.reduce((a, s) => a + s.gdp, 0) + snap.akHi.gdp;
      assert.ok(
        Math.abs(stateGdpSum - nat.gdp) / nat.gdp < 1e-12,
        `${scenarioId} T${t} GDP conservation err=${Math.abs(stateGdpSum - nat.gdp) / nat.gdp}`,
      );
    }
  };

  // Forward symmetric scenarios: CA (+3 pp, restrictive zoning) vs TX/FL (-3 pp, by-right permitting)
  for (const scenarioId of ["ca_tx_fl", "divergent_regions"]) {
    const overrides = FEDERALISM_SCENARIOS[scenarioId].overrides;
    const traj = run(BASELINE, "status_quo", { horizon: 20, stateOverrides: overrides });
    const proj = projectTrajectory(BASELINE, traj, { stateOverrides: overrides });
    checkConservation(scenarioId, traj, proj);

    const snap10 = proj.turns[10];
    const byAbbr = new Map(snap10.states.map((s) => [s.abbr, s]));
    const ca = byAbbr.get("CA");
    const tx = byAbbr.get("TX");
    const fl = byAbbr.get("FL");

    assert.ok(ca.net_migration < 0 && ca.cum_migration_rate < -0.04, `${scenarioId} CA must see sustained net outflow, got ${ca.cum_migration_rate}`);
    assert.ok(ca.gdpVsSq < -0.04, `${scenarioId} CA GDP vs SQ (${ca.gdpVsSq}) must trail baseline significantly`);
    assert.ok(ca.vsSq.median_rent > 0.10, `${scenarioId} CA restrictive zoning should raise median rent vs SQ, got ${ca.vsSq.median_rent}`);
    assert.ok(ca.hasOverride === true);

    assert.ok(tx.net_migration > 0 && tx.cum_migration_rate > 0.04, `${scenarioId} TX must gain net domestic migrants, got ${tx.cum_migration_rate}`);
    assert.ok(tx.gdpVsSq > 0.04, `${scenarioId} TX GDP vs SQ (${tx.gdpVsSq}) must beat baseline`);
    assert.equal(tx.muniSpread, 0);

    assert.ok(fl.net_migration > 0 && fl.cum_migration_rate > 0.03, `${scenarioId} FL must gain net domestic migrants, got ${fl.cum_migration_rate}`);
    assert.ok(fl.gdpVsSq > 0.04, `${scenarioId} FL GDP vs SQ (${fl.gdpVsSq}) must beat baseline`);
    assert.ok(fl.vsSq.median_rent < -0.08, `${scenarioId} FL by-right permitting should reduce median rent vs SQ, got ${fl.vsSq.median_rent}`);
    assert.equal(fl.muniSpread, 0);

    if (scenarioId === "ca_tx_fl") {
      assert.ok(ca.muniSpread > 0, `ca_tx_fl CA should incur smooth municipal credit spread, got ${ca.muniSpread}`);
      assert.equal(ca.shortage, 0, "symmetric exclusionary_zoning package must have 0 rationing shortage");
      assert.equal(tx.shortage, 0);
      assert.equal(snap10.statePolicySummary.overriddenCount, 3);
      assert.deepEqual(snap10.statePolicySummary.overriddenAbbrs, ["CA", "FL", "TX"]);
    } else {
      assert.equal(snap10.statePolicySummary.overriddenCount, 15);
    }
  }

  // Mirror symmetry test: ca_tx_fl_mirror & divergent_regions_mirror flip CA to net inflow/GDP gain
  // and TX/FL to net outflow/GDP loss while preserving exact < 1e-6 pop & < 1e-12 GDP conservation!
  for (const mirrorId of ["ca_tx_fl_mirror", "divergent_regions_mirror"]) {
    const overrides = FEDERALISM_SCENARIOS[mirrorId].overrides;
    const traj = run(BASELINE, "status_quo", { horizon: 20, stateOverrides: overrides });
    const proj = projectTrajectory(BASELINE, traj, { stateOverrides: overrides });
    checkConservation(mirrorId, traj, proj);

    const snap10 = proj.turns[10];
    const byAbbr = new Map(snap10.states.map((s) => [s.abbr, s]));
    const ca = byAbbr.get("CA");
    const tx = byAbbr.get("TX");
    const fl = byAbbr.get("FL");

    assert.ok(ca.net_migration > 0 && ca.cum_migration_rate > 0.04, `${mirrorId} CA must flip to net inflow, got ${ca.cum_migration_rate}`);
    assert.ok(ca.gdpVsSq > 0.04, `${mirrorId} CA must flip to GDP gain vs SQ, got ${ca.gdpVsSq}`);
    assert.ok(ca.vsSq.median_rent < -0.08, `${mirrorId} CA by-right permitting should ease rent vs SQ, got ${ca.vsSq.median_rent}`);
    assert.equal(ca.muniSpread, 0, `${mirrorId} CA must have 0 muni spread under lower taxes/by-right`);

    assert.ok(tx.net_migration < 0 && tx.cum_migration_rate < -0.04, `${mirrorId} TX must flip to net outflow, got ${tx.cum_migration_rate}`);
    assert.ok(tx.gdpVsSq < -0.04, `${mirrorId} TX must flip to GDP loss vs SQ, got ${tx.gdpVsSq}`);
    assert.ok(tx.muniSpread > 0, `${mirrorId} TX should incur smooth municipal credit spread, got ${tx.muniSpread}`);

    assert.ok(fl.net_migration < 0 && fl.cum_migration_rate < -0.04, `${mirrorId} FL must flip to net outflow, got ${fl.cum_migration_rate}`);
    assert.ok(fl.gdpVsSq < -0.04, `${mirrorId} FL must flip to GDP loss vs SQ, got ${fl.gdpVsSq}`);
    assert.ok(fl.vsSq.median_rent > 0.10, `${mirrorId} FL restrictive zoning should raise rent vs SQ, got ${fl.vsSq.median_rent}`);
    assert.ok(fl.muniSpread > 0, `${mirrorId} FL should incur smooth municipal credit spread, got ${fl.muniSpread}`);
  }

  // State-level rent_freeze_alloc override produces local housing waitlist shortage on overridden state only
  const rfOv = { CA: { taxDelta: 0, housing: "rent_freeze_alloc", labour: null } };
  const rfProj = projectTrajectory(BASELINE, run(BASELINE, "status_quo", { horizon: 10, stateOverrides: rfOv }), { stateOverrides: rfOv });
  const rfBy = new Map(rfProj.turns[10].states.map((s) => [s.abbr, s]));
  assert.ok(rfBy.get("CA").shortage > 0.05, `CA rent_freeze_alloc must generate waitlist shortage, got ${rfBy.get("CA").shortage}`);
  assert.equal(rfBy.get("TX").shortage, 0);
});

test("v0.5 Cross-state metro footprint-area blending: NYC (35620 NY/NJ) and DC (47900 VA/MD) respond proportionally to secondary states", () => {
  const reg = BASELINE.regional;
  assert.equal(reg.cityStateShares.length, 524);
  for (let c = 0; c < reg.nCities; c++) {
    const shares = reg.cityStateShares[c];
    assert.ok(Array.isArray(shares) && shares.length >= 1, `city ${c} missing cityStateShares`);
    const sum = shares.reduce((a, e) => a + e.share, 0);
    assert.ok(Math.abs(sum - 1) < 1e-12, `city ${c} state shares sum=${sum}`);
  }

  const nycIdx = reg.cityById.get("35620");
  const dcIdx = reg.cityById.get("47900");
  const nycShares = reg.cityStateShares[nycIdx];
  const dcShares = reg.cityStateShares[dcIdx];

  const njShareNyc = nycShares.find((e) => e.abbr === "NJ")?.share ?? 0;
  const nyShareNyc = nycShares.find((e) => e.abbr === "NY")?.share ?? 0;
  assert.ok(njShareNyc > 0.3 && nyShareNyc > 0.3, `NYC must span NY & NJ, got ${JSON.stringify(nycShares)}`);

  const vaShareDc = dcShares.find((e) => e.abbr === "VA")?.share ?? 0;
  const mdShareDc = dcShares.find((e) => e.abbr === "MD")?.share ?? 0;
  assert.ok(vaShareDc > 0.4 && mdShareDc > 0.2, `DC metro must span VA & MD by mapped area, got ${JSON.stringify(dcShares)}`);

  // Direct blendMetroStateOverride exactness check
  const probe = new Float64Array(reg.nStateUnits);
  probe[reg.stateByAbbr.get("NJ")] = 1;
  assert.ok(Math.abs(blendMetroStateOverride(BASELINE, nycIdx, probe) - njShareNyc) < 1e-12);

  // Overriding NJ alone moves NYC proportionally between 0 and overriding both NY + NJ
  const pkg = { taxDelta: -0.04, housing: "by_right_abundance", labour: null };
  const njOnlyOv = { NJ: pkg };
  const nyNjOv = { NY: pkg, NJ: pkg };
  const projNj = projectTrajectory(BASELINE, run(BASELINE, "status_quo", { horizon: 10, stateOverrides: njOnlyOv }), { stateOverrides: njOnlyOv });
  const projNyNj = projectTrajectory(BASELINE, run(BASELINE, "status_quo", { horizon: 10, stateOverrides: nyNjOv }), { stateOverrides: nyNjOv });
  const nycNj = projNj.turns[10].cityById.get("35620");
  const nycBoth = projNyNj.turns[10].cityById.get("35620");
  assert.ok(nycNj.gdpVsSq > 0.02, `NJ-only override must lift NYC GDP vs SQ, got ${nycNj.gdpVsSq}`);
  assert.ok(nycNj.gdpVsSq < nycBoth.gdpVsSq, `NJ-only NYC gain (${nycNj.gdpVsSq}) must be strictly below NY+NJ gain (${nycBoth.gdpVsSq})`);
  assert.ok(nycNj.cum_migration_rate > 0.02 && nycNj.cum_migration_rate < nycBoth.cum_migration_rate);

  // Overriding VA alone moves DC metro (47900) proportionally between 0 and overriding VA + MD
  const vaOnlyOv = { VA: pkg };
  const vaMdOv = { VA: pkg, MD: pkg };
  const projVa = projectTrajectory(BASELINE, run(BASELINE, "status_quo", { horizon: 10, stateOverrides: vaOnlyOv }), { stateOverrides: vaOnlyOv });
  const projVaMd = projectTrajectory(BASELINE, run(BASELINE, "status_quo", { horizon: 10, stateOverrides: vaMdOv }), { stateOverrides: vaMdOv });
  const dcVa = projVa.turns[10].cityById.get("47900");
  const dcBoth = projVaMd.turns[10].cityById.get("47900");
  assert.ok(dcVa.gdpVsSq > 0.03, `VA-only override must lift DC metro GDP vs SQ, got ${dcVa.gdpVsSq}`);
  assert.ok(dcVa.gdpVsSq < dcBoth.gdpVsSq, `VA-only DC gain (${dcVa.gdpVsSq}) must be strictly below VA+MD gain (${dcBoth.gdpVsSq})`);
  assert.ok(dcVa.vsSq.median_rent < -0.02, `VA-only by-right permitting must ease DC metro rent vs SQ`);
});

test("v0.5 Geographic housing supply proxy & Housing civic comparative statics across constrained vs unconstrained metros", () => {
  const reg = BASELINE.regional;
  const geoBase = PARAMS_V3.housing_geo_base.value;

  for (let c = 0; c < reg.nCities; c++) {
    assert.ok(reg.cityGeoConstraint[c] >= 0.05 - 1e-12 && reg.cityGeoConstraint[c] <= 0.95 + 1e-12);
    assert.ok(Math.abs(reg.cityGeoElasticity[c] - (geoBase + reg.cityGeoConstraint[c])) < 1e-12);
  }
  for (let u = 0; u < reg.nStateUnits; u++) {
    assert.ok(reg.stateGeoConstraint[u] >= 0.05 - 1e-12 && reg.stateGeoConstraint[u] <= 0.95 + 1e-12);
    assert.ok(Math.abs(reg.stateGeoElasticity[u] - (geoBase + reg.stateGeoConstraint[u])) < 1e-12);
  }

  // Coastal/water/steep/wetland constrained metros rank above flat inland metros
  const geoOf = (id) => reg.cityGeoConstraint[reg.cityById.get(id)];
  const miamiGeo = geoOf("33100");
  const laGeo = geoOf("31080");
  const sfGeo = geoOf("41860");
  const dallasGeo = geoOf("19100");
  const columbusGeo = geoOf("18140");
  assert.ok(miamiGeo > laGeo && laGeo > dallasGeo && dallasGeo > columbusGeo, `geo ordering failed: mia=${miamiGeo} la=${laGeo} dal=${dallasGeo} cmh=${columbusGeo}`);
  assert.ok(sfGeo > dallasGeo + 0.30, `SF (${sfGeo}) must be much more constrained than Dallas (${dallasGeo})`);

  // By-right permitting relieves rents more in constrained Miami/SF than flat Columbus; rent_freeze creates waitlists
  const sqPol = PRESETS.status_quo.policy;
  const brProj = projectTrajectory(BASELINE, run(BASELINE, { ...sqPol, housing: "by_right_abundance" }, { horizon: 10 }));
  const exProj = projectTrajectory(BASELINE, run(BASELINE, { ...sqPol, housing: "exclusionary_zoning" }, { horizon: 10 }));
  const frProj = projectTrajectory(BASELINE, run(BASELINE, { ...sqPol, housing: "rent_freeze_alloc" }, { horizon: 10 }));

  const miaBr = brProj.turns[10].cityById.get("33100");
  const cmhBr = brProj.turns[10].cityById.get("18140");
  const miaEx = exProj.turns[10].cityById.get("33100");
  const miaFr = frProj.turns[10].cityById.get("33100");
  const cmhFr = frProj.turns[10].cityById.get("18140");

  assert.ok(miaBr.vsSq.median_rent < cmhBr.vsSq.median_rent, `by-right rent drop in Miami (${miaBr.vsSq.median_rent}) should exceed Columbus (${cmhBr.vsSq.median_rent})`);
  assert.ok(miaEx.vsSq.median_rent > 0.10, `exclusionary_zoning must raise Miami rents, got ${miaEx.vsSq.median_rent}`);
  assert.ok(miaFr.shortage > cmhFr.shortage && miaFr.shortage > 0.08, `rent_freeze_alloc waitlist in Miami (${miaFr.shortage}) > Columbus (${cmhFr.shortage})`);
  assert.ok(miaFr.vsSq.median_rent < 0, `rent_freeze_alloc caps statutory headline rent (${miaFr.vsSq.median_rent})`);
});

test("v0.5 Migration lens (projectCells 'migration') < 2 ms & finite bounds + AK/HI display split conservation (< 1e-12)", () => {
  const ov = FEDERALISM_SCENARIOS.ca_tx_fl.overrides;
  const traj = run(BASELINE, "status_quo", { horizon: 10, stateOverrides: ov });
  const proj = projectTrajectory(BASELINE, traj, { stateOverrides: ov });
  const snap10 = proj.turns[10];
  const owner = DATA.world.owner;

  const migCells = projectCells(BASELINE, snap10, "migration");
  assert.equal(migCells.length, 10530);

  let usCount = 0;
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < migCells.length; i++) {
    if (owner[i] < 0) {
      assert.equal(migCells[i], null);
    } else {
      const v = migCells[i];
      assert.equal(typeof v, "number");
      assert.ok(Number.isFinite(v), `migration cell ${i} must be finite`);
      assert.ok(v > -0.5 && v < 0.5, `migration cell ${i}=${v} out of sane bounds`);
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
      const ci = BASELINE.regional.cellToCity[i];
      const st = BASELINE.regional.cellToState[i];
      assert.equal(v, ci >= 0 ? snap10.cityCumMigRate[ci] : snap10.stateCumMigRate[st]);
      usCount++;
    }
  }
  assert.equal(usCount, 4807);
  assert.ok(minVal < -0.05 && maxVal > 0.05, `ca_tx_fl migration lens should span negative and positive movers: [${minVal}, ${maxVal}]`);

  const N_RUNS = 20;
  const t0 = performance.now();
  for (let r = 0; r < N_RUNS; r++) projectCells(BASELINE, snap10, "migration");
  const avgMs = (performance.now() - t0) / N_RUNS;
  assert.ok(avgMs < 2.0, `projectCells("migration") took ${avgMs.toFixed(3)} ms (budget < 2 ms)`);

  // AK/HI display split conservation (< 1e-12) across all turns 0..10
  for (let t = 0; t <= 10; t++) {
    const snap = proj.turns[t];
    const sp = snap.akHiSplit;
    assert.ok(sp && sp.AK && sp.HI, `T${t} missing akHiSplit`);
    assert.equal(sp.AK.isOffMap, true);
    assert.equal(sp.HI.isOffMap, true);
    assert.equal(sp.AK.simulatedJointlyWith, "HI");
    assert.equal(sp.HI.simulatedJointlyWith, "AK");

    const popErr = Math.abs(sp.AK.population + sp.HI.population - snap.akHi.population);
    assert.ok(popErr / Math.max(1, snap.akHi.population) < 1e-12 && popErr < 1e-8, `T${t} AK+HI pop conservation err=${popErr}`);

    const empErr = Math.abs(sp.AK.employed + sp.HI.employed - snap.akHi.employed);
    assert.ok(empErr / Math.max(1, snap.akHi.employed) < 1e-12 && empErr < 1e-8, `T${t} AK+HI emp conservation err=${empErr}`);

    const migErr = Math.abs(sp.AK.net_migration + sp.HI.net_migration - snap.akHi.net_migration);
    assert.ok(migErr < 1e-8, `T${t} AK+HI net_migration conservation err=${migErr}`);

    const gdpErr = Math.abs(sp.AK.gdp + sp.HI.gdp + sp.overseasGovGdp - snap.akHi.gdp) / Math.max(1, snap.akHi.gdp);
    assert.ok(gdpErr < 1e-12, `T${t} AK+HI+overseas GDP conservation err=${gdpErr}`);
  }

  // Turn-0 AK/HI sourced baseline sanity (AK mining dominance, HI higher home value & pop)
  const sp0 = proj.turns[0].akHiSplit;
  assert.ok(Math.abs(sp0.AK.population - 740133) < 1e-6);
  assert.ok(Math.abs(sp0.HI.population - 1429957) < 1e-6);
  assert.ok(sp0.AK.gdp_by_industry.mining > sp0.HI.gdp_by_industry.mining * 10);
  assert.ok(sp0.HI.home_value > sp0.AK.home_value * 2);
});
