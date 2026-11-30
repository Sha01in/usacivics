// Canonical production identity, site origin, and zero-backend feedback URL builders
// for USACivics (https://civics.playxtechnologies.com).
//
// Deployment / OG regeneration sequence whenever SITE_ORIGIN or branding changes:
//   1. Update SITE_ORIGIN below (canonical HTTPS origin, no trailing slash, no path).
//   2. Re-capture all 11 1200x630 OG PNGs so baked card footers carry the live host:
//      `node tools/capture_og_cards.js`
//   3. Rebuild static `/s/<slug>/`, `web/about.html`, and `web/index.html` OG tags:
//      `node tools/build_share_pages.js`
//   4. Verify zero drift & valid HTTPS origin:
//      `node tools/build_share_pages.js --check --require-origin`
//
// Core `web/js/app/share.js` `SITE_URL` remains intentionally untouched (`""`).

import { MODEL_VERSION } from "../../sim/types.js";

export const SITE_ORIGIN = "https://civics.playxtechnologies.com";
export const CREATOR_X_HANDLE = "Sha01in";
export const CREATOR_X_URL = "https://x.com/Sha01in";
export const GITHUB_REPO_URL = "https://github.com/Sha01in/usacivics";
export const GITHUB_DISCUSSIONS_URL = "https://github.com/Sha01in/usacivics/discussions";
export const CREATOR_BIO_LINE = "Built by a former Firaxis Civ IV & Civ V and Tesla Autopilot engineer.";

const DEFAULT_PROVENANCE_SUMMARY = "3 cited / 139 calibrated / 55 assumption";
const SIM_HASH_SAFE_RE = /^[0-9a-zA-Z.~!*_-]{1,512}$/;
const MAX_TITLE_LEN = 120;
const MAX_VERSION_LEN = 40;
const MAX_PROV_LEN = 120;
const MAX_BODY_LEN = 1000;
const MAX_ISSUE_URL_LEN = 1800;
const MAX_X_LABEL_LEN = 80;
const X_TCO_URL_LEN = 23;
const MAX_X_TEXT_LEN = 260;
const MAX_X_PROSE_LEN = MAX_X_TEXT_LEN - X_TCO_URL_LEN - 1;

function normalizeSimHash(raw) {
  if (typeof raw !== "string") return "";
  let s = raw.trim();
  if (!s) return "";
  const hashIdx = s.indexOf("#");
  if (hashIdx >= 0) s = s.slice(hashIdx + 1);
  if (s.includes("=")) {
    try {
      const sp = new URLSearchParams(s);
      s = sp.get("sim") || "";
    } catch {
      s = "";
    }
  }
  s = s.trim();
  return SIM_HASH_SAFE_RE.test(s) ? s : "";
}

function cleanSingleLine(str, maxLen) {
  if (typeof str !== "string") return "";
  return str.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

/**
 * Build a prefilled GitHub new-issue URL for model critiques or defect reports,
 * carrying the live scenario URL, MODEL_VERSION, and parameter provenance summary.
 *
 * @param {{ simHash?: string, modelVersion?: string, provenanceSummary?: string, title?: string }} [opts]
 * @returns {string}
 */
export function buildFeedbackIssueUrl({
  simHash = "",
  modelVersion = MODEL_VERSION,
  provenanceSummary = DEFAULT_PROVENANCE_SUMMARY,
  title = "",
} = {}) {
  const cleanHash = normalizeSimHash(simHash);
  const scenarioUrl = cleanHash ? `${SITE_ORIGIN}/#sim=${cleanHash}` : `${SITE_ORIGIN}/`;
  const cleanVer = cleanSingleLine(modelVersion, MAX_VERSION_LEN) || MODEL_VERSION;
  const cleanProv = cleanSingleLine(provenanceSummary, MAX_PROV_LEN) || DEFAULT_PROVENANCE_SUMMARY;
  let cleanTitle = cleanSingleLine(title, MAX_TITLE_LEN)
    || (cleanHash ? `Model critique / issue (${cleanHash.slice(0, 32)})` : "Model critique / issue");

  let body = [
    `Scenario: ${scenarioUrl}`,
    `Model: ${cleanVer}`,
    `Provenance: ${cleanProv}`,
    "",
    "### Critique / What looks off",
    "",
  ].join("\n");

  if (body.length > MAX_BODY_LEN) {
    body = body.slice(0, MAX_BODY_LEN);
  }

  const base = `${GITHUB_REPO_URL}/issues/new`;
  const makeUrl = (t, b) => `${base}?${new URLSearchParams({ title: t, body: b }).toString()}`;
  let url = makeUrl(cleanTitle, body);

  if (url.length > MAX_ISSUE_URL_LEN) {
    while (cleanTitle.length > 24 && url.length > MAX_ISSUE_URL_LEN) {
      cleanTitle = cleanTitle.slice(0, Math.max(24, Math.floor(cleanTitle.length * 0.75)));
      url = makeUrl(cleanTitle, body);
    }
    while (body.length > 64 && url.length > MAX_ISSUE_URL_LEN) {
      body = body.slice(0, Math.max(64, Math.floor(body.length * 0.75)));
      url = makeUrl(cleanTitle, body);
    }
  }

  return url;
}

/**
 * Build an X (Twitter) intent URL mentioning `@Sha01in` with the live scenario URL
 * (or the canonical site root when no valid simulation hash is supplied).
 * Never slices `scenarioUrl`: only surrounding prose is bounded to stay under X's
 * character limit while accounting for X's fixed 23-character t.co URL length.
 *
 * @param {{ simHash?: string, label?: string }} [opts]
 * @returns {string}
 */
export function buildXReplyUrl({ simHash = "", label = "" } = {}) {
  const cleanHash = normalizeSimHash(simHash);
  const scenarioUrl = cleanHash ? `${SITE_ORIGIN}/#sim=${cleanHash}` : `${SITE_ORIGIN}/`;
  const prefix = `@${CREATOR_X_HANDLE}`;
  const cleanLabel = cleanSingleLine(label, MAX_X_LABEL_LEN);

  let prose;
  if (cleanHash) {
    prose = cleanLabel
      ? `${prefix} Testing ${cleanLabel} on USACivics:`
      : `${prefix} Testing a scenario on USACivics:`;
  } else {
    prose = cleanLabel
      ? `${prefix} ${cleanLabel} on USACivics:`
      : `${prefix} Exploring USACivics:`;
  }

  if (prose.length > MAX_X_PROSE_LEN) {
    prose = prose.slice(0, MAX_X_PROSE_LEN).trimEnd();
  }

  const text = `${prose} ${scenarioUrl}`;
  return `https://x.com/intent/tweet?${new URLSearchParams({ text }).toString()}`;
}

/**
 * Build a 1-click X (Twitter) intent URL to share a scenario preview-card link
 * (`/s/<slug>/` or `/c/<token>`) with a concise, honest summary ("stylized sim, not a forecast").
 * Truncates ONLY the prose prefix to `MAX_X_PROSE_LEN` (236 chars) and NEVER slices `url`.
 * Returns `""` when `url` is empty or non-string.
 *
 * @param {{ url?: string, title?: string, year?: number|string|null, isCompare?: boolean }} [opts]
 * @returns {string}
 */
export function buildPostOnXUrl({
  url = "",
  title = "",
  year = null,
  isCompare = false,
} = {}) {
  const cleanUrl = typeof url === "string" ? url.trim() : "";
  if (!cleanUrl) return "";

  const cleanTitle = cleanSingleLine(title, MAX_X_LABEL_LEN);
  const yearNum = typeof year === "number"
    ? year
    : (typeof year === "string" && /^\d{4}$/.test(year.trim()) ? Number(year.trim()) : NaN);
  const cleanYear = Number.isInteger(yearNum) && yearNum >= 1900 && yearNum <= 2200 ? yearNum : null;

  let prose;
  if (cleanTitle) {
    const hasVs = /\bvs\.?\b/i.test(cleanTitle);
    const verb = isCompare && hasVs ? "Comparing" : "Testing";
    const metaParts = [];
    if (isCompare && !hasVs) metaParts.push("split view");
    if (cleanYear !== null) metaParts.push(`Year ${cleanYear}`);
    const meta = metaParts.length > 0 ? ` (${metaParts.join(", ")})` : "";
    prose = `${verb} ${cleanTitle}${meta} in USACivics \u2014 interactive U.S. economic policy simulator (stylized sim, not a forecast):`;
  } else if (cleanYear !== null) {
    prose = `Exploring U.S. economic policy scenarios (Year ${cleanYear}) in USACivics (stylized sim, not a forecast):`;
  } else {
    prose = "Exploring U.S. economic policy scenarios in USACivics (stylized sim, not a forecast):";
  }

  if (prose.length > MAX_X_PROSE_LEN) {
    prose = prose.slice(0, MAX_X_PROSE_LEN).trimEnd();
  }

  const text = `${prose} ${cleanUrl}`;
  return `https://x.com/intent/tweet?${new URLSearchParams({ text }).toString()}`;
}
