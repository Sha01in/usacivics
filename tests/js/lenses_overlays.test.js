import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { SECTOR_KEYS } from "../../web/js/sim/types.js";
import { buildBaseline } from "../../web/js/sim/baseline.js";
import { projectTurn } from "../../web/js/sim/regional.js";
import { prepareWorld, applyLens, lensScale } from "../../web/js/world.js";
import { parseHex, rampColor } from "../../web/js/color.js";
import { formatLensTick } from "../../web/js/ui/lenses.js";
import {
  SIM_LENS_IDS,
  PROSPERITY_DOMAIN,
  PROSPERITY_RAMP,
  SHORTAGE_DOMAIN,
  TRADE_EXPOSURE_DOMAIN,
  buildSimLens,
} from "../../web/js/ext/econSim/lenses.js";
import {
  SHORTAGE_OVERLAY_ID,
  SHORTAGE_OVERLAY_Z,
  shortagePipColor,
  registerShortageOverlay,
} from "../../web/js/ext/econSim/overlays.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

const DATA = {
  nation: readJson("web/data/nation.json"),
  states: readJson("web/data/states.json"),
  cities: readJson("web/data/cities.json"),
  trade: readJson("web/data/trade.json"),
  world: readJson("web/data/world.json"),
  districts: readJson("web/data/districts.json"),
  macro: readJson("web/data/macro_baseline.json"),
};

const BASELINE = buildBaseline(DATA);
const PREPARED_WORLD = prepareWorld(DATA.world, DATA.cities);

function makeSyntheticTurn(overrides = {}) {
  const sectorYHat = overrides.sectorYHat
    ? Float64Array.from(overrides.sectorYHat)
    : new Float64Array(SECTOR_KEYS.length).fill(1);
  const sectorEmpHats = new Float64Array(SECTOR_KEYS.length).fill(1);
  let gdp = 0;
  for (let i = 0; i < SECTOR_KEYS.length; i++) gdp += BASELINE.sectorGdp0[i] * sectorYHat[i];
  return {
    turn: overrides.turn ?? 10,
    year: 2025 + (overrides.turn ?? 10),
    gdp,
    gdpHat: gdp / BASELINE.gdp0,
    popHat: 1.05,
    shortage: overrides.shortage ?? 0,
    sectorYHat,
    sectorHats: sectorYHat,
    sectorEmpHats,
    ...(overrides.tradeTiltStrength !== undefined ? { tradeTiltStrength: overrides.tradeTiltStrength } : {}),
  };
}

function makeMockCtx() {
  const calls = [];
  const rec = (name) => (...args) => calls.push({ name, args });
  const ctx = {
    calls,
    lineJoin: "",
    lineCap: "",
    lineWidth: 0,
    strokeStyle: "",
    fillStyle: "",
    save: rec("save"),
    restore: rec("restore"),
    beginPath: rec("beginPath"),
    moveTo: rec("moveTo"),
    lineTo: rec("lineTo"),
    closePath: rec("closePath"),
    arc: rec("arc"),
    stroke: rec("stroke"),
    fill: rec("fill"),
  };
  return ctx;
}

test("buildSimLens builds all 3 lenses with stable id, incrementing rev, exact 0% -> ramp[6] alignment, and clean cell values", () => {
  assert.deepEqual([...SIM_LENS_IDS], ["sim-prosperity", "sim-shortage", "sim-trade-exposure"]);
  assert.deepEqual([...PROSPERITY_DOMAIN], [-0.45, 0.15]);
  assert.equal(PROSPERITY_RAMP.length, 9);
  assert.equal(PROSPERITY_RAMP[6], "#efe6d2");
  assert.equal(PROSPERITY_RAMP[7], "#7fc4b5");
  assert.equal(PROSPERITY_RAMP[8], "#2c8c80");

  const sqTurn = makeSyntheticTurn({ sectorYHat: new Float64Array(20).fill(1.18) });
  const polTurn = makeSyntheticTurn({
    sectorYHat: new Float64Array(20).fill(0.95),
    tradeTiltStrength: -0.10,
    shortage: 0.25,
  });
  const regional = projectTurn(BASELINE, polTurn, sqTurn);
  const owner = DATA.world.owner;

  for (const lensId of SIM_LENS_IDS) {
    const l1 = buildSimLens(lensId, BASELINE, regional, 1, { year: 2035, presetLabel: "State Socialism" });
    const l2 = buildSimLens(lensId, BASELINE, regional, 2, { year: 2035, presetLabel: "State Socialism" });

    assert.notEqual(l1, l2, `${lensId}: must return a fresh object reference per turn`);
    assert.equal(l1.id, lensId, `${lensId}: stable id without rev suffix`);
    assert.equal(l2.id, lensId, `${lensId}: stable id across revs`);
    assert.equal(l1.isSim, true, `${lensId}: must stamp isSim: true for fail-closed share/advisor guards`);
    assert.equal(l2.isSim, true, `${lensId}: must stamp isSim: true across revs`);
    assert.equal(l1.rev, 1);
    assert.equal(l2.rev, 2);

    // Explicit sourceLine override (never leaks ACS 2024 fallback).
    assert.equal(typeof l1.sourceLine, "string");
    assert.ok(l1.sourceLine.length > 10);
    assert.ok(!/ACS\s*2024/i.test(l1.sourceLine), `${lensId} sourceLine must not mention ACS 2024`);
    assert.equal(typeof l1.caveat, "string");
    assert.ok(l1.caveat.length > 20);
    assert.equal(l1.note, l1.caveat);

    // Exact 10,530 cell length: null on all non-US cells, finite number on all 4,807 US cells.
    assert.equal(l1.values.length, 10530);
    let usCells = 0;
    let nonUsCells = 0;
    for (let i = 0; i < l1.values.length; i++) {
      if (owner[i] < 0) {
        assert.equal(l1.values[i], null, `${lensId}: non-US cell ${i} must be null`);
        nonUsCells++;
      } else {
        assert.equal(typeof l1.values[i], "number", `${lensId}: US cell ${i} must be numeric`);
        assert.ok(Number.isFinite(l1.values[i]), `${lensId}: US cell ${i} must be finite`);
        usCells++;
      }
    }
    assert.equal(usCells, 4807);
    assert.equal(nonUsCells, 10530 - 4807);

    // Real world.js applyLens integration smoke check.
    assert.doesNotThrow(() => applyLens(PREPARED_WORLD, l1));
  }

  // Exact Prosperity 0.0% alignment check: t(0) === 0.75 -> ramp[6] === "#efe6d2" & Legend Tick #4 === "0%".
  const pros = buildSimLens("sim-prosperity", BASELINE, regional, 3);
  assert.equal(pros.format, "signed_pct");
  assert.equal(pros.scale, "linear");
  const tZero = (0 - pros.domain[0]) / (pros.domain[1] - pros.domain[0]);
  assert.equal(tZero, 0.75);
  assert.equal(lensScale(pros)(0), 0.75);
  const stopIdx = tZero * (pros.ramp.length - 1);
  assert.equal(stopIdx, 6);
  assert.equal(pros.ramp[stopIdx], "#efe6d2");
  assert.deepEqual(rampColor(pros.ramp.map(parseHex), tZero), parseHex("#efe6d2"));
  assert.equal(formatLensTick(pros, 0, 0), "≤ −45.0%");
  assert.equal(formatLensTick(pros, 0.75, 3), "0%");
  assert.equal(formatLensTick(pros, 1, 4), "≥ +15.0%");

  // Exact Shortage & Trade Exposure lens metadata checks.
  const sh = buildSimLens("sim-shortage", BASELINE, regional, 3);
  assert.deepEqual(sh.domain, [...SHORTAGE_DOMAIN]);
  assert.equal(sh.format, "pct");
  assert.equal(sh.ramp[0], "#efe6d2");

  const tr = buildSimLens("sim-trade-exposure", BASELINE, null, 3);
  assert.deepEqual(tr.domain, [...TRADE_EXPOSURE_DOMAIN]);
  assert.equal(tr.format, "pct");
  assert.match(tr.caveat, /Merchandise freight only/i);

  // Metric shorthand aliases normalize cleanly to canonical sim-* IDs; unknown throws.
  assert.equal(buildSimLens("prosperity", BASELINE, regional, 1).id, "sim-prosperity");
  assert.equal(buildSimLens("shortage", BASELINE, regional, 1).id, "sim-shortage");
  assert.equal(buildSimLens("trade_exposure", BASELINE, null, 1).id, "sim-trade-exposure");
  assert.throws(() => buildSimLens("not-a-lens", BASELINE, regional, 1), /unknown simulation lens/);
});

test("registerShortageOverlay registers at z < 100 with snapshot: true, draws 0 when off/zero-shortage, draws cleanly when active, and never mutates cityBadges", () => {
  const registered = [];
  const cityBadges = new Map([["35620", { label: "Metropolis", color: "#c9a45c" }]]);
  const badgesSnapshot = JSON.stringify([...cityBadges.entries()]);

  const app = {
    w: PREPARED_WORLD,
    data: { cities: DATA.cities },
    state: {
      cities: DATA.cities,
      selectedCity: null,
      simView: null,
      cityBadges,
    },
    registerOverlay(o) {
      registered.push(o);
      return () => {
        const idx = registered.indexOf(o);
        if (idx >= 0) registered.splice(idx, 1);
      };
    },
  };

  const unregister = registerShortageOverlay(app);
  assert.equal(typeof unregister, "function");
  assert.equal(registered.length, 1);

  const overlay = registered[0];
  assert.equal(overlay.id, SHORTAGE_OVERLAY_ID);
  assert.equal(overlay.z, SHORTAGE_OVERLAY_Z);
  assert.ok(overlay.z < 100, "overlay z must be < 100 so main.js:731 captures it in share snapshots");
  assert.equal(overlay.space, "screen");
  assert.equal(overlay.snapshot, true);
  assert.equal(typeof overlay.draw, "function");

  const cam = {
    w: 1280,
    h: 720,
    scale: 0.25, // national zoom: Rpx = 25 * 0.25 = 6.25 -> minPop = 700,000
    toScreen(wx, wy) {
      return [wx * 0.25, wy * 0.25];
    },
  };

  // 1. Explore mode (simView === null): 0 canvas calls!
  const ctxExplore = makeMockCtx();
  overlay.draw(ctxExplore, cam, app);
  assert.equal(ctxExplore.calls.length, 0, "must perform 0 canvas calls when simView == null");

  // 2. Active sim with zero shortages (e.g. Status Quo / Nordic): 0 canvas calls!
  const sqTurn = makeSyntheticTurn({ shortage: 0 });
  const sqSnap = projectTurn(BASELINE, sqTurn, sqTurn);
  app.state.simView = {
    rev: 1,
    nation: sqTurn,
    city: (c) => sqSnap.cityById.get(c.id) || null,
  };
  const ctxZero = makeMockCtx();
  overlay.draw(ctxZero, cam, app);
  assert.equal(ctxZero.calls.length, 0, "must perform 0 canvas calls when shortage === 0");

  // 3. Active sim with significant shortages (shortage = 0.25): draws diamond pips + severe marks!
  const cmTurn = makeSyntheticTurn({ shortage: 0.25 });
  const cmSnap = projectTurn(BASELINE, cmTurn, sqTurn);
  app.state.selectedCity = DATA.cities.find((c) => c.id === "19820"); // Detroit
  app.state.simView = {
    rev: 2,
    nation: cmTurn,
    city: (c) => cmSnap.cityById.get(c.id) || null,
  };
  const ctxActive = makeMockCtx();
  assert.doesNotThrow(() => overlay.draw(ctxActive, cam, app));

  const saves = ctxActive.calls.filter((c) => c.name === "save").length;
  const restores = ctxActive.calls.filter((c) => c.name === "restore").length;
  const diamonds = ctxActive.calls.filter((c) => c.name === "closePath").length;
  const severeDots = ctxActive.calls.filter((c) => c.name === "arc").length;

  assert.equal(saves, 1, "ctx.save called once for active shortage frame");
  assert.equal(restores, 1, "ctx.restore balances ctx.save");
  assert.ok(diamonds >= 10 && diamonds <= 80, `expected bounded metro pips at national zoom, drew ${diamonds}`);
  assert.ok(severeDots > 0, "severe shortage (>= 15%) renders centered ! dot");

  // 4. Color ramp smoke check.
  assert.match(shortagePipColor(0.02), /^rgb\(\d+,\d+,\d+\)$/);
  assert.match(shortagePipColor(0.25), /^rgb\(\d+,\d+,\d+\)$/);
  assert.match(shortagePipColor(0.50), /^rgb\(\d+,\d+,\d+\)$/);
  assert.notEqual(shortagePipColor(0.02), shortagePipColor(0.50));

  // 5. Never mutates state.cityBadges!
  assert.equal(app.state.cityBadges, cityBadges);
  assert.equal(JSON.stringify([...cityBadges.entries()]), badgesSnapshot);

  // 6. Clean unregister.
  unregister();
  assert.equal(registered.length, 0);
});
