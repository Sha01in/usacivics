import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildBaseline } from "../../web/js/sim/baseline.js";
import { run } from "../../web/js/sim/engine.js";
import { projectTurn } from "../../web/js/sim/regional.js";
import { getPresetPolicy } from "../../web/js/sim/presets.js";
import { PARAMS_V3, PRESETS_V1_FROZEN, PRESETS_V2_FROZEN } from "../../web/js/sim/params.js";
import { encodeSimHash } from "../../web/js/sim/codec.js";
import { SHAPLEY_PILLARS } from "../../web/js/sim/types.js";
import { createEmitter, createHashState } from "../../web/js/app/api.js";
import { composeImage } from "../../web/js/app/share.js";
import { createSimView } from "../../web/js/ext/econSim/projection.js";
import { createSimSession } from "../../web/js/ext/econSim/session.js";
import econSimExt, { install as installEconSim } from "../../web/js/ext/econSim/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const DATA_DIR = path.join(ROOT, "web", "data");

function loadJson(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${name}.json`), "utf8"));
}

const RAW_DATA = {
  nation: loadJson("nation"),
  states: loadJson("states"),
  cities: loadJson("cities"),
  trade: loadJson("trade"),
  world: loadJson("world"),
  districts: loadJson("districts"),
  macro: loadJson("macro_baseline"),
};

// ---------------------------------------------------------------------------
// Minimal DOM + HTML parser + Window harness for Node ESM integration testing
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

function matchSimple(el, sel) {
  sel = sel.trim();
  if (!sel) return false;
  let rest = sel;
  const tagM = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
  if (tagM) {
    if (el.tagName.toLowerCase() !== tagM[0].toLowerCase()) return false;
    rest = rest.slice(tagM[0].length);
  }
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
    if (!segs.length || !matchSimple(el, segs[segs.length - 1])) return false;
    let cur = el.parentNode;
    for (let i = segs.length - 2; i >= 0; i--) {
      while (cur && !matchSimple(cur, segs[i])) cur = cur.parentNode;
      if (!cur) return false;
      cur = cur.parentNode;
    }
    return true;
  });
}

function parseInto(parent, html) {
  parent.children = [];
  const stack = [parent];
  const re = /<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const top = stack[stack.length - 1];
    if (m[1]) {
      const closing = m[1].toUpperCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === closing) {
          stack.length = i;
          break;
        }
      }
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const el = new MockElement(tag);
      const attrStr = m[3] || "";
      const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let am;
      while ((am = attrRe.exec(attrStr)) !== null) {
        const k = am[1];
        const v = am[2] ?? am[3] ?? am[4] ?? "";
        el.setAttribute(k, decodeHtml(v));
        if (k === "value") el.value = decodeHtml(v);
        if (k === "hidden") el.hidden = true;
        if (k === "disabled") el.disabled = true;
      }
      top.appendChild(el);
      if (!m[4] && !VOID_TAGS.has(tag)) stack.push(el);
    } else if (m[5]) {
      top._textParts.push(decodeHtml(m[5]));
    }
  }
}

class MockElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.id = "";
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.parentNode = null;
    this.children = [];
    this._textParts = [];
    this._attrs = new Map();
    this._classes = new Set();
    this._listeners = new Map();
    this._innerHTML = "";
    this.style = {
      _props: new Map(),
      setProperty(k, v) { this._props.set(k, String(v)); },
      getPropertyValue(k) { return this._props.get(k) ?? ""; },
    };
    this.dataset = new Proxy({}, {
      get: (_, prop) => this._attrs.get("data-" + String(prop).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())),
      set: (_, prop, val) => {
        this._attrs.set("data-" + String(prop).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()), String(val));
        return true;
      },
    });
    this.classList = {
      add: (...cs) => { for (const c of cs) if (c) this._classes.add(c); this.className = [...this._classes].join(" "); },
      remove: (...cs) => { for (const c of cs) this._classes.delete(c); this.className = [...this._classes].join(" "); },
      toggle: (c, force) => {
        const on = force === undefined ? !this._classes.has(c) : Boolean(force);
        if (on) this._classes.add(c); else this._classes.delete(c);
        this.className = [...this._classes].join(" ");
        return on;
      },
      contains: (c) => this._classes.has(c),
    };
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(v) {
    this._innerHTML = String(v);
    this._textParts = [];
    parseInto(this, this._innerHTML);
  }
  get textContent() {
    return this._textParts.join("") + this.children.map((c) => c.textContent).join("");
  }
  set textContent(v) {
    const s = String(v);
    this._innerHTML = s;
    this.children = [];
    this._textParts = [s];
  }
  setAttribute(k, v) {
    this._attrs.set(k, String(v));
    if (k === "id") this.id = String(v);
    if (k === "value") this.value = String(v);
    if (k === "disabled") this.disabled = true;
    if (k === "hidden") this.hidden = true;
    if (k === "class") {
      this._classes = new Set(String(v).split(/\s+/).filter(Boolean));
      this.className = [...this._classes].join(" ");
    }
  }
  getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
  hasAttribute(k) { return this._attrs.has(k); }
  removeAttribute(k) {
    this._attrs.delete(k);
    if (k === "disabled") this.disabled = false;
    if (k === "hidden") this.hidden = false;
    if (k === "class") {
      this._classes.clear();
      this.className = "";
    }
  }
  appendChild(child) {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  contains(node) {
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  dispatchEvent(ev) {
    const event = ev && typeof ev === "object" ? ev : { type: String(ev) };
    if (!event.target) event.target = this;
    event.preventDefault ??= () => { event.defaultPrevented = true; };
    event.stopPropagation ??= () => { event._stopped = true; };
    event.stopImmediatePropagation ??= () => { event._stopped = true; event._stoppedImmediate = true; };
    const bubbles = event.bubbles !== false;
    let cur = this;
    while (cur && !event._stopped) {
      const list = cur._listeners.get(event.type) || [];
      event.currentTarget = cur;
      for (const fn of [...list]) {
        if (event._stoppedImmediate) break;
        fn(event);
      }
      if (!bubbles) break;
      cur = cur.parentNode;
    }
    return !event.defaultPrevented;
  }
  click() {
    return this.dispatchEvent({ type: "click", bubbles: true, target: this });
  }
  focus() {
    if (globalThis.document) globalThis.document.activeElement = this;
  }
  closest(sel) {
    let cur = this;
    while (cur) {
      if (matchesSelector(cur, sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      for (const c of node.children) {
        if (matchesSelector(c, sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  getBoundingClientRect() { return { width: 1200, height: 112 }; }
}

function withMockEnv({ initialHash = "" } = {}, fn) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;
  const prevHist = globalThis.history;
  const prevFetch = globalThis.fetch;

  const head = new MockElement("head");
  const body = new MockElement("body");
  const docEl = new MockElement("html");
  const turnEl = new MockElement("div");
  turnEl.id = "turn";
  turnEl.innerHTML = "Turn <b>2025</b> · ACS 2025 1-year";
  body.appendChild(turnEl);

  const byId = new Map([["turn", turnEl]]);
  const findById = (root, id) => {
    if (root.id === id) return root;
    for (const c of root.children) {
      const hit = findById(c, id);
      if (hit) return hit;
    }
    return null;
  };

  const doc = {
    head,
    body,
    documentElement: docEl,
    activeElement: null,
    createElement(tag) { return new MockElement(tag); },
    getElementById(id) {
      return findById(head, id) || findById(body, id) || byId.get(id) || null;
    },
    contains(el) { return head.contains(el) || body.contains(el); },
  };

  const winListeners = new Map();
  const loc = { pathname: "/", search: "", hash: initialHash };
  const hist = {
    pushes: 0,
    replaces: 0,
    pushState(_s, _t, url) {
      this.pushes++;
      const idx = url.indexOf("#");
      loc.hash = idx >= 0 ? url.slice(idx) : "";
    },
    replaceState(_s, _t, url) {
      this.replaces++;
      const idx = url.indexOf("#");
      loc.hash = idx >= 0 ? url.slice(idx) : "";
    },
  };
  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener(type, listener) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(listener);
    },
    removeEventListener(type, listener) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(listener);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  const fetchCalls = [];
  const mockFetch = async (url) => {
    fetchCalls.push(String(url));
    if (String(url).endsWith("macro_baseline.json")) {
      return { ok: true, status: 200, async json() { return structuredClone(RAW_DATA.macro); } };
    }
    return { ok: false, status: 404, async json() { return null; } };
  };

  globalThis.document = doc;
  globalThis.window = win;
  globalThis.location = loc;
  globalThis.history = hist;
  globalThis.fetch = mockFetch;

  const restore = () => {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
    globalThis.history = prevHist;
    globalThis.fetch = prevFetch;
  };

  try {
    const res = fn({ doc, turnEl, loc, hist, fetchCalls });
    if (res && typeof res.then === "function") {
      return res.finally(restore);
    }
    restore();
    return res;
  } catch (err) {
    restore();
    throw err;
  }
}

function createMockApp({ exploreLens = null, useRealHash = false } = {}) {
  const cities = RAW_DATA.cities;
  const states = RAW_DATA.states;
  const cityById = new Map(cities.map((c) => [c.id, c]));
  const events = createEmitter();
  const state = {
    cities,
    lens: exploreLens,
    simView: null,
    compare: null,
    simPlaying: false,
    selectedCity: null,
    selectedState: null,
    cityBadges: null,
  };
  const overlays = [];
  const staticLayers = [];
  const shareDecorators = [];
  const topButtons = [];
  const toasts = [];
  const openedAdvisors = [];
  let invalidateCount = 0;
  let drawCount = 0;
  let hashUpdateCount = 0;
  let shareOpened = 0;

  let hashApi;
  if (useRealHash) {
    const url = createHashState({
      read: () => ({ lens: state.lens && state.lens.rev == null ? state.lens.id : null }),
      apply: () => {},
      busy: () => false,
    });
    hashApi = {
      register: url.register,
      update: () => { hashUpdateCount++; url.schedule(); },
      soon: () => { hashUpdateCount++; url.soon(); },
      flush: () => url.flush(),
      value: url.value,
      _url: url,
    };
  } else {
    const extras = new Map();
    hashApi = {
      register(key, h) {
        extras.set(key, h);
        return () => extras.delete(key);
      },
      update() { hashUpdateCount++; },
      soon() { hashUpdateCount++; },
      flush() {},
      value() { return null; },
      _extras: extras,
    };
  }

  const app = {
    data: {
      nation: RAW_DATA.nation,
      states,
      cities,
      world: RAW_DATA.world,
      counties: null,
    },
    cam: { w: 1280, h: 800 },
    mode: "explore",
    cityById,
    state,
    loadDataCalls: [],
    async loadData(name) {
      app.loadDataCalls.push(name);
      if (name === "trade") return (app.data.trade = RAW_DATA.trade);
      if (name === "districts") return (app.data.districts = RAW_DATA.districts);
      return null;
    },
    setLens(lens) {
      const changed = lens !== state.lens;
      state.lens = lens;
      if (changed) events.emit("lens", lens);
    },
    setMode(name, params) {
      app.mode = name;
      events.emit("mode", { name, params });
    },
    on: events.on,
    off: events.off,
    emit: events.emit,
    invalidate() {
      invalidateCount++;
    },
    requestDraw() {
      drawCount++;
    },
    registerOverlay(o) {
      overlays.push(o);
      return () => {
        const idx = overlays.indexOf(o);
        if (idx >= 0) overlays.splice(idx, 1);
      };
    },
    registerStaticLayer(layer) {
      staticLayers.push(layer);
      return () => {
        const idx = staticLayers.indexOf(layer);
        if (idx >= 0) staticLayers.splice(idx, 1);
      };
    },
    registerShareDecorator(fn) {
      shareDecorators.push(fn);
      return () => {
        const idx = shareDecorators.indexOf(fn);
        if (idx >= 0) shareDecorators.splice(idx, 1);
      };
    },
    selectCity(city) {
      state.selectedCity = city;
    },
    advisors: {
      open(id) { openedAdvisors.push(id); },
    },
    share: {
      open() { shareOpened++; },
    },
    ui: {
      addTopButton(opts) {
        const b = document.createElement("button");
        b.id = opts.id || "";
        b.addEventListener("click", (e) => opts.onClick?.(e, b));
        topButtons.push({ opts, el: b });
        document.body.appendChild(b);
        return b;
      },
      toast(msg) {
        toasts.push(msg);
      },
    },
    hash: hashApi,
    composeShareInfo() {
      let out = {
        renderMap: () => true,
        lens: state.lens,
        selection: state.selectedCity ? { kind: "city", name: state.selectedCity.name } : null,
        isSim: !!state.simView || state.lens?.isSim === true,
        simClaimed: false,
        isCompare: !!state.compare,
        compareClaimed: false,
      };
      for (const fn of [...shareDecorators]) {
        const next = fn(out, app);
        if (next && typeof next === "object") out = next;
      }
      return out;
    },
    get overlays() { return overlays; },
    get staticLayers() { return staticLayers; },
    get shareDecorators() { return shareDecorators; },
    get topButtons() { return topButtons; },
    get toasts() { return toasts; },
    get openedAdvisors() { return openedAdvisors; },
    get invalidateCount() { return invalidateCount; },
    get drawCount() { return drawCount; },
    get hashUpdateCount() { return hashUpdateCount; },
    get shareOpened() { return shareOpened; },
  };
  return app;
}

// ---------------------------------------------------------------------------
// 1. projection.js: createSimView() across all 524 cities & 10,530 hexes
// ---------------------------------------------------------------------------
test("projection.js createSimView projects all 524 cities and 10,530 cells without mutating inputs", () => {
  const citiesBefore = JSON.stringify(RAW_DATA.cities);
  const statesBefore = JSON.stringify(RAW_DATA.states);
  const cityRefs = RAW_DATA.cities.slice();

  const baseline = buildBaseline({
    nation: RAW_DATA.nation,
    states: RAW_DATA.states,
    cities: RAW_DATA.cities,
    trade: RAW_DATA.trade,
    world: RAW_DATA.world,
    districts: RAW_DATA.districts,
    macro: RAW_DATA.macro,
  });

  const traj = run(baseline, "command_economy", { horizon: 10 });
  const t10 = traj.turns[10];
  const sq10 = traj.sqTurns[10];
  const regional = projectTurn(baseline, t10, sq10);

  const view = createSimView({
    rev: 7,
    turn: 10,
    year: t10.year,
    presetId: "command_economy",
    presetLabel: "Command Economy",
    national: t10,
    sqNational: sq10,
    regional,
    baseline,
  });

  assert.equal(Object.isFrozen(view), true);
  assert.equal(view.rev, 7);
  assert.equal(view.turn, 10);
  assert.equal(view.year, 2035);
  assert.equal(view.national, t10);
  assert.equal(view.nation, t10);
  assert.equal(view.sqNational, sq10);
  assert.equal(view.sqNation, sq10);

  let nonNullCities = 0;
  let preservedNullFood = 0;
  for (let i = 0; i < RAW_DATA.cities.length; i++) {
    const rawCity = RAW_DATA.cities[i];
    assert.equal(rawCity, cityRefs[i], "baseline city object references must not change");
    const proj = view.city(rawCity);
    assert.ok(proj, `missing projection for city ${rawCity.id}`);
    assert.equal(view.city(rawCity.id), proj, "city(id) should return cached projection");
    assert.ok(Number.isFinite(proj.population) && proj.population > 0);
    assert.ok(Number.isFinite(proj.gdp) && proj.gdp > 0);
    assert.ok(Number.isFinite(proj.gdpHat) && proj.gdpHat > 0);
    assert.equal(proj.growth, proj.gdpVsSq);
    assert.ok(Number.isFinite(proj.shortage) && proj.shortage > 0);
    if (rawCity.yields?.food == null) {
      assert.equal(proj.yields.food, null, "baseline null food yield must stay null");
      preservedNullFood++;
    } else {
      assert.ok(Number.isFinite(proj.yields.food));
    }
    nonNullCities++;
  }
  assert.equal(nonNullCities, 524);
  assert.ok(preservedNullFood >= 4, "4 employed:null micros preserve null worker yields");
  assert.equal(view.city("999999"), null);

  for (let s = 0; s < RAW_DATA.states.length; s++) {
    const st = view.state(s);
    assert.ok(st);
    assert.ok(Number.isFinite(st.gdp) && st.gdp > 0);
    assert.ok(Number.isFinite(st.population) && st.population > 0);
  }
  assert.equal(view.state(-1), null);
  assert.equal(view.state(49), null);

  const nCells = RAW_DATA.world.owner.length;
  const prosCells = view.cells("prosperity");
  assert.equal(view.cells("sim-prosperity"), prosCells, "cells() must cache by canonical metric");
  assert.equal(prosCells.length, nCells);
  let usNonNull = 0;
  for (let i = 0; i < nCells; i++) {
    if (RAW_DATA.world.owner[i] < 0) {
      assert.equal(prosCells[i], null);
    } else {
      assert.ok(Number.isFinite(prosCells[i]));
      usNonNull++;
    }
  }
  assert.equal(usNonNull, 4807);
  assert.equal(view.cells("shortage").length, nCells);
  assert.equal(view.cells("trade_exposure").length, nCells);

  assert.equal(JSON.stringify(RAW_DATA.cities), citiesBefore, "app.data.cities must never be mutated");
  assert.equal(JSON.stringify(RAW_DATA.states), statesBefore, "app.data.states must never be mutated");
});

// ---------------------------------------------------------------------------
// 2. session.js: full lifecycle (open -> presets -> step -> reform -> replay -> close)
// ---------------------------------------------------------------------------
test("session.js full lifecycle: open, preset A/B, step to Year 10+, mid-run reform, #sim= replay, clean close", async () => {
  await withMockEnv({}, async ({ doc, turnEl, fetchCalls }) => {
    const exploreLens = { id: "income", name: "Median Income", format: "usd", domain: [35000, 120000] };
    const app = createMockApp({ exploreLens });
    let exitCalls = 0;
    const session = createSimSession(app, { onExit: () => { exitCalls++; } });

    assert.equal(session.isOpen, false);
    assert.equal(session.getHashValue(), null);

    // Open session at Turn 0 Status Quo
    await session.open();
    assert.equal(session.isOpen, true);
    assert.equal(fetchCalls.length, 1);
    assert.ok(app.loadDataCalls.includes("trade"));
    assert.ok(app.loadDataCalls.includes("districts"));
    assert.equal(doc.body.classList.contains("econsim-open"), true);
    assert.ok(app.state.simView != null);
    assert.equal(app.state.simView.turn, 0);
    assert.equal(app.state.simView.year, 2025);
    assert.equal(app.state.lens.id, "sim-prosperity");
    assert.equal(app.state.lens.rev, app.state.simView.rev);
    assert.equal(app.overlays.length, 1);
    assert.ok(app.overlays[0].z < 100 && app.overlays[0].snapshot === true);
    assert.equal(app.shareDecorators.length, 1);
    assert.equal(session.getHashValue(), "3.sq.0");

    // Switch to Command Economy and step to Year 10
    session.applyPreset("command_economy");
    const revBeforeStep = session.rev;
    for (let i = 0; i < 10; i++) session.step(1);
    assert.equal(session.turn, 10);
    assert.equal(app.state.simView.year, 2035);
    assert.ok(session.rev > revBeforeStep);
    assert.ok(app.state.simView.national.shortage > 0.15, "Command Economy Year 10 must produce shortages");
    assert.ok(turnEl.innerHTML.includes("2035") && turnEl.innerHTML.includes("Command Economy"));
    assert.equal(session.getHashValue(), "3.cm.10");

    // Verify fail-closed share card decorator claims simulated views with non-Karpathy branding
    const shareInfo = app.composeShareInfo();
    assert.equal(shareInfo.isSim, true);
    assert.equal(shareInfo.simClaimed, true);
    assert.ok(!String(shareInfo.site || "").includes("karpathy"));
    assert.equal(shareInfo.fileName, "usaciv-sim-command_economy-2035.png");

    // Instant 1-click A/B regime comparison at Year 10 (Nordic Model -> Free Market)
    session.applyPreset("nordic_model");
    assert.equal(session.turn, 10, "switching preset at Turn 10 keeps Turn 10 for 1-click A/B compare");
    assert.equal(app.state.simView.presetId, "nordic_model");
    assert.equal(app.state.simView.national.shortage, 0);
    assert.ok(app.state.simView.national.todayQ1 > app.state.simView.sqNational.todayQ1);

    session.applyPreset("free_market");
    assert.equal(session.turn, 10);
    assert.ok(app.state.simView.national.gdp > app.state.simView.sqNational.gdp);

    // Stepping past Turn 10 auto-extends horizon to 20
    assert.equal(session.horizon, 10);
    session.step(1);
    assert.equal(session.turn, 11);
    assert.equal(session.horizon, 20);
    assert.equal(app.state.simView.year, 2036);

    // Switch sim lenses cleanly
    assert.equal(session.setLensId("sim-shortage"), true);
    assert.equal(app.state.lens.id, "sim-shortage");
    assert.equal(session.setLensId("sim-trade-exposure"), true);
    assert.equal(app.state.lens.id, "sim-trade-exposure");
    assert.equal(session.setLensId("sim-prosperity"), true);
    assert.equal(app.state.lens.id, "sim-prosperity");

    // Clicking a Top Winner metro selects the real baseline city object (never a summary stub)
    const topWinner = app.state.simView.regional.topWinners[0];
    assert.equal(session.selectCity(topWinner), true);
    assert.equal(app.state.selectedCity, app.cityById.get(topWinner.id));
    assert.ok(app.state.selectedCity.cell != null);

    // Mid-run reform: reset to Status Quo, step to Turn 4, enact Tariff Wall for Turn 5, step to Turn 8
    session.applyPreset("status_quo", { resetTurn: true });
    assert.equal(session.turn, 0);
    session.setTurn(4);
    session.applyPolicy(getPresetPolicy("tariff_wall"), { mode: "enact" });
    session.setTurn(8);
    session.setLensId("sim-shortage");
    const midRunHash = session.getHashValue();
    assert.ok(midRunHash.includes("~5."), `expected mid-run turn-5 reform in hash, got ${midRunHash}`);
    assert.ok(midRunHash.includes(".sh"), `expected shortage lens code in hash, got ${midRunHash}`);
    const refSnap = app.state.simView.national;

    // Close session and verify 100% pristine Explore restoration
    session.close();
    assert.equal(session.isOpen, false);
    assert.equal(exitCalls, 1);
    assert.equal(app.state.simView, null);
    assert.equal(app.state.lens, exploreLens, "original Explore lens must be restored on close");
    assert.equal(turnEl.innerHTML, "Turn <b>2025</b> · ACS 2025 1-year", "#turn must be restored verbatim");
    assert.equal(doc.body.classList.contains("econsim-open"), false);
    assert.equal(app.overlays.length, 0);
    assert.equal(app.shareDecorators.length, 0);
    assert.equal(session.getHashValue(), null);

    // Cold-load deterministic replay from midRunHash in a brand-new session
    const replayApp = createMockApp({ exploreLens });
    const replaySession = createSimSession(replayApp);
    await replaySession.open({ initialHash: midRunHash });
    assert.equal(replaySession.isOpen, true);
    assert.equal(replaySession.turn, 8);
    assert.equal(replaySession.lensId, "sim-shortage");
    assert.equal(replaySession.getHashValue(), midRunHash);
    assert.ok(Math.abs(replayApp.state.simView.national.gdp - refSnap.gdp) < 1e-9);
    assert.ok(Math.abs(replayApp.state.simView.national.todayMed - refSnap.todayMed) < 1e-12);
    assert.ok(Math.abs(replayApp.state.simView.national.tomorrow - refSnap.tomorrow) < 1e-12);
    replaySession.close();
  });
});

// ---------------------------------------------------------------------------
// 3. index.js: zero-cost lazy boot without #sim= & pendingRaw preservation with #sim=
// ---------------------------------------------------------------------------
test("index.js does not fetch macro_baseline.json when #sim= is absent and registers Simulate button", async () => {
  await withMockEnv({ initialHash: "" }, async ({ doc, fetchCalls }) => {
    const app = createMockApp({ useRealHash: true });
    assert.equal(econSimExt.id, "econSim");
    assert.equal(typeof econSimExt.install, "function");

    const api = installEconSim(app);
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(fetchCalls.length, 0, "macro_baseline.json must NOT be fetched at boot without #sim=");
    assert.equal(app.loadDataCalls.length, 0);
    assert.equal(api.isOpen, false);
    assert.equal(app.state.simView, null);
    assert.ok(doc.getElementById("btn-sim"), "Simulate top-bar button must be installed");
    assert.equal(doc.getElementById("btn-sim").getAttribute("aria-pressed"), "false");
    assert.ok(doc.getElementById("econsim-css"), "econsim.css stylesheet link must be injected");
  });
});

test("index.js preserves pendingRaw #sim= across early hash writes and replays cold-loaded URL", async () => {
  const coldHash = encodeSimHash({ presetId: "nordic_model", turn: 10, lens: "shortage" });
  assert.equal(coldHash, "3.nd.10.sh");

  await withMockEnv({ initialHash: `#sim=${coldHash}` }, async ({ doc, loc, fetchCalls }) => {
    const exploreLens = { id: "density", name: "Population Density", format: "int", domain: [1, 1000] };
    const app = createMockApp({ exploreLens, useRealHash: true });

    const api = installEconSim(app);
    // Immediately flush hash BEFORE microtask/async import finishes — pendingRaw must protect #sim=!
    app.hash.flush();
    assert.ok(
      loc.hash.includes(`sim=${coldHash}`),
      `expected #sim=${coldHash} to survive immediate flush before lazy load, got "${loc.hash}"`,
    );

    // Wait for dynamic import + baseline hydration to settle
    for (let i = 0; i < 40 && !api.isOpen; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }

    assert.equal(api.isOpen, true, "cold #sim= URL must hydrate and open session");
    assert.equal(fetchCalls.length, 1);
    assert.equal(api.session.turn, 10);
    assert.equal(api.session.presetId, "nordic_model");
    assert.equal(api.session.lensId, "sim-shortage");
    assert.equal(app.state.lens.id, "sim-shortage");
    assert.equal(doc.getElementById("btn-sim").getAttribute("aria-pressed"), "true");

    api.close();
    app.hash.flush();
    assert.equal(api.isOpen, false);
    assert.equal(app.state.simView, null);
    assert.equal(app.state.lens, exploreLens);
    assert.ok(!loc.hash.includes("sim="), `expected #sim= cleared on close, got "${loc.hash}"`);
  });
});

// ---------------------------------------------------------------------------
// 4. Wave 3 Red-Team Regressions: B1, S5, S6, S11, S13
// ---------------------------------------------------------------------------
test("Wave 3 regressions: B1 stale sim lens cleanup & fail-closed share, S6 restart reset, S11 back/scrub, S13 partial-mount cleanup", async () => {
  await withMockEnv({}, async ({ doc, turnEl }) => {
    const exploreLens = { id: "income", name: "Median Income", format: "usd", domain: [35000, 120000] };
    const app = createMockApp({ exploreLens });
    const session = createSimSession(app);

    await session.open();
    const staleSimLens = app.state.lens;
    assert.equal(staleSimLens.isSim, true, "sim lens must carry isSim: true");

    // Advance to Turn 10, test S11 back-step and direct scrubbing
    session.applyPreset("free_market");
    session.setTurn(10);
    assert.equal(session.turn, 10);
    session.step(-1);
    assert.equal(session.turn, 9, "step(-1) must step backward cleanly");
    session.setTurn(3);
    assert.equal(session.turn, 3, "setTurn(3) must scrub cleanly");
    session.setTurn(14);
    assert.equal(session.turn, 14);
    assert.equal(session.horizon, 20, "scrubbing past 10 extends horizon to 20");

    // S6: applyPolicy with resetTurn: true resets back to Turn 0 (2025) & default horizon
    session.applyPolicy(getPresetPolicy("nordic_model"), { mode: "restart", resetTurn: true });
    assert.equal(session.turn, 0, "resetTurn: true must reset turn to 0");
    assert.equal(session.horizon, 10, "resetTurn: true must restore default horizon 10");
    assert.equal(session.presetId, "nordic_model");

    // S6 contrast: applyPolicy without resetTurn keeps current turn for A/B compare
    session.setTurn(10);
    session.applyPolicy(getPresetPolicy("free_market"), { mode: "restart", resetTurn: false });
    assert.equal(session.turn, 10);
    assert.equal(session.presetId, "free_market");

    // B1: Exit sim, then simulate Advisors cleanup restoring staleSimLens -> persistent listener clears it!
    session.close();
    assert.equal(app.state.simView, null);
    assert.equal(app.state.lens, exploreLens);
    app.setLens(staleSimLens);
    assert.equal(app.state.lens, null, "B1: persistent lens listener must immediately clear stale sim lens after exit");

    // B1 defense-in-depth: even if state.lens is forced directly without event, shareInfo fails closed
    app.state.lens = staleSimLens;
    const staleInfo = app.composeShareInfo();
    assert.equal(staleInfo.isSim, true);
    assert.equal(staleInfo.simClaimed, false);
    assert.throws(() => composeImage(staleInfo), /refusing to render simulated view/);
    app.state.lens = null;

    // S13: partial mount failure rolls back body.econsim-open, simView, HUD, and #turn cleanly
    const brokenApp = createMockApp({ exploreLens });
    brokenApp.registerOverlay = () => { throw new Error("overlay failed"); };
    const brokenSession = createSimSession(brokenApp);
    await assert.rejects(() => brokenSession.open(), /overlay failed/);
    assert.equal(brokenSession.isOpen, false);
    assert.equal(brokenApp.state.simView, null);
    assert.equal(doc.body.classList.contains("econsim-open"), false, "S13: partial mount failure must remove econsim-open");
    assert.equal(turnEl.innerHTML, "Turn <b>2025</b> · ACS 2025 1-year", "S13: #turn must be restored on failed mount");
  });
});

// ---------------------------------------------------------------------------
// 5. v0.2 End-to-End Integration: Migration, Micro, Shapley, Rules, Split View,
//    Cold-Load v2/v1 Replay, Council Emblems, Events & Stale-Rev Guard
// ---------------------------------------------------------------------------
test("v0.2 end-to-end: cumulative zero-sum migration, live city/state micro, lazy Shapley, custom rules & HUD wiring", async () => {
  const citiesBefore = JSON.stringify(RAW_DATA.cities);
  const statesBefore = JSON.stringify(RAW_DATA.states);

  await withMockEnv({}, async () => {
    const exploreLens = { id: "income", name: "Median Income", format: "usd", domain: [35000, 120000] };
    const app = createMockApp({ exploreLens });
    const session = createSimSession(app);

    await session.open();
    assert.equal(app.staticLayers.length, 5, "mapCues must register 5 static layers (incl. sim-state-override) on open");

    // 1. Step Nordic Model to Year 10 -> cumulative zero-sum migration & live cityMicro/stateMicro without mutating app.data
    session.applyPreset("nordic_model");
    for (let i = 0; i < 10; i++) session.step(1);
    assert.equal(session.turn, 10);

    const sv = app.state.simView;
    assert.ok(sv && sv.turn === 10 && sv.year === 2035);
    assert.equal(sv.rulesSig, "");
    assert.equal(sv.rulesCount, 0);
    assert.equal(sv.isV1Legacy, false);

    // Zero-sum interstate migration (49 mapped states + AK_HI) & population conservation
    const reg = session.getState().regional;
    const sumMigStates = reg.states.reduce((acc, s) => acc + s.net_migration, 0) + reg.akHi.net_migration;
    const sumPopStates = reg.states.reduce((acc, s) => acc + s.population, 0) + reg.akHi.population;
    assert.ok(Math.abs(sumMigStates) < 1e-6, `sum ΔN_mig=${sumMigStates} must be ~0`);
    assert.ok(Math.abs(sumPopStates - sv.national.population) < 1e-6, "state + AK_HI pop must conserve national pop");

    // City & State micro records populated; 4 null-employed micros preserve employed === null
    const nyc = RAW_DATA.cities.find((c) => c.id === "35620");
    const nycMicro = sv.cityMicro(nyc);
    assert.ok(nycMicro && Number.isFinite(nycMicro.gdp) && Number.isFinite(nycMicro.median_income));
    assert.ok(Number.isFinite(nycMicro.net_migration) && Number.isFinite(nycMicro.rent_burden));
    assert.equal(nycMicro.sectors.length, 20);

    const nullMicro = RAW_DATA.cities.find((c) => c.employed == null);
    assert.ok(nullMicro, "baseline includes employed:null micro");
    assert.equal(sv.cityMicro(nullMicro).employed, null, "null-employed micro must remain null");

    const caMicro = sv.stateMicro(0);
    assert.ok(caMicro && Number.isFinite(caMicro.gdp) && Number.isFinite(caMicro.net_migration));
    assert.ok(sv.nationMicro() && Number.isFinite(sv.nationMicro().gdp));

    assert.equal(JSON.stringify(RAW_DATA.cities), citiesBefore, "app.data.cities never mutated");
    assert.equal(JSON.stringify(RAW_DATA.states), statesBefore, "app.data.states never mutated");

    // 2. Lazy 4-pillar Shapley attribution via HUD drawer toggle (S13: hidden drawer skips updates until opened)
    const drawer = session.hud.drawer;
    assert.equal(drawer.el.hidden, true);
    session.hud.el.querySelector('[data-act="drawer"]').click();
    assert.equal(drawer.el.hidden, false);
    assert.equal(drawer.getMode(), "channel");
    drawer.el.querySelector('[data-wf-mode="pillar"]').click();
    assert.equal(drawer.getMode(), "pillar");
    const pillarRows = drawer.el.querySelectorAll(".es-wf-row");
    assert.equal(pillarRows.length, SHAPLEY_PILLARS.length);
    const shap = session.requestShapley("gdpVsSq", { turn: 10 });
    assert.ok(shap && !shap.isStatusQuo);
    for (const metric of ["gdpVsSq", "todayMedVsSq", "todayQ1VsSq", "tomorrowVsSq"]) {
      const sum = SHAPLEY_PILLARS.reduce((acc, p) => acc + shap.pillars[p][metric], 0);
      assert.ok(Math.abs(sum - shap.totals[metric]) < 1e-12, `Shapley ${metric} residual=${sum - shap.totals[metric]}`);
    }

    // 3. applyRules({ soe_quad: 0.30 }) -> rulesCount/rulesSig/params/Model Book/#sim= hash/HUD pill -> resetRules()
    session.applyPreset("command_economy");
    const gdpBeforeRules = app.state.simView.national.gdp;
    session.applyRules({ soe_quad: 0.30 });
    assert.equal(session.rulesCount, 1);
    assert.match(session.rulesSig, /^sq[0-9a-z]$/);
    assert.equal(app.state.simView.params.soe_quad.value, 0.30);
    assert.equal(app.state.simView.rulesSig, session.rulesSig);
    assert.equal(app.state.simView.rulesCount, 1);
    assert.ok(app.state.simView.national.gdp < gdpBeforeRules, "higher soe_quad must deepen Command Economy drag");
    assert.ok(session.getHashValue().includes(`!${session.rulesSig}`), `hash should include !${session.rulesSig}: ${session.getHashValue()}`);

    // HUD violet Custom Rules (1) pill visible & opens Model Book on click; Model Book displays live 0.30
    const rulesBadge = session.hud.el.querySelector("[data-rules-badge]");
    assert.equal(rulesBadge.hidden, false);
    assert.equal(rulesBadge.textContent, "Custom Rules (1)");
    rulesBadge.click();
    assert.equal(session.civics.isOpen, true);
    assert.equal(session.civics.activeTab, "book");
    assert.equal(session.civics.getActiveParams().soe_quad.value, 0.30);
    assert.equal(
      session.civics.el.querySelector('tr[data-param-key="soe_quad"]').classList.contains("es-book-row-modified"),
      true,
    );
    session.civics.close();

    // Share Card carries Custom Rules (1)
    const rulesShare = app.composeShareInfo();
    assert.equal(rulesShare.simClaimed, true);
    assert.match(rulesShare.badge, /Custom Rules \(1\)/);

    // resetRules() restores defaults cleanly
    session.resetRules();
    assert.equal(session.rulesCount, 0);
    assert.equal(session.rulesSig, "");
    assert.equal(app.state.simView.params.soe_quad.value, PARAMS_V3.soe_quad.value);
    assert.equal(session.hud.el.querySelector("[data-rules-badge]").hidden, true);
    assert.ok(!session.getHashValue().includes("!"));

    session.close();
  });
});

test("v0.2 end-to-end: Split View lifecycle, Growth lens auto-switch, HUD B-side sub-lines, Share Card & trade/city guards", async () => {
  await withMockEnv({}, async () => {
    const exploreLens = { id: "income", name: "Median Income", format: "usd", domain: [35000, 120000] };
    const app = createMockApp({ exploreLens });
    const session = createSimSession(app);

    await session.open();
    session.applyPreset("nordic_model");
    session.setTurn(9);
    assert.equal(session.lensId, "sim-prosperity");
    assert.equal(session.hud.el.querySelector('[data-lens="growth"]').textContent, "Growth vs 2025");

    // openSplitView("status_quo") from prosperity auto-switches to sim-growth & publishes app.state.compare
    assert.equal(session.openSplitView("status_quo"), true);
    assert.equal(session.isSplitOpen, true);
    assert.equal(session.lensId, "sim-growth", "B=status_quo on prosperity must auto-switch to sim-growth");
    assert.equal(app.state.lens.id, "sim-growth");
    assert.ok(app.state.compare != null, "app.state.compare must be published");
    assert.equal(app.state.compare.presetId, "status_quo");
    assert.equal(app.state.compare.simView.turn, 9);
    assert.ok(session.getHashValue().endsWith("*sq"), `expected *sq in hash, got ${session.getHashValue()}`);

    // HUD Split View button pressed & B-side sub-line (.es-card-b-sub) rendered on all 6 headline metric cards
    const splitBtn = session.hud.el.querySelector('[data-act="split"]');
    assert.equal(splitBtn.getAttribute("aria-pressed"), "true");
    assert.equal(session.hud.el.querySelectorAll(".es-card-b-sub").length, 6);

    // step(1) advances BOTH A and B in lockstep to Turn 10
    session.step(1);
    assert.equal(session.turn, 10);
    assert.equal(app.state.simView.turn, 10);
    assert.equal(app.state.compare.simView.turn, 10);

    // Share Card claims compare view (compareClaimed: true) & passes fail-closed guard
    const cmpShare = app.composeShareInfo();
    assert.equal(cmpShare.isSim, true);
    assert.equal(cmpShare.simClaimed, true);
    assert.equal(cmpShare.isCompare, true);
    assert.equal(cmpShare.compareClaimed, true);
    assert.equal(cmpShare.fileName, "usaciv-compare-nordic_model-vs-status_quo-2035.png");

    // Switching to trade_exposure closes Split View & disables HUD Split View button
    session.setLensId("sim-trade-exposure");
    assert.equal(session.isSplitOpen, false);
    assert.equal(app.state.compare, null);
    assert.equal(session.hud.el.querySelector('[data-act="split"]').disabled, true);
    assert.equal(session.hud.el.querySelectorAll(".es-card-b-sub").length, 0);

    // Re-open Split View on growth lens, then verify entering City View closes Split View
    session.setLensId("sim-growth");
    assert.equal(session.hud.el.querySelector('[data-act="split"]').disabled, false);
    session.hud.el.querySelector('[data-act="split"]').click();
    assert.equal(session.isSplitOpen, true);
    assert.ok(app.state.compare != null);
    app.setMode("city", { id: "35620" });
    assert.equal(session.isSplitOpen, false, "entering City View must close Split View");
    assert.equal(app.state.compare, null);

    // Explicit closeSplitView clears state cleanly
    app.setMode("explore");
    session.openSplitView("free_market");
    assert.equal(session.isSplitOpen, true);
    session.closeSplitView();
    assert.equal(session.isSplitOpen, false);
    assert.equal(app.state.compare, null);
    assert.equal(session.hud.el.querySelectorAll(".es-card-b-sub").length, 0);
    assert.ok(!session.getHashValue().includes("*"));

    session.close();
  });
});

test("v0.2 end-to-end: cold-load #sim=2.cm.10.gr!sq9*fm AND legacy #sim=1.nd.10 replay", async () => {
  // 1. Cold-load v2 hash with Command Economy A vs Free Market B, Year 10, growth lens, custom soe_quad=0.30
  await withMockEnv({ initialHash: "#sim=2.cm.10.gr!sq9*fm" }, async ({ doc }) => {
    const exploreLens = { id: "density", name: "Population Density", format: "int", domain: [1, 1000] };
    const app = createMockApp({ exploreLens, useRealHash: true });
    const api = installEconSim(app);

    for (let i = 0; i < 40 && !api.isOpen; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }

    assert.equal(api.isOpen, true);
    const s = api.session;
    assert.equal(s.presetId, "command_economy");
    assert.equal(s.turn, 10);
    assert.equal(s.lensId, "sim-growth");
    assert.equal(s.rulesCount, 1);
    assert.equal(s.rulesSig, "sq9");
    assert.equal(s.params.soe_quad.value, 0.30);
    assert.equal(s.isV1Legacy, false);
    assert.equal(s.isV2Legacy, true);
    assert.equal(s.isSplitOpen, true);
    // B3(b): v2 legacy split link builds B from PRESETS_V2_FROZEN.free_market (housing: status_quo_zoning -> presetId "custom") with "(v0.2)" label
    assert.equal(app.state.compare.presetId, "custom");
    assert.deepEqual(app.state.compare.simView.policy, PRESETS_V2_FROZEN.free_market);
    assert.match(app.state.compare.label, /\(v0\.2\)/);
    assert.equal(app.state.compare.simView.turn, 10);
    assert.equal(s.hud.el.querySelector("[data-rules-badge]").hidden, false);
    assert.equal(s.hud.el.querySelector("[data-v1-badge]").hidden, true);
    assert.equal(s.hud.el.querySelector("[data-v2-badge]").hidden, false);
    assert.equal(s.hud.el.querySelectorAll(".es-card-b-sub").length, 6);
    assert.ok(doc.getElementById("econsim-drawer-css"), "lazy-injected econsim-drawer.css on session load");
    assert.ok(doc.getElementById("econsim-place-css"), "lazy-injected econsim-place.css on session load");
    assert.ok(doc.getElementById("econsim-lab-css"), "lazy-injected econsim-lab-css on session load");

    api.close();
    app.hash.flush();
  });

  // 2. Cold-load legacy v1 link #sim=1.nd.10 -> PRESETS_V1_FROZEN.nordic_model + isV1Legacy badge; B3(a) clears legacy flags on edit
  await withMockEnv({ initialHash: "#sim=1.nd.10" }, async () => {
    const exploreLens = { id: "density", name: "Population Density", format: "int", domain: [1, 1000] };
    const app = createMockApp({ exploreLens, useRealHash: true });
    const api = installEconSim(app);

    for (let i = 0; i < 40 && !api.isOpen; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }

    assert.equal(api.isOpen, true);
    const s = api.session;
    assert.equal(s.isV1Legacy, true);
    assert.equal(s.turn, 10);
    assert.equal(s.presetId, "nordic_model");
    assert.deepEqual(app.state.simView.policy, PRESETS_V1_FROZEN.nordic_model);
    assert.equal(app.state.simView.policy.labour, "flexible_market", "v1 nordic link must replay with neutral flexible_market");
    const v1Chip = s.hud.el.querySelector("[data-v1-badge]");
    assert.equal(v1Chip.hidden, false);
    assert.match(v1Chip.getAttribute("title"), /v1 link.*PARAMS_V3/);
    const v1ShareBefore = app.composeShareInfo();
    assert.match(v1ShareBefore.badge, /v1 link/, "plain v1 replay stamps v1 link on Share Card badge");

    // B3(a): applying custom dial rules clears isV1Legacy & re-detects presetId ("custom") consistently across all edits
    s.applyRules({ soe_quad: 0.24 });
    assert.equal(s.isV1Legacy, false, "B3(a): applyRules clears isV1Legacy");
    assert.equal(s.presetId, "custom", "B3(a): re-detects frozen v1 schedule as custom under v3 presets");
    assert.equal(app.state.simView.isV1Legacy, false);
    assert.equal(s.hud.el.querySelector("[data-v1-badge]").hidden, true);
    assert.equal(s.hud.el.querySelector("[data-rules-badge]").textContent, "Custom Rules (1)");
    const v1ShareAfter = app.composeShareInfo();
    assert.ok(!/v1 link/.test(v1ShareAfter.badge), "B3(a): v1 link badge cleared after user rule mutation");
    assert.match(v1ShareAfter.badge, /Custom Rules \(1\)/);

    api.close();
    app.hash.flush();
  });
});

test("v0.2 end-to-end: sim & sim:play events, Council emblem -> Advisor click, stale-rev lens auto-republish & clean Explore restore", async () => {
  await withMockEnv({}, async ({ doc, turnEl }) => {
    const exploreLens = { id: "income", name: "Median Income", format: "usd", domain: [35000, 120000] };
    const app = createMockApp({ exploreLens });
    const simEvents = [];
    const playEvents = [];
    app.on("sim", (sv) => simEvents.push(sv));
    app.on("sim:play", (p) => playEvents.push(p));

    const session = createSimSession(app);
    await session.open();
    assert.ok(simEvents.length >= 1 && simEvents[simEvents.length - 1] === app.state.simView);

    // Council lines render with full-row clickable real Advisor emblems in HUD [data-report] (#113 #4)
    session.applyPreset("tariff_wall");
    session.setTurn(5);
    const councilBtns = session.hud.el.querySelectorAll("[data-report] [data-advisor-id]");
    assert.ok(councilBtns.length >= 1 && councilBtns.length <= 3, "HUD renders 1-3 clickable Council advisor rows");
    assert.ok(councilBtns[0].querySelector("svg.adv-emblem"), "renders real inline SVG medallion emblem");
    const targetAdv = councilBtns[0].dataset.advisorId;
    const councilText = councilBtns[0].querySelector(".es-council-text");
    assert.ok(councilText, "full-row button wraps council text");
    councilText.click();
    assert.deepEqual(app.openedAdvisors, [targetAdv], "clicking Council row text opens the matching Advisor");

    // togglePlay / stopPlay updates app.state.simPlaying and emits sim:play
    assert.equal(app.state.simPlaying, false);
    session.togglePlay();
    assert.equal(app.state.simPlaying, true);
    session.stopPlay();
    assert.equal(app.state.simPlaying, false);
    assert.deepEqual(playEvents, [true, false]);

    // Stale-rev Advisor lens trap while open: restoring an older sim lens immediately republishes current live rev
    const staleRevLens = { ...app.state.lens, rev: app.state.lens.rev - 1 };
    const revBefore = session.rev;
    app.setLens(staleRevLens);
    assert.ok(session.rev > revBefore, "stale-rev sim lens must trigger live republish while open");
    assert.equal(app.state.lens.rev, session.rev);

    // Close restores pristine Explore state and emits sim(null)
    session.openSplitView("free_market");
    session.close();
    assert.equal(app.state.simView, null);
    assert.equal(app.state.compare, null);
    assert.equal(app.state.simPlaying, false);
    assert.equal(app.state.lens, exploreLens);
    assert.equal(turnEl.innerHTML, "Turn <b>2025</b> · ACS 2025 1-year");
    assert.equal(doc.body.classList.contains("econsim-open"), false);
    assert.equal(app.overlays.length, 0);
    assert.equal(app.staticLayers.length, 0);
    assert.equal(app.shareDecorators.length, 0);
    assert.equal(simEvents[simEvents.length - 1], null, "close() must emit sim(null)");
  });
});

// ---------------------------------------------------------------------------
// 6. v0.5 End-to-End Integration: Federalism, External Shocks, AK/HI & Legacy v2
// ---------------------------------------------------------------------------
test("v0.5 end-to-end: Federalism (ca_tx_fl & mirror), state_fiscal_squeeze, pure-Fed Shapley, B4 cap, B5 labels, Uniform Split View (*u) & S9 hydrate", async () => {
  let replayHash = null;
  let refCaGdpVsSq = null;
  let refTxGdpVsSq = null;
  let refFlGdpVsSq = null;

  await withMockEnv({}, async ({ turnEl }) => {
    const exploreLens = { id: "income", name: "Median Income", format: "usd", domain: [35000, 120000] };
    const app = createMockApp({ exploreLens });
    const session = createSimSession(app);

    await session.open();

    // Carbon B1 / Fable B2 regression: uniform Status Quo Turn 0 & Turn 10 with real projectTurn() report 0 phantom overrides!
    const sqReport0 = session.hud.el.querySelector("[data-report]").textContent;
    assert.ok(!/overrid/i.test(sqReport0), `uniform SQ T0 council must not claim phantom overrides: ${sqReport0}`);
    assert.ok(sqReport0.includes("zero shortages"), `uniform SQ T0 council must show baseline briefing: ${sqReport0}`);
    session.setTurn(10);
    const sqReport10 = session.hud.el.querySelector("[data-report]").textContent;
    assert.ok(sqReport10.includes("Year 2035 Status Quo"), `uniform SQ T10 council must show SQ briefing: ${sqReport10}`);
    assert.ok(sqReport10.includes("counterfactual benchmark"), `uniform SQ T10 council must show counterfactual line: ${sqReport10}`);

    // Symmetric ca_tx_fl (310FLTX_930CA): CA outflow/drag + state_fiscal_squeeze@Y8, TX/FL inflow/gain
    session.applyFederalismScenario("ca_tx_fl");

    assert.equal(session.presetId, "status_quo");
    assert.equal(session.stateOverrideCount, 3);
    assert.equal(session.federalismScenarioId, "ca_tx_fl");
    assert.equal(session.fedSig, "310FLTX_930CA");

    const sv = app.state.simView;
    assert.equal(sv.fedSig, "310FLTX_930CA");
    assert.equal(sv.shockSig, "");
    assert.equal(sv.stateOverrideCount, 3);

    const reg = session.getState().regional;
    const byAbbr = Object.fromEntries(reg.states.map((s) => [s.abbr, s]));
    const ca = byAbbr.CA;
    const tx = byAbbr.TX;
    const fl = byAbbr.FL;
    assert.ok(ca.net_migration < 0 && ca.gdpVsSq < -0.05, `CA Y10 outflow/drag: mig=${ca.net_migration} gdp=${ca.gdpVsSq}`);
    assert.ok(tx.net_migration > 0 && tx.gdpVsSq > 0.05, `TX Y10 inflow/gain: mig=${tx.net_migration} gdp=${tx.gdpVsSq}`);
    assert.ok(fl.net_migration > 0 && fl.gdpVsSq > 0.05, `FL Y10 inflow/gain: mig=${fl.net_migration} gdp=${fl.gdpVsSq}`);
    refCaGdpVsSq = ca.gdpVsSq;
    refTxGdpVsSq = tx.gdpVsSq;
    refFlGdpVsSq = fl.gdpVsSq;

    // Deterministic state_fiscal_squeeze onset fired on CA at Year 8 (state-minus-national trigger, no muni bypass)
    const evts = sv.events || [];
    const caSqueeze = evts.find((e) => e.id === "state_fiscal_squeeze" && e.stateAbbr === "CA");
    assert.ok(caSqueeze, `expected state_fiscal_squeeze on CA, got ${JSON.stringify(evts.map((e) => [e.id, e.stateAbbr]))}`);
    assert.equal(caSqueeze.onsetTurn, 8, `expected state_fiscal_squeeze:CA@Y8, got Y${caSqueeze.onsetTurn}`);

    // Pure Federalism on national SQ produces non-zero exact < 1e-12 Shapley (never short-circuits!)
    const shap = session.requestShapley("gdpVsSq", { turn: 10 });
    assert.equal(shap.isStatusQuo, false, "pure Federalism must not short-circuit Shapley");
    assert.ok(Math.abs(shap.pillars.taxes.gdpVsSq) > 1e-5, `expected non-zero state taxes pillar: ${shap.pillars.taxes.gdpVsSq}`);
    assert.ok(Math.abs(shap.pillars.civics.gdpVsSq) > 1e-5, `expected non-zero state civics pillar: ${shap.pillars.civics.gdpVsSq}`);
    assert.equal(shap.pillars.spending.gdpVsSq, 0);
    assert.equal(shap.pillars.trade.gdpVsSq, 0);
    for (const metric of ["gdpVsSq", "todayMedVsSq", "todayQ1VsSq", "tomorrowVsSq"]) {
      const sum = SHAPLEY_PILLARS.reduce((acc, p) => acc + shap.pillars[p][metric], 0);
      assert.ok(Math.abs(sum - shap.totals[metric]) < 1e-12, `Fed Shapley ${metric} residual=${sum - shap.totals[metric]}`);
    }

    // Net Migration lens + Split View B="uniform" (*u)
    assert.equal(session.setLensId("sim-migration"), true);
    assert.equal(app.state.lens.id, "sim-migration");
    assert.equal(session.openSplitView("uniform"), true);
    assert.equal(session.isSplitOpen, true);
    assert.equal(app.state.compare.presetId, "uniform");
    assert.equal(app.state.compare.simView.stateOverrideCount, 0);
    assert.equal(app.state.compare.simView.fedSig, "");

    replayHash = session.getHashValue();
    assert.equal(replayHash, "3.sq.10.mg_310FLTX_930CA*u");

    // Share card passes fail-closed provenance with Scenario Lab badge
    const cmpShare = app.composeShareInfo();
    assert.equal(cmpShare.simClaimed, true);
    assert.equal(cmpShare.compareClaimed, true);
    assert.match(cmpShare.badge, /Scenario Lab/);

    // B5: Command Economy + Three-State Contrast preserves BOTH national regime and federalism scenario in labels & Share Card
    session.applyPreset("command_economy");
    session.setTurn(10);
    assert.ok(turnEl.innerHTML.includes("Command + CA") && turnEl.innerHTML.includes("vs Uniform"),
      `B5 Split View topbar must compose short national + federalism vs Uniform: ${turnEl.innerHTML}`);
    const b5Share = app.composeShareInfo();
    assert.match(b5Share.subtitle, /Command Economy/, `B5 Split Share Card subtitle must preserve national regime: ${b5Share.subtitle}`);
    assert.match(b5Share.subtitle, /Three-State Contrast/, `B5 Split Share Card subtitle must preserve federalism scenario: ${b5Share.subtitle}`);
    assert.match(b5Share.fileName, /command_economy.*ca_tx_fl/, `B5 Split fileName must include both slugs: ${b5Share.fileName}`);

    // Mirror symmetry E2E: ca_tx_fl_mirror (310CA_930FLTX) flips CA positive and TX/FL negative + state_fiscal_squeeze:FL@Y8, TX@Y9
    session.closeSplitView();
    assert.ok(turnEl.innerHTML.includes("Command Economy") && turnEl.innerHTML.includes("Three-State Contrast"),
      `B5 single-view topbar must compose full national + federalism: ${turnEl.innerHTML}`);
    const b5SingleShare = app.composeShareInfo();
    assert.match(b5SingleShare.title, /Command Economy/, `B5 single Share Card title must preserve national regime: ${b5SingleShare.title}`);
    assert.match(b5SingleShare.title, /Three-State Contrast/, `B5 single Share Card title must preserve federalism scenario: ${b5SingleShare.title}`);
    assert.match(b5SingleShare.fileName, /command_economy.*ca_tx_fl/, `B5 single fileName must include both slugs: ${b5SingleShare.fileName}`);
    session.applyPreset("status_quo");
    session.setTurn(10);
    session.applyFederalismScenario("ca_tx_fl_mirror");
    assert.equal(session.federalismScenarioId, "ca_tx_fl_mirror");
    assert.equal(session.fedSig, "310CA_930FLTX");
    const mByAbbr = Object.fromEntries(session.getState().regional.states.map((s) => [s.abbr, s]));
    assert.ok(mByAbbr.CA.net_migration > 0 && mByAbbr.CA.gdpVsSq > 0.05,
      `Mirror CA must flip positive: mig=${mByAbbr.CA.net_migration} gdp=${mByAbbr.CA.gdpVsSq}`);
    assert.ok(mByAbbr.TX.net_migration < 0 && mByAbbr.TX.gdpVsSq < -0.05,
      `Mirror TX must flip negative: mig=${mByAbbr.TX.net_migration} gdp=${mByAbbr.TX.gdpVsSq}`);
    assert.ok(mByAbbr.FL.net_migration < 0 && mByAbbr.FL.gdpVsSq < -0.05,
      `Mirror FL must flip negative: mig=${mByAbbr.FL.net_migration} gdp=${mByAbbr.FL.gdpVsSq}`);
    const mirrorEvts = app.state.simView.events || [];
    const flSqueeze = mirrorEvts.find((e) => e.id === "state_fiscal_squeeze" && e.stateAbbr === "FL");
    const txSqueeze = mirrorEvts.find((e) => e.id === "state_fiscal_squeeze" && e.stateAbbr === "TX");
    assert.ok(flSqueeze && flSqueeze.onsetTurn === 8, `expected state_fiscal_squeeze:FL@Y8, got ${JSON.stringify(flSqueeze)}`);
    assert.ok(txSqueeze && txSqueeze.onsetTurn === 9, `expected state_fiscal_squeeze:TX@Y9, got ${JSON.stringify(txSqueeze)}`);

    // B4: attempting a 9th distinct state policy package rejects cleanly with a toast and preserves valid #sim=
    session.clearStateOverrides();
    const eightStates = ["AL", "AZ", "CA", "CO", "FL", "GA", "IL", "NY"];
    const deltas = [-0.06, -0.05, -0.04, -0.03, -0.02, -0.01, 0.01, 0.02];
    for (let i = 0; i < eightStates.length; i++) {
      session.setStateOverride(eightStates[i], { taxDelta: deltas[i], housing: null, labour: null });
    }
    assert.equal(session.stateOverrideCount, 8);
    const hashAt8 = session.getHashValue();
    assert.ok(hashAt8 && hashAt8.startsWith("3.sq."), `8 distinct groups must encode cleanly: ${hashAt8}`);
    const toastCountBefore = app.toasts.length;
    const res9 = session.setStateOverride("TX", { taxDelta: 0.03, housing: null, labour: null });
    assert.equal(res9, null, "B4: 9th distinct state policy group must be rejected");
    assert.equal(session.stateOverrideCount, 8, "B4: stateOverrideCount must remain 8");
    assert.equal(session.getHashValue(), hashAt8, "B4: valid #sim= hash preserved after 9th-group rejection");
    assert.ok(app.toasts.length > toastCountBefore && /8 distinct state policy packages/i.test(app.toasts[app.toasts.length - 1]),
      `B4: expected cap toast, got ${JSON.stringify(app.toasts)}`);

    session.close();
  });

  // Cold-load replay of #sim=3.sq.10.mg_310FLTX_930CA*u restores exact Federalism state, Uniform Split View, and preserves sim-migration (S9)
  await withMockEnv({ initialHash: `#sim=${replayHash}` }, async () => {
    const exploreLens = { id: "density", name: "Population Density", format: "int", domain: [1, 1000] };
    const app = createMockApp({ exploreLens, useRealHash: true });
    const api = installEconSim(app);

    for (let i = 0; i < 40 && !api.isOpen; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(api.isOpen, true);
    const s = api.session;
    assert.equal(s.turn, 10);
    assert.equal(s.lensId, "sim-migration", "S9: explicit sim-migration lens must be preserved on *u hydrate");
    assert.equal(s.federalismScenarioId, "ca_tx_fl");
    assert.equal(s.stateOverrideCount, 3);
    assert.equal(s.isSplitOpen, true);
    assert.equal(app.state.compare.presetId, "uniform");
    assert.equal(s.getHashValue(), replayHash);

    const byAbbr = Object.fromEntries(s.getState().regional.states.map((st) => [st.abbr, st]));
    assert.ok(Math.abs(byAbbr.CA.gdpVsSq - refCaGdpVsSq) < 1e-12);
    assert.ok(Math.abs(byAbbr.TX.gdpVsSq - refTxGdpVsSq) < 1e-12);
    assert.ok(Math.abs(byAbbr.FL.gdpVsSq - refFlGdpVsSq) < 1e-12);

    api.close();
    app.hash.flush();
  });

  // S9: cold-load #sim=3.sq.10.pr_310FLTX_930CA*u upgrades flat sim-prosperity -> sim-growth on SQ + Uniform Split View
  await withMockEnv({ initialHash: "#sim=3.sq.10.pr_310FLTX_930CA*u" }, async () => {
    const exploreLens = { id: "density", name: "Population Density", format: "int", domain: [1, 1000] };
    const app = createMockApp({ exploreLens, useRealHash: true });
    const api = installEconSim(app);

    for (let i = 0; i < 40 && !api.isOpen; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(api.isOpen, true);
    assert.equal(api.session.isSplitOpen, true);
    assert.equal(app.state.compare.presetId, "uniform");
    assert.equal(api.session.lensId, "sim-growth", "S9: SQ + Uniform *u hydrate must upgrade sim-prosperity -> sim-growth");

    api.close();
    app.hash.flush();
  });
});

test("v0.5 end-to-end: External Shocks (energy_shock + ai_boom), AK/HI split & override rejection, and legacy #sim=2.cm.10 v2 link replay", async () => {
  let shockHash = null;
  let refEnergyGdp = null;

  await withMockEnv({}, async () => {
    const exploreLens = { id: "income", name: "Median Income", format: "usd", domain: [35000, 120000] };
    const app = createMockApp({ exploreLens });
    const session = createSimSession(app);

    await session.open();

    // 1. AK/HI off-map display split conservation + strict rejection of AK/HI state overrides
    session.setTurn(5);
    const reg5 = session.getState().regional;
    const akHiSplit = app.state.simView.akHiSplit;
    assert.ok(akHiSplit && akHiSplit.AK && akHiSplit.HI, "simView exposes display-only akHiSplit");
    assert.ok(
      Math.abs(akHiSplit.AK.population + akHiSplit.HI.population - reg5.akHi.population) < 1e-6,
      "AK + HI population must conserve AK_HI unit",
    );
    session.setStateOverride("AK", { taxDelta: 0.04, housing: "rent_freeze_alloc", labour: null });
    session.setStateOverride("HI", { taxDelta: -0.03, housing: "by_right_abundance", labour: null });
    assert.equal(session.stateOverrideCount, 0, "off-map AK/HI overrides must be strictly rejected");
    assert.equal(session.fedSig, "");

    // 2. External Shock: energy_shock (Y2) -> same-shock labels, sqNoShockTurn baseline delta, HUD chip & hash
    session.applyPreset("nordic_model");
    session.setTurn(3);
    session.setShock({ id: "energy_shock", onset: 2 });
    assert.equal(session.shock.id, "energy_shock");
    assert.equal(session.shockSig, "en2");
    assert.equal(app.state.simView.shockSig, "en2");
    assert.equal(session.hud.el.querySelector("[data-shock-badge]").hidden, false);
    assert.ok(session.hud.el.querySelector("[data-shock-baseline]"), "HUD renders Shock on baseline readout");
    assert.match(session.hud.el.querySelector('[data-card="today"]').textContent, /\(same shock\)/);

    const energySnap = session.getState();
    assert.ok(energySnap.sqNoShockTurn, "session.getState() exposes sqNoShockTurn baseline");
    assert.ok(
      energySnap.sqTurnState.gdpHat < energySnap.sqNoShockTurn.gdpHat - 0.005,
      `energy_shock must depress SQ baseline vs no-shock SQ: ${energySnap.sqTurnState.gdpHat} vs ${energySnap.sqNoShockTurn.gdpHat}`,
    );

    shockHash = session.getHashValue();
    assert.ok(shockHash.includes("-en2"), `expected -en2 shock token in ${shockHash}`);
    refEnergyGdp = app.state.simView.national.gdp;

    // Switch to ai_boom + free_market at Turn 10 -> positive GDP vs same-shock SQ & positive shock baseline boost
    session.applyPreset("free_market");
    session.setTurn(10);
    session.setShock({ id: "ai_boom", onset: 2 });
    assert.equal(session.shockSig, "ai2");
    const aiSnap = session.getState();
    assert.ok(
      aiSnap.sqTurnState.gdpHat > aiSnap.sqNoShockTurn.gdpHat + 0.005,
      `ai_boom must raise SQ baseline vs no-shock SQ: ${aiSnap.sqTurnState.gdpHat} vs ${aiSnap.sqNoShockTurn.gdpHat}`,
    );
    assert.ok(app.state.simView.national.gdpHat > app.state.simView.sqNational.gdpHat);

    session.close();
  });

  // 3. Cold-load replay of #sim=3.…-en2 restores exact shock & GDP
  await withMockEnv({ initialHash: `#sim=${shockHash}` }, async () => {
    const exploreLens = { id: "density", name: "Population Density", format: "int", domain: [1, 1000] };
    const app = createMockApp({ exploreLens, useRealHash: true });
    const api = installEconSim(app);

    for (let i = 0; i < 40 && !api.isOpen; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(api.isOpen, true);
    assert.equal(api.session.shock.id, "energy_shock");
    assert.equal(api.session.shockSig, "en2");
    assert.equal(api.session.turn, 3);
    assert.ok(Math.abs(app.state.simView.national.gdp - refEnergyGdp) < 1e-6);

    api.close();
    app.hash.flush();
  });

  // 4. Legacy #sim=2.cm.10 & #sim=2.nd.10*fm replay -> PRESETS_V2_FROZEN, B3(a) clearLegacyReplay on edits, B3(b) v2 Split B
  await withMockEnv({ initialHash: "#sim=2.cm.10" }, async () => {
    const exploreLens = { id: "density", name: "Population Density", format: "int", domain: [1, 1000] };
    const app = createMockApp({ exploreLens, useRealHash: true });
    const api = installEconSim(app);

    try {
      for (let i = 0; i < 40 && !api.isOpen; i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(api.isOpen, true);
      const s = api.session;
      assert.equal(s.isV2Legacy, true);
      assert.equal(s.isV1Legacy, false);
      assert.equal(s.turn, 10);
      assert.equal(s.presetId, "command_economy");
      assert.deepEqual(app.state.simView.policy, PRESETS_V2_FROZEN.command_economy);
      assert.equal(app.state.simView.policy.housing, "status_quo_zoning", "v2 link replays with frozen status_quo_zoning");
      assert.equal(s.hud.el.querySelector("[data-v2-badge]").hidden, false, "v2 link badge visible");
      assert.equal(s.hud.el.querySelector("[data-v1-badge]").hidden, true);
      const v2Share = app.composeShareInfo();
      assert.match(v2Share.badge, /v2 link/);

      // B3(a): applyRules clears isV2Legacy & re-detects presetId ("custom") so frozen v0.2 schedule is never mislabeled as v3 preset
      s.applyRules({ soe_quad: 0.24 });
      assert.equal(s.isV2Legacy, false, "B3(a): applyRules clears isV2Legacy");
      assert.equal(s.presetId, "custom", "B3(a): frozen v2 command_economy re-detects as custom under v3");
      assert.equal(s.hud.el.querySelector("[data-v2-badge]").hidden, true);
      assert.ok(!/v2 link/.test(app.composeShareInfo().badge));
    } finally {
      api.close();
      app.hash.flush();
    }
  });

  // B3(a) shock/state edits on #sim=2.fm.10 + B3(b) v2 Split View #sim=2.nd.10*fm
  await withMockEnv({ initialHash: "#sim=2.nd.10*fm" }, async () => {
    const exploreLens = { id: "density", name: "Population Density", format: "int", domain: [1, 1000] };
    const app = createMockApp({ exploreLens, useRealHash: true });
    const api = installEconSim(app);

    try {
      for (let i = 0; i < 40 && !api.isOpen; i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(api.isOpen, true);
      const s = api.session;
      assert.equal(s.isV2Legacy, true);
      assert.equal(s.isSplitOpen, true);
      assert.deepEqual(app.state.compare.simView.policy, PRESETS_V2_FROZEN.free_market,
        "B3(b): 2.nd.10*fm must build B side from PRESETS_V2_FROZEN.free_market");
      assert.match(app.state.compare.label, /\(v0\.2\)/, "B3(b): v2 Split View B side labeled with (v0.2)");

      // setShock clears isV2Legacy cleanly
      s.setShock({ id: "energy_shock", onset: 2 });
      assert.equal(s.isV2Legacy, false, "B3(a): setShock clears isV2Legacy");
      assert.equal(s.hud.el.querySelector("[data-v2-badge]").hidden, true);
    } finally {
      api.close();
      app.hash.flush();
    }
  });

  await withMockEnv({ initialHash: "#sim=2.fm.10" }, async () => {
    const exploreLens = { id: "density", name: "Population Density", format: "int", domain: [1, 1000] };
    const app = createMockApp({ exploreLens, useRealHash: true });
    const api = installEconSim(app);

    try {
      for (let i = 0; i < 40 && !api.isOpen; i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(api.isOpen, true);
      const s = api.session;
      assert.equal(s.isV2Legacy, true);
      assert.equal(s.presetId, "free_market");
      // setStateOverride clears isV2Legacy AND re-detects frozen v0.2 free_market as "custom"
      s.setStateOverride("CA", { taxDelta: 0.03, housing: null, labour: null });
      assert.equal(s.isV2Legacy, false, "B3(a): setStateOverride clears isV2Legacy");
      assert.equal(s.presetId, "custom", "B3(a): frozen v0.2 free_market must re-detect as custom after state override");
    } finally {
      api.close();
      app.hash.flush();
    }
  });
});

// ---------------------------------------------------------------------------
// 7. Extension registry & pure LF hygiene across all v0.5 EconSim files
// ---------------------------------------------------------------------------
test("web/js/ext/index.js registers econSim and all owned files use pure LF", () => {
  const extIndexSrc = fs.readFileSync(path.join(ROOT, "web", "js", "ext", "index.js"), "utf8");
  assert.ok(extIndexSrc.includes("./econSim/index.js"), "ext/index.js must list ./econSim/index.js");

  const ownedFiles = [
    "web/js/main.js",
    "web/js/app/share.js",
    "web/index.html",
    "web/js/ext/econSim/projection.js",
    "web/js/ext/econSim/session.js",
    "web/js/ext/econSim/index.js",
    "web/js/ext/econSim/hud.js",
    "web/js/ext/econSim/civics.js",
    "web/js/ext/econSim/dials.js",
    "web/js/ext/econSim/waterfall.js",
    "web/js/ext/econSim/splitView.js",
    "web/js/ext/econSim/placeCard.js",
    "web/js/ext/econSim/akhiInset.js",
    "web/js/ext/econSim/mapCues.js",
    "web/css/econsim.css",
    "web/css/econsim-drawer.css",
    "web/css/econsim-place.css",
    "web/css/econsim-lab.css",
    "web/js/ext/index.js",
    "tests/js/core_hooks.test.js",
    "tests/js/integration.test.js",
  ];
  for (const rel of ownedFiles) {
    const raw = fs.readFileSync(path.join(ROOT, rel));
    assert.equal(raw.includes(0x0d), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
