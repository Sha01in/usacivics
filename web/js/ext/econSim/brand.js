// Single configurable branding, disclaimer, and attribution config for the Economic Simulator.
// Fail-closed brand separation: never emit upstream host URLs, "atlas of the real economy",
// or bare federal agency credits on simulated views or Share Cards.

import { MODEL_VERSION } from "../../sim/types.js";
import { SITE_ORIGIN } from "./site.js";

/** Derive compact Share Card site label from SITE_ORIGIN with safe local fallback. */
export function deriveSiteUrl(origin = SITE_ORIGIN) {
  if (typeof origin !== "string") return "usaciv-sim";
  const cleaned = origin.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return cleaned || "usaciv-sim";
}

export const OG_TAGLINE =
  "Interactive U.S. Strategy Map & Policy Sandbox \u2014 stylized simulation, not a forecast.";

/**
 * Return an OG/X-safe tagline that avoids overclaiming empirical calibration
 * and always states that outputs are a stylized simulation, not a forecast.
 */
export function getOgTagline() {
  return OG_TAGLINE;
}

/**
 * Normalize an OG/Twitter description string so it replaces calibration overclaims
 * (while only 3 of 197 PARAMS_V3 scalars are primary-source cited) and
 * always explicitly states "stylized simulation, not a forecast".
 */
export function formatOgDescription(summary = "") {
  const raw = typeof summary === "string" ? summary.trim() : "";
  const cleaned = raw.replace(/\bcalibrated\b/gi, "stylized").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return "Explore U.S. public baseline data and simulate counterfactual national and state economic regimes on the map. Stylized simulation, not a forecast.";
  }
  if (/stylized simulation,\s*not a forecast/i.test(cleaned)) {
    return cleaned;
  }
  if (/not a forecast/i.test(cleaned)) {
    return cleaned.replace(/\bnot a forecast\.?/i, "stylized simulation, not a forecast.");
  }
  const withPeriod = /[.!?]$/.test(cleaned) ? cleaned : `${cleaned}.`;
  return `${withPeriod} Stylized simulation, not a forecast.`;
}

function deepFreeze(obj) {
  if (obj && typeof obj === "object" && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}

function normalizeRulesCount(rulesCount) {
  const n = Number(rulesCount);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function resolveModelVersion(modelVersion) {
  return typeof modelVersion === "string" && modelVersion.trim()
    ? modelVersion.trim()
    : SIM_BRAND.modelVersion;
}

function buildShareBadge(rulesCount, { isScenarioLab = false, isV1Legacy = false, isV2Legacy = false } = {}) {
  const parts = [SIM_BRAND.disclaimer];
  // Append at most one "Scenario Lab" token whenever shock or federalism is active.
  if (isScenarioLab === true) parts.push("Scenario Lab");
  if (rulesCount > 0) parts.push(`Custom Rules (${rulesCount})`);
  if (isV1Legacy === true) parts.push("v1 link");
  else if (isV2Legacy === true) parts.push("v2 link");
  return parts.join(" \u00b7 ");
}

export const SIM_BRAND = deepFreeze({
  name: "USACiv Economic Simulator",
  productName: "USACiv Economic Simulator",
  shortName: "EconSim",
  tagline: OG_TAGLINE,
  disclaimer: "SIMULATION \u2014 not a forecast",
  siteUrl: deriveSiteUrl(SITE_ORIGIN),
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
  const {
    regimeLabel = "",
    year = null,
    rulesCount = 0,
    modelVersion,
    isV1Legacy = false,
    isV2Legacy = false,
    isScenarioLab = false,
  } = opts;
  const ver = resolveModelVersion(modelVersion);
  const nRules = normalizeRulesCount(rulesCount);
  const v1 = isV1Legacy === true;
  const v2 = !v1 && isV2Legacy === true;
  const lab = isScenarioLab === true;
  const rulesTag = nRules > 0 ? `Custom Rules (${nRules})` : "";
  const title = regimeLabel ? String(regimeLabel) : SIM_BRAND.name;
  const subtitle = year != null
    ? `Simulated Year ${year} vs. Same-Year Status Quo \u00b7 ${ver}`
    : SIM_BRAND.tagline;
  const badge = buildShareBadge(nRules, { isScenarioLab: lab, isV1Legacy: v1, isV2Legacy: v2 });
  // Compact attribution stays <= 46 chars so it never touches the center Shortages tile.
  const credit = rulesTag
    ? `Sim (${ver}) \u00b7 ${rulesTag} \u00b7 usaciv`
    : `Model sim (${ver}) \u00b7 Fork of usaciv (MIT)`;
  return {
    title,
    subtitle,
    badge,
    site: SIM_BRAND.siteUrl,
    credit,
    modelVersion: ver,
    rulesCount: nRules,
    isV1Legacy: v1,
    isV2Legacy: v2,
    isScenarioLab: lab,
  };
}

/** Build fail-closed share card metadata overrides for Split View (A vs B). */
export function getCompareShareOverrides(opts = {}) {
  const {
    regimeA = "",
    regimeB = "",
    year = null,
    rulesCount = 0,
    modelVersion,
    isV1Legacy = false,
    isV2Legacy = false,
    isScenarioLab = false,
  } = opts;
  const ver = resolveModelVersion(modelVersion);
  const nRules = normalizeRulesCount(rulesCount);
  const v1 = isV1Legacy === true;
  const v2 = !v1 && isV2Legacy === true;
  const lab = isScenarioLab === true;
  const rulesTag = nRules > 0 ? `Custom Rules (${nRules})` : "";
  const labelA = regimeA ? String(regimeA) : "Regime A";
  const labelB = regimeB ? String(regimeB) : "Status Quo";
  // Keep title compact so bold 36px serif + 5px tracking never truncates on the 480px title slot.
  const title = "Split View";
  const subtitle = year != null
    ? `${labelA} vs ${labelB} \u00b7 Year ${year}`
    : `${labelA} vs ${labelB} \u00b7 ${ver}`;
  const badge = buildShareBadge(nRules, { isScenarioLab: lab, isV1Legacy: v1, isV2Legacy: v2 });
  const credit = rulesTag
    ? `Sim (${ver}) \u00b7 ${rulesTag} \u00b7 usaciv`
    : `Model sim (${ver}) \u00b7 Fork of usaciv (MIT)`;
  return {
    title,
    subtitle,
    badge,
    site: SIM_BRAND.siteUrl,
    credit,
    modelVersion: ver,
    rulesCount: nRules,
    isV1Legacy: v1,
    isV2Legacy: v2,
    isScenarioLab: lab,
  };
}
