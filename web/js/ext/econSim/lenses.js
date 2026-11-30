// Simulation-session-only map lenses for USACiv EconSim.
// Never registered in lenses.json, never written to #lens=, and always emits a
// fresh rev-tagged object with explicit sourceLine override so legends never leak
// "ACS 2024 5-year" onto simulated outputs.

import { MODEL_VERSION } from "../../sim/types.js";
import { FEDERALISM_SCENARIOS } from "../../sim/params.js";
import { projectCells } from "../../sim/regional.js";

export const SIM_LENS_IDS = Object.freeze([
  "sim-prosperity",
  "sim-shortage",
  "sim-trade-exposure",
  "sim-growth",
  "sim-migration",
]);

export const SIM_LENS_METRIC_TO_ID = Object.freeze({
  prosperity: "sim-prosperity",
  shortage: "sim-shortage",
  trade_exposure: "sim-trade-exposure",
  growth: "sim-growth",
  migration: "sim-migration",
});

export const SIM_LENS_ID_TO_METRIC = Object.freeze({
  "sim-prosperity": "prosperity",
  "sim-shortage": "shortage",
  "sim-trade-exposure": "trade_exposure",
  "sim-growth": "growth",
  "sim-migration": "migration",
});

// Asymmetric fixed domain [-45%, +15%] paired with a 9-stop uniform-interval ramp
// (8 intervals of 7.5%) so 0.0% lands dead-on t = 0.75 -> ramp[6] ("#efe6d2" parchment)
// AND directly on Legend Tick #4 ("0%").
export const PROSPERITY_DOMAIN = Object.freeze([-0.45, 0.15]);
export const PROSPERITY_RAMP = Object.freeze([
  "#4a0e17", // -45.0%
  "#7a1f2b", // -37.5%
  "#a83236", // -30.0%
  "#cf5946", // -22.5%
  "#e48c69", // -15.0%
  "#f0bfa0", //  -7.5%
  "#efe6d2", //   0.0% (neutral parchment, t = 0.75, stop 6/8)
  "#7fc4b5", //  +7.5% (balanced positive tint matching -7.5%/-15% visual weight)
  "#2c8c80", // +15.0%
]);

export const SHORTAGE_DOMAIN = Object.freeze([0, 0.50]);
export const SHORTAGE_RAMP = Object.freeze([
  "#efe6d2", //  0.0% (clean parchment when market prices clear)
  "#f4d08a", // 12.5%
  "#e69445", // 25.0%
  "#c94c2c", // 37.5%
  "#7a1622", // 50.0%
]);

export const TRADE_EXPOSURE_DOMAIN = Object.freeze([0, 0.60]);
export const TRADE_EXPOSURE_RAMP = Object.freeze([
  "#efe6d2", //  0%
  "#b8dce4", // 15%
  "#5ea4c4", // 30%
  "#286b99", // 45%
  "#143766", // 60%
]);

// Fixed diverging domain [-40%, +40%] paired with a 9-stop uniform-interval ramp
// (8 intervals of 10%) so 0.0% lands dead-on t = 0.50 -> ramp[4] ("#efe6d2" parchment)
// and Legend Tick #3 ("0%"). Status Quo (~+20%) and Free Market (~+25%) read as
// distinct positive teals while Command (~-55%) saturates into deep burgundy.
export const GROWTH_DOMAIN = Object.freeze([-0.40, 0.40]);
export const GROWTH_RAMP = Object.freeze([
  "#4a0e17", // -40.0%
  "#8a2330", // -30.0%
  "#c84d3f", // -20.0%
  "#e99a74", // -10.0%
  "#efe6d2", //   0.0% (neutral parchment, t = 0.50, stop 4/8)
  "#a8d5c6", // +10.0%
  "#5cb2a2", // +20.0%
  "#2a887c", // +30.0%
  "#0f5a55", // +40.0%
]);

// Fixed symmetric diverging domain [-10%, +10%] paired with a 9-stop amber-parchment-cobalt ramp
// (8 intervals of 2.5%) so 0.0% lands dead-on t = 0.50 -> ramp[4] ("#efe6d2" parchment).
// Framed neutral (higher_is: "neutral") because domestic inflows lift output while raising rents.
export const MIGRATION_DOMAIN = Object.freeze([-0.10, 0.10]);
export const MIGRATION_RAMP = Object.freeze([
  "#6b3d0c", // -10.0%
  "#a5651c", //  -7.5%
  "#d09a4c", //  -5.0%
  "#ead3a2", //  -2.5%
  "#efe6d2", //   0.0% (neutral parchment, t = 0.50, stop 4/8)
  "#bcd0e6", //  +2.5%
  "#7fa3d1", //  +5.0%
  "#4672b5", //  +7.5%
  "#24478a", // +10.0%
]);

const LENS_SPECS = Object.freeze({
  "sim-prosperity": Object.freeze({
    id: "sim-prosperity",
    metric: "prosperity",
    name: "Prosperity vs. Status Quo",
    icon: "g-prosperity",
    emoji: "\u{1F4C8}",
    unit: "real GDP vs. same-year Status Quo",
    scale: "linear",
    domain: PROSPERITY_DOMAIN,
    ramp: PROSPERITY_RAMP,
    format: "signed_pct",
    higher_is: "good",
    usesModelVersion: true,
    sourceBase: "Simulated GDP vs. same-year Status Quo",
    description: "Regional real GDP compared against the 2025 Status Quo path in the same year.",
    caveat: "Same-year counterfactual (Active Policy vs. Status Quo) via 20-sector shift-share incidence and mean-zero FAF5 trade tilt. City banner chevrons show simulated GDP vs. Status Quo. SIMULATION — not a forecast.",
  }),
  "sim-shortage": Object.freeze({
    id: "sim-shortage",
    metric: "shortage",
    name: "Shortage Intensity",
    icon: "i-retail",
    emoji: "\u26A0\uFE0F",
    unit: "shortage index",
    scale: "linear",
    domain: SHORTAGE_DOMAIN,
    ramp: SHORTAGE_RAMP,
    format: "pct",
    higher_is: "bad",
    usesModelVersion: true,
    sourceBase: "Simulated shelf & housing shortage",
    description: "Regional rationing and queuing severity under administrative price controls or rent freezes.",
    caveat: "Weighted by each region's baseline share of price-controlled sectors (housing, fuel, utilities, food, retail, health). Zero under Market Prices without rent freezes; rises under price ceilings or rent-freeze allocation.",
  }),
  "sim-trade-exposure": Object.freeze({
    id: "sim-trade-exposure",
    metric: "trade_exposure",
    name: "Trade Exposure (FAF5)",
    icon: "d-harbor",
    emoji: "\u{1F6A2}",
    unit: "merchandise imports + exports / GDP",
    scale: "linear",
    domain: TRADE_EXPOSURE_DOMAIN,
    ramp: TRADE_EXPOSURE_RAMP,
    format: "pct",
    higher_is: "neutral",
    usesModelVersion: false,
    source: "faf5_bea",
    sourceLine: "FAF5.7.1 domestic-dest/orig freight \u00f7 BEA GDP",
    description: "Baseline FAF5 international merchandise freight (imports + exports) relative to zone GDP.",
    caveat: "Merchandise freight only (excludes services like software/finance); wholesale hubs reflect first domestic consignee.",
  }),
  "sim-growth": Object.freeze({
    id: "sim-growth",
    metric: "growth",
    name: "Growth since 2025",
    icon: "g-prosperity",
    emoji: "\u{1F4CA}",
    unit: "real GDP change since 2025 baseline",
    scale: "linear",
    domain: GROWTH_DOMAIN,
    ramp: GROWTH_RAMP,
    format: "signed_pct",
    higher_is: "good",
    usesModelVersion: true,
    sourceBase: "Simulated real GDP change since 2025",
    description: "Cumulative regional real GDP change relative to the 2025 baseline.",
    caveat: "Cumulative real GDP change since 2025 (gdpHat \u2212 1) via 20-sector shift-share incidence and mean-zero FAF5 trade tilt. Informative on both halves in Split View against Status Quo. SIMULATION — not a forecast.",
  }),
  "sim-migration": Object.freeze({
    id: "sim-migration",
    metric: "migration",
    name: "Net Domestic Migration since 2025",
    icon: "l-people",
    emoji: "\u{1F9ED}",
    unit: "net movers \u00f7 2025 residents",
    scale: "linear",
    domain: MIGRATION_DOMAIN,
    ramp: MIGRATION_RAMP,
    format: "signed_pct",
    higher_is: "neutral",
    usesModelVersion: true,
    sourceBase: "Simulated net domestic migration since 2025",
    description: "Cumulative net domestic migration since 2025 as a share of 2025 residents.",
    caveat: "Domestic moves only. State and metro tallies each balance to zero nationally as separate ledgers; metro cells show the metro ledger. SIMULATION — not a forecast.",
  }),
});

function resolveCanonicalLensId(lensId) {
  if (typeof lensId !== "string") return null;
  if (Object.hasOwn(LENS_SPECS, lensId)) return lensId;
  if (Object.hasOwn(SIM_LENS_METRIC_TO_ID, lensId)) return SIM_LENS_METRIC_TO_ID[lensId];
  return null;
}

function resolveModelVersion(meta) {
  if (typeof meta?.modelVersion === "string" && meta.modelVersion.trim()) {
    return meta.modelVersion.trim();
  }
  if (typeof meta?.simView?.modelVersion === "string" && meta.simView.modelVersion.trim()) {
    return meta.simView.modelVersion.trim();
  }
  return MODEL_VERSION;
}

function resolveRulesCount(meta) {
  const raw = meta?.rulesCount ?? meta?.simView?.rulesCount ?? 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function resolveShockId(meta) {
  const raw = meta?.shockId ?? meta?.shock?.id ?? meta?.simView?.shock?.id ?? null;
  return typeof raw === "string" && raw.trim() ? raw.trim() : "none";
}

function stripFedParens(str) {
  return String(str || "")
    .replace(/\s*\((?:[^)]*[\u2191\u2193\u00b7]|[^)]*\bvs\.?\b[^)]*|[A-Z]{2}(?:\s*[,/]\s*[A-Z]{2})+)\)\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function resolveDisplayLabel(meta) {
  if (typeof meta?.displayLabel === "string" && meta.displayLabel.trim()) {
    return stripFedParens(meta.displayLabel);
  }
  const presetStr = typeof meta?.presetLabel === "string" ? meta.presetLabel.trim() : "";
  const sv = meta?.simView || null;
  const ovCountRaw = Number.isFinite(meta?.stateOverrideCount)
    ? meta.stateOverrideCount
    : (Number.isFinite(sv?.stateOverrideCount)
      ? sv.stateOverrideCount
      : (sv?.stateOverrides && typeof sv.stateOverrides === "object"
        ? Object.keys(sv.stateOverrides).length
        : 0));
  const ovCount = ovCountRaw > 0 ? Math.trunc(ovCountRaw) : 0;
  const explicitFed = typeof meta?.fedLabel === "string" && meta.fedLabel.trim()
    ? stripFedParens(meta.fedLabel)
    : "";

  if (ovCount === 0 && !explicitFed) return presetStr;

  const fedId = typeof meta?.federalismScenarioId === "string"
    ? meta.federalismScenarioId
    : (typeof sv?.federalismScenarioId === "string" ? sv.federalismScenarioId : "none");
  const scenarioLabel = fedId && fedId !== "none" && FEDERALISM_SCENARIOS[fedId]
    ? stripFedParens(FEDERALISM_SCENARIOS[fedId].label)
    : "";
  const fedName = explicitFed
    || scenarioLabel
    || `${ovCount} ${ovCount === 1 ? "State Override" : "State Overrides"}`;

  const cleanedPreset = stripFedParens(presetStr);
  if (cleanedPreset) {
    if (
      cleanedPreset.includes(" + ")
      || (fedName && cleanedPreset.toLowerCase().includes(fedName.toLowerCase()))
      || /\(\d+\s+states?\)/i.test(cleanedPreset)
    ) {
      return cleanedPreset;
    }
  }

  const pid = meta?.presetId ?? sv?.presetId ?? "";
  const isSq = pid === "status_quo" || (!pid && /^status quo\b/i.test(cleanedPreset));
  if (isSq || !cleanedPreset) return fedName;
  return `${cleanedPreset} + ${fedName}`;
}

/**
 * Build a fresh, rev-tagged simulation lens object suitable for `app.setLens(lens)`.
 * Keeps `id` stable and increments `rev` so main.js static cache, minimap, and
 * ui/lenses.js histCache refresh cleanly without polluting `#lens=` or recentLenses.
 *
 * @param {string} lensId
 * @param {import("../../sim/types.js").BaselineData} baseline
 * @param {object|null} regional
 * @param {number} rev
 * @param {{ year?: number, presetId?: string, presetLabel?: string, displayLabel?: string, fedLabel?: string, compareLabel?: string, stateOverrideCount?: number, federalismScenarioId?: string, shockId?: string, shock?: { id: string }, modelVersion?: string, rulesCount?: number, simView?: object }} [meta]
 */
export function buildSimLens(lensId, baseline, regional, rev = 1, meta = {}) {
  const canonicalId = resolveCanonicalLensId(lensId);
  if (!canonicalId) {
    throw new Error(`buildSimLens: unknown simulation lens "${lensId}"`);
  }
  const spec = LENS_SPECS[canonicalId];
  const numericRev = typeof rev === "number" && Number.isFinite(rev) ? rev : 1;
  const values = projectCells(baseline, regional, spec.metric);
  const modelVersion = resolveModelVersion(meta);
  const rulesCount = resolveRulesCount(meta);
  const shockId = resolveShockId(meta);

  const prefixParts = [];
  if (meta && Number.isFinite(meta.year)) prefixParts.push(`Year ${meta.year}`);
  const activeStr = resolveDisplayLabel(meta);
  const compareStr = meta && typeof meta.compareLabel === "string" ? meta.compareLabel.trim() : "";
  if (activeStr) {
    prefixParts.push(compareStr ? `${activeStr} vs ${compareStr}` : activeStr);
  } else if (compareStr) {
    prefixParts.push(`vs ${compareStr}`);
  }
  let description = prefixParts.length && spec.metric !== "trade_exposure"
    ? `${prefixParts.join(" \u00b7 ")} \u2014 ${spec.description}`
    : spec.description;
  if (spec.metric !== "trade_exposure" && shockId !== "none") {
    description += " \u00b7 (same shock)";
  }

  const source = spec.usesModelVersion
    ? `sim_${modelVersion.toLowerCase()}`
    : spec.source;
  let sourceLine = spec.usesModelVersion
    ? `${spec.sourceBase} \u00b7 ${modelVersion}`
    : spec.sourceLine;
  if (spec.usesModelVersion && rulesCount > 0) {
    sourceLine += ` \u00b7 Custom Rules (${rulesCount})`;
  }

  return {
    id: spec.id,
    rev: numericRev,
    metric: spec.metric,
    isSim: true,
    group: "simulation",
    name: spec.name,
    icon: spec.icon,
    emoji: spec.emoji,
    unit: spec.unit,
    scale: spec.scale,
    domain: [spec.domain[0], spec.domain[1]],
    ramp: [...spec.ramp],
    format: spec.format,
    higher_is: spec.higher_is,
    source,
    sourceLine,
    description,
    caveat: spec.caveat,
    note: spec.caveat,
    values,
  };
}
