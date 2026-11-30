import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MODEL_VERSION } from "../../web/js/sim/types.js";
import { composeImage, IMG_W, IMG_H, CAPTION_H } from "../../web/js/app/share.js";
import {
  SIM_BRAND,
  getShareBrandOverrides,
  getCompareShareOverrides,
} from "../../web/js/ext/econSim/brand.js";
import {
  registerSimShareDecorator,
  decorateSimShareInfo,
  paintSimShareCaption,
  formatOverriddenStatesPlaque,
} from "../../web/js/ext/econSim/shareCard.js";
import { FEDERALISM_SCENARIOS } from "../../web/js/sim/params.js";
import { formatFedSig, formatShockSig } from "../../web/js/sim/codec.js";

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

function makeMockApp(simView = null, { selectedCity = null, selectedState = null, compare = null } = {}) {
  const decorators = [];
  const app = {
    state: {
      simView,
      compare,
      selectedCity,
      selectedState,
      lens: {
        id: "sim-prosperity",
        name: "Prosperity",
        isSim: true,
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
  rulesSig = "",
  rulesCount = 0,
  fedSig = "",
  shockSig = "",
  stateOverrides = null,
  federalismScenarioId = null,
  shock = null,
  isV1Legacy = false,
  isV2Legacy = false,
  modelVersion = MODEL_VERSION,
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
    ...(rulesSig !== undefined ? { rulesSig } : {}),
    ...(fedSig !== undefined ? { fedSig } : {}),
    ...(shockSig !== undefined ? { shockSig } : {}),
    ...(stateOverrides ? { stateOverrides } : {}),
    ...(federalismScenarioId ? { federalismScenarioId } : {}),
    ...(shock ? { shock } : {}),
    rulesCount,
    isV1Legacy,
    isV2Legacy,
    modelVersion,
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

test("brand.js defaults to MODEL_VERSION (PARAMS_V3), supports Scenario Lab / v2 link / Custom Rules, and exports getCompareShareOverrides", () => {
  assert.equal(SIM_BRAND.modelVersion, MODEL_VERSION);
  assert.equal(MODEL_VERSION, "PARAMS_V3");

  const def = getShareBrandOverrides({ regimeLabel: "Nordic Model", year: 2035 });
  assert.equal(def.modelVersion, "PARAMS_V3");
  assert.equal(def.badge, "SIMULATION \u2014 not a forecast");
  assert.ok(def.credit.includes("PARAMS_V3"));
  assert.ok(!def.badge.includes("Custom Rules"));
  assert.ok(!def.badge.includes("Scenario Lab"));
  assert.ok(def.credit.length <= 50);

  const custom = getShareBrandOverrides({ regimeLabel: "Nordic Model", year: 2035, rulesCount: 2 });
  assert.match(custom.badge, /SIMULATION \u2014 not a forecast .* Custom Rules \(2\)/);
  assert.match(custom.credit, /Custom Rules \(2\)/);
  assert.ok(custom.credit.includes("PARAMS_V3"));
  assert.ok(custom.credit.length <= 50, `custom credit must stay compact: "${custom.credit}"`);

  const labV2 = getShareBrandOverrides({
    regimeLabel: "Three-State Contrast",
    year: 2035,
    rulesCount: 1,
    isScenarioLab: true,
    isV2Legacy: true,
  });
  assert.equal(labV2.badge, "SIMULATION \u2014 not a forecast \u00b7 Scenario Lab \u00b7 Custom Rules (1) \u00b7 v2 link");
  assert.equal(labV2.isScenarioLab, true);
  assert.equal(labV2.isV2Legacy, true);

  const cmp = getCompareShareOverrides({
    regimeA: "Nordic Model",
    regimeB: "Free Market",
    year: 2031,
    rulesCount: 3,
    isScenarioLab: true,
    isV2Legacy: true,
  });
  assert.equal(cmp.title, "Split View");
  assert.match(cmp.subtitle, /Nordic Model vs Free Market/);
  assert.match(cmp.subtitle, /2031/);
  assert.equal(cmp.badge, "SIMULATION \u2014 not a forecast \u00b7 Scenario Lab \u00b7 Custom Rules (3) \u00b7 v2 link");
  assert.match(cmp.credit, /Custom Rules \(3\)/);
  assert.ok(cmp.credit.length <= 50, `compare credit must stay compact: "${cmp.credit}"`);
  for (const f of ["title", "subtitle", "badge", "credit", "site"]) {
    assert.ok(!/karpathy\.ai/i.test(cmp[f]));
    assert.ok(!/atlas of the real economy/i.test(cmp[f]));
  }
});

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

test("Fable #89 fail-closed rulesSig guard: decorateSimShareInfo throws when simView.rulesSig or compare.simView.rulesSig is missing", () => {
  const baseInfo = {
    renderMap: () => true,
    lens: null,
    formatValue: () => "0%",
    selection: null,
    isSim: true,
    simClaimed: false,
    isCompare: false,
    compareClaimed: false,
  };

  // Missing rulesSig (undefined) -> throws!
  const svUndefined = makeSimView("free_market", { rulesSig: undefined });
  delete svUndefined.rulesSig;
  assert.throws(
    () => decorateSimShareInfo(baseInfo, makeMockApp(svUndefined)),
    /rulesSig/,
  );

  // Null rulesSig -> throws!
  const svNull = makeSimView("free_market", { rulesSig: null });
  assert.throws(
    () => decorateSimShareInfo(baseInfo, makeMockApp(svNull)),
    /rulesSig/,
  );

  // Missing / null fedSig -> throws!
  const svNoFed = makeSimView("free_market", { fedSig: undefined });
  delete svNoFed.fedSig;
  assert.throws(() => decorateSimShareInfo(baseInfo, makeMockApp(svNoFed)), /fedSig/);
  assert.throws(() => decorateSimShareInfo(baseInfo, makeMockApp(makeSimView("free_market", { fedSig: null }))), /fedSig/);

  // Missing / null shockSig -> throws!
  const svNoShock = makeSimView("free_market", { shockSig: undefined });
  delete svNoShock.shockSig;
  assert.throws(() => decorateSimShareInfo(baseInfo, makeMockApp(svNoShock)), /shockSig/);
  assert.throws(() => decorateSimShareInfo(baseInfo, makeMockApp(makeSimView("free_market", { shockSig: 42 }))), /shockSig/);

  // Wave 3C Fable S1: stale/spoofed fedSig or shockSig mismatching stateOverrides / shock MUST throw fail-closed!
  assert.throws(
    () => decorateSimShareInfo(baseInfo, makeMockApp(makeSimView("free_market", { fedSig: "311FLTX", stateOverrides: null }))),
    /fedSig.*does not match/,
  );
  assert.throws(
    () => decorateSimShareInfo(baseInfo, makeMockApp(makeSimView("free_market", {
      fedSig: "",
      stateOverrides: { CA: { taxDelta: 0.03, housing: null, labour: null } },
    }))),
    /fedSig.*does not match/,
  );
  assert.throws(
    () => decorateSimShareInfo(baseInfo, makeMockApp(makeSimView("free_market", {
      fedSig: formatFedSig({ TX: { taxDelta: -0.03, housing: null, labour: null } }),
      stateOverrides: { CA: { taxDelta: 0.03, housing: null, labour: null } },
    }))),
    /fedSig.*does not match/,
  );
  assert.throws(
    () => decorateSimShareInfo(baseInfo, makeMockApp(makeSimView("free_market", { shockSig: "en2", shock: null }))),
    /shockSig.*does not match/,
  );
  assert.throws(
    () => decorateSimShareInfo(baseInfo, makeMockApp(makeSimView("free_market", {
      shockSig: "",
      shock: { id: "energy_shock", onsetTurn: 2 },
    }))),
    /shockSig.*does not match/,
  );
  assert.throws(
    () => decorateSimShareInfo(baseInfo, makeMockApp(makeSimView("free_market", {
      shockSig: "en2",
      shock: { id: "energy_shock", onsetTurn: 5 },
    }))),
    /shockSig.*does not match/,
  );

  // Compare active with missing compare.simView -> throws!
  const svOk = makeSimView("nordic_model", { rulesSig: "", fedSig: "", shockSig: "" });
  assert.throws(
    () => decorateSimShareInfo({ ...baseInfo, isCompare: true }, makeMockApp(svOk, { compare: { x: 500, simView: null } })),
    /compare\.simView/,
  );

  // Compare active with missing or mismatched compare.simView.{rulesSig,fedSig,shockSig} -> throws!
  const svBNoSig = makeSimView("free_market", { rulesSig: null });
  assert.throws(
    () => decorateSimShareInfo({ ...baseInfo, isCompare: true }, makeMockApp(svOk, { compare: { x: 500, simView: svBNoSig } })),
    /compare\.simView\.rulesSig/,
  );
  const svBNoFed = makeSimView("free_market", { fedSig: null });
  assert.throws(
    () => decorateSimShareInfo({ ...baseInfo, isCompare: true }, makeMockApp(svOk, { compare: { x: 500, simView: svBNoFed } })),
    /compare\.simView\.fedSig/,
  );
  const svBNoShock = makeSimView("free_market", { shockSig: null });
  assert.throws(
    () => decorateSimShareInfo({ ...baseInfo, isCompare: true }, makeMockApp(svOk, { compare: { x: 500, simView: svBNoShock } })),
    /compare\.simView\.shockSig/,
  );
  const svBMismatchFed = makeSimView("free_market", { fedSig: "311FLTX", stateOverrides: null });
  assert.throws(
    () => decorateSimShareInfo({ ...baseInfo, isCompare: true }, makeMockApp(svOk, { compare: { x: 500, simView: svBMismatchFed } })),
    /compare\.simView\.fedSig.*does not match/,
  );
  const svBMismatchShock = makeSimView("free_market", { shockSig: "en2", shock: { id: "none", onsetTurn: 0 } });
  assert.throws(
    () => decorateSimShareInfo({ ...baseInfo, isCompare: true }, makeMockApp(svOk, { compare: { x: 500, simView: svBMismatchShock } })),
    /compare\.simView\.shockSig.*does not match/,
  );

  // End-to-end main.js fail-closed behavior: when decorator throws, composeImage refuses to render!
  assert.throws(
    () => composeImage({ ...baseInfo, isSim: true, simClaimed: false }),
    /refusing to render simulated view/,
  );
  assert.throws(
    () => composeImage({ ...baseInfo, isSim: true, simClaimed: true, isCompare: true, compareClaimed: false }),
    /refusing to render split-view compare/,
  );
});

test("registerSimShareDecorator claims sim card, appends Custom Rules badge/credit when active, blocks Karpathy/Explore bleed, and composes end-to-end", () => {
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
      rulesSig: "ls5.el8",
      rulesCount: 2,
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
    assert.equal(decorated.badge, "SIMULATION \u2014 not a forecast \u00b7 Custom Rules (2)");
    assert.match(decorated.credit, /Custom Rules \(2\)/);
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
    assert.match(allPainted, /SIMULATION \u2014 not a forecast \u00b7 Custom Rules \(2\)/);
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

test("Split View Share Card sets compareClaimed: true, paints A vs B header + 5 B-subline tiles + plaques, clean filename, zero bleed and zero truncation", () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      const mock = makeMockCtx();
      return { width: 0, height: 0, getContext: () => mock.ctx, _mock: mock };
    },
  };

  try {
    const viewA = makeSimView("nordic_model", {
      turn: 6,
      year: 2031,
      rulesSig: "ls5.rd4",
      rulesCount: 2,
      national: {
        gdpHat: 1.15,
        gdpPerHourHat: 1.14,
        todayMed: 1.12,
        todayQ1: 1.21,
        tomorrow: 1.07,
        inflationMkt: 0.022,
        inflationOff: 0.022,
        shortage: 0,
      },
      sqNational: {
        gdpHat: 1.12,
        todayMed: 1.10,
        todayQ1: 1.09,
        tomorrow: 1.04,
        inflationMkt: 0.021,
        shortage: 0,
      },
    });
    const viewB = makeSimView("free_market", {
      turn: 6,
      year: 2031,
      rulesSig: "ls5.rd4",
      rulesCount: 2,
      national: {
        gdpHat: 1.18,
        gdpPerHourHat: 1.16,
        todayMed: 1.15,
        todayQ1: 1.08,
        tomorrow: 1.10,
        inflationMkt: 0.020,
        inflationOff: 0.020,
        shortage: 0,
      },
      sqNational: {
        gdpHat: 1.12,
        todayMed: 1.10,
        todayQ1: 1.09,
        tomorrow: 1.04,
        inflationMkt: 0.021,
        shortage: 0,
      },
    });

    const app = makeMockApp(viewA, {
      compare: {
        x: 640,
        presetId: "free_market",
        label: "Free Market",
        simView: viewB,
        lens: { id: "sim-growth", name: "Growth since 2025", isSim: true, ramp: ["#4a0e17", "#efe6d2", "#0f5a55"] },
      },
    });
    const cleanup = registerSimShareDecorator(app);

    const baseInfo = {
      renderMap: () => true,
      lens: app.state.compare.lens,
      formatValue: () => "0%",
      selection: null,
      isSim: true,
      simClaimed: false,
      isCompare: true,
      compareClaimed: false,
    };

    const decorated = app.runDecorators(baseInfo);
    assert.equal(decorated.isSim, true);
    assert.equal(decorated.simClaimed, true);
    assert.equal(decorated.isCompare, true);
    assert.equal(decorated.compareClaimed, true, "Split View decorator must claim compareClaimed: true");
    assert.equal(decorated.fileName, "usaciv-compare-nordic_model-vs-free_market-2031.png");
    assert.match(decorated.badge, /Custom Rules \(2\)/);
    assert.match(decorated.credit, /Custom Rules \(2\)/);

    const outCanvas = composeImage(decorated);
    assert.equal(outCanvas.width, IMG_W);
    assert.equal(outCanvas.height, IMG_H);

    const texts = outCanvas._mock.texts;
    const joined = texts.map((t) => t.text).join(" | ");
    assert.match(joined, /NORDIC MODEL vs FREE MARKET \u00b7 YEAR 6 \(2031\)/, `missing compare header in "${joined}"`);
    assert.match(joined, /B \+5\.4%/, `expected B GDP delta sub-line in "${joined}"`);
    assert.match(joined, /B \+4\.5%/, `expected B Today delta sub-line in "${joined}"`);
    assert.match(joined, /B \+5\.8%/, `expected B Tomorrow delta sub-line in "${joined}"`);
    assert.match(joined, /B 2\.0%/, `expected B Inflation sub-line in "${joined}"`);
    assert.match(joined, /B 0\.0%/, `expected B Shortages sub-line in "${joined}"`);
    assert.match(joined, /A \u00b7 NORDIC MODEL/);
    assert.match(joined, /B \u00b7 FREE MARKET/);

    // Verify zero karpathy.ai bleed and zero text truncation ("…") across ALL painted strings!
    for (const t of texts) {
      assert.ok(!/karpathy\.ai/i.test(t.text), `karpathy.ai leaked: ${t.text}`);
      assert.ok(!/atlas of the real economy/i.test(t.text), `Explore tagline leaked: ${t.text}`);
      assert.ok(!t.text.includes("\u2026"), `unexpected truncation in Split View Share Card text: "${t.text}"`);
    }

    // Verify credit still clears Shortages tile (x > 1180)
    const creditEntry = texts.find((t) => t.text === decorated.credit);
    assert.ok(creditEntry, "credit text rendered onto Split View canvas");
    const estCreditWidth = decorated.credit.length * 14 * 0.56;
    assert.ok(creditEntry.x - estCreditWidth > 1180, `compare credit left edge (${creditEntry.x - estCreditWidth}) must clear 1180`);

    // Stress-test longest preset pair ("Command Economy" vs "Status Quo 2025") for zero truncation too!
    const longA = makeSimView("command_economy", { turn: 10, year: 2035, rulesSig: "" });
    const longB = makeSimView("status_quo", { turn: 10, year: 2035, rulesSig: "" });
    app.state.simView = longA;
    app.state.compare = { x: 640, presetId: "status_quo", label: "Status Quo 2025", simView: longB, lens: app.state.compare.lens };
    const longDec = app.runDecorators(baseInfo);
    assert.equal(longDec.fileName, "usaciv-compare-command_economy-vs-status_quo-2035.png");
    const longCanvas = composeImage(longDec);
    for (const t of longCanvas._mock.texts) {
      assert.ok(!t.text.includes("\u2026"), `unexpected truncation for long regime names: "${t.text}"`);
    }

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

test("Wave 3 B2: isV1Legacy appends 'v1 link' to Share Card badge in single and Split View modes", () => {
  // Brand helpers directly
  const singleV1 = getShareBrandOverrides({ regimeLabel: "Nordic Model", year: 2035, isV1Legacy: true });
  assert.equal(singleV1.badge, "SIMULATION \u2014 not a forecast \u00b7 v1 link");
  assert.equal(singleV1.isV1Legacy, true);

  const singleV1Rules = getShareBrandOverrides({ regimeLabel: "Nordic Model", year: 2035, rulesCount: 2, isV1Legacy: true });
  assert.equal(singleV1Rules.badge, "SIMULATION \u2014 not a forecast \u00b7 Custom Rules (2) \u00b7 v1 link");

  const compareV1 = getCompareShareOverrides({ regimeA: "Nordic Model", regimeB: "Free Market", year: 2035, rulesCount: 1, isV1Legacy: true });
  assert.equal(compareV1.badge, "SIMULATION \u2014 not a forecast \u00b7 Custom Rules (1) \u00b7 v1 link");
  assert.equal(compareV1.isV1Legacy, true);

  const nonV1 = getCompareShareOverrides({ regimeA: "Nordic Model", regimeB: "Free Market", year: 2035, isV1Legacy: false });
  assert.equal(nonV1.badge.includes("v1 link"), false);

  // End-to-end via decorateSimShareInfo in single & compare modes
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      const mock = makeMockCtx();
      return { width: 0, height: 0, getContext: () => mock.ctx, _mock: mock };
    },
  };
  try {
    const svLegacy = makeSimView("nordic_model", { turn: 10, year: 2035, rulesSig: "sq5", rulesCount: 1, isV1Legacy: true });
    const appSingle = makeMockApp(svLegacy);
    const baseInfo = {
      renderMap: () => true,
      lens: appSingle.state.lens,
      formatValue: () => "0%",
      selection: null,
      isSim: true,
      simClaimed: false,
    };
    const decSingle = decorateSimShareInfo(baseInfo, appSingle);
    assert.match(decSingle.badge, /Custom Rules \(1\) \u00b7 v1 link$/);
    const cvSingle = composeImage(decSingle);
    assert.ok(cvSingle._mock.texts.some((t) => t.text.includes("v1 link")), "single-view v1 canvas must paint v1 link badge");

    const svB = makeSimView("status_quo", { turn: 10, year: 2035, rulesSig: "sq5", rulesCount: 1, isV1Legacy: false });
    const appCompare = makeMockApp(svLegacy, {
      compare: {
        x: 640,
        presetId: "status_quo",
        label: "Status Quo 2025",
        simView: svB,
        lens: { id: "sim-growth", name: "Growth since 2025", isSim: true, ramp: ["#4a0e17", "#efe6d2", "#0f5a55"] },
      },
    });
    const decCompare = decorateSimShareInfo({ ...baseInfo, isCompare: true, compareClaimed: false }, appCompare);
    assert.equal(decCompare.compareClaimed, true);
    assert.match(decCompare.badge, /Custom Rules \(1\) \u00b7 v1 link$/);
    const cvCompare = composeImage(decCompare);
    assert.ok(cvCompare._mock.texts.some((t) => t.text.includes("v1 link")), "split-view v1 canvas must paint v1 link badge");
  } finally {
    globalThis.document = prevDoc;
  }
});

test("Wave 3 S8: non-sim Explore lens prints '<lens.name> · 2025 baseline' beside mini ramp in paintSimShareCaption", () => {
  const geom = makeMockGeom();
  const view = makeSimView("command_economy", { turn: 10, year: 2035, rulesSig: "" });
  const app = makeMockApp(view);

  const exploreLenses = [
    { id: "income", name: "Median Income", isSim: false, ramp: ["#2c3e50", "#efe6d2", "#2e9c8a"] },
    { id: "bachelors", name: "Bachelor's Degree", ramp: ["#1f2d3d", "#c9a45c", "#f3e6c4"] },
  ];

  for (const exploreLens of exploreLenses) {
    const info = decorateSimShareInfo({
      renderMap: () => true,
      lens: exploreLens,
      formatValue: () => "$80K",
      selection: null,
      isSim: true,
      simClaimed: false,
    }, app);
    const { ctx, texts, rects } = makeMockCtx();
    info.decorate(ctx, geom);
    assertInsideCaptionBounds(geom, texts, rects);

    const expectedLabel = `${exploreLens.name} \u00b7 2025 baseline`;
    assert.ok(
      texts.some((t) => t.text === expectedLabel),
      `expected explicit "${expectedLabel}" beside ramp, got: ${texts.map((t) => t.text).join(" | ")}`,
    );
    for (const t of texts) {
      assert.ok(!t.text.includes("\u2026"), `Explore-lens sim caption must not truncate: "${t.text}"`);
    }
  }

  // Contrast: real sim lens (isSim: true) does NOT print '2025 baseline' beside the mini ramp.
  const simInfo = decorateSimShareInfo({
    renderMap: () => true,
    lens: app.state.lens,
    formatValue: () => "0%",
    selection: null,
    isSim: true,
    simClaimed: false,
  }, app);
  const { ctx: simCtx, texts: simTexts } = makeMockCtx();
  simInfo.decorate(simCtx, geom);
  assert.equal(simTexts.some((t) => t.text.includes("2025 baseline")), false, "sim lens must not print Explore 2025 baseline tag");
});

test("v0.5 Share Card: Federalism scenario/custom titles & state plaque, Shock caption header, single Scenario Lab badge, AK+HI chip, Uniform Split View, and zero karpathy.ai bleed", () => {
  assert.equal(
    formatOverriddenStatesPlaque(["CA", "TX", "FL"]),
    "STATES WITH OWN POLICY: CA \u00b7 TX \u00b7 FL",
  );
  assert.equal(
    formatOverriddenStatesPlaque(["AZ", "CA", "FL", "GA", "IL", "NY", "TX", "WA"]),
    "STATES WITH OWN POLICY: AZ \u00b7 CA \u00b7 FL \u00b7 GA \u00b7 IL \u00b7 NY +2 more",
  );

  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      const mock = makeMockCtx();
      return { width: 0, height: 0, getContext: () => mock.ctx, _mock: mock };
    },
  };

  try {
    const caTxFlOverrides = FEDERALISM_SCENARIOS.ca_tx_fl.overrides;
    const caTxFlSig = formatFedSig(caTxFlOverrides);
    const energyShock = { id: "energy_shock", onsetTurn: 2 };
    const energyShockSig = formatShockSig(energyShock);

    // 1. Wave 3C Fable B5: Non-SQ national regime (Command Economy) + Federalism (ca_tx_fl) + Shock (energy_shock Y2)
    // MUST preserve BOTH national regime AND federalism scenario in title, subtitle, and filename!
    const svFedShock = makeSimView("command_economy", {
      turn: 10,
      year: 2035,
      rulesSig: "",
      fedSig: caTxFlSig,
      shockSig: energyShockSig,
      stateOverrides: caTxFlOverrides,
      shock: energyShock,
      regional: {
        topWinners: [{ id: "19100", name: "Dallas-Fort Worth", states: ["TX"], gdpVsSq: 0.11 }],
        topLosers: [{ id: "31080", name: "Los Angeles", states: ["CA"], gdpVsSq: -0.18 }],
        akHi: { gdpVsSq: 0.04, growth: 0.16, shortage: 0.02, cum_migration_rate: -0.003 },
      },
    });
    const app1 = makeMockApp(svFedShock);
    const dec1 = decorateSimShareInfo({
      renderMap: () => true,
      lens: app1.state.lens,
      formatValue: () => "0%",
      selection: null,
      isSim: true,
      simClaimed: false,
    }, app1);

    assert.equal(dec1.title, "Command Economy + Three-State Contrast");
    assert.equal(dec1.subtitle, "Command Economy + Three-State Contrast \u00b7 Year 2035");
    assert.equal(dec1.fileName, "usaciv-sim-command_economy-ca_tx_fl-2035.png");
    // At most ONE "Scenario Lab" token even when BOTH federalism AND shock are active!
    assert.equal(dec1.badge, "SIMULATION \u2014 not a forecast \u00b7 Scenario Lab");
    assert.equal(dec1.badge.match(/Scenario Lab/g).length, 1);
    const cv1 = composeImage(dec1);
    const joined1 = cv1._mock.texts.map((t) => t.text).join(" | ");
    assert.match(joined1, /Command Economy \+ Three-State Contrast/);
    assert.match(joined1, /STATES WITH OWN POLICY: CA \u00b7 TX \u00b7 FL/);
    assert.match(joined1, /AK\+HI \(off-map\) \+4\.0%/);
    for (const t of cv1._mock.texts) {
      assert.ok(!/karpathy\.ai/i.test(t.text), `karpathy.ai leaked: ${t.text}`);
      assert.ok(!/atlas of the real economy/i.test(t.text), `Explore tagline leaked: ${t.text}`);
    }

    // 1b. Status Quo + ca_tx_fl keeps clean "Three-State Contrast" title & ca_tx_fl filename
    const svSqFed = makeSimView("status_quo", {
      turn: 10,
      year: 2035,
      rulesSig: "",
      fedSig: caTxFlSig,
      shockSig: energyShockSig,
      stateOverrides: caTxFlOverrides,
      shock: energyShock,
      regional: {
        topWinners: [],
        topLosers: [],
        akHi: { gdpVsSq: 0.04, growth: 0.16, shortage: 0.02, cum_migration_rate: -0.003 },
      },
    });
    const appSqFed = makeMockApp(svSqFed);
    const decSqFed = decorateSimShareInfo({
      renderMap: () => true,
      lens: appSqFed.state.lens,
      formatValue: () => "0%",
      selection: null,
      isSim: true,
      simClaimed: false,
    }, appSqFed);
    assert.equal(decSqFed.title, "Three-State Contrast");
    assert.equal(decSqFed.fileName, "usaciv-sim-ca_tx_fl-2035.png");
    const cvSqFed = composeImage(decSqFed);
    const joinedSqFed = cvSqFed._mock.texts.map((t) => t.text).join(" | ");
    assert.match(joinedSqFed, /THREE-STATE CONTRAST \u00b7 ENERGY SHOCK \(Y2\) \u00b7 YEAR 10 \(2035\)/);

    // 2. Pure Shock on Command Economy (no federalism) -> exact header format
    const svShockOnly = makeSimView("command_economy", {
      turn: 10,
      year: 2035,
      rulesSig: "",
      fedSig: "",
      shockSig: energyShockSig,
      shock: energyShock,
      regional: {
        topWinners: [],
        topLosers: [],
        akHi: { gdpVsSq: -0.024, growth: -0.10, shortage: 0.14, cum_migration_rate: -0.003 },
      },
    });
    const appShock = makeMockApp(svShockOnly);
    const decShock = decorateSimShareInfo({
      renderMap: () => true,
      lens: { id: "sim-migration", metric: "migration", name: "Net Domestic Migration", isSim: true, ramp: ["#6b3d0c", "#efe6d2", "#24478a"] },
      formatValue: () => "0%",
      selection: null,
      isSim: true,
      simClaimed: false,
    }, appShock);
    assert.equal(decShock.title, "Command Economy");
    assert.equal(decShock.badge, "SIMULATION \u2014 not a forecast \u00b7 Scenario Lab");
    const cvShock = composeImage(decShock);
    const joinedShock = cvShock._mock.texts.map((t) => t.text).join(" | ");
    assert.match(joinedShock, /COMMAND ECONOMY \u00b7 ENERGY SHOCK \(Y2\) \u00b7 YEAR 10 \(2035\)/);
    assert.match(joinedShock, /AK\+HI \(off-map\) \u22120\.3%/);

    // 3. AK+HI chip hidden on sim-trade-exposure AND non-sim Explore lenses
    const decTrade = decorateSimShareInfo({
      renderMap: () => true,
      lens: { id: "sim-trade-exposure", metric: "trade_exposure", name: "Trade Exposure", isSim: true, ramp: ["#efe6d2", "#143766"] },
      formatValue: () => "0%",
      selection: null,
      isSim: true,
      simClaimed: false,
    }, appShock);
    const cvTrade = composeImage(decTrade);
    assert.equal(cvTrade._mock.texts.some((t) => t.text.includes("AK+HI")), false, "AK+HI chip must be hidden on sim-trade-exposure");

    const decExplore = decorateSimShareInfo({
      renderMap: () => true,
      lens: { id: "income", name: "Median Income", isSim: false, ramp: ["#2c3e50", "#efe6d2"] },
      formatValue: () => "$80K",
      selection: null,
      isSim: true,
      simClaimed: false,
    }, appShock);
    const cvExplore = composeImage(decExplore);
    assert.equal(cvExplore._mock.texts.some((t) => t.text.includes("AK+HI")), false, "AK+HI chip must be hidden on non-sim lens");

    // 4. Custom 8-state combo -> "State Policy Lab" title + "+2 more" truncated plaque
    const custom8 = {};
    for (const ab of ["AZ", "CA", "FL", "GA", "IL", "NY", "TX", "WA"]) {
      custom8[ab] = { taxDelta: 0.02, housing: null, labour: null };
    }
    const svCustomFed = makeSimView("status_quo", {
      turn: 10,
      year: 2035,
      fedSig: formatFedSig(custom8),
      shockSig: "",
      stateOverrides: custom8,
    });
    const appCustom = makeMockApp(svCustomFed);
    const decCustom = decorateSimShareInfo({
      renderMap: () => true,
      lens: appCustom.state.lens,
      formatValue: () => "0%",
      selection: null,
      isSim: true,
      simClaimed: false,
    }, appCustom);
    assert.equal(decCustom.title, "State Policy Lab");
    const cvCustom = composeImage(decCustom);
    const joinedCustom = cvCustom._mock.texts.map((t) => t.text).join(" | ");
    assert.match(joinedCustom, /STATES WITH OWN POLICY: AZ \u00b7 CA \u00b7 FL \u00b7 GA \u00b7 IL \u00b7 NY \+2 more/);

    // 5. Split View B-side "Uniform": THREE-STATE CONTRAST vs UNIFORM (on SQ national)
    const svFedA = makeSimView("status_quo", {
      turn: 10,
      year: 2035,
      rulesSig: "",
      fedSig: caTxFlSig,
      shockSig: "",
      stateOverrides: caTxFlOverrides,
      regional: {
        topWinners: [],
        topLosers: [],
        akHi: { gdpVsSq: 0.005, growth: 0.14, shortage: 0, cum_migration_rate: 0.002 },
      },
    });
    const svUniformB = makeSimView("status_quo", {
      turn: 10,
      year: 2035,
      rulesSig: "",
      fedSig: "",
      shockSig: "",
    });
    const appSplitUniform = makeMockApp(svFedA, {
      compare: {
        x: 640,
        presetId: "uniform",
        label: "Uniform (No State Overrides)",
        simView: svUniformB,
        lens: { id: "sim-migration", metric: "migration", name: "Net Domestic Migration", isSim: true, ramp: ["#6b3d0c", "#efe6d2", "#24478a"] },
      },
    });
    const decSplitU = decorateSimShareInfo({
      renderMap: () => true,
      lens: appSplitUniform.state.compare.lens,
      formatValue: () => "0%",
      selection: null,
      isSim: true,
      simClaimed: false,
      isCompare: true,
      compareClaimed: false,
    }, appSplitUniform);
    assert.equal(decSplitU.compareClaimed, true);
    assert.equal(decSplitU.fileName, "usaciv-compare-ca_tx_fl-vs-uniform-2035.png");
    assert.equal(decSplitU.subtitle, "Three-State Contrast vs Uniform \u00b7 Year 2035");
    const cvSplitU = composeImage(decSplitU);
    const joinedSplitU = cvSplitU._mock.texts.map((t) => t.text).join(" | ");
    assert.match(joinedSplitU, /THREE-STATE CONTRAST vs UNIFORM \u00b7 YEAR 10 \(2035\)/);
    assert.match(joinedSplitU, /A \u00b7 THREE-STATE CONTRAST/);
    assert.match(joinedSplitU, /B \u00b7 UNIFORM/);
    assert.match(joinedSplitU, /STATES WITH OWN POLICY: CA \u00b7 TX \u00b7 FL/);
    assert.match(joinedSplitU, /AK\+HI \(off-map\) \+0\.2%/);
    for (const t of cvSplitU._mock.texts) {
      assert.ok(!/karpathy\.ai/i.test(t.text), `karpathy.ai leaked: ${t.text}`);
      assert.ok(!t.text.includes("\u2026"), `unexpected truncation in Uniform Split View card: "${t.text}"`);
    }

    // 5b. Wave 3C Fable B5 Split View: Command Economy + Three-State Contrast vs Uniform
    const svCmdFedA = makeSimView("command_economy", {
      turn: 10,
      year: 2035,
      rulesSig: "",
      fedSig: caTxFlSig,
      shockSig: "",
      stateOverrides: caTxFlOverrides,
    });
    const svCmdUniformB = makeSimView("command_economy", {
      turn: 10,
      year: 2035,
      rulesSig: "",
      fedSig: "",
      shockSig: "",
    });
    const appSplitCmd = makeMockApp(svCmdFedA, {
      compare: {
        x: 640,
        presetId: "uniform",
        label: "Uniform",
        simView: svCmdUniformB,
        lens: { id: "sim-migration", metric: "migration", name: "Net Domestic Migration", isSim: true, ramp: ["#6b3d0c", "#efe6d2", "#24478a"] },
      },
    });
    const decSplitCmd = decorateSimShareInfo({
      renderMap: () => true,
      lens: appSplitCmd.state.compare.lens,
      formatValue: () => "0%",
      selection: null,
      isSim: true,
      simClaimed: false,
      isCompare: true,
      compareClaimed: false,
    }, appSplitCmd);
    assert.equal(decSplitCmd.subtitle, "Command Economy + Three-State Contrast vs Uniform \u00b7 Year 2035");
    assert.equal(decSplitCmd.fileName, "usaciv-compare-command_economy-ca_tx_fl-vs-uniform-2035.png");
    const cvSplitCmd = composeImage(decSplitCmd);
    const joinedSplitCmd = cvSplitCmd._mock.texts.map((t) => t.text).join(" | ");
    assert.match(joinedSplitCmd, /COMMAND ECONOMY \+ THREE-STATE CONTRAST vs UNIFORM \u00b7 YEAR 10 \(2035\)/);
    assert.match(joinedSplitCmd, /A \u00b7 COMMAND \+ THREE-STATE CONTRAST/);
    assert.match(joinedSplitCmd, /B \u00b7 UNIFORM/);
  } finally {
    globalThis.document = prevDoc;
  }
});

test("v0.5 Wave 2E brand.js, shareCard.js, and share_card.test.js use pure LF line endings (0 CRLF)", () => {
  for (const rel of [
    "web/js/ext/econSim/brand.js",
    "web/js/ext/econSim/shareCard.js",
    "tests/js/share_card.test.js",
  ]) {
    const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.equal(raw.includes("\r\n"), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
