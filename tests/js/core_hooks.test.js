import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  SIM_VERSION, MODEL_VERSION, SECTOR_KEYS, SECTOR_COLUMNS,
  validateParamSpec, validatePolicy, validateMacroBaseline,
} from "../../web/js/sim/types.js";
import {
  PARAMS_V1, CIVICS, SLIDERS, PRESETS, PRESET_CODES, CODE_TO_PRESET, paramValues,
} from "../../web/js/sim/params.js";
import { createHashState } from "../../web/js/app/api.js";
import { formatLensValue, formatLensTick } from "../../web/js/ui/lenses.js";
import { composeImage, SITE_URL } from "../../web/js/app/share.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

test("macro_baseline.json matches nation.json 20 BEA sectors, 5 quintiles, and tax_bases_pct_gdp", () => {
  const macro = readJson("web/data/macro_baseline.json");
  const nation = readJson("web/data/nation.json");

  const errs = validateMacroBaseline(macro, nation.nation.gdp_by_industry);
  assert.deepEqual(errs, [], `macro_baseline validation errors: ${errs.join("; ")}`);

  assert.equal(macro.version, 1);
  assert.equal(macro.baseline_2025.gdp_usd, nation.nation.gdp);
  assert.deepEqual(Object.keys(macro.sectors).sort(), [...SECTOR_KEYS].sort());
  assert.deepEqual(Object.keys(nation.nation.gdp_by_industry).sort(), [...SECTOR_KEYS].sort());
  assert.deepEqual(macro.sector_columns, [...SECTOR_COLUMNS]);

  for (const key of ["labor_base", "corp_base", "consumption_base", "goods_import_base", "other_fixed_rev", "other_fixed_gov_spending"]) {
    assert.equal(typeof macro.baseline_2025.tax_bases_pct_gdp[key], "number");
    assert.ok(macro.baseline_2025.tax_bases_pct_gdp[key] > 0, `${key} > 0`);
  }

  const mktSum = macro.quintiles.market_income_shares.reduce((a, b) => a + b, 0);
  const trSum = macro.quintiles.transfer_shares.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(mktSum - 1) < 1e-9, `market_income_shares sum=${mktSum}`);
  assert.ok(Math.abs(trSum - 1) < 1e-9, `transfer_shares sum=${trSum}`);
});

test("PARAMS_V1 is deeply frozen, strictly scalar, complete, and all 6 presets are valid", () => {
  assert.equal(SIM_VERSION, 1);
  assert.equal(MODEL_VERSION, "PARAMS_V1");
  assert.ok(Object.isFrozen(PARAMS_V1));

  const keys = Object.keys(PARAMS_V1);
  assert.ok(keys.length >= 70, `expected complete scalar registry, got ${keys.length}`);
  let citedCount = 0;
  for (const [k, spec] of Object.entries(PARAMS_V1)) {
    const errs = validateParamSpec(k, spec);
    assert.deepEqual(errs, [], errs.join("; "));
    assert.ok(Object.isFrozen(spec), `PARAMS_V1.${k} frozen`);
    assert.ok(Object.isFrozen(spec.range), `PARAMS_V1.${k}.range frozen`);
    if (spec.basis === "cited") citedCount++;
  }
  assert.ok(citedCount >= 3, `expected >= 3 strictly cited params, got ${citedCount}`);

  // Civic option parameter keys all exist in PARAMS_V1
  for (const col of Object.values(CIVICS)) {
    for (const opt of col.options) {
      for (const [prop, val] of Object.entries(opt)) {
        if (prop.endsWith("Key")) {
          assert.ok(val in PARAMS_V1, `missing PARAMS_V1.${val} referenced by civic ${col.id}.${opt.id}`);
        }
      }
    }
  }

  // All 6 presets valid over all 9 controls + round-trip short codes
  const presetIds = Object.keys(PRESETS);
  assert.equal(presetIds.length, 6);
  for (const [id, def] of Object.entries(PRESETS)) {
    assert.equal(def.id, id);
    assert.equal(PRESET_CODES[id], def.code);
    assert.equal(CODE_TO_PRESET[def.code], id);
    assert.ok(!def.code.includes("_") && !def.code.includes("."), `clean code "${def.code}"`);
    const errs = validatePolicy(def.policy, CIVICS, SLIDERS);
    assert.deepEqual(errs, [], `preset ${id}: ${errs.join("; ")}`);
  }

  // Tariff wall uses independent_fed (no monetary confounding)
  assert.equal(PRESETS.tariff_wall.policy.money, "independent_fed");
  // Nordic corporate tax <= Status Quo
  assert.ok(PRESETS.nordic_model.policy.corp_tax <= PRESETS.status_quo.policy.corp_tax);

  const vals = paramValues();
  assert.equal(vals.taylor_pi_indep, 1.5);
  assert.equal(vals.tariff_passthrough, 0.92);
});

test("createHashState preserves unclaimed keys before registration and honors history: false", async () => {
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;
  const prevHist = globalThis.history;
  const listeners = new Map();
  const pushed = [];
  const replaced = [];

  const loc = { pathname: "/", search: "", hash: "#sim=1.nd.10&future=abc" };
  const hist = {
    pushState(_s, _t, url) {
      const idx = url.indexOf("#");
      loc.hash = idx >= 0 ? url.slice(idx) : "";
      pushed.push(loc.hash);
    },
    replaceState(_s, _t, url) {
      const idx = url.indexOf("#");
      loc.hash = idx >= 0 ? url.slice(idx) : "";
      replaced.push(loc.hash);
    },
  };
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };
  globalThis.window = win;
  globalThis.location = loc;
  globalThis.history = hist;

  try {
    let coreState = { lens: null, city: null, state: null, at: null };
    const hs = createHashState({
      read: () => coreState,
      apply: () => {},
      busy: () => false,
    });

    // Simulate cold-boot core write (main.js:1259 setLens(null)) BEFORE econSim registers "sim"
    hs.flush();
    assert.ok(loc.hash.includes("sim=1.nd.10"), `unclaimed sim lost: ${loc.hash}`);
    assert.ok(loc.hash.includes("future=abc"), `unclaimed future lost: ${loc.hash}`);

    // Now econSim registers "sim" with history: false
    let simVal = null;
    const seen = [];
    hs.register("sim", {
      history: false,
      get: () => simVal,
      set: (v) => { seen.push(v); simVal = v; },
    });
    await Promise.resolve(); // flush queueMicrotask
    assert.deepEqual(seen, ["1.nd.10"]);

    // Advancing turn updates #sim via replaceState (NOT pushState)
    pushed.length = 0;
    replaced.length = 0;
    simVal = "1.nd.11";
    hs.flush();
    assert.equal(pushed.length, 0, "history:false key must NOT call pushState");
    assert.equal(replaced.length, 1, "history:false key should call replaceState");
    assert.ok(loc.hash.includes("sim=1.nd.11"));
    assert.ok(loc.hash.includes("future=abc"), "other unclaimed keys still preserved");

    // A normal history:true extension key DOES pushState
    let advVal = null;
    hs.register("advisor", { get: () => advVal, set: (v) => { advVal = v; } });
    pushed.length = 0;
    replaced.length = 0;
    advVal = "economy";
    hs.flush();
    assert.equal(pushed.length, 1, "history:true key must call pushState");
    assert.ok(loc.hash.includes("advisor=economy"));
  } finally {
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
    globalThis.history = prevHist;
  }
});

test("formatLensValue keeps Explore pct/float unchanged and formats signed_pct symmetrically", () => {
  // Explore zero-regression checks
  assert.equal(formatLensValue({ format: "pct" }, 0.052), "5.2%");
  assert.equal(formatLensValue({ format: "pct" }, 0.15), "15%");
  assert.equal(formatLensValue({ format: "usd" }, 84780), "$84.8K");
  assert.equal(formatLensValue({ format: "float", unit: "idx" }, 9.4), "9.4 idx");
  assert.equal(formatLensValue({ format: "float", unit: "idx" }, 101.5), "102 idx");

  // New signed_pct symmetry
  const lens = { format: "signed_pct", scale: "linear", domain: [-0.5, 0.2] };
  assert.equal(formatLensValue(lens, 0.042), "+4.2%");
  assert.equal(formatLensValue(lens, -0.042), "−4.2%");
  assert.equal(formatLensValue(lens, 0.123), "+12.3%");
  assert.equal(formatLensValue(lens, -0.123), "−12.3%");
  assert.equal(formatLensValue(lens, 0), "0.0%");
  assert.equal(formatLensValue(lens, -0.0001), "0.0%");
  assert.equal(formatLensValue(lens, null), "no data");

  // Legend ticks work cleanly for signed_pct
  assert.equal(formatLensTick(lens, 0, 0), "≤ −50.0%");
  assert.equal(formatLensTick(lens, 1, 4), "≥ +20.0%");
});

test("share.js composeImage fails closed when isSim is true and simClaimed is false", () => {
  assert.throws(
    () => composeImage({ isSim: true, simClaimed: false, renderMap: () => true }),
    /refusing to render simulated view/,
  );

  // B1: main.js shareInfo fail-closed guard must key on both simView and stale sim lenses
  const mainSrc = fs.readFileSync(path.join(ROOT, "web", "js", "main.js"), "utf8");
  assert.ok(
    mainSrc.includes("const isSim = !!state.simView || state.lens?.isSim === true;"),
    "main.js shareInfo must treat stale state.lens?.isSim === true as simulated",
  );
});

test("B4: share.js and web/index.html contain zero karpathy.ai/usaciv branding or social URLs", () => {
  assert.equal(SITE_URL, "", "share.js SITE_URL must use host fallback instead of karpathy.ai/usaciv");
  const shareSrc = fs.readFileSync(path.join(ROOT, "web", "js", "app", "share.js"), "utf8");
  assert.equal(shareSrc.includes("karpathy.ai/usaciv"), false, "share.js must not reference karpathy.ai/usaciv");

  const indexHtml = fs.readFileSync(path.join(ROOT, "web", "index.html"), "utf8");
  assert.equal(indexHtml.includes("karpathy.ai/usaciv"), false, "web/index.html must not contain karpathy.ai/usaciv");
  assert.equal(indexHtml.toLowerCase().includes("atlas of the real economy"), false, "web/index.html must not contain upstream tagline");
  assert.ok(indexHtml.includes("TODO: set canonical/og:url/og:image"), "web/index.html must document host configuration TODO");
});
