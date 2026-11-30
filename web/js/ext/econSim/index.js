// Thin zero-cost extension entrypoint for the USACiv Economic Simulator.
// Installs the top-bar "Simulate" button and registers the `#sim=` hash key immediately,
// while deferring session.js, engine/regional modules, and macro_baseline.json until first use.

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
}

function injectSessionCss() {
  injectStyleLink("econsim-drawer-css", "../../../css/econsim-drawer.css");
  injectStyleLink("econsim-place-css", "../../../css/econsim-place.css");
  injectStyleLink("econsim-lab-css", "../../../css/econsim-lab.css");
}

/**
 * Install the Economic Simulator extension onto the core app API.
 * Never imports session.js or fetches macro_baseline.json unless `#sim=` is present
 * in the URL hash or the user activates the Simulate button.
 */
export function install(app) {
  injectCss();

  let session = null;
  let sessionPromise = null;
  let loading = false;
  let pendingRaw = app?.hash?.value?.("sim") ?? null;
  let loadSeq = 0;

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

  async function ensureSession() {
    if (session) return session;
    injectSessionCss();
    if (!sessionPromise) {
      loading = true;
      sessionPromise = import("./session.js")
        .then(({ createSimSession }) => {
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

  const api = {
    open,
    close,
    toggle,
    get isOpen() { return Boolean(session?.isOpen); },
    get isLoading() { return loading; },
    get pendingHash() { return pendingRaw; },
    get session() { return session; },
    unregisterHash,
  };
  if (app && typeof app === "object") app.econSim = api;
  return api;
}

export default { id: "econSim", install };
