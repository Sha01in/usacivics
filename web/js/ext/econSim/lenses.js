// Simulation-session-only map lenses for USACiv EconSim.
// Never registered in lenses.json, never written to #lens=, and always emits a
// fresh rev-tagged object with explicit sourceLine override so legends never leak
// "ACS 2024 5-year" onto simulated outputs.

import { projectCells } from "../../sim/regional.js";

export const SIM_LENS_IDS = Object.freeze([
  "sim-prosperity",
  "sim-shortage",
  "sim-trade-exposure",
]);

export const SIM_LENS_METRIC_TO_ID = Object.freeze({
  prosperity: "sim-prosperity",
  shortage: "sim-shortage",
  trade_exposure: "sim-trade-exposure",
});

export const SIM_LENS_ID_TO_METRIC = Object.freeze({
  "sim-prosperity": "prosperity",
  "sim-shortage": "shortage",
  "sim-trade-exposure": "trade_exposure",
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
    source: "sim_params_v1",
    sourceLine: "Simulated GDP vs. same-year Status Quo · PARAMS_V1",
    description: "Regional real GDP compared against the 2025 Status Quo path in the same year.",
    caveat: "Same-year counterfactual (Active Policy vs. Status Quo) via 20-sector shift-share incidence and mean-zero FAF5 trade tilt. SIMULATION — not a forecast.",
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
    source: "sim_params_v1",
    sourceLine: "Simulated shelf & housing shortage · PARAMS_V1",
    description: "Regional rationing and queuing severity under administrative price controls.",
    caveat: "Weighted by each region's baseline share of price-controlled sectors (housing, fuel, utilities, food, retail, health). Zero under Market Prices.",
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
    source: "faf5_bea",
    sourceLine: "FAF5.7.1 domestic-dest/orig freight ÷ BEA GDP",
    description: "Baseline FAF5 international merchandise freight (imports + exports) relative to zone GDP.",
    caveat: "Merchandise freight only (excludes services like software/finance); wholesale hubs reflect first domestic consignee.",
  }),
});

function resolveCanonicalLensId(lensId) {
  if (typeof lensId !== "string") return null;
  if (Object.hasOwn(LENS_SPECS, lensId)) return lensId;
  if (Object.hasOwn(SIM_LENS_METRIC_TO_ID, lensId)) return SIM_LENS_METRIC_TO_ID[lensId];
  return null;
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
 * @param {{ year?: number, presetLabel?: string }} [meta]
 */
export function buildSimLens(lensId, baseline, regional, rev = 1, meta = {}) {
  const canonicalId = resolveCanonicalLensId(lensId);
  if (!canonicalId) {
    throw new Error(`buildSimLens: unknown simulation lens "${lensId}"`);
  }
  const spec = LENS_SPECS[canonicalId];
  const numericRev = typeof rev === "number" && Number.isFinite(rev) ? rev : 1;
  const values = projectCells(baseline, regional, spec.metric);

  const prefixParts = [];
  if (meta && Number.isFinite(meta.year)) prefixParts.push(`Year ${meta.year}`);
  if (meta && typeof meta.presetLabel === "string" && meta.presetLabel.trim()) {
    prefixParts.push(meta.presetLabel.trim());
  }
  const description = prefixParts.length && spec.metric !== "trade_exposure"
    ? `${prefixParts.join(" · ")} — ${spec.description}`
    : spec.description;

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
    source: spec.source,
    sourceLine: spec.sourceLine,
    description,
    caveat: spec.caveat,
    note: spec.caveat,
    values,
  };
}
