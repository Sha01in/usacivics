// Thin zero-cost extension entrypoint for USACivics.
// Installs the top-bar "Simulate" button, optional static welcome strip, and `#sim=` hash key,
// while deferring session.js, engine/regional modules, and macro_baseline.json until first use.

import { SIM_BRAND } from "./brand.js";

export const WELCOME_STORAGE_KEY = "usaciv.welcomeDismissed";

function injectStyleLink(id, relHref) {
  if (typeof document === "undefined" || !document.head) return;
  if (document.getElementById(id)) return;
  const l = document.createElement("link");
  l.id = id;
  l.rel = "stylesheet";
  l.href = new URL(relHref, import.meta.url).href;
  document.head.appendChild(l);
}

function injectCss() {
  injectStyleLink("econsim-css", "../../../css/econsim.css");
  injectStyleLink("econsim-mobile-css", "../../../css/econsim-mobile.css");
}

function injectSessionCss() {
  injectStyleLink("econsim-drawer-css", "../../../css/econsim-drawer.css");
  injectStyleLink("econsim-place-css", "../../../css/econsim-place.css");
  injectStyleLink("econsim-lab-css", "../../../css/econsim-lab.css");
  injectStyleLink("econsim-gallery-css", "../../../css/econsim-gallery.css");
}

function getStorage() {
  try {
    if (typeof window !== "undefined" && window && "localStorage" in window) {
      return window.localStorage;
    }
    const desc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    if (desc && "value" in desc) return desc.value;
  } catch {
    // Private browsing or blocked storage.
  }
  return null;
}

function isWelcomeDismissed() {
  try {
    return getStorage()?.getItem?.(WELCOME_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function persistWelcomeDismissed() {
  try {
    getStorage()?.setItem?.(WELCOME_STORAGE_KEY, "1");
  } catch {
    // Private browsing or headless test environments without localStorage.
  }
}

function hasLocationHash() {
  try {
    const raw = typeof location !== "undefined" && typeof location.hash === "string"
      ? location.hash.trim()
      : "";
    return raw.length > 0 && raw !== "#";
  } catch {
    return false;
  }
}

/**
 * Install the Economic Simulator extension onto the core app API.
 * Never imports session.js or fetches macro_baseline.json unless `#sim=` is present
 * in the URL hash or the user activates the Simulate button / Browse scenarios.
 */
export function install(app, { loadSession, loadTelemetry } = {}) {
  injectCss();

  let session = null;
  let sessionPromise = null;
  let telemetry = null;
  let telemetryPromise = null;
  let destroyed = false;
  let loading = false;
  let pendingRaw = app?.hash?.value?.("sim") ?? null;
  let loadSeq = 0;
  let welcomeEl = null;

  const btn = app?.ui?.addTopButton?.({
    id: "btn-sim",
    icon: "y-gold",
    label: "Simulate",
    title: "Economic Simulator: test U.S. fiscal, trade & institutional regimes",
    onClick: () => toggle(),
  });
  if (btn) btn.setAttribute("aria-pressed", "false");

  const syncButton = (active) => {
    btn?.setAttribute?.("aria-pressed", String(Boolean(active)));
  };

  function hideWelcome() {
    if (welcomeEl) {
      welcomeEl.hidden = true;
      welcomeEl.remove?.();
      welcomeEl = null;
    }
    if (typeof document !== "undefined") {
      const stray = document.getElementById?.("econsim-welcome");
      if (stray) {
        stray.hidden = true;
        stray.remove?.();
      }
    }
  }

  function dismissWelcome({ persist = true } = {}) {
    if (persist) persistWelcomeDismissed();
    hideWelcome();
  }

  function mountWelcome() {
    if (typeof document === "undefined" || !document.body) return null;
    if ((pendingRaw != null && String(pendingRaw).trim() !== "") || hasLocationHash()) return null;
    if (isWelcomeDismissed()) return null;

    hideWelcome();

    const el = document.createElement("aside");
    el.id = "econsim-welcome";
    el.className = "es-welcome";
    el.setAttribute?.("role", "region");
    el.setAttribute?.("aria-label", `${SIM_BRAND.name} overview`);

    const text = document.createElement("span");
    text.className = "es-welcome-text";
    text.textContent = "Policy simulator on this map. Stylized, not a forecast.";

    const actions = document.createElement("span");
    actions.className = "es-welcome-actions";

    const galleryBtn = document.createElement("button");
    galleryBtn.type = "button";
    galleryBtn.className = "es-welcome-btn";
    galleryBtn.setAttribute?.("data-act", "welcome-gallery");
    galleryBtn.textContent = "Browse scenarios";

    const aboutLink = document.createElement("a");
    aboutLink.className = "es-welcome-link";
    aboutLink.href = "/about";
    aboutLink.setAttribute?.("href", "/about");
    aboutLink.textContent = "About";

    const dismissBtn = document.createElement("button");
    dismissBtn.type = "button";
    dismissBtn.className = "es-welcome-dismiss";
    dismissBtn.setAttribute?.("data-act", "welcome-dismiss");
    dismissBtn.setAttribute?.("aria-label", "Dismiss welcome banner");
    dismissBtn.setAttribute?.("title", "Dismiss");
    dismissBtn.textContent = "\u2715";

    actions.appendChild(galleryBtn);
    actions.appendChild(aboutLink);
    actions.appendChild(dismissBtn);
    el.appendChild(text);
    el.appendChild(actions);

    el.addEventListener?.("pointerdown", (e) => e?.stopPropagation?.());
    galleryBtn.addEventListener?.("click", (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      hideWelcome();
      Promise.resolve(api.open({ openGallery: true })).catch(() => {});
    });
    dismissBtn.addEventListener?.("click", (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      dismissWelcome({ persist: true });
    });

    document.body.appendChild(el);
    return el;
  }

  function ensureTelemetry() {
    if (destroyed) return Promise.resolve(null);
    if (telemetry) return Promise.resolve(telemetry);
    if (!telemetryPromise) {
      const loader = typeof loadTelemetry === "function" ? loadTelemetry : () => import("./telemetry.js");
      telemetryPromise = Promise.resolve()
        .then(() => loader())
        .then((mod) => {
          if (!destroyed && typeof mod?.mountTelemetry === "function") {
            telemetry = mod.mountTelemetry(app);
          }
          return telemetry;
        })
        .catch(() => null);
    }
    return telemetryPromise;
  }

  async function ensureSession() {
    hideWelcome();
    injectSessionCss();
    if (session) return session;
    if (!sessionPromise) {
      loading = true;
      const loader = typeof loadSession === "function" ? loadSession : () => import("./session.js");
      sessionPromise = Promise.all([
        Promise.resolve().then(() => loader()),
        ensureTelemetry(),
      ])
        .then(([{ createSimSession }]) => {
          session = createSimSession(app, {
            getInitialHash: () => pendingRaw,
            onExit: () => {
              pendingRaw = null;
              syncButton(false);
            },
          });
          loading = false;
          return session;
        })
        .catch((err) => {
          loading = false;
          sessionPromise = null;
          console.error("econSim failed to load", err);
          app?.ui?.toast?.("Could not load the Economic Simulator.");
          throw err;
        });
    }
    return sessionPromise;
  }

  async function open(opts = {}) {
    hideWelcome();
    injectSessionCss();
    const seq = ++loadSeq;
    const s = await ensureSession();
    if (seq !== loadSeq) return s;
    const initialHash = opts.initialHash !== undefined ? opts.initialHash : pendingRaw;
    await s.open({ ...opts, initialHash });
    if (seq !== loadSeq) {
      if (s.isOpen) s.close({ skipHashSync: true });
      return s;
    }
    pendingRaw = null;
    syncButton(s.isOpen);
    if (opts.openGallery && s.isOpen && !s.isGalleryOpen?.() && !s.gallery?.isOpen?.()) {
      s.openGallery?.();
    }
    return s;
  }

  function close(opts = {}) {
    ++loadSeq;
    pendingRaw = null;
    if (session?.isOpen) session.close(opts);
    syncButton(false);
  }

  function toggle() {
    if (session?.isOpen || loading) {
      close();
      return Promise.resolve(null);
    }
    return open();
  }

  const unregisterHash = app?.hash?.register?.("sim", {
    history: false,
    get() {
      if (session?.isOpen) return session.getHashValue();
      if (loading || pendingRaw != null) return pendingRaw;
      return null;
    },
    set(raw) {
      if (raw == null || raw === "") {
        ++loadSeq;
        pendingRaw = null;
        if (session?.isOpen) session.close({ skipHashSync: true });
        syncButton(false);
        return;
      }
      hideWelcome();
      const targetRaw = String(raw);
      pendingRaw = targetRaw;
      const seq = ++loadSeq;
      ensureSession()
        .then(async (s) => {
          if (seq !== loadSeq || pendingRaw !== targetRaw) {
            if (s?.isOpen && pendingRaw == null) s.close({ skipHashSync: true });
            syncButton(Boolean(s?.isOpen));
            return;
          }
          if (s.isOpen) {
            await s.applyHashValue(targetRaw);
          } else {
            await s.open({ initialHash: targetRaw });
          }
          if (seq !== loadSeq) {
            if (s?.isOpen && pendingRaw == null) s.close({ skipHashSync: true });
            syncButton(Boolean(s?.isOpen));
            return;
          }
          pendingRaw = null;
          syncButton(s.isOpen);
        })
        .catch(() => {
          if (seq === loadSeq) {
            pendingRaw = null;
            syncButton(false);
          }
        });
    },
  });

  if (typeof app?.on === "function") {
    app.on("sim", (simView) => {
      if (simView) hideWelcome();
    });
  }

  function destroy() {
    destroyed = true;
    close({ skipHashSync: true });
    hideWelcome();
    try {
      telemetry?.destroy?.();
    } catch {
      // Ignore teardown errors.
    }
    telemetry = null;
    telemetryPromise = null;
    if (typeof unregisterHash === "function") unregisterHash();
  }

  const api = {
    open,
    close,
    toggle,
    destroy,
    dismissWelcome,
    get isOpen() { return Boolean(session?.isOpen); },
    get isLoading() { return loading; },
    get pendingHash() { return pendingRaw; },
    get session() { return session; },
    get telemetry() { return telemetry; },
    get welcomeEl() { return welcomeEl; },
    unregisterHash,
  };
  welcomeEl = mountWelcome();
  if (app && typeof app === "object") app.econSim = api;
  return api;
}

export default { id: "econSim", install };
