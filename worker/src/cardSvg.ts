// Pure 1200x630 Civ-styled SVG card renderer for `/c/<token>/og.png`.
// Strictly XML-escapes every dynamic text node, maintains >= 28px crop-safe outer margins,
// and draws all 51 U.S. jurisdictions (48 CONUS + DC + inset AK & HI bottom-left).

import { SIM_BRAND } from "../../web/js/ext/econSim/brand.js";
import type { CardKpiTile, EvaluatedCardData } from "./cardSim.ts";

const W = 1200;
const H = 630;

// Standard 11x8 U.S. geographic tile cartogram (51 jurisdictions: 48 CONUS + DC + AK/HI bottom-left).
const CONUS_TILES: readonly [string, number, number][] = [
  ["ME", 10, 0],
  ["VT", 9, 1], ["NH", 10, 1],
  ["WA", 0, 2], ["ID", 1, 2], ["MT", 2, 2], ["ND", 3, 2], ["MN", 4, 2], ["WI", 5, 2], ["MI", 7, 2], ["NY", 8, 2], ["MA", 9, 2], ["RI", 10, 2],
  ["OR", 0, 3], ["NV", 1, 3], ["WY", 2, 3], ["SD", 3, 3], ["IA", 4, 3], ["IL", 5, 3], ["IN", 6, 3], ["OH", 7, 3], ["PA", 8, 3], ["NJ", 9, 3], ["CT", 10, 3],
  ["CA", 0, 4], ["UT", 1, 4], ["CO", 2, 4], ["NE", 3, 4], ["MO", 4, 4], ["KY", 5, 4], ["WV", 6, 4], ["VA", 7, 4], ["MD", 8, 4], ["DE", 9, 4], ["DC", 10, 4],
  ["AZ", 1, 5], ["NM", 2, 5], ["KS", 3, 5], ["AR", 4, 5], ["TN", 5, 5], ["NC", 6, 5], ["SC", 7, 5],
  ["OK", 3, 6], ["LA", 4, 6], ["MS", 5, 6], ["AL", 6, 6], ["GA", 7, 6],
  ["TX", 3, 7], ["FL", 8, 7],
];

const AKHI_INSET_TILES: readonly [string, number, number][] = [
  ["AK", 0, 7],
  ["HI", 1, 7],
];

export function escXml(str: unknown): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 3)).trimEnd()}...`;
}

function kpiColor(tone: CardKpiTile["tone"]): string {
  switch (tone) {
    case "pos":
      return "#7dc2b0";
    case "neg":
      return "#e68573";
    case "warn":
      return "#f0b65a";
    default:
      return "#efe4c6";
  }
}

function pillPalette(tone: "gold" | "teal" | "violet" | "amber" | "muted"): {
  fill: string;
  stroke: string;
  text: string;
} {
  switch (tone) {
    case "gold":
      return { fill: "#282214", stroke: "#c9a45c", text: "#ecd08e" };
    case "teal":
      return { fill: "#132928", stroke: "#5da998", text: "#8cd4c3" };
    case "violet":
      return { fill: "#221b33", stroke: "#a88be8", text: "#d2beff" };
    case "amber":
      return { fill: "#2d2111", stroke: "#d99d43", text: "#f4c36d" };
    default:
      return { fill: "#1b2836", stroke: "#697d91", text: "#c4cfda" };
  }
}

function renderPills(
  pills: EvaluatedCardData["meta"]["pills"],
  startX: number,
  y: number,
  maxRight: number,
): string {
  const parts: string[] = [];
  let cursorX = startX;
  const pillH = 22;
  for (const p of pills) {
    const label = p.text;
    const width = Math.round(label.length * 6.5 + 18);
    if (cursorX + width > maxRight) break;
    const pal = pillPalette(p.tone);
    parts.push(
      `<rect x="${cursorX}" y="${y}" width="${width}" height="${pillH}" rx="11" fill="${pal.fill}" stroke="${pal.stroke}" stroke-width="1"/>`,
      `<text x="${cursorX + width / 2}" y="${y + 15}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="11" fill="${pal.text}">${escXml(label)}</text>`,
    );
    cursorX += width + 8;
  }
  return parts.join("");
}

function renderSparkline(data: EvaluatedCardData["sparkline"]): string {
  const boxX = 48;
  const boxY = 382;
  const boxW = 472;
  const boxH = 172;

  const plotX = boxX + 58;
  const plotY = boxY + 62;
  const plotW = boxW - 76;
  const plotH = 78;

  const allVals = [...data.seriesA, ...data.seriesB, 0];
  let minVal = Math.min(...allVals);
  let maxVal = Math.max(...allVals);
  if (Math.abs(maxVal - minVal) < 0.02) {
    const mid = (maxVal + minVal) / 2;
    minVal = mid - 0.03;
    maxVal = mid + 0.03;
  } else {
    const pad = (maxVal - minVal) * 0.14;
    minVal -= pad;
    maxVal += pad;
  }

  const n = data.seriesA.length;
  const toX = (i: number) => (n > 1 ? plotX + (i / (n - 1)) * plotW : plotX + plotW / 2);
  const toY = (v: number) => plotY + plotH - ((v - minVal) / (maxVal - minVal)) * plotH;

  const ptsA = data.seriesA.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(" ");
  const ptsB = data.seriesB.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(" ");
  const zeroY = toY(0);

  const lastX = toX(Math.max(0, n - 1));
  const lastYA = toY(data.seriesA[n - 1] ?? 0);
  const lastYB = toY(data.seriesB[n - 1] ?? 0);

  const unit = data.unitSuffix || "%";
  const fmtAxis = (v: number) => {
    const scaled = Math.round(v * 100);
    if (scaled === 0) return `0${unit}`;
    return `${scaled > 0 ? "+" : "\u2212"}${Math.abs(scaled)}${unit}`;
  };

  const firstYr = data.years[0] ?? 2025;
  const lastYr = data.years[data.years.length - 1] ?? 2025;
  const colorA = data.isZeroCentered ? "#7dc2b0" : "#ecd08e";
  const colorB = data.isZeroCentered ? "#e68573" : "#9db1c4";

  return [
    `<rect x="${boxX}" y="${boxY}" width="${boxW}" height="${boxH}" rx="8" fill="#111c28" stroke="#c9a45c" stroke-opacity="0.34" stroke-width="1"/>`,
    `<text x="${boxX + 14}" y="${boxY + 22}" font-family="Inter" font-weight="700" font-size="11" fill="#c9a45c">${escXml(truncateText(data.title, 48))}</text>`,
    // Legend row clearly separated above top plot gridline
    `<circle cx="${boxX + 18}" cy="${boxY + 39}" r="3.5" fill="${colorA}"/>`,
    `<text x="${boxX + 27}" y="${boxY + 43}" font-family="Inter" font-weight="700" font-size="11.5" fill="${colorA}">${escXml(data.labelA)} (${escXml(data.endLabelA)})</text>`,
    `<circle cx="${boxX + 244}" cy="${boxY + 39}" r="3.5" fill="${colorB}"/>`,
    `<text x="${boxX + 253}" y="${boxY + 43}" font-family="Inter" font-weight="400" font-size="11.5" fill="${colorB}">${escXml(data.labelB)} (${escXml(data.endLabelB)})</text>`,
    // Grid + zero reference line
    `<line x1="${plotX}" y1="${plotY}" x2="${plotX + plotW}" y2="${plotY}" stroke="#273a4d" stroke-width="1"/>`,
    `<line x1="${plotX}" y1="${plotY + plotH}" x2="${plotX + plotW}" y2="${plotY + plotH}" stroke="#273a4d" stroke-width="1"/>`,
    `<line x1="${plotX}" y1="${zeroY.toFixed(1)}" x2="${plotX + plotW}" y2="${zeroY.toFixed(1)}" stroke="#c9a45c" stroke-opacity="0.4" stroke-width="1" stroke-dasharray="4 4"/>`,
    // Y-axis ticks
    `<text x="${plotX - 8}" y="${plotY + 4}" text-anchor="end" font-family="Inter" font-weight="400" font-size="10.5" fill="#9eb0c2">${escXml(fmtAxis(maxVal))}</text>`,
    `<text x="${plotX - 8}" y="${plotY + plotH + 3}" text-anchor="end" font-family="Inter" font-weight="400" font-size="10.5" fill="#9eb0c2">${escXml(fmtAxis(minVal))}</text>`,
    // Series B (dashed) then Series A (solid)
    n > 1
      ? `<polyline points="${ptsB}" fill="none" stroke="${colorB}" stroke-width="2.2" stroke-dasharray="5 3" stroke-linecap="round" stroke-linejoin="round"/>`
      : "",
    n > 1
      ? `<polyline points="${ptsA}" fill="none" stroke="${colorA}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`
      : "",
    `<circle cx="${lastX.toFixed(1)}" cy="${lastYB.toFixed(1)}" r="3.5" fill="${colorB}"/>`,
    `<circle cx="${lastX.toFixed(1)}" cy="${lastYA.toFixed(1)}" r="4.2" fill="${colorA}" stroke="#0d1620" stroke-width="1.2"/>`,
    // X-axis year ticks
    `<text x="${plotX}" y="${boxY + boxH - 12}" font-family="Inter" font-weight="400" font-size="11" fill="#9eb0c2">${firstYr}</text>`,
    `<text x="${plotX + plotW}" y="${boxY + boxH - 12}" text-anchor="end" font-family="Inter" font-weight="700" font-size="11" fill="#efe4c6">${lastYr}</text>`,
  ].join("");
}

function renderCartogram(data: EvaluatedCardData): string {
  const panelX = 540;
  const panelY = 104;
  const panelW = 612;
  const panelH = 450;

  const tileW = 48;
  const tileH = 39;
  const gapX = 5;
  const gapY = 6;
  const gridX = panelX + 18;
  const gridY = panelY + 30;

  const parts: string[] = [
    `<rect x="${panelX}" y="${panelY}" width="${panelW}" height="${panelH}" rx="8" fill="#101a25" stroke="#c9a45c" stroke-opacity="0.34" stroke-width="1"/>`,
    `<text x="${panelX + 18}" y="${panelY + 30}" font-family="Inter" font-weight="700" font-size="12.5" fill="#ecd08e">50 STATES + DC &#xB7; ${escXml(data.scale.label.toUpperCase())}</text>`,
    `<text x="${panelX + 18}" y="${panelY + 49}" font-family="Inter" font-weight="400" font-size="11.5" fill="#9eb0c2">${data.meta.fedCount > 0 ? "Violet border = state policy override" : "Regional shift-share &amp; FAF5 trade incidence"}</text>`,
  ];

  // Inset container for AK + HI bottom-left
  const insetX = gridX - 6;
  const insetY = gridY + 7 * (tileH + gapY) - 18;
  const insetW = 2 * tileW + gapX + 12;
  const insetH = tileH + 24;
  parts.push(
    `<rect x="${insetX}" y="${insetY}" width="${insetW}" height="${insetH}" rx="6" fill="#0c141d" stroke="#5b7085" stroke-opacity="0.65" stroke-width="1" stroke-dasharray="3 2"/>`,
    `<text x="${insetX + 6}" y="${insetY + 12}" font-family="Inter" font-weight="700" font-size="9" fill="#9eb0c2">OFF-MAP SPLIT</text>`,
  );

  const drawTile = (abbr: string, col: number, row: number) => {
    const rec = data.jurisdictions[abbr];
    const x = gridX + col * (tileW + gapX);
    const y = gridY + row * (tileH + gapY);
    const fill = rec?.fill ?? "#36495c";
    const textColor = rec?.textColor ?? "#f7f0dc";
    const stroke = rec?.overridden ? "#c4a7fb" : "#0b131c";
    const strokeW = rec?.overridden ? "2.2" : "1.2";
    const valStr = rec?.formatted ?? "\u2013";

    parts.push(
      `<rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="4" fill="${fill}" stroke="${stroke}" stroke-width="${strokeW}"/>`,
      `<text x="${x + tileW / 2}" y="${y + 16}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="12.5" fill="${textColor}">${escXml(abbr)}</text>`,
      `<text x="${x + tileW / 2}" y="${y + 31}" text-anchor="middle" font-family="Inter" font-weight="400" font-size="9.5" fill="${textColor}" fill-opacity="0.92">${escXml(valStr)}</text>`,
    );
  };

  for (const [abbr, col, row] of CONUS_TILES) {
    drawTile(abbr, col, row);
  }
  for (const [abbr, col, row] of AKHI_INSET_TILES) {
    drawTile(abbr, col, row);
  }

  // Horizontal lens scale legend bar at bottom of cartogram panel
  const legX = panelX + 18;
  const legY = panelY + panelH - 38;
  const legW = 280;
  const legH = 10;
  const gradId = "lensGrad";
  const stops = data.scale.ramp
    .map((color, idx) => {
      const pct = ((idx / Math.max(1, data.scale.ramp.length - 1)) * 100).toFixed(1);
      return `<stop offset="${pct}%" stop-color="${color}"/>`;
    })
    .join("");

  const [dLo, dHi] = data.scale.domain;
  const midFrac = dLo < 0 && dHi > 0 ? (-dLo) / (dHi - dLo) : 0.5;
  const midX = legX + legW * midFrac;

  parts.push(
    `<defs><linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="0%">${stops}</linearGradient></defs>`,
    `<rect x="${legX}" y="${legY}" width="${legW}" height="${legH}" rx="3" fill="url(#${gradId})" stroke="#0b131c" stroke-width="1"/>`,
    `<text x="${legX}" y="${legY + 24}" font-family="Inter" font-weight="400" font-size="10.5" fill="#b9ab88">${escXml(data.scale.minTick)}</text>`,
    `<text x="${midX.toFixed(1)}" y="${legY + 24}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="10.5" fill="#efe4c6">${escXml(data.scale.midTick)}</text>`,
    `<text x="${legX + legW}" y="${legY + 24}" text-anchor="end" font-family="Inter" font-weight="400" font-size="10.5" fill="#b9ab88">${escXml(data.scale.maxTick)}</text>`,
  );

  const rightNote = data.scale.akHiNote
    ? `${data.scale.akHiNote} \u00b7 Open map for 524 metros`
    : "Open interactive map for 524 metros";
  parts.push(
    `<text x="${panelX + panelW - 18}" y="${legY + 15}" text-anchor="end" font-family="Inter" font-weight="400" font-size="11" fill="#9eb0c2">${escXml(rightNote)}</text>`,
  );

  return parts.join("");
}

/**
 * Render a polished 1200x630 Civ-styled SVG card ready for `@resvg/resvg-wasm` rasterization.
 */
export function renderCardSvg(data: EvaluatedCardData): string {
  const { meta, kpis } = data;
  const headerTitle = truncateText(meta.title, 40);
  const titleFontSize = headerTitle.length > 32 ? 27 : headerTitle.length > 24 ? 31 : 35;

  const isPureFed = meta.fedCount > 0 && meta.regimeA === "Status Quo 2025";
  const leftSub = meta.isSplit
    ? (isPureFed
      ? `State policy overrides vs. ${meta.compareLabel} rules`
      : `Comparing ${meta.regimeA} vs. ${meta.compareLabel}`)
    : (meta.title === "Custom Policy"
      ? "Counterfactual policy simulation"
      : `${meta.regimeA} \u00b7 Counterfactual policy simulation`);
  const leftSubFull = meta.shockLabel ? `${leftSub} \u00b7 ${meta.shockLabel}` : leftSub;

  // 2x2 KPI grid on left column (x = 48..520, y = 186..368)
  const kpiParts: string[] = [];
  const cardW = 230;
  const cardH = 84;
  const kpiGap = 12;
  for (let i = 0; i < 4; i++) {
    const kpi = kpis[i];
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 48 + col * (cardW + kpiGap);
    const y = 186 + row * (cardH + kpiGap);
    const valColor = kpiColor(kpi.tone);
    const hasDiamond = Boolean(kpi.glyph);
    const valSize = kpi.value.length > 9 ? 25 : 29;
    const valX = hasDiamond ? x + 31 : x + 14;

    kpiParts.push(
      `<rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="8" fill="#131e2a" stroke="#c9a45c" stroke-opacity="0.4" stroke-width="1"/>`,
      `<text x="${x + 14}" y="${y + 22}" font-family="Inter" font-weight="700" font-size="10.5" fill="#b9ab88">${escXml(truncateText(kpi.label, 26))}</text>`,
      hasDiamond
        ? `<polygon points="${x + 19},${y + 39} ${x + 25},${y + 46} ${x + 19},${y + 53} ${x + 13},${y + 46}" fill="${valColor}"/>`
        : "",
      `<text x="${valX}" y="${y + 55}" font-family="EB Garamond" font-weight="700" font-size="${valSize}" fill="${valColor}">${escXml(kpi.value)}</text>`,
      `<text x="${x + 14}" y="${y + 73}" font-family="Inter" font-weight="400" font-size="11" fill="#9eb0c2">${escXml(truncateText(kpi.sub, 30))}</text>`,
    );
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<defs>`,
    `<linearGradient id="cardBg" x1="0%" y1="0%" x2="0%" y2="100%">`,
    `<stop offset="0%" stop-color="#162434"/>`,
    `<stop offset="100%" stop-color="#0b131c"/>`,
    `</linearGradient>`,
    `</defs>`,
    `<rect width="${W}" height="${H}" fill="url(#cardBg)"/>`,
    // Crop-safe outer Civ gold frame (28px margin on all four edges)
    `<rect x="28" y="28" width="1144" height="574" rx="10" fill="none" stroke="#c9a45c" stroke-opacity="0.58" stroke-width="1.8"/>`,
    // Sleek 56px top header bar
    `<rect x="29" y="29" width="1142" height="56" rx="9" fill="#111b26"/>`,
    `<line x1="29" y1="85" x2="1171" y2="85" stroke="#c9a45c" stroke-opacity="0.38" stroke-width="1"/>`,
    `<text x="48" y="63" font-family="EB Garamond" font-weight="700" font-size="20" fill="#ecd08e">USACIVICS</text>`,
    renderPills(meta.pills, 174, 46, 980),
    `<text x="1152" y="62" text-anchor="end" font-family="Inter" font-weight="700" font-size="14" fill="#efe4c6">Year ${meta.year} (T${meta.turn})</text>`,
    // Left column title block
    `<text x="48" y="140" font-family="EB Garamond" font-weight="700" font-size="${titleFontSize}" fill="#f7f0dc">${escXml(headerTitle)}</text>`,
    `<text x="48" y="166" font-family="Inter" font-weight="400" font-size="13" fill="#b9ab88">${escXml(truncateText(leftSubFull, 68))}</text>`,
    // Left 2x2 KPI grid + sparkline
    ...kpiParts,
    renderSparkline(data.sparkline),
    // Right 51-jurisdiction cartogram + legend
    renderCartogram(data),
    // Footer bar inside crop-safe border
    `<line x1="48" y1="569" x2="1152" y2="569" stroke="#c9a45c" stroke-opacity="0.25" stroke-width="1"/>`,
    `<text x="48" y="589" font-family="Inter" font-weight="700" font-size="12.5" fill="#ecd08e">${escXml(SIM_BRAND.siteUrl)}</text>`,
    `<text x="1152" y="589" text-anchor="end" font-family="Inter" font-weight="400" font-size="12" fill="#b9ab88">${escXml(SIM_BRAND.shareCredit)}</text>`,
    `</svg>`,
  ].join("");
}
