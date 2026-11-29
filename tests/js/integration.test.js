import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildBaseline } from "../../web/js/sim/baseline.js";
import { run } from "../../web/js/sim/engine.js";
import { projectTurn } from "../../web/js/sim/regional.js";
import { getPresetPolicy } from "../../web/js/sim/presets.js";
import { encodeSimHash } from "../../web/js/sim/codec.js";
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
    if (k === "class") {
      this._classes = new Set(String(v).split(/\s+/).filter(Boolean));
      this.className = [...this._classes].join(" ");
    }
  }
  getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
  hasAttribute(k) { return this._attrs.has(k); }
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
  click() {
    const list = this._listeners.get("click") || [];
    for (const fn of [...list]) fn({ target: this });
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
    selectedCity: null,
    selectedState: null,
    cityBadges: null,
  };
  const overlays = [];
  const shareDecorators = [];
  const topButtons = [];
  const toasts = [];
  let invalidateCount = 0;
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
    on: events.on,
    off: events.off,
    emit: events.emit,
    invalidate() {
      invalidateCount++;
    },
    registerOverlay(o) {
      overlays.push(o);
      return () => {
        const idx = overlays.indexOf(o);
        if (idx >= 0) overlays.splice(idx, 1);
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
      };
      for (const fn of [...shareDecorators]) {
        const next = fn(out, app);
        if (next && typeof next === "object") out = next;
      }
      return out;
    },
    get overlays() { return overlays; },
    get shareDecorators() { return shareDecorators; },
    get topButtons() { return topButtons; },
    get toasts() { return toasts; },
    get invalidateCount() { return invalidateCount; },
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
    assert.equal(session.getHashValue(), "1.sq.0");

    // Switch to Command Economy and step to Year 10
    session.applyPreset("command_economy");
    const revBeforeStep = session.rev;
    for (let i = 0; i < 10; i++) session.step(1);
    assert.equal(session.turn, 10);
    assert.equal(app.state.simView.year, 2035);
    assert.ok(session.rev > revBeforeStep);
    assert.ok(app.state.simView.national.shortage > 0.15, "Command Economy Year 10 must produce shortages");
    assert.ok(turnEl.innerHTML.includes("2035") && turnEl.innerHTML.includes("Command Economy"));
    assert.equal(session.getHashValue(), "1.cm.10");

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
  assert.equal(coldHash, "1.nd.10.sh");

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
// 5. Extension registry & pure LF hygiene across Wave 2C + Wave 3 owned files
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
    "web/js/ext/index.js",
    "tests/js/core_hooks.test.js",
    "tests/js/integration.test.js",
  ];
  for (const rel of ownedFiles) {
    const raw = fs.readFileSync(path.join(ROOT, rel));
    assert.equal(raw.includes(0x0d), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
