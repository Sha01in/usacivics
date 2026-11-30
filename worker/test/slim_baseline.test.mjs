import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { buildBaseline } from "../../web/js/sim/baseline.js";
import {
  MAX_SLIM_BYTES,
  REPO_ROOT,
  SLIM_OUTPUT_REL,
  generateSlimBaselineJson,
  loadFullInputs,
  verifySlimParity,
} from "../../tools/build_worker_baseline.js";
import { getSlimBaseline } from "../src/slimBaseline.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_ROOT = path.resolve(__dirname, "..");

test("slim_baseline.json is compact (< 100 KB), pure LF, and matches generator output", () => {
  const diskPath = path.join(REPO_ROOT, SLIM_OUTPUT_REL);
  assert.ok(fs.existsSync(diskPath), `Missing ${SLIM_OUTPUT_REL}`);
  const actual = fs.readFileSync(diskPath, "utf8");
  assert.equal(actual.includes("\r"), false, "slim_baseline.json must be pure LF (0 CRLF)");

  const bytes = Buffer.byteLength(actual, "utf8");
  assert.ok(bytes > 10_000 && bytes < MAX_SLIM_BYTES, `Expected 10KB < size < 100KB, got ${bytes}`);

  const { json } = generateSlimBaselineJson(REPO_ROOT);
  assert.equal(actual, json, "slim_baseline.json on disk is out of date");
});

test("worker/src/slimBaseline.ts achieves exact 0.0 parity against full buildBaseline()", () => {
  const { inputs } = loadFullInputs(REPO_ROOT);
  const fullBaseline = buildBaseline(inputs);
  const slimBaseline = getSlimBaseline();

  assert.equal(slimBaseline.regional.nStates, 49);
  assert.equal(slimBaseline.regional.nStateUnits, 50);
  assert.equal(slimBaseline.regional.nCities, 0);
  assert.equal(slimBaseline.regional.nCells, 0);

  const parity = verifySlimParity(fullBaseline, slimBaseline);
  assert.ok(parity.vectorCount >= 18, `Expected >= 18 vectors, got ${parity.vectorCount}`);
  assert.ok(parity.comparisons >= 50_000, `Expected >= 50,000 checks, got ${parity.comparisons}`);
  assert.equal(
    parity.maxAbsDiff,
    0,
    `Expected exact 0.0 parity error, got ${parity.maxAbsDiff} at ${parity.worstPath}`,
  );
});

test("worker/_headers has disjoint rules with zero duplicate Cache-Control", () => {
  const headersPath = path.join(WORKER_ROOT, "_headers");
  const raw = fs.readFileSync(headersPath, "utf8");
  assert.equal(raw.includes("\r"), false, "worker/_headers must be pure LF");
  assert.match(raw, /\/\*\n[\s\S]*X-Content-Type-Options: nosniff/);
  assert.match(raw, /\/og\/\*\n\s+Cache-Control: public, max-age=604800/);
  assert.match(raw, /\/data\/\*\n\s+Cache-Control: public, max-age=86400/);
  // Ensure /* block itself does not set Cache-Control (would comma-join with /og/* & /data/*).
  const rootBlock = raw.split(/\n\n/)[0];
  assert.equal(/Cache-Control/i.test(rootBlock), false, "/* block must not set Cache-Control");
});
