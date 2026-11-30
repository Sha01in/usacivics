// `/c/<token>` (HTML + OG metadata) and `/c/<token>/og.png` (edge-cached 1200x630 PNG) handler.
// - Imports shared `cardToken.js` and `web/og/manifest.json` as single sources of truth.
// - Preserves legacy v1/v2 hashes verbatim without upgrading them to v3.
// - Zero sim / zero WASM on HTML, HEAD, curated redirects, cache hits, and rate-limited fallbacks.

import { SIM_BRAND } from "../../web/js/ext/econSim/brand.js";
import {
  SIM_HASH_RE,
  encodeSimTransportToken,
  parseCardRouteToken,
} from "../../web/js/ext/econSim/cardToken.js";
import { CREATOR_X_HANDLE, SITE_ORIGIN } from "../../web/js/ext/econSim/site.js";
import { decodeSimHash, encodeSimHash } from "../../web/js/sim/codec.js";
import { findScenarioByHash } from "../../web/js/sim/scenarios.js";
import ogManifest from "../../web/og/manifest.json" with { type: "json" };
import {
  CARD_BUILD_ID,
  describeCardMeta,
  evaluateCustomCard,
  type CardMeta,
} from "./cardSim.ts";
import { escXml, renderCardSvg } from "./cardSvg.ts";
import { SECURITY_BASE_HEADERS, SECURITY_NO_STORE_HEADERS, type WorkerEnv } from "./env.ts";
import type { RenderPngResult } from "./resvg.ts";

const PROD_ORIGIN = SITE_ORIGIN.trim().replace(/\/+$/, "");
const MAX_CONCURRENT_RENDERS = 2;

let activeRenders = 0;

export interface CardRouteOptions {
  cache?: {
    match(req: Request): Promise<Response | undefined>;
    put(req: Request, res: Response): Promise<void>;
  } | null;
  renderPngFn?: (
    svg: string,
    opts?: { fitTo?: { mode: "width"; value: number } },
  ) => Promise<RenderPngResult>;
  evaluateFn?: typeof evaluateCustomCard;
}

function getDefaultCache(): CardRouteOptions["cache"] {
  try {
    const g = globalThis as unknown as { caches?: { default?: CardRouteOptions["cache"] } };
    return g.caches?.default ?? null;
  } catch {
    return null;
  }
}

function notFoundResponse(): Response {
  return new Response("Not Found\n", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      ...SECURITY_NO_STORE_HEADERS,
    },
  });
}

function redirectResponse(location: string, status: 301 | 302, cacheControl: string): Response {
  return new Response(null, {
    status,
    headers: {
      Location: location,
      "Cache-Control": cacheControl,
      ...SECURITY_BASE_HEADERS,
    },
  });
}

function renderCardHtml(
  canonicalToken: string,
  canonicalHash: string,
  meta: CardMeta,
): string {
  const canonicalUrl = `${PROD_ORIGIN}/c/${canonicalToken}`;
  const imgUrl = `${PROD_ORIGIN}/c/${canonicalToken}/og.png?v=${CARD_BUILD_ID}`;
  const localImgPath = `/c/${canonicalToken}/og.png?v=${CARD_BUILD_ID}`;
  const creatorTag = `@${CREATOR_X_HANDLE}`;

  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    `<title>${escXml(meta.ogTitle)} | ${escXml(SIM_BRAND.name)}</title>`,
    `<meta name="description" content="${escXml(meta.ogDesc)}">`,
    `<link rel="canonical" href="${escXml(canonicalUrl)}">`,
    '<meta property="og:type" content="website">',
    `<meta property="og:site_name" content="${escXml(SIM_BRAND.name)}">`,
    `<meta property="og:url" content="${escXml(canonicalUrl)}">`,
    `<meta property="og:title" content="${escXml(meta.ogTitle)}">`,
    `<meta property="og:description" content="${escXml(meta.ogDesc)}">`,
    `<meta property="og:image" content="${escXml(imgUrl)}">`,
    '<meta property="og:image:type" content="image/png">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${escXml(meta.ogAlt)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:creator" content="${escXml(creatorTag)}">`,
    `<meta name="twitter:title" content="${escXml(meta.ogTitle)}">`,
    `<meta name="twitter:description" content="${escXml(meta.ogDesc)}">`,
    `<meta name="twitter:image" content="${escXml(imgUrl)}">`,
    `<meta name="twitter:image:alt" content="${escXml(meta.ogAlt)}">`,
    `<script>location.replace("/#sim=${canonicalHash}");</script>`,
    "<style>body{margin:0;background:#0d1620;color:#efe4c6;font:16px/1.5 Georgia,serif;text-align:center;padding:24px 16px}",
    "main{max-width:960px;margin:0 auto}img{max-width:100%;height:auto;border:1px solid rgba(201,164,92,.45);border-radius:6px}",
    "h1{color:#ecd08e;font-weight:normal;letter-spacing:.03em}a{color:#ecd08e}.credit{color:#b9ab88;font-size:13px;margin-top:24px}</style>",
    "</head>",
    "<body>",
    "<main>",
    `<a href="/#sim=${canonicalHash}"><img src="${escXml(localImgPath)}" width="1200" height="630" alt="${escXml(meta.ogAlt)}"></a>`,
    `<h1>${escXml(meta.title)}</h1>`,
    `<p>${escXml(meta.ogDesc)}</p>`,
    `<p><a href="/#sim=${canonicalHash}">Open the interactive simulation &#8594;</a></p>`,
    '<p class="credit">Stylized simulation, not a forecast. Independent fork of Andrej Karpathy&#39;s usaciv (MIT); not affiliated with or endorsed by him.</p>',
    "</main>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

function parseCardPath(pathname: string): {
  kind: "html" | "png";
  segment: string;
  hasTrailingSlash: boolean;
} | null {
  if (!pathname.startsWith("/c/")) return null;
  const rest = pathname.slice(3);
  if (!rest) return null;

  if (rest.endsWith("/og.png")) {
    const seg = rest.slice(0, -"/og.png".length);
    if (!seg || seg.includes("/")) return null;
    return { kind: "png", segment: seg, hasTrailingSlash: false };
  }

  if (rest.endsWith("/")) {
    const seg = rest.slice(0, -1);
    if (!seg || seg.includes("/")) return null;
    return { kind: "html", segment: seg, hasTrailingSlash: true };
  }

  if (rest.includes("/")) return null;
  return { kind: "html", segment: rest, hasTrailingSlash: false };
}

async function checkPngRateLimits(request: Request, env: WorkerEnv): Promise<boolean> {
  // Fail-closed: missing binding, denial, or limiter failure falls back cleanly to /og/default.png.
  if (!env.OG_RL_CALLER || !env.OG_RL_COLO) return false;
  try {
    const callerKey = request.headers.get("cf-connecting-ip")?.trim() || "anon";
    const callerRes = await env.OG_RL_CALLER.limit({ key: callerKey });
    if (!callerRes?.success) return false;
    const coloRes = await env.OG_RL_COLO.limit({ key: "png-miss" });
    if (!coloRes?.success) return false;
    return true;
  } catch {
    return false;
  }
}

export async function handleCardRequest(
  request: Request,
  env: WorkerEnv,
  ctx: Pick<ExecutionContext, "waitUntil">,
  opts: CardRouteOptions = {},
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, {
      status: 405,
      headers: {
        Allow: "GET, HEAD",
        ...SECURITY_NO_STORE_HEADERS,
      },
    });
  }

  const url = new URL(request.url);
  const route = parseCardPath(url.pathname);
  if (!route) {
    return notFoundResponse();
  }

  const parsedToken = parseCardRouteToken(route.segment);
  if (!parsedToken) {
    return notFoundResponse();
  }

  const decoded = decodeSimHash(parsedToken.simHash);
  if (!decoded) {
    return notFoundResponse();
  }

  // Preserve validated legacy v1/v2 replay strings verbatim; canonicalize v3 via encodeSimHash.
  let canonicalHash: string;
  try {
    canonicalHash = (decoded.isV1Legacy || decoded.isV2Legacy)
      ? parsedToken.simHash
      : encodeSimHash(decoded);
  } catch {
    return notFoundResponse();
  }

  if (!SIM_HASH_RE.test(canonicalHash)) {
    return notFoundResponse();
  }

  const canonicalToken = encodeSimTransportToken(canonicalHash);
  if (!canonicalToken) {
    return notFoundResponse();
  }

  // Curated flagship shortcut: redirect HTML -> /s/<slug>/ and PNG -> /og/<slug>.png?v=<captureId>.
  const curated = findScenarioByHash(canonicalHash);
  if (curated) {
    if (route.kind === "html") {
      return redirectResponse(`/s/${curated.slug}/`, 302, "public, max-age=3600");
    }
    const captureId = ogManifest.captureId;
    return redirectResponse(
      `/og/${curated.slug}.png?v=${captureId}`,
      302,
      "public, max-age=3600",
    );
  }

  const isCanonicalToken = parsedToken.wasEncoded && parsedToken.encoded === canonicalToken;

  // --- HTML route (/c/<token>) ---
  if (route.kind === "html") {
    if (!isCanonicalToken || route.hasTrailingSlash) {
      return redirectResponse(`/c/${canonicalToken}`, 301, "public, max-age=3600");
    }
    const meta = describeCardMeta(decoded);
    const headers = {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      ...SECURITY_BASE_HEADERS,
    };
    if (request.method === "HEAD") {
      return new Response(null, { status: 200, headers });
    }
    const html = renderCardHtml(canonicalToken, canonicalHash, meta);
    return new Response(html, { status: 200, headers });
  }

  // --- PNG route (/c/<token>/og.png) ---
  if (!isCanonicalToken) {
    return redirectResponse(
      `/c/${canonicalToken}/og.png?v=${CARD_BUILD_ID}`,
      301,
      "public, max-age=3600",
    );
  }

  if (url.searchParams.get("v") !== CARD_BUILD_ID) {
    return redirectResponse(
      `/c/${canonicalToken}/og.png?v=${CARD_BUILD_ID}`,
      302,
      "no-store",
    );
  }

  const pngHeaders = {
    "Content-Type": "image/png",
    "Cache-Control": "public, max-age=604800, immutable",
    ...SECURITY_BASE_HEADERS,
  };

  // HEAD checks succeed without running simulation or initializing WASM.
  if (request.method === "HEAD") {
    return new Response(null, { status: 200, headers: pngHeaders });
  }

  const cache = opts.cache !== undefined ? opts.cache : getDefaultCache();
  const cacheKey = new Request(`${PROD_ORIGIN}/c/${canonicalToken}/og.png?v=${CARD_BUILD_ID}`, {
    method: "GET",
  });

  if (cache) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        return hit;
      }
    } catch {
      // Fall through to miss path if Cache API lookup fails.
    }
  }

  const fallbackDefaultPng = () => redirectResponse("/og/default.png", 302, "no-store");

  const withinRateLimit = await checkPngRateLimits(request, env);
  if (!withinRateLimit) {
    return fallbackDefaultPng();
  }

  // Synchronous check-and-increment after the final pre-render await (prevents TOCTOU burst bypass).
  if (activeRenders >= MAX_CONCURRENT_RENDERS) {
    return fallbackDefaultPng();
  }

  activeRenders += 1;
  try {
    const evaluateFn = opts.evaluateFn ?? evaluateCustomCard;
    const renderPngFn = opts.renderPngFn ?? (await import("./resvg.ts")).renderSvgToPng;
    const cardData = evaluateFn(decoded);
    const svg = renderCardSvg(cardData);
    const rendered = await renderPngFn(svg, { fitTo: { mode: "width", value: 1200 } });

    const response = new Response(rendered.png, {
      status: 200,
      headers: pngHeaders,
    });

    if (cache) {
      try {
        ctx.waitUntil(
          cache.put(cacheKey, response.clone()).catch(() => {}),
        );
      } catch {
        // Ignore cache write errors.
      }
    }

    return response;
  } catch {
    return fallbackDefaultPng();
  } finally {
    activeRenders = Math.max(0, activeRenders - 1);
  }
}
