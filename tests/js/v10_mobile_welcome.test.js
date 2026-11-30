import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { install as installEconSim, WELCOME_STORAGE_KEY } from "../../web/js/ext/econSim/index.js";
import { createSimHud } from "../../web/js/ext/econSim/hud.js";
import {
  createSplitView,
  formatSplitPlaqueLabel,
  formatSplitLabelB,
  UNIFORM_COMPARE_ID,
  UNIFORM_COMPARE_LABEL,
} from "../../web/js/ext/econSim/splitView.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");

// ---------------------------------------------------------------------------
// Minimal DOM + Event + localStorage harness (zero external deps, pure ESM)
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

// Non-Array HTMLCollection-like wrapper to enforce real-browser DOM guardrails.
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

class MockElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.id = "";
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.href = "";
    this.parentNode = null;
    this._children = [];
    this._textParts = [];
    this._attrs = new Map();
    this._classes = new Set();
    this._listeners = new Map();
    this._innerHTML = "";
    this._captured = [];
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
  get children() { return makeHtmlCollection(this._children); }
  get firstChild() { return this._children[0] ?? null; }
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
    if (k === "href") this.href = String(v);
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
  insertBefore(child, ref) {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    const idx = this._children.indexOf(ref);
    if (idx >= 0) this._children.splice(idx, 0, child);
    else this._children.push(child);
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
  setPointerCapture(pid) { this._captured.push(pid); }
  releasePointerCapture(pid) {
    const idx = this._captured.indexOf(pid);
    if (idx >= 0) this._captured.splice(idx, 1);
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
    event.defaultPrevented = Boolean(event.defaultPrevented);
    event.propagationStopped = Boolean(event.propagationStopped);
    event.preventDefault = () => { event.defaultPrevented = true; };
    event.stopPropagation = () => { event.propagationStopped = true; };
    const bubbles = event.bubbles !== false;
    let cur = this;
    while (cur && !event.propagationStopped) {
      const list = cur._listeners.get(event.type) || [];
      event.currentTarget = cur;
      for (const fn of [...list]) fn(event);
      if (!bubbles) break;
      cur = cur.parentNode;
    }
    return event;
  }
  click() {
    return this.dispatchEvent({ type: "click", bubbles: true, target: this });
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
  getBoundingClientRect() {
    return { width: 1200, height: 120, top: 40, left: 0, right: 1200, bottom: 160 };
  }
}

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
    _map: map,
  };
}

function withEnv({ initialHash = "", innerWidth = 1280, storage = null } = {}, fn) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;
  const prevFetch = globalThis.fetch;
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const prevRO = globalThis.ResizeObserver;

  const head = new MockElement("head");
  const body = new MockElement("body");
  const docEl = new MockElement("html");
  docEl.appendChild(head);
  docEl.appendChild(body);

  const findById = (node, id) => {
    if (node.id === id) return node;
    for (const c of node._children) {
      const hit = findById(c, id);
      if (hit) return hit;
    }
    return null;
  };

  const doc = {
    head,
    body,
    documentElement: docEl,
    createElement: (tag) => new MockElement(tag),
    getElementById: (id) => findById(docEl, id),
    contains: (el) => docEl.contains(el),
  };

  const ls = storage || createMockStorage();
  const winListeners = new Map();
  const win = {
    innerWidth,
    innerHeight: innerWidth <= 700 ? 844 : 900,
    localStorage: ls,
    matchMedia(query) {
      const m = String(query).match(/max-width:\s*(\d+)px/);
      const matches = m ? win.innerWidth <= Number(m[1]) : false;
      return { matches, media: query };
    },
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

  const loc = { pathname: "/", search: "", hash: initialHash };
  const fetchCalls = [];
  const mockFetch = async (url) => {
    fetchCalls.push(String(url));
    return { ok: false, status: 500, async json() { return null; } };
  };

  const roInstances = [];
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

  globalThis.document = doc;
  globalThis.window = win;
  globalThis.location = loc;
  globalThis.fetch = mockFetch;
  Object.defineProperty(globalThis, "localStorage", {
    value: ls,
    configurable: true,
    writable: true,
  });

  const restore = () => {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
    globalThis.fetch = prevFetch;
    if (prevStorageDesc) {
      Object.defineProperty(globalThis, "localStorage", prevStorageDesc);
    } else {
      delete globalThis.localStorage;
    }
    globalThis.ResizeObserver = prevRO;
  };

  try {
    const out = fn({ doc, win, loc, ls, fetchCalls, roInstances });
    if (out && typeof out.then === "function") return out.finally(restore);
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

function createStubApp({ simHashValue = null } = {}) {
  const events = new Map();
  const hashHandlers = new Map();
  return {
    state: { simView: null, compare: null, lens: null },
    ui: {
      addTopButton(opts) {
        const b = document.createElement("button");
        b.id = opts.id || "";
        b.addEventListener("click", (e) => opts.onClick?.(e, b));
        document.body.appendChild(b);
        return b;
      },
      toast() {},
    },
    hash: {
      value(k) { return k === "sim" ? simHashValue : null; },
      register(k, h) {
        hashHandlers.set(k, h);
        return () => hashHandlers.delete(k);
      },
      _handlers: hashHandlers,
    },
    on(ev, fn) {
      if (!events.has(ev)) events.set(ev, []);
      events.get(ev).push(fn);
      return () => {
        const list = events.get(ev);
        if (!list) return;
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      };
    },
    emit(ev, payload) {
      for (const fn of [...(events.get(ev) || [])]) fn(payload);
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Static Welcome Strip (#econsim-welcome) + Explore Zero-Fetch + CSS Injection
// ---------------------------------------------------------------------------
test("index.js mounts static #econsim-welcome on empty hash with zero fetch, injects econsim-mobile.css, and skips econsim-gallery.css until open()", async () => {
  await withEnv({ initialHash: "" }, async ({ doc, fetchCalls }) => {
    let sessionLoaderCalls = 0;
    const app = createStubApp();
    const api = installEconSim(app, {
      loadSession: async () => {
        sessionLoaderCalls++;
        throw new Error("must not load session on Explore boot");
      },
    });

    await new Promise((r) => setTimeout(r, 15));

    // Zero-fetch Explore guarantee
    assert.equal(fetchCalls.length, 0, "Explore boot must make zero fetch calls");
    assert.equal(sessionLoaderCalls, 0, "Explore boot must NOT import session.js");
    assert.equal(api.isOpen, false);

    // Stylesheet injection contract
    assert.ok(doc.getElementById("econsim-css"), "injects econsim.css on install");
    assert.ok(doc.getElementById("econsim-mobile-css"), "injects econsim-mobile.css on install");
    assert.equal(doc.getElementById("econsim-gallery-css"), null, "defers econsim-gallery.css until session open()");

    // Welcome strip static DOM & copy
    const welcome = doc.getElementById("econsim-welcome");
    assert.ok(welcome, "mounts #econsim-welcome when location.hash is empty");
    assert.match(welcome.textContent, /Policy simulator on this map\. Stylized, not a forecast\./);
    const galleryBtn = welcome.querySelector('[data-act="welcome-gallery"]');
    assert.ok(galleryBtn && galleryBtn.textContent.trim() === "Browse scenarios");
    const aboutLink = welcome.querySelector('a[href="about.html"]');
    assert.ok(aboutLink && aboutLink.textContent.trim() === "About");
    const dismissBtn = welcome.querySelector('[data-act="welcome-dismiss"]');
    assert.ok(dismissBtn && dismissBtn.textContent.includes("\u2715"));
  });
});

test("index.js skips #econsim-welcome when location.hash is present (#sim= or Explore hash) and honors localStorage dismissal", async () => {
  // 1. #sim= hash present -> skip welcome strip
  await withEnv({ initialHash: "#sim=3.nd.10" }, ({ doc }) => {
    const app = createStubApp({ simHashValue: "3.nd.10" });
    installEconSim(app, { loadSession: async () => ({ createSimSession: () => ({ open: async () => {}, close() {}, isOpen: false }) }) });
    assert.equal(doc.getElementById("econsim-welcome"), null, "must skip #econsim-welcome when #sim= is present");
  });

  // 2. Non-sim Explore hash present -> skip welcome strip
  await withEnv({ initialHash: "#lens=income" }, ({ doc }) => {
    const app = createStubApp();
    installEconSim(app);
    assert.equal(doc.getElementById("econsim-welcome"), null, "must skip #econsim-welcome when any hash is present");
  });

  // 3. Dismiss writes localStorage and prevents re-mount on next boot
  const sharedStorage = createMockStorage();
  await withEnv({ initialHash: "", storage: sharedStorage }, ({ doc, ls }) => {
    const app = createStubApp();
    installEconSim(app);
    const welcome = doc.getElementById("econsim-welcome");
    assert.ok(welcome);
    welcome.querySelector('[data-act="welcome-dismiss"]').click();
    assert.equal(ls.getItem(WELCOME_STORAGE_KEY), "1", "dismiss writes usaciv.welcomeDismissed=1");
    assert.equal(doc.getElementById("econsim-welcome"), null, "dismiss removes #econsim-welcome");
  });

  await withEnv({ initialHash: "", storage: sharedStorage }, ({ doc }) => {
    const app = createStubApp();
    installEconSim(app);
    assert.equal(doc.getElementById("econsim-welcome"), null, "dismissed flag skips #econsim-welcome on future boots");
  });
});

test("index.js Browse scenarios hides welcome, injects econsim-gallery.css, forwards open({ openGallery: true }), and auto-hides welcome on sim open", async () => {
  // 1. Clicking "Browse scenarios" forwards open({ openGallery: true }) and calls openGallery()
  await withEnv({ initialHash: "" }, async ({ doc }) => {
    const openCalls = [];
    let galleryOpened = 0;
    const fakeSession = {
      isOpen: false,
      async open(opts) {
        openCalls.push(opts);
        this.isOpen = true;
      },
      openGallery() {
        galleryOpened++;
      },
      close() { this.isOpen = false; },
      getHashValue() { return "3.sq.0"; },
    };

    const app = createStubApp();
    const api = installEconSim(app, {
      loadSession: async () => ({ createSimSession: () => fakeSession }),
    });

    const welcome = doc.getElementById("econsim-welcome");
    assert.ok(welcome);
    welcome.querySelector('[data-act="welcome-gallery"]').click();
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(doc.getElementById("econsim-welcome"), null, "Browse scenarios hides/removes #econsim-welcome");
    assert.ok(doc.getElementById("econsim-gallery-css"), "lazily injects econsim-gallery.css when session opens");
    assert.equal(openCalls.length, 1);
    assert.equal(openCalls[0].openGallery, true, "forwards openGallery: true to session.open(opts)");
    assert.equal(galleryOpened, 1, "invokes session.openGallery() cleanly when not already open");
    assert.equal(api.isOpen, true);
  });

  // 2. Opening simulator via Simulate button / api.open() auto-hides #econsim-welcome
  await withEnv({ initialHash: "" }, async ({ doc }) => {
    const fakeSession = {
      isOpen: false,
      async open() { this.isOpen = true; },
      close() { this.isOpen = false; },
      getHashValue() { return "3.sq.0"; },
    };
    const app = createStubApp();
    const api = installEconSim(app, {
      loadSession: async () => ({ createSimSession: () => fakeSession }),
    });
    assert.ok(doc.getElementById("econsim-welcome"));
    await api.open();
    assert.equal(doc.getElementById("econsim-welcome"), null, "opening session auto-hides #econsim-welcome");
    assert.ok(doc.getElementById("econsim-gallery-css"));
  });
});

// ---------------------------------------------------------------------------
// 2. HUD Scenarios Button, Mobile "⋯" Panel, syncBodyMetrics Guard & AK/HI Slot
// ---------------------------------------------------------------------------
test("hud.js replaces duplicate Civics with Scenarios, adds non-reparenting mobile '⋯' toggle, guards syncBodyMetrics <= 108px, and mounts #econsim-akhi-mobile-slot", () => {
  withEnv({ innerWidth: 390 }, ({ doc, win, roInstances }) => {
    const events = [];
    const hud = createSimHud({
      onOpenCivics: () => events.push("civics"),
      onOpenGallery: () => events.push("gallery"),
      onLensChange: (id) => events.push(`lens:${id}`),
    });

    let mockHeight = 98;
    hud.el.getBoundingClientRect = () => ({
      width: win.innerWidth,
      height: mockHeight,
      top: 40,
      left: 0,
      right: win.innerWidth,
      bottom: 40 + mockHeight,
    });
    hud.mount(doc.body);

    // Primary regime button (:267) keeps data-act="civics"; duplicate (:292) is now Scenarios (data-act="gallery")
    const firstCivics = hud.el.querySelector('[data-act="civics"]');
    assert.ok(firstCivics && firstCivics.classList.contains("es-regime-btn"), "primary regime button retains data-act='civics'");
    const transportCivics = hud.el.querySelectorAll('.es-transport [data-act="civics"]');
    assert.equal(transportCivics.length, 0, "duplicate transport Civics button removed");
    const scenariosBtn = hud.el.querySelector('[data-act="gallery"]');
    assert.ok(scenariosBtn && scenariosBtn.textContent.trim() === "Scenarios", "Scenarios button rendered with data-act='gallery'");

    // Clicking Civics and Scenarios fires callbacks cleanly
    firstCivics.click();
    scenariosBtn.click();
    assert.deepEqual(events, ["civics", "gallery"]);

    // #econsim-akhi-mobile-slot present inside #econsim-strip for v10-akhi phone mount
    const akhiSlot = doc.getElementById("econsim-akhi-mobile-slot");
    assert.ok(akhiSlot, "renders #econsim-akhi-mobile-slot inside #econsim-strip");
    assert.equal(akhiSlot.classList.contains("es-akhi-mobile-slot"), true);
    assert.equal(hud.el.contains(akhiSlot), true);

    // Collapsed phone metrics synced cleanly
    assert.equal(doc.documentElement.style.getPropertyValue("--econsim-h"), "98px");
    assert.equal(doc.documentElement.style.getPropertyValue("--econsim-top"), "98px");

    // Snapshot lens button parent refs before opening "⋯" to verify ZERO DOM reparenting
    const lensPillsBefore = hud.el.querySelectorAll(".es-lens-pill");
    assert.equal(lensPillsBefore.length, 5);
    const lensParentsBefore = lensPillsBefore.map((b) => b.parentNode);

    // Click "⋯" (data-act="more"): toggles .is-more-open & aria-expanded without reparenting
    const moreBtn = hud.el.querySelector('[data-act="more"]');
    assert.ok(moreBtn, "renders mobile '⋯' button with data-act='more'");
    assert.equal(moreBtn.getAttribute("aria-expanded"), "false");

    moreBtn.click();
    assert.equal(hud.isMoreOpen, true);
    assert.equal(hud.el.classList.contains("is-more-open"), true);
    assert.equal(moreBtn.getAttribute("aria-expanded"), "true");

    // Verify ZERO DOM reparenting and lens sync still works seamlessly
    const lensPillsAfter = hud.el.querySelectorAll(".es-lens-pill");
    assert.deepEqual(lensPillsAfter, lensPillsBefore, "toggling '⋯' must NOT reparent lens nodes");
    assert.deepEqual(lensPillsAfter.map((b) => b.parentNode), lensParentsBefore);
    hud.setLens("migration");
    assert.equal(hud.activeLens, "migration");
    assert.equal(hud.el.querySelector('[data-lens="migration"]').classList.contains("active"), true);

    // syncBodyMetrics guard: when "⋯" panel overlays downward to 540px on phone, --econsim-h/--econsim-top stay locked <= 108px!
    mockHeight = 540;
    roInstances[0].trigger();
    const lockedTop = parseInt(doc.documentElement.style.getPropertyValue("--econsim-top"), 10);
    const lockedH = parseInt(doc.documentElement.style.getPropertyValue("--econsim-h"), 10);
    assert.equal(lockedTop, 98, "expanded phone '⋯' overlay must keep --econsim-top locked to collapsed height");
    assert.equal(lockedH, 98, "expanded phone '⋯' overlay must keep --econsim-h locked to collapsed height");
    assert.ok(lockedTop <= 108, `locked mobile height ${lockedTop} must be <= 108px`);

    // Clicking "⋯" again collapses panel cleanly
    moreBtn.click();
    assert.equal(hud.isMoreOpen, false);
    assert.equal(hud.el.classList.contains("is-more-open"), false);
    assert.equal(moreBtn.getAttribute("aria-expanded"), "false");

    // Desktop width (> 700px): ResizeObserver updates height normally
    win.innerWidth = 1280;
    mockHeight = 148;
    roInstances[0].trigger();
    assert.equal(doc.documentElement.style.getPropertyValue("--econsim-h"), "148px");

    hud.destroy();
  });
});

// ---------------------------------------------------------------------------
// 3. Split View Compact Phone Plaques & Handle-Only Hit-Target Support
// ---------------------------------------------------------------------------
test("splitView.js renders compact B-side label, omits inline pointerEvents on divider, and drags cleanly from central handle", () => {
  withEnv({ innerWidth: 390 }, ({ doc }) => {
    assert.equal(formatSplitLabelB("free_market", "Free Market"), "Free Market");
    assert.equal(formatSplitLabelB("nordic_model", "Nordic Model"), "Nordic Model");
    assert.equal(formatSplitLabelB("command_economy", "Command Economy"), "Command");
    assert.equal(formatSplitLabelB("status_quo", "Status Quo 2025"), "Status Quo");
    assert.equal(formatSplitLabelB(UNIFORM_COMPARE_ID, UNIFORM_COMPARE_LABEL), "Uniform");

    let drawCount = 0;
    let invalidateCount = 0;
    const app = {
      w: null,
      cam: { w: 390, h: 844 },
      state: {
        simView: { rev: 1, presetId: "nordic_model", presetLabel: "Nordic Model", stateOverrideCount: 0 },
        compare: null,
      },
      requestDraw() { drawCount++; },
      invalidate() { invalidateCount++; },
      emit() {},
      on() { return () => {}; },
    };

    const sv = createSplitView(app);
    sv.open({
      simViewB: { rev: 1, presetId: "free_market", presetLabel: "Free Market" },
      lensB: null,
      labelA: "Nordic Model",
      labelB: "Free Market",
      presetIdB: "free_market",
    });

    const divider = sv.el.querySelector("[data-split-divider]");
    const handle = sv.el.querySelector("[data-split-handle]");
    const labelA = sv.el.querySelector("[data-split-label-a]");
    const labelB = sv.el.querySelector("[data-split-label-b]");
    assert.ok(divider && handle && labelA && labelB, "renders divider, handle, and compact mobile A/B labels");
    assert.equal(divider.style.pointerEvents, undefined, "divider must NOT inline pointerEvents:auto so phone CSS pointer-events:none wins");
    assert.equal(divider.style.width, undefined, "Fable N1: divider must NOT inline width:24px so CSS controls 24px desktop / 44px phone width");
    assert.equal(labelB.textContent, "Free Market");

    // Drag initiated on central handle bubbles to divider, clamps within [15%, 85%], and calls requestDraw() only
    drawCount = 0;
    invalidateCount = 0;
    handle.dispatchEvent({ type: "pointerdown", bubbles: true, button: 0, pointerId: 7, clientX: 195 });
    assert.deepEqual(handle._captured, [7], "captures pointer on central drag handle");
    handle.dispatchEvent({ type: "pointermove", bubbles: true, pointerId: 7, clientX: 280 });
    assert.equal(app.state.compare.x, 280);
    handle.dispatchEvent({ type: "pointerup", bubbles: true, pointerId: 7, clientX: 280 });
    assert.deepEqual(handle._captured, [], "releases pointer capture cleanly");
    assert.equal(invalidateCount, 0, "handle drag never re-bakes static cache");
    assert.ok(drawCount >= 2);

    // Fable S7: simView.customLabel displays curated scenario label in Plaque A instead of "Custom Policy"
    assert.equal(
      formatSplitPlaqueLabel("Custom Policy", { presetId: "custom", customLabel: "Targeted Price Caps" }),
      "Targeted Price Caps",
      "Fable S7: formatSplitPlaqueLabel promotes simView.customLabel over Custom Policy",
    );
    app.state.simView = {
      rev: 2,
      presetId: "custom",
      presetLabel: "Custom Policy",
      customLabel: "Targeted Price Caps",
      stateOverrideCount: 0,
    };
    sv.update({
      simViewB: { rev: 2, presetId: "status_quo", presetLabel: "Status Quo 2025" },
      labelA: "Custom Policy",
      labelB: "Status Quo 2025",
      presetIdB: "status_quo",
    });
    assert.equal(labelA.textContent, "Targeted Price Caps", "Fable S7: Plaque A displays simView.customLabel");
    assert.equal(labelA.getAttribute("title"), "Targeted Price Caps");
    assert.equal(labelB.textContent, "Status Quo");

    sv.update({
      simViewB: { rev: 3, presetId: UNIFORM_COMPARE_ID, presetLabel: UNIFORM_COMPARE_LABEL },
      labelB: UNIFORM_COMPARE_LABEL,
      presetIdB: UNIFORM_COMPARE_ID,
      hasOverrides: true,
    });
    assert.equal(labelB.textContent, "Uniform");

    sv.destroy();
    assert.equal(doc.body.contains(sv.el), false);
  });
});

// ---------------------------------------------------------------------------
// 4. econsim-mobile.css Key Responsive Rules & Pure LF (0 CRLF) Hygiene
// ---------------------------------------------------------------------------
test("econsim-mobile.css enforces 700px breakpoint, pointer: coarse 44px targets, 100dvh modals, compact split view, and pure LF across all Wave 1A files", () => {
  const css = fs.readFileSync(path.join(ROOT, "web/css/econsim-mobile.css"), "utf8");

  assert.ok(css.includes("@media (max-width: 700px)"), "uses 700px breakpoint matching web/css/style.css:474");
  assert.ok(css.includes("@media (pointer: coarse)"), "defines coarse-pointer touch target rules");
  assert.ok(css.includes("44px"), "widens coarse-pointer touch targets to >= 44px");
  assert.ok(css.includes("100dvh"), "uses full-bleed 100dvh modals on phones");
  assert.ok(css.includes("max-height: 70dvh"), "caps expanded '⋯' overlay at 70dvh");
  assert.ok(css.includes("scroll-snap-type: x mandatory"), "enables horizontal scroll-snap for Row B metric chips");
  assert.ok(css.includes("body.panel-open"), "hides Row B metrics while city/state sheet is open on phones");
  assert.ok(css.includes("#econsim-welcome"), "styles static welcome strip");
  assert.ok(css.includes("#econsim-akhi-mobile-slot"), "styles mobile AK/HI slot inside '⋯' panel");
  assert.ok(css.includes(".es-split-select"), "hides Split View B <select> on phones");
  assert.ok(css.includes(".es-split-label-b"), "shows compact B label on phones");
  assert.ok(css.includes("pointer-events: none"), "sets pointer-events: none on phone split divider line");
  assert.ok(css.includes("pointer-events: auto"), "keeps pointer-events: auto on central split handle");
  assert.ok(css.includes(".es-split-handle") && css.includes(".es-split-close"), "covers split handle & close touch targets");
  assert.ok(css.includes(".es-dial-reset") && css.includes(".es-akhi-pop-close"), "covers dial reset & AK/HI close touch targets");
  assert.ok(css.includes("calc(50vw - 16px)"), "caps phone split plaques below 50% width");

  // Wave 3B Polish assertions (QA S1, Fable S10, Fable N8, QA N2)
  assert.ok(
    css.includes("econsim-scoped mobile & welcome rules") && !css.includes("zero Explore fetch cost"),
    "Fable N8: accurate header comment without 'zero Explore fetch cost'",
  );
  const mobileBlock = css.slice(css.indexOf("@media (max-width: 700px)"), css.indexOf("@media (pointer: coarse)"));
  assert.match(
    mobileBlock,
    /#econsim-modal\s+\.es-modal-actions\s*\{[^}]*flex-wrap:\s*wrap[^}]*max-width:\s*100%/s,
    "QA S1: #econsim-modal .es-modal-actions wraps cleanly within 390px at <= 700px",
  );
  const coarseBlock = css.slice(css.indexOf("@media (pointer: coarse)"));
  assert.ok(
    coarseBlock.includes("#econsim-strip .es-rules-badge::after")
      && coarseBlock.includes("#econsim-strip .es-shock-badge::after")
      && coarseBlock.includes("#econsim-strip .es-fed-badge::after")
      && coarseBlock.includes("#econsim-strip .es-shock-chip::after")
      && coarseBlock.includes("#econsim-strip .es-fed-chip::after")
      && coarseBlock.includes("min-height: 44px"),
    "Fable S10: Row C provenance badges expand coarse tap target to >= 44px via ::after",
  );
  assert.match(
    coarseBlock,
    /#econsim-split-view\s+\.es-split-plaque-a,\s*#econsim-split-view\s+\.es-split-plaque-b\s*\{[^}]*min-height:\s*54px/s,
    "QA N2: aligns phone Split View plaque A & B vertical height on coarse pointers",
  );

  const ownedFiles = [
    "web/js/ext/econSim/index.js",
    "web/js/ext/econSim/hud.js",
    "web/js/ext/econSim/splitView.js",
    "web/css/econsim-mobile.css",
    "tests/js/v10_mobile_welcome.test.js",
  ];
  for (const rel of ownedFiles) {
    const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.equal(raw.includes("\r\n"), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
