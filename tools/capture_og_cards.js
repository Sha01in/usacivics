#!/usr/bin/env node
// Repo-local zero-dependency Node ESM Open Graph card capture runner for USACiv Economic Simulator.
// Uses global npm Playwright + system Microsoft Edge on Windows (genuine Palatino Linotype serif)
// plus an ephemeral local node:http static server rooted at web/ so web/dev/og.html loads cleanly
// even though Docker nginx returns 404 on /dev/.
//
// Usage:
//   node tools/capture_og_cards.js
//   node tools/capture_og_cards.js --slugs default,energy-shock-caps-vs-markets
//   node tools/capture_og_cards.js --json

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO = path.resolve(__dirname, "..");
const MAX_PNG_BYTES = 1048576; // 1 MB
const EXPECTED_W = 1200;
const EXPECTED_H = 630;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

function parseArgs(argv) {
  const opts = {
    repo: DEFAULT_REPO,
    slugs: null,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--repo" && argv[i + 1]) opts.repo = path.resolve(argv[++i]);
    else if (a === "--slugs" && argv[i + 1]) {
      opts.slugs = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    } else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") {
      console.log(
        "Usage: node tools/capture_og_cards.js [--repo DIR] [--slugs default,free-market-vs-nordic,...] [--json]",
      );
      process.exit(0);
    }
  }
  return opts;
}

async function loadGlobalPlaywright() {
  const candidates = [];
  if (process.env.PLAYWRIGHT_MODULE) candidates.push(process.env.PLAYWRIGHT_MODULE);
  const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  candidates.push(path.join(appData, "npm", "node_modules", "playwright", "index.mjs"));
  try {
    const npmRoot = execSync("npm root -g", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (npmRoot) candidates.push(path.join(npmRoot, "playwright", "index.mjs"));
  } catch {
    // ignore if npm is unavailable
  }
  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      return await import(pathToFileURL(p).href);
    }
  }
  throw new Error(`Global Playwright not found. Checked: ${candidates.join(", ")}`);
}

function findEdgeExecutable() {
  const paths = [
    process.env.EDGE_PATH,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter(Boolean);
  for (const p of paths) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function startStaticServer(webRoot) {
  const absRoot = path.resolve(webRoot);
  const server = http.createServer((req, res) => {
    try {
      const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      let relPath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, "");
      if (!relPath || relPath.endsWith("/")) relPath += "index.html";
      const filePath = path.resolve(absRoot, relPath);
      if (!filePath.startsWith(absRoot + path.sep) && filePath !== absRoot) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden\n");
        return;
      }
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not Found\n");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const ct = MIME_TYPES[ext] || "application/octet-stream";
      res.writeHead(200, {
        "Content-Type": ct,
        "Cache-Control": "no-cache",
      });
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(String(err?.message || err));
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function parsePngDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) {
    throw new Error("PNG buffer too small");
  }
  const magic = "89504e470d0a1a0a";
  if (buf.subarray(0, 8).toString("hex") !== magic) {
    throw new Error("Invalid PNG magic header");
  }
  if (buf.subarray(12, 16).toString("ascii") !== "IHDR") {
    throw new Error("Missing PNG IHDR chunk");
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height };
}

async function captureSlug(browser, baseUrl, slug, ogDir) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const httpErrors = [];

  page.on("pageerror", (err) => pageErrors.push(String(err?.message || err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("response", (res) => {
    if (res.status() >= 400) httpErrors.push(`${res.status()} ${res.url()}`);
  });

  const t0 = Date.now();
  const url = `${baseUrl}/dev/og.html?slug=${encodeURIComponent(slug)}`;
  try {
    await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForFunction(
      () => Boolean(window.__ogReady || window.__ogError),
      null,
      { timeout: 30000 },
    );
    const { ready, error, lensId, lensMetric } = await page.evaluate(() => ({
      ready: window.__ogReady || null,
      error: window.__ogError || null,
      lensId: window.__app?.state?.lens?.id ?? null,
      lensMetric: window.__app?.econSim?.session?.lensMetric ?? null,
    }));
    if (error) {
      throw new Error(`og.html reported error for "${slug}": ${error}`);
    }
    if (!ready || typeof ready.dataUrl !== "string" || !ready.dataUrl.startsWith("data:image/png;base64,")) {
      throw new Error(`Invalid __ogReady payload for "${slug}"`);
    }
    if (pageErrors.length > 0 || consoleErrors.length > 0 || httpErrors.length > 0) {
      throw new Error(
        `Browser errors while capturing "${slug}": ` +
        JSON.stringify({ pageErrors, consoleErrors, httpErrors }),
      );
    }

    const base64 = ready.dataUrl.slice("data:image/png;base64,".length);
    const pngBuf = Buffer.from(base64, "base64");
    const { width, height } = parsePngDimensions(pngBuf);
    if (width !== EXPECTED_W || height !== EXPECTED_H) {
      throw new Error(`Expected ${EXPECTED_W}x${EXPECTED_H} for "${slug}", got ${width}x${height}`);
    }
    if (pngBuf.length >= MAX_PNG_BYTES) {
      throw new Error(`PNG for "${slug}" exceeds 1 MB: ${pngBuf.length} bytes`);
    }

    const outPath = path.join(ogDir, `${slug}.png`);
    fs.writeFileSync(outPath, pngBuf);
    const sha256 = crypto.createHash("sha256").update(pngBuf).digest("hex");

    return {
      slug,
      file: `web/og/${slug}.png`,
      absPath: outPath,
      sim: ready.sim ?? null,
      lensId,
      lensMetric,
      width,
      height,
      bytes: pngBuf.length,
      sha256,
      elapsedMs: Date.now() - t0,
      headline: ready.headline ?? null,
    };
  } finally {
    await context.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const webRoot = path.join(opts.repo, "web");
  const ogDir = path.join(webRoot, "og");
  fs.mkdirSync(ogDir, { recursive: true });

  const scenariosMod = await import(pathToFileURL(path.join(webRoot, "js", "sim", "scenarios.js")).href);
  const typesMod = await import(pathToFileURL(path.join(webRoot, "js", "sim", "types.js")).href);
  const allSlugs = ["default", ...scenariosMod.FLAGSHIP_SCENARIOS.map((s) => s.slug)];
  const targetSlugs = opts.slugs ? opts.slugs : allSlugs;
  for (const s of targetSlugs) {
    if (!allSlugs.includes(s)) {
      throw new Error(`Unknown slug "${s}". Valid slugs: ${allSlugs.join(", ")}`);
    }
  }

  const pw = await loadGlobalPlaywright();
  const edgeExe = findEdgeExecutable();
  const launchOpts = edgeExe
    ? { executablePath: edgeExe, headless: true }
    : { channel: "msedge", headless: true };

  const { server, baseUrl } = await startStaticServer(webRoot);
  const browser = await pw.chromium.launch(launchOpts);
  const cards = [];

  try {
    for (const slug of targetSlugs) {
      const rec = await captureSlug(browser, baseUrl, slug, ogDir);
      cards.push(rec);
      if (!opts.json) {
        console.log(
          `[OK] ${rec.slug.padEnd(30)} ${rec.width}x${rec.height}  ${String(Math.round(rec.bytes / 1024)).padStart(4)} KB  lens=${rec.lensMetric || rec.lensId || "terrain"}  (${rec.elapsedMs} ms)`,
        );
      }
    }
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }

  // Only rewrite manifest.json when capturing the full 11-card set.
  let manifestPath = null;
  let captureId = null;
  if (!opts.slugs || targetSlugs.length === allSlugs.length) {
    const idHasher = crypto.createHash("sha256");
    idHasher.update(String(typesMod.MODEL_VERSION));
    for (const c of cards) {
      idHasher.update(`|${c.slug}:${c.sha256}`);
    }
    captureId = idHasher.digest("hex").slice(0, 10);

    const manifest = {
      generatedAt: new Date().toISOString(),
      captureId,
      modelVersion: typesMod.MODEL_VERSION,
      dimensions: { width: EXPECTED_W, height: EXPECTED_H },
      cards: cards.map(({ absPath, elapsedMs, ...rest }) => rest),
    };
    manifestPath = path.join(ogDir, "manifest.json");
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  }

  const summary = {
    ok: true,
    repo: opts.repo,
    browser: edgeExe || "channel:msedge",
    modelVersion: typesMod.MODEL_VERSION,
    captureId,
    manifestPath,
    count: cards.length,
    cards,
  };
  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(
      `Captured ${cards.length} OG PNGs (${EXPECTED_W}x${EXPECTED_H}, max ${(Math.max(...cards.map((c) => c.bytes)) / 1024).toFixed(1)} KB)` +
      (captureId ? ` -> captureId=${captureId} (${manifestPath})` : ""),
    );
  }
}

main().catch((err) => {
  console.error("[capture_og_cards] fatal:", err?.stack || err);
  process.exit(1);
});
