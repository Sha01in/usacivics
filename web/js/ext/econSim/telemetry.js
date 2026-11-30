// Privacy-safe, zero-SDK, zero-cookie 4-milestone telemetry beacon for USACivics.
// Strictly gated on canonical production SITE_ORIGIN and Global Privacy Control (GPC).
// Never runs on localhost/Docker, never sends raw sim hashes or PII, never throws or logs errors.

import { decodeSimHash, encodeSimHash } from "../../sim/codec.js";
import { FLAGSHIP_SCENARIOS, findScenarioByHash } from "../../sim/scenarios.js";
import { SITE_ORIGIN } from "./site.js";

export const TELEMETRY_EVENTS = Object.freeze([
  "sim_opened",
  "policy_edited",
  "share_copied",
  "feedback_opened",
]);

export const TELEMETRY_LENSES = Object.freeze([
  "prosperity",
  "growth",
  "shortage",
  "trade",
  "migration",
]);

export const FEATURE_BITS = Object.freeze({
  rules: 1,
  federalism: 2,
  compare: 4,
  shock: 8,
});

const DEFAULT_DWELL_MS = 1500;
const EVENT_SET = new Set(TELEMETRY_EVENTS);
const CURATED_SLUGS = new Set(FLAGSHIP_SCENARIOS.map((sc) => sc.slug));

const LENS_NORMALIZE = Object.freeze({
  prosperity: "prosperity",
  "sim-prosperity": "prosperity",
  pr: "prosperity",
  growth: "growth",
  "sim-growth": "growth",
  gr: "growth",
  shortage: "shortage",
  "sim-shortage": "shortage",
  sh: "shortage",
  trade: "trade",
  trade_exposure: "trade",
  "trade-exposure": "trade",
  "sim-trade-exposure": "trade",
  tr: "trade",
  migration: "migration",
  "sim-migration": "migration",
  mg: "migration",
});

function normalizeOrigin(origin) {
  return typeof origin === "string" ? origin.trim().replace(/\/+$/, "") : "";
}

function normalizeLens(raw) {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase();
  return Object.hasOwn(LENS_NORMALIZE, key) ? LENS_NORMALIZE[key] : null;
}

function generatePageId() {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
  } catch {
    // Fall through to deterministic-format UUIDv4 fallback.
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === "x" ? r : ((r & 0x3) | 0x8);
    return v.toString(16);
  });
}

function clampTurn(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(20, Math.trunc(n)));
}

/**
 * Compute a turn- and lens-invariant policy fingerprint from a `#sim=` hash so
 * `policy_edited` fires ONLY on actual policy/civic/slider/federalism/shock/dial/compare edits
 * and never on turn scrubbing or lens switching (Fable S10a).
 *
 * @param {string|null|undefined} simHash
 * @returns {string|null}
 */
export function buildPolicyFingerprint(simHash) {
  if (typeof simHash !== "string" || !simHash.trim()) return null;
  const decoded = decodeSimHash(simHash.trim());
  if (!decoded) return null;
  try {
    return encodeSimHash({
      schedule: decoded.schedule,
      turn: 0,
      lens: "prosperity",
      rules: decoded.rules,
      shock: decoded.shock,
      stateOverrides: decoded.stateOverrides,
      comparePreset: decoded.comparePreset,
    });
  } catch {
    return null;
  }
}

/**
 * Build a strictly bounded, privacy-safe v1 telemetry payload containing ZERO raw sim hashes
 * and ZERO PII or free-form user strings.
 *
 * @param {{ event: string, pageId: string, app?: object|null, simHash?: string|null, slug?: string|null }} [opts]
 * @returns {{ v: 1, event: string, page_id: string, scenario: string, lens: string, turn: number, features: number }|null}
 */
export function buildTelemetryPayload({
  event,
  pageId,
  app = null,
  simHash = null,
  slug = null,
} = {}) {
  if (typeof event !== "string" || !EVENT_SET.has(event)) return null;
  if (typeof pageId !== "string" || !pageId.trim()) return null;

  const rawHash = (typeof simHash === "string" && simHash.trim())
    ? simHash.trim()
    : (typeof app?.state?.simHash === "string" ? app.state.simHash.trim() : "");
  const decoded = rawHash ? decodeSimHash(rawHash) : null;

  let scenario = "custom";
  if (typeof slug === "string" && CURATED_SLUGS.has(slug)) {
    scenario = slug;
  } else if (slug === "custom") {
    scenario = "custom";
  } else if (rawHash) {
    scenario = findScenarioByHash(rawHash)?.slug ?? "custom";
  } else if (typeof app?.state?.simScenario?.slug === "string" && CURATED_SLUGS.has(app.state.simScenario.slug)) {
    scenario = app.state.simScenario.slug;
  }

  let lens = null;
  const activeLens = app?.state?.lens;
  if (activeLens?.isSim) {
    lens = normalizeLens(activeLens.metric) || normalizeLens(activeLens.id);
  }
  if (!lens && decoded?.lens) {
    lens = normalizeLens(decoded.lens);
  }
  if (!lens) {
    lens = normalizeLens(app?.econSim?.session?.lensMetric) || "prosperity";
  }

  const rawTurn = Number.isFinite(decoded?.turn)
    ? decoded.turn
    : app?.state?.simView?.turn;
  const turn = clampTurn(rawTurn);

  let features = 0;
  const hasRules = Boolean(
    (decoded?.rules && Object.keys(decoded.rules).length > 0)
    || ((app?.state?.simView?.rulesCount ?? 0) > 0),
  );
  const hasFederalism = Boolean(
    (decoded?.stateOverrides && Object.keys(decoded.stateOverrides).length > 0)
    || ((app?.state?.simView?.stateOverrideCount ?? 0) > 0),
  );
  const hasCompare = Boolean(decoded?.comparePreset || app?.state?.compare);
  const hasShock = Boolean(
    (decoded?.shock?.id && decoded.shock.id !== "none")
    || (app?.state?.simView?.shock?.id && app.state.simView.shock.id !== "none"),
  );

  if (hasRules) features |= FEATURE_BITS.rules;
  if (hasFederalism) features |= FEATURE_BITS.federalism;
  if (hasCompare) features |= FEATURE_BITS.compare;
  if (hasShock) features |= FEATURE_BITS.shock;

  return {
    v: 1,
    event,
    page_id: pageId.trim(),
    scenario,
    lens,
    turn,
    features,
  };
}

/**
 * Mount the once-per-document 4-milestone telemetry controller.
 * Hard-gated on `currentOrigin === SITE_ORIGIN` and Global Privacy Control (`gpc !== true`).
 *
 * @param {object} app
 * @param {{ origin?: string, gpc?: boolean, dwellMs?: number, fetch?: typeof fetch, endpoint?: string }} [opts]
 */
export function mountTelemetry(app, opts = {}) {
  const prodOrigin = normalizeOrigin(SITE_ORIGIN);
  const currentOrigin = normalizeOrigin(
    opts.origin !== undefined
      ? opts.origin
      : (typeof location !== "undefined" ? location?.origin : ""),
  );
  const isGpcEnabled = () => Boolean(
    opts.gpc !== undefined
      ? opts.gpc
      : (typeof navigator !== "undefined" && navigator?.globalPrivacyControl === true),
  );

  if (!prodOrigin || currentOrigin !== prodOrigin || isGpcEnabled()) {
    return {
      active: false,
      getPageId: () => null,
      getSentEvents: () => [],
      destroy() {},
    };
  }

  const pageId = generatePageId();
  const dwellMs = Number.isFinite(opts.dwellMs) && opts.dwellMs >= 0
    ? Math.trunc(opts.dwellMs)
    : DEFAULT_DWELL_MS;
  const endpoint = typeof opts.endpoint === "string" && opts.endpoint.trim()
    ? opts.endpoint.trim()
    : "/api/stats";
  const fetchFn = typeof opts.fetch === "function"
    ? opts.fetch
    : (typeof fetch === "function" ? fetch : null);

  const sent = new Set();
  let destroyed = false;
  let dwellTimer = null;
  let initialPolicySig = null;

  function getActiveHash() {
    return typeof app?.state?.simHash === "string" ? app.state.simHash.trim() : "";
  }

  function clearDwellTimer() {
    if (dwellTimer != null) {
      clearTimeout(dwellTimer);
      dwellTimer = null;
    }
  }

  function send(event, extra = {}) {
    if (destroyed || sent.has(event) || !fetchFn) return false;
    if (isGpcEnabled()) return false;
    const payload = buildTelemetryPayload({
      event,
      pageId,
      app,
      simHash: extra.simHash ?? getActiveHash(),
      slug: extra.slug ?? null,
    });
    if (!payload) return false;

    sent.add(event);
    try {
      const result = fetchFn(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "omit",
        referrerPolicy: "origin",
        keepalive: true,
      });
      if (result && typeof result.catch === "function") {
        result.catch(() => {});
      }
    } catch {
      // Never disrupt UX or throw unhandled errors on network/CSP blocks.
    }
    return true;
  }

  function scheduleDwell() {
    if (destroyed || sent.has("sim_opened") || dwellTimer != null) return;
    dwellTimer = setTimeout(() => {
      dwellTimer = null;
      if (destroyed || !app?.state?.simView) return;
      if (!initialPolicySig) {
        const cur = getActiveHash();
        if (cur) initialPolicySig = buildPolicyFingerprint(cur);
      }
      send("sim_opened");
    }, dwellMs);
  }

  function onSimActive(nextHash) {
    const clean = typeof nextHash === "string" ? nextHash.trim() : getActiveHash();
    const nextSig = clean ? buildPolicyFingerprint(clean) : null;
    if (initialPolicySig === null) {
      if (nextSig) initialPolicySig = nextSig;
    } else if (nextSig && nextSig !== initialPolicySig) {
      send("policy_edited", { simHash: clean });
    }
    scheduleDwell();
  }

  function onSimInactive() {
    clearDwellTimer();
    initialPolicySig = null;
  }

  const offSim = typeof app?.on === "function"
    ? app.on("sim", (simView) => {
      if (destroyed) return;
      if (simView) onSimActive(getActiveHash());
      else onSimInactive();
    })
    : null;

  const offSimUpdate = typeof app?.on === "function"
    ? app.on("sim:update", (payload) => {
      if (destroyed) return;
      const view = payload && typeof payload === "object" ? payload.simView : null;
      if (!view && !app?.state?.simView) {
        onSimInactive();
        return;
      }
      const nextHash = typeof payload?.simHash === "string" ? payload.simHash.trim() : getActiveHash();
      onSimActive(nextHash);
    })
    : null;

  const offShareCopied = typeof app?.on === "function"
    ? app.on("econsim:share-copied", (info) => {
      if (destroyed || !app?.state?.simView) return;
      send("share_copied", { slug: info?.slug ?? null });
    })
    : null;

  const onDocClick = (e) => {
    if (destroyed) return;
    const target = e?.target;
    if (!target || typeof target.closest !== "function") return;
    const feedbackEl = target.closest("[data-econsim-feedback]");
    if (feedbackEl && app?.state?.simView) {
      send("feedback_opened");
      return;
    }
    const copyBtn = target.closest('[data-act="copy"]');
    if (copyBtn && copyBtn.closest("#share-pop") && app?.state?.simView) {
      send("share_copied");
    }
  };

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("click", onDocClick);
  }

  if (app?.state?.simView) {
    onSimActive(getActiveHash());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDwellTimer();
    if (typeof offSim === "function") offSim();
    if (typeof offSimUpdate === "function") offSimUpdate();
    if (typeof offShareCopied === "function") offShareCopied();
    if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("click", onDocClick);
    }
  }

  return {
    active: true,
    getPageId: () => pageId,
    getSentEvents: () => [...sent],
    destroy,
  };
}
