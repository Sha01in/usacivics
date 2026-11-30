// Extension-owned X/OG permalink helper injected cleanly into core `#share-pop`.
// Zero edits to web/js/app/share.js: inserts after `[data-act="copy"]` so core's
// `.sp-item` focus target (`share.js:270`) and click switch (`share.js:284-300`) stay untouched.

import { findScenarioByHash } from "../../sim/scenarios.js";
import { SITE_ORIGIN } from "./site.js";

const X_CARD_ATTR = "x-card";
const CUSTOM_NOTE_ATTR = "custom-note";
const X_CARD_STATUS = "Opens national view with X preview card";
const CUSTOM_NOTE_TEXT = "Copy link replays this exact run; X previews show the generic card.";

/**
 * Build the canonical `/s/<slug>/` permalink URL using SITE_ORIGIN when set,
 * falling back to `location.origin` (or relative `/s/<slug>/` if unavailable).
 */
export function buildScenarioCardUrl(slug, originOverride) {
  const cleanSlug = String(slug || "").trim().replace(/^\/+|\/+$/g, "");
  if (!cleanSlug) return "";
  let base = "";
  if (originOverride !== undefined) {
    base = typeof originOverride === "string" ? originOverride.trim() : "";
  } else if (SITE_ORIGIN) {
    base = SITE_ORIGIN.trim();
  } else if (typeof location !== "undefined" && typeof location?.origin === "string" && location.origin !== "null") {
    base = location.origin.trim();
  }
  base = base.replace(/\/+$/, "");
  return base ? `${base}/s/${cleanSlug}/` : `/s/${cleanSlug}/`;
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

function resolveCuratedScenario(app) {
  if (!app?.state?.simView) return null;
  const rawHash = typeof app.state.simHash === "string" ? app.state.simHash.trim() : "";
  if (rawHash) {
    return findScenarioByHash(rawHash);
  }
  const fallback = app.state.simScenario;
  if (fallback && typeof fallback.hash === "string") {
    return findScenarioByHash(fallback.hash);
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

/**
 * Mount the `#share-pop` curated X-card link / custom-run disclosure controller.
 * Cleans up all injected nodes in Explore mode (`!app.state.simView`) and on `destroy()`.
 *
 * @param {object} app
 * @param {{ origin?: string, copy?: (text: string) => Promise<boolean>|boolean }} [opts]
 */
export function mountShareLinks(app, opts = {}) {
  let destroyed = false;
  let btnEl = null;
  let noteEl = null;
  let currentSlug = null;
  let currentMode = "explore";

  const getPop = () => (typeof document !== "undefined" ? document.getElementById?.("share-pop") ?? null : null);
  const getShareBtn = () => (typeof document !== "undefined" ? document.getElementById?.("btn-share") ?? null : null);

  function removeInjectedFromPop(pop) {
    if (btnEl) {
      btnEl.remove?.();
      btnEl = null;
    }
    if (noteEl) {
      noteEl.remove?.();
      noteEl = null;
    }
    if (pop) {
      for (const child of Array.from(pop.children || [])) {
        const tag = child?.getAttribute?.("data-econsim-share") ?? child?.dataset?.econsimShare;
        if (tag === X_CARD_ATTR || tag === CUSTOM_NOTE_ATTR) {
          child.remove?.();
        }
      }
    }
  }

  async function onCopyCardClick(e) {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    if (destroyed || !currentSlug) return;
    const pop = getPop();
    const status = pop?.querySelector?.(".sp-status") ?? null;
    const urlBox = pop?.querySelector?.(".sp-url") ?? null;
    const url = buildScenarioCardUrl(currentSlug, opts.origin);
    const copier = typeof opts.copy === "function" ? opts.copy : copyText;
    const ok = await copier(url);
    if (destroyed) return;
    if (ok) {
      if (status) status.textContent = X_CARD_STATUS;
      if (urlBox) urlBox.hidden = true;
      app?.ui?.toast?.("X card link copied");
    } else {
      if (status) status.textContent = X_CARD_STATUS;
      if (urlBox) {
        urlBox.hidden = false;
        urlBox.value = url;
        urlBox.focus?.();
        urlBox.select?.();
      }
    }
  }

  function ensureCardButton(pop, sc) {
    if (noteEl) {
      noteEl.remove?.();
      noteEl = null;
    }
    if (!btnEl) {
      btnEl = document.createElement("button");
      btnEl.type = "button";
      btnEl.className = "sp-item es-sp-xcard";
      btnEl.setAttribute?.("data-econsim-share", X_CARD_ATTR);
      btnEl.setAttribute?.("title", X_CARD_STATUS);
      btnEl.addEventListener?.("click", onCopyCardClick);
      insertAfterCopy(pop, btnEl);
    } else if (btnEl.parentNode !== pop) {
      insertAfterCopy(pop, btnEl);
    }
    currentSlug = sc.slug;
    btnEl.setAttribute?.("data-slug", sc.slug);
    btnEl.innerHTML =
      `<span aria-hidden="true" style="display:inline-grid;place-items:center;width:16px;font-weight:700;color:var(--gold-bright,#ecd08e)">&#120143;</span>` +
      `<span>Copy X card link <span class="muted">/s/${sc.slug}/</span></span>`;
  }

  function ensureCustomNote(pop) {
    if (btnEl) {
      btnEl.remove?.();
      btnEl = null;
    }
    currentSlug = null;
    if (!noteEl) {
      noteEl = document.createElement("div");
      noteEl.className = "es-sp-note muted";
      noteEl.setAttribute?.("data-econsim-share", CUSTOM_NOTE_ATTR);
      if (noteEl.style) {
        noteEl.style.cssText = "font-size:11.5px;line-height:1.35;padding:4px 8px 6px;";
      }
      noteEl.textContent = CUSTOM_NOTE_TEXT;
      insertAfterCopy(pop, noteEl);
    } else {
      noteEl.textContent = CUSTOM_NOTE_TEXT;
      if (noteEl.parentNode !== pop) {
        insertAfterCopy(pop, noteEl);
      }
    }
  }

  function sync() {
    if (destroyed) return;
    const pop = getPop();
    if (!pop) return;
    const inSim = Boolean(app?.state?.simView);
    if (!inSim) {
      currentMode = "explore";
      currentSlug = null;
      removeInjectedFromPop(pop);
      return;
    }
    const curated = resolveCuratedScenario(app);
    if (curated) {
      currentMode = "curated";
      ensureCardButton(pop, curated);
    } else {
      currentMode = "custom";
      ensureCustomNote(pop);
    }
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
    if (btnEl) {
      btnEl.removeEventListener?.("click", onCopyCardClick);
    }
    removeInjectedFromPop(getPop());
    currentMode = "explore";
    currentSlug = null;
  }

  return {
    sync,
    destroy,
    getState: () => ({ mode: currentMode, slug: currentSlug, destroyed }),
  };
}
