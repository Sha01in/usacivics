import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { SECTOR_KEYS, MODEL_VERSION } from "../../web/js/sim/types.js";
import { FEDERALISM_SCENARIOS } from "../../web/js/sim/params.js";
import { buildBaseline } from "../../web/js/sim/baseline.js";
import { run } from "../../web/js/sim/engine.js";
import { projectTurn, projectTrajectory } from "../../web/js/sim/regional.js";
import { prepareWorld, applyLens, lensColors, lensScale } from "../../web/js/world.js";
import { parseHex, rampColor } from "../../web/js/color.js";
import { formatLensTick } from "../../web/js/ui/lenses.js";
import {
  SIM_LENS_IDS,
  SIM_LENS_METRIC_TO_ID,
  SIM_LENS_ID_TO_METRIC,
  PROSPERITY_DOMAIN,
  PROSPERITY_RAMP,
  SHORTAGE_DOMAIN,
  TRADE_EXPOSURE_DOMAIN,
  GROWTH_DOMAIN,
  GROWTH_RAMP,
  MIGRATION_DOMAIN,
  MIGRATION_RAMP,
  buildSimLens,
} from "../../web/js/ext/econSim/lenses.js";
import {
  SHORTAGE_OVERLAY_ID,
  SHORTAGE_OVERLAY_Z,
  shortagePipColor,
  registerShortageOverlay,
} from "../../web/js/ext/econSim/overlays.js";
import {
  STATE_OVERRIDE_LAYER_ID,
  STATE_OVERRIDE_LAYER_Z,
  STATE_OVERRIDE_COLOR,
  formatStateOverridePill,
  collectVisibleBannerRects,
  registerMapCues,
} from "../../web/js/ext/econSim/mapCues.js";
import {
  SPLIT_MIN_FRAC,
  SPLIT_MAX_FRAC,
  SPLIT_DEFAULT_FRAC,
  UNIFORM_COMPARE_ID,
  UNIFORM_COMPARE_LABEL,
  formatSplitPlaqueLabel,
  createSplitView,
} from "../../web/js/ext/econSim/splitView.js";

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

function makeMockElement(tag) {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const children = [];
  const styleProps = new Map();
  const style = new Proxy(
    {
      setProperty(k, v) { styleProps.set(k, String(v)); },
      getPropertyValue(k) { return styleProps.get(k) || ""; },
    },
    {
      set(target, prop, value) {
        target[prop] = value;
        return true;
      },
    },
  );
  const el = {
    tagName: String(tag).toUpperCase(),
    id: "",
    className: "",
    type: "",
    value: "",
    textContent: "",
    hidden: false,
    parentNode: null,
    children,
    style,
    classList: {
      add(...cs) { cs.forEach((c) => classes.add(c)); },
      remove(...cs) { cs.forEach((c) => classes.delete(c)); },
      contains(c) { return classes.has(c); },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    appendChild(child) {
      if (!child) return child;
      child.parentNode = el;
      children.push(child);
      return child;
    },
    remove() {
      if (el.parentNode) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      }
    },
    contains(node) {
      if (node === el) return true;
      return children.some((c) => c === node || c.contains?.(node));
    },
    querySelector(sel) {
      const m = /^([a-z0-9_-]*)\[([a-z0-9_-]+)(?:="([^"]*)")?\]$/i.exec(sel.trim());
      const matches = (node) => {
        if (!m) return false;
        const [, tagPart, attrName, attrVal] = m;
        if (tagPart && node.tagName.toLowerCase() !== tagPart.toLowerCase()) return false;
        const actual = node.getAttribute?.(attrName);
        if (actual == null) return false;
        return attrVal !== undefined ? actual === attrVal : true;
      };
      const walk = (node) => {
        for (const c of node.children || []) {
          if (matches(c)) return c;
          const found = walk(c);
          if (found) return found;
        }
        return null;
      };
      return walk(el);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const e = {
        preventDefault() { e.defaultPrevented = true; },
        stopPropagation() { e.propagationStopped = true; },
        defaultPrevented: false,
        propagationStopped: false,
        target: el,
        ...ev,
      };
      for (const fn of [...(listeners.get(e.type) || [])]) fn(e);
      return e;
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    click() {
      return el.dispatchEvent({ type: "click" });
    },
  };
  return el;
}

test("buildSimLens builds all 5 lenses (incl. sim-growth & sim-migration) with stable id, incrementing rev, 0% parchment alignment, and dynamic MODEL_VERSION + Custom Rules sourceLine", () => {
  assert.deepEqual([...SIM_LENS_IDS], ["sim-prosperity", "sim-shortage", "sim-trade-exposure", "sim-growth", "sim-migration"]);
  assert.equal(SIM_LENS_METRIC_TO_ID.growth, "sim-growth");
  assert.equal(SIM_LENS_ID_TO_METRIC["sim-growth"], "growth");
  assert.equal(SIM_LENS_METRIC_TO_ID.migration, "sim-migration");
  assert.equal(SIM_LENS_ID_TO_METRIC["sim-migration"], "migration");

  assert.deepEqual([...PROSPERITY_DOMAIN], [-0.45, 0.15]);
  assert.equal(PROSPERITY_RAMP.length, 9);
  assert.equal(PROSPERITY_RAMP[6], "#efe6d2");
  assert.equal(PROSPERITY_RAMP[7], "#7fc4b5");
  assert.equal(PROSPERITY_RAMP[8], "#2c8c80");

  assert.deepEqual([...GROWTH_DOMAIN], [-0.40, 0.40]);
  assert.equal(GROWTH_RAMP.length, 9);
  assert.equal(GROWTH_RAMP[4], "#efe6d2");

  // Never hardcodes PARAMS_V1 in lenses.js source.
  const lensesSrc = fs.readFileSync(path.join(ROOT, "web", "js", "ext", "econSim", "lenses.js"), "utf8");
  assert.equal(lensesSrc.includes("PARAMS_V1"), false, "lenses.js must never hardcode PARAMS_V1");
  assert.equal(lensesSrc.includes("sim_params_v1"), false, "lenses.js must never hardcode sim_params_v1");

  const sqTurn = makeSyntheticTurn({ sectorYHat: new Float64Array(20).fill(1.20) });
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

    // Explicit sourceLine override (never leaks ACS 2024 fallback or hardcoded PARAMS_V1).
    assert.equal(typeof l1.sourceLine, "string");
    assert.ok(l1.sourceLine.length > 10);
    assert.ok(!/ACS\s*2024/i.test(l1.sourceLine), `${lensId} sourceLine must not mention ACS 2024`);
    assert.ok(!/PARAMS_V1/.test(l1.sourceLine), `${lensId} sourceLine must not hardcode PARAMS_V1`);
    if (lensId !== "sim-trade-exposure") {
      assert.ok(l1.sourceLine.includes(MODEL_VERSION), `${lensId} sourceLine must default to ${MODEL_VERSION}`);
    }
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
  assert.equal(formatLensTick(pros, 0, 0), "\u2264 \u221245.0%");
  assert.equal(formatLensTick(pros, 0.75, 3), "0%");
  assert.equal(formatLensTick(pros, 1, 4), "\u2265 +15.0%");

  // Exact Growth since 2025 lens checks: 0.0% -> t = 0.50 -> ramp[4] === "#efe6d2" parchment & Custom Rules sourceLine.
  const sqReg = projectTurn(BASELINE, sqTurn, sqTurn);
  const grSq = buildSimLens("sim-growth", BASELINE, sqReg, 4, {
    year: 2035,
    presetLabel: "Status Quo 2025",
    rulesCount: 2,
  });
  assert.equal(grSq.id, "sim-growth");
  assert.equal(grSq.name, "Growth since 2025");
  assert.equal(grSq.metric, "growth");
  assert.equal(grSq.isSim, true);
  assert.equal(grSq.format, "signed_pct");
  assert.equal(grSq.scale, "linear");
  assert.equal(lensScale(grSq)(0), 0.5);
  assert.deepEqual(rampColor(grSq.ramp.map(parseHex), 0.5), parseHex("#efe6d2"));
  assert.equal(formatLensTick(grSq, 0, 0), "\u2264 \u221240.0%");
  assert.equal(formatLensTick(grSq, 0.5, 2), "0%");
  assert.equal(formatLensTick(grSq, 1, 4), "\u2265 +40.0%");
  assert.ok(grSq.sourceLine.includes(MODEL_VERSION), `growth sourceLine must include ${MODEL_VERSION}`);
  assert.ok(grSq.sourceLine.includes("Custom Rules (2)"), `growth sourceLine must append Custom Rules (2): "${grSq.sourceLine}"`);

  // Verify SQ +20% cells match regional gdpHat - 1 (positive teal), Free Market +25% is richer teal,
  // Command -55% clamps to deep burgundy (#4a0e17), and custom modelVersion override works.
  const firstUsIdx = owner.findIndex((o) => o >= 0);
  const firstCity = BASELINE.regional.cellToCity[firstUsIdx];
  const firstState = BASELINE.regional.cellToState[firstUsIdx];
  const expectedSqGrowth = firstCity >= 0 ? sqReg.cityGrowth[firstCity] : sqReg.stateGrowth[firstState];
  assert.equal(grSq.values[firstUsIdx], expectedSqGrowth, "sim-growth cell value must match regional gdpHat - 1 exactly");
  assert.ok(grSq.values[firstUsIdx] > 0.15 && grSq.values[firstUsIdx] < 0.25, `SQ +20% growth must be clearly positive, got ${grSq.values[firstUsIdx]}`);
  const growthStops = grSq.ramp.map(parseHex);
  assert.deepEqual(rampColor(growthStops, lensScale(grSq)(-0.55)), parseHex("#4a0e17"), "Command -55% clamps to deep burgundy");
  assert.notDeepEqual(
    rampColor(growthStops, lensScale(grSq)(0.20)),
    rampColor(growthStops, lensScale(grSq)(0.25)),
    "Status Quo +20% and Free Market +25% map to distinct positive teal shades",
  );
  const customVerLens = buildSimLens("sim-prosperity", BASELINE, regional, 5, { modelVersion: "PARAMS_CUSTOM", rulesCount: 3 });
  assert.ok(customVerLens.sourceLine.includes("PARAMS_CUSTOM"));
  assert.ok(customVerLens.sourceLine.includes("Custom Rules (3)"));
  assert.equal(customVerLens.source, "sim_params_custom");

  // Wave 3 (#113 #3): Split View meta.compareLabel appears in buildSimLens description ("Year Y · A vs B — ...").
  const splitGrowth = buildSimLens("sim-growth", BASELINE, sqReg, 6, {
    year: 2035,
    presetLabel: "Command Economy",
    compareLabel: "Free Market",
  });
  assert.ok(
    splitGrowth.description.startsWith("Year 2035 \u00b7 Command Economy vs Free Market \u2014 "),
    `expected Split View compareLabel in description, got: "${splitGrowth.description}"`,
  );
  assert.equal(
    grSq.description.includes(" vs "),
    false,
    `single-view description must not include "vs" when compareLabel is omitted: "${grSq.description}"`,
  );

  // Exact Shortage & Trade Exposure lens metadata checks (Fable S2 rent-freeze disclosure).
  const sh = buildSimLens("sim-shortage", BASELINE, regional, 3);
  assert.deepEqual(sh.domain, [...SHORTAGE_DOMAIN]);
  assert.equal(sh.format, "pct");
  assert.equal(sh.ramp[0], "#efe6d2");
  assert.ok(
    sh.caveat.includes("Zero under Market Prices without rent freezes; rises under price ceilings or rent-freeze allocation."),
    `sim-shortage caveat must disclose rent-freeze shortages, got: "${sh.caveat}"`,
  );
  assert.equal(sh.caveat.includes("Zero under Market Prices."), false, "sim-shortage caveat must not claim unconditionally zero under Market Prices");

  const tr = buildSimLens("sim-trade-exposure", BASELINE, null, 3);
  assert.deepEqual(tr.domain, [...TRADE_EXPOSURE_DOMAIN]);
  assert.equal(tr.format, "pct");
  assert.match(tr.caveat, /Merchandise freight only/i);

  // Metric shorthand aliases normalize cleanly to canonical sim-* IDs; unknown throws.
  assert.equal(buildSimLens("prosperity", BASELINE, regional, 1).id, "sim-prosperity");
  assert.equal(buildSimLens("shortage", BASELINE, regional, 1).id, "sim-shortage");
  assert.equal(buildSimLens("trade_exposure", BASELINE, null, 1).id, "sim-trade-exposure");
  assert.equal(buildSimLens("growth", BASELINE, sqReg, 1).id, "sim-growth");
  assert.equal(buildSimLens("migration", BASELINE, regional, 1).id, "sim-migration");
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
      compare: null,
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
  assert.ok(overlay.z < 100, "overlay z must be < 100 so main.js captures it in share snapshots");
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

test("registerShortageOverlay is Split-View-aware: A-side and B-side shortage pips split strictly at compare.x without bleeding across", () => {
  let overlay = null;
  const westCity = { id: "west", name: "Westville", x: 200, y: 300, population: 3_000_000 };
  const eastCity = { id: "east", name: "Eastville", x: 900, y: 300, population: 3_000_000 };

  const callsA = [];
  const callsB = [];
  const simHigh = {
    rev: 1,
    city(c) { callsA.push(c.id); return { shortage: 0.28 }; },
  };
  const simZero = {
    rev: 1,
    city(c) { callsB.push(c.id); return { shortage: 0 }; },
  };

  const app = {
    w: { grid: { R: 20 } },
    data: { cities: [westCity, eastCity] },
    state: {
      cities: [westCity, eastCity],
      selectedCity: null,
      simView: simHigh,
      compare: { x: 500, simView: simZero },
    },
    registerOverlay(o) { overlay = o; return () => {}; },
  };

  const cam = { w: 1200, h: 700, scale: 1, toScreen: (x, y) => [x, y] };
  registerShortageOverlay(app);

  // Case 1: A = high shortage, B = zero shortage, divider at x = 500 -> ONLY west draws a pip.
  const ctx1 = makeMockCtx();
  overlay.draw(ctx1, cam, app);
  assert.deepEqual(callsA, ["west"], "only city left of compare.x reads simView A");
  assert.deepEqual(callsB, ["east"], "only city at/right of compare.x reads compare.simView B");
  assert.equal(ctx1.calls.filter((c) => c.name === "closePath").length, 1, "exactly 1 pip drawn on A-side");
  const pip1X = ctx1.calls.find((c) => c.name === "moveTo").args[0];
  assert.ok(pip1X < 500, `drawn pip X (${pip1X}) must stay on A-side (< 500)`);

  // Case 2: Swap regimes (A = zero, B = high), divider at x = 500 -> ONLY east draws a pip.
  callsA.length = 0;
  callsB.length = 0;
  app.state.simView = { rev: 2, city(c) { callsA.push(c.id); return { shortage: 0 }; } };
  app.state.compare = { x: 500, simView: { rev: 2, city(c) { callsB.push(c.id); return { shortage: 0.28 }; } } };
  const ctx2 = makeMockCtx();
  overlay.draw(ctx2, cam, app);
  assert.deepEqual(callsA, ["west"]);
  assert.deepEqual(callsB, ["east"]);
  assert.equal(ctx2.calls.filter((c) => c.name === "closePath").length, 1, "exactly 1 pip drawn on B-side");
  const pip2X = ctx2.calls.find((c) => c.name === "moveTo").args[0];
  assert.ok(pip2X >= 500, `drawn pip X (${pip2X}) must stay on B-side (>= 500)`);

  // Case 3: Move divider left of westCity (x = 150) -> both cities now read B-side (2 pips!).
  callsA.length = 0;
  callsB.length = 0;
  app.state.compare.x = 150;
  const ctx3 = makeMockCtx();
  overlay.draw(ctx3, cam, app);
  assert.deepEqual(callsA, []);
  assert.deepEqual(callsB, ["west", "east"]);
  assert.equal(ctx3.calls.filter((c) => c.name === "closePath").length, 2, "both cities now on B-side draw pips");

  // Case 4: Move divider right of eastCity (x = 1000) -> both cities read A-side (0 pips, 0 canvas calls!).
  callsA.length = 0;
  callsB.length = 0;
  app.state.compare.x = 1000;
  const ctx4 = makeMockCtx();
  overlay.draw(ctx4, cam, app);
  assert.deepEqual(callsA, ["west", "east"]);
  assert.deepEqual(callsB, []);
  assert.equal(ctx4.calls.length, 0, "0 canvas calls when both cities are on zero-shortage side");
});

test("splitView.js publishes pure lensColors without mutating w.colors, clamps pointer drag with requestDraw-only, and cleans up on close", () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;

  const body = makeMockElement("body");
  const winListeners = new Map();
  globalThis.document = {
    body,
    createElement: (tag) => makeMockElement(tag),
  };
  globalThis.window = {
    innerWidth: 1000,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  try {
    // Establish baseline world colors and snapshot them before opening Split View.
    applyLens(PREPARED_WORLD, null, null);
    const origColors = [...PREPARED_WORLD.colors];
    const origDim = PREPARED_WORLD.dim;
    const origRgb = PREPARED_WORLD.rgb;

    const sqTurn = makeSyntheticTurn({ sectorYHat: new Float64Array(20).fill(1.20) });
    const fmTurn = makeSyntheticTurn({ sectorYHat: new Float64Array(20).fill(1.26) });
    const sqReg = projectTurn(BASELINE, sqTurn, sqTurn);
    const fmReg = projectTurn(BASELINE, fmTurn, sqTurn);
    const lensB1 = buildSimLens("sim-growth", BASELINE, sqReg, 1, { year: 2035, presetLabel: "Status Quo 2025" });
    const lensB2 = buildSimLens("sim-growth", BASELINE, fmReg, 2, { year: 2035, presetLabel: "Free Market" });
    const expectedB1 = lensColors(PREPARED_WORLD, lensB1, null);
    const expectedB2 = lensColors(PREPARED_WORLD, lensB2, null);

    let drawCount = 0;
    let invalidateCount = 0;
    const compareEvents = [];
    const resizeListeners = [];
    const app = {
      w: PREPARED_WORLD,
      cam: { w: 1000, h: 700 },
      state: {
        simView: { rev: 1, presetId: "nordic_model", presetLabel: "Nordic Model", rulesSig: "" },
        compare: null,
      },
      requestDraw() { drawCount++; },
      invalidate() { invalidateCount++; },
      emit(ev, payload) {
        if (ev === "compare") compareEvents.push(payload);
      },
      on(ev, fn) {
        if (ev === "resize") resizeListeners.push(fn);
        return () => {
          const i = resizeListeners.indexOf(fn);
          if (i >= 0) resizeListeners.splice(i, 1);
        };
      },
    };

    const changedB = [];
    let closedCount = 0;
    const sv = createSplitView(app, {
      onChangeB: (id) => changedB.push(id),
      onClose: () => closedCount++,
    });

    assert.ok(sv.el, "splitView creates DOM root element");
    assert.equal(sv.isOpen(), false);

    // 1. Open split view
    const simViewB1 = { rev: 1, presetId: "status_quo", presetLabel: "Status Quo 2025", rulesSig: "" };
    sv.open({
      simViewB: simViewB1,
      lensB: lensB1,
      labelA: "Nordic Model",
      labelB: "Status Quo 2025",
      presetIdB: "status_quo",
      xFrac: SPLIT_DEFAULT_FRAC,
    });

    assert.equal(sv.isOpen(), true);
    assert.equal(sv.getPresetB(), "status_quo");
    assert.equal(sv.el.hidden, false);
    assert.ok(body.contains(sv.el), "splitView mounts into document.body");
    assert.equal(invalidateCount, 1, "open() triggers initial cacheB bake via invalidate()");
    assert.ok(app.state.compare, "open() publishes app.state.compare");
    assert.equal(app.state.compare.x, 500);
    assert.equal(app.state.compare.simView, simViewB1);
    assert.equal(app.state.compare.lens, lensB1);
    assert.equal(app.state.compare.label, "Status Quo 2025");
    assert.equal(app.state.compare.presetId, "status_quo");
    assert.deepEqual(app.state.compare.colors, expectedB1.colors, "compare.colors matches pure lensColors(w, lensB)");
    assert.deepEqual(PREPARED_WORLD.colors, origColors, "splitView must NEVER mutate app.w.colors");
    assert.equal(PREPARED_WORLD.dim, origDim, "splitView must NEVER mutate app.w.dim");
    assert.equal(PREPARED_WORLD.rgb, origRgb, "splitView must NEVER mutate app.w.rgb");

    // 2. Pointer drag on divider handle: clamps to [15%, 85%], calls requestDraw() ONLY (0 invalidate() calls!)
    const divider = sv.el.querySelector("[data-split-divider]");
    assert.ok(divider, "divider handle exists");
    drawCount = 0;
    invalidateCount = 0;

    const downEv = divider.dispatchEvent({ type: "pointerdown", button: 0, pointerId: 1, clientX: 500 });
    assert.equal(downEv.defaultPrevented, true, "divider pointerdown prevents default");
    assert.equal(downEv.propagationStopped, true, "divider pointerdown stops propagation to canvas pan handlers");

    divider.dispatchEvent({ type: "pointermove", pointerId: 1, clientX: 640 });
    assert.equal(app.state.compare.x, 640);
    assert.equal(divider.style.left, "640px");
    assert.equal(divider.getAttribute("aria-valuenow"), "64");

    // Clamp lower bound (15% of 1000 = 150)
    divider.dispatchEvent({ type: "pointermove", pointerId: 1, clientX: 20 });
    assert.equal(app.state.compare.x, Math.round(SPLIT_MIN_FRAC * 1000));
    assert.equal(divider.getAttribute("aria-valuenow"), "15");

    // Clamp upper bound (85% of 1000 = 850)
    divider.dispatchEvent({ type: "pointermove", pointerId: 1, clientX: 990 });
    assert.equal(app.state.compare.x, Math.round(SPLIT_MAX_FRAC * 1000));
    assert.equal(divider.getAttribute("aria-valuenow"), "85");

    divider.dispatchEvent({ type: "pointerup", pointerId: 1, clientX: 850 });
    assert.equal(invalidateCount, 0, "dragging divider must NEVER call invalidate() (zero static re-bake)");
    assert.ok(drawCount >= 4, "dragging divider calls requestDraw()");
    assert.equal(compareEvents.length, 1, "dragging divider must not emit compare events");

    // 3. Programmatic setDividerFrac clamps cleanly and calls requestDraw() only
    drawCount = 0;
    invalidateCount = 0;
    assert.equal(sv.setDividerFrac(0.01), SPLIT_MIN_FRAC);
    assert.equal(app.state.compare.x, 150);
    assert.equal(sv.setDividerFrac(0.99), SPLIT_MAX_FRAC);
    assert.equal(app.state.compare.x, 850);
    assert.equal(sv.setDividerFrac(0.42), 0.42);
    assert.equal(app.state.compare.x, 420);
    assert.equal(invalidateCount, 0, "setDividerFrac must NEVER call invalidate()");
    assert.equal(drawCount, 3);

    // 4. B-regime dropdown selector notifies onChangeB and update() refreshes compare cleanly
    const selectB = sv.el.querySelector("[data-split-select-b]");
    assert.ok(selectB, "B-regime select dropdown exists");
    selectB.value = "free_market";
    selectB.dispatchEvent({ type: "change" });
    assert.deepEqual(changedB, ["free_market"]);
    assert.equal(sv.getPresetB(), "free_market");

    const simViewB2 = { rev: 2, presetId: "free_market", presetLabel: "Free Market", rulesSig: "" };
    invalidateCount = 0;
    sv.update({ simViewB: simViewB2, lensB: lensB2, labelB: "Free Market", presetIdB: "free_market" });
    assert.equal(invalidateCount, 1, "update() with new lensB/simViewB invalidates for cacheB rebake");
    assert.deepEqual(app.state.compare.colors, expectedB2.colors);
    assert.equal(app.state.compare.x, 420, "update() preserves user divider position");
    assert.deepEqual(PREPARED_WORLD.colors, origColors, "update() still never mutates app.w.colors");

    // 5. Close button clears app.state.compare, hides DOM, calls invalidate() and onClose()
    invalidateCount = 0;
    const closeBtn = sv.el.querySelector("[data-split-close]");
    assert.ok(closeBtn, "close split button exists");
    closeBtn.click();
    assert.equal(sv.isOpen(), false);
    assert.equal(app.state.compare, null, "close() clears app.state.compare to null");
    assert.equal(sv.el.hidden, true);
    assert.equal(invalidateCount, 1, "close() calls app.invalidate()");
    assert.equal(closedCount, 1, "close button invokes onClose once");
    assert.equal(compareEvents.length, 3, "compare event emitted on open, update, and close");
    assert.equal(compareEvents.at(-1), null, "close() emits compare=null");

    // 6. Destroy removes DOM and unsubscribes resize listener
    sv.destroy();
    assert.equal(body.contains(sv.el), false, "destroy() detaches DOM element");
    assert.equal(resizeListeners.length, 0, "destroy() removes resize listener");
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test("v0.5 sim-migration lens: fixed [-10%, +10%] amber-parchment-cobalt ramp, neutral framing, ledger disclosure, and (same shock) suffix", () => {
  assert.deepEqual([...MIGRATION_DOMAIN], [-0.10, 0.10]);
  assert.deepEqual([...MIGRATION_RAMP], [
    "#6b3d0c", "#a5651c", "#d09a4c", "#ead3a2",
    "#efe6d2",
    "#bcd0e6", "#7fa3d1", "#4672b5", "#24478a",
  ]);
  assert.equal(MIGRATION_RAMP[4], "#efe6d2");

  const ov = FEDERALISM_SCENARIOS.ca_tx_fl.overrides;
  const traj = run(BASELINE, "status_quo", { horizon: 10, stateOverrides: ov });
  const proj = projectTrajectory(BASELINE, traj, { stateOverrides: ov });
  const snap10 = proj.turns[10];

  const mig = buildSimLens("sim-migration", BASELINE, snap10, 7, {
    year: 2035,
    presetLabel: "Three-State Contrast (CA \u00b7 TX \u00b7 FL)",
  });
  assert.equal(mig.id, "sim-migration");
  assert.equal(mig.metric, "migration");
  assert.equal(mig.isSim, true);
  assert.equal(mig.higher_is, "neutral");
  assert.equal(mig.format, "signed_pct");
  assert.equal(mig.name, "Net Domestic Migration since 2025");
  assert.equal(mig.unit, "net movers \u00f7 2025 residents");
  assert.ok(mig.sourceLine.includes(MODEL_VERSION));
  assert.ok(
    mig.caveat.includes("Domestic moves only. State and metro tallies each balance to zero nationally as separate ledgers; metro cells show the metro ledger."),
    `missing honest ledger note: ${mig.caveat}`,
  );
  assert.equal(mig.note, mig.caveat);

  // Exact 0.0% parchment alignment at t = 0.50 -> ramp[4] === "#efe6d2"
  assert.equal(lensScale(mig)(0), 0.5);
  assert.deepEqual(rampColor(mig.ramp.map(parseHex), 0.5), parseHex("#efe6d2"));
  assert.equal(formatLensTick(mig, 0, 0), "\u2264 \u221210.0%");
  assert.equal(formatLensTick(mig, 0.5, 2), "0%");
  assert.equal(formatLensTick(mig, 1, 4), "\u2265 +10.0%");

  // Exact 4,807 finite US cells and 5,723 null non-US cells, plus applyLens compatibility
  const owner = DATA.world.owner;
  let us = 0;
  let nonUs = 0;
  for (let i = 0; i < mig.values.length; i++) {
    if (owner[i] < 0) {
      assert.equal(mig.values[i], null);
      nonUs++;
    } else {
      assert.equal(typeof mig.values[i], "number");
      assert.ok(Number.isFinite(mig.values[i]));
      us++;
    }
  }
  assert.equal(us, 4807);
  assert.equal(nonUs, 10530 - 4807);
  assert.doesNotThrow(() => applyLens(PREPARED_WORLD, mig));

  // Shared-shock suffix " · (same shock)" appends on counterfactual lenses when shockId !== "none", never on trade_exposure or "none"
  const shockedPros = buildSimLens("sim-prosperity", BASELINE, snap10, 8, {
    year: 2035,
    presetLabel: "State Socialism",
    shockId: "energy_shock",
  });
  assert.ok(shockedPros.description.endsWith(" \u00b7 (same shock)"), `expected (same shock) suffix, got: "${shockedPros.description}"`);

  const shockedMig = buildSimLens("sim-migration", BASELINE, snap10, 8, {
    year: 2035,
    presetLabel: "State Socialism",
    shock: { id: "ai_boom", onsetTurn: 2 },
  });
  assert.ok(shockedMig.description.endsWith(" \u00b7 (same shock)"));

  const unshockedPros = buildSimLens("sim-prosperity", BASELINE, snap10, 8, {
    year: 2035,
    presetLabel: "State Socialism",
    shockId: "none",
  });
  assert.equal(unshockedPros.description.includes("(same shock)"), false);

  const shockedTrade = buildSimLens("sim-trade-exposure", BASELINE, null, 8, { shockId: "energy_shock" });
  assert.equal(shockedTrade.description.includes("(same shock)"), false);

  // Wave 3C (tooling-ops S3 + Fable B5): Split View legend subtitle composes A-side federalism & national regime cleanly
  const sqFedSplit = buildSimLens("sim-migration", BASELINE, snap10, 9, {
    year: 2035,
    presetId: "status_quo",
    presetLabel: "Status Quo 2025",
    compareLabel: "Uniform",
    simView: { presetId: "status_quo", stateOverrideCount: 3, federalismScenarioId: "ca_tx_fl" },
  });
  assert.ok(
    sqFedSplit.description.startsWith("Year 2035 \u00b7 Three-State Contrast vs Uniform \u2014 "),
    `SQ + ca_tx_fl split legend must not say Status Quo vs Uniform, got: "${sqFedSplit.description}"`,
  );

  const cmdFedSplit = buildSimLens("sim-growth", BASELINE, snap10, 10, {
    year: 2035,
    presetId: "command_economy",
    presetLabel: "Command Economy",
    compareLabel: "Uniform",
    simView: { presetId: "command_economy", stateOverrideCount: 3, federalismScenarioId: "ca_tx_fl" },
  });
  assert.ok(
    cmdFedSplit.description.startsWith("Year 2035 \u00b7 Command Economy + Three-State Contrast vs Uniform \u2014 "),
    `Command + ca_tx_fl split legend must compose both regimes, got: "${cmdFedSplit.description}"`,
  );

  // Already-composed presetLabel from session.js must never double-compose
  const precomposedSplit = buildSimLens("sim-growth", BASELINE, snap10, 11, {
    year: 2035,
    presetId: "command_economy",
    presetLabel: "Command Economy + Three-State Contrast (CA \u2191 / TX\u00b7FL \u2193)",
    compareLabel: "Uniform",
    simView: { presetId: "command_economy", stateOverrideCount: 3, federalismScenarioId: "ca_tx_fl" },
  });
  assert.ok(
    precomposedSplit.description.startsWith("Year 2035 \u00b7 Command Economy + Three-State Contrast vs Uniform \u2014 "),
    `pre-composed label must not double-compose, got: "${precomposedSplit.description}"`,
  );

  const mirrorSplit = buildSimLens("sim-migration", BASELINE, snap10, 12, {
    year: 2035,
    presetId: "status_quo",
    presetLabel: "Status Quo 2025",
    compareLabel: "Uniform",
    simView: { presetId: "status_quo", stateOverrideCount: 3, federalismScenarioId: "ca_tx_fl_mirror" },
  });
  assert.ok(
    mirrorSplit.description.startsWith("Year 2035 \u00b7 Three-State Mirror vs Uniform \u2014 "),
    `mirror split legend must label Three-State Mirror, got: "${mirrorSplit.description}"`,
  );
});

test("v0.5 mapCues.js sim-state-override layer registers at z:52 (minRpx:0), draws strictly on overridden states, isolates Split View halves, and avoids city banner collisions", () => {
  const registered = [];
  const ov = FEDERALISM_SCENARIOS.ca_tx_fl.overrides;
  const simViewA = { rev: 5, fedSig: "310FLTX_930CA", stateOverrides: ov };
  const simViewUniformB = { rev: 5, fedSig: "", stateOverrides: {} };

  const app = {
    w: PREPARED_WORLD,
    data: { cities: DATA.cities },
    state: {
      cities: DATA.cities,
      simView: simViewA,
      compare: { x: 640, simView: simViewUniformB },
    },
    registerStaticLayer(layer) {
      registered.push(layer);
      return () => {
        const i = registered.indexOf(layer);
        if (i >= 0) registered.splice(i, 1);
      };
    },
  };

  const unregister = registerMapCues(app);
  assert.equal(registered.length, 5, "registerMapCues registers all 5 static layers incl. sim-state-override");
  const layer = registered.find((l) => l.id === STATE_OVERRIDE_LAYER_ID);
  assert.ok(layer, "sim-state-override layer must be registered");
  assert.equal(layer.z, STATE_OVERRIDE_LAYER_Z);
  assert.equal(layer.z, 52);
  assert.equal(layer.minRpx, 0);
  assert.equal(layer.visible(), true);

  // sig() tracks fedSig changes so static cache invalidates when overrides change
  const sig1 = layer.sig();
  app.state.simView = { rev: 5, fedSig: "620CA", stateOverrides: { CA: { taxDelta: 0, housing: "by_right_abundance", labour: null } } };
  assert.notEqual(layer.sig(), sig1, "sig() must change when fedSig changes");
  app.state.simView = simViewA;

  // Compact pill formatter checks
  assert.equal(formatStateOverridePill("CA", { taxDelta: 0.04, housing: "rent_freeze_alloc", labour: "rigid_mandates" }), "CA \u00b7 +4pp RF JP");
  assert.equal(formatStateOverridePill("TX", { taxDelta: -0.03, housing: null, labour: null }), "TX \u00b7 \u22123pp");
  assert.equal(formatStateOverridePill("FL", { taxDelta: 0, housing: "by_right_abundance", labour: null }), "FL \u00b7 By-Right");
  assert.equal(formatStateOverridePill("NY", { taxDelta: 0, housing: null, labour: null }), "");

  const vp = { x0: 0, y0: 0, x1: PREPARED_WORLD.raw.width, y1: PREPARED_WORLD.raw.height, s: 0.35, dpr: 1 };
  const makeDrawOpts = (simView) => ({
    Rpx: PREPARED_WORLD.grid.R * vp.s,
    s: vp.s,
    dpr: 1,
    simView,
    screen() {},
    world() {},
    toScreen(x, y) { return [(x - vp.x0) * vp.s, (y - vp.y0) * vp.s]; },
  });
  const makeRichCtx = () => {
    const ctx = makeMockCtx();
    ctx.font = "";
    ctx.textAlign = "";
    ctx.textBaseline = "";
    ctx.arcTo = (...args) => ctx.calls.push({ name: "arcTo", args });
    ctx.fillText = (...args) => ctx.calls.push({ name: "fillText", args });
    ctx.measureText = (txt) => ({ width: String(txt).length * 5.6 });
    return ctx;
  };

  // 1. A-side with CA/TX/FL overrides draws violet inner bands, dark casings, violet strokes, and state pills (works with Path2D stub AND without)
  const prevPath2D = globalThis.Path2D;
  try {
    globalThis.Path2D = class MockPath2D {
      moveTo() {}
      lineTo() {}
      closePath() {}
    };
    const ctxA = makeRichCtx();
    layer.draw(ctxA, vp, PREPARED_WORLD, makeDrawOpts(simViewA));
    const strokesA = ctxA.calls.filter((c) => c.name === "stroke");
    const fillsA = ctxA.calls.filter((c) => c.name === "fill");
    const textsA = ctxA.calls.filter((c) => c.name === "fillText").map((c) => c.args[0]);
    assert.ok(strokesA.length >= 6, `expected >= 6 strokes (casing + violet per state) for 3 overridden states, got ${strokesA.length}`);
    assert.ok(fillsA.length >= 3, `expected >= 3 violet inner band fills, got ${fillsA.length}`);
    assert.equal(ctxA.strokeStyle, STATE_OVERRIDE_COLOR);
    assert.ok(textsA.some((t) => t.startsWith("CA \u00b7")), `expected CA pill label, got ${JSON.stringify(textsA)}`);
    assert.ok(textsA.some((t) => t.startsWith("TX \u00b7")), `expected TX pill label, got ${JSON.stringify(textsA)}`);
    assert.ok(!textsA.some((t) => t.startsWith("OH \u00b7")), "non-overridden states must never receive override pills");

    // 2. Split View B-side (Uniform, empty overrides): strictly 0 canvas calls!
    const ctxB = makeRichCtx();
    layer.draw(ctxB, vp, PREPARED_WORLD, makeDrawOpts(simViewUniformB));
    assert.equal(ctxB.calls.length, 0, "Uniform B-side in Split View must perform 0 canvas calls");
  } finally {
    globalThis.Path2D = prevPath2D;
  }

  // 3. Works cleanly without Path2D (headless fallback using w.bands)
  const ctxNoPath = makeRichCtx();
  layer.draw(ctxNoPath, vp, PREPARED_WORLD, makeDrawOpts(simViewA));
  assert.ok(ctxNoPath.calls.filter((c) => c.name === "stroke").length >= 6);

  // 4. Wave 3C (tooling-ops N1): At tight national zoom (s=0.22) and share-card zoom (s=0.25),
  // state override pills NEVER overlap visible city banners (and suppress cleanly when boxed in),
  // while z=52 violet state outlines & inner bands ALWAYS render!
  for (const zoomS of [0.22, 0.25, 0.30]) {
    const natVp = { x0: 0, y0: 0, x1: PREPARED_WORLD.raw.width, y1: PREPARED_WORLD.raw.height, s: zoomS, dpr: 1 };
    const toScreen = (x, y) => [(x - natVp.x0) * zoomS, (y - natVp.y0) * zoomS];
    const natOpts = {
      Rpx: PREPARED_WORLD.grid.R * zoomS,
      s: zoomS,
      dpr: 1,
      simView: simViewA,
      screen() {},
      world() {},
      toScreen,
    };
    const ctxNat = makeRichCtx();
    layer.draw(ctxNat, natVp, PREPARED_WORLD, natOpts);

    // Outlines & inner fills always render for all 3 states regardless of pill suppression
    assert.ok(ctxNat.calls.filter((c) => c.name === "stroke").length >= 6, `s=${zoomS}: violet borders must always draw`);
    assert.ok(ctxNat.calls.filter((c) => c.name === "fill").length >= 3, `s=${zoomS}: violet inner bands must always draw`);

    // Every rendered pill box must have zero overlap with predicted visible city banners
    const banners = collectVisibleBannerRects(DATA.cities, PREPARED_WORLD, natVp, zoomS, natOpts.Rpx, toScreen, null);
    assert.ok(banners.length >= 15, `s=${zoomS}: expected visible national banners`);
    const pillTexts = ctxNat.calls.filter((c) => c.name === "fillText");
    for (const call of pillTexts) {
      const [txt, cx, cyPlus] = call.args;
      const cy = cyPlus - 0.5;
      const tw = String(txt).length * 5.6 + 10;
      const rect = { x0: cx - tw / 2, y0: cy - 7, x1: cx + tw / 2, y1: cy + 7 };
      for (const b of banners) {
        const overlaps = rect.x0 < b.x1 && rect.x1 > b.x0 && rect.y0 < b.y1 && rect.y1 > b.y0;
        assert.equal(overlaps, false, `s=${zoomS}: pill "${txt}" must not overlap city banner`);
      }
    }
  }

  // 5. Explicit synthetic banner crowding around TX suppresses TX's text pill while keeping TX's z=52 outline visible
  const txLabel = PREPARED_WORLD.stateLabels.find((l) => PREPARED_WORLD.raw.states[l.state]?.abbr === "TX");
  assert.ok(txLabel, "TX state label must exist");
  const blockerCities = [];
  for (let gx = -2; gx <= 2; gx++) {
    for (let gy = -2; gy <= 2; gy++) {
      blockerCities.push({
        id: `blk-${gx}-${gy}`,
        name: "Metropolitan Center",
        population: 5_000_000,
        x: txLabel.x + gx * 120,
        y: txLabel.y + gy * 80,
      });
    }
  }
  const origCities = app.state.cities;
  app.state.cities = blockerCities;
  try {
    const ctxCrowded = makeRichCtx();
    const txOnlyView = { rev: 6, fedSig: "310TX", stateOverrides: { TX: { taxDelta: -0.03, housing: "by_right_abundance", labour: null } } };
    layer.draw(ctxCrowded, vp, PREPARED_WORLD, makeDrawOpts(txOnlyView));
    const txTexts = ctxCrowded.calls.filter((c) => c.name === "fillText").map((c) => c.args[0]);
    assert.equal(txTexts.length, 0, `crowded city banners must suppress TX pill, got ${JSON.stringify(txTexts)}`);
    assert.ok(ctxCrowded.calls.filter((c) => c.name === "stroke").length >= 2, "TX violet border must still draw when pill is suppressed");
    assert.ok(ctxCrowded.calls.filter((c) => c.name === "fill").length >= 1, "TX violet inner band must still draw when pill is suppressed");
  } finally {
    app.state.cities = origCities;
  }

  // 6. Clean unregister removes all 5 layers
  unregister();
  assert.equal(registered.length, 0);
});

test("v0.5 splitView.js toggles 'Uniform (No Overrides)' option strictly when A-side has state overrides and keeps A-side plaque concise", () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const body = makeMockElement("body");
  globalThis.document = {
    body,
    createElement: (tag) => makeMockElement(tag),
  };
  globalThis.window = {
    innerWidth: 1000,
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    assert.equal(UNIFORM_COMPARE_LABEL, "Uniform (No Overrides)");
    assert.equal(formatSplitPlaqueLabel("Three-State Contrast (CA \u2191 / TX\u00b7FL \u2193)"), "Three-State Contrast");
    assert.equal(formatSplitPlaqueLabel("Three-State Mirror (TX\u00b7FL \u2191 / CA \u2193)"), "Three-State Mirror");
    assert.equal(
      formatSplitPlaqueLabel("Command Economy + Three-State Contrast (CA \u2191 / TX\u00b7FL \u2193)", {
        presetId: "command_economy",
        stateOverrideCount: 3,
        federalismScenarioId: "ca_tx_fl",
      }),
      "Command + CA \u00b7 TX \u00b7 FL",
    );
    assert.equal(
      formatSplitPlaqueLabel("Status Quo 2025", {
        presetId: "status_quo",
        stateOverrideCount: 3,
        federalismScenarioId: "ca_tx_fl",
      }),
      "Three-State Contrast",
    );

    const app = {
      w: PREPARED_WORLD,
      cam: { w: 1000, h: 700 },
      state: {
        simView: { rev: 1, presetId: "status_quo", presetLabel: "Status Quo 2025", stateOverrideCount: 0, stateOverrides: {} },
        compare: null,
      },
      requestDraw() {},
      invalidate() {},
      emit() {},
      on() { return () => {}; },
    };

    const changedB = [];
    const sv = createSplitView(app, { onChangeB: (id) => changedB.push(id) });
    const selectB = sv.el.querySelector("[data-split-select-b]");
    const labelA = sv.el.querySelector("[data-split-label-a]");
    assert.equal(selectB.style.maxWidth, "200px", "selectB maxWidth widened so 'Uniform (No Overrides)' never clips");

    // 1. Open with hasOverrides: false -> "uniform" option must be absent!
    sv.open({
      simViewB: { rev: 1, presetId: "free_market", presetLabel: "Free Market" },
      lensB: null,
      labelA: "Status Quo 2025",
      labelB: "Free Market",
      presetIdB: "free_market",
      hasOverrides: false,
    });
    assert.equal(selectB.querySelector('option[data-uniform="1"]'), null, "uniform option must stay hidden when A has no overrides");
    assert.equal(selectB.value, "free_market");

    // 2. Update with hasOverrides: true and presetIdB: "uniform" -> option appears with exact label and concise A-side plaque
    app.state.simView = {
      rev: 2,
      presetId: "status_quo",
      presetLabel: "Status Quo 2025",
      stateOverrideCount: 3,
      federalismScenarioId: "ca_tx_fl",
      stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
    };
    sv.update({
      simViewB: { rev: 2, presetId: UNIFORM_COMPARE_ID, presetLabel: UNIFORM_COMPARE_LABEL },
      lensB: null,
      labelA: FEDERALISM_SCENARIOS.ca_tx_fl.label,
      labelB: UNIFORM_COMPARE_LABEL,
      presetIdB: UNIFORM_COMPARE_ID,
      hasOverrides: true,
    });
    assert.equal(labelA.textContent, "Three-State Contrast", "A-side plaque strips verbose state list so it never truncates with '...'");
    const uniformOpt = selectB.querySelector('option[data-uniform="1"]');
    assert.ok(uniformOpt, "uniform option must appear when A has overrides");
    assert.equal(uniformOpt.value, "uniform");
    assert.equal(uniformOpt.textContent, "Uniform (No Overrides)");
    assert.equal(selectB.querySelector('option[data-custom="1"]'), null, "uniform must not create a duplicate custom option");
    assert.equal(selectB.value, "uniform");
    assert.equal(sv.getPresetB(), "uniform");
    assert.equal(app.state.compare.presetId, "uniform");

    // Selecting "uniform" from dropdown triggers onChangeB("uniform")
    selectB.value = "free_market";
    selectB.dispatchEvent({ type: "change" });
    selectB.value = "uniform";
    selectB.dispatchEvent({ type: "change" });
    assert.deepEqual(changedB, ["free_market", "uniform"]);
    assert.equal(app.state.compare.label, "Uniform (No Overrides)");

    // Composed Command Economy + Three-State Contrast stays concise in plaque A while preserving full title tooltip
    app.state.simView = {
      rev: 3,
      presetId: "command_economy",
      presetLabel: "Command Economy",
      stateOverrideCount: 3,
      federalismScenarioId: "ca_tx_fl",
      stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
    };
    const fullComposed = `Command Economy + ${FEDERALISM_SCENARIOS.ca_tx_fl.label}`;
    sv.update({
      simViewB: { rev: 3, presetId: UNIFORM_COMPARE_ID, presetLabel: UNIFORM_COMPARE_LABEL },
      lensB: null,
      labelA: fullComposed,
      labelB: UNIFORM_COMPARE_LABEL,
      presetIdB: UNIFORM_COMPARE_ID,
      hasOverrides: true,
    });
    assert.equal(labelA.textContent, "Command + CA \u00b7 TX \u00b7 FL");
    assert.equal(labelA.getAttribute("title"), fullComposed);

    // 3. Clearing overrides (hasOverrides: false) removes "uniform" option cleanly
    app.state.simView = { rev: 4, presetId: "status_quo", presetLabel: "Status Quo 2025", stateOverrideCount: 0, stateOverrides: {} };
    sv.update({
      simViewB: { rev: 4, presetId: "status_quo", presetLabel: "Status Quo 2025" },
      lensB: null,
      labelA: "Status Quo 2025",
      labelB: "Status Quo 2025",
      presetIdB: "status_quo",
      hasOverrides: false,
    });
    assert.equal(selectB.querySelector('option[data-uniform="1"]'), null, "uniform option must disappear when overrides are cleared");
    assert.equal(selectB.value, "status_quo");

    sv.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test("v0.5 Wave 2D lenses.js, overlays.js, mapCues.js, splitView.js, and lenses_overlays.test.js use pure LF (0 CRLF)", () => {
  for (const rel of [
    "web/js/ext/econSim/lenses.js",
    "web/js/ext/econSim/overlays.js",
    "web/js/ext/econSim/mapCues.js",
    "web/js/ext/econSim/splitView.js",
    "tests/js/lenses_overlays.test.js",
  ]) {
    const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.equal(raw.includes("\r\n"), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
