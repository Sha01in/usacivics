import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  SIM_VERSION,
  MODEL_VERSION,
  LABOUR_OPTIONS,
  DEFAULT_LABOUR_CIVIC,
  SHAPLEY_PILLARS,
  SIM_LENS_METRICS,
  SIM_LENS_CODES,
  CODE_TO_SIM_LENS,
  SIM_LENS_ID_TO_CODE,
  CODE_TO_SIM_LENS_ID,
  validateParamSpec,
  validatePolicy as validatePolicyCore,
} from "../../web/js/sim/types.js";
import {
  PARAMS_V3,
  PARAMS_V2,
  PARAMS_V1,
  LABOUR_COMP_SHIFTS,
  CIVICS,
  SLIDERS,
  PRESETS,
  PRESETS_V1_FROZEN,
  PRESETS_V2_FROZEN,
  PRESET_CODES,
  CODE_TO_PRESET,
  MODEL_BOOK_DIALS,
  MODEL_BOOK_DIAL_BY_CODE,
  MODEL_BOOK_DIAL_BY_KEY,
  withOverrides,
  formatRulesSig,
  parseRulesSig,
  paramValues,
} from "../../web/js/sim/params.js";
import {
  CIVIC_KEYS,
  clonePolicy,
  getPresetPolicy,
  validatePolicy,
  clampAndSnapPolicy,
  policiesEqual,
  makeSchedule,
  policyAtTurn,
  policyDiffFromBaseline,
  detectPresetId,
} from "../../web/js/sim/presets.js";
import {
  packPolicy,
  unpackPolicy,
  encodeSimHash,
  decodeSimHash,
} from "../../web/js/sim/codec.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

test("v0.2/v0.5 contracts: SIM_VERSION=3, PARAMS_V3 deeply frozen, scalar-only, exact 3 cited keys, neutral copy", () => {
  assert.equal(SIM_VERSION, 3);
  assert.equal(MODEL_VERSION, "PARAMS_V3");
  assert.equal(PARAMS_V2, PARAMS_V3, "PARAMS_V2 alias must point to frozen PARAMS_V3");
  assert.equal(PARAMS_V1, PARAMS_V3, "PARAMS_V1 alias must point to frozen PARAMS_V3");
  assert.ok(Object.isFrozen(PARAMS_V3));

  // Labour options, Shapley pillars, and 5 sim lens mappings
  assert.deepEqual([...LABOUR_OPTIONS], ["flexible_market", "collective_bargaining", "rigid_mandates"]);
  assert.equal(DEFAULT_LABOUR_CIVIC, "flexible_market");
  assert.deepEqual([...SHAPLEY_PILLARS], ["taxes", "spending", "civics", "trade"]);
  assert.deepEqual([...SIM_LENS_METRICS], ["prosperity", "shortage", "trade_exposure", "growth", "migration"]);
  assert.equal(SIM_LENS_CODES.growth, "gr");
  assert.equal(CODE_TO_SIM_LENS.gr, "growth");
  assert.equal(SIM_LENS_ID_TO_CODE["sim-growth"], "gr");
  assert.equal(CODE_TO_SIM_LENS_ID.gr, "sim-growth");

  // All 23 new Carbon #85 v0.2 calibrated scalar keys present
  const expectedNewV2Keys = [
    // labor (11)
    "labour_halflife_yr",
    "lab_omega_flex", "lab_omega_bargain", "lab_omega_rigid",
    "lab_nairu_flex", "lab_nairu_bargain", "lab_nairu_rigid",
    "lab_comp_flex", "lab_comp_bargain", "lab_comp_rigid",
    "lab_unemp_q1_inc",
    // regional (12)
    "mig_income_elas", "mig_rent_elas", "mig_shortage_elas", "mig_controls_lock", "mig_rate_cap",
    "reg_okun_beta", "reg_inc_output_elas", "rent_mig_elas", "rent_supply_elas", "rent_cap_pass",
    "home_rate_semi_elas", "home_soe_disc",
  ];
  for (const k of expectedNewV2Keys) {
    assert.ok(Object.hasOwn(PARAMS_V2, k), `missing PARAMS_V2.${k}`);
    assert.equal(PARAMS_V2[k].basis, "calibrated", `new v0.2 param ${k} must be calibrated`);
  }

  // Every PARAMS_V2 entry is strictly scalar, valid, deeply frozen, and exactly 3 are "cited"
  const citedKeys = [];
  for (const [k, spec] of Object.entries(PARAMS_V2)) {
    const errs = validateParamSpec(k, spec);
    assert.deepEqual(errs, [], errs.join("; "));
    assert.ok(Object.isFrozen(spec), `PARAMS_V2.${k} frozen`);
    assert.ok(Object.isFrozen(spec.range), `PARAMS_V2.${k}.range frozen`);
    if (spec.basis === "cited") citedKeys.push(k);
  }
  assert.deepEqual(citedKeys.sort(), ["debt_yield_slope", "taylor_pi_indep", "taylor_y_indep"]);

  // Zero-sum quintile wage-compression shifts
  assert.ok(Object.isFrozen(LABOUR_COMP_SHIFTS));
  assert.equal(LABOUR_COMP_SHIFTS.length, 5);
  const compSum = LABOUR_COMP_SHIFTS.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(compSum) < 1e-15, `LABOUR_COMP_SHIFTS sum=${compSum}`);

  // All 5 civic columns & their *Key references resolve inside PARAMS_V3
  assert.deepEqual(Object.keys(CIVICS), ["ownership", "prices", "money", "labour", "housing"]);
  assert.deepEqual(CIVICS.labour.options.map((o) => o.id), [...LABOUR_OPTIONS]);
  for (const col of Object.values(CIVICS)) {
    for (const opt of col.options) {
      for (const [prop, val] of Object.entries(opt)) {
        if (prop.endsWith("Key")) {
          assert.ok(Object.hasOwn(PARAMS_V2, val), `missing PARAMS_V2.${val} for civic ${col.id}.${opt.id}`);
        }
      }
    }
  }

  // Neutral copy & DOM-free module checks across Wave 0 files
  const paramsSrc = readSrc("web/js/sim/params.js");
  for (const banned of [/sugar high/i, /\bbinges?\b/i, /\bhangover\b/i, /money printing/i, /\bautarkic\b/i, /breeds shortages/i, /Zwick & Mahon/i, /Hayekian/i]) {
    assert.ok(!banned.test(paramsSrc), `params.js contains disallowed phrase matching ${banned}`);
  }
  for (const rel of ["web/js/sim/types.js", "web/js/sim/params.js", "web/js/sim/presets.js", "web/js/sim/codec.js"]) {
    const src = readSrc(rel);
    assert.ok(!/\b(document|window)\s*\./.test(src), `${rel} must be DOM-free`);
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    for (const spec of imports) {
      assert.ok(spec.startsWith("./"), `${rel} imports outside web/js/sim/: ${spec}`);
    }
  }

  const vals = paramValues();
  assert.equal(vals.labour_halflife_yr, 1.5);
  assert.equal(vals.mig_rate_cap, 0.025);
});

test("MODEL_BOOK_DIALS, withOverrides immutability/clamping/memoization, and rules signature round-trip", () => {
  assert.ok(Object.isFrozen(MODEL_BOOK_DIALS));
  assert.equal(MODEL_BOOK_DIALS.length, 14);
  const expectedCodes = ["ls", "el", "iu", "pc", "rd", "fm", "sq", "ps", "dy", "as", "hz", "ft", "fp", "ai"];
  assert.deepEqual(MODEL_BOOK_DIALS.map((d) => d.code), expectedCodes);

  for (const d of MODEL_BOOK_DIALS) {
    assert.ok(Object.isFrozen(d));
    assert.equal(MODEL_BOOK_DIAL_BY_CODE[d.code], d);
    assert.equal(MODEL_BOOK_DIAL_BY_KEY[d.key], d);
    const spec = PARAMS_V2[d.key];
    assert.ok(spec, `dial ${d.code} key ${d.key} exists in PARAMS_V2`);
    assert.equal(d.defaultValue, spec.value, `dial ${d.code} defaultValue matches PARAMS_V2`);
    assert.ok(d.min >= spec.range[0] - 1e-12 && d.max <= spec.range[1] + 1e-12, `dial ${d.code} range subset of PARAMS_V2`);
    assert.ok(d.maxStep <= 35, `dial ${d.code} maxStep=${d.maxStep} fits single base-36 char`);
    assert.ok(typeof d.label === "string" && d.label.trim().length > 0);
    assert.ok(typeof d.note === "string" && d.note.trim().length > 0);

    // Exhaustive round-trip across every step 0..maxStep (including sq max=0.45 and dy max=0.045)
    for (let step = 0; step <= d.maxStep; step++) {
      const expectedVal = Math.round(Math.min(d.max, Math.max(d.min, d.min + step * d.step)) * 1e6) / 1e6;
      const sig = formatRulesSig({ [d.key]: expectedVal });
      if (Math.abs(expectedVal - d.defaultValue) <= 1e-12) {
        assert.equal(sig, "", `default value for ${d.code} must be omitted`);
      } else {
        assert.equal(sig, `${d.code}${step.toString(36)}`);
        const parsed = parseRulesSig(sig);
        assert.ok(parsed, `parseRulesSig failed for ${sig}`);
        assert.equal(parsed[d.key], expectedVal, `drift on dial ${d.code} step ${step}`);
      }
    }
  }

  // Ascending canonical ordering regardless of input object/Map key order
  const sigObj = formatRulesSig({
    soe_quad: 0.45,
    armington_sigma: 2.0,
    debt_yield_slope: 0.045,
    labor_supply_total: 0.33, // default -> omitted
  });
  assert.equal(sigObj, "as0.dyd.sqh");
  const sigMap = formatRulesSig(new Map([
    ["debt_yield_slope", 0.045],
    ["soe_quad", 0.45],
    ["armington_sigma", 2.0],
  ]));
  assert.equal(sigMap, sigObj);
  assert.deepEqual(parseRulesSig(sigObj), {
    armington_sigma: 2.0,
    debt_yield_slope: 0.045,
    soe_quad: 0.45,
  });

  // Clamping valid base-36 step indices above maxStep on decode
  assert.deepEqual(parseRulesSig("pc9"), { pub_cap_elas: 0.12 });
  assert.deepEqual(parseRulesSig("pcz"), { pub_cap_elas: 0.12 });
  // Explicit default-equal dial parses cleanly as empty overrides
  assert.deepEqual(parseRulesSig("lsd"), {});
  assert.deepEqual(parseRulesSig(""), {});

  // Corrupt rules signatures strictly return null
  for (const bad of [
    null, undefined, 42, {}, " ", "zz0", "LS0", "ls", "ls00", "ls-1", "ls_",
    "sq3.ls0", "ls0.ls1", "ls0.", ".ls0", "ls0..sq3", "ls1sq3", "__proto__0", "toString0",
  ]) {
    assert.equal(parseRulesSig(bad), null, `parseRulesSig should reject ${String(bad)}`);
  }

  // withOverrides: clamping, immutability, memoization, default pass-through, and arg-order guard
  assert.equal(withOverrides(null), PARAMS_V2);
  assert.equal(withOverrides({}), PARAMS_V2);
  assert.equal(withOverrides({ labor_supply_total: 0.33 }), PARAMS_V2);

  const custom1 = withOverrides({
    eti_labor_total: 0.01,     // below dial min 0.13 -> clamped to 0.13
    pub_cap_elas: 9.99,        // above dial max 0.12 -> clamped to 0.12
    armington_sigma: 2.5,
    unknown_key: 123,          // ignored
    rd_spillover: Number.NaN,  // ignored
  });
  assert.notEqual(custom1, PARAMS_V2);
  assert.ok(Object.isFrozen(custom1));
  assert.ok(Object.isFrozen(custom1.eti_labor_total));
  assert.ok(Object.isFrozen(custom1.eti_labor_total.range));
  assert.equal(custom1.eti_labor_total.value, 0.13);
  assert.equal(custom1.pub_cap_elas.value, 0.12);
  assert.equal(custom1.armington_sigma.value, 2.5);
  assert.equal("unknown_key" in custom1, false);
  // PARAMS_V2 untouched
  assert.equal(PARAMS_V2.eti_labor_total.value, 0.25);
  assert.equal(PARAMS_V2.pub_cap_elas.value, 0.09);
  assert.equal(PARAMS_V2.armington_sigma.value, 3.0);
  // Attempting mutation throws in strict ESM
  assert.throws(() => { custom1.eti_labor_total.value = 0.2; }, TypeError);

  // Memoization returns same reference for equivalent overrides (even in reverse order or Map)
  const custom2 = withOverrides(new Map([
    ["armington_sigma", 2.5],
    ["pub_cap_elas", 0.12],
    ["eti_labor_total", 0.13],
  ]));
  assert.equal(custom2, custom1, "withOverrides must memoize equivalent override registries");

  // Guard for callers passing (PARAMS_V2, overrides)
  const customSwapped = withOverrides(PARAMS_V2, { armington_sigma: 2.5, pub_cap_elas: 0.12, eti_labor_total: 0.13 });
  assert.equal(customSwapped, custom1);
});

test("Generic 5-civic presets.js, PRESETS labour loadouts, and PRESETS_V1_FROZEN vs v01_golden.json", () => {
  assert.deepEqual([...CIVIC_KEYS], ["ownership", "prices", "money", "labour", "housing"]);
  assert.ok(Object.isFrozen(PRESETS_V1_FROZEN));
  assert.ok(Object.isFrozen(PRESETS_V2_FROZEN));

  // Verify v0.2 preset labour assignments
  assert.equal(PRESETS.status_quo.policy.labour, "flexible_market");
  assert.equal(PRESETS.free_market.policy.labour, "flexible_market");
  assert.equal(PRESETS.tariff_wall.policy.labour, "flexible_market");
  assert.equal(PRESETS.nordic_model.policy.labour, "collective_bargaining");
  assert.equal(PRESETS.state_socialism.policy.labour, "rigid_mandates");
  assert.equal(PRESETS.command_economy.policy.labour, "rigid_mandates");

  // Verify v01_golden.json exists, has exact structure, and matches PRESETS_V1_FROZEN
  const golden = readJson("tests/js/v01_golden.json");
  assert.equal(golden.sourceVersion, "v0.1.0");
  assert.equal(golden.modelVersion, "PARAMS_V1");
  assert.deepEqual(golden.sampleTurns, [0, 1, 5, 10]);
  const expectedFields = [
    "gdpHat", "gdpPerHourHat", "totalHoursHat", "todayMed",
    "todayQ1", "tomorrow", "inflationMkt", "debtGdp", "shortage",
  ];
  assert.deepEqual(golden.fields, expectedFields);

  for (const id of Object.keys(PRESETS)) {
    assert.ok(Object.isFrozen(PRESETS_V1_FROZEN[id]));
    assert.equal(PRESETS_V1_FROZEN[id].labour, "flexible_market");
    assert.deepEqual(validatePolicy(PRESETS[id].policy), []);
    assert.deepEqual(validatePolicy(PRESETS_V1_FROZEN[id]), []);

    const gEntry = golden.presets[id];
    assert.ok(gEntry, `v01_golden.json missing preset ${id}`);
    assert.deepEqual(
      { ...gEntry.policy, labour: "flexible_market", housing: "status_quo_zoning" },
      PRESETS_V1_FROZEN[id],
    );
    for (const t of ["0", "1", "5", "10"]) {
      const row = gEntry.turns[t];
      assert.ok(row, `v01_golden.json missing ${id} turn ${t}`);
      for (const f of expectedFields) {
        assert.equal(typeof row[f], "number");
        assert.ok(Number.isFinite(row[f]), `v01_golden ${id} T${t}.${f} finite`);
      }
    }
  }

  // Generic clonePolicy / validatePolicy / clampAndSnapPolicy / detectPresetId / policyDiffFromBaseline
  const v1NineField = {
    ownership: "private",
    prices: "market",
    money: "independent_fed",
    labor_tax: 0.28,
    corp_tax: 0.25,
    consumption_tax: 0.05,
    transfers: 0.130,
    public_invest: 0.055,
    tariff_rate: 0.03,
  };
  assert.deepEqual(validatePolicyCore(v1NineField, CIVICS, SLIDERS), []);
  assert.deepEqual(validatePolicy(v1NineField), []);
  const clonedV1 = clonePolicy(v1NineField);
  assert.equal(clonedV1.labour, "flexible_market");
  assert.equal(detectPresetId(v1NineField), "status_quo");

  // Explicit invalid labour rejected
  const badLabErrs = validatePolicy({ ...v1NineField, labour: "bogus" });
  assert.equal(badLabErrs.length, 1);
  assert.match(badLabErrs[0], /labour/);

  // Changing ONLY labour away from a preset is detected by policiesEqual, detectPresetId & policyDiffFromBaseline
  const sqBargain = { ...getPresetPolicy("status_quo"), labour: "collective_bargaining" };
  assert.equal(policiesEqual(sqBargain, PRESETS.status_quo.policy), false);
  assert.equal(detectPresetId(sqBargain), "custom");
  const diffs = policyDiffFromBaseline(sqBargain);
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].key, "labour");
  assert.equal(diffs[0].kind, "civic");
  assert.equal(diffs[0].from, "flexible_market");
  assert.equal(diffs[0].to, "collective_bargaining");

  // clampAndSnapPolicy snaps valid labour and falls back on invalid labour
  assert.equal(clampAndSnapPolicy({ labour: "rigid_mandates" }).labour, "rigid_mandates");
  assert.equal(clampAndSnapPolicy({ labour: "bogus" }).labour, "flexible_market");

  // Mid-run schedule changing labour civic works seamlessly
  const sched = makeSchedule("status_quo", [{ turn: 3, patch: { labour: "rigid_mandates" } }]);
  assert.equal(policyAtTurn(sched, 2).labour, "flexible_market");
  assert.equal(policyAtTurn(sched, 3).labour, "rigid_mandates");
  assert.equal(detectPresetId(sched), "custom");
});

test("sim3 encoder & legacy sim2 decoder round-trip presets, lenses, policies, schedules, !rules, and *comparePreset", () => {
  // 1. All 6 presets x turns x all 5 lenses (encoder writes v3 `3.…`)
  for (const [presetId, def] of Object.entries(PRESETS)) {
    for (const turn of [0, 1, 10, 20]) {
      for (const lens of SIM_LENS_METRICS) {
        const hash = encodeSimHash({
          presetId,
          schedule: [{ turn: 0, policy: def.policy }],
          turn,
          lens,
        });
        assert.equal(encodeURIComponent(hash), hash, `hash must not need URL encoding: ${hash}`);
        if (lens === "prosperity") {
          assert.equal(hash, `3.${PRESET_CODES[presetId]}.${turn}`);
        } else {
          assert.equal(hash, `3.${PRESET_CODES[presetId]}.${turn}.${SIM_LENS_CODES[lens]}`);
        }

        const decoded = decodeSimHash(hash);
        assert.ok(decoded, `failed to decode ${hash}`);
        assert.equal(decoded.version, 3);
        assert.equal(decoded.isV1Legacy, false);
        assert.equal(decoded.isV2Legacy, false);
        assert.equal(decoded.presetId, presetId);
        assert.equal(decoded.turn, turn);
        assert.equal(decoded.lens, lens);
        assert.deepEqual(decoded.rules, {});
        assert.equal(decoded.rulesSig, "");
        assert.equal(decoded.comparePreset, null);
        assert.deepEqual(decoded.schedule, [{ turn: 0, policy: def.policy }]);
        assert.equal(encodeSimHash(decoded), hash);
      }
    }
  }

  // Legacy v2 preset hashes decode via PRESETS_V2_FROZEN with isV2Legacy=true and upgrade cleanly to v3
  for (const [presetId, code] of Object.entries(PRESET_CODES)) {
    const decV2 = decodeSimHash(`2.${code}.10`);
    assert.ok(decV2, `failed to decode legacy 2.${code}.10`);
    assert.equal(decV2.version, 2);
    assert.equal(decV2.isV1Legacy, false);
    assert.equal(decV2.isV2Legacy, true);
    assert.equal(decV2.presetId, presetId);
    assert.deepEqual(decV2.schedule, [{ turn: 0, policy: PRESETS_V2_FROZEN[presetId] }]);
    const upgraded = encodeSimHash(decV2);
    assert.ok(upgraded.startsWith("3."), `re-encoded v2 must write v3: ${upgraded}`);
    assert.deepEqual(decodeSimHash(upgraded).schedule, decV2.schedule);
  }

  // Lens ID aliases ("sim-growth") encode identically to metric names ("growth")
  assert.equal(encodeSimHash({ presetId: "nordic_model", turn: 6, lens: "sim-growth" }), "3.nd.6.gr");
  const decGr = decodeSimHash("2.nd.6.gr");
  assert.equal(decGr.version, 2);
  assert.equal(decGr.isV2Legacy, true);
  assert.equal(decGr.lens, "growth");
  assert.equal(encodeSimHash(decGr), "3.nd.6.gr");

  // Explicit .pr lens decodes identically to default and re-encodes canonically without .pr
  const decPr = decodeSimHash("2.nd.10.pr");
  assert.ok(decPr);
  assert.equal(decPr.lens, "prosperity");
  assert.equal(encodeSimHash(decPr), "3.nd.10");

  // 2. Full sim3 grammar: custom 11-control + mid-run + !rules + *comparePreset + sim-growth lens
  const p0 = {
    ownership: "mixed",
    prices: "targeted_caps",
    money: "accommodating_fed",
    labour: "collective_bargaining",
    housing: "status_quo_zoning",
    labor_tax: 0.33,
    corp_tax: 0.29,
    consumption_tax: 0.14,
    transfers: 0.175,
    public_invest: 0.085,
    tariff_rate: 0.18,
  };
  const p4 = {
    ownership: "private",
    prices: "market",
    money: "independent_fed",
    labour: "flexible_market",
    housing: "by_right_abundance",
    labor_tax: 0.21,
    corp_tax: 0.14,
    consumption_tax: 0.04,
    transfers: 0.095,
    public_invest: 0.065,
    tariff_rate: 0.02,
  };
  const p9 = {
    ownership: "command",
    prices: "general_controls",
    money: "treasury_directed",
    labour: "rigid_mandates",
    housing: "rent_freeze_alloc",
    labor_tax: 0.60,
    corp_tax: 0.55,
    consumption_tax: 0.30,
    transfers: 0.240,
    public_invest: 0.120,
    tariff_rate: 0.60,
  };
  const customRules = {
    soe_quad: 0.45,
    labor_supply_total: 0.20,
    armington_sigma: 4.5,
    debt_yield_slope: 0.045,
    pub_cap_elas: 0.09, // default -> must be omitted
  };

  const fullHash = encodeSimHash({
    presetId: "custom",
    schedule: [
      { turn: 0, policy: p0 },
      { turn: 4, policy: p4 },
      { turn: 9, policy: p9 },
    ],
    turn: 12,
    lens: "growth",
    rules: customRules,
    comparePreset: "free_market",
  });
  assert.equal(encodeURIComponent(fullHash), fullHash, `full sim3 hash must be URL-safe: ${fullHash}`);
  assert.ok(fullHash.startsWith("3.c."));
  assert.ok(fullHash.includes(".12.gr~4.") && fullHash.includes("~9."));
  assert.ok(fullHash.endsWith("!asp.dyd.ls0.sqh*fm"), `unexpected tail in ${fullHash}`);

  const decFull = decodeSimHash(fullHash);
  assert.ok(decFull);
  assert.equal(decFull.version, 3);
  assert.equal(decFull.isV1Legacy, false);
  assert.equal(decFull.isV2Legacy, false);
  assert.equal(decFull.presetId, "custom");
  assert.equal(decFull.turn, 12);
  assert.equal(decFull.lens, "growth");
  assert.deepEqual(decFull.schedule, [
    { turn: 0, policy: p0 },
    { turn: 4, policy: p4 },
    { turn: 9, policy: p9 },
  ]);
  assert.deepEqual(decFull.rules, {
    armington_sigma: 4.5,
    debt_yield_slope: 0.045,
    labor_supply_total: 0.20,
    soe_quad: 0.45,
  });
  assert.equal(decFull.rulesSig, "asp.dyd.ls0.sqh");
  assert.equal(decFull.comparePreset, "free_market");
  assert.equal(encodeSimHash(decFull), fullHash);

  // All 6 *comparePreset codes round-trip cleanly (accepting both presetId and 2-char code on encode)
  for (const [id, code] of Object.entries(PRESET_CODES)) {
    const h1 = encodeSimHash({ presetId: "tariff_wall", turn: 8, comparePreset: id });
    const h2 = encodeSimHash({ presetId: "tariff_wall", turn: 8, comparePreset: code });
    assert.equal(h1, `3.tw.8*${code}`);
    assert.equal(h2, h1);
    const dec = decodeSimHash(h1);
    assert.equal(dec.comparePreset, id);
    assert.equal(encodeSimHash(dec), h1);
  }

  // Mid-run preset-code shorthand in v2 uses PRESETS_V2_FROZEN (neutral housing + rigid_mandates on cm)
  const midV2 = decodeSimHash("2.nd.10.sh~4.cm!ls0*sq");
  assert.ok(midV2);
  assert.equal(midV2.version, 2);
  assert.equal(midV2.isV2Legacy, true);
  assert.equal(midV2.schedule[0].policy.labour, "collective_bargaining");
  assert.equal(midV2.schedule[1].policy.labour, "rigid_mandates");
  assert.equal(midV2.schedule[1].policy.housing, "status_quo_zoning");
  assert.deepEqual(midV2.rules, { labor_supply_total: 0.20 });
  assert.equal(midV2.comparePreset, "status_quo");

  // Clamping out-of-max-step dial on decode produces safe clamped value
  const clampedRules = decodeSimHash("2.nd.10!pcz*sq");
  assert.ok(clampedRules);
  assert.deepEqual(clampedRules.rules, { pub_cap_elas: 0.12 });
  assert.equal(clampedRules.rulesSig, "pc7");
  assert.equal(encodeSimHash(clampedRules), "3.nd.10!pc7*sq");

  // 3. Exhaustive 11-char packed policy test: all 432 5-civic combos + every step of every slider
  const basePol = { ...PRESETS.status_quo.policy };
  for (const own of CIVICS.ownership.options) {
    for (const pr of CIVICS.prices.options) {
      for (const mon of CIVICS.money.options) {
        for (const lab of CIVICS.labour.options) {
          for (const hou of CIVICS.housing.options) {
            const testPol = { ...basePol, ownership: own.id, prices: pr.id, money: mon.id, labour: lab.id, housing: hou.id };
            const pk = packPolicy(testPol);
            assert.equal(pk.length, 11);
            assert.deepEqual(unpackPolicy(pk), testPol);
          }
        }
      }
    }
  }
  for (const s of SLIDERS) {
    const maxStep = Math.round((s.max - s.min) / s.step);
    for (let step = 0; step <= maxStep; step++) {
      const val = Math.round((s.min + step * s.step) * 1e6) / 1e6;
      const testPol = { ...basePol, [s.key]: val };
      const unpacked = unpackPolicy(packPolicy(testPol));
      assert.ok(unpacked);
      assert.equal(unpacked[s.key], val);
    }
  }
});

test("Legacy #sim=1.… hashes replay faithfully via PRESETS_V1_FROZEN with isV1Legacy=true and upgrade cleanly to v3", () => {
  // All 6 v1 presets decode through PRESETS_V1_FROZEN (with neutral labour & housing)
  for (const [id, code] of Object.entries(PRESET_CODES)) {
    const dec = decodeSimHash(`1.${code}.10`);
    assert.ok(dec, `failed to decode legacy 1.${code}.10`);
    assert.equal(dec.version, 1);
    assert.equal(dec.isV1Legacy, true);
    assert.equal(dec.isV2Legacy, false);
    assert.equal(dec.presetId, id);
    assert.equal(dec.turn, 10);
    assert.equal(dec.lens, "prosperity");
    assert.deepEqual(dec.rules, {});
    assert.equal(dec.rulesSig, "");
    assert.equal(dec.comparePreset, null);
    assert.deepEqual(dec.schedule, [{ turn: 0, policy: PRESETS_V1_FROZEN[id] }]);
    assert.equal(dec.schedule[0].policy.labour, "flexible_market");
    assert.equal(dec.schedule[0].policy.housing, "status_quo_zoning");

    // Re-encoding always writes v3 ("3.…") and preserves the EXACT v1 policy vector
    const upgraded = encodeSimHash(dec);
    assert.ok(upgraded.startsWith("3."), `re-encoded v1 must write v3: ${upgraded}`);
    const reDecoded = decodeSimHash(upgraded);
    assert.ok(reDecoded);
    assert.equal(reDecoded.version, 3);
    assert.equal(reDecoded.isV1Legacy, false);
    assert.equal(reDecoded.isV2Legacy, false);
    assert.deepEqual(reDecoded.schedule, dec.schedule);

    if (id === "status_quo" || id === "tariff_wall") {
      assert.equal(upgraded, `3.${code}.10`);
    } else {
      // fm, nd, ss, cm differ in labour and/or housing in v3 PRESETS, so re-encode uses custom packed11!
      assert.ok(upgraded.startsWith("3.c."), `v1 ${id} must upgrade via custom packed11, got ${upgraded}`);
    }
  }

  // Legacy v1 custom 9-char packed policy + mid-run preset shorthand
  // ownership=1 (mixed), prices=1 (targeted_caps), money=1 (accommodating_fed),
  // sliders: labor_tax=0.33 (step 23='n'), corp_tax=0.29 (step 24='o'), consumption_tax=0.14 (step 14='e'),
  // transfers=0.175 (step 23='n'), public_invest=0.085 (step 13='d'), tariff_rate=0.18 (step 18='i')
  const packed9 = "111noendi";
  const v1Custom = decodeSimHash(`1.c.${packed9}.12.sh~4.cm`);
  assert.ok(v1Custom);
  assert.equal(v1Custom.version, 1);
  assert.equal(v1Custom.isV1Legacy, true);
  assert.equal(v1Custom.isV2Legacy, false);
  assert.equal(v1Custom.presetId, "custom");
  assert.equal(v1Custom.turn, 12);
  assert.equal(v1Custom.lens, "shortage");
  assert.equal(v1Custom.schedule.length, 2);
  assert.deepEqual(v1Custom.schedule[0].policy, {
    ownership: "mixed",
    prices: "targeted_caps",
    money: "accommodating_fed",
    labour: "flexible_market",
    housing: "status_quo_zoning",
    labor_tax: 0.33,
    corp_tax: 0.29,
    consumption_tax: 0.14,
    transfers: 0.175,
    public_invest: 0.085,
    tariff_rate: 0.18,
  });
  assert.deepEqual(v1Custom.schedule[1].policy, PRESETS_V1_FROZEN.command_economy);
  assert.equal(v1Custom.schedule[1].policy.labour, "flexible_market");
  assert.equal(v1Custom.schedule[1].policy.housing, "status_quo_zoning");

  // v1 rejects v2/v3-only extensions (.gr, .mg, !rules, -shock, _fed, *comparePreset, 10/11-char packed)
  const packed10 = "0000ik5e73";
  const packed11 = packPolicy(PRESETS.status_quo.policy);
  for (const invalidV1 of [
    "1.nd.10.gr",
    "1.nd.10.mg",
    "1.nd.10!ls0",
    "1.nd.10-en2",
    "1.nd.10_311TX",
    "1.nd.10*sq",
    "1.nd.10*u",
    "1.nd.10!ls0*sq",
    `1.c.${packed10}.10`,
    `1.nd.10~4.${packed10}`,
    `1.c.${packed11}.10`,
    `1.nd.10~4.${packed11}`,
  ]) {
    assert.equal(decodeSimHash(invalidV1), null, `v1 must reject v2/v3 feature: ${invalidV1}`);
  }
});

test("Corrupt, malformed, and 400-case fuzz inputs strictly return null (never throw)", () => {
  const validPacked10 = "0000ik5e73";
  const validPacked11 = packPolicy(PRESETS.status_quo.policy);
  const validPacked9 = "000ik5e73";

  const badInputs = [
    null, undefined, 0, 42, Number.NaN, {}, [], "", " ",
    "2", "2.nd", "4.nd.10", "0.nd.10", "02.nd.10", "v2.nd.10",
    "2.unknown.10", "2.toString.10", "2.constructor.10", "2.__proto__.10",
    "2.nd.10.toString", "2.nd.10.zz", "2.nd.10.gr.extra",
    "2.nd.-1", "2.nd.01", "2.nd.1.5", "2.nd.21", "2.nd.51", "2.nd.999", "2.nd.NaN",
    // v3-only dial codes rejected on v2 hashes
    "2.nd.10!hz0", "2.nd.10!ft0", "2.nd.10!fp0", "2.nd.10!ai0", "2.nd.10!as0.fp0",
    "#sim=2.nd.10", "sim=2.nd.10", "2.nd.10&lens=pop", "2.nd.10 ", " 2.nd.10", "2.nd.10?x=1",
    // Wrong packed lengths per version
    `2.c.${validPacked9}.10`,
    `2.c.${validPacked11}.10`,
    `2.nd.10~4.${validPacked9}`,
    `2.nd.10~4.${validPacked11}`,
    `2.c.${validPacked10}`,
    `2.c.${validPacked10}.10.gr.extra`,
    // Out-of-bounds civic / slider digits in packed10
    `2.c.9${validPacked10.slice(1)}.10`,   // ownership idx 9 > 3
    `2.c.05${validPacked10.slice(2)}.10`,  // prices idx 5 > 2
    `2.c.005${validPacked10.slice(3)}.10`, // money idx 5 > 2
    `2.c.0005${validPacked10.slice(4)}.10`,// labour idx 5 > 2
    `2.c.0000Z${validPacked10.slice(5)}.10`, // labor_tax step 61 > 50
    "2.c.000000000Z.10",                   // tariff_rate step 61 > 60
    "2.c.000000000@.10",                   // non-base62 char
    // Corrupt mid-run segments
    "2.nd.10~",
    `2.nd.10~0.${validPacked10}`,
    `2.nd.10~4.${validPacked10}~4.${validPacked10}`,
    `2.nd.10~6.${validPacked10}~4.${validPacked10}`,
    "2.nd.10~4.toString",
    "2.nd.10~4.bad",
    `2.nd.10~4.${validPacked10}.extra`,
    `2.nd.10~~4.${validPacked10}`,
    // Corrupt !rules (must fail WHOLE decode cleanly!)
    "2.nd.10!",
    "2.nd.10!*sq",
    "2.nd.10!zz0",
    "2.nd.10!LS0",
    "2.nd.10!ls",
    "2.nd.10!ls00",
    "2.nd.10!ls-1",
    "2.nd.10!ls_",
    "2.nd.10!ls1sq3",
    "2.nd.10!sq3.ls0",      // descending order
    "2.nd.10!ls0.ls1",      // duplicate dial
    "2.nd.10!ls0.",         // trailing dot
    "2.nd.10!.ls0",         // leading dot
    "2.nd.10!ls0..sq3",     // double dot
    "2.nd.10!ls0!sq3",      // multiple !
    "2.nd.10!ls0~4.fm",     // ~ after !
    "2.nd.10!__proto__0",
    // Corrupt *comparePreset
    "2.nd.10*",
    "2.nd.10*zz",
    "2.nd.10*custom",
    "2.nd.10*nordic_model",
    "2.nd.10*toString",
    "2.nd.10*sq*fm",
    "2.nd.10*sq!ls0",       // wrong order (* before !)
    "2.nd.10!ls0*sq*fm",
    // Oversized input
    "2.nd.10" + "~1.".repeat(800),
  ];

  for (const input of badInputs) {
    assert.equal(decodeSimHash(input), null, `expected null for malformed input: ${String(input).slice(0, 64)}`);
  }

  // Deterministic 400-case fuzz loop (200 random strings + 200 mutated v2 hashes)
  let seed = 0x2026c0de;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.~!*#&=-_@ \n\t";
  for (let k = 0; k < 200; k++) {
    const len = nextRand() % 48;
    let s = "";
    for (let j = 0; j < len; j++) {
      s += alphabet[nextRand() % alphabet.length];
    }
    const res = decodeSimHash(s);
    assert.ok(res === null || (typeof res === "object" && Array.isArray(res.schedule)));
  }

  const baseValid = `2.tw.10.gr~4.${validPacked10}!as5.ls0.sqh*fm`;
  for (let k = 0; k < 200; k++) {
    const pos = nextRand() % baseValid.length;
    const ch = alphabet[nextRand() % alphabet.length];
    const mode = nextRand() % 3;
    const mutated = mode === 0
      ? baseValid.slice(0, pos) + ch + baseValid.slice(pos + 1)
      : mode === 1
        ? baseValid.slice(0, pos) + ch + baseValid.slice(pos)
        : baseValid.slice(0, pos) + baseValid.slice(pos + 1);
    const res = decodeSimHash(mutated);
    if (res !== null) {
      assert.ok(res.version === 1 || res.version === 2 || res.version === 3);
      assert.ok(Array.isArray(res.schedule) && res.schedule.length >= 1);
      assert.ok(typeof res.rules === "object" && res.rules !== null);
    }
  }

  // encodeSimHash throws cleanly on invalid lens / comparePreset / out-of-range slider
  assert.throws(() => encodeSimHash({ presetId: "status_quo", turn: 1, lens: "bogus" }), /invalid lens/);
  assert.throws(() => encodeSimHash({ presetId: "status_quo", turn: 1, comparePreset: "bogus" }), /invalid comparePreset/);
  assert.throws(
    () => encodeSimHash({ policy: { ...PRESETS.status_quo.policy, labor_tax: 0.096 }, turn: 1 }),
    /out of range/,
  );
  assert.throws(
    () => encodeSimHash({ policy: { ...PRESETS.status_quo.policy, labour: "bogus" }, turn: 1 }),
    /invalid civic labour/,
  );
});
