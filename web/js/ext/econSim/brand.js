// Single configurable branding, disclaimer, and attribution config for the Economic Simulator.
// Fail-closed brand separation: never emit karpathy.ai/usaciv, "atlas of the real economy",
// or bare federal agency credits on simulated views or Share Cards.

import { MODEL_VERSION } from "../../sim/types.js";

function deepFreeze(obj) {
  if (obj && typeof obj === "object" && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}

export const SIM_BRAND = deepFreeze({
  name: "USACiv Economic Simulator",
  productName: "USACiv Economic Simulator",
  shortName: "EconSim",
  tagline: "One Nation, Six Regimes · Empirical U.S. Macro Strategy Simulator",
  disclaimer: "SIMULATION — not a forecast",
  siteUrl: "usaciv-sim",
  modelVersion: MODEL_VERSION,
  creditLine:
    "Built on Andrej Karpathy's MIT-licensed usaciv base map and 2025 public baseline datasets (Census ACS, BEA, CBO, FAF5); all post-2025 figures are deterministic model simulations, not official forecasts.",
  shareCredit:
    "Model simulation (" + MODEL_VERSION + ") · Base map: usaciv (MIT) · 2025 baseline: BEA, CBO, ACS, FAF5",
  scopeBanner:
    "National Policy Package — combined federal, state & local effective rates. 'Socialism' here denotes state ownership of enterprise + administrative price controls, distinct from tax-and-transfer social democracy.",
});

/** Build fail-closed share card metadata overrides from SIM_BRAND. */
export function getShareBrandOverrides(opts = {}) {
  const { regimeLabel = "", year = null } = opts;
  const title = regimeLabel ? `${SIM_BRAND.shortName}: ${regimeLabel}` : SIM_BRAND.name;
  const subtitle = year != null
    ? `Simulated Year ${year} vs. Same-Year Status Quo · ${SIM_BRAND.modelVersion}`
    : SIM_BRAND.tagline;
  return {
    title,
    subtitle,
    badge: SIM_BRAND.disclaimer,
    site: SIM_BRAND.siteUrl,
    credit: SIM_BRAND.shareCredit,
    modelVersion: SIM_BRAND.modelVersion,
  };
}
