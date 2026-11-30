// Extension-owned X/OG permalink helper injected cleanly into core `#share-pop`.
// Zero edits to web/js/app/share.js: inserts after `[data-act="copy"]` so core's
// `.sp-item` focus target (`share.js:270`) and click switch (`share.js:284-300`) stay untouched.

import { decodeSimHash } from "../../sim/codec.js";
import { PRESETS } from "../../sim/params.js";
import { findScenarioByHash } from "../../sim/scenarios.js";
import { BASELINE_YEAR } from "../../sim/types.js";
import { SITE_ORIGIN, buildPostOnXUrl } from "./site.js";
import { encodeSimTransportToken } from "./cardToken.js";

const X_CARD_ATTR = "x-card";
const X_POST_ATTR = "x-post";
const CUSTOM_NOTE_ATTR = "custom-note";
const CURATED_CARD_STATUS = "Opens national view with X preview card";
const CUSTOM_CARD_STATUS = "Opens custom scenario with X preview card";
const X_POST_TITLE = "Post scenario on X with preview card";
const X_ICON_HTML =
  '<span aria-hidden="true" style="display:inline-grid;place-items:center;width:16px;font-weight:700;color:var(--gold-bright,#ecd08e)">&#120143;</span>';

function resolveOriginBase(originOverride) {
  let base = "";
  if (originOverride !== undefined) {
    base = typeof originOverride === "string" ? originOverride.trim() : "";
  } else if (SITE_ORIGIN) {
    base = SITE_ORIGIN.trim();
  } else if (typeof location !== "undefined" && typeof location?.origin === "string" && location.origin !== "null") {
    base = location.origin.trim();
  }
  return base.replace(/\/+$/, "");
}

function readLocationSimParam() {
  try {
    if (typeof location === "undefined" || typeof location.hash !== "string" || !location.hash) {
      return "";
    }
    const raw = location.hash.replace(/^#/, "");
    return new URLSearchParams(raw).get("sim")?.trim() || "";
  } catch {
    return "";
  }
}

function normalizeActiveLensMetric(lens) {
  if (!lens || lens.isSim !== true) return null;
  const raw = typeof lens.metric === "string" && lens.metric
    ? lens.metric
    : (typeof lens.id === "string" ? lens.id.replace(/^sim-/, "").replace(/-/g, "_") : "");
  return raw || null;
}

/**
 * Resolve the original validated v1/v2 legacy hash when the active session is replaying
 * an unedited legacy link (e.g. `#sim=2.sq.8*fm`), so `/c/<token>` preserves frozen legacy
 * comparison policies rather than dropping them during v3 re-encoding (Astra #4).
 */
function resolveLegacyReplayHash(app, rememberedLegacyHash) {
  const simView = app?.state?.simView;
  if (!simView || !(simView.isV1Legacy === true || simView.isV2Legacy === true)) {
    return null;
  }

  const candidates = [
    app?.state?.legacySimHash,
    app?.hash?.value?.("sim"),
    readLocationSimParam(),
    rememberedLegacyHash,
  ];
  const activeLens = normalizeActiveLensMetric(app?.state?.lens);

  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const cand = raw.trim();
    if (!cand) continue;
    const decoded = decodeSimHash(cand);
    if (!decoded || !(decoded.isV1Legacy || decoded.isV2Legacy)) continue;
    if (Number.isFinite(simView.turn) && decoded.turn !== simView.turn) continue;
    if (activeLens && decoded.lens && decoded.lens !== activeLens) continue;
    if (encodeSimTransportToken(cand)) return cand;
  }
  return null;
}

/**
 * Build the canonical `/s/<slug>/` permalink URL using SITE_ORIGIN when set,
 * falling back to `location.origin` (or relative `/s/<slug>/` if unavailable).
 */
export function buildScenarioCardUrl(slug, originOverride) {
  const cleanSlug = String(slug || "").trim().replace(/^\/+|\/+$/g, "");
  if (!cleanSlug) return "";
  const base = resolveOriginBase(originOverride);
  return base ? `${base}/s/${cleanSlug}/` : `/s/${cleanSlug}/`;
}

/**
 * Build the linkifier-safe `/c/<token>` permalink URL for any valid non-curated
 * simulation hash using `encodeSimTransportToken`.
 */
export function buildCustomCardUrl(simHash, originOverride) {
  const cleanHash = typeof simHash === "string" ? simHash.trim() : "";
  const token = encodeSimTransportToken(cleanHash);
  if (!token) return "";
  const base = resolveOriginBase(originOverride);
  return base ? `${base}/c/${token}` : `/c/${token}`;
}

async function copyText(text) {
  try {
    if (typeof navigator !== "undefined" && navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy path.
  }
  try {
    if (typeof document === "undefined" || !document.createElement || !document.body) return false;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute?.("readonly", "");
    if (ta.style) ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
    document.body.appendChild(ta);
    ta.select?.();
    const ok = typeof document.execCommand === "function" ? Boolean(document.execCommand("copy")) : false;
    ta.remove?.();
    return ok;
  } catch {
    return false;
  }
}

function presetLabelFor(presetId) {
  if (presetId === "uniform") return "Uniform";
  if (presetId && Object.hasOwn(PRESETS, presetId)) return PRESETS[presetId].label;
  if (presetId === "custom") return "Custom Policy";
  return "";
}

function resolvePostContext(app, target) {
  const sv = app?.state?.simView ?? null;
  const decoded = target?.hash ? decodeSimHash(target.hash) : null;
  const comparePreset = decoded?.comparePreset ?? app?.state?.compare?.presetIdB ?? null;
  const isCompare = Boolean(target?.scenario?.compare || comparePreset || app?.state?.compare);

  const baseYear = Number.isInteger(sv?.baseline?.year0) ? sv.baseline.year0 : BASELINE_YEAR;
  let year = null;
  if (Number.isInteger(decoded?.turn)) {
    year = baseYear + decoded.turn;
  } else if (Number.isInteger(sv?.year)) {
    year = sv.year;
  } else if (Number.isInteger(sv?.turn)) {
    year = baseYear + sv.turn;
  } else if (Number.isInteger(target?.scenario?.turn)) {
    year = baseYear + target.scenario.turn;
  }

  let title = "";
  if (target?.kind === "curated" && typeof target.scenario?.title === "string" && target.scenario.title.trim()) {
    title = target.scenario.title.trim();
  } else {
    const svMatchesDecoded = !decoded || !sv?.presetId || sv.presetId === decoded.presetId;
    let labelA = (svMatchesDecoded && typeof sv?.customLabel === "string" && sv.customLabel.trim())
      || (svMatchesDecoded && typeof sv?.presetLabel === "string" && sv.presetLabel.trim())
      || presetLabelFor(decoded?.presetId || sv?.presetId)
      || "";
    const fedCount = decoded?.stateOverrides
      ? Object.keys(decoded.stateOverrides).length
      : (Number.isInteger(sv?.stateOverrideCount) ? sv.stateOverrideCount : 0);
    if (fedCount > 0 && (!labelA || labelA === PRESETS.status_quo.label)) {
      labelA = `State Federalism (${fedCount} ${fedCount === 1 ? "state" : "states"})`;
    }
    if (isCompare) {
      const labelB = (typeof app?.state?.compare?.labelB === "string" && app.state.compare.labelB.trim())
        || presetLabelFor(comparePreset)
        || "";
      title = labelA && labelB ? `${labelA} vs. ${labelB}` : labelA;
    } else {
      title = labelA;
    }
  }

  return { title, year, isCompare };
}

function resolveShareTarget(app, originOverride, rememberedLegacyHash = null) {
  if (!app?.state?.simView) return null;

  const legacyHash = resolveLegacyReplayHash(app, rememberedLegacyHash);
  if (legacyHash) {
    const token = encodeSimTransportToken(legacyHash);
    const url = buildCustomCardUrl(legacyHash, originOverride);
    if (token && url) {
      return { kind: "custom", hash: legacyHash, token, url, isLegacy: true };
    }
  }

  const rawHash = typeof app.state.simHash === "string" ? app.state.simHash.trim() : "";
  if (rawHash) {
    const curated = findScenarioByHash(rawHash);
    if (curated) {
      const url = buildScenarioCardUrl(curated.slug, originOverride);
      if (url) return { kind: "curated", slug: curated.slug, hash: rawHash, url, scenario: curated };
    }
    const token = encodeSimTransportToken(rawHash);
    if (token) {
      const url = buildCustomCardUrl(rawHash, originOverride);
      if (url) return { kind: "custom", hash: rawHash, token, url };
    }
  }
  const fallback = app.state.simScenario;
  if (fallback && typeof fallback.hash === "string") {
    const curated = findScenarioByHash(fallback.hash);
    if (curated) {
      const url = buildScenarioCardUrl(curated.slug, originOverride);
      if (url) return { kind: "curated", slug: curated.slug, hash: curated.hash, url, scenario: curated };
    }
  }
  return null;
}

function findAnchorNextSibling(pop) {
  const children = Array.from(pop.children || []);
  const copyIdx = children.findIndex((el) => {
    const act = el?.dataset?.act ?? el?.getAttribute?.("data-act");
    return act === "copy";
  });
  if (copyIdx >= 0) {
    return children[copyIdx + 1] || null;
  }
  const statusIdx = children.findIndex((el) => el?.classList?.contains?.("sp-status"));
  return statusIdx >= 0 ? children[statusIdx] : null;
}

function insertAfterCopy(pop, node) {
  const ref = findAnchorNextSibling(pop);
  if (ref && typeof pop.insertBefore === "function") {
    pop.insertBefore(node, ref);
  } else {
    pop.appendChild(node);
  }
}

function insertAfterNode(pop, node, anchor) {
  const children = Array.from(pop.children || []);
  const anchorIdx = anchor ? children.indexOf(anchor) : -1;
  if (anchorIdx >= 0) {
    const next = children[anchorIdx + 1] || null;
    if (next === node) return;
    if (next && typeof pop.insertBefore === "function") {
      pop.insertBefore(node, next);
      return;
    }
  }
  pop.appendChild(node);
}

/**
 * Mount the `#share-pop` curated `/s/<slug>/` & custom `/c/<token>` X-card link & 1-click Post on X controller.
 * Cleans up all injected nodes in Explore mode (`!app.state.simView`) and on `destroy()`.
 *
 * @param {object} app
 * @param {{ origin?: string, copy?: (text: string) => Promise<boolean>|boolean }} [opts]
 */
export function mountShareLinks(app, opts = {}) {
  let destroyed = false;
  let btnEl = null;
  let postEl = null;
  let currentTarget = null;
  let currentPostUrl = null;
  let currentMode = "explore";
  let rememberedLegacyHash = null;

  const getPop = () => (typeof document !== "undefined" ? document.getElementById?.("share-pop") ?? null : null);
  const getShareBtn = () => (typeof document !== "undefined" ? document.getElementById?.("btn-share") ?? null : null);

  function captureLegacyHashFromEnvironment() {
    const raw = (typeof app?.state?.legacySimHash === "string" && app.state.legacySimHash.trim())
      || (typeof app?.hash?.value === "function" && app.hash.value("sim")?.trim())
      || readLocationSimParam();
    if (!raw) return;
    const dec = decodeSimHash(raw);
    if (dec && (dec.isV1Legacy || dec.isV2Legacy)) {
      rememberedLegacyHash = raw;
    }
  }

  captureLegacyHashFromEnvironment();

  function removeInjectedFromPop(pop) {
    if (btnEl) {
      btnEl.removeEventListener?.("click", onCopyCardClick);
      btnEl.remove?.();
      btnEl = null;
    }
    if (postEl) {
      postEl.removeEventListener?.("click", onPostOnXClick);
      postEl.remove?.();
      postEl = null;
    }
    currentPostUrl = null;
    if (pop) {
      for (const child of Array.from(pop.children || [])) {
        const tag = child?.getAttribute?.("data-econsim-share") ?? child?.dataset?.econsimShare;
        if (tag === X_CARD_ATTR || tag === X_POST_ATTR || tag === CUSTOM_NOTE_ATTR) {
          child.remove?.();
        }
      }
    }
  }

  async function onCopyCardClick(e) {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    if (destroyed || !currentTarget) return;
    const target = currentTarget;
    const pop = getPop();
    const status = pop?.querySelector?.(".sp-status") ?? null;
    const urlBox = pop?.querySelector?.(".sp-url") ?? null;
    const statusText = target.kind === "curated" ? CURATED_CARD_STATUS : CUSTOM_CARD_STATUS;
    const copier = typeof opts.copy === "function" ? opts.copy : copyText;
    const ok = await copier(target.url);
    if (destroyed) return;
    if (ok) {
      if (status) status.textContent = statusText;
      if (urlBox) urlBox.hidden = true;
      app?.ui?.toast?.("X card link copied");
      app?.emit?.("econsim:share-copied", {
        kind: target.kind,
        slug: target.kind === "curated" ? target.slug : "custom",
      });
    } else {
      if (status) status.textContent = statusText;
      if (urlBox) {
        urlBox.hidden = false;
        urlBox.value = target.url;
        urlBox.focus?.();
        urlBox.select?.();
      }
    }
  }

  function onPostOnXClick() {
    if (destroyed || !currentTarget) return;
    const target = currentTarget;
    app?.emit?.("econsim:share-copied", {
      kind: target.kind,
      slug: target.kind === "curated" ? target.slug : "custom",
      channel: "x_intent",
    });
  }

  function ensureCardButton(pop, target) {
    if (!btnEl) {
      btnEl = document.createElement("button");
      btnEl.type = "button";
      btnEl.className = "sp-item es-sp-xcard";
      btnEl.setAttribute?.("data-econsim-share", X_CARD_ATTR);
      btnEl.addEventListener?.("click", onCopyCardClick);
      insertAfterCopy(pop, btnEl);
    } else if (btnEl.parentNode !== pop) {
      insertAfterCopy(pop, btnEl);
    }

    currentTarget = target;
    const isCurated = target.kind === "curated";
    const statusText = isCurated ? CURATED_CARD_STATUS : CUSTOM_CARD_STATUS;
    btnEl.setAttribute?.("title", statusText);
    btnEl.setAttribute?.("data-card-kind", target.kind);

    if (isCurated) {
      btnEl.setAttribute?.("data-slug", target.slug);
      btnEl.removeAttribute?.("data-token");
      if (btnEl.dataset) delete btnEl.dataset.token;
    } else {
      btnEl.removeAttribute?.("data-slug");
      if (btnEl.dataset) delete btnEl.dataset.slug;
      btnEl.setAttribute?.("data-token", target.token);
    }

    const pathLabel = isCurated ? `/s/${target.slug}/` : "/c/\u2026";
    btnEl.innerHTML =
      `${X_ICON_HTML}<span>Copy X card link <span class="muted">${pathLabel}</span></span>`;

    const postCtx = resolvePostContext(app, target);
    const postUrl = buildPostOnXUrl({
      url: target.url,
      title: postCtx.title,
      year: postCtx.year,
      isCompare: postCtx.isCompare,
    });

    if (postUrl) {
      if (!postEl) {
        postEl = document.createElement("a");
        postEl.className = "sp-item es-sp-xpost";
        postEl.setAttribute?.("data-econsim-share", X_POST_ATTR);
        postEl.setAttribute?.("target", "_blank");
        postEl.setAttribute?.("rel", "noopener noreferrer");
        if (postEl.style) postEl.style.cssText = "text-decoration:none;color:inherit;";
        postEl.innerHTML = `${X_ICON_HTML}<span>Post on X <span class="muted">with preview card</span></span>`;
        postEl.addEventListener?.("click", onPostOnXClick);
        insertAfterNode(pop, postEl, btnEl);
      } else {
        insertAfterNode(pop, postEl, btnEl);
      }
      currentPostUrl = postUrl;
      postEl.setAttribute?.("href", postUrl);
      postEl.setAttribute?.("title", X_POST_TITLE);
      postEl.setAttribute?.("data-card-kind", target.kind);
      if (isCurated) {
        postEl.setAttribute?.("data-slug", target.slug);
        postEl.removeAttribute?.("data-token");
        if (postEl.dataset) delete postEl.dataset.token;
      } else {
        postEl.removeAttribute?.("data-slug");
        if (postEl.dataset) delete postEl.dataset.slug;
        postEl.setAttribute?.("data-token", target.token);
      }
    } else if (postEl) {
      postEl.removeEventListener?.("click", onPostOnXClick);
      postEl.remove?.();
      postEl = null;
      currentPostUrl = null;
    }
  }

  function sync() {
    if (destroyed) return;
    const sv = app?.state?.simView;
    if (!sv || !(sv.isV1Legacy === true || sv.isV2Legacy === true)) {
      rememberedLegacyHash = null;
    } else {
      captureLegacyHashFromEnvironment();
    }
    const pop = getPop();
    if (!pop) return;
    const target = resolveShareTarget(app, opts.origin, rememberedLegacyHash);
    if (!target) {
      currentMode = sv ? "custom" : "explore";
      currentTarget = null;
      removeInjectedFromPop(pop);
      return;
    }
    currentMode = target.kind;
    ensureCardButton(pop, target);
  }

  const offSimUpdate = typeof app?.on === "function" ? app.on("sim:update", () => sync()) : null;
  const offSim = typeof app?.on === "function" ? app.on("sim", () => sync()) : null;

  const shareBtn = getShareBtn();
  const onShareBtnClick = () => sync();
  shareBtn?.addEventListener?.("click", onShareBtnClick);

  let observer = null;
  const initialPop = getPop();
  if (initialPop && typeof MutationObserver === "function") {
    try {
      observer = new MutationObserver(() => {
        if (!initialPop.hidden) sync();
      });
      observer.observe(initialPop, { attributes: true, attributeFilter: ["hidden"] });
    } catch {
      observer = null;
    }
  }

  sync();

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof offSimUpdate === "function") offSimUpdate();
    if (typeof offSim === "function") offSim();
    shareBtn?.removeEventListener?.("click", onShareBtnClick);
    observer?.disconnect?.();
    observer = null;
    removeInjectedFromPop(getPop());
    currentMode = "explore";
    currentTarget = null;
    currentPostUrl = null;
    rememberedLegacyHash = null;
  }

  return {
    sync,
    destroy,
    getState: () => ({
      mode: currentMode,
      kind: currentTarget?.kind ?? null,
      slug: currentTarget?.kind === "curated" ? currentTarget.slug : null,
      token: currentTarget?.kind === "custom" ? currentTarget.token : null,
      url: currentTarget?.url ?? null,
      postUrl: currentPostUrl,
      destroyed,
    }),
  };
}
