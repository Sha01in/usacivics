import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  SIM_VERSION,
  MODEL_VERSION,
  CIVIC_DEFAULTS,
  LABOUR_OPTIONS,
  HOUSING_OPTIONS,
  SIM_LENS_METRICS,
  SIM_LENS_CODES,
  SHOCK_IDS,
  SHOCK_CODES,
  STATE_ABBRS,
  OFFMAP_STATE_ABBRS,
} from "../../web/js/sim/types.js";
import {
  PARAMS_V3,
  CIVICS,
  SLIDERS,
  MODEL_BOOK_DIALS,
  formatRulesSig,
} from "../../web/js/sim/params.js";
import {
  CIVIC_KEYS,
  PRESETS,
  PRESETS_V1_FROZEN,
  PRESETS_V2_FROZEN,
  PRESET_CODES,
  CODE_TO_PRESET,
  STATE_ARCHETYPES,
  FEDERALISM_SCENARIOS,
  SHOCK_PROFILES,
  STATE_TAX_DELTA_RANGE,
  clonePolicy,
  getPresetPolicy,
  validatePolicy,
  clampAndSnapPolicy,
  policiesEqual,
  makeSchedule,
  policyAtTurn,
  policyDiffFromBaseline,
  detectPresetId,
  normalizeStateOverrides,
  stateOverridesEqual,
  detectFederalismScenario,
} from "../../web/js/sim/presets.js";
import {
  MAX_FED_GROUPS,
  packPolicy,
  unpackPolicy,
  encodeSimHash,
  decodeSimHash,
  formatFedSig,
  parseFedSig,
  formatShockSig,
  parseShockSig,
} from "../../web/js/sim/codec.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

test("v0.5 presets.js: generic CIVIC_DEFAULTS, re-exports, normalizeStateOverrides, stateOverridesEqual, detectFederalismScenario", () => {
  assert.equal(SIM_VERSION, 3);
  assert.equal(MODEL_VERSION, "PARAMS_V3");
  assert.deepEqual([...CIVIC_KEYS], ["ownership", "prices", "money", "labour", "housing"]);

  // Verify presets.js & codec.js are DOM-free, import strictly inside web/js/sim/, and use CIVIC_DEFAULTS generically
  for (const rel of ["web/js/sim/presets.js", "web/js/sim/codec.js"]) {
    const src = readSrc(rel);
    assert.ok(!/\b(document|window)\s*\./.test(src), `${rel} must be DOM-free`);
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    for (const spec of imports) {
      assert.ok(spec.startsWith("./"), `${rel} imports outside web/js/sim/: ${spec}`);
    }
    assert.ok(src.includes("CIVIC_DEFAULTS"), `${rel} must use CIVIC_DEFAULTS`);
    assert.ok(!src.includes("DEFAULT_LABOUR_CIVIC"), `${rel} must not hardcode DEFAULT_LABOUR_CIVIC`);
    assert.ok(!src.includes("DEFAULT_HOUSING_CIVIC"), `${rel} must not hardcode DEFAULT_HOUSING_CIVIC`);
  }

  // Re-exports check
  assert.ok(Object.isFrozen(PRESETS_V1_FROZEN));
  assert.ok(Object.isFrozen(PRESETS_V2_FROZEN));
  assert.ok(Object.isFrozen(STATE_ARCHETYPES));
  assert.ok(Object.isFrozen(FEDERALISM_SCENARIOS));
  assert.ok(Object.isFrozen(SHOCK_PROFILES));
  assert.ok(Object.isFrozen(STATE_TAX_DELTA_RANGE));
  assert.equal(CODE_TO_PRESET[PRESET_CODES.nordic_model], "nordic_model");

  // Generic 5-civic policy helpers handle v1 (3-civic) and v2 (4-civic) partial policies cleanly
  const v1Partial = {
    ownership: "private",
    prices: "market",
    money: "independent_fed",
    labor_tax: 0.28,
    corp_tax: 0.25,
    consumption_tax: 0.05,
    transfers: 0.13,
    public_invest: 0.055,
    tariff_rate: 0.03,
  };
  const cloned = clonePolicy(v1Partial);
  assert.equal(cloned.labour, CIVIC_DEFAULTS.labour);
  assert.equal(cloned.housing, CIVIC_DEFAULTS.housing);
  assert.equal(policiesEqual(v1Partial, PRESETS.status_quo.policy), true);
  assert.equal(detectPresetId(v1Partial), "status_quo");

  // Housing-only diff detection, validation, clampAndSnap, and mid-run schedule reform
  const sqByRight = { ...getPresetPolicy("status_quo"), housing: "by_right_abundance" };
  assert.deepEqual(validatePolicy(sqByRight), []);
  assert.equal(validatePolicy({ ...sqByRight, housing: "bogus" }).length, 1);
  assert.equal(policiesEqual(sqByRight, PRESETS.status_quo.policy), false);
  assert.equal(detectPresetId(sqByRight), "custom");
  const hDiffs = policyDiffFromBaseline(sqByRight);
  assert.equal(hDiffs.length, 1);
  assert.equal(hDiffs[0].key, "housing");
  assert.equal(hDiffs[0].from, "status_quo_zoning");
  assert.equal(hDiffs[0].to, "by_right_abundance");
  assert.equal(clampAndSnapPolicy({ housing: "rent_freeze_alloc" }).housing, "rent_freeze_alloc");
  assert.equal(clampAndSnapPolicy({ housing: "bogus" }).housing, "status_quo_zoning");
  const hSched = makeSchedule("status_quo", [{ turn: 5, patch: { housing: "exclusionary_zoning" } }]);
  assert.equal(policyAtTurn(hSched, 4).housing, "status_quo_zoning");
  assert.equal(policyAtTurn(hSched, 5).housing, "exclusionary_zoning");

  // normalizeStateOverrides: validates 49 CONUS+DC, rejects AK/HI/lowercase/unknown, clamps/snaps taxDelta, omits neutral
  assert.deepEqual(normalizeStateOverrides(null), {});
  assert.deepEqual(normalizeStateOverrides(undefined), {});
  assert.deepEqual(normalizeStateOverrides({}), {});
  assert.deepEqual(normalizeStateOverrides({ AK: { taxDelta: 0.04 }, HI: { housing: "by_right_abundance" } }), {});
  assert.deepEqual(normalizeStateOverrides({ ca: { taxDelta: 0.04 }, ZZ: { taxDelta: 0.02 } }), {});
  assert.deepEqual(normalizeStateOverrides({ CA: { taxDelta: 0, housing: null, labour: null } }), {});

  const norm = normalizeStateOverrides({
    TX: { taxDelta: -0.99, housing: "by_right_abundance", labour: "bogus" },
    CA: { taxDelta: 0.99, housing: "bogus", labour: "rigid_mandates" },
    NY: { taxDelta: -0.0001, housing: null, labour: undefined }, // snaps to neutral 0 -> omitted
    FL: { taxDelta: 0, housing: "status_quo_zoning", labour: null }, // explicit zoning pin -> NOT neutral!
    AK: { taxDelta: 0.05, housing: "rent_freeze_alloc", labour: "rigid_mandates" },
    HI: { taxDelta: -0.02 },
  });
  assert.deepEqual(Object.keys(norm), ["CA", "FL", "TX"], "normalized state keys must be strictly sorted ascending");
  assert.deepEqual(norm.CA, { taxDelta: 0.08, housing: null, labour: "rigid_mandates" });
  assert.deepEqual(norm.FL, { taxDelta: 0, housing: "status_quo_zoning", labour: null });
  assert.deepEqual(norm.TX, { taxDelta: -0.06, housing: "by_right_abundance", labour: null });
  assert.ok(!Object.is(norm.FL.taxDelta, -0), "zero taxDelta must not be -0");

  // Map input equivalence & stateOverridesEqual
  const mapNorm = normalizeStateOverrides(new Map([
    ["TX", { taxDelta: -0.06, housing: "by_right_abundance" }],
    ["FL", { housing: "status_quo_zoning" }],
    ["CA", { taxDelta: 0.08, labour: "rigid_mandates" }],
  ]));
  assert.deepEqual(mapNorm, norm);
  assert.equal(stateOverridesEqual(mapNorm, norm), true);
  assert.equal(stateOverridesEqual({ CA: { taxDelta: 0 } }, null), true);
  assert.equal(stateOverridesEqual(norm, { ...norm, CA: { ...norm.CA, taxDelta: 0.07 } }), false);
  assert.equal(stateOverridesEqual(norm, { ...norm, WA: { taxDelta: 0.01 } }), false);

  // detectFederalismScenario: matches expanded overrides canonically (order-independent)
  assert.equal(detectFederalismScenario(null), "none");
  assert.equal(detectFederalismScenario({}), "none");
  assert.equal(detectFederalismScenario({ AK: { taxDelta: 0.04 }, NY: { taxDelta: 0 } }), "none");

  assert.equal(detectFederalismScenario(FEDERALISM_SCENARIOS.ca_tx_fl.overrides), "ca_tx_fl");
  assert.equal(detectFederalismScenario(FEDERALISM_SCENARIOS.ca_tx_fl_mirror.overrides), "ca_tx_fl_mirror");
  // Reversed key order + Map + extra neutral entry still detects symmetric ca_tx_fl
  assert.equal(
    detectFederalismScenario(new Map([
      ["FL", { taxDelta: -0.03, housing: "by_right_abundance", labour: null }],
      ["NY", { taxDelta: 0, housing: null, labour: null }],
      ["CA", { taxDelta: 0.03, housing: "exclusionary_zoning", labour: null }],
      ["TX", { taxDelta: -0.03, housing: "by_right_abundance", labour: null }],
    ])),
    "ca_tx_fl",
  );
  assert.equal(detectFederalismScenario(FEDERALISM_SCENARIOS.divergent_regions.overrides), "divergent_regions");
  assert.equal(detectFederalismScenario(FEDERALISM_SCENARIOS.divergent_regions_mirror.overrides), "divergent_regions_mirror");
  assert.equal(STATE_ARCHETYPES.higher_taxes.override.taxDelta, 0.03);
  assert.equal(STATE_ARCHETYPES.lower_taxes.override.taxDelta, -0.03);

  // Any single state tweak breaks scenario match -> "custom"
  assert.equal(
    detectFederalismScenario({
      ...FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
      CA: { ...FEDERALISM_SCENARIOS.ca_tx_fl.overrides.CA, taxDelta: 0.02 },
    }),
    "custom",
  );
  assert.equal(
    detectFederalismScenario({
      ...FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
      NV: { taxDelta: -0.02 },
    }),
    "custom",
  );
  assert.equal(detectFederalismScenario({ TX: STATE_ARCHETYPES.permitting_reform.override }), "custom");
});

test("sim3 codec round-trips all 6 presets, 5 lenses (incl. mg), 11-control policies, schedules, all 14 !rules, all 4 -shocks x 20 onsets, _groups, and *compare/*u", () => {
  // 1. All 6 presets x turns x all 5 lenses (incl. migration `mg`)
  for (const [presetId, def] of Object.entries(PRESETS)) {
    for (const turn of [0, 1, 10, 20]) {
      for (const lens of SIM_LENS_METRICS) {
        const hash = encodeSimHash({
          presetId,
          schedule: [{ turn: 0, policy: def.policy }],
          turn,
          lens,
        });
        assert.equal(encodeURIComponent(hash), hash, `RFC-3986 safe: ${hash}`);
        const expected = lens === "prosperity"
          ? `3.${PRESET_CODES[presetId]}.${turn}`
          : `3.${PRESET_CODES[presetId]}.${turn}.${SIM_LENS_CODES[lens]}`;
        assert.equal(hash, expected);

        const dec = decodeSimHash(hash);
        assert.ok(dec, `decode ${hash}`);
        assert.equal(dec.version, 3);
        assert.equal(dec.isV1Legacy, false);
        assert.equal(dec.isV2Legacy, false);
        assert.equal(dec.presetId, presetId);
        assert.equal(dec.turn, turn);
        assert.equal(dec.lens, lens);
        assert.deepEqual(dec.rules, {});
        assert.equal(dec.rulesSig, "");
        assert.deepEqual(dec.shock, { id: "none", onsetTurn: 0 });
        assert.equal(dec.shockSig, "");
        assert.deepEqual(dec.stateOverrides, {});
        assert.equal(dec.fedSig, "");
        assert.equal(dec.comparePreset, null);
        assert.deepEqual(dec.schedule, [{ turn: 0, policy: def.policy }]);
        assert.equal(encodeSimHash(dec), hash);
      }
    }
  }

  // Migration lens ID alias & explicit .pr canonicalization
  assert.equal(encodeSimHash({ presetId: "status_quo", turn: 10, lens: "sim-migration" }), "3.sq.10.mg");
  const decMg = decodeSimHash("3.sq.10.mg");
  assert.equal(decMg.lens, "migration");
  assert.equal(encodeSimHash(decMg), "3.sq.10.mg");
  const decPr = decodeSimHash("3.sq.10.pr");
  assert.equal(decPr.lens, "prosperity");
  assert.equal(encodeSimHash(decPr), "3.sq.10");

  // 2. All 14 Model Book dials round-trip in sim3 !rules (including v0.5 hz, ft, fp, ai)
  assert.equal(MAX_FED_GROUPS, 8);
  assert.equal(MODEL_BOOK_DIALS.length, 14);
  const all14Rules = {};
  for (const d of MODEL_BOOK_DIALS) {
    assert.equal(d.defaultValue, PARAMS_V3[d.key].value);
    // Pick a non-default boundary value for each dial
    const chosen = Math.abs(d.min - d.defaultValue) > 1e-9 ? d.min : d.max;
    all14Rules[d.key] = chosen;
  }
  const hRules14 = encodeSimHash({ presetId: "status_quo", turn: 10, rules: all14Rules });
  assert.equal(encodeURIComponent(hRules14), hRules14);
  assert.equal(hRules14, `3.sq.10!${formatRulesSig(all14Rules)}`);
  const decRules14 = decodeSimHash(hRules14);
  assert.ok(decRules14);
  assert.equal(Object.keys(decRules14.rules).length, 14);
  assert.equal(decRules14.rules.housing_omega_byright, 1.0);
  assert.equal(decRules14.rules.fed_cap_tax_elas, 0.6);
  assert.equal(decRules14.rules.fed_cap_pub_offset, 0.0);
  assert.equal(decRules14.rules.shock_ai_soe_elas, 0.0);
  assert.equal(encodeSimHash(decRules14), hRules14);

  // 3. All 4 active shocks x all 20 onset turns (1..20 -> base36 '1'..'k')
  assert.equal(formatShockSig(null), "");
  assert.equal(formatShockSig("none"), "");
  assert.equal(formatShockSig({ id: "none", onsetTurn: 0 }), "");
  assert.deepEqual(parseShockSig(""), { id: "none", onsetTurn: 0 });
  assert.equal(formatShockSig({ id: "energy_shock", onset: 4 }), "en4");
  assert.equal(formatShockSig("ai_boom"), "ai2");
  assert.equal(formatShockSig("cc"), "cc2");

  for (const shockId of SHOCK_IDS) {
    if (shockId === "none") continue;
    const code = SHOCK_CODES[shockId];
    for (let onsetTurn = 1; onsetTurn <= 20; onsetTurn++) {
      const expectedSig = `${code}${onsetTurn.toString(36)}`;
      assert.equal(formatShockSig({ id: shockId, onsetTurn }), expectedSig);
      assert.deepEqual(parseShockSig(expectedSig), { id: shockId, onsetTurn });

      const hash = encodeSimHash({ presetId: "status_quo", turn: 10, shock: { id: shockId, onsetTurn } });
      assert.equal(hash, `3.sq.10-${expectedSig}`);
      assert.equal(encodeURIComponent(hash), hash);
      const dec = decodeSimHash(hash);
      assert.ok(dec, `failed to decode shock hash ${hash}`);
      assert.deepEqual(dec.shock, { id: shockId, onsetTurn });
      assert.equal(dec.shockSig, expectedSig);
      assert.equal(encodeSimHash(dec), hash);
    }
  }

  // 4. State override groups: single state, all 6 archetypes, ca_tx_fl, divergent_regions, and 8-group max (49 states)
  assert.equal(formatFedSig(null), "");
  assert.equal(formatFedSig({}), "");
  assert.equal(formatFedSig({ TX: STATE_ARCHETYPES.baseline.override }), "");
  assert.deepEqual(parseFedSig(""), {});

  // Every taxDelta step (0..14) + housing (0..4) + labour (0..3)
  for (let step = 0; step <= STATE_TAX_DELTA_RANGE.maxStep; step++) {
    const taxDelta = Math.round((STATE_TAX_DELTA_RANGE.min + step * STATE_TAX_DELTA_RANGE.step) * 1e6) / 1e6;
    const ov = { TX: { taxDelta: taxDelta === 0 ? 0 : taxDelta, housing: "by_right_abundance", labour: null } };
    const sig = formatFedSig(ov);
    assert.deepEqual(parseFedSig(sig), ov);
  }
  for (const arch of Object.values(STATE_ARCHETYPES)) {
    const sig = formatFedSig({ CA: arch.override });
    if (arch.id === "baseline") {
      assert.equal(sig, "");
    } else {
      assert.equal(sig.endsWith("CA"), true);
      assert.deepEqual(parseFedSig(sig), { CA: arch.override });
    }
  }

  // Symmetric paired scenarios: ca_tx_fl / ca_tx_fl_mirror & divergent_regions / divergent_regions_mirror
  const caTxFlSig = formatFedSig(FEDERALISM_SCENARIOS.ca_tx_fl.overrides);
  assert.equal(caTxFlSig, "310FLTX_930CA");
  const hCaTxFl = encodeSimHash({
    presetId: "status_quo",
    turn: 10,
    lens: "migration",
    stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
    comparePreset: "uniform",
  });
  assert.equal(hCaTxFl, "3.sq.10.mg_310FLTX_930CA*u");
  assert.equal(encodeURIComponent(hCaTxFl), hCaTxFl);
  const decCaTxFl = decodeSimHash(hCaTxFl);
  assert.ok(decCaTxFl);
  assert.equal(decCaTxFl.fedSig, "310FLTX_930CA");
  assert.equal(decCaTxFl.comparePreset, "uniform");
  assert.equal(detectFederalismScenario(decCaTxFl.stateOverrides), "ca_tx_fl");
  assert.equal(encodeSimHash(decCaTxFl), hCaTxFl);

  const caTxFlMirrorSig = formatFedSig(FEDERALISM_SCENARIOS.ca_tx_fl_mirror.overrides);
  assert.equal(caTxFlMirrorSig, "310CA_930FLTX");
  const hCaTxFlMirror = encodeSimHash({
    presetId: "status_quo",
    turn: 10,
    lens: "migration",
    stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl_mirror.overrides,
    comparePreset: "uniform",
  });
  assert.equal(hCaTxFlMirror, "3.sq.10.mg_310CA_930FLTX*u");
  const decCaTxFlMirror = decodeSimHash(hCaTxFlMirror);
  assert.ok(decCaTxFlMirror);
  assert.equal(decCaTxFlMirror.fedSig, "310CA_930FLTX");
  assert.equal(detectFederalismScenario(decCaTxFlMirror.stateOverrides), "ca_tx_fl_mirror");
  assert.equal(encodeSimHash(decCaTxFlMirror), hCaTxFlMirror);

  // Also test "u" shorthand on encode
  assert.equal(
    encodeSimHash({
      presetId: "status_quo",
      turn: 10,
      lens: "migration",
      stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
      comparePreset: "u",
    }),
    hCaTxFl,
  );

  const divSig = formatFedSig(FEDERALISM_SCENARIOS.divergent_regions.overrides);
  assert.equal(divSig, "310AZFLGAIDNCTNTXUT_930CAILMANJNYORWA");
  const hDiv = encodeSimHash({
    presetId: "status_quo",
    turn: 10,
    stateOverrides: FEDERALISM_SCENARIOS.divergent_regions.overrides,
    comparePreset: "uniform",
  });
  const decDiv = decodeSimHash(hDiv);
  assert.ok(decDiv);
  assert.equal(detectFederalismScenario(decDiv.stateOverrides), "divergent_regions");
  assert.equal(decDiv.fedSig, divSig);
  assert.equal(encodeSimHash(decDiv), hDiv);

  const divMirrorSig = formatFedSig(FEDERALISM_SCENARIOS.divergent_regions_mirror.overrides);
  assert.equal(divMirrorSig, "310CAILMANJNYORWA_930AZFLGAIDNCTNTXUT");
  const decDivMirror = decodeSimHash(`3.sq.10_${divMirrorSig}*u`);
  assert.ok(decDivMirror);
  assert.equal(detectFederalismScenario(decDivMirror.stateOverrides), "divergent_regions_mirror");

  // Max 8 distinct groups covering all 49 CONUS+DC states (worst-case 129-char fedSig)
  const all49Overrides = {};
  const pkgs8 = [
    { taxDelta: -0.06, housing: "by_right_abundance", labour: "flexible_market" },
    { taxDelta: -0.04, housing: "by_right_abundance", labour: null },
    { taxDelta: -0.02, housing: null, labour: "flexible_market" },
    { taxDelta: 0, housing: "status_quo_zoning", labour: null },
    { taxDelta: 0.01, housing: "exclusionary_zoning", labour: null },
    { taxDelta: 0.03, housing: "exclusionary_zoning", labour: "collective_bargaining" },
    { taxDelta: 0.05, housing: "rent_freeze_alloc", labour: "collective_bargaining" },
    { taxDelta: 0.08, housing: "rent_freeze_alloc", labour: "rigid_mandates" },
  ];
  STATE_ABBRS.forEach((abbr, idx) => {
    all49Overrides[abbr] = pkgs8[idx % 8];
  });
  const h8 = encodeSimHash({ presetId: "nordic_model", turn: 10, stateOverrides: all49Overrides, comparePreset: "u" });
  assert.equal(encodeURIComponent(h8), h8);
  assert.ok(h8.length <= 200, `8-group 49-state hash should stay compact, got len=${h8.length}`);
  const dec8 = decodeSimHash(h8);
  assert.ok(dec8);
  assert.equal(Object.keys(dec8.stateOverrides).length, 49);
  assert.equal(dec8.fedSig.split("_").length, 8);
  assert.equal(stateOverridesEqual(dec8.stateOverrides, all49Overrides), true);
  assert.equal(encodeSimHash(dec8), h8);

  // 5. Full kitchen-sink sim3 link: custom packed11 + .mg + 2 mid-run reforms + !rules + -shock + _groups + *u
  const p0 = {
    ownership: "mixed",
    prices: "targeted_caps",
    money: "accommodating_fed",
    labour: "collective_bargaining",
    housing: "by_right_abundance",
    labor_tax: 0.31,
    corp_tax: 0.22,
    consumption_tax: 0.12,
    transfers: 0.165,
    public_invest: 0.080,
    tariff_rate: 0.14,
  };
  const p4 = {
    ownership: "private",
    prices: "market",
    money: "independent_fed",
    labour: "flexible_market",
    housing: "exclusionary_zoning",
    labor_tax: 0.24,
    corp_tax: 0.18,
    consumption_tax: 0.06,
    transfers: 0.115,
    public_invest: 0.060,
    tariff_rate: 0.05,
  };
  const kitchenHash = encodeSimHash({
    presetId: "custom",
    schedule: [
      { turn: 0, policy: p0 },
      { turn: 4, policy: p4 },
      { turn: 9, policy: PRESETS.command_economy.policy },
    ],
    turn: 15,
    lens: "migration",
    rules: {
      shock_ai_soe_elas: 0.0,
      fed_cap_pub_offset: 0.0,
      labor_supply_total: 0.20,
      housing_omega_byright: 1.030,
      fed_cap_tax_elas: 2.20,
    },
    shock: { id: "supply_chain", onsetTurn: 19 },
    stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
    comparePreset: "uniform",
  });
  assert.equal(encodeURIComponent(kitchenHash), kitchenHash, `kitchen-sink RFC-3986 safe: ${kitchenHash}`);
  assert.ok(kitchenHash.startsWith("3.c."));
  assert.ok(kitchenHash.includes(".15.mg~4.") && kitchenHash.includes("~9."));
  assert.ok(kitchenHash.includes("!ai0.fp0.ftg.hzf.ls0-scj_310FLTX_930CA*u"), `unexpected tail: ${kitchenHash}`);

  const decKitchen = decodeSimHash(kitchenHash);
  assert.ok(decKitchen);
  assert.equal(decKitchen.version, 3);
  assert.equal(decKitchen.isV1Legacy, false);
  assert.equal(decKitchen.isV2Legacy, false);
  assert.equal(decKitchen.presetId, "custom");
  assert.equal(decKitchen.turn, 15);
  assert.equal(decKitchen.lens, "migration");
  assert.deepEqual(decKitchen.schedule, [
    { turn: 0, policy: p0 },
    { turn: 4, policy: p4 },
    { turn: 9, policy: PRESETS.command_economy.policy },
  ]);
  assert.deepEqual(decKitchen.rules, {
    shock_ai_soe_elas: 0.0,
    fed_cap_pub_offset: 0.0,
    fed_cap_tax_elas: 2.2,
    housing_omega_byright: 1.03,
    labor_supply_total: 0.2,
  });
  assert.equal(decKitchen.rulesSig, "ai0.fp0.ftg.hzf.ls0");
  assert.deepEqual(decKitchen.shock, { id: "supply_chain", onsetTurn: 19 });
  assert.equal(decKitchen.shockSig, "scj");
  assert.equal(decKitchen.fedSig, "310FLTX_930CA");
  assert.equal(detectFederalismScenario(decKitchen.stateOverrides), "ca_tx_fl");
  assert.equal(decKitchen.comparePreset, "uniform");
  assert.equal(encodeSimHash(decKitchen), kitchenHash);

  // Mid-run preset shorthand in v3 resolves v3 PRESETS (including v3 housing civic!)
  const midV3 = decodeSimHash("3.sq.10~4.fm~8.cm");
  assert.ok(midV3);
  assert.equal(midV3.schedule[0].policy.housing, "status_quo_zoning");
  assert.equal(midV3.schedule[1].policy.housing, "by_right_abundance");
  assert.equal(midV3.schedule[2].policy.housing, "rent_freeze_alloc");

  // Compare with all 6 preset codes alongside state overrides
  for (const [id, code] of Object.entries(PRESET_CODES)) {
    const h = encodeSimHash({
      presetId: "status_quo",
      turn: 10,
      shock: { id: "energy_shock", onsetTurn: 2 },
      stateOverrides: { TX: { taxDelta: -0.03 } },
      comparePreset: id,
    });
    assert.equal(h, `3.sq.10-en2_300TX*${code}`);
    const dec = decodeSimHash(h);
    assert.equal(dec.comparePreset, id);
    assert.equal(encodeSimHash(dec), h);
  }

  // 6. Exhaustive packed11 (432 5-civic combos + all slider steps) & versioned unpackPolicy(v1/v2/v3)
  const basePol = { ...PRESETS.status_quo.policy };
  let comboCount = 0;
  for (const own of CIVICS.ownership.options) {
    for (const pr of CIVICS.prices.options) {
      for (const mon of CIVICS.money.options) {
        for (const lab of LABOUR_OPTIONS) {
          for (const hou of HOUSING_OPTIONS) {
            const pol = { ...basePol, ownership: own.id, prices: pr.id, money: mon.id, labour: lab, housing: hou };
            const pk = packPolicy(pol);
            assert.equal(pk.length, 11);
            assert.deepEqual(unpackPolicy(pk, 3), pol);
            comboCount++;
          }
        }
      }
    }
  }
  assert.equal(comboCount, 432);
  for (const s of SLIDERS) {
    const maxStep = Math.round((s.max - s.min) / s.step);
    for (let step = 0; step <= maxStep; step++) {
      const val = Math.round((s.min + step * s.step) * 1e6) / 1e6;
      const unpacked = unpackPolicy(packPolicy({ ...basePol, [s.key]: val }));
      assert.equal(unpacked[s.key], val);
    }
  }
  assert.equal(unpackPolicy("000ik5e73", 1).housing, "status_quo_zoning");
  assert.equal(unpackPolicy("0000ik5e73", 2).housing, "status_quo_zoning");
  assert.equal(unpackPolicy("0000ik5e73", 3), null);
  assert.equal(unpackPolicy("00001ik5e73", 4), null);
});

test("sim3 strict canonical & version-gating rejections return null (never throw)", () => {
  const packed9 = "000ik5e73";
  const packed10 = "0000ik5e73";
  const packed11 = packPolicy(PRESETS.status_quo.policy);

  // Build a 9-group federalism payload (exceeds MAX_FED_GROUPS = 8)
  const nineGroupsSig = [
    "000AL", "100AR", "200AZ", "300CA", "400CO", "500CT", "700DE", "800FL", "900GA",
  ].join("_");
  assert.equal(parseFedSig(nineGroupsSig), null, "parseFedSig must reject 9 groups");

  const canonicalRejections = [
    // Unsorted groups & duplicate pkg3
    "3.sq.10_a43CA_311FLTX",
    "3.sq.10_311FL_311TX",
    // Unsorted states within group & duplicate state within/across groups
    "3.sq.10_311TXFL",
    "3.sq.10_311CACA",
    "3.sq.10_311CA_a43CA",
    "3.sq.10_311CAFL_a43FL",
    // AK and HI explicitly rejected
    "3.sq.10_311AK",
    "3.sq.10_311HI",
    "3.sq.10_311AKCA",
    "3.sq.10_311CAHI",
    "3.sq.10_311CA_a43AK",
    // Neutral group (taxStep === 6 && housing === 0 && labour === 0 -> "600") rejected
    "3.sq.10_600CA",
    "3.sq.10_311TX_600CA",
    "3.sq.10_600CA_a43NY",
    // Out-of-range pkg3 chars
    "3.sq.10_f00CA", // taxStep 15 > 14
    "3.sq.10_A00CA", // taxStep 36 > 14
    "3.sq.10_650CA", // housing 5 > 4
    "3.sq.10_604CA", // labour 4 > 3
    // Malformed state tokens / empty groups
    "3.sq.10_",
    "3.sq.10_*u",
    "3.sq.10__311TX",
    "3.sq.10_311TX_",
    "3.sq.10_311",
    "3.sq.10_311C",
    "3.sq.10_311CAT",
    "3.sq.10_311ca",
    "3.sq.10_311Ca",
    "3.sq.10_311ZZ",
    // Exceeding 8 distinct groups
    `3.sq.10_${nineGroupsSig}`,
    `3.sq.10_${nineGroupsSig}*u`,
    // *u without any state overrides
    "3.sq.10*u",
    "3.sq.10.mg*u",
    "3.sq.10-en2*u",
    "3.sq.10!ls0-en2*u",
    // Invalid / malformed shocks
    "3.sq.10-",
    "3.sq.10-*sq",
    "3.sq.10-_311TX",
    "3.sq.10-en",
    "3.sq.10-en0",
    "3.sq.10-enl",  // 21 > 20
    "3.sq.10-enz",  // 35 > 20
    "3.sq.10-en20", // 2 chars instead of 1 base36
    "3.sq.10-no0",
    "3.sq.10-no2",
    "3.sq.10-zz2",
    "3.sq.10-EN2",
    "3.sq.10-enA",
    "3.sq.10-en2-ai3",
    // Wrong delimiter orderings
    "3.sq.10_311TX-en2",
    "3.sq.10_311TX!ls0",
    "3.sq.10-en2!ls0",
    "3.sq.10*u_311TX",
    "3.sq.10*sq-en2",
    "3.sq.10*sq!ls0",
    "3.sq.10_311TX~4.fm",
    "3.sq.10-en2~4.fm",
    "3.sq.10!ls0~4.fm",
    // Wrong packed lengths for v3
    `3.c.${packed9}.10`,
    `3.c.${packed10}.10`,
    `3.sq.10~4.${packed9}`,
    `3.sq.10~4.${packed10}`,
    // Out-of-bounds housing index in packed11
    `3.c.00004${packed11.slice(5)}.10`, // housing idx 4 > 3
    // Turn > MAX_HORIZON (20) rejected consistently across all versions (N5)
    "3.sq.21",
    "3.sq.50",
    "2.nd.21",
    "1.nd.21",
    "3.sq.10~21.fm",
    // v2 links MUST reject v3 features (mg, -, _, *u, packed11, packed9, v3-only dials hz/ft/fp/ai)
    "2.sq.10.mg",
    "2.sq.10-en2",
    "2.sq.10_311TX",
    "2.sq.10_311TX*u",
    "2.sq.10*u",
    "2.sq.10!hz0",
    "2.sq.10!hzb",
    "2.sq.10!ft0",
    "2.sq.10!fp0",
    "2.sq.10!fp6",
    "2.sq.10!ai0",
    "2.sq.10!aid",
    "2.sq.10!as0.hz0",
    "2.sq.10!ls0.fp0",
    `2.c.${packed11}.10`,
    `2.sq.10~4.${packed11}`,
    `2.c.${packed9}.10`,
    // v1 links MUST reject v2 & v3 features (gr, mg, !, -, _, *, packed10, packed11)
    "1.sq.10.gr",
    "1.sq.10.mg",
    "1.sq.10!ls0",
    "1.sq.10-en2",
    "1.sq.10_311TX",
    "1.sq.10*sq",
    "1.sq.10*u",
    `1.c.${packed10}.10`,
    `1.c.${packed11}.10`,
    // Unknown / invalid versions
    "0.sq.10",
    "4.sq.10",
    "03.sq.10",
  ];

  for (const bad of canonicalRejections) {
    assert.equal(decodeSimHash(bad), null, `expected null for non-canonical/invalid hash: ${bad}`);
  }

  // Verify OFFMAP_STATE_ABBRS and non-string inputs explicitly rejected by parseFedSig & parseShockSig
  for (const off of OFFMAP_STATE_ABBRS) {
    assert.equal(parseFedSig(`311${off}`), null, `parseFedSig must reject off-map ${off}`);
  }
  for (const nonStr of [null, undefined, 42, {}, []]) {
    assert.equal(parseFedSig(nonStr), null);
    assert.equal(parseShockSig(nonStr), null);
  }

  // encodeSimHash strict error guards
  assert.throws(
    () => encodeSimHash({ presetId: "status_quo", turn: 21 }),
    /turn must be an integer in \[0, 20\]/,
  );
  assert.throws(
    () => encodeSimHash({ policy: { ...PRESETS.status_quo.policy, housing: "bogus" }, turn: 1 }),
    /invalid civic housing/,
  );
  assert.throws(
    () => encodeSimHash({ presetId: "status_quo", turn: 10, comparePreset: "uniform" }),
    /requires at least one state override/,
  );
  assert.throws(
    () => encodeSimHash({ presetId: "status_quo", turn: 10, stateOverrides: { AK: { taxDelta: 0.04 } }, comparePreset: "u" }),
    /requires at least one state override/,
  );
  assert.throws(
    () => encodeSimHash({ presetId: "status_quo", turn: 10, shock: { id: "bogus", onsetTurn: 2 } }),
    /invalid shock/,
  );
  assert.throws(
    () => encodeSimHash({ presetId: "status_quo", turn: 10, shock: { id: "energy_shock", onsetTurn: 0 } }),
    /onsetTurn/,
  );
  assert.throws(
    () => encodeSimHash({ presetId: "status_quo", turn: 10, shock: { id: "energy_shock", onsetTurn: 21 } }),
    /onsetTurn/,
  );
  const nineOverrides = {
    AL: { taxDelta: -0.06 },
    AR: { taxDelta: -0.05 },
    AZ: { taxDelta: -0.04 },
    CA: { taxDelta: -0.03 },
    CO: { taxDelta: -0.02 },
    CT: { taxDelta: -0.01 },
    DE: { taxDelta: 0.01 },
    FL: { taxDelta: 0.02 },
    GA: { taxDelta: 0.03 },
  };
  assert.throws(
    () => encodeSimHash({ presetId: "status_quo", turn: 10, stateOverrides: nineOverrides }),
    /at most 8 distinct/,
  );
});

test("Replays all 32 v1/v2 hash vectors from tests/js/v02_golden.json with exact fidelity", () => {
  const golden = readJson("tests/js/v02_golden.json");
  assert.equal(golden.schemaVersion, 2);
  assert.equal(golden.sourceVersion, "v0.2.0");
  assert.equal(golden.hashVectors.length, 32, "expected 32 frozen v1/v2 hash vectors in v02_golden.json");

  for (const vec of golden.hashVectors) {
    const dec = decodeSimHash(vec.hash);
    assert.ok(dec, `failed to replay golden hash vector: ${vec.hash}`);

    const exp = vec.decoded;
    assert.equal(dec.version, exp.version, `version mismatch on ${vec.hash}`);
    assert.equal(dec.isV1Legacy, exp.version === 1, `isV1Legacy mismatch on ${vec.hash}`);
    assert.equal(dec.isV2Legacy, exp.version === 2, `isV2Legacy mismatch on ${vec.hash}`);
    assert.equal(dec.presetId, exp.presetId, `presetId mismatch on ${vec.hash}`);
    assert.equal(dec.turn, exp.turn, `turn mismatch on ${vec.hash}`);
    assert.equal(dec.lens, exp.lens, `lens mismatch on ${vec.hash}`);
    assert.deepEqual(dec.rules, exp.rules, `rules mismatch on ${vec.hash}`);
    assert.equal(dec.rulesSig, exp.rulesSig, `rulesSig mismatch on ${vec.hash}`);
    assert.equal(dec.comparePreset, exp.comparePreset, `comparePreset mismatch on ${vec.hash}`);
    assert.deepEqual(dec.shock, { id: "none", onsetTurn: 0 }, `shock must default to none on ${vec.hash}`);
    assert.equal(dec.shockSig, "", `shockSig must be empty on ${vec.hash}`);
    assert.deepEqual(dec.stateOverrides, {}, `stateOverrides must be empty on ${vec.hash}`);
    assert.equal(dec.fedSig, "", `fedSig must be empty on ${vec.hash}`);

    // Every policy in the replayed v1/v2 schedule matches the golden vector + neutral v0.5 housing
    const expectedSchedule = exp.schedule.map((e) => ({
      turn: e.turn,
      policy: { ...e.policy, housing: "status_quo_zoning" },
    }));
    assert.deepEqual(dec.schedule, expectedSchedule, `schedule mismatch on ${vec.hash}`);

    // Re-encoding upgrades cleanly to v3 (`3.…`), is RFC-3986 safe, and preserves exact schedule/rules/compare
    const upgraded = encodeSimHash(dec);
    assert.ok(upgraded.startsWith("3."), `upgraded hash must start with 3.: ${upgraded}`);
    assert.equal(encodeURIComponent(upgraded), upgraded);
    const reDec = decodeSimHash(upgraded);
    assert.ok(reDec, `failed to re-decode upgraded hash ${upgraded} (from ${vec.hash})`);
    assert.equal(reDec.version, 3);
    assert.equal(reDec.isV1Legacy, false);
    assert.equal(reDec.isV2Legacy, false);
    assert.deepEqual(reDec.schedule, dec.schedule);
    assert.equal(reDec.turn, dec.turn);
    assert.equal(reDec.lens, dec.lens);
    assert.deepEqual(reDec.rules, dec.rules);
    assert.equal(reDec.rulesSig, dec.rulesSig);
    assert.deepEqual(reDec.shock, dec.shock);
    assert.deepEqual(reDec.stateOverrides, dec.stateOverrides);
    assert.equal(reDec.comparePreset, dec.comparePreset);
  }

  // Explicit check that v2 preset replay stays isolated from v3 Housing civic revisions via PRESETS_V2_FROZEN
  for (const [code, v3Housing] of [["fm", "by_right_abundance"], ["cm", "rent_freeze_alloc"]]) {
    const v2Dec = decodeSimHash(`2.${code}.10`);
    const v3Dec = decodeSimHash(`3.${code}.10`);
    assert.equal(v2Dec.isV2Legacy, true);
    assert.equal(v2Dec.schedule[0].policy.housing, "status_quo_zoning");
    assert.equal(v3Dec.isV2Legacy, false);
    assert.equal(v3Dec.schedule[0].policy.housing, v3Housing);
    // Re-encoding v2 fm/cm preserves neutral status_quo_zoning via 3.c.<packed11>.10
    assert.ok(encodeSimHash(v2Dec).startsWith("3.c."));
  }
  // state_socialism shares status_quo_zoning between v2 and v3 (S7), so 2.ss.10 upgrades cleanly to 3.ss.10
  const v2Ss = decodeSimHash("2.ss.10");
  assert.equal(v2Ss.isV2Legacy, true);
  assert.equal(v2Ss.schedule[0].policy.housing, "status_quo_zoning");
  assert.equal(encodeSimHash(v2Ss), "3.ss.10");

  // v2 Split View replay (2.nd.10*fm) preserves isV2Legacy + comparePreset="free_market" for PRESETS_V2_FROZEN B-side
  const v2Split = decodeSimHash("2.nd.10*fm");
  assert.ok(v2Split);
  assert.equal(v2Split.version, 2);
  assert.equal(v2Split.isV2Legacy, true);
  assert.equal(v2Split.presetId, "nordic_model");
  assert.equal(v2Split.comparePreset, "free_market");
  assert.equal(PRESETS_V2_FROZEN.free_market.housing, "status_quo_zoning");
  assert.equal(PRESETS.free_market.policy.housing, "by_right_abundance");
});

test("500-case deterministic sim3 fuzz & malformed suite never throws and preserves canonical invariants", () => {
  let seed = 0x5050c0de;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.~!*_-@#&=?/% \n\t";

  // 250 completely random strings
  for (let k = 0; k < 250; k++) {
    const len = nextRand() % 80;
    let s = "";
    for (let j = 0; j < len; j++) {
      s += alphabet[nextRand() % alphabet.length];
    }
    const res = decodeSimHash(s);
    assert.ok(res === null || (typeof res === "object" && Array.isArray(res.schedule)));
  }

  // 250 single/multi-char mutations of a full kitchen-sink sim3 hash
  const validPacked11 = packPolicy(PRESETS.free_market.policy);
  const baseValid = `3.tw.10.mg~4.${validPacked11}!ft0.hz5.ls0-en2_311FLTX_a43CA*u`;
  assert.ok(decodeSimHash(baseValid), "baseValid must decode cleanly");

  for (let k = 0; k < 250; k++) {
    let mutated = baseValid;
    const ops = 1 + (nextRand() % 2);
    for (let o = 0; o < ops; o++) {
      if (mutated.length === 0) break;
      const pos = nextRand() % mutated.length;
      const ch = alphabet[nextRand() % alphabet.length];
      const mode = nextRand() % 3;
      mutated = mode === 0
        ? mutated.slice(0, pos) + ch + mutated.slice(pos + 1)
        : mode === 1
          ? mutated.slice(0, pos) + ch + mutated.slice(pos)
          : mutated.slice(0, pos) + mutated.slice(pos + 1);
    }
    const res = decodeSimHash(mutated);
    if (res !== null) {
      assert.ok(res.version === 1 || res.version === 2 || res.version === 3);
      assert.equal(res.isV1Legacy, res.version === 1);
      assert.equal(res.isV2Legacy, res.version === 2);
      assert.ok(Array.isArray(res.schedule) && res.schedule.length >= 1);
      assert.equal(res.fedSig, formatFedSig(res.stateOverrides));
      assert.equal(res.shockSig, formatShockSig(res.shock));
      if (res.comparePreset === "uniform") {
        assert.ok(res.fedSig.length > 0, "uniform compare must have non-empty fedSig");
      }
      const reEncoded = encodeSimHash(res);
      assert.equal(encodeURIComponent(reEncoded), reEncoded);
    }
  }
});
