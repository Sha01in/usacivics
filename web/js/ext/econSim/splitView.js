// Zero-jank swipe-divider Split View controller for USACiv EconSim.
// Publishes app.state.compare using pure lensColors(app.w, lensB) (never mutating
// app.w.colors) and mounts a draggable vertical gold divider + A/B regime plaques
// above the canvas. Dragging updates compare.x and calls app.requestDraw() ONLY.

import { lensColors } from "../../world.js";
import { PRESETS, FEDERALISM_SCENARIOS } from "../../sim/params.js";

export const SPLIT_MIN_FRAC = 0.15;
export const SPLIT_MAX_FRAC = 0.85;
export const SPLIT_DEFAULT_FRAC = 0.50;
export const UNIFORM_COMPARE_ID = "uniform";
export const UNIFORM_COMPARE_LABEL = "Uniform (No Overrides)";

const SPLIT_PLAQUE_MAX_CHARS = 26;

function stripFedParens(str) {
  return String(str || "")
    .replace(/\s*\((?:[^)]*[\u2191\u2193\u00b7]|[^)]*\bvs\.?\b[^)]*|[A-Z]{2}(?:\s*[,/]\s*[A-Z]{2})+)\)\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function shortPresetLabel(rawLeft, presetId) {
  if (presetId && PRESETS[presetId]) return PRESETS[presetId].short || PRESETS[presetId].label;
  const clean = String(rawLeft || "").trim();
  for (const p of Object.values(PRESETS)) {
    if (p.label === clean || p.short === clean) return p.short || p.label;
  }
  if (/^custom\s+policy$/i.test(clean)) return "Custom";
  return clean;
}

function shortFedLabel(rawRight, fedScenarioId) {
  if (fedScenarioId && fedScenarioId !== "none" && FEDERALISM_SCENARIOS[fedScenarioId]) {
    return FEDERALISM_SCENARIOS[fedScenarioId].short || stripFedParens(FEDERALISM_SCENARIOS[fedScenarioId].label);
  }
  const clean = stripFedParens(rawRight);
  for (const sc of Object.values(FEDERALISM_SCENARIOS)) {
    if (stripFedParens(sc.label).toLowerCase() === clean.toLowerCase()) {
      return sc.short || clean;
    }
  }
  return clean;
}

/**
 * Format a concise A-side Split View plaque label so curated federalism scenarios
 * (e.g. "Three-State Contrast") and composed labels ("Command + CA · TX · FL") never
 * truncate with "..." inside .es-split-plaque-a.
 */
export function formatSplitPlaqueLabel(rawLabel, simView = null) {
  const sv = simView || null;
  const ovCount = Number.isFinite(sv?.stateOverrideCount)
    ? sv.stateOverrideCount
    : (sv?.stateOverrides && typeof sv.stateOverrides === "object" ? Object.keys(sv.stateOverrides).length : 0);
  const fedId = typeof sv?.federalismScenarioId === "string" ? sv.federalismScenarioId : "none";
  const pid = typeof sv?.presetId === "string" ? sv.presetId : "";
  const customLbl = typeof sv?.customLabel === "string" ? sv.customLabel.trim() : "";

  let text = stripFedParens(rawLabel);

  // Curated custom scenarios (e.g. "Targeted Price Caps") override generic "Custom Policy" in Plaque A.
  if (customLbl) {
    if (!text || /^custom(?:\s+policy)?$/i.test(text)) {
      text = customLbl;
    } else if (/^custom\s+policy\s*\+\s*/i.test(text)) {
      text = text.replace(/^custom\s+policy\b/i, customLbl);
    }
  }

  // If overrides are active and caller passed plain Status Quo, promote the federalism label.
  if (ovCount > 0 && (!text || (pid === "status_quo" && /^status quo\b/i.test(text)))) {
    const sc = fedId && fedId !== "none" ? FEDERALISM_SCENARIOS[fedId] : null;
    text = sc ? stripFedParens(sc.label) : `${ovCount} ${ovCount === 1 ? "State" : "States"}`;
  }

  // Composed "National + Federalism": shorten to presetShort + fedShort when too wide for plaque.
  const plusIdx = text.indexOf(" + ");
  if (plusIdx > 0 && text.length > SPLIT_PLAQUE_MAX_CHARS) {
    const leftRaw = text.slice(0, plusIdx).trim();
    const rightRaw = text.slice(plusIdx + 3).trim();
    const leftShort = shortPresetLabel(leftRaw, pid);
    const candidate = `${leftShort} + ${rightRaw}`;
    if (candidate.length <= SPLIT_PLAQUE_MAX_CHARS) return candidate;
    const rightShort = shortFedLabel(rightRaw, fedId);
    return `${leftShort} + ${rightShort}`;
  }

  return text || "Regime A";
}

/**
 * Format a compact B-side Split View plaque label for narrow phone viewports
 * where the B `<select>` picker is hidden and B comes from the link or Gallery.
 */
export function formatSplitLabelB(presetId, rawLabel = "") {
  if (presetId === UNIFORM_COMPARE_ID) return "Uniform";
  if (presetId && Object.hasOwn(PRESETS, presetId)) {
    return PRESETS[presetId].short || PRESETS[presetId].label;
  }
  const clean = stripFedParens(rawLabel || defaultLabelForPreset(presetId, "Regime B"));
  if (/^uniform\b/i.test(clean)) return "Uniform";
  return shortPresetLabel(clean, presetId) || clean || "Regime B";
}

function clampFrac(f) {
  const n = Number(f);
  if (!Number.isFinite(n)) return SPLIT_DEFAULT_FRAC;
  return Math.max(SPLIT_MIN_FRAC, Math.min(SPLIT_MAX_FRAC, n));
}

function defaultLabelForPreset(presetId, fallback) {
  if (presetId === UNIFORM_COMPARE_ID) return UNIFORM_COMPARE_LABEL;
  if (presetId && PRESETS[presetId]) return PRESETS[presetId].label;
  if (presetId === "custom") return "Custom Policy";
  return fallback;
}

/**
 * Create the Split View controller (A vs B swipe divider & regime plaques).
 *
 * @param {object} app - Core USACiv extension API
 * @param {{ onChangeB?: (presetId: string) => void, onClose?: () => void }} [opts]
 */
export function createSplitView(app, { onChangeB, onClose } = {}) {
  let openState = false;
  let dividerFrac = SPLIT_DEFAULT_FRAC;
  let curPresetIdB = "status_quo";
  let curLabelA = "Regime A";
  let curLabelB = PRESETS.status_quo.label;
  let curHasOverrides = false;
  let curSimViewB = null;
  let curLensB = null;
  let curColors = null;
  let curDim = null;
  let cachedLensRef = Symbol("uninitialized");

  let dragging = false;
  let dragPointerId = null;
  let dragCaptureEl = null;
  let destroyed = false;

  // --- DOM handles (null-safe in headless Node environments) ---
  let el = null;
  let dividerEl = null;
  let gripEl = null;
  let labelAEl = null;
  let labelBEl = null;
  let selectBEl = null;
  let closeBtnEl = null;
  let plaqueAEl = null;
  let plaqueBEl = null;

  function getViewportWidth() {
    const camW = app?.cam?.w;
    if (typeof camW === "number" && Number.isFinite(camW) && camW > 0) return camW;
    if (typeof window !== "undefined" && Number.isFinite(window.innerWidth) && window.innerWidth > 0) {
      return window.innerWidth;
    }
    return 1280;
  }

  function xFromFrac(f) {
    return Math.round(getViewportWidth() * clampFrac(f));
  }

  function resolveLensColors(lensB) {
    if (lensB === cachedLensRef) {
      return { colors: curColors, dim: curDim };
    }
    cachedLensRef = lensB;
    if (!app?.w || !app.w.grid) {
      curColors = null;
      curDim = null;
      return { colors: null, dim: null };
    }
    const res = lensColors(app.w, lensB || null, null);
    curColors = res.colors;
    curDim = res.dim;
    return { colors: curColors, dim: curDim };
  }

  function inferHasOverrides(explicit) {
    if (explicit !== undefined) return Boolean(explicit);
    const sv = app?.state?.simView;
    if (typeof sv?.stateOverrideCount === "number") return sv.stateOverrideCount > 0;
    if (sv?.stateOverrides && typeof sv.stateOverrides === "object") {
      return Object.keys(sv.stateOverrides).length > 0;
    }
    return curHasOverrides;
  }

  function syncSelectOptions(presetId, label, hasOverrides = curHasOverrides) {
    if (!selectBEl || typeof document === "undefined") return;
    const isUniform = presetId === UNIFORM_COMPARE_ID;
    const isPreset = Boolean(presetId && Object.hasOwn(PRESETS, presetId));

    // Show "Uniform (No Overrides)" ONLY when active A-side has state overrides.
    let uniformOpt = selectBEl.querySelector?.('option[data-uniform="1"]') || null;
    if (hasOverrides) {
      if (!uniformOpt) {
        uniformOpt = document.createElement("option");
        uniformOpt.setAttribute?.("data-uniform", "1");
        uniformOpt.value = UNIFORM_COMPARE_ID;
        uniformOpt.textContent = UNIFORM_COMPARE_LABEL;
        if (typeof selectBEl.insertBefore === "function" && selectBEl.firstChild) {
          selectBEl.insertBefore(uniformOpt, selectBEl.firstChild);
        } else {
          selectBEl.appendChild?.(uniformOpt);
        }
      } else {
        uniformOpt.value = UNIFORM_COMPARE_ID;
        uniformOpt.textContent = UNIFORM_COMPARE_LABEL;
      }
    } else if (uniformOpt) {
      uniformOpt.remove?.();
    }

    let customOpt = selectBEl.querySelector?.('option[data-custom="1"]') || null;
    if (!isPreset && !isUniform && presetId) {
      if (!customOpt) {
        customOpt = document.createElement("option");
        customOpt.setAttribute?.("data-custom", "1");
        selectBEl.appendChild?.(customOpt);
      }
      customOpt.value = String(presetId);
      customOpt.textContent = String(label || "Custom Policy");
    } else if (customOpt) {
      customOpt.remove?.();
    }

    const effectiveValue = isUniform && !hasOverrides ? "status_quo" : String(presetId || "status_quo");
    selectBEl.value = effectiveValue;
  }

  function syncDividerDom(x) {
    if (!el) return;
    const pct = Math.round(dividerFrac * 100);
    el.style?.setProperty?.("--es-split-x", `${x}px`);
    if (dividerEl) {
      if (dividerEl.style) dividerEl.style.left = `${x}px`;
      dividerEl.setAttribute?.("aria-valuenow", String(pct));
    }
  }

  function syncLabelBDom() {
    if (!labelBEl) return;
    const displayB = formatSplitLabelB(curPresetIdB, curLabelB);
    labelBEl.textContent = displayB;
    labelBEl.setAttribute?.("title", curLabelB);
  }

  function syncPlaquesDom() {
    if (labelAEl) {
      const svA = app?.state?.simView;
      const displayA = formatSplitPlaqueLabel(curLabelA, svA);
      labelAEl.textContent = displayA;
      const customLbl = typeof svA?.customLabel === "string" ? svA.customLabel.trim() : "";
      const fullTitleA = customLbl && (!curLabelA || /^custom(?:\s+policy)?$/i.test(String(curLabelA).trim()))
        ? customLbl
        : curLabelA;
      labelAEl.setAttribute?.("title", fullTitleA || displayA);
    }
    syncLabelBDom();
    syncSelectOptions(curPresetIdB, curLabelB, curHasOverrides);
  }

  function publishCompare(x) {
    if (!app?.state) return;
    app.state.compare = {
      x,
      simView: curSimViewB,
      lens: curLensB,
      colors: curColors,
      dim: curDim,
      label: curLabelB,
      presetId: curPresetIdB,
    };
  }

  function applyDividerPx(clientX) {
    if (!Number.isFinite(clientX)) return;
    const width = getViewportWidth();
    if (!(width > 0)) return;
    setDividerFrac(clientX / width);
  }

  // --- Window drag fallback listeners (active only during a drag) ---
  function onWinPointerMove(e) {
    if (!dragging || !openState) return;
    if (dragPointerId != null && e?.pointerId != null && e.pointerId !== dragPointerId) return;
    e?.preventDefault?.();
    applyDividerPx(e?.clientX);
  }

  function endDrag(e) {
    if (!dragging) return;
    if (dragPointerId != null && e?.pointerId != null && e.pointerId !== dragPointerId) return;
    dragging = false;
    const pid = dragPointerId;
    const capEl = dragCaptureEl || dividerEl;
    dragPointerId = null;
    dragCaptureEl = null;
    try {
      if (pid != null) capEl?.releasePointerCapture?.(pid);
    } catch { /* synthetic events */ }
    dividerEl?.classList?.remove?.("dragging");
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("pointermove", onWinPointerMove);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
    }
  }

  function buildDom() {
    if (typeof document === "undefined" || typeof document.createElement !== "function") return;
    el = document.createElement("div");
    el.id = "econsim-split-view";
    el.className = "es-split-view";
    el.hidden = true;
    if (el.style) {
      el.style.position = "fixed";
      el.style.inset = "0";
      el.style.zIndex = "9";
      el.style.pointerEvents = "none";
    }

    // Left plaque (Regime A)
    plaqueAEl = document.createElement("div");
    plaqueAEl.className = "es-split-plaque es-split-plaque-a";
    plaqueAEl.setAttribute?.("data-split-plaque", "a");
    if (plaqueAEl.style) plaqueAEl.style.pointerEvents = "auto";

    const tagA = document.createElement("span");
    tagA.className = "es-split-tag";
    tagA.textContent = "A";
    labelAEl = document.createElement("span");
    labelAEl.className = "es-split-label";
    labelAEl.setAttribute?.("data-split-label-a", "");
    labelAEl.textContent = curLabelA;
    plaqueAEl.appendChild?.(tagA);
    plaqueAEl.appendChild?.(labelAEl);

    // Right plaque (Regime B selector + Close Split button)
    plaqueBEl = document.createElement("div");
    plaqueBEl.className = "es-split-plaque es-split-plaque-b";
    plaqueBEl.setAttribute?.("data-split-plaque", "b");
    if (plaqueBEl.style) plaqueBEl.style.pointerEvents = "auto";

    const tagB = document.createElement("span");
    tagB.className = "es-split-tag";
    tagB.textContent = "B";

    selectBEl = document.createElement("select");
    selectBEl.className = "es-split-select";
    selectBEl.setAttribute?.("data-split-select-b", "");
    selectBEl.setAttribute?.("aria-label", "Compare regime (right side)");
    if (selectBEl.style) selectBEl.style.maxWidth = "200px";
    for (const preset of Object.values(PRESETS)) {
      const opt = document.createElement("option");
      opt.value = preset.id;
      opt.textContent = preset.short || preset.label;
      selectBEl.appendChild?.(opt);
    }

    labelBEl = document.createElement("span");
    labelBEl.className = "es-split-label es-split-label-b";
    labelBEl.setAttribute?.("data-split-label-b", "");
    labelBEl.textContent = formatSplitLabelB(curPresetIdB, curLabelB);

    closeBtnEl = document.createElement("button");
    closeBtnEl.type = "button";
    closeBtnEl.className = "es-split-close";
    closeBtnEl.setAttribute?.("data-split-close", "");
    closeBtnEl.setAttribute?.("aria-label", "Close split view");
    closeBtnEl.setAttribute?.("title", "Close Split View");
    closeBtnEl.textContent = "\u00d7";

    plaqueBEl.appendChild?.(tagB);
    plaqueBEl.appendChild?.(selectBEl);
    plaqueBEl.appendChild?.(labelBEl);
    plaqueBEl.appendChild?.(closeBtnEl);

    // Vertical draggable gold divider handle (desktop pointer-events live in econsim.css;
    // phones <= 700px make only .es-split-handle hit-testable via econsim-mobile.css).
    dividerEl = document.createElement("div");
    dividerEl.className = "es-split-divider";
    dividerEl.setAttribute?.("data-split-divider", "");
    dividerEl.setAttribute?.("role", "slider");
    dividerEl.setAttribute?.("tabindex", "0");
    dividerEl.setAttribute?.("aria-label", "Split view divider");
    dividerEl.setAttribute?.("aria-orientation", "horizontal");
    dividerEl.setAttribute?.("aria-valuemin", String(Math.round(SPLIT_MIN_FRAC * 100)));
    dividerEl.setAttribute?.("aria-valuemax", String(Math.round(SPLIT_MAX_FRAC * 100)));
    dividerEl.setAttribute?.("aria-valuenow", String(Math.round(dividerFrac * 100)));
    if (dividerEl.style) {
      dividerEl.style.position = "fixed";
      dividerEl.style.top = "calc(var(--topbar-h, 40px) + var(--econsim-h, 0px))";
      dividerEl.style.bottom = "0";
      dividerEl.style.transform = "translateX(-50%)";
      dividerEl.style.cursor = "ew-resize";
      dividerEl.style.touchAction = "none";
    }

    const lineEl = document.createElement("div");
    lineEl.className = "es-split-line";
    lineEl.setAttribute?.("aria-hidden", "true");

    gripEl = document.createElement("div");
    gripEl.className = "es-split-handle";
    gripEl.setAttribute?.("data-split-handle", "");
    gripEl.setAttribute?.("aria-hidden", "true");
    gripEl.textContent = "\u25c2\u25b8";

    dividerEl.appendChild?.(lineEl);
    dividerEl.appendChild?.(gripEl);

    el.appendChild?.(dividerEl);
    el.appendChild?.(plaqueAEl);
    el.appendChild?.(plaqueBEl);

    // Prevent clicks on plaques from leaking into map canvas handlers.
    const stopOnly = (e) => { e?.stopPropagation?.(); };
    plaqueAEl.addEventListener?.("pointerdown", stopOnly);
    plaqueBEl.addEventListener?.("pointerdown", stopOnly);

    selectBEl.addEventListener?.("change", (e) => {
      e?.stopPropagation?.();
      const nextId = selectBEl.value;
      curPresetIdB = nextId;
      curLabelB = defaultLabelForPreset(nextId, curLabelB);
      syncLabelBDom();
      if (app?.state?.compare) {
        app.state.compare.presetId = curPresetIdB;
        app.state.compare.label = curLabelB;
      }
      onChangeB?.(nextId);
    });

    closeBtnEl.addEventListener?.("click", (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      close();
    });

    dividerEl.addEventListener?.("pointerdown", (e) => {
      if (e?.button != null && e.button !== 0) return;
      if (!openState) return;
      e?.preventDefault?.();
      e?.stopPropagation?.();
      dragging = true;
      dragPointerId = e?.pointerId ?? null;
      dragCaptureEl = e?.target === gripEl ? gripEl : dividerEl;
      try {
        if (dragPointerId != null) dragCaptureEl?.setPointerCapture?.(dragPointerId);
      } catch { /* synthetic events */ }
      dividerEl.classList?.add?.("dragging");
      if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("pointermove", onWinPointerMove);
        window.addEventListener("pointerup", endDrag);
        window.addEventListener("pointercancel", endDrag);
      }
      if (Number.isFinite(e?.clientX)) applyDividerPx(e.clientX);
    });

    dividerEl.addEventListener?.("pointermove", (e) => {
      if (!dragging || !openState) return;
      if (dragPointerId != null && e?.pointerId != null && e.pointerId !== dragPointerId) return;
      e?.preventDefault?.();
      e?.stopPropagation?.();
      applyDividerPx(e?.clientX);
    });

    dividerEl.addEventListener?.("pointerup", (e) => {
      e?.stopPropagation?.();
      endDrag(e);
    });

    dividerEl.addEventListener?.("pointercancel", (e) => {
      e?.stopPropagation?.();
      endDrag(e);
    });

    dividerEl.addEventListener?.("keydown", (e) => {
      if (!openState) return;
      const step = e?.shiftKey ? 0.10 : 0.02;
      if (e?.key === "ArrowLeft") {
        e.preventDefault?.();
        e.stopPropagation?.();
        setDividerFrac(dividerFrac - step);
      } else if (e?.key === "ArrowRight") {
        e.preventDefault?.();
        e.stopPropagation?.();
        setDividerFrac(dividerFrac + step);
      } else if (e?.key === "Home") {
        e.preventDefault?.();
        e.stopPropagation?.();
        setDividerFrac(SPLIT_MIN_FRAC);
      } else if (e?.key === "End") {
        e.preventDefault?.();
        e.stopPropagation?.();
        setDividerFrac(SPLIT_MAX_FRAC);
      }
    });
  }

  buildDom();

  // Keep divider X in sync with canvas resizes while open (draw-only, no extra bake).
  const offResize = typeof app?.on === "function"
    ? app.on("resize", () => {
      if (!openState || !app?.state?.compare) return;
      const x = xFromFrac(dividerFrac);
      app.state.compare.x = x;
      syncDividerDom(x);
      app.requestDraw?.();
    })
    : null;

  function open({
    simViewB = null,
    lensB = null,
    labelA,
    labelB,
    presetIdB,
    xFrac,
    hasOverrides,
  } = {}) {
    if (destroyed) return;
    if (xFrac !== undefined) dividerFrac = clampFrac(xFrac);
    else if (!openState) dividerFrac = SPLIT_DEFAULT_FRAC;
    curSimViewB = simViewB;
    curLensB = lensB;
    curPresetIdB = presetIdB ?? simViewB?.presetId ?? "status_quo";
    curHasOverrides = hasOverrides !== undefined
      ? Boolean(hasOverrides)
      : (inferHasOverrides(undefined) || curPresetIdB === UNIFORM_COMPARE_ID);
    const svA = app?.state?.simView;
    const defaultLabelA = (typeof svA?.customLabel === "string" && svA.customLabel.trim())
      || svA?.presetLabel
      || defaultLabelForPreset(svA?.presetId, "Regime A");
    curLabelA = labelA ?? defaultLabelA;
    curLabelB = labelB ?? simViewB?.presetLabel ?? defaultLabelForPreset(curPresetIdB, "Status Quo 2025");

    resolveLensColors(curLensB);
    const x = xFromFrac(dividerFrac);
    openState = true;
    publishCompare(x);

    if (el) {
      if (typeof document !== "undefined" && document.body && !document.body.contains?.(el)) {
        document.body.appendChild?.(el);
      }
      el.hidden = false;
      syncPlaquesDom();
      syncDividerDom(x);
      document.body?.classList?.add?.("econsim-split-open");
    }

    if (typeof app?.invalidate === "function") app.invalidate();
    else app?.requestDraw?.();
    app?.emit?.("compare", app?.state?.compare ?? null);
  }

  function update({
    simViewB,
    lensB,
    labelA,
    labelB,
    presetIdB,
    hasOverrides,
  } = {}) {
    if (!openState || destroyed) return;
    let needsBake = false;
    if (simViewB !== undefined && simViewB !== curSimViewB) {
      curSimViewB = simViewB;
      needsBake = true;
    }
    if (lensB !== undefined && lensB !== curLensB) {
      curLensB = lensB;
      needsBake = true;
    }
    if (presetIdB !== undefined) curPresetIdB = presetIdB;
    if (hasOverrides !== undefined || app?.state?.simView) {
      curHasOverrides = inferHasOverrides(hasOverrides);
    }
    if (labelA !== undefined) curLabelA = labelA;
    if (labelB !== undefined) curLabelB = labelB;

    resolveLensColors(curLensB);
    const x = xFromFrac(dividerFrac);
    publishCompare(x);
    syncPlaquesDom();
    syncDividerDom(x);

    if (needsBake && typeof app?.invalidate === "function") {
      app.invalidate();
    } else {
      app?.requestDraw?.();
    }
    app?.emit?.("compare", app?.state?.compare ?? null);
  }

  function setDividerFrac(f) {
    dividerFrac = clampFrac(f);
    const x = xFromFrac(dividerFrac);
    if (openState && app?.state?.compare) {
      // Mutate x in place and request a blit-only frame: ZERO static re-bake, ZERO jank!
      app.state.compare.x = x;
      syncDividerDom(x);
      app.requestDraw?.();
    } else {
      syncDividerDom(x);
    }
    return dividerFrac;
  }

  function close({ silent = false } = {}) {
    endDrag();
    const wasOpen = openState;
    const hadCompare = Boolean(app?.state?.compare);
    openState = false;
    curHasOverrides = false;
    curSimViewB = null;
    curLensB = null;
    curColors = null;
    curDim = null;
    cachedLensRef = Symbol("uninitialized");

    if (app?.state) app.state.compare = null;

    if (el) {
      el.hidden = true;
      if (typeof document !== "undefined") {
        document.body?.classList?.remove?.("econsim-split-open");
      }
    }

    if (wasOpen || hadCompare) {
      if (typeof app?.invalidate === "function") app.invalidate();
      else app?.requestDraw?.();
      app?.emit?.("compare", null);
    }

    if (wasOpen && !silent) {
      onClose?.();
    }
  }

  function destroy() {
    if (destroyed) return;
    close({ silent: true });
    destroyed = true;
    if (typeof offResize === "function") offResize();
    el?.remove?.();
  }

  return {
    el,
    open,
    update,
    setDividerFrac,
    getDividerFrac: () => dividerFrac,
    isOpen: () => openState,
    getPresetB: () => curPresetIdB,
    close,
    destroy,
  };
}
