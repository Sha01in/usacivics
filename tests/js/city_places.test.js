import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MODEL_VERSION } from "../../web/js/sim/types.js";
import { CIVICS, STATE_ARCHETYPES } from "../../web/js/sim/params.js";
import {
  installPlaceCard,
  resolveStateIndexByFips,
  formatCrossStateMixLine,
} from "../../web/js/ext/econSim/placeCard.js";
import {
  installAkHiInset,
  readAkHiLensReadout,
  paintHexSilhouette,
  OFFMAP_NOTE,
} from "../../web/js/ext/econSim/akhiInset.js";
import { AK_HEX_GRID, HI_HEX_GRID, AKHI_CAPTION } from "../../web/js/sim/akhiGeo.js";
import { registerMapCues, prosperityBucketColor, portThroughputRatio } from "../../web/js/ext/econSim/mapCues.js";
import { buildCityModel, applySimToModel, placeDistricts } from "../../web/js/ext/cityView/model.js";
import { edgePath, fillPath, districtSectorDelta, plaqueText } from "../../web/js/ext/cityView/mapLayer.js";
import { render, updateSim } from "../../web/js/ext/cityView/screen.js";
import { prepareWorld } from "../../web/js/world.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");

// --- minimal DOM & Canvas2D test harnesses (zero npm, Node ESM) ----------------------------------------------------

class MiniEl {
  constructor(tag, ownerDocument = null) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentNode = null;
    this.className = "";
    this.dataset = {};
    this.attrs = {};
    this.style = { setProperty(k, v) { this[k] = v; } };
    this.hidden = false;
    this.scrollTop = 0;
    this.clientHeight = 400;
    this.scrollHeight = 800;
    this.offsetTop = 0;
    this.offsetHeight = 32;
    this.open = false;
    this._text = "";
    this._html = "";
    this._listeners = new Map();
    this._ctx2d = null;
    this.width = 0;
    this.height = 0;
    const self = this;
    this.classList = {
      add(...cs) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        for (const c of cs) set.add(c);
        self.className = [...set].join(" ");
      },
      remove(...cs) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        for (const c of cs) set.delete(c);
        self.className = [...set].join(" ");
      },
      toggle(c, force) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        const on = force !== undefined ? !!force : !set.has(c);
        if (on) set.add(c); else set.delete(c);
        self.className = [...set].join(" ");
        return on;
      },
      contains(c) {
        return self.className.split(/\s+/).filter(Boolean).includes(c);
      },
    };
  }
  get textContent() {
    if (this.children.length) return this.children.map((c) => c.textContent).join("");
    return this._text;
  }
  set textContent(v) {
    this._text = String(v ?? "");
    this.children = [];
  }
  get innerHTML() {
    if (this.children.length) return this.children.map((c) => c.innerHTML || c.textContent).join("");
    return this._html || this._text;
  }
  set innerHTML(v) {
    this._html = String(v ?? "");
    this._text = this._html;
    this.children = [];
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx >= 0 && idx + 1 < this.parentNode.children.length ? this.parentNode.children[idx + 1] : null;
  }
  get isConnected() { return true; }
  appendChild(child) {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child, ref) {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    return child;
  }
  insertAdjacentElement(pos, el) {
    if (pos === "afterend" && this.parentNode) {
      return this.parentNode.insertBefore(el, this.nextSibling);
    }
    return this.appendChild(el);
  }
  remove() {
    if (!this.parentNode) return;
    const i = this.parentNode.children.indexOf(this);
    if (i >= 0) this.parentNode.children.splice(i, 1);
    this.parentNode = null;
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  getContext(kind) {
    if (this.tagName !== "CANVAS" || kind !== "2d") return null;
    if (!this._ctx2d) {
      const ops = [];
      let curPathKind = null;
      let curVertices = 0;
      const ctx = {
        fillStyle: "",
        strokeStyle: "",
        lineWidth: 1,
        lineJoin: "miter",
        lineCap: "butt",
        ops,
        save() { ops.push({ op: "save" }); },
        restore() { ops.push({ op: "restore" }); },
        setTransform() {},
        clearRect() { ops.length = 0; },
        beginPath() { curPathKind = "poly"; curVertices = 0; },
        closePath() {},
        moveTo() { curVertices += 1; },
        lineTo() { curVertices += 1; },
        arc(x, y, r, a0, a1) {
          curPathKind = "arc";
          ops.push({ op: "arc", x, y, r, a0, a1 });
        },
        fill() {
          ops.push({ op: "fill", kind: curPathKind, vertices: curVertices, style: ctx.fillStyle });
        },
        stroke() {
          ops.push({ op: "stroke", kind: curPathKind, style: ctx.strokeStyle, lw: ctx.lineWidth });
        },
      };
      this._ctx2d = ctx;
    }
    return this._ctx2d;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }
  dispatchEvent(ev) {
    const set = this._listeners.get(ev.type);
    if (set) for (const fn of [...set]) fn(ev);
    return true;
  }
  matches(sel) {
    for (const part of sel.split(",").map((s) => s.trim())) {
      if (part.startsWith(".")) {
        const cls = part.slice(1).split(".");
        if (cls.every((c) => this.classList.contains(c))) return true;
      } else if (part.startsWith("[") && part.endsWith("]")) {
        const attr = part.slice(1, -1);
        if (attr in this.attrs) return true;
      } else if (part.toUpperCase() === this.tagName) {
        return true;
      }
    }
    return false;
  }
  querySelector(sel) {
    const stack = [...this.children];
    while (stack.length) {
      const node = stack.shift();
      if (node.matches(sel)) return node;
      stack.unshift(...node.children);
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (c.matches(sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
}

function makeMiniDoc() {
  const byId = new Map();
  const doc = {
    head: null,
    createElement(tag) { return new MiniEl(tag, doc); },
    getElementById(id) { return byId.get(id) || null; },
    _register(id, el) { byId.set(id, el); return el; },
  };
  return doc;
}

function makeEmitter() {
  const listeners = new Map();
  return {
    on(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      return () => listeners.get(type)?.delete(fn);
    },
    emit(type, payload) {
      const set = listeners.get(type);
      if (set) for (const fn of [...set]) fn(payload);
    },
  };
}

function makeRecorderCtx() {
  const ops = [];
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineJoin: "miter",
    lineCap: "butt",
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    globalAlpha: 1,
    save() { ops.push({ op: "save" }); },
    restore() { ops.push({ op: "restore" }); },
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc(x, y, r, a0, a1) { ops.push({ op: "arc", x, y, r, a0, a1 }); },
    arcTo() {},
    clip() { ops.push({ op: "clip" }); },
    fill(arg) { ops.push({ op: "fill", style: ctx.fillStyle, hasPath: !!arg }); },
    stroke(arg) { ops.push({ op: "stroke", style: ctx.strokeStyle, lw: ctx.lineWidth, hasPath: !!arg }); },
    fillText(text, x, y) { ops.push({ op: "fillText", text, x, y, style: ctx.fillStyle }); },
    measureText: (t) => ({ width: String(t).length * 6 }),
  };
  return { ctx, ops };
}

// --- 1. placeCard.js tests -----------------------------------------------------------------------------------------

test("placeCard.js: Explore zero-op, sim card creation + in-place patch preserving scrollTop, null masking, and cleanup", () => {
  const doc = makeMiniDoc();
  const panel = doc._register("city-panel", doc.createElement("aside"));
  panel.dataset.kind = "city";
  const head = doc.createElement("div");
  head.className = "cp-head";
  const baseSec = doc.createElement("section");
  baseSec.className = "cp-section";
  panel.appendChild(head);
  panel.appendChild(baseSec);

  const city = { id: "35620", name: "New York", population: 19_000_000, employed: null };
  const emitter = makeEmitter();
  const app = {
    ...emitter,
    panels: { element: panel },
    state: { selectedCity: city, selectedState: null, simView: null, compare: null },
    data: { states: [], cities: [city] },
    w: { raw: { states: [] } },
  };

  const dispose = installPlaceCard(app);
  try {
    // Explore mode: panel:render must NOT insert .es-place
    panel.dispatchEvent({ type: "panel:render", detail: { type: "city", data: { kind: "city" }, el: panel } });
    assert.equal(panel.querySelector(".es-place"), null, "Explore mode must never insert .es-place");

    // Turn 3: Nordic Model active (with null employed + 1 undisclosed huge sector + 4 disclosed sectors)
    const sim1 = {
      rev: 3,
      year: 2028,
      presetId: "nordic_model",
      presetLabel: "Nordic Model",
      rulesCount: 2,
      cityMicro: () => ({
        gdp: 2.3e12,
        gdpVsSq: 0.042,
        population: 19_100_000,
        employed: null, // must mask to "–"
        unemployment: 0.041,
        median_income: 96000,
        median_rent: 2150,
        home_value: 680000,
        rent_burden: 0.27,
        net_migration: -18000,
        net_migration_rate: -0.001,
        shortage: 0.08,
        vsSq: {
          gdp: 0.042,
          population: 0.005,
          median_income: 0.031,
          median_rent: -0.022,
          home_value: 0.015,
          unemploymentPp: -0.004,
          rentBurdenPp: -0.008,
        },
        sectors: [
          { key: "mining", gdp: 1e9, gdpVsSq: 0.99, disclosed: false }, // withheld -> MUST be excluded!
          { key: "manufacturing", gdp: 1e11, gdpVsSq: -0.064, disclosed: true },
          { key: "finance", gdp: 5e11, gdpVsSq: 0.052, disclosed: true },
          { key: "health", gdp: 2e11, gdpVsSq: 0.038, disclosed: true },
          { key: "retail", gdp: 1e11, gdpVsSq: 0.011, disclosed: true },
        ],
      }),
      nationMicro: () => ({ gdp: 31e12 }),
    };

    app.state.simView = sim1;
    panel.dispatchEvent({ type: "panel:render", detail: { type: "city", data: { kind: "city" }, el: panel } });

    const card1 = panel.querySelector(".es-place");
    assert.ok(card1, "sim mode must insert .es-place");
    assert.equal(panel.children[1], card1, ".es-place must sit directly under .cp-head");
    assert.equal(card1._esRefs.title.textContent, "Simulated · 2028 · Nordic Model");
    assert.ok(card1._esRefs.sub.textContent.includes("Custom Rules (2)"));
    assert.equal(card1._esRefs.chipGdp.textContent, "+4.2% vs SQ");
    assert.equal(card1._esRefs.chipShortage.textContent, "Shortage 8%");
    assert.equal(card1._esRefs.chipShortage.hidden, false);
    assert.equal(card1._esRefs.chipMig.textContent, "Net mig −18K/yr");
    assert.equal(card1._esRefs.stats.employed.b.textContent, "–", "null employed must mask to –");
    assert.equal(card1._esRefs.movers[0].name.textContent, "Manufacturing", "top disclosed mover sorted by |gdpVsSq|");
    assert.equal(card1._esRefs.movers[1].name.textContent, "Finance");
    assert.equal(card1._esRefs.movers[2].name.textContent, "Health care");
    assert.ok(!card1.textContent.includes("Mining"), "undisclosed sector must never appear in movers");

    // Simulate user scrolling down, then stepping to Turn 6 during Play -> MUST patch in place!
    panel.scrollTop = 240;
    app.state.simView = {
      ...sim1,
      rev: 6,
      year: 2031,
      presetId: "tariff_wall",
      presetLabel: "Tariff Wall",
      rulesCount: 0,
      cityMicro: () => ({
        ...sim1.cityMicro(),
        gdpVsSq: -0.055,
        shortage: 0.22,
        vsSq: { ...sim1.cityMicro().vsSq, gdp: -0.055 },
      }),
    };
    app.emit("sim", app.state.simView);

    const card2 = panel.querySelector(".es-place");
    assert.equal(card2, card1, "in-place patch must reuse the exact same .es-place DOM node");
    assert.equal(panel.scrollTop, 240, "in-place patch must NEVER reset panel.scrollTop");
    assert.equal(card2._esRefs.title.textContent, "Simulated · 2031 · Tariff Wall");
    assert.equal(card2._esRefs.chipGdp.textContent, "−5.5% vs SQ");
    assert.equal(card2._esRefs.chipShortage.textContent, "Shortage 22%");
    assert.ok(card2._esRefs.chipShortage.className.includes("es-chip-danger"));

    // Split View compare mode -> switches cleanly to two-column A vs B card
    app.state.compare = {
      x: 520,
      presetId: "free_market",
      label: "Free Market",
      simView: {
        rev: 6,
        year: 2031,
        presetId: "free_market",
        presetLabel: "Free Market",
        cityMicro: () => ({
          ...sim1.cityMicro(),
          gdpVsSq: 0.033,
          shortage: 0,
          vsSq: { ...sim1.cityMicro().vsSq, gdp: 0.033 },
        }),
      },
    };
    app.emit("compare", app.state.compare);
    const cmpCard = panel.querySelector(".es-place");
    assert.equal(cmpCard.dataset.mode, "compare");
    assert.equal(cmpCard._esRefs.colA.textContent, "A: Tariff Wall");
    assert.equal(cmpCard._esRefs.colB.textContent, "B: Free Market");
    assert.equal(cmpCard._esRefs.rows.gdpVsSq.valA.textContent, "−5.5%");
    assert.equal(cmpCard._esRefs.rows.gdpVsSq.valB.textContent, "+3.3%");

    // Closing sim removes .es-place cleanly (Explore restored)
    app.state.compare = null;
    app.state.simView = null;
    app.emit("sim", null);
    assert.equal(panel.querySelector(".es-place"), null, "closing sim must remove .es-place");
  } finally {
    dispose();
  }
});

test("placeCard.js: resolves state index strictly by FIPS even when array indices are misaligned", () => {
  const doc = makeMiniDoc();
  const panel = doc._register("city-panel", doc.createElement("aside"));
  panel.dataset.kind = "state";
  const head = doc.createElement("div");
  head.className = "cp-head";
  panel.appendChild(head);

  const queriedIdx = [];
  const emitter = makeEmitter();
  const app = {
    ...emitter,
    panels: { element: panel },
    w: { raw: { states: [{ fips: "06", abbr: "CA", name: "California" }, { fips: "48", abbr: "TX", name: "Texas" }] } },
    data: {
      states: [
        { fips: "48", abbr: "TX", name: "Texas" },
        { fips: "36", abbr: "NY", name: "New York" },
        { fips: "06", abbr: "CA", name: "California" }, // intentionally misaligned at index 2!
      ],
    },
    state: {
      selectedCity: null,
      selectedState: 0, // world.states index 0 is CA (FIPS 06)
      simView: {
        rev: 2,
        year: 2027,
        presetId: "nordic_model",
        presetLabel: "Nordic Model",
        regional: {
          states: [
            { fips: "48", abbr: "TX" },
            { fips: "36", abbr: "NY" },
            { fips: "06", abbr: "CA" },
          ],
        },
        stateMicro(idx) {
          queriedIdx.push(idx);
          return { gdp: 4.1e12, gdpVsSq: 0.025, population: 39_000_000, employed: 18_500_000, unemployment: 0.048, median_income: 95000, median_rent: 2100, home_value: 760000, rent_burden: 0.27, shortage: 0, net_migration: 12000, net_migration_rate: 0.0003, vsSq: { gdp: 0.025 }, sectors: [] };
        },
      },
    },
  };

  assert.equal(resolveStateIndexByFips(app, { data: { sub: "CA · FIPS 06" } }), 2);
  const dispose = installPlaceCard(app);
  try {
    panel.dispatchEvent({ type: "panel:render", detail: { type: "state", data: { fips: "06", sub: "CA · FIPS 06" }, el: panel } });
    assert.equal(queriedIdx.at(-1), 2, "stateMicro must be called with FIPS-matched index 2, not raw index 0");
    assert.ok(panel.querySelector(".es-place"), "state card must render .es-place");
  } finally {
    dispose();
  }
});

// --- 2. mapCues.js tests -------------------------------------------------------------------------------------------

test("mapCues.js: pure helpers, zero draws when simView==null, all 4 cues draw & respect opts.simView", () => {
  assert.equal(prosperityBucketColor(0.09), "#2dd4bf");
  assert.equal(prosperityBucketColor(0.04), "#4ecdc4");
  assert.equal(prosperityBucketColor(0.015), "#78bfb2");
  assert.equal(prosperityBucketColor(0.005), null);
  assert.equal(prosperityBucketColor(-0.02), "#d8967c");
  assert.equal(prosperityBucketColor(-0.05), "#e47864");
  assert.equal(prosperityBucketColor(-0.12), "#e04f47");

  const port = { foreign: 100, imports: 60, exports: 40, rank: 1, x: 20, y: 20 };
  assert.ok(Math.abs(portThroughputRatio(port, 0.5, 1.0) - 0.7) < 1e-12);
  assert.equal(portThroughputRatio({ foreign: 0, imports: 10, exports: 10 }, 0.5, 1.0), null);
  assert.equal(portThroughputRatio({ foreign: 100, imports: null, exports: 40 }, 0.5, 1.0), null);

  const prevPath2D = globalThis.Path2D;
  if (typeof globalThis.Path2D === "undefined") {
    globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
  }

  try {
    const rawWorld = {
      width: 200,
      height: 200,
      grid: { radius: 20, cols: 3, rows: 3 },
      owner: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      elev: new Array(9).fill(100),
      water: new Array(9).fill(0),
      relief: new Array(9).fill(0),
      cover: new Array(9).fill(9),
      rivers: [],
      states: [{ abbr: "AA", fips: "01", name: "Testia" }],
    };
    const city = { id: "c1", name: "Metro One", cell: 4, footprint: [3, 4, 5], population: 2_000_000 };
    const w = prepareWorld(rawWorld, [city]);

    const registered = [];
    const app = {
      w,
      state: { cities: [city], simView: null, compare: null },
      data: { cities: [city], infrastructure: { ports: [port] } },
      registerStaticLayer(l) {
        registered.push(l);
        return () => {
          const i = registered.indexOf(l);
          if (i >= 0) registered.splice(i, 1);
        };
      },
    };

    const cleanup = registerMapCues(app);
    assert.equal(registered.length, 5);
    assert.deepEqual(registered.map((l) => l.z), [59, 61, 65.5, 66, 52]);

    const vp = { x0: -50, y0: -50, x1: 200, y1: 200, s: 1.8, dpr: 1 };
    const mkOpts = (sv) => ({
      Rpx: 36,
      s: 1.8,
      dpr: 1,
      simView: sv,
      screen() {},
      world() {},
      toScreen: (x, y) => [(x - vp.x0) * vp.s, (y - vp.y0) * vp.s],
    });

    // When simView == null: visible() is false and draw() emits ZERO canvas calls
    for (const l of registered) {
      assert.equal(l.visible(), false, `${l.id} must be invisible in Explore`);
      const { ctx, ops } = makeRecorderCtx();
      l.draw(ctx, vp, w, mkOpts(null));
      assert.equal(ops.length, 0, `${l.id} must emit 0 draw calls when simView == null`);
    }

    // Active Regime A (prosperous + port contraction + inflow migration) vs Split View B (distressed + shortage hatch + outflow)
    const simA = {
      rev: 5,
      national: { importsHat: 0.6, exportsHat: 0.85 },
      city: () => ({ gdpVsSq: 0.09, shortage: 0 }),
      cityMicro: () => ({ gdpVsSq: 0.09, shortage: 0, net_migration_rate: 0.012 }),
    };
    const simB = {
      rev: 5,
      national: { importsHat: 0.999, exportsHat: 1.001 }, // within 1% -> no port ring!
      city: () => ({ gdpVsSq: -0.14, shortage: 0.25 }),
      cityMicro: () => ({ gdpVsSq: -0.14, shortage: 0.25, net_migration_rate: -0.008 }),
    };
    app.state.simView = simA;
    for (const l of registered) assert.equal(l.visible(), true);

    // Pass A (opts.simView = simA)
    const recA = makeRecorderCtx();
    registered[0].draw(recA.ctx, vp, w, mkOpts(simA)); // footprint border
    assert.ok(recA.ops.some((o) => o.op === "stroke" && o.style === "#2dd4bf"), "prosperous metro draws teal border");

    const recPortA = makeRecorderCtx();
    registered[2].draw(recPortA.ctx, vp, w, mkOpts(simA)); // port throughput ring + label at Rpx=36
    assert.ok(recPortA.ops.some((o) => o.op === "arc"), "port throughput ring draws arc");
    assert.ok(recPortA.ops.some((o) => o.op === "fillText" && o.text === "−30% vs '25"), "port ring draws exact −30% vs '25 label");

    const recMigA = makeRecorderCtx();
    registered[3].draw(recMigA.ctx, vp, w, mkOpts(simA)); // migration chevron
    assert.ok(recMigA.ops.some((o) => o.op === "fill" && o.style === "#7fe8c6"), "inflow migration draws teal chevron");

    // Pass B (opts.simView = simB, even while app.state.simView === simA!)
    const recBorderB = makeRecorderCtx();
    registered[0].draw(recBorderB.ctx, vp, w, mkOpts(simB));
    assert.ok(recBorderB.ops.some((o) => o.op === "stroke" && o.style === "#e04f47"), "B pass must respect opts.simView (deep crimson border)");

    const recDistressB = makeRecorderCtx();
    registered[1].draw(recDistressB.ctx, vp, w, mkOpts(simB));
    assert.ok(recDistressB.ops.some((o) => o.op === "fill" && String(o.style).startsWith("rgba(14, 12, 18")), "distress dark wash draws");
    assert.ok(recDistressB.ops.some((o) => o.op === "clip") && recDistressB.ops.some((o) => o.op === "stroke" && String(o.style).startsWith("rgba(235, 118, 92")), "shortage >= 15% draws clipped 45° hatch");

    const recPortB = makeRecorderCtx();
    registered[2].draw(recPortB.ctx, vp, w, mkOpts(simB));
    assert.equal(recPortB.ops.length, 0, "port within 1% of baseline must draw nothing");

    const recMigB = makeRecorderCtx();
    registered[3].draw(recMigB.ctx, vp, w, mkOpts(simB));
    assert.ok(recMigB.ops.some((o) => o.op === "fill" && o.style === "#f28b74"), "outflow migration draws coral chevron");

    cleanup();
    assert.equal(registered.length, 0, "cleanup must unregister all 5 static layers");
  } finally {
    globalThis.Path2D = prevPath2D;
  }
});

test("mapCues.js: port callout collision culling emits 1 pill for co-located ports (largest tonnage wins) and keeps separated ports", () => {
  const prevPath2D = globalThis.Path2D;
  if (typeof globalThis.Path2D === "undefined") {
    globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
  }
  try {
    const rawWorld = {
      width: 240,
      height: 240,
      grid: { radius: 20, cols: 3, rows: 3 },
      owner: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      elev: new Array(9).fill(100),
      water: new Array(9).fill(0),
      relief: new Array(9).fill(0),
      cover: new Array(9).fill(9),
      rivers: [],
      states: [{ abbr: "TX", fips: "48", name: "Texas" }],
    };
    const w = prepareWorld(rawWorld, []);
    // Put smaller port BEFORE larger port at the exact same coordinates to prove foreign-tonnage sorting!
    const portSmall = { name: "Texas City", foreign: 50, imports: 50, exports: 0, rank: 8, x: 20, y: 20 };
    const portBig = { name: "Houston", foreign: 500, imports: 300, exports: 200, rank: 1, x: 20, y: 20 };
    const portFar = { name: "Corpus Christi", foreign: 180, imports: 36, exports: 144, rank: 5, x: 160, y: 150 };

    const registered = [];
    const simView = {
      rev: 9,
      national: { importsHat: 0.5, exportsHat: 1.0 },
      city: () => null,
      cityMicro: () => null,
    };
    const app = {
      w,
      state: { cities: [], simView, compare: null },
      data: { cities: [], infrastructure: { ports: [portSmall, portBig] } },
      registerStaticLayer(l) {
        registered.push(l);
        return () => {
          const i = registered.indexOf(l);
          if (i >= 0) registered.splice(i, 1);
        };
      },
    };

    const cleanup = registerMapCues(app);
    const vp = { x0: -40, y0: -40, x1: 240, y1: 240, s: 1.8, dpr: 1 };
    const opts = {
      Rpx: 36,
      s: 1.8,
      dpr: 1,
      simView,
      screen() {},
      world() {},
      toScreen: (x, y) => [(x - vp.x0) * vp.s, (y - vp.y0) * vp.s],
    };

    // Two co-located ports -> exactly 1 pill emitted, strictly the larger foreign-tonnage port (−30% vs '25, not −50%)!
    const rec2 = makeRecorderCtx();
    registered[2].draw(rec2.ctx, vp, w, opts);
    const texts2 = rec2.ops.filter((o) => o.op === "fillText").map((o) => o.text);
    assert.deepEqual(texts2, ["−30% vs '25"], "co-located ports must emit 1 culled pill for largest foreign tonnage");
    assert.equal(app.data.infrastructure.ports[0], portSmall, "mapCues must never mutate app.data.infrastructure.ports order");

    // Adding a well-separated third port emits 2 total pills (Houston + Corpus Christi −10% vs '25)
    app.data.infrastructure.ports = [portSmall, portBig, portFar];
    const rec3 = makeRecorderCtx();
    registered[2].draw(rec3.ctx, vp, w, opts);
    const texts3 = rec3.ops.filter((o) => o.op === "fillText").map((o) => o.text);
    assert.deepEqual(texts3, ["−30% vs '25", "−10% vs '25"], "separated ports must not be culled");

    cleanup();
  } finally {
    globalThis.Path2D = prevPath2D;
  }
});

// --- 3. cityView/model.js, mapLayer.js & screen.js live projection tests -------------------------------------------

test("cityView/model.js & mapLayer.js: live sim micro projection preserves baseline identity, masks nulls/withheld, and never mutates app.data", () => {
  const rawWorld = {
    width: 120,
    height: 120,
    grid: { radius: 20, cols: 2, rows: 2 },
    owner: [0, 0, 0, 0],
    elev: [100, 100, 100, 100],
    water: [0, 0, 0, 0],
    relief: [0, 0, 0, 0],
    cover: [9, 9, 9, 9],
    rivers: [],
    states: [{ abbr: "MA", fips: "25", name: "Massachusetts" }],
  };
  const city = {
    id: "14460",
    name: "Boston",
    full: "Boston-Cambridge-Newton, MA-NH",
    cell: 0,
    footprint: [0, 1, 2],
    states: ["MA"],
    population: 4_900_000,
    employed: null, // test null-employed micro preservation!
    unemployment: 0.036,
    median_income: 105_000,
    median_rent: 2_200,
    home_value: 640_000,
    rent_burden: 0.26,
    gdp: 600_000_000_000,
    gdp_year: 2023,
    gdp_by_industry: {
      professional: 150_000_000_000,
      manufacturing: 60_000_000_000,
      mining: null, // BEA-withheld in baseline
    },
    gdp_undisclosed: 20_000_000_000,
    jobs: { professional: 500_000, manufacturing: 200_000 },
    yields: { food: 10_000, production: 250_000, gold: 600_000_000_000, science: 500_000, culture: 80_000 },
    ranks: { population: 11, gdp: 9 },
    peers: [],
    counties: [],
  };
  const nation = {
    vintage: "ACS 2025",
    gdp_vintage: "BEA 2023",
    yields: [{ key: "gold", label: "Gold", unit: "usd", color: "#f2c94c" }],
    industries: { professional: "Professional services", manufacturing: "Manufacturing", mining: "Mining" },
    nation: {
      population: 340_000_000,
      employed: 162_000_000,
      unemployment: 0.041,
      median_income: 80_000,
      median_rent: 1_500,
      home_value: 360_000,
      rent_burden: 0.24,
      gdp: 30_000_000_000_000,
      gdp_by_industry: { professional: 4e12, manufacturing: 3e12, mining: 0.5e12 },
      jobs: { professional: 20e6, manufacturing: 15e6 },
    },
  };
  const w = prepareWorld(rawWorld, [city]);
  const app = {
    w,
    state: { simView: null },
    cityById: new Map([[city.id, city]]),
    data: { nation, cities: [city], states: [{ name: "Massachusetts", abbr: "MA" }], resources: null, lenses: null },
  };

  const snapCity = JSON.stringify(city);
  const snapNation = JSON.stringify(nation);

  const simView = {
    rev: 4,
    turn: 6,
    year: 2031,
    presetId: "nordic_model",
    presetLabel: "Nordic Model",
    cityMicro: () => ({
      gdp: 660_000_000_000,
      gdpVsSq: 0.054,
      population: 5_020_000,
      employed: 2_500_000, // imputed value from baseline must stay masked to null because city.employed === null!
      unemployment: 0.032,
      median_income: 114_000,
      median_rent: 2_120,
      home_value: 660_000,
      rent_burden: 0.23,
      net_migration: 14_000,
      net_migration_rate: 0.0028,
      shortage: 0.04,
      vsSq: { gdp: 0.054, population: 0.012, median_income: 0.048, median_rent: -0.025, home_value: 0.018, unemploymentPp: -0.004, rentBurdenPp: -0.011 },
      sectors: [
        { key: "professional", gdp: 175_000_000_000, gdpVsSq: 0.068, jobs: 540_000, disclosed: true },
        { key: "manufacturing", gdp: 55_000_000_000, gdpVsSq: -0.032, jobs: 185_000, disclosed: true },
        { key: "mining", gdp: 5_000_000_000, gdpVsSq: 0.12, jobs: 5_000, disclosed: false },
      ],
      yields: { food: 10_200, production: 240_000, gold: 660_000_000_000, science: 540_000, culture: 83_000 },
    }),
    nationMicro: () => ({
      year: 2031,
      gdp: 33_000_000_000_000,
      population: 350_000_000,
      employed: 168_000_000,
      unemployment: 0.038,
      median_income: 86_000,
      median_rent: 1_540,
      home_value: 380_000,
      rent_burden: 0.23,
      sectors: [
        { key: "professional", gdp: 4.5e12, jobs: 22e6 },
        { key: "manufacturing", gdp: 3.1e12, jobs: 14.8e6 },
      ],
    }),
  };

  const m = buildCityModel(app, city, simView);
  assert.equal(m.city, city, "m.city MUST stay the exact baseline identity reference");
  assert.equal(m.liveCity.gdp, 660_000_000_000);
  assert.equal(m.liveCity.population, 5_020_000);
  assert.equal(m.liveCity.employed, null, "null baseline employed must stay masked to null in liveCity");
  assert.equal(m.liveNation.nation.gdp, 33_000_000_000_000, "liveNation must reflect nationMicro for sim-to-sim ratios");
  assert.equal(m.liveCity.gdp_by_industry.mining, null, "BEA-withheld sector must stay null");
  assert.ok(m.gdpInds.some((r) => r.undisclosed), "BEA undisclosed row must be preserved");
  const profRow = m.gdpInds.find((r) => r.key === "professional");
  assert.equal(profRow.value, 175_000_000_000);
  assert.equal(profRow.gdpVsSq, 0.068);

  // Zero mutation of app.data!
  assert.equal(JSON.stringify(city), snapCity, "city in app.data must NEVER be mutated");
  assert.equal(JSON.stringify(nation), snapNation, "nation in app.data must NEVER be mutated");

  // MapLayer plaque delta chips & single plaqueText helper
  const campusDelta = districtSectorDelta({ id: "campus" }, simView, city, m.sim.sectorMap);
  assert.ok(Math.abs(campusDelta - 0.068) < 1e-9);
  assert.equal(plaqueText({ short: "Campus", lq: 2.1 }, campusDelta).full, "Campus ×2.1 ▲6.8%");
  assert.equal(plaqueText({ short: "Campus", lq: 2.1 }, null).full, "Campus ×2.1");
  assert.equal(districtSectorDelta({ id: "encampment" }, simView, city, m.sim.sectorMap), null, "encampment gets no market chip");

  // In-place applySimToModel(m, null) preserves placed districts & restores exact baseline!
  placeDistricts(m, [{ id: "campus", short: "Campus", mapLq: 2.1, color: "#2b4f8a", icon: "y-science" }]);
  assert.equal(m.placed.length, 1);
  applySimToModel(m, null);
  assert.equal(m.sim, null);
  assert.equal(m.liveCity, city);
  assert.equal(m.liveNation, nation);
  assert.equal(m.placed.length, 1, "applySimToModel must preserve placed districts in place");

  // Also check mapLayer.js exports edgePath & fillPath cleanly
  assert.equal(typeof edgePath, "function");
  assert.equal(typeof fillPath, "function");
});

test("cityView/screen.js: updateSim patches live slots preserving scrollTop and restores baseline cleanly", () => {
  const doc = makeMiniDoc();
  const dock = doc.createElement("aside");
  const bannerSlot = doc.createElement("div"); bannerSlot.setAttribute("data-cv-sim-banner", "");
  const crest = doc.createElement("span");
  const headSlot = doc.createElement("div"); headSlot.setAttribute("data-cv-headline", "");
  const statsSlot = doc.createElement("div"); statsSlot.setAttribute("data-cv-stats", "");
  const econSlot = doc.createElement("div"); econSlot.setAttribute("data-cv-economy-live", "");
  const econSource = doc.createElement("p"); econSource.setAttribute("data-cv-economy-source", "");
  const wfSlot = doc.createElement("div"); wfSlot.setAttribute("data-cv-workforce-live", "");
  const wfSource = doc.createElement("p"); wfSource.setAttribute("data-cv-workforce-source", "");
  dock.appendChild(bannerSlot);
  dock.appendChild(crest);
  dock.appendChild(headSlot);
  dock.appendChild(statsSlot);
  dock.appendChild(econSlot);
  dock.appendChild(econSource);
  dock.appendChild(wfSlot);
  dock.appendChild(wfSource);

  const baseCity = {
    id: "1", name: "Testville", population: 1_000_000, employed: 500_000, unemployment: 0.04,
    median_income: 80_000, median_rent: 1_600, home_value: 380_000, rent_burden: 0.24, gdp: 100e9,
    yields: { gold: 100e9 }, ranks: { gdp: 20 },
  };
  const baseNation = {
    vintage: "ACS 2025",
    gdp_vintage: "BEA 2023",
    yields: [{ key: "gold", label: "Gold", unit: "usd", color: "#f2c94c" }],
    nation: { population: 340e6, employed: 160e6, unemployment: 0.04, median_income: 80_000, median_rent: 1_500, home_value: 360_000, rent_burden: 0.23, gdp: 30e12 },
  };
  const m = {
    city: baseCity,
    liveCity: { ...baseCity, gdp: 108e9, gdp_year: 2031, population: 1_040_000 },
    nation: baseNation,
    liveNation: baseNation,
    cityList: [baseCity],
    inds: [],
    gdpInds: [],
    sim: {
      year: 2031,
      presetLabel: "Nordic Model",
      gdpVsSq: 0.08,
      shortage: 0.18,
      netMigration: 9_500,
      netMigrationRate: 0.009,
      vsSq: { gdp: 0.08, population: 0.04, unemploymentPp: -0.005 },
    },
  };

  dock.scrollTop = 310;
  const seenEvents = [];
  dock.addEventListener("cityview:render", (ev) => seenEvents.push(ev.detail));
  updateSim(dock, m);

  assert.equal(dock.scrollTop, 310, "updateSim must preserve dock scrollTop");
  assert.equal(dock.classList.contains("cv-sim"), true);
  assert.ok(bannerSlot.innerHTML.includes("Simulated · 2031 · Nordic Model"));
  assert.ok(bannerSlot.innerHTML.includes("Supply shortages: <b>18%</b>"));
  assert.ok(headSlot.innerHTML.includes("+8.0% vs SQ"));
  assert.equal(
    econSource.innerHTML,
    "Simulated · 2031 · Nordic Model (from 2025 BEA/ACS baseline)",
    "Economy source note must switch to simulated disclosure while m.sim is active",
  );
  assert.equal(
    wfSource.innerHTML,
    "Simulated · 2031 · Nordic Model (from 2025 BEA/ACS baseline)",
    "Workforce source note must switch to simulated disclosure while m.sim is active",
  );
  assert.equal(seenEvents.length, 1);
  assert.equal(typeof render, "function");

  // Restore baseline when sim closes
  m.sim = null;
  m.liveCity = baseCity;
  updateSim(dock, m);
  assert.equal(dock.classList.contains("cv-sim"), false);
  assert.equal(bannerSlot.innerHTML, "", "Explore mode must leave sim banner empty");
  assert.ok(econSource.innerHTML.includes("BEA 2023"), "Economy source note must restore baseline BEA vintage on exit");
  assert.ok(!econSource.innerHTML.includes("Simulated"), "Economy source note must clear Simulated text on exit");
  assert.ok(wfSource.innerHTML.includes("ACS 2025, table C24030"), "Workforce source note must restore baseline ACS note on exit");
  assert.ok(!wfSource.innerHTML.includes("Simulated"), "Workforce source note must clear Simulated text on exit");
  assert.equal(dock.scrollTop, 310);
});

// --- 4. v0.5 Wave 2E tests: State Policy expander, Cross-State Mix, City View chips & AK/HI Inset -----------------

test("v0.5 placeCard.js: State Policy expander (6 archetypes + 3 controls + Apply/Reset), Fiscal Squeeze, muni spread, dynamic MODEL_VERSION, scrollTop preservation", () => {
  const doc = makeMiniDoc();
  const panel = doc._register("city-panel", doc.createElement("aside"));
  panel.dataset.kind = "state";
  const head = doc.createElement("div");
  head.className = "cp-head";
  panel.appendChild(head);

  const calls = [];
  let openedStatesTab = 0;
  const emitter = makeEmitter();
  const baseMicro = {
    idx: 0,
    fips: "06",
    abbr: "CA",
    name: "California",
    gdp: 4.1e12,
    gdpVsSq: -0.082,
    population: 38_500_000,
    employed: 18_200_000,
    unemployment: 0.056,
    median_income: 94000,
    median_rent: 2350,
    home_value: 780000,
    rent_burden: 0.30,
    shortage: 0.09,
    net_migration: -240_000,
    net_migration_rate: -0.006,
    muniSpread: 0,
    vsSq: { gdp: -0.082, unemploymentPp: 0.008 },
    sectors: [],
  };

  const app = {
    ...emitter,
    panels: { element: panel },
    w: { raw: { states: [{ fips: "06", abbr: "CA", name: "California" }] } },
    data: { states: [{ fips: "06", abbr: "CA", name: "California" }] },
    state: {
      selectedCity: null,
      selectedState: 0,
      compare: null,
      simView: {
        rev: 1,
        year: 2030,
        presetId: "status_quo",
        presetLabel: "Status Quo 2025",
        isV1Legacy: true,
        modelVersion: MODEL_VERSION,
        stateOverrides: {},
        events: [],
        regional: { states: [{ idx: 0, fips: "06", abbr: "CA" }] },
        stateMicro: () => baseMicro,
      },
    },
  };

  const dispose = installPlaceCard(app, {
    onSetStateOverride: (abbr, pkg) => calls.push({ abbr, pkg }),
    onOpenStatesTab: () => { openedStatesTab += 1; },
  });

  try {
    panel.dispatchEvent({ type: "panel:render", detail: { type: "state", data: { fips: "06", abbr: "CA", sub: "CA · FIPS 06" }, el: panel } });
    const card = panel.querySelector(".es-place");
    assert.ok(card);
    const refs = card._esRefs;

    // Dynamic MODEL_VERSION (PARAMS_V3), never hardcoded PARAMS_V2
    assert.ok(refs.sub.textContent.includes(`v1 link \u00b7 ${MODEL_VERSION}`), `expected dynamic ${MODEL_VERSION} in "${refs.sub.textContent}"`);
    assert.equal(refs.sub.textContent.includes("PARAMS_V2"), false);

    // State Policy row visible, following national policy initially, expander collapsed
    assert.equal(refs.statePolicyWrap.hidden, false);
    assert.equal(refs.cityMixWrap.hidden, true);
    assert.equal(refs.spFollowText.hidden, false);
    assert.equal(refs.spFollowText.textContent, "Following national policy");
    assert.equal(refs.spExpander.hidden, true);
    assert.equal(refs.chipSqueeze.hidden, true);
    assert.equal(refs.chipMuni.hidden, true);
    assert.equal(refs.spArchBtns.length, Object.keys(STATE_ARCHETYPES).length);
    assert.equal(refs.spArchBtns.length, 6);

    // "All states ›" callback works
    refs.allStatesBtn.dispatchEvent({ type: "click" });
    assert.equal(openedStatesTab, 1);

    // Toggle expander open
    refs.spToggleBtn.dispatchEvent({ type: "click" });
    assert.equal(refs.spExpander.hidden, false);
    assert.equal(refs.spToggleBtn.getAttribute("aria-expanded"), "true");

    // Pick "Higher State Taxes" archetype, then choose Rent Freeze + Strict Job Protection and click Apply
    const higherBtn = refs.spArchBtns.find((a) => a.id === "higher_taxes").btn;
    const expectedHigherTax = STATE_ARCHETYPES.higher_taxes.override.taxDelta;
    const expectedHigherPp = Math.round(expectedHigherTax * 100);
    higherBtn.dispatchEvent({ type: "click" });
    assert.equal(refs.spTaxInput.value, String(expectedHigherPp));
    assert.equal(refs.spTaxVal.textContent, `+${expectedHigherPp} pp`);

    refs.spHousingSel.value = "rent_freeze_alloc";
    refs.spHousingSel.dispatchEvent({ type: "change" });
    refs.spLabourSel.value = "rigid_mandates";
    refs.spLabourSel.dispatchEvent({ type: "change" });

    refs.spApplyBtn.dispatchEvent({ type: "click" });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      abbr: "CA",
      pkg: { taxDelta: expectedHigherTax, housing: "rent_freeze_alloc", labour: "rigid_mandates" },
    });

    // Simulate updated simView with CA override + State Fiscal Squeeze + 344 bps muni spread -> patches IN PLACE!
    panel.scrollTop = 260;
    app.state.simView = {
      ...app.state.simView,
      rev: 2,
      year: 2035,
      isV1Legacy: false,
      isV2Legacy: true,
      stateOverrides: {
        CA: { taxDelta: expectedHigherTax, housing: "rent_freeze_alloc", labour: "rigid_mandates" },
      },
      events: [
        { id: "state_fiscal_squeeze", stateAbbr: "CA", status: "active", onsetTurn: 3, onsetYear: 2028 },
      ],
      stateMicro: () => ({ ...baseMicro, muniSpread: 0.0344 }),
    };
    app.emit("sim", app.state.simView);

    const rentFreezeLabel = CIVICS.housing.options.find((o) => o.id === "rent_freeze_alloc").label;
    assert.equal(panel.querySelector(".es-place"), card, "in-place state policy patch must reuse exact .es-place node");
    assert.equal(panel.scrollTop, 260, "state policy patch must NEVER reset panel.scrollTop");
    assert.ok(refs.sub.textContent.includes(`v2 link \u00b7 ${MODEL_VERSION}`));
    assert.equal(refs.spFollowText.hidden, true);
    assert.equal(refs.spChipTax.hidden, false);
    assert.equal(refs.spChipTax.textContent, `Tax +${expectedHigherPp} pp`);
    assert.equal(refs.spChipHousing.hidden, false);
    assert.equal(refs.spChipHousing.textContent, rentFreezeLabel);
    assert.equal(refs.spChipLabour.hidden, false);
    assert.equal(refs.spChipLabour.textContent, "Strict Job Protection");
    assert.equal(refs.chipSqueeze.hidden, false);
    assert.equal(refs.chipSqueeze.textContent, "State Fiscal Squeeze");
    assert.equal(refs.chipMuni.hidden, false);
    assert.equal(refs.chipMuni.textContent, "Muni spread +344 bps");

    // Reset clears draft controls and emits null override
    refs.spResetBtn.dispatchEvent({ type: "click" });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], { abbr: "CA", pkg: null });
    assert.equal(refs.spTaxInput.value, "0");
    assert.equal(refs.spHousingSel.value, "");
    assert.equal(refs.spLabourSel.value, "");
  } finally {
    dispose();
  }
});

test("v0.5 placeCard.js & cityView/screen.js: cross-state metro area-share disclosure and overridden state chips", () => {
  assert.equal(
    formatCrossStateMixLine([{ abbr: "NJ", share: 6 / 11 }, { abbr: "NY", share: 5 / 11 }]),
    "State policy mix: NJ 55% \u00b7 NY 45% (by mapped area)",
  );
  assert.equal(formatCrossStateMixLine([{ abbr: "TX", share: 1 }]), "");

  // 1. Place Card on cross-state NYC metro
  const doc = makeMiniDoc();
  const panel = doc._register("city-panel", doc.createElement("aside"));
  panel.dataset.kind = "city";
  const head = doc.createElement("div");
  head.className = "cp-head";
  panel.appendChild(head);

  const nyc = { id: "35620", name: "New York", population: 19_000_000, states: ["NY", "NJ"] };
  const emitter = makeEmitter();
  const app = {
    ...emitter,
    panels: { element: panel },
    data: { states: [], cities: [nyc] },
    w: { raw: { states: [] } },
    state: {
      selectedCity: nyc,
      selectedState: null,
      compare: null,
      simView: {
        rev: 1,
        year: 2035,
        presetId: "status_quo",
        presetLabel: "Status Quo 2025",
        stateOverrides: {
          NJ: { taxDelta: 0.03, housing: "exclusionary_zoning", labour: null },
        },
        cityMicro: () => ({
          idx: 0,
          id: "35620",
          name: "New York",
          states: ["NY", "NJ"],
          stateShares: [{ stateIdx: 29, abbr: "NJ", share: 6 / 11 }, { stateIdx: 32, abbr: "NY", share: 5 / 11 }],
          gdp: 2.3e12,
          gdpVsSq: -0.024,
          population: 19_050_000,
          employed: 9_100_000,
          unemployment: 0.045,
          median_income: 95000,
          median_rent: 2100,
          home_value: 670000,
          rent_burden: 0.27,
          shortage: 0,
          net_migration: -12000,
          net_migration_rate: -0.0006,
          vsSq: { gdp: -0.024 },
          sectors: [],
        }),
      },
    },
  };

  const dispose = installPlaceCard(app);
  try {
    panel.dispatchEvent({ type: "panel:render", detail: { type: "city", data: { kind: "city" }, el: panel } });
    const card = panel.querySelector(".es-place");
    const refs = card._esRefs;
    assert.equal(refs.statePolicyWrap.hidden, true, "city card must never show state policy editor");
    assert.equal(refs.cityMixWrap.hidden, false);
    assert.equal(refs.cityMixLine.textContent, "State policy mix: NJ 55% \u00b7 NY 45% (by mapped area)");
    assert.equal(refs.cityMixChipsWrap.hidden, false);
    assert.equal(refs.cityMixChips[0].hidden, false);
    assert.equal(refs.cityMixChips[0].textContent, "NJ: +3 pp \u00b7 Restrictive Zoning");
    assert.equal(refs.cityMixChips[1].hidden, true);
  } finally {
    dispose();
  }

  // 2. City View screen.js banner renders matching cross-state mix + chips and clears on exit
  const dock = doc.createElement("aside");
  const bannerSlot = doc.createElement("div"); bannerSlot.setAttribute("data-cv-sim-banner", "");
  const headSlot = doc.createElement("div"); headSlot.setAttribute("data-cv-headline", "");
  const statsSlot = doc.createElement("div"); statsSlot.setAttribute("data-cv-stats", "");
  const econSlot = doc.createElement("div"); econSlot.setAttribute("data-cv-economy-live", "");
  const econSource = doc.createElement("p"); econSource.setAttribute("data-cv-economy-source", "");
  const wfSlot = doc.createElement("div"); wfSlot.setAttribute("data-cv-workforce-live", "");
  const wfSource = doc.createElement("p"); wfSource.setAttribute("data-cv-workforce-source", "");
  for (const n of [bannerSlot, headSlot, statsSlot, econSlot, econSource, wfSlot, wfSource]) dock.appendChild(n);

  const baseNation = {
    vintage: "ACS 2025",
    gdp_vintage: "BEA 2023",
    yields: [{ key: "gold", label: "Gold", unit: "usd", color: "#f2c94c" }],
    nation: { population: 340e6, employed: 160e6, unemployment: 0.04, median_income: 80000, median_rent: 1500, home_value: 360000, rent_burden: 0.23, gdp: 30e12 },
  };
  const m = {
    city: { ...nyc, employed: 9e6, unemployment: 0.04, median_income: 95000, median_rent: 2100, home_value: 670000, rent_burden: 0.27, gdp: 2.3e12, yields: { gold: 2.3e12 }, ranks: { gdp: 1 } },
    liveCity: { ...nyc, employed: 9e6, unemployment: 0.04, median_income: 95000, median_rent: 2100, home_value: 670000, rent_burden: 0.27, gdp: 2.24e12, yields: { gold: 2.24e12 }, ranks: { gdp: 1 } },
    nation: baseNation,
    liveNation: baseNation,
    cityList: [nyc],
    inds: [],
    gdpInds: [],
    sim: {
      year: 2035,
      presetLabel: "Status Quo 2025",
      gdpVsSq: -0.024,
      shortage: 0,
      netMigration: -12000,
      netMigrationRate: -0.0006,
      vsSq: { gdp: -0.024 },
      micro: {
        states: ["NY", "NJ"],
        stateShares: [{ abbr: "NJ", share: 6 / 11 }, { abbr: "NY", share: 5 / 11 }],
        stateOverrides: {
          NJ: { taxDelta: 0.03, housing: "exclusionary_zoning", labour: null },
        },
      },
    },
  };

  updateSim(dock, m);
  assert.ok(bannerSlot.innerHTML.includes("State policy mix: NJ 55% \u00b7 NY 45% (by mapped area)"));
  assert.ok(bannerSlot.innerHTML.includes("NJ: +3 pp \u00b7 Restrictive Zoning"));
  assert.ok(bannerSlot.innerHTML.includes("data-cv-sim-mix"));

  // Exit sim -> banner cleared completely
  m.sim = null;
  m.liveCity = m.city;
  updateSim(dock, m);
  assert.equal(bannerSlot.innerHTML, "");
});

test("v1.0 akhiInset.js: renders 24-hex AK & 7-hex HI canvases, distinct values across all 4 lenses, '–' on trade-exposure, updated honest popover copy, and cleans up", () => {
  const doc = makeMiniDoc();
  const wrap = doc._register("minimap-wrap", doc.createElement("div"));
  const canvas = doc.createElement("canvas");
  canvas.id = "minimap";
  wrap.appendChild(canvas);

  const emitter = makeEmitter();
  const prosperityLens = {
    id: "sim-prosperity",
    metric: "prosperity",
    isSim: true,
    domain: [-0.45, 0.15],
    ramp: ["#4a0e17", "#7a1f2b", "#a83236", "#cf5946", "#e48c69", "#f0bfa0", "#efe6d2", "#7fc4b5", "#2c8c80"],
  };
  const growthLens = {
    id: "sim-growth",
    metric: "growth",
    isSim: true,
    domain: [-0.40, 0.40],
    ramp: ["#4a0e17", "#8a2330", "#c84d3f", "#e99a74", "#efe6d2", "#a8d5c6", "#5cb2a2", "#2a887c", "#0f5a55"],
  };
  const shortageLens = {
    id: "sim-shortage",
    metric: "shortage",
    isSim: true,
    domain: [0, 0.50],
    ramp: ["#efe6d2", "#f4d08a", "#e69445", "#c94c2c", "#7a1622"],
  };
  const tradeLens = {
    id: "sim-trade-exposure",
    metric: "trade_exposure",
    isSim: true,
    domain: [0, 0.60],
    ramp: ["#efe6d2", "#b8dce4", "#5ea4c4", "#286b99", "#143766"],
  };
  const migrationLens = {
    id: "sim-migration",
    metric: "migration",
    isSim: true,
    domain: [-0.10, 0.10],
    ramp: ["#6b3d0c", "#a5651c", "#d09a4c", "#ead3a2", "#efe6d2", "#bcd0e6", "#7fa3d1", "#4672b5", "#24478a"],
  };

  const akHiSplit = {
    source: "BEA 2023 + ACS 2024",
    distinctMetrics: ["prosperity", "growth", "shortage", "migration"],
    tradeExposureAvailable: false,
    AK: {
      abbr: "AK",
      name: "Alaska",
      gdp: 72e9,
      gdpHat: 1.18,
      gdpVsSq: 0.04,
      growth: 0.18,
      population: 745_000,
      median_income: 91_200,
      median_rent: 1_510,
      unemployment: 0.044,
      shortage: 0.12,
      cum_migration_rate: 0.015,
      vsSq: { gdp: 0.04, population: 0.012, median_income: 0.035, median_rent: -0.01, unemploymentPp: -0.003 },
    },
    HI: {
      abbr: "HI",
      name: "Hawaii",
      gdp: 112e9,
      gdpHat: 1.09,
      gdpVsSq: -0.012,
      growth: 0.09,
      population: 1_450_000,
      median_income: 98_400,
      median_rent: 2_190,
      unemployment: 0.032,
      shortage: 0.28,
      cum_migration_rate: -0.025,
      vsSq: { gdp: -0.012, population: -0.004, median_income: -0.01, median_rent: 0.018, unemploymentPp: 0.002 },
    },
  };

  const app = {
    ...emitter,
    minimapWrap: wrap,
    state: {
      lens: prosperityLens,
      simView: {
        rev: 1,
        year: 2035,
        presetId: "free_market",
        presetLabel: "Free Market",
        akHiSplit,
      },
    },
  };

  // Pure helper check on Trade Exposure -> "–" & neutral slate
  const tradeReadout = readAkHiLensReadout(akHiSplit.AK, tradeLens);
  assert.equal(tradeReadout.text, "\u2013");
  assert.equal(tradeReadout.value, null);
  assert.equal(tradeReadout.color, "#526273");

  const dispose = installAkHiInset(app);
  try {
    // Prepended directly BEFORE #minimap canvas inside #minimap-wrap
    assert.equal(wrap.children.length, 2);
    const row = wrap.children[0];
    assert.equal(row.id, "econsim-akhi-row");
    assert.equal(wrap.children[1], canvas);
    assert.equal(row.dataset.host, "minimap");
    assert.equal(row.classList.contains("es-akhi-inline"), false);

    const refs = row._esRefs;
    const akCanvas = refs.tiles.AK.canvas;
    const hiCanvas = refs.tiles.HI.canvas;
    assert.equal(akCanvas.tagName, "CANVAS");
    assert.equal(hiCanvas.tagName, "CANVAS");
    assert.equal(akCanvas.className, "es-akhi-canvas");
    assert.equal(hiCanvas.className, "es-akhi-canvas");
    assert.equal(akCanvas.dataset.hexCount, String(AK_HEX_GRID.count));
    assert.equal(hiCanvas.dataset.hexCount, String(HI_HEX_GRID.count));
    assert.equal(AK_HEX_GRID.count, 24);
    assert.equal(HI_HEX_GRID.count, 7);

    // Verify AK canvas draws 24 6-vertex hex polygons + 3 city dots (Fairbanks, Anchorage, Juneau)
    const akHexFills = akCanvas._ctx2d.ops.filter((o) => o.op === "fill" && o.kind === "poly");
    const akArcs = akCanvas._ctx2d.ops.filter((o) => o.op === "arc");
    const akStrokes = akCanvas._ctx2d.ops.filter((o) => o.op === "stroke");
    assert.equal(akHexFills.length, 24, "AK silhouette must fill 24 hex polygons");
    assert.ok(akHexFills.every((o) => o.vertices === 6), "every AK cell must be a 6-vertex hexagon");
    assert.equal(akArcs.length, 6, "AK must draw 3 city dots (halo + core = 6 arcs: Fairbanks, Anchorage, Juneau)");
    assert.ok(akStrokes.every((o) => !/a78bfa|167,\s*139,\s*250/i.test(String(o.style))), "AK must never draw violet override border");

    // Verify HI canvas draws 7 6-vertex hex polygons + 1 city dot (Honolulu)
    const hiHexFills = hiCanvas._ctx2d.ops.filter((o) => o.op === "fill" && o.kind === "poly");
    const hiArcs = hiCanvas._ctx2d.ops.filter((o) => o.op === "arc");
    const hiStrokes = hiCanvas._ctx2d.ops.filter((o) => o.op === "stroke");
    assert.equal(hiHexFills.length, 7, "HI silhouette must fill 7 hex polygons");
    assert.ok(hiHexFills.every((o) => o.vertices === 6), "every HI cell must be a 6-vertex hexagon");
    assert.equal(hiArcs.length, 2, "HI must draw 1 city dot (halo + core = 2 arcs: Honolulu)");
    assert.ok(hiStrokes.every((o) => !/a78bfa|167,\s*139,\s*250/i.test(String(o.style))), "HI must never draw violet override border");

    // 1) Prosperity lens: distinct AK vs HI readouts & fill colors
    assert.equal(refs.tiles.AK.val.textContent, "+4.0%");
    assert.equal(refs.tiles.HI.val.textContent, "\u22121.2%");
    assert.equal(refs.tiles.AK.sub.textContent, "off-map");
    assert.ok(akCanvas.dataset.color.startsWith("rgb("));
    assert.ok(hiCanvas.dataset.color.startsWith("rgb("));
    assert.notEqual(akCanvas.dataset.color, hiCanvas.dataset.color, "Prosperity must color AK and HI independently");
    assert.equal(refs.scaleCap.textContent, AKHI_CAPTION);
    assert.ok(refs.tiles.AK.btn.title.includes(AKHI_CAPTION), "tile hover title must disclose schematic · not to scale");
    assert.equal(refs.pop.hidden, true);

    // Clicking AK opens detail popover with all 6 stats, schematic caption, updated honest copy & $159.3B residual
    refs.tiles.AK.btn.dispatchEvent({ type: "click" });
    assert.equal(refs.pop.hidden, false);
    assert.equal(refs.popTitle.textContent, "Alaska (AK) \u00b7 Off-map");
    assert.equal(refs.popCap.textContent, AKHI_CAPTION);
    assert.equal(refs.stats.gdp.b.textContent, "$72.0B");
    assert.equal(refs.stats.population.b.textContent, "745,000");
    assert.equal(refs.stats.median_income.b.textContent, "$91,200");
    assert.equal(refs.stats.median_rent.b.textContent, "$1,510");
    assert.equal(refs.stats.unemployment.b.textContent, "4.4%");
    assert.equal(refs.stats.shortage.b.textContent, "12%");
    assert.equal(
      refs.note.textContent,
      "Read-only off-map state (distinct 20-sector, housing & migration model inside conserved AK+HI ledger; per-state policy overrides not available).",
    );
    assert.equal(refs.note.textContent, OFFMAP_NOTE);
    assert.equal(refs.pop.textContent.includes("unavailable in v0.5"), false, "stale v0.5 copy must be removed");
    assert.ok(
      refs.overseasNote.textContent.includes("$159.3B") && /overseas federal/i.test(refs.overseasNote.textContent),
      `N7: $159.3B overseas federal residual must appear visibly in popover body, got "${refs.overseasNote.textContent}"`,
    );
    assert.ok(refs.pop.textContent.includes("$159.3B"), "popover body text must visibly include $159.3B");

    // Clicking HI switches popover in place; clicking HI again closes it
    refs.tiles.HI.btn.dispatchEvent({ type: "click" });
    assert.equal(refs.pop.hidden, false);
    assert.equal(refs.popTitle.textContent, "Hawaii (HI) \u00b7 Off-map");
    assert.equal(refs.stats.gdp.b.textContent, "$112B");
    assert.equal(refs.stats.shortage.b.textContent, "28%");
    refs.tiles.HI.btn.dispatchEvent({ type: "click" });
    assert.equal(refs.pop.hidden, true);

    // 2) Growth lens: distinct AK vs HI values & fill colors
    app.state.lens = growthLens;
    app.emit("lens", growthLens);
    assert.equal(refs.tiles.AK.val.textContent, "+18.0%");
    assert.equal(refs.tiles.HI.val.textContent, "+9.0%");
    assert.notEqual(akCanvas.dataset.color, hiCanvas.dataset.color, "Growth must color AK and HI independently");

    // 3) Shortage lens: distinct AK vs HI values & fill colors
    app.state.lens = shortageLens;
    app.emit("lens", shortageLens);
    assert.equal(refs.tiles.AK.val.textContent, "12%");
    assert.equal(refs.tiles.HI.val.textContent, "28%");
    assert.notEqual(akCanvas.dataset.color, hiCanvas.dataset.color, "Shortage must color AK and HI independently");

    // 4) Migration lens: distinct AK vs HI values & fill colors
    app.state.lens = migrationLens;
    app.emit("lens", migrationLens);
    assert.equal(refs.tiles.AK.val.textContent, "+1.5%");
    assert.equal(refs.tiles.HI.val.textContent, "\u22122.5%");
    assert.ok(akCanvas.dataset.color.startsWith("rgb("));
    assert.ok(hiCanvas.dataset.color.startsWith("rgb("));
    assert.notEqual(akCanvas.dataset.color, hiCanvas.dataset.color, "Migration must color AK and HI independently");

    // 5) Trade Exposure lens: no FAF5 data -> "–", neutral #526273 fill on both silhouettes, never invented
    app.state.lens = tradeLens;
    app.emit("lens", tradeLens);
    assert.equal(refs.tiles.AK.val.textContent, "\u2013");
    assert.equal(refs.tiles.HI.val.textContent, "\u2013");
    assert.equal(refs.tiles.AK.sub.textContent, "no FAF5");
    assert.equal(refs.tiles.HI.sub.textContent, "no FAF5");
    assert.equal(akCanvas.dataset.color, "#526273");
    assert.equal(hiCanvas.dataset.color, "#526273");
    const akTradeHexes = akCanvas._ctx2d.ops.filter((o) => o.op === "fill" && o.kind === "poly");
    assert.equal(akTradeHexes.length, 24);
    assert.ok(akTradeHexes.every((o) => o.style === "#526273"), "Trade Exposure must fill AK with neutral slate");

    // Closing sim hides row and popover
    app.state.simView = null;
    app.emit("sim", null);
    assert.equal(row.hidden, true);
    assert.equal(refs.pop.hidden, true);
  } finally {
    dispose();
  }
  assert.equal(wrap.children.length, 1, "cleanup must remove #econsim-akhi-row cleanly");
  assert.equal(wrap.children[0], canvas);

  // Source guardrail: zero stale "unavailable in v0.5" string in akhiInset.js, and 44px touch close in econsim-place.css
  const akhiSrc = fs.readFileSync(path.join(ROOT, "web/js/ext/econSim/akhiInset.js"), "utf8");
  assert.equal(akhiSrc.includes("unavailable in v0.5"), false, "akhiInset.js must not contain stale v0.5 copy");
  const placeCss = fs.readFileSync(path.join(ROOT, "web/css/econsim-place.css"), "utf8");
  assert.match(placeCss, /@media\s*\(pointer:\s*coarse\)[\s\S]*?\.es-akhi-pop-close[\s\S]*?width:\s*44px[\s\S]*?height:\s*44px/);
  assert.match(placeCss, /\.es-akhi-inline\s+\.es-akhi-pop[\s\S]*?position:\s*static/);
});

test("v1.0 akhiInset.js: mobile host mounts inline in #econsim-akhi-mobile-slot, reparents on resize, and falls back to #minimap-wrap when absent", () => {
  // Verify pure paintHexSilhouette return contract directly
  const rec = makeRecorderCtx();
  const akRes = paintHexSilhouette(rec.ctx, AK_HEX_GRID, "#2c8c80", { x: 0, y: 0, w: 92, h: 38 });
  assert.equal(akRes.hexCount, 24);
  assert.equal(akRes.cityCount, 3);
  const hiRes = paintHexSilhouette(rec.ctx, HI_HEX_GRID, "#cf5946", { x: 0, y: 0, w: 92, h: 38 });
  assert.equal(hiRes.hexCount, 7);
  assert.equal(hiRes.cityCount, 1);

  const doc = makeMiniDoc();
  const wrap = doc._register("minimap-wrap", doc.createElement("div"));
  const minimapCanvas = doc.createElement("canvas");
  minimapCanvas.id = "minimap";
  wrap.appendChild(minimapCanvas);
  const mobileSlot = doc._register("econsim-akhi-mobile-slot", doc.createElement("div"));

  let mobileFlag = true;
  const emitter = makeEmitter();
  const app = {
    ...emitter,
    isMobile: () => mobileFlag,
    minimapWrap: wrap,
    state: {
      lens: {
        id: "sim-prosperity",
        metric: "prosperity",
        isSim: true,
        domain: [-0.45, 0.15],
        ramp: ["#4a0e17", "#efe6d2", "#2c8c80"],
      },
      simView: {
        rev: 1,
        year: 2035,
        presetId: "tariff_wall",
        presetLabel: "Tariff Wall",
        akHiSplit: {
          distinctMetrics: ["prosperity", "growth", "shortage", "migration"],
          tradeExposureAvailable: false,
          AK: { abbr: "AK", name: "Alaska", gdp: 71e9, gdpVsSq: -0.011, population: 740000, median_income: 90000, median_rent: 1500, unemployment: 0.045, shortage: 0, vsSq: { gdp: -0.011 } },
          HI: { abbr: "HI", name: "Hawaii", gdp: 115e9, gdpVsSq: 0.016, population: 1440000, median_income: 99000, median_rent: 2150, unemployment: 0.031, shortage: 0, vsSq: { gdp: 0.016 } },
        },
      },
    },
  };

  const dispose = installAkHiInset(app);
  try {
    // Mobile: mounted inside #econsim-akhi-mobile-slot (not #minimap-wrap) with inline popover layout
    assert.equal(mobileSlot.children.length, 1);
    assert.equal(wrap.children.length, 1, "#minimap-wrap must remain untouched on mobile when mobile slot exists");
    const row = mobileSlot.children[0];
    assert.equal(row.id, "econsim-akhi-row");
    assert.equal(row.classList.contains("es-akhi-inline"), true);
    assert.equal(row.dataset.host, "mobile");

    const refs = row._esRefs;
    refs.tiles.AK.btn.dispatchEvent({ type: "click" });
    assert.equal(refs.pop.hidden, false);
    assert.equal(refs.pop.dataset.layout, "inline");
    assert.ok(refs.pop.textContent.includes("$159.3B"));

    // Resize back to desktop -> reparents cleanly before #minimap canvas in #minimap-wrap
    mobileFlag = false;
    app.emit("resize", { w: 1440, h: 900 });
    assert.equal(mobileSlot.children.length, 0);
    assert.equal(wrap.children.length, 2);
    assert.equal(wrap.children[0], row);
    assert.equal(wrap.children[1], minimapCanvas);
    assert.equal(row.classList.contains("es-akhi-inline"), false);
    assert.equal(row.dataset.host, "minimap");
    assert.equal(refs.pop.dataset.layout, "popover");
  } finally {
    dispose();
  }
  assert.equal(wrap.children.length, 1);
  assert.equal(mobileSlot.children.length, 0);

  // Mobile fallback when #econsim-akhi-mobile-slot is ABSENT -> safely mounts in #minimap-wrap without throwing
  const docNoSlot = makeMiniDoc();
  const fallbackWrap = docNoSlot._register("minimap-wrap", docNoSlot.createElement("div"));
  const fallbackCanvas = docNoSlot.createElement("canvas");
  fallbackWrap.appendChild(fallbackCanvas);
  const appFallback = {
    ...makeEmitter(),
    isMobile: () => true,
    minimapWrap: fallbackWrap,
    state: app.state,
  };
  const disposeFallback = installAkHiInset(appFallback);
  try {
    assert.equal(fallbackWrap.children.length, 2, "must fall back to #minimap-wrap if #econsim-akhi-mobile-slot is absent");
    assert.equal(fallbackWrap.children[0].id, "econsim-akhi-row");
    assert.equal(fallbackWrap.children[0].dataset.host, "minimap");
  } finally {
    disposeFallback();
  }
  assert.equal(fallbackWrap.children.length, 1);
});

test("v0.5 Wave 3C B1 & N7 regression: akhiInset.js mounts cleanly on real HTMLCollection-like wrap.children (NO .find method) and discloses $159.3B overseas residual", () => {
  const doc = makeMiniDoc();
  const canvas = doc.createElement("canvas");
  canvas.id = "minimap";

  // Build an HTMLCollection-like wrapper whose `.children` is iterable with `length` & numeric indices
  // but strictly lacks Array.prototype methods like `.find` (matching real browser DOM HTMLCollection).
  const backing = [canvas];
  function makeHtmlCollection(arr) {
    const col = {
      get length() { return arr.length; },
      item(i) { return arr[i] ?? null; },
      [Symbol.iterator]() { return arr[Symbol.iterator](); },
    };
    return new Proxy(col, {
      get(target, prop) {
        if (typeof prop === "string" && /^\d+$/.test(prop)) return arr[Number(prop)];
        return target[prop];
      },
    });
  }

  const wrap = {
    ownerDocument: doc,
    children: makeHtmlCollection(backing),
    get firstChild() { return backing[0] ?? null; },
    querySelector(sel) {
      if (sel === "#econsim-akhi-row") return backing.find((c) => c?.id === "econsim-akhi-row") || null;
      return null;
    },
    insertBefore(child, ref) {
      child.parentNode = wrap;
      const idx = ref ? backing.indexOf(ref) : -1;
      if (idx >= 0) backing.splice(idx, 0, child);
      else backing.push(child);
      child.remove = () => {
        const i = backing.indexOf(child);
        if (i >= 0) backing.splice(i, 1);
        child.parentNode = null;
      };
      return child;
    },
    appendChild(child) {
      return this.insertBefore(child, null);
    },
  };

  assert.equal(typeof wrap.children.find, "undefined", "test fixture wrap.children must NOT have .find");
  assert.equal(Array.isArray(wrap.children), false, "test fixture wrap.children must NOT be an Array");

  const emitter = makeEmitter();
  const app = {
    ...emitter,
    minimapWrap: wrap,
    state: {
      lens: {
        id: "sim-prosperity",
        metric: "prosperity",
        isSim: true,
        domain: [-0.45, 0.15],
        ramp: ["#4a0e17", "#efe6d2", "#2c8c80"],
      },
      simView: {
        rev: 1,
        year: 2035,
        presetId: "status_quo",
        presetLabel: "Status Quo 2025",
        akHiSplit: {
          overseasGovGdp: 174.2e9,
          source: "BEA 2024 + ACS 2025",
          AK: { abbr: "AK", name: "Alaska", gdp: 75e9, gdpVsSq: 0.01, population: 742000, median_income: 96000, median_rent: 1520, unemployment: 0.046, shortage: 0, vsSq: { gdp: 0.01 } },
          HI: { abbr: "HI", name: "Hawaii", gdp: 120e9, gdpVsSq: -0.005, population: 1435000, median_income: 101000, median_rent: 2010, unemployment: 0.031, shortage: 0, vsSq: { gdp: -0.005 } },
        },
      },
    },
  };

  const dispose = installAkHiInset(app);
  try {
    assert.equal(wrap.children.length, 2, "must mount #econsim-akhi-row without throwing on HTMLCollection");
    assert.equal(wrap.children[0].id, "econsim-akhi-row");
    assert.equal(wrap.children[1], canvas);

    const refs = wrap.children[0]._esRefs;
    refs.tiles.AK.btn.dispatchEvent({ type: "click" });
    assert.equal(refs.pop.hidden, false);
    assert.ok(refs.overseasNote.textContent.includes("$159.3B"), "popover body must visibly cite $159.3B baseline residual");
    assert.ok(refs.overseasNote.textContent.includes("$174.2B"), "popover body must visibly reflect simulated overseas residual");
    assert.ok(/overseas federal military\/diplomatic residual/i.test(refs.overseasNote.textContent));
  } finally {
    dispose();
  }
  assert.equal(wrap.children.length, 1);
  assert.equal(wrap.children[0], canvas);

  // Also verify mobile host mount works cleanly on an HTMLCollection-like #econsim-akhi-mobile-slot (no .find on .children)
  const mobileBacking = [];
  const mobileSlotHc = {
    ownerDocument: doc,
    children: makeHtmlCollection(mobileBacking),
    get firstChild() { return mobileBacking[0] ?? null; },
    appendChild(child) {
      child.parentNode = mobileSlotHc;
      mobileBacking.push(child);
      child.remove = () => {
        const i = mobileBacking.indexOf(child);
        if (i >= 0) mobileBacking.splice(i, 1);
        child.parentNode = null;
      };
      return child;
    },
  };
  assert.equal(typeof mobileSlotHc.children.find, "undefined");
  const mobileApp = {
    ...makeEmitter(),
    isMobile: () => true,
    akhiMobileSlot: mobileSlotHc,
    minimapWrap: wrap,
    state: app.state,
  };
  const disposeMobile = installAkHiInset(mobileApp);
  try {
    assert.equal(mobileSlotHc.children.length, 1);
    assert.equal(mobileSlotHc.children[0].id, "econsim-akhi-row");
    assert.equal(mobileSlotHc.children[0].classList.contains("es-akhi-inline"), true);
  } finally {
    disposeMobile();
  }
  assert.equal(mobileSlotHc.children.length, 0);
});

test("v0.5 Wave 2E place/city/inset files use pure LF line endings (0 CRLF)", () => {
  for (const rel of [
    "web/js/ext/econSim/placeCard.js",
    "web/js/ext/econSim/akhiInset.js",
    "web/css/econsim-place.css",
    "web/js/ext/cityView/screen.js",
    "tests/js/city_places.test.js",
  ]) {
    const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.equal(raw.includes("\r\n"), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
