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
  tagline: "One Nation, Six Regimes \u00b7 Calibrated U.S. Macro Strategy Simulator",
  disclaimer: "SIMULATION \u2014 not a forecast",
  siteUrl: "usaciv-sim",
  modelVersion: MODEL_VERSION,
  creditLine:
    "Independent fork of Andrej Karpathy's usaciv (MIT); not affiliated with or endorsed by him. Uses 2025 public baseline datasets (Census ACS, BEA, CBO, FAF5); all post-2025 figures are deterministic model simulations, not official forecasts.",
  shareCredit:
    "Model sim (" + MODEL_VERSION + ") \u00b7 Fork of usaciv (MIT)",
  scopeBanner:
    "National Policy Package \u2014 combined federal, state & local effective rates. 'Socialism' here denotes state ownership of enterprise + administrative price controls, distinct from tax-and-transfer social democracy.",
});

/** Build fail-closed share card metadata overrides from SIM_BRAND. */
export function getShareBrandOverrides(opts = {}) {
  const { regimeLabel = "", year = null } = opts;
  const title = regimeLabel ? String(regimeLabel) : SIM_BRAND.name;
  const subtitle = year != null
    ? `Simulated Year ${year} vs. Same-Year Status Quo \u00b7 ${SIM_BRAND.modelVersion}`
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
