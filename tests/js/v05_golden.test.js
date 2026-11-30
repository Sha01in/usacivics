import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildBaseline } from "../../web/js/sim/baseline.js";
import { run } from "../../web/js/sim/engine.js";
import { projectTrajectory } from "../../web/js/sim/regional.js";
import { evaluateTrajectoryEvents } from "../../web/js/sim/events.js";
import { PARAMS_V3, PRESETS, FEDERALISM_SCENARIOS, SHOCK_PROFILES } from "../../web/js/sim/params.js";
import { SHOCK_IDS } from "../../web/js/sim/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

const GOLDEN = readJson("tests/js/v05_golden.json");
const BASELINE = buildBaseline({
  nation: readJson("web/data/nation.json"),
  states: readJson("web/data/states.json"),
  cities: readJson("web/data/cities.json"),
  counties: readJson("web/data/counties.json"),
  trade: readJson("web/data/trade.json"),
  world: readJson("web/data/world.json"),
  macro: readJson("web/data/macro_baseline.json"),
});

function extractRegionalRow(snap) {
  let stateGdpSum = 0;
  let statePopSum = 0;
  let stateNetMigAbsSum = Math.abs(snap.akHi.net_migration);
  let stateGdpChecksum = 0;
  let statePopChecksum = 0;
  let stateShortageChecksum = 0;
  let stateMuniSpreadChecksum = 0;
  let caGdp = 0;
  let txGdp = 0;
  let flGdp = 0;
  let caPop = 0;
  let txPop = 0;
  let flPop = 0;

  for (let s = 0; s < snap.states.length; s++) {
    const st = snap.states[s];
    const w = s + 1;
    stateGdpSum += st.gdp;
    statePopSum += st.population;
    stateNetMigAbsSum += Math.abs(st.net_migration);
    stateGdpChecksum += w * st.gdp;
    statePopChecksum += w * st.population;
    stateShortageChecksum += w * st.shortage;
    stateMuniSpreadChecksum += w * (st.muniSpread ?? 0);
    if (st.abbr === "CA") {
      caGdp = st.gdp;
      caPop = st.population;
    } else if (st.abbr === "TX") {
      txGdp = st.gdp;
      txPop = st.population;
    } else if (st.abbr === "FL") {
      flGdp = st.gdp;
      flPop = st.population;
    }
  }

  let cityGdpSum = 0;
  let cityGdpChecksum = 0;
  let cityPopChecksum = 0;
  let cityShortageChecksum = 0;
  for (let c = 0; c < snap.cities.length; c++) {
    const ci = snap.cities[c];
    const w = c + 1;
    cityGdpSum += ci.gdp;
    cityGdpChecksum += w * ci.gdp;
    cityPopChecksum += w * ci.population;
    cityShortageChecksum += w * ci.shortage;
  }

  return {
    stateGdpSum,
    akHiGdp: snap.akHi.gdp,
    akHiPop: snap.akHi.population,
    akHiNetMig: snap.akHi.net_migration,
    akHiShortage: snap.akHi.shortage,
    statePopSum,
    stateNetMigAbsSum,
    stateGdpChecksum,
    statePopChecksum,
    stateShortageChecksum,
    stateMuniSpreadChecksum,
    cityGdpSum,
    cityGdpChecksum,
    cityPopChecksum,
    cityShortageChecksum,
    caGdp,
    txGdp,
    flGdp,
    caPop,
    txPop,
    flPop,
    houstonGdp: snap.cityById.get("26420").gdp,
    nycGdp: snap.cityById.get("35620").gdp,
  };
}

function serializeEvents(evtLog) {
  return evtLog.all.map((e) => ({
    id: e.id,
    status: e.status,
    onsetTurn: e.onsetTurn,
    onsetYear: e.onsetYear,
    resolvedTurn: e.resolvedTurn,
    stateAbbr: e.stateAbbr,
    metricLabel: e.metricLabel,
    metricValue: e.metricValue,
    summary: e.summary,
  }));
}

function assertCaseExact(label, expected, policyOrPreset, opts = {}) {
  const traj = run(BASELINE, policyOrPreset, { horizon: 10, ...opts });
  const proj = projectTrajectory(BASELINE, traj, { stateOverrides: opts.stateOverrides ?? null });
  const evtLog = evaluateTrajectoryEvents(traj.turns, proj.turns, PARAMS_V3);

  let maxNationalDiff = 0;
  let maxRegionalDiff = 0;

  for (const t of GOLDEN.sampleTurns) {
    const expNat = expected.turns[String(t)];
    const actNat = traj.turns[t];
    for (const f of GOLDEN.nationalFields) {
      const diff = Math.abs(actNat[f] - expNat[f]);
      if (diff > maxNationalDiff) maxNationalDiff = diff;
      assert.equal(
        actNat[f],
        expNat[f],
        `v0.5 golden national drift ${label} T${t}.${f}: got=${actNat[f]} exp=${expNat[f]} diff=${diff}`,
      );
    }

    const expReg = expected.regional[String(t)];
    const actReg = extractRegionalRow(proj.turns[t]);
    for (const f of GOLDEN.regionalFields) {
      const diff = Math.abs(actReg[f] - expReg[f]);
      if (diff > maxRegionalDiff) maxRegionalDiff = diff;
      assert.equal(
        actReg[f],
        expReg[f],
        `v0.5 golden regional drift ${label} T${t}.${f}: got=${actReg[f]} exp=${expReg[f]} diff=${diff}`,
      );
    }
  }

  assert.equal(maxNationalDiff, 0, `${label}: national maxAbsDiff must be 0.0`);
  assert.equal(maxRegionalDiff, 0, `${label}: outer regional maxAbsDiff must be 0.0`);

  assert.deepEqual(
    serializeEvents(evtLog),
    expected.events,
    `v0.5 golden events drift for ${label}`,
  );
  assert.deepEqual(
    evtLog.activeByTurn,
    expected.activeByTurn,
    `v0.5 golden activeByTurn drift for ${label}`,
  );

  // Nested AK/HI conservation (< 1e-12 relative) across all turns 0..10
  for (let t = 0; t <= 10; t++) {
    const snap = proj.turns[t];
    const sp = snap.akHiSplit;
    assert.ok(sp && sp.AK && sp.HI, `${label} T${t}: missing akHiSplit`);

    const popErrRel = Math.abs(sp.AK.population + sp.HI.population - snap.akHi.population)
      / Math.max(1, snap.akHi.population);
    assert.ok(popErrRel < 1e-12, `${label} T${t}: AK+HI pop relErr=${popErrRel}`);

    const gdpErrRel = Math.abs(sp.AK.gdp + sp.HI.gdp + sp.overseasGovGdp - snap.akHi.gdp)
      / Math.max(1, snap.akHi.gdp);
    assert.ok(gdpErrRel < 1e-12, `${label} T${t}: AK+HI+overseas GDP relErr=${gdpErrRel}`);

    const migScale = Math.max(1, Math.abs(snap.akHi.net_migration), snap.akHi.population);
    const migErrRel = Math.abs(sp.AK.net_migration + sp.HI.net_migration - snap.akHi.net_migration) / migScale;
    assert.ok(migErrRel < 1e-12, `${label} T${t}: AK+HI netMig relErr=${migErrRel}`);

    const empErrRel = Math.abs(sp.AK.employed + sp.HI.employed - snap.akHi.employed)
      / Math.max(1, snap.akHi.employed);
    assert.ok(empErrRel < 1e-12, `${label} T${t}: AK+HI emp relErr=${empErrRel}`);
  }
}

test("v0.5.0 golden baseline: 0.0 exact identity on all 6 presets (national, 50-unit ledger, 524 CBSAs, events) + < 1e-12 AK/HI conservation", () => {
  assert.equal(GOLDEN.sourceVersion, "v0.5.0");
  assert.equal(GOLDEN.sourceCommit, "0fe9da0");
  assert.equal(GOLDEN.modelVersion, "PARAMS_V3");
  const presetIds = Object.keys(PRESETS);
  assert.equal(presetIds.length, 6);
  for (const id of presetIds) {
    assert.ok(GOLDEN.presets[id], `missing golden preset ${id}`);
    assertCaseExact(`preset:${id}`, GOLDEN.presets[id], id);
  }
});

test("v0.5.0 golden baseline: 0.0 exact identity on all 4 symmetric federalism scenarios + < 1e-12 AK/HI conservation", () => {
  const fedIds = Object.keys(FEDERALISM_SCENARIOS);
  assert.equal(fedIds.length, 4);
  for (const id of fedIds) {
    assert.ok(GOLDEN.federalism[id], `missing golden federalism scenario ${id}`);
    assertCaseExact(`federalism:${id}`, GOLDEN.federalism[id], "status_quo", {
      stateOverrides: FEDERALISM_SCENARIOS[id].overrides,
    });
  }
});

test("v0.5.0 golden baseline: 0.0 exact identity on all 4 external shocks + < 1e-12 AK/HI conservation", () => {
  const shockIds = SHOCK_IDS.filter((id) => id !== "none");
  assert.equal(shockIds.length, 4);
  for (const id of shockIds) {
    assert.ok(GOLDEN.shocks[id], `missing golden shock ${id}`);
    const onset = GOLDEN.shocks[id].onsetTurn ?? SHOCK_PROFILES[id].defaultOnsetTurn;
    assertCaseExact(`shock:${id}`, GOLDEN.shocks[id], "status_quo", {
      shock: { id, onset },
    });
  }
});

test("v0.5.0 golden files use pure LF line endings (0 CRLF)", () => {
  for (const rel of ["tests/js/v05_golden.json", "tests/js/v05_golden.test.js"]) {
    const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.equal(raw.includes("\r"), false, `${rel} must be pure LF (0 CRLF)`);
  }
});
