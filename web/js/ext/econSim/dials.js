// Tweakable Model Book Rules (14 safe elasticity dials) with draft/commit lifecycle.
// Strictly uses range inputs on an exact integer step grid (no free-text number inputs)
// so modal map-hotkey swallowing never conflicts with dial controls.

import {
  MODEL_BOOK_DIALS,
  MODEL_BOOK_DIAL_BY_KEY,
  formatRulesSig,
} from "../../sim/params.js";
import { MODEL_VERSION } from "../../sim/types.js";
import { esc } from "../../format.js";

const MINUS = "\u2212";
const ARROW = "\u2192";

function fmtSignedPct1(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return "\u2013";
  const pct = v * 100;
  if (Math.abs(pct) < 0.05) return "0.0%";
  return `${pct > 0 ? "+" : MINUS}${Math.abs(pct).toFixed(1)}%`;
}

function round6(x) {
  return Math.round(x * 1e6) / 1e6;
}

export function dialStepToValue(dial, stepIdx) {
  const clampedStep = Math.max(0, Math.min(dial.maxStep, Math.round(Number(stepIdx) || 0)));
  const raw = dial.min + clampedStep * dial.step;
  return round6(Math.min(dial.max, Math.max(dial.min, raw)));
}

export function dialValueToStep(dial, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return dialValueToStep(dial, dial.defaultValue);
  }
  const clamped = Math.min(dial.max, Math.max(dial.min, value));
  if (Math.abs(clamped - dial.max) <= 1e-12) return dial.maxStep;
  const rawStep = Math.round((clamped - dial.min) / dial.step);
  return Math.max(0, Math.min(dial.maxStep, rawStep));
}

export function formatDialValue(dial, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "\u2013";
  switch (dial?.format) {
    case "dec1":
      return value.toFixed(1);
    case "dec2":
      return value.toFixed(2);
    case "dec3":
      return value.toFixed(3);
    case "pct2":
      return (value * 100).toFixed(2) + "%";
    default:
      return String(round6(value));
  }
}

function setBtnDisabled(btn, disabled) {
  if (!btn) return;
  const flag = Boolean(disabled);
  btn.disabled = flag;
  if (flag) btn.setAttribute("disabled", "");
  else btn.removeAttribute("disabled");
}

function normalizeOverrideEntries(overrides) {
  if (!overrides) return [];
  if (overrides instanceof Map) return [...overrides.entries()];
  if (typeof overrides === "object") return Object.entries(overrides);
  return [];
}

/**
 * Create the "Tweakable Rules" section for the top of the Model Book tab.
 * Uses a draft/commit workflow so dragging sliders never re-runs the simulation
 * on every `input` event.
 *
 * @param {{
 *   onApplyRules?: (overrides: Record<string, number>, meta: { rulesSig: string, modifiedCount: number }) => void,
 *   onResetRules?: () => void,
 * }} [opts]
 */
export function createModelBookDials({ onApplyRules, onResetRules } = {}) {
  const el = document.createElement("section");
  el.className = "es-dials-sec";
  el.setAttribute("data-dials-sec", "");
  el.setAttribute("aria-label", "Tweakable Model Book Rules");

  const defaultSteps = new Map();
  const committedSteps = new Map();
  const draftSteps = new Map();

  for (const dial of MODEL_BOOK_DIALS) {
    const defStep = dialValueToStep(dial, dial.defaultValue);
    defaultSteps.set(dial.key, defStep);
    committedSteps.set(dial.key, defStep);
    draftSteps.set(dial.key, defStep);
  }

  function buildOverridesFrom(stepMap) {
    const out = {};
    for (const dial of MODEL_BOOK_DIALS) {
      const step = stepMap.get(dial.key) ?? defaultSteps.get(dial.key);
      const val = dialStepToValue(dial, step);
      if (Math.abs(val - dial.defaultValue) > 1e-12) {
        out[dial.key] = val;
      }
    }
    return out;
  }

  function getDraftOverrides() {
    return buildOverridesFrom(draftSteps);
  }

  function getCommittedOverrides() {
    return buildOverridesFrom(committedSteps);
  }

  function getModifiedCount() {
    let count = 0;
    for (const dial of MODEL_BOOK_DIALS) {
      const val = dialStepToValue(dial, draftSteps.get(dial.key));
      if (Math.abs(val - dial.defaultValue) > 1e-12) count++;
    }
    return count;
  }

  function getCommittedCount() {
    let count = 0;
    for (const dial of MODEL_BOOK_DIALS) {
      const val = dialStepToValue(dial, committedSteps.get(dial.key));
      if (Math.abs(val - dial.defaultValue) > 1e-12) count++;
    }
    return count;
  }

  function hasPendingChanges() {
    for (const dial of MODEL_BOOK_DIALS) {
      if (draftSteps.get(dial.key) !== committedSteps.get(dial.key)) return true;
    }
    return false;
  }

  const rowsHtml = MODEL_BOOK_DIALS.map((dial) => {
    const defStep = defaultSteps.get(dial.key);
    const tickPct = dial.maxStep > 0 ? (defStep / dial.maxStep) * 100 : 0;
    const defLabel = formatDialValue(dial, dial.defaultValue);
    return `<div class="es-dial-row" data-dial-row="${esc(dial.key)}" data-dial-code="${esc(dial.code)}">` +
      `<div class="es-dial-top">` +
        `<div class="es-dial-title-wrap">` +
          `<label for="es-dial-${esc(dial.key)}">${esc(dial.label)}</label>` +
          `<span class="es-dial-custom-pill" data-dial-custom="${esc(dial.key)}" hidden>Custom</span>` +
        `</div>` +
        `<div class="es-dial-ctrl-wrap">` +
          `<span class="es-dial-val" data-dial-val="${esc(dial.key)}">${esc(defLabel)}</span>` +
          `<button type="button" class="es-dial-reset" data-dial-reset="${esc(dial.key)}" aria-label="Reset ${esc(dial.label)} to default (${esc(defLabel)})" title="Reset to default (${esc(defLabel)})" disabled>\u21ba</button>` +
        `</div>` +
      `</div>` +
      `<div class="es-dial-note">${esc(dial.note)}</div>` +
      `<div class="es-slider-track-wrap es-dial-track-wrap">` +
        `<span class="es-baseline-tick es-dial-baseline-tick" data-dial-tick="${esc(dial.key)}" style="left:${tickPct.toFixed(2)}%" title="Default: ${esc(defLabel)}"></span>` +
        `<input id="es-dial-${esc(dial.key)}" type="range" data-dial="${esc(dial.key)}" data-dial-code="${esc(dial.code)}" min="0" max="${dial.maxStep}" step="1" value="${defStep}" aria-label="${esc(dial.label)}" aria-valuetext="${esc(defLabel)}">` +
      `</div>` +
      `<div class="es-slider-bounds">` +
        `<span>${esc(formatDialValue(dial, dial.min))}</span>` +
        `<span>Default: ${esc(defLabel)} \u00b7 <code>${esc(dial.key)}</code></span>` +
        `<span>${esc(formatDialValue(dial, dial.max))}</span>` +
      `</div>` +
      `<div class="es-dial-tornado" data-dial-tornado="${esc(dial.key)}" hidden></div>` +
    `</div>`;
  }).join("");

  el.innerHTML =
    `<div class="es-dials-head">` +
      `<div class="es-dials-title-row">` +
        `<h3 class="es-sec-heading es-dials-heading">Tweakable Rules</h3>` +
        `<span class="es-dials-count-badge" data-dials-badge hidden>Custom Rules (0)</span>` +
      `</div>` +
      `<p class="es-dials-disclosure" data-dials-disclosure>Custom rules apply identically to Active Policy, Status Quo, Split View B-regime, and Shapley coalitions.</p>` +
    `</div>` +
    `<div class="es-dials-grid">${rowsHtml}</div>` +
    `<div class="es-dials-foot">` +
      `<span class="es-dials-status" data-dials-status>All ${MODEL_BOOK_DIALS.length} rules at ${esc(MODEL_VERSION)} defaults</span>` +
      `<div class="es-dials-actions">` +
        `<button type="button" class="es-btn es-btn-ghost" data-dials-act="reset" disabled>Reset all to defaults</button>` +
        `<button type="button" class="es-btn es-btn-primary es-dials-apply" data-dials-act="apply" disabled>Apply rules &amp; re-run</button>` +
      `</div>` +
    `</div>`;

  const badgeEl = el.querySelector("[data-dials-badge]");
  const statusEl = el.querySelector("[data-dials-status]");
  const resetAllBtn = el.querySelector('[data-dials-act="reset"]');
  const applyBtn = el.querySelector('[data-dials-act="apply"]');

  function syncUi() {
    let modCount = 0;
    for (const dial of MODEL_BOOK_DIALS) {
      const step = draftSteps.get(dial.key) ?? defaultSteps.get(dial.key);
      const val = dialStepToValue(dial, step);
      const modified = Math.abs(val - dial.defaultValue) > 1e-12;
      if (modified) modCount++;

      const row = el.querySelector(`[data-dial-row="${dial.key}"]`);
      if (row) row.classList.toggle("es-dial-modified", modified);

      const pill = el.querySelector(`[data-dial-custom="${dial.key}"]`);
      if (pill) pill.hidden = !modified;

      const valEl = el.querySelector(`[data-dial-val="${dial.key}"]`);
      const formatted = formatDialValue(dial, val);
      if (valEl) valEl.textContent = formatted;

      const inp = el.querySelector(`input[data-dial="${dial.key}"]`);
      if (inp) {
        if (String(inp.value) !== String(step)) inp.value = String(step);
        inp.setAttribute("aria-valuetext", formatted);
      }

      const rowResetBtn = el.querySelector(`[data-dial-reset="${dial.key}"]`);
      setBtnDisabled(rowResetBtn, !modified);
    }

    const committedCount = getCommittedCount();
    const dirty = hasPendingChanges();

    if (badgeEl) {
      badgeEl.hidden = modCount === 0;
      badgeEl.textContent = `Custom Rules (${modCount})`;
    }

    if (statusEl) {
      if (dirty) {
        statusEl.textContent = modCount === 0
          ? "Draft restored to defaults \u2014 click Apply rules & re-run to commit"
          : `${modCount} custom ${modCount === 1 ? "rule" : "rules"} in draft \u2014 click Apply rules & re-run to commit`;
      } else if (committedCount > 0) {
        statusEl.textContent = `${committedCount} custom ${committedCount === 1 ? "rule" : "rules"} active`;
      } else {
        statusEl.textContent = `All ${MODEL_BOOK_DIALS.length} rules at ${MODEL_VERSION} defaults`;
      }
      statusEl.classList.toggle("is-dirty", dirty);
    }

    setBtnDisabled(resetAllBtn, modCount === 0 && committedCount === 0);
    setBtnDisabled(applyBtn, !dirty);
  }

  function setOverrides(overrides = null) {
    for (const dial of MODEL_BOOK_DIALS) {
      const defStep = defaultSteps.get(dial.key);
      committedSteps.set(dial.key, defStep);
      draftSteps.set(dial.key, defStep);
    }
    for (const [key, rawVal] of normalizeOverrideEntries(overrides)) {
      if (!Object.hasOwn(MODEL_BOOK_DIAL_BY_KEY, key)) continue;
      if (typeof rawVal !== "number" || !Number.isFinite(rawVal)) continue;
      const dial = MODEL_BOOK_DIAL_BY_KEY[key];
      const step = dialValueToStep(dial, rawVal);
      committedSteps.set(key, step);
      draftSteps.set(key, step);
    }
    syncUi();
  }

  /**
   * Populate dial drafts from an override map (e.g. an adversarial stress bundle)
   * without committing them yet, marking pending changes dirty so clicking
   * "Apply rules & re-run" commits a canonical shareable `!rules` link.
   */
  function applyDraftBundle(overridesMap = null) {
    for (const dial of MODEL_BOOK_DIALS) {
      draftSteps.set(dial.key, defaultSteps.get(dial.key));
    }
    for (const [key, rawVal] of normalizeOverrideEntries(overridesMap)) {
      if (!Object.hasOwn(MODEL_BOOK_DIAL_BY_KEY, key)) continue;
      if (typeof rawVal !== "number" || !Number.isFinite(rawVal)) continue;
      const dial = MODEL_BOOK_DIAL_BY_KEY[key];
      draftSteps.set(key, dialValueToStep(dial, rawVal));
    }
    syncUi();
    return getDraftOverrides();
  }

  /**
   * Render a concise 1-line OAT GDP vs SQ range inside each of the 14 dial rows.
   * Accepts a computeSensitivity() result, a `{ sensitivity }` wrapper, or null to hide.
   */
  function setSensitivity(sensitivityResult = null) {
    const sens = sensitivityResult && typeof sensitivityResult === "object"
      ? (sensitivityResult.sensitivity !== undefined ? sensitivityResult.sensitivity : sensitivityResult)
      : null;
    const hasDials = Boolean(sens && (Array.isArray(sens.dials) || sens.byDialCode));

    for (const dial of MODEL_BOOK_DIALS) {
      const tornadoEl = el.querySelector(`[data-dial-tornado="${dial.key}"]`);
      if (!tornadoEl) continue;
      if (!hasDials) {
        tornadoEl.hidden = true;
        tornadoEl.textContent = "";
        tornadoEl.removeAttribute?.("title");
        tornadoEl.classList.remove("is-active", "is-skipped");
        continue;
      }
      const entry = sens.byDialCode?.[dial.code]
        ?? (Array.isArray(sens.dials) ? sens.dials.find((d) => d.key === dial.key) : null);
      if (!entry) {
        tornadoEl.hidden = true;
        tornadoEl.textContent = "";
        tornadoEl.removeAttribute?.("title");
        tornadoEl.classList.remove("is-active", "is-skipped");
        continue;
      }

      tornadoEl.hidden = false;
      if (entry.skipped) {
        const hasFedSpread = Boolean(sens.hasStateOverrides && sens.federalismSpread?.byDial?.[dial.code]);
        const msg = hasFedSpread
          ? "No national incidence \u2014 reallocates overridden states"
          : "No incidence on current regime/shock";
        tornadoEl.classList.remove("is-active");
        tornadoEl.classList.add("is-skipped");
        tornadoEl.textContent = msg;
        tornadoEl.setAttribute("title", msg);
      } else {
        const loStr = fmtSignedPct1(entry.minGdpVsSq);
        const hiStr = fmtSignedPct1(entry.maxGdpVsSq);
        const minDialLbl = formatDialValue(dial, dial.min);
        const maxDialLbl = formatDialValue(dial, dial.max);
        tornadoEl.classList.remove("is-skipped");
        tornadoEl.classList.add("is-active");
        tornadoEl.innerHTML = `GDP vs SQ across dial range: <b>${esc(loStr)} ${ARROW} ${esc(hiStr)}</b>`;
        tornadoEl.setAttribute(
          "title",
          `At ${minDialLbl}: ${loStr} ${ARROW} At ${maxDialLbl}: ${hiStr}`,
        );
      }
    }
  }

  const onInput = (e) => {
    const inp = e.target?.closest?.("input[data-dial]");
    if (!inp) return;
    const key = inp.dataset.dial;
    if (!key || !Object.hasOwn(MODEL_BOOK_DIAL_BY_KEY, key)) return;
    const dial = MODEL_BOOK_DIAL_BY_KEY[key];
    const parsed = Math.round(Number(inp.value));
    if (!Number.isFinite(parsed)) return;
    const step = Math.max(0, Math.min(dial.maxStep, parsed));
    draftSteps.set(key, step);
    syncUi();
  };

  const onClick = (e) => {
    const rowResetBtn = e.target?.closest?.("[data-dial-reset]");
    if (rowResetBtn) {
      if (rowResetBtn.disabled) return;
      const key = rowResetBtn.dataset.dialReset;
      if (key && defaultSteps.has(key)) {
        draftSteps.set(key, defaultSteps.get(key));
        syncUi();
      }
      return;
    }

    const actBtn = e.target?.closest?.("[data-dials-act]");
    if (!actBtn || actBtn.disabled) return;
    const act = actBtn.dataset.dialsAct;
    if (act === "reset") {
      for (const dial of MODEL_BOOK_DIALS) {
        const defStep = defaultSteps.get(dial.key);
        draftSteps.set(dial.key, defStep);
        committedSteps.set(dial.key, defStep);
      }
      syncUi();
      onResetRules?.();
    } else if (act === "apply") {
      for (const dial of MODEL_BOOK_DIALS) {
        committedSteps.set(dial.key, draftSteps.get(dial.key));
      }
      const nextOverrides = getDraftOverrides();
      const rulesSig = formatRulesSig(nextOverrides);
      const modifiedCount = Object.keys(nextOverrides).length;
      syncUi();
      onApplyRules?.(nextOverrides, { rulesSig, modifiedCount });
    }
  };

  el.addEventListener("input", onInput);
  el.addEventListener("click", onClick);

  function destroy() {
    el.removeEventListener("input", onInput);
    el.removeEventListener("click", onClick);
    el.remove?.();
  }

  syncUi();

  return {
    el,
    setOverrides,
    applyDraftBundle,
    setSensitivity,
    getDraftOverrides,
    getCommittedOverrides,
    getModifiedCount,
    hasPendingChanges,
    destroy,
  };
}
