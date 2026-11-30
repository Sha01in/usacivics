// Model Book Robustness, OAT Sensitivity Envelope, Adversarial Stress Bounds,
// and Empirical Reference Benchmark Comparison panel for USACiv v1.0.
// Mounted at the top of the Model Book tab (above the 14 dials — never a 4th tab).

import {
  PARAMS_V3,
  MODEL_BOOK_DIALS,
  formatRulesSig,
} from "../../sim/params.js";
import { MODEL_VERSION } from "../../sim/types.js";
import {
  STRESS_BUNDLES,
  EMPIRICAL_BENCHMARKS,
} from "../../sim/sensitivity.js";
import { esc } from "../../format.js";
import {
  CREATOR_X_HANDLE,
  buildFeedbackIssueUrl,
  buildXReplyUrl,
} from "./site.js";

const MINUS = "\u2212";
const ARROW = "\u2192";
const SIGN_EPS = 1e-9;

const HEADLINE_ROWS = Object.freeze([
  Object.freeze({ key: "gdpVsSq", label: "GDP vs SQ", signed: true }),
  Object.freeze({ key: "todayMedVsSq", label: "Today (Med)", signed: true }),
  Object.freeze({ key: "tomorrowVsSq", label: "Tomorrow", signed: true }),
  Object.freeze({ key: "shortage", label: "Shortages", signed: false }),
]);

const STRESS_CHIP_ORDER = Object.freeze([
  Object.freeze({
    id: "skeptical_left",
    chipLabel: "Low-Distortion / High-Public Bound",
    hint: "Min distortion dials \u00b7 max public return",
  }),
  Object.freeze({
    id: "skeptical_supply",
    chipLabel: "High-Elasticity / Supply Bound",
    hint: "Max supply/tax dials \u00b7 min public return",
  }),
]);

function fmtSignedPct1(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return "\u2013";
  const pct = v * 100;
  if (Math.abs(pct) < 0.05) return "0.0%";
  return `${pct > 0 ? "+" : MINUS}${Math.abs(pct).toFixed(1)}%`;
}

function fmtPct1(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return "\u2013";
  const pct = Math.max(0, v) * 100;
  if (pct < 0.05) return "0.0%";
  return `${pct.toFixed(1)}%`;
}

function fmtMetricVal(rowSpec, v) {
  return rowSpec.signed ? fmtSignedPct1(v) : fmtPct1(v);
}

function isParamRegistry(obj) {
  return Boolean(
    obj
    && typeof obj === "object"
    && !(obj instanceof Map)
    && Object.hasOwn(obj, "alpha_k")
    && obj.alpha_k
    && typeof obj.alpha_k === "object"
    && typeof obj.alpha_k.value === "number",
  );
}

/**
 * Compute live provenance counts across PARAMS_V3, downgrading any overridden scalar
 * (including cited scalars like debt_yield_slope) from its original basis to "custom".
 *
 * @param {object|null} [activeParams]
 * @param {Record<string, number>|null} [activeOverrides]
 */
export function computeProvenanceCounts(activeParams = PARAMS_V3, activeOverrides = null) {
  const hasCustomReg = isParamRegistry(activeParams) && activeParams !== PARAMS_V3;
  const reg = hasCustomReg ? activeParams : PARAMS_V3;
  const ov = activeOverrides && typeof activeOverrides === "object" ? activeOverrides : null;
  let cited = 0;
  let calibrated = 0;
  let assumption = 0;
  let custom = 0;
  let total = 0;

  for (const [key, baseSpec] of Object.entries(PARAMS_V3)) {
    total++;
    let liveVal = baseSpec.value;
    if (hasCustomReg && reg[key] && typeof reg[key].value === "number" && Number.isFinite(reg[key].value)) {
      liveVal = reg[key].value;
    } else if (ov && Object.hasOwn(ov, key) && typeof ov[key] === "number" && Number.isFinite(ov[key])) {
      liveVal = ov[key];
    }
    const isModified = Math.abs(liveVal - baseSpec.value) > 1e-12;
    if (isModified) {
      custom++;
    } else if (baseSpec.basis === "cited") {
      cited++;
    } else if (baseSpec.basis === "assumption") {
      assumption++;
    } else {
      calibrated++;
    }
  }
  return { total, cited, calibrated, assumption, custom };
}

/**
 * Format the honest OAT sign-stability verdict for a single headline metric accumulator.
 * Counts ONLY active (non-skipped) endpoints rather than inflating with zero-incidence dials,
 * and never masks a sign change: whenever any endpoint flips sign, reports the flipping dial(s).
 *
 * @param {string} metricKey
 * @param {object|null} acc
 * @param {object|null} [sensitivityCtx]
 */
export function formatHeadlineVerdict(metricKey, acc, sensitivityCtx = null) {
  if (!acc || typeof acc !== "object") {
    return { holds: true, text: "\u2013", title: "" };
  }
  const totalEndpoints = Number.isFinite(acc.totalEndpoints)
    ? acc.totalEndpoints
    : MODEL_BOOK_DIALS.length * 2;
  const flipped = Array.isArray(acc.flippedBy) ? acc.flippedBy : [];
  const rawMin = typeof acc.min === "number" ? acc.min : 0;
  const rawMax = typeof acc.max === "number" ? acc.max : 0;
  const rawBase = typeof acc.base === "number" ? acc.base : 0;

  let inertDialCount = 0;
  if (Number.isFinite(acc.inertDialCount)) {
    inertDialCount = Math.max(0, Math.trunc(acc.inertDialCount));
  } else if (Number.isFinite(sensitivityCtx?.inertDialCount)) {
    inertDialCount = Math.max(0, Math.trunc(sensitivityCtx.inertDialCount));
  } else if (Array.isArray(sensitivityCtx?.dials)) {
    inertDialCount = sensitivityCtx.dials.filter((d) => Boolean(d?.skipped)).length;
  } else if (Number.isFinite(acc.activeEndpoints)) {
    inertDialCount = Math.max(0, Math.round((totalEndpoints - acc.activeEndpoints) / 2));
  }

  const hasExplicitActive = Number.isFinite(acc.activeEndpoints);
  const activeEndpoints = hasExplicitActive
    ? Math.max(0, Math.trunc(acc.activeEndpoints))
    : (Number.isFinite(sensitivityCtx?.activeEndpoints)
      ? Math.max(0, Math.trunc(sensitivityCtx.activeEndpoints))
      : Math.max(0, totalEndpoints - inertDialCount * 2));

  // Defensive cross-check so a crossed-zero range can never report "sign holds".
  let crossedZero = false;
  if (metricKey === "shortage") {
    crossedZero = (rawBase <= SIGN_EPS && rawMax > SIGN_EPS)
      || (rawBase > SIGN_EPS && rawMin <= SIGN_EPS);
  } else {
    crossedZero = (rawMin < -SIGN_EPS && rawMax > SIGN_EPS)
      || (Math.abs(rawBase) <= SIGN_EPS && (rawMin < -SIGN_EPS || rawMax > SIGN_EPS));
  }

  const holds = acc.signHolds !== false && flipped.length === 0 && !crossedZero;
  const activeHoldsCount = hasExplicitActive && Number.isFinite(acc.holdsCount)
    ? Math.max(0, Math.min(activeEndpoints, Math.trunc(acc.holdsCount)))
    : (holds ? activeEndpoints : Math.max(0, activeEndpoints - flipped.length));

  const inertNoun = inertDialCount === 1 ? "dial" : "dials";
  const inertTag = inertDialCount > 0 ? ` (${inertDialCount} ${inertNoun} inert)` : "";

  if (holds) {
    if (activeEndpoints === 0 && inertDialCount > 0) {
      return {
        holds: true,
        text: `0/0 active${inertTag}`,
        title: `All ${inertDialCount} registered dials are zero-incidence on the active regime/turn.`,
      };
    }
    return {
      holds: true,
      text: `sign holds ${activeHoldsCount}/${activeEndpoints} active${inertTag}`,
      title: `Direction holds across all ${activeHoldsCount} of ${activeEndpoints} active one-at-a-time dial endpoints${inertTag}.`,
    };
  }

  if (flipped.length > 0) {
    const parts = flipped.map((f) => {
      const name = f.label || f.code || f.key || "dial";
      const dir = f.bound === "min" ? "\u2193" : "\u2191";
      return `${name} ${dir}`;
    });
    const shown = parts.slice(0, 2).join(", ");
    const extra = parts.length > 2 ? ` (+${parts.length - 2})` : "";
    const fullTitle = `Sign flips under (${flipped.length}/${activeEndpoints} active endpoints${inertTag}): ${parts.join(", ")}`;
    return {
      holds: false,
      text: `flips under: ${shown}${extra}`,
      title: fullTitle,
    };
  }

  return {
    holds: false,
    text: `flips under: dial bounds (${activeHoldsCount}/${activeEndpoints} active${inertTag})`,
    title: `Direction changes across registered one-at-a-time dial bounds (${activeHoldsCount}/${activeEndpoints} active endpoints hold sign${inertTag}).`,
  };
}

function classifyBarTone(rowSpec, acc) {
  if (!acc) return "is-zero";
  const lo = acc.min ?? 0;
  const hi = acc.max ?? 0;
  if (!rowSpec.signed) {
    return hi > SIGN_EPS ? "is-shortage" : "is-zero";
  }
  if (lo < -SIGN_EPS && hi > SIGN_EPS) return "is-mixed";
  if (hi > SIGN_EPS) return "is-pos";
  if (lo < -SIGN_EPS) return "is-neg";
  return "is-zero";
}

function clampPct(p) {
  return Math.max(0, Math.min(100, p));
}

function normalizeInputData(data) {
  if (!data || typeof data !== "object") {
    return { sensitivity: null, benchmarks: null };
  }
  const sensitivity = data.sensitivity !== undefined
    ? data.sensitivity
    : (data.metrics && data.dials ? data : null);
  const benchmarks = data.benchmarks !== undefined ? data.benchmarks : null;
  return { sensitivity, benchmarks };
}

function detectMatchingBundleId(overridesOrSig) {
  const sig = typeof overridesOrSig === "string"
    ? overridesOrSig
    : formatRulesSig(overridesOrSig || null);
  if (!sig) return null;
  for (const bundle of Object.values(STRESS_BUNDLES)) {
    if (bundle.rulesSig === sig) return bundle.id;
  }
  return null;
}

/**
 * Create the Model Book Robustness, Stress Bounds, and Empirical Benchmark Comparison panel.
 *
 * @param {{
 *   onApplyBundle?: (overrides: Record<string, number>, bundleId: string) => void,
 * }} [opts]
 */
export function createRobustnessPanel({ onApplyBundle } = {}) {
  const el = document.createElement("section");
  el.className = "es-robustness";
  el.setAttribute("data-robustness-panel", "");
  el.setAttribute("aria-label", "Model Robustness and Empirical Benchmarks");

  let selectedDraftBundleId = null;
  let lastData = null;
  let lastOpts = {};

  function buildScopeSubtitle(sensitivity, opts) {
    const hasFed = Boolean(sensitivity?.hasStateOverrides ?? opts?.hasStateOverrides);
    const base = "One-at-a-time across registered dial bounds; not a confidence interval.";
    return hasFed
      ? `${base} National aggregates shown; state overrides held fixed.`
      : base;
  }

  function renderHeadlineCardHtml(sensitivity, opts) {
    const scopeText = buildScopeSubtitle(sensitivity, opts);
    const turnVal = Number.isFinite(sensitivity?.turn)
      ? sensitivity.turn
      : (Number.isFinite(opts?.turn) ? opts.turn : null);
    const yearVal = Number.isFinite(sensitivity?.year)
      ? sensitivity.year
      : (Number.isFinite(opts?.year) ? opts.year : null);
    const turnBadge = turnVal != null && yearVal != null
      ? `<span class="es-rob-turn-pill" data-rob-turn>Turn ${esc(String(turnVal))} \u00b7 ${esc(String(yearVal))}</span>`
      : "";

    let rowsHtml;
    if (!sensitivity?.metrics) {
      rowsHtml = `<div class="es-rob-empty" data-rob-empty>One-at-a-time range bars compute automatically for active simulation trajectories.</div>`;
    } else {
      // Shared symmetric scale across the 3 signed metrics so the 0% reference line aligns vertically.
      let maxSignedAbs = 0.05;
      for (const r of HEADLINE_ROWS) {
        if (!r.signed) continue;
        const acc = sensitivity.metrics[r.key];
        if (!acc) continue;
        maxSignedAbs = Math.max(
          maxSignedAbs,
          Math.abs(acc.min ?? 0),
          Math.abs(acc.max ?? 0),
          Math.abs(acc.base ?? 0),
        );
      }
      const signedPad = maxSignedAbs * 1.12;

      const shortAcc = sensitivity.metrics.shortage;
      const maxShort = Math.max(0.10, (shortAcc?.max ?? 0) * 1.15);

      rowsHtml = HEADLINE_ROWS.map((row) => {
        const acc = sensitivity.metrics[row.key] || {
          min: 0, max: 0, base: 0, signHolds: true, holdsCount: 28, totalEndpoints: 28, flippedBy: [],
        };
        const minVal = acc.min ?? 0;
        const maxVal = acc.max ?? 0;
        const baseVal = acc.base ?? 0;
        const verdict = formatHeadlineVerdict(row.key, acc, sensitivity);
        const toneCls = classifyBarTone(row, acc);

        let loPct;
        let hiPct;
        let basePct;
        if (row.signed) {
          loPct = clampPct(((minVal + signedPad) / (2 * signedPad)) * 100);
          hiPct = clampPct(((maxVal + signedPad) / (2 * signedPad)) * 100);
          basePct = clampPct(((baseVal + signedPad) / (2 * signedPad)) * 100);
        } else {
          loPct = clampPct((Math.max(0, minVal) / maxShort) * 100);
          hiPct = clampPct((Math.max(0, maxVal) / maxShort) * 100);
          basePct = clampPct((Math.max(0, baseVal) / maxShort) * 100);
        }
        const widthPct = Math.max(1.2, hiPct - loPct);
        const rangeText = `${fmtMetricVal(row, minVal)} ${ARROW} ${fmtMetricVal(row, maxVal)}`;
        const baseText = fmtMetricVal(row, baseVal);
        const zeroTickHtml = row.signed
          ? `<span class="es-rob-zero-tick" style="left:50%" aria-hidden="true" title="0% vs Status Quo"></span>`
          : "";

        return `<div class="es-rob-row" data-rob-row="${esc(row.key)}">` +
          `<div class="es-rob-metric">${esc(row.label)}</div>` +
          `<div class="es-rob-range-val" data-rob-range="${esc(row.key)}" title="Default: ${esc(baseText)} · OAT range: ${esc(rangeText)}">` +
            `<b class="es-rob-base-num">${esc(baseText)}</b>` +
            `<span class="es-rob-bounds-num">[${esc(rangeText)}]</span>` +
          `</div>` +
          `<div class="es-rob-bar-track" data-rob-bar="${esc(row.key)}" role="img" aria-label="${esc(row.label)} range ${esc(rangeText)}, default ${esc(baseText)}">` +
            zeroTickHtml +
            `<span class="es-rob-bar-fill ${toneCls}" style="left:${loPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%"></span>` +
            `<span class="es-rob-base-tick" data-rob-base-tick="${esc(row.key)}" style="left:${basePct.toFixed(2)}%" title="Active model value: ${esc(baseText)}"></span>` +
          `</div>` +
          `<div class="es-rob-verdict ${verdict.holds ? "is-holds" : "is-flips"}" data-rob-verdict="${esc(row.key)}" title="${esc(verdict.title)}">${esc(verdict.text)}</div>` +
        `</div>`;
      }).join("");
    }

    return `<div class="es-rob-head">` +
        `<div class="es-rob-title-row">` +
          `<h3 class="es-sec-heading es-rob-heading">Robustness &amp; Sensitivity</h3>` +
          turnBadge +
        `</div>` +
        `<p class="es-rob-scope" data-rob-scope>${esc(scopeText)}</p>` +
      `</div>` +
      `<div class="es-rob-rows" data-rob-rows>${rowsHtml}</div>`;
  }

  function renderStressChipsHtml(opts) {
    const activeBundleId = detectMatchingBundleId(opts?.rulesSig ?? opts?.overrides ?? null);
    const chipsHtml = STRESS_CHIP_ORDER.map((spec) => {
      const bundle = STRESS_BUNDLES[spec.id];
      if (!bundle) return "";
      const isCommitted = activeBundleId === bundle.id;
      const isDraft = selectedDraftBundleId === bundle.id && !isCommitted;
      const cls = `es-stress-chip${isCommitted ? " is-active" : ""}${isDraft ? " is-draft-selected" : ""}`;
      const pressed = isCommitted || isDraft;
      return `<button type="button" class="${cls}" data-stress-bundle="${esc(bundle.id)}" aria-pressed="${pressed}" title="${esc(bundle.summary)} (${esc(bundle.rulesHashToken)})">` +
        `<span class="es-stress-chip-title">${esc(spec.chipLabel)}</span>` +
        `<span class="es-stress-chip-sub">${esc(spec.hint)}</span>` +
      `</button>`;
    }).join("");

    return `<div class="es-rob-stress" data-rob-stress>` +
      `<div class="es-rob-stress-head">` +
        `<span class="es-rob-stress-lbl">Adversarial Stress Bounds</span>` +
        `<span class="es-rob-stress-note">Populates all ${MODEL_BOOK_DIALS.length} dial drafts below; click <b>Apply rules &amp; re-run</b> to commit a shareable <code>!rules</code> link.</span>` +
      `</div>` +
      `<div class="es-rob-stress-chips" role="group" aria-label="Adversarial multi-dial stress bounds">${chipsHtml}</div>` +
    `</div>`;
  }

  function renderBenchmarksDetailsHtml(benchmarks, wasOpen, counts) {
    const hasEval = Boolean(benchmarks && Array.isArray(benchmarks.items) && benchmarks.items.length > 0);
    const items = hasEval ? benchmarks.items : EMPIRICAL_BENCHMARKS;
    const evaluatedCount = hasEval
      ? items.filter((it) => it.insideCorridor !== null && it.insideCorridor !== undefined).length
      : 0;
    const insideCount = hasEval
      ? items.filter((it) => it.insideCorridor === true).length
      : 0;
    const hasCustomRules = Boolean(counts && counts.custom > 0);
    const customSuffix = hasCustomRules ? " (with custom rules)" : "";

    const summaryCountText = hasEval
      ? `${insideCount} of ${evaluatedCount} inside reference corridor${customSuffix}`
      : `${items.length} empirical reference episodes${customSuffix}`;
    const allPass = hasEval && insideCount === evaluatedCount && evaluatedCount > 0;
    const badgeCls = !hasEval ? "is-na" : (allPass ? "is-pass" : "is-warn");

    const rowsHtml = items.map((item) => {
      let checkHtml;
      let stateAttr;
      if (item.insideCorridor === true) {
        checkHtml = `<span class="es-rob-check is-pass" aria-label="Inside reference corridor">\u2713</span>`;
        stateAttr = "true";
      } else if (item.insideCorridor === false) {
        checkHtml = `<span class="es-rob-check is-miss" aria-label="Outside reference corridor">\u2717</span>`;
        stateAttr = "false";
      } else {
        checkHtml = `<span class="es-rob-check is-na" aria-label="Not evaluated">\u2014</span>`;
        stateAttr = "na";
      }
      const simText = item.simulatedLabel || "\u2014";
      return `<tr data-benchmark-id="${esc(item.id || "")}" data-benchmark-inside="${stateAttr}">` +
        `<td><b>${esc(item.episode || "")}</b></td>` +
        `<td>${esc(simText)}</td>` +
        `<td>${esc(item.corridorLabel || "")}</td>` +
        `<td class="muted">${esc(item.source || "")}</td>` +
        `<td class="num">${checkHtml}</td>` +
      `</tr>`;
    }).join("");

    const benchNote = hasCustomRules
      ? "Live comparison with active custom rules against stylized empirical literature corridors \u2014 misses stay visible; not a forecast."
      : "Stylized calibration check against empirical literature corridors \u2014 misses stay visible; not a forecast.";

    return `<details class="es-rob-benchmarks" data-rob-benchmarks${wasOpen ? " open" : ""}>` +
      `<summary class="es-rob-bench-summary" data-rob-bench-summary>` +
        `<span class="es-rob-bench-title">Empirical Benchmark Comparison \u2014 <span class="es-rob-bench-count ${badgeCls}" data-rob-bench-count>${esc(summaryCountText)}</span></span>` +
      `</summary>` +
      `<div class="es-rob-bench-body">` +
        `<p class="es-rob-bench-note">${esc(benchNote)}</p>` +
        `<div class="es-rob-bench-table-wrap">` +
          `<table class="es-book-table es-rob-bench-table" data-rob-bench-table>` +
            `<thead><tr><th>Episode</th><th>Simulated</th><th>Reference Corridor</th><th>Source</th><th class="num">Check</th></tr></thead>` +
            `<tbody>${rowsHtml}</tbody>` +
          `</table>` +
        `</div>` +
      `</div>` +
    `</details>`;
  }

  function readLiveFeedbackContext(opts) {
    const winApp = typeof window !== "undefined" ? window.__app : null;
    let simHash = "";
    if (typeof opts?.simHash === "string" && opts.simHash.trim()) {
      simHash = opts.simHash.trim();
    } else if (typeof winApp?.state?.simHash === "string" && winApp.state.simHash.trim()) {
      simHash = winApp.state.simHash.trim();
    } else if (typeof location !== "undefined" && typeof location.hash === "string") {
      simHash = location.hash;
    }
    let label = "";
    if (typeof opts?.label === "string" && opts.label.trim()) {
      label = opts.label.trim();
    } else if (typeof winApp?.state?.simScenario?.title === "string" && winApp.state.simScenario.title.trim()) {
      label = winApp.state.simScenario.title.trim();
    } else if (typeof winApp?.state?.simView?.presetLabel === "string" && winApp.state.simView.presetLabel.trim()) {
      label = winApp.state.simView.presetLabel.trim();
    }
    return { simHash, label };
  }

  function renderProvenanceFooterHtml(counts) {
    const parts = [
      `${counts.cited} cited`,
      `${counts.calibrated} calibrated`,
      `${counts.assumption} assumption`,
    ];
    if (counts.custom > 0) parts.push(`${counts.custom} custom`);
    const provSummary = parts.join(" / ");
    const { simHash, label } = readLiveFeedbackContext(lastOpts);
    const issueUrl = buildFeedbackIssueUrl({
      simHash,
      modelVersion: MODEL_VERSION,
      provenanceSummary: provSummary,
    });
    const xUrl = buildXReplyUrl({ simHash, label });
    const linkStyle = "color:var(--gold-bright,#ecd08e);text-decoration:underline;text-underline-offset:2px";
    return `<div class="es-rob-provenance" data-rob-provenance>` +
      `<span class="es-rob-prov-label">${esc(MODEL_VERSION)} provenance:</span> ` +
      `<span class="es-rob-prov-counts">${esc(parts.join(" \u00b7 "))}</span> ` +
      `<span class="muted">(${counts.total} scalars)</span>` +
      ` <span class="es-rob-feedback" data-book-feedback>` +
        `\u00b7 <a href="${esc(issueUrl)}" target="_blank" rel="noopener noreferrer" style="${linkStyle}" data-feedback-github data-econsim-feedback="github">Critique / Report Issue</a> ` +
        `\u00b7 <a href="${esc(xUrl)}" target="_blank" rel="noopener noreferrer" style="${linkStyle}" data-feedback-x data-econsim-feedback="x">Mention @${esc(CREATOR_X_HANDLE)}</a>` +
      `</span>` +
    `</div>`;
  }

  function render(data = null, opts = {}) {
    lastData = data;
    lastOpts = opts || {};
    const prevDetails = el.querySelector("[data-rob-benchmarks]");
    const wasOpen = Boolean(prevDetails && (prevDetails.open || prevDetails.hasAttribute?.("open")));

    const { sensitivity, benchmarks } = normalizeInputData(data);
    const counts = computeProvenanceCounts(lastOpts?.params, lastOpts?.overrides);

    el.innerHTML =
      renderHeadlineCardHtml(sensitivity, lastOpts) +
      renderStressChipsHtml(lastOpts) +
      renderBenchmarksDetailsHtml(benchmarks, wasOpen, counts) +
      renderProvenanceFooterHtml(counts);
  }

  function setSelectedBundle(bundleId) {
    selectedDraftBundleId = bundleId && Object.hasOwn(STRESS_BUNDLES, bundleId) ? bundleId : null;
    const activeBundleId = detectMatchingBundleId(lastOpts?.rulesSig ?? lastOpts?.overrides ?? null);
    el.querySelectorAll("[data-stress-bundle]").forEach((btn) => {
      const id = btn.dataset.stressBundle;
      const isCommitted = activeBundleId === id;
      const isDraft = selectedDraftBundleId === id && !isCommitted;
      btn.classList.toggle("is-active", isCommitted);
      btn.classList.toggle("is-draft-selected", isDraft);
      btn.setAttribute("aria-pressed", String(isCommitted || isDraft));
    });
  }

  const onClick = (e) => {
    const chip = e.target?.closest?.("[data-stress-bundle]");
    if (!chip) return;
    const id = chip.dataset.stressBundle;
    const bundle = id && Object.hasOwn(STRESS_BUNDLES, id) ? STRESS_BUNDLES[id] : null;
    if (!bundle) return;
    setSelectedBundle(bundle.id);
    onApplyBundle?.({ ...bundle.overrides }, bundle.id);
  };

  el.addEventListener("click", onClick);

  function destroy() {
    el.removeEventListener("click", onClick);
    el.remove?.();
  }

  render(null, {});

  return {
    el,
    render,
    setSelectedBundle,
    getLastData: () => lastData,
    destroy,
  };
}
