import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  FLAGSHIP_SCENARIOS,
  SCENARIO_BY_SLUG,
  SCENARIO_CATEGORIES,
  getScenarioHash,
  findScenarioByHash,
} from "../../web/js/sim/scenarios.js";
import { decodeSimHash, encodeSimHash } from "../../web/js/sim/codec.js";
import { PARAMS_V3, withOverrides } from "../../web/js/sim/params.js";
import { STRESS_BUNDLES } from "../../web/js/sim/sensitivity.js";
import { MODEL_VERSION } from "../../web/js/sim/types.js";
import { createEmitter, createHashState } from "../../web/js/app/api.js";
import {
  createScenarioGallery,
  buildScenarioCardGroups,
  formatFederalismDirection,
  getCompareActionHash,
} from "../../web/js/ext/econSim/scenarioGallery.js";
import { createSimSession } from "../../web/js/ext/econSim/session.js";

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
// Minimal real-DOM-faithful harness (non-Array HTMLCollection `.children`!)
// ---------------------------------------------------------------------------
const VOID_TAGS = new Set([
  "input", "br", "hr", "img", "meta", "link",
  "line", "circle", "polyline", "polygon", "path", "rect",
]);

function decodeHtml(str) {
  return String(str)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&mdash;/g, "\u2014")
    .replace(/&times;/g, "\u00d7")
    .replace(/&#9733;/g, "\u2605");
}

function makeHtmlCollection(list) {
  // Real browsers return live HTMLCollection, NOT Array (no .find/.filter/.map).
  const col = {
    get length() { return list.length; },
    item(i) { return list[i] ?? null; },
    [Symbol.iterator]() { return list[Symbol.iterator](); },
  };
  return new Proxy(col, {
    get(target, prop) {
      if (typeof prop === "string" && /^\d+$/.test(prop)) return list[Number(prop)];
      return target[prop];
    },
  });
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
    const segs = part.trim().match(/(?:\[[^\]]*\]|[^\s])+/g) || [];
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
  parent._children = [];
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

class MockEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.key = init.key ?? "";
    this.shiftKey = Boolean(init.shiftKey);
    this.ctrlKey = Boolean(init.ctrlKey);
    this.metaKey = Boolean(init.metaKey);
    this.altKey = Boolean(init.altKey);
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

class MockElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.id = "";
    this._className = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.scrollTop = 0;
    this.clientHeight = 400;
    this.parentNode = null;
    this._children = [];
    this._textParts = [];
    this._attrs = new Map();
    this._classes = new Set();
    this._listeners = { capture: new Map(), bubble: new Map() };
    this._innerHTML = "";
    this.style = {
      _props: new Map(),
      setProperty(k, v) { this._props.set(k, String(v)); },
      getPropertyValue(k) { return this._props.get(k) ?? ""; },
    };
    this.dataset = new Proxy({}, {
      get: (_, prop) => {
        if (typeof prop !== "string") return undefined;
        return this._attrs.get("data-" + prop.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()));
      },
      set: (_, prop, val) => {
        this._attrs.set("data-" + String(prop).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()), String(val));
        return true;
      },
    });
    this.classList = {
      add: (...cs) => { for (const c of cs) if (c) this._classes.add(c); this._className = [...this._classes].join(" "); },
      remove: (...cs) => { for (const c of cs) this._classes.delete(c); this._className = [...this._classes].join(" "); },
      toggle: (c, force) => {
        const on = force === undefined ? !this._classes.has(c) : Boolean(force);
        if (on) this._classes.add(c); else this._classes.delete(c);
        this._className = [...this._classes].join(" ");
        return on;
      },
      contains: (c) => this._classes.has(c),
    };
  }
  get className() { return this._className; }
  set className(v) {
    this._classes = new Set(String(v || "").split(/\s+/).filter(Boolean));
    this._className = [...this._classes].join(" ");
  }
  get children() {
    return makeHtmlCollection(this._children);
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(v) {
    this._innerHTML = String(v);
    this._textParts = [];
    parseInto(this, this._innerHTML);
  }
  get textContent() {
    return this._textParts.join("") + this._children.map((c) => c.textContent).join("");
  }
  set textContent(v) {
    const s = String(v);
    this._innerHTML = s;
    this._children = [];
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
    this._children.push(child);
    return child;
  }
  contains(node) {
    if (node === this) return true;
    return this._children.some((c) => c.contains(node));
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode._children.indexOf(this);
    if (idx >= 0) this.parentNode._children.splice(idx, 1);
    this.parentNode = null;
  }
  addEventListener(type, fn, opts) {
    const phase = (opts === true || opts?.capture) ? "capture" : "bubble";
    if (!this._listeners[phase].has(type)) this._listeners[phase].set(type, []);
    this._listeners[phase].get(type).push(fn);
  }
  removeEventListener(type, fn, opts) {
    const phase = (opts === true || opts?.capture) ? "capture" : "bubble";
    const list = this._listeners[phase].get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  dispatchEvent(ev) {
    const event = ev instanceof MockEvent ? ev : new MockEvent(ev?.type || String(ev), ev);
    if (!event.target) event.target = this;
    const chain = [];
    let cur = this;
    while (cur) {
      chain.unshift(cur);
      cur = cur.parentNode;
    }
    const win = globalThis.window;
    if (win) chain.unshift(win);

    for (const node of chain) {
      if (event._stopped) break;
      const list = node._listeners?.capture?.get(event.type) || [];
      event.currentTarget = node;
      for (const fn of [...list]) {
        if (event._stoppedImmediate) break;
        fn(event);
      }
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      if (event._stopped) break;
      const node = chain[i];
      if (!event.bubbles && node !== this) continue;
      const list = node._listeners?.bubble?.get(event.type) || [];
      event.currentTarget = node;
      for (const fn of [...list]) {
        if (event._stoppedImmediate) break;
        fn(event);
      }
    }
    return !event.defaultPrevented;
  }
  click() {
    return this.dispatchEvent(new MockEvent("click", { bubbles: true, target: this }));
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
      for (const c of node._children) {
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

function withMockEnv(fn) {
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

  const mockLoc = { hash: "", pathname: "/", search: "", href: "http://127.0.0.1:8770/" };
  const mockHist = {
    replaceState: (_st, _title, url) => {
      const idx = String(url).indexOf("#");
      mockLoc.hash = idx >= 0 ? String(url).slice(idx) : "";
    },
    pushState: (_st, _title, url) => {
      const idx = String(url).indexOf("#");
      mockLoc.hash = idx >= 0 ? String(url).slice(idx) : "";
    },
  };

  const winListeners = { capture: new Map(), bubble: new Map() };
  const mockWin = {
    location: mockLoc,
    history: mockHist,
    innerWidth: 1440,
    innerHeight: 900,
    _listeners: winListeners,
    addEventListener(type, fn, opts) {
      const phase = (opts === true || opts?.capture) ? "capture" : "bubble";
      if (!winListeners[phase].has(type)) winListeners[phase].set(type, []);
      winListeners[phase].get(type).push(fn);
    },
    removeEventListener(type, fn, opts) {
      const phase = (opts === true || opts?.capture) ? "capture" : "bubble";
      const list = winListeners[phase].get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const event = ev instanceof MockEvent ? ev : new MockEvent(ev?.type || String(ev), ev);
      if (!event.target) event.target = mockWin;
      for (const phase of ["capture", "bubble"]) {
        if (event._stopped) break;
        const list = winListeners[phase].get(event.type) || [];
        for (const fn of [...list]) {
          if (event._stoppedImmediate) break;
          fn(event);
        }
      }
      return !event.defaultPrevented;
    },
  };

  const mockDoc = {
    head,
    body,
    documentElement: docEl,
    activeElement: null,
    createElement: (tag) => new MockElement(tag),
    getElementById: (id) => {
      const walk = (n) => {
        if (n.id === id) return n;
        for (const c of n._children) {
          const found = walk(c);
          if (found) return found;
        }
        return null;
      };
      return walk(body) || walk(head);
    },
    contains: (node) => body.contains(node) || head.contains(node),
  };

  globalThis.document = mockDoc;
  globalThis.window = mockWin;
  globalThis.location = mockLoc;
  globalThis.history = mockHist;
  globalThis.fetch = async (url) => {
    if (String(url).includes("macro_baseline.json")) {
      return { ok: true, status: 200, json: async () => RAW_DATA.macro };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const cleanup = () => {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
    globalThis.history = prevHist;
    globalThis.fetch = prevFetch;
  };

  try {
    const res = fn({ doc: mockDoc, win: mockWin, body, head, loc: mockLoc });
    if (res && typeof res.then === "function") {
      return res.finally(cleanup);
    }
    cleanup();
    return res;
  } catch (err) {
    cleanup();
    throw err;
  }
}

function makeMockApp() {
  const events = createEmitter();
  const hash = createHashState({
    read: () => ({}),
    apply: () => {},
    busy: () => false,
  });
  const state = {
    lens: null,
    simView: null,
    simHash: null,
    simScenario: null,
    compare: null,
    selCity: null,
    selState: null,
    mode: "explore",
  };
  const toasts = [];
  const app = {
    data: {
      nation: RAW_DATA.nation,
      states: RAW_DATA.states,
      cities: RAW_DATA.cities,
      trade: RAW_DATA.trade,
      world: RAW_DATA.world,
      districts: RAW_DATA.districts,
      macro_baseline: RAW_DATA.macro,
    },
    state,
    hash,
    on: events.on,
    emit: events.emit,
    getMode: () => state.mode,
    setLens: (lens) => {
      state.lens = lens;
      events.emit("lens", lens);
    },
    invalidate: () => {},
    registerOverlay: () => () => {},
    registerStaticLayer: () => () => {},
    registerShareDecorator: () => () => {},
    ui: {
      toast: (msg) => toasts.push(msg),
    },
    _toasts: toasts,
  };
  return app;
}

// ---------------------------------------------------------------------------
// 1. Standalone Gallery render: 9 cards across 4 categories, zero thumbnails,
//    honest PARAMS_V3 footer, zero hardcoded hashes in source
// ---------------------------------------------------------------------------
test("scenarioGallery renders 9 typographic cards across 4 categories with live PARAMS_V3 footer and zero hardcoded hashes", () => {
  const src = fs.readFileSync(path.join(ROOT, "web", "js", "ext", "econSim", "scenarioGallery.js"), "utf8");
  assert.ok(!/#sim=3\./.test(src), "scenarioGallery.js must not hand-type #sim=3. hashes");
  assert.ok(!/3\.fm\.10|3\.nd\.10|3\.sq\.10/.test(src), "scenarioGallery.js must derive hashes dynamically from scenarios.js");

  const groups = buildScenarioCardGroups(FLAGSHIP_SCENARIOS);
  assert.equal(groups.length, 9, "10 flagship scenarios pair into 9 visible cards");
  assert.equal(groups.filter((g) => g.mirror).length, 1, "exactly 1 paired federalism card");

  withMockEnv(({ body }) => {
    const gal = createScenarioGallery({});
    body.appendChild(gal.el);
    assert.equal(gal.el.id, "econsim-gallery");
    assert.equal(gal.isOpen(), false);
    assert.equal(gal.el.hidden, true);

    gal.open();
    assert.equal(gal.isOpen(), true);
    assert.equal(gal.el.hidden, false);

    // Zero thumbnails
    assert.equal(gal.el.querySelectorAll("img").length, 0, "typographic cards must not use <img> thumbnails");

    // 5 filter pills: All + 4 categories
    const pills = gal.el.querySelectorAll(".es-gal-pill");
    assert.equal(pills.length, 1 + SCENARIO_CATEGORIES.length);
    assert.deepEqual(
      pills.map((p) => p.dataset.category),
      ["All", "Core Regimes", "Trade & Money", "External Shocks", "State Federalism"],
    );

    // 9 rendered cards initially
    const cards = gal.el.querySelectorAll(".es-gal-card");
    assert.equal(cards.length, 9);
    assert.equal(cards.filter((c) => c.dataset.category === "Core Regimes").length, 4);
    assert.equal(cards.filter((c) => c.dataset.category === "Trade & Money").length, 2);
    assert.equal(cards.filter((c) => c.dataset.category === "External Shocks").length, 2);
    assert.equal(cards.filter((c) => c.dataset.category === "State Federalism").length, 1);

    // Footer disclaimer text
    const footerText = gal.el.querySelector(".es-gallery-note")?.textContent || "";
    assert.match(footerText, new RegExp(`All figures computed live from ${MODEL_VERSION}.*stylized simulations, not forecasts\\.`));

    // Before previews arrive, cards display ellipsis placeholders
    const firstUp = cards[0].querySelector("[data-metric-up]");
    assert.equal(firstUp.textContent.trim(), "\u2026");

    gal.destroy();
  });
});

// ---------------------------------------------------------------------------
// 2. Paired three-state-contrast <-> three-state-mirror ⇄ Mirror toggle
// ---------------------------------------------------------------------------
test("paired State Federalism card toggles cleanly between three-state-contrast and three-state-mirror", () => {
  assert.equal(formatFederalismDirection(SCENARIO_BY_SLUG["three-state-contrast"]), "CA \u2191 / TX\u00b7FL \u2193");
  assert.equal(formatFederalismDirection(SCENARIO_BY_SLUG["three-state-mirror"]), "TX\u00b7FL \u2191 / CA \u2193");

  withMockEnv(({ body }) => {
    const launched = [];
    const gal = createScenarioGallery({
      onLaunch: (hash, sc) => launched.push({ hash, slug: sc.slug }),
      onPreview: () => ({
        "three-state-contrast": { upValue: 0.077, downValue: -0.076, sparkActive: [0, 0.04, 0.077], sparkSq: [0, -0.04, -0.076], sparkZeroLine: true, pending: false },
        "three-state-mirror": { upValue: 0.082, downValue: -0.078, sparkActive: [0, 0.04, 0.082], sparkSq: [0, -0.04, -0.078], sparkZeroLine: true, pending: false },
      }),
    });
    body.appendChild(gal.el);
    gal.open();

    const fedCard = gal.el.querySelector('[data-card-id="three-state-contrast"]');
    assert.ok(fedCard);
    assert.equal(fedCard.dataset.slug, "three-state-contrast");
    assert.equal(fedCard.querySelector("[data-mirror-dir]").textContent.trim(), "CA \u2191 / TX\u00b7FL \u2193");
    assert.equal(fedCard.querySelector("[data-metric-up]").textContent.trim(), "+7.7%");
    assert.equal(fedCard.querySelector("[data-metric-down]").textContent.trim(), "\u22127.6%");

    // Flip to mirror
    const mirrorBtn = fedCard.querySelector('[data-mirror="three-state-contrast"]');
    assert.ok(mirrorBtn);
    assert.equal(mirrorBtn.getAttribute("aria-pressed"), "false");
    mirrorBtn.click();

    assert.equal(fedCard.dataset.slug, "three-state-mirror");
    assert.equal(fedCard.querySelector("[data-mirror-dir]").textContent.trim(), "TX\u00b7FL \u2191 / CA \u2193");
    assert.equal(fedCard.querySelector('[data-mirror="three-state-contrast"]').getAttribute("aria-pressed"), "true");
    assert.equal(fedCard.querySelector("[data-metric-up]").textContent.trim(), "+8.2%");
    assert.equal(fedCard.querySelector("[data-metric-down]").textContent.trim(), "\u22127.8%");
    assert.equal(fedCard.querySelector(".es-gal-title").textContent, SCENARIO_BY_SLUG["three-state-mirror"].title);

    // Clicking Launch while mirrored emits exact three-state-mirror hash
    fedCard.querySelector('[data-gal-act="launch"]').click();
    assert.equal(launched.length, 1);
    assert.equal(launched[0].slug, "three-state-mirror");
    assert.equal(launched[0].hash, getScenarioHash("three-state-mirror"));
    assert.equal(gal.isOpen(), false);

    // Reopen and flip back to contrast
    gal.open();
    const fedCard2 = gal.el.querySelector('[data-card-id="three-state-contrast"]');
    fedCard2.querySelector('[data-mirror="three-state-contrast"]').click();
    assert.equal(fedCard2.dataset.slug, "three-state-contrast");
    assert.equal(fedCard2.querySelector("[data-mirror-dir]").textContent.trim(), "CA \u2191 / TX\u00b7FL \u2193");

    gal.destroy();
  });
});

// ---------------------------------------------------------------------------
// 3. Category filtering across All + 4 categories
// ---------------------------------------------------------------------------
test("category filter pills filter visible cards accurately and keep aria-pressed synced", () => {
  withMockEnv(({ body }) => {
    const gal = createScenarioGallery({});
    body.appendChild(gal.el);
    gal.open();

    const expectedCounts = {
      "All": 9,
      "Core Regimes": 4,
      "Trade & Money": 2,
      "External Shocks": 2,
      "State Federalism": 1,
    };

    for (const [cat, expected] of Object.entries(expectedCounts)) {
      const pill = gal.el.querySelector(`.es-gal-pill[data-category="${cat}"]`);
      assert.ok(pill, `missing pill for ${cat}`);
      pill.click();
      const cards = gal.el.querySelectorAll(".es-gal-card");
      assert.equal(cards.length, expected, `category "${cat}" should display ${expected} card(s)`);
      if (cat !== "All") {
        assert.ok(cards.every((c) => c.dataset.category === cat));
      }
      const activePills = gal.el.querySelectorAll('.es-gal-pill[aria-pressed="true"]');
      assert.equal(activePills.length, 1);
      assert.equal(activePills[0].dataset.category, cat);
    }

    gal.destroy();
  });
});

// ---------------------------------------------------------------------------
// 4. Launch & Split Compare / Open Single callbacks emit exact canonical sim3 hashes
// ---------------------------------------------------------------------------
test("Launch and Compare/Single actions emit exact canonical sim3 hashes for every flagship scenario", () => {
  withMockEnv(({ body }) => {
    const events = [];
    const gal = createScenarioGallery({
      onLaunch: (hash, sc) => events.push({ kind: "launch", hash, slug: sc.slug }),
      onCompare: (hash, sc) => events.push({ kind: "compare", hash, slug: sc.slug }),
    });
    body.appendChild(gal.el);

    for (const sc of FLAGSHIP_SCENARIOS) {
      gal.open();
      if (sc.slug === "three-state-mirror") {
        const fedCard = gal.el.querySelector('[data-card-id="three-state-contrast"]');
        if (fedCard.dataset.slug !== "three-state-mirror") {
          fedCard.querySelector('[data-mirror="three-state-contrast"]').click();
        }
      } else if (sc.slug === "three-state-contrast") {
        const fedCard = gal.el.querySelector('[data-card-id="three-state-contrast"]');
        if (fedCard.dataset.slug !== "three-state-contrast") {
          fedCard.querySelector('[data-mirror="three-state-contrast"]').click();
        }
      }

      const card = gal.el.querySelector(`.es-gal-card[data-slug="${sc.slug}"]`);
      assert.ok(card, `card for ${sc.slug} must be rendered`);

      const launchBtn = card.querySelector('[data-gal-act="launch"]');
      const compareBtn = card.querySelector('[data-gal-act="compare"]');
      assert.ok(launchBtn && compareBtn);
      assert.equal(launchBtn.textContent.trim(), sc.compare ? "Launch Split" : "Launch");
      assert.equal(compareBtn.textContent.trim(), sc.compare ? "Open Single" : "Split Compare");

      // Test Launch
      events.length = 0;
      launchBtn.click();
      assert.equal(events.length, 1);
      assert.equal(events[0].kind, "launch");
      assert.equal(events[0].hash, getScenarioHash(sc));
      assert.ok(decodeSimHash(events[0].hash), `launch hash for ${sc.slug} must decode cleanly`);

      // Test Compare / Open Single
      gal.open();
      const card2 = gal.el.querySelector(`.es-gal-card[data-slug="${sc.slug}"]`);
      events.length = 0;
      card2.querySelector('[data-gal-act="compare"]').click();
      assert.equal(events.length, 1);
      assert.equal(events[0].kind, "compare");
      const expectedAlt = getCompareActionHash(sc);
      assert.equal(events[0].hash, expectedAlt);
      const decodedAlt = decodeSimHash(events[0].hash);
      assert.ok(decodedAlt, `compare/single hash for ${sc.slug} must decode cleanly`);
      if (sc.compare) {
        assert.equal(decodedAlt.comparePreset, null, `${sc.slug} Open Single must drop comparePreset`);
      } else {
        assert.equal(decodedAlt.comparePreset, sc.requiresRegional ? "uniform" : "status_quo");
      }
    }

    gal.destroy();
  });
});

// ---------------------------------------------------------------------------
// 5. Capture-phase Escape, scroll-key safety, map hotkey blocking, and clean destroy()
// ---------------------------------------------------------------------------
test("capture-phase Escape closes gallery and blocks bubble listeners, scroll keys do not preventDefault, destroy() unhooks", () => {
  withMockEnv(({ body, win }) => {
    let closeCalls = 0;
    const gal = createScenarioGallery({
      onClose: () => { closeCalls += 1; },
    });
    body.appendChild(gal.el);

    const bubbleReceived = [];
    const onWinBubble = (e) => bubbleReceived.push(e.key);
    win.addEventListener("keydown", onWinBubble, false);

    // While closed, Escape passes straight through
    const closedEsc = new MockEvent("keydown", { key: "Escape", target: body });
    body.dispatchEvent(closedEsc);
    assert.deepEqual(bubbleReceived, ["Escape"]);
    assert.equal(closedEsc.defaultPrevented, false);

    // Open gallery -> Escape must preventDefault + stopImmediatePropagation + close
    bubbleReceived.length = 0;
    gal.open();
    const openEsc = new MockEvent("keydown", { key: "Escape", target: gal.el });
    gal.el.dispatchEvent(openEsc);
    assert.equal(gal.isOpen(), false);
    assert.equal(closeCalls, 1);
    assert.equal(openEsc.defaultPrevented, true);
    assert.equal(openEsc._stoppedImmediate, true);
    assert.deepEqual(bubbleReceived, [], "bubble window keydown must not receive swallowed Escape");

    // Reopen -> ArrowDown inside gallery body stops propagation WITHOUT preventDefault (preserves scroll!)
    gal.open();
    const bodyEl = gal.el.querySelector("[data-gallery-body]");
    const scrollEv = new MockEvent("keydown", { key: "ArrowDown", target: bodyEl });
    bodyEl.dispatchEvent(scrollEv);
    assert.equal(scrollEv.defaultPrevented, false, "keyboard scrolling inside modal must not call preventDefault()");
    assert.equal(scrollEv._stopped, true, "scroll key must not bubble to map pan listener");
    assert.deepEqual(bubbleReceived, []);

    // Map hotkey 'w' swallowed while open
    const mapKeyEv = new MockEvent("keydown", { key: "w", target: body });
    body.dispatchEvent(mapKeyEv);
    assert.equal(mapKeyEv.defaultPrevented, true);
    assert.deepEqual(bubbleReceived, []);

    // destroy() removes modal from DOM and detaches capture keydown listener
    const beforeListeners = (win._listeners.capture.get("keydown") || []).length;
    assert.ok(beforeListeners >= 1);
    gal.destroy();
    assert.equal(gal.isOpen(), false);
    assert.equal(body.contains(gal.el), false);
    assert.equal((win._listeners.capture.get("keydown") || []).length, beforeListeners - 1);

    win.removeEventListener("keydown", onWinBubble, false);
  });
});

// ---------------------------------------------------------------------------
// 6. Live session integration: open({ openGallery: true }), previewScenarios
//    (sync national + async federalism slice + cache), Launch from gallery,
//    lazy sensitivity + benchmarks, and app.state.simHash lifecycle
// ---------------------------------------------------------------------------
test("session wires openGallery, sync+async previewScenarios hydration, live Launch, lazy sensitivity, and simHash", async () => {
  await withMockEnv(async ({ body }) => {
    const app = makeMockApp();
    const session = createSimSession(app);
    try {

    // Boot session directly into Scenario Gallery via open({ openGallery: true })
    await session.open({ openGallery: true });
    assert.equal(session.isOpen, true);
    assert.ok(session.getBaseline(), "getBaseline() exposes loaded baseline");
    assert.ok(session.gallery && session.gallery.isOpen(), "open({ openGallery: true }) opens Gallery after boot");
    assert.equal(app.state.simHash, session.getHashValue());
    assert.equal(app.state.simScenario, null, "initial turn-0 SQ does not match a curated flagship hash");

    // Immediately after open(): all 8 national cards are hydrated synchronously with live ▲/▼ + SVG sparklines,
    // while the paired federalism card is still pending ("…") until the async setTimeout(0) slice runs.
    const natCard = session.gallery.el.querySelector('.es-gal-card[data-slug="nordic-welfare-tradeoff"]');
    assert.ok(natCard);
    const natUp = natCard.querySelector("[data-metric-up]").textContent.trim();
    const natDown = natCard.querySelector("[data-metric-down]").textContent.trim();
    assert.match(natUp, /^\+\d+\.\d%$/, `expected positive live Nordic Q1 lift, got ${natUp}`);
    assert.match(natDown, /^\u2212\d+\.\d%$/, `expected negative live Nordic hours tradeoff, got ${natDown}`);
    assert.ok(natCard.querySelector("[data-spark-wrap] svg.es-spark"), "national card renders inline SVG sparkline immediately");

    const fedCard = session.gallery.el.querySelector('[data-card-id="three-state-contrast"]');
    assert.ok(fedCard);
    assert.equal(fedCard.querySelector("[data-metric-up]").textContent.trim(), "\u2026", "federalism card starts pending before async slice");
    assert.ok(fedCard.querySelector(".es-gal-spark-pending"), "federalism sparkline shows ellipsis placeholder before async slice");

    // Wait for non-blocking setTimeout(..., 0) regional preview slice
    await new Promise((resolve) => setTimeout(resolve, 25));

    const fedUp = fedCard.querySelector("[data-metric-up]").textContent.trim();
    const fedDown = fedCard.querySelector("[data-metric-down]").textContent.trim();
    assert.match(fedUp, /^\+\d+\.\d%$/, `expected positive live TX GDP lift after async slice, got ${fedUp}`);
    assert.match(fedDown, /^\u2212\d+\.\d%$/, `expected negative live CA GDP tradeoff after async slice, got ${fedDown}`);
    assert.ok(fedCard.querySelector("[data-spark-wrap] svg.es-spark"), "federalism card renders inline SVG sparkline after async slice");

    // Flip to mirror — already cached by async slice, so numbers hydrate immediately!
    fedCard.querySelector('[data-mirror="three-state-contrast"]').click();
    assert.equal(fedCard.dataset.slug, "three-state-mirror");
    assert.match(fedCard.querySelector("[data-metric-up]").textContent.trim(), /^\+\d+\.\d%$/);
    assert.match(fedCard.querySelector("[data-metric-down]").textContent.trim(), /^\u2212\d+\.\d%$/);

    // Second previewScenarios call hits cache synchronously for all 10 scenarios (including regional!)
    let asyncCalled = false;
    const cachedMap = session.previewScenarios(FLAGSHIP_SCENARIOS, () => { asyncCalled = true; });
    assert.equal(Object.keys(cachedMap).length, FLAGSHIP_SCENARIOS.length);
    for (const sc of FLAGSHIP_SCENARIOS) {
      assert.equal(cachedMap[sc.slug].pending, false, `${sc.slug} must be served synchronously from cache`);
      assert.ok(Number.isFinite(cachedMap[sc.slug].upValue));
      assert.ok(Number.isFinite(cachedMap[sc.slug].downValue));
      assert.equal(cachedMap[sc.slug].modelVersion, MODEL_VERSION);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(asyncCalled, false, "cached previewScenarios must not schedule redundant async slice");

    // Launch three-state-mirror directly from Gallery card -> hydrates session + Split View + app.state.simHash!
    fedCard.querySelector('[data-gal-act="launch"]').click();
    assert.equal(session.gallery.isOpen(), false);
    assert.equal(session.turn, 10);
    assert.equal(session.lensMetric, "migration");
    assert.equal(session.isSplitOpen, true);
    assert.equal(session.comparePresetId, "uniform");
    assert.equal(session.federalismScenarioId, "ca_tx_fl_mirror");
    const expectedMirrorHash = getScenarioHash("three-state-mirror");
    assert.equal(session.getHashValue(), expectedMirrorHash);
    assert.equal(app.state.simHash, expectedMirrorHash);
    assert.equal(app.state.simScenario?.slug, "three-state-mirror");
    assert.equal(session.getScenarioHashMatch()?.slug, "three-state-mirror");

    // Open gallery again and launch a national split scenario (free-market-vs-nordic)
    assert.equal(session.openGallery(), true);
    assert.equal(session.gallery.isOpen(), true);
    const fmCard = session.gallery.el.querySelector('.es-gal-card[data-slug="free-market-vs-nordic"]');
    fmCard.querySelector('[data-gal-act="launch"]').click();
    assert.equal(session.presetId, "free_market");
    assert.equal(session.turn, 10);
    assert.equal(session.isSplitOpen, true);
    assert.equal(session.comparePresetId, "nordic_model");
    assert.equal(app.state.simHash, getScenarioHash("free-market-vs-nordic"));
    assert.equal(app.state.simScenario?.slug, "free-market-vs-nordic");
    assert.equal(findScenarioByHash(app.state.simHash)?.slug, "free-market-vs-nordic");

    // Lazy sensitivity & empirical benchmarks: cached per schedule+shock+fed+rules+turn
    const sens1 = session.requestSensitivity();
    assert.ok(sens1 && sens1.sensitivity && sens1.benchmarks);
    assert.equal(sens1.sensitivity.turn, 10);
    assert.equal(sens1.sensitivity.dials.length, 14);
    assert.equal(sens1.benchmarks.insideCount, 6);
    assert.equal(sens1.benchmarks.evaluatedCount, 6);

    // Repeat call returns exact cached objects
    const sens2 = session.requestSensitivity();
    assert.strictEqual(sens2.sensitivity, sens1.sensitivity, "sensitivity must hit cache on identical key");
    assert.strictEqual(sens2.benchmarks, sens1.benchmarks, "benchmarks must hit cache on identical baseline");

    // Changing turn invalidates sensitivity cache (while keeping benchmarks cached)
    session.setTurn(5);
    const sens3 = session.requestSensitivity();
    assert.notStrictEqual(sens3.sensitivity, sens1.sensitivity, "sensitivity must recompute on turn change");
    assert.equal(sens3.sensitivity.turn, 5);
    assert.strictEqual(sens3.benchmarks, sens1.benchmarks);

    // Opening Model Book triggers lazy onRequestSensitivity into civics.robustness + dials
    session.openModelBook();
    assert.equal(session.gallery.isOpen(), false);
    const robEl = session.civics.el.querySelector(".es-robustness");
    if (robEl) {
      assert.match(robEl.textContent, /6 of 6 inside reference corridor/);
    }

    // Opening Civics closes Gallery, and closing session nulls simHash & simScenario & removes gallery
    session.openGallery();
    assert.equal(session.gallery.isOpen(), true);
    session.openCivics();
    assert.equal(session.gallery.isOpen(), false);

    session.close();
    assert.equal(session.isOpen, false);
    assert.equal(app.state.simHash, null);
    assert.equal(app.state.simScenario, null);
    assert.equal(body.contains(session.gallery.el), false);
    } finally {
      session.destroy();
      app.hash.flush?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 7. Gallery CSS responsive & coarse-pointer contracts + pure LF check
// ---------------------------------------------------------------------------
test("econsim-gallery.css defines 3-col desktop, 2-col tablet, 1-col 100dvh mobile, 44px touch targets, and 0 CRLF on owned files", () => {
  const css = fs.readFileSync(path.join(ROOT, "web", "css", "econsim-gallery.css"), "utf8");
  assert.ok(css.includes("#econsim-gallery.modal"));
  assert.ok(css.includes("repeat(3, minmax(0, 1fr))"), "desktop 3-column grid");
  assert.ok(css.includes("repeat(2, minmax(0, 1fr))"), "tablet 2-column grid");
  assert.match(css, /@media\s*\(\s*max-width:\s*700px\s*\)/, "700px mobile breakpoint");
  assert.ok(css.includes("100dvh"), "full-bleed 100dvh mobile modal");
  assert.match(css, /@media\s*\(\s*pointer:\s*coarse\s*\)/, "coarse pointer touch target block");
  assert.ok(css.includes("44px"), "44px minimum touch targets");
  assert.ok(css.includes(".es-gal-arrow.warn") && css.includes(".es-gal-metric-val.warn"), "amber warn tone CSS rules");

  for (const rel of [
    "web/js/ext/econSim/scenarioGallery.js",
    "web/css/econsim-gallery.css",
    "web/js/ext/econSim/session.js",
    "tests/js/v10_gallery.test.js",
  ]) {
    const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(!raw.includes("\r"), `${rel} must use pure LF line endings (0 CRLF)`);
  }
});

// ---------------------------------------------------------------------------
// 8. Wave 3B Fable B2 (10/10 flagship round-trip + shortage guard), S7 (labelA),
//    B4/Carbon S2 (custom rules benchmarks), QA S2 (applyHashValue closes modals),
//    N2 (--econsim-top reset), and N9 (closed previewScenarios guard)
// ---------------------------------------------------------------------------
test("Wave 3B: all 10 flagship scenarios preserve canonical hash, lens & labelA; custom rules update benchmarks; applyHashValue closes modals", async () => {
  await withMockEnv(async ({ doc }) => {
    const app = makeMockApp();
    const session = createSimSession(app);
    try {
      // N9: previewScenarios before open() returns pending stubs without throwing or fetching
      const closedPrev = session.previewScenarios([FLAGSHIP_SCENARIOS[0]]);
      assert.equal(closedPrev[FLAGSHIP_SCENARIOS[0].slug].pending, true);
      assert.equal(session.getBaseline(), null, "closed previewScenarios must not fetch baseline");

      // B2 full 10/10 gate: every flagship scenario opens with exact canonical hash & declared lens!
      for (const sc of FLAGSHIP_SCENARIOS) {
        const expectedHash = getScenarioHash(sc);
        await session.open({ initialHash: expectedHash });
        assert.equal(
          session.lensMetric,
          sc.lens,
          `${sc.slug}: expected active lens "${sc.lens}", got "${session.lensMetric}"`,
        );
        assert.equal(
          session.getHashValue(),
          expectedHash,
          `${sc.slug}: canonical hash must survive open()`,
        );
        assert.equal(
          session.getScenarioHashMatch()?.slug,
          sc.slug,
          `${sc.slug}: getScenarioHashMatch() must match exact scenario`,
        );
        assert.equal(app.state.simScenario?.slug, sc.slug);

        // S7: curated custom scenarios expose labelA on simView, HUD, and Split View (never "Custom Policy")
        if (sc.labelA) {
          assert.equal(app.state.simView.customLabel, sc.labelA, `${sc.slug}: simView.customLabel must be "${sc.labelA}"`);
          assert.equal(app.state.simView.presetLabel, sc.labelA);
          assert.equal(session.getState().customLabel, sc.labelA);
          const hudRegime = session.hud.el.querySelector("[data-regime-name]")?.textContent || "";
          assert.equal(hudRegime, sc.labelA, `${sc.slug}: HUD must display "${sc.labelA}" instead of Custom Policy`);
          if (sc.compare) {
            const plaqueA = session.splitView.el.querySelector(".es-split-plaque-a")?.textContent || "";
            assert.ok(plaqueA.includes(sc.labelA), `${sc.slug}: Split View Plaque A should show "${sc.labelA}", got "${plaqueA}"`);
          }
        }
      }

      // Explicitly double-check energy-shock-caps-vs-markets keeps shortage lens on B=status_quo
      await session.open({ initialHash: getScenarioHash("energy-shock-caps-vs-markets") });
      assert.equal(session.lensMetric, "shortage");
      assert.equal(session.isSplitOpen, true);
      assert.equal(session.comparePresetId, "status_quo");

      // Conversely, a market-price regime on shortage + B=status_quo still demotes to growth
      session.applyPreset("nordic_model");
      session.closeSplitView();
      session.setLensId("shortage");
      session.openSplitView("status_quo");
      assert.equal(session.lensMetric, "growth", "market-price regime on shortage + B=status_quo still demotes to growth");

      // QA S2: live applyHashValue() closes open Gallery & Civics modals before hydrating
      session.openGallery();
      assert.equal(session.gallery.isOpen(), true);
      await session.applyHashValue(getScenarioHash("tariff-wall"));
      assert.equal(session.gallery.isOpen(), false, "applyHashValue must close open Gallery modal");
      assert.equal(session.presetId, "tariff_wall");

      session.openCivics();
      assert.equal(session.civics.isOpen, true);
      await session.applyHashValue(getScenarioHash("nordic-welfare-tradeoff"));
      assert.equal(session.civics.isOpen, false, "applyHashValue must close open Civics modal");
      assert.equal(session.presetId, "nordic_model");

      // Fable B4 / Carbon S2: requestSensitivity evaluates benchmarks under custom params & keys cache by rSig
      const defaultSens = session.requestSensitivity();
      assert.equal(defaultSens.benchmarks.insideCount, 6, "default PARAMS_V3 passes 6/6 benchmarks");

      const supplyParams = withOverrides(STRESS_BUNDLES.skeptical_supply.overrides, PARAMS_V3);
      const supplyDirect = session.requestSensitivity({ params: supplyParams });
      assert.notStrictEqual(supplyDirect.benchmarks, defaultSens.benchmarks, "custom params must bypass default benchmark cache");
      assert.ok(
        supplyDirect.benchmarks.insideCount < 6,
        `skeptical_supply custom rules must reveal corridor misses (< 6), got ${supplyDirect.benchmarks.insideCount}/6`,
      );

      session.applyRules(STRESS_BUNDLES.skeptical_supply.overrides);
      const supplyActive = session.requestSensitivity();
      assert.equal(supplyActive.benchmarks.insideCount, supplyDirect.benchmarks.insideCount);
      assert.ok(supplyActive.benchmarks.insideCount < 6);
      // Cache hit on repeated call with same active rules
      const supplyActive2 = session.requestSensitivity();
      assert.strictEqual(supplyActive2.benchmarks, supplyActive.benchmarks);

      // Reset rules restores 6/6 benchmarks
      session.resetRules();
      const restored = session.requestSensitivity();
      assert.equal(restored.benchmarks.insideCount, 6);

      // N2: close() resets both --econsim-h and --econsim-top to 0px
      doc.documentElement.style.setProperty("--econsim-top", "99px");
      session.close();
      assert.equal(doc.documentElement.style.getPropertyValue("--econsim-h"), "0px");
      assert.equal(doc.documentElement.style.getPropertyValue("--econsim-top"), "0px");
    } finally {
      session.destroy();
      app.hash.flush?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 9. Wave 3B Gallery polish: B3 warn tone (◆ amber), Carbon N1 exclusionary_zoning,
//    Fable N6 filter-pill ArrowDown/PageDown body scroll
// ---------------------------------------------------------------------------
test("Wave 3B gallery: warn-tone cards use ◆ amber styling, exclusionary_zoning direction works, filter-pill arrow keys scroll body", () => {
  // Carbon N1: zero-tax-delta exclusionary_zoning vs by_right_abundance
  const zeroTaxFed = {
    simSpec: {
      stateOverrides: {
        CA: { taxDelta: 0, housing: "exclusionary_zoning", labour: null },
        TX: { taxDelta: 0, housing: "by_right_abundance", labour: null },
      },
    },
  };
  assert.equal(formatFederalismDirection(zeroTaxFed), "CA \u2191 / TX \u2193");
  const staleKeyFed = {
    simSpec: {
      stateOverrides: {
        CA: { taxDelta: 0, housing: "restrictive_zoning", labour: null },
      },
    },
  };
  assert.equal(formatFederalismDirection(staleKeyFed), "", "stale restrictive_zoning must not match");

  withMockEnv(({ body, win }) => {
    const gal = createScenarioGallery({
      onPreview: () => ({
        "command-economy": { upValue: 0.515, downValue: -0.682, sparkActive: [1, 0.5, 0.32], sparkSq: [1, 1.1, 1.2], pending: false },
        "energy-shock-caps-vs-markets": { upValue: 0.006, downValue: -0.059, sparkActive: [1, 0.97, 0.94], sparkSq: [1, 0.99, 0.98], pending: false },
        "nordic-welfare-tradeoff": { upValue: 0.199, downValue: -0.111, sparkActive: [1, 1.05, 1.12], sparkSq: [1, 1.09, 1.20], pending: false },
      }),
    });
    body.appendChild(gal.el);
    gal.open();

    // B3: command-economy & energy-shock-caps-vs-markets render amber warn row with ◆ glyph and unsigned pp1
    for (const [slug, expectedVal] of [
      ["command-economy", "51.5 pp"],
      ["energy-shock-caps-vs-markets", "0.6 pp"],
    ]) {
      const card = gal.el.querySelector(`.es-gal-card[data-slug="${slug}"]`);
      assert.ok(card, `card ${slug} must render`);
      const upRow = card.querySelector(".es-gal-up");
      assert.ok(upRow.classList.contains("es-gal-metric"), `${slug} must have .es-gal-metric`);
      assert.ok(upRow.classList.contains("is-warn"), `${slug} warn row must have .is-warn`);
      const glyph = upRow.querySelector(".es-gal-arrow");
      assert.equal(glyph.textContent, "\u25c6", `${slug} must use neutral ◆ glyph instead of ▲`);
      assert.ok(glyph.classList.contains("warn"));
      const valEl = upRow.querySelector("[data-metric-up]");
      assert.ok(valEl.classList.contains("warn"));
      assert.equal(valEl.textContent.trim(), expectedVal);
    }

    // Standard positive upside keeps green ▲ glyph
    const ndUpRow = gal.el.querySelector('.es-gal-card[data-slug="nordic-welfare-tradeoff"] .es-gal-up');
    assert.equal(ndUpRow.classList.contains("is-warn"), false);
    assert.equal(ndUpRow.querySelector(".es-gal-arrow").textContent, "\u25b2");
    assert.ok(ndUpRow.querySelector("[data-metric-up]").classList.contains("up"));

    // N6: ArrowDown / PageDown while focus is on a filter pill scrolls .es-gallery-body without map pan
    const bubbleReceived = [];
    const onWinBubble = (e) => bubbleReceived.push(e.key);
    win.addEventListener("keydown", onWinBubble, false);

    const pill = gal.el.querySelector('.es-gal-pill[data-category="All"]');
    const bodyEl = gal.el.querySelector("[data-gallery-body]");
    assert.equal(bodyEl.scrollTop, 0);

    const downEv = new MockEvent("keydown", { key: "ArrowDown", target: pill });
    pill.dispatchEvent(downEv);
    assert.ok(bodyEl.scrollTop > 0, "ArrowDown on filter pill must scroll .es-gallery-body");
    assert.deepEqual(bubbleReceived, [], "ArrowDown must not bubble to map pan");

    const afterDown = bodyEl.scrollTop;
    const pgDownEv = new MockEvent("keydown", { key: "PageDown", target: pill });
    pill.dispatchEvent(pgDownEv);
    assert.ok(bodyEl.scrollTop > afterDown, "PageDown on filter pill must scroll .es-gallery-body further");
    assert.deepEqual(bubbleReceived, []);

    const upEv = new MockEvent("keydown", { key: "ArrowUp", target: pill });
    pill.dispatchEvent(upEv);
    assert.ok(bodyEl.scrollTop < afterDown + 340, "ArrowUp on filter pill scrolls .es-gallery-body back up");

    win.removeEventListener("keydown", onWinBubble, false);
    gal.destroy();
  });
});
