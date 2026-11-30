import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  SIM_VERSION, MODEL_VERSION, SECTOR_KEYS, SECTOR_COLUMNS,
  validateParamSpec, validatePolicy, validateMacroBaseline,
} from "../../web/js/sim/types.js";
import * as simParams from "../../web/js/sim/params.js";
import { createHashState } from "../../web/js/app/api.js";
import { formatLensValue, formatLensTick } from "../../web/js/ui/lenses.js";
import { composeImage, SITE_URL } from "../../web/js/app/share.js";
import { prepareWorld, applyLens, lensColors } from "../../web/js/world.js";
import { staticCacheKey, resourceFilterSig } from "../../web/js/render/map.js";
import { drawBanners, bannerMeasureKey, bannerSpriteKey } from "../../web/js/render/banners.js";
import { renderToCanvas } from "../../web/js/render/snapshot.js";
import { Camera } from "../../web/js/camera.js";
import { showPanel } from "../../web/js/ui/infoPanel.js";

const { CIVICS, SLIDERS, PRESETS, PRESET_CODES, CODE_TO_PRESET, paramValues } = simParams;
const ACTIVE_PARAMS = simParams.PARAMS_V3 ?? simParams.PARAMS_V2 ?? simParams.PARAMS_V1;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

test("macro_baseline.json matches nation.json 20 BEA sectors, 5 quintiles, and tax_bases_pct_gdp", () => {
  const macro = readJson("web/data/macro_baseline.json");
  const nation = readJson("web/data/nation.json");

  const errs = validateMacroBaseline(macro, nation.nation.gdp_by_industry);
  assert.deepEqual(errs, [], `macro_baseline validation errors: ${errs.join("; ")}`);

  assert.equal(macro.version, 1);
  assert.equal(macro.baseline_2025.gdp_usd, nation.nation.gdp);
  assert.deepEqual(Object.keys(macro.sectors).sort(), [...SECTOR_KEYS].sort());
  assert.deepEqual(Object.keys(nation.nation.gdp_by_industry).sort(), [...SECTOR_KEYS].sort());
  assert.deepEqual(macro.sector_columns, [...SECTOR_COLUMNS]);

  for (const key of ["labor_base", "corp_base", "consumption_base", "goods_import_base", "other_fixed_rev", "other_fixed_gov_spending"]) {
    assert.equal(typeof macro.baseline_2025.tax_bases_pct_gdp[key], "number");
    assert.ok(macro.baseline_2025.tax_bases_pct_gdp[key] > 0, `${key} > 0`);
  }

  const mktSum = macro.quintiles.market_income_shares.reduce((a, b) => a + b, 0);
  const trSum = macro.quintiles.transfer_shares.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(mktSum - 1) < 1e-9, `market_income_shares sum=${mktSum}`);
  assert.ok(Math.abs(trSum - 1) < 1e-9, `transfer_shares sum=${trSum}`);
});

test("PARAMS registry is deeply frozen, strictly scalar, complete, and all 6 presets are valid", () => {
  assert.ok(SIM_VERSION === 1 || SIM_VERSION === 2 || SIM_VERSION === 3, `unexpected SIM_VERSION=${SIM_VERSION}`);
  assert.ok(
    MODEL_VERSION === "PARAMS_V1" || MODEL_VERSION === "PARAMS_V2" || MODEL_VERSION === "PARAMS_V3",
    `unexpected MODEL_VERSION=${MODEL_VERSION}`,
  );
  assert.ok(Object.isFrozen(ACTIVE_PARAMS));

  const keys = Object.keys(ACTIVE_PARAMS);
  assert.ok(keys.length >= 70, `expected complete scalar registry, got ${keys.length}`);
  let citedCount = 0;
  for (const [k, spec] of Object.entries(ACTIVE_PARAMS)) {
    const errs = validateParamSpec(k, spec);
    assert.deepEqual(errs, [], errs.join("; "));
    assert.ok(Object.isFrozen(spec), `PARAMS.${k} frozen`);
    assert.ok(Object.isFrozen(spec.range), `PARAMS.${k}.range frozen`);
    if (spec.basis === "cited") citedCount++;
  }
  assert.ok(citedCount >= 3, `expected >= 3 strictly cited params, got ${citedCount}`);

  // Civic option parameter keys all exist in ACTIVE_PARAMS
  for (const col of Object.values(CIVICS)) {
    for (const opt of col.options) {
      for (const [prop, val] of Object.entries(opt)) {
        if (prop.endsWith("Key")) {
          assert.ok(val in ACTIVE_PARAMS, `missing PARAMS.${val} referenced by civic ${col.id}.${opt.id}`);
        }
      }
    }
  }

  // All 6 presets valid over all 9 controls + round-trip short codes
  const presetIds = Object.keys(PRESETS);
  assert.equal(presetIds.length, 6);
  for (const [id, def] of Object.entries(PRESETS)) {
    assert.equal(def.id, id);
    assert.equal(PRESET_CODES[id], def.code);
    assert.equal(CODE_TO_PRESET[def.code], id);
    assert.ok(!def.code.includes("_") && !def.code.includes("."), `clean code "${def.code}"`);
    const errs = validatePolicy(def.policy, CIVICS, SLIDERS);
    assert.deepEqual(errs, [], `preset ${id}: ${errs.join("; ")}`);
  }

  // Tariff wall uses independent_fed (no monetary confounding)
  assert.equal(PRESETS.tariff_wall.policy.money, "independent_fed");
  // Nordic corporate tax <= Status Quo
  assert.ok(PRESETS.nordic_model.policy.corp_tax <= PRESETS.status_quo.policy.corp_tax);

  const vals = paramValues();
  assert.equal(vals.taylor_pi_indep, 1.5);
  assert.equal(vals.tariff_passthrough, 0.92);
});

test("createHashState preserves unclaimed keys before registration and honors history: false", async () => {
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;
  const prevHist = globalThis.history;
  const listeners = new Map();
  const pushed = [];
  const replaced = [];

  const loc = { pathname: "/", search: "", hash: "#sim=1.nd.10&future=abc" };
  const hist = {
    pushState(_s, _t, url) {
      const idx = url.indexOf("#");
      loc.hash = idx >= 0 ? url.slice(idx) : "";
      pushed.push(loc.hash);
    },
    replaceState(_s, _t, url) {
      const idx = url.indexOf("#");
      loc.hash = idx >= 0 ? url.slice(idx) : "";
      replaced.push(loc.hash);
    },
  };
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };
  globalThis.window = win;
  globalThis.location = loc;
  globalThis.history = hist;

  try {
    let coreState = { lens: null, city: null, state: null, at: null };
    const hs = createHashState({
      read: () => coreState,
      apply: () => {},
      busy: () => false,
    });

    // Simulate cold-boot core write (main.js:1259 setLens(null)) BEFORE econSim registers "sim"
    hs.flush();
    assert.ok(loc.hash.includes("sim=1.nd.10"), `unclaimed sim lost: ${loc.hash}`);
    assert.ok(loc.hash.includes("future=abc"), `unclaimed future lost: ${loc.hash}`);

    // Now econSim registers "sim" with history: false
    let simVal = null;
    const seen = [];
    hs.register("sim", {
      history: false,
      get: () => simVal,
      set: (v) => { seen.push(v); simVal = v; },
    });
    await Promise.resolve(); // flush queueMicrotask
    assert.deepEqual(seen, ["1.nd.10"]);

    // Advancing turn updates #sim via replaceState (NOT pushState)
    pushed.length = 0;
    replaced.length = 0;
    simVal = "1.nd.11";
    hs.flush();
    assert.equal(pushed.length, 0, "history:false key must NOT call pushState");
    assert.equal(replaced.length, 1, "history:false key should call replaceState");
    assert.ok(loc.hash.includes("sim=1.nd.11"));
    assert.ok(loc.hash.includes("future=abc"), "other unclaimed keys still preserved");

    // A normal history:true extension key DOES pushState
    let advVal = null;
    hs.register("advisor", { get: () => advVal, set: (v) => { advVal = v; } });
    pushed.length = 0;
    replaced.length = 0;
    advVal = "economy";
    hs.flush();
    assert.equal(pushed.length, 1, "history:true key must call pushState");
    assert.ok(loc.hash.includes("advisor=economy"));
  } finally {
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
    globalThis.history = prevHist;
  }
});

test("formatLensValue keeps Explore pct/float unchanged and formats signed_pct symmetrically", () => {
  // Explore zero-regression checks
  assert.equal(formatLensValue({ format: "pct" }, 0.052), "5.2%");
  assert.equal(formatLensValue({ format: "pct" }, 0.15), "15%");
  assert.equal(formatLensValue({ format: "usd" }, 84780), "$84.8K");
  assert.equal(formatLensValue({ format: "float", unit: "idx" }, 9.4), "9.4 idx");
  assert.equal(formatLensValue({ format: "float", unit: "idx" }, 101.5), "102 idx");

  // New signed_pct symmetry
  const lens = { format: "signed_pct", scale: "linear", domain: [-0.5, 0.2] };
  assert.equal(formatLensValue(lens, 0.042), "+4.2%");
  assert.equal(formatLensValue(lens, -0.042), "−4.2%");
  assert.equal(formatLensValue(lens, 0.123), "+12.3%");
  assert.equal(formatLensValue(lens, -0.123), "−12.3%");
  assert.equal(formatLensValue(lens, 0), "0.0%");
  assert.equal(formatLensValue(lens, -0.0001), "0.0%");
  assert.equal(formatLensValue(lens, null), "no data");

  // Legend ticks work cleanly for signed_pct
  assert.equal(formatLensTick(lens, 0, 0), "≤ −50.0%");
  assert.equal(formatLensTick(lens, 1, 4), "≥ +20.0%");
});

test("share.js composeImage fails closed when isSim is true and simClaimed is false", () => {
  assert.throws(
    () => composeImage({ isSim: true, simClaimed: false, renderMap: () => true }),
    /refusing to render simulated view/,
  );

  // B1: main.js shareInfo fail-closed guard must key on both simView and stale sim lenses
  const mainSrc = fs.readFileSync(path.join(ROOT, "web", "js", "main.js"), "utf8");
  assert.ok(
    mainSrc.includes("const isSim = !!state.simView || state.lens?.isSim === true;"),
    "main.js shareInfo must treat stale state.lens?.isSim === true as simulated",
  );
});

test("B4: share.js and web/index.html contain zero karpathy.ai/usaciv branding or social URLs", () => {
  assert.equal(SITE_URL, "", "share.js SITE_URL must use host fallback instead of karpathy.ai/usaciv");
  const shareSrc = fs.readFileSync(path.join(ROOT, "web", "js", "app", "share.js"), "utf8");
  assert.equal(shareSrc.includes("karpathy.ai/usaciv"), false, "share.js must not reference karpathy.ai/usaciv");

  const indexHtml = fs.readFileSync(path.join(ROOT, "web", "index.html"), "utf8");
  assert.equal(indexHtml.includes("karpathy.ai/usaciv"), false, "web/index.html must not contain karpathy.ai/usaciv");
  assert.equal(indexHtml.toLowerCase().includes("atlas of the real economy"), false, "web/index.html must not contain upstream tagline");
  assert.ok(
    indexHtml.includes('<link rel="canonical" href="https://civics.playxtechnologies.com/">'),
    "web/index.html must carry canonical production origin",
  );
  assert.equal(indexHtml.includes("TODO: set canonical/og:url/og:image"), false, "web/index.html must not leave pre-launch TODO once SITE_ORIGIN is set");
});

function makeMockCtx(width = 800, height = 600, onFill = null) {
  const grad = { addColorStop() {} };
  const state = { fillStyle: "", strokeStyle: "", font: "", globalAlpha: 1, lineWidth: 1, textAlign: "left", textBaseline: "alphabetic", lineJoin: "miter", lineCap: "butt", shadowColor: "", shadowBlur: 0, shadowOffsetY: 0, imageSmoothingEnabled: true };
  const ctx = {
    canvas: { width, height },
    ...state,
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    arc() {},
    arcTo() {},
    ellipse() {},
    rect() {},
    clearRect() {},
    clip() {},
    fill() { onFill?.(ctx.fillStyle); },
    stroke() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    strokeText() {},
    drawImage() {},
    scale() {},
    translate() {},
    rotate() {},
    setTransform() {},
    setLineDash() {},
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    measureText: (t) => ({ width: String(t).length * 7 }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => ({ setTransform() {} }),
  };
  return ctx;
}

test("v0.2 world.js: lensColors matches applyLens bit-for-bit across all real lenses.json lenses with and without band", () => {
  const world = readJson("web/data/world.json");
  const cities = readJson("web/data/cities.json");
  const lensesFile = readJson("web/data/lenses.json");
  assert.ok(Array.isArray(lensesFile.lenses) && lensesFile.lenses.length > 0, "lenses.json must have lenses");

  const w = prepareWorld(world, cities);
  applyLens(w, null, null);

  const cases = [null, ...lensesFile.lenses];
  const bands = [null, [0.25, 0.75]];

  for (const lens of cases) {
    for (const band of bands) {
      const prevColors = w.colors;
      const prevDim = w.dim;
      const prevRgb = w.rgb;

      const pure = lensColors(w, lens, band);
      assert.equal(w.colors, prevColors, `lensColors must not mutate w.colors (${lens?.id ?? "terrain"})`);
      assert.equal(w.dim, prevDim, `lensColors must not mutate w.dim (${lens?.id ?? "terrain"})`);
      assert.equal(w.rgb, prevRgb, `lensColors must not mutate w.rgb (${lens?.id ?? "terrain"})`);

      applyLens(w, lens, band);
      assert.deepEqual(pure.colors, w.colors, `colors mismatch for ${lens?.id ?? "terrain"} band=${JSON.stringify(band)}`);
      assert.deepEqual(pure.dim, w.dim, `dim mismatch for ${lens?.id ?? "terrain"} band=${JSON.stringify(band)}`);
      assert.deepEqual(pure.rgb, w.rgb, `rgb mismatch for ${lens?.id ?? "terrain"} band=${JSON.stringify(band)}`);
    }
  }
});

test("v0.2 cacheKey & banner keys: byte-identical when compare==null/slot falsy; distinct B-slot and x-invariant", () => {
  const baseState = {
    lens: { id: "sim-prosperity", rev: 4 },
    band: [0.1, 0.9],
    showResources: true,
    selectedCity: { id: "35620" },
    resourceFilter: { types: new Set(["solar", "wind"]), minValue: 50 },
    compare: null,
  };
  const env = { dpr: 2, w: 1440, h: 900, layersSig: "hubs:1:v2;cues:1:4" };
  const expectedV01 =
    `sim-prosperity@4|0.1,0.9|1|2|1440x900|35620|${resourceFilterSig(baseState.resourceFilter)}|hubs:1:v2;cues:1:4`;
  assert.equal(staticCacheKey(baseState, env), expectedV01, "compare==null cache key must stay byte-identical");

  const terrainKey = staticCacheKey({ ...baseState, lens: null, band: null, selectedCity: null, resourceFilter: null }, env);
  assert.equal(terrainKey, "terrain||1|2|1440x900|||hubs:1:v2;cues:1:4");

  const cmp1 = { ...baseState, compare: { x: 420, lens: { id: "sim-growth", rev: 4 }, simView: { rev: 4 } } };
  const cmp2 = { ...baseState, compare: { x: 980, lens: { id: "sim-growth", rev: 4 }, simView: { rev: 4 } } };
  const cmp3 = { ...baseState, compare: { x: 980, lens: { id: "sim-growth", rev: 5 }, simView: { rev: 5 } } };
  const k1 = staticCacheKey(cmp1, env);
  const k2 = staticCacheKey(cmp2, env);
  const k3 = staticCacheKey(cmp3, env);

  assert.notEqual(k1, expectedV01, "compare cache key must differ from single-view key");
  assert.ok(k1.includes("sim-growth@4"), `compare cache key must include B lens id@rev: ${k1}`);
  assert.equal(k1, k2, "moving compare.x must NEVER change staticCacheKey");
  assert.notEqual(k2, k3, "bumping B lens rev must invalidate staticCacheKey");

  // Banner measure & sprite keys
  assert.equal(bannerMeasureKey("35620", "full"), "35620|full");
  assert.equal(bannerMeasureKey("35620", "full", ""), "35620|full");
  assert.equal(bannerMeasureKey("35620", "full", null), "35620|full");
  assert.equal(bannerMeasureKey("35620", "full", "B"), "35620|full|B");

  const spA = bannerSpriteKey("35620", "full", true, false, 2, [10, 20, 30], 140, null, null);
  const spA0 = bannerSpriteKey("35620", "full", true, false, 2, [10, 20, 30], 140, null, null, "");
  const spB = bannerSpriteKey("35620", "full", true, false, 2, [10, 20, 30], 140, null, null, "B");
  assert.equal(spA, "35620|full|1|0|2|10,20,30|140||");
  assert.equal(spA0, spA, "falsy slot must keep bannerSpriteKey byte-identical");
  assert.equal(spB, `${spA}|B`, "B-slot must suffix bannerSpriteKey with |B");
});

test("v0.2 banners.js: single-pass split view routes A/B simView per screen anchor X without rev collision", () => {
  const miniWorld = {
    grid: { R: 20, cols: 2, rows: 1, size: 2, cx: (i) => (i === 0 ? 100 : 300), cy: () => 200 },
    raw: { owner: [0, 0] },
    stateColor: [[120, 150, 180]],
    dim: null,
    cityByCell: new Map(),
  };
  const leftCity = { id: "hook-left", name: "Westville", cell: 0, population: 3_000_000, yields: { gold: 1e11 }, growth: 0.01 };
  const rightCity = { id: "hook-right", name: "Eastville", cell: 1, population: 3_000_000, yields: { gold: 1e11 }, growth: 0.01 };
  const cam = { w: 800, h: 600, scale: 1, toScreen: (x, y) => [x, y] };

  const callsA = [];
  const callsB = [];
  // Intentionally identical rev on A and B to verify the slot suffix prevents cache collision!
  const simA = {
    rev: 7,
    city(c) { callsA.push(c.id); return { population: 3_100_000, yields: { gold: 1.1e11 }, growth: 0.05 }; },
  };
  const simB = {
    rev: 7,
    city(c) { callsB.push(c.id); return { population: 2_600_000, yields: { gold: 0.8e11 }, growth: -0.04 }; },
  };

  const ctx = makeMockCtx(800, 600);
  const yields = [];
  const nation = { nation: {} };
  const state = {
    cities: [leftCity, rightCity],
    selectedCity: null,
    hoverCell: -1,
    simView: simA,
    compare: { x: 200, simView: simB },
  };
  const hits1 = drawBanners(ctx, cam, miniWorld, state, yields, nation);
  assert.equal(hits1.length, 2, "single layout pass places both banners");
  assert.deepEqual(callsA, ["hook-left"], "left city must query A simView");
  assert.deepEqual(callsB, ["hook-right"], "right city must query B simView");

  // Drag divider left of Westville (x = 50): Westville now sits on B side and must NOT reuse A's rev=7 metrics!
  callsA.length = 0;
  callsB.length = 0;
  state.compare.x = 50;
  const hits2 = drawBanners(ctx, cam, miniWorld, state, yields, nation);
  assert.equal(hits2.length, 2);
  assert.deepEqual(callsA, [], "no city left of x=50 should query A");
  assert.deepEqual(callsB, ["hook-left"], "Westville crossing to B side must measure under B slot (Eastville hits B cache)");

  // Drag divider back right of Westville (x = 200): both A and B metrics stay cached (zero re-measures on drag!)
  callsA.length = 0;
  callsB.length = 0;
  state.compare.x = 200;
  const hits3 = drawBanners(ctx, cam, miniWorld, state, yields, nation);
  assert.equal(hits3.length, 2);
  assert.deepEqual(callsA, [], "Westville returning to A side hits A cache");
  assert.deepEqual(callsB, [], "Eastville stays cached in B slot");
});

test("v0.2 infoPanel.js: showPanel dispatches panel:render after wire() with and without CustomEvent", () => {
  const prevDoc = globalThis.document;
  const prevCustomEvent = globalThis.CustomEvent;
  const events = [];
  const order = [];
  const stubBtn = { onclick: null };
  const panel = {
    dataset: {},
    hidden: true,
    scrollTop: 50,
    style: {},
    innerHTML: "",
    classList: { remove() {}, add() {} },
    setAttribute() {},
    querySelector: () => stubBtn,
    dispatchEvent(ev) { order.push("dispatch"); events.push(ev); return true; },
  };
  globalThis.document = {
    getElementById: (id) => (id === "city-panel" ? panel : null),
    body: { classList: { add() {}, remove() {} } },
  };

  try {
    const spec = {
      kind: "city",
      stripe: "#c9a45c",
      title: "Boston",
      sections: [],
      onClose() {},
      onPedia() {},
      wire() { order.push("wire"); },
    };
    showPanel(spec);
    assert.deepEqual(order, ["wire", "dispatch"], "panel:render must fire after spec.wire(panel)");
    assert.equal(events.length, 1);
    assert.equal(events[0].type, "panel:render");
    assert.equal(events[0].detail.type, "city");
    assert.equal(events[0].detail.el, panel);
    assert.equal(events[0].detail.data, spec);

    // Mock DOM without CustomEvent global
    globalThis.CustomEvent = undefined;
    showPanel({ ...spec, kind: "state" });
    assert.equal(events.length, 2);
    assert.equal(events[1].type, "panel:render");
    assert.equal(events[1].detail.type, "state");

    // Mock panel without dispatchEvent
    delete panel.dispatchEvent;
    assert.doesNotThrow(() => showPanel(spec));
  } finally {
    globalThis.document = prevDoc;
    globalThis.CustomEvent = prevCustomEvent;
  }
});

test("v0.2 map.js & snapshot.js: drawStatic/renderToCanvas honor opts.colors, opts.dim, opts.simView without mutating w", () => {
  const tinyRaw = {
    width: 100,
    height: 100,
    grid: { radius: 20, cols: 2, rows: 2 },
    owner: [0, 0, -1, 0],
    elev: [100, 120, -50, 80],
    water: [0, 0, 1, 0],
    relief: [0, 0, 0, 0],
    cover: [3, 3, 0, 3],
    rivers: [],
    states: [{ abbr: "AA", fips: "01", name: "Testia" }],
  };
  const w = prepareWorld(tinyRaw, []);
  applyLens(w, null, null);
  const origColors = [...w.colors];
  const origDim = w.dim;

  const altColors = ["#112233", "#445566", "#0d2a47", "#778899"];
  const altDim = new Uint8Array([0, 1, 0, 0]);
  const simViewB = { rev: 9, presetId: "free_market" };
  let seenLayerSimView = null;
  const fills = [];

  const ctx = makeMockCtx(200, 200, (fs) => { if (typeof fs === "string") fills.push(fs); });
  const cam = new Camera(100, 100);
  cam.resize(200, 200);
  cam.x = 50;
  cam.y = 50;
  cam.scale = 1;

  const prevDoc = globalThis.document;
  const prevPath2D = globalThis.Path2D;
  const prevDOMMatrix = globalThis.DOMMatrix;
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => makeMockCtx(128, 128) }),
  };
  if (typeof globalThis.Path2D === "undefined") {
    globalThis.Path2D = class { moveTo() {} lineTo() {} quadraticCurveTo() {} bezierCurveTo() {} closePath() {} rect() {} addPath() {} };
  }
  if (typeof globalThis.DOMMatrix === "undefined") {
    globalThis.DOMMatrix = class { constructor() {} translate() { return this; } scale() { return this; } };
  }
  try {
    renderToCanvas(ctx, cam, w, { lens: null, showResources: false, cities: [] }, { yields: [] }, {
      banners: false,
      overlay: false,
      colors: altColors,
      dim: altDim,
      simView: simViewB,
      staticLayers: [{ id: "probe", z: 55, draw(_c, _vp, _w, o) { seenLayerSimView = o.simView; } }],
    });
  } finally {
    globalThis.document = prevDoc;
    globalThis.Path2D = prevPath2D;
    globalThis.DOMMatrix = prevDOMMatrix;
  }

  assert.equal(seenLayerSimView, simViewB, "snapshot -> drawStatic must forward opts.simView to static layers");
  assert.ok(fills.includes("#112233") && fills.includes("#445566"), "drawStatic must paint opts.colors instead of w.colors");
  assert.deepEqual(w.colors, origColors, "w.colors must remain unmutated after B pass");
  assert.equal(w.dim, origDim, "w.dim must remain unmutated after B pass");
});

test("v0.2 share.js & main.js: fail closed on unclaimed compare view and missing snapshot module in sim/compare mode", () => {
  assert.throws(
    () => composeImage({ isCompare: true, compareClaimed: false, renderMap: () => true }),
    /refusing to render split-view compare/,
  );
  assert.throws(
    () => composeImage({ isSim: true, simClaimed: true, isCompare: true, compareClaimed: false, renderMap: () => true }),
    /refusing to render split-view compare/,
  );

  // If renderMap throws in sim/compare mode (e.g. snapshot module missing), composeImage must rethrow (fail closed)
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => makeMockCtx(1600, 900) }),
  };
  try {
    assert.throws(
      () => composeImage({ isSim: true, simClaimed: true, renderMap: () => { throw new Error("snapshot missing"); } }),
      /snapshot missing/,
    );
  } finally {
    globalThis.document = prevDoc;
  }

  const mainSrc = fs.readFileSync(path.join(ROOT, "web", "js", "main.js"), "utf8");
  assert.ok(mainSrc.includes("const isCompare = !!state.compare;"), "main.js shareInfo must expose isCompare");
  assert.ok(mainSrc.includes("compareClaimed: false"), "main.js shareInfo must default compareClaimed to false");
  assert.ok(
    mainSrc.includes("const isSimOrCompare = !!(state.simView || state.lens?.isSim || state.compare);"),
    "main.js renderShareMap must guard sim/compare against missing snapshot module",
  );
  assert.ok(
    mainSrc.includes("mx >= state.compare.x"),
    "main.js hover tooltip must read state.compare.lens when pointer is right of compare.x",
  );
});
