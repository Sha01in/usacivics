// Simulated Place Card for the quick city & state panel (#city-panel).
// Listens to the Wave 0 `panel:render` CustomEvent on #city-panel and `app.on("sim")` / `app.on("compare")`,
// inserting or patching ONE `.cp-section.es-place` section under `.cp-head` strictly in place
// (text nodes only, never re-calling showPanel so scrollTop never jumps during Play).
// Zero Explore impact when app.state.simView == null.

import { compact, dollars, int, money, pct } from "../../format.js";

const CSS_HREF = new URL("../../../css/econsim-place.css", import.meta.url).href;
const SHORTAGE_CHIP_MIN = 0.02;
const SHORTAGE_SEVERE = 0.15;

const SECTOR_SHORT = Object.freeze({
  agriculture: "Agriculture",
  mining: "Mining",
  construction: "Construction",
  manufacturing: "Manufacturing",
  wholesale: "Wholesale",
  retail: "Retail",
  transportation: "Logistics",
  utilities: "Utilities",
  information: "Information",
  finance: "Finance",
  real_estate: "Real estate",
  professional: "Professional",
  management: "Management",
  admin: "Admin services",
  education: "Education",
  health: "Health care",
  arts: "Arts",
  accommodation: "Hospitality",
  other: "Other services",
  government: "Government",
  public_admin: "Government",
});

function injectCss() {
  if (typeof document === "undefined" || !document.head) return;
  if (document.getElementById("econsim-place-css")) return;
  const link = document.createElement("link");
  link.id = "econsim-place-css";
  link.rel = "stylesheet";
  link.href = CSS_HREF;
  document.head.appendChild(link);
}

function fmtSignedPct(v, d = 1) {
  if (v == null || !Number.isFinite(v)) return "–";
  if (Math.abs(v) < 0.0005) return `0.${"0".repeat(d)}%`;
  return `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(d)}%`;
}

function fmtSignedPp(v, d = 1) {
  if (v == null || !Number.isFinite(v)) return "–";
  if (Math.abs(v) < 0.0005) return `0.${"0".repeat(d)} pp`;
  return `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(d)} pp`;
}

function fmtSignedMig(v) {
  if (v == null || !Number.isFinite(v)) return "–";
  if (Math.abs(v) < 50) return "0/yr";
  return `${v >= 0 ? "+" : "−"}${compact(Math.abs(v))}/yr`;
}

function deltaTone(v, higherIsGood = true, deadzone = 0.002) {
  if (v == null || !Number.isFinite(v) || Math.abs(v) < deadzone || higherIsGood == null) return "";
  const good = higherIsGood ? v > 0 : v < 0;
  return good ? "pos" : "neg";
}

function chipTone(v, higherIsGood = true, deadzone = 0.002) {
  const t = deltaTone(v, higherIsGood, deadzone);
  return t === "pos" ? "es-chip es-chip-pos" : t === "neg" ? "es-chip es-chip-neg" : "es-chip";
}

/**
 * Resolve a state's index by FIPS first (never trusting a potentially misaligned array index),
 * falling back to app.state.selectedState only when no FIPS is available.
 */
export function resolveStateIndexByFips(app, detail = null) {
  const dataStates = app?.data?.states || [];
  const geoStates = app?.w?.raw?.states || dataStates;
  const selIdx = app?.state?.selectedState;

  let fips = detail?.data?.fips ?? null;
  if (!fips && typeof detail?.data?.sub === "string") {
    const m = detail.data.sub.match(/FIPS\s+(\d{1,2})/i);
    if (m) fips = m[1];
  }
  if (!fips && Number.isInteger(selIdx) && selIdx >= 0) {
    fips = geoStates[selIdx]?.fips ?? dataStates[selIdx]?.fips ?? null;
  }

  if (fips != null) {
    const want = String(fips).padStart(2, "0");
    const regStates = app?.state?.simView?.regional?.states;
    if (Array.isArray(regStates)) {
      const ri = regStates.findIndex((s) => s && String(s.fips ?? "").padStart(2, "0") === want);
      if (ri >= 0) return ri;
    }
    const di = dataStates.findIndex((s) => s && String(s.fips ?? "").padStart(2, "0") === want);
    if (di >= 0) return di;
    const gi = geoStates.findIndex((s) => s && String(s.fips ?? "").padStart(2, "0") === want);
    if (gi >= 0) return gi;
  }
  return Number.isInteger(selIdx) && selIdx >= 0 ? selIdx : -1;
}

function resolvePlaceMicro(simView, kind, target) {
  if (!simView || target == null) return null;
  if (kind === "city") {
    const micro = typeof simView.cityMicro === "function" ? simView.cityMicro(target) : null;
    if (micro) return micro;
    const basic = typeof simView.city === "function" ? simView.city(target) : null;
    if (!basic) return null;
    return {
      gdp: basic.gdp ?? null,
      gdpVsSq: basic.gdpVsSq ?? basic.growth ?? null,
      population: basic.population ?? null,
      employed: null,
      unemployment: null,
      median_income: null,
      median_rent: null,
      home_value: null,
      rent_burden: null,
      net_migration: null,
      net_migration_rate: null,
      shortage: basic.shortage ?? 0,
      vsSq: { gdp: basic.gdpVsSq ?? basic.growth ?? null },
      sectors: [],
    };
  }
  if (kind === "state") {
    const micro = typeof simView.stateMicro === "function" ? simView.stateMicro(target) : null;
    if (micro) return micro;
    const basic = typeof simView.state === "function" ? simView.state(target) : null;
    if (!basic) return null;
    return {
      gdp: basic.gdp ?? null,
      gdpVsSq: basic.gdpVsSq ?? null,
      population: basic.population ?? null,
      employed: null,
      unemployment: null,
      median_income: null,
      median_rent: null,
      home_value: null,
      rent_burden: null,
      net_migration: null,
      net_migration_rate: null,
      shortage: basic.shortage ?? 0,
      vsSq: { gdp: basic.gdpVsSq ?? null },
      sectors: [],
    };
  }
  return null;
}

function topSectorMovers(micro, limit = 3) {
  if (!Array.isArray(micro?.sectors)) return [];
  return micro.sectors
    .filter((s) => s && s.disclosed !== false && Number.isFinite(s.gdpVsSq) && Math.abs(s.gdpVsSq) >= 0.001)
    .sort((a, b) => Math.abs(b.gdpVsSq) - Math.abs(a.gdpVsSq))
    .slice(0, limit);
}

function makeEl(doc, tag, cls, text = "") {
  const el = doc.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

const SINGLE_STATS = [
  { id: "gdp", label: "GDP", fmt: money, deltaKey: "gdp", kind: "pct", good: true },
  { id: "population", label: "Population", fmt: int, deltaKey: "population", kind: "pct", good: null },
  { id: "employed", label: "Employed", fmt: int, deltaKey: null, kind: null, good: null },
  { id: "unemployment", label: "Unemployment", fmt: (x) => pct(x), deltaKey: "unemploymentPp", kind: "pp", good: false },
  { id: "median_income", label: "Median income", fmt: dollars, deltaKey: "median_income", kind: "pct", good: true },
  { id: "median_rent", label: "Median rent / mo", fmt: dollars, deltaKey: "median_rent", kind: "pct", good: false },
  { id: "home_value", label: "Home value", fmt: dollars, deltaKey: "home_value", kind: "pct", good: null },
  { id: "rent_burden", label: "Rent ÷ income", fmt: (x) => pct(x), deltaKey: "rentBurdenPp", kind: "pp", good: false },
];

const COMPARE_ROWS = [
  { id: "gdpVsSq", label: "GDP vs SQ", read: (m) => m?.gdpVsSq ?? m?.vsSq?.gdp ?? null, fmt: (v) => fmtSignedPct(v, 1), tone: (v) => deltaTone(v, true) },
  { id: "population", label: "Population", read: (m) => m?.population ?? null, fmt: (v) => (v == null ? "–" : compact(v)), tone: () => "" },
  { id: "unemployment", label: "Unemployment", read: (m) => m?.unemployment ?? null, fmt: (v) => (v == null ? "–" : pct(v)), tone: (v, m) => deltaTone(m?.vsSq?.unemploymentPp, false, 0.001) },
  { id: "median_income", label: "Median income", read: (m) => m?.median_income ?? null, fmt: (v) => (v == null ? "–" : dollars(v)), tone: (_v, m) => deltaTone(m?.vsSq?.median_income, true) },
  { id: "median_rent", label: "Rent / mo", read: (m) => m?.median_rent ?? null, fmt: (v) => (v == null ? "–" : dollars(v)), tone: (_v, m) => deltaTone(m?.vsSq?.median_rent, false) },
  { id: "shortage", label: "Shortage", read: (m) => m?.shortage ?? null, fmt: (v) => (v == null || !Number.isFinite(v) ? "–" : `${Math.round(v * 100)}%`), tone: (v) => (v >= SHORTAGE_SEVERE ? "neg" : v > SHORTAGE_CHIP_MIN ? "warn" : "") },
  { id: "net_migration", label: "Net mig / yr", read: (m) => m?.net_migration ?? null, fmt: (v) => fmtSignedMig(v), tone: (v) => deltaTone(v, null, 50) },
];

function buildSingleCard(doc) {
  const sec = makeEl(doc, "section", "cp-section es-place");
  sec.dataset.mode = "single";
  const refs = { mode: "single", stats: {}, movers: [] };

  refs.title = makeEl(doc, "h3");
  refs.sub = makeEl(doc, "div", "es-place-sub");
  refs.sub.hidden = true;
  sec.appendChild(refs.title);
  sec.appendChild(refs.sub);

  const chips = makeEl(doc, "div", "es-place-chips");
  refs.chipGdp = makeEl(doc, "span", "es-chip");
  refs.chipUnemp = makeEl(doc, "span", "es-chip");
  refs.chipShortage = makeEl(doc, "span", "es-chip");
  refs.chipMig = makeEl(doc, "span", "es-chip");
  chips.appendChild(refs.chipGdp);
  chips.appendChild(refs.chipUnemp);
  chips.appendChild(refs.chipShortage);
  chips.appendChild(refs.chipMig);
  sec.appendChild(chips);

  const grid = makeEl(doc, "div", "es-place-grid");
  for (const s of SINGLE_STATS) {
    const cell = makeEl(doc, "div", "es-place-stat");
    const lbl = makeEl(doc, "span", "es-place-lbl", s.label);
    const valWrap = makeEl(doc, "span", "es-place-val");
    const b = makeEl(doc, "b", "", "–");
    const d = makeEl(doc, "span", "es-place-delta");
    valWrap.appendChild(b);
    valWrap.appendChild(d);
    cell.appendChild(lbl);
    cell.appendChild(valWrap);
    grid.appendChild(cell);
    refs.stats[s.id] = { b, d, spec: s };
  }
  sec.appendChild(grid);

  refs.moversWrap = makeEl(doc, "div", "es-place-movers");
  refs.moversWrap.appendChild(makeEl(doc, "div", "es-place-mh", "Top sector movers vs SQ"));
  for (let i = 0; i < 3; i++) {
    const row = makeEl(doc, "div", "es-place-mrow");
    const name = makeEl(doc, "span", "es-mn");
    const val = makeEl(doc, "span", "es-mv");
    row.appendChild(name);
    row.appendChild(val);
    row.hidden = true;
    refs.moversWrap.appendChild(row);
    refs.movers.push({ row, name, val });
  }
  refs.moversWrap.hidden = true;
  sec.appendChild(refs.moversWrap);

  sec._esRefs = refs;
  return sec;
}

function buildCompareCard(doc) {
  const sec = makeEl(doc, "section", "cp-section es-place");
  sec.dataset.mode = "compare";
  const refs = { mode: "compare", rows: {} };

  refs.title = makeEl(doc, "h3");
  sec.appendChild(refs.title);

  const head = makeEl(doc, "div", "es-cmp-head");
  head.appendChild(makeEl(doc, "span", "", "Metric"));
  refs.colA = makeEl(doc, "span", "", "Regime A");
  refs.colB = makeEl(doc, "span", "", "Regime B");
  head.appendChild(refs.colA);
  head.appendChild(refs.colB);
  sec.appendChild(head);

  for (const r of COMPARE_ROWS) {
    const row = makeEl(doc, "div", "es-cmp-row");
    row.appendChild(makeEl(doc, "span", "es-cl", r.label));
    const valA = makeEl(doc, "span", "", "–");
    const valB = makeEl(doc, "span", "", "–");
    row.appendChild(valA);
    row.appendChild(valB);
    sec.appendChild(row);
    refs.rows[r.id] = { valA, valB, spec: r };
  }

  sec._esRefs = refs;
  return sec;
}

function patchSingleCard(sec, simView, micro, nationMicro) {
  const refs = sec._esRefs;
  const regime = simView.presetLabel || simView.presetId || "Simulation";
  refs.title.textContent = `Simulated · ${simView.year} · ${regime}`;

  const subParts = [];
  if (simView.rulesCount > 0) subParts.push(`Custom Rules (${simView.rulesCount})`);
  if (simView.isV1Legacy) subParts.push("v1 link · PARAMS_V2");
  if (nationMicro?.gdp != null) subParts.push(`US GDP ${money(nationMicro.gdp)}`);
  refs.sub.textContent = subParts.join(" · ");
  refs.sub.hidden = subParts.length === 0;

  const gdpVsSq = micro.vsSq?.gdp ?? micro.gdpVsSq ?? null;
  refs.chipGdp.textContent = `${fmtSignedPct(gdpVsSq, 1)} vs SQ`;
  refs.chipGdp.className = chipTone(gdpVsSq, true, 0.001);
  refs.chipGdp.hidden = gdpVsSq == null || !Number.isFinite(gdpVsSq);

  const uPp = micro.vsSq?.unemploymentPp ?? null;
  refs.chipUnemp.textContent = `Unemp ${fmtSignedPp(uPp, 1)} vs SQ`;
  refs.chipUnemp.className = chipTone(uPp, false, 0.0005);
  refs.chipUnemp.hidden = uPp == null || !Number.isFinite(uPp) || Math.abs(uPp) < 0.0005;

  const shortage = Number.isFinite(micro.shortage) ? micro.shortage : 0;
  refs.chipShortage.textContent = `Shortage ${Math.round(shortage * 100)}%`;
  refs.chipShortage.className = shortage >= SHORTAGE_SEVERE ? "es-chip es-chip-danger" : "es-chip es-chip-warn";
  refs.chipShortage.hidden = !(shortage > SHORTAGE_CHIP_MIN);

  const mig = micro.net_migration;
  const showMig = Number.isFinite(mig) && (Math.abs(mig) >= 50 || Math.abs(micro.net_migration_rate ?? 0) >= 0.0005);
  refs.chipMig.textContent = `Net mig ${fmtSignedMig(mig)}`;
  refs.chipMig.className = "es-chip";
  refs.chipMig.hidden = !showMig;

  for (const s of SINGLE_STATS) {
    const slot = refs.stats[s.id];
    const v = micro[s.id];
    slot.b.textContent = v == null || !Number.isFinite(v) ? "–" : s.fmt(v);

    const dv = s.deltaKey ? micro.vsSq?.[s.deltaKey] : null;
    if (dv == null || !Number.isFinite(dv) || v == null) {
      slot.d.textContent = "";
      slot.d.className = "es-place-delta";
    } else {
      slot.d.textContent = s.kind === "pp" ? fmtSignedPp(dv, 1) : fmtSignedPct(dv, 1);
      const tone = deltaTone(dv, s.good, s.kind === "pp" ? 0.0005 : 0.001);
      slot.d.className = tone ? `es-place-delta ${tone}` : "es-place-delta";
    }
  }

  const movers = topSectorMovers(micro, 3);
  refs.moversWrap.hidden = movers.length === 0;
  for (let i = 0; i < refs.movers.length; i++) {
    const mSlot = refs.movers[i];
    const item = movers[i];
    if (!item) {
      mSlot.row.hidden = true;
      continue;
    }
    mSlot.row.hidden = false;
    mSlot.name.textContent = SECTOR_SHORT[item.key] || item.key;
    mSlot.val.textContent = fmtSignedPct(item.gdpVsSq, 1);
    const tone = deltaTone(item.gdpVsSq, true, 0.001);
    mSlot.val.className = tone ? `es-mv ${tone}` : "es-mv";
  }
}

function patchCompareCard(sec, simViewA, microA, compare, microB) {
  const refs = sec._esRefs;
  const labelA = simViewA.presetLabel || simViewA.presetId || "Regime A";
  const labelB = compare.label || compare.simView?.presetLabel || compare.presetId || "Regime B";
  refs.title.textContent = `Simulated · ${simViewA.year} · A vs. B`;
  refs.colA.textContent = `A: ${labelA}`;
  refs.colB.textContent = `B: ${labelB}`;

  for (const r of COMPARE_ROWS) {
    const slot = refs.rows[r.id];
    const vA = r.read(microA);
    const vB = r.read(microB);
    slot.valA.textContent = r.fmt(vA);
    slot.valA.className = r.tone(vA, microA);
    slot.valB.textContent = r.fmt(vB);
    slot.valB.className = r.tone(vB, microB);
  }
}

function insertAfterHead(panel, sec) {
  const head = panel.querySelector?.(".cp-head");
  if (head && typeof head.insertAdjacentElement === "function") {
    head.insertAdjacentElement("afterend", sec);
  } else if (head && head.parentNode && typeof head.parentNode.insertBefore === "function") {
    head.parentNode.insertBefore(sec, head.nextSibling ?? null);
  } else if (typeof panel.appendChild === "function") {
    panel.appendChild(sec);
  }
}

/**
 * Install the live simulation Place Card observer on `#city-panel`.
 * Returns a cleanup function that unsubscribes all listeners and removes any injected `.es-place` node.
 *
 * @param {object} app
 * @returns {() => void}
 */
export function installPlaceCard(app) {
  injectCss();
  let lastDetail = null;

  const getPanel = () => app?.panels?.element || (typeof document !== "undefined" ? document.getElementById("city-panel") : null);

  function removeCard(panel) {
    const existing = panel?.querySelector?.(".es-place");
    if (existing) existing.remove();
  }

  function sync(detail = lastDetail) {
    const panel = detail?.el || getPanel();
    if (!panel) return;
    const simView = app?.state?.simView || null;
    if (!simView || panel.hidden) {
      removeCard(panel);
      return;
    }

    const kind = detail?.type || detail?.kind || panel.dataset?.kind || null;
    if (kind !== "city" && kind !== "state") {
      removeCard(panel);
      return;
    }

    const target = kind === "city"
      ? (detail?.data?.id && detail?.data?.population != null ? detail.data : app?.state?.selectedCity)
      : resolveStateIndexByFips(app, detail);

    if (kind === "city" && !target) { removeCard(panel); return; }
    if (kind === "state" && !(target >= 0)) { removeCard(panel); return; }

    const microA = resolvePlaceMicro(simView, kind, target);
    if (!microA) {
      removeCard(panel);
      return;
    }

    const compare = app?.state?.compare || null;
    const microB = compare?.simView ? resolvePlaceMicro(compare.simView, kind, target) : null;
    const wantMode = microB ? "compare" : "single";

    const doc = panel.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc) return;

    let card = panel.querySelector?.(".es-place") || null;
    if (card && card._esRefs?.mode !== wantMode) {
      card.remove();
      card = null;
    }
    if (!card) {
      card = wantMode === "compare" ? buildCompareCard(doc) : buildSingleCard(doc);
      insertAfterHead(panel, card);
    }

    if (wantMode === "compare") {
      patchCompareCard(card, simView, microA, compare, microB);
    } else {
      const natMicro = typeof simView.nationMicro === "function" ? simView.nationMicro() : null;
      patchSingleCard(card, simView, microA, natMicro);
    }
  }

  const onPanelRender = (ev) => {
    lastDetail = ev?.detail || null;
    sync(lastDetail);
  };
  const onSim = () => sync(lastDetail);
  const onCompare = () => sync(lastDetail);

  const panel = getPanel();
  panel?.addEventListener?.("panel:render", onPanelRender);
  const offSim = typeof app?.on === "function" ? app.on("sim", onSim) : null;
  const offCompare = typeof app?.on === "function" ? app.on("compare", onCompare) : null;

  // Sync immediately if the panel is already open when installed.
  if (panel && !panel.hidden) sync();

  return () => {
    panel?.removeEventListener?.("panel:render", onPanelRender);
    offSim?.();
    offCompare?.();
    removeCard(getPanel());
  };
}
