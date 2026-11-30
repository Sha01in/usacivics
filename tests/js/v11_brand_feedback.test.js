import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MODEL_VERSION } from "../../web/js/sim/types.js";
import { PARAMS_V3, PRESETS, FEDERALISM_SCENARIOS, withOverrides } from "../../web/js/sim/params.js";
import { encodeSimHash, decodeSimHash } from "../../web/js/sim/codec.js";
import { FLAGSHIP_SCENARIOS } from "../../web/js/sim/scenarios.js";
import {
  SITE_ORIGIN,
  CREATOR_X_HANDLE,
  CREATOR_X_URL,
  GITHUB_REPO_URL,
  GITHUB_DISCUSSIONS_URL,
  CREATOR_BIO_LINE,
  buildFeedbackIssueUrl,
  buildXReplyUrl,
  buildPostOnXUrl,
} from "../../web/js/ext/econSim/site.js";
import { encodeSimTransportToken } from "../../web/js/ext/econSim/cardToken.js";
import { SIM_BRAND } from "../../web/js/ext/econSim/brand.js";
import { buildDefaultOgPlaque } from "../../web/js/ext/econSim/ogCard.js";
import { createRobustnessPanel } from "../../web/js/ext/econSim/robustness.js";
import { renderAboutPage, validateRequiredOrigin } from "../../tools/build_share_pages.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");

// ---------------------------------------------------------------------------
// 1. Canonical Identity, Brand, and Feedback URL Builders (site.js & brand.js)
// ---------------------------------------------------------------------------
test("v1.1 Brand & Identity: site.js constants, SIM_BRAND USACivics rebrand, and Karpathy attribution preserved", () => {
  assert.equal(SITE_ORIGIN, "https://civics.playxtechnologies.com");
  assert.equal(CREATOR_X_HANDLE, "Sha01in");
  assert.equal(CREATOR_X_URL, "https://x.com/Sha01in");
  assert.equal(GITHUB_REPO_URL, "https://github.com/Sha01in/usacivics");
  assert.equal(GITHUB_DISCUSSIONS_URL, "https://github.com/Sha01in/usacivics/discussions");
  assert.equal(
    CREATOR_BIO_LINE,
    "Built by a former Firaxis Civ IV & Civ V and Tesla Autopilot engineer.",
  );

  assert.equal(SIM_BRAND.name, "USACivics");
  assert.equal(SIM_BRAND.productName, "USACivics");
  assert.equal(SIM_BRAND.siteUrl, "civics.playxtechnologies.com");
  assert.ok(SIM_BRAND.shareCredit.length <= 46, `shareCredit must stay <= 46 chars (got ${SIM_BRAND.shareCredit.length})`);
  assert.ok(
    SIM_BRAND.creditLine.includes(
      "Independent fork of Andrej Karpathy's usaciv (MIT); not affiliated with or endorsed by him.",
    ),
    "SIM_BRAND.creditLine must preserve Karpathy independent-fork attribution verbatim",
  );

  const defaultPlaque = buildDefaultOgPlaque();
  assert.equal(defaultPlaque.title, "USACivics");
  assert.equal(defaultPlaque.kicker, "INTERACTIVE U.S. STRATEGY MAP");
});

test("v1.1 Feedback Helpers: buildFeedbackIssueUrl and buildXReplyUrl encode live scenario, enforce safety & length caps", () => {
  // Prefilled GitHub issue with live hash, MODEL_VERSION, and provenance summary
  const url = buildFeedbackIssueUrl({
    simHash: "#sim=3.fm.10*nd",
    modelVersion: MODEL_VERSION,
    provenanceSummary: "3 cited / 139 calibrated / 55 assumption",
    title: "Check Free Market vs Nordic Y10",
  });
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, "https://github.com/Sha01in/usacivics/issues/new");
  assert.equal(parsed.searchParams.get("title"), "Check Free Market vs Nordic Y10");
  const body = parsed.searchParams.get("body") || "";
  assert.ok(body.includes("https://civics.playxtechnologies.com/#sim=3.fm.10*nd"));
  assert.ok(body.includes(`Model: ${MODEL_VERSION}`));
  assert.ok(body.includes("Provenance: 3 cited / 139 calibrated / 55 assumption"));

  // Accepts bare hash, multi-param hash, and strips unsafe characters
  const multiParamUrl = new URL(buildFeedbackIssueUrl({ simHash: "#lens=sim-shortage&sim=3.c.01001ik5e73.4.sh-en2*sq" }));
  assert.ok(
    multiParamUrl.searchParams.get("body").includes("https://civics.playxtechnologies.com/#sim=3.c.01001ik5e73.4.sh-en2*sq"),
  );
  const unsafeUrl = new URL(buildFeedbackIssueUrl({ simHash: "<script>alert(1)</script>" }));
  assert.equal(unsafeUrl.searchParams.get("body").includes("<script>"), false);
  assert.ok(unsafeUrl.searchParams.get("body").includes("Scenario: https://civics.playxtechnologies.com/\n"));

  // Default arguments still include MODEL_VERSION and default provenance
  const defUrl = new URL(buildFeedbackIssueUrl());
  assert.ok(defUrl.searchParams.get("body").includes(`Model: ${MODEL_VERSION}`));
  assert.ok(defUrl.searchParams.get("body").includes("3 cited / 139 calibrated / 55 assumption"));

  // Adversarial long multi-byte inputs stay safely capped
  const huge = buildFeedbackIssueUrl({
    simHash: "3.nd.10",
    title: "\u{1F680}".repeat(500),
    provenanceSummary: "\u{1F4CA}".repeat(500),
  });
  assert.ok(huge.length <= 1800, `issue URL must stay capped <= 1800 chars (got ${huge.length})`);

  // buildXReplyUrl: empty/invalid hash opens X intent pointing to canonical site root (Fable S8)
  for (const input of [undefined, { simHash: "" }, { simHash: "bad hash with spaces!" }]) {
    const emptyIntent = new URL(buildXReplyUrl(input));
    assert.equal(emptyIntent.origin + emptyIntent.pathname, "https://x.com/intent/tweet");
    const txt = emptyIntent.searchParams.get("text") || "";
    assert.ok(txt.includes("@Sha01in"));
    assert.ok(txt.includes("https://civics.playxtechnologies.com/"));
    assert.equal(txt.includes("#sim="), false);
  }

  // buildXReplyUrl: valid hash builds clean X intent mentioning @Sha01in + live URL
  const xIntent = buildXReplyUrl({ simHash: "3.fm.10*nd", label: "Free Market vs. Nordic" });
  const xParsed = new URL(xIntent);
  assert.equal(xParsed.origin + xParsed.pathname, "https://x.com/intent/tweet");
  const xText = xParsed.searchParams.get("text") || "";
  assert.ok(xText.includes("@Sha01in"));
  assert.ok(xText.includes("Free Market vs. Nordic"));
  assert.ok(xText.includes("https://civics.playxtechnologies.com/#sim=3.fm.10*nd"));

  // Astra #5: 223+ char multi-reform hash is NEVER truncated/sliced in buildXReplyUrl
  const basePol = PRESETS.status_quo.policy;
  const multiSchedule = [];
  for (let t = 0; t <= 16; t++) {
    multiSchedule.push({
      turn: t,
      policy: {
        ...basePol,
        labor_tax: Number((0.15 + t * 0.02).toFixed(2)),
        corp_tax: Number((0.12 + (t % 5) * 0.04).toFixed(2)),
        tariff_rate: Number((0.02 + (t % 4) * 0.05).toFixed(2)),
      },
    });
  }
  const longHash = encodeSimHash({
    schedule: multiSchedule,
    turn: 20,
    lens: "migration",
    rules: { debt_yield_slope: 0.04 },
    shock: { id: "energy_shock", onset: 2 },
    stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
    comparePreset: "uniform",
  });
  assert.ok(longHash.length >= 223, `expected >= 223 char multi-reform hash (got ${longHash.length})`);
  const longXIntent = new URL(
    buildXReplyUrl({
      simHash: longHash,
      label: "Long Custom Multi-Reform Federalism Scenario Label ".repeat(8),
    }),
  );
  const longXText = longXIntent.searchParams.get("text") || "";
  const expectedLongUrl = `https://civics.playxtechnologies.com/#sim=${longHash}`;
  assert.ok(longXText.includes("@Sha01in"), "long X intent must mention @Sha01in");
  assert.ok(longXText.endsWith(expectedLongUrl), "long X intent must preserve the full #sim= URL verbatim without truncation");
  const prosePart = longXText.slice(0, longXText.length - expectedLongUrl.length).trim();
  assert.ok(prosePart.length <= 236, `prose portion must stay <= 236 chars for X t.co 23-char URL budget (got ${prosePart.length})`);
  const extractedHash = longXText.slice(longXText.indexOf("#sim=") + 5);
  assert.equal(extractedHash, longHash);
  assert.ok(decodeSimHash(extractedHash), "extracted long hash from X intent must decode cleanly");

  // buildPostOnXUrl: empty/non-string URL returns ""
  for (const badUrl of [undefined, "", "   ", null, 42, {}]) {
    assert.equal(buildPostOnXUrl({ url: badUrl, title: "Tariff Wall", year: 2035 }), "");
  }
  assert.equal(buildPostOnXUrl(), "");

  // buildPostOnXUrl: curated single-regime & split-view scenarios carry honest "not a forecast" copy
  const curatedSingleUrl = `${SITE_ORIGIN}/s/tariff-wall/`;
  const postSingle = new URL(
    buildPostOnXUrl({
      url: curatedSingleUrl,
      title: "Universal Tariff Wall & Retaliation",
      year: 2035,
      isCompare: false,
    }),
  );
  assert.equal(postSingle.origin + postSingle.pathname, "https://x.com/intent/tweet");
  const singleText = postSingle.searchParams.get("text") || "";
  assert.ok(singleText.includes("Testing Universal Tariff Wall & Retaliation (Year 2035)"));
  assert.match(singleText, /stylized sim, not a forecast/i);
  assert.ok(singleText.endsWith(curatedSingleUrl));

  const curatedCmpUrl = `${SITE_ORIGIN}/s/free-market-vs-nordic/`;
  const postCmp = new URL(
    buildPostOnXUrl({
      url: curatedCmpUrl,
      title: "Free Market vs. Nordic Social Democracy",
      year: 2035,
      isCompare: true,
    }),
  );
  const cmpText = postCmp.searchParams.get("text") || "";
  assert.ok(cmpText.includes("Comparing Free Market vs. Nordic Social Democracy (Year 2035)"));
  assert.match(cmpText, /not a forecast/i);
  assert.ok(cmpText.endsWith(curatedCmpUrl));

  // buildPostOnXUrl: fallback when title/year omitted
  const postFallback = new URL(buildPostOnXUrl({ url: `${SITE_ORIGIN}/` }));
  const fallbackText = postFallback.searchParams.get("text") || "";
  assert.ok(fallbackText.startsWith("Exploring U.S. economic policy scenarios in USACivics (stylized sim, not a forecast): "));
  assert.ok(fallbackText.endsWith(`${SITE_ORIGIN}/`));

  // buildPostOnXUrl: custom long /c/<token> URL is NEVER truncated; prose capped <= 236 chars
  const longCardTok = encodeSimTransportToken(longHash);
  assert.ok(longCardTok && longCardTok.length >= 220);
  const longCardUrl = `${SITE_ORIGIN}/c/${longCardTok}`;
  const postLong = new URL(
    buildPostOnXUrl({
      url: longCardUrl,
      title: "Long Custom Multi-Reform Federalism Scenario Title ".repeat(8),
      year: 2045,
      isCompare: true,
    }),
  );
  const postLongText = postLong.searchParams.get("text") || "";
  assert.ok(postLongText.endsWith(longCardUrl), "buildPostOnXUrl must NEVER truncate or slice the card URL");
  const postLongProse = postLongText.slice(0, postLongText.length - longCardUrl.length).trim();
  assert.ok(postLongProse.length <= 236, `buildPostOnXUrl prose must stay <= 236 chars (got ${postLongProse.length})`);
  assert.match(postLongProse, /not a forecast/i, "buildPostOnXUrl must preserve 'not a forecast' disclaimer even on long titles");
});

// ---------------------------------------------------------------------------
// 2. Generated Pages: twitter:creator, /about canonical, bio, privacy, zero-JS
// ---------------------------------------------------------------------------
test("v1.1 Generated Pages: web/index.html, web/about.html, and all /s/<slug>/ carry @Sha01in, USACivics, and /about canonical", () => {
  // Tightened HTTPS_ORIGIN_RE rejects paths after host
  assert.throws(() => validateRequiredOrigin("https://civics.playxtechnologies.com/subpath"), /https:\/\//);
  assert.equal(
    validateRequiredOrigin("https://civics.playxtechnologies.com/"),
    "https://civics.playxtechnologies.com",
  );

  // web/index.html
  const indexHtml = fs.readFileSync(path.join(ROOT, "web", "index.html"), "utf8");
  assert.ok(indexHtml.includes("<title>USACivics — Interactive U.S. Economic Strategy Map</title>"));
  assert.ok(indexHtml.includes('<link rel="canonical" href="https://civics.playxtechnologies.com/">'));
  assert.ok(indexHtml.includes('<meta property="og:site_name" content="USACivics">'));
  assert.ok(indexHtml.includes('<meta name="twitter:creator" content="@Sha01in">'));
  assert.equal(indexHtml.includes("USACiv Economic Simulator"), false, "web/index.html must not contain old brand name");

  // web/about.html
  const aboutHtml = fs.readFileSync(path.join(ROOT, "web", "about.html"), "utf8");
  assert.equal(/<script\b/i.test(aboutHtml), false, "web/about.html must remain strictly zero-JS");
  assert.ok(aboutHtml.includes('<link rel="canonical" href="https://civics.playxtechnologies.com/about">'));
  assert.ok(aboutHtml.includes('<meta property="og:url" content="https://civics.playxtechnologies.com/about">'));
  assert.equal(aboutHtml.includes("https://civics.playxtechnologies.com/about.html"), false, "canonical/og:url must use /about, not /about.html");
  assert.ok(aboutHtml.includes('<meta name="twitter:creator" content="@Sha01in">'));
  assert.ok(aboutHtml.includes("<span>USACivics</span>"));
  assert.ok(aboutHtml.includes("Built by a former Firaxis Civ IV &amp; Civ V and Tesla Autopilot engineer."));
  assert.ok(aboutHtml.includes('href="https://x.com/Sha01in"'));
  assert.ok(aboutHtml.includes('href="https://github.com/Sha01in/usacivics"'));
  assert.ok(aboutHtml.includes('href="https://github.com/Sha01in/usacivics/discussions"'));
  assert.ok(aboutHtml.includes("GitHub Discussions"));
  assert.ok(aboutHtml.includes("https://github.com/Sha01in/usacivics/issues/new?"));
  assert.ok(aboutHtml.includes("Critique Model / Report Issue (GitHub)"));
  assert.ok(aboutHtml.includes('href="https://x.com/intent/tweet?'));
  assert.ok(aboutHtml.includes("Mention @Sha01in on X"));
  assert.ok(aboutHtml.includes("Privacy &amp; Telemetry"));
  assert.equal(/zero-backend/i.test(aboutHtml), false, "B2: about.html must not claim 'zero-backend'");
  assert.ok(aboutHtml.includes("Cloudflare Workers"), "B2: disclose Cloudflare Workers hosting");
  assert.ok(aboutHtml.includes("Cloudflare Workers Analytics Engine"), "B2: disclose Analytics Engine");
  assert.ok(aboutHtml.includes("PostHog"), "B2: disclose optional PostHog forwarding");
  assert.ok(aboutHtml.includes("$process_person_profile: false") && aboutHtml.includes("$geoip_disable: true"));
  for (const ev of ["sim_opened", "policy_edited", "share_copied", "feedback_opened", "page_id"]) {
    assert.ok(aboutHtml.includes(`<code>${ev}</code>`), `B2: about.html must name ${ev}`);
  }
  assert.ok(aboutHtml.includes("no cookies, no accounts, and no client-side analytics SDK"));
  assert.ok(aboutHtml.includes("<code>/c/</code>"), "B2: disclose stateless /c/ URL-path rendering");
  assert.ok(aboutHtml.includes("Sec-GPC") && aboutHtml.includes("navigator.globalPrivacyControl"));
  assert.equal(aboutHtml.includes("USACiv Economic Simulator"), false, "web/about.html must not contain old brand name");
  // v1.1 post-launch polish: human-readable v1.1 in hero kicker & footer, Parameter Set v3 heading, PARAMS_V3 kept in technical provenance
  const heroKickerMatch = aboutHtml.match(/<div class="hero-kicker">([^<]+)<\/div>/);
  assert.ok(heroKickerMatch, "web/about.html must render hero-kicker");
  assert.equal(heroKickerMatch[1], "Model Overview &amp; Provenance &middot; v1.1");
  assert.equal(heroKickerMatch[1].includes("PARAMS_V3"), false, "hero kicker must not expose raw PARAMS_V3");
  assert.ok(aboutHtml.includes("<h2>Live Parameter Provenance (Parameter Set v3)</h2>"));
  assert.ok(
    aboutHtml.includes("stamped directly from the frozen <code>PARAMS_V3</code> registry (<code>web/js/sim/params.js</code>)"),
    "technical provenance paragraph must retain PARAMS_V3",
  );
  const footerMatch = aboutHtml.match(/<footer>[\s\S]*?<span>([^<]+)<\/span>/);
  assert.ok(footerMatch, "web/about.html must render footer span");
  assert.equal(footerMatch[1], "SIMULATION \u2014 not a forecast &middot; USACivics v1.1");
  assert.equal(footerMatch[1].includes("PARAMS_V3"), false, "footer must not expose raw PARAMS_V3");

  // Empty origin fixture omits canonical & og:url cleanly
  const localAbout = renderAboutPage({ origin: "", captureId: "abcdef1234" });
  assert.equal(localAbout.includes('rel="canonical"'), false);
  assert.equal(localAbout.includes('property="og:url"'), false);
  assert.ok(localAbout.includes('<meta name="twitter:creator" content="@Sha01in">'));

  // All 10 /s/<slug>/index.html pages
  for (const sc of FLAGSHIP_SCENARIOS) {
    const html = fs.readFileSync(path.join(ROOT, "web", "s", sc.slug, "index.html"), "utf8");
    assert.ok(html.includes(`<title>${sc.title.replace(/&/g, "&amp;")} | USACivics</title>`), `${sc.slug} title`);
    assert.ok(html.includes('<meta property="og:site_name" content="USACivics">'), `${sc.slug} og:site_name`);
    assert.ok(html.includes('<meta name="twitter:creator" content="@Sha01in">'), `${sc.slug} twitter:creator`);
    assert.ok(
      html.includes(`<link rel="canonical" href="https://civics.playxtechnologies.com/s/${sc.slug}/">`),
      `${sc.slug} canonical`,
    );
    assert.ok(
      html.includes(`<meta property="og:image" content="https://civics.playxtechnologies.com/og/${sc.slug}.png?v=`),
      `${sc.slug} og:image`,
    );
  }
});

// ---------------------------------------------------------------------------
// 3. Model Book Footer Feedback Links (robustness.js) & Pure LF Hygiene
// ---------------------------------------------------------------------------
test("v1.1 Model Book Footer: robustness.js renders live prefilled GitHub + @Sha01in links and updates on custom rules", () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;

  function makeMiniEl(tag) {
    let html = "";
    return {
      tagName: tag.toUpperCase(),
      className: "",
      _attrs: new Map(),
      get innerHTML() { return html; },
      set innerHTML(v) { html = String(v); },
      setAttribute(k, v) { this._attrs.set(k, String(v)); },
      getAttribute(k) { return this._attrs.get(k) ?? null; },
      addEventListener() {},
      removeEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      remove() {},
    };
  }

  globalThis.document = { createElement: (tag) => makeMiniEl(tag) };
  globalThis.window = {
    __app: {
      state: {
        simHash: "3.nd.10",
        simView: { presetLabel: "Nordic Model" },
      },
    },
  };
  globalThis.location = { hash: "#sim=3.nd.10" };

  try {
    const panel = createRobustnessPanel();
    panel.render(null, { params: PARAMS_V3 });

    const html1 = panel.el.innerHTML;
    assert.ok(html1.includes('data-feedback-github'), "renders GitHub critique link");
    assert.ok(html1.includes('data-feedback-x'), "renders X mention link");
    assert.ok(html1.includes('target="_blank" rel="noopener noreferrer"'), "external feedback links open safely in new tab");
    assert.ok(html1.includes("Critique / Report Issue"));
    assert.ok(html1.includes("Mention @Sha01in"));

    const ghMatch1 = html1.match(/href="([^"]+)"[^>]*data-feedback-github/);
    const xMatch1 = html1.match(/href="([^"]+)"[^>]*data-feedback-x/);
    assert.ok(ghMatch1 && xMatch1);

    const decode = (s) => s.replace(/&amp;/g, "&");
    const gh1 = new URL(decode(ghMatch1[1]));
    const x1 = new URL(decode(xMatch1[1]));
    assert.ok(gh1.searchParams.get("body").includes("https://civics.playxtechnologies.com/#sim=3.nd.10"));
    assert.ok(gh1.searchParams.get("body").includes("3 cited / 139 calibrated / 55 assumption"));
    assert.ok(x1.searchParams.get("text").includes("@Sha01in"));
    assert.ok(x1.searchParams.get("text").includes("https://civics.playxtechnologies.com/#sim=3.nd.10"));

    // Override a cited dial -> live provenance updates to 2 cited / 139 calibrated / 55 assumption / 1 custom
    globalThis.window.__app.state.simHash = "3.nd.10!dy4";
    const customParams = withOverrides({ debt_yield_slope: 0.040 }, PARAMS_V3);
    panel.render(null, { params: customParams });
    const html2 = panel.el.innerHTML;
    const ghMatch2 = html2.match(/href="([^"]+)"[^>]*data-feedback-github/);
    const gh2 = new URL(decode(ghMatch2[1]));
    assert.ok(gh2.searchParams.get("body").includes("https://civics.playxtechnologies.com/#sim=3.nd.10!dy4"));
    assert.ok(gh2.searchParams.get("body").includes("2 cited / 139 calibrated / 55 assumption / 1 custom"));

    panel.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
  }

  // Wave 3B hygiene: robots.txt, .dockerignore, .gitignore, README.md
  const robotsTxt = fs.readFileSync(path.join(ROOT, "web", "robots.txt"), "utf8");
  assert.match(robotsTxt, /^User-agent:\s*\*/m);
  assert.match(robotsTxt, /^Allow:\s*\/$/m);
  assert.match(robotsTxt, /^Allow:\s*\/c\/$/m);
  assert.match(robotsTxt, /^Disallow:\s*\/dev\/$/m);
  assert.match(robotsTxt, /^Disallow:\s*\/api\/$/m);

  const dockerignore = fs.readFileSync(path.join(ROOT, ".dockerignore"), "utf8");
  assert.match(dockerignore, /^web\/dev$/m, "S6: .dockerignore must exclude web/dev");
  assert.match(dockerignore, /^worker$/m, "S6: .dockerignore must exclude worker");

  const gitignore = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
  assert.match(gitignore, /^worker\/\.dev\.vars$/m, "S5: .gitignore must exclude worker/.dev.vars");
  assert.match(gitignore, /^\.dev\.vars$/m, "S5: .gitignore must exclude .dev.vars");
  assert.match(gitignore, /^\.env$/m, "S5: .gitignore must exclude .env");

  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  assert.ok(readme.includes("USACivics"), "S7: README must name USACivics");
  assert.ok(readme.includes("https://civics.playxtechnologies.com"), "S7: README must link live USACivics origin");
  assert.ok(readme.includes("Andrej Karpathy"), "S7: README must attribute Andrej Karpathy's MIT usaciv");
  assert.equal(readme.includes("karpathy.ai/usaciv"), false, "S7: README must not point live site to karpathy.ai/usaciv");

  // Pure LF (0 CRLF) check across all Wave 1 + 3B modified/generated files
  const wave1Files = [
    "web/js/ext/econSim/site.js",
    "web/js/ext/econSim/brand.js",
    "web/js/ext/econSim/ogCard.js",
    "web/js/ext/econSim/index.js",
    "web/js/ext/econSim/robustness.js",
    "web/js/ext/econSim/session.js",
    "tools/build_share_pages.js",
    "docker/nginx.conf",
    ".dockerignore",
    ".gitignore",
    "README.md",
    "web/robots.txt",
    "web/index.html",
    "web/about.html",
    "web/dev/og.html",
    "web/og/manifest.json",
    "tests/js/v11_brand_feedback.test.js",
    ...FLAGSHIP_SCENARIOS.map((sc) => `web/s/${sc.slug}/index.html`),
  ];
  for (const rel of wave1Files) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    assert.equal(buf.includes(0x0d), false, `${rel} must use pure LF (0 CRLF)`);
  }
});
