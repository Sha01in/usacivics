// Fail-closed 1600x900 Share Card decorator for the Economic Simulator.
// Hooks into app.registerShareDecorator (main.js) and composeImage (share.js).
// Zero impact on Explore mode when app.state.simView == null.

import { PRESETS, FEDERALISM_SCENARIOS, SHOCK_PROFILES } from "../../sim/params.js";
import { normalizeStateOverrides, detectFederalismScenario } from "../../sim/presets.js";
import { normalizeShock } from "../../sim/shocks.js";
import { formatFedSig, formatShockSig } from "../../sim/codec.js";
import { BASELINE_YEAR, MODEL_VERSION } from "../../sim/types.js";
import { AK_HEX_GRID, HI_HEX_GRID } from "../../sim/akhiGeo.js";
import { SIM_BRAND, getShareBrandOverrides, getCompareShareOverrides } from "./brand.js";
import { formatSignedPct } from "./waterfall.js";
import { paintHexSilhouette, readAkHiLensReadout, resolveAkHiLensMetric } from "./akhiInset.js";

const SERIF = '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
const SANS = '-apple-system, "Segoe UI", system-ui, sans-serif';
const SHORTAGE_SPLIT_THRESHOLD = 0.005;
const MAX_STATES_IN_PLAQUE = 6;

const COLORS = Object.freeze({
  gold: "#c9a45c",
  goldBright: "#ecd08e",
  ink: "#efe4c6",
  inkDim: "#b9ab88",
  pos: "#7dc2b0",
  neg: "#e89578",
  warn: "#f0b65a",
  danger: "#ef7464",
  fedBorder: "#a78bfa",
  fedInk: "#e4dbff",
  tileBg: "rgba(10, 17, 25, 0.72)",
  tileBorder: "rgba(201, 164, 92, 0.34)",
  plaqueBg: "rgba(17, 26, 37, 0.90)",
  warnBg: "rgba(240, 182, 90, 0.16)",
  warnBorder: "rgba(240, 182, 90, 0.78)",
  dangerBg: "rgba(194, 70, 61, 0.26)",
  dangerBorder: "rgba(239, 116, 100, 0.85)",
  hairline: "rgba(201, 164, 92, 0.32)",
});

function relDelta(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b) < 1e-12) return 0;
  return a / b - 1;
}

function readShortage(st) {
  const v = st?.shortage ?? st?.shortageIndex ?? 0;
  return Number.isFinite(v) ? v : 0;
}

function readInflMkt(st) {
  const v = st?.inflationMkt ?? st?.inflation ?? 0;
  return Number.isFinite(v) ? v : 0;
}

function readInflOff(st) {
  const v = st?.inflationOff;
  return Number.isFinite(v) ? v : readInflMkt(st);
}

function readPaperMed(st) {
  const v = st?.paperMed ?? st?.todayMedPaper ?? st?.todayMed ?? 1;
  return Number.isFinite(v) ? v : 1;
}

function slugPreset(id) {
  const s = String(id || "custom").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-|-$/g, "");
  return s || "custom";
}

function shortMetroName(item) {
  const raw = String(item?.short || item?.name || item?.label || item?.id || "Metro");
  const primary = raw.split(/[,-]/)[0].trim() || raw;
  const st = Array.isArray(item?.states) && item.states.length
    ? item.states[0]
    : typeof item?.states === "string" && item.states
      ? item.states.split(/[-\s,]/)[0]
      : typeof item?.state === "string" && item.state
        ? item.state
        : "";
  return st ? `${primary}, ${st}` : primary;
}

function shortRegimeLabel(presetId, fullLabel) {
  if (presetId === "uniform" || presetId === "u") return "Uniform";
  if (presetId && PRESETS[presetId]?.short) return PRESETS[presetId].short;
  return String(fullLabel || "Custom Policy");
}

function federalismDisplayName(scenarioId) {
  const sc = scenarioId && FEDERALISM_SCENARIOS[scenarioId];
  if (sc && typeof sc.label === "string") {
    const stripped = sc.label.replace(/\s*\([^)]*\)\s*$/, "").trim();
    return stripped || sc.label;
  }
  return "State Policy Lab";
}

export function formatOverriddenStatesPlaque(states, maxShown = MAX_STATES_IN_PLAQUE) {
  if (!Array.isArray(states) || states.length === 0) return "";
  if (states.length <= maxShown) {
    return `STATES WITH OWN POLICY: ${states.join(" \u00b7 ")}`;
  }
  return `STATES WITH OWN POLICY: ${states.slice(0, maxShown).join(" \u00b7 ")} +${states.length - maxShown} more`;
}

function deltaColor(val, deadzone = 0.001) {
  if (!Number.isFinite(val) || Math.abs(val) < deadzone) return COLORS.goldBright;
  return val > 0 ? COLORS.pos : COLORS.neg;
}

function fitText(ctx, geom, text, maxW) {
  const s = String(text ?? "");
  if (typeof geom?.fit === "function") return geom.fit(ctx, s, maxW);
  if (!ctx?.measureText || ctx.measureText(s).width <= maxW) return s;
  let t = s;
  while (t.length > 3 && ctx.measureText(t + "\u2026").width > maxW) t = t.slice(0, -1);
  return t + "\u2026";
}

function compactShareCredit(brand) {
  // Compact attribution (<= 46 chars, <= 360 px at 14px sans) stays strictly inside the
  // right-hand caption column (x >= 1190) so it never touches the Shortages tile (x <= 1172).
  if (typeof brand?.credit === "string" && brand.credit.length > 0 && brand.credit.length <= 50) {
    return brand.credit;
  }
  const ver = brand?.modelVersion || MODEL_VERSION;
  const nRules = Number.isFinite(brand?.rulesCount) && brand.rulesCount > 0 ? Math.trunc(brand.rulesCount) : 0;
  return nRules > 0
    ? `Sim (${ver}) \u00b7 Custom Rules (${nRules}) \u00b7 usaciv`
    : `Model sim (${ver}) \u00b7 Fork of usaciv (MIT)`;
}

function assertRulesProvenance(simView, name = "simView") {
  if (typeof simView?.rulesSig !== "string") {
    throw new Error(`shareCard: ${name}.rulesSig must be a string ("" for default rules)`);
  }
  if (typeof simView?.fedSig !== "string") {
    throw new Error(`shareCard: ${name}.fedSig must be a string ("" for uniform national policy)`);
  }
  if (typeof simView?.shockSig !== "string") {
    throw new Error(`shareCard: ${name}.shockSig must be a string ("" for no external shock)`);
  }
  const expectedFedSig = formatFedSig(simView.stateOverrides);
  if (expectedFedSig !== simView.fedSig) {
    throw new Error(
      `shareCard: ${name}.fedSig ("${simView.fedSig}") does not match ${name}.stateOverrides ("${expectedFedSig}")`,
    );
  }
  const expectedShockSig = formatShockSig(simView.shock);
  if (expectedShockSig !== simView.shockSig) {
    throw new Error(
      `shareCard: ${name}.shockSig ("${simView.shockSig}") does not match ${name}.shock ("${expectedShockSig}")`,
    );
  }
}

function resolveRulesCount(simView, extra) {
  const raw = simView?.rulesCount ?? extra?.rulesCount;
  if (Number.isFinite(raw) && raw > 0) return Math.trunc(raw);
  if (typeof simView?.rulesSig === "string" && simView.rulesSig.length > 0) {
    return simView.rulesSig.split(".").filter(Boolean).length;
  }
  return 0;
}

function resolveStateOverrides(simView, extra) {
  const raw = simView?.stateOverrides ?? extra?.stateOverrides ?? null;
  return normalizeStateOverrides(raw);
}

function resolveShockSpec(simView, extra) {
  const raw = simView?.shock ?? extra?.shock ?? null;
  return normalizeShock(raw);
}

function readAkHiChipText(akHi, lens) {
  if (!akHi || !lens || !lens.isSim) return null;
  const metric = lens.metric || (
    lens.id === "sim-prosperity" ? "prosperity"
      : lens.id === "sim-growth" ? "growth"
        : lens.id === "sim-shortage" ? "shortage"
          : lens.id === "sim-migration" ? "migration"
            : lens.id === "sim-trade-exposure" ? "trade_exposure"
              : null
  );
  if (!metric || metric === "trade_exposure") return null;

  let val = null;
  let formatted = null;
  if (metric === "prosperity") {
    val = akHi.gdpVsSq ?? akHi.vsSq?.gdp ?? null;
    if (Number.isFinite(val)) formatted = formatSignedPct(val, 1);
  } else if (metric === "growth") {
    val = akHi.growth ?? (Number.isFinite(akHi.gdpHat) ? akHi.gdpHat - 1 : null);
    if (Number.isFinite(val)) formatted = formatSignedPct(val, 1);
  } else if (metric === "shortage") {
    val = akHi.shortage ?? null;
    if (Number.isFinite(val)) formatted = `${(val * 100).toFixed(1)}%`;
  } else if (metric === "migration") {
    val = akHi.cum_migration_rate ?? null;
    if (Number.isFinite(val)) formatted = formatSignedPct(val, 1);
  }
  if (formatted == null) return null;
  return { text: `AK+HI (off-map) ${formatted}`, value: val, metric };
}

function resolveSnapshot(simView, extra, app, origSelection) {
  const national = simView?.national ?? simView?.nation ?? extra?.turnState ?? extra?.national ?? null;
  const sqNational = simView?.sqNational ?? simView?.sqNation ?? extra?.sqTurnState ?? extra?.sqNational ?? national;
  const regional = simView?.regional ?? extra?.regional ?? null;
  const presetId = simView?.presetId ?? extra?.presetId ?? "status_quo";
  const customLabel = (typeof simView?.customLabel === "string" && simView.customLabel.trim())
    ? simView.customLabel.trim()
    : (typeof extra?.customLabel === "string" && extra.customLabel.trim())
      ? extra.customLabel.trim()
      : "";
  const presetLabel =
    (presetId === "custom" && customLabel) ||
    simView?.presetLabel ||
    PRESETS[presetId]?.label ||
    (presetId === "custom" ? "Custom Policy" : PRESETS.status_quo.label);
  const turn = Number.isFinite(simView?.turn)
    ? simView.turn
    : Number.isFinite(national?.turn)
      ? national.turn
      : Number.isFinite(extra?.turn)
        ? extra.turn
        : 0;
  const year = Number.isFinite(simView?.year)
    ? simView.year
    : Number.isFinite(national?.year)
      ? national.year
      : Number.isFinite(extra?.year)
        ? extra.year
        : BASELINE_YEAR + turn;
  const modelVersion =
    (typeof simView?.modelVersion === "string" && simView.modelVersion.trim())
      ? simView.modelVersion.trim()
      : SIM_BRAND.modelVersion;
  const rulesCount = resolveRulesCount(simView, extra);

  const stateOverrides = resolveStateOverrides(simView, extra);
  const hasFederalism = Object.keys(stateOverrides).length > 0;
  const federalismScenarioId = hasFederalism
    ? (simView?.federalismScenarioId && FEDERALISM_SCENARIOS[simView.federalismScenarioId]
      ? simView.federalismScenarioId
      : detectFederalismScenario(stateOverrides))
    : "none";
  const overriddenStates = hasFederalism
    ? (FEDERALISM_SCENARIOS[federalismScenarioId]
      ? Object.keys(FEDERALISM_SCENARIOS[federalismScenarioId].overrides)
      : Object.keys(stateOverrides))
    : [];
  const fedName = hasFederalism ? federalismDisplayName(federalismScenarioId) : "";
  const fedSlug = hasFederalism
    ? (federalismScenarioId && federalismScenarioId !== "custom" && federalismScenarioId !== "none"
      ? federalismScenarioId
      : "state-policy-lab")
    : "";
  const isUniformNational = presetId === "status_quo";
  const displayLabel = hasFederalism
    ? (isUniformNational ? fedName : `${presetLabel} + ${fedName}`)
    : presetLabel;
  const displayShort = hasFederalism
    ? (isUniformNational ? fedName : `${shortRegimeLabel(presetId, presetLabel)} + ${fedName}`)
    : shortRegimeLabel(presetId, presetLabel);
  const displaySlug = hasFederalism
    ? (isUniformNational ? fedSlug : `${slugPreset(presetId)}-${slugPreset(fedSlug)}`)
    : presetId;

  const shock = resolveShockSpec(simView, extra);
  const hasShock = shock.id !== "none";
  const shockProfile = hasShock ? (SHOCK_PROFILES[shock.id] || null) : null;
  const shockLabel = hasShock ? (shockProfile?.short || shockProfile?.label || shock.id) : "";
  const shockOnset = hasShock ? (shock.onset || shock.onsetTurn || shockProfile?.defaultOnsetTurn || 2) : 0;
  const shockHeaderTag = hasShock ? `${shockLabel.toUpperCase()} (Y${shockOnset})` : "";

  const selectedCity = app?.state?.selectedCity ?? null;
  const selectedState = app?.state?.selectedState ?? null;
  const cityProj = selectedCity && typeof simView?.city === "function" ? simView.city(selectedCity) : null;
  const stateProj = selectedState != null && typeof simView?.state === "function" ? simView.state(selectedState) : null;

  let compare = null;
  const cmp = app?.state?.compare ?? null;
  if (cmp) {
    const svB = cmp.simView;
    const natB = svB?.national ?? svB?.nation ?? null;
    const sqB = svB?.sqNational ?? svB?.sqNation ?? sqNational ?? natB;
    const rawIdB = cmp.presetId ?? svB?.presetId ?? "status_quo";
    const presetIdB = rawIdB === "u" ? "uniform" : rawIdB;
    const customLabelB = (typeof svB?.customLabel === "string" && svB.customLabel.trim())
      ? svB.customLabel.trim()
      : "";
    const presetLabelB =
      presetIdB === "uniform"
        ? "Uniform"
        : (
          (presetIdB === "custom" && customLabelB) ||
          cmp.label ||
          svB?.presetLabel ||
          PRESETS[presetIdB]?.label ||
          (presetIdB === "custom" ? "Custom Policy" : PRESETS.status_quo.label)
        );
    const cityProjB = selectedCity && typeof svB?.city === "function" ? svB.city(selectedCity) : null;
    const stateProjB = selectedState != null && typeof svB?.state === "function" ? svB.state(selectedState) : null;
    compare = {
      presetId: presetIdB,
      presetLabel: presetLabelB,
      national: natB,
      sqNational: sqB,
      regional: svB?.regional ?? null,
      cityProj: cityProjB,
      stateProj: stateProjB,
    };
  }

  const isV1Legacy = Boolean(simView?.isV1Legacy || cmp?.simView?.isV1Legacy);
  const isV2Legacy = !isV1Legacy && Boolean(simView?.isV2Legacy || cmp?.simView?.isV2Legacy);
  const isScenarioLab = hasFederalism || hasShock;

  return {
    presetId,
    presetLabel,
    displayLabel,
    displayShort,
    displaySlug,
    turn,
    year,
    modelVersion,
    rulesCount,
    isV1Legacy,
    isV2Legacy,
    isScenarioLab,
    stateOverrides,
    hasFederalism,
    federalismScenarioId,
    overriddenStates,
    shock,
    hasShock,
    shockLabel,
    shockOnset,
    shockHeaderTag,
    national,
    sqNational,
    regional,
    akHi: regional?.akHi ?? null,
    akHiSplit: simView?.akHiSplit ?? regional?.akHiSplit ?? null,
    selectedCity,
    selectedState,
    cityProj,
    stateProj,
    origSelection,
    compare,
  };
}

/**
 * Paint compact bottom-corner A / B regime plaques strictly inside the map canvas
 * (`y ∈ [0, geom.mapH]`) for Split View share cards. Stays clear of both the top-right
 * disclaimer badge and the 15%-85% clamped divider line.
 */
export function paintCompareMapPlaques(ctx, geom, snap) {
  if (!snap?.compare) return;
  const W = geom?.width || 1600;
  const mapH = geom?.mapH ?? 782;
  const plaqueH = 26;
  const py = Math.max(8, mapH - plaqueH - 12);
  const padX = 18;
  const maxPlaqueW = 280;

  const drawPlaque = (side, text, alignRight) => {
    ctx.save();
    ctx.font = `700 12px ${SANS}`;
    const label = fitText(ctx, geom, `${side} \u00b7 ${text.toUpperCase()}`, maxPlaqueW - 22);
    const tw = ctx.measureText ? ctx.measureText(label).width : label.length * 7;
    const bw = Math.min(maxPlaqueW, Math.ceil(tw + 22));
    const bx = alignRight ? W - padX - bw : padX;

    ctx.fillStyle = COLORS.plaqueBg;
    ctx.fillRect(bx, py, bw, plaqueH);
    ctx.strokeStyle = COLORS.gold;
    ctx.lineWidth = 1.25;
    ctx.strokeRect(bx + 0.5, py + 0.5, bw - 1, plaqueH - 1);

    ctx.fillStyle = COLORS.goldBright;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + bw / 2, py + plaqueH / 2 + 0.5);
    ctx.restore();
  };

  const labelA = snap.displayShort || shortRegimeLabel(snap.presetId, snap.presetLabel);
  const labelB = shortRegimeLabel(snap.compare.presetId, snap.compare.presetLabel);
  drawPlaque("A", labelA, false);
  drawPlaque("B", labelB, true);
}

/**
 * Paint the bottom-left Federalism state-override plaque (`STATES WITH OWN POLICY: CA · TX · FL`)
 * strictly inside the map canvas (`y ∈ [0, geom.mapH]`). Returns the top Y edge drawn so an
 * optional AK+HI chip can stack cleanly above it.
 */
export function paintFederalismMapPlaque(ctx, geom, snap, bottomEdgeY = null) {
  if (!snap?.hasFederalism || !Array.isArray(snap.overriddenStates) || snap.overriddenStates.length === 0) {
    return bottomEdgeY;
  }
  const mapH = geom?.mapH ?? 782;
  const plaqueH = 26;
  const padX = 18;
  const maxPlaqueW = 460;
  const bottomY = Number.isFinite(bottomEdgeY) ? bottomEdgeY : (mapH - 12);
  const py = Math.max(8, bottomY - plaqueH);
  const rawLabel = formatOverriddenStatesPlaque(snap.overriddenStates, MAX_STATES_IN_PLAQUE);

  ctx.save();
  ctx.font = `700 11.5px ${SANS}`;
  const label = fitText(ctx, geom, rawLabel, maxPlaqueW - 22);
  const tw = ctx.measureText ? ctx.measureText(label).width : label.length * 6.8;
  const bw = Math.min(maxPlaqueW, Math.ceil(tw + 22));

  ctx.fillStyle = COLORS.plaqueBg;
  ctx.fillRect(padX, py, bw, plaqueH);
  ctx.strokeStyle = COLORS.fedBorder;
  ctx.lineWidth = 1.25;
  ctx.strokeRect(padX + 0.5, py + 0.5, bw - 1, plaqueH - 1);

  ctx.fillStyle = COLORS.fedInk;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(label, padX + 11, py + plaqueH / 2 + 0.5);
  ctx.restore();
  return py - 6;
}

/**
 * Paint the compact off-map `AK+HI (off-map) ±X.X%` chip bottom-left above plaques.
 * Automatically hidden on Trade Exposure (`sim-trade-exposure`) and non-sim lenses.
 */
export function paintAkHiMapChip(ctx, geom, snap, lens = null, bottomEdgeY = null) {
  const chip = readAkHiChipText(snap?.akHi ?? snap?.regional?.akHi ?? null, lens);
  if (!chip) return bottomEdgeY;

  const mapH = geom?.mapH ?? 782;
  const chipH = 24;
  const padX = 18;
  const maxChipW = 240;
  const bottomY = Number.isFinite(bottomEdgeY) ? bottomEdgeY : (mapH - 12);
  const py = Math.max(8, bottomY - chipH);

  ctx.save();
  ctx.font = `600 11px ${SANS}`;
  const label = fitText(ctx, geom, chip.text, maxChipW - 20);
  const tw = ctx.measureText ? ctx.measureText(label).width : label.length * 6.2;
  const bw = Math.min(maxChipW, Math.ceil(tw + 20));

  ctx.fillStyle = COLORS.plaqueBg;
  ctx.fillRect(padX, py, bw, chipH);
  ctx.strokeStyle = COLORS.tileBorder;
  ctx.lineWidth = 1;
  ctx.strokeRect(padX + 0.5, py + 0.5, bw - 1, chipH - 1);

  ctx.fillStyle = COLORS.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(label, padX + 10, py + chipH / 2 + 0.5);
  ctx.restore();
  return py - 6;
}

function isMapZoomedIn(geom, app = null) {
  if (geom && typeof geom.zoomedIn === "boolean") return geom.zoomedIn;
  if (geom && Number.isFinite(geom.r)) return geom.r > 12;
  if (geom && Number.isFinite(geom.zoomRatio)) return geom.zoomRatio > 1.6;
  const cam = app?.cam;
  if (cam && Number.isFinite(cam.scale)) {
    if (Number.isFinite(cam.fitScale) && cam.fitScale > 0) {
      return cam.scale / cam.fitScale > 1.6;
    }
    const radius = app?.w?.grid?.radius;
    if (Number.isFinite(radius) && radius > 0) {
      return cam.scale * radius > 12;
    }
  }
  return false;
}

/**
 * Paint compact multi-hex AK (24-hex) & HI (7-hex) geographic silhouettes with per-state
 * readouts and `"AK · HI (off-map, schematic)"` label in the bottom-left plaque stack when
 * near national/home zoom (`geom.r <= 12` or `!geom.zoomedIn`). Falls back to the compact
 * `AK+HI (off-map)` text chip when zoomed into a metro/state (or when only legacy joint `akHi`
 * data is present), and remains hidden on `sim-trade-exposure` and non-sim lenses.
 */
export function paintAkHiMapInset(ctx, simView, lens = null, geom = null, bottomEdgeY = null) {
  const metric = resolveAkHiLensMetric(lens);
  if (!metric || metric === "trade_exposure") return bottomEdgeY;

  const akHiSplit = simView?.akHiSplit ?? simView?.regional?.akHiSplit ?? null;
  const akHi = simView?.akHi ?? simView?.regional?.akHi ?? null;
  const hasSplit = Boolean(akHiSplit && (akHiSplit.AK || akHiSplit.HI));
  const zoomedIn = isMapZoomedIn(geom, null);

  if (!zoomedIn && hasSplit) {
    const akReadout = readAkHiLensReadout(akHiSplit.AK, lens);
    const hiReadout = readAkHiLensReadout(akHiSplit.HI, lens);
    if (akReadout.value == null && hiReadout.value == null) return bottomEdgeY;

    const mapH = geom?.mapH ?? 782;
    const boxW = 220;
    const boxH = 86;
    const padX = 18;
    const bottomY = Number.isFinite(bottomEdgeY) ? bottomEdgeY : (mapH - 12);
    const py = Math.max(8, bottomY - boxH);

    ctx.save();
    ctx.fillStyle = COLORS.plaqueBg;
    ctx.fillRect(padX, py, boxW, boxH);
    ctx.strokeStyle = COLORS.tileBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(padX + 0.5, py + 0.5, boxW - 1, boxH - 1);

    // Header label
    ctx.font = `700 9.5px ${SANS}`;
    ctx.fillStyle = COLORS.inkDim;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("AK \u00b7 HI (off-map, schematic)", padX + 8, py + 11.5);

    // Subtle interior hairlines
    ctx.fillStyle = COLORS.hairline;
    ctx.fillRect(padX + 8, py + 20, boxW - 16, 1);
    ctx.fillRect(padX + 123, py + 24, 1, boxH - 30);

    // Alaska 24-hex silhouette + distinct AK readout
    paintHexSilhouette(ctx, AK_HEX_GRID, akReadout.color, {
      x: padX + 8,
      y: py + 23,
      w: 110,
      h: 40,
      pad: 2,
    });
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.font = `bold 11px ${SERIF}`;
    ctx.fillStyle = COLORS.goldBright;
    ctx.fillText("AK", padX + 10, py + 77);
    ctx.textAlign = "right";
    ctx.font = `600 11px ${SANS}`;
    ctx.fillStyle = COLORS.ink;
    ctx.fillText(akReadout.text, padX + 116, py + 77);

    // Hawaii 7-hex silhouette + distinct HI readout
    paintHexSilhouette(ctx, HI_HEX_GRID, hiReadout.color, {
      x: padX + 129,
      y: py + 23,
      w: 83,
      h: 40,
      pad: 2,
    });
    ctx.textAlign = "left";
    ctx.font = `bold 11px ${SERIF}`;
    ctx.fillStyle = COLORS.goldBright;
    ctx.fillText("HI", padX + 131, py + 77);
    ctx.textAlign = "right";
    ctx.font = `600 11px ${SANS}`;
    ctx.fillStyle = COLORS.ink;
    ctx.fillText(hiReadout.text, padX + 210, py + 77);

    ctx.restore();
    return py - 6;
  }

  // Zoomed-in metro/state view (or legacy joint-only akHi data): compact text chip.
  // Always prefer distinct per-state akHiSplit values first so zoomed-in cards never contradict
  // the home-zoom multi-hex inset (e.g., command shortage AK 55% · HI 57% vs diluted joint 32.5%);
  // fall back to outer joint akHi only when akHiSplit is absent.
  if (hasSplit) {
    const akReadout = readAkHiLensReadout(akHiSplit.AK, lens);
    const hiReadout = readAkHiLensReadout(akHiSplit.HI, lens);
    if (akReadout.value != null || hiReadout.value != null) {
      const mapH = geom?.mapH ?? 782;
      const chipH = 24;
      const padX = 18;
      const maxChipW = 280;
      const bottomY = Number.isFinite(bottomEdgeY) ? bottomEdgeY : (mapH - 12);
      const py = Math.max(8, bottomY - chipH);
      const rawText = `AK+HI (off-map) AK ${akReadout.text} \u00b7 HI ${hiReadout.text}`;

      ctx.save();
      ctx.font = `600 11px ${SANS}`;
      const label = fitText(ctx, geom, rawText, maxChipW - 20);
      const tw = ctx.measureText ? ctx.measureText(label).width : label.length * 6.2;
      const bw = Math.min(maxChipW, Math.ceil(tw + 20));

      ctx.fillStyle = COLORS.plaqueBg;
      ctx.fillRect(padX, py, bw, chipH);
      ctx.strokeStyle = COLORS.tileBorder;
      ctx.lineWidth = 1;
      ctx.strokeRect(padX + 0.5, py + 0.5, bw - 1, chipH - 1);

      ctx.fillStyle = COLORS.ink;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, padX + 10, py + chipH / 2 + 0.5);
      ctx.restore();
      return py - 6;
    }
  }
  if (akHi) {
    return paintAkHiMapChip(ctx, geom, { akHi }, lens, bottomEdgeY);
  }
  return bottomEdgeY;
}

function resolveOgToneColor(tone) {
  switch (tone) {
    case "pos":
    case "positive":
    case "good":
      return COLORS.pos;
    case "neg":
    case "negative":
    case "bad":
      return COLORS.neg;
    case "warn":
    case "warning":
      return COLORS.warn;
    case "danger":
    case "alert":
      return COLORS.danger;
    case "fed":
      return COLORS.fedInk;
    default:
      return COLORS.goldBright;
  }
}

/**
 * Paint an optional high-legibility (54–64px) OG/X headline banner over the upper-left map band
 * (`info.ogPlaque = { title, kicker, deltas: [{ label, value, tone }] }`). Keeps clear of the
 * top-right SIMULATION badge and bottom-left plaques without modifying core `share.js`.
 */
export function paintOgHeadlinePlaque(ctx, geom, ogPlaque) {
  if (!ctx || !ogPlaque || typeof ogPlaque !== "object") return null;
  const kicker = typeof ogPlaque.kicker === "string" ? ogPlaque.kicker.trim() : "";
  const title = typeof ogPlaque.title === "string" ? ogPlaque.title.trim() : "";
  const deltas = Array.isArray(ogPlaque.deltas)
    ? ogPlaque.deltas.filter((d) => d && (d.value != null || d.label != null)).slice(0, 3)
    : [];
  if (!kicker && !title && deltas.length === 0) return null;

  const W = geom?.width || 1600;
  const mapH = geom?.mapH ?? 782;
  const px = 24;
  const py = 20;
  const padX = 28;
  const padTop = 18;
  const padBot = 20;
  const maxBoxW = Math.min(1040, Math.max(460, W - 490));
  const innerMaxW = maxBoxW - padX * 2;
  const deltaGap = 38;

  ctx.save();

  const kickerFont = `700 18px ${SANS}`;
  const disclaimerText = "SIMULATION \u2014 NOT A FORECAST";
  const tagFont = `700 16px ${SANS}`;
  const labelFont = `700 16px ${SANS}`;
  const valFont = `bold 60px ${SERIF}`;
  let titlePx = 58;
  let titleFont = `bold ${titlePx}px ${SERIF}`;

  const tagPadX = 10;
  const tagH = 26;
  const headerGap = 20;
  ctx.font = tagFont;
  const tagTextW = Math.ceil(ctx.measureText ? ctx.measureText(disclaimerText).width : disclaimerText.length * 9);
  const tagW = tagTextW + tagPadX * 2;

  let reqW = tagW;
  let kickerW = 0;
  if (kicker) {
    ctx.font = kickerFont;
    kickerW = Math.ceil(ctx.measureText ? ctx.measureText(kicker.toUpperCase()).width : kicker.length * 10.5);
    reqW = Math.max(reqW, Math.min(innerMaxW, kickerW + headerGap + tagW));
  }
  if (title) {
    ctx.font = titleFont;
    let tw = ctx.measureText ? ctx.measureText(title).width : title.length * 32;
    if (tw > innerMaxW) {
      titlePx = 54;
      titleFont = `bold ${titlePx}px ${SERIF}`;
      ctx.font = titleFont;
      tw = ctx.measureText ? ctx.measureText(title).width : title.length * 30;
    }
    reqW = Math.max(reqW, Math.min(innerMaxW, tw));
  }

  const deltaSpecs = [];
  if (deltas.length > 0) {
    let totalW = 0;
    for (let i = 0; i < deltas.length; i++) {
      const d = deltas[i];
      const lbl = d.label != null ? String(d.label).trim().toUpperCase() : "";
      const val = d.value != null ? String(d.value).trim() : "";
      ctx.font = labelFont;
      const lw = lbl ? (ctx.measureText ? ctx.measureText(lbl).width : lbl.length * 9) : 0;
      ctx.font = valFont;
      const vw = val ? (ctx.measureText ? ctx.measureText(val).width : val.length * 34) : 0;
      const colW = Math.ceil(Math.max(lw, vw, 96)) + 2;
      deltaSpecs.push({ lbl, val, tone: d.tone, colW });
      totalW += colW + (i > 0 ? deltaGap : 0);
    }
    reqW = Math.max(reqW, Math.min(innerMaxW, totalW));
  }

  const boxW = Math.min(maxBoxW, Math.max(420, Math.ceil(reqW) + padX * 2 + 2));
  const contentW = boxW - padX * 2;

  let yCursor = py + padTop;
  const tagY = yCursor;
  const headerCenterY = tagY + tagH / 2 + 0.5;
  yCursor += tagH + 10;

  let titleY = 0;
  let dividerY = 0;
  let deltaLabelY = 0;
  let deltaValY = 0;

  if (title) {
    titleY = yCursor + titlePx * 0.86;
    yCursor += titlePx + 10;
  }
  if (deltaSpecs.length > 0) {
    dividerY = yCursor + 6;
    yCursor += 20;
    deltaLabelY = yCursor + 14;
    deltaValY = yCursor + 74;
    yCursor += 84;
  }
  const boxH = Math.min(Math.max(80, mapH - py - 24), Math.ceil(yCursor - py + padBot));

  // Semi-opaque dark parchment/slate banner with Civ gold framing
  const bg = ctx.createLinearGradient(px, py, px, py + boxH);
  bg.addColorStop(0, "rgba(22, 34, 48, 0.90)");
  bg.addColorStop(1, "rgba(11, 18, 27, 0.93)");
  ctx.fillStyle = bg;
  ctx.fillRect(px, py, boxW, boxH);
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(px, py, boxW, 3);
  ctx.strokeStyle = "rgba(201, 164, 92, 0.72)";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(px + 0.5, py + 0.5, boxW - 1, boxH - 1);

  // Header row: left kicker + crisp in-feed legible SIMULATION — NOT A FORECAST badge top-right
  const tagX = px + boxW - padX - tagW;
  if (kicker) {
    const kickerMaxW = Math.max(80, contentW - tagW - headerGap);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = kickerFont;
    ctx.fillStyle = COLORS.gold;
    ctx.fillText(fitText(ctx, geom, kicker.toUpperCase(), kickerMaxW), px + padX, headerCenterY);
  }
  ctx.fillStyle = "rgba(9, 15, 22, 0.78)";
  ctx.fillRect(tagX, tagY, tagW, tagH);
  ctx.strokeStyle = "rgba(201, 164, 92, 0.78)";
  ctx.lineWidth = 1.25;
  ctx.strokeRect(tagX + 0.5, tagY + 0.5, tagW - 1, tagH - 1);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = tagFont;
  ctx.fillStyle = COLORS.goldBright;
  ctx.fillText(disclaimerText, tagX + tagW / 2, headerCenterY);

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  if (title) {
    ctx.font = titleFont;
    ctx.fillStyle = COLORS.goldBright;
    ctx.fillText(fitText(ctx, geom, title, contentW), px + padX, titleY);
  }

  if (dividerY > 0) {
    ctx.fillStyle = COLORS.hairline;
    ctx.fillRect(px + padX, dividerY, contentW, 1);
  }

  if (deltaSpecs.length > 0) {
    const rawSum = deltaSpecs.reduce((acc, s) => acc + s.colW, 0) + deltaGap * (deltaSpecs.length - 1);
    const scale = rawSum > contentW && rawSum > 0 ? contentW / rawSum : 1;
    let dx = px + padX;
    for (let i = 0; i < deltaSpecs.length; i++) {
      const spec = deltaSpecs[i];
      const maxColW = scale < 1 ? Math.max(80, Math.floor(spec.colW * scale)) : spec.colW;
      if (spec.lbl) {
        ctx.font = labelFont;
        ctx.fillStyle = COLORS.inkDim;
        ctx.fillText(fitText(ctx, geom, spec.lbl, maxColW), dx, deltaLabelY);
      }
      if (spec.val) {
        ctx.font = valFont;
        ctx.fillStyle = resolveOgToneColor(spec.tone);
        ctx.fillText(fitText(ctx, geom, spec.val, maxColW), dx, deltaValY);
      }
      dx += maxColW + Math.floor(deltaGap * scale);
    }
  }

  ctx.restore();
  return { x: px, y: py, w: boxW, h: boxH };
}

/**
 * Paint the uncrowded simulation telemetry strip strictly inside the share-card
 * caption band (`y ∈ [geom.captionY, geom.captionY + geom.captionH]`).
 */
export function paintSimShareCaption(ctx, geom, snap, lens = null) {
  const W = geom?.width || 1600;
  const y0 = geom?.captionY ?? 782;
  const capH = geom?.captionH ?? 118;
  const bottomLimit = y0 + capH - 4;
  const cmp = snap.compare || null;
  const modelVer = snap.modelVersion || SIM_BRAND.modelVersion;
  const regimeTitle = snap.displayLabel || snap.presetLabel || "Simulation";
  const hasShock = Boolean(snap.hasShock && snap.shockHeaderTag);

  const nat = snap.national;
  const sq = snap.sqNational || nat;
  const gdpVsSq = relDelta(nat?.gdpHat ?? 1, sq?.gdpHat ?? 1);
  const prodVsSq = relDelta(nat?.gdpPerHourHat ?? 1, sq?.gdpPerHourHat ?? 1);
  const todayMedVsSq = relDelta(nat?.todayMed ?? 1, sq?.todayMed ?? 1);
  const paperMedVsSq = relDelta(readPaperMed(nat), sq?.todayMed ?? 1);
  const todayQ1VsSq = relDelta(nat?.todayQ1 ?? 1, sq?.todayQ1 ?? 1);
  const tmrwVsSq = relDelta(nat?.tomorrow ?? 1, sq?.tomorrow ?? 1);
  const inflMkt = readInflMkt(nat);
  const inflOff = readInflOff(nat);
  const sqInfl = readInflMkt(sq);
  const shortage = readShortage(nat);
  const showPaper = shortage > SHORTAGE_SPLIT_THRESHOLD;
  const hasPriceGap = Math.abs(inflMkt - inflOff) > 0.002;

  // B-side comparison metrics (when Split View is active)
  const natB = cmp?.national ?? null;
  const sqB = cmp?.sqNational || sq;
  const gdpVsSqB = cmp ? relDelta(natB?.gdpHat ?? 1, sqB?.gdpHat ?? 1) : 0;
  const todayMedVsSqB = cmp ? relDelta(natB?.todayMed ?? 1, sqB?.todayMed ?? 1) : 0;
  const tmrwVsSqB = cmp ? relDelta(natB?.tomorrow ?? 1, sqB?.tomorrow ?? 1) : 0;
  const inflMktB = cmp ? readInflMkt(natB) : 0;
  const shortageB = cmp ? readShortage(natB) : 0;

  // Vertical bronze dividers separating Left Brand | Center Stats | Right Metros/Credits
  const centerX = 598;
  const centerW = 574;
  const rightX = 1188;
  const rx = W - 44;

  ctx.save();
  ctx.fillStyle = COLORS.hairline;
  ctx.fillRect(centerX - 10, y0 + 14, 1, capH - 26);
  ctx.fillRect(rightX - 8, y0 + 14, 1, capH - 26);

  // --- Center Header (+ mini lens ramp & explicit 2025 baseline label for non-sim Explore lenses) ---
  const hasRamp = Array.isArray(lens?.ramp) && lens.ramp.length >= 2;
  const isExploreLens = Boolean(lens && !lens.isSim);
  const exploreLabel = isExploreLens
    ? `${String(lens.name || lens.id || "Explore")} \u00b7 2025 baseline`
    : "";
  const rw = hasRamp ? (isExploreLens ? 64 : 128) : 0;
  const rampX = centerX + centerW - rw;

  let exploreW = 0;
  let fittedExplore = "";
  if (isExploreLens) {
    const maxExploreW = hasRamp ? 220 : 250;
    ctx.font = `600 10px ${SANS}`;
    fittedExplore = fitText(ctx, geom, exploreLabel, maxExploreW);
    exploreW = ctx.measureText ? ctx.measureText(fittedExplore).width : fittedExplore.length * 5.6;
  }

  const rightReserve = (hasRamp ? rw + (isExploreLens ? 12 : 20) : 0) + (isExploreLens ? exploreW + 12 : 0);
  const headerMaxW = Math.max(150, centerW - rightReserve);
  const regimeUpper = regimeTitle.toUpperCase();
  let headerLabel;
  if (cmp) {
    const cmpUpper = String(cmp.presetLabel || "Uniform").toUpperCase();
    headerLabel = hasShock
      ? `${regimeUpper} vs ${cmpUpper} \u00b7 ${snap.shockHeaderTag} \u00b7 YEAR ${snap.turn} (${snap.year})`
      : `${regimeUpper} vs ${cmpUpper} \u00b7 YEAR ${snap.turn} (${snap.year})`;
  } else if (hasShock) {
    headerLabel = `${regimeUpper} \u00b7 ${snap.shockHeaderTag} \u00b7 YEAR ${snap.turn} (${snap.year})`;
  } else if (isExploreLens) {
    headerLabel = `${regimeUpper} \u00b7 YEAR ${snap.turn} (${snap.year}) VS SQ`;
  } else {
    headerLabel = `${regimeUpper} \u00b7 YEAR ${snap.turn} (${snap.year}) VS. STATUS QUO ${snap.year} \u00b7 ${modelVer}`;
  }

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = `700 11px ${SANS}`;
  ctx.fillStyle = COLORS.goldBright;
  ctx.fillText(fitText(ctx, geom, headerLabel, headerMaxW), centerX, y0 + 25);

  if (isExploreLens) {
    ctx.textAlign = "right";
    ctx.font = `600 10px ${SANS}`;
    ctx.fillStyle = COLORS.warn;
    const labelRightX = hasRamp ? rampX - 6 : centerX + centerW;
    ctx.fillText(fittedExplore, labelRightX, y0 + 25);
    ctx.textAlign = "left";
  }

  if (hasRamp) {
    const rh = 7;
    const rampY = y0 + 17;
    const grad = ctx.createLinearGradient(rampX, 0, rampX + rw, 0);
    lens.ramp.forEach((c, i) => grad.addColorStop(i / (lens.ramp.length - 1), c));
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
    ctx.fillRect(rampX - 1, rampY - 1, rw + 2, rh + 2);
    ctx.fillStyle = grad;
    ctx.fillRect(rampX, rampY, rw, rh);
  }

  // --- 5 Counterfactual Stat Tiles inside Center Panel ---
  const shortDanger = shortage >= 0.10;
  const shortWarn = !shortDanger && shortage > SHORTAGE_SPLIT_THRESHOLD;
  const inflColor = inflMkt >= 0.08 ? COLORS.danger : inflMkt >= 0.045 ? COLORS.warn : COLORS.ink;
  const shortColor = shortDanger ? COLORS.danger : shortWarn ? COLORS.warn : COLORS.inkDim;
  const todayColor = showPaper && todayMedVsSq < -0.005 ? COLORS.danger : deltaColor(todayMedVsSq);

  const tiles = [
    {
      label: "GDP",
      value: formatSignedPct(gdpVsSq, 1),
      color: deltaColor(gdpVsSq),
      sub: cmp ? `B ${formatSignedPct(gdpVsSqB, 1)}` : `GDP/h ${formatSignedPct(prodVsSq, 1)}`,
      subPx: 10.5,
      tone: "normal",
    },
    {
      label: "TODAY",
      value: formatSignedPct(todayMedVsSq, 1),
      color: todayColor,
      sub: cmp
        ? `B ${formatSignedPct(todayMedVsSqB, 1)}`
        : showPaper
          ? `P ${formatSignedPct(paperMedVsSq, 0)} \u00b7 Q1 ${formatSignedPct(todayQ1VsSq, 0)}`
          : `Med \u00b7 Q1 ${formatSignedPct(todayQ1VsSq, 1)}`,
      subPx: !cmp && showPaper ? 10 : 10.5,
      tone: showPaper ? "warn" : "normal",
    },
    {
      label: "TOMORROW",
      value: formatSignedPct(tmrwVsSq, 1),
      color: deltaColor(tmrwVsSq),
      sub: cmp
        ? `B ${formatSignedPct(tmrwVsSqB, 1)}`
        : nat?.tomorrowParts?.debtFactor != null && nat.tomorrowParts.debtFactor < 0.95
          ? `Debt ${nat.tomorrowParts.debtFactor.toFixed(2)}\u00d7`
          : hasShock
            ? "vs SQ (same shock)"
            : "vs Status Quo",
      subPx: 10.5,
      tone: "normal",
    },
    {
      label: "INFLATION",
      value: `${(inflMkt * 100).toFixed(1)}%`,
      color: inflColor,
      sub: cmp
        ? `B ${(inflMktB * 100).toFixed(1)}%`
        : hasPriceGap
          ? `Off ${(inflOff * 100).toFixed(1)}%`
          : `SQ ${(sqInfl * 100).toFixed(1)}%`,
      subPx: 10.5,
      tone: inflMkt >= 0.08 ? "danger" : inflMkt >= 0.045 ? "warn" : "normal",
    },
    {
      label: "SHORTAGES",
      value: `${(shortage * 100).toFixed(1)}%`,
      color: shortColor,
      sub: cmp
        ? `B ${(shortageB * 100).toFixed(1)}%`
        : shortDanger
          ? "Rationing"
          : shortWarn
            ? "Queues"
            : "Clear",
      subPx: 10.5,
      tone: shortDanger ? "danger" : shortWarn ? "warn" : "normal",
    },
  ];

  const gap = 6;
  const tileW = Math.floor((centerW - gap * (tiles.length - 1)) / tiles.length);
  const tileY = y0 + 34;
  const tileH = Math.min(70, bottomLimit - tileY);

  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const tx = centerX + i * (tileW + gap);
    ctx.fillStyle = t.tone === "danger" ? COLORS.dangerBg : t.tone === "warn" ? COLORS.warnBg : COLORS.tileBg;
    ctx.fillRect(tx, tileY, tileW, tileH);
    ctx.strokeStyle = t.tone === "danger" ? COLORS.dangerBorder : t.tone === "warn" ? COLORS.warnBorder : COLORS.tileBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(tx + 0.5, tileY + 0.5, tileW - 1, tileH - 1);

    ctx.textAlign = "left";
    ctx.font = `700 10px ${SANS}`;
    ctx.fillStyle = COLORS.gold;
    ctx.fillText(t.label, tx + 6, tileY + 15);

    ctx.font = `bold 20px ${SERIF}`;
    ctx.fillStyle = t.color;
    ctx.fillText(fitText(ctx, geom, t.value, tileW - 10), tx + 6, tileY + 41);

    ctx.font = `${t.subPx}px ${SANS}`;
    ctx.fillStyle = COLORS.inkDim;
    ctx.fillText(fitText(ctx, geom, t.sub, tileW - 10), tx + 6, tileY + 59);
  }

  // --- Right-Top Slot: Selected City/State Delta, Split View A/B Summary, OR Top Winner / Worst Loser ---
  const rightMaxW = Math.max(120, rx - rightX);
  ctx.textAlign = "right";

  if (snap.selectedCity && snap.cityProj) {
    const cname = snap.selectedCity.name || snap.origSelection?.name || "Selected Metro";
    const d = Number.isFinite(snap.cityProj.gdpVsSq) ? snap.cityProj.gdpVsSq : snap.cityProj.growth;
    const sVal = Number(snap.cityProj.shortage ?? 0);
    if (cmp && cmp.cityProj) {
      const dB = Number.isFinite(cmp.cityProj.gdpVsSq) ? cmp.cityProj.gdpVsSq : cmp.cityProj.growth;
      ctx.font = `700 10.5px ${SANS}`;
      ctx.fillStyle = COLORS.gold;
      ctx.fillText("SELECTED CITY \u00b7 A VS B", rx, y0 + 23);

      ctx.font = `bold 16px ${SERIF}`;
      ctx.fillStyle = COLORS.ink;
      ctx.fillText(fitText(ctx, geom, shortMetroName(snap.selectedCity), rightMaxW), rx, y0 + 42);

      ctx.font = `600 12.5px ${SANS}`;
      ctx.fillStyle = deltaColor(d);
      const cmpLine = `A ${formatSignedPct(d, 1)} \u00b7 B ${formatSignedPct(dB, 1)}`;
      ctx.fillText(fitText(ctx, geom, cmpLine, rightMaxW), rx, y0 + 59);
    } else {
      ctx.font = `700 10.5px ${SANS}`;
      ctx.fillStyle = COLORS.gold;
      ctx.fillText("SELECTED CITY \u00b7 GDP VS SQ", rx, y0 + 24);

      ctx.font = `bold 18px ${SERIF}`;
      ctx.fillStyle = deltaColor(d);
      const line = `${cname}  ${formatSignedPct(d, 1)}`;
      ctx.fillText(fitText(ctx, geom, line, rightMaxW), rx, y0 + 45);

      if (sVal > SHORTAGE_SPLIT_THRESHOLD) {
        ctx.font = `11.5px ${SANS}`;
        ctx.fillStyle = COLORS.warn;
        ctx.fillText(`Regional shortages ${(sVal * 100).toFixed(0)}%`, rx, y0 + 60);
      }
    }
  } else if (snap.selectedState != null && snap.stateProj) {
    const sname = snap.origSelection?.name || snap.stateProj.name || "Selected State";
    const d = Number.isFinite(snap.stateProj.gdpVsSq) ? snap.stateProj.gdpVsSq : 0;
    if (cmp && cmp.stateProj) {
      const dB = Number.isFinite(cmp.stateProj.gdpVsSq) ? cmp.stateProj.gdpVsSq : 0;
      ctx.font = `700 10.5px ${SANS}`;
      ctx.fillStyle = COLORS.gold;
      ctx.fillText("SELECTED STATE \u00b7 A VS B", rx, y0 + 23);

      ctx.font = `bold 16px ${SERIF}`;
      ctx.fillStyle = COLORS.ink;
      ctx.fillText(fitText(ctx, geom, sname, rightMaxW), rx, y0 + 42);

      ctx.font = `600 12.5px ${SANS}`;
      ctx.fillStyle = deltaColor(d);
      ctx.fillText(fitText(ctx, geom, `A ${formatSignedPct(d, 1)} \u00b7 B ${formatSignedPct(dB, 1)}`, rightMaxW), rx, y0 + 59);
    } else {
      ctx.font = `700 10.5px ${SANS}`;
      ctx.fillStyle = COLORS.gold;
      ctx.fillText("SELECTED STATE \u00b7 GDP VS SQ", rx, y0 + 24);

      ctx.font = `bold 18px ${SERIF}`;
      ctx.fillStyle = deltaColor(d);
      ctx.fillText(fitText(ctx, geom, `${sname}  ${formatSignedPct(d, 1)}`, rightMaxW), rx, y0 + 45);
    }
  } else if (cmp) {
    ctx.font = `700 10.5px ${SANS}`;
    ctx.fillStyle = COLORS.gold;
    ctx.fillText("SPLIT VIEW \u00b7 A VS B", rx, y0 + 23);

    ctx.font = `600 13px ${SANS}`;
    ctx.fillStyle = deltaColor(gdpVsSq);
    const shortA = snap.displayShort || shortRegimeLabel(snap.presetId, snap.presetLabel);
    const lineA = `A: ${shortA} (${formatSignedPct(gdpVsSq, 1)})`;
    ctx.fillText(fitText(ctx, geom, lineA, rightMaxW), rx, y0 + 42);

    ctx.fillStyle = deltaColor(gdpVsSqB);
    const lineB = `B: ${shortRegimeLabel(cmp.presetId, cmp.presetLabel)} (${formatSignedPct(gdpVsSqB, 1)})`;
    ctx.fillText(fitText(ctx, geom, lineB, rightMaxW), rx, y0 + 59);
  } else {
    const winners = Array.isArray(snap.regional?.topWinners) ? snap.regional.topWinners : [];
    const losers = Array.isArray(snap.regional?.topLosers) ? snap.regional.topLosers : [];
    const topWin = winners[0] || null;
    const topLose = losers[0] || null;
    const hasDivergence =
      (topWin && Math.abs(topWin.gdpVsSq ?? 0) > 1e-4) ||
      (topLose && Math.abs(topLose.gdpVsSq ?? 0) > 1e-4);

    if (topWin && topLose && hasDivergence) {
      ctx.font = `700 10.5px ${SANS}`;
      ctx.fillStyle = COLORS.gold;
      ctx.fillText("METRO WINNERS & LOSERS VS SQ", rx, y0 + 23);

      ctx.font = `600 13.5px ${SANS}`;
      ctx.fillStyle = COLORS.pos;
      const winLine = `\u25b2 ${shortMetroName(topWin)}  ${formatSignedPct(topWin.gdpVsSq, 1)}`;
      ctx.fillText(fitText(ctx, geom, winLine, rightMaxW), rx, y0 + 42);

      ctx.fillStyle = COLORS.neg;
      const loseLine = `\u25bc ${shortMetroName(topLose)}  ${formatSignedPct(topLose.gdpVsSq, 1)}`;
      ctx.fillText(fitText(ctx, geom, loseLine, rightMaxW), rx, y0 + 59);
    } else {
      ctx.font = `700 10.5px ${SANS}`;
      ctx.fillStyle = COLORS.gold;
      ctx.fillText("SAME-YEAR COUNTERFACTUAL", rx, y0 + 24);

      ctx.font = `italic 14px ${SERIF}`;
      ctx.fillStyle = COLORS.inkDim;
      const baseText = hasShock
        ? `Baseline ${snap.year} \u00b7 SQ (same shock)`
        : `Baseline ${snap.year} \u00b7 Status Quo reference`;
      ctx.fillText(fitText(ctx, geom, baseText, rightMaxW), rx, y0 + 45);
    }
  }

  ctx.restore();
}

/**
 * Pure share-info decorator step invoked by registerSimShareDecorator.
 * Returns `info` untouched when app.state.simView == null.
 * Throws fail-closed if simView (or compare.simView) is missing string rulesSig, fedSig, or shockSig.
 */
export function decorateSimShareInfo(info, app, getState) {
  const simView = app?.state?.simView;
  if (!simView) return info;

  // Fail-closed guard (Fable #89 §3 & v0.5): require explicit string rulesSig, fedSig, and shockSig
  // so custom rules, state overrides, or external shocks can never be silently omitted on a Share Card.
  assertRulesProvenance(simView, "simView");

  const compare = app?.state?.compare ?? null;
  if (compare) {
    if (!compare.simView) {
      throw new Error("shareCard: app.state.compare.simView is required for split-view share card");
    }
    assertRulesProvenance(compare.simView, "compare.simView");
  }

  const extra = typeof getState === "function" ? getState() : null;
  const origSelection = info?.selection ?? null;
  const snap = resolveSnapshot(simView, extra, app, origSelection);
  const isCompare = Boolean(snap.compare);

  const brand = isCompare
    ? getCompareShareOverrides({
      regimeA: snap.displayLabel,
      regimeB: snap.compare.presetLabel,
      year: snap.year,
      rulesCount: snap.rulesCount,
      modelVersion: snap.modelVersion,
      isV1Legacy: snap.isV1Legacy,
      isV2Legacy: snap.isV2Legacy,
      isScenarioLab: snap.isScenarioLab,
    })
    : getShareBrandOverrides({
      regimeLabel: snap.displayLabel,
      year: snap.year,
      rulesCount: snap.rulesCount,
      modelVersion: snap.modelVersion,
      isV1Legacy: snap.isV1Legacy,
      isV2Legacy: snap.isV2Legacy,
      isScenarioLab: snap.isScenarioLab,
    });

  const fileName = isCompare
    ? `usaciv-compare-${slugPreset(snap.displaySlug)}-vs-${slugPreset(snap.compare.presetId)}-${snap.year}.png`
    : `usaciv-sim-${slugPreset(snap.displaySlug)}-${snap.year}.png`;

  // Preserve the full composed national + federalism label in single-view subtitle too so long
  // composed titles (e.g. "Command Economy + Three-State Contrast") remain legible untruncated.
  const subtitle = !isCompare && snap.hasFederalism && snap.presetId !== "status_quo"
    ? `${snap.displayLabel} \u00b7 Year ${snap.year}`
    : brand.subtitle;

  const out = {
    ...info,
    isSim: true,
    simClaimed: true,
    ...(isCompare ? { isCompare: true, compareClaimed: true } : {}),
    hideDefaultLens: true,
    selection: null,
    title: brand.title,
    subtitle,
    badge: brand.badge,
    site: brand.site,
    credit: compactShareCredit(brand),
    fileName,
    decorate(ctx, geom) {
      paintSimShareCaption(ctx, geom, snap, info?.lens ?? null);
      const mapH = geom?.mapH ?? 782;
      let leftBottomY = mapH - 12;
      if (isCompare) {
        paintCompareMapPlaques(ctx, geom, snap);
        leftBottomY = Math.max(8, mapH - 26 - 12 - 6);
      }
      if (snap.hasFederalism) {
        leftBottomY = paintFederalismMapPlaque(ctx, geom, snap, leftBottomY);
      }
      const zoomedIn = isMapZoomedIn(geom, app);
      const insetGeom = geom && typeof geom === "object"
        ? { ...geom, zoomedIn }
        : { mapH, zoomedIn };
      paintAkHiMapInset(ctx, snap, info?.lens ?? null, insetGeom, leftBottomY);
      const ogPlaque = (this && this.ogPlaque) ?? out.ogPlaque ?? info?.ogPlaque ?? geom?.ogPlaque ?? null;
      if (ogPlaque) {
        paintOgHeadlinePlaque(ctx, geom, ogPlaque);
      }
    },
  };
  return out;
}

/**
 * Register the simulator share-card decorator on `app`.
 * @param {object} app - USACiv extension API (must expose `registerShareDecorator` and `state`)
 * @param {() => object} [getState] - optional accessor returning current session state
 * @returns {() => void} cleanup function unregistering the decorator
 */
export function registerSimShareDecorator(app, getState) {
  if (!app || typeof app.registerShareDecorator !== "function") {
    return () => {};
  }
  return app.registerShareDecorator((info) => decorateSimShareInfo(info, app, getState));
}
