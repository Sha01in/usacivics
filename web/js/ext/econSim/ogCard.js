// Pure browser canvas composer for 1200x630 Open Graph / X social preview cards.
// Wraps core `composeImage(info, { height: 840 })` (share.js:61,68) with zero core edits:
//   1. Attaches `ogPlaque` so 54-64px in-feed typography renders on the upper-left map band.
//   2. Centers the 1600x840 card onto a 1680x882 #0d1620 crop-safety matte (40px sides, 21px top/bottom).
//   3. Downsamples smoothly to exact 1200x630 PNG dimensions.

import { BASELINE_YEAR } from "../../sim/types.js";
import { SIM_BRAND } from "./brand.js";
import { paintOgHeadlinePlaque } from "./shareCard.js";
import { formatScenarioMetricValue } from "./scenarioGallery.js";

export const OG_GEOM = Object.freeze({
  cardW: 1600,
  cardH: 840,
  matteW: 1680,
  matteH: 882,
  outW: 1200,
  outH: 630,
  matteColor: "#0d1620",
});

/**
 * Build the 54-64px OG headline plaque payload for one of the 10 curated scenarios
 * from live `evaluateScenarioSummary` outputs (zero hardcoded numbers).
 */
export function buildScenarioOgPlaque(scenario, summary) {
  if (!scenario || !summary) return null;
  const turn = Number.isFinite(summary.turn) ? summary.turn : scenario.turn;
  const year = Number.isFinite(summary.year) ? summary.year : (BASELINE_YEAR + turn);
  const kickerParts = [
    String(scenario.category || "Scenario").toUpperCase(),
    `YEAR ${turn} (${year})`,
  ];
  if (scenario.compare) kickerParts.push("SPLIT");
  if (typeof scenario.kickerNote === "string" && scenario.kickerNote.trim()) {
    kickerParts.push(scenario.kickerNote.trim().toUpperCase());
  }
  const kicker = kickerParts.join(" \u00b7 ");
  const upFmt = formatScenarioMetricValue(summary.upValue, scenario.up?.format);
  const downFmt = formatScenarioMetricValue(summary.downValue, scenario.down?.format);
  return {
    kicker,
    title: scenario.shortTitle || scenario.title,
    deltas: [
      {
        label: scenario.up?.label || "Upside",
        value: upFmt,
        tone: scenario.up?.tone ?? "pos",
      },
      {
        label: scenario.down?.label || "Tradeoff",
        value: downFmt,
        tone: scenario.down?.tone ?? "neg",
      },
    ],
  };
}

/**
 * Build the OG headline plaque payload for the default root landing card (`default.png`).
 */
export function buildDefaultOgPlaque() {
  return {
    kicker: "INTERACTIVE U.S. STRATEGY MAP",
    title: SIM_BRAND.name,
    deltas: [
      { label: "STATES & METROS", value: "50+DC \u00b7 524", tone: "default" },
      { label: "CURATED SCENARIOS", value: "10", tone: "pos" },
    ],
  };
}

/**
 * Compose a crop-safe 1200x630 Open Graph / X preview canvas from `composeImage` and `info`.
 *
 * @param {(info: object, opts?: { height?: number }) => HTMLCanvasElement} composeImage
 * @param {object} info
 * @param {object|null} [ogPlaque]
 * @returns {HTMLCanvasElement}
 */
export function composeOgCard(composeImage, info, ogPlaque = null) {
  if (typeof composeImage !== "function") {
    throw new Error("ogCard: composeImage function is required");
  }
  if (!info || typeof info !== "object") {
    throw new Error("ogCard: share info object is required");
  }
  if (typeof document === "undefined" || typeof document.createElement !== "function") {
    throw new Error("ogCard: document.createElement('canvas') is required");
  }

  const resolvedPlaque = ogPlaque ?? info.ogPlaque ?? null;
  let ogInfo;
  if (info.simClaimed) {
    // shareCard.js decorate() reads `this.ogPlaque` / `info.ogPlaque` and paints paintOgHeadlinePlaque once.
    ogInfo = resolvedPlaque ? { ...info, ogPlaque: resolvedPlaque } : { ...info };
  } else {
    const origDecorate = typeof info.decorate === "function" ? info.decorate : null;
    ogInfo = {
      ...info,
      ...(resolvedPlaque ? { ogPlaque: resolvedPlaque } : {}),
      decorate(ctx, geom) {
        if (origDecorate) origDecorate.call(this, ctx, geom);
        if (resolvedPlaque) paintOgHeadlinePlaque(ctx, geom, resolvedPlaque);
      },
    };
  }

  // 1. Render real engine share card at 1600x840 (using built-in share.js height option).
  const cardCanvas = composeImage(ogInfo, { height: OG_GEOM.cardH });
  const cardW = cardCanvas.width || OG_GEOM.cardW;
  const cardH = cardCanvas.height || OG_GEOM.cardH;

  // 2. Center 1600x840 card onto 1680x882 #0d1620 crop-safety matte (40px sides, 21px top/bottom).
  const matteCanvas = document.createElement("canvas");
  matteCanvas.width = OG_GEOM.matteW;
  matteCanvas.height = OG_GEOM.matteH;
  const matteCtx = matteCanvas.getContext("2d");
  matteCtx.fillStyle = OG_GEOM.matteColor;
  matteCtx.fillRect(0, 0, OG_GEOM.matteW, OG_GEOM.matteH);
  const offsetX = Math.round((OG_GEOM.matteW - cardW) / 2);
  const offsetY = Math.round((OG_GEOM.matteH - cardH) / 2);
  matteCtx.drawImage(cardCanvas, offsetX, offsetY, cardW, cardH);

  // 3. Downsample smoothly to exact 1200x630.
  const outCanvas = document.createElement("canvas");
  outCanvas.width = OG_GEOM.outW;
  outCanvas.height = OG_GEOM.outH;
  const outCtx = outCanvas.getContext("2d");
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = "high";
  outCtx.drawImage(matteCanvas, 0, 0, OG_GEOM.matteW, OG_GEOM.matteH, 0, 0, OG_GEOM.outW, OG_GEOM.outH);

  return outCanvas;
}
