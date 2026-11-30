import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { encodeSimTransportToken } from "../../web/js/ext/econSim/cardToken.js";
import { SITE_ORIGIN } from "../../web/js/ext/econSim/site.js";
import { decodeSimHash, encodeSimHash } from "../../web/js/sim/codec.js";
import { FEDERALISM_SCENARIOS, PRESETS } from "../../web/js/sim/params.js";
import { FLAGSHIP_SCENARIOS } from "../../web/js/sim/scenarios.js";
import { MODEL_VERSION } from "../../web/js/sim/types.js";
import ogManifest from "../../web/og/manifest.json" with { type: "json" };

import { handleCardRequest } from "../src/cardRoute.ts";
import { CARD_BUILD_ID, evaluateCustomCard } from "../src/cardSim.ts";
import { renderCardSvg } from "../src/cardSvg.ts";
import workerEntry from "../src/index.ts";
import { handleStatsRequest, POSTHOG_TIMEOUT_MS, resolvePostHogEndpoint } from "../src/stats.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_ROOT = path.resolve(__dirname, "..");

// Initialize real resvg-wasm once for Node route tests using the exact same bundled fonts.
const wasmBytes = fs.readFileSync(
  path.join(WORKER_ROOT, "node_modules", "@resvg", "resvg-wasm", "index_bg.wasm"),
);
const fontBuffers = [
  new Uint8Array(fs.readFileSync(path.join(WORKER_ROOT, "src", "fonts", "EBGaramond-Bold.ttf.bin"))),
  new Uint8Array(fs.readFileSync(path.join(WORKER_ROOT, "src", "fonts", "Inter-Regular.ttf.bin"))),
  new Uint8Array(fs.readFileSync(path.join(WORKER_ROOT, "src", "fonts", "Inter-Bold.ttf.bin"))),
];
await initWasm(wasmBytes);

async function nodeRenderSvgToPng(svg) {
  const t0 = performance.now();
  let r = null;
  let img = null;
  try {
    r = new Resvg(svg, {
      fitTo: { mode: "width", value: 1200 },
      font: {
        fontBuffers,
        defaultFontFamily: "Inter",
        sansSerifFamily: "Inter",
        serifFamily: "EB Garamond",
      },
    });
    img = r.render();
    const width = img.width;
    const height = img.height;
    const png = new Uint8Array(img.asPng());
    const ms = performance.now() - t0;
    return { png, width, height, initMs: 0, renderMs: ms, totalMs: ms };
  } finally {
    if (img) img.free();
    if (r) r.free();
  }
}

function makeCtx() {
  const pending = [];
  return {
    waitUntil(p) {
      pending.push(Promise.resolve(p));
    },
    async flush() {
      await Promise.all(pending);
    },
    pending,
  };
}

function makeMemoryCache() {
  const store = new Map();
  return {
    store,
    async match(req) {
      const hit = store.get(req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      store.set(req.url, res.clone());
    },
  };
}

function makeBaseEnv(overrides = {}) {
  const aeWrites = [];
  return {
    aeWrites,
    env: {
      ASSETS: {
        fetch: async (req) => new Response(`ASSET:${new URL(req.url).pathname}`, { status: 200 }),
      },
      STATS: {
        writeDataPoint(dp) {
          aeWrites.push(dp);
        },
      },
      OG_RL_CALLER: { limit: async () => ({ success: true }) },
      OG_RL_COLO: { limit: async () => ({ success: true }) },
      STATS_RL: { limit: async () => ({ success: true }) },
      ...overrides,
    },
  };
}

function parsePngIhdr(bytes) {
  assert.equal(bytes[0], 0x89);
  assert.equal(bytes[1], 0x50);
  assert.equal(bytes[2], 0x4e);
  assert.equal(bytes[3], 0x47);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: dv.getUint32(16), height: dv.getUint32(20) };
}

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";

test("/dev, /dev/*, /DEV/*, /%64ev/*, and /api/health honor defense-in-depth and security headers", async () => {
  const { env } = makeBaseEnv();
  const ctx = makeCtx();

  for (const p of [
    "/dev",
    "/dev/",
    "/dev/og.html",
    "/dev/trailer/storyboard.js",
    "/DEV/x",
    "/%64ev/x",
    "/%44%45%56/trailer/storyboard.js",
    "/dev%2fog.html",
  ]) {
    const res = await workerEntry.fetch(new Request(`${SITE_ORIGIN}${p}`), env, ctx);
    assert.equal(res.status, 404, `Expected 404 for ${p}`);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.equal(res.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
  }

  const health = await workerEntry.fetch(new Request(`${SITE_ORIGIN}/api/health`), env, ctx);
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.equal(health.headers.get("x-frame-options"), "DENY");
  assert.equal(health.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
  const json = await health.json();
  assert.equal(json.ok, true);
  assert.equal(json.modelVersion, MODEL_VERSION);
  assert.equal(json.cardBuildId, CARD_BUILD_ID);
  assert.equal(json.slimBaselineStates, 49);
  assert.equal(json.slimBaselineUnits, 50);
});

test("/c/<token> rejects invalid tokens, unknown dials, and non-GET/HEAD methods", async () => {
  const { env } = makeBaseEnv();
  const ctx = makeCtx();

  const postRes = await handleCardRequest(
    new Request(`${SITE_ORIGIN}/c/h3-dcm-d15`, { method: "POST" }),
    env,
    ctx,
  );
  assert.equal(postRes.status, 405);
  assert.equal(postRes.headers.get("allow"), "GET, HEAD");
  assert.equal(postRes.headers.get("cache-control"), "no-store");

  for (const badPath of [
    "/c",
    "/c/",
    "/c/h",
    "/c/h3-dsq-d10-",
    "/c/3.sq.10!co5",
    "/c/h3-dsq-d10-rco5",
    "/c/h3-dcm-d15/unknown.png",
    "/c/h3-dcm-d15/extra/og.png",
  ]) {
    const res = await handleCardRequest(new Request(`${SITE_ORIGIN}${badPath}`), env, ctx);
    assert.equal(res.status, 404, `Expected 404 for ${badPath}`);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  }
});

test("/c/<token> curated flagship shortcuts redirect HTML to /s/<slug>/ and PNG to /og/<slug>.png?v=<captureId> via relative Location", async () => {
  const { env } = makeBaseEnv();
  const ctx = makeCtx();
  const flagship = FLAGSHIP_SCENARIOS[0]; // free-market-vs-nordic
  const tok = encodeSimTransportToken(flagship.hash);

  const htmlRes = await handleCardRequest(
    new Request(`${SITE_ORIGIN}/c/${tok}`),
    env,
    ctx,
  );
  assert.equal(htmlRes.status, 302);
  assert.equal(htmlRes.headers.get("location"), `/s/${flagship.slug}/`);
  assert.equal(htmlRes.headers.get("cache-control"), "public, max-age=3600");

  const pngRes = await handleCardRequest(
    new Request(`${SITE_ORIGIN}/c/${tok}/og.png`),
    env,
    ctx,
  );
  assert.equal(pngRes.status, 302);
  assert.equal(
    pngRes.headers.get("location"),
    `/og/${flagship.slug}.png?v=${ogManifest.captureId}`,
  );
  assert.equal(pngRes.headers.get("cache-control"), "public, max-age=3600");
});

test("/c/<token> canonicalizes raw hashes, trailing slashes, and unversioned PNG requests with relative Location", async () => {
  const { env } = makeBaseEnv();
  const ctx = makeCtx();
  const rawHash = "3.cm.15.sh";
  const canonicalToken = encodeSimTransportToken(rawHash);

  const rawHtml = await handleCardRequest(new Request(`${SITE_ORIGIN}/c/${rawHash}`), env, ctx);
  assert.equal(rawHtml.status, 301);
  assert.equal(rawHtml.headers.get("location"), `/c/${canonicalToken}`);

  const slashHtml = await handleCardRequest(new Request(`${SITE_ORIGIN}/c/${canonicalToken}/`), env, ctx);
  assert.equal(slashHtml.status, 301);
  assert.equal(slashHtml.headers.get("location"), `/c/${canonicalToken}`);

  const rawPng = await handleCardRequest(new Request(`${SITE_ORIGIN}/c/${rawHash}/og.png`), env, ctx);
  assert.equal(rawPng.status, 301);
  assert.equal(
    rawPng.headers.get("location"),
    `/c/${canonicalToken}/og.png?v=${CARD_BUILD_ID}`,
  );

  const unversionedPng = await handleCardRequest(
    new Request(`${SITE_ORIGIN}/c/${canonicalToken}/og.png`),
    env,
    ctx,
  );
  assert.equal(unversionedPng.status, 302);
  assert.equal(
    unversionedPng.headers.get("location"),
    `/c/${canonicalToken}/og.png?v=${CARD_BUILD_ID}`,
  );
  assert.equal(unversionedPng.headers.get("cache-control"), "no-store");

  const wrongVerPng = await handleCardRequest(
    new Request(`${SITE_ORIGIN}/c/${canonicalToken}/og.png?v=stale`),
    env,
    ctx,
  );
  assert.equal(wrongVerPng.status, 302);
  assert.equal(
    wrongVerPng.headers.get("location"),
    `/c/${canonicalToken}/og.png?v=${CARD_BUILD_ID}`,
  );
});

test("/c/<token> HTML emits full OG/Twitter metadata with zero sim/WASM and preserves v1/v2 legacy hashes", async () => {
  const { env } = makeBaseEnv();
  const ctx = makeCtx();
  let evalCalls = 0;
  let renderCalls = 0;
  const spies = {
    evaluateFn: () => {
      evalCalls += 1;
      throw new Error("evaluateFn must not run on HTML");
    },
    renderPngFn: async () => {
      renderCalls += 1;
      throw new Error("renderPngFn must not run on HTML");
    },
  };

  for (const hash of ["1.fm.10", "2.nd.10.gr!dy5*fm", "3.cm.15.sh!ls5"]) {
    const tok = encodeSimTransportToken(hash);
    const res = await handleCardRequest(new Request(`${SITE_ORIGIN}/c/${tok}`), env, ctx, spies);
    assert.equal(res.status, 200, `Expected 200 HTML for ${hash}`);
    assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(res.headers.get("cache-control"), "public, max-age=3600");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");

    const html = await res.text();
    assert.ok(html.includes('<meta name="robots" content="noindex, nofollow">'), "HTML must include noindex, nofollow");
    assert.ok(html.includes(`location.replace("/#sim=${hash}");`), `Legacy/v3 hash preserved for ${hash}`);
    assert.equal(/http-equiv\s*=\s*["']?refresh/i.test(html), false, "No meta refresh allowed");
    assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image">'));
    assert.ok(html.includes('<meta name="twitter:creator" content="@Sha01in">'));
    assert.ok(html.includes(`<link rel="canonical" href="${SITE_ORIGIN}/c/${tok}">`));
    assert.ok(html.includes(`<meta property="og:image" content="${SITE_ORIGIN}/c/${tok}/og.png?v=${CARD_BUILD_ID}">`));
    assert.match(html, /Stylized simulation, not a forecast/i);
    assert.match(html, /Karpathy/);
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.equal(res.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");

    const headRes = await handleCardRequest(
      new Request(`${SITE_ORIGIN}/c/${tok}`, { method: "HEAD" }),
      env,
      ctx,
      spies,
    );
    assert.equal(headRes.status, 200);
    assert.equal(await headRes.text(), "");
  }

  assert.equal(evalCalls, 0);
  assert.equal(renderCalls, 0);
});

test("/c/<token>/og.png supports HEAD no-raster, renders distinct 1200x630 PNGs, caches hits, and falls back on rate limits", async () => {
  const { env } = makeBaseEnv();
  const cache = makeMemoryCache();
  let renderCount = 0;

  const countingRender = async (svg) => {
    renderCount += 1;
    return nodeRenderSvgToPng(svg);
  };

  const hashA = encodeSimHash({
    presetId: "command_economy",
    turn: 12,
    lens: "shortage",
    rules: { debt_yield_slope: 0.05 },
  });
  const tokA = encodeSimTransportToken(hashA);
  const pngUrlA = `${SITE_ORIGIN}/c/${tokA}/og.png?v=${CARD_BUILD_ID}`;

  // 1. HEAD must NOT invoke simulation or WASM.
  const ctxHead = makeCtx();
  const headRes = await handleCardRequest(
    new Request(pngUrlA, { method: "HEAD" }),
    env,
    ctxHead,
    { cache, renderPngFn: countingRender },
  );
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get("content-type"), "image/png");
  assert.equal(headRes.headers.get("cache-control"), "public, max-age=604800, immutable");
  assert.equal(renderCount, 0);

  // 2. First GET renders 1200x630 PNG and populates cache via ctx.waitUntil.
  const ctxMiss = makeCtx();
  const missRes = await handleCardRequest(
    new Request(pngUrlA),
    env,
    ctxMiss,
    { cache, renderPngFn: countingRender },
  );
  await ctxMiss.flush();
  assert.equal(missRes.status, 200);
  assert.equal(missRes.headers.get("content-type"), "image/png");
  assert.equal(missRes.headers.get("cache-control"), "public, max-age=604800, immutable");
  const bytesA = new Uint8Array(await missRes.arrayBuffer());
  assert.deepEqual(parsePngIhdr(bytesA), { width: 1200, height: 630 });
  assert.equal(renderCount, 1);
  assert.equal(cache.store.size, 1);

  // 3. Second GET is served from cache with ZERO new renders.
  const ctxHit = makeCtx();
  const hitRes = await handleCardRequest(
    new Request(pngUrlA),
    env,
    ctxHit,
    { cache, renderPngFn: countingRender },
  );
  assert.equal(hitRes.status, 200);
  const hitBytes = new Uint8Array(await hitRes.arrayBuffer());
  assert.equal(hitBytes.byteLength, bytesA.byteLength);
  assert.equal(renderCount, 1);

  // 4. Different scenario produces a visually distinct 1200x630 PNG (incl. trade_exposure AK/HI no FAF5).
  const hashB = encodeSimHash({
    presetId: "tariff_wall",
    turn: 12,
    lens: "trade_exposure",
    shock: { id: "supply_chain", onsetTurn: 2 },
  });
  const tokB = encodeSimTransportToken(hashB);
  const ctxB = makeCtx();
  const resB = await handleCardRequest(
    new Request(`${SITE_ORIGIN}/c/${tokB}/og.png?v=${CARD_BUILD_ID}`),
    env,
    ctxB,
    { cache, renderPngFn: countingRender },
  );
  await ctxB.flush();
  assert.equal(resB.status, 200);
  const bytesB = new Uint8Array(await resB.arrayBuffer());
  assert.deepEqual(parsePngIhdr(bytesB), { width: 1200, height: 630 });
  assert.notEqual(Buffer.compare(bytesA, bytesB), 0, "Distinct policies must produce distinct PNG bytes");
  assert.equal(renderCount, 2);

  // 5. Rate-limit denials (caller, colo, missing bindings, and limiter exception) all fail-closed 302 -> /og/default.png without WASM.
  const hashC = encodeSimHash({ presetId: "nordic_model", turn: 8, lens: "growth" });
  const tokC = encodeSimTransportToken(hashC);
  const pngUrlC = `${SITE_ORIGIN}/c/${tokC}/og.png?v=${CARD_BUILD_ID}`;

  const callerDenied = makeBaseEnv({ OG_RL_CALLER: { limit: async () => ({ success: false }) } }).env;
  const rCaller = await handleCardRequest(new Request(pngUrlC), callerDenied, makeCtx(), {
    cache: makeMemoryCache(),
    renderPngFn: countingRender,
  });
  assert.equal(rCaller.status, 302);
  assert.equal(rCaller.headers.get("location"), "/og/default.png");
  assert.equal(rCaller.headers.get("cache-control"), "no-store");

  let coloKeySeen = null;
  const coloDenied = makeBaseEnv({
    OG_RL_COLO: {
      limit: async ({ key }) => {
        coloKeySeen = key;
        return { success: false };
      },
    },
  }).env;
  const rColo = await handleCardRequest(new Request(pngUrlC), coloDenied, makeCtx(), {
    cache: makeMemoryCache(),
    renderPngFn: countingRender,
  });
  assert.equal(rColo.status, 302);
  assert.equal(coloKeySeen, "png-miss");
  assert.equal(rColo.headers.get("location"), "/og/default.png");

  const rlThrows = makeBaseEnv({
    OG_RL_CALLER: {
      limit: async () => {
        throw new Error("limiter outage");
      },
    },
  }).env;
  const rThrow = await handleCardRequest(new Request(pngUrlC), rlThrows, makeCtx(), {
    cache: makeMemoryCache(),
    renderPngFn: countingRender,
  });
  assert.equal(rThrow.status, 302);
  assert.equal(rThrow.headers.get("location"), "/og/default.png");

  // Missing OG_RL_CALLER or OG_RL_COLO bindings must fail closed (302 /og/default.png, no-store).
  for (const missingOverride of [{ OG_RL_CALLER: undefined }, { OG_RL_COLO: undefined }]) {
    const missingEnv = makeBaseEnv(missingOverride).env;
    const rMissing = await handleCardRequest(new Request(pngUrlC), missingEnv, makeCtx(), {
      cache: makeMemoryCache(),
      renderPngFn: countingRender,
    });
    assert.equal(rMissing.status, 302);
    assert.equal(rMissing.headers.get("location"), "/og/default.png");
    assert.equal(rMissing.headers.get("cache-control"), "no-store");
  }
  assert.equal(renderCount, 2, "Rate-limited, missing, or failed limiters must NEVER run WASM");
});

test("/c/<token>/og.png enforces MAX_CONCURRENT_RENDERS=2 across a 3-miss concurrent burst without TOCTOU", async () => {
  // All 3 misses pass rate-limit concurrently via an async barrier, then race into render.
  let rlCount = 0;
  let releaseRl;
  const rlGate = new Promise((resolve) => {
    releaseRl = resolve;
  });
  const env = makeBaseEnv({
    OG_RL_CALLER: {
      limit: async () => {
        rlCount += 1;
        if (rlCount === 3) releaseRl();
        await rlGate;
        return { success: true };
      },
    },
  }).env;

  let admittedRenders = 0;
  let releaseRender;
  const renderGate = new Promise((resolve) => {
    releaseRender = resolve;
  });
  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const gatedRender = async () => {
    admittedRenders += 1;
    await renderGate;
    return { png: fakePng, width: 1200, height: 630, initMs: 0, renderMs: 1, totalMs: 1 };
  };

  const hashes = [
    encodeSimHash({ presetId: "nordic_model", turn: 6, lens: "growth" }),
    encodeSimHash({ presetId: "nordic_model", turn: 7, lens: "growth" }),
    encodeSimHash({ presetId: "nordic_model", turn: 8, lens: "growth" }),
  ];
  const promises = hashes.map((h) => {
    const tok = encodeSimTransportToken(h);
    return handleCardRequest(
      new Request(`${SITE_ORIGIN}/c/${tok}/og.png?v=${CARD_BUILD_ID}`),
      env,
      makeCtx(),
      { cache: makeMemoryCache(), renderPngFn: gatedRender },
    );
  });

  // Yield microtasks so all 3 pass rlGate and enter the synchronous concurrency guard.
  await rlGate;
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(admittedRenders, 2, "Exactly 2 concurrent misses may enter rendering");
  releaseRender();

  const responses = await Promise.all(promises);
  const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 200, 302]);
  const fallback = responses.find((r) => r.status === 302);
  assert.equal(fallback.headers.get("location"), "/og/default.png");
  assert.equal(fallback.headers.get("cache-control"), "no-store");
});

test("POST /api/stats enforces method, GPC, Origin, Content-Type, 1 KiB cap, schema, RL, AE, and PostHog isolation", async () => {
  const validBody = {
    v: 1,
    event: "sim_opened",
    page_id: VALID_UUID,
    scenario: "three-state-contrast",
    lens: "migration",
    turn: 10,
    features: 6,
  };

  const makeReq = (body, headers = {}, url = `${SITE_ORIGIN}/api/stats`, method = "POST") =>
    new Request(url, {
      method,
      headers: {
        Origin: SITE_ORIGIN,
        "Content-Type": "application/json",
        ...headers,
      },
      body: method === "POST" && body !== undefined
        ? (typeof body === "string" ? body : JSON.stringify(body))
        : undefined,
    });

  // 1. Non-POST -> 405
  const { env: e0 } = makeBaseEnv();
  const rMethod = await handleStatsRequest(makeReq(undefined, {}, `${SITE_ORIGIN}/api/stats`, "GET"), e0, makeCtx());
  assert.equal(rMethod.status, 405);
  assert.equal(rMethod.headers.get("allow"), "POST");

  // 2. Sec-GPC: 1 -> 204, zero AE writes, zero PostHog fetches
  let phCalled = 0;
  const { env: eGpc, aeWrites: aeGpc } = makeBaseEnv({ POSTHOG_API_KEY: "phc_test_key" });
  const ctxGpc = makeCtx();
  const rGpc = await handleStatsRequest(
    makeReq(validBody, { "Sec-GPC": "1" }),
    eGpc,
    ctxGpc,
    {
      fetchFn: async () => {
        phCalled += 1;
        return new Response("ok");
      },
    },
  );
  await ctxGpc.flush();
  assert.equal(rGpc.status, 204);
  assert.equal(rGpc.headers.get("cache-control"), "no-store");
  assert.equal(aeGpc.length, 0);
  assert.equal(phCalled, 0);

  // 3. Foreign or "null" Origin -> 403; localhost Origin allowed only on local host
  const { env: eOrig } = makeBaseEnv();
  const rBadOrig = await handleStatsRequest(makeReq(validBody, { Origin: "https://evil.example" }), eOrig, makeCtx());
  assert.equal(rBadOrig.status, 403);
  const rNullOrig = await handleStatsRequest(makeReq(validBody, { Origin: "null" }), eOrig, makeCtx());
  assert.equal(rNullOrig.status, 403);
  const rLocalOnProd = await handleStatsRequest(
    makeReq(validBody, { Origin: "http://127.0.0.1:8788" }, `${SITE_ORIGIN}/api/stats`),
    eOrig,
    makeCtx(),
  );
  assert.equal(rLocalOnProd.status, 403);
  const rLocalOnLocal = await handleStatsRequest(
    makeReq(validBody, { Origin: "http://127.0.0.1:8788" }, "http://127.0.0.1:8788/api/stats"),
    eOrig,
    makeCtx(),
  );
  assert.equal(rLocalOnLocal.status, 204);

  // 4. Non-JSON Content-Type -> 415
  const rCt = await handleStatsRequest(makeReq(validBody, { "Content-Type": "text/plain" }), eOrig, makeCtx());
  assert.equal(rCt.status, 415);

  // 5. > 1024-byte streaming payload -> 413
  const bigBody = JSON.stringify({ ...validBody, pad: "x".repeat(1200) });
  const rBig = await handleStatsRequest(makeReq(bigBody), eOrig, makeCtx());
  assert.equal(rBig.status, 413);

  // 6. Schema violations -> 400
  for (const bad of [
    "{not json",
    { ...validBody, v: 2 },
    { ...validBody, event: "unknown_event" },
    { ...validBody, page_id: "not-a-uuid" },
    { ...validBody, scenario: "not-a-real-slug" },
    { ...validBody, lens: "trade_exposure" }, // client sends "trade"
    { ...validBody, turn: 21 },
    { ...validBody, features: 16 },
    { ...validBody, simHash: "3.sq.10" }, // extra unexpected field rejected!
  ]) {
    const rBad = await handleStatsRequest(makeReq(bad), eOrig, makeCtx());
    assert.equal(rBad.status, 400, `Expected 400 for ${JSON.stringify(bad)}`);
  }

  // 7. Rate limit denial, missing binding, or throwing limiter -> fail-closed 429 BEFORE body read
  for (const rlEnvOverride of [
    { STATS_RL: { limit: async () => ({ success: false }) } },
    { STATS_RL: undefined },
    { STATS_RL: { limit: async () => { throw new Error("rl down"); } } },
  ]) {
    let bodyRead = false;
    const trackedStream = new ReadableStream(
      {
        pull(controller) {
          bodyRead = true;
          controller.enqueue(new TextEncoder().encode(JSON.stringify(validBody)));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const req = new Request(`${SITE_ORIGIN}/api/stats`, {
      method: "POST",
      headers: { Origin: SITE_ORIGIN, "Content-Type": "application/json" },
      body: trackedStream,
      duplex: "half",
    });
    const { env: eRl, aeWrites: aeRl } = makeBaseEnv(rlEnvOverride);
    const rRl = await handleStatsRequest(req, eRl, makeCtx());
    assert.equal(rRl.status, 429);
    assert.equal(bodyRead, false, "STATS_RL must reject BEFORE reading request body");
    assert.equal(req.bodyUsed, false, "Request body must remain unread on 429");
    assert.equal(aeRl.length, 0);

    // Even an oversized (>1024 B) payload gets 429 (not 413) because STATS_RL runs before body read.
    const rBigRl = await handleStatsRequest(makeReq(bigBody), eRl, makeCtx());
    assert.equal(rBigRl.status, 429);
  }

  // 7b. Invalid POSTHOG_HOST is strictly rejected/ignored (no SSRF fetch), valid PostHog hosts accepted
  assert.equal(resolvePostHogEndpoint(undefined), "https://us.i.posthog.com/i/v0/e/");
  assert.equal(resolvePostHogEndpoint("https://eu.i.posthog.com/"), "https://eu.i.posthog.com/i/v0/e/");
  assert.equal(resolvePostHogEndpoint("https://posthog.com"), "https://posthog.com/i/v0/e/");
  for (const badHost of [
    "http://us.i.posthog.com",
    "https://evil.example",
    "https://evilposthog.com",
    "https://posthog.com.evil.example",
    "https://us.i.posthog.com@evil.example",
    "https://us.i.posthog.com/custom-path",
    "not-a-url",
  ]) {
    assert.equal(resolvePostHogEndpoint(badHost), null, `Expected invalid PostHog host: ${badHost}`);
    let badPhCalled = 0;
    const { env: eBadPh, aeWrites: aeBadPh } = makeBaseEnv({
      POSTHOG_API_KEY: "phc_test_key",
      POSTHOG_HOST: badHost,
    });
    const ctxBadPh = makeCtx();
    const rBadPh = await handleStatsRequest(makeReq(validBody), eBadPh, ctxBadPh, {
      fetchFn: async () => {
        badPhCalled += 1;
        return new Response("ok");
      },
    });
    await ctxBadPh.flush();
    assert.equal(rBadPh.status, 204);
    assert.equal(aeBadPh.length, 1);
    assert.equal(badPhCalled, 0, `Invalid POSTHOG_HOST (${badHost}) must never trigger fetch`);
  }

  // 8. Valid payload -> AE point (no page_id!) + mocked PostHog forwarding with fixed non-PII UA & zero forwarded PII headers
  const phCalls = [];
  const phResBodies = [];
  const okLogs = [];
  const origLog = console.log;
  console.log = (...args) => okLogs.push(args);
  const { env: eOk, aeWrites: aeOk } = makeBaseEnv({
    POSTHOG_API_KEY: "phc_test_project_token",
    POSTHOG_HOST: "https://us.i.posthog.com/",
  });
  const ctxOk = makeCtx();
  let rOk;
  try {
    rOk = await handleStatsRequest(
      makeReq(validBody, {
        "cf-connecting-ip": "203.0.113.42",
        "user-agent": "TestBrowser/1.0",
        referer: "https://civics.playxtechnologies.com/#sim=3.sq.10",
      }),
      eOk,
      ctxOk,
      {
        fetchFn: async (url, init) => {
          phCalls.push({ url, init });
          const resp = new Response(JSON.stringify({ status: 1 }), { status: 200 });
          phResBodies.push(resp);
          return resp;
        },
      },
    );
    await ctxOk.flush();
  } finally {
    console.log = origLog;
  }

  assert.equal(rOk.status, 204);
  assert.equal(aeOk.length, 1);
  assert.deepEqual(aeOk[0], {
    indexes: ["sim_opened"],
    blobs: ["1", "sim_opened", "three-state-contrast", "migration", MODEL_VERSION],
    doubles: [10, 6, 1],
  });
  assert.equal(JSON.stringify(aeOk[0]).includes(VALID_UUID), false, "AE must NEVER receive page_id");

  assert.equal(phCalls.length, 1);
  assert.equal(phCalls[0].url, "https://us.i.posthog.com/i/v0/e/");
  assert.equal(phCalls[0].init.redirect, "manual");
  assert.equal(phResBodies[0].bodyUsed, true, "PostHog response body must be drained via res.text()");
  const phHeaders = phCalls[0].init.headers;
  assert.deepEqual(phHeaders, {
    "Content-Type": "application/json",
    "User-Agent": "usacivics-worker/1.1",
  });
  assert.equal(JSON.stringify(phHeaders).includes("TestBrowser"), false, "Must never forward browser User-Agent");
  assert.deepEqual(okLogs, [[
    "[stats] posthog_ok",
    { status: 200, keyPrefixPhc: true, keyLen: "phc_test_project_token".length },
  ]]);
  assert.equal(JSON.stringify(okLogs).includes("phc_test_project_token"), false, "posthog_ok log must never leak apiKey");
  assert.equal(JSON.stringify(okLogs).includes(VALID_UUID), false, "posthog_ok log must never leak page_id");
  const phBody = JSON.parse(phCalls[0].init.body);
  assert.deepEqual(phBody, {
    api_key: "phc_test_project_token",
    event: "sim_opened",
    distinct_id: VALID_UUID,
    properties: {
      $process_person_profile: false,
      $geoip_disable: true,
      schema: 1,
      model: MODEL_VERSION,
      scenario: "three-state-contrast",
      lens: "migration",
      turn: 10,
      features: 6,
    },
  });

  // 9. PostHog 4s timeout constant + skipped/non-2xx/network/timeout isolation with safe redacted warnings.
  assert.equal(POSTHOG_TIMEOUT_MS, 4000);

  const origWarn = console.warn;
  const warnCalls = [];
  console.warn = (...args) => {
    warnCalls.push(args);
  };
  try {
    // 9a. Missing key or invalid host -> logs safe posthog_skipped metadata without leaking secrets.
    const { env: eNoKey } = makeBaseEnv({ POSTHOG_API_KEY: undefined });
    const rNoKey = await handleStatsRequest(makeReq(validBody), eNoKey, makeCtx());
    assert.equal(rNoKey.status, 204);
    assert.deepEqual(warnCalls[0], ["[stats] posthog_skipped", { hasKey: false, endpointOk: true }]);

    const { env: eBadHost } = makeBaseEnv({
      POSTHOG_API_KEY: "phc_secret_bad_host",
      POSTHOG_HOST: "https://evil.example",
    });
    const rBadHost = await handleStatsRequest(makeReq(validBody), eBadHost, makeCtx());
    assert.equal(rBadHost.status, 204);
    assert.deepEqual(warnCalls[1], ["[stats] posthog_skipped", { hasKey: true, endpointOk: false }]);

    // 9b. Non-2xx PostHog response -> 204 returned, waitUntil settles, redacted status-only warning logged.
    const secret503Key = "phc_secret_non2xx_key_987654";
    const { env: eHttpErr, aeWrites: aeHttpErr } = makeBaseEnv({
      POSTHOG_API_KEY: secret503Key,
    });
    const ctxHttpErr = makeCtx();
    const rHttpErr = await handleStatsRequest(
      makeReq(validBody),
      eHttpErr,
      ctxHttpErr,
      {
        fetchFn: async () => new Response("upstream error", { status: 503 }),
      },
    );
    assert.equal(rHttpErr.status, 204);
    assert.equal(aeHttpErr.length, 1);
    await ctxHttpErr.flush();
    assert.deepEqual(warnCalls[2], ["[stats] posthog_http_error", 503]);

    // 9c. Network error with sensitive message -> 204 returned, only Error.name logged (no key/URL/UUID).
    const secretNetKey = "phc_secret_net_key_123456";
    const { env: eNetErr, aeWrites: aeNetErr } = makeBaseEnv({
      POSTHOG_API_KEY: secretNetKey,
    });
    const ctxNetErr = makeCtx();
    const rNetErr = await handleStatsRequest(
      makeReq(validBody),
      eNetErr,
      ctxNetErr,
      {
        fetchFn: async () => {
          throw new TypeError(`fetch failed https://us.i.posthog.com/?key=${secretNetKey}&id=${VALID_UUID}`);
        },
      },
    );
    assert.equal(rNetErr.status, 204);
    assert.equal(aeNetErr.length, 1);
    await ctxNetErr.flush();
    assert.deepEqual(warnCalls[3], ["[stats] posthog_fetch_error", "TypeError"]);

    // 9d. PostHog timeout/abort isolation -> returns 204 immediately, waitUntil settles, safe warning logged.
    const secretAbortKey = "phc_test_timeout_secret";
    const { env: eTimeout, aeWrites: aeTimeout } = makeBaseEnv({
      POSTHOG_API_KEY: secretAbortKey,
    });
    const ctxTimeout = makeCtx();
    const rTimeout = await handleStatsRequest(
      makeReq(validBody),
      eTimeout,
      ctxTimeout,
      {
        posthogTimeoutMs: 25,
        fetchFn: (_url, init) => new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            const abortErr = new Error("aborted");
            abortErr.name = "AbortError";
            reject(abortErr);
          });
        }),
      },
    );
    assert.equal(rTimeout.status, 204);
    assert.equal(aeTimeout.length, 1);
    await ctxTimeout.flush(); // must settle cleanly without throwing!
    assert.deepEqual(warnCalls[4], ["[stats] posthog_fetch_error", "AbortError"]);

    // 9e. Non-Error throw -> logged as "unknown" without leaking thrown string.
    const { env: eStrErr } = makeBaseEnv({ POSTHOG_API_KEY: "phc_secret_str_throw" });
    const ctxStrErr = makeCtx();
    const rStrErr = await handleStatsRequest(
      makeReq(validBody),
      eStrErr,
      ctxStrErr,
      {
        fetchFn: async () => {
          throw "phc_secret_str_throw raw failure";
        },
      },
    );
    assert.equal(rStrErr.status, 204);
    await ctxStrErr.flush();
    assert.deepEqual(warnCalls[5], ["[stats] posthog_fetch_error", "unknown"]);

    const serializedWarns = JSON.stringify(warnCalls);
    for (const secret of [
      "phc_secret_bad_host",
      secret503Key,
      secretNetKey,
      secretAbortKey,
      "phc_secret_str_throw",
      VALID_UUID,
      "posthog.com",
      "evil.example",
    ]) {
      assert.equal(serializedWarns.includes(secret), false, `console.warn must never leak ${secret}`);
    }
  } finally {
    console.warn = origWarn;
  }
});

test("pure Federalism migration card computes exact migVsSq pp delta and polishes SVG subtitles", () => {
  // Under Energy Price Shock (-en2), FL flips from -1.96% (Uniform) to +5.04% (+7.0 pp),
  // outranking TX (+1.12% -> +7.65%, +6.5 pp), while CA shifts -1.27% -> -8.51% (-7.2 pp).
  const decodedFed = decodeSimHash("3.sq.10.mg-en2_310FLTX_930CA*u");
  assert.ok(decodedFed);
  const card = evaluateCustomCard(decodedFed);

  assert.equal(card.scale.label, "Net Migration since 2025");
  assert.equal(card.kpis[3].label, "STATE MIGRATION SPREAD");
  assert.equal(card.kpis[3].value, "FL +7.0 pp");
  assert.equal(card.kpis[3].sub, "CA \u22127.2 pp vs. uniform");
  assert.equal(card.sparkline.labelA, "FL");
  assert.equal(card.sparkline.labelB, "CA");
  assert.equal(card.sparkline.unitSuffix, " pp");
  assert.equal(card.sparkline.endLabelA, "+7.0 pp");
  assert.equal(card.sparkline.endLabelB, "\u22127.2 pp");
  // Right-hand cartogram tiles remain since-2025 cumulative net migration (consistent with "Net Migration since 2025").
  assert.equal(card.jurisdictions.FL.formatted, "+5.0%");
  assert.equal(card.jurisdictions.TX.formatted, "+7.6%");
  assert.equal(card.jurisdictions.CA.formatted, "\u22128.5%");

  const svgFed = renderCardSvg(card);
  assert.ok(svgFed.includes("NET MIGRATION SINCE 2025"));
  assert.ok(svgFed.includes("State policy overrides vs. Uniform rules \u00b7 Energy Price Shock (Y2)"));
  assert.equal(svgFed.includes("Energy Price S..."), false);
  assert.ok(svgFed.includes("+7.0 pp"));
  assert.ok(svgFed.includes("CA \u22127.2 pp vs. uniform"));

  // Without Energy Shock (3.sq.9.mg_310FLTX_930CA*u), verify pure migVsSq delta (no baseline pollution).
  const decodedNoShock = decodeSimHash("3.sq.9.mg_310FLTX_930CA*u");
  assert.ok(decodedNoShock);
  const cardNoShock = evaluateCustomCard(decodedNoShock);
  assert.equal(cardNoShock.kpis[3].label, "STATE MIGRATION SPREAD");
  assert.equal(cardNoShock.sparkline.unitSuffix, " pp");
  assert.match(cardNoShock.kpis[3].value, /^(FL|TX) \+\d+\.\d pp$/);
  assert.match(cardNoShock.kpis[3].sub, /^CA \u2212\d+\.\d pp vs\. uniform$/);

  // Custom Policy non-split card avoids duplicating "Custom Policy · Counterfactual policy simulation".
  const customHash = encodeSimHash({
    policy: { ...PRESETS.command_economy.policy, tariff_rate: 0.35 },
    turn: 12,
    lens: "shortage",
    rules: { debt_yield_slope: 0.05 },
  });
  const svgCustom = renderCardSvg(evaluateCustomCard(decodeSimHash(customHash)));
  assert.ok(svgCustom.includes(">Counterfactual policy simulation<"));
  assert.equal(svgCustom.includes("Custom Policy \u00b7 Counterfactual policy simulation"), false);
});

test("custom split/federalism/shock hashes render valid 1200x630 PNGs end-to-end", async () => {
  const { env } = makeBaseEnv();
  const sampleHashes = [
    encodeSimHash({
      policy: { ...PRESETS.command_economy.policy, tariff_rate: 0.35 },
      turn: 12,
      lens: "shortage",
      rules: { debt_yield_slope: 0.05 },
    }),
    encodeSimHash({
      presetId: "free_market",
      turn: 15,
      lens: "growth",
      comparePreset: "nordic_model",
    }),
    encodeSimHash({
      presetId: "status_quo",
      turn: 10,
      lens: "migration",
      shock: { id: "energy_shock", onsetTurn: 2 },
      stateOverrides: FEDERALISM_SCENARIOS.ca_tx_fl.overrides,
      comparePreset: "uniform",
    }),
  ];

  for (const hash of sampleHashes) {
    const tok = encodeSimTransportToken(hash);
    const ctx = makeCtx();
    const res = await handleCardRequest(
      new Request(`${SITE_ORIGIN}/c/${tok}/og.png?v=${CARD_BUILD_ID}`),
      env,
      ctx,
      { cache: makeMemoryCache(), renderPngFn: nodeRenderSvgToPng },
    );
    await ctx.flush();
    assert.equal(res.status, 200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual(parsePngIhdr(bytes), { width: 1200, height: 630 });
    assert.ok(bytes.byteLength > 20_000 && bytes.byteLength < 500_000);
  }
});
