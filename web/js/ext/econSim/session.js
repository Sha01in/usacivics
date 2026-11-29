// Simulation session controller: lazy baseline loading, deterministic engine & regional
// projection lifecycle, frame-safe autoplay, HUD/Civics coordination, and `#sim=` replay.

import { buildBaseline } from "../../sim/baseline.js";
import { run } from "../../sim/engine.js";
import { buildModelBook } from "../../sim/book.js";
import {
  getPresetPolicy,
  makeSchedule,
  detectPresetId,
  policyAtTurn,
  clonePolicy,
  PRESETS,
  DEFAULT_HORIZON,
  MAX_HORIZON,
} from "../../sim/presets.js";
import { encodeSimHash, decodeSimHash } from "../../sim/codec.js";
import { projectTurn } from "../../sim/regional.js";
import { BASELINE_YEAR } from "../../sim/types.js";
import { esc } from "../../format.js";
import { createSimView } from "./projection.js";
import { createSimHud } from "./hud.js";
import { createCivicsModal } from "./civics.js";
import { SIM_LENS_IDS, buildSimLens } from "./lenses.js";
import { registerShortageOverlay } from "./overlays.js";
import { registerSimShareDecorator } from "./shareCard.js";

const PLAY_INTERVAL_MS = 380;

const METRIC_TO_LENS_ID = Object.freeze({
  prosperity: "sim-prosperity",
  shortage: "sim-shortage",
  trade_exposure: "sim-trade-exposure",
});

const LENS_ID_TO_METRIC = Object.freeze({
  "sim-prosperity": "prosperity",
  "sim-shortage": "shortage",
  "sim-trade-exposure": "trade_exposure",
  "sim-trade_exposure": "trade_exposure",
  prosperity: "prosperity",
  shortage: "shortage",
  trade_exposure: "trade_exposure",
});

function toMetric(lensIdOrMetric) {
  return Object.hasOwn(LENS_ID_TO_METRIC, lensIdOrMetric)
    ? LENS_ID_TO_METRIC[lensIdOrMetric]
    : null;
}

function toLensId(lensIdOrMetric) {
  const m = toMetric(lensIdOrMetric) || "prosperity";
  const mapped = METRIC_TO_LENS_ID[m];
  if (Array.isArray(SIM_LENS_IDS) && SIM_LENS_IDS.includes(mapped)) return mapped;
  return mapped;
}

function presetLabelFor(presetId) {
  if (presetId && PRESETS[presetId]) return PRESETS[presetId].label;
  if (presetId === "custom") return "Custom Policy";
  return PRESETS.status_quo.label;
}

async function fetchMacroBaseline(app) {
  if (app?.data?.macro_baseline) return app.data.macro_baseline;
  if (typeof fetch === "function") {
    const res = await fetch("data/macro_baseline.json");
    if (!res.ok) throw new Error(`data/macro_baseline.json: HTTP ${res.status}`);
    return await res.json();
  }
  if (typeof app?.loadData === "function") {
    const loaded = await app.loadData("macro_baseline");
    if (loaded) return loaded;
  }
  throw new Error("econSim: unable to load data/macro_baseline.json");
}

function loadOptionalDataset(app, name) {
  if (app?.data && app.data[name] !== undefined) {
    return Promise.resolve(app.data[name]);
  }
  if (typeof app?.loadData === "function") {
    return Promise.resolve(app.loadData(name)).catch(() => null);
  }
  return Promise.resolve(null);
}

/**
 * Create the persistent Economic Simulator session controller (never a mode, never a dock).
 *
 * @param {object} app - Core USACiv extension API
 * @param {{ getInitialHash?: () => (string|null), onExit?: () => void, onStateChange?: (snap: object) => void }} [opts]
 */
export function createSimSession(app, { getInitialHash, onExit, onStateChange } = {}) {
  let baseline = null;
  let baselinePromise = null;
  let cachedBook = null;

  let isOpen = false;
  let openToken = 0;
  let rev = 0;
  let horizon = DEFAULT_HORIZON;
  let turn = 0;
  let schedule = makeSchedule("status_quo");
  let presetId = "status_quo";
  let activeMetric = "prosperity";
  let trajectory = null;
  let regional = null;

  let playing = false;
  let playRaf = 0;
  let playTimer = 0;

  let savedExploreLens = null;
  let hasSavedExploreLens = false;
  let savedTurnHtml = null;
  let hasSavedTurnHtml = false;

  let cleanupOverlay = null;
  let cleanupShare = null;
  let hud = null;
  let civics = null;
  let hudMounted = false;
  let civicsMounted = false;
  let clearingStaleLens = false;

  // Persistent B1/S5 guard: clear any stale sim lens restored by Advisors after exit,
  // and keep HUD lens pills in sync if the user switches lenses via `L` or legend close.
  const offLens = typeof app?.on === "function"
    ? app.on("lens", (lens) => {
      if (!isOpen) {
        if (lens?.isSim && !clearingStaleLens) {
          clearingStaleLens = true;
          try {
            app.setLens?.(null);
          } finally {
            clearingStaleLens = false;
          }
        }
        return;
      }
      if (lens?.isSim) {
        const m = toMetric(lens.id);
        if (m) {
          activeMetric = m;
          hud?.setLens?.(m);
        }
      } else {
        hud?.setLens?.(null);
      }
    })
    : null;

  function syncHash({ immediate = false } = {}) {
    if (!app?.hash) return;
    if (immediate) {
      (app.hash.soon || app.hash.update || app.hash.schedule)?.();
    } else {
      (app.hash.update || app.hash.schedule || app.hash.soon)?.();
    }
  }

  function currentTurnState() {
    return trajectory?.turns?.[turn] || null;
  }

  function currentSqState() {
    return trajectory?.sqTurns?.[turn] || currentTurnState();
  }

  function editablePolicy() {
    // If a reform is queued for turn + 1, surface it when reopening Civics before stepping.
    const nextEntry = schedule.find((e) => e.turn === turn + 1);
    if (nextEntry) return clonePolicy(nextEntry.policy);
    return clonePolicy(policyAtTurn(schedule, turn));
  }

  function getStateSnapshot() {
    const turnState = currentTurnState();
    const sqTurnState = currentSqState();
    const year = turnState?.year ?? (baseline?.year0 ?? BASELINE_YEAR) + turn;
    return {
      open: isOpen,
      rev,
      turn,
      year,
      horizon,
      presetId,
      presetLabel: presetLabelFor(presetId),
      policy: turnState?.policy ?? policyAtTurn(schedule, turn),
      schedule,
      trajectory,
      turnState,
      sqTurnState,
      national: turnState,
      sqNational: sqTurnState,
      regional,
      baseline,
      lensMetric: activeMetric,
      lensId: toLensId(activeMetric),
      playing,
      simView: app?.state?.simView ?? null,
    };
  }

  async function ensureBaseline() {
    if (baseline) return baseline;
    if (!baselinePromise) {
      baselinePromise = Promise.all([
        fetchMacroBaseline(app),
        loadOptionalDataset(app, "trade"),
        loadOptionalDataset(app, "districts"),
      ])
        .then(([macro, trade, districts]) => {
          baseline = buildBaseline({
            nation: app?.data?.nation,
            states: app?.data?.states ?? null,
            cities: app?.data?.cities ?? null,
            counties: app?.data?.counties ?? null,
            trade: trade ?? null,
            world: app?.data?.world ?? null,
            districts: districts ?? null,
            macro,
          });
          return baseline;
        })
        .catch((err) => {
          baselinePromise = null;
          throw err;
        });
    }
    return baselinePromise;
  }

  function ensureUi() {
    if (!hud) {
      hud = createSimHud({
        onStep: (delta = 1) => {
          stopPlay();
          step(delta);
        },
        onSetTurn: (targetTurn) => {
          stopPlay();
          setTurn(targetTurn);
        },
        onPlayToggle: () => togglePlay(),
        onReset: () => reset(),
        onOpenCivics: () => openCivicsModal("civics"),
        onOpenBook: () => openCivicsModal("book"),
        onLensChange: (metricOrId) => setLensId(metricOrId),
        onShare: () => openShare(),
        onClose: () => close(),
        onSelectCity: (item) => selectCity(item),
      });
    }
    if (!civics) {
      civics = createCivicsModal({
        getBookData: () => (cachedBook ??= buildModelBook()),
        onApply: (policy, meta) => {
          applyPolicy(policy, {
            mode: meta?.mode === "enact" ? "enact" : "restart",
            presetId: meta?.presetId,
            resetTurn: meta?.resetTurn === true,
          });
        },
      });
    }
  }

  function mountUi() {
    ensureUi();
    if (typeof document === "undefined" || !document.body) return;
    if (!hudMounted) {
      hud.mount(document.body);
      hudMounted = true;
    } else {
      hud.show();
    }
    if (!civicsMounted && civics?.el) {
      if (!document.body.contains?.(civics.el)) document.body.appendChild(civics.el);
      civicsMounted = true;
    }
    document.body.classList?.add?.("econsim-open");
  }

  function unmountUi() {
    if (civics) {
      civics.close();
      civics.el?.remove?.();
      civicsMounted = false;
    }
    if (hud) {
      hud.hide();
      hud.el?.remove?.();
      hudMounted = false;
    }
    if (typeof document !== "undefined") {
      document.body?.classList?.remove?.("econsim-open");
      document.documentElement?.style?.setProperty?.("--econsim-h", "0px");
    }
  }

  function openCivicsModal(tab = "civics") {
    if (!isOpen) return;
    stopPlay();
    ensureUi();
    const st = currentTurnState();
    const year = st?.year ?? (baseline?.year0 ?? BASELINE_YEAR) + turn;
    const baselineDeficitGdp = trajectory?.sqTurns?.[0]?.deficitGdp ?? trajectory?.turns?.[0]?.deficitGdp;
    civics.open({
      tab,
      policy: editablePolicy(),
      turn,
      year,
      baselineDeficitGdp,
    });
  }

  function openShare() {
    app?.hash?.flush?.();
    if (typeof app?.share?.open === "function") {
      app.share.open();
      return;
    }
    if (typeof document !== "undefined") {
      document.getElementById("btn-share")?.click?.();
    }
  }

  function updateTopbarTurn(year, label) {
    if (typeof document === "undefined") return;
    const turnEl = document.getElementById("turn");
    if (!turnEl) return;
    turnEl.innerHTML = `Turn <b>${esc(String(year))}</b> · ${esc(label)}`;
  }

  function recomputeTrajectory() {
    trajectory = run(baseline, schedule, { horizon, presetId });
  }

  function publish({ skipHashSync = false } = {}) {
    if (!isOpen || !baseline || !trajectory) return null;
    const turnState = trajectory.turns[turn];
    const sqTurnState = trajectory.sqTurns[turn] || turnState;
    regional = projectTurn(baseline, turnState, sqTurnState);
    rev += 1;

    const presetLabel = presetLabelFor(presetId);
    const simView = createSimView({
      rev,
      turn,
      year: turnState.year,
      presetId,
      presetLabel,
      policy: turnState.policy,
      national: turnState,
      sqNational: sqTurnState,
      regional,
      baseline,
    });

    if (app?.state) app.state.simView = simView;

    const lensId = toLensId(activeMetric);
    const simLens = buildSimLens(lensId, baseline, regional, rev, {
      turn,
      year: turnState.year,
      presetId,
      presetLabel,
      national: turnState,
      sqNational: sqTurnState,
      simView,
    });
    app?.setLens?.(simLens);
    app?.invalidate?.();

    hud?.update({
      trajectory,
      turn,
      turnState,
      sqTurnState,
      regional,
      presetId,
      activeLens: activeMetric,
      playing,
    });
    updateTopbarTurn(turnState.year, presetLabel);

    if (!skipHashSync) syncHash();
    onStateChange?.(getStateSnapshot());
    return simView;
  }

  function stopPlay() {
    playing = false;
    if (playRaf && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(playRaf);
    }
    playRaf = 0;
    if (playTimer) clearTimeout(playTimer);
    playTimer = 0;
  }

  function scheduleNextTick() {
    if (!playing || !isOpen) return;
    const startedAt = Date.now();
    const afterPaint = () => {
      playRaf = 0;
      if (!playing || !isOpen) return;
      const wait = Math.max(0, PLAY_INTERVAL_MS - (Date.now() - startedAt));
      playTimer = setTimeout(() => {
        playTimer = 0;
        if (!playing || !isOpen) return;
        if (turn >= horizon) {
          stopPlay();
          hud?.setPlaying?.(false);
          return;
        }
        step(1);
        if (turn >= horizon) {
          stopPlay();
          hud?.setPlaying?.(false);
          return;
        }
        scheduleNextTick();
      }, wait);
    };
    if (typeof requestAnimationFrame === "function") {
      playRaf = requestAnimationFrame(afterPaint);
    } else {
      afterPaint();
    }
  }

  function togglePlay() {
    if (!isOpen || !baseline) return false;
    if (playing) {
      stopPlay();
      hud?.setPlaying?.(false);
      return false;
    }
    if (turn >= horizon) {
      turn = 0;
      publish();
    }
    playing = true;
    hud?.setPlaying?.(true);
    scheduleNextTick();
    return true;
  }

  function hydrateDecoded(decoded) {
    schedule = makeSchedule(decoded.schedule);
    presetId = decoded.presetId && PRESETS[decoded.presetId] && detectPresetId(schedule) === decoded.presetId
      ? decoded.presetId
      : detectPresetId(schedule);
    turn = Math.max(0, Math.min(MAX_HORIZON, decoded.turn));
    horizon = turn > DEFAULT_HORIZON ? MAX_HORIZON : DEFAULT_HORIZON;
    activeMetric = toMetric(decoded.lens) || "prosperity";
    recomputeTrajectory();
  }

  async function open({ initialHash, openCivics = false, presetId: initialPreset } = {}) {
    const myToken = ++openToken;
    await ensureBaseline();
    if (myToken !== openToken) return api;

    const rawHash = initialHash !== undefined ? initialHash : getInitialHash?.();
    let skipHashSync = false;
    if (rawHash != null && rawHash !== "") {
      const decoded = decodeSimHash(String(rawHash));
      if (decoded) {
        stopPlay();
        hydrateDecoded(decoded);
        skipHashSync = true;
      } else {
        app?.ui?.toast?.("Simulation link could not be decoded — showing 2025 baseline.");
        if (!trajectory) {
          schedule = makeSchedule("status_quo");
          presetId = "status_quo";
          turn = 0;
          horizon = DEFAULT_HORIZON;
          activeMetric = "prosperity";
          recomputeTrajectory();
        }
      }
    } else if (initialPreset && PRESETS[initialPreset]) {
      stopPlay();
      schedule = makeSchedule(initialPreset);
      presetId = initialPreset;
      turn = 0;
      horizon = DEFAULT_HORIZON;
      recomputeTrajectory();
    } else if (!trajectory) {
      schedule = makeSchedule("status_quo");
      presetId = "status_quo";
      turn = 0;
      horizon = DEFAULT_HORIZON;
      activeMetric = "prosperity";
      recomputeTrajectory();
    }

    const wasOpen = isOpen;
    if (!wasOpen) {
      if (!hasSavedExploreLens) {
        const curLens = app?.state?.lens ?? null;
        savedExploreLens = curLens && curLens.rev == null ? curLens : null;
        hasSavedExploreLens = true;
      }
      if (!hasSavedTurnHtml && typeof document !== "undefined") {
        const turnEl = document.getElementById("turn");
        if (turnEl) {
          savedTurnHtml = turnEl.innerHTML;
          hasSavedTurnHtml = true;
        }
      }
      try {
        mountUi();
        cleanupOverlay = registerShortageOverlay(app);
        cleanupShare = registerSimShareDecorator(app, getStateSnapshot);
        isOpen = true;
      } catch (err) {
        close({ skipHashSync: true });
        throw err;
      }
    }

    publish({ skipHashSync });
    if (openCivics) openCivicsModal("civics");
    return api;
  }

  function step(delta = 1) {
    if (!isOpen || !baseline || !trajectory) return null;
    const d = Math.trunc(Number(delta));
    if (!Number.isFinite(d) || d === 0) return currentTurnState();
    const nextTurn = Math.max(0, Math.min(MAX_HORIZON, turn + d));
    if (nextTurn === turn) return currentTurnState();
    if (nextTurn > horizon) {
      horizon = MAX_HORIZON;
      recomputeTrajectory();
    }
    turn = nextTurn;
    publish();
    return currentTurnState();
  }

  function setTurn(targetTurn) {
    if (!isOpen || !baseline || !trajectory) return null;
    stopPlay();
    const nextTurn = Math.max(0, Math.min(MAX_HORIZON, Math.trunc(Number(targetTurn))));
    if (!Number.isFinite(nextTurn)) return currentTurnState();
    if (nextTurn > horizon) {
      horizon = MAX_HORIZON;
      recomputeTrajectory();
    }
    turn = nextTurn;
    publish();
    return currentTurnState();
  }

  function applyPolicy(policy, { mode = "restart", presetId: hintPresetId, resetTurn = false } = {}) {
    if (!isOpen || !baseline) return null;
    stopPlay();
    const cleanPolicy = typeof policy === "string" ? getPresetPolicy(policy) : clonePolicy(policy);

    if (mode === "enact" && turn > 0) {
      const reformTurn = Math.min(MAX_HORIZON, turn + 1);
      const kept = schedule.filter((entry) => entry.turn <= turn);
      schedule = makeSchedule(kept, [{ turn: reformTurn, policy: cleanPolicy }]);
      presetId = detectPresetId(schedule);
      if (reformTurn > horizon) horizon = MAX_HORIZON;
    } else {
      schedule = makeSchedule(cleanPolicy);
      const detected = detectPresetId(schedule);
      presetId = hintPresetId && PRESETS[hintPresetId] && detected === hintPresetId
        ? hintPresetId
        : detected;
      if (resetTurn) {
        turn = 0;
        horizon = DEFAULT_HORIZON;
      }
    }

    recomputeTrajectory();
    return publish();
  }

  function applyPreset(id, opts = {}) {
    return applyPolicy(getPresetPolicy(id), { mode: "restart", presetId: id, ...opts });
  }

  function reset() {
    if (!isOpen || !baseline) return null;
    stopPlay();
    const basePolicy = schedule[0]?.policy ?? getPresetPolicy("status_quo");
    schedule = makeSchedule(basePolicy);
    presetId = detectPresetId(schedule);
    turn = 0;
    horizon = DEFAULT_HORIZON;
    recomputeTrajectory();
    return publish();
  }

  function setLensId(lensId) {
    const metric = toMetric(lensId);
    if (!metric) return false;
    activeMetric = metric;
    hud?.setLens?.(activeMetric);
    if (isOpen && baseline && trajectory) {
      publish();
    }
    return true;
  }

  function selectCity(cityItem) {
    if (!cityItem) return false;
    let cityObj = null;
    if (typeof cityItem === "string") {
      cityObj = app?.cityById?.get?.(cityItem) || app?.data?.cities?.find?.((c) => c.id === cityItem) || null;
    } else if (cityItem.cell != null) {
      cityObj = cityItem;
    } else if (cityItem.id != null) {
      const id = String(cityItem.id);
      cityObj = app?.cityById?.get?.(id) || app?.data?.cities?.find?.((c) => c.id === id) || null;
    }
    if (!cityObj) return false;
    if (typeof app?.selectCity === "function") {
      app.selectCity(cityObj, { fly: true });
      return true;
    }
    if (typeof app?.focusCity === "function") {
      app.focusCity(cityObj);
      return true;
    }
    return false;
  }

  function getHashValue() {
    if (!isOpen) return null;
    return encodeSimHash({
      presetId,
      schedule,
      turn,
      lens: activeMetric,
    });
  }

  async function applyHashValue(raw) {
    if (raw == null || raw === "") {
      if (isOpen) close({ skipHashSync: true });
      return false;
    }
    const decoded = decodeSimHash(String(raw));
    if (!decoded) return false;
    if (!isOpen) {
      await open({ initialHash: String(raw) });
      return isOpen;
    }
    stopPlay();
    await ensureBaseline();
    hydrateDecoded(decoded);
    publish({ skipHashSync: true });
    return true;
  }

  function close({ skipHashSync = false } = {}) {
    openToken += 1;
    stopPlay();
    const wasOpen = isOpen;
    const hasBodyFlag = typeof document !== "undefined" && Boolean(document.body?.classList?.contains?.("econsim-open"));
    const hasPartialOrOpen =
      wasOpen ||
      hudMounted ||
      civicsMounted ||
      cleanupOverlay != null ||
      cleanupShare != null ||
      app?.state?.simView != null ||
      app?.state?.lens?.isSim === true ||
      hasSavedExploreLens ||
      hasSavedTurnHtml ||
      hasBodyFlag;
    if (!hasPartialOrOpen) return;
    isOpen = false;

    unmountUi();

    if (typeof cleanupOverlay === "function") {
      try { cleanupOverlay(); } catch (err) { console.error("econSim overlay cleanup failed", err); }
    }
    cleanupOverlay = null;

    if (typeof cleanupShare === "function") {
      try { cleanupShare(); } catch (err) { console.error("econSim share cleanup failed", err); }
    }
    cleanupShare = null;

    if (app?.state) app.state.simView = null;

    if (hasSavedTurnHtml && typeof document !== "undefined") {
      const turnEl = document.getElementById("turn");
      if (turnEl) turnEl.innerHTML = savedTurnHtml;
    }
    hasSavedTurnHtml = false;
    savedTurnHtml = null;

    const shouldRestoreLens = hasSavedExploreLens || app?.state?.lens?.isSim === true;
    const restoreLens = hasSavedExploreLens ? savedExploreLens : null;
    hasSavedExploreLens = false;
    savedExploreLens = null;
    if (shouldRestoreLens) app?.setLens?.(restoreLens);
    app?.invalidate?.();

    if (!skipHashSync && wasOpen) syncHash({ immediate: true });
    if (wasOpen) onExit?.();
  }

  function destroy() {
    close({ skipHashSync: true });
    if (typeof offLens === "function") offLens();
    hud?.destroy?.();
    civics?.destroy?.();
    hud = null;
    civics = null;
  }

  const api = {
    open,
    close,
    destroy,
    step,
    setTurn,
    togglePlay,
    stopPlay,
    applyPolicy,
    applyPreset,
    reset,
    setLensId,
    selectCity,
    openCivics: () => openCivicsModal("civics"),
    openModelBook: () => openCivicsModal("book"),
    getHashValue,
    applyHashValue,
    getState: getStateSnapshot,
    get isOpen() { return isOpen; },
    get isPlaying() { return playing; },
    get rev() { return rev; },
    get turn() { return turn; },
    get horizon() { return horizon; },
    get presetId() { return presetId; },
    get lensId() { return toLensId(activeMetric); },
    get lensMetric() { return activeMetric; },
    get hud() { return hud; },
    get civics() { return civics; },
  };

  return api;
}
