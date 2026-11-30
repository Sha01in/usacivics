// Standalone Civ IV/V Curated Scenario Gallery Modal (#econsim-gallery).
// Typographic cards (no thumbnails) hydrated live from FLAGSHIP_SCENARIOS & PARAMS_V3.
// Pairs symmetric federalism scenarios (via `pairSlug`) into a single card with an
// interactive `⇄ Mirror` toggle. Capture-phase keydown traps focus & Escape cleanly
// while letting keyboard scrolling inside the modal body work without map pan.

import {
  FLAGSHIP_SCENARIOS,
  SCENARIO_BY_SLUG,
  SCENARIO_CATEGORIES,
  getScenarioHash,
} from "../../sim/scenarios.js";
import { encodeSimHash } from "../../sim/codec.js";
import { BASELINE_YEAR, MODEL_VERSION } from "../../sim/types.js";
import { esc } from "../../format.js";
import { SIM_BRAND } from "./brand.js";
import { renderSparklineSvg } from "./waterfall.js";

const MINUS = "\u2212";
const ELLIPSIS = "\u2026";
const ALL_CATEGORY = "All";

const MAP_HOTKEYS = new Set([
  "l", "r", "/", "?", "+", "=", "-", "_", "w", "a", "s", "d",
]);
const NAV_KEYS = new Set([
  "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown",
]);
const FOCUSABLE_SELECTOR = "button, input, select, textarea, a[href], [tabindex]";

function injectGalleryCss() {
  if (typeof document === "undefined" || !document.head) return;
  if (document.getElementById?.("econsim-gallery-css")) return;
  const link = document.createElement("link");
  link.id = "econsim-gallery-css";
  link.rel = "stylesheet";
  link.href = new URL("../../../css/econsim-gallery.css", import.meta.url).href;
  document.head.appendChild(link);
}

/**
 * Group flagship scenarios into display cards, pairing symmetric `pairSlug` entries
 * into a single interactive toggle card so neither direction is shown alone.
 */
export function buildScenarioCardGroups(scenarios = FLAGSHIP_SCENARIOS) {
  const bySlug = new Map();
  for (const sc of scenarios) {
    if (sc && sc.slug) bySlug.set(sc.slug, sc);
  }
  const seen = new Set();
  const groups = [];
  for (const sc of scenarios) {
    if (!sc || !sc.slug || seen.has(sc.slug)) continue;
    seen.add(sc.slug);
    let mirror = null;
    if (sc.pairSlug && !seen.has(sc.pairSlug)) {
      const partner = bySlug.get(sc.pairSlug) || SCENARIO_BY_SLUG[sc.pairSlug] || null;
      if (partner) {
        mirror = partner;
        seen.add(partner.slug);
      }
    }
    groups.push(Object.freeze({
      id: sc.slug,
      category: sc.category,
      primary: sc,
      mirror,
    }));
  }
  return Object.freeze(groups);
}

/**
 * Format a live scenario metric value according to its declared `format` spec.
 */
export function formatScenarioMetricValue(val, format) {
  if (val == null || !Number.isFinite(val)) return ELLIPSIS;
  if (format === "signed_pp1") {
    const pp = val * 100;
    if (Math.abs(pp) < 0.05) return "0.0 pp";
    const sign = pp > 0 ? "+" : MINUS;
    return `${sign}${Math.abs(pp).toFixed(1)} pp`;
  }
  if (format === "pp1") {
    return `${(val * 100).toFixed(1)} pp`;
  }
  if (format === "pct1") {
    return `${(val * 100).toFixed(1)}%`;
  }
  // Default: "signed_pct1"
  const pct = val * 100;
  if (Math.abs(pct) < 0.05) return "0.0%";
  const sign = pct > 0 ? "+" : MINUS;
  return `${sign}${Math.abs(pct).toFixed(1)}%`;
}

/**
 * Derive directional state-package label (e.g. `CA ↑ / TX·FL ↓`) from `simSpec.stateOverrides`.
 */
export function formatFederalismDirection(sc) {
  const ovs = sc?.simSpec?.stateOverrides;
  if (!ovs || typeof ovs !== "object") return "";
  const high = [];
  const low = [];
  for (const [abbr, pkg] of Object.entries(ovs)) {
    const td = Number(pkg?.taxDelta || 0);
    if (td > 0 || pkg?.housing === "exclusionary_zoning") {
      high.push(abbr);
    } else if (td < 0 || pkg?.housing === "by_right_abundance") {
      low.push(abbr);
    }
  }
  if (!high.length && !low.length) return "";
  const highStr = high.length ? `${high.join("\u00b7")} \u2191` : "";
  const lowStr = low.length ? `${low.join("\u00b7")} \u2193` : "";
  return [highStr, lowStr].filter(Boolean).join(" / ");
}

/**
 * Derive the canonical alternate-view hash for the secondary card button:
 * - Single-pane scenario -> Split Compare against Status Quo (or Uniform if state overrides active).
 * - Already-split scenario -> Open Single (same spec without comparePreset).
 */
export function getCompareActionHash(sc) {
  if (!sc || !sc.simSpec) return "";
  if (sc.compare) {
    return encodeSimHash({
      ...sc.simSpec,
      comparePreset: null,
    });
  }
  return encodeSimHash({
    ...sc.simSpec,
    comparePreset: sc.requiresRegional ? "uniform" : "status_quo",
  });
}

function extractSparkData(sc, preview) {
  if (!preview || preview.pending) return null;
  if (Array.isArray(preview.sparkActive) && preview.sparkActive.length > 0) {
    return {
      active: preview.sparkActive,
      sq: Array.isArray(preview.sparkSq) ? preview.sparkSq : [],
      zeroLine: Boolean(preview.sparkZeroLine),
    };
  }
  if (sc.requiresRegional && preview.proj?.turns?.length) {
    const active = [];
    const sq = [];
    for (let t = 0; t < preview.proj.turns.length; t++) {
      const states = preview.proj.turns[t].states || [];
      const stUp = sc.up?.stateAbbr ? states.find((s) => s.abbr === sc.up.stateAbbr) : null;
      const stDown = sc.down?.stateAbbr ? states.find((s) => s.abbr === sc.down.stateAbbr) : null;
      if (stUp) active.push(stUp.gdpVsSq ?? 0);
      if (stDown) sq.push(stDown.gdpVsSq ?? 0);
    }
    if (active.length) return { active, sq, zeroLine: true };
  }
  if (preview.traj?.turns?.length) {
    const useToday = sc.slug === "sugar-high-hangover";
    return {
      active: preview.traj.turns.map((tr) => (useToday ? tr.todayMed : tr.gdpHat)),
      sq: (preview.traj.sqTurns || []).map((tr) => (useToday ? tr.todayMed : tr.gdpHat)),
      zeroLine: false,
    };
  }
  return null;
}

function renderCardSparkHtml(sc, preview) {
  const spark = extractSparkData(sc, preview);
  if (!spark) {
    return `<span class="es-gal-spark-pending" aria-label="Computing trajectory preview">${ELLIPSIS}</span>`;
  }
  const lastAct = spark.active[spark.active.length - 1];
  const lastSq = spark.sq.length ? spark.sq[spark.sq.length - 1] : lastAct;
  const color = sc.requiresRegional
    ? "#c4a7fb"
    : (lastAct >= lastSq - 1e-6 ? "#7dc2b0" : "#e89578");
  const sqColor = sc.requiresRegional
    ? "rgba(232,149,120,0.75)"
    : "rgba(239,228,198,0.48)";
  return renderSparklineSvg(spark.active, spark.sq, {
    width: 112,
    height: 24,
    color,
    sqColor,
    zeroLine: spark.zeroLine,
    ariaLabel: `${sc.shortTitle} trajectory sparkline`,
  });
}

function isVisibleInModal(el, modal) {
  if (!el || el.disabled || el.hasAttribute?.("disabled")) return false;
  if (el.getAttribute?.("tabindex") === "-1") return false;
  let cur = el;
  while (cur && cur !== modal) {
    if (cur.hidden) return false;
    cur = cur.parentNode;
  }
  return true;
}

function getFocusableElements(modal) {
  const nodes = modal.querySelectorAll(FOCUSABLE_SELECTOR);
  const out = [];
  for (const node of nodes) {
    if (isVisibleInModal(node, modal)) out.push(node);
  }
  return out;
}

function isFormControl(target) {
  const tag = target?.tagName?.toUpperCase?.();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(target?.isContentEditable);
}

/**
 * Create the standalone Civ IV/V Curated Scenario Gallery modal (`#econsim-gallery`).
 *
 * @param {{
 *   scenarios?: readonly object[],
 *   onLaunch?: (hash: string, scenario: object) => void,
 *   onCompare?: (hash: string, scenario: object) => void,
 *   onPreview?: (list: readonly object[], onUpdate: (previews: object|Map) => void) => (object|Map|Promise<object|Map>|void),
 *   onClose?: () => void,
 * }} [opts]
 */
export function createScenarioGallery({
  scenarios = FLAGSHIP_SCENARIOS,
  onLaunch,
  onCompare,
  onPreview,
  onClose,
} = {}) {
  injectGalleryCss();

  const scenarioList = Array.isArray(scenarios) && scenarios.length ? scenarios : FLAGSHIP_SCENARIOS;
  const cardGroups = buildScenarioCardGroups(scenarioList);
  const categories = [ALL_CATEGORY, ...SCENARIO_CATEGORIES];

  let openState = false;
  let destroyed = false;
  let activeCategory = ALL_CATEGORY;
  let previouslyFocused = null;
  const mirroredGroups = new Set();
  const previewMap = new Map();

  const modal = document.createElement("div");
  modal.id = "econsim-gallery";
  modal.className = "modal es-gallery-modal";
  modal.hidden = true;
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "es-gallery-title");

  modal.innerHTML = `
    <div class="es-gallery-card panel" role="document">
      <header class="es-gallery-head">
        <div class="es-gallery-title-wrap">
          <span class="es-gallery-crest" aria-hidden="true">&#9733;</span>
          <div class="es-gallery-titles">
            <div class="es-gallery-kicker">Curated Scenario Gallery</div>
            <h2 id="es-gallery-title">Flagship Policy Scenarios</h2>
          </div>
        </div>
        <span class="es-disclaimer-pill es-gallery-disclaimer" title="${esc(SIM_BRAND.creditLine)}">${esc(SIM_BRAND.disclaimer)}</span>
        <button type="button" class="icon-btn es-gallery-close" data-close aria-label="Close Scenario Gallery">&times;</button>
      </header>
      <div class="es-gallery-filters" role="group" aria-label="Filter scenarios by category" data-gallery-filters></div>
      <div class="es-gallery-body" data-gallery-body tabindex="-1">
        <div class="es-gallery-grid" data-gallery-grid></div>
      </div>
      <footer class="es-gallery-foot">
        <span class="es-gallery-note">All figures computed live from ${esc(MODEL_VERSION)} &mdash; stylized simulations, not forecasts.</span>
      </footer>
    </div>
  `;

  const filtersEl = modal.querySelector("[data-gallery-filters]");
  const bodyEl = modal.querySelector("[data-gallery-body]");
  const gridEl = modal.querySelector("[data-gallery-grid]");

  function activeScenarioForGroup(group) {
    if (group.mirror && mirroredGroups.has(group.id)) return group.mirror;
    return group.primary;
  }

  function renderFilterPills() {
    if (!filtersEl) return;
    filtersEl.innerHTML = categories.map((cat) => {
      const count = cat === ALL_CATEGORY
        ? cardGroups.length
        : cardGroups.filter((g) => g.category === cat).length;
      const active = cat === activeCategory;
      return `<button type="button" class="es-gal-pill${active ? " active" : ""}" data-category="${esc(cat)}" aria-pressed="${active}">` +
        `<span class="es-gal-pill-lbl">${esc(cat)}</span>` +
        `<span class="es-gal-pill-cnt">${count}</span>` +
        `</button>`;
    }).join("");
  }

  function renderCardInnerHtml(group) {
    const sc = activeScenarioForGroup(group);
    const isPaired = Boolean(group.mirror);
    const isMirrored = isPaired && mirroredGroups.has(group.id);
    const preview = previewMap.get(sc.slug) || null;
    const upReady = preview && !preview.pending && Number.isFinite(preview.upValue);
    const downReady = preview && !preview.pending && Number.isFinite(preview.downValue);
    const upText = upReady ? formatScenarioMetricValue(preview.upValue, sc.up?.format) : ELLIPSIS;
    const downText = downReady ? formatScenarioMetricValue(preview.downValue, sc.down?.format) : ELLIPSIS;
    const sparkHtml = renderCardSparkHtml(sc, preview);

    const launchHash = getScenarioHash(sc);
    const altHash = getCompareActionHash(sc);
    const isSplit = Boolean(sc.compare);
    const launchLabel = isSplit ? "Launch Split" : "Launch";
    const altLabel = isSplit ? "Open Single" : "Split Compare";
    const yearLabel = `Y${sc.turn} \u00b7 ${BASELINE_YEAR + sc.turn}`;
    const dirLabel = isPaired ? formatFederalismDirection(sc) : "";

    const upTone = sc.up?.tone === "warn" ? "warn" : (sc.up?.tone === "neg" ? "down" : "up");
    const downTone = sc.down?.tone === "warn" ? "warn" : (sc.down?.tone === "pos" ? "up" : "down");
    const upGlyph = upTone === "warn" ? "\u25c6" : (upTone === "down" ? "\u25bc" : "\u25b2");
    const downGlyph = downTone === "warn" ? "\u25c6" : (downTone === "up" ? "\u25b2" : "\u25bc");

    return `
      <div class="es-gal-card-top">
        <span class="es-gal-kicker">${esc(sc.category)}</span>
        <div class="es-gal-badges">
          <span class="es-gal-year">${esc(yearLabel)}</span>
          ${isSplit ? `<span class="es-gal-split-tag">Split</span>` : ""}
          ${isPaired ? `
            <span class="es-gal-dir" data-mirror-dir>${esc(dirLabel)}</span>
            <button type="button" class="es-gal-mirror-btn${isMirrored ? " active" : ""}" data-mirror="${esc(group.id)}" aria-pressed="${isMirrored}" title="Swap state tax and zoning packages to test label-anonymous symmetry">\u21c4 Mirror</button>
          ` : ""}
        </div>
      </div>
      <h3 class="es-gal-title">${esc(sc.title)}</h3>
      <p class="es-gal-thesis">${esc(sc.thesis)}</p>
      <div class="es-gal-metrics">
        <div class="es-gal-metric-rows">
          <div class="es-gal-row es-gal-metric es-gal-up${upTone === "warn" ? " is-warn" : ""}" data-metric-tone="${esc(sc.up?.tone || "pos")}">
            <span class="es-gal-arrow ${upTone}" aria-hidden="true">${upGlyph}</span>
            <span class="es-gal-metric-lbl">${esc(sc.up?.label || "Upside")}</span>
            <span class="es-gal-metric-val ${upTone}${upReady ? "" : " is-pending"}" data-metric-up>${esc(upText)}</span>
          </div>
          <div class="es-gal-row es-gal-metric es-gal-down${downTone === "warn" ? " is-warn" : ""}" data-metric-tone="${esc(sc.down?.tone || "neg")}">
            <span class="es-gal-arrow ${downTone}" aria-hidden="true">${downGlyph}</span>
            <span class="es-gal-metric-lbl">${esc(sc.down?.label || "Tradeoff")}</span>
            <span class="es-gal-metric-val ${downTone}${downReady ? "" : " is-pending"}" data-metric-down>${esc(downText)}</span>
          </div>
        </div>
        <div class="es-gal-spark-wrap" data-spark-wrap>${sparkHtml}</div>
      </div>
      <div class="es-gal-actions">
        <button type="button" class="es-gal-btn es-gal-btn-primary" data-gal-act="launch" data-slug="${esc(sc.slug)}" data-hash="${esc(launchHash)}">${esc(launchLabel)}</button>
        <button type="button" class="es-gal-btn es-gal-btn-secondary" data-gal-act="compare" data-slug="${esc(sc.slug)}" data-hash="${esc(altHash)}">${esc(altLabel)}</button>
      </div>
    `;
  }

  function renderGrid() {
    if (!gridEl) return;
    const visibleGroups = activeCategory === ALL_CATEGORY
      ? cardGroups
      : cardGroups.filter((g) => g.category === activeCategory);

    gridEl.innerHTML = visibleGroups.map((group) => {
      const sc = activeScenarioForGroup(group);
      const isPaired = Boolean(group.mirror);
      return `<article class="es-gal-card${isPaired ? " is-paired" : ""}" data-card-id="${esc(group.id)}" data-slug="${esc(sc.slug)}" data-category="${esc(group.category)}">` +
        renderCardInnerHtml(group) +
        `</article>`;
    }).join("");
  }

  function hydrateVisibleCards() {
    if (!gridEl) return;
    const cards = Array.from(gridEl.children || []);
    for (const card of cards) {
      const slug = card.dataset?.slug || card.getAttribute?.("data-slug");
      if (!slug) continue;
      const sc = SCENARIO_BY_SLUG[slug] || scenarioList.find((s) => s.slug === slug);
      if (!sc) continue;
      const preview = previewMap.get(slug);
      if (!preview) continue;
      const upEl = card.querySelector("[data-metric-up]");
      const downEl = card.querySelector("[data-metric-down]");
      const sparkEl = card.querySelector("[data-spark-wrap]");
      const upReady = !preview.pending && Number.isFinite(preview.upValue);
      const downReady = !preview.pending && Number.isFinite(preview.downValue);
      if (upEl) {
        upEl.textContent = upReady ? formatScenarioMetricValue(preview.upValue, sc.up?.format) : ELLIPSIS;
        upEl.classList.toggle("is-pending", !upReady);
      }
      if (downEl) {
        downEl.textContent = downReady ? formatScenarioMetricValue(preview.downValue, sc.down?.format) : ELLIPSIS;
        downEl.classList.toggle("is-pending", !downReady);
      }
      if (sparkEl) {
        sparkEl.innerHTML = renderCardSparkHtml(sc, preview);
      }
    }
  }

  function applyPreviews(incoming) {
    if (destroyed || !incoming) return;
    const entries = incoming instanceof Map
      ? Array.from(incoming.entries())
      : (typeof incoming === "object" ? Object.entries(incoming) : []);
    let changed = false;
    for (const [slug, rec] of entries) {
      if (!slug || !rec || typeof rec !== "object") continue;
      const existing = previewMap.get(slug);
      if (existing && !existing.pending && rec.pending) continue;
      previewMap.set(slug, rec);
      changed = true;
    }
    if (changed && openState) {
      hydrateVisibleCards();
    }
  }

  function setCategory(cat) {
    const next = categories.includes(cat) ? cat : ALL_CATEGORY;
    if (next === activeCategory && gridEl && gridEl.children.length > 0) return;
    activeCategory = next;
    renderFilterPills();
    renderGrid();
  }

  function toggleMirror(groupId) {
    const group = cardGroups.find((g) => g.id === groupId);
    if (!group || !group.mirror) return;
    if (mirroredGroups.has(groupId)) mirroredGroups.delete(groupId);
    else mirroredGroups.add(groupId);

    const cardEl = gridEl?.querySelector?.(`[data-card-id="${groupId}"]`);
    const sc = activeScenarioForGroup(group);
    if (cardEl) {
      cardEl.setAttribute("data-slug", sc.slug);
      cardEl.innerHTML = renderCardInnerHtml(group);
      cardEl.querySelector(`[data-mirror="${groupId}"]`)?.focus?.();
    } else {
      renderGrid();
    }
  }

  function requestPreviews() {
    if (typeof onPreview !== "function") return;
    try {
      const result = onPreview(scenarioList, (updated) => {
        applyPreviews(updated);
      });
      if (result && typeof result.then === "function") {
        result.then((resolved) => {
          if (resolved) applyPreviews(resolved);
        }).catch(() => {});
      } else if (result && typeof result === "object") {
        applyPreviews(result);
      }
    } catch (err) {
      console.error("econSim gallery preview failed", err);
    }
  }

  function open(opts = {}) {
    if (destroyed) return;
    if (opts && typeof opts.category === "string" && categories.includes(opts.category)) {
      activeCategory = opts.category;
    }
    if (!openState) {
      previouslyFocused = typeof document !== "undefined" ? document.activeElement : null;
    }
    openState = true;
    modal.hidden = false;
    renderFilterPills();
    renderGrid();
    requestPreviews();
    const activePill = filtersEl?.querySelector?.(".es-gal-pill.active");
    (activePill || modal.querySelector("[data-close]") || bodyEl)?.focus?.();
  }

  function close({ silent = false } = {}) {
    if (!openState) return;
    openState = false;
    modal.hidden = true;
    if (
      previouslyFocused
      && typeof previouslyFocused.focus === "function"
      && (typeof document === "undefined" || !document.contains || document.contains(previouslyFocused))
    ) {
      previouslyFocused.focus();
    }
    previouslyFocused = null;
    if (!silent) onClose?.();
  }

  const onWindowKeyDown = (e) => {
    if (!openState) return;
    const rawKey = typeof e.key === "string" ? e.key : "";

    if (rawKey === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
      close();
      return;
    }

    if (rawKey === "Tab") {
      const focusables = getFocusableElements(modal);
      if (focusables.length === 0) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = typeof document !== "undefined" ? document.activeElement : null;
      const idx = active ? focusables.indexOf(active) : -1;
      if (e.shiftKey) {
        if (idx <= 0) {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
          last.focus?.();
        }
      } else if (idx === -1 || idx === focusables.length - 1) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
        first.focus?.();
      }
      return;
    }

    const lowKey = rawKey.length === 1 ? rawKey.toLowerCase() : rawKey;
    const inModal = Boolean(e.target && modal.contains?.(e.target));

    if (inModal && isFormControl(e.target) && (NAV_KEYS.has(rawKey) || rawKey === "Enter")) {
      return;
    }
    if (inModal && e.target?.tagName?.toUpperCase?.() === "BUTTON" && (rawKey === " " || rawKey === "Enter")) {
      return;
    }

    // Allow keyboard scrolling of .es-gallery-body even when focus is on a filter pill
    // (sibling of .es-gallery-body) without triggering map pan behind the modal.
    if (inModal && (NAV_KEYS.has(rawKey) || rawKey === " ")) {
      const inBody = Boolean(bodyEl && bodyEl.contains?.(e.target));
      if (!inBody && bodyEl && (rawKey === "ArrowUp" || rawKey === "ArrowDown" || rawKey === "PageUp" || rawKey === "PageDown")) {
        const pageStep = Math.max(160, Math.round((bodyEl.clientHeight || 400) * 0.85));
        const delta = rawKey === "ArrowDown" ? 64
          : rawKey === "ArrowUp" ? -64
          : rawKey === "PageDown" ? pageStep
          : -pageStep;
        if (typeof bodyEl.scrollBy === "function") {
          bodyEl.scrollBy({ top: delta });
        } else if (typeof bodyEl.scrollTop === "number") {
          bodyEl.scrollTop = Math.max(0, bodyEl.scrollTop + delta);
        }
        e.preventDefault();
      }
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
      return;
    }

    const isSearchShortcut = (e.ctrlKey || e.metaKey) && !e.altKey && lowKey === "k";
    if (isSearchShortcut || MAP_HOTKEYS.has(lowKey) || NAV_KEYS.has(rawKey) || rawKey === " ") {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
    }
  };

  const onModalKeyDown = (e) => {
    if (!openState) return;
    if (e.key !== "Tab") {
      e.stopPropagation();
    }
  };

  const onModalClick = (e) => {
    if (e.target === modal || e.target?.closest?.("[data-close]")) {
      close();
      return;
    }
    const pill = e.target?.closest?.(".es-gal-pill[data-category]");
    if (pill) {
      setCategory(pill.dataset.category);
      return;
    }
    const mirrorBtn = e.target?.closest?.("[data-mirror]");
    if (mirrorBtn) {
      toggleMirror(mirrorBtn.dataset.mirror);
      return;
    }
    const actBtn = e.target?.closest?.("[data-gal-act]");
    if (actBtn) {
      const act = actBtn.dataset.galAct;
      const slug = actBtn.dataset.slug;
      const sc = SCENARIO_BY_SLUG[slug] || scenarioList.find((s) => s.slug === slug);
      if (!sc) return;
      const hash = act === "compare" ? getCompareActionHash(sc) : getScenarioHash(sc);
      close({ silent: true });
      if (act === "compare") {
        if (typeof onCompare === "function") onCompare(hash, sc);
        else onLaunch?.(hash, sc);
      } else {
        onLaunch?.(hash, sc);
      }
    }
  };

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("keydown", onWindowKeyDown, true);
  }
  modal.addEventListener("keydown", onModalKeyDown);
  modal.addEventListener("click", onModalClick);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    openState = false;
    modal.hidden = true;
    previouslyFocused = null;
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("keydown", onWindowKeyDown, true);
    }
    modal.removeEventListener("keydown", onModalKeyDown);
    modal.removeEventListener("click", onModalClick);
    modal.remove?.();
  }

  return {
    el: modal,
    open,
    close,
    isOpen: () => openState,
    setCategory,
    applyPreviews,
    destroy,
  };
}
