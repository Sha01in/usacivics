// The city screen: a docked dashboard (a bottom sheet on phones) with the header (and its city-type badge),
// Citizens (figure rows from citizens.json), Districts (districts.json + military.json), Economy, Workforce,
// Resources and Compare. Plain HTML strings + inline SVG charts; render(el, model, handlers) fills `el`. The
// citizens and districts files load on demand (h.loadData) and fill their sections when they arrive.
import { dollars, esc, int, pct } from "../../format.js";
import { compact, money, popShort, yieldValue } from "./fmt.js";
import { icon, glyph } from "../../ui/icon.js";
import { css } from "../../color.js";
import { isCapital } from "../../world.js";
import { sparkline, meter, bar } from "./charts.js";
import { popSeries, rankCount, resourceValue, LAND } from "./model.js";
import { citizensHtml, mountCitizens } from "./citizens.js";
import { badgeHtml, cityDistricts, districtsHtml } from "./districts.js";

const TABS = [
  ["citizens", "Citizens", "pop"],
  ["districts", "Districts", "l-developed"],
  ["economy", "Economy", "y-gold"],
  ["workforce", "Workforce", "y-production"],
  ["resources", "Resources", "resources"],
  ["compare", "Compare", "layers"],
];

const signed = (g, d = 1) => (g == null || !Number.isFinite(g) ? "–" : `${g >= 0 ? "+" : "−"}${Math.abs(g * 100).toFixed(d)}%`);
const signedPp = (g, d = 1) => (g == null || !Number.isFinite(g) ? "–" : `${g >= 0 ? "+" : "−"}${Math.abs(g * 100).toFixed(d)} pp`);
const signedMig = (v) => (v == null || !Number.isFinite(v) ? "–" : Math.abs(v) < 50 ? "0/yr" : `${v >= 0 ? "+" : "−"}${compact(Math.abs(v))}/yr`);

function simDeltaChip(v, kind = "pct", higherIsGood = true) {
  if (v == null || !Number.isFinite(v)) return "";
  const dz = kind === "pp" ? 0.0005 : 0.001;
  if (Math.abs(v) < dz) return "";
  const txt = kind === "pp" ? signedPp(v, 1) : signed(v, 1);
  const cls = higherIsGood == null ? "" : (higherIsGood ? v > 0 : v < 0) ? "pos" : "neg";
  return `<span class="cv-sim-delta ${cls}">${txt} vs SQ</span>`;
}

const HOUSING_SHORT = {
  by_right_abundance: "By-Right",
  status_quo_zoning: "SQ Zoning",
  exclusionary_zoning: "Restrictive Zoning",
  rent_freeze_alloc: "Rent Freeze",
};
const LABOUR_SHORT = {
  flexible_market: "At-Will",
  collective_bargaining: "Sectoral Barg.",
  rigid_mandates: "Strict Job Prot.",
};

function largestRemainderPercents(shares) {
  const raw = shares.map((s) => Math.max(0, Number(s.share) || 0) * 100);
  const floors = raw.map((v) => Math.floor(v));
  let rem = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, b) => (b.frac - a.frac) || (a.i - b.i));
  for (let k = 0; k < order.length && rem > 0; k++) {
    floors[order[k].i] += 1;
    rem -= 1;
  }
  return floors;
}

function formatStateMixChipRow(m) {
  const sim = m.sim;
  if (!sim) return "";
  const rawShares = Array.isArray(sim.stateShares) && sim.stateShares.length
    ? sim.stateShares
    : (Array.isArray(sim.micro?.stateShares) ? sim.micro.stateShares : []);
  const validShares = rawShares.filter((s) => s && typeof s.abbr === "string" && Number.isFinite(s.share) && s.share > 0);
  let mixLine = "";
  if (validShares.length > 1) {
    const pcts = largestRemainderPercents(validShares);
    mixLine = `State policy mix: ${validShares.map((s, i) => `${s.abbr} ${pcts[i]}%`).join(" \u00b7 ")} (by mapped area)`;
  }

  const overrides = sim.stateOverrides || sim.micro?.stateOverrides || null;
  const ovChips = [];
  if (overrides && typeof overrides === "object") {
    const abbrs = validShares.length
      ? validShares.map((s) => s.abbr)
      : (Array.isArray(sim.micro?.states) ? sim.micro.states : (Array.isArray(m.city?.states) ? m.city.states : []));
    const seen = new Set();
    for (const ab of abbrs) {
      if (!ab || seen.has(ab)) continue;
      seen.add(ab);
      const ov = overrides[ab];
      if (!ov || typeof ov !== "object") continue;
      const parts = [];
      if (Number.isFinite(ov.taxDelta) && Math.abs(ov.taxDelta) >= 0.005) {
        const pp = Math.round(ov.taxDelta * 100);
        parts.push(`${pp > 0 ? "+" : "\u2212"}${Math.abs(pp)} pp`);
      }
      if (ov.housing) parts.push(HOUSING_SHORT[ov.housing] || ov.housing);
      if (ov.labour) parts.push(LABOUR_SHORT[ov.labour] || ov.labour);
      if (parts.length) {
        ovChips.push(`<span class="cv-sim-chip fed">${esc(`${ab}: ${parts.join(" \u00b7 ")}`)}</span>`);
      }
    }
  }

  if (!mixLine && ovChips.length === 0) return "";
  return `<div class="cv-sim-mix" data-cv-sim-mix>
    ${mixLine ? `<div class="cv-sim-mix-line">${esc(mixLine)}</div>` : ""}
    ${ovChips.length ? `<div class="cv-sim-mix-chips">${ovChips.join("")}</div>` : ""}
  </div>`;
}

function simBannerHtml(m) {
  const sim = m.sim;
  if (!sim) return "";
  const parts = [`Simulated · ${sim.year} · ${sim.presetLabel}`];
  if (sim.rulesCount > 0) parts.push(`Custom Rules (${sim.rulesCount})`);
  if (sim.isV1Legacy) parts.push("v1 link");
  else if (sim.isV2Legacy) parts.push("v2 link");
  const chips = [];
  if (Number.isFinite(sim.gdpVsSq)) {
    const cls = Math.abs(sim.gdpVsSq) < 0.001 ? "" : sim.gdpVsSq > 0 ? "pos" : "neg";
    chips.push(`<span class="cv-sim-chip ${cls}">GDP ${signed(sim.gdpVsSq)} vs SQ</span>`);
  }
  const uPp = sim.vsSq?.unemploymentPp;
  if (Number.isFinite(uPp) && Math.abs(uPp) >= 0.0005) {
    chips.push(`<span class="cv-sim-chip ${uPp < 0 ? "pos" : "neg"}">Unemp ${signedPp(uPp)} vs SQ</span>`);
  }
  if (Number.isFinite(sim.netMigration) && (Math.abs(sim.netMigration) >= 50 || Math.abs(sim.netMigrationRate ?? 0) >= 0.0005)) {
    chips.push(`<span class="cv-sim-chip">Net mig ${signedMig(sim.netMigration)}</span>`);
  }
  const stateMixRow = formatStateMixChipRow(m);
  const shortage = Number.isFinite(sim.shortage) ? sim.shortage : 0;
  const shortageBanner = shortage > 0.02
    ? `<div class="cv-sim-shortage${shortage >= 0.15 ? " severe" : ""}" role="status">Supply shortages: <b>${Math.round(shortage * 100)}%</b>${shortage >= 0.15 ? " · rationing &amp; queues" : ""}</div>`
    : "";
  return `<div class="cv-sim-strip">
    <div class="cv-sim-head">${esc(parts.join(" · "))}</div>
    ${chips.length ? `<div class="cv-sim-chips">${chips.join("")}</div>` : ""}
    ${stateMixRow}
    ${shortageBanner}
  </div>`;
}

function headlineHtml(m) {
  const c = m.liveCity || m.city;
  const n = (m.liveNation || m.nation).nation;
  const sim = m.sim;
  const g = !sim && Number.isFinite(c.growth) ? c.growth : null;
  const yrs = Array.isArray(c.growth_years) ? c.growth_years : null;
  const growth = g == null ? "" : `<span class="cv-growth ${g >= 0 ? "good" : "bad"}" title="Population change ${yrs ? `${yrs[0]}–${yrs[1]}` : ""}, Census population estimates. U.S.: ${signed(n.growth)}">${g >= 0 ? "▲" : "▼"} ${Math.abs(g * 100).toFixed(1)}%${yrs ? ` <small>since ${yrs[0]}</small>` : ""}</span>`;
  const popDelta = sim ? simDeltaChip(sim.vsSq?.population, "pct", null) : "";
  const gdpDelta = sim ? simDeltaChip(sim.gdpVsSq, "pct", true) : "";
  const perCap = c.gdp != null && c.population ? c.gdp / c.population : null;
  return `
    <div class="cv-big"><span class="lbl">${icon("pop", "👥", { size: 13 })} Population</span><b>${int(c.population)}</b>${sim ? popDelta : growth}</div>
    <div class="cv-big"><span class="lbl">${icon("y-gold", "💰", { size: 13 })} GDP${c.gdp_year ? ` ${c.gdp_year}` : ""}</span><b>${money(c.gdp)}</b>${gdpDelta}${
      perCap != null ? `<span class="cv-sub">${money(perCap)} per person</span>` : ""}</div>`;
}

const rankCache = new WeakMap();
function countOf(cities, key) {
  let m = rankCache.get(cities);
  if (!m) rankCache.set(cities, (m = new Map()));
  if (!m.has(key)) m.set(key, rankCount(cities, key));
  return m.get(key);
}

function rankBadge(rank, of, label, tip) {
  if (rank == null) return "";
  const tier = rank <= 10 ? "gold" : rank <= 50 ? "silver" : "bronze";
  return `<div class="cv-rank ${tier}" title="${esc(tip || `${label}: #${rank} of ${of} metro and micro areas (1 = highest)`)}">
    <span class="cv-medal">#${rank}</span><span class="cv-rank-l">${esc(label)}</span></div>`;
}

function lqBadge(lq) {
  if (lq == null) return "";
  const tip = `Location quotient: this share is ${lq.toFixed(2)}× the U.S. share`;
  const cls = lq >= 1.25 ? "hi" : lq <= 0.75 ? "lo" : "mid";
  return `<span class="cv-lq ${cls}" title="${esc(tip)}">×${lq.toFixed(1)}</span>`;
}

function medallion(id, fallback, bg, size = 18) {
  return `<span class="cv-med" style="--bg:${esc(bg)}">${icon(id, fallback, { size })}</span>`;
}

// --- header --------------------------------------------------------------------------------------------------------
function header(m) {
  const c = m.city;
  const lc = m.liveCity || c;
  const cities = m.cityList;
  const col = css(m.stateRGB);
  const chips = m.states.map((s) => (s.index >= 0
    ? `<button class="chip" data-state="${s.index}" title="Open ${esc(s.name)}">${esc(s.abbr)}</button>`
    : `<span class="chip">${esc(s.abbr)}</span>`)).join("");
  const r = c.ranks || {};
  const N = (k) => countOf(cities, k);
  return `
  <div class="sheet-grip cv-grip" aria-hidden="true"></div>
  <header class="cv-head" style="--sc:${col}">
    <div class="cv-ribbon" aria-hidden="true"></div>
    <button class="icon-btn cv-close" data-close aria-label="Close the City View (Esc)" title="Back to the map (Esc)">${icon("close", "✕", { size: 13 })}</button>
    <div class="cv-kind">City View · ${c.metro === false ? "Micropolitan area" : "Metropolitan area"}</div>
    <div class="cv-title">
      <div class="cv-crest" aria-hidden="true"><span>${esc(popShort(lc.population))}</span></div>
      <div class="cv-tt">
        <h2 class="cv-name" tabindex="-1">${isCapital(c) ? `<span class="cv-cap" title="National capital">★</span> ` : ""}${esc(c.name)}</h2>
        <div class="cv-full">${esc(c.full || "")}</div>
        <div class="cv-typeslot" data-ctype></div>
        ${chips ? `<div class="chips">${chips}</div>` : ""}
      </div>
    </div>
    <div data-cv-sim-banner data-simslot="header">${simBannerHtml(m)}</div>
    <div class="cv-headline" data-cv-headline>${headlineHtml(m)}</div>
    <div class="cv-ranks" aria-label="Ranks among ${cities.length} metro and micro areas">
      ${rankBadge(r.population, N("population"), "Population")}
      ${rankBadge(r.gdp, N("gdp"), "GDP")}
      ${rankBadge(r.gdp_per_capita, N("gdp_per_capita"), "GDP / person")}
      ${rankBadge(r.growth, N("growth"), "Growth", r.growth != null ? `Growth: #${r.growth} of ${N("growth")} (1 = fastest growing)` : "")}
    </div>
  </header>
  <nav class="cv-tabs" aria-label="City View sections">
    ${TABS.map(([id, label, ic]) => `<button type="button" data-tab="${id}">${icon(ic, "•", { size: 14 })}<span>${label}</span></button>`).join("")}
  </nav>`;
}

function citizensStatsHtml(m) {
  const c = m.liveCity || m.city;
  const n = (m.liveNation || m.nation).nation;
  const sim = m.sim;
  const vsSq = sim?.vsSq || null;
  // sub: the small line beside the value; by default the U.S. value, left out when there is none.
  const row = (ic, fb, label, v, us, fmt, better, max, sub = us != null ? `US ${fmt(us)}` : "", tick = us, deltaHtml = "") => `
    <div class="cv-stat">
      <div class="cv-stat-top"><span class="sl">${icon(ic, fb, { size: 14 })}${esc(label)}</span>
        <span class="sv"><b>${v == null ? "–" : fmt(v)}</b>${sub ? `<small>${sub}</small>` : ""}</span>${deltaHtml}</div>
      ${meter(v, tick, max ?? Math.max(v || 0, us || 0) * 1.35, better)}
    </div>`;
  // Employed residents: no U.S. figure to set beside a count, so the share of residents (and the U.S. share).
  const empShare = c.employed != null && c.population > 0 ? c.employed / c.population : null;
  const usEmpShare = n.employed != null && n.population > 0 ? n.employed / n.population : null;
  const empSub = empShare == null ? ""
    : `${pct(empShare)} of residents${usEmpShare != null ? ` · US ${pct(usEmpShare)}` : ""}`;
  return `
      ${row("pop", "👥", "Employed residents", c.employed, null, int, null, c.population, empSub, usEmpShare != null ? usEmpShare * c.population : null)}
      ${row("unemployment", "😐", "Unemployment", c.unemployment, n.unemployment, (x) => pct(x), "low", undefined, undefined, undefined, sim ? simDeltaChip(vsSq?.unemploymentPp, "pp", false) : "")}
      ${row("l-income", "💵", "Median household income", c.median_income, n.median_income, dollars, "high", undefined, undefined, undefined, sim ? simDeltaChip(vsSq?.median_income, "pct", true) : "")}
      ${row("l-homeownership", "🔑", "Median rent / month", c.median_rent, n.median_rent, dollars, null, undefined, undefined, undefined, sim ? simDeltaChip(vsSq?.median_rent, "pct", false) : "")}
      ${row("l-home", "🏠", "Median home value", c.home_value, n.home_value, dollars, null, undefined, undefined, undefined, sim && c.home_value != null ? simDeltaChip(vsSq?.home_value, "pct", null) : "")}
      ${row(null, "⚖️", "Rent burden (rent ÷ income)", c.rent_burden, n.rent_burden, (x) => pct(x), "low", undefined, undefined, undefined, sim ? simDeltaChip(vsSq?.rentBurdenPp, "pp", false) : "")}`;
}

// --- citizens ------------------------------------------------------------------------------------------------------
function citizens(m) {
  const c = m.city;
  const series = popSeries(c);
  const ch = series.length >= 2 ? series.at(-1).value / series[0].value - 1 : null;
  const multi = m.tiles.length > 1;
  const tilesNote = multi
    ? `On the map each metro hex shows <b>≈ residents</b> (county population density × hex area, an estimate) and its
       <b>main land use</b> (share of the hex's land)${m.residentsSum > 0
        ? `. Together the ${m.tiles.length} hexes hold about ${compact(m.residentsSum)} people by that estimate` : ""}.`
    : `This metro fits inside one map hex (about ${compact(m.hexArea)} km²), shown with its city.`;
  return `
  <section class="cv-sec" id="cv-citizens" data-sec="citizens" aria-labelledby="cv-h-citizens">
    <h3 id="cv-h-citizens">${icon("pop", "👥", { size: 15 })}Citizens</h3>
    <div class="cv-citizens" data-citizens>${citizensHtml(m, undefined)}</div>
    <h4 class="cv-h4">Population</h4>
    <div class="cv-card">
      <div class="cv-card-h"><span>Population ${series.length ? `${series[0].year}–${series.at(-1).year}` : ""}</span>${
        ch != null ? `<span class="${ch >= 0 ? "good" : "bad"}">${signed(ch)}</span>` : ""}</div>
      ${sparkline(series, { fmt: (v) => popShort(v), title: `Population of ${c.name} by year` })}
      <p class="cv-note">Census population estimates (July 1, today's metro borders). They differ slightly from the ACS count above.</p>
    </div>
    <div class="cv-stats" data-cv-stats>${citizensStatsHtml(m)}</div>
    <div class="cv-legend-tiles">${tileLegend(m)}<p>${tilesNote}</p></div>
    <h4 class="cv-h4">Member counties <span class="muted">(${(c.counties || []).length})</span></h4>
    <div class="cv-counties" data-counties><p class="muted cv-note">Loading counties…</p></div>
  </section>`;
}

function tileLegend(m) {
  const counts = new Map();
  for (const t of m.tiles) if (t.land) counts.set(t.land.key, (counts.get(t.land.key) || 0) + 1);
  return `<div class="cv-tl">${LAND.filter((g) => counts.has(g.key)).map((g) =>
    `<span class="cv-tl-i"><i style="background:${esc(m.landColor(g.key))}"></i>${esc(g.label)} <small>${counts.get(g.key)}</small></span>`).join("")}</div>`;
}

export function countiesTable(m, data) {
  const c = m.city;
  if (!data || !Array.isArray(data.rows)) return `<p class="muted cv-note">County table not available.</p>`;
  const col = Object.fromEntries(data.columns.map((k, j) => [k, j]));
  const want = new Set(c.counties || []);
  const rows = data.rows.filter((r) => want.has(r[col.geoid])).sort((a, b) => (b[col.population] || 0) - (a[col.population] || 0));
  if (!rows.length) return `<p class="muted cv-note">No county rows for this metro.</p>`;
  const maxPop = rows[0][col.population] || 1;
  const show = rows.slice(0, 8);
  const vint = data.vintage ? ` (${esc(data.vintage)})` : "";
  return `<div class="cv-ctable" role="table" aria-label="Member counties">
    <div class="cv-cr cv-cr-h" role="row"><span role="columnheader">County</span><span role="columnheader">People</span><span role="columnheader">/km²</span><span role="columnheader">Income</span></div>
    ${show.map((r) => `<div class="cv-cr" role="row">
      <span role="cell" class="cv-cn">${esc(r[col.name])} <small>${esc(r[col.state])}</small>${bar(r[col.population] / maxPop, "var(--sc, #c9a45c)")}</span>
      <span role="cell">${compact(r[col.population])}</span><span role="cell">${r[col.density] != null ? int(r[col.density]) : "–"}</span>
      <span role="cell">${money(r[col.income])}</span></div>`).join("")}
    ${rows.length > show.length ? `<p class="muted cv-note">and ${rows.length - show.length} more.</p>` : ""}
    <p class="cv-note">ACS 5-year county estimates${vint}.</p>
  </div>`;
}

// --- districts -----------------------------------------------------------------------------------------------------
function districts(m) {
  return `
  <section class="cv-sec" id="cv-districts" data-sec="districts" aria-labelledby="cv-h-districts">
    <h3 id="cv-h-districts">${icon("l-developed", "🏙", { size: 15 })}Districts</h3>
    <div data-districts>${districtsHtml(m, undefined, null)}</div>
  </section>`;
}

// --- economy -------------------------------------------------------------------------------------------------------
function economyLiveHtml(m, moreOpen = false) {
  const baseCity = m.city;
  const c = m.liveCity || baseCity;
  const nat = m.liveNation || m.nation;
  const n = nat.nation;
  const sim = m.sim;
  const r = baseCity.ranks || {};
  const cities = m.cityList;
  const perCap = c.gdp != null && c.population ? c.gdp / c.population : null;
  const usPerCap = n.gdp && n.population ? n.gdp / n.population : null;
  const yields = nat.yields.map((y) => {
    const v = c.yields?.[y.key];
    const rk = r[y.key];
    return `<div class="cv-yield" style="--yc:${esc(y.color)}" title="${esc(y.label)}: ${esc(y.description || "")}">
      <div class="ico">${glyph(y, 20)}</div><div class="val">${yieldValue(y, v)}</div>
      <div class="lbl">${esc(y.key === "gold" ? "GDP" : y.label)}</div>
      ${rk != null ? `<div class="rk">#${rk} <small>of ${countOf(cities, y.key)}</small></div>` : ""}</div>`;
  }).join("");
  const gi = m.gdpInds;
  const maxShare = gi.length ? Math.max(...gi.map((d) => Math.max(d.share, d.natShare))) : 1;
  const gdpRow = (d) => {
    if (d.undisclosed) {
      return `<div class="cv-ind und" title="BEA withholds some county figures to protect individual businesses: ${esc(d.missing.map((k) => nat.industries?.[k] || k).join(", ") || "several industries")}. This is the metro's GDP minus every disclosed industry.">
        <span class="cv-ind-ic" style="--bg:${esc(d.color)}">${icon(d.icon, "?", { size: 13 })}</span>
        <span class="cv-ind-n">${esc(d.short)}</span>
        <span class="cv-ind-v">${money(d.value)} <small>${pct(d.share, 0)}</small></span>
        ${bar(d.share / maxShare, "#7c8494", 0)}
      </div>`;
    }
    const indDelta = sim && Number.isFinite(d.gdpVsSq) && Math.abs(d.gdpVsSq) >= 0.002
      ? `<span class="cv-sim-ind-delta ${d.gdpVsSq > 0 ? "pos" : "neg"}">${d.gdpVsSq > 0 ? "▲" : "▼"}${(Math.abs(d.gdpVsSq) * 100).toFixed(1)}%</span>`
      : "";
    return `<div class="cv-ind" title="${esc(d.label)}: ${money(d.value)} (${pct(d.share)} of the metro's GDP; U.S. ${pct(d.natShare)})${d.estimated ? ". Includes an estimate for small counties whose figure BEA withholds." : ""}">
      <span class="cv-ind-ic" style="--bg:${esc(d.color)}">${icon(d.icon, "•", { size: 13 })}</span>
      <span class="cv-ind-n">${esc(d.short)}${lqBadge(d.lq)}${indDelta}</span>
      <span class="cv-ind-v">${d.estimated ? "≈" : ""}${money(d.value)} <small>${pct(d.share, 0)}</small></span>
      ${bar(d.share / maxShare, d.lq != null && d.lq >= 1.25 ? "#9fd76a" : "#c9a45c", d.natShare / maxShare)}
    </div>`;
  };
  return `
    <div class="cv-gdp">
      <div><span class="lbl">GDP${c.gdp_year ? ` (${c.gdp_year})` : ""}</span><b>${money(c.gdp)}</b>${
        sim ? simDeltaChip(sim.gdpVsSq, "pct", true) : (r.gdp != null ? `<small>#${r.gdp} of ${countOf(cities, "gdp")}</small>` : "")}</div>
      <div><span class="lbl">GDP per person</span><b>${money(perCap)}</b>${
        usPerCap ? `<small class="${perCap >= usPerCap ? "good" : "bad"}">US ${money(usPerCap)}</small>` : ""}</div>
      <div><span class="lbl">Share of U.S. GDP</span><b>${c.gdp != null && n.gdp ? pct(c.gdp / n.gdp, 2) : "–"}</b><small>${pct(c.population / n.population, 2)} of people</small></div>
    </div>
    <h4 class="cv-h4">Yields <span class="muted">${sim ? "simulated · ranks 2025 baseline" : "rank among metros"}</span></h4>
    <div class="cv-yields">${yields}</div>
    <h4 class="cv-h4">GDP by industry <span class="muted">${sim ? `simulated ${sim.year} · tick = U.S. share` : "tick = U.S. share"}</span></h4>
    ${gi.length ? `<div class="cv-inds">${gi.slice(0, 8).map(gdpRow).join("")}</div>
      ${gi.length > 8 ? `<details class="cv-more"${moreOpen ? " open" : ""}><summary>All ${gi.length} industries</summary><div class="cv-inds">${gi.slice(8).map(gdpRow).join("")}</div></details>` : ""}`
      : `<p class="muted cv-note">No industry breakdown for this metro.</p>`}`;
}

function economySourceHtml(m) {
  if (m.sim) {
    return `Simulated · ${esc(String(m.sim.year))} · ${esc(m.sim.presetLabel)} (from 2025 BEA/ACS baseline)`;
  }
  const nat = m.nation;
  const gi = m.gdpInds;
  return `${esc(nat.gdp_vintage || "BEA GDP by county")}, current dollars, counted where the work is done; shares are of the metro's total GDP. ×N = the industry's share of GDP compared with its share of U.S. GDP.${
    gi.some((d) => d.estimated) ? " ≈ includes an estimate where BEA withholds a small county's figure (its sector total, split in U.S. proportions)." : ""}${
    gi.some((d) => d.undisclosed) ? " Undisclosed = GDP that BEA withholds for confidentiality." : ""}`;
}

function economy(m) {
  return `
  <section class="cv-sec" id="cv-economy" data-sec="economy" aria-labelledby="cv-h-economy">
    <h3 id="cv-h-economy">${icon("y-gold", "💰", { size: 15 })}Economy</h3>
    <div data-cv-economy-live data-simslot="economy">${economyLiveHtml(m)}</div>
    <p class="cv-note" data-cv-economy-source>${economySourceHtml(m)}</p>
  </section>`;
}

// --- workforce -----------------------------------------------------------------------------------------------------
function workforceLiveHtml(m) {
  const c = m.liveCity || m.city;
  const cards = m.inds.map((d) => {
    const spec = d.lq != null && d.lq >= 1.25;
    return `<div class="cv-bld${spec ? " spec" : ""}" title="${esc(d.label)}: ${int(d.jobs)} residents work here (${pct(d.share)}; U.S. ${pct(d.natShare)})">
      ${medallion(d.icon, "•", d.color, 17)}
      <div class="cv-bld-t"><span class="cv-bld-n">${esc(d.short)}</span>
        <span class="cv-bld-v">${compact(d.jobs)} <small>${pct(d.share, 1)}</small></span></div>
      ${lqBadge(d.lq)}
    </div>`;
  }).join("");
  return `
    <p class="cv-lead">Where the metro's ${int(c.employed)} employed residents work, by industry. <span class="cv-lq hi">×N</span> compares an industry's share of jobs with its U.S. share.</p>
    <div class="cv-blds">${cards || `<p class="muted cv-note">No industry data.</p>`}</div>`;
}

function workforceSourceHtml(m) {
  if (m.sim) {
    return `Simulated · ${esc(String(m.sim.year))} · ${esc(m.sim.presetLabel)} (from 2025 BEA/ACS baseline)`;
  }
  return `${esc(m.nation.vintage)}, table C24030 (where residents work, by where they live). The map's districts come from jobs counted where the employers are (BLS QCEW): see Districts.`;
}

function workforce(m) {
  return `
  <section class="cv-sec" id="cv-workforce" data-sec="workforce" aria-labelledby="cv-h-workforce">
    <h3 id="cv-h-workforce">${icon("y-production", "⚙️", { size: 15 })}Workforce</h3>
    <div data-cv-workforce-live data-simslot="workforce">${workforceLiveHtml(m)}</div>
    <p class="cv-note" data-cv-workforce-source>${workforceSourceHtml(m)}</p>
  </section>`;
}

// --- resources -----------------------------------------------------------------------------------------------------
function resources(m) {
  const list = m.sites.map((s, k) => {
    const t = s.type;
    const val = resourceValue(s.item, t, compact);
    return `<button type="button" class="cv-site" data-site="${k}" title="Fly to ${esc(s.item.name)}">
      <span class="cv-med" style="--bg:${esc(t?.color || "#3a4a5e")}">${glyph(t, 16)}</span>
      <span class="cv-site-t"><b>${esc(s.item.name)}</b><small>${esc(t?.name || s.item.type)}${s.item.state ? ` · ${esc(s.item.state)}` : ""}</small>
        ${s.item.detail ? `<small class="cv-site-d">${esc(s.item.detail)}</small>` : ""}</span>
      <span class="cv-site-v">${esc(val)}<i aria-hidden="true">›</i></span>
    </button>`;
  }).join("");
  const cats = {};
  for (const s of m.sites) cats[s.type?.category || "other"] = (cats[s.type?.category || "other"] || 0) + 1;
  const mw = m.sites.filter((s) => s.type?.unit === "MW").reduce((a, s) => a + (s.item.value || 0), 0);
  const summary = m.sites.length
    ? `<p class="cv-lead">${m.sites.length} mapped site${m.sites.length === 1 ? "" : "s"}${
      mw ? ` · ${mw >= 1000 ? `${(mw / 1000).toFixed(1)} GW` : `${Math.round(mw)} MW`} of mapped generating capacity` : ""}. Click one to fly there.</p>`
    : `<p class="muted cv-note">No mapped resource sites in this metro. Only large sites are mapped (each type has a size threshold).</p>`;
  return `
  <section class="cv-sec" id="cv-resources" data-sec="resources" aria-labelledby="cv-h-resources">
    <h3 id="cv-h-resources">${icon("resources", "⛏️", { size: 15 })}Resources</h3>
    ${summary}
    <div class="cv-sites">${list}</div>
    ${m.sites.length ? `<p class="cv-note">Sites whose hex centre lies in one of the metro's counties. Mapped sites only, not the metro's full capacity.</p>` : ""}
  </section>`;
}

// --- compare -------------------------------------------------------------------------------------------------------
const COMPARE = {
  size: [
    ["Population", (c) => c.population, (v) => popShort(v)],
    ["GDP / person", (c) => (c.gdp != null && c.population ? c.gdp / c.population : null), money],
    ["Income", (c) => c.median_income, money],
    ["Growth", (c) => (Number.isFinite(c.growth) ? c.growth : null), (v) => signed(v)],
  ],
  housing: [
    ["Home value", (c) => c.home_value, money],
    ["Rent / mo", (c) => c.median_rent, (v) => (v == null ? "–" : "$" + int(v))],
    ["Rent burden", (c) => c.rent_burden, (v) => pct(v, 0)],
    ["Jobless", (c) => c.unemployment, (v) => pct(v)],
  ],
};

export function compareTable(m, set = "size") {
  const rows = [m.city, ...m.peers];
  const cols = COMPARE[set] || COMPARE.size;
  const max = cols.map(([, f]) => Math.max(...rows.map((c) => Math.abs(f(c) ?? 0))) || 1);
  return `<div class="cv-cmp" role="table" aria-label="${esc(m.city.name)} and its peers">
    <div class="cv-cmp-r cv-cmp-h" role="row"><span role="columnheader">Metro</span>${cols.map(([l]) => `<span role="columnheader">${esc(l)}</span>`).join("")}</div>
    ${rows.map((c, k) => `<div class="cv-cmp-r${k === 0 ? " me" : ""}" role="row">
      <span role="cell">${k === 0 ? `<b class="cv-cmp-n">${esc(c.name)}</b>` : `<button type="button" class="cv-cmp-n" data-peer="${esc(c.id)}" title="Open ${esc(c.full || c.name)} in the City View">${esc(c.name)}</button>`}<small>${esc((c.states || []).join("–"))}</small></span>
      ${cols.map(([, f, fmt], j) => {
        const v = f(c);
        const col = v != null && v < 0 ? "#f08a6a" : k === 0 ? "#ecd08e" : "#8fa6bd";
        return `<span role="cell"><em>${v == null ? "–" : esc(fmt(v))}</em>${bar(v == null ? 0 : Math.abs(v) / max[j], col)}</span>`;
      }).join("")}
    </div>`).join("")}
  </div>`;
}

function compare(m) {
  return `
  <section class="cv-sec" id="cv-compare" data-sec="compare" aria-labelledby="cv-h-compare">
    <h3 id="cv-h-compare">${icon("layers", "⚖️", { size: 15 })}Compare</h3>
    <p class="cv-lead">The ${m.peers.length} metros closest in population. Click one to open it.</p>
    <div class="cv-seg" role="group" aria-label="Metrics">
      <button type="button" data-set="size" aria-pressed="true">Size &amp; wealth</button>
      <button type="button" data-set="housing" aria-pressed="false">Housing &amp; jobs</button>
    </div>
    <div data-compare>${compareTable(m, "size")}</div>
  </section>`;
}

function footer(m) {
  const nat = m.nation;
  return `<div class="cv-foot">Sources: ${esc(nat.vintage)}${nat.gdp_vintage ? `; GDP: ${esc(nat.gdp_vintage)}` : ""}; Census population
    estimates; ACS 5-year county estimates; EIA, MSHA and USGS sites. Ranks are among all ${m.cityList.length} metro and micro areas on the map.
    <a href="#" data-pedia>Almanac ›</a></div>`;
}

/**
 * Fill the dock. handlers: {onClose, onState(idx), onPeer(id), onSite(site), onSiteHover(site|null), onPedia,
 * loadCounties() → Promise<counties.json|null>, loadData(name) → Promise<data|null>, onDistricts(list)} (the
 * metro's districts once districts.json is in, for the map plaques).
 */
/**
 * Scrolls the dock to a section (its tab id, e.g. "districts"). Citizens and districts arrive later and change the
 * heights above, so the section is re-aligned as they do, for up to 4 s or until the user scrolls themselves.
 */
export function goToSection(el, id) {
  const sec = el?.querySelector(`[data-sec="${id}"]`);
  if (!sec) return false;
  const align = () => {
    const nav = el.querySelector(".cv-tabs");
    el.scrollTop = Math.max(0, sec.offsetTop - (nav?.offsetHeight || 0) - 4);
    el.onscroll?.(); // the tab spy (a scroll event is not always sent for a programmatic jump)
  };
  align();
  let ro = null;
  const stop = () => {
    ro?.disconnect();
    ro = null;
    for (const t of ["wheel", "touchstart", "keydown", "pointerdown"]) el.removeEventListener(t, stop);
  };
  for (const t of ["wheel", "touchstart", "keydown", "pointerdown"]) el.addEventListener(t, stop, { passive: true });
  if (typeof ResizeObserver === "function") {
    ro = new ResizeObserver(() => { if (sec.isConnected) align(); else stop(); });
    for (const c of el.children) ro.observe(c);
  }
  setTimeout(stop, 4000);
  return true;
}

function dispatchCityViewRender(el, m) {
  if (typeof el?.dispatchEvent !== "function") return;
  const detail = { el, model: m, city: m?.city || null, sim: m?.sim || null };
  el.dispatchEvent(typeof CustomEvent === "function"
    ? new CustomEvent("cityview:render", { detail })
    : { type: "cityview:render", detail });
}

/**
 * Patch ONLY the live simulation-responsive regions inside an already-rendered City View dock.
 * Preserves scrollTop, <details class="cv-more"> open state, and async Citizens/Districts/Counties DOM.
 * Restores pure 2025 baseline immediately when m.sim == null.
 */
export function updateSim(el, m) {
  if (!el || !m) return;
  const prevScroll = el.scrollTop ?? 0;
  const moreOpen = !!el.querySelector?.("#cv-economy .cv-more")?.open;
  el.classList?.toggle?.("cv-sim", !!m.sim);

  const bannerSlot = el.querySelector?.("[data-cv-sim-banner]");
  if (bannerSlot) bannerSlot.innerHTML = simBannerHtml(m);

  const crestSpan = el.querySelector?.(".cv-crest span");
  if (crestSpan) crestSpan.textContent = popShort((m.liveCity || m.city).population);

  const headSlot = el.querySelector?.("[data-cv-headline]");
  if (headSlot) headSlot.innerHTML = headlineHtml(m);

  const statsSlot = el.querySelector?.("[data-cv-stats]");
  if (statsSlot) statsSlot.innerHTML = citizensStatsHtml(m);

  const econSlot = el.querySelector?.("[data-cv-economy-live]");
  if (econSlot) econSlot.innerHTML = economyLiveHtml(m, moreOpen);

  const econSource = el.querySelector?.("[data-cv-economy-source]");
  if (econSource) econSource.innerHTML = economySourceHtml(m);

  const wfSlot = el.querySelector?.("[data-cv-workforce-live]");
  if (wfSlot) wfSlot.innerHTML = workforceLiveHtml(m);

  const wfSource = el.querySelector?.("[data-cv-workforce-source]");
  if (wfSource) wfSource.innerHTML = workforceSourceHtml(m);

  el.scrollTop = prevScroll;
  dispatchCityViewRender(el, m);
}

export function render(el, m, h) {
  el.classList.add("cv-dock");
  el.classList.toggle("cv-sim", !!m.sim);
  el.style.setProperty("--sc", css(m.stateRGB));
  el.innerHTML = header(m) + citizens(m) + districts(m) + economy(m) + workforce(m) + resources(m) + compare(m) + footer(m);
  el.scrollTop = 0;

  el.querySelector("[data-close]").onclick = () => h.onClose();
  el.querySelectorAll("[data-state]").forEach((b) => (b.onclick = () => h.onState(+b.dataset.state)));
  el.querySelector("[data-pedia]").onclick = (e) => { e.preventDefault(); h.onPedia(); };

  // Sites: hover lights the hex on the map, click flies there.
  el.querySelectorAll("[data-site]").forEach((b) => {
    const s = m.sites[+b.dataset.site];
    b.onclick = () => h.onSite(s);
    b.onmouseenter = b.onfocus = () => h.onSiteHover(s);
    b.onmouseleave = b.onblur = () => h.onSiteHover(null);
  });

  // Compare: metric sets and peer links (delegated, the table is re-rendered).
  const cmp = el.querySelector("[data-compare]");
  el.querySelectorAll("[data-set]").forEach((b) => (b.onclick = () => {
    el.querySelectorAll("[data-set]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    cmp.innerHTML = compareTable(m, b.dataset.set);
  }));
  cmp.addEventListener("click", (e) => {
    const b = e.target.closest("[data-peer]");
    if (b) h.onPeer(b.dataset.peer);
  });

  // Tabs scroll to their section; the active tab follows the scroll position.
  const nav = el.querySelector(".cv-tabs");
  const tabs = [...el.querySelectorAll("[data-tab]")];
  const secs = tabs.map((t) => el.querySelector(`[data-sec="${t.dataset.tab}"]`));
  tabs.forEach((t, k) => (t.onclick = () => {
    const top = secs[k].offsetTop - nav.offsetHeight - 4;
    el.scrollTo({ top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }));
  const spy = () => {
    const y = el.scrollTop + nav.offsetHeight + 24;
    let k = 0;
    secs.forEach((s, j) => { if (s.offsetTop <= y) k = j; });
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) k = secs.length - 1;
    tabs.forEach((t, j) => t.classList.toggle("on", j === k));
  };
  el.onscroll = spy;
  spy();

  // Citizens and districts arrive with their files (each loaded once, on demand).
  const czHost = el.querySelector("[data-citizens]");
  Promise.resolve(h.loadData?.("citizens")).then((data) => {
    if (!czHost.isConnected) return;
    czHost.innerHTML = citizensHtml(m, data ?? null);
    mountCitizens(czHost, m, data);
  }, () => { if (czHost.isConnected) czHost.innerHTML = citizensHtml(m, null); });
  const dHost = el.querySelector("[data-districts]");
  const typeSlot = el.querySelector("[data-ctype]");
  Promise.all([h.loadData?.("districts"), Promise.resolve(h.loadData?.("military")).catch(() => null)]).then(([dd, mil]) => {
    if (!dHost.isConnected) return;
    dHost.innerHTML = districtsHtml(m, dd ?? null, mil ?? null);
    typeSlot.innerHTML = badgeHtml(m, dd ?? null);
    h.onDistricts?.(dd ? cityDistricts(dd, mil, m.city.id) : []);
  }, () => { if (dHost.isConnected) dHost.innerHTML = districtsHtml(m, null, null); });

  // Member counties arrive with counties.json (loaded once, on demand).
  const host = el.querySelector("[data-counties]");
  Promise.resolve(h.loadCounties()).then((data) => {
    if (host.isConnected) host.innerHTML = countiesTable(m, data);
  }, () => { if (host.isConnected) host.innerHTML = `<p class="muted cv-note">County table not available.</p>`; });
  dispatchCityViewRender(el, m);
}
