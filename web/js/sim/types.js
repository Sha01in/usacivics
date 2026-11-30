// Frozen v0.5 simulation contracts, constants, JSDoc typedefs, and lightweight validators.
// Pure DOM-free ES module (imports nothing outside web/js/sim/).

export const SIM_VERSION = 3;
export const MODEL_VERSION = "PARAMS_V3";
export const BASELINE_YEAR = 2025;
export const QUARTERS_PER_TURN = 4;
export const DT = 0.25;

// 4th Civic column options (defaulting to "flexible_market" when absent on v1 replay links).
export const LABOUR_OPTIONS = Object.freeze([
  "flexible_market",
  "collective_bargaining",
  "rigid_mandates",
]);
export const DEFAULT_LABOUR_CIVIC = "flexible_market";

// 5th Civic column options (defaulting to "status_quo_zoning" when absent on v1/v2 replay links).
export const HOUSING_OPTIONS = Object.freeze([
  "by_right_abundance",
  "status_quo_zoning",
  "exclusionary_zoning",
  "rent_freeze_alloc",
]);
export const DEFAULT_HOUSING_CIVIC = "status_quo_zoning";

// Canonical default civic value for every registered civic column (used by validatePolicy, presets.js, codec.js).
export const CIVIC_DEFAULTS = Object.freeze({
  ownership: "private",
  prices: "market",
  money: "independent_fed",
  labour: DEFAULT_LABOUR_CIVIC,
  housing: DEFAULT_HOUSING_CIVIC,
});

// 4 mutually exclusive, collectively exhaustive Shapley policy attribution pillars.
export const SHAPLEY_PILLARS = Object.freeze([
  "taxes",
  "spending",
  "civics",
  "trade",
]);

// Exact 20 BEA CAGDP2 sector keys matching web/data/nation.json `gdp_by_industry`.
export const SECTOR_KEYS = Object.freeze([
  "agriculture", "mining", "construction", "manufacturing", "wholesale",
  "retail", "transportation", "utilities", "information", "finance",
  "real_estate", "professional", "management", "admin", "education",
  "health", "arts", "accommodation", "other", "government",
]);

export const SECTOR_INDEX = Object.freeze(
  Object.fromEntries(SECTOR_KEYS.map((k, i) => [k, i])),
);

export const SECTOR_COLUMNS = Object.freeze([
  "alpha_k", "import_input_share", "import_comp_share", "export_share",
  "retal_weight", "soe_weight", "price_cap_weight", "demand_cyc_beta",
]);

// Maps worker-count yields (pipeline/build/yields.py) to SECTOR_KEYS for city banner projections.
// Gold is BEA GDP (USD), projected from sector GDP hats rather than worker counts.
export const WORKER_YIELD_SECTORS = Object.freeze({
  food: Object.freeze(["agriculture"]),
  production: Object.freeze(["manufacturing", "construction", "mining"]),
  science: Object.freeze(["professional", "information"]),
  culture: Object.freeze(["arts"]),
});

export const WATERFALL_KEYS = Object.freeze([
  "tech", "ownership", "prices", "trade", "privateCap", "publicCap", "labor", "demand",
]);

export const SIM_LENS_METRICS = Object.freeze([
  "prosperity",
  "shortage",
  "trade_exposure",
  "growth",
  "migration",
]);
export const SIM_LENS_CODES = Object.freeze({
  prosperity: "pr",
  shortage: "sh",
  trade_exposure: "tr",
  growth: "gr",
  migration: "mg",
});
export const CODE_TO_SIM_LENS = Object.freeze({
  pr: "prosperity",
  sh: "shortage",
  tr: "trade_exposure",
  gr: "growth",
  mg: "migration",
});
export const SIM_LENS_ID_TO_CODE = Object.freeze({
  "sim-prosperity": "pr",
  "sim-shortage": "sh",
  "sim-trade-exposure": "tr",
  "sim-growth": "gr",
  "sim-migration": "mg",
});
export const CODE_TO_SIM_LENS_ID = Object.freeze({
  pr: "sim-prosperity",
  sh: "sim-shortage",
  tr: "sim-trade-exposure",
  gr: "sim-growth",
  mg: "sim-migration",
});

// External Scenario Lab macro shocks (shared counterfactual world; URL codes omit "none").
export const SHOCK_IDS = Object.freeze([
  "none",
  "energy_shock",
  "ai_boom",
  "credit_crunch",
  "supply_chain",
]);
export const DEFAULT_SHOCK_ID = "none";
export const DEFAULT_SHOCK_ONSET = 2;
export const SHOCK_CODES = Object.freeze({
  energy_shock: "en",
  ai_boom: "ai",
  credit_crunch: "cc",
  supply_chain: "sc",
});
export const CODE_TO_SHOCK = Object.freeze({
  en: "energy_shock",
  ai: "ai_boom",
  cc: "credit_crunch",
  sc: "supply_chain",
});

// Deterministic threshold crisis / stress event IDs (evaluated via hysteresis state machine).
export const EVENT_IDS = Object.freeze([
  "bond_stress",
  "acute_rationing",
  "inflation_spiral",
  "housing_crunch",
  "state_fiscal_squeeze",
]);

// Frozen 49-entry canonical sorted postal list matching web/data/states.json (48 CONUS + DC).
// Explicitly excludes off-map AK and HI, which are display-split read-only in v0.5.
export const STATE_ABBRS = Object.freeze([
  "AL", "AR", "AZ", "CA", "CO", "CT", "DC", "DE", "FL", "GA",
  "IA", "ID", "IL", "IN", "KS", "KY", "LA", "MA", "MD", "ME",
  "MI", "MN", "MO", "MS", "MT", "NC", "ND", "NE", "NH", "NJ",
  "NM", "NV", "NY", "OH", "OK", "OR", "PA", "RI", "SC", "SD",
  "TN", "TX", "UT", "VA", "VT", "WA", "WI", "WV", "WY",
]);
export const OFFMAP_STATE_ABBRS = Object.freeze(["AK", "HI"]);

export const VALID_BASES = Object.freeze(["cited", "calibrated", "assumption"]);

/**
 * @typedef {"private"|"mixed"|"state_led"|"command"} OwnershipCivic
 * @typedef {"market"|"targeted_caps"|"general_controls"} PricesCivic
 * @typedef {"independent_fed"|"accommodating_fed"|"treasury_directed"} MoneyCivic
 * @typedef {"flexible_market"|"collective_bargaining"|"rigid_mandates"} LabourCivic
 * @typedef {"by_right_abundance"|"status_quo_zoning"|"exclusionary_zoning"|"rent_freeze_alloc"} HousingCivic
 * @typedef {"status_quo"|"free_market"|"nordic_model"|"tariff_wall"|"state_socialism"|"command_economy"} PresetId
 * @typedef {"sq"|"fm"|"nd"|"tw"|"ss"|"cm"} PresetCode
 * @typedef {"prosperity"|"shortage"|"trade_exposure"|"growth"|"migration"} SimLensMetric
 * @typedef {"taxes"|"spending"|"civics"|"trade"} ShapleyPillar
 * @typedef {"economy"|"commerce"|"people"|"prosperity"|"knowledge"|"energy"} CouncilAdvisorId
 * @typedef {"none"|"energy_shock"|"ai_boom"|"credit_crunch"|"supply_chain"} ShockId
 * @typedef {"en"|"ai"|"cc"|"sc"} ShockCode
 * @typedef {"bond_stress"|"acute_rationing"|"inflation_spiral"|"housing_crunch"|"state_fiscal_squeeze"} EventId
 *
 * @typedef {Object} PolicyPackage
 * @property {OwnershipCivic} ownership
 * @property {PricesCivic} prices
 * @property {MoneyCivic} money
 * @property {LabourCivic} [labour]    // v0.2 4th civic; defaults to "flexible_market" for v1 compatibility
 * @property {HousingCivic} [housing]  // v0.5 5th civic; defaults to "status_quo_zoning" for v1/v2 compatibility
 * @property {number} labor_tax        // 0.10 .. 0.60 (step 0.01)
 * @property {number} corp_tax         // 0.05 .. 0.55 (step 0.01)
 * @property {number} consumption_tax  // 0.00 .. 0.30 (step 0.01)
 * @property {number} transfers        // 0.06 .. 0.24 (step 0.005)
 * @property {number} public_invest    // 0.02 .. 0.12 (step 0.005)
 * @property {number} tariff_rate      // 0.00 .. 0.60 (step 0.01)
 *
 * @typedef {Array<{ turn: number, policy: PolicyPackage }>} PolicySchedule
 *
 * @typedef {Object} StatePolicyOverride
 * @property {number} [taxDelta]            // Relative combined state tax delta in [-0.06, +0.08], step 0.01, default 0
 * @property {HousingCivic|null} [housing]  // State housing civic override (null = follow national)
 * @property {LabourCivic|null} [labour]    // State labour civic override (null = follow national)
 *
 * @typedef {Object} ShockSpec
 * @property {ShockId} id
 * @property {number} onsetTurn             // Integer turn >= 1 when shock begins (0 when id === "none")
 *
 * @typedef {Object} ThresholdEvent
 * @property {EventId} id
 * @property {string} label
 * @property {CouncilAdvisorId} advisorId
 * @property {"active"|"resolved"} status
 * @property {number} onsetTurn
 * @property {number} onsetYear
 * @property {number|null} [resolvedTurn]
 * @property {string|null} [stateAbbr]      // Set when id === "state_fiscal_squeeze"
 * @property {string} summary
 * @property {string} metricLabel
 * @property {number} metricValue
 *
 * @typedef {Object} AkHiStateBaseline
 * @property {string} fips
 * @property {"AK"|"HI"} abbr
 * @property {string} name
 * @property {number} population
 * @property {number} gdp_usd
 * @property {number} median_income
 * @property {number} median_rent
 * @property {number} home_value
 * @property {number} unemployment
 * @property {number} rent_burden
 *
 * @typedef {Object} AkHiSplit
 * @property {string} source
 * @property {{ AK: number, HI: number }} pop_share
 * @property {{ AK: number, HI: number }} gdp_share
 * @property {{ AK: number, HI: number }} emp_share
 * @property {number} overseas_gov_gdp_usd
 * @property {Record<string, number>} ak_sector_shares
 * @property {AkHiStateBaseline} AK
 * @property {AkHiStateBaseline} HI
 *
 * @typedef {Object} ParamSpec
 * @property {number} value
 * @property {[number, number]} range
 * @property {"cited"|"calibrated"|"assumption"} basis
 * @property {string} unit
 * @property {string} label
 * @property {string} group
 * @property {string} cite
 *
 * @typedef {Object} ModelBookDial
 * @property {string} code             // Frozen 2-char URL code (ls, el, iu, pc, rd, fm, sq, ps, dy, as, hz, ft)
 * @property {string} key              // Parameter key inside PARAMS_V3
 * @property {number} min              // Safe dial lower bound (subset of PARAMS_V3[key].range)
 * @property {number} max              // Safe dial upper bound (subset of PARAMS_V3[key].range)
 * @property {number} step             // Step increment for range slider & base-36 codec
 * @property {number} maxStep          // Max integer step index (0..maxStep, <= 35)
 * @property {number} defaultValue     // Canonical PARAMS_V3[key].value
 * @property {string} unit             // Display unit
 * @property {string} format           // Formatter hint (dec1, dec2, dec3, pct2)
 * @property {string} label            // Neutral short UI label
 * @property {string} note             // Neutral explanatory note for Model Book dial row
 *
 * @typedef {Object} ShapleyPillarMetrics
 * @property {number} gdpVsSq
 * @property {number} todayMedVsSq
 * @property {number} todayQ1VsSq
 * @property {number} tomorrowVsSq
 *
 * @typedef {Object} ShapleyResult
 * @property {number} turn
 * @property {number} year
 * @property {boolean} isStatusQuo
 * @property {ShapleyPillarMetrics} totals
 * @property {{ taxes: ShapleyPillarMetrics, spending: ShapleyPillarMetrics, civics: ShapleyPillarMetrics, trade: ShapleyPillarMetrics }} pillars
 * @property {number} maxResidual
 *
 * @typedef {Object} SectorMicroEntry
 * @property {string} key
 * @property {number} gdp
 * @property {number} gdpVsSq
 * @property {number|null} jobs
 * @property {boolean} disclosed
 *
 * @typedef {Object} MicroVsSqDelta
 * @property {number} gdp
 * @property {number} population
 * @property {number} median_income
 * @property {number} median_rent
 * @property {number|null} home_value
 * @property {number} unemploymentPp
 * @property {number} rentBurdenPp
 *
 * @typedef {Object} CityMicroRecord
 * @property {number} idx
 * @property {string} id
 * @property {string} name
 * @property {readonly string[]} states
 * @property {boolean} metro
 * @property {number} gdp
 * @property {number} gdpHat
 * @property {number} gdpVsSq
 * @property {number} population
 * @property {number} net_migration
 * @property {number} net_migration_rate
 * @property {number|null} employed
 * @property {number} unemployment
 * @property {number} median_income
 * @property {number} median_rent
 * @property {number|null} home_value
 * @property {number} rent_burden
 * @property {number} shortage
 * @property {MicroVsSqDelta} vsSq
 * @property {SectorMicroEntry[]} sectors
 * @property {{ food: number|null, production: number|null, gold: number|null, science: number|null, culture: number|null }} yields
 *
 * @typedef {Object} StateMicroRecord
 * @property {number} idx
 * @property {string} fips
 * @property {string} abbr
 * @property {string} name
 * @property {number} gdp
 * @property {number} gdpHat
 * @property {number} gdpVsSq
 * @property {number} population
 * @property {number} net_migration
 * @property {number} net_migration_rate
 * @property {number} employed
 * @property {number} unemployment
 * @property {number} median_income
 * @property {number} median_rent
 * @property {number} home_value
 * @property {number} rent_burden
 * @property {number} shortage
 * @property {MicroVsSqDelta} vsSq
 * @property {SectorMicroEntry[]} sectors
 *
 * @typedef {Object} NationMicroRecord
 * @property {number} year
 * @property {number} gdp
 * @property {number} gdpHat
 * @property {number} gdpVsSq
 * @property {number} population
 * @property {number} employed
 * @property {number} unemployment
 * @property {number} median_income
 * @property {number} median_rent
 * @property {number} home_value
 * @property {number} rent_burden
 * @property {number} shortage
 * @property {SectorMicroEntry[]} sectors
 *
 * @typedef {Object} CouncilLine
 * @property {CouncilAdvisorId} advisorId
 * @property {string} text
 * @property {string} [channel]
 *
 * @typedef {Object} CompareState
 * @property {number} x
 * @property {PresetId|"uniform"} presetId
 * @property {string} label
 * @property {SimView} simView
 * @property {object} lens
 * @property {any} colors
 * @property {any} [dim]
 *
 * @typedef {Object} BaselineData
 * @property {number} year0
 * @property {number} gdp0
 * @property {number} pop0
 * @property {number} employed0
 * @property {number} unemp0
 * @property {Float64Array} sectorGdp0
 * @property {Float64Array} sectorGdpShares0
 * @property {Float64Array} sectorJobShares0
 * @property {Float64Array} sectorAlphaK
 * @property {Float64Array} sectorImportInput
 * @property {Float64Array} sectorImportComp
 * @property {Float64Array} sectorExportShare
 * @property {Float64Array} sectorRetalWeight
 * @property {Float64Array} sectorSoeWeight
 * @property {Float64Array} sectorPriceCapWeight
 * @property {Float64Array} sectorCycBeta
 * @property {object} macro
 * @property {object} [regional]
 *
 * @typedef {Object} WaterfallChannels
 * @property {number} tech
 * @property {number} ownership
 * @property {number} prices
 * @property {number} trade
 * @property {number} privateCap
 * @property {number} publicCap
 * @property {number} labor
 * @property {number} demand
 *
 * @typedef {Object} TomorrowParts
 * @property {number} potentialOutput
 * @property {number} debtFactor
 * @property {number} stabilityFactor
 *
 * @typedef {Object} PipelineItem
 * @property {string} id
 * @property {string} label
 * @property {number} turnsLeft
 * @property {"positive"|"negative"|"mixed"} tone
 *
 * @typedef {Object} NationalTurnState
 * @property {number} turn
 * @property {number} year
 * @property {number} gdp
 * @property {number} gdpPot
 * @property {number} gdpHat
 * @property {number} population
 * @property {number} popHat
 * @property {number} employed
 * @property {number} unemployment
 * @property {number} hoursHat
 * @property {number} totalHoursHat
 * @property {number} gdpPerHourHat
 * @property {number} todayMed
 * @property {number} todayQ1
 * @property {number} paperMed
 * @property {number} tomorrow
 * @property {TomorrowParts} tomorrowParts
 * @property {number} inflationMkt
 * @property {number} inflationOff
 * @property {number} inflationExp
 * @property {number} policyRate
 * @property {number} realRate10y
 * @property {number} debtGdp
 * @property {number} deficitGdp
 * @property {number} revenuesGdp
 * @property {number} outlaysGdp
 * @property {number} shortage
 * @property {number} repressedGap
 * @property {number} outputGap
 * @property {number} thetaSoe
 * @property {number} kpHat
 * @property {number} kgHat
 * @property {number} importsHat
 * @property {number} exportsHat
 * @property {Float64Array} sectorHats
 * @property {Float64Array} sectorGdp
 * @property {Float64Array} sectorEmpHats
 * @property {Float64Array} quintileToday
 * @property {WaterfallChannels} waterfallVsSq
 * @property {WaterfallChannels} waterfallStep
 * @property {PipelineItem[]} pipeline
 * @property {string[]} drivers
 *
 * @typedef {Object} Trajectory
 * @property {string} modelVersion
 * @property {PresetId|"custom"} presetId
 * @property {PolicySchedule} schedule
 * @property {number} horizon
 * @property {NationalTurnState[]} turns
 * @property {NationalTurnState[]} sqTurns
 * @property {ThresholdEvent[]} [events]
 *
 * @typedef {Object} ProjectedCity
 * @property {number} population
 * @property {number} growth
 * @property {number} gdp
 * @property {number} gdpVsSq
 * @property {number} shortage
 * @property {{ food: number|null, production: number|null, gold: number|null, science: number|null, culture: number|null }} yields
 *
 * @typedef {Object} ProjectedState
 * @property {number} population
 * @property {number} gdp
 * @property {number} gdpVsSq
 * @property {number} shortage
 *
 * @typedef {Object} SimView
 * @property {number} rev
 * @property {number} turn
 * @property {number} year
 * @property {PresetId|"custom"} presetId
 * @property {PolicyPackage} policy
 * @property {NationalTurnState} nation
 * @property {NationalTurnState} sqNation
 * @property {string} [rulesSig]
 * @property {number} [rulesCount]
 * @property {string} [fedSig]
 * @property {string} [shockSig]
 * @property {Record<string, StatePolicyOverride>} [stateOverrides]
 * @property {ShockSpec} [shock]
 * @property {ThresholdEvent[]} [events]
 * @property {{ AK: StateMicroRecord, HI: StateMicroRecord }|null} [akHi]
 * @property {boolean} [isV1Legacy]
 * @property {(city: object) => (ProjectedCity | null)} city
 * @property {(stateIdx: number) => (ProjectedState | null)} state
 * @property {(city: object) => (CityMicroRecord | null)} [cityMicro]
 * @property {(stateIdx: number) => (StateMicroRecord | null)} [stateMicro]
 * @property {() => (NationMicroRecord | null)} [nationMicro]
 * @property {(metric: SimLensMetric) => Array<number|null>} cells
 */

/** Validate a single ParamSpec entry. Returns list of error strings (empty = valid). */
export function validateParamSpec(key, spec) {
  const errs = [];
  if (!spec || typeof spec !== "object") return [`${key}: missing spec object`];
  if (typeof spec.value !== "number" || !Number.isFinite(spec.value)) {
    errs.push(`${key}: value must be a finite scalar number`);
  }
  if (!Array.isArray(spec.range) || spec.range.length !== 2 || !spec.range.every((x) => typeof x === "number" && Number.isFinite(x))) {
    errs.push(`${key}: range must be [min, max] finite numbers`);
  } else if (spec.range[0] > spec.range[1]) {
    errs.push(`${key}: range min > max`);
  } else if (typeof spec.value === "number" && (spec.value < spec.range[0] - 1e-12 || spec.value > spec.range[1] + 1e-12)) {
    errs.push(`${key}: value ${spec.value} outside range [${spec.range[0]}, ${spec.range[1]}]`);
  }
  if (!VALID_BASES.includes(spec.basis)) {
    errs.push(`${key}: invalid basis "${spec.basis}"`);
  }
  if (typeof spec.label !== "string" || !spec.label.trim()) errs.push(`${key}: label must be non-empty string`);
  if (typeof spec.group !== "string" || !spec.group.trim()) errs.push(`${key}: group must be non-empty string`);
  if (typeof spec.unit !== "string") errs.push(`${key}: unit must be string`);
  if (typeof spec.cite !== "string" || !spec.cite.trim()) errs.push(`${key}: cite must be non-empty string`);
  return errs;
}

/** Validate a PolicyPackage against CIVICS and SLIDERS definitions. Returns list of error strings. */
export function validatePolicy(policy, civics, sliders) {
  const errs = [];
  if (!policy || typeof policy !== "object") return ["policy must be an object"];
  for (const [col, def] of Object.entries(civics)) {
    // Default omitted civics via CIVIC_DEFAULTS so legacy v1/v2 policy objects validate cleanly.
    const val = policy[col] === undefined && Object.hasOwn(CIVIC_DEFAULTS, col)
      ? CIVIC_DEFAULTS[col]
      : policy[col];
    if (!def.options.some((o) => o.id === val)) {
      errs.push(`invalid civic ${col}="${val}"`);
    }
  }
  // If caller passed a reduced legacy civics map, still validate any explicit `labour` or `housing`.
  if (!Object.hasOwn(civics, "labour") && policy.labour !== undefined && !LABOUR_OPTIONS.includes(policy.labour)) {
    errs.push(`invalid civic labour="${policy.labour}"`);
  }
  if (!Object.hasOwn(civics, "housing") && policy.housing !== undefined && !HOUSING_OPTIONS.includes(policy.housing)) {
    errs.push(`invalid civic housing="${policy.housing}"`);
  }
  for (const s of sliders) {
    const val = policy[s.key];
    if (typeof val !== "number" || !Number.isFinite(val)) {
      errs.push(`slider ${s.key} must be a finite number`);
    } else if (val < s.min - 1e-9 || val > s.max + 1e-9) {
      errs.push(`slider ${s.key}=${val} outside [${s.min}, ${s.max}]`);
    }
  }
  return errs;
}

/** Validate web/data/macro_baseline.json shape and sector alignment against nation.json gdp_by_industry keys. */
export function validateMacroBaseline(doc, nationGdpIndustries = null) {
  const errs = [];
  if (!doc || typeof doc !== "object") return ["macro_baseline must be an object"];
  if (doc.version !== 1) errs.push(`version must be 1, got ${doc.version}`);
  const b = doc.baseline_2025;
  if (!b || typeof b !== "object") {
    errs.push("missing baseline_2025");
  } else {
    if (!(b.gdp_usd > 0)) errs.push("baseline_2025.gdp_usd must be > 0");
    for (const k of ["labor_tax", "corp_tax", "consumption_tax", "transfers", "public_invest", "tariff_rate"]) {
      if (typeof b.combined_rates?.[k] !== "number") errs.push(`missing combined_rates.${k}`);
    }
    for (const k of ["labor_base", "corp_base", "consumption_base", "goods_import_base", "other_fixed_rev", "other_fixed_gov_spending"]) {
      if (typeof b.tax_bases_pct_gdp?.[k] !== "number") errs.push(`missing tax_bases_pct_gdp.${k}`);
    }
    for (const k of ["receipts_total", "outlays_primary", "net_interest", "deficit_total", "debt_held_by_public"]) {
      if (typeof b.federal_accounts_pct_gdp?.[k] !== "number") errs.push(`missing federal_accounts_pct_gdp.${k}`);
    }
  }
  const q = doc.quintiles;
  if (!q || !Array.isArray(q.labels) || q.labels.length !== 5) {
    errs.push("quintiles.labels must have length 5");
  } else {
    for (const k of ["market_income_shares", "transfer_shares"]) {
      const arr = q[k];
      if (!Array.isArray(arr) || arr.length !== 5) errs.push(`quintiles.${k} must have length 5`);
      else {
        const sum = arr.reduce((a, v) => a + v, 0);
        if (Math.abs(sum - 1) > 1e-6) errs.push(`quintiles.${k} sums to ${sum}, expected 1.0`);
      }
    }
  }
  if (!Array.isArray(doc.sector_columns) || doc.sector_columns.length !== SECTOR_COLUMNS.length) {
    errs.push(`sector_columns must have length ${SECTOR_COLUMNS.length}`);
  }
  const sec = doc.sectors || {};
  const expectedKeys = nationGdpIndustries ? Object.keys(nationGdpIndustries) : SECTOR_KEYS;
  for (const k of expectedKeys) {
    if (!Array.isArray(sec[k]) || sec[k].length !== SECTOR_COLUMNS.length) {
      errs.push(`sectors.${k} missing or wrong column length`);
    }
  }
  if (Object.keys(sec).length !== SECTOR_KEYS.length) {
    errs.push(`sectors has ${Object.keys(sec).length} keys, expected ${SECTOR_KEYS.length}`);
  }
  if (doc.ak_hi_split !== undefined) {
    const sp = doc.ak_hi_split;
    if (!sp || typeof sp !== "object") {
      errs.push("ak_hi_split must be an object");
    } else {
      if (typeof sp.source !== "string" || !sp.source.trim()) errs.push("ak_hi_split.source must be non-empty string");
      for (const shareKey of ["pop_share", "gdp_share", "emp_share"]) {
        const sh = sp[shareKey];
        if (!sh || typeof sh.AK !== "number" || typeof sh.HI !== "number" || Math.abs(sh.AK + sh.HI - 1) > 1e-6) {
          errs.push(`ak_hi_split.${shareKey} AK+HI must sum to 1.0`);
        }
      }
      const secShares = sp.ak_sector_shares;
      if (!secShares || typeof secShares !== "object") {
        errs.push("ak_hi_split.ak_sector_shares missing");
      } else {
        for (const k of SECTOR_KEYS) {
          const v = secShares[k];
          if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) {
            errs.push(`ak_hi_split.ak_sector_shares.${k} must be in [0, 1]`);
          }
        }
      }
      for (const stCode of OFFMAP_STATE_ABBRS) {
        const st = sp[stCode];
        if (!st || typeof st !== "object") {
          errs.push(`ak_hi_split.${stCode} missing`);
        } else {
          for (const f of ["population", "gdp_usd", "median_income", "median_rent", "home_value", "unemployment", "rent_burden"]) {
            if (typeof st[f] !== "number" || !Number.isFinite(st[f]) || st[f] <= 0) {
              errs.push(`ak_hi_split.${stCode}.${f} must be > 0`);
            }
          }
        }
      }
    }
  }
  return errs;
}
