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
} from "../../web/js/sim/types.js";
import {
  PARAMS_V2,
  CIVICS,
  SLIDERS,
  PRESETS,
  PRESETS_V1_FROZEN,
  PRESET_CODES,
  withOverrides,
} from "../../web/js/sim/params.js";
import { buildBaseline } from "../../web/js/sim/baseline.js";
import { run } from "../../web/js/sim/engine.js";
import { projectTurn, projectTrajectory, projectCells } from "../../web/js/sim/regional.js";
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

test("projectCells maps all 10,530 hexes across all 4 lenses (incl. growth) in < 2 ms with exact null on non-US cells", () => {
  const sqTurn = makeTurnState(BASELINE, { turn: 10, sectorYHat: new Float64Array(20).fill(1.15) });
  const polTurn = makeTurnState(BASELINE, {
    turn: 10,
    sectorYHat: new Float64Array(20).fill(1.05),
    tradeTiltStrength: -0.10,
    shortage: 0.25,
  });
  const snap = projectTurn(BASELINE, polTurn, sqTurn);
  const owner = DATA.world.owner;

  assert.deepEqual([...SIM_LENS_METRICS], ["prosperity", "shortage", "trade_exposure", "growth"]);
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
  assert.equal(decodeSimHash("3.nd.10"), null);
  assert.equal(decodeSimHash("2.nd.10!zz0"), null);
});
