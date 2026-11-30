// Custom card metadata + 0.0-drift simulation evaluator for `/c/<token>` HTML and PNG routes.
// `describeCardMeta()` runs with ZERO simulation and ZERO WASM (fast HTML path).
// `evaluateCustomCard()` uses `getSlimBaseline()`, `run()`, and `projectTrajectory()` matching
// exact browser comparison semantics (Uniform *u, Preset B, frozen v2 B, custom !rules, shocks).

import { formatOgDescription } from "../../web/js/ext/econSim/brand.js";
import {
  GROWTH_DOMAIN,
  GROWTH_RAMP,
  MIGRATION_DOMAIN,
  MIGRATION_RAMP,
  PROSPERITY_DOMAIN,
  PROSPERITY_RAMP,
  SHORTAGE_DOMAIN,
  SHORTAGE_RAMP,
  TRADE_EXPOSURE_DOMAIN,
  TRADE_EXPOSURE_RAMP,
} from "../../web/js/ext/econSim/lenses.js";
import { decodeSimHash } from "../../web/js/sim/codec.js";
import { run } from "../../web/js/sim/engine.js";
import {
  FEDERALISM_SCENARIOS,
  PARAMS_V3,
  PRESETS,
  PRESETS_V2_FROZEN,
  SHOCK_PROFILES,
  withOverrides,
} from "../../web/js/sim/params.js";
import { detectFederalismScenario, makeSchedule } from "../../web/js/sim/presets.js";
import { projectTrajectory } from "../../web/js/sim/regional.js";
import { BASELINE_YEAR, MODEL_VERSION } from "../../web/js/sim/types.js";
import slimBaselineJson from "./generated/slim_baseline.json" with { type: "json" };
import { getSlimBaseline } from "./slimBaseline.ts";

export const CARD_TEMPLATE_REV = "v1.1.2";

function fnv1aHex(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** Deterministic build version token busting edge-cached PNGs on model, data, or template updates. */
export const CARD_BUILD_ID = `c${fnv1aHex(
  `${MODEL_VERSION}|${slimBaselineJson.sourceSha256}|${CARD_TEMPLATE_REV}|fonts-ebg-inter-v1`,
)}`;

export type SimLensMetric =
  | "prosperity"
  | "growth"
  | "shortage"
  | "trade_exposure"
  | "migration";

export type DecodedSimState = NonNullable<ReturnType<typeof decodeSimHash>>;

export interface CardMeta {
  title: string;
  subtitle: string;
  regimeA: string;
  compareLabel: string | null;
  isSplit: boolean;
  turn: number;
  year: number;
  lens: SimLensMetric;
  lensLabel: string;
  shockId: string;
  shockLabel: string | null;
  overriddenAbbrs: string[];
  fedCount: number;
  fedLabel: string | null;
  rulesCount: number;
  isV1Legacy: boolean;
  isV2Legacy: boolean;
  pills: Array<{ text: string; tone: "gold" | "teal" | "violet" | "amber" | "muted" }>;
  ogTitle: string;
  ogDesc: string;
  ogAlt: string;
}

export interface CardKpiTile {
  label: string;
  value: string;
  sub: string;
  tone: "pos" | "neg" | "warn" | "neutral";
  glyph?: string;
}

export interface CardSparkline {
  title: string;
  labelA: string;
  labelB: string;
  endLabelA: string;
  endLabelB: string;
  seriesA: number[];
  seriesB: number[];
  years: number[];
  unitSuffix: string;
  isZeroCentered: boolean;
}

export interface CardJurisdictionValue {
  abbr: string;
  value: number | null;
  formatted: string;
  fill: string;
  textColor: string;
  overridden: boolean;
  noData: boolean;
}

export interface CardLensScale {
  metric: SimLensMetric;
  label: string;
  domain: readonly number[];
  ramp: readonly string[];
  minTick: string;
  midTick: string;
  maxTick: string;
  akHiNote: string | null;
}

export interface EvaluatedCardData {
  meta: CardMeta;
  kpis: [CardKpiTile, CardKpiTile, CardKpiTile, CardKpiTile];
  sparkline: CardSparkline;
  jurisdictions: Record<string, CardJurisdictionValue>;
  scale: CardLensScale;
}

const EPS = 1e-12;
const MINUS = "\u2212";

const LENS_META: Record<
  SimLensMetric,
  {
    label: string;
    domain: readonly number[];
    ramp: readonly string[];
    minTick: string;
    midTick: string;
    maxTick: string;
    signed: boolean;
  }
> = {
  prosperity: {
    label: "Prosperity vs. SQ",
    domain: PROSPERITY_DOMAIN,
    ramp: PROSPERITY_RAMP,
    minTick: `${MINUS}45%`,
    midTick: "0%",
    maxTick: "+15%",
    signed: true,
  },
  growth: {
    label: "Real GDP vs. 2025",
    domain: GROWTH_DOMAIN,
    ramp: GROWTH_RAMP,
    minTick: `${MINUS}40%`,
    midTick: "0%",
    maxTick: "+40%",
    signed: true,
  },
  shortage: {
    label: "Shortage Intensity",
    domain: SHORTAGE_DOMAIN,
    ramp: SHORTAGE_RAMP,
    minTick: "0%",
    midTick: "25%",
    maxTick: "50%",
    signed: false,
  },
  trade_exposure: {
    label: "Trade Exposure (FAF5)",
    domain: TRADE_EXPOSURE_DOMAIN,
    ramp: TRADE_EXPOSURE_RAMP,
    minTick: "0%",
    midTick: "30%",
    maxTick: "60%",
    signed: false,
  },
  migration: {
    label: "Net Migration since 2025",
    domain: MIGRATION_DOMAIN,
    ramp: MIGRATION_RAMP,
    minTick: `${MINUS}10%`,
    midTick: "0%",
    maxTick: "+10%",
    signed: true,
  },
};

function presetDisplayName(presetId: string): string {
  const presets = PRESETS as Record<string, { label?: string }>;
  if (presetId && Object.hasOwn(presets, presetId) && presets[presetId]?.label) {
    return presets[presetId].label!;
  }
  return "Custom Policy";
}

function shockDisplayName(shockId: string): string | null {
  if (!shockId || shockId === "none") return null;
  const profiles = SHOCK_PROFILES as Record<string, { label?: string }>;
  return Object.hasOwn(profiles, shockId) && profiles[shockId]?.label
    ? profiles[shockId].label!
    : shockId;
}

function stripFedParens(str: string): string {
  return str
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function fmtSignedPct(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return "0.0%";
  const pct = v * 100;
  if (Math.abs(pct) < 0.05) return `0.${"0".repeat(digits)}%`;
  const sign = pct > 0 ? "+" : MINUS;
  return `${sign}${Math.abs(pct).toFixed(digits)}%`;
}

export function fmtUnsignedPct(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return "0.0%";
  return `${(v * 100).toFixed(digits)}%`;
}

export function fmtSignedPp(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return "0.0 pp";
  const pp = v * 100;
  if (Math.abs(pp) < 0.05) return `0.${"0".repeat(digits)} pp`;
  const sign = pp > 0 ? "+" : MINUS;
  return `${sign}${Math.abs(pp).toFixed(digits)} pp`;
}

function parseHexRgb(hex: string): [number, number, number] {
  const h = hex.startsWith("#") ? hex.slice(1) : hex;
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

function sampleRamp(value: number, domain: readonly number[], ramp: readonly string[]): string {
  const lo = domain[0] ?? 0;
  const hi = domain[1] ?? 1;
  const span = hi - lo;
  const t = span > 0 ? Math.max(0, Math.min(1, (value - lo) / span)) : 0.5;
  const scaled = t * (ramp.length - 1);
  const idx = Math.min(ramp.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const [r0, g0, b0] = parseHexRgb(ramp[idx]);
  const [r1, g1, b1] = parseHexRgb(ramp[idx + 1]);
  return rgbToHex(r0 + (r1 - r0) * frac, g0 + (g1 - g0) * frac, b0 + (b1 - b0) * frac);
}

function contrastTextColor(hexFill: string): string {
  const [r, g, b] = parseHexRgb(hexFill);
  const toLin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
  return lum > 0.34 ? "#131e2a" : "#f7f0dc";
}

/**
 * Derive pure metadata (titles, pills, OG tags) from a decoded `#sim=` hash with ZERO simulation
 * and ZERO WASM initialization. Used directly on `/c/<token>` HTML responses.
 */
export function describeCardMeta(decoded: DecodedSimState): CardMeta {
  const lens: SimLensMetric = Object.hasOwn(LENS_META, decoded.lens)
    ? decoded.lens
    : "prosperity";
  const lensLabel = LENS_META[lens].label;
  const turn = Math.max(0, Math.min(20, Math.trunc(decoded.turn ?? 0)));
  const year = BASELINE_YEAR + turn;

  const baseRegimeA = presetDisplayName(decoded.presetId);
  const regimeA = decoded.schedule.length > 1 && decoded.presetId !== "custom"
    ? `${baseRegimeA} (Reformed)`
    : baseRegimeA;

  const overriddenAbbrs = Object.keys(decoded.stateOverrides || {}).sort();
  const fedCount = overriddenAbbrs.length;
  let fedLabel: string | null = null;
  if (fedCount > 0) {
    const fedId = detectFederalismScenario(decoded.stateOverrides);
    const scenarios = FEDERALISM_SCENARIOS as Record<string, { label?: string }>;
    if (fedId && fedId !== "none" && Object.hasOwn(scenarios, fedId) && scenarios[fedId]?.label) {
      fedLabel = stripFedParens(scenarios[fedId].label!);
    } else if (fedCount <= 3) {
      fedLabel = `Federalism (${overriddenAbbrs.join(", ")})`;
    } else {
      fedLabel = `Federalism (${fedCount} States)`;
    }
  }

  let compareLabel: string | null = null;
  if (decoded.comparePreset === "uniform" && fedCount > 0) {
    compareLabel = "Uniform";
  } else if (decoded.comparePreset && decoded.comparePreset !== "uniform") {
    const baseB = presetDisplayName(decoded.comparePreset);
    compareLabel = decoded.isV2Legacy ? `${baseB} (v0.2)` : baseB;
  }
  const isSplit = Boolean(compareLabel);

  const shockId = decoded.shock?.id || "none";
  const shockName = shockDisplayName(shockId);
  const shockLabel = shockName ? `${shockName} (Y${decoded.shock.onsetTurn})` : null;
  const rulesCount = Object.keys(decoded.rules || {}).length;

  const isPureFedSq = fedCount > 0 && decoded.presetId === "status_quo" && decoded.schedule.length === 1;
  const primaryName = isPureFedSq && fedLabel ? fedLabel : regimeA;
  const title = isSplit ? `${primaryName} vs. ${compareLabel}` : primaryName;

  const subParts = [lensLabel];
  if (!isPureFedSq && fedLabel) subParts.push(fedLabel);
  if (shockLabel) subParts.push(shockLabel);
  const subtitle = subParts.join(" \u00b7 ");

  const pills: CardMeta["pills"] = [
    { text: "SIMULATION \u2014 not a forecast", tone: "gold" },
  ];
  if (isSplit) pills.push({ text: "Split View", tone: "teal" });
  if (fedCount > 0) pills.push({ text: `Federalism (${fedCount})`, tone: "violet" });
  if (shockName) pills.push({ text: shockName, tone: "amber" });
  if (rulesCount > 0) pills.push({ text: `Custom Rules (${rulesCount})`, tone: "amber" });
  if (decoded.isV1Legacy) pills.push({ text: "v1 Link", tone: "muted" });
  else if (decoded.isV2Legacy) pills.push({ text: "v2 Link", tone: "muted" });

  const ogTitle = `${title} \u2014 Year ${year}`;
  const descPieces: string[] = [];
  if (isSplit) {
    descPieces.push(`Split-view comparison of ${primaryName} against ${compareLabel}`);
  } else {
    descPieces.push(`Custom U.S. economic policy run exploring ${primaryName}`);
  }
  if (shockName) descPieces.push(`during an external ${shockName.toLowerCase()}`);
  if (fedCount > 0 && !isPureFedSq) descPieces.push(`with state-level federalism overrides`);
  if (rulesCount > 0) descPieces.push(`under custom Model Book elasticity dials`);
  descPieces.push(`on the ${lensLabel} map lens`);

  const ogDesc = formatOgDescription(descPieces.join(" "));
  const ogAlt = `${title} \u2014 stylized U.S. macroeconomic policy simulation map, not a forecast.`;

  return {
    title,
    subtitle,
    regimeA,
    compareLabel,
    isSplit,
    turn,
    year,
    lens,
    lensLabel,
    shockId,
    shockLabel,
    overriddenAbbrs,
    fedCount,
    fedLabel,
    rulesCount,
    isV1Legacy: Boolean(decoded.isV1Legacy),
    isV2Legacy: Boolean(decoded.isV2Legacy),
    pills,
    ogTitle,
    ogDesc,
    ogAlt,
  };
}

/**
 * Evaluate a validated simulation hash against the 0.0-drift slim baseline, returning
 * national KPIs, 0..turn sparkline series, and all 51 jurisdiction values + lens colors.
 */
export function evaluateCustomCard(decoded: DecodedSimState): EvaluatedCardData {
  const meta = describeCardMeta(decoded);
  const baseline = getSlimBaseline();
  const params = meta.rulesCount > 0 ? withOverrides(decoded.rules, PARAMS_V3) : PARAMS_V3;
  const hasFed = meta.fedCount > 0;
  const horizon = Math.max(1, meta.turn);

  const trajA = run(baseline, decoded.schedule, {
    horizon,
    shock: decoded.shock,
    stateOverrides: hasFed ? decoded.stateOverrides : null,
    params,
  });
  const projA = projectTrajectory(baseline, trajA, {
    stateOverrides: hasFed ? decoded.stateOverrides : null,
    params,
  });

  const isPureFedSq = hasFed && decoded.presetId === "status_quo" && decoded.schedule.length === 1;
  // For pure Federalism SQ, project the exact Uniform counterfactual already stored in trajA.sqTurns
  // (zero extra `run()` call) so migration ranking, KPI 4, and sparkline report true `vs. uniform` deltas.
  const projSq = isPureFedSq
    ? projectTrajectory(
        baseline,
        { ...trajA, turns: trajA.sqTurns, sqTurns: trajA.sqTurns },
        { stateOverrides: null, params },
      )
    : null;

  // Match session.js Split View comparison semantics (Uniform *u, Preset B, frozen v2 B).
  let trajB: typeof trajA | null = null;
  if (decoded.comparePreset === "uniform" && hasFed) {
    trajB = run(baseline, decoded.schedule, {
      horizon,
      shock: decoded.shock,
      stateOverrides: {},
      params,
    });
  } else if (decoded.comparePreset && decoded.comparePreset !== "uniform") {
    const frozenV2 = PRESETS_V2_FROZEN as Record<string, unknown>;
    const schedB = decoded.isV2Legacy && Object.hasOwn(frozenV2, decoded.comparePreset)
      ? makeSchedule(frozenV2[decoded.comparePreset])
      : makeSchedule(decoded.comparePreset);
    trajB = run(baseline, schedB, {
      horizon,
      shock: decoded.shock,
      stateOverrides: {},
      params,
    });
  }

  const refTurns = trajB ? trajB.turns : trajA.sqTurns;
  const refLabel = meta.compareLabel || "Status Quo";
  const t = Math.min(meta.turn, trajA.turns.length - 1);
  const natA = trajA.turns[t];
  const natRef = refTurns[t];
  const snapA = projA.turns[t];

  const sqMigAtT = new Map<string, number>();
  if (projSq) {
    const snapSq = projSq.turns[Math.min(t, projSq.turns.length - 1)];
    for (const stSq of snapSq.states) {
      sqMigAtT.set(stSq.abbr, stSq.cum_migration_rate ?? 0);
    }
  }

  // Collect all 51 jurisdictions (48 CONUS + DC + AK + HI).
  const overriddenSet = new Set(meta.overriddenAbbrs);
  const lensSpec = LENS_META[meta.lens];
  const jurisdictions: Record<string, CardJurisdictionValue> = {};

  const metricForState = (st: {
    gdpVsSq: number;
    growth: number;
    shortage: number;
    tradeOpen: number;
    cum_migration_rate: number;
  }): number => {
    switch (meta.lens) {
      case "prosperity":
        return st.gdpVsSq;
      case "growth":
        return st.growth;
      case "shortage":
        return st.shortage;
      case "trade_exposure":
        return st.tradeOpen;
      case "migration":
        return st.cum_migration_rate;
    }
  };

  const formatTileVal = (val: number): string => (
    lensSpec.signed ? fmtSignedPct(val, 1) : fmtUnsignedPct(val, 0)
  );

  let topState: { abbr: string; gdpVsSq: number; migVsSq: number } | null = null;
  let botState: { abbr: string; gdpVsSq: number; migVsSq: number } | null = null;

  for (const st of snapA.states) {
    const val = metricForState(st);
    const fill = sampleRamp(val, lensSpec.domain, lensSpec.ramp);
    jurisdictions[st.abbr] = {
      abbr: st.abbr,
      value: val,
      formatted: formatTileVal(val),
      fill,
      textColor: contrastTextColor(fill),
      overridden: overriddenSet.has(st.abbr),
      noData: false,
    };

    const migVsSq = projSq
      ? st.cum_migration_rate - (sqMigAtT.get(st.abbr) ?? 0)
      : st.cum_migration_rate;
    const rankKey = meta.lens === "migration" ? migVsSq : st.gdpVsSq;
    if (!topState || rankKey > (meta.lens === "migration" ? topState.migVsSq : topState.gdpVsSq)) {
      topState = { abbr: st.abbr, gdpVsSq: st.gdpVsSq, migVsSq };
    }
    if (!botState || rankKey < (meta.lens === "migration" ? botState.migVsSq : botState.gdpVsSq)) {
      botState = { abbr: st.abbr, gdpVsSq: st.gdpVsSq, migVsSq };
    }
  }

  for (const code of ["AK", "HI"] as const) {
    const rec = snapA.akHiSplit?.[code];
    if (!rec || meta.lens === "trade_exposure") {
      jurisdictions[code] = {
        abbr: code,
        value: null,
        formatted: "\u2013",
        fill: "#526273",
        textColor: "#d6dde5",
        overridden: false,
        noData: true,
      };
    } else {
      const val = metricForState(rec);
      const fill = sampleRamp(val, lensSpec.domain, lensSpec.ramp);
      jurisdictions[code] = {
        abbr: code,
        value: val,
        formatted: formatTileVal(val),
        fill,
        textColor: contrastTextColor(fill),
        overridden: false,
        noData: false,
      };
    }
  }

  // Build 4 headline KPI tiles.
  const gdpDelta = natRef.gdpHat > EPS ? natA.gdpHat / natRef.gdpHat - 1 : 0;
  const cashDelta = natRef.todayMed > EPS ? natA.todayMed / natRef.todayMed - 1 : 0;
  const cpiGap = (natA.inflationMkt ?? 0) - (natA.inflationOff ?? 0);
  const shortage = natA.shortage ?? 0;
  const debtGdp = natA.debtGdp ?? 0;
  const debtDelta = debtGdp - (natRef.debtGdp ?? debtGdp);

  const kpi1: CardKpiTile = {
    label: meta.isSplit ? "REAL GDP (A VS B)" : "REAL GDP VS BASELINE",
    value: fmtSignedPct(gdpDelta, 1),
    sub: meta.turn === 0 ? "2025 baseline" : `vs. ${refLabel}`,
    tone: gdpDelta >= 0.004 ? "pos" : gdpDelta <= -0.004 ? "neg" : "neutral",
  };

  const kpi2: CardKpiTile = {
    label: "MEDIAN CASH TODAY",
    value: fmtSignedPct(cashDelta, 1),
    sub: meta.turn === 0 ? "After-tax baseline" : `Cash income vs. ${refLabel}`,
    tone: cashDelta >= 0.004 ? "pos" : cashDelta <= -0.004 ? "neg" : "neutral",
  };

  let kpi3: CardKpiTile;
  if (shortage >= 0.015) {
    kpi3 = {
      label: "SHORTAGE INDEX",
      value: fmtUnsignedPct(shortage, 1),
      sub: cpiGap >= 0.005
        ? `Hidden CPI ${fmtSignedPp(cpiGap, 1).replace("+", "")}`
        : "Rationing & waitlists",
      tone: shortage >= 0.15 ? "neg" : "warn",
      glyph: "\u25C6",
    };
  } else if (cpiGap >= 0.005) {
    // Repressed official CPI gap ALWAYS styled amber warn with neutral diamond (never green!).
    kpi3 = {
      label: "HIDDEN CPI GAP",
      value: `${(cpiGap * 100).toFixed(1)} pp`,
      sub: "Market \u2212 official CPI",
      tone: "warn",
      glyph: "\u25C6",
    };
  } else {
    const cpiMkt = natA.inflationMkt ?? 0;
    kpi3 = {
      label: "MARKET CPI",
      value: fmtUnsignedPct(cpiMkt, 1),
      sub: `vs. ${fmtUnsignedPct(natRef.inflationMkt ?? 0, 1)} ${refLabel}`,
      tone: cpiMkt >= 0.05 ? "warn" : "neutral",
    };
  }

  let kpi4: CardKpiTile;
  if (isPureFedSq && topState && botState) {
    const isMig = meta.lens === "migration";
    if (isMig) {
      kpi4 = {
        label: "STATE MIGRATION SPREAD",
        value: `${topState.abbr} ${fmtSignedPp(topState.migVsSq, 1)}`,
        sub: `${botState.abbr} ${fmtSignedPp(botState.migVsSq, 1)} vs. uniform`,
        tone: "pos",
      };
    } else {
      kpi4 = {
        label: "STATE GDP SPREAD",
        value: `${topState.abbr} ${fmtSignedPct(topState.gdpVsSq, 1)}`,
        sub: `${botState.abbr} ${fmtSignedPct(botState.gdpVsSq, 1)} vs. uniform`,
        tone: "pos",
      };
    }
  } else {
    kpi4 = {
      label: "FEDERAL DEBT / GDP",
      value: fmtUnsignedPct(debtGdp, 0),
      sub: meta.turn === 0 ? "2025 baseline" : `${fmtSignedPp(debtDelta, 1)} vs. ${refLabel}`,
      tone: debtDelta <= -0.025 ? "pos" : debtDelta >= 0.06 ? "neg" : "neutral",
    };
  }

  // Build 0..turn sparkline series (diverging top/bottom state series for pure Federalism SQ,
  // national real GDP trajectory vs 2025 otherwise).
  const years: number[] = [];
  const seriesA: number[] = [];
  const seriesB: number[] = [];
  let sparkTitle: string;
  let labelA: string;
  let labelB: string;
  let isZeroCentered = false;
  let unitSuffix = "%";
  let usePp = false;

  if (isPureFedSq && topState && botState) {
    const isMig = meta.lens === "migration";
    isZeroCentered = true;
    usePp = isMig;
    unitSuffix = isMig ? " pp" : "%";
    sparkTitle = isMig
      ? "STATE NET MIGRATION VS. UNIFORM (2025\u2013" + meta.year + ")"
      : "STATE REAL GDP VS. UNIFORM (2025\u2013" + meta.year + ")";
    labelA = topState.abbr;
    labelB = botState.abbr;
    for (let i = 0; i <= t; i++) {
      years.push(BASELINE_YEAR + i);
      const snap = projA.turns[i];
      const statesList = snap.states as Array<{ abbr: string; gdpVsSq?: number; cum_migration_rate?: number }>;
      const stTop = statesList.find((s) => s.abbr === topState!.abbr);
      const stBot = statesList.find((s) => s.abbr === botState!.abbr);
      if (isMig) {
        const snapSqI = projSq?.turns[i];
        const sqStatesList = (snapSqI?.states ?? []) as Array<{ abbr: string; cum_migration_rate?: number }>;
        const sqTop = sqStatesList.find((s) => s.abbr === topState!.abbr);
        const sqBot = sqStatesList.find((s) => s.abbr === botState!.abbr);
        seriesA.push((stTop?.cum_migration_rate ?? 0) - (sqTop?.cum_migration_rate ?? 0));
        seriesB.push((stBot?.cum_migration_rate ?? 0) - (sqBot?.cum_migration_rate ?? 0));
      } else {
        seriesA.push(stTop?.gdpVsSq ?? 0);
        seriesB.push(stBot?.gdpVsSq ?? 0);
      }
    }
  } else {
    sparkTitle = `REAL GDP PATH VS. 2025 (2025\u2013${meta.year})`;
    labelA = meta.regimeA.length > 18 ? `${meta.regimeA.slice(0, 15)}...` : meta.regimeA;
    labelB = refLabel.length > 18 ? `${refLabel.slice(0, 15)}...` : refLabel;
    for (let i = 0; i <= t; i++) {
      years.push(BASELINE_YEAR + i);
      seriesA.push((trajA.turns[i].gdpHat ?? 1) - 1);
      seriesB.push((refTurns[i].gdpHat ?? 1) - 1);
    }
  }

  const endA = seriesA[seriesA.length - 1] ?? 0;
  const endB = seriesB[seriesB.length - 1] ?? 0;

  return {
    meta,
    kpis: [kpi1, kpi2, kpi3, kpi4],
    sparkline: {
      title: sparkTitle,
      labelA,
      labelB,
      endLabelA: usePp ? fmtSignedPp(endA, 1) : fmtSignedPct(endA, 1),
      endLabelB: usePp ? fmtSignedPp(endB, 1) : fmtSignedPct(endB, 1),
      seriesA,
      seriesB,
      years,
      unitSuffix,
      isZeroCentered,
    },
    jurisdictions,
    scale: {
      metric: meta.lens,
      label: lensSpec.label,
      domain: lensSpec.domain,
      ramp: lensSpec.ramp,
      minTick: lensSpec.minTick,
      midTick: lensSpec.midTick,
      maxTick: lensSpec.maxTick,
      akHiNote: meta.lens === "trade_exposure" ? "AK/HI: no FAF5" : null,
    },
  };
}
