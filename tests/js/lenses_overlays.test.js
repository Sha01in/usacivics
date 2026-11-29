import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { SECTOR_KEYS, MODEL_VERSION } from "../../web/js/sim/types.js";
import { buildBaseline } from "../../web/js/sim/baseline.js";
import { projectTurn } from "../../web/js/sim/regional.js";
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
  buildSimLens,
} from "../../web/js/ext/econSim/lenses.js";
import {
  SHORTAGE_OVERLAY_ID,
  SHORTAGE_OVERLAY_Z,
  shortagePipColor,
  registerShortageOverlay,
} from "../../web/js/ext/econSim/overlays.js";
import {
  SPLIT_MIN_FRAC,
  SPLIT_MAX_FRAC,
  SPLIT_DEFAULT_FRAC,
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

test("buildSimLens builds all 4 lenses (incl. sim-growth) with stable id, incrementing rev, 0% parchment alignment, and dynamic MODEL_VERSION + Custom Rules sourceLine", () => {
  assert.deepEqual([...SIM_LENS_IDS], ["sim-prosperity", "sim-shortage", "sim-trade-exposure", "sim-growth"]);
  assert.equal(SIM_LENS_METRIC_TO_ID.growth, "sim-growth");
  assert.equal(SIM_LENS_ID_TO_METRIC["sim-growth"], "growth");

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
  assert.equal(buildSimLens("growth", BASELINE, sqReg, 1).id, "sim-growth");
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

test("v0.2 Wave 1E lenses.js, overlays.js, splitView.js, and lenses_overlays.test.js use pure LF (0 CRLF)", () => {
  for (const rel of [
    "web/js/ext/econSim/lenses.js",
    "web/js/ext/econSim/overlays.js",
    "web/js/ext/econSim/splitView.js",
    "tests/js/lenses_overlays.test.js",
  ]) {
    const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.equal(raw.includes("\r\n"), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
