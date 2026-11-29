import test from "node:test";
import assert from "node:assert/strict";

import { buildData, SIM_EXPLORER_KEYS, syncSimFields } from "../../web/js/ext/advisors/core/data.js";
import { fmtCell, fmtShort, fmtValue, parseNum } from "../../web/js/ext/advisors/core/fmt.js";
import { mount as mountExplorer } from "../../web/js/ext/advisors/views/explorer.js";

function makeSampleApp() {
  const states = [
    {
      abbr: "CA",
      fips: "06",
      name: "California",
      population: 39_000_000,
      growth: 0.004,
      gdp: 3_900_000_000_000,
      median_income: 95_000,
      median_rent: 1_950,
      home_value: 740_000,
      rent_burden: 0.246,
      unemployment: 0.052,
      employed: 19_200_000,
      yields: { gold: 3_900_000_000_000, science: 2_100_000 },
      land: { forest: 0.31, developed: 0.08 },
      energy: { total: 85_000 },
    },
    {
      abbr: "TX",
      fips: "48",
      name: "Texas",
      population: 30_500_000,
      growth: 0.048,
      gdp: 2_600_000_000_000,
      median_income: 75_000,
      median_rent: 1_420,
      home_value: 310_000,
      rent_burden: 0.227,
      unemployment: 0.041,
      employed: 14_800_000,
      yields: { gold: 2_600_000_000_000, science: 1_200_000 },
      land: { forest: 0.14, developed: 0.06 },
      energy: { total: 145_000 },
    },
  ];

  const cities = [
    {
      id: "31080",
      name: "Los Angeles",
      states: ["CA"],
      metro: true,
      cell: 0,
      footprint: [0, 1],
      population: 12_800_000,
      growth: -0.012,
      gdp: 1_250_000_000_000,
      median_income: 88_000,
      median_rent: 2_020,
      home_value: 830_000,
      rent_burden: 0.275,
      unemployment: 0.055,
      employed: 6_200_000,
      yields: { gold: 1_250_000_000_000, science: 710_000 },
    },
    {
      id: "19100",
      name: "Dallas",
      states: ["TX"],
      metro: true,
      cell: 2,
      footprint: [2, 3],
      population: 8_100_000,
      growth: 0.062,
      gdp: 720_000_000_000,
      median_income: 84_000,
      median_rent: 1_620,
      home_value: 375_000,
      rent_burden: 0.231,
      unemployment: 0.039,
      employed: 4_100_000,
      yields: { gold: 720_000_000_000, science: 450_000 },
    },
  ];

  const counties = {
    vintage: "ACS 5-year",
    columns: ["geoid", "name", "state", "cbsa", "cell", "population", "land_km2", "income", "poverty"],
    fields: [
      { key: "name", label: "County", format: "text" },
      { key: "state", label: "State", format: "text" },
      { key: "population", label: "Population", format: "int", unit: "people" },
      { key: "land_km2", label: "Land area", format: "km2", unit: "km²" },
      { key: "income", label: "Income", format: "usd", higher_is: "good" },
      { key: "poverty", label: "Poverty", format: "pct", higher_is: "bad" },
    ],
    rows: [
      ["06037", "Los Angeles County", "CA", "31080", 0, 9_700_000, 10_510, 87_000, 0.135],
      ["48113", "Dallas County", "TX", "19100", 2, 2_600_000, 2_257, 72_000, 0.142],
    ],
  };

  const nation = {
    vintage: "ACS 1-year",
    gdp_vintage: "BEA 2023",
    nation: { growth_years: [2021, 2024] },
    yields: [
      { key: "gold", label: "GDP", unit: "usd" },
      { key: "science", label: "Science", unit: "workers", description: "Tech workers" },
    ],
  };

  const app = {
    data: {
      states,
      cities,
      counties,
      nation,
      sources: [{ id: "acs_1yr", title: "ACS 1-Year", publisher: "Census" }],
    },
    w: {
      grid: { size: 4, R: 10, cx: (i) => i * 20, cy: () => 20 },
      raw: {
        owner: [0, 0, 1, 1],
        county: [0, 0, 1, 1],
        counties: [{ geoid: "06037" }, { geoid: "48113" }],
      },
    },
    state: { lens: null, simView: null, simPlaying: false },
    lensById: new Map(),
    selectState() {},
    selectCity() {},
    setLens() {},
    loadData: async () => null,
  };

  return { app, states, cities, counties };
}

function makeMockSimView({ rev = 1, gdpDelta = 0.042, shortage = 0.28, migRate = 0.008, unemp = 0.044, rentDelta = -0.025 } = {}) {
  let stateMicroCalls = 0;
  let cityMicroCalls = 0;
  return {
    rev,
    turn: rev,
    year: 2025 + rev,
    presetId: "nordic_model",
    get stateMicroCalls() { return stateMicroCalls; },
    get cityMicroCalls() { return cityMicroCalls; },
    stateMicro(idx) {
      stateMicroCalls += 1;
      if (idx === 0) {
        return {
          idx: 0,
          gdpVsSq: -gdpDelta,
          shortage,
          net_migration: -120_000,
          net_migration_rate: -migRate,
          unemployment: unemp + 0.015,
          population: 38_880_000,
          vsSq: { gdp: -gdpDelta, median_rent: -rentDelta },
        };
      }
      if (idx === 1) {
        return {
          idx: 1,
          gdpVsSq: gdpDelta,
          shortage: shortage * 0.5,
          net_migration: 120_000,
          net_migration_rate: migRate,
          unemployment: unemp,
          population: 30_620_000,
          vsSq: { gdp: gdpDelta, median_rent: rentDelta },
        };
      }
      return null;
    },
    cityMicro(city) {
      cityMicroCalls += 1;
      const id = typeof city === "string" ? city : city?.id;
      if (id === "31080") {
        return {
          id: "31080",
          gdpVsSq: -gdpDelta * 1.2,
          shortage: shortage * 1.1,
          net_migration: -45_000,
          net_migration_rate: -migRate * 1.1,
          unemployment: unemp + 0.02,
          population: 12_755_000,
          vsSq: { gdp: -gdpDelta * 1.2, median_rent: -rentDelta * 1.5 },
        };
      }
      if (id === "19100") {
        return {
          id: "19100",
          gdpVsSq: gdpDelta * 1.3,
          shortage: shortage * 0.4,
          net_migration: 52_000,
          net_migration_rate: migRate * 1.2,
          unemployment: unemp - 0.005,
          population: 8_152_000,
          vsSq: { gdp: gdpDelta * 1.3, median_rent: rentDelta * 0.8 },
        };
      }
      return null;
    },
  };
}

test("SIM_EXPLORER_KEYS exports the exact 5 simulation column keys", () => {
  assert.deepEqual(
    [...SIM_EXPLORER_KEYS],
    ["sim_gdp_vs_sq", "sim_shortage", "sim_net_mig", "sim_unemp", "sim_rent_vs_sq"],
  );
  assert.ok(Object.isFrozen(SIM_EXPLORER_KEYS));
});

test("makeLevel.removeFields removes dynamic fields & row.v keys in place without breaking baseline", () => {
  const { app } = makeSampleApp();
  const data = buildData(app);
  const st = data.levels.states;

  const baseFieldsRef = st.fields;
  const baseFieldKeys = st.fields.map((f) => f.key);
  const baseRowsSnap = st.rows.map((r) => ({ ...r.v }));

  st.addFields([
    { key: "tmp_a", label: "Temp A", format: "pct", unit: null, higher_is: "neutral", source: "", description: "", lens: null, group: "Test", derived: true },
    { key: "tmp_b", label: "Temp B", format: "signed", unit: null, higher_is: "good", source: "", description: "", lens: null, group: "Test", derived: true },
  ]);
  for (const r of st.rows) {
    r.v.tmp_a = 0.25;
    r.v.tmp_b = -0.05;
  }

  assert.equal(st.fields.length, baseFieldKeys.length + 2);
  assert.ok(st.field("tmp_a"));
  assert.equal(st.value(st.rows[0], "tmp_b"), -0.05);

  st.removeFields(["tmp_a", "tmp_b", "does_not_exist"]);

  assert.equal(st.fields, baseFieldsRef, "removeFields must mutate fields array in place");
  assert.deepEqual(st.fields.map((f) => f.key), baseFieldKeys);
  assert.equal(st.field("tmp_a"), null);
  assert.equal(st.field("tmp_b"), null);
  assert.equal(st.numericFields().some((f) => f.key === "tmp_a" || f.key === "tmp_b"), false);
  for (let i = 0; i < st.rows.length; i++) {
    assert.equal(Object.hasOwn(st.rows[i].v, "tmp_a"), false);
    assert.equal(Object.hasOwn(st.rows[i].v, "tmp_b"), false);
    assert.deepEqual(st.rows[i].v, baseRowsSnap[i], "baseline row.v must be restored bit-for-bit");
  }

  // Idempotent on second call
  assert.doesNotThrow(() => st.removeFields(["tmp_a", "tmp_b"]));
  assert.deepEqual(st.fields.map((f) => f.key), baseFieldKeys);
});

test("syncSimFields adds 5 lens:null fields on states & metros only, skips same rev, updates on new rev, and restores Explore baseline on null", () => {
  const { app, states: rawStates, cities: rawCities } = makeSampleApp();
  const rawStatesSnap = structuredClone(rawStates);
  const rawCitiesSnap = structuredClone(rawCities);

  const data = buildData(app);
  const { states, metros, counties } = data.levels;

  const baseStateKeys = states.fields.map((f) => f.key);
  const baseMetroKeys = metros.fields.map((f) => f.key);
  const baseCountyKeys = counties.fields.map((f) => f.key);
  const baseStateVals = states.rows.map((r) => ({ ...r.v }));
  const baseMetroVals = metros.rows.map((r) => ({ ...r.v }));
  const baseCountyVals = counties.rows.map((r) => ({ ...r.v }));

  // Explore no-op when simView is null and no sim fields exist
  assert.equal(syncSimFields(data, null), false);
  assert.equal(data.simRev, 0);

  // Rev 1: sync active simView
  const sv1 = makeMockSimView({ rev: 1, gdpDelta: 0.042, shortage: 0.28, migRate: 0.008, unemp: 0.044, rentDelta: -0.025 });
  assert.equal(syncSimFields(data, sv1), true);
  assert.equal(data.simRev, 1);
  assert.equal(sv1.stateMicroCalls, 2);
  assert.equal(sv1.cityMicroCalls, 2);

  // All 5 fields exist on states and metros with group "Simulation" and strictly lens: null
  for (const level of [states, metros]) {
    for (const key of SIM_EXPLORER_KEYS) {
      const f = level.field(key);
      assert.ok(f, `${level.id} must define ${key}`);
      assert.equal(f.group, "Simulation");
      assert.equal(f.lens, null, `${level.id}.${key} must strictly have lens === null`);
      assert.equal(f.derived, true);
    }
  }

  // Counties MUST stay strictly untouched!
  assert.deepEqual(counties.fields.map((f) => f.key), baseCountyKeys, "counties fields must never get sim columns");
  for (const key of SIM_EXPLORER_KEYS) {
    assert.equal(counties.field(key), null, `counties must not expose ${key}`);
  }
  for (let i = 0; i < counties.rows.length; i++) {
    assert.deepEqual(counties.rows[i].v, baseCountyVals[i], "county row.v must stay completely untouched");
  }

  // Accurate row.v values (including negative / signed deltas)
  const ca = states.byKey.get("CA");
  const tx = states.byKey.get("TX");
  assert.equal(ca.v.sim_gdp_vs_sq, -0.042);
  assert.equal(ca.v.sim_shortage, 0.28);
  assert.equal(ca.v.sim_net_mig, -0.008);
  assert.equal(ca.v.sim_unemp, 0.059);
  assert.equal(ca.v.sim_rent_vs_sq, 0.025);

  assert.equal(tx.v.sim_gdp_vs_sq, 0.042);
  assert.equal(tx.v.sim_shortage, 0.14);
  assert.equal(tx.v.sim_net_mig, 0.008);
  assert.equal(tx.v.sim_unemp, 0.044);
  assert.equal(tx.v.sim_rent_vs_sq, -0.025);

  const la = metros.byKey.get("31080");
  const dfw = metros.byKey.get("19100");
  assert.ok(Math.abs(la.v.sim_gdp_vs_sq - -0.0504) < 1e-12);
  assert.ok(Math.abs(la.v.sim_shortage - 0.308) < 1e-12);
  assert.ok(Math.abs(la.v.sim_net_mig - -0.0088) < 1e-12);
  assert.ok(Math.abs(la.v.sim_unemp - 0.064) < 1e-12);
  assert.ok(Math.abs(la.v.sim_rent_vs_sq - 0.0375) < 1e-12);

  assert.ok(Math.abs(dfw.v.sim_gdp_vs_sq - 0.0546) < 1e-12);
  assert.ok(Math.abs(dfw.v.sim_shortage - 0.112) < 1e-12);
  assert.ok(Math.abs(dfw.v.sim_net_mig - 0.0096) < 1e-12);
  assert.ok(Math.abs(dfw.v.sim_unemp - 0.039) < 1e-12);
  assert.ok(Math.abs(dfw.v.sim_rent_vs_sq - -0.02) < 1e-12);

  // Redundant sync with identical rev MUST skip work and return false
  assert.equal(syncSimFields(data, sv1), false);
  assert.equal(sv1.stateMicroCalls, 2, "must not re-query stateMicro when rev unchanged");
  assert.equal(sv1.cityMicroCalls, 2, "must not re-query cityMicro when rev unchanged");

  // Rev 2: updates values in place without duplicating fields
  const sv2 = makeMockSimView({ rev: 2, gdpDelta: 0.095, shortage: 0.45, migRate: 0.015, unemp: 0.038, rentDelta: -0.04 });
  assert.equal(syncSimFields(data, sv2), true);
  assert.equal(data.simRev, 2);
  assert.equal(states.fields.length, baseStateKeys.length + SIM_EXPLORER_KEYS.length);
  assert.equal(metros.fields.length, baseMetroKeys.length + SIM_EXPLORER_KEYS.length);
  assert.equal(ca.v.sim_gdp_vs_sq, -0.095);
  assert.equal(tx.v.sim_gdp_vs_sq, 0.095);
  assert.equal(dfw.v.sim_rent_vs_sq, -0.032);

  // Raw app.data arrays remain untouched
  assert.deepEqual(rawStates, rawStatesSnap, "syncSimFields must never mutate app.data.states");
  assert.deepEqual(rawCities, rawCitiesSnap, "syncSimFields must never mutate app.data.cities");

  // Exit simulation: syncSimFields(data, null) cleanly removes all 5 fields & row.v keys
  assert.equal(syncSimFields(data, null), true);
  assert.equal(data.simRev, 0);
  assert.deepEqual(states.fields.map((f) => f.key), baseStateKeys);
  assert.deepEqual(metros.fields.map((f) => f.key), baseMetroKeys);
  assert.deepEqual(counties.fields.map((f) => f.key), baseCountyKeys);

  for (const key of SIM_EXPLORER_KEYS) {
    assert.equal(states.field(key), null);
    assert.equal(metros.field(key), null);
  }
  for (let i = 0; i < states.rows.length; i++) {
    for (const key of SIM_EXPLORER_KEYS) assert.equal(Object.hasOwn(states.rows[i].v, key), false);
    assert.deepEqual(states.rows[i].v, baseStateVals[i], "state baseline row.v must be 100% restored");
  }
  for (let i = 0; i < metros.rows.length; i++) {
    for (const key of SIM_EXPLORER_KEYS) assert.equal(Object.hasOwn(metros.rows[i].v, key), false);
    assert.deepEqual(metros.rows[i].v, baseMetroVals[i], "metro baseline row.v must be 100% restored");
  }

  // Subsequent null sync is a no-op returning false
  assert.equal(syncSimFields(data, null), false);
});

test("syncSimFields falls back cleanly to simView.state/city, net_migration ratio, and rev=0 mocks", () => {
  const { app } = makeSampleApp();
  const data = buildData(app);
  const { states, metros } = data.levels;

  // Minimal v0.1-style mock with only state()/city() and rev = 0
  const minimalView = {
    rev: 0,
    state(idx) {
      return idx === 0 ? { gdpVsSq: -0.03, shortage: 0.12 } : { gdpVsSq: 0.02, shortage: 0.0 };
    },
    city(rawCity) {
      return rawCity.id === "31080"
        ? { gdpVsSq: -0.04, shortage: 0.2, net_migration: -64_000, population: 12_800_000 }
        : null;
    },
  };

  assert.equal(syncSimFields(data, minimalView), true, "rev=0 must still sync on first attach");
  assert.equal(states.byKey.get("CA").v.sim_gdp_vs_sq, -0.03);
  assert.equal(states.byKey.get("CA").v.sim_shortage, 0.12);
  assert.equal(states.byKey.get("CA").v.sim_net_mig, null);
  assert.equal(states.byKey.get("CA").v.sim_unemp, null);
  assert.equal(states.byKey.get("CA").v.sim_rent_vs_sq, null);

  // net_migration fallback computes rate = -64_000 / 12_800_000 = -0.005
  assert.ok(Math.abs(metros.byKey.get("31080").v.sim_net_mig - -0.005) < 1e-12);
  // Missing city record yields nulls without crashing
  assert.equal(metros.byKey.get("19100").v.sim_gdp_vs_sq, null);
  assert.equal(metros.byKey.get("19100").v.sim_shortage, null);

  // Same rev=0 skips redundant rebuild
  assert.equal(syncSimFields(data, minimalView), false);

  // Null removes rev=0 fields cleanly
  assert.equal(syncSimFields(data, null), true);
  assert.equal(states.field("sim_gdp_vs_sq"), null);
  assert.equal(metros.field("sim_gdp_vs_sq"), null);
  assert.equal(syncSimFields(data, null), false);
});

test("sim field formatters and copy handle negative/signed values cleanly with neutral wording", () => {
  const { app } = makeSampleApp();
  const data = buildData(app);
  syncSimFields(data, makeMockSimView({ rev: 1 }));

  assert.equal(fmtCell("signed", -0.042), "−4.2%");
  assert.equal(fmtCell("signed", 0.042), "+4.2%");
  assert.equal(fmtValue("signed", -0.008), "−0.8%");
  assert.equal(fmtShort("signed", -0.025), "−2.5%");
  assert.equal(fmtCell("pct", 0.28), "28.0%");
  assert.equal(fmtCell("pct", null), "–");
  assert.ok(Math.abs(parseNum("-4.2%", "signed") - -0.042) < 1e-12);
  assert.ok(Math.abs(parseNum("−2.5%", "signed") - -0.025) < 1e-12);

  const banned = ["sugar high", "deficit printing", "autarkic", "hayekian", "breeds shortages"];
  for (const key of SIM_EXPLORER_KEYS) {
    const f = data.levels.states.field(key);
    const hay = `${f.label} ${f.description} ${f.unit || ""}`.toLowerCase();
    for (const term of banned) {
      assert.equal(hay.includes(term), false, `${key} copy must stay neutral (found "${term}")`);
    }
  }
});

// --- Lightweight headless DOM to verify explorer.js mount, autoplay skip, pause refresh, and exit cleanup ---
function makeMockCanvasCtx() {
  return {
    fillStyle: "",
    strokeStyle: "",
    font: "",
    textAlign: "left",
    textBaseline: "middle",
    lineWidth: 1,
    lineJoin: "miter",
    globalAlpha: 1,
    setTransform() {},
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    rect() {},
    clip() {},
    fill() {},
    stroke() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    setLineDash() {},
    fillText() {},
    strokeText() {},
    measureText: (t) => ({ width: String(t).length * 6 }),
  };
}

class FakeEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.className = "";
    this._html = "";
    this.textContent = "";
    this.children = [];
    this.parentNode = null;
    this.attrs = new Map();
    this.dataset = {};
    this.hidden = false;
    this.tabIndex = 0;
    this.value = "";
    this.checked = false;
    this.type = "";
    this.placeholder = "";
    this.clientWidth = 420;
    this.clientHeight = 300;
    this.offsetWidth = 100;
    this.offsetHeight = 40;
    this.scrollTop = 0;
    this.width = 0;
    this.height = 0;
    this.style = { setProperty() {} };
    this._listeners = new Map();
    this._virtual = new Map();
    this.classList = {
      add: (...c) => { this.className = `${this.className} ${c.join(" ")}`.trim(); },
      remove: (...c) => { this.className = this.className.split(/\s+/).filter((x) => x && !c.includes(x)).join(" "); },
    };
  }
  get innerHTML() { return this._html; }
  set innerHTML(v) {
    this._html = String(v);
    this.children = [];
    this._virtual.clear();
  }
  appendChild(child) {
    if (child && typeof child === "object") {
      child.parentNode = this;
      this.children.push(child);
    }
    return child;
  }
  append(...nodes) { for (const n of nodes) this.appendChild(n); }
  remove() {
    if (this.parentNode) {
      const i = this.parentNode.children.indexOf(this);
      if (i >= 0) this.parentNode.children.splice(i, 1);
      this.parentNode = null;
    }
  }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.get(k) ?? null; }
  setCustomValidity() {}
  reportValidity() {}
  focus() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  getContext() { return makeMockCanvasCtx(); }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  dispatch(type, ev = {}) {
    for (const fn of this._listeners.get(type) || []) fn(ev);
  }
  _matches(sel) {
    if (sel.startsWith(".")) return this.className.split(/\s+/).includes(sel.slice(1));
    if (sel === "select" || sel === "input" || sel === "summary" || sel === "canvas") return this.tagName === sel.toUpperCase();
    return false;
  }
  _findExisting(sel) {
    if (this._virtual.has(sel)) return this._virtual.get(sel);
    for (const c of this.children) {
      if (c._matches(sel)) return c;
      const found = c._findExisting?.(sel);
      if (found) return found;
    }
    return null;
  }
  querySelector(sel) {
    const existing = this._findExisting(sel);
    if (existing) return existing;
    // Synthesize persistent virtual child for template markup written via innerHTML
    const matchTag = sel.includes("select") ? "select" : sel.includes("input") ? "input" : sel === "summary" ? "summary" : "div";
    const v = new FakeEl(matchTag);
    if (sel.startsWith(".") && !sel.includes(" ")) v.className = sel.slice(1);
    if (sel === "select") {
      const m = /<option value="([^"]*)" selected>/.exec(this._html) || /<option value="([^"]*)">/.exec(this._html);
      v.value = m ? m[1] : "";
    }
    this._virtual.set(sel, v);
    this.children.push(v);
    return v;
  }
  querySelectorAll() { return []; }
}

function collectHtml(node) {
  let out = node._html || "";
  for (const c of node.children) out += "\n" + collectHtml(c);
  return out;
}

test("explorer.js syncs sim fields on open, skips autoplay ticks, refreshes on pause/step, and cleans up on sim exit", async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLSDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const prevRaf = globalThis.requestAnimationFrame;

  const storage = new Map();
  // Pre-seed saved columns & axes referencing sim columns to verify table/scatter handle signed values & clean exit fallback
  storage.set(
    "advisors.explorer.v1",
    JSON.stringify({
      level: "metros",
      cols: { metros: ["population", "sim_gdp_vs_sq", "sim_shortage", "sim_net_mig", "sim_unemp", "sim_rent_vs_sq"] },
      xy: { metros: { x: "sim_gdp_vs_sq", y: "sim_net_mig", s: "population", c: "sim_rent_vs_sq" } },
    }),
  );

  globalThis.document = { createElement: (tag) => new FakeEl(tag) };
  globalThis.window = { devicePixelRatio: 1 };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
  });
  globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };

  try {
    const { app } = makeSampleApp();
    const handlers = new Map();
    const emit = (name, payload) => {
      for (const fn of handlers.get(name) || []) fn(payload);
    };
    const data = buildData(app);
    const sv1 = makeMockSimView({ rev: 1, gdpDelta: 0.042 });
    app.state.simView = sv1;
    app.state.simPlaying = false;

    const host = new FakeEl("div");
    const link = { hover() {}, base() {} };
    const ctx = {
      app,
      data,
      el: host,
      link,
      params: { level: "metros" },
      on(name, fn) {
        if (!handlers.has(name)) handlers.set(name, []);
        handlers.get(name).push(fn);
        return () => {
          const list = handlers.get(name) || [];
          const i = list.indexOf(fn);
          if (i >= 0) list.splice(i, 1);
        };
      },
    };

    await mountExplorer(ctx);

    // Mounted with active simView: sim fields synced & rendered in Simulation group, signed values rendered in table, zero sim lens buttons
    assert.equal(data.simRev, 1);
    assert.ok(data.levels.metros.field("sim_gdp_vs_sq"));
    assert.equal(data.levels.counties.field("sim_gdp_vs_sq"), null);
    const html1 = collectHtml(host);
    assert.ok(html1.includes("<legend>Simulation</legend>"), "Columns picker must show Simulation group");
    assert.ok(html1.includes('<optgroup label="Simulation">'), "Axis/filter selects must show Simulation optgroup");
    assert.ok(html1.includes("−5.0%"), "Table must render negative signed sim_gdp_vs_sq cleanly");
    assert.ok(html1.includes("+5.5%"), "Table must render positive signed sim_gdp_vs_sq cleanly");
    assert.ok(html1.includes("No map lens for these columns"), "Sim-only plotted axes must NEVER create a map lens button");
    assert.equal(html1.includes("sim-prosperity"), false, "Explorer must never expose sim lens buttons");

    // Autoplay tick while simPlaying === true MUST skip sync/rebuild!
    const sv2 = makeMockSimView({ rev: 2, gdpDelta: 0.071 });
    app.state.simPlaying = true;
    app.state.simView = sv2;
    emit("sim", sv2);
    assert.equal(data.simRev, 1, "Explorer must skip 524-row sync/rebuild during autoplay ticks");
    assert.equal(sv2.cityMicroCalls, 0, "cityMicro must not be called while simPlaying is true");

    // Pausing autoplay (sim:play -> false) MUST sync latest simView and rebuild!
    app.state.simPlaying = false;
    emit("sim:play", false);
    assert.equal(data.simRev, 2, "Explorer must sync & rebuild when autoplay pauses");
    assert.equal(sv2.cityMicroCalls, 2);
    assert.ok(Math.abs(data.levels.metros.byKey.get("19100").v.sim_gdp_vs_sq - 0.071 * 1.3) < 1e-12);

    // Manual step (simPlaying === false) updates immediately
    const sv3 = makeMockSimView({ rev: 3, gdpDelta: 0.11 });
    app.state.simView = sv3;
    emit("sim", sv3);
    assert.equal(data.simRev, 3);
    assert.ok(Math.abs(data.levels.metros.byKey.get("19100").v.sim_gdp_vs_sq - 0.11 * 1.3) < 1e-12);

    // Exit simulation (sim -> null) removes all 5 sim columns, drops saved sim cols/axes cleanly & restores Explore baseline!
    app.state.simView = null;
    emit("sim", null);
    assert.equal(data.simRev, 0);
    for (const key of SIM_EXPLORER_KEYS) {
      assert.equal(data.levels.states.field(key), null);
      assert.equal(data.levels.metros.field(key), null);
      assert.equal(Object.hasOwn(data.levels.metros.rows[0].v, key), false);
    }
    const htmlExit = collectHtml(host);
    assert.equal(htmlExit.includes("<legend>Simulation</legend>"), false, "Simulation group must disappear on exit");
    assert.ok(htmlExit.includes("Columns (1)"), "Columns count must reflect only remaining valid columns after sim exit");
    assert.equal(htmlExit.includes("Sim GDP vs SQ"), false, "Removed sim columns must disappear from table headers on exit");
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    if (prevLSDesc) Object.defineProperty(globalThis, "localStorage", prevLSDesc);
    else delete globalThis.localStorage;
    globalThis.requestAnimationFrame = prevRaf;
  }
});

test("S12: stepping turns refreshes Explorer sim values in place without wiping brush selection, half-typed filter, or table search", async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLSDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const prevRaf = globalThis.requestAnimationFrame;

  const storage = new Map();
  storage.set(
    "advisors.explorer.v1",
    JSON.stringify({
      level: "metros",
      cols: { metros: ["population", "sim_gdp_vs_sq", "sim_shortage", "sim_net_mig", "sim_unemp", "sim_rent_vs_sq"] },
      xy: { metros: { x: "sim_gdp_vs_sq", y: "sim_net_mig", s: "population", c: "sim_rent_vs_sq" } },
    }),
  );

  globalThis.document = { createElement: (tag) => new FakeEl(tag) };
  globalThis.window = { devicePixelRatio: 1 };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
  });
  globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };

  try {
    const { app } = makeSampleApp();
    const handlers = new Map();
    const emit = (name, payload) => {
      for (const fn of handlers.get(name) || []) fn(payload);
    };
    const data = buildData(app);
    const sv1 = makeMockSimView({ rev: 1, gdpDelta: 0.042 });
    app.state.simView = sv1;
    app.state.simPlaying = false;

    const baseCalls = [];
    const host = new FakeEl("div");
    const link = {
      hover() {},
      base(h, opts) { baseCalls.push({ h, opts }); },
    };
    const ctx = {
      app,
      data,
      el: host,
      link,
      params: { level: "metros" },
      on(name, fn) {
        if (!handlers.has(name)) handlers.set(name, []);
        handlers.get(name).push(fn);
        return () => {
          const list = handlers.get(name) || [];
          const i = list.indexOf(fn);
          if (i >= 0) list.splice(i, 1);
        };
      },
    };

    const api = await mountExplorer(ctx);

    // Grab live DOM nodes created on mount: filter builder input, table root, and scatter canvas
    const filterRow = host._findExisting(".adv-fbuild");
    const filterInput = filterRow._findExisting("input");
    const tableRoot = host._findExisting(".adv-table");
    const scatterCanvas = host._findExisting("canvas");
    assert.ok(filterRow && filterInput && tableRoot && scatterCanvas, "Expected Explorer DOM controls to be mounted");

    // 1. User types a half-finished filter value (not submitted yet)
    filterInput.value = "12%";

    // 2. User drags a brush selection across the scatter plot to select both metros
    scatterCanvas.dispatch("pointerdown", { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    scatterCanvas.dispatch("pointermove", { clientX: 420, clientY: 320, pointerType: "mouse" });
    scatterCanvas.dispatch("pointerup", { clientX: 420, clientY: 320, pointerType: "mouse" });
    assert.ok(collectHtml(host).includes("2 selected on the chart"), "Brush selection must be active before turn step");

    // 3. Step turn (rev 1 -> rev 2): values must refresh in place WITHOUT destroying controls or clearing brush!
    baseCalls.length = 0;
    const sv2 = makeMockSimView({ rev: 2, gdpDelta: 0.11 });
    app.state.simView = sv2;
    emit("sim", sv2);

    assert.equal(data.simRev, 2);
    const htmlStep = collectHtml(host);
    assert.ok(htmlStep.includes("−13.2%"), "Table must render updated rev 2 negative sim_gdp_vs_sq (−13.2%)");
    assert.ok(htmlStep.includes("+14.3%"), "Table must render updated rev 2 positive sim_gdp_vs_sq (+14.3%)");
    assert.equal(host._findExisting(".adv-fbuild")._findExisting("input"), filterInput, "Filter input node must NOT be recreated on turn step");
    assert.equal(filterInput.value, "12%", "Half-typed filter input must be preserved across turn steps");
    assert.equal(host._findExisting(".adv-table"), tableRoot, "Table root must NOT be destroyed/recreated on turn step");
    assert.ok(htmlStep.includes("2 selected on the chart"), "Active brush selection chip must be preserved across turn steps");
    assert.equal(baseCalls.length, 1);
    assert.equal(baseCalls[0].opts?.frame, false, "In-place turn step must not re-frame the map camera");

    // 4. Autoplay pause (rev 2 -> rev 3) also refreshes in place preserving selection and half-typed filter
    const sv3 = makeMockSimView({ rev: 3, gdpDelta: 0.15 });
    app.state.simPlaying = true;
    app.state.simView = sv3;
    emit("sim", sv3);
    assert.equal(data.simRev, 2, "Autoplay tick still skipped");
    app.state.simPlaying = false;
    emit("sim:play", false);
    assert.equal(data.simRev, 3);
    assert.ok(collectHtml(host).includes("−18.0%"), "Table must render rev 3 value after pause");
    assert.equal(filterInput.value, "12%", "Half-typed filter text must survive pause catch-up");
    assert.equal(host._findExisting(".adv-table"), tableRoot, "Table root must survive pause catch-up");

    // Confirm st.sel is still genuinely active inside explorer.js (onEscape returns true only when st.sel != null)
    assert.equal(api.onEscape(), true, "Active brush selection must still be intact until explicitly cleared");
    assert.equal(api.onEscape(), false, "Second Escape returns false after selection was cleared");

    // 5. Exiting simulation (sim -> null) STILL performs full rebuild to remove sim columns cleanly
    app.state.simView = null;
    emit("sim", null);
    assert.equal(data.simRev, 0);
    assert.notEqual(host._findExisting(".adv-table"), tableRoot, "Exiting simulation must rebuild table to drop removed sim columns");
    assert.equal(collectHtml(host).includes("<legend>Simulation</legend>"), false);

    // 6. Re-opening simulation while Explorer is open in Explore (null -> sv4) rebuilds to add sim columns back!
    const exploreTableRoot = host._findExisting(".adv-table");
    const sv4 = makeMockSimView({ rev: 4, gdpDelta: 0.05 });
    app.state.simView = sv4;
    emit("sim", sv4);
    assert.equal(data.simRev, 4);
    assert.notEqual(host._findExisting(".adv-table"), exploreTableRoot, "Opening simulation from Explore must rebuild to add sim columns");
    assert.ok(collectHtml(host).includes("<legend>Simulation</legend>"));
    assert.ok(collectHtml(host).includes("−6.0%"));
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    if (prevLSDesc) Object.defineProperty(globalThis, "localStorage", prevLSDesc);
    else delete globalThis.localStorage;
    globalThis.requestAnimationFrame = prevRaf;
  }
});
