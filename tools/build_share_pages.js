#!/usr/bin/env node
// Zero-dependency Node ESM generator for USACiv v1.0 static X/OG share pages,
// zero-JS /about.html, and the marked OG meta block inside web/index.html.
//
// Usage:
//   node tools/build_share_pages.js
//   node tools/build_share_pages.js --check
//   node tools/build_share_pages.js --check --require-origin

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  FLAGSHIP_SCENARIOS,
  SCENARIO_CATEGORIES,
  getScenarioHash,
} from "../web/js/sim/scenarios.js";
import { PARAMS_V3, MODEL_BOOK_DIALS } from "../web/js/sim/params.js";
import { summarizeProvenance } from "../web/js/sim/book.js";
import { MODEL_VERSION } from "../web/js/sim/types.js";
import {
  SITE_ORIGIN,
  CREATOR_X_HANDLE,
  CREATOR_X_URL,
  GITHUB_REPO_URL,
  GITHUB_DISCUSSIONS_URL,
  CREATOR_BIO_LINE,
  buildFeedbackIssueUrl,
  buildXReplyUrl,
} from "../web/js/ext/econSim/site.js";
import { SIM_BRAND, formatOgDescription } from "../web/js/ext/econSim/brand.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");

export const SIM_HASH_RE = /^[0-9a-zA-Z.~!*_-]+$/;
const HTTPS_ORIGIN_RE = /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i;

const OG_META_BEGIN = "  <!-- BEGIN:OG_META -->";
const OG_META_END = "  <!-- END:OG_META -->";

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function normalizeOrigin(origin) {
  if (typeof origin !== "string") return "";
  return origin.trim().replace(/\/+$/, "");
}

function assertCleanOgText(field, text, { requireNotForecast = false } = {}) {
  const s = String(text ?? "");
  if (!s.trim()) {
    throw new Error(`build_share_pages: empty ${field}`);
  }
  if (/\d/.test(s)) {
    throw new Error(`build_share_pages: ${field} must contain zero numeric digits: "${s}"`);
  }
  if (/\bcalibrated\b/i.test(s)) {
    throw new Error(`build_share_pages: ${field} must never use "Calibrated...": "${s}"`);
  }
  if (/karpathy\.ai/i.test(s)) {
    throw new Error(`build_share_pages: ${field} leaked karpathy.ai: "${s}"`);
  }
  if (/atlas of the real economy/i.test(s)) {
    throw new Error(`build_share_pages: ${field} leaked upstream tagline: "${s}"`);
  }
  if (requireNotForecast && !/not a forecast/i.test(s)) {
    throw new Error(`build_share_pages: ${field} must state "not a forecast": "${s}"`);
  }
}

function assertPureLf(label, content) {
  if (content.includes("\r")) {
    throw new Error(`build_share_pages: CR/CRLF detected in ${label}`);
  }
}

export function readOgManifest(repoRoot = REPO_ROOT) {
  const manifestPath = path.join(repoRoot, "web", "og", "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`build_share_pages: missing ${manifestPath} — run node tools/capture_og_cards.js first`);
  }
  const raw = fs.readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(raw);
  if (!manifest || typeof manifest.captureId !== "string" || !/^[0-9a-f]{6,64}$/i.test(manifest.captureId)) {
    throw new Error(`build_share_pages: invalid captureId in ${manifestPath}`);
  }
  if (manifest.modelVersion !== MODEL_VERSION) {
    throw new Error(
      `build_share_pages: manifest modelVersion "${manifest.modelVersion}" !== "${MODEL_VERSION}"`,
    );
  }
  return manifest;
}

/**
 * Render one static `/s/<slug>/index.html` redirect + Open Graph / X card page
 * matching Fable #204 §1's exact template.
 */
export function renderScenarioPage(scenario, { origin = SITE_ORIGIN, captureId }) {
  if (!scenario || !scenario.slug) {
    throw new Error("renderScenarioPage: invalid scenario");
  }
  if (!captureId || !/^[0-9a-zA-Z_-]+$/.test(captureId)) {
    throw new Error(`renderScenarioPage: invalid captureId "${captureId}"`);
  }
  const sim = getScenarioHash(scenario);
  if (!SIM_HASH_RE.test(sim)) {
    throw new Error(`renderScenarioPage: invalid SIM hash "${sim}" for "${scenario.slug}"`);
  }

  const title = scenario.title;
  const desc = formatOgDescription(scenario.ogDesc);
  const alt = `${title} — stylized U.S. macroeconomic policy simulation map, not a forecast.`;

  assertCleanOgText(`${scenario.slug}.title`, title);
  assertCleanOgText(`${scenario.slug}.ogDesc`, desc, { requireNotForecast: true });
  assertCleanOgText(`${scenario.slug}.alt`, alt, { requireNotForecast: true });

  const cleanOrigin = normalizeOrigin(origin);
  const imgUrl = cleanOrigin
    ? `${cleanOrigin}/og/${scenario.slug}.png?v=${captureId}`
    : `/og/${scenario.slug}.png?v=${captureId}`;

  const canonicalLines = cleanOrigin
    ? [
        `<link rel="canonical" href="${escHtml(cleanOrigin)}/s/${escHtml(scenario.slug)}/">`,
      ]
    : [];
  const ogUrlLines = cleanOrigin
    ? [
        `<meta property="og:url" content="${escHtml(cleanOrigin)}/s/${escHtml(scenario.slug)}/">`,
      ]
    : [];

  const lines = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escHtml(title)} | ${escHtml(SIM_BRAND.name)}</title>`,
    `<meta name="description" content="${escHtml(desc)}">`,
    ...canonicalLines,
    '<meta property="og:type" content="website">',
    `<meta property="og:site_name" content="${escHtml(SIM_BRAND.name)}">`,
    ...ogUrlLines,
    `<meta property="og:title" content="${escHtml(title)}">`,
    `<meta property="og:description" content="${escHtml(desc)}">`,
    `<meta property="og:image" content="${escHtml(imgUrl)}">`,
    '<meta property="og:image:type" content="image/png">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${escHtml(alt)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:creator" content="@${escHtml(CREATOR_X_HANDLE)}">`,
    `<meta name="twitter:title" content="${escHtml(title)}">`,
    `<meta name="twitter:description" content="${escHtml(desc)}">`,
    `<meta name="twitter:image" content="${escHtml(imgUrl)}">`,
    `<meta name="twitter:image:alt" content="${escHtml(alt)}">`,
    `<script>location.replace("../../#sim=${sim}");</script>`,
    "<style>body{margin:0;background:#0d1620;color:#efe4c6;font:16px/1.5 Georgia,serif;text-align:center;padding:24px 16px}",
    "main{max-width:960px;margin:0 auto}img{max-width:100%;height:auto;border:1px solid rgba(201,164,92,.45);border-radius:4px}",
    "h1{color:#ecd08e;font-weight:normal;letter-spacing:.04em}a{color:#ecd08e}.credit{color:#b9ab88;font-size:13px;margin-top:24px}</style>",
    "</head>",
    "<body>",
    "<main>",
    `<a href="../../#sim=${sim}"><img src="../../og/${escHtml(scenario.slug)}.png" width="1200" height="630" alt="${escHtml(alt)}"></a>`,
    `<h1>${escHtml(title)}</h1>`,
    `<p>${escHtml(desc)}</p>`,
    `<p><a href="../../#sim=${sim}">Open the interactive scenario &#8594;</a></p>`,
    '<p class="credit">Stylized simulation, not a forecast. Independent fork of Andrej Karpathy&#39;s usaciv (MIT); not affiliated with or endorsed by him.</p>',
    "</main>",
    "</body>",
    "</html>",
    "",
  ];

  const html = lines.join("\n");
  if (/http-equiv\s*=\s*["']?refresh/i.test(html)) {
    throw new Error(`renderScenarioPage: meta refresh is forbidden in ${scenario.slug}`);
  }
  assertPureLf(`web/s/${scenario.slug}/index.html`, html);
  return html;
}

/**
 * Render the marked `<!-- BEGIN:OG_META -->...<!-- END:OG_META -->` block for `web/index.html`.
 */
export function renderIndexOgBlock({ origin = SITE_ORIGIN, captureId }) {
  if (!captureId || !/^[0-9a-zA-Z_-]+$/.test(captureId)) {
    throw new Error(`renderIndexOgBlock: invalid captureId "${captureId}"`);
  }
  const cleanOrigin = normalizeOrigin(origin);
  const ogTitle = `${SIM_BRAND.name} \u2014 U.S. Strategy Map & Policy Sandbox`;
  const ogDesc = formatOgDescription(
    "Explore U.S. public baseline data and simulate counterfactual national fiscal, trade, and state-level policy regimes on the interactive map.",
  );
  const twDesc = formatOgDescription(
    "Explore U.S. public baseline data and simulate counterfactual national and state economic regimes. Independent fork of usaciv (MIT).",
  );
  const imgAlt = `${SIM_BRAND.name} \u2014 stylized U.S. macroeconomic policy simulation map, not a forecast.`;

  assertCleanOgText("index.ogTitle", ogTitle);
  assertCleanOgText("index.ogDesc", ogDesc, { requireNotForecast: true });
  assertCleanOgText("index.twDesc", twDesc, { requireNotForecast: true });
  assertCleanOgText("index.imgAlt", imgAlt, { requireNotForecast: true });

  const imgUrl = cleanOrigin
    ? `${cleanOrigin}/og/default.png?v=${captureId}`
    : `/og/default.png?v=${captureId}`;

  const originLines = cleanOrigin
    ? [
        `  <link rel="canonical" href="${escHtml(cleanOrigin)}/">`,
        '  <meta property="og:type" content="website">',
        `  <meta property="og:site_name" content="${escHtml(SIM_BRAND.name)}">`,
        `  <meta property="og:url" content="${escHtml(cleanOrigin)}/">`,
      ]
    : [
        "  <!-- TODO: set canonical/og:url/og:image via SITE_ORIGIN in web/js/ext/econSim/site.js before public launch -->",
        '  <meta property="og:type" content="website">',
        `  <meta property="og:site_name" content="${escHtml(SIM_BRAND.name)}">`,
      ];

  const lines = [
    OG_META_BEGIN,
    ...originLines,
    `  <meta property="og:title" content="${escHtml(ogTitle)}">`,
    `  <meta property="og:description" content="${escHtml(ogDesc)}">`,
    `  <meta property="og:image" content="${escHtml(imgUrl)}">`,
    '  <meta property="og:image:type" content="image/png">',
    '  <meta property="og:image:width" content="1200">',
    '  <meta property="og:image:height" content="630">',
    `  <meta property="og:image:alt" content="${escHtml(imgAlt)}">`,
    '  <meta name="twitter:card" content="summary_large_image">',
    `  <meta name="twitter:creator" content="@${escHtml(CREATOR_X_HANDLE)}">`,
    `  <meta name="twitter:title" content="${escHtml(ogTitle)}">`,
    `  <meta name="twitter:description" content="${escHtml(twDesc)}">`,
    `  <meta name="twitter:image" content="${escHtml(imgUrl)}">`,
    `  <meta name="twitter:image:alt" content="${escHtml(imgAlt)}">`,
    OG_META_END,
  ];
  return lines.join("\n");
}

/**
 * Patch ONLY the head OG meta region inside `web/index.html`, preserving body & scripts verbatim.
 */
export function patchIndexHtml(existingHtml, opts) {
  const normalized = String(existingHtml).replace(/\r\n/g, "\n");
  const block = renderIndexOgBlock(opts);

  const markedRe = /  <!-- BEGIN:OG_META -->[\s\S]*?  <!-- END:OG_META -->/;
  if (markedRe.test(normalized)) {
    const out = normalized.replace(markedRe, block);
    assertPureLf("web/index.html", out);
    return out;
  }

  const todoRe = /  <!-- TODO: set canonical\/og:url\/og:image[\s\S]*?<meta name="twitter:description"[^>]*>/;
  if (!todoRe.test(normalized)) {
    throw new Error("patchIndexHtml: could not find BEGIN:OG_META marker or initial OG TODO block in web/index.html");
  }
  const out = normalized.replace(todoRe, block);
  assertPureLf("web/index.html", out);
  return out;
}

/**
 * Render crisp zero-JS Civ-styled static `web/about.html` with live `PARAMS_V3` provenance counts
 * and a curated scenarios directory linking to `/s/<slug>/`.
 */
export function renderAboutPage({ origin = SITE_ORIGIN, captureId } = {}) {
  const prov = summarizeProvenance(PARAMS_V3);
  const dialCount = MODEL_BOOK_DIALS.length;
  const provSummary = `${prov.cited} cited / ${prov.calibrated} calibrated / ${prov.assumption} assumption`;
  const feedbackIssueUrl = buildFeedbackIssueUrl({
    modelVersion: MODEL_VERSION,
    provenanceSummary: provSummary,
  });
  const xDiscussUrl = buildXReplyUrl();
  const cleanOrigin = normalizeOrigin(origin);
  const canonicalLine = cleanOrigin
    ? `  <link rel="canonical" href="${escHtml(cleanOrigin)}/about">`
    : "";
  const ogUrlLine = cleanOrigin
    ? `  <meta property="og:url" content="${escHtml(cleanOrigin)}/about">`
    : "";
  const imgUrl = cleanOrigin
    ? `${cleanOrigin}/og/default.png${captureId ? `?v=${captureId}` : ""}`
    : `/og/default.png${captureId ? `?v=${captureId}` : ""}`;
  const desc = formatOgDescription(
    `Methodology, parameter provenance, curated scenarios, and open-source credits for ${SIM_BRAND.name}.`,
  );

  const categorySections = SCENARIO_CATEGORIES.map((cat) => {
    const items = FLAGSHIP_SCENARIOS.filter((s) => s.category === cat);
    const cards = items.map((sc) => {
      const splitBadge = sc.compare ? '<span class="pill pill-split">Split View</span>' : "";
      const fedBadge = sc.requiresRegional ? '<span class="pill pill-fed">Federalism</span>' : "";
      const mirrorNote = sc.pairSlug
        ? `<span class="pill">Paired with <code>/s/${escHtml(sc.pairSlug)}/</code></span>`
        : "";
      return [
        '          <article class="sc-card">',
        '            <div class="sc-top">',
        `              <h4><a href="s/${escHtml(sc.slug)}/">${escHtml(sc.title)}</a></h4>`,
        `              <div class="sc-pills"><span class="pill">Y${sc.turn}</span>${splitBadge}${fedBadge}${mirrorNote}</div>`,
        "            </div>",
        `            <p>${escHtml(sc.thesis)}</p>`,
        `            <div class="sc-foot"><a class="sc-go" href="s/${escHtml(sc.slug)}/">Open <code>/s/${escHtml(sc.slug)}/</code> &#8594;</a></div>`,
        "          </article>",
      ].join("\n");
    }).join("\n");
    return [
      '        <div class="sc-group">',
      `          <h3>${escHtml(cat)}</h3>`,
      '          <div class="sc-grid">',
      cards,
      "          </div>",
      "        </div>",
    ].join("\n");
  }).join("\n");

  const headExtra = [canonicalLine, ogUrlLine].filter(Boolean).join("\n");

  const html = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    `  <title>About | ${escHtml(SIM_BRAND.name)}</title>`,
    `  <meta name="description" content="${escHtml(desc)}">`,
    '  <meta name="theme-color" content="#131e2a">',
    "  <link rel=\"icon\" type=\"image/svg+xml\" href=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Ccircle cx='32' cy='32' r='31' fill='%23120d06'/%3E%3Ccircle cx='32' cy='32' r='29' fill='%23c9a45c'/%3E%3Ccircle cx='32' cy='32' r='24' fill='%232a4d8f'/%3E%3Cpath fill='%23f8f0d8' d='M32 14l4.9 11.3 12.2 1.1-9.3 8.1 2.8 12-10.6-6.4-10.6 6.4 2.8-12-9.3-8.1 12.2-1.1z'/%3E%3C/svg%3E\">",
    ...(headExtra ? [headExtra] : []),
    '  <meta property="og:type" content="website">',
    `  <meta property="og:site_name" content="${escHtml(SIM_BRAND.name)}">`,
    `  <meta property="og:title" content="About ${escHtml(SIM_BRAND.name)}">`,
    `  <meta property="og:description" content="${escHtml(desc)}">`,
    `  <meta property="og:image" content="${escHtml(imgUrl)}">`,
    '  <meta property="og:image:width" content="1200">',
    '  <meta property="og:image:height" content="630">',
    '  <meta name="twitter:card" content="summary_large_image">',
    `  <meta name="twitter:creator" content="@${escHtml(CREATOR_X_HANDLE)}">`,
    `  <meta name="twitter:title" content="About ${escHtml(SIM_BRAND.name)}">`,
    `  <meta name="twitter:description" content="${escHtml(desc)}">`,
    `  <meta name="twitter:image" content="${escHtml(imgUrl)}">`,
    "  <style>",
    "    :root {",
    "      --bg: #0d1620; --panel: #131e2a; --panel-2: #1c2c3d; --ink: #efe4c6; --ink-dim: #b9ab88;",
    "      --gold: #c9a45c; --gold-bright: #ecd08e; --line: rgba(201,164,92,.42);",
    "      --pos: #7dc2b0; --warn: #f0b65a; --fed: #c4a7fb;",
    '      --serif: "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif;',
    '      --sans: -apple-system, "Segoe UI", system-ui, sans-serif;',
    "    }",
    "    * { box-sizing: border-box; }",
    "    html, body { margin: 0; padding: 0; background: var(--bg); color: var(--ink); font: 15px/1.6 var(--sans); }",
    "    a { color: var(--gold-bright); text-decoration: none; }",
    "    a:hover, a:focus-visible { text-decoration: underline; }",
    "    .topbar {",
    "      position: sticky; top: 0; z-index: 10; display: flex; align-items: center; justify-content: space-between; gap: 12px;",
    "      padding: 10px 20px; background: linear-gradient(180deg, #24364a, #131e2a);",
    "      border-bottom: 1px solid var(--gold); box-shadow: 0 4px 16px rgba(0,0,0,.45);",
    "    }",
    "    .brand { display: inline-flex; align-items: center; gap: 10px; font-family: var(--serif); font-weight: bold; letter-spacing: .1em; text-transform: uppercase; color: var(--gold-bright); font-size: 15px; }",
    "    .emblem { display: inline-grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: #2a4d8f; border: 1px solid var(--gold); color: #f8f0d8; font-size: 14px; }",
    "    .nav-cta {",
    "      display: inline-flex; align-items: center; gap: 6px; padding: 6px 14px; border-radius: 4px;",
    "      background: linear-gradient(180deg, #5a4a24, #3a2f15); border: 1px solid var(--gold-bright);",
    "      color: var(--gold-bright); font-family: var(--serif); font-size: 13.5px; letter-spacing: .04em;",
    "    }",
    "    .nav-cta:hover { text-decoration: none; filter: brightness(1.1); }",
    "    main { max-width: 980px; margin: 0 auto; padding: 28px 20px 56px; }",
    "    .hero {",
    "      padding: 24px 26px; border-radius: 6px; border: 1px solid var(--line); border-top: 3px solid var(--gold);",
    "      background: linear-gradient(180deg, var(--panel-2), var(--panel)); margin-bottom: 24px;",
    "    }",
    "    .hero-kicker { font-size: 11px; letter-spacing: .2em; text-transform: uppercase; color: var(--gold); margin-bottom: 6px; }",
    "    .hero h1 { margin: 0 0 10px; font: normal 30px/1.2 var(--serif); color: var(--gold-bright); letter-spacing: .04em; }",
    "    .hero p { margin: 0 0 14px; color: var(--ink); max-width: 78ch; }",
    "    .badge-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }",
    "    .disclaimer-pill { display: inline-block; padding: 3px 10px; border-radius: 4px; border: 1px solid var(--gold); background: rgba(201,164,92,.14); color: var(--gold-bright); font-size: 12px; font-weight: 700; letter-spacing: .04em; }",
    "    .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; margin-bottom: 24px; }",
    "    .card { padding: 20px 22px; border-radius: 6px; border: 1px solid var(--line); background: linear-gradient(180deg, rgba(28,41,56,.92), rgba(16,25,35,.96)); }",
    "    .card h2 { margin: 0 0 10px; font: normal 19px var(--serif); letter-spacing: .08em; text-transform: uppercase; color: var(--gold-bright); border-bottom: 1px solid var(--line); padding-bottom: 6px; }",
    "    .card p { margin: 0 0 10px; color: var(--ink); }",
    "    .card ul { margin: 8px 0 0; padding-left: 20px; color: var(--ink); }",
    "    .card li { margin-bottom: 6px; }",
    "    .prov-strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 14px 0 10px; }",
    "    .prov-box { padding: 10px 12px; border-radius: 5px; border: 1px solid rgba(201,164,92,.32); background: rgba(10,17,25,.65); text-align: center; }",
    "    .prov-num { font: bold 24px/1.1 var(--serif); color: var(--gold-bright); font-variant-numeric: tabular-nums; }",
    "    .prov-lbl { font-size: 11px; text-transform: uppercase; letter-spacing: .12em; color: var(--ink-dim); margin-top: 4px; }",
    "    .prov-cited .prov-num { color: var(--pos); }",
    "    .prov-assump .prov-num { color: var(--warn); }",
    "    .prov-summary { font-size: 13px; color: var(--ink-dim); margin: 8px 0 0; }",
    "    .section { margin-bottom: 26px; }",
    "    .section > h2 { margin: 0 0 14px; font: normal 21px var(--serif); letter-spacing: .08em; text-transform: uppercase; color: var(--gold-bright); border-bottom: 1px solid var(--line); padding-bottom: 6px; }",
    "    .sc-group { margin-bottom: 20px; }",
    "    .sc-group h3 { margin: 0 0 10px; font: normal 14px var(--serif); letter-spacing: .16em; text-transform: uppercase; color: var(--gold); }",
    "    .sc-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }",
    "    .sc-card { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border-radius: 6px; border: 1px solid rgba(201,164,92,.34); background: rgba(16,25,35,.92); }",
    "    .sc-top { display: flex; flex-direction: column; gap: 6px; }",
    "    .sc-card h4 { margin: 0; font: normal 16px/1.3 var(--serif); color: var(--gold-bright); }",
    "    .sc-pills { display: flex; flex-wrap: wrap; gap: 5px; }",
    "    .pill { font-size: 11px; padding: 1px 7px; border-radius: 99px; border: 1px solid rgba(201,164,92,.35); color: var(--ink-dim); background: rgba(0,0,0,.28); }",
    "    .pill-split { border-color: rgba(125,194,176,.5); color: var(--pos); }",
    "    .pill-fed { border-color: rgba(196,167,251,.5); color: var(--fed); }",
    "    .sc-card p { margin: 0; font-size: 13.5px; color: var(--ink-dim); flex: 1; }",
    "    .sc-foot { padding-top: 4px; font-size: 13px; }",
    "    .action-links { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }",
    "    .action-btn { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 4px; border: 1px solid var(--line); background: rgba(10,17,25,.65); color: var(--gold-bright); font-size: 13px; font-weight: 600; }",
    "    .action-btn:hover { text-decoration: none; border-color: var(--gold-bright); background: rgba(201,164,92,.14); }",
    "    code { font-family: Consolas, ui-monospace, monospace; font-size: 12px; color: var(--gold-bright); }",
    "    footer { margin-top: 28px; padding-top: 16px; border-top: 1px solid var(--line); color: var(--ink-dim); font-size: 13px; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; }",
    "    @media (max-width: 720px) {",
    "      .grid-2, .sc-grid { grid-template-columns: 1fr; }",
    "      .prov-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }",
    "      .topbar { padding: 10px 14px; }",
    "      main { padding: 18px 14px 40px; }",
    "      .hero h1 { font-size: 24px; }",
    "    }",
    "  </style>",
    "</head>",
    "<body>",
    '  <header class="topbar">',
    `    <a class="brand" href="./"><span class="emblem" aria-hidden="true">&#9733;</span><span>${escHtml(SIM_BRAND.name)}</span></a>`,
    '    <a class="nav-cta" href="./">Interactive Map &#8594;</a>',
    "  </header>",
    "  <main>",
    '    <section class="hero">',
    `      <div class="hero-kicker">Model Overview &amp; Provenance &middot; ${escHtml(MODEL_VERSION)}</div>`,
    `      <h1>${escHtml(SIM_BRAND.name)}</h1>`,
    "      <p>An interactive 4X-style U.S. strategy map paired with a deterministic, transparent macroeconomic policy simulator. Explore 2025 public baseline datasets in Explore mode, or open Simulate to test national civics, external macro shocks, state-by-state federalism packages, and split-view counterfactual comparisons across 524 U.S. metros and 48 contiguous states + DC mapped, plus off-map AK &amp; HI (50 states + DC total).</p>",
    '      <div class="badge-row">',
    `        <span class="disclaimer-pill">${escHtml(SIM_BRAND.disclaimer)}</span>`,
    '        <a class="nav-cta" href="./">Launch Interactive Map &#8594;</a>',
    "      </div>",
    "    </section>",
    "",
    '    <div class="grid-2">',
    '      <section class="card">',
    "        <h2>What It Is</h2>",
    "        <p>Interactive exploration and simulation run locally in your browser; optional <code>/c/</code> custom social-card links evaluate the shared policy code statelessly on Cloudflare Workers to render a 1200&times;630 preview card (placing policy parameters in the URL path):</p>",
    "        <ul>",
    "          <li><strong>Interactive 2025 Baseline Atlas:</strong> Explore terrain, industry mix, income, demographics, infrastructure, and trade across 524 CBSAs and 48 contiguous states + DC mapped, plus off-map AK &amp; HI.</li>",
    "          <li><strong>Five Policy Civics:</strong> Ownership, Prices, Money, Labour, and Housing institutional regimes.</li>",
    "          <li><strong>Six Fiscal &amp; Trade Levers:</strong> Labor Tax, Corporate Tax, Consumption / VAT, Transfers, Public Investment, and Tariff Rate sliders.</li>",
    "          <li><strong>Exact Attribution &amp; Sensitivity:</strong> Every simulated run provides an 8-channel exact log waterfall, 4-pillar Shapley decomposition, and 28-run one-at-a-time elasticity checks inside the in-app Model Book.</li>",
    "          <li><strong>State Federalism &amp; Split View:</strong> Compare national regimes or symmetric state policy swaps side by side with shareable <code>#sim=</code> links.</li>",
    "        </ul>",
    "      </section>",
    "",
    '      <section class="card">',
    "        <h2>What It Is Not</h2>",
    "        <p>Every simulated figure past 2025 is a <strong>stylized deterministic model simulation, not a forecast</strong> and not official agency data:</p>",
    "        <ul>",
    "          <li><strong>Not an econometric forecast:</strong> Structural parameters are calibrated for transparent comparative statics and directional trade-offs rather than point predictions or confidence intervals.</li>",
    "          <li><strong>Cash-only &#39;Today&#39; metric:</strong> Household purchasing power tracks after-tax cash disposable income and excludes the consumption value of in-kind public services and additional leisure.</li>",
    "          <li><strong>Conserved off-map AK &amp; HI sub-ledger:</strong> Alaska and Hawaii remain read-only off-map states inside a conserved outer ledger (excluding the $159.3B BEA overseas federal residual from civilian shortage incidence).</li>",
    `          <li><strong>No hidden constants:</strong> All ${prov.total} scalars are inspectable in the Model Book, and ${dialCount} key elasticities are user-adjustable via live dials.</li>`,
    "        </ul>",
    "      </section>",
    "    </div>",
    "",
    '    <section class="card section">',
    `      <h2>Live Parameter Provenance (${escHtml(MODEL_VERSION)})</h2>`,
    `      <p>The counts below are stamped directly from the frozen <code>${escHtml(MODEL_VERSION)}</code> registry (<code>web/js/sim/params.js</code>) at build time so documentation cannot drift from the running engine:</p>`,
    '      <div class="prov-strip">',
    `        <div class="prov-box"><div class="prov-num">${prov.total}</div><div class="prov-lbl">Total Scalars</div></div>`,
    `        <div class="prov-box prov-cited"><div class="prov-num">${prov.cited}</div><div class="prov-lbl">Cited</div></div>`,
    `        <div class="prov-box"><div class="prov-num">${prov.calibrated}</div><div class="prov-lbl">Calibrated</div></div>`,
    `        <div class="prov-box prov-assump"><div class="prov-num">${prov.assumption}</div><div class="prov-lbl">Assumption</div></div>`,
    "      </div>",
    `      <p class="prov-summary"><strong>${prov.cited} cited &middot; ${prov.calibrated} calibrated &middot; ${prov.assumption} assumption</strong> across <strong>${prov.total}</strong> registered scalars (plus ${prov.shockProfiles.total} assumption-based external shock profiles). The ${prov.cited} primary-source cited scalars are <code>taylor_pi_indep</code>, <code>taylor_y_indep</code>, and <code>debt_yield_slope</code> (Laubach 2009); overriding any cited dial in the Model Book downgrades its live provenance to <code>custom</code>.</p>`,
    "    </section>",
    "",
    '    <section class="section">',
    "      <h2>Curated Scenarios Directory</h2>",
    "      <p>Each curated permalink below opens directly into its canonical interactive simulation state on the map and carries a dedicated 1200&times;630 X/Open Graph preview card:</p>",
    categorySections,
    "    </section>",
    "",
    '    <div class="grid-2">',
    '      <section class="card">',
    "        <h2>Creator &amp; Open Critique</h2>",
    `        <p>${escHtml(CREATOR_BIO_LINE)}</p>`,
    `        <p>Follow <a href="${escHtml(CREATOR_X_URL)}" target="_blank" rel="noopener noreferrer">@${escHtml(CREATOR_X_HANDLE)}</a> on X or inspect the full open-source code and equations on <a href="${escHtml(GITHUB_REPO_URL)}" target="_blank" rel="noopener noreferrer">GitHub (<code>Sha01in/usacivics</code>)</a>. Every elasticity, shock profile, and threshold rule is public so economists and strategy-game players can challenge assumptions directly.</p>`,
    '        <div class="action-links">',
    `          <a class="action-btn" href="${escHtml(feedbackIssueUrl)}" target="_blank" rel="noopener noreferrer">Critique Model / Report Issue (GitHub) &#8594;</a>`,
    `          <a class="action-btn" href="${escHtml(GITHUB_DISCUSSIONS_URL)}" target="_blank" rel="noopener noreferrer">GitHub Discussions &#8594;</a>`,
    `          <a class="action-btn" href="${escHtml(xDiscussUrl)}" target="_blank" rel="noopener noreferrer">Mention @${escHtml(CREATOR_X_HANDLE)} on X &#8594;</a>`,
    "        </div>",
    "      </section>",
    "",
    '      <section class="card">',
    "        <h2>Privacy &amp; Telemetry</h2>",
    "        <p>Hosted on <strong>Cloudflare Workers</strong> with <strong>no cookies, no accounts, and no client-side analytics SDK</strong>. In Simulate mode on the production origin, the app sends at most four once-per-page-load coarse events (<code>sim_opened</code>, <code>policy_edited</code>, <code>share_copied</code>, <code>feedback_opened</code>) carrying only <code>scenario</code> (curated slug or <code>&quot;custom&quot;</code>), <code>lens</code>, <code>turn</code>, and 4-bit feature flags (never raw custom hashes).</p>",
    "        <p>An ephemeral in-memory per-page-load UUID (<code>page_id</code>) is never stored in cookies or browser storage and is dropped before writes to <strong>Cloudflare Workers Analytics Engine</strong>. When optional server-side <strong>PostHog</strong> forwarding is enabled, those same four coarse events are forwarded, keyed by that per-page-load UUID, with <code>$process_person_profile: false</code>, <code>$geoip_disable: true</code>, and zero IP, User-Agent, or browser header forwarding. Global Privacy Control (<code>navigator.globalPrivacyControl</code> / <code>Sec-GPC: 1</code>) suppresses all telemetry on both client and server.</p>",
    "        <p>Interactive exploration and simulation run locally in your browser; optional <code>/c/</code> custom social-card links evaluate the shared policy code statelessly on Cloudflare Workers to render a 1200&times;630 preview card (placing policy parameters in the URL path).</p>",
    "      </section>",
    "    </div>",
    "",
    '    <section class="card section">',
    "      <h2>Credits &amp; Open-Source Attribution</h2>",
    "      <p><strong>Base Map &amp; Engine Fork:</strong> Independent fork of Andrej Karpathy&#39;s MIT-licensed <code>usaciv</code> base map and visualization shell; not affiliated with or endorsed by him. License terms are preserved in the repository <code>LICENSE</code> file.</p>",
    "      <p><strong>2025 Public Baseline Datasets:</strong> Built from public U.S. government and open geographic sources including the U.S. Census Bureau (ACS), Bureau of Economic Analysis (BEA), Congressional Budget Office (CBO), FHWA/BTS Freight Analysis Framework (FAF5), NOAA, USGS/MRLC, U.S. Energy Information Administration (EIA), and Natural Earth. All post-2025 simulated outputs are generated by the deterministic simulation model and do not represent official agency projections.</p>",
    "    </section>",
    "",
    "    <footer>",
    `      <span>${escHtml(SIM_BRAND.disclaimer)} &middot; ${escHtml(MODEL_VERSION)}</span>`,
    '      <a href="./">&#8592; Return to Interactive Map</a>',
    "    </footer>",
    "  </main>",
    "</body>",
    "</html>",
    "",
  ].join("\n");

  if (/<script\b/i.test(html)) {
    throw new Error("renderAboutPage: web/about.html must contain zero <script> tags");
  }
  if (/karpathy\.ai/i.test(html)) {
    throw new Error("renderAboutPage: web/about.html leaked karpathy.ai");
  }
  assertPureLf("web/about.html", html);
  return html;
}

/**
 * Compute all generated file contents in memory (`relPath -> utf8 LF string`).
 */
export function buildAllOutputs({ repoRoot = REPO_ROOT, origin = SITE_ORIGIN, captureId } = {}) {
  const manifest = captureId ? { captureId } : readOgManifest(repoRoot);
  const resolvedCaptureId = manifest.captureId;
  const outputs = new Map();

  for (const sc of FLAGSHIP_SCENARIOS) {
    const rel = `web/s/${sc.slug}/index.html`;
    outputs.set(rel, renderScenarioPage(sc, { origin, captureId: resolvedCaptureId }));
  }

  outputs.set("web/about.html", renderAboutPage({ origin, captureId: resolvedCaptureId }));

  const indexPath = path.join(repoRoot, "web", "index.html");
  const existingIndex = fs.readFileSync(indexPath, "utf8");
  outputs.set("web/index.html", patchIndexHtml(existingIndex, { origin, captureId: resolvedCaptureId }));

  return outputs;
}

function parseArgs(argv) {
  const opts = { check: false, requireOrigin: false, origin: SITE_ORIGIN };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") opts.check = true;
    else if (a === "--require-origin") opts.requireOrigin = true;
    else if (a === "--origin" && argv[i + 1] !== undefined) opts.origin = argv[++i];
    else if (a === "--help" || a === "-h") {
      console.log("Usage: node tools/build_share_pages.js [--check] [--require-origin] [--origin https://host]");
      process.exit(0);
    }
  }
  return opts;
}

export function validateRequiredOrigin(origin) {
  const clean = normalizeOrigin(origin);
  if (!clean || !clean.startsWith("https://") || !HTTPS_ORIGIN_RE.test(clean)) {
    throw new Error(
      `build_share_pages: --require-origin failed — SITE_ORIGIN must start with "https://" (got "${origin}")`,
    );
  }
  return clean;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.requireOrigin) {
    validateRequiredOrigin(opts.origin);
  }

  const outputs = buildAllOutputs({ repoRoot: REPO_ROOT, origin: opts.origin });

  if (opts.check) {
    const diffs = [];
    for (const [rel, expected] of outputs.entries()) {
      const full = path.join(REPO_ROOT, rel);
      if (!fs.existsSync(full)) {
        diffs.push(`${rel} (missing)`);
        continue;
      }
      const actual = fs.readFileSync(full, "utf8");
      if (actual !== expected) {
        diffs.push(`${rel} (out of date)`);
      }
    }
    if (diffs.length > 0) {
      console.error("[build_share_pages] --check FAILED:\n  - " + diffs.join("\n  - "));
      process.exit(1);
    }
    console.log(`[build_share_pages] --check OK (${outputs.size} files match disk, 0 diffs)`);
    return;
  }

  for (const [rel, content] of outputs.entries()) {
    const full = path.join(REPO_ROOT, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  }
  console.log(`[build_share_pages] Wrote ${outputs.size} files (${FLAGSHIP_SCENARIOS.length} /s/ pages, web/about.html, web/index.html OG block)`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (err) {
    console.error("[build_share_pages] ERROR:", err?.message || err);
    process.exit(1);
  }
}
