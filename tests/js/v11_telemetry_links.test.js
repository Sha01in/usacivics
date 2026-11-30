import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { decodeSimHash } from "../../web/js/sim/codec.js";
import { FLAGSHIP_SCENARIOS, getScenarioHash } from "../../web/js/sim/scenarios.js";
import { SITE_ORIGIN } from "../../web/js/ext/econSim/site.js";
import {
  SIM_HASH_RE,
  CARD_TOKEN_RE,
  encodeSimTransportToken,
  decodeSimTransportToken,
  parseCardRouteToken,
} from "../../web/js/ext/econSim/cardToken.js";
import {
  mountShareLinks,
  buildScenarioCardUrl,
  buildCustomCardUrl,
} from "../../web/js/ext/econSim/shareLinks.js";
import {
  TELEMETRY_EVENTS,
  TELEMETRY_LENSES,
  FEATURE_BITS,
  buildPolicyFingerprint,
  buildTelemetryPayload,
  mountTelemetry,
} from "../../web/js/ext/econSim/telemetry.js";
import { install as installEconSim } from "../../web/js/ext/econSim/index.js";
import { createRobustnessPanel } from "../../web/js/ext/econSim/robustness.js";
import { PARAMS_V3 } from "../../web/js/sim/params.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeHtmlCollection(arr) {
  return new Proxy(arr, {
    get(target, prop, receiver) {
      if (prop === "map" || prop === "filter" || prop === "find" || prop === "findIndex" || prop === "forEach") {
        return undefined;
      }
      if (prop === Symbol.iterator) return target[Symbol.iterator].bind(target);
      return Reflect.get(target, prop, receiver);
    },
  });
}

function makeDomNode(tag, attrs = {}) {
  const listeners = new Map();
  const childrenArr = [];
  const classSet = new Set(String(attrs.className || "").split(/\s+/).filter(Boolean));
  const attrMap = new Map();

  const matches = (node, sel) => {
    if (sel.startsWith("#")) return node.id === sel.slice(1);
    if (sel.startsWith(".")) return node.classList.contains(sel.slice(1));
    const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(sel);
    if (m) {
      const val = node.getAttribute(m[1]);
      return m[2] === undefined ? val !== null : val === m[2];
    }
    return node.tagName.toLowerCase() === sel.toLowerCase();
  };

  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id || "",
    type: attrs.type || "",
    value: "",
    hidden: Boolean(attrs.hidden),
    parentNode: null,
    style: { cssText: "" },
    dataset: {},
    _text: attrs.textContent || "",
    _html: "",
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v ?? ""); },
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v ?? ""); },
    get className() { return Array.from(classSet).join(" "); },
    set className(v) {
      classSet.clear();
      for (const c of String(v || "").split(/\s+/).filter(Boolean)) classSet.add(c);
    },
    classList: {
      add(...cs) { for (const c of cs) classSet.add(c); },
      remove(...cs) { for (const c of cs) classSet.delete(c); },
      contains(c) { return classSet.has(c); },
    },
    get children() { return makeHtmlCollection(childrenArr); },
    setAttribute(k, v) {
      const sv = String(v);
      attrMap.set(k, sv);
      if (k === "id") this.id = sv;
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = sv;
      }
    },
    getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
    removeAttribute(k) {
      attrMap.delete(k);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        delete this.dataset[camel];
      }
    },
    appendChild(child) {
      if (child.parentNode) child.remove();
      child.parentNode = el;
      childrenArr.push(child);
      return child;
    },
    insertBefore(child, ref) {
      if (child.parentNode) child.remove();
      child.parentNode = el;
      const idx = ref ? childrenArr.indexOf(ref) : -1;
      if (idx >= 0) childrenArr.splice(idx, 0, child);
      else childrenArr.push(child);
      return child;
    },
    remove() {
      if (!el.parentNode) return;
      const pArr = el.parentNode._childrenArr;
      if (pArr) {
        const idx = pArr.indexOf(el);
        if (idx >= 0) pArr.splice(idx, 1);
      }
      el.parentNode = null;
    },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = listeners.get(ev);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    closest(sel) {
      let cur = el;
      while (cur) {
        if (matches(cur, sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    querySelector(sel) {
      for (const c of childrenArr) {
        if (matches(c, sel)) return c;
        const deep = c.querySelector(sel);
        if (deep) return deep;
      }
      return null;
    },
    async dispatchClick(docListeners = null) {
      const evt = {
        type: "click",
        target: el,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
      };
      for (const fn of [...(listeners.get("click") || [])]) {
        await fn(evt);
      }
      if (docListeners) {
        for (const fn of [...(docListeners.get("click") || [])]) {
          await fn(evt);
        }
      }
      return evt;
    },
    focus() {},
    select() {},
    _childrenArr: childrenArr,
  };

  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("data-")) el.setAttribute(k, v);
  }
  return el;
}

function makeEventApp(initialState = {}) {
  const handlers = new Map();
  const emitted = [];
  const toasts = [];
  return {
    state: {
      simView: null,
      simHash: null,
      simScenario: null,
      compare: null,
      lens: null,
      ...initialState,
    },
    ui: {
      toast(msg) { toasts.push(msg); },
    },
    on(ev, fn) {
      if (!handlers.has(ev)) handlers.set(ev, []);
      handlers.get(ev).push(fn);
      return () => {
        const list = handlers.get(ev);
        if (!list) return;
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      };
    },
    emit(ev, payload) {
      emitted.push({ ev, payload });
      for (const fn of [...(handlers.get(ev) || [])]) fn(payload);
    },
    _emitted: emitted,
    _toasts: toasts,
  };
}

// ---------------------------------------------------------------------------
// 1. cardToken.js: pure zero-import bijection across all v1/v2/v3 & 10 flagships
// ---------------------------------------------------------------------------
test("v1.1 cardToken.js: pure DOM-free zero-import bijection across all 10 flagships, v1/v2/v3 vectors, and strict invalid rejections", () => {
  const src = fs.readFileSync(path.join(ROOT, "web", "js", "ext", "econSim", "cardToken.js"), "utf8");
  assert.equal(src.includes("\r"), false, "cardToken.js must be pure LF");
  assert.equal(/^\s*import\s+/m.test(src), false, "cardToken.js must have zero imports");
  assert.equal(/\b(document|window|location|navigator)\s*\./.test(src), false, "cardToken.js must be 100% DOM-free");

  const vectors = [...new Set([
    ...FLAGSHIP_SCENARIOS.map((sc) => getScenarioHash(sc)),
    "1.fm.10",
    "2.cm.10!ls5",
    "3.c.01001ik5e73.4.sh-en2*sq",
    "3.sq.10.mg_310FLTX_930CA*u",
    "3.tw.20~2.fm!ls5-en2",
    "3.sq.10!ai0.as0.dy0.el0.fmc.fpk.ft0.hz0.iu0.ls0.pc7.ps0.rde.sq0",
    "-._~!*",
    "A0z9-._~!*-",
  ])];

  const seenTokens = new Set();
  for (const hash of vectors) {
    assert.match(hash, SIM_HASH_RE, `vector matches SIM_HASH_RE: ${hash}`);
    const tok = encodeSimTransportToken(hash);
    assert.ok(tok, `encode failed for ${hash}`);
    assert.match(tok, CARD_TOKEN_RE, `token matches /^h[0-9a-zA-Z-]+$/: ${tok}`);
    assert.equal(tok.endsWith("-"), false, `token must never end with '-': ${tok}`);
    assert.equal(/[.!~*_]/.test(tok), false, `token must contain no linkifier punctuation: ${tok}`);
    assert.equal(seenTokens.has(tok), false, `bijection collision on ${tok}`);
    seenTokens.add(tok);

    assert.equal(decodeSimTransportToken(tok), hash, `round-trip mismatch for ${hash}`);

    // parseCardRouteToken handles both encoded and raw forms
    const parsedEnc = parseCardRouteToken(tok);
    assert.deepEqual(parsedEnc, { simHash: hash, encoded: tok, wasEncoded: true });

    const parsedRaw = parseCardRouteToken(hash);
    assert.deepEqual(parsedRaw, { simHash: hash, encoded: tok, wasEncoded: false });
  }

  // Exact single-character encoding table check
  assert.equal(encodeSimTransportToken("-"), "h-h");
  assert.equal(encodeSimTransportToken("."), "h-d");
  assert.equal(encodeSimTransportToken("~"), "h-s");
  assert.equal(encodeSimTransportToken("!"), "h-r");
  assert.equal(encodeSimTransportToken("*"), "h-c");
  assert.equal(encodeSimTransportToken("_"), "h-f");

  // Strict invalid input rejections on encode
  for (const bad of ["", null, undefined, 42, "3.fm.10 ", "3/fm", "3?a=1", "3#sim", "<script>", "a".repeat(513), ".".repeat(512)]) {
    assert.equal(encodeSimTransportToken(bad), null, `encode must reject ${JSON.stringify(bad)}`);
  }

  // Strict invalid input rejections on decode
  for (const bad of ["", null, undefined, 42, "h", "h-", "h3-d-", "h-x", "h--h", "x3-dfm", "h3.fm", "h" + "a".repeat(1024)]) {
    assert.equal(decodeSimTransportToken(bad), null, `decode must reject ${JSON.stringify(bad)}`);
  }

  // parseCardRouteToken rejects corrupted h... tokens & non-hash segments
  for (const bad of ["", null, "h", "h-", "h-x", "h3-d-", "bad/path", "has space", "a".repeat(513)]) {
    assert.equal(parseCardRouteToken(bad), null, `parseCardRouteToken must reject ${JSON.stringify(bad)}`);
  }
});

// ---------------------------------------------------------------------------
// 2. shareLinks.js: curated /s/<slug>/, custom /c/<token>, transitions & share-copied event
// ---------------------------------------------------------------------------
test("v1.1 shareLinks.js: handles curated /s/<slug>/ and custom /c/<token>, emits econsim:share-copied on confirmed copy, and cleans up", async () => {
  assert.equal(
    buildScenarioCardUrl("free-market-vs-nordic"),
    "https://civics.playxtechnologies.com/s/free-market-vs-nordic/",
  );
  assert.equal(
    buildCustomCardUrl("3.cm.10.sh*fm"),
    "https://civics.playxtechnologies.com/c/h3-dcm-d10-dsh-cfm",
  );
  assert.equal(buildCustomCardUrl("3.cm.10.sh*fm", ""), "/c/h3-dcm-d10-dsh-cfm");
  assert.equal(buildCustomCardUrl("invalid hash!"), "");

  const prevDoc = globalThis.document;
  const pop = makeDomNode("div", { id: "share-pop", className: "panel share-pop" });
  const titleEl = makeDomNode("div", { className: "sp-title", textContent: "Share this view" });
  const copyBtn = makeDomNode("button", { className: "sp-item", "data-act": "copy", textContent: "Copy link" });
  const imgBtn = makeDomNode("button", { className: "sp-item", "data-act": "image", textContent: "Download image" });
  const statusEl = makeDomNode("div", { className: "sp-status" });
  const urlBox = makeDomNode("input", { className: "sp-url", hidden: true });
  pop.appendChild(titleEl);
  pop.appendChild(copyBtn);
  pop.appendChild(imgBtn);
  pop.appendChild(statusEl);
  pop.appendChild(urlBox);
  const shareBtn = makeDomNode("button", { id: "btn-share" });

  globalThis.document = {
    getElementById(id) {
      if (id === "share-pop") return pop;
      if (id === "btn-share") return shareBtn;
      return null;
    },
    createElement: (tag) => makeDomNode(tag),
  };

  try {
    const curated = FLAGSHIP_SCENARIOS[0];
    const app = makeEventApp({
      simView: { rev: 1 },
      simHash: curated.hash,
      simScenario: curated,
    });
    const copied = [];
    let copyShouldSucceed = true;

    const ctrl = mountShareLinks(app, {
      copy: async (txt) => {
        copied.push(txt);
        return copyShouldSucceed;
      },
    });

    // 1. Curated state: both x-card and x-post injected right after Copy link
    const xBtn = pop.querySelector('[data-econsim-share="x-card"]');
    const xPost = pop.querySelector('[data-econsim-share="x-post"]');
    assert.ok(xBtn);
    assert.ok(xPost);
    assert.equal(Array.from(pop.children)[1], copyBtn);
    assert.equal(Array.from(pop.children)[2], xBtn);
    assert.equal(Array.from(pop.children)[3], xPost);
    assert.equal(Array.from(pop.children)[4], imgBtn);
    assert.equal(xBtn.getAttribute("data-card-kind"), "curated");
    assert.equal(xBtn.getAttribute("data-slug"), curated.slug);
    assert.equal(xPost.tagName, "A");
    assert.equal(xPost.getAttribute("target"), "_blank");
    assert.equal(xPost.getAttribute("rel"), "noopener noreferrer");
    assert.equal(xPost.getAttribute("data-card-kind"), "curated");
    assert.equal(xPost.getAttribute("data-slug"), curated.slug);
    const curatedPostHref = new URL(xPost.getAttribute("href"));
    assert.equal(curatedPostHref.origin + curatedPostHref.pathname, "https://x.com/intent/tweet");
    assert.ok((curatedPostHref.searchParams.get("text") || "").endsWith(`${SITE_ORIGIN}/s/${curated.slug}/`));
    assert.ok((curatedPostHref.searchParams.get("text") || "").includes(curated.title));

    await xBtn.dispatchClick();
    assert.equal(copied[0], `${SITE_ORIGIN}/s/${curated.slug}/`);
    assert.deepEqual(
      app._emitted.filter((e) => e.ev === "econsim:share-copied").map((e) => e.payload),
      [{ kind: "curated", slug: curated.slug }],
    );

    // Clicking Post on X emits econsim:share-copied with channel:"x_intent" WITHOUT blocking default navigation
    const curatedPostEvt = await xPost.dispatchClick();
    assert.equal(curatedPostEvt.defaultPrevented, false);
    assert.deepEqual(
      app._emitted.filter((e) => e.ev === "econsim:share-copied").map((e) => e.payload),
      [
        { kind: "curated", slug: curated.slug },
        { kind: "curated", slug: curated.slug, channel: "x_intent" },
      ],
    );

    // 2. Switch to non-curated custom hash -> updates button to /c/<token> and syncs Post on X href
    const customHash = "3.cm.8.sh!dy4*fm";
    const expectedTok = encodeSimTransportToken(customHash);
    app.state.simHash = customHash;
    app.state.simScenario = null;
    app.emit("sim:update", { simView: app.state.simView, simHash: customHash, scenario: null });

    assert.equal(xBtn.getAttribute("data-card-kind"), "custom");
    assert.equal(xBtn.getAttribute("data-slug"), null);
    assert.equal(xBtn.getAttribute("data-token"), expectedTok);
    assert.ok(xBtn.innerHTML.includes("/c/\u2026"));
    assert.equal(xPost.getAttribute("data-card-kind"), "custom");
    assert.equal(xPost.getAttribute("data-slug"), null);
    assert.equal(xPost.getAttribute("data-token"), expectedTok);
    const customPostHref = new URL(xPost.getAttribute("href"));
    const customPostTxt = customPostHref.searchParams.get("text") || "";
    assert.ok(customPostTxt.includes("Command Economy vs. Free Market"));
    assert.ok(customPostTxt.includes("Year 2033"));
    assert.match(customPostTxt, /not a forecast/i);
    assert.ok(customPostTxt.endsWith(`${SITE_ORIGIN}/c/${expectedTok}`));
    assert.equal(Array.from(pop.children)[1], copyBtn);
    assert.equal(Array.from(pop.children)[2], xBtn);
    assert.equal(Array.from(pop.children)[3], xPost);
    assert.equal(Array.from(pop.children)[4], imgBtn);

    await xBtn.dispatchClick();
    assert.equal(copied[1], `${SITE_ORIGIN}/c/${expectedTok}`);
    assert.equal(statusEl.textContent, "Opens custom scenario with X preview card");
    await xPost.dispatchClick();
    assert.deepEqual(
      app._emitted.filter((e) => e.ev === "econsim:share-copied").map((e) => e.payload),
      [
        { kind: "curated", slug: curated.slug },
        { kind: "curated", slug: curated.slug, channel: "x_intent" },
        { kind: "custom", slug: "custom" },
        { kind: "custom", slug: "custom", channel: "x_intent" },
      ],
    );

    // 3. Clipboard failure -> shows fallback urlBox and does NOT emit econsim:share-copied
    copyShouldSucceed = false;
    const countBefore = app._emitted.filter((e) => e.ev === "econsim:share-copied").length;
    await xBtn.dispatchClick();
    assert.equal(urlBox.hidden, false);
    assert.equal(urlBox.value, `${SITE_ORIGIN}/c/${expectedTok}`);
    assert.equal(app._emitted.filter((e) => e.ev === "econsim:share-copied").length, countBefore);

    // 4. Explore mode cleans up all injected nodes (both x-card and x-post)
    app.state.simView = null;
    app.state.simHash = null;
    app.emit("sim:update", null);
    assert.equal(pop.querySelector('[data-econsim-share="x-card"]'), null);
    assert.equal(pop.querySelector('[data-econsim-share="x-post"]'), null);
    assert.equal(Array.from(pop.children).length, 5);

    // 5. Astra #4: unedited legacy v2/v1 replays preserve original legacy hash in /c/<token>
    //    even after location.hash is overwritten to v3 by app.hash.flush()
    const prevLoc = globalThis.location;
    try {
      const legacyV2Hash = "2.sq.8*fm";
      const legacyV2Tok = encodeSimTransportToken(legacyV2Hash);
      globalThis.location = { hash: `#sim=${legacyV2Hash}` };
      app.state.simView = { rev: 2, turn: 8, isV2Legacy: true, isV1Legacy: false };
      app.state.simHash = "3.sq.8";
      app.state.legacySimHash = legacyV2Hash;
      app.state.simScenario = null;
      app.emit("sim:update", { simView: app.state.simView, simHash: "3.sq.8", scenario: null });

      // Simulate app.hash.flush() overwriting location.hash with v3 before share popover opens
      globalThis.location = { hash: "#sim=3.sq.8" };
      ctrl.sync();
      const legacyBtn = pop.querySelector('[data-econsim-share="x-card"]');
      const legacyPost = pop.querySelector('[data-econsim-share="x-post"]');
      assert.ok(legacyBtn);
      assert.ok(legacyPost);
      assert.equal(legacyBtn.getAttribute("data-card-kind"), "custom");
      assert.equal(legacyBtn.getAttribute("data-token"), legacyV2Tok);
      assert.ok((new URL(legacyPost.getAttribute("href")).searchParams.get("text") || "").endsWith(`${SITE_ORIGIN}/c/${legacyV2Tok}`));
      copyShouldSucceed = true;
      await legacyBtn.dispatchClick();
      assert.equal(copied[copied.length - 1], `${SITE_ORIGIN}/c/${legacyV2Tok}`);

      // Legacy v1 replay without app.state.legacySimHash still uses rememberedLegacyHash from location.hash
      const legacyV1Hash = "1.fm.10";
      const legacyV1Tok = encodeSimTransportToken(legacyV1Hash);
      globalThis.location = { hash: `#sim=${legacyV1Hash}` };
      app.state.simView = { rev: 3, turn: 10, isV1Legacy: true, isV2Legacy: false };
      app.state.simHash = "3.fm.10";
      app.state.legacySimHash = null;
      app.emit("sim:update", { simView: app.state.simView, simHash: "3.fm.10", scenario: null });
      globalThis.location = { hash: "#sim=3.fm.10" };
      ctrl.sync();
      assert.equal(legacyBtn.getAttribute("data-token"), legacyV1Tok);
      assert.ok((new URL(legacyPost.getAttribute("href")).searchParams.get("text") || "").endsWith(`${SITE_ORIGIN}/c/${legacyV1Tok}`));

      // Once user edits out of legacy mode (isV1Legacy=false, isV2Legacy=false), switch cleanly to v3
      const editedV3 = "3.fm.10!dy4";
      app.state.simView = { rev: 4, turn: 10, isV1Legacy: false, isV2Legacy: false };
      app.state.simHash = editedV3;
      app.emit("sim:update", { simView: app.state.simView, simHash: editedV3, scenario: null });
      assert.equal(legacyBtn.getAttribute("data-token"), encodeSimTransportToken(editedV3));
      assert.ok((new URL(legacyPost.getAttribute("href")).searchParams.get("text") || "").endsWith(`${SITE_ORIGIN}/c/${encodeSimTransportToken(editedV3)}`));
    } finally {
      globalThis.location = prevLoc;
    }

    ctrl.destroy();
    assert.equal(pop.querySelector('[data-econsim-share="x-card"]'), null);
    assert.equal(pop.querySelector('[data-econsim-share="x-post"]'), null);
    assert.equal(Array.from(pop.children).length, 5);
    assert.equal(ctrl.getState().destroyed, true);
  } finally {
    globalThis.document = prevDoc;
  }
});

// ---------------------------------------------------------------------------
// 3. telemetry.js: pure payload builder, origin/GPC gates, dwell cancel, 4 milestones
// ---------------------------------------------------------------------------
test("v1.1 telemetry.js: buildTelemetryPayload enforces strict enum schema, 4-bit features, and zero raw simHash", () => {
  assert.deepEqual(TELEMETRY_EVENTS, ["sim_opened", "policy_edited", "share_copied", "feedback_opened"]);
  assert.deepEqual(TELEMETRY_LENSES, ["prosperity", "growth", "shortage", "trade", "migration"]);
  assert.deepEqual(FEATURE_BITS, { rules: 1, federalism: 2, compare: 4, shock: 8 });

  const pageId = "11111111-2222-4333-8444-555555555555";

  // Curated scenario with federalism + compare (three-state-contrast)
  const pFed = buildTelemetryPayload({
    event: "sim_opened",
    pageId,
    simHash: "3.sq.10.mg_310FLTX_930CA*u",
  });
  assert.deepEqual(pFed, {
    v: 1,
    event: "sim_opened",
    page_id: pageId,
    scenario: "three-state-contrast",
    lens: "migration",
    turn: 10,
    features: FEATURE_BITS.federalism | FEATURE_BITS.compare,
  });

  // Curated scenario with shock + compare (energy-shock-caps-vs-markets)
  const pShock = buildTelemetryPayload({
    event: "share_copied",
    pageId,
    simHash: "3.c.01001ik5e73.4.sh-en2*sq",
  });
  assert.deepEqual(pShock, {
    v: 1,
    event: "share_copied",
    page_id: pageId,
    scenario: "energy-shock-caps-vs-markets",
    lens: "shortage",
    turn: 4,
    features: FEATURE_BITS.compare | FEATURE_BITS.shock,
  });

  // Custom run with all 4 feature bits + trade_exposure -> "trade" normalization + zero raw hash in JSON
  const rawComplex = "3.tw.20.tr!dy4-en2_310FLTX*fm";
  const pAll = buildTelemetryPayload({
    event: "policy_edited",
    pageId,
    simHash: rawComplex,
  });
  assert.deepEqual(pAll, {
    v: 1,
    event: "policy_edited",
    page_id: pageId,
    scenario: "custom",
    lens: "trade",
    turn: 20,
    features: 1 | 2 | 4 | 8,
  });
  const serialized = JSON.stringify(pAll);
  assert.equal(serialized.includes(rawComplex), false, "telemetry payload must never contain raw simHash");
  assert.equal(serialized.includes("FLTX"), false, "telemetry payload must never contain raw state tokens");

  // Unknown event or empty pageId returns null
  assert.equal(buildTelemetryPayload({ event: "bogus", pageId }), null);
  assert.equal(buildTelemetryPayload({ event: "sim_opened", pageId: "" }), null);
});

test("v1.1 telemetry.js: hard gates localhost/Docker and GPC, cancels dwell on early exit, fires all 4 milestones at most once, and swallows fetch errors", async () => {
  const prevDoc = globalThis.document;
  const docListeners = new Map();
  const pop = makeDomNode("div", { id: "share-pop" });
  const copyBtn = makeDomNode("button", { "data-act": "copy" });
  pop.appendChild(copyBtn);
  const ghLink = makeDomNode("a", { "data-econsim-feedback": "github" });
  const xLink = makeDomNode("a", { "data-econsim-feedback": "x" });

  globalThis.document = {
    addEventListener(ev, fn) {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = docListeners.get(ev);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
  };

  try {
    // 1. Localhost / Docker origin -> completely inert
    const localCalls = [];
    const appLocal = makeEventApp({ simView: { rev: 1, turn: 10 }, simHash: "3.fm.10*nd" });
    const tLocal = mountTelemetry(appLocal, {
      origin: "http://127.0.0.1:8770",
      gpc: false,
      dwellMs: 5,
      fetch: async (...args) => localCalls.push(args),
    });
    assert.equal(tLocal.active, false);
    assert.equal(tLocal.getPageId(), null);
    await sleep(20);
    assert.equal(localCalls.length, 0, "localhost/Docker must never send telemetry");
    tLocal.destroy();

    // 2. Production origin with GPC enabled -> completely inert
    const gpcCalls = [];
    const appGpc = makeEventApp({ simView: { rev: 1, turn: 10 }, simHash: "3.fm.10*nd" });
    const tGpc = mountTelemetry(appGpc, {
      origin: SITE_ORIGIN,
      gpc: true,
      dwellMs: 5,
      fetch: async (...args) => gpcCalls.push(args),
    });
    assert.equal(tGpc.active, false);
    assert.equal(tGpc.getPageId(), null);
    await sleep(20);
    assert.equal(gpcCalls.length, 0, "GPC=true must suppress telemetry");
    tGpc.destroy();

    // 3. Explore mode + early exit before dwell -> 0 calls
    const cancelCalls = [];
    const appCancel = makeEventApp();
    const tCancel = mountTelemetry(appCancel, {
      origin: SITE_ORIGIN,
      gpc: false,
      dwellMs: 40,
      fetch: async (...args) => cancelCalls.push(args),
    });
    assert.equal(tCancel.active, true);
    assert.match(tCancel.getPageId(), UUID_V4_RE);
    await sleep(15);
    assert.equal(cancelCalls.length, 0, "Explore mode must send zero events");

    // Enter sim then exit before 40ms dwell completes
    appCancel.state.simView = { rev: 1, turn: 0 };
    appCancel.state.simHash = "3.sq.0";
    appCancel.emit("sim", appCancel.state.simView);
    await sleep(10);
    appCancel.state.simView = null;
    appCancel.state.simHash = null;
    appCancel.emit("sim", null);
    await sleep(50);
    assert.equal(cancelCalls.length, 0, "exiting sim before dwellMs must cancel sim_opened");
    tCancel.destroy();

    // 4. Full 4-milestone lifecycle on production origin (each fires at most once)
    const calls = [];
    const appProd = makeEventApp();
    const tProd = mountTelemetry(appProd, {
      origin: SITE_ORIGIN,
      gpc: false,
      dwellMs: 20,
      fetch: async (url, init) => {
        calls.push({ url, init, body: JSON.parse(init.body) });
        return { ok: true, status: 204 };
      },
    });
    const pageId = tProd.getPageId();
    assert.match(pageId, UUID_V4_RE);

    // Open curated scenario -> sim_opened fires once after dwell
    const curated = FLAGSHIP_SCENARIOS[0];
    appProd.state.simView = { rev: 1, turn: 10 };
    appProd.state.simHash = curated.hash;
    appProd.state.simScenario = curated;
    appProd.emit("sim", appProd.state.simView);
    appProd.emit("sim:update", { simView: appProd.state.simView, simHash: curated.hash, scenario: curated });
    await sleep(35);

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/stats");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.credentials, "omit");
    assert.equal(calls[0].init.referrerPolicy, "origin");
    assert.equal(calls[0].init.keepalive, true);
    assert.equal(calls[0].init.mode, undefined, "B1: omit mode:'same-origin' so browsers never strip Origin to null");
    assert.deepEqual(calls[0].body, {
      v: 1,
      event: "sim_opened",
      page_id: pageId,
      scenario: "free-market-vs-nordic",
      lens: "prosperity",
      turn: 10,
      features: FEATURE_BITS.compare,
    });

    // Fable S10a: scrubbing turn or switching lenses on the SAME policy must NOT fire policy_edited
    assert.equal(
      buildPolicyFingerprint("3.fm.10*nd"),
      buildPolicyFingerprint("3.fm.15.sh*nd"),
      "buildPolicyFingerprint must ignore turn and lens changes",
    );
    assert.notEqual(
      buildPolicyFingerprint("3.fm.10*nd"),
      buildPolicyFingerprint("3.fm.10!dy4*nd"),
      "buildPolicyFingerprint must change when rules/policy change",
    );
    appProd.state.simHash = "3.fm.15*nd";
    appProd.emit("sim:update", { simView: { rev: 1, turn: 15 }, simHash: "3.fm.15*nd", scenario: null });
    appProd.state.simHash = "3.fm.20.sh*nd";
    appProd.emit("sim:update", { simView: { rev: 1, turn: 20 }, simHash: "3.fm.20.sh*nd", scenario: null });
    appProd.state.simHash = "3.fm.5.mg*nd";
    appProd.emit("sim:update", { simView: { rev: 1, turn: 5 }, simHash: "3.fm.5.mg*nd", scenario: null });
    assert.equal(calls.length, 1, "S10a: turn scrubbing and lens switching must NOT emit policy_edited");

    // Edit policy -> policy_edited fires once; second edit does not re-fire
    appProd.state.simHash = "3.nd.10!dy4";
    appProd.state.simScenario = null;
    appProd.emit("sim:update", { simView: appProd.state.simView, simHash: "3.nd.10!dy4", scenario: null });
    appProd.state.simHash = "3.tw.10.tr";
    appProd.emit("sim:update", { simView: appProd.state.simView, simHash: "3.tw.10.tr", scenario: null });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].body.event, "policy_edited");
    assert.equal(calls[1].body.scenario, "custom");
    assert.equal(calls[1].body.features, FEATURE_BITS.rules);

    // Share copied -> fires once via econsim:share-copied; subsequent #share-pop copy click does not re-fire
    appProd.emit("econsim:share-copied", { kind: "custom", slug: "custom" });
    await copyBtn.dispatchClick(docListeners);
    assert.equal(calls.length, 3);
    assert.equal(calls[2].body.event, "share_copied");
    assert.equal(calls[2].body.scenario, "custom");
    assert.equal(calls[2].body.lens, "trade");

    // Feedback opened -> fires once on GitHub click; X click does not re-fire
    await ghLink.dispatchClick(docListeners);
    await xLink.dispatchClick(docListeners);
    assert.equal(calls.length, 4);
    assert.equal(calls[3].body.event, "feedback_opened");
    assert.deepEqual(tProd.getSentEvents(), ["sim_opened", "policy_edited", "share_copied", "feedback_opened"]);

    // Closing & reopening sim never re-sends sim_opened in same document
    appProd.state.simView = null;
    appProd.emit("sim", null);
    appProd.state.simView = { rev: 2, turn: 5 };
    appProd.state.simHash = "3.fm.5";
    appProd.emit("sim", appProd.state.simView);
    await sleep(30);
    assert.equal(calls.length, 4);

    tProd.destroy();

    // 5. Fable S10b: clicking [data-econsim-feedback] after exiting back to Explore must NOT emit feedback_opened
    const exploreFeedbackCalls = [];
    const appExploreFb = makeEventApp();
    const tExploreFb = mountTelemetry(appExploreFb, {
      origin: SITE_ORIGIN,
      gpc: false,
      dwellMs: 15,
      fetch: async (url, init) => {
        exploreFeedbackCalls.push(JSON.parse(init.body).event);
        return { ok: true, status: 204 };
      },
    });
    appExploreFb.state.simView = { rev: 1, turn: 10 };
    appExploreFb.state.simHash = "3.nd.10";
    appExploreFb.emit("sim", appExploreFb.state.simView);
    await sleep(25);
    assert.deepEqual(exploreFeedbackCalls, ["sim_opened"]);
    // Exit back to Explore mode
    appExploreFb.state.simView = null;
    appExploreFb.state.simHash = null;
    appExploreFb.emit("sim", null);
    await ghLink.dispatchClick(docListeners);
    await xLink.dispatchClick(docListeners);
    assert.deepEqual(exploreFeedbackCalls, ["sim_opened"], "S10b: feedback clicks in Explore mode must not emit feedback_opened");
    tExploreFb.destroy();

    // 6. Immediate edit before dwell + #share-pop [data-act="copy"] + silent fetch rejection/throw
    const errCalls = [];
    const appErr = makeEventApp();
    const tErr = mountTelemetry(appErr, {
      origin: SITE_ORIGIN,
      gpc: false,
      dwellMs: 50,
      fetch: (url, init) => {
        errCalls.push(JSON.parse(init.body).event);
        if (errCalls.length === 1) throw new Error("network blocked");
        return Promise.reject(new Error("offline"));
      },
    });
    appErr.state.simView = { rev: 1, turn: 0 };
    appErr.state.simHash = "3.sq.0";
    appErr.emit("sim:update", { simView: appErr.state.simView, simHash: "3.sq.0" });
    // Edit before 50ms dwell completes
    appErr.state.simHash = "3.fm.5";
    appErr.emit("sim:update", { simView: appErr.state.simView, simHash: "3.fm.5" });
    // Click #share-pop [data-act="copy"]
    await copyBtn.dispatchClick(docListeners);
    await sleep(10);
    assert.deepEqual(errCalls, ["policy_edited", "share_copied"]);
    tErr.destroy();
  } finally {
    globalThis.document = prevDoc;
  }
});

// ---------------------------------------------------------------------------
// 4. index.js lazy telemetry mount/destroy, robustness.js feedback attrs, & pure LF
// ---------------------------------------------------------------------------
test("v1.1 index.js defers telemetry until sim open and destroys cleanly; robustness.js emits data-econsim-feedback attrs; all Wave 2C files are pure LF", async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;

  const head = makeDomNode("head");
  const body = makeDomNode("body");
  globalThis.document = {
    head,
    body,
    getElementById: () => null,
    createElement: (tag) => makeDomNode(tag),
  };
  globalThis.window = {};
  globalThis.location = { hash: "", origin: "http://127.0.0.1:8770" };

  try {
    let telemetryMounts = 0;
    let telemetryDestroys = 0;
    let sessionCloses = 0;

    const app = makeEventApp();
    app.ui.addTopButton = () => makeDomNode("button", { id: "btn-sim" });
    app.hash = {
      value: () => null,
      register: () => () => {},
    };

    const api = installEconSim(app, {
      loadSession: async () => ({
        createSimSession: () => ({
          isOpen: false,
          async open() { this.isOpen = true; },
          close() { this.isOpen = false; sessionCloses++; },
          getHashValue() { return "3.sq.0"; },
        }),
      }),
      loadTelemetry: async () => ({
        mountTelemetry() {
          telemetryMounts++;
          return {
            active: true,
            destroy() { telemetryDestroys++; },
          };
        },
      }),
    });

    // Explore boot must NEVER mount telemetry
    await sleep(15);
    assert.equal(telemetryMounts, 0, "Explore boot must not load/mount telemetry");

    // Opening sim mounts telemetry lazily
    await api.open();
    assert.equal(telemetryMounts, 1, "opening sim must mount telemetry once");
    assert.ok(api.telemetry);

    // Destroy cleans up session & telemetry
    api.destroy();
    assert.equal(sessionCloses, 1);
    assert.equal(telemetryDestroys, 1);
    assert.equal(api.telemetry, null);

    // robustness.js emits data-econsim-feedback="github" & "x"
    const panel = createRobustnessPanel();
    panel.render(null, { params: PARAMS_V3 });
    assert.ok(panel.el.innerHTML.includes('data-econsim-feedback="github"'));
    assert.ok(panel.el.innerHTML.includes('data-econsim-feedback="x"'));
    panel.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
  }

  for (const rel of [
    "web/js/ext/econSim/cardToken.js",
    "web/js/ext/econSim/shareLinks.js",
    "web/js/ext/econSim/telemetry.js",
    "web/js/ext/econSim/session.js",
    "web/js/ext/econSim/robustness.js",
    "web/js/ext/econSim/index.js",
    "tests/js/v10_launch.test.js",
    "tests/js/v11_telemetry_links.test.js",
  ]) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    assert.equal(buf.includes(0x0d), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
