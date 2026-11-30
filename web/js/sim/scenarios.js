// Frozen registry of the 10 USACiv v1.0 Flagship Scenarios across 4 balanced categories.
// Pure DOM-free ES module; imports strictly within web/js/sim/.
// Every `#sim=` hash is derived dynamically via `encodeSimHash` (zero hand-typed hash strings).
// Titles, theses, and OG descriptions contain zero hardcoded numeric outputs so static
// metadata can never drift from the live engine.

import { PRESETS, FEDERALISM_SCENARIOS } from "./params.js";
import { encodeSimHash, decodeSimHash } from "./codec.js";
import { run } from "./engine.js";
import { projectTrajectory } from "./regional.js";

const EPS = 1e-12;

export const SCENARIO_CATEGORIES = Object.freeze([
  "Core Regimes",
  "Trade & Money",
  "External Shocks",
  "State Federalism",
]);

function deepFreeze(obj) {
  if (!obj || typeof obj !== "object") return obj;
  Object.freeze(obj);
  for (const val of Object.values(obj)) {
    if (val && typeof val === "object" && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

const SQ_POLICY = PRESETS.status_quo.policy;
const MONETIZED_STIMULUS_POLICY = deepFreeze({
  ...SQ_POLICY,
  money: "treasury_directed",
  transfers: 0.17,
});
const TARGETED_CAPS_POLICY = deepFreeze({
  ...SQ_POLICY,
  prices: "targeted_caps",
});

function buildScenario(def) {
  const hash = encodeSimHash(def.simSpec);
  return deepFreeze({
    slug: def.slug,
    category: def.category,
    title: def.title,
    shortTitle: def.shortTitle,
    labelA: def.labelA ?? null,
    kickerNote: def.kickerNote ?? null,
    thesis: def.thesis,
    ogDesc: def.ogDesc,
    simSpec: def.simSpec,
    hash,
    turn: def.simSpec.turn,
    lens: def.simSpec.lens ?? "prosperity",
    compare: def.simSpec.comparePreset ?? null,
    pairSlug: def.pairSlug ?? null,
    requiresRegional: Boolean(def.simSpec.stateOverrides && Object.keys(def.simSpec.stateOverrides).length > 0),
    up: def.up,
    down: def.down,
  });
}

/**
 * Frozen ordered list of the 10 curated flagship scenarios for the Scenario Gallery,
 * static `/s/<slug>/` permalinks, and OG card pipeline.
 */
export const FLAGSHIP_SCENARIOS = Object.freeze([
  buildScenario({
    slug: "free-market-vs-nordic",
    category: "Core Regimes",
    title: "Free Market vs. Nordic Social Democracy",
    shortTitle: "Free Market vs. Nordic",
    thesis: "Lower tax wedges and by-right permitting raise aggregate output and median cash income, while reducing transfers to bottom-quintile households relative to a Nordic tax-and-transfer bargain.",
    ogDesc: "Split-view comparison of Free Market and Nordic Social Democracy on the U.S. map: aggregate output versus bottom-quintile cash income. Stylized simulation, not a forecast.",
    simSpec: {
      presetId: "free_market",
      turn: 10,
      lens: "prosperity",
      comparePreset: "nordic_model",
    },
    pairSlug: null,
    up: {
      scope: "national",
      key: "gdpVsSq",
      label: "Real GDP vs. baseline",
      format: "signed_pct1",
      tone: "pos",
    },
    down: {
      scope: "national",
      key: "todayQ1VsSq",
      label: "Bottom-quintile cash income",
      format: "signed_pct1",
      tone: "neg",
    },
  }),
  buildScenario({
    slug: "nordic-welfare-tradeoff",
    category: "Core Regimes",
    title: "The Nordic Bargain: Equity vs. Hours",
    shortTitle: "Nordic Bargain",
    thesis: "Broad-based taxes, sectoral bargaining, and expanded public investment lift bottom-quintile cash income and hourly productivity without shortages, while reducing total hours worked.",
    ogDesc: "Explore Nordic Social Democracy on the U.S. economy: stronger bottom-quintile cash income and hourly productivity traded against fewer total hours worked. Stylized simulation, not a forecast.",
    simSpec: {
      presetId: "nordic_model",
      turn: 10,
      lens: "prosperity",
    },
    pairSlug: null,
    up: {
      scope: "national",
      key: "todayQ1VsSq",
      label: "Bottom-quintile cash income",
      format: "signed_pct1",
      tone: "pos",
    },
    down: {
      scope: "national",
      key: "totalHoursVsSq",
      label: "Total hours worked",
      format: "signed_pct1",
      tone: "neg",
    },
  }),
  buildScenario({
    slug: "state-socialism",
    category: "Core Regimes",
    title: "Commanding Heights & Targeted Caps",
    shortTitle: "State Socialism",
    thesis: "State-led industrial ownership, higher public capital investment, and targeted price ceilings expand public infrastructure while introducing rationing queues and broad output losses.",
    ogDesc: "Simulate State Socialism with commanding-heights ownership and targeted price controls across U.S. states and metros: public capital versus output and rationing. Stylized simulation, not a forecast.",
    simSpec: {
      presetId: "state_socialism",
      turn: 10,
      lens: "shortage",
    },
    pairSlug: null,
    up: {
      scope: "national",
      key: "kgVsSq",
      label: "Public capital stock",
      format: "signed_pct1",
      tone: "pos",
    },
    down: {
      scope: "national",
      key: "gdpVsSq",
      label: "Real GDP vs. baseline",
      format: "signed_pct1",
      tone: "neg",
    },
  }),
  buildScenario({
    slug: "command-economy",
    category: "Core Regimes",
    title: "Full Command Economy & Rationing",
    shortTitle: "Command Economy",
    thesis: "Economy-wide price controls, state monopoly ownership, rent freezes, and deficit monetization suppress official inflation well below market prices while triggering acute rationing and severe output collapse.",
    ogDesc: "Split-view comparison of a Full Command Economy against Free Market rules: suppressed official prices versus economy-wide shortages and output loss. Stylized simulation, not a forecast.",
    simSpec: {
      presetId: "command_economy",
      turn: 10,
      lens: "shortage",
      comparePreset: "free_market",
    },
    pairSlug: null,
    up: {
      scope: "national",
      key: "officialCpiSuppressionPp",
      label: "Hidden inflation (market \u2212 official CPI)",
      format: "pp1",
      tone: "warn",
    },
    down: {
      scope: "national",
      key: "gdpVsSq",
      label: "Real GDP vs. baseline",
      format: "signed_pct1",
      tone: "neg",
    },
  }),
  buildScenario({
    slug: "tariff-wall",
    category: "Trade & Money",
    title: "Universal Tariff Wall & Retaliation",
    shortTitle: "Tariff Wall",
    thesis: "A broad universal tariff wall raises customs revenue and narrows federal debt ratios, while border pass-through, foreign retaliation, and dollar appreciation compress household purchasing power and export hubs.",
    ogDesc: "Simulate a universal tariff wall with foreign retaliation across U.S. trade hubs: lower federal debt ratios traded against higher import prices and lower cash income. Stylized simulation, not a forecast.",
    simSpec: {
      presetId: "tariff_wall",
      turn: 10,
      lens: "prosperity",
    },
    pairSlug: null,
    up: {
      scope: "national",
      key: "tomorrowVsSq",
      label: "Forward sustainability (Tomorrow)",
      format: "signed_pct1",
      tone: "pos",
    },
    down: {
      scope: "national",
      key: "todayMedVsSq",
      label: "Median cash income",
      format: "signed_pct1",
      tone: "neg",
    },
  }),
  buildScenario({
    slug: "sugar-high-hangover",
    category: "Trade & Money",
    title: "Monetized Stimulus: Boom to Stagflation",
    shortTitle: "Monetized Stimulus",
    labelA: "Monetized Stimulus",
    thesis: "Treasury-directed deficit monetization paired with expanded transfers lifts early-year output and cash income before unanchored inflation expectations reverse real purchasing power over the decade.",
    ogDesc: "Track fiscal dominance and monetized transfers from initial demand boom to late-decade stagflation on the U.S. map. Stylized simulation, not a forecast.",
    simSpec: {
      policy: MONETIZED_STIMULUS_POLICY,
      turn: 10,
      lens: "prosperity",
    },
    pairSlug: null,
    up: {
      scope: "national",
      turn: 1,
      key: "todayMedVsSq",
      label: "First-year cash income lift",
      format: "signed_pct1",
      tone: "pos",
    },
    down: {
      scope: "national",
      turn: 10,
      key: "todayMedVsSq",
      label: "Decade-end cash income drop",
      format: "signed_pct1",
      tone: "neg",
    },
  }),
  buildScenario({
    slug: "energy-shock-caps-vs-markets",
    category: "External Shocks",
    title: "Energy Shock: Price Caps vs. Market Clearing",
    shortTitle: "Energy Shock & Caps",
    labelA: "Targeted Price Caps",
    thesis: "During an external energy supply shock, targeted price ceilings suppress official CPI below market-clearing inflation while introducing fuel and essentials rationing and deeper real income losses.",
    ogDesc: "Compare targeted price caps against market clearing during an external energy supply shock: suppressed official CPI gap versus rationing queues and real income loss. Stylized simulation, not a forecast.",
    simSpec: {
      policy: TARGETED_CAPS_POLICY,
      turn: 4,
      lens: "shortage",
      shock: { id: "energy_shock", onsetTurn: 2 },
      comparePreset: "status_quo",
    },
    pairSlug: null,
    up: {
      scope: "national",
      key: "officialCpiReliefPp",
      label: "Suppressed official CPI gap",
      format: "pp1",
      tone: "warn",
    },
    down: {
      scope: "national",
      key: "todayMedVsSq",
      label: "Median cash income vs. market",
      format: "signed_pct1",
      tone: "neg",
    },
  }),
  buildScenario({
    slug: "ai-boom-institutions",
    category: "External Shocks",
    title: "AI Productivity Boom Across Institutions",
    shortTitle: "AI Boom & Institutions",
    thesis: "An external frontier AI productivity surge compounds fastest under flexible private investment and permitting reform, lifting aggregate output while leaving bottom-quintile cash transfers below baseline.",
    ogDesc: "Compare how an external AI productivity boom transmits under Free Market versus State Socialism institutions across U.S. metros. Stylized simulation, not a forecast.",
    simSpec: {
      presetId: "free_market",
      turn: 10,
      lens: "growth",
      shock: { id: "ai_boom", onsetTurn: 2 },
      comparePreset: "state_socialism",
    },
    pairSlug: null,
    up: {
      scope: "national",
      key: "gdpVsSq",
      label: "Real GDP vs. same-shock baseline",
      format: "signed_pct1",
      tone: "pos",
    },
    down: {
      scope: "national",
      key: "todayQ1VsSq",
      label: "Bottom-quintile cash income",
      format: "signed_pct1",
      tone: "neg",
    },
  }),
  buildScenario({
    slug: "three-state-contrast",
    category: "State Federalism",
    title: "State Federalism Contrast: California vs. Texas & Florida",
    shortTitle: "Three-State Contrast",
    kickerNote: "Paired with mirror",
    thesis: "Higher state taxes and restrictive zoning in California versus lower state taxes and by-right permitting in Texas and Florida drive opposing capital and domestic migration flows relative to a uniform baseline.",
    ogDesc: "Compare diverging state tax and housing policies in California versus Texas and Florida against a uniform national baseline, paired with its symmetric mirror. Stylized simulation, not a forecast.",
    simSpec: {
      presetId: "status_quo",
      turn: 10,
      lens: "migration",
      stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
      comparePreset: "uniform",
    },
    pairSlug: "three-state-mirror",
    up: {
      scope: "state",
      stateAbbr: "TX",
      key: "gdpVsSq",
      label: "Texas real GDP vs. uniform",
      format: "signed_pct1",
      tone: "pos",
    },
    down: {
      scope: "state",
      stateAbbr: "CA",
      key: "gdpVsSq",
      label: "California real GDP vs. uniform",
      format: "signed_pct1",
      tone: "neg",
    },
  }),
  buildScenario({
    slug: "three-state-mirror",
    category: "State Federalism",
    title: "Symmetric Federalism Mirror: Texas & Florida vs. California",
    shortTitle: "Three-State Mirror",
    kickerNote: "Paired with mirror",
    thesis: "Swapping the exact same tax and housing packages reverses migration and output flows cleanly across California, Texas, and Florida, showing label-anonymous state-level mechanics.",
    ogDesc: "Exact symmetric swap of state tax and zoning rules across California, Texas, and Florida (paired with the forward contrast), showing label-anonymous federalism mechanics. Stylized simulation, not a forecast.",
    simSpec: {
      presetId: "status_quo",
      turn: 10,
      lens: "migration",
      stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl_mirror.overrides,
      comparePreset: "uniform",
    },
    pairSlug: "three-state-contrast",
    up: {
      scope: "state",
      stateAbbr: "CA",
      key: "gdpVsSq",
      label: "California real GDP vs. uniform",
      format: "signed_pct1",
      tone: "pos",
    },
    down: {
      scope: "state",
      stateAbbr: "FL",
      key: "gdpVsSq",
      label: "Florida real GDP vs. uniform",
      format: "signed_pct1",
      tone: "neg",
    },
  }),
]);

export const SCENARIO_BY_SLUG = Object.freeze(
  Object.fromEntries(FLAGSHIP_SCENARIOS.map((s) => [s.slug, s])),
);

const HASH_TO_SCENARIO = new Map(FLAGSHIP_SCENARIOS.map((s) => [s.hash, s]));

/**
 * Derive the canonical `#sim=` hash value (without `#sim=` prefix) for a flagship scenario
 * via `encodeSimHash`. Accepts either a scenario object or a scenario slug string.
 *
 * @param {object|string} scenarioOrSlug
 * @returns {string}
 */
export function getScenarioHash(scenarioOrSlug) {
  const sc = typeof scenarioOrSlug === "string"
    ? SCENARIO_BY_SLUG[scenarioOrSlug]
    : scenarioOrSlug;
  if (!sc || !sc.simSpec) {
    throw new Error(`getScenarioHash: unknown scenario "${scenarioOrSlug}"`);
  }
  return encodeSimHash(sc.simSpec);
}

/**
 * Match a raw `#sim=` hash value (with or without leading `#sim=` or `sim=`) strictly
 * against the canonical curated flagship scenarios (including exact turn, lens, shock,
 * state overrides, rules, and compare preset). Returns the scenario object or `null`.
 *
 * @param {string|null|undefined} hash
 * @returns {(typeof FLAGSHIP_SCENARIOS)[number]|null}
 */
export function findScenarioByHash(hash) {
  if (typeof hash !== "string" || hash.length === 0) return null;
  let clean = hash.trim();
  if (clean.startsWith("#")) clean = clean.slice(1);
  if (clean.startsWith("sim=")) clean = clean.slice(4);
  if (!clean) return null;
  return HASH_TO_SCENARIO.get(clean) ?? null;
}

/**
 * Evaluate a single declared scenario metric spec (`up` or `down`) against a computed
 * national trajectory (and optional regional trajectory for state-scoped federalism metrics).
 *
 * @param {import("./types.js").Trajectory} traj
 * @param {ReturnType<typeof projectTrajectory>|null} proj
 * @param {{ scope: string, key: string, turn?: number, stateAbbr?: string }} spec
 * @param {number} defaultTurn
 * @returns {number|null}
 */
export function evaluateScenarioMetric(traj, proj, spec, defaultTurn) {
  if (!traj || !spec) return null;
  const t = typeof spec.turn === "number" ? spec.turn : defaultTurn;
  if (t < 0 || t >= traj.turns.length) return null;

  if (spec.scope === "state") {
    if (!proj || !proj.turns?.[t]) return null;
    const stRec = proj.turns[t].states.find((s) => s.abbr === spec.stateAbbr);
    if (!stRec) return null;
    if (spec.key === "gdpVsSq") return stRec.gdpVsSq;
    if (spec.key === "cumMigRate") return stRec.cum_migration_rate;
    if (spec.key === "netMigRate") return stRec.net_migration_rate;
    return typeof stRec[spec.key] === "number" ? stRec[spec.key] : null;
  }

  const st = traj.turns[t];
  const sq = traj.sqTurns[t];
  switch (spec.key) {
    case "gdpVsSq":
      return sq.gdpHat > EPS ? (st.gdpHat / sq.gdpHat) - 1 : 0;
    case "gdpPerHourVsSq":
      return sq.gdpPerHourHat > EPS ? (st.gdpPerHourHat / sq.gdpPerHourHat) - 1 : 0;
    case "totalHoursVsSq":
      return sq.totalHoursHat > EPS ? (st.totalHoursHat / sq.totalHoursHat) - 1 : 0;
    case "todayMedVsSq":
      return sq.todayMed > EPS ? (st.todayMed / sq.todayMed) - 1 : 0;
    case "todayQ1VsSq":
      return sq.todayQ1 > EPS ? (st.todayQ1 / sq.todayQ1) - 1 : 0;
    case "tomorrowVsSq":
      return sq.tomorrow > EPS ? (st.tomorrow / sq.tomorrow) - 1 : 0;
    case "kgVsSq":
      return sq.kgHat > EPS ? (st.kgHat / sq.kgHat) - 1 : 0;
    case "officialCpiSuppressionPp":
      return (st.inflationMkt ?? 0) - (st.inflationOff ?? 0);
    case "officialCpiReliefPp":
      return (sq.inflationOff ?? 0) - (st.inflationOff ?? 0);
    case "shortage":
      return st.shortage ?? 0;
    default:
      return typeof st[spec.key] === "number" ? st[spec.key] : null;
  }
}

/**
 * Run a flagship scenario and evaluate its declared `up` and `down` live headline metrics.
 *
 * @param {object} baseline
 * @param {object|string} scenarioOrSlug
 * @param {object} [opts]
 * @param {boolean} [opts.includeRegional=true]
 */
export function evaluateScenarioSummary(baseline, scenarioOrSlug, opts = {}) {
  const sc = typeof scenarioOrSlug === "string"
    ? SCENARIO_BY_SLUG[scenarioOrSlug]
    : scenarioOrSlug;
  if (!sc) throw new Error(`evaluateScenarioSummary: unknown scenario "${scenarioOrSlug}"`);

  const decoded = decodeSimHash(sc.hash);
  const horizon = Math.max(
    sc.turn,
    sc.up?.turn ?? 0,
    sc.down?.turn ?? 0,
  );
  const hasStateOv = decoded.stateOverrides && Object.keys(decoded.stateOverrides).length > 0;
  const traj = run(baseline, decoded.schedule, {
    horizon,
    shock: decoded.shock,
    stateOverrides: hasStateOv ? decoded.stateOverrides : null,
    params: opts.params,
  });

  const wantRegional = opts.includeRegional !== false && hasStateOv && Boolean(baseline?.regional);
  const proj = wantRegional
    ? projectTrajectory(baseline, traj, {
      stateOverrides: decoded.stateOverrides,
      params: opts.params,
    })
    : null;

  const upValue = evaluateScenarioMetric(traj, proj, sc.up, sc.turn);
  const downValue = evaluateScenarioMetric(traj, proj, sc.down, sc.turn);

  return {
    slug: sc.slug,
    hash: sc.hash,
    turn: sc.turn,
    year: traj.turns[sc.turn]?.year ?? (baseline.year0 ?? 2025) + sc.turn,
    upValue,
    downValue,
    traj,
    proj,
  };
}
