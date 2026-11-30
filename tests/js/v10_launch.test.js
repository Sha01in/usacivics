import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { buildBaseline } from "../../web/js/sim/baseline.js";
import { PARAMS_V3, MODEL_BOOK_DIALS } from "../../web/js/sim/params.js";
import { summarizeProvenance } from "../../web/js/sim/book.js";
import { MODEL_VERSION } from "../../web/js/sim/types.js";
import {
  FLAGSHIP_SCENARIOS,
  SCENARIO_BY_SLUG,
  getScenarioHash,
  evaluateScenarioSummary,
} from "../../web/js/sim/scenarios.js";
import {
  SIM_BRAND,
  deriveSiteUrl,
  getOgTagline,
  getShareBrandOverrides,
  formatOgDescription,
} from "../../web/js/ext/econSim/brand.js";
import {
  mountShareLinks,
  buildScenarioCardUrl,
  buildCustomCardUrl,
} from "../../web/js/ext/econSim/shareLinks.js";
import { encodeSimTransportToken } from "../../web/js/ext/econSim/cardToken.js";
import {
  OG_GEOM,
  composeOgCard,
  buildScenarioOgPlaque,
  buildDefaultOgPlaque,
} from "../../web/js/ext/econSim/ogCard.js";
import { formatScenarioMetricValue } from "../../web/js/ext/econSim/scenarioGallery.js";
import {
  SIM_HASH_RE,
  renderScenarioPage,
  renderIndexOgBlock,
  validateRequiredOrigin,
} from "../../tools/build_share_pages.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const DATA_DIR = path.join(ROOT, "web", "data");

function loadJson(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${name}.json`), "utf8"));
}

function loadRealBaseline() {
  return buildBaseline({
    nation: loadJson("nation"),
    states: loadJson("states"),
    cities: loadJson("cities"),
    trade: loadJson("trade"),
    world: loadJson("world"),
    districts: loadJson("districts"),
    macro: loadJson("macro_baseline"),
  });
}

function parsePngIhdr(buf) {
  assert.ok(buf.length >= 24, "PNG must be at least 24 bytes");
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "valid PNG signature");
  assert.equal(buf.subarray(12, 16).toString("ascii"), "IHDR", "first chunk must be IHDR");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

// Non-Array HTMLCollection wrapper (enforces the real-browser HTMLCollection guardrail).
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

function makeMockElement(tag, attrs = {}) {
  const listeners = new Map();
  const childrenArr = [];
  const classSet = new Set(String(attrs.className || "").split(/\s+/).filter(Boolean));
  const attrMap = new Map();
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
    async dispatchClick() {
      const list = [...(listeners.get("click") || [])];
      const evt = {
        preventDefault() {},
        stopPropagation() {},
      };
      for (const fn of list) await fn(evt);
    },
    querySelector(sel) {
      const matches = (node) => {
        if (sel === ".sp-item") return node.classList.contains("sp-item");
        if (sel === ".sp-status") return node.classList.contains("sp-status");
        if (sel === ".sp-url") return node.classList.contains("sp-url");
        if (sel.startsWith("[data-econsim-share=")) {
          const val = sel.slice('[data-econsim-share="'.length, -2);
          return node.getAttribute("data-econsim-share") === val;
        }
        return false;
      };
      for (const c of childrenArr) {
        if (matches(c)) return c;
      }
      return null;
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

// ---------------------------------------------------------------------------
// 1. build_share_pages.js --check & --require-origin & origin formatting
// ---------------------------------------------------------------------------
test("v1.0 Launch: tools/build_share_pages.js --check exits 0 and enforces --require-origin & template contracts", () => {
  const scriptPath = path.join(ROOT, "tools", "build_share_pages.js");
  const captureScriptPath = path.join(ROOT, "tools", "capture_og_cards.js");
  assert.ok(fs.existsSync(captureScriptPath), "repo-local tools/capture_og_cards.js must exist (Fable B1)");
  const buildSrc = fs.readFileSync(scriptPath, "utf8");
  assert.ok(buildSrc.includes("node tools/capture_og_cards.js"), "build_share_pages.js must reference tools/capture_og_cards.js");

  const checkRes = spawnSync(process.execPath, [scriptPath, "--check"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  assert.equal(
    checkRes.status,
    0,
    `build_share_pages.js --check failed:\n${checkRes.stdout}\n${checkRes.stderr}`,
  );

  // With canonical HTTPS SITE_ORIGIN configured, --check --require-origin must exit 0,
  // while overriding --origin "" must still fail closed (exit non-zero).
  const reqRes = spawnSync(process.execPath, [scriptPath, "--check", "--require-origin"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  assert.equal(
    reqRes.status,
    0,
    `--check --require-origin failed:\n${reqRes.stdout}\n${reqRes.stderr}`,
  );
  const emptyReqRes = spawnSync(process.execPath, [scriptPath, "--check", "--require-origin", "--origin", ""], {
    cwd: ROOT,
    encoding: "utf8",
  });
  assert.notEqual(emptyReqRes.status, 0, "--require-origin must exit non-zero when --origin is empty");
  assert.throws(() => validateRequiredOrigin(""), /https:\/\//);
  assert.throws(() => validateRequiredOrigin("http://example.com"), /https:\/\//);
  assert.throws(() => validateRequiredOrigin("https://example.com/subpath"), /https:\/\//);
  assert.equal(validateRequiredOrigin("https://usaciv.example.com/"), "https://usaciv.example.com");

  // Verify production HTTPS origin rendering vs empty origin rendering
  const sc = FLAGSHIP_SCENARIOS[0];
  const prodHtml = renderScenarioPage(sc, {
    origin: "https://usaciv.example.com/",
    captureId: "abcdef1234",
  });
  assert.ok(prodHtml.includes(`<link rel="canonical" href="https://usaciv.example.com/s/${sc.slug}/">`));
  assert.ok(prodHtml.includes(`<meta property="og:url" content="https://usaciv.example.com/s/${sc.slug}/">`));
  assert.ok(prodHtml.includes(`<meta property="og:image" content="https://usaciv.example.com/og/${sc.slug}.png?v=abcdef1234">`));
  assert.ok(prodHtml.includes(`<meta name="twitter:image" content="https://usaciv.example.com/og/${sc.slug}.png?v=abcdef1234">`));
  assert.ok(prodHtml.includes(`<script>location.replace("../../#sim=${sc.hash}");</script>`));
  assert.equal(/http-equiv\s*=\s*["']?refresh/i.test(prodHtml), false, "no meta refresh allowed");
  assert.equal(prodHtml.includes("\r"), false, "pure LF");

  const localHtml = renderScenarioPage(sc, { origin: "", captureId: "abcdef1234" });
  assert.equal(localHtml.includes('rel="canonical"'), false, "empty origin must omit broken relative canonical");
  assert.equal(localHtml.includes('property="og:url"'), false, "empty origin must omit broken relative og:url");
  assert.ok(localHtml.includes(`<meta property="og:image" content="/og/${sc.slug}.png?v=abcdef1234">`));

  const prodIndexBlock = renderIndexOgBlock({ origin: "https://usaciv.example.com", captureId: "abcdef1234" });
  assert.ok(prodIndexBlock.includes('<link rel="canonical" href="https://usaciv.example.com/">'));
  assert.ok(prodIndexBlock.includes('<meta property="og:image" content="https://usaciv.example.com/og/default.png?v=abcdef1234">'));
  assert.equal(/\bcalibrated\b/i.test(prodIndexBlock), false);

  // Verify every emitted /s/<slug>/index.html on disk
  for (const item of FLAGSHIP_SCENARIOS) {
    assert.match(getScenarioHash(item), SIM_HASH_RE, `canonical hash for ${item.slug} matches safe fragment regex`);
    const html = fs.readFileSync(path.join(ROOT, "web", "s", item.slug, "index.html"), "utf8");
    assert.ok(html.includes(`<script>location.replace("../../#sim=${item.hash}");</script>`));
    assert.ok(html.includes(`<a href="../../#sim=${item.hash}">`));
    assert.equal(/http-equiv\s*=\s*["']?refresh/i.test(html), false);
    assert.match(html, /not a forecast/i);
    assert.match(html, /Independent fork of Andrej Karpathy/i);
    assert.equal(/\bcalibrated\b/i.test(html), false);
  }
});

// ---------------------------------------------------------------------------
// 2. OG manifest.json headline staleness gate vs live evaluateScenarioSummary
// ---------------------------------------------------------------------------
test("v1.0 Launch: web/og/manifest.json headline numbers match live evaluateScenarioSummary with zero drift", () => {
  const manifestPath = path.join(ROOT, "web", "og", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.modelVersion, MODEL_VERSION);
  assert.match(manifest.captureId, /^[0-9a-f]{10}$/);
  assert.equal(manifest.cards.length, FLAGSHIP_SCENARIOS.length + 1);

  const bySlug = new Map(manifest.cards.map((c) => [c.slug, c]));
  assert.ok(bySlug.has("default"), "manifest must include default card");

  const baseline = loadRealBaseline();
  for (const sc of FLAGSHIP_SCENARIOS) {
    const entry = bySlug.get(sc.slug);
    assert.ok(entry, `manifest missing scenario "${sc.slug}"`);
    assert.equal(entry.sim, getScenarioHash(sc), `${sc.slug}: manifest sim hash must match canonical hash`);
    assert.equal(
      entry.lensMetric,
      sc.lens,
      `${sc.slug}: captured lensMetric "${entry.lensMetric}" must match declared lens "${sc.lens}"`,
    );
    assert.equal(
      entry.lensId,
      `sim-${sc.lens.replace(/_/g, "-")}`,
      `${sc.slug}: captured lensId "${entry.lensId}" must match declared lens "${sc.lens}"`,
    );

    const live = evaluateScenarioSummary(baseline, sc, { includeRegional: true });
    assert.equal(entry.headline.turn, live.turn, `${sc.slug}: turn drift`);
    assert.equal(entry.headline.year, live.year, `${sc.slug}: year drift`);
    assert.ok(
      Math.abs(entry.headline.up.value - live.upValue) < 1e-12,
      `${sc.slug}: upValue drift (${entry.headline.up.value} vs ${live.upValue})`,
    );
    assert.ok(
      Math.abs(entry.headline.down.value - live.downValue) < 1e-12,
      `${sc.slug}: downValue drift (${entry.headline.down.value} vs ${live.downValue})`,
    );
    assert.equal(
      entry.headline.up.formatted,
      formatScenarioMetricValue(live.upValue, sc.up.format),
      `${sc.slug}: formatted up headline drift`,
    );
    assert.equal(
      entry.headline.down.formatted,
      formatScenarioMetricValue(live.downValue, sc.down.format),
      `${sc.slug}: formatted down headline drift`,
    );
  }

  // Explicit Wave 3C B2 assertion: energy-shock-caps-vs-markets captured on shortage lens
  const energyEntry = bySlug.get("energy-shock-caps-vs-markets");
  assert.equal(energyEntry.lensMetric, "shortage", "energy-shock-caps-vs-markets must be captured on shortage lens");
  assert.equal(energyEntry.lensId, "sim-shortage");
});

// ---------------------------------------------------------------------------
// 3. All 11 web/og/*.png IHDR exact 1200x630 & < 1 MB
// ---------------------------------------------------------------------------
test("v1.0 Launch: all 11 web/og/*.png files have exact 1200x630 IHDR dimensions, < 1 MB size, and matching sha256", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "web", "og", "manifest.json"), "utf8"));
  const expectedSlugs = ["default", ...FLAGSHIP_SCENARIOS.map((s) => s.slug)];
  assert.equal(expectedSlugs.length, 11);

  for (const slug of expectedSlugs) {
    const pngPath = path.join(ROOT, "web", "og", `${slug}.png`);
    assert.ok(fs.existsSync(pngPath), `missing OG PNG: ${pngPath}`);
    const buf = fs.readFileSync(pngPath);
    const { width, height } = parsePngIhdr(buf);
    assert.equal(width, 1200, `${slug}.png width must be 1200, got ${width}`);
    assert.equal(height, 630, `${slug}.png height must be 630, got ${height}`);
    assert.ok(buf.length < 1048576, `${slug}.png must be < 1 MB, got ${buf.length} bytes`);

    const entry = manifest.cards.find((c) => c.slug === slug);
    assert.ok(entry, `manifest entry missing for ${slug}`);
    assert.equal(entry.width, 1200);
    assert.equal(entry.height, 630);
    assert.equal(entry.bytes, buf.length, `${slug}.png byte size differs from manifest`);
    const actualHash = crypto.createHash("sha256").update(buf).digest("hex");
    assert.equal(entry.sha256, actualHash, `${slug}.png sha256 differs from manifest`);
  }
});

// ---------------------------------------------------------------------------
// 4. Widened brand-bleed guard across ALL served web/ files (excluding web/dev/)
// ---------------------------------------------------------------------------
test("v1.0 Launch: widened brand-bleed guard — zero karpathy.ai in any served web/ file (excl. web/dev/) and OG-safe brand.js helpers", () => {
  const webDir = path.join(ROOT, "web");
  const devDir = path.join(webDir, "dev");
  const binaryExts = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2", ".mp4", ".gz"]);
  const hits = [];
  let scanned = 0;

  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (full === devDir) continue; // nginx blocks /dev/ with 404
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (binaryExts.has(ext)) continue;
        scanned++;
        const text = fs.readFileSync(full, "utf8");
        if (/karpathy\.ai/i.test(text)) {
          hits.push(path.relative(ROOT, full));
        }
      }
    }
  }
  walk(webDir);
  assert.ok(scanned >= 40, `expected to scan >= 40 served web/ text files, scanned ${scanned}`);
  assert.deepEqual(hits, [], `karpathy.ai found in served web/ files: ${hits.join(", ")}`);

  // brand.js SITE_ORIGIN derivation & OG-safe helpers
  assert.equal(deriveSiteUrl(""), "usaciv-sim");
  assert.equal(deriveSiteUrl("https://usaciv.example.com/"), "usaciv.example.com");
  assert.equal(deriveSiteUrl("http://sim.example.org///"), "sim.example.org");
  assert.equal(SIM_BRAND.siteUrl, "civics.playxtechnologies.com");

  const tagline = getOgTagline();
  assert.equal(/\bcalibrated\b/i.test(tagline), false, "OG tagline must never use Calibrated");
  assert.match(tagline, /stylized simulation,\s*not a forecast/i);

  // Fable S5: SIM_BRAND.tagline and year==null fallback must never leak "Calibrated"
  assert.equal(SIM_BRAND.tagline, tagline);
  assert.equal(/\bcalibrated\b/i.test(SIM_BRAND.tagline), false, "SIM_BRAND.tagline must never use Calibrated");
  assert.equal(
    /\bcalibrated\b/i.test(getShareBrandOverrides({ regimeLabel: "Nordic Model", year: null }).subtitle),
    false,
    "getShareBrandOverrides(year: null) subtitle must never use Calibrated",
  );
  const brandSrc = fs.readFileSync(path.join(ROOT, "web", "js", "ext", "econSim", "brand.js"), "utf8");
  assert.equal(brandSrc.includes("Calibrated"), false, "brand.js must contain zero 'Calibrated' strings");

  const sanitized = formatOgDescription("Calibrated U.S. macro scenario.");
  assert.equal(/\bcalibrated\b/i.test(sanitized), false, "formatOgDescription must strip Calibrated");
  assert.match(sanitized, /stylized simulation,\s*not a forecast/i);
});

// ---------------------------------------------------------------------------
// 5. shareLinks.js curated /s/<slug>/ & custom /c/<token> X-card button vs Explore teardown
// ---------------------------------------------------------------------------
test("v1.0 Launch: shareLinks.js injects curated /s/<slug>/ and custom /c/<token> X-card links, emits share-copied, and tears down cleanly", async () => {
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;

  const pop = makeMockElement("div", { id: "share-pop", className: "panel share-pop" });
  const titleEl = makeMockElement("div", { className: "sp-title", textContent: "Share this view" });
  const copyBtn = makeMockElement("button", { className: "sp-item", "data-act": "copy", textContent: "Copy link" });
  const imgBtn = makeMockElement("button", { className: "sp-item", "data-act": "image", textContent: "Download image" });
  const statusEl = makeMockElement("div", { className: "sp-status" });
  const urlBox = makeMockElement("input", { className: "sp-url", hidden: true });
  pop.appendChild(titleEl);
  pop.appendChild(copyBtn);
  pop.appendChild(imgBtn);
  pop.appendChild(statusEl);
  pop.appendChild(urlBox);

  const shareBtn = makeMockElement("button", { id: "btn-share" });

  globalThis.document = {
    getElementById(id) {
      if (id === "share-pop") return pop;
      if (id === "btn-share") return shareBtn;
      return null;
    },
    createElement(tag) {
      return makeMockElement(tag);
    },
  };
  globalThis.location = { origin: "http://127.0.0.1:8770" };

  try {
    const handlers = new Map();
    const toasts = [];
    const copied = [];
    const curatedScenario = FLAGSHIP_SCENARIOS[0]; // free-market-vs-nordic

    const app = {
      state: {
        simView: { rev: 1 },
        simHash: curatedScenario.hash,
        simScenario: curatedScenario,
      },
      ui: { toast: (m) => toasts.push(m) },
      on(ev, fn) {
        if (!handlers.has(ev)) handlers.set(ev, []);
        handlers.get(ev).push(fn);
        return () => {
          const list = handlers.get(ev);
          const i = list.indexOf(fn);
          if (i >= 0) list.splice(i, 1);
        };
      },
      emit(ev, payload) {
        for (const fn of [...(handlers.get(ev) || [])]) fn(payload);
      },
    };

    const ctrl = mountShareLinks(app, {
      copy: async (txt) => {
        copied.push(txt);
        return true;
      },
    });

    // Curated state: injected right after Copy link, preserving core focus target
    assert.equal(pop.querySelector(".sp-item"), copyBtn, "first .sp-item must stay core Copy link for share.js:270 focus");
    const childrenCurated = Array.from(pop.children);
    assert.equal(childrenCurated[1], copyBtn);
    const xBtn = childrenCurated[2];
    const xPost = childrenCurated[3];
    assert.equal(xBtn.getAttribute("data-econsim-share"), "x-card");
    assert.equal(xBtn.getAttribute("data-slug"), curatedScenario.slug);
    assert.ok(xBtn.innerHTML.includes("Copy X card link"));
    assert.ok(xBtn.innerHTML.includes(`/s/${curatedScenario.slug}/`));
    assert.equal(xPost.tagName, "A");
    assert.equal(xPost.getAttribute("data-econsim-share"), "x-post");
    assert.equal(xPost.getAttribute("target"), "_blank");
    assert.equal(xPost.getAttribute("rel"), "noopener noreferrer");
    assert.ok(xPost.innerHTML.includes("Post on X"));
    assert.ok(xPost.innerHTML.includes("with preview card"));
    const curatedIntent = new URL(xPost.getAttribute("href"));
    assert.equal(curatedIntent.origin + curatedIntent.pathname, "https://x.com/intent/tweet");
    const curatedPostText = curatedIntent.searchParams.get("text") || "";
    assert.ok(curatedPostText.includes(curatedScenario.title));
    assert.ok(curatedPostText.includes("Year 2035"));
    assert.match(curatedPostText, /not a forecast/i);
    assert.ok(curatedPostText.endsWith(`https://civics.playxtechnologies.com/s/${curatedScenario.slug}/`));
    assert.equal(childrenCurated[4], imgBtn, "Download image must follow immediately after injected X actions");

    // Clicking Copy X card link copies full canonical /s/<slug>/ URL and sets exact status text
    await xBtn.dispatchClick();
    assert.deepEqual(copied, [`https://civics.playxtechnologies.com/s/${curatedScenario.slug}/`]);
    assert.equal(statusEl.textContent, "Opens national view with X preview card");
    assert.ok(toasts.includes("X card link copied"));

    // Custom non-curated sim hash -> upgrades to active /c/<token> X-card link & synced Post on X href
    app.state.simHash = "3.fm.7";
    app.state.simScenario = null;
    app.emit("sim:update", { simView: app.state.simView, simHash: "3.fm.7", scenario: null });
    const customBtn = pop.querySelector('[data-econsim-share="x-card"]');
    const customPost = pop.querySelector('[data-econsim-share="x-post"]');
    assert.ok(customBtn, "custom sim state must render active /c/<token> X-card button");
    assert.ok(customPost, "custom sim state must render active Post on X link");
    assert.equal(customBtn.getAttribute("data-card-kind"), "custom");
    assert.equal(customBtn.getAttribute("data-token"), encodeSimTransportToken("3.fm.7"));
    assert.ok(customBtn.innerHTML.includes("Copy X card link"));
    assert.ok(customBtn.innerHTML.includes("/c/\u2026"));
    const customIntent = new URL(customPost.getAttribute("href"));
    const customPostText = customIntent.searchParams.get("text") || "";
    assert.ok(customPostText.includes("Free Market"));
    assert.ok(customPostText.includes("Year 2032"));
    assert.match(customPostText, /not a forecast/i);
    assert.ok(customPostText.endsWith(`https://civics.playxtechnologies.com/c/${encodeSimTransportToken("3.fm.7")}`));
    assert.equal(pop.querySelector('[data-econsim-share="custom-note"]'), null);
    await customBtn.dispatchClick();
    assert.equal(copied[copied.length - 1], `https://civics.playxtechnologies.com/c/${encodeSimTransportToken("3.fm.7")}`);

    // Explore mode (!simView) -> cleans all injected nodes
    app.state.simView = null;
    app.state.simHash = null;
    app.emit("sim:update", null);
    assert.equal(pop.querySelector('[data-econsim-share="x-card"]'), null);
    assert.equal(pop.querySelector('[data-econsim-share="x-post"]'), null);
    assert.equal(pop.querySelector('[data-econsim-share="custom-note"]'), null);
    assert.equal(Array.from(pop.children).length, 5, "only core 5 share-pop elements remain in Explore");

    // Re-enter curated then destroy() -> removes all injected nodes and listeners cleanly
    app.state.simView = { rev: 2 };
    app.state.simHash = curatedScenario.hash;
    await shareBtn.dispatchClick();
    assert.ok(pop.querySelector('[data-econsim-share="x-card"]'));
    assert.ok(pop.querySelector('[data-econsim-share="x-post"]'));
    ctrl.destroy();
    assert.equal(pop.querySelector('[data-econsim-share="x-card"]'), null);
    assert.equal(pop.querySelector('[data-econsim-share="x-post"]'), null);
    assert.equal(pop.querySelector('[data-econsim-share="custom-note"]'), null);
    assert.equal(Array.from(pop.children).length, 5);

    // Pure URL builder checks
    assert.equal(buildScenarioCardUrl("tariff-wall", "https://usaciv.example.com/"), "https://usaciv.example.com/s/tariff-wall/");
    assert.equal(buildScenarioCardUrl("tariff-wall", ""), "/s/tariff-wall/");
    assert.equal(buildCustomCardUrl("3.fm.7", "https://usaciv.example.com/"), "https://usaciv.example.com/c/h3-dfm-d7");
    assert.equal(buildCustomCardUrl("3.fm.7", ""), "/c/h3-dfm-d7");
  } finally {
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

// ---------------------------------------------------------------------------
// 6. ogCard.js 1600x840 -> 1680x882 matte -> 1200x630 & web/about.html checks
// ---------------------------------------------------------------------------
test("v1.0 Launch: ogCard.js geometry (1600x840 -> 1680x882 matte -> 1200x630) and zero-JS web/about.html live provenance", () => {
  assert.deepEqual(
    {
      cardW: OG_GEOM.cardW,
      cardH: OG_GEOM.cardH,
      matteW: OG_GEOM.matteW,
      matteH: OG_GEOM.matteH,
      outW: OG_GEOM.outW,
      outH: OG_GEOM.outH,
    },
    { cardW: 1600, cardH: 840, matteW: 1680, matteH: 882, outW: 1200, outH: 630 },
  );

  const prevDoc = globalThis.document;
  const created = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      const ops = { fills: [], draws: [], imageSmoothingEnabled: false, imageSmoothingQuality: "low" };
      const ctx = {
        fillStyle: "",
        get imageSmoothingEnabled() { return ops.imageSmoothingEnabled; },
        set imageSmoothingEnabled(v) { ops.imageSmoothingEnabled = v; },
        get imageSmoothingQuality() { return ops.imageSmoothingQuality; },
        set imageSmoothingQuality(v) { ops.imageSmoothingQuality = v; },
        fillRect(x, y, w, h) { ops.fills.push({ style: this.fillStyle, x, y, w, h }); },
        drawImage(...args) { ops.draws.push(args); },
      };
      const cv = { width: 0, height: 0, getContext: () => ctx, _ops: ops };
      created.push(cv);
      return cv;
    },
  };

  try {
    let seenOpts = null;
    let seenInfo = null;
    const fakeComposeImage = (info, opts) => {
      seenInfo = info;
      seenOpts = opts;
      return { width: 1600, height: opts.height, _tag: "card1600x840" };
    };
    const plaque = buildDefaultOgPlaque();
    const out = composeOgCard(fakeComposeImage, { simClaimed: true, title: "Test" }, plaque);

    assert.deepEqual(seenOpts, { height: 840 });
    assert.deepEqual(seenInfo.ogPlaque, plaque);
    assert.equal(created.length, 2, "must allocate matte (1680x882) and output (1200x630) canvases");

    const [matteCv, outCv] = created;
    assert.equal(matteCv.width, 1680);
    assert.equal(matteCv.height, 882);
    assert.deepEqual(matteCv._ops.fills[0], { style: "#0d1620", x: 0, y: 0, w: 1680, h: 882 });
    assert.equal(matteCv._ops.draws[0][0]._tag, "card1600x840");
    assert.deepEqual(matteCv._ops.draws[0].slice(1), [40, 21, 1600, 840]);

    assert.equal(out, outCv);
    assert.equal(outCv.width, 1200);
    assert.equal(outCv.height, 630);
    assert.equal(outCv._ops.imageSmoothingEnabled, true);
    assert.equal(outCv._ops.imageSmoothingQuality, "high");
    assert.equal(outCv._ops.draws[0][0], matteCv);
    assert.deepEqual(outCv._ops.draws[0].slice(1), [0, 0, 1680, 882, 0, 0, 1200, 630]);

    // Default plaque uses accurate 50+DC · 524 count (Fable S3 / Carbon N2)
    assert.equal(plaque.deltas[0].label, "STATES & METROS");
    assert.equal(plaque.deltas[0].value, "50+DC \u00b7 524");

    // buildScenarioOgPlaque honors tone ("pos"/"neg"/"warn") and kickerNote (Fable B3 & S9)
    const scPlaque = buildScenarioOgPlaque(FLAGSHIP_SCENARIOS[0], {
      turn: 10,
      year: 2035,
      upValue: 0.068,
      downValue: -0.069,
    });
    assert.equal(scPlaque.title, FLAGSHIP_SCENARIOS[0].shortTitle);
    assert.equal(scPlaque.deltas.length, 2);
    assert.equal(scPlaque.deltas[0].value, "+6.8%");
    assert.equal(scPlaque.deltas[0].tone, "pos");
    assert.equal(scPlaque.deltas[1].value, "\u22126.9%");
    assert.equal(scPlaque.deltas[1].tone, "neg");

    const cmdPlaque = buildScenarioOgPlaque(SCENARIO_BY_SLUG["command-economy"], {
      turn: 10,
      year: 2035,
      upValue: 0.515,
      downValue: -0.682,
    });
    assert.equal(cmdPlaque.deltas[0].tone, "warn", "command-economy hidden inflation must use warn tone (never pos)");
    assert.equal(cmdPlaque.deltas[0].value, "51.5 pp");
    assert.equal(cmdPlaque.deltas[1].tone, "neg");

    const energyPlaque = buildScenarioOgPlaque(SCENARIO_BY_SLUG["energy-shock-caps-vs-markets"], {
      turn: 4,
      year: 2029,
      upValue: 0.006,
      downValue: -0.059,
    });
    assert.equal(energyPlaque.deltas[0].tone, "warn", "energy-shock suppressed CPI gap must use warn tone (never pos)");
    assert.equal(energyPlaque.deltas[0].value, "0.6 pp");

    const contrastPlaque = buildScenarioOgPlaque(SCENARIO_BY_SLUG["three-state-contrast"], {
      turn: 10,
      year: 2035,
      upValue: 0.077,
      downValue: -0.076,
    });
    assert.ok(contrastPlaque.kicker.includes("PAIRED WITH MIRROR"), "three-state-contrast kicker must include kickerNote");
    const mirrorPlaque = buildScenarioOgPlaque(SCENARIO_BY_SLUG["three-state-mirror"], {
      turn: 10,
      year: 2035,
      upValue: 0.082,
      downValue: -0.078,
    });
    assert.ok(mirrorPlaque.kicker.includes("PAIRED WITH MIRROR"), "three-state-mirror kicker must include kickerNote");
  } finally {
    globalThis.document = prevDoc;
  }

  // web/about.html zero-JS, live PARAMS_V3 provenance counts, accurate 50+DC & 5 civics & 14 dials (Fable S3/S4)
  const aboutHtml = fs.readFileSync(path.join(ROOT, "web", "about.html"), "utf8");
  const prov = summarizeProvenance(PARAMS_V3);
  assert.equal(/<script\b/i.test(aboutHtml), false, "web/about.html must be strictly zero-JS");
  assert.equal(/\b49 states\b/i.test(aboutHtml), false, "about.html must not say '49 states'");
  assert.ok(aboutHtml.includes("48 contiguous states + DC mapped"), "about.html must state 48 contiguous states + DC mapped");
  assert.ok(aboutHtml.includes("50 states + DC total"), "about.html must state 50 states + DC total");
  assert.ok(aboutHtml.includes("<strong>Five Policy Civics:</strong> Ownership, Prices, Money, Labour, and Housing"));
  assert.ok(aboutHtml.includes("<strong>Six Fiscal &amp; Trade Levers:</strong>"));
  assert.ok(
    aboutHtml.includes(`All ${prov.total} scalars are inspectable in the Model Book, and ${MODEL_BOOK_DIALS.length} key elasticities are user-adjustable via live dials.`),
    "about.html must accurately state 197 inspectable / 14 adjustable",
  );
  assert.ok(aboutHtml.includes(`${prov.cited} cited`), "about.html must show live cited count");
  assert.ok(aboutHtml.includes(`${prov.calibrated} calibrated`), "about.html must show live calibrated count");
  assert.ok(aboutHtml.includes(`${prov.assumption} assumption`), "about.html must show live assumption count");
  assert.ok(aboutHtml.includes(`>${prov.total}<`), "about.html must show live total scalar count");
  assert.ok(
    aboutHtml.includes('<div class="hero-kicker">Model Overview &amp; Provenance &middot; v1.1</div>'),
    "about.html hero kicker must use human-readable v1.1 label",
  );
  assert.ok(
    aboutHtml.includes("<h2>Live Parameter Provenance (Parameter Set v3)</h2>"),
    "about.html provenance heading must use human-readable Parameter Set v3",
  );
  assert.ok(
    aboutHtml.includes("frozen <code>PARAMS_V3</code> registry"),
    "about.html technical provenance sentence must retain PARAMS_V3",
  );
  assert.ok(
    aboutHtml.includes("<span>SIMULATION \u2014 not a forecast &middot; USACivics v1.1</span>"),
    "about.html footer must use human-readable USACivics v1.1 label",
  );
  assert.match(aboutHtml, /Andrej Karpathy/i);
  assert.match(aboutHtml, /href="\.\/"/);
  for (const sc of FLAGSHIP_SCENARIOS) {
    assert.ok(aboutHtml.includes(`href="s/${sc.slug}/"`), `about.html must link to s/${sc.slug}/`);
  }
});

// ---------------------------------------------------------------------------
// 7. docker/nginx.conf & Pure-LF hygiene across all Wave 2 files
// ---------------------------------------------------------------------------
test("v1.0 Launch: docker/nginx.conf blocks /dev/ case-insensitively, sets absolute_redirect off, caches /og/, and all Wave 2 text files are pure LF", () => {
  const nginxConf = fs.readFileSync(path.join(ROOT, "docker", "nginx.conf"), "utf8");
  assert.match(nginxConf, /\babsolute_redirect\s+off;/);
  assert.match(
    nginxConf,
    /location\s+~\*\s+\^\/dev\(\?:\/\|\$\)\s*\{[^}]*X-Content-Type-Options\s+"nosniff"\s+always;[^}]*Cache-Control\s+"no-store"\s+always;[^}]*return\s+404;/s,
  );
  assert.match(nginxConf, /location\s+=\s+\/about\s*\{[^}]*try_files\s+\/about\.html\s+=404;/s);
  assert.match(nginxConf, /location\s+\^~\s+\/og\/\s*\{[^}]*Cache-Control\s+"public,\s*max-age=604800"\s+always;/s);
  assert.match(nginxConf, /location\s+\^~\s+\/og\/\s*\{[^}]*X-Content-Type-Options\s+"nosniff"\s+always;/s);

  const wave2TextFiles = [
    "web/js/ext/econSim/brand.js",
    "web/js/ext/econSim/shareLinks.js",
    "web/js/ext/econSim/ogCard.js",
    "web/js/ext/econSim/session.js",
    "web/dev/og.html",
    "web/index.html",
    "web/about.html",
    "web/og/manifest.json",
    "tools/build_share_pages.js",
    "tools/capture_og_cards.js",
    "docker/nginx.conf",
    "tests/js/v10_launch.test.js",
    ...FLAGSHIP_SCENARIOS.map((sc) => `web/s/${sc.slug}/index.html`),
  ];
  for (const rel of wave2TextFiles) {
    const raw = fs.readFileSync(path.join(ROOT, rel));
    assert.equal(raw.includes(0x0d), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
