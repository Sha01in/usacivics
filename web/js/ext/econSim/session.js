// Simulation session controller: lazy baseline loading, deterministic v0.5 engine &
// cumulative zero-sum migration lifecycle, State-by-State Federalism, External Macro Shocks,
// Threshold Crisis Events, custom Model Book rules, lazy 4-pillar Shapley, Advisor Council
// headline reports, City View / Place Card / AK+HI Inset / Map Cues integration, zero-jank
// Swipe-Divider Split View (including Uniform B-side), frame-safe autoplay, and `#sim=` v3/v2/v1 replay.

import { buildBaseline } from "../../sim/baseline.js";
import { run } from "../../sim/engine.js";
import { buildModelBook } from "../../sim/book.js";
import {
  PARAMS_V3,
  PRESETS_V2_FROZEN,
  FEDERALISM_SCENARIOS,
  withOverrides,
  formatRulesSig,
  parseRulesSig,
} from "../../sim/params.js";
import {
  getPresetPolicy,
  makeSchedule,
  detectPresetId,
  policyAtTurn,
  clonePolicy,
  policiesEqual,
  normalizeStateOverrides,
  stateOverridesEqual,
  detectFederalismScenario,
  PRESETS,
  DEFAULT_HORIZON,
  MAX_HORIZON,
} from "../../sim/presets.js";
import {
  encodeSimHash,
  decodeSimHash,
  formatFedSig,
  formatShockSig,
  MAX_FED_GROUPS,
} from "../../sim/codec.js";
import { normalizeShock } from "../../sim/shocks.js";
import { evaluateTrajectoryEvents, eventsUpTo } from "../../sim/events.js";
import { projectTurn, projectTrajectory } from "../../sim/regional.js";
import { computeShapleyAttribution } from "../../sim/shapley.js";
import { buildHeadlineReport } from "../../sim/council.js";
import { BASELINE_YEAR, MODEL_VERSION, STATE_ABBRS } from "../../sim/types.js";
import { esc } from "../../format.js";
import { createSimView } from "./projection.js";
import { createSimHud } from "./hud.js";
import { createCivicsModal } from "./civics.js";
import { SIM_LENS_IDS, buildSimLens } from "./lenses.js";
import { registerShortageOverlay } from "./overlays.js";
import { registerSimShareDecorator } from "./shareCard.js";
import { installPlaceCard } from "./placeCard.js";
import { installAkHiInset } from "./akhiInset.js";
import { registerMapCues } from "./mapCues.js";
import { createSplitView } from "./splitView.js";

const PLAY_INTERVAL_MS = 380;
const STATE_ABBR_SET = new Set(STATE_ABBRS);
const EMPTY_EVENT_LOG = Object.freeze({
  all: Object.freeze([]),
  byTurn: Object.freeze([]),
  activeByTurn: Object.freeze([]),
});

const METRIC_TO_LENS_ID = Object.freeze({
  prosperity: "sim-prosperity",
  shortage: "sim-shortage",
  trade_exposure: "sim-trade-exposure",
  growth: "sim-growth",
  migration: "sim-migration",
});

const LENS_ID_TO_METRIC = Object.freeze({
  "sim-prosperity": "prosperity",
  "sim-shortage": "shortage",
  "sim-trade-exposure": "trade_exposure",
  "sim-trade_exposure": "trade_exposure",
  "sim-growth": "growth",
  "sim-migration": "migration",
  prosperity: "prosperity",
  shortage: "shortage",
  trade_exposure: "trade_exposure",
  growth: "growth",
  migration: "migration",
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
  if (presetId === "uniform") return "Uniform";
  if (presetId && PRESETS[presetId]) return PRESETS[presetId].label;
  if (presetId === "custom") return "Custom Policy";
  return PRESETS.status_quo.label;
}

function presetShortFor(presetId) {
  if (presetId === "uniform") return "Uniform";
  if (presetId && PRESETS[presetId]) return PRESETS[presetId].short || PRESETS[presetId].label;
  if (presetId === "custom") return "Custom";
  return PRESETS.status_quo.short || PRESETS.status_quo.label;
}

function composeRegimeLabel(pId, scenarioId, count, { short = false } = {}) {
  const baseLabel = short ? presetShortFor(pId) : presetLabelFor(pId);
  if (!(count > 0)) return baseLabel;
  const sc = scenarioId && Object.hasOwn(FEDERALISM_SCENARIOS, scenarioId)
    ? FEDERALISM_SCENARIOS[scenarioId]
    : null;
  if (sc) {
    const fedName = short ? (sc.short || sc.label) : sc.label;
    return pId === "status_quo" ? fedName : `${baseLabel} + ${fedName}`;
  }
  const suffix = short ? `(${count}st)` : `(${count} ${count === 1 ? "state" : "states"})`;
  return `${baseLabel} ${suffix}`;
}

function countFedGroups(overridesObj) {
  const sig = formatFedSig(overridesObj);
  return sig ? sig.split("_").length : 0;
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
  let cachedBookParams = null;

  let isOpen = false;
  let openToken = 0;
  let rev = 0;
  let horizon = DEFAULT_HORIZON;
  let turn = 0;
  let schedule = makeSchedule("status_quo");
  let presetId = "status_quo";
  let activeMetric = "prosperity";
  let trajectory = null;
  let regionalTurns = null;
  let regional = null;
  let councilLines = [];

  // Custom Model Book rules & provenance
  let overrides = {};
  let activeParams = PARAMS_V3;
  let rulesSig = "";
  let rulesCount = 0;
  let isV1Legacy = false;
  let isV2Legacy = false;

  // v0.5 External Macro Shock, State-by-State Federalism, & Threshold Crisis Events
  let shock = normalizeShock(null);
  let shockSig = "";
  let stateOverrides = {};
  let fedSig = "";
  let stateOverrideCount = 0;
  let federalismScenarioId = "none";
  let eventLog = EMPTY_EVENT_LOG;

  // Lazy Shapley cache: { key, result } keyed by scheduleSig|rulesSig|fedSig|shockSig|horizon
  let shapleyCache = null;

  // Split View (Regime B) state
  let compareOpen = false;
  let comparePresetId = null;
  let compareSchedule = null;
  let compareLabel = null;
  let compareTrajectory = null;
  let compareRegionalTurns = null;
  let compareEventLog = EMPTY_EVENT_LOG;
  let compareView = null;
  let lastDistinctPresetId = null;
  let lastDistinctSchedule = null;
  let lastDistinctLabel = null;

  let playing = false;
  let playRaf = 0;
  let playTimer = 0;

  let savedExploreLens = null;
  let hasSavedExploreLens = false;
  let savedTurnHtml = null;
  let hasSavedTurnHtml = false;

  let cleanupOverlay = null;
  let cleanupMapCues = null;
  let cleanupPlaceCard = null;
  let cleanupAkHiInset = null;
  let cleanupShare = null;
  let hud = null;
  let civics = null;
  let splitView = null;
  let hudMounted = false;
  let civicsMounted = false;
  let clearingStaleLens = false;
  let republishingStaleLens = false;

  // Persistent B1/S5 + Fable §5 trap #3 guard:
  // - While closed: clear any stale sim lens restored by Advisors after exit.
  // - While open: keep HUD pills synced and immediately republish if Advisors restored a stale-rev sim lens.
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
        if (lens.rev !== rev && !republishingStaleLens && baseline && trajectory) {
          republishingStaleLens = true;
          try {
            publish({ skipHashSync: true });
          } finally {
            republishingStaleLens = false;
          }
        }
      } else {
        hud?.setLens?.(null);
      }
    })
    : null;

  // Disable Split View when entering City View mode (per Fable §4 scope cuts).
  const offMode = typeof app?.on === "function"
    ? app.on("mode", (payload) => {
      const modeName = typeof payload === "string" ? payload : payload?.name;
      if (modeName === "city" && compareOpen) {
        closeSplitView();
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

  function setPlayingState(next) {
    const val = Boolean(next);
    const changed = playing !== val;
    playing = val;
    if (app?.state) app.state.simPlaying = val;
    if (changed) app?.emit?.("sim:play", val);
  }

  function isCityMode() {
    const mode = typeof app?.getMode === "function" ? app.getMode() : app?.mode;
    return mode === "city";
  }

  function setRulesState(nextOverrides) {
    const clean = {};
    if (nextOverrides && typeof nextOverrides === "object") {
      for (const [k, v] of Object.entries(nextOverrides)) {
        if (typeof v === "number" && Number.isFinite(v) && Object.hasOwn(PARAMS_V3, k)) {
          if (Math.abs(v - PARAMS_V3[k].value) > 1e-12) clean[k] = v;
        }
      }
    }
    // Derive active overrides strictly from the canonical rulesSig round-trip so off-grid
    // or non-dial floats can never run silently without appearing in `#sim=3.…!rules`.
    rulesSig = formatRulesSig(clean);
    const snapped = rulesSig ? (parseRulesSig(rulesSig) || {}) : {};
    overrides = { ...snapped };
    activeParams = withOverrides(overrides, PARAMS_V3);
    rulesCount = Object.keys(overrides).length;
    cachedBook = null;
    cachedBookParams = null;
    shapleyCache = null;
  }

  function setShockState(nextShock) {
    shock = normalizeShock(nextShock);
    shockSig = formatShockSig(shock);
    shapleyCache = null;
  }

  function setStateOverridesState(nextOverrides) {
    stateOverrides = normalizeStateOverrides(nextOverrides);
    fedSig = formatFedSig(stateOverrides);
    stateOverrideCount = Object.keys(stateOverrides).length;
    federalismScenarioId = detectFederalismScenario(stateOverrides);
    shapleyCache = null;
  }

  function clearLegacyReplay() {
    if (!isV1Legacy && !isV2Legacy) return;
    isV1Legacy = false;
    isV2Legacy = false;
    presetId = detectPresetId(schedule);
  }

  function checkFedGroupCap(candidateOverrides) {
    if (countFedGroups(candidateOverrides) > MAX_FED_GROUPS) {
      app?.ui?.toast?.(`Up to ${MAX_FED_GROUPS} distinct state policy packages can be encoded in a shareable link.`);
      return false;
    }
    return true;
  }

  function getBookData(paramsArg) {
    const targetParams = paramsArg || activeParams;
    if (cachedBook && cachedBookParams === targetParams) return cachedBook;
    cachedBookParams = targetParams;
    cachedBook = buildModelBook(targetParams);
    return cachedBook;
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

  function rememberPreviousRegime(prevPresetId, prevSchedule) {
    if (!prevSchedule) return;
    lastDistinctPresetId = prevPresetId;
    lastDistinctSchedule = makeSchedule(prevSchedule);
    lastDistinctLabel = presetLabelFor(prevPresetId);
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
      sqNoShockTurn: trajectory?.sqNoShockTurns?.[turn] ?? sqTurnState,
      national: turnState,
      sqNational: sqTurnState,
      regional,
      baseline,
      lensMetric: activeMetric,
      lensId: toLensId(activeMetric),
      playing,
      simView: app?.state?.simView ?? null,
      overrides: { ...overrides },
      params: activeParams,
      rulesSig,
      rulesCount,
      shock,
      shockSig,
      stateOverrides: { ...stateOverrides },
      stateOverrideCount,
      fedSig,
      federalismScenarioId,
      events: eventsUpTo(eventLog, turn),
      eventLog,
      activeEvents: eventLog.activeByTurn?.[turn] || [],
      isV1Legacy,
      isV2Legacy,
      modelVersion: MODEL_VERSION,
      councilLines,
      splitOpen: Boolean(compareOpen && splitView?.isOpen?.()),
      comparePresetId: compareOpen ? comparePresetId : null,
      compareView: compareOpen ? compareView : null,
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

  function scheduleCacheKey() {
    const baseSig = encodeSimHash({ presetId, schedule, turn: 0, lens: "prosperity" });
    return `${baseSig}|${rulesSig}|${fedSig}|${shockSig}|${horizon}`;
  }

  function requestShapley(metric, ctx) {
    if (!baseline || !trajectory) return null;
    const key = scheduleCacheKey();
    if (!shapleyCache || shapleyCache.key !== key) {
      const result = computeShapleyAttribution(baseline, schedule, {
        horizon,
        params: activeParams,
        shock,
        stateOverrides,
        trajectory,
      });
      shapleyCache = { key, result };
    }
    const tIdx = Number.isInteger(ctx?.turn) ? ctx.turn : turn;
    return shapleyCache.result.atTurn(tIdx);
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
        onOpenStatesTab: () => openCivicsModal("states"),
        onOpenBook: () => openCivicsModal("book"),
        onLensChange: (metricOrId) => setLensId(metricOrId),
        onToggleSplit: () => toggleSplitView(),
        onOpenAdvisor: (advisorId) => {
          if (typeof app?.advisors?.open === "function") {
            app.advisors.open(advisorId);
          } else {
            app?.setMode?.("advisor", { id: advisorId });
          }
        },
        onRequestShapley: (metric, ctx) => requestShapley(metric, ctx),
        onShare: () => openShare(),
        onClose: () => close(),
        onSelectCity: (item) => selectCity(item),
        onSelectState: (item) => selectState(item),
      });
    }
    if (!civics) {
      civics = createCivicsModal({
        shock,
        stateOverrides: { ...stateOverrides },
        getBookData: (paramsArg) => getBookData(paramsArg),
        onApply: (policy, meta) => {
          let shockChanged = false;
          if (meta?.shock !== undefined) {
            const nextShock = normalizeShock(meta.shock);
            if (nextShock.id !== shock.id || nextShock.onset !== shock.onset) {
              setShockState(nextShock);
              civics?.setShock?.(shock);
              shockChanged = true;
            }
          }
          if (meta?.stateOverrides !== undefined && !stateOverridesEqual(meta.stateOverrides, stateOverrides)) {
            if (checkFedGroupCap(meta.stateOverrides)) {
              setStateOverridesState(meta.stateOverrides);
              civics?.setStateOverrides?.(stateOverrides);
              if (stateOverrideCount === 0 && compareOpen && comparePresetId === "uniform") {
                closeSplitView({ skipPublish: true });
              }
            } else {
              civics?.setStateOverrides?.(stateOverrides);
            }
          }
          applyPolicy(policy, {
            mode: meta?.mode === "enact" ? "enact" : "restart",
            presetId: meta?.presetId,
            resetTurn: meta?.resetTurn === true,
            forceCompareRecompute: shockChanged,
          });
        },
        onCompare: (policy, meta) => {
          compareWithDraft(policy, meta);
        },
        onApplyRules: (nextOverrides) => {
          applyRules(nextOverrides);
        },
        onResetRules: () => {
          resetRules();
        },
        onChangeShock: (nextShock) => {
          setShock(nextShock);
        },
        onSetStateOverride: (abbr, pkg) => {
          setStateOverride(abbr, pkg);
        },
        onApplyFederalismScenario: (scenarioId, customOverrides) => {
          applyFederalismScenario(scenarioId, customOverrides);
        },
        onClearStateOverrides: () => {
          clearStateOverrides();
        },
      });
    }
    if (!splitView) {
      splitView = createSplitView(app, {
        onChangeB: (presetIdB) => setComparePreset(presetIdB),
        onClose: () => closeSplitView({ fromController: true }),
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
      initialTab: tab,
      policy: editablePolicy(),
      turn,
      year,
      baselineDeficitGdp,
      overrides: { ...overrides },
      params: activeParams,
      shock,
      stateOverrides: { ...stateOverrides },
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
    trajectory = run(baseline, schedule, {
      horizon,
      presetId,
      params: activeParams,
      shock,
      stateOverrides,
    });
    regionalTurns = baseline?.regional
      ? projectTrajectory(baseline, trajectory, {
        params: activeParams,
        stateOverrides,
      }).turns
      : null;
    eventLog = evaluateTrajectoryEvents(trajectory.turns, regionalTurns, activeParams);
    trajectory.events = eventLog;
    shapleyCache = null;
  }

  function recomputeCompareTrajectory() {
    if (!compareOpen || !baseline) {
      compareTrajectory = null;
      compareRegionalTurns = null;
      compareEventLog = EMPTY_EVENT_LOG;
      compareView = null;
      return;
    }
    const isUniform = comparePresetId === "uniform";
    const schedB = isUniform
      ? schedule
      : (compareSchedule || makeSchedule(comparePresetId || "status_quo"));
    const pidB = isUniform ? "uniform" : (comparePresetId || detectPresetId(schedB));
    compareTrajectory = run(baseline, schedB, {
      horizon,
      presetId: isUniform ? presetId : pidB,
      params: activeParams,
      shock,
      stateOverrides: {},
    });
    compareRegionalTurns = baseline?.regional
      ? projectTrajectory(baseline, compareTrajectory, {
        params: activeParams,
        stateOverrides: {},
      }).turns
      : null;
    compareEventLog = evaluateTrajectoryEvents(compareTrajectory.turns, compareRegionalTurns, activeParams);
    compareTrajectory.events = compareEventLog;
  }

  function publish({ skipHashSync = false } = {}) {
    if (!isOpen || !baseline || !trajectory) return null;
    const turnState = trajectory.turns[turn];
    const sqTurnState = trajectory.sqTurns[turn] || turnState;
    const sqNoShockTurn = trajectory.sqNoShockTurns?.[turn] ?? sqTurnState;
    regional = regionalTurns?.[turn]
      ?? projectTurn(baseline, turnState, sqTurnState, { params: activeParams, stateOverrides });
    rev += 1;

    const turnEvents = eventLog.byTurn?.[turn] || [];
    const eventsSoFar = eventsUpTo(eventLog, turn);
    const activeEvents = eventLog.activeByTurn?.[turn] || [];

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
      rulesSig,
      rulesCount,
      fedSig,
      shockSig,
      shock,
      stateOverrides,
      stateOverrideCount,
      federalismScenarioId,
      events: eventsSoFar,
      activeEvents,
      isV1Legacy,
      isV2Legacy,
      modelVersion: MODEL_VERSION,
      params: activeParams,
    });

    if (app?.state) app.state.simView = simView;

    const lensId = toLensId(activeMetric);

    // Update Split View B-side BEFORE setLens/invalidate/emit so core static bake,
    // lens subtitle (A vs B), and placeCard see both A & B cleanly.
    let simViewB = null;
    let activeCompareLabel = null;
    if (compareOpen) {
      if (!compareTrajectory || compareTrajectory.turns.length <= turn) {
        recomputeCompareTrajectory();
      }
      if (compareTrajectory && splitView) {
        const turnStateB = compareTrajectory.turns[turn];
        const sqTurnStateB = compareTrajectory.sqTurns[turn] || turnStateB;
        const regionalB = compareRegionalTurns?.[turn]
          ?? projectTurn(baseline, turnStateB, sqTurnStateB, { params: activeParams, stateOverrides: {} });
        const pidB = comparePresetId || "status_quo";
        const labelB = compareLabel || presetLabelFor(pidB);
        activeCompareLabel = labelB;
        const splitLabelA = stateOverrideCount > 0
          ? composeRegimeLabel(presetId, federalismScenarioId, stateOverrideCount, { short: true })
          : presetLabel;
        simViewB = createSimView({
          rev,
          turn,
          year: turnStateB.year,
          presetId: pidB,
          presetLabel: labelB,
          policy: turnStateB.policy,
          national: turnStateB,
          sqNational: sqTurnStateB,
          regional: regionalB,
          baseline,
          rulesSig,
          rulesCount,
          fedSig: "",
          shockSig,
          shock,
          stateOverrides: {},
          stateOverrideCount: 0,
          federalismScenarioId: "none",
          events: eventsUpTo(compareEventLog, turn),
          activeEvents: compareEventLog.activeByTurn?.[turn] || [],
          isV1Legacy,
          isV2Legacy,
          modelVersion: MODEL_VERSION,
          params: activeParams,
        });
        const lensB = buildSimLens(lensId, baseline, regionalB, rev, {
          turn,
          year: turnStateB.year,
          presetId: pidB,
          presetLabel: labelB,
          national: turnStateB,
          sqNational: sqTurnStateB,
          simView: simViewB,
          shockId: shock.id,
          shock,
          modelVersion: MODEL_VERSION,
          rulesCount,
        });
        const splitPayload = {
          simViewB,
          lensB,
          labelA: splitLabelA,
          labelB,
          presetIdB: pidB,
          hasOverrides: stateOverrideCount > 0,
        };
        if (!splitView.isOpen()) {
          splitView.open(splitPayload);
        } else {
          splitView.update(splitPayload);
        }
      }
    } else {
      if (splitView?.isOpen?.()) splitView.close({ silent: true });
      if (app?.state && app.state.compare) app.state.compare = null;
    }
    compareView = simViewB;

    const composedDisplayLabel = composeRegimeLabel(presetId, federalismScenarioId, stateOverrideCount);
    const composedShortLabel = composeRegimeLabel(presetId, federalismScenarioId, stateOverrideCount, { short: true });
    const simLens = buildSimLens(lensId, baseline, regional, rev, {
      turn,
      year: turnState.year,
      presetId,
      presetLabel: composedDisplayLabel,
      compareLabel: activeCompareLabel,
      national: turnState,
      sqNational: sqTurnState,
      simView,
      shockId: shock.id,
      shock,
      modelVersion: MODEL_VERSION,
      rulesCount,
    });

    app?.setLens?.(simLens);
    app?.invalidate?.();
    app?.emit?.("sim", simView);

    councilLines = buildHeadlineReport(turnState, sqTurnState, regional, turnEvents, {
      shock,
      stateOverrides,
    });

    const splitActive = Boolean(compareOpen && splitView?.isOpen?.());
    const isStatusQuo = stateOverrideCount === 0
      && schedule.every((e) => policiesEqual(e.policy, PRESETS.status_quo.policy));
    hud?.update({
      trajectory,
      turn,
      turnState,
      sqTurnState,
      sqNoShockTurn,
      regional,
      presetId,
      displayLabel: composedDisplayLabel,
      activeLens: activeMetric,
      playing,
      councilLines,
      compareView: simViewB,
      splitOpen: splitActive,
      rulesCount,
      rulesSig,
      fedSig,
      shockSig,
      shock,
      stateOverrides: { ...stateOverrides },
      stateOverrideCount,
      federalismScenarioId,
      events: eventLog,
      activeEvents,
      simView,
      params: activeParams,
      isV1Legacy,
      isV2Legacy,
      isStatusQuo,
      onOpenStatesTab: () => openCivicsModal("states"),
      onOpenBook: () => openCivicsModal("book"),
      onRequestShapley: (metric, ctx) => requestShapley(metric, ctx),
    });

    const topLabel = splitActive
      ? `${composedShortLabel} vs ${compareLabel || presetShortFor(comparePresetId)}`
      : composedDisplayLabel;
    updateTopbarTurn(turnState.year, topLabel);

    if (!skipHashSync) syncHash();
    onStateChange?.(getStateSnapshot());
    return simView;
  }

  function stopPlay() {
    setPlayingState(false);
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
    setPlayingState(true);
    hud?.setPlaying?.(true);
    scheduleNextTick();
    return true;
  }

  function applySplitLensGuard() {
    if (!compareOpen) return;
    if (activeMetric === "trade_exposure") {
      activeMetric = "growth";
      hud?.setLens?.(activeMetric);
      return;
    }
    if (comparePresetId === "status_quo" && (activeMetric === "prosperity" || activeMetric === "shortage")) {
      activeMetric = "growth";
      hud?.setLens?.(activeMetric);
      return;
    }
    // When B is Uniform and national policy is Status Quo, B has 0.0% Prosperity vs SQ everywhere.
    // Upgrade Prosperity -> Growth while strictly preserving Migration, Shortage, and Growth.
    if (comparePresetId === "uniform" && presetId === "status_quo" && activeMetric === "prosperity") {
      activeMetric = "growth";
      hud?.setLens?.(activeMetric);
    }
  }

  function openSplitView(presetIdB, { scheduleB = null, labelB = null, skipPublish = false } = {}) {
    if (!isOpen || !baseline) return false;
    if (isCityMode()) return false;
    ensureUi();

    let resolvedId = null;
    let resolvedSchedule = null;
    let resolvedLabel = null;
    const requestedUniform = presetIdB === "uniform" || presetIdB === "u";

    if (requestedUniform) {
      if (stateOverrideCount === 0) return false;
      resolvedId = "uniform";
      resolvedSchedule = null;
      resolvedLabel = labelB || "Uniform";
    } else if (scheduleB) {
      resolvedSchedule = makeSchedule(scheduleB);
      resolvedId = presetIdB || detectPresetId(resolvedSchedule);
      resolvedLabel = labelB || presetLabelFor(resolvedId);
    } else if (presetIdB && PRESETS[presetIdB]) {
      resolvedId = presetIdB;
      resolvedSchedule = makeSchedule(presetIdB);
      resolvedLabel = labelB || presetLabelFor(presetIdB);
    } else if (stateOverrideCount > 0) {
      resolvedId = "uniform";
      resolvedSchedule = null;
      resolvedLabel = labelB || "Uniform";
    } else if (lastDistinctSchedule && lastDistinctPresetId !== presetId) {
      resolvedId = lastDistinctPresetId || detectPresetId(lastDistinctSchedule);
      resolvedSchedule = makeSchedule(lastDistinctSchedule);
      resolvedLabel = lastDistinctLabel || presetLabelFor(resolvedId);
    } else {
      resolvedId = "status_quo";
      resolvedSchedule = makeSchedule("status_quo");
      resolvedLabel = presetLabelFor("status_quo");
    }

    clearLegacyReplay();
    compareOpen = true;
    comparePresetId = resolvedId;
    compareSchedule = resolvedSchedule;
    compareLabel = resolvedLabel;
    applySplitLensGuard();
    recomputeCompareTrajectory();

    if (!skipPublish) publish();
    return true;
  }

  function setComparePreset(presetIdB) {
    if (!isOpen || !baseline) return false;
    if (presetIdB === "uniform" || presetIdB === "u") {
      if (stateOverrideCount === 0) return false;
      if (!compareOpen) return openSplitView("uniform");
      clearLegacyReplay();
      comparePresetId = "uniform";
      compareSchedule = null;
      compareLabel = "Uniform";
      applySplitLensGuard();
      recomputeCompareTrajectory();
      publish();
      return true;
    }
    if (!presetIdB || !PRESETS[presetIdB]) return false;
    if (!compareOpen) return openSplitView(presetIdB);
    clearLegacyReplay();
    comparePresetId = presetIdB;
    compareSchedule = makeSchedule(presetIdB);
    compareLabel = presetLabelFor(presetIdB);
    applySplitLensGuard();
    recomputeCompareTrajectory();
    publish();
    return true;
  }

  function closeSplitView({ fromController = false, skipPublish = false } = {}) {
    const wasCompare = compareOpen || Boolean(splitView?.isOpen?.()) || Boolean(app?.state?.compare);
    compareOpen = false;
    comparePresetId = null;
    compareSchedule = null;
    compareLabel = null;
    compareTrajectory = null;
    compareRegionalTurns = null;
    compareEventLog = EMPTY_EVENT_LOG;
    compareView = null;

    if (!fromController && splitView?.isOpen?.()) {
      splitView.close({ silent: true });
    } else if (app?.state) {
      app.state.compare = null;
    }

    if (wasCompare && isOpen && !skipPublish && baseline && trajectory) {
      publish();
    }
    return wasCompare;
  }

  function toggleSplitView(presetIdB) {
    if (!isOpen || !baseline) return false;
    if (compareOpen) {
      closeSplitView();
      return false;
    }
    return openSplitView(presetIdB);
  }

  function applyRules(nextOverrides) {
    setRulesState(nextOverrides);
    civics?.setOverrides?.(overrides);
    civics?.setParams?.(activeParams);
    if (!isOpen || !baseline) return null;
    stopPlay();
    clearLegacyReplay();
    recomputeTrajectory();
    if (compareOpen) recomputeCompareTrajectory();
    return publish();
  }

  function resetRules() {
    return applyRules({});
  }

  function setShock(nextShock, { skipPublish = false } = {}) {
    setShockState(nextShock);
    civics?.setShock?.(shock);
    if (!isOpen || !baseline) return null;
    stopPlay();
    clearLegacyReplay();
    recomputeTrajectory();
    if (compareOpen) recomputeCompareTrajectory();
    return skipPublish ? null : publish();
  }

  function setStateOverride(abbr, pkg, { skipPublish = false } = {}) {
    if (typeof abbr !== "string" || !STATE_ABBR_SET.has(abbr)) return null;
    const next = { ...stateOverrides };
    if (pkg == null) {
      delete next[abbr];
    } else {
      next[abbr] = pkg;
    }
    if (!checkFedGroupCap(next)) {
      civics?.setStateOverrides?.(stateOverrides);
      return null;
    }
    setStateOverridesState(next);
    civics?.setStateOverrides?.(stateOverrides);
    if (stateOverrideCount === 0 && compareOpen && comparePresetId === "uniform") {
      closeSplitView({ skipPublish: true });
    }
    if (!isOpen || !baseline) return null;
    stopPlay();
    clearLegacyReplay();
    recomputeTrajectory();
    return skipPublish ? null : publish();
  }

  function applyFederalismScenario(scenarioId, customOverrides = null, { skipPublish = false } = {}) {
    let targetOverrides = null;
    if (scenarioId === "none" || scenarioId == null || scenarioId === "") {
      targetOverrides = {};
    } else if (Object.hasOwn(FEDERALISM_SCENARIOS, scenarioId)) {
      targetOverrides = FEDERALISM_SCENARIOS[scenarioId].overrides;
    } else if (customOverrides && typeof customOverrides === "object") {
      targetOverrides = customOverrides;
    } else {
      return null;
    }
    if (!checkFedGroupCap(targetOverrides)) {
      civics?.setStateOverrides?.(stateOverrides);
      return null;
    }
    setStateOverridesState(targetOverrides);
    civics?.setStateOverrides?.(stateOverrides);
    if (stateOverrideCount === 0 && compareOpen && comparePresetId === "uniform") {
      closeSplitView({ skipPublish: true });
    }
    if (!isOpen || !baseline) return null;
    stopPlay();
    clearLegacyReplay();
    recomputeTrajectory();
    return skipPublish ? null : publish();
  }

  function clearStateOverrides(opts = {}) {
    return applyFederalismScenario("none", null, opts);
  }

  function hydrateDecoded(decoded) {
    isV1Legacy = Boolean(decoded.isV1Legacy);
    isV2Legacy = Boolean(decoded.isV2Legacy);
    setRulesState(decoded.rules || {});
    setShockState(decoded.shock || null);
    setStateOverridesState(decoded.stateOverrides || {});
    schedule = makeSchedule(decoded.schedule);
    if ((isV1Legacy || isV2Legacy) && decoded.presetId && PRESETS[decoded.presetId]) {
      presetId = decoded.presetId;
    } else {
      presetId = decoded.presetId && PRESETS[decoded.presetId] && detectPresetId(schedule) === decoded.presetId
        ? decoded.presetId
        : detectPresetId(schedule);
    }
    turn = Math.max(0, Math.min(MAX_HORIZON, decoded.turn));
    horizon = turn > DEFAULT_HORIZON ? MAX_HORIZON : DEFAULT_HORIZON;
    activeMetric = toMetric(decoded.lens) || "prosperity";

    if (decoded.comparePreset === "uniform" && stateOverrideCount > 0 && !isCityMode()) {
      compareOpen = true;
      comparePresetId = "uniform";
      compareSchedule = null;
      compareLabel = "Uniform";
      applySplitLensGuard();
    } else if (decoded.comparePreset && PRESETS[decoded.comparePreset] && !isCityMode()) {
      compareOpen = true;
      if (isV2Legacy && Object.hasOwn(PRESETS_V2_FROZEN, decoded.comparePreset)) {
        const frozenB = PRESETS_V2_FROZEN[decoded.comparePreset];
        compareSchedule = makeSchedule(frozenB);
        comparePresetId = detectPresetId(compareSchedule);
        compareLabel = `${presetLabelFor(decoded.comparePreset)} (v0.2)`;
      } else {
        comparePresetId = decoded.comparePreset;
        compareSchedule = makeSchedule(decoded.comparePreset);
        compareLabel = presetLabelFor(decoded.comparePreset);
      }
      applySplitLensGuard();
    } else {
      compareOpen = false;
      comparePresetId = null;
      compareSchedule = null;
      compareLabel = null;
      compareTrajectory = null;
      compareRegionalTurns = null;
      compareEventLog = EMPTY_EVENT_LOG;
      compareView = null;
      if (splitView?.isOpen?.()) splitView.close({ silent: true });
    }

    recomputeTrajectory();
    if (compareOpen) recomputeCompareTrajectory();
    civics?.setOverrides?.(overrides);
    civics?.setParams?.(activeParams);
    civics?.setShock?.(shock);
    civics?.setStateOverrides?.(stateOverrides);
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
        app?.ui?.toast?.(
          trajectory
            ? "Invalid simulation link — keeping current session."
            : "Invalid simulation link — showing 2025 baseline.",
        );
        if (!trajectory) {
          isV1Legacy = false;
          isV2Legacy = false;
          setRulesState({});
          setShockState(null);
          setStateOverridesState({});
          schedule = makeSchedule("status_quo");
          presetId = "status_quo";
          turn = 0;
          horizon = DEFAULT_HORIZON;
          activeMetric = "prosperity";
          compareOpen = false;
          recomputeTrajectory();
        }
      }
    } else if (initialPreset && PRESETS[initialPreset]) {
      stopPlay();
      isV1Legacy = false;
      isV2Legacy = false;
      schedule = makeSchedule(initialPreset);
      presetId = initialPreset;
      turn = 0;
      horizon = DEFAULT_HORIZON;
      recomputeTrajectory();
      if (compareOpen) recomputeCompareTrajectory();
    } else if (!trajectory) {
      isV1Legacy = false;
      isV2Legacy = false;
      setRulesState({});
      setShockState(null);
      setStateOverridesState({});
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
        cleanupMapCues = typeof app?.registerStaticLayer === "function" ? registerMapCues(app) : null;
        cleanupPlaceCard = installPlaceCard(app, {
          onSetStateOverride: (abbr, pkg) => setStateOverride(abbr, pkg),
          onOpenStatesTab: () => openCivicsModal("states"),
        });
        cleanupAkHiInset = installAkHiInset(app);
        cleanupShare = registerSimShareDecorator(app, getStateSnapshot);
        if (app?.state) app.state.simPlaying = false;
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
      if (compareOpen) recomputeCompareTrajectory();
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
      if (compareOpen) recomputeCompareTrajectory();
    }
    turn = nextTurn;
    publish();
    return currentTurnState();
  }

  function applyPolicy(
    policy,
    { mode = "restart", presetId: hintPresetId, resetTurn = false, skipPublish = false, forceCompareRecompute = false } = {},
  ) {
    if (!isOpen || !baseline) return null;
    stopPlay();
    const prevPresetId = presetId;
    const prevSchedule = schedule;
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

    if (prevPresetId !== presetId || !policiesEqual(policyAtTurn(prevSchedule, 0), policyAtTurn(schedule, 0))) {
      rememberPreviousRegime(prevPresetId, prevSchedule);
    }
    clearLegacyReplay();
    recomputeTrajectory();
    if (compareOpen && (
      comparePresetId === "uniform"
      || forceCompareRecompute
      || !compareTrajectory
      || compareTrajectory.turns.length <= horizon
    )) {
      recomputeCompareTrajectory();
    }
    return skipPublish ? null : publish();
  }

  function compareWithDraft(policy, meta = {}) {
    if (!isOpen || !baseline) return null;
    if (isCityMode()) {
      app?.ui?.toast?.("Close City View to compare regimes in Split View.");
      return null;
    }
    let shockChanged = false;
    if (meta?.shock !== undefined) {
      const nextShock = normalizeShock(meta.shock);
      if (nextShock.id !== shock.id || nextShock.onset !== shock.onset) {
        setShockState(nextShock);
        civics?.setShock?.(shock);
        shockChanged = true;
      }
    }
    if (meta?.stateOverrides !== undefined && !stateOverridesEqual(meta.stateOverrides, stateOverrides)) {
      if (checkFedGroupCap(meta.stateOverrides)) {
        setStateOverridesState(meta.stateOverrides);
        civics?.setStateOverrides?.(stateOverrides);
      } else {
        civics?.setStateOverrides?.(stateOverrides);
      }
    }
    const prevPresetId = presetId;
    const prevSchedule = makeSchedule(schedule);
    const prevLabel = presetLabelFor(prevPresetId);
    const draftPolicy = typeof policy === "string" ? getPresetPolicy(policy) : clonePolicy(policy);
    const sameAsCurrent = policiesEqual(policyAtTurn(prevSchedule, turn), draftPolicy);

    applyPolicy(draftPolicy, {
      mode: "restart",
      presetId: meta?.presetId,
      resetTurn: false,
      skipPublish: true,
      forceCompareRecompute: shockChanged,
    });

    const targetBId = sameAsCurrent
      ? (stateOverrideCount > 0 ? "uniform" : "status_quo")
      : prevPresetId;
    const targetBSchedule = targetBId === "uniform"
      ? null
      : (sameAsCurrent ? makeSchedule("status_quo") : prevSchedule);
    const targetBLabel = targetBId === "uniform"
      ? "Uniform"
      : (sameAsCurrent ? presetLabelFor("status_quo") : prevLabel);
    openSplitView(targetBId, { scheduleB: targetBSchedule, labelB: targetBLabel, skipPublish: true });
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
    if (compareOpen) recomputeCompareTrajectory();
    return publish();
  }

  function setLensId(lensId) {
    const metric = toMetric(lensId);
    if (!metric) return false;
    if (metric === "trade_exposure" && compareOpen) {
      closeSplitView({ skipPublish: true });
    }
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

  function selectState(stateItem) {
    if (stateItem == null) return false;
    const statesList = app?.w?.raw?.states || app?.data?.states || null;
    let ref = null;
    if (typeof stateItem === "number" && Number.isInteger(stateItem)) {
      ref = stateItem;
    } else if (typeof stateItem === "string") {
      if (Array.isArray(statesList)) {
        const idx = statesList.findIndex(
          (s) => s && (s.abbr === stateItem || s.fips === stateItem || s.name === stateItem),
        );
        ref = idx >= 0 ? idx : stateItem;
      } else {
        ref = stateItem;
      }
    } else if (typeof stateItem === "object") {
      const fips = stateItem.fips != null ? String(stateItem.fips).padStart(2, "0") : null;
      const abbr = typeof stateItem.abbr === "string" ? stateItem.abbr : null;
      if (Array.isArray(statesList)) {
        const idx = statesList.findIndex(
          (s) => s && ((fips && String(s.fips ?? "").padStart(2, "0") === fips) || (abbr && s.abbr === abbr)),
        );
        if (idx >= 0) ref = idx;
      }
      if (ref == null) {
        ref = Number.isInteger(stateItem.idx) && stateItem.idx >= 0
          ? stateItem.idx
          : (abbr || fips || stateItem.name || null);
      }
    }
    if (ref == null) return false;
    if (typeof app?.selectState === "function") {
      app.selectState(ref, { fly: true });
      return true;
    }
    return false;
  }

  function getHashValue() {
    if (!isOpen) return null;
    const rawCmp = compareOpen ? (splitView?.getPresetB?.() ?? comparePresetId) : null;
    let comparePreset = null;
    if (rawCmp === "uniform" || rawCmp === "u") {
      comparePreset = stateOverrideCount > 0 ? "uniform" : null;
    } else if (rawCmp && PRESETS[rawCmp]) {
      comparePreset = rawCmp;
    }
    return encodeSimHash({
      presetId,
      schedule,
      turn,
      lens: activeMetric,
      rules: overrides,
      shock,
      stateOverrides,
      comparePreset,
    });
  }

  async function applyHashValue(raw) {
    if (raw == null || raw === "") {
      if (isOpen) close({ skipHashSync: true });
      return false;
    }
    const decoded = decodeSimHash(String(raw));
    if (!decoded) {
      app?.ui?.toast?.("Invalid simulation link — keeping current session.");
      return false;
    }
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
      compareOpen ||
      splitView?.isOpen?.() ||
      cleanupOverlay != null ||
      cleanupMapCues != null ||
      cleanupPlaceCard != null ||
      cleanupAkHiInset != null ||
      cleanupShare != null ||
      app?.state?.simView != null ||
      app?.state?.compare != null ||
      app?.state?.lens?.isSim === true ||
      hasSavedExploreLens ||
      hasSavedTurnHtml ||
      hasBodyFlag;
    if (!hasPartialOrOpen) return;
    isOpen = false;

    closeSplitView({ skipPublish: true });
    unmountUi();

    for (const [label, fn] of [
      ["overlay", cleanupOverlay],
      ["mapCues", cleanupMapCues],
      ["placeCard", cleanupPlaceCard],
      ["akHiInset", cleanupAkHiInset],
      ["share", cleanupShare],
    ]) {
      if (typeof fn === "function") {
        try { fn(); } catch (err) { console.error(`econSim ${label} cleanup failed`, err); }
      }
    }
    cleanupOverlay = null;
    cleanupMapCues = null;
    cleanupPlaceCard = null;
    cleanupAkHiInset = null;
    cleanupShare = null;

    if (app?.state) {
      app.state.simView = null;
      app.state.compare = null;
      app.state.simPlaying = false;
    }
    app?.emit?.("sim", null);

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
    if (typeof offMode === "function") offMode();
    splitView?.destroy?.();
    hud?.destroy?.();
    civics?.destroy?.();
    splitView = null;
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
    applyRules,
    resetRules,
    setShock,
    setStateOverride,
    applyFederalismScenario,
    clearStateOverrides,
    reset,
    openSplitView,
    closeSplitView,
    toggleSplitView,
    setComparePreset,
    requestShapley,
    setLensId,
    selectCity,
    selectState,
    openCivics: () => openCivicsModal("civics"),
    openStates: () => openCivicsModal("states"),
    openStatesTab: () => openCivicsModal("states"),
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
    get overrides() { return { ...overrides }; },
    get params() { return activeParams; },
    get rulesSig() { return rulesSig; },
    get rulesCount() { return rulesCount; },
    get shock() { return shock; },
    get shockSig() { return shockSig; },
    get stateOverrides() { return { ...stateOverrides }; },
    get stateOverrideCount() { return stateOverrideCount; },
    get fedSig() { return fedSig; },
    get federalismScenarioId() { return federalismScenarioId; },
    get events() { return eventsUpTo(eventLog, turn); },
    get eventLog() { return eventLog; },
    get activeEvents() { return eventLog.activeByTurn?.[turn] || []; },
    get isV1Legacy() { return isV1Legacy; },
    get isV2Legacy() { return isV2Legacy; },
    get isSplitOpen() { return Boolean(compareOpen && splitView?.isOpen?.()); },
    get splitOpen() { return Boolean(compareOpen && splitView?.isOpen?.()); },
    get comparePresetId() { return compareOpen ? comparePresetId : null; },
    get compareView() { return compareOpen ? compareView : null; },
    get hud() { return hud; },
    get civics() { return civics; },
    get splitView() { return splitView; },
  };

  return api;
}
