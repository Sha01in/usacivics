import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildBaseline } from "../../web/js/sim/baseline.js";
import {
  PARAMS_V3,
  PRESETS,
  FEDERALISM_SCENARIOS,
  MODEL_BOOK_DIALS,
  withOverrides,
} from "../../web/js/sim/params.js";
import {
  computeSensitivity,
  evaluateBenchmarks,
  STRESS_BUNDLES,
  SENSITIVITY_METRICS,
} from "../../web/js/sim/sensitivity.js";
import {
  createRobustnessPanel,
  computeProvenanceCounts,
  formatHeadlineVerdict,
} from "../../web/js/ext/econSim/robustness.js";
import { createModelBookDials } from "../../web/js/ext/econSim/dials.js";
import { createCivicsModal } from "../../web/js/ext/econSim/civics.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

const BASELINE = buildBaseline({
  nation: readJson("web/data/nation.json"),
  states: readJson("web/data/states.json"),
  cities: readJson("web/data/cities.json"),
  counties: readJson("web/data/counties.json"),
  trade: readJson("web/data/trade.json"),
  world: readJson("web/data/world.json"),
  macro: readJson("web/data/macro_baseline.json"),
});

// ---------------------------------------------------------------------------
// Minimal DOM harness (matching ui_shell.test.js conventions, plus <details>)
// ---------------------------------------------------------------------------
const VOID_TAGS = new Set(["input", "br", "hr", "img", "meta", "link"]);

function decodeHtml(str) {
  return String(str)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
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

  get open() { return this._attrs.has("open"); }
  set open(v) {
    if (v) this._attrs.set("open", "");
    else this._attrs.delete("open");
  }

  // Non-Array HTMLCollection-like children accessor (real-DOM guardrail)
  get children() {
    const els = this.childNodes.filter((n) => n.nodeType === 1);
    const coll = { length: els.length, [Symbol.iterator]: () => els[Symbol.iterator]() };
    for (let i = 0; i < els.length; i++) coll[i] = els[i];
    return coll;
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
    for (let i = path.length - 1; i >= 0; i--) {
      if (ev._stopped) break;
      invokeListeners(path[i], ev, true);
    }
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
    activeElement: null,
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
// 1. Robustness Panel: 4 range bars, honest sign holds vs flips, zero forbidden words,
//    <details> benchmark 6/6 & forced-miss 5/6 honesty, live PARAMS_V3 provenance
// ---------------------------------------------------------------------------
test("robustness.js renders 4 OAT range bars, honest sign-holds vs flips-under verdicts, zero validated/halved copy, <details> benchmark 6/6 & forced-miss 5/6, and live basis counts", () => {
  const dom = installMockDom();
  try {
    const appliedBundles = [];
    const panel = createRobustnessPanel({
      onApplyBundle: (ov, id) => appliedBundles.push({ ov, id }),
    });
    dom.document.body.appendChild(panel.el);

    const cmSens = computeSensitivity(BASELINE, "command_economy", { turn: 10 });
    const fullBench = evaluateBenchmarks(BASELINE);

    panel.render({ sensitivity: cmSens, benchmarks: fullBench }, { params: PARAMS_V3 });

    // Section A: 4 headline range bars with gold default marker ticks
    const rows = panel.el.querySelectorAll("[data-rob-row]");
    assert.equal(rows.length, 4);
    assert.deepEqual(rows.map((r) => r.dataset.robRow), [...SENSITIVITY_METRICS]);
    assert.equal(panel.el.querySelectorAll("[data-rob-bar]").length, 4);
    assert.equal(panel.el.querySelectorAll("[data-rob-base-tick]").length, 4);

    // Fable S1: Command economy has 3 inert national dials (ft, fp, ai -> 22 active endpoints)
    // and must NEVER inflate active counts to 28/28
    const cmInertCount = cmSens.dials.filter((d) => d.skipped).length;
    const cmActiveEndpoints = (MODEL_BOOK_DIALS.length - cmInertCount) * 2;
    assert.ok(cmInertCount >= 3, `expected >= 3 inert dials on national command_economy, got ${cmInertCount}`);
    const expectedCmVerdict = `sign holds ${cmActiveEndpoints}/${cmActiveEndpoints} active (${cmInertCount} dials inert)`;
    for (const metricKey of SENSITIVITY_METRICS) {
      const verdictEl = panel.el.querySelector(`[data-rob-verdict="${metricKey}"]`);
      assert.ok(verdictEl, `verdict element for ${metricKey}`);
      assert.equal(verdictEl.textContent, expectedCmVerdict);
      assert.equal(verdictEl.classList.contains("is-holds"), true);
    }

    // Scope subtitle (without state overrides)
    const scopeEl = panel.el.querySelector("[data-rob-scope]");
    assert.equal(
      scopeEl.textContent,
      "One-at-a-time across registered dial bounds; not a confidence interval.",
    );

    // Zero forbidden words ("validated" / "halved") anywhere in UI prose
    const fullText = panel.el.textContent;
    assert.equal(/\bvalidated\b/i.test(fullText), false, "must never use the word 'validated'");
    assert.equal(/\bhalved\b/i.test(fullText), false, "must never use the word 'halved'");

    // Section B: Both stress chips read from STRESS_BUNDLES & fire onApplyBundle
    const leftChip = panel.el.querySelector('[data-stress-bundle="skeptical_left"]');
    const supplyChip = panel.el.querySelector('[data-stress-bundle="skeptical_supply"]');
    assert.ok(leftChip && leftChip.textContent.includes("Low-Distortion / High-Public Bound"));
    assert.ok(supplyChip && supplyChip.textContent.includes("High-Elasticity / Supply Bound"));
    leftChip.click();
    supplyChip.click();
    assert.equal(appliedBundles.length, 2);
    assert.equal(appliedBundles[0].id, "skeptical_left");
    assert.deepEqual(appliedBundles[0].ov, STRESS_BUNDLES.skeptical_left.overrides);
    assert.equal(appliedBundles[1].id, "skeptical_supply");
    assert.deepEqual(appliedBundles[1].ov, STRESS_BUNDLES.skeptical_supply.overrides);

    // Section C: Collapsed <details> Empirical Benchmark Comparison (6 of 6, no custom suffix at default PARAMS_V3)
    const detailsEl = panel.el.querySelector("[data-rob-benchmarks]");
    assert.ok(detailsEl && detailsEl.tagName === "DETAILS");
    assert.equal(detailsEl.open, false, "benchmark <details> starts collapsed");
    const summaryEl = panel.el.querySelector("[data-rob-bench-summary]");
    assert.match(summaryEl.textContent, /Empirical Benchmark Comparison \u2014 6 of 6 inside reference corridor$/);
    assert.equal(summaryEl.textContent.includes("(with custom rules)"), false);
    const benchRows = panel.el.querySelectorAll("[data-benchmark-id]");
    assert.equal(benchRows.length, 6);
    assert.equal(panel.el.querySelectorAll(".es-rob-check.is-pass").length, 6);
    assert.equal(panel.el.querySelectorAll(".es-rob-check.is-miss").length, 0);

    // Table headers match spec: Episode, Simulated, Reference Corridor, Source, Check
    const headers = panel.el.querySelectorAll("[data-rob-bench-table] thead th").map((th) => th.textContent.trim());
    assert.deepEqual(headers, ["Episode", "Simulated", "Reference Corridor", "Source", "Check"]);

    // Live provenance footer: 3 cited · 139 calibrated · 55 assumption (197 scalars)
    const provEl = panel.el.querySelector("[data-rob-provenance]");
    assert.match(provEl.textContent, /3 cited \u00b7 139 calibrated \u00b7 55 assumption/);
    assert.match(provEl.textContent, /\(197 scalars\)/);

    // Forced-miss benchmark honesty (5 of 6): NEVER hides miss, renders ✗ and updates header live
    const forcedMissBench = {
      ...fullBench,
      items: fullBench.items.map((it, idx) => (idx === 2 ? { ...it, insideCorridor: false } : it)),
    };
    // Also test honest sign flip + hasStateOverrides scope note
    const flipSens = {
      ...cmSens,
      hasStateOverrides: true,
      metrics: {
        ...cmSens.metrics,
        tomorrowVsSq: {
          min: -0.025,
          max: 0.018,
          base: -0.004,
          signHolds: false,
          holdsCount: 26,
          totalEndpoints: 28,
          flippedBy: [
            { code: "pc", key: "pub_cap_elas", label: "Public Capital Output Elasticity", bound: "max", value: 0.018 },
            { code: "ls", key: "labor_supply_total", label: "Labor Supply Elasticity", bound: "min", value: 0.009 },
          ],
        },
      },
    };
    const customCitedParams = withOverrides({ debt_yield_slope: 0.040 }, PARAMS_V3);
    panel.render({ sensitivity: flipSens, benchmarks: forcedMissBench }, { params: customCitedParams });

    const flipVerdictEl = panel.el.querySelector('[data-rob-verdict="tomorrowVsSq"]');
    assert.equal(flipVerdictEl.classList.contains("is-flips"), true);
    assert.equal(flipVerdictEl.classList.contains("is-holds"), false);
    assert.match(flipVerdictEl.textContent, /^flips under: Public Capital Output Elasticity \u2191, Labor Supply Elasticity \u2193$/);

    // State overrides scope addendum
    assert.equal(
      panel.el.querySelector("[data-rob-scope]").textContent,
      "One-at-a-time across registered dial bounds; not a confidence interval. National aggregates shown; state overrides held fixed.",
    );

    // Forced-miss 5 of 6 shown honestly with all 6 rows, 1 ✗, and Fable B4 "(with custom rules)" header
    assert.match(
      panel.el.querySelector("[data-rob-bench-summary]").textContent,
      /Empirical Benchmark Comparison \u2014 5 of 6 inside reference corridor \(with custom rules\)/,
    );
    assert.equal(panel.el.querySelectorAll("[data-benchmark-id]").length, 6, "forced miss must not be hidden");
    assert.equal(panel.el.querySelectorAll(".es-rob-check.is-pass").length, 5);
    assert.equal(panel.el.querySelectorAll(".es-rob-check.is-miss").length, 1);
    assert.equal(panel.el.querySelector(".es-rob-check.is-miss").textContent, "\u2717");

    // Cited override drops cited 3 -> 2 and shows 1 custom
    const provAfter = panel.el.querySelector("[data-rob-provenance]").textContent;
    assert.match(provAfter, /2 cited \u00b7 139 calibrated \u00b7 55 assumption \u00b7 1 custom/);

    // Fable S1: tariff_wall reports k/n active (m dials inert) — e.g. 12/12 active (8 dials inert)
    const twSens = computeSensitivity(BASELINE, "tariff_wall", { turn: 10 });
    panel.render({ sensitivity: twSens, benchmarks: fullBench }, { params: PARAMS_V3 });
    const twInert = twSens.dials.filter((d) => d.skipped).length;
    const twActive = (MODEL_BOOK_DIALS.length - twInert) * 2;
    assert.equal(twInert, 8, "tariff_wall has 8 inert dials");
    assert.equal(twActive, 12, "tariff_wall has 12 active endpoints");
    assert.equal(
      panel.el.querySelector('[data-rob-verdict="gdpVsSq"]').textContent,
      "sign holds 12/12 active (8 dials inert)",
    );

    // Pure helper checks (activeEndpoints / inertDialCount variants + defensive zero-cross + overrides-only provenance)
    assert.equal(
      formatHeadlineVerdict("gdpVsSq", {
        min: 0.02, max: 0.08, base: 0.05, signHolds: true, holdsCount: 28, activeEndpoints: 28, inertDialCount: 0, totalEndpoints: 28, flippedBy: [],
      }).text,
      "sign holds 28/28 active",
    );
    assert.equal(
      formatHeadlineVerdict("gdpVsSq", {
        min: 0.02, max: 0.08, base: 0.05, signHolds: true, holdsCount: 26, activeEndpoints: 26, inertDialCount: 1, totalEndpoints: 28, flippedBy: [],
      }).text,
      "sign holds 26/26 active (1 dial inert)",
    );
    assert.equal(
      formatHeadlineVerdict("gdpVsSq", {
        min: 0, max: 0, base: 0, signHolds: true, holdsCount: 0, activeEndpoints: 0, inertDialCount: 14, totalEndpoints: 28, flippedBy: [],
      }).text,
      "0/0 active (14 dials inert)",
    );
    const defFlip = formatHeadlineVerdict("gdpVsSq", { min: -0.02, max: 0.03, base: 0.01, signHolds: true, flippedBy: [] });
    assert.equal(defFlip.holds, false);
    assert.match(defFlip.text, /^flips under:/);

    const ovCounts = computeProvenanceCounts(PARAMS_V3, { debt_yield_slope: 0.045 });
    assert.equal(ovCounts.cited, 2);
    assert.equal(ovCounts.custom, 1);
    assert.equal(ovCounts.total, 197);

    // Real engine flip check: nordic_model Tomorrow flips across dial bounds? Verify verdict matches acc.signHolds!
    const ndSens = computeSensitivity(BASELINE, "nordic_model", { turn: 10 });
    panel.render({ sensitivity: ndSens, benchmarks: fullBench }, { params: PARAMS_V3 });
    for (const metricKey of SENSITIVITY_METRICS) {
      const acc = ndSens.metrics[metricKey];
      const vText = panel.el.querySelector(`[data-rob-verdict="${metricKey}"]`).textContent;
      if (acc.signHolds) {
        assert.match(vText, /^sign holds \d+\/\d+ active( \(\d+ dials? inert\))?$/);
      } else {
        assert.match(vText, /^flips under:/);
      }
    }

    // Fable B4 live custom rules check: skeptical_supply pushes benchmarks out of corridor & labels "(with custom rules)"
    const supplyParams = withOverrides(STRESS_BUNDLES.skeptical_supply.overrides, PARAMS_V3);
    const supplyBench = evaluateBenchmarks(BASELINE, { params: supplyParams });
    panel.render({ sensitivity: cmSens, benchmarks: supplyBench }, { params: supplyParams });
    assert.ok(supplyBench.insideCount < 6, `expected skeptical_supply benchmarks < 6/6, got ${supplyBench.insideCount}`);
    assert.match(
      panel.el.querySelector("[data-rob-bench-summary]").textContent,
      new RegExp(`Empirical Benchmark Comparison \u2014 ${supplyBench.insideCount} of 6 inside reference corridor \\(with custom rules\\)`),
    );

    assert.equal(/\bvalidated\b/i.test(panel.el.textContent), false);
    assert.equal(/\bhalved\b/i.test(panel.el.textContent), false);

    panel.destroy();
  } finally {
    dom.restore();
  }
});

// ---------------------------------------------------------------------------
// 2. dials.js: applyDraftBundle for both stress bundles + per-dial tornado lines
// ---------------------------------------------------------------------------
test("dials.js applyDraftBundle populates all 14 drafts for skeptical_left and skeptical_supply, and setSensitivity renders tornado lines across all 14 rows", () => {
  const dom = installMockDom();
  try {
    const appliedCalls = [];
    const dials = createModelBookDials({
      onApplyRules: (overrides, meta) => appliedCalls.push({ overrides, meta }),
    });
    dom.document.body.appendChild(dials.el);

    // Initially all 14 tornado slots exist and are hidden
    const tornadoSlots = dials.el.querySelectorAll("[data-dial-tornado]");
    assert.equal(tornadoSlots.length, 14);
    for (const slot of tornadoSlots) assert.equal(slot.hidden, true);

    // Apply skeptical_left into drafts -> all 14 dials modified in draft, 0 committed, Apply enabled
    const leftDraft = dials.applyDraftBundle(STRESS_BUNDLES.skeptical_left.overrides);
    assert.equal(Object.keys(leftDraft).length, 14);
    assert.equal(dials.getModifiedCount(), 14);
    assert.deepEqual(dials.getCommittedOverrides(), {});
    assert.equal(dials.hasPendingChanges(), true);
    assert.equal(appliedCalls.length, 0, "applyDraftBundle must stay in draft until Apply is clicked");
    assert.equal(dials.el.querySelector("[data-dials-badge]").hidden, false);
    assert.equal(dials.el.querySelector("[data-dials-badge]").textContent, "Custom Rules (14)");
    assert.equal(dials.el.querySelector('[data-dials-act="apply"]').disabled, false);

    for (const dial of MODEL_BOOK_DIALS) {
      assert.equal(
        dials.el.querySelector(`[data-dial-row="${dial.key}"]`).classList.contains("es-dial-modified"),
        true,
      );
      assert.equal(
        Math.abs(leftDraft[dial.key] - STRESS_BUNDLES.skeptical_left.overrides[dial.key]) < 1e-12,
        true,
        `skeptical_left draft mismatch on ${dial.key}`,
      );
    }

    // Clicking Apply commits canonical skeptical_left rulesSig
    dials.el.querySelector('[data-dials-act="apply"]').click();
    assert.equal(appliedCalls.length, 1);
    assert.equal(appliedCalls[0].meta.modifiedCount, 14);
    assert.equal(appliedCalls[0].meta.rulesSig, STRESS_BUNDLES.skeptical_left.rulesSig);
    assert.equal(dials.hasPendingChanges(), false);

    // Apply skeptical_supply into drafts -> all 14 dials flip cleanly in draft, Apply re-enables
    const supplyDraft = dials.applyDraftBundle(STRESS_BUNDLES.skeptical_supply.overrides);
    assert.equal(Object.keys(supplyDraft).length, 14);
    assert.equal(dials.hasPendingChanges(), true);
    assert.equal(dials.el.querySelector('[data-dials-act="apply"]').disabled, false);
    for (const dial of MODEL_BOOK_DIALS) {
      assert.equal(
        Math.abs(supplyDraft[dial.key] - STRESS_BUNDLES.skeptical_supply.overrides[dial.key]) < 1e-12,
        true,
        `skeptical_supply draft mismatch on ${dial.key}`,
      );
    }
    dials.el.querySelector('[data-dials-act="apply"]').click();
    assert.equal(appliedCalls.length, 2);
    assert.equal(appliedCalls[1].meta.modifiedCount, 14);
    assert.equal(appliedCalls[1].meta.rulesSig, STRESS_BUNDLES.skeptical_supply.rulesSig);

    // setSensitivity populates all 14 tornado lines: active dials show GDP vs SQ range, skipped dials show honest note
    const cmSens = computeSensitivity(BASELINE, "command_economy", { turn: 10 });
    dials.setSensitivity(cmSens);
    let activeCount = 0;
    let skippedCount = 0;
    for (const dial of MODEL_BOOK_DIALS) {
      const tEl = dials.el.querySelector(`[data-dial-tornado="${dial.key}"]`);
      assert.equal(tEl.hidden, false, `tornado line visible for ${dial.key}`);
      const entry = cmSens.byDialCode[dial.code];
      if (entry.skipped) {
        skippedCount++;
        assert.equal(tEl.classList.contains("is-skipped"), true);
        assert.equal(tEl.textContent, "No incidence on current regime/shock");
      } else {
        activeCount++;
        assert.equal(tEl.classList.contains("is-active"), true);
        assert.match(tEl.textContent, /^GDP vs SQ across dial range: .+\u2192.+$/);
      }
    }
    assert.ok(activeCount >= 10, `expected >= 10 active tornado dials on command_economy, got ${activeCount}`);
    assert.ok(skippedCount >= 3, `expected >= 3 skipped dials (ft, fp, ai) on national command_economy, got ${skippedCount}`);

    // Federalism run marks ft/fp with honest interstate-reallocation notice
    const fedSens = computeSensitivity(BASELINE, "status_quo", {
      turn: 10,
      stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
    });
    dials.setSensitivity(fedSens);
    assert.match(
      dials.el.querySelector('[data-dial-tornado="fed_cap_tax_elas"]').textContent,
      /No national incidence.*overridden states/i,
    );

    // setSensitivity(null) hides all 14 tornado lines cleanly
    dials.setSensitivity(null);
    for (const dial of MODEL_BOOK_DIALS) {
      assert.equal(dials.el.querySelector(`[data-dial-tornado="${dial.key}"]`).hidden, true);
    }

    dials.destroy();
  } finally {
    dom.restore();
  }
});

// ---------------------------------------------------------------------------
// 3. civics.js: Model Book mount, lazy onRequestSensitivity, stress chip -> Apply flow,
//    and backward compatibility when onRequestSensitivity is omitted
// ---------------------------------------------------------------------------
test("civics.js mounts robustness panel at top of Model Book, triggers onRequestSensitivity lazily ONLY when Model Book is open, and wires stress chips end-to-end", () => {
  const dom = installMockDom();
  try {
    const sensCalls = [];
    const rulesApplied = [];
    const fullBench = evaluateBenchmarks(BASELINE);

    const modal = createCivicsModal({
      onApplyRules: (overrides, meta) => rulesApplied.push({ overrides, meta }),
      onRequestSensitivity: (ctx) => {
        sensCalls.push(ctx);
        return {
          sensitivity: computeSensitivity(BASELINE, "command_economy", {
            turn: ctx.turn || 10,
            params: ctx.params,
            shock: ctx.shock,
            stateOverrides: ctx.stateOverrides,
          }),
          benchmarks: fullBench,
        };
      },
    });
    dom.document.body.appendChild(modal.el);

    // 0 calls before opening modal
    assert.equal(sensCalls.length, 0);

    // Open on Civics tab -> still 0 calls
    modal.open({ tab: "civics", policy: PRESETS.command_economy.policy, turn: 10, year: 2035 });
    assert.equal(sensCalls.length, 0, "opening Civics tab must NOT call onRequestSensitivity");

    // Fable N5: changing the Civics shock picker without committing updates draftShock only,
    // NEVER leaking an un-applied draft shock into Model Book sensitivity
    const shockSel = modal.el.querySelector("[data-shock-select]");
    assert.ok(shockSel);
    shockSel.value = "energy_shock";
    shockSel.dispatchEvent(new MockEvent("change", { bubbles: true }));
    assert.equal(modal.getDraftShock().id, "energy_shock");

    // Switch to States tab -> verify QA N1 honest AK/HI wording (0 "simulated jointly")
    modal.el.querySelector('.es-modal-tab[data-tab="states"]').click();
    const statesText = modal.el.querySelector("[data-modal-body]").textContent;
    assert.ok(statesText.includes("Alaska & Hawaii are modeled off-map (read-only)."), "QA N1 updated AK/HI copy");
    assert.equal(/simulated jointly/i.test(statesText), false, "QA N1 zero stale 'simulated jointly' copy");

    // Update turn/policy while NOT on Model Book -> still 0 calls!
    modal.setTurn(8, 2033);
    modal.setPolicy(PRESETS.nordic_model.policy, "nordic_model");
    assert.equal(sensCalls.length, 0, "changes while Model Book tab is hidden must NOT call onRequestSensitivity");

    // Click Model Book tab -> EXACTLY 1 lazy call, receiving COMMITTED shock ("none"), NOT un-applied draft ("energy_shock")!
    modal.el.querySelector('.es-modal-tab[data-tab="book"]').click();
    assert.equal(modal.activeTab, "book");
    assert.equal(sensCalls.length, 1, "opening Model Book tab calls onRequestSensitivity once");
    assert.equal(sensCalls[0].turn, 8);
    assert.equal(sensCalls[0].shock.id, "none", "Fable N5: sensitivity receives committed shock, not un-applied draft");

    // Committing a shock via setShock() while Model Book is visible updates committed shock and refreshes sensitivity
    modal.setShock({ id: "ai_boom", onset: 2 });
    assert.equal(sensCalls.length, 2);
    assert.equal(sensCalls[1].shock.id, "ai_boom");

    // Robustness panel is mounted ABOVE the 14 dials (NO 4th tab!)
    assert.equal(modal.el.querySelectorAll(".es-modal-tab").length, 3, "strictly 3 modal tabs (no 4th tab)");
    const robEl = modal.el.querySelector("[data-robustness-panel]");
    const dialsEl = modal.el.querySelector("[data-dials-sec]");
    assert.ok(robEl && dialsEl);
    const bodyText = modal.el.querySelector("[data-modal-body]").textContent;
    assert.ok(
      bodyText.indexOf("Robustness & Sensitivity") < bodyText.indexOf("Tweakable Rules"),
      "Robustness panel must appear above Tweakable Rules dials",
    );
    assert.equal(/\bvalidated\b/i.test(bodyText), false, "zero 'validated' text in Model Book");
    assert.equal(/\bhalved\b/i.test(bodyText), false, "zero 'halved' text in Model Book");

    // Tornado lines populated on all 14 dial rows inside Model Book
    const visibleTornados = modal.el.querySelectorAll("[data-dial-tornado]").filter((n) => !n.hidden);
    assert.equal(visibleTornados.length, 14);

    // Clicking already-active Model Book tab does not spuriously double-trigger
    modal.el.querySelector('.es-modal-tab[data-tab="book"]').click();
    assert.equal(sensCalls.length, 2);

    // Changing turn/shock/rules while Model Book IS visible re-triggers sensitivity lazily
    modal.setTurn(10, 2035);
    assert.equal(sensCalls.length, 3);
    assert.equal(sensCalls[2].turn, 10);

    // Clicking a stress chip populates all 14 dial drafts -> clicking Apply commits Custom Rules (14) & refreshes sensitivity
    modal.el.querySelector('[data-stress-bundle="skeptical_left"]').click();
    assert.equal(modal.dials.getModifiedCount(), 14);
    assert.equal(rulesApplied.length, 0, "stress chip must only set drafts, not commit immediately");
    modal.el.querySelector('[data-dials-act="apply"]').click();
    assert.equal(rulesApplied.length, 1);
    assert.equal(rulesApplied[0].meta.modifiedCount, 14);
    assert.equal(rulesApplied[0].meta.rulesSig, STRESS_BUNDLES.skeptical_left.rulesSig);
    assert.equal(modal.el.querySelector("[data-modal-rules-badge]").textContent, "Custom Rules (14)");
    assert.equal(sensCalls.length, 4, "applying rules while Model Book is visible refreshes sensitivity once");
    assert.match(
      modal.el.querySelector("[data-rob-provenance]").textContent,
      /2 cited .* 14 custom/,
    );
    assert.match(
      modal.el.querySelector("[data-rob-bench-summary]").textContent,
      /\(with custom rules\)/,
    );

    // Closing modal stops sensitivity triggers on subsequent updates
    modal.close();
    modal.setTurn(5, 2030);
    modal.setOverrides({});
    assert.equal(sensCalls.length, 4, "closed modal must never call onRequestSensitivity");

    modal.destroy();

    // Backward compatibility: omitting onRequestSensitivity works cleanly with zero errors
    const legacyModal = createCivicsModal({});
    dom.document.body.appendChild(legacyModal.el);
    legacyModal.open({ tab: "book", policy: PRESETS.status_quo.policy, turn: 0, year: 2025 });
    assert.ok(legacyModal.el.querySelector("[data-robustness-panel]"));
    assert.ok(legacyModal.el.querySelector('[data-stress-bundle="skeptical_left"]'));
    assert.match(
      legacyModal.el.querySelector("[data-rob-provenance]").textContent,
      /3 cited \u00b7 139 calibrated \u00b7 55 assumption/,
    );
    legacyModal.destroy();
  } finally {
    dom.restore();
  }
});

// ---------------------------------------------------------------------------
// 4. CSS contracts (dvh, <=700px 3-tab mobile modal, robustness & tornado rules) & pure LF
// ---------------------------------------------------------------------------
test("econsim.css covers robustness panel, tornado lines, dvh modal height, <=700px 3-tab mobile polish, and all owned Wave 1D files use pure LF", () => {
  const css = fs.readFileSync(path.join(ROOT, "web/css/econsim.css"), "utf8");
  assert.ok(css.includes("max-height: 92dvh"), "upgrades .es-modal-card to 92dvh");
  assert.ok(css.includes("height: 100dvh"), "full-bleed 100dvh mobile modal");
  assert.ok(css.includes("@media (max-width: 700px)"), "adds 700px mobile modal breakpoint");
  assert.ok(css.includes("grid-template-columns: repeat(3, minmax(0, 1fr))"), "3-column mobile modal tab header");
  assert.ok(css.includes("min-height: 44px"), "44px mobile tab & touch targets");
  assert.ok(css.includes(".es-robustness"), "styles .es-robustness panel");
  assert.ok(css.includes(".es-rob-bar-track"), "styles OAT range bars");
  assert.ok(css.includes(".es-rob-base-tick"), "styles gold default marker tick");
  assert.ok(css.includes(".es-stress-chip"), "styles adversarial stress chips");
  assert.ok(css.includes(".es-rob-benchmarks"), "styles <details> empirical benchmark table");
  assert.ok(css.includes(".es-dial-tornado"), "styles per-dial 1-line tornado range");

  // QA S1: <= 700px block wraps .es-modal-actions so 4-button Civics footer never overflows 390px
  const mobileBlockIdx = css.indexOf("@media (max-width: 700px)");
  assert.ok(mobileBlockIdx >= 0);
  const mobileBlock = css.slice(mobileBlockIdx);
  assert.match(
    mobileBlock,
    /\.es-modal-actions\s*\{[^}]*flex-wrap:\s*wrap/s,
    "QA S1: .es-modal-actions must wrap inside @media (max-width: 700px)",
  );

  // QA N1: zero stale "simulated jointly" copy in civics.js
  const civicsSrc = fs.readFileSync(path.join(ROOT, "web/js/ext/econSim/civics.js"), "utf8");
  assert.equal(/simulated jointly/i.test(civicsSrc), false, "QA N1: civics.js must not contain stale 'simulated jointly'");

  const ownedFiles = [
    "web/js/ext/econSim/robustness.js",
    "web/js/ext/econSim/dials.js",
    "web/js/ext/econSim/civics.js",
    "web/css/econsim.css",
    "tests/js/v10_robustness.test.js",
  ];
  for (const rel of ownedFiles) {
    const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.equal(raw.includes("\r\n"), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
