// Standalone local benchmark for `@resvg/resvg-wasm` + 0.0-drift slim baseline
// rendering a realistic 1200x630 OG card SVG (51-jurisdiction tile grid + sparkline + OFL fonts).
// Usage: node test/bench_resvg.mjs [--runs 10]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { decodeSimHash } from "../../web/js/sim/codec.js";
import { run } from "../../web/js/sim/engine.js";
import { PARAMS_V3, withOverrides } from "../../web/js/sim/params.js";
import { projectTrajectory } from "../../web/js/sim/regional.js";
import { MODEL_VERSION } from "../../web/js/sim/types.js";
import { getSlimBaseline } from "../src/slimBaseline.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_ROOT = path.resolve(__dirname, "..");

const STATE_TILES = [
  ["AK", 0, 0], ["ME", 10, 0],
  ["VT", 9, 1], ["NH", 10, 1],
  ["WA", 0, 2], ["ID", 1, 2], ["MT", 2, 2], ["ND", 3, 2], ["MN", 4, 2], ["WI", 5, 2], ["MI", 7, 2], ["NY", 8, 2], ["MA", 9, 2], ["RI", 10, 2],
  ["OR", 0, 3], ["NV", 1, 3], ["WY", 2, 3], ["SD", 3, 3], ["IA", 4, 3], ["IL", 5, 3], ["IN", 6, 3], ["OH", 7, 3], ["PA", 8, 3], ["NJ", 9, 3], ["CT", 10, 3],
  ["CA", 0, 4], ["UT", 1, 4], ["CO", 2, 4], ["NE", 3, 4], ["MO", 4, 4], ["KY", 5, 4], ["WV", 6, 4], ["VA", 7, 4], ["MD", 8, 4], ["DE", 9, 4], ["DC", 10, 4],
  ["AZ", 1, 5], ["NM", 2, 5], ["KS", 3, 5], ["AR", 4, 5], ["TN", 5, 5], ["NC", 6, 5], ["SC", 7, 5],
  ["OK", 3, 6], ["LA", 4, 6], ["MS", 5, 6], ["AL", 6, 6], ["GA", 7, 6],
  ["HI", 0, 7], ["TX", 3, 7], ["FL", 8, 7],
];

function toneColor(gdpVsSq) {
  if (gdpVsSq >= 0.04) return "#2f856d";
  if (gdpVsSq >= 0.015) return "#4fa38c";
  if (gdpVsSq > -0.015) return "#36495c";
  if (gdpVsSq > -0.04) return "#b86b4b";
  return "#a8443a";
}

function fmtSignedPct(v) {
  return `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}%`;
}

function buildBenchSvg(hash) {
  const t0 = performance.now();
  const baseline = getSlimBaseline();
  const decoded = decodeSimHash(hash);
  if (!decoded) throw new Error(`Invalid hash: ${hash}`);
  const params = Object.keys(decoded.rules).length > 0
    ? withOverrides(decoded.rules, PARAMS_V3)
    : PARAMS_V3;
  const hasFed = Object.keys(decoded.stateOverrides).length > 0;
  const traj = run(baseline, decoded.schedule, {
    horizon: Math.max(1, decoded.turn),
    shock: decoded.shock,
    stateOverrides: hasFed ? decoded.stateOverrides : null,
    params,
  });
  const proj = projectTrajectory(baseline, traj, {
    stateOverrides: hasFed ? decoded.stateOverrides : null,
    params,
  });
  const tTurn = Math.min(decoded.turn, traj.turns.length - 1);
  const nat = traj.turns[tTurn];
  const sq = traj.sqTurns[tTurn];
  const snap = proj.turns[tTurn];

  const byAbbr = new Map();
  for (const st of snap.states) byAbbr.set(st.abbr, st.gdpVsSq);
  if (snap.akHiSplit) {
    byAbbr.set("AK", snap.akHiSplit.AK.gdpVsSq);
    byAbbr.set("HI", snap.akHiSplit.HI.gdpVsSq);
  }

  const gdpVsSq = sq.gdpHat > 0 ? nat.gdpHat / sq.gdpHat - 1 : 0;
  const todayVsSq = sq.todayMed > 0 ? nat.todayMed / sq.todayMed - 1 : 0;
  const tmrwVsSq = sq.tomorrow > 0 ? nat.tomorrow / sq.tomorrow - 1 : 0;

  const tileParts = [];
  for (const [abbr, col, row] of STATE_TILES) {
    const val = byAbbr.get(abbr) ?? 0;
    const x = 590 + col * 51;
    const y = 122 + row * 47;
    tileParts.push(
      `<rect x="${x}" y="${y}" width="46" height="42" rx="4" fill="${toneColor(val)}" stroke="#0d1620" stroke-width="1.5"/>`,
      `<text x="${x + 23}" y="${y + 18}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="13" fill="#f7f0dc">${abbr}</text>`,
      `<text x="${x + 23}" y="${y + 33}" text-anchor="middle" font-family="Inter" font-weight="400" font-size="10" fill="#e6dcc0">${fmtSignedPct(val)}</text>`,
    );
  }

  const pts = [];
  for (let i = 0; i <= tTurn; i++) {
    const x = 56 + (tTurn > 0 ? (i / tTurn) * 480 : 0);
    const ratio = traj.sqTurns[i].gdpHat > 0 ? traj.turns[i].gdpHat / traj.sqTurns[i].gdpHat - 1 : 0;
    const clamped = Math.max(-0.15, Math.min(0.15, ratio));
    const y = 440 + 44 - (clamped / 0.15) * 36;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">`,
    `<rect width="1200" height="630" fill="#0f1a26"/>`,
    `<rect x="24" y="24" width="1152" height="582" rx="10" fill="none" stroke="#c9a45c" stroke-opacity="0.55" stroke-width="2"/>`,
    `<text x="52" y="57" font-family="EB Garamond" font-weight="700" font-size="24" fill="#ecd08e">USACIVICS</text>`,
    `<text x="210" y="55" font-family="Inter" font-weight="700" font-size="13" fill="#c9a45c">SIMULATION &#x2014; NOT A FORECAST</text>`,
    `<text x="1148" y="55" text-anchor="end" font-family="Inter" font-weight="400" font-size="14" fill="#b9ab88">${MODEL_VERSION} &#xB7; Year ${nat.year}</text>`,
    `<text x="56" y="138" font-family="EB Garamond" font-weight="700" font-size="38" fill="#f7f0dc">State Federalism Contrast</text>`,
    `<text x="72" y="286" font-family="EB Garamond" font-weight="700" font-size="36" fill="#7dc2b0">${fmtSignedPct(gdpVsSq)}</text>`,
    `<text x="236" y="286" font-family="EB Garamond" font-weight="700" font-size="36" fill="#ecd08e">${fmtSignedPct(todayVsSq)}</text>`,
    `<text x="400" y="286" font-family="EB Garamond" font-weight="700" font-size="36" fill="#c4a7fb">${fmtSignedPct(tmrwVsSq)}</text>`,
    `<polyline points="${pts.join(" ")}" fill="none" stroke="#7dc2b0" stroke-width="3"/>`,
    ...tileParts,
    `<text x="56" y="582" font-family="Inter" font-weight="400" font-size="14" fill="#b9ab88">civics.playxtechnologies.com &#xB7; Stylized deterministic simulation, not a forecast</text>`,
    `</svg>`,
  ].join("");

  return { svg, simMs: performance.now() - t0 };
}

const wasmPath = path.join(WORKER_ROOT, "node_modules", "@resvg", "resvg-wasm", "index_bg.wasm");
const fontsDir = path.join(WORKER_ROOT, "src", "fonts");
const fontBuffers = [
  new Uint8Array(fs.readFileSync(path.join(fontsDir, "EBGaramond-Bold.ttf.bin"))),
  new Uint8Array(fs.readFileSync(path.join(fontsDir, "Inter-Regular.ttf.bin"))),
  new Uint8Array(fs.readFileSync(path.join(fontsDir, "Inter-Bold.ttf.bin"))),
];

const tInit0 = performance.now();
await initWasm(fs.readFileSync(wasmPath));
const initMs = performance.now() - tInit0;

function renderOnce(svg) {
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
    return { width, height, bytes: png.byteLength, renderMs: performance.now() - t0 };
  } finally {
    if (img) img.free();
    if (r) r.free();
  }
}

const runsIdx = process.argv.indexOf("--runs");
const nWarm = runsIdx >= 0 ? Math.max(1, Number(process.argv[runsIdx + 1]) || 10) : 10;

const { svg: coldSvg, simMs: coldSimMs } = buildBenchSvg("3.sq.10.mg_310FLTX_930CA*u");
const cold = renderOnce(coldSvg);

const warm = [];
for (let i = 0; i < nWarm; i++) {
  const { svg, simMs } = buildBenchSvg("3.sq.10.mg_310FLTX_930CA*u");
  const res = renderOnce(svg);
  warm.push({ simMs, ...res });
}
const sortedRender = warm.map((x) => x.renderMs).sort((a, b) => a - b);
const pct = (arr, p) => Number(arr[Math.min(arr.length - 1, Math.floor(arr.length * p))].toFixed(2));

console.log(JSON.stringify({
  runtime: `node ${process.version}`,
  initMs: Number(initMs.toFixed(2)),
  cold: {
    simMs: Number(coldSimMs.toFixed(2)),
    renderMs: Number(cold.renderMs.toFixed(2)),
    width: cold.width,
    height: cold.height,
    bytes: cold.bytes,
  },
  warm: {
    n: nWarm,
    renderMs: {
      min: pct(sortedRender, 0),
      median: pct(sortedRender, 0.5),
      p95: pct(sortedRender, 0.95),
      max: pct(sortedRender, 1),
    },
  },
}, null, 2));
