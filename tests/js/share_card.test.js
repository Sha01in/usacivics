import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MODEL_VERSION } from "../../web/js/sim/types.js";
import { composeImage, IMG_W, IMG_H, CAPTION_H } from "../../web/js/app/share.js";
import { registerSimShareDecorator, paintSimShareCaption } from "../../web/js/ext/econSim/shareCard.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");

function makeMockCtx() {
  const texts = [];
  const rects = [];
  const ctx = {
    font: "12px sans-serif",
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    textAlign: "left",
    textBaseline: "alphabetic",
    letterSpacing: "0px",
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    arc() {},
    moveTo() {},
    lineTo() {},
    fill() {},
    drawImage() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
    measureText(s) {
      const m = /\b(\d+(?:\.\d+)?)px\b/.exec(this.font);
      const px = m ? Number(m[1]) : 12;
      return { width: String(s).length * px * 0.56 };
    },
    fillText(text, x, y) {
      texts.push({ text: String(text), x, y, align: this.textAlign, font: this.font, color: this.fillStyle });
    },
    fillRect(x, y, w, h) {
      rects.push({ kind: "fill", x, y, w, h });
    },
    strokeRect(x, y, w, h) {
      rects.push({ kind: "stroke", x, y, w, h });
    },
  };
  return { ctx, texts, rects };
}

function makeMockGeom() {
  const mapH = IMG_H - CAPTION_H;
  return {
    width: IMG_W,
    height: IMG_H,
    mapH,
    captionY: mapH,
    captionH: CAPTION_H,
    cy: mapH + CAPTION_H / 2 + 3,
    fit(ctx, text, maxW) {
      const s = String(text);
      if (ctx.measureText(s).width <= maxW) return s;
      let t = s;
      while (t.length > 3 && ctx.measureText(t + "\u2026").width > maxW) t = t.slice(0, -1);
      return t + "\u2026";
    },
  };
}

function makeMockApp(simView = null, { selectedCity = null, selectedState = null } = {}) {
  const decorators = [];
  const app = {
    state: {
      simView,
      selectedCity,
      selectedState,
      lens: {
        id: "sim-prosperity",
        name: "Prosperity",
        ramp: ["#7a1f2b", "#c2463d", "#efe6d2", "#2e9c8a", "#0f5e57"],
      },
    },
    registerShareDecorator(fn) {
      decorators.push(fn);
      return () => {
        const idx = decorators.indexOf(fn);
        if (idx >= 0) decorators.splice(idx, 1);
      };
    },
    runDecorators(baseInfo) {
      let out = baseInfo;
      for (const fn of [...decorators]) {
        const next = fn(out, app);
        if (next && typeof next === "object") out = next;
      }
      return out;
    },
  };
  return app;
}

function makeSimView(presetId, {
  turn = 10,
  year = 2035,
  presetLabel = null,
  national = {},
  sqNational = {},
  regional = null,
  useTypesAlias = false,
} = {}) {
  const sq = {
    turn,
    year,
    gdpHat: 1.20,
    gdpPerHourHat: 1.15,
    totalHoursHat: 1.043,
    todayMed: 1.14,
    paperMed: 1.14,
    todayQ1: 1.12,
    tomorrow: 1.05,
    tomorrowParts: { potentialOutput: 1.16, debtFactor: 0.94, stabilityFactor: 0.96 },
    inflationMkt: 0.021,
    inflationOff: 0.021,
    shortage: 0,
    ...sqNational,
  };
  const nat = {
    ...sq,
    ...national,
  };
  const reg = regional ?? {
    topWinners: [
      { id: "47900", name: "Washington-Arlington-Alexandria", states: ["DC", "VA"], gdpVsSq: 0.032, shortage: nat.shortage * 0.4 },
    ],
    topLosers: [
      { id: "19820", name: "Detroit-Warren-Dearborn", states: "MI", gdpVsSq: -0.094, shortage: nat.shortage * 1.1 },
    ],
  };

  const view = {
    rev: 1,
    turn,
    year,
    presetId,
    ...(presetLabel ? { presetLabel } : {}),
    regional: reg,
    city(c) {
      if (!c) return null;
      return {
        population: c.population || 4.3e6,
        growth: -0.094,
        gdpVsSq: -0.094,
        shortage: nat.shortage,
        gdp: 2.9e11,
        yields: {},
      };
    },
    state(idx) {
      if (idx == null) return null;
      return { name: "Michigan", population: 10e6, gdp: 6.1e11, gdpVsSq: -0.068, shortage: nat.shortage };
    },
  };
  if (useTypesAlias) {
    view.nation = nat;
    view.sqNation = sq;
  } else {
    view.national = nat;
    view.sqNational = sq;
  }
  return view;
}

function assertInsideCaptionBounds(geom, texts, rects) {
  const yMin = geom.captionY;
  const yMax = geom.captionY + geom.captionH;
  for (const r of rects) {
    assert.ok(r.x >= 0 && r.x + r.w <= geom.width, `rect X overflow: ${JSON.stringify(r)}`);
    assert.ok(r.y >= yMin && r.y + r.h <= yMax, `rect Y overflow: ${JSON.stringify(r)} not in [${yMin}, ${yMax}]`);
  }
  for (const t of texts) {
    assert.ok(t.x >= 0 && t.x <= geom.width, `text X overflow: ${JSON.stringify(t)}`);
    assert.ok(t.y >= yMin && t.y <= yMax, `text Y overflow: ${JSON.stringify(t)} not in [${yMin}, ${yMax}]`);
    assert.ok(!/karpathy\.ai/i.test(t.text), `karpathy.ai leaked in painted text: ${t.text}`);
    assert.ok(!/atlas of the real economy/i.test(t.text), `Explore tagline leaked in painted text: ${t.text}`);
  }
}

test("registerSimShareDecorator passes Explore info through unchanged when simView is null and cleans up", () => {
  const app = makeMockApp(null);
  const cleanup = registerSimShareDecorator(app);

  const exploreInfo = {
    renderMap: () => true,
    lens: null,
    formatValue: () => "0%",
    selection: { kind: "city", name: "Chicago" },
    isSim: false,
    simClaimed: false,
  };
  const out = app.runDecorators(exploreInfo);
  assert.strictEqual(out, exploreInfo, "must return exact Explore info untouched");
  assert.equal(out.simClaimed, false);
  assert.equal(out.decorate, undefined);

  // After cleanup, even with simView active the decorator no longer runs
  cleanup();
  app.state.simView = makeSimView("free_market");
  const after = app.runDecorators({ ...exploreInfo, isSim: true, simClaimed: false });
  assert.equal(after.simClaimed, false);
});

test("registerSimShareDecorator claims sim card, blocks Karpathy/Explore bleed, sets clean filename, and composes end-to-end", () => {
  const prevDoc = globalThis.document;
  const canvases = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      const mock = makeMockCtx();
      const cv = { width: 0, height: 0, getContext: () => mock.ctx, _mock: mock };
      canvases.push(cv);
      return cv;
    },
  };

  try {
    const simView = makeSimView("command_economy", {
      turn: 10,
      year: 2035,
      national: {
        gdpHat: 0.78,
        gdpPerHourHat: 0.88,
        todayMed: 0.72,
        paperMed: 1.18,
        todayQ1: 0.79,
        tomorrow: 0.54,
        tomorrowParts: { potentialOutput: 0.82, debtFactor: 0.81, stabilityFactor: 0.65 },
        inflationMkt: 0.215,
        inflationOff: 0.054,
        shortage: 0.24,
      },
    });
    const app = makeMockApp(simView);
    const cleanup = registerSimShareDecorator(app);

    const baseInfo = {
      renderMap: () => true,
      lens: app.state.lens,
      formatValue: () => "0%",
      selection: null,
      isSim: true,
      simClaimed: false,
    };

    const decorated = app.runDecorators(baseInfo);
    assert.equal(decorated.isSim, true);
    assert.equal(decorated.simClaimed, true);
    assert.equal(decorated.hideDefaultLens, true);
    assert.equal(decorated.title, "Command Economy", "title omits EconSim: prefix so long regimes never truncate (UI-4/S9)");
    assert.equal(decorated.badge, "SIMULATION — not a forecast");
    assert.equal(decorated.fileName, "usaciv-sim-command_economy-2035.png");
    assert.equal(typeof decorated.decorate, "function");

    // Compact credit stays well clear of Shortages tile (right edge x = 1172; credit right-aligned at x = 1556)
    assert.ok(decorated.credit.length <= 50, `compact credit avoids Shortages tile collision: "${decorated.credit}"`);

    // Zero Karpathy / Explore branding bleed
    for (const field of ["title", "subtitle", "credit", "site", "badge", "fileName"]) {
      assert.ok(!/karpathy\.ai/i.test(decorated[field]), `${field} leaked karpathy.ai: ${decorated[field]}`);
      assert.ok(!/atlas of the real economy/i.test(decorated[field]), `${field} leaked Explore tagline: ${decorated[field]}`);
    }

    // Full composeImage() pipeline succeeds with simClaimed === true
    const outCanvas = composeImage(decorated);
    assert.equal(outCanvas.width, IMG_W);
    assert.equal(outCanvas.height, IMG_H);

    // Verify rendered credit text does not intrude into center tile band (x <= 1172)
    const creditEntry = outCanvas._mock.texts.find((t) => t.text === decorated.credit);
    assert.ok(creditEntry, "credit text rendered onto share canvas");
    const estCreditWidth = decorated.credit.length * 14 * 0.56;
    assert.ok(creditEntry.x - estCreditWidth > 1180, `credit left edge (${creditEntry.x - estCreditWidth}) must clear Shortages tile (1172)`);

    const allPainted = outCanvas._mock.texts.map((t) => t.text).join(" | ");
    assert.match(allPainted, /SIMULATION — not a forecast/);
    assert.match(allPainted, /Command Economy/);
    assert.ok(!/EconSim: Command/.test(allPainted), "title must not emit truncated EconSim: prefix");
    assert.match(allPainted, new RegExp(MODEL_VERSION));
    assert.ok(!/karpathy\.ai/i.test(allPainted), `karpathy.ai leaked onto composed canvas: ${allPainted}`);
    assert.ok(!/atlas of the real economy/i.test(allPainted), `Explore tagline leaked onto composed canvas: ${allPainted}`);

    cleanup();
  } finally {
    globalThis.document = prevDoc;
  }
});

test("decorate(ctx, geom) paints crisp labels inside caption bounds across Status Quo, Free Market, Nordic, Command, and city/state selections", () => {
  const geom = makeMockGeom();

  const scenarios = [
    {
      name: "status_quo Turn 0",
      view: makeSimView("status_quo", { turn: 0, year: 2025, regional: { topWinners: [], topLosers: [] }, useTypesAlias: true }),
      expectMatch: [/STATUS QUO 2025/, /YEAR 0 \(2025\)/, /GDP/, /TODAY/, /TOMORROW/, /INFLATION/, /SHORTAGES/, /Clear/, /SAME-YEAR COUNTERFACTUAL/],
    },
    {
      name: "free_market Year 10",
      view: makeSimView("free_market", {
        turn: 10,
        year: 2035,
        national: { gdpHat: 1.248, gdpPerHourHat: 1.18, todayMed: 1.175, todayQ1: 1.10, tomorrow: 1.11, inflationMkt: 0.02, shortage: 0 },
      }),
      expectMatch: [/FREE MARKET/, /YEAR 10 \(2035\)/, /\+4\.0%/, /Clear/, /METRO WINNERS & LOSERS/, /Washington/, /Detroit/],
    },
    {
      name: "nordic_model Year 10",
      view: makeSimView("nordic_model", {
        turn: 10,
        year: 2035,
        national: { gdpHat: 1.164, gdpPerHourHat: 1.155, todayMed: 1.135, todayQ1: 1.22, tomorrow: 1.07, inflationMkt: 0.021, shortage: 0 },
      }),
      expectMatch: [/NORDIC MODEL/, /Q1 \+8\.9%/, /0\.0%/, /Clear/],
    },
    {
      name: "command_economy Year 10 with extreme shortages",
      view: makeSimView("command_economy", {
        turn: 10,
        year: 2035,
        national: {
          gdpHat: 0.43,
          gdpPerHourHat: 0.54,
          todayMed: 0.214,
          paperMed: 0.30,
          todayQ1: 0.325,
          tomorrow: 0.132,
          tomorrowParts: { potentialOutput: 0.50, debtFactor: 0.62, stabilityFactor: 0.42 },
          inflationMkt: 0.666,
          inflationOff: 0.267,
          shortage: 0.482,
        },
      }),
      expectMatch: [/COMMAND ECONOMY/, /P \u221274% \u00b7 Q1 \u221271%/, /Off 26\.7%/, /48\.2%/, /Rationing/, /Debt 0\.62/],
    },
  ];

  for (const sc of scenarios) {
    const app = makeMockApp(sc.view);
    const cleanup = registerSimShareDecorator(app);
    const info = app.runDecorators({
      renderMap: () => true,
      lens: app.state.lens,
      formatValue: () => "0%",
      selection: null,
      isSim: true,
      simClaimed: false,
    });
    const { ctx, texts, rects } = makeMockCtx();
    info.decorate(ctx, geom);
    assertInsideCaptionBounds(geom, texts, rects);
    const joined = texts.map((t) => t.text).join(" | ");
    for (const re of sc.expectMatch) {
      assert.match(joined, re, `${sc.name}: expected ${re} in "${joined}"`);
    }
    cleanup();
  }

  // With selectedCity (reading simView.city(selectedCity)) + shortages
  {
    const view = makeSimView("command_economy", {
      turn: 10,
      year: 2035,
      national: { shortage: 0.22, inflationMkt: 0.18, inflationOff: 0.05 },
    });
    const app = makeMockApp(view, { selectedCity: { id: "19820", name: "Detroit-Warren-Dearborn", population: 4.3e6 } });
    const cleanup = registerSimShareDecorator(app);
    const info = app.runDecorators({
      renderMap: () => true,
      lens: app.state.lens,
      formatValue: () => "0%",
      selection: { kind: "city", name: "Detroit-Warren-Dearborn" },
      isSim: true,
      simClaimed: false,
    });
    const { ctx, texts, rects } = makeMockCtx();
    info.decorate(ctx, geom);
    assertInsideCaptionBounds(geom, texts, rects);
    const joined = texts.map((t) => t.text).join(" | ");
    assert.match(joined, /SELECTED CITY/);
    assert.match(joined, /Detroit/);
    assert.match(joined, /9\.4%/);
    assert.match(joined, /Regional shortages 22%/);
    cleanup();
  }

  // With selectedState (reading simView.state(selectedState))
  {
    const view = makeSimView("tariff_wall", { turn: 5, year: 2030 });
    const app = makeMockApp(view, { selectedState: 22 });
    const cleanup = registerSimShareDecorator(app);
    const info = app.runDecorators({
      renderMap: () => true,
      lens: app.state.lens,
      formatValue: () => "0%",
      selection: { kind: "state", name: "Michigan" },
      isSim: true,
      simClaimed: false,
    });
    const { ctx, texts, rects } = makeMockCtx();
    info.decorate(ctx, geom);
    assertInsideCaptionBounds(geom, texts, rects);
    const joined = texts.map((t) => t.text).join(" | ");
    assert.match(joined, /SELECTED STATE/);
    assert.match(joined, /Michigan/);
    assert.match(joined, /6\.8%/);
    cleanup();
  }

  // Direct pure paintSimShareCaption call with null lens does not throw
  {
    const { ctx, texts, rects } = makeMockCtx();
    paintSimShareCaption(ctx, geom, {
      presetId: "custom",
      presetLabel: "Custom Policy",
      turn: 3,
      year: 2028,
      national: null,
      sqNational: null,
      regional: null,
      selectedCity: null,
      selectedState: null,
      cityProj: null,
      stateProj: null,
      origSelection: null,
    }, null);
    assertInsideCaptionBounds(geom, texts, rects);
  }
});

test("Wave 2B shareCard.js and share_card.test.js use pure LF line endings (0 CRLF)", () => {
  for (const rel of ["web/js/ext/econSim/shareCard.js", "tests/js/share_card.test.js"]) {
    const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.equal(raw.includes("\r\n"), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
