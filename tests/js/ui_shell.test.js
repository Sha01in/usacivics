import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PARAMS_V1, CIVICS, SLIDERS, PRESETS } from "../../web/js/sim/params.js";
import { WATERFALL_KEYS, MODEL_VERSION, validatePolicy } from "../../web/js/sim/types.js";
import { SIM_BRAND, getShareBrandOverrides } from "../../web/js/ext/econSim/brand.js";
import { renderSparklineSvg, createWaterfallDrawer } from "../../web/js/ext/econSim/waterfall.js";
import {
  createCivicsModal,
  estimateFiscalPreview,
  detectMatchingPreset,
  buildFallbackModelBook,
} from "../../web/js/ext/econSim/civics.js";
import { createSimHud } from "../../web/js/ext/econSim/hud.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");

// ---------------------------------------------------------------------------
// Minimal DOM + capture/bubble Event harness for pure-ESM Node testing
// ---------------------------------------------------------------------------
const VOID_TAGS = new Set(["input", "br", "hr", "img", "meta", "link", "line", "circle", "polyline", "polygon", "path", "rect"]);

function decodeHtml(str) {
  return String(str)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function camelDataKey(attr) {
  return attr.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

class MockEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.key = init.key ?? "";
    this.bubbles = init.bubbles ?? true;
    this.target = init.target ?? null;
    this.currentTarget = null;
    this.defaultPrevented = false;
    this._stopped = false;
    this._stoppedImmediate = false;
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this._stopped = true; }
  stopImmediatePropagation() { this._stopped = true; this._stoppedImmediate = true; }
}

class MockNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.parentNode = null;
    this.childNodes = [];
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.childNodes.indexOf(this);
    if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
    this.parentNode = null;
  }
}

class MockText extends MockNode {
  constructor(text) {
    super(3);
    this._text = String(text);
  }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); }
}

function matchSimpleSelector(el, sel) {
  sel = sel.trim();
  if (!sel) return false;
  let rest = sel;
  let tag = null;
  const tagM = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
  if (tagM) {
    tag = tagM[0].toLowerCase();
    rest = rest.slice(tag.length);
  }
  if (tag && el.tagName.toLowerCase() !== tag) return false;

  const tokenRe = /(#[\w-]+)|(\.[\w-]+)|(\[([\w-]+)(?:="([^"]*)"|='([^']*)'|=([^\]]*))?\])/g;
  let consumed = 0;
  let m;
  while ((m = tokenRe.exec(rest)) !== null) {
    if (m.index !== consumed) return false;
    consumed = tokenRe.lastIndex;
    if (m[1]) {
      if (el.id !== m[1].slice(1)) return false;
    } else if (m[2]) {
      if (!el.classList.contains(m[2].slice(1))) return false;
    } else if (m[3]) {
      const attr = m[4];
      const expected = m[5] ?? m[6] ?? m[7];
      if (!el.hasAttribute(attr)) return false;
      if (expected !== undefined && el.getAttribute(attr) !== expected) return false;
    }
  }
  return consumed === rest.length;
}

function matchesSelector(el, selectorList) {
  return selectorList.split(",").some((part) => {
    const segs = part.trim().split(/\s+/).filter(Boolean);
    if (!segs.length) return false;
    if (!matchSimpleSelector(el, segs[segs.length - 1])) return false;
    let cur = el.parentNode;
    for (let i = segs.length - 2; i >= 0; i--) {
      while (cur && (cur.nodeType !== 1 || !matchSimpleSelector(cur, segs[i]))) {
        cur = cur.parentNode;
      }
      if (!cur) return false;
      cur = cur.parentNode;
    }
    return true;
  });
}

class MockElement extends MockNode {
  constructor(tagName) {
    super(1);
    this.tagName = String(tagName).toUpperCase();
    this._attrs = new Map();
    this._classes = new Set();
    this._listeners = { capture: new Map(), bubble: new Map() };
    this._rawHtml = "";
    this.value = "";
    this.disabled = false;
    this.style = {
      _map: new Map(),
      setProperty(k, v) { this._map.set(k, String(v)); },
      getPropertyValue(k) { return this._map.get(k) ?? ""; },
    };
    this.dataset = new Proxy({}, {
      get: (_, prop) => {
        if (typeof prop !== "string") return undefined;
        const attr = "data-" + prop.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
        return this._attrs.get(attr);
      },
      set: (_, prop, val) => {
        const attr = "data-" + String(prop).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
        this._attrs.set(attr, String(val));
        return true;
      },
    });
    this.classList = {
      add: (...cs) => { for (const c of cs) if (c) this._classes.add(c); this._syncClassAttr(); },
      remove: (...cs) => { for (const c of cs) this._classes.delete(c); this._syncClassAttr(); },
      toggle: (c, force) => {
        const on = force === undefined ? !this._classes.has(c) : Boolean(force);
        if (on) this._classes.add(c); else this._classes.delete(c);
        this._syncClassAttr();
        return on;
      },
      contains: (c) => this._classes.has(c),
    };
  }

  _syncClassAttr() {
    if (this._classes.size) this._attrs.set("class", [...this._classes].join(" "));
    else this._attrs.delete("class");
  }

  get id() { return this._attrs.get("id") || ""; }
  set id(v) { this.setAttribute("id", String(v)); }

  get className() { return this._attrs.get("class") || ""; }
  set className(v) {
    this._classes = new Set(String(v).split(/\s+/).filter(Boolean));
    this._syncClassAttr();
  }

  get hidden() { return this._attrs.has("hidden"); }
  set hidden(v) {
    if (v) this._attrs.set("hidden", "");
    else this._attrs.delete("hidden");
  }

  setAttribute(name, val) {
    const k = String(name).toLowerCase();
    const s = String(val);
    this._attrs.set(k, s);
    if (k === "class") this._classes = new Set(s.split(/\s+/).filter(Boolean));
    if (k === "value") this.value = s;
    if (k === "disabled") this.disabled = true;
  }

  getAttribute(name) {
    const k = String(name).toLowerCase();
    return this._attrs.has(k) ? this._attrs.get(k) : null;
  }

  hasAttribute(name) { return this._attrs.has(String(name).toLowerCase()); }
  removeAttribute(name) {
    const k = String(name).toLowerCase();
    this._attrs.delete(k);
    if (k === "class") this._classes.clear();
    if (k === "disabled") this.disabled = false;
  }

  appendChild(node) {
    if (node.parentNode) node.remove();
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }

  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  get textContent() {
    return this.childNodes.map((c) => c.textContent).join("");
  }

  set textContent(v) {
    this.childNodes = [];
    const s = String(v);
    if (s) this.appendChild(new MockText(s));
    this._rawHtml = s;
  }

  get innerHTML() { return this._rawHtml; }
  set innerHTML(html) {
    this._rawHtml = String(html);
    this.childNodes = [];
    parseHtmlInto(this, this._rawHtml);
  }

  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      for (const ch of node.childNodes) {
        if (ch.nodeType === 1) {
          if (matchesSelector(ch, sel)) out.push(ch);
          walk(ch);
        }
      }
    };
    walk(this);
    return out;
  }

  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }

  closest(sel) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelector(cur, sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  addEventListener(type, fn, capture = false) {
    const bucket = capture ? this._listeners.capture : this._listeners.bubble;
    if (!bucket.has(type)) bucket.set(type, []);
    bucket.get(type).push(fn);
  }

  removeEventListener(type, fn, capture = false) {
    const bucket = capture ? this._listeners.capture : this._listeners.bubble;
    const arr = bucket.get(type);
    if (!arr) return;
    const idx = arr.indexOf(fn);
    if (idx >= 0) arr.splice(idx, 1);
  }

  dispatchEvent(ev) {
    if (!ev.target) ev.target = this;
    const path = [];
    let cur = this;
    while (cur) { path.push(cur); cur = cur.parentNode; }
    // Capture top-down
    for (let i = path.length - 1; i >= 0; i--) {
      if (ev._stopped) break;
      invokeListeners(path[i], ev, true);
    }
    // Bubble bottom-up
    for (let i = 0; i < path.length; i++) {
      if (ev._stopped) break;
      if (i > 0 && !ev.bubbles) break;
      invokeListeners(path[i], ev, false);
    }
    return !ev.defaultPrevented;
  }

  click() {
    return this.dispatchEvent(new MockEvent("click", { bubbles: true }));
  }

  focus() {
    if (globalThis.document) globalThis.document.activeElement = this;
  }

  getBoundingClientRect() {
    return { width: 1200, height: 128, top: 40, left: 0, right: 1200, bottom: 168 };
  }
}

function invokeListeners(target, ev, capture) {
  const bucket = capture ? target._listeners?.capture : target._listeners?.bubble;
  const list = bucket?.get(ev.type);
  if (!list || !list.length) return;
  ev.currentTarget = target;
  for (const fn of [...list]) {
    if (ev._stoppedImmediate) break;
    fn(ev);
  }
}

function parseHtmlInto(root, html) {
  const stack = [root];
  const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)((?:\s+[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = tokenRe.exec(html)) !== null) {
    const parent = stack[stack.length - 1];
    if (m[1]) {
      const closing = m[1].toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName.toLowerCase() === closing) {
          stack.length = i;
          break;
        }
      }
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const el = new MockElement(tag);
      const attrStr = m[3] || "";
      const selfClose = Boolean(m[4]) || VOID_TAGS.has(tag);
      const attrRe = /([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let am;
      while ((am = attrRe.exec(attrStr)) !== null) {
        const k = am[1];
        const v = am[2] ?? am[3] ?? am[4] ?? "";
        el.setAttribute(k, decodeHtml(v));
      }
      parent.appendChild(el);
      if (!selfClose) stack.push(el);
    } else if (m[5]) {
      const text = decodeHtml(m[5]);
      if (text) parent.appendChild(new MockText(text));
    }
  }
}

function installMockDom() {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;

  const htmlEl = new MockElement("html");
  const bodyEl = new MockElement("body");
  htmlEl.appendChild(bodyEl);

  const winListeners = { capture: new Map(), bubble: new Map() };
  const win = {
    _listeners: winListeners,
    addEventListener(type, fn, capture = false) {
      const bucket = capture ? winListeners.capture : winListeners.bubble;
      if (!bucket.has(type)) bucket.set(type, []);
      bucket.get(type).push(fn);
    },
    removeEventListener(type, fn, capture = false) {
      const bucket = capture ? winListeners.capture : winListeners.bubble;
      const arr = bucket.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(ev) {
      invokeListeners(win, ev, true);
      if (!ev._stopped) invokeListeners(win, ev, false);
      return !ev.defaultPrevented;
    },
  };

  const doc = {
    documentElement: htmlEl,
    body: bodyEl,
    activeElement: bodyEl,
    createElement: (tag) => new MockElement(tag),
    contains: (node) => htmlEl.contains(node),
  };

  globalThis.document = doc;
  globalThis.window = win;

  return {
    document: doc,
    window: win,
    restore() {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    },
  };
}

// ---------------------------------------------------------------------------
// Mock Trajectory & RegionalSnapshot fixtures conforming to PLAN_AND_ROADMAP §5.3
// ---------------------------------------------------------------------------
function makeTurnState(turn, overrides = {}) {
  const wf = {
    tech: 0,
    ownership: 0,
    prices: 0,
    trade: 0,
    privateCap: 0,
    publicCap: 0,
    labor: 0,
    demand: 0,
    ...(overrides.waterfallVsSq || {}),
  };
  return {
    turn,
    year: 2025 + turn,
    gdp: 29.298e12 * (overrides.gdpHat ?? 1),
    gdpPot: 29.298e12 * (overrides.gdpHat ?? 1),
    gdpHat: overrides.gdpHat ?? 1,
    population: 340e6 * (1 + 0.005 * turn),
    popHat: 1 + 0.005 * turn,
    employed: 162e6,
    unemployment: overrides.unemployment ?? 0.042,
    hoursHat: overrides.hoursHat ?? 1,
    totalHoursHat: overrides.totalHoursHat ?? 1,
    gdpPerHourHat: overrides.gdpPerHourHat ?? 1,
    todayMed: overrides.todayMed ?? 1,
    todayQ1: overrides.todayQ1 ?? 1,
    paperMed: overrides.paperMed ?? overrides.todayMed ?? 1,
    tomorrow: overrides.tomorrow ?? 1,
    tomorrowParts: overrides.tomorrowParts ?? {
      potentialOutput: 1 + 0.015 * turn,
      debtFactor: 0.96,
      stabilityFactor: 0.99,
    },
    inflationMkt: overrides.inflationMkt ?? 0.022,
    inflationOff: overrides.inflationOff ?? overrides.inflationMkt ?? 0.022,
    inflationExp: overrides.inflationExp ?? 0.021,
    policyRate: overrides.policyRate ?? 0.041,
    realRate10y: overrides.realRate10y ?? 0.022,
    debtGdp: overrides.debtGdp ?? 0.998 + 0.02 * turn,
    deficitGdp: overrides.deficitGdp ?? 0.062,
    revenuesGdp: 0.27,
    outlaysGdp: 0.332,
    shortage: overrides.shortage ?? 0,
    repressedGap: overrides.repressedGap ?? 0,
    outputGap: overrides.outputGap ?? 0,
    thetaSoe: overrides.thetaSoe ?? 0.02,
    kpHat: 1,
    kgHat: 1,
    importsHat: 1,
    exportsHat: 1,
    sectorHats: new Float64Array(20).fill(1),
    sectorGdp: new Float64Array(20).fill(1.4649e12),
    sectorEmpHats: new Float64Array(20).fill(1),
    quintileToday: new Float64Array([1, 1, 1, 1, 1]),
    waterfallVsSq: wf,
    waterfallStep: { ...wf },
    pipeline: overrides.pipeline ?? [],
    drivers: overrides.drivers ?? [],
  };
}

function makeMockTrajectory(mode = "nordic") {
  const sqTurns = [
    makeTurnState(0, { gdpHat: 1.0, gdpPerHourHat: 1.0, totalHoursHat: 1.0, todayMed: 1.0, todayQ1: 1.0, tomorrow: 1.0, debtGdp: 0.998 }),
    makeTurnState(1, { gdpHat: 1.02, gdpPerHourHat: 1.015, totalHoursHat: 1.005, todayMed: 1.01, todayQ1: 1.01, tomorrow: 1.005, debtGdp: 1.02 }),
    makeTurnState(2, { gdpHat: 1.04, gdpPerHourHat: 1.03, totalHoursHat: 1.01, todayMed: 1.02, todayQ1: 1.02, tomorrow: 1.01, debtGdp: 1.045 }),
  ];

  if (mode === "command") {
    const wf2 = {
      tech: -0.025,
      ownership: -0.140,
      prices: -0.095,
      trade: -0.045,
      privateCap: -0.080,
      publicCap: 0.012,
      labor: -0.055,
      demand: -0.012,
    };
    const sumLog = Object.values(wf2).reduce((a, b) => a + b, 0);
    const gdpHat2 = sqTurns[2].gdpHat * Math.exp(sumLog);
    const turns = [
      makeTurnState(0),
      makeTurnState(1, {
        gdpHat: 0.94,
        gdpPerHourHat: 0.96,
        totalHoursHat: 0.979,
        todayMed: 0.90,
        paperMed: 1.03,
        todayQ1: 0.93,
        tomorrow: 0.80,
        tomorrowParts: { potentialOutput: 0.95, debtFactor: 0.88, stabilityFactor: 0.78 },
        inflationMkt: 0.145,
        inflationOff: 0.042,
        debtGdp: 1.18,
        deficitGdp: 0.142,
        shortage: 0.14,
      }),
      makeTurnState(2, {
        gdpHat: gdpHat2,
        gdpPerHourHat: gdpHat2 / 0.91,
        totalHoursHat: 0.91,
        todayMed: 0.81,
        paperMed: 1.04,
        todayQ1: 0.86,
        tomorrow: 0.66,
        tomorrowParts: { potentialOutput: 0.86, debtFactor: 0.82, stabilityFactor: 0.69 },
        inflationMkt: 0.215,
        inflationOff: 0.054,
        debtGdp: 1.38,
        deficitGdp: 0.168,
        shortage: 0.24,
        waterfallVsSq: wf2,
        pipeline: [
          { id: "soe", label: "SOE transition", turnsLeft: 2, tone: "negative" },
          { id: "onshoring", label: "Domestic onshoring", turnsLeft: 3, tone: "mixed" },
        ],
        drivers: [
          "State ownership drag cut real GDP by 14.0 log pts vs Status Quo.",
          "Economy-wide price ceilings pushed Shortage Index to 24.0%, severing Real from Paper Today.",
          "Treasury-directed monetization pushed market inflation to 21.5% (official CPI capped at 5.4%).",
        ],
      }),
    ];
    return {
      modelVersion: MODEL_VERSION,
      presetId: "command_economy",
      schedule: [{ turn: 0, policy: PRESETS.command_economy.policy }],
      horizon: 10,
      turns,
      sqTurns,
    };
  }

  const wf2 = {
    tech: 0.006,
    ownership: -0.008,
    prices: 0.0,
    trade: 0.004,
    privateCap: 0.005,
    publicCap: 0.015,
    labor: -0.042,
    demand: -0.004,
  };
  const sumLog = Object.values(wf2).reduce((a, b) => a + b, 0);
  const gdpHat2 = sqTurns[2].gdpHat * Math.exp(sumLog);
  const turns = [
    makeTurnState(0),
    makeTurnState(1, { gdpHat: 1.005, gdpPerHourHat: 1.018, totalHoursHat: 0.987, todayMed: 1.008, todayQ1: 1.06, tomorrow: 1.015, debtGdp: 1.01 }),
    makeTurnState(2, {
      gdpHat: gdpHat2,
      gdpPerHourHat: 1.036,
      totalHoursHat: gdpHat2 / 1.036,
      todayMed: 1.015,
      paperMed: 1.015,
      todayQ1: 1.11,
      tomorrow: 1.035,
      tomorrowParts: { potentialOutput: 1.028, debtFactor: 0.98, stabilityFactor: 0.99 },
      inflationMkt: 0.021,
      inflationOff: 0.021,
      debtGdp: 1.01,
      deficitGdp: 0.048,
      shortage: 0.0,
      waterfallVsSq: wf2,
      pipeline: [{ id: "pub_cap", label: "Infrastructure buildout", turnsLeft: 4, tone: "positive" }],
      drivers: [
        "Higher labor/VAT tax wedge lowered total hours worked by 3.0% while GDP/hr held above Status Quo.",
        "Expanded transfers lifted Bottom 20% Q1 purchasing power +8.8% vs Status Quo with zero shortages.",
        "Public investment raised public capital intensity (+1.5 log pts) and Tomorrow sustainability.",
      ],
    }),
  ];
  return {
    modelVersion: MODEL_VERSION,
    presetId: "nordic_model",
    schedule: [{ turn: 0, policy: PRESETS.nordic_model.policy }],
    horizon: 10,
    turns,
    sqTurns,
  };
}

function makeMockRegional(shortage = 0) {
  return {
    topWinners: [
      { idx: 1, id: "47900", name: "Washington-Arlington-Alexandria", states: ["DC", "VA", "MD"], gdp: 6.8e11, gdpHat: 1.05, gdpVsSq: 0.028, shortage: shortage * 0.4 },
      { idx: 2, id: "41860", name: "San Francisco-Oakland", states: "CA", gdp: 7.2e11, gdpHat: 1.04, gdpVsSq: 0.021, shortage: shortage * 0.5 },
      { idx: 3, id: "14460", name: "Boston-Cambridge", states: ["MA", "NH"], gdp: 6.1e11, gdpHat: 1.03, gdpVsSq: 0.017, shortage: shortage * 0.5 },
      { idx: 4, id: "42660", name: "Seattle-Tacoma", states: "WA", gdp: 5.4e11, gdpHat: 1.02, gdpVsSq: 0.012, shortage: shortage * 0.6 },
      { idx: 5, id: "12420", name: "Austin-Round Rock", states: "TX", gdp: 2.5e11, gdpHat: 1.02, gdpVsSq: 0.009, shortage: shortage * 0.6 },
    ],
    topLosers: [
      { idx: 10, id: "19820", name: "Detroit-Warren-Dearborn", states: "MI", gdp: 3.1e11, gdpHat: 0.89, gdpVsSq: -0.092, shortage: shortage * 1.1 },
      { idx: 11, id: "26420", name: "Houston-Pasadena", states: "TX", gdp: 6.5e11, gdpHat: 0.91, gdpVsSq: -0.074, shortage: shortage * 1.3 },
      { idx: 12, id: "19780", name: "Des Moines-West Des Moines", states: "IA", gdp: 6.8e10, gdpHat: 0.92, gdpVsSq: -0.065, shortage: shortage * 1.2 },
      { idx: 13, id: "36540", name: "Omaha-Council Bluffs", states: ["NE", "IA"], gdp: 8.1e10, gdpHat: 0.93, gdpVsSq: -0.058, shortage: shortage * 1.1 },
      { idx: 14, id: "21340", name: "El Paso", states: "TX", gdp: 4.1e10, gdpHat: 0.94, gdpVsSq: -0.049, shortage: shortage * 1.0 },
    ],
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
test("brand.js exports frozen SIM_BRAND with strict Karpathy/agency brand separation", () => {
  assert.ok(Object.isFrozen(SIM_BRAND));
  assert.equal(SIM_BRAND.disclaimer, "SIMULATION — not a forecast");
  assert.equal(SIM_BRAND.modelVersion, MODEL_VERSION);
  assert.ok(SIM_BRAND.name.length > 0 && SIM_BRAND.shortName.length > 0);
  assert.ok(SIM_BRAND.siteUrl.length > 0);

  // Must NEVER contain karpathy.ai in siteUrl or credit/tagline, and never "atlas of the real economy" or "Empirical"
  assert.ok(!/karpathy\.ai/i.test(SIM_BRAND.siteUrl), `siteUrl leaked karpathy.ai: ${SIM_BRAND.siteUrl}`);
  assert.ok(!/karpathy\.ai/i.test(SIM_BRAND.creditLine), `creditLine leaked karpathy.ai: ${SIM_BRAND.creditLine}`);
  assert.ok(!/karpathy\.ai/i.test(SIM_BRAND.shareCredit), `shareCredit leaked karpathy.ai: ${SIM_BRAND.shareCredit}`);
  assert.ok(!/atlas of the real economy/i.test(SIM_BRAND.tagline));
  assert.ok(!/\bEmpirical\b/i.test(SIM_BRAND.tagline), `tagline should use stylized/calibrated phrasing: ${SIM_BRAND.tagline}`);

  // Independent-fork disclaimer without implying Karpathy affiliation/endorsement (Fable S12)
  assert.match(SIM_BRAND.creditLine, /Independent fork of Andrej Karpathy's usaciv \(MIT\)/i);
  assert.match(SIM_BRAND.creditLine, /not affiliated with or endorsed by him/i);
  assert.match(SIM_BRAND.creditLine, /not official forecasts/i);
  assert.ok(SIM_BRAND.shareCredit.length <= 50, `compact shareCredit avoids Shortages tile overlap: ${SIM_BRAND.shareCredit}`);

  // No "EconSim: " prefix on Share Card title so regime names never truncate (UI-4 / Fable S9)
  const overrides = getShareBrandOverrides({ regimeLabel: "Command Economy", year: 2035 });
  assert.equal(overrides.badge, "SIMULATION — not a forecast");
  assert.ok(!/karpathy\.ai/i.test(overrides.site));
  assert.equal(overrides.title, "Command Economy");
  assert.ok(!/^EconSim:/i.test(overrides.title));
  assert.match(overrides.subtitle, /2035/);
});

test("waterfall.js renderSparklineSvg generates valid SVG with active + dotted SQ curves and handles edge cases", () => {
  const svg = renderSparklineSvg([1.0, 1.02, 1.05, 1.03], [1.0, 1.02, 1.04, 1.06], {
    color: "#7dc2b0",
    ariaLabel: "GDP sparkline",
  });
  assert.ok(svg.startsWith("<svg ") && svg.endsWith("</svg>"));
  assert.ok(svg.includes("es-spark-active"), "has active curve");
  assert.ok(svg.includes("es-spark-sq"), "has SQ ghost curve");
  assert.ok(svg.includes("stroke-dasharray"), "SQ ghost curve is dotted/dashed");
  assert.ok(svg.includes("es-spark-dot"), "has terminal point dot");
  assert.ok(!svg.includes("NaN") && !svg.includes("Infinity"), "no NaN or Infinity in SVG");

  // Single-point Turn 0, flat series, and empty arrays must never produce NaN
  for (const [a, b] of [
    [[1.0], [1.0]],
    [[0, 0, 0], [0, 0, 0]],
    [[], []],
    [[NaN, 1.0], [undefined, 1.0]],
  ]) {
    const out = renderSparklineSvg(a, b, { zeroLine: true });
    assert.ok(out.startsWith("<svg ") && out.endsWith("</svg>"));
    assert.ok(!out.includes("NaN") && !out.includes("Infinity"), `invalid SVG coords: ${out}`);
  }
});

test("waterfall.js createWaterfallDrawer renders all 8 WATERFALL_KEYS, exact sum, and clickable metros", () => {
  const dom = installMockDom();
  try {
    const clicked = [];
    const drawer = createWaterfallDrawer({ onSelectCity: (c) => clicked.push(c) });
    const traj = makeMockTrajectory("command");
    const regional = makeMockRegional(0.24);

    drawer.update({
      turnState: traj.turns[2],
      sqTurnState: traj.sqTurns[2],
      regional,
      year: 2027,
      presetLabel: "Command Economy",
    });

    // All 8 WATERFALL_KEYS rendered
    const rows = drawer.el.querySelectorAll(".es-wf-row");
    assert.equal(rows.length, WATERFALL_KEYS.length);
    assert.deepEqual(
      rows.map((r) => r.dataset.channel),
      [...WATERFALL_KEYS],
    );

    // Exact sum matches Δln(Y_pol / Y_sq)
    const sumEl = drawer.el.querySelector("[data-wf-sum]");
    assert.ok(sumEl, "has waterfall sum element");
    const expectedSum = Object.values(traj.turns[2].waterfallVsSq).reduce((a, b) => a + b, 0);
    assert.ok(sumEl.textContent.includes(Math.abs(expectedSum * 100).toFixed(2)), `sum text=${sumEl.textContent}`);

    // Top 5 winners & bottom 5 losers rendered + clickable
    const winnerBtns = drawer.el.querySelectorAll('.es-metro-row[data-group="winners"]');
    const loserBtns = drawer.el.querySelectorAll('.es-metro-row[data-group="losers"]');
    assert.equal(winnerBtns.length, 5);
    assert.equal(loserBtns.length, 5);

    loserBtns[0].click();
    assert.equal(clicked.length, 1);
    assert.equal(clicked[0].id, "19820");
    assert.match(clicked[0].name, /Detroit/);

    drawer.destroy();
  } finally {
    dom.restore();
  }
});

test("civics.js renders 3 civic columns, 6 sliders, 6 presets, live fiscal preview, Model Book, and capture-phase Escape", () => {
  const dom = installMockDom();
  try {
    const applied = [];
    const presetsPicked = [];
    let closedCount = 0;

    // Simulate core main.js bubble-phase keydown listener (Escape + map hotkeys)
    let coreEscReached = 0;
    const coreHotkeysReached = [];
    dom.window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") coreEscReached++;
      else coreHotkeysReached.push(e.key);
    });

    const modal = createCivicsModal({
      onApply: (policy, meta) => applied.push({ policy, meta }),
      onPreset: (id, policy) => presetsPicked.push({ id, policy }),
      onClose: () => closedCount++,
    });
    dom.document.body.appendChild(modal.el);

    modal.open({ tab: "civics", policy: PRESETS.status_quo.policy, turn: 3, year: 2028 });
    assert.equal(modal.isOpen, true);
    assert.equal(modal.el.hidden, false);

    // Compact "Model Book" tab label avoids header clipping (UI-1)
    assert.equal(modal.el.querySelector('.es-modal-tab[data-tab="book"]').textContent.trim(), "Model Book");

    // Scope disclaimer banner rendered
    assert.match(modal.el.textContent, /National Policy Package/);
    assert.match(modal.el.textContent, /state ownership of enterprise/);

    // 3 Civic columns with all 10 options
    const cols = modal.el.querySelectorAll(".es-civic-col");
    assert.equal(cols.length, Object.keys(CIVICS).length);
    const totalOptions = Object.values(CIVICS).reduce((n, c) => n + c.options.length, 0);
    assert.equal(modal.el.querySelectorAll(".es-civic-card").length, totalOptions);

    // 6 Sliders with baseline ticks + 6 Preset pills
    assert.equal(modal.el.querySelectorAll("input[data-slider]").length, SLIDERS.length);
    assert.equal(modal.el.querySelectorAll(".es-baseline-tick").length, SLIDERS.length);
    assert.equal(modal.el.querySelectorAll(".es-preset-pill").length, Object.keys(PRESETS).length);

    // Pick Nordic Model preset pill -> updates controls & fires onPreset
    const nordicBtn = modal.el.querySelector('[data-preset="nordic_model"]');
    nordicBtn.click();
    assert.equal(presetsPicked.length, 1);
    assert.equal(presetsPicked[0].id, "nordic_model");
    assert.equal(detectMatchingPreset(modal.getDraftPolicy()), "nordic_model");

    // Drag a slider -> switches to Custom + changes live fiscal preview
    const defBefore = modal.el.querySelector("[data-preview-deficit]").textContent;
    const laborSlider = modal.el.querySelector('input[data-slider="labor_tax"]');
    laborSlider.value = "0.18";
    laborSlider.dispatchEvent(new MockEvent("input", { bubbles: true }));
    assert.equal(detectMatchingPreset(modal.getDraftPolicy()), "custom");
    assert.equal(modal.el.querySelector("[data-custom-badge]").hidden, false);
    const defAfter = modal.el.querySelector("[data-preview-deficit]").textContent;
    assert.notEqual(defAfter, defBefore, "live fiscal deficit preview should respond to slider change");

    // Verify estimateFiscalPreview matches engine Turn-0 baseline (~5.2%) & honors explicit baselineDeficitGdp (Fable S7)
    const sqPrev = estimateFiscalPreview(PRESETS.status_quo.policy);
    assert.ok(Math.abs(sqPrev.estDeficitGdp - 0.0520248) < 1e-5, `default Turn-0 deficit=${sqPrev.estDeficitGdp}`);
    const customBasePrev = estimateFiscalPreview(PRESETS.status_quo.policy, 0.055);
    assert.ok(Math.abs(customBasePrev.estDeficitGdp - 0.055) < 1e-9);
    const cmdPrev = estimateFiscalPreview(PRESETS.command_economy.policy);
    assert.ok(cmdPrev.soeDelta > 0.05 && cmdPrev.monetizedGdp > 0);

    // Switch to Model Book tab -> renders all PARAMS_V1, accurate cited count, disclosures, and clean parameter-name equations (B2/S1/S3/S10)
    modal.el.querySelector('.es-modal-tab[data-tab="book"]').click();
    assert.equal(modal.activeTab, "book");
    assert.equal(modal.el.querySelectorAll("[data-book-channel]").length, 8);
    assert.ok(modal.el.querySelector("[data-book-disclosures]"), "renders disclosures section");
    const bookText = modal.el.textContent;
    assert.ok(!/Sugar High|hangover|zero hidden constants|1\.8\*m_over|\^0\.90/i.test(bookText), "no stale literals or loaded phrasing in Model Book");
    assert.match(bookText, /pc_shortage_elas/);
    assert.match(bookText, /mon_infl_coeff/);
    assert.match(bookText, /depr_kg \+ g_bgp/);
    const renderedParamRows = modal.el.querySelectorAll("tr[data-param-key]");
    assert.equal(renderedParamRows.length, Object.keys(PARAMS_V1).length);
    const expectedCited = Object.values(PARAMS_V1).filter((p) => p.basis === "cited").length;
    assert.equal(modal.el.querySelectorAll("tbody .es-basis-badge.cited").length, expectedCited);
    assert.ok(expectedCited >= 3);
    assert.ok(modal.el.querySelectorAll("tbody .es-basis-badge.calibrated").length >= 50);

    // Switch back, test civic radio click + Enact for Next Turn + Compare at Current Year + Restart from 2025 (Fable S6)
    modal.el.querySelector('.es-modal-tab[data-tab="civics"]').click();
    modal.el.querySelector('[data-civic-col="ownership"][data-civic-val="state_led"]').click();
    assert.equal(modal.getDraftPolicy().ownership, "state_led");
    modal.el.querySelector('[data-act="enact"]').click();
    assert.equal(modal.isOpen, false);
    assert.equal(applied.length, 1);
    assert.equal(applied[0].meta.mode, "enact");
    assert.deepEqual(validatePolicy(applied[0].policy, CIVICS, SLIDERS), []);

    // At turn > 0: "Compare at 2030" passes resetTurn: false; "Restart from 2025" passes resetTurn: true
    modal.open({ tab: "civics", policy: PRESETS.nordic_model.policy, turn: 5, year: 2030, baselineDeficitGdp: 0.052 });
    assert.match(modal.el.querySelector("[data-fiscal-preview]").textContent, /vs 2025 \(5\.2%\)/);
    modal.el.querySelector('[data-act="compare"]').click();
    assert.equal(applied.length, 2);
    assert.equal(applied[1].meta.mode, "restart");
    assert.equal(applied[1].meta.resetTurn, false);
    assert.equal(applied[1].meta.presetId, "nordic_model");

    modal.open({ tab: "civics", policy: PRESETS.tariff_wall.policy, turn: 5, year: 2030 });
    modal.el.querySelector('[data-act="restart"]').click();
    assert.equal(applied.length, 3);
    assert.equal(applied[2].meta.mode, "restart");
    assert.equal(applied[2].meta.resetTurn, true);
    assert.equal(applied[2].meta.presetId, "tariff_wall");

    // Capture-phase hotkey swallow (Fable S5): L, /, ?, ArrowLeft, +, -, Space must NOT reach core main.js while open
    modal.open({ tab: "civics", policy: PRESETS.free_market.policy, turn: 0, year: 2025 });
    for (const k of ["l", "L", "/", "?", "ArrowLeft", "+", "-", " "]) {
      const ev = new MockEvent("keydown", { key: k });
      dom.window.dispatchEvent(ev);
      assert.equal(ev.defaultPrevented, true, `modal should swallow hotkey "${k}"`);
    }
    assert.deepEqual(coreHotkeysReached, [], "swallowed hotkeys must not reach core main.js while modal is open");

    // Capture-phase Escape must close modal and block core main.js bubble listener
    const escOpen = new MockEvent("keydown", { key: "Escape" });
    dom.window.dispatchEvent(escOpen);
    assert.equal(modal.isOpen, false);
    assert.equal(escOpen.defaultPrevented, true);
    assert.equal(coreEscReached, 0, "capture-phase Escape must stop propagation before core main.js");

    // Once closed, Escape and map hotkeys reach core main.js normally
    const escClosed = new MockEvent("keydown", { key: "Escape" });
    dom.window.dispatchEvent(escClosed);
    dom.window.dispatchEvent(new MockEvent("keydown", { key: "l" }));
    assert.equal(coreEscReached, 1);
    assert.deepEqual(coreHotkeysReached, ["l"]);
    assert.ok(closedCount >= 4);

    // Custom getBookData() array with attached .disclosures (matching book.js #69) renders cleanly
    const customBook = [
      {
        id: "custom_sec",
        title: "Custom Engine Book Section",
        summary: "Injected from book.js",
        equations: ["Y = A * K^a * L^(1-a)"],
        params: [{ key: "alpha_k", ...PARAMS_V1.alpha_k }],
      },
    ];
    customBook.disclosures = [
      { id: "d1", title: "Custom Disclosure", text: "Cash disposable income only." },
    ];
    const customModal = createCivicsModal({ getBookData: () => customBook });
    customModal.open("book");
    assert.match(customModal.el.textContent, /Custom Engine Book Section/);
    assert.match(customModal.el.textContent, /Custom Disclosure/);
    assert.equal(customModal.el.querySelectorAll('tr[data-param-key="alpha_k"]').length, 1);
    customModal.destroy();

    // Fallback book structure sanity
    const fb = buildFallbackModelBook(PARAMS_V1);
    assert.ok(fb.length >= 8);

    modal.destroy();
  } finally {
    dom.restore();
  }
});

test("hud.js renders controls, ResizeObserver height sync, Back/scrubber, sparklines, Paper vs Real, lens sync, and drawer", () => {
  const dom = installMockDom();
  const prevRO = globalThis.ResizeObserver;
  const roInstances = [];
  let simulatedHeight = 128;

  globalThis.ResizeObserver = class MockResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      this.disconnected = false;
      roInstances.push(this);
    }
    observe(target) { this.observed.push(target); }
    disconnect() { this.disconnected = true; }
    trigger() { this.cb([]); }
  };

  try {
    const events = [];
    const hud = createSimHud({
      onStep: () => events.push("step"),
      onPlayToggle: () => events.push("play"),
      onReset: () => events.push("reset"),
      onSetTurn: (t) => events.push(`turn:${t}`),
      onOpenCivics: () => events.push("civics"),
      onOpenBook: () => events.push("book"),
      onLensChange: (l) => events.push(`lens:${l}`),
      onShare: () => events.push("share"),
      onClose: () => events.push("close"),
      onSelectCity: (c) => events.push(`city:${c.id}`),
    });
    hud.el.getBoundingClientRect = () => ({ width: 980, height: simulatedHeight, top: 40, left: 460, right: 1440, bottom: 40 + simulatedHeight });
    hud.mount(dom.document.body);
    assert.equal(hud.el.id, "econsim-strip");
    assert.equal(dom.document.body.classList.contains("econsim-open"), true);

    // ResizeObserver lifecycle (UI-2): observes #econsim-strip and updates --econsim-h on height wrap
    assert.equal(roInstances.length, 1);
    assert.equal(roInstances[0].observed[0], hud.el);
    assert.equal(dom.document.documentElement.style.getPropertyValue("--econsim-h"), "128px");
    simulatedHeight = 248;
    roInstances[0].trigger();
    assert.equal(dom.document.documentElement.style.getPropertyValue("--econsim-h"), "248px");

    // Graceful null / Turn 0 rendering (Back disabled at Turn 0)
    hud.update(null);
    assert.equal(hud.el.querySelectorAll(".es-card").length, 6);
    const nordicTraj = makeMockTrajectory("nordic");
    hud.update({ trajectory: nordicTraj, turn: 0, regional: null });
    assert.match(hud.el.querySelector("[data-year-badge]").textContent, /2025/);
    assert.match(hud.el.querySelector("[data-year-badge]").textContent, /Turn 0\/10/);
    assert.equal(hud.el.querySelector('[data-act="back"]').disabled, true);

    // Alias-only turn state (shortageIndex, todayMedPaper, inflation, turnReport) renders cleanly
    hud.update({
      turnState: {
        turn: 1, year: 2026, gdp: 30e12, gdpHat: 0.98, gdpPerHourHat: 0.99, totalHoursHat: 0.99,
        todayMed: 0.92, todayMedPaper: 1.01, todayQ1: 0.95, tomorrow: 0.91,
        tomorrowParts: { potentialOutput: 0.99, debtFactor: 0.96, stabilityFactor: 0.95 },
        inflation: 0.068, debtGdp: 1.09, deficitGdp: 0.088, shortageIndex: 0.04,
        waterfallVsSq: { tech: 0, ownership: -0.01, prices: -0.01, trade: 0, privateCap: 0, publicCap: 0, labor: 0, demand: 0 },
        pipeline: [], turnReport: ["Alias turn report line 1"],
      },
      sqTurnState: makeTurnState(1),
      turn: 1,
      presetId: "state_socialism",
    });
    assert.ok(hud.el.querySelector("[data-paper-split]"), "Paper vs Real split triggers from shortageIndex alias");
    assert.match(hud.el.querySelector("[data-report]").textContent, /Alias turn report line 1/);

    // Nordic trajectory (zero shortage -> NO Paper vs Real split)
    const nordicReg = makeMockRegional(0);
    hud.update({ trajectory: nordicTraj, turn: 2, regional: nordicReg, activeLens: "prosperity", playing: false });

    assert.match(hud.el.querySelector("[data-regime-name]").textContent, /Nordic Model/);
    assert.match(hud.el.querySelector("[data-year-badge]").textContent, /2025.*2027/);
    assert.equal(hud.el.querySelector('[data-act="back"]').disabled, false);
    assert.equal(hud.el.querySelector("[data-turn-scrubber]").value, "2");
    assert.equal(hud.el.querySelector("[data-paper-split]"), null, "no Paper/Real split when shortage <= 0.005");
    assert.match(hud.el.querySelector('[data-card="gdp"]').textContent, /GDP\/hr/);
    assert.match(hud.el.querySelector('[data-card="gdp"]').textContent, /Hours/);
    assert.match(hud.el.querySelector('[data-card="today"]').textContent, /Bottom 20%/);
    assert.ok(hud.el.querySelector("[data-tmrw-pot]"));
    assert.ok(hud.el.querySelector("[data-tmrw-debt]"));
    assert.ok(hud.el.querySelector("[data-tmrw-stab]"));
    assert.equal(hud.el.querySelectorAll(".es-spark").length, 6);
    assert.equal(hud.el.querySelectorAll(".es-report-list li").length, 3);
    assert.match(hud.el.querySelector("[data-pipeline]").textContent, /Infrastructure buildout: 4 turns/);

    // Command trajectory (shortage = 0.24 > 0.005 -> Paper vs Shortage-Adjusted split + danger alert!)
    const cmdTraj = makeMockTrajectory("command");
    const cmdReg = makeMockRegional(0.24);
    hud.update({ trajectory: cmdTraj, turn: 2, regional: cmdReg, activeLens: "shortage", playing: true });

    assert.ok(hud.el.querySelector("[data-paper-split]"), "Paper vs Real split shown when shortage > 0.005");
    assert.match(hud.el.querySelector('[data-card="today"]').textContent, /Paper/);
    assert.match(hud.el.querySelector('[data-card="today"]').textContent, /Real/);
    assert.equal(hud.el.querySelector('[data-card="shortage"]').classList.contains("es-card-danger"), true);
    assert.match(hud.el.querySelector('[data-card="inflation"]').textContent, /Official/);
    assert.equal(hud.el.querySelector('[data-act="play"]').textContent, "Pause");

    // Lens sync contract (#70 / Fable S5): setLens("sim-prosperity") maps alias; setLens(null) clears all lit pills
    hud.setLens("sim-prosperity");
    assert.equal(hud.activeLens, "prosperity");
    assert.equal(hud.el.querySelector('[data-lens="prosperity"]').classList.contains("active"), true);
    hud.setLens(null);
    assert.equal(hud.activeLens, null);
    for (const pill of hud.el.querySelectorAll(".es-lens-pill")) {
      assert.equal(pill.classList.contains("active"), false);
      assert.equal(pill.getAttribute("aria-pressed"), "false");
    }

    // Control wiring + −1 Yr Back + Turn scrubber + Lens switcher + Waterfall drawer + Metro click
    hud.el.querySelector('[data-act="back"]').click();
    const scrubber = hud.el.querySelector("[data-turn-scrubber]");
    scrubber.value = "7";
    scrubber.dispatchEvent(new MockEvent("input", { bubbles: true }));
    hud.el.querySelector('[data-act="step"]').click();
    hud.el.querySelector('[data-act="play"]').click();
    hud.el.querySelector('[data-act="reset"]').click();
    hud.el.querySelector('[data-act="civics"]').click();
    hud.el.querySelector('[data-act="book"]').click();
    hud.el.querySelector('[data-lens="trade_exposure"]').click();
    hud.el.querySelector('[data-act="share"]').click();
    hud.el.querySelector('[data-act="drawer"]').click();
    assert.equal(hud.isDrawerOpen, true);
    assert.equal(hud.drawer.el.hidden, false);
    hud.drawer.el.querySelector('.es-metro-row[data-group="winners"]').click();
    hud.el.querySelector('[data-act="close"]').click();

    assert.deepEqual(events, [
      "turn:1", "turn:7", "step", "play", "reset", "civics", "book",
      "lens:trade_exposure", "share", "city:47900", "close",
    ]);

    hud.destroy();
    assert.equal(roInstances[0].disconnected, true, "ResizeObserver must disconnect on destroy");
    assert.equal(dom.document.body.classList.contains("econsim-open"), false);
  } finally {
    globalThis.ResizeObserver = prevRO;
    dom.restore();
  }
});

test("econsim.css respects dock CSS variables, container queries, modal tab layout, and pure LF across UI shell files", () => {
  const css = fs.readFileSync(path.join(ROOT, "web/css/econsim.css"), "utf8");
  assert.ok(css.includes("#econsim-strip"), "defines #econsim-strip");
  assert.ok(css.includes("var(--dock-left, 0px)"), "respects --dock-left");
  assert.ok(css.includes("var(--dock-right, 0px)"), "respects --dock-right");
  assert.ok(css.includes("container-type: inline-size"), "enables container queries on #econsim-strip (UI-3)");
  assert.ok(css.includes("@container (max-width: 1180px)"), "reflows narrowed docked strip to 3x2 cards (UI-3)");
  assert.ok(css.includes("body.dock-open .es-metrics-grid"), "reflows metrics grid beside open dock (UI-3)");
  assert.ok(css.includes("#econsim-modal"), "defines #econsim-modal");

  const owned = [
    "web/js/ext/econSim/brand.js",
    "web/css/econsim.css",
    "web/js/ext/econSim/civics.js",
    "web/js/ext/econSim/waterfall.js",
    "web/js/ext/econSim/hud.js",
    "tests/js/ui_shell.test.js",
  ];
  for (const rel of owned) {
    const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.equal(raw.includes("\r\n"), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
