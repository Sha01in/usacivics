# USACiv Economic Simulator — Model Reference, Calibration Benchmarks & Sensitivity Analysis (`PARAMS_V3`)

> **Scope & Framing Notice:** USACiv is a deterministic, stylized macroeconomic and regional policy simulator built for comparative policy exploration — **not** an econometric forecast, welfare-complete cost-benefit model, or prediction of real-world markets. The checks documented below test internal accounting identities, calibration alignment with empirical literature corridors, and structural sign stability across the registered parameter bounds. Nothing in this document claims that the model is "validated" in a statistical forecasting sense.

---

## 1. Parameter Lock & Provenance Audit (`PARAMS_V3`)

For the `v1.0` launch, `PARAMS_V3` (`web/js/sim/params.js`) is **frozen unchanged** (`0` scalar edits, `0` citation changes, `SIM_VERSION = 3`). Every `v0.5.0` `#sim=3.…` replay URL and all historical golden fixtures (`v01_golden.json`, `v02_golden.json`, `v05_golden.json`) reproduce with **`0.0` drift**.

| Provenance Tier | Count | Share | Definition |
|---|---:|---:|---|
| `cited` | **3** | 1.5% | Direct primary-source textbook/published coefficients (`taylor_pi_indep = 1.50` and `taylor_y_indep = 0.50`, Taylor 1993; `debt_yield_slope = 0.030`, Laubach 2009, *JEEA* 7(4), 858–885) |
| `calibrated` | **139** | 70.6% | Structural macro, tax, trade, capital, labor, and regional parameters calibrated to BEA/CBO/ACS 2025 baselines and empirical direction/elasticity ranges |
| `assumption` | **55** | 27.9% | Stylized `v0.5` Scenario Lab parameters across Housing civics (`22`), State Federalism (`13`), External Shock institutional filters (`6`), and deterministic threshold hysteresis events (`14`) |
| **Total Scalar Parameters** | **197** | **100.0%** | **0 dead keys** across `web/js/sim/`; **0 array-valued scalars**; **14** tweakable `MODEL_BOOK_DIALS`; **5** frozen `SHOCK_PROFILES` (all tagged `assumption`) |

### Golden Regression Gates (`0.0` Exact Identity)

| Fixture | Frozen Commit / Release | Coverage | Tolerance |
|---|---|---|---|
| `tests/js/v01_golden.json` | `v0.1.0` (`PARAMS_V1`) | 6 frozen v0.1 presets (neutral labour & housing), turns `0, 1, 5, 10` | `< 1e-12` (`0.0` exact) |
| `tests/js/v02_golden.json` | `v0.2.0` (`d6b1629`, `PARAMS_V2`) | 6 frozen v0.2 presets + 6 regional checksums + 32 `v1`/`v2` URL hash vectors | `< 1e-12` (`0.0` exact) |
| `tests/js/v05_golden.json` | `v0.5.0` (`0fe9da0`, `PARAMS_V3`) | 6 presets + 4 symmetric federalism scenarios + 4 external shocks + full event logs + 50-unit outer state ledger & 524-CBSA checksums (turns `0, 1, 5, 10`) | **`0.0` exact identity** + `< 1e-12` AK/HI conservation |

---

## 2. Stylized In-Sample Calibration Benchmarks

`evaluateBenchmarks(baseline, { params })` in `web/js/sim/sensitivity.js` checks six stylized in-sample calibration targets live against the active parameter set (default: frozen `PARAMS_V3`). These corridors are calibration reference checks — not out-of-sample tests or econometric validation. When custom Model Book dials or stress bundles push any episode outside its corridor, misses are surfaced transparently (`insideCorridor: false`) and never hidden.

| # | Reference Episode & Literature | Stylized In-Sample Target Corridor | USACiv Configuration | Live Simulated Output (`PARAMS_V3`) | Corridor Check |
|---:|---|---|---|---|---|
| 1 | **CBO Baseline (2025–2035)**<br>*CBO Budget & Economic Outlook (Jan 2025)* | Real GDP CAGR `1.7%–2.0%/yr`; Y10 Debt/GDP `116%–122%`; CPI `1.8%–2.2%`; `0%` shortage | `status_quo` (`#sim=3.sq.10`) | **`1.88%/yr` CAGR**, **`119.5%` Debt/GDP**, **`2.0%` CPI**, **`0.0%` shortage** | Inside (1/1) |
| 2 | **1970s Energy Shock + Price Caps**<br>*Hamilton (2003); Weitzman (1991)* | `+1.5 to +3.0 pp` CPI spike; `0%` market queues; `4%–10%` capped rationing & deeper output loss | `status_quo` vs. `targeted_caps` + `energy_shock@Y2` (`#sim=3.c.01001ik5e73.4.sh-en2*sq`) | **`+1.9 pp` peak CPI spike**, **`0.0%` market queues**, **`5.4%` peak capped rationing**, **`-2.5%` extra Y3 GDP loss** | Inside (2/2) |
| 3 | **Universal Tariff Corridors (15% & 45%)**<br>*Pass-through: Amiti et al. (2019), Fajgelbaum et al. (2020); Universal trade/macro: Costinot & Rodríguez-Clare (2014), Irwin (1998)* | Stylized corridor: `-25%` to `-65%` trade volume drop; `-0.5%` to `-1.5%` Y10 GDP (`15%` universal); `-2%` to `-5%` Y10 median real income (`45%`) *(Note: 2018–19 narrow-base tariff studies found much smaller aggregate GDP losses (~0.04%) and are cited strictly for border pass-through, not the universal 15% GDP corridor)* | `15%` universal tariff & `45%` `tariff_wall` (`#sim=3.tw.10`) | `15%`: **`-26.9%` imports, `-0.9%` GDP**; `45%`: **`-62.0%` imports, `-4.7%` median Today** (`-5.8%` Q1) | Inside (3/3) |
| 4 | **Nordic Social Democracy**<br>*Kleven (2014); Prescott (2004); Andersen & Svarer (2007)* | `GDP/hr` `-2%` to `+6%` vs. U.S.; total hours `-10%` to `-15%`; Q1 cash disposable `+15%` to `+25%`; `0%` shortage | `nordic_model` (`#sim=3.nd.10`) | **`GDP/hr +4.7%`**, **`Hours -11.1%`**, **`Q1 +19.9%`**, **`0.0%` shortage** (`106.3%` Debt/GDP) | Inside (4/4) |
| 5 | **Fiscal Dominance & Command Rationing**<br>*Sargent & Wallace (1981); Kornai (1980, 2003)* | Monetized stimulus lifts Y1 output before Y10 stagflation; command economy suffers `-45%` to `-70%` `GDP/hr` gap & `>20%` chronic queues | Monetized `+4 pp` transfers (`#sim=3.c.00201ik5m73.10`) & `command_economy` (`#sim=3.cm.10.sh*fm`) | Monetized: **`+1.2%` Y1 GDP → `-6.8%` Y10 GDP (`39.4%` CPI)**; Command: **`-57.5%` GDP/hr, `53.3%` shortage** | Inside (5/5) |
| 6 | **2021–24 U.S. Interstate Migration**<br>*Census Vintage 2024; Suarez Serrato & Zidar (2016); Hsieh & Moretti (2019)* | `-0.6%` to `-1.1%/yr` outflow from high-tax/strict-zoning states; `+0.5%` to `+1.2%/yr` inflow to low-tax/by-right states; exact mirror flip | `ca_tx_fl` & `ca_tx_fl_mirror` (`#sim=3.sq.10.mg_310FLTX_930CA*u`) | **`CA -1.0%/yr` (`-7.6%` GDP)**, **`TX +0.8%/yr` (`+7.7%` GDP)**, **`FL +0.7%/yr` (`+8.4%` GDP)**; mirror flips all signs | Inside (6/6) |

---

## 3. One-At-A-Time (OAT) Sensitivity Protocol (`web/js/sim/sensitivity.js`)

`computeSensitivity(baseline, schedule, opts)` sweeps all **14 registered `MODEL_BOOK_DIALS`** to their registered `min` and `max` bounds one at a time, holding the other 13 dials at their active values. Provably zero-incidence dials for the active configuration are tracked separately (`inertDialCount`) and excluded from `activeEndpoints` / `holdsCount` so inert dials never inflate sign-stability counts.

> **Important methodological note:** This is a **deterministic one-at-a-time (OAT) parameter sweep** across the registered Model Book dial ranges — **not** a joint posterior or statistical confidence interval. When state overrides are active, headline metrics reflect national aggregates with active state overrides held fixed, while interstate competitiveness sensitivity on `{ft, fp, hz}` is computed separately via lightweight 50-unit `stepStateCompetitiveness` (never invoking the 524-CBSA projection).

### Runtime Architecture
1. Pre-extracts `BASE_P = paramValues(PARAMS_V3)` once at module load.
2. Reuses `baseSqTurn` across the **12 algebraically Status-Quo-invariant dials** (only `inv_usercost_elas` and `debt_yield_slope` shift Status Quo trajectories across turns `1..20` and all 5 shocks).
3. Skips provably zero-incidence dials on the active trajectory (e.g., `shock_ai_soe_elas` outside `ai_boom`; `pc_supply_elas` under `market` prices; `soe_quad` under `private` ownership; `housing_omega_byright` when unused nationally and regionally; `fed_cap_tax_elas`/`fed_cap_pub_offset` on national aggregates) and reports them explicitly as inert (`inertDialCount`).
4. Achieves **`< 1e-12` exact parity** with brute-force `engine.run()` across all 28 dial endpoints in **`~6–16 ms` national** (`< 30 ms` budget) and **`~16–35 ms` worst-case** (`command_economy + ai_boom + federalism + stress bundles`, `< 60 ms` budget).

### Year-10 14-Dial OAT Envelopes (`[min, max]` across active endpoints, `PARAMS_V3`)

| Preset | GDP vs. SQ (`[min, max]`) | GDP/hr vs. SQ (`[min, max]`) | Bottom-20% Today (`[min, max]`) | Shortage (`[min, max]`) | GDP Sign Holds (Active / Inert) |
|---|---|---|---|---|---|
| `free_market` | **`[+4.0%, +10.3%]`** | `[+1.7%, +7.9%]` | `[-9.3%, -3.9%]` | `[0.0%, 0.0%]` | `14/14` active (`7` dials inert) |
| `nordic_model` | **`[-11.4%, -3.4%]`** | `[+2.8%, +5.6%]` | `[+14.2%, +24.5%]` | `[0.0%, 0.0%]` | `18/18` active (`5` dials inert) |
| `tariff_wall` | **`[-3.0%, -1.7%]`** | `[-3.0%, -1.7%]` | `[-6.4%, -5.2%]` | `[0.0%, 0.0%]` | `12/12` active (`8` dials inert) |
| `state_socialism` | **`[-33.8%, -28.0%]`** | `[-22.9%, -17.1%]` | `[-8.0%, +0.3%]` | `[8.0%, 8.3%]` | `20/20` active (`4` dials inert) |
| `command_economy` | **`[-78.3%, -60.9%]`** | `[-70.9%, -47.6%]` | `[-85.7%, -68.5%]` | `[53.3%, 53.3%]` | `20/20` active (`4` dials inert) |

---

## 4. Adversarial Multi-Dial Stress Bundles (Joint Corner Robustness Checks)

To test whether qualitative conclusions depend on simultaneously pushing all 14 dials to adversarial extremes inside the frozen `PARAMS_V3` ranges, `STRESS_BUNDLES` exports two shareable `#sim=3.…!rules` parameter corners:

1. **`skeptical_left` — Low-Distortion / High-Public-Return Bound**
   - Canonical rules token: `!ai0.as0.dy0.el0.fmc.fpk.ft0.hz0.iu0.ls0.pc7.ps0.rde.sq0`
   - Settings: all 10 distortion/elasticity dials at their registered `min` — specifically `soe_quad = 0.12` (**-33%** vs. `0.18` default, **not** `-50%`), `pc_supply_elas = 0.30` (**-45%** vs. `0.55` default, **not** `-50%`), `labor_supply_total = 0.20`, `eti_labor_total = 0.13`, `inv_usercost_elas = 0.50`, `debt_yield_slope = 0.020`, `armington_sigma = 2.0`, `housing_omega_byright = 1.000`, `fed_cap_tax_elas = 0.60`, `shock_ai_soe_elas = 0.00` — paired with all 4 public-return/offset dials at their registered `max`: `pub_cap_elas = 0.12` (**+33%** vs. `0.09`), `rd_spillover = 0.80%` (**+33%** vs. `0.60%`), `fiscal_mult_neutral = 1.00`, `fed_cap_pub_offset = 1.00`.
2. **`skeptical_supply` — High-Elasticity / Supply-Side Bound**
   - Canonical rules token: `!aiu.asp.dyd.elr.fm0.fp0.ftm.hzp.iue.lsu.pc0.psb.rd0.sqh`
   - Settings: exact opposite registered corner (all 10 supply/tax/ownership/price-cap/mobility elasticities at `max`; public-capital, R&D spillover, fiscal multiplier, and local public-service offset at `min`).

### Year-10 Outcomes Under Both Adversarial Corners

| Regime / Scenario | Default (`PARAMS_V3`) | `skeptical_left` (`!ai0…sq0`) | `skeptical_supply` (`!aiu…sqh`) | Structural Takeaway |
|---|---|---|---|---|
| `free_market` | GDP `+6.8%`, GDP/hr `+4.4%`, Q1 `-6.9%`, Tmrw `+6.3%`, Short `0.0%` | GDP `+2.6%`, GDP/hr `+1.2%`, Q1 `-10.6%`, Tmrw `+0.4%`, Short `0.0%` | GDP `+12.7%`, GDP/hr `+9.0%`, Q1 `-1.8%`, Tmrw `+14.9%`, Short `0.0%` | Positive GDP/productivity & zero queues across all corners; Q1 cash transfer loss persists |
| `nordic_model` | GDP `-7.0%`, GDP/hr `+4.7%`, Q1 `+19.9%`, Tmrw `-3.3%`, Short `0.0%` | **GDP `-2.5%`, GDP/hr `+4.9%`, Q1 `+25.7%`, Tmrw `+3.0%`**, Short `0.0%` | GDP `-14.1%`, GDP/hr `+2.5%`, Q1 `+10.8%`, Tmrw `-15.0%`, Short `0.0%` | **Under `skeptical_left`, Nordic beats Free Market on Tomorrow (`+3.0%` vs `+0.4%`), GDP/hr (`+4.9%` vs `+1.2%`), and Q1 (`+25.7%` vs `-10.6%`)**; even under `skeptical_supply`, Nordic keeps `+2.5%` GDP/hr, `+10.8%` Q1, and `0.0%` shortage |
| `tariff_wall` | GDP `-2.4%`, Today `-4.7%`, Short `0.0%` | GDP `-2.2%`, Today `-4.5%`, Short `0.0%` | GDP `-2.7%`, Today `-5.0%`, Short `0.0%` | Negative GDP and median real income across every corner |
| `state_socialism` | GDP `-30.4%`, GDP/hr `-19.0%`, Short `8.1%` | GDP `-22.9%`, GDP/hr `-14.2%`, Short `7.9%` | GDP `-41.6%`, GDP/hr `-27.8%`, Short `8.7%` | Severe output drag and `~8%` shortages persist even at lowest distortion bounds |
| `command_economy` | GDP `-68.2%`, GDP/hr `-57.5%`, Short `53.3%`, CPI `80.8%` | GDP `-52.9%`, GDP/hr `-41.1%`, Short `53.3%`, CPI `32.9%` | GDP `-83.9%`, GDP/hr `-76.4%`, Short `53.3%`, CPI `150.0%` | Severe productivity collapse and chronic rationing survive every registered parameter bound |
| `ca_tx_fl` (Federalism) | `CA -7.6%`, `TX +7.7%`, `FL +8.4%` | `CA -2.8%` (`-3.6%` cum mig), `TX +0.4%`, `FL +0.9%` | `CA -14.8%` (`-13.5%` cum mig), `TX +18.6%`, `FL +19.8%` | Even at `100%` state tax public-service offset (`fpk`), zoning divergence alone drives `-2.8%` CA GDP / `-3.6%` outflow; mirror swaps all signs cleanly |

---

## 5. Nested Conserved Alaska & Hawaii Sub-Ledger Conservation Checks

`STATE_ABBRS` stays frozen at **48 contiguous states + DC (49 mapped units) plus off-map AK & HI** (AK/HI remain read-only with zero per-state overrides and zero `sim3` codec changes) and the outer 50-unit `computeSinglePath` (`49 + akHiIdx`) is **100% unchanged** (`0.0` golden drift). Within `akHi`, `web/js/sim/baseline.js`, `web/js/sim/akhiGeo.js`, and `web/js/sim/regional.js` step a conserved `{ AK, HI }` sub-ledger:

1. **Civilian Price-Cap Weights (Fixing `v0.5`'s `32.5%` Dilution):** Excludes the `$159.3B` BEA overseas federal military/diplomatic residual from `government` before computing sector weights:
   $$w_{\text{pc},\text{AK}} = 1.0536, \qquad w_{\text{pc},\text{HI}} = 1.0030 \qquad (\text{vs. diluted } 0.5562 \text{ in } v0.5)$$
2. **Schematic Hex Geographic Housing Constraints (`web/js/sim/akhiGeo.js`):** Computed directly from frozen pointy-top odd-r silhouettes (`AK`: 24 hexes with Yukon/BC eastern land border + alpine/coastal relief; `HI`: 7 ocean-ringed volcanic island hexes) weighted by registered `housing_geo_water_wt` (`0.90`) and `housing_geo_steep_wt` (`0.55`):
   $$\phi_{\text{geo},\text{AK}} = 0.4201, \qquad \phi_{\text{geo},\text{HI}} = 0.8399$$
3. **Exact Nested Conservation (`maxConsErr = 2.90e-16 < 1e-12` across turns `0..10`):**
   - `AK.population + HI.population === akHi.population`
   - `AK.net_migration + HI.net_migration === akHi.net_migration`
   - `AK.employed + HI.employed === akHi.employed`
   - `AK.gdp + HI.gdp + overseasGovGdp === akHi.gdp`
4. **Live-Verified Distinct Incidence (Year 10):**
   - `tariff_wall`: `AK -1.08%` GDP vs. SQ (mining/transport trade hit) vs. `HI +1.64%` (domestic services/tourism).
   - `free_market`: `HI` rent `-17.27%` vs. SQ vs. `AK` rent `-10.54%` (under pure `by_right_abundance`: `HI -19.0%` vs. `AK -12.6%`).
   - `energy_shock` + `free_market`: `AK` cumulative migration `+0.96%` (99.1% of pair mining GDP) vs. `HI -2.55%`.
   - `command_economy`: `AK` shortage `55.17%` vs. `HI` shortage `57.44%` (resolving `v0.5`'s `32.5%` overseas-residual dilution).
   - Metadata marks `distinctMetrics: ["prosperity", "growth", "shortage", "migration"]` and `tradeExposureAvailable: false` (no shipped FAF5 zones for AK/HI).

---

## 6. Curated Flagship Scenarios Registry (`web/js/sim/scenarios.js`)

All 10 flagship `#sim=` hashes are derived dynamically via `encodeSimHash(simSpec)` (zero hand-typed hash strings) and verified for exact canonical round-trip under frozen `PARAMS_V3`. Eight scenarios pair a positive upside (`tone: "pos"`) against a negative trade-off (`tone: "neg"`); the two price-control scenarios (`command-economy` and `energy-shock-caps-vs-markets`) explicitly mark their repressed/suppressed CPI gap as an amber warning (`tone: "warn"`, unsigned `pp1`) rather than an upside:

| # | Slug | Category | Derived Canonical `#sim=` Hash | Primary Indicator (`tone`) | Secondary / Trade-off (`tone`) |
|---:|---|---|---|---|---|
| 1 | `free-market-vs-nordic` | Core Regimes | `#sim=3.fm.10*nd` | Real GDP `+6.8%` (`pos`) | Q1 cash income `-6.9%` (`neg`) |
| 2 | `nordic-welfare-tradeoff` | Core Regimes | `#sim=3.nd.10` | Q1 cash income `+19.9%` (`pos`) | Total hours `-11.1%` (`neg`) |
| 3 | `state-socialism` | Core Regimes | `#sim=3.ss.10.sh` | Public capital stock `+10.9%` (`pos`) | Real GDP `-30.4%` (`neg`) |
| 4 | `command-economy` | Core Regimes | `#sim=3.cm.10.sh*fm` | Hidden inflation (market − official CPI) `51.5 pp` (`warn`) | Real GDP `-68.2%` (`neg`) |
| 5 | `tariff-wall` | Trade & Money | `#sim=3.tw.10` | Tomorrow sustainability `+2.7%` (`pos`) | Median cash income `-4.7%` (`neg`) |
| 6 | `sugar-high-hangover` | Trade & Money | `#sim=3.c.00201ik5m73.10` | Year-1 cash income `+9.0%` (`pos`) | Year-10 cash income `-10.9%` (`neg`) |
| 7 | `energy-shock-caps-vs-markets` | External Shocks | `#sim=3.c.01001ik5e73.4.sh-en2*sq` | Suppressed official CPI gap `0.6 pp` (`warn`) | Median cash income `-5.9%` (`neg`) |
| 8 | `ai-boom-institutions` | External Shocks | `#sim=3.fm.10.gr-ai2*ss` | Real GDP vs. SQ `+7.1%` (`pos`) | Q1 cash income `-6.7%` (`neg`) |
| 9 | `three-state-contrast` | State Federalism | `#sim=3.sq.10.mg_310FLTX_930CA*u` | Texas GDP `+7.7%` (`pos`) | California GDP `-7.6%` (`neg`) |
| 10 | `three-state-mirror` | State Federalism | `#sim=3.sq.10.mg_310CA_930FLTX*u` | California GDP `+8.2%` (`pos`) | Florida GDP `-7.8%` (`neg`) |

---

## 7. Explicit Limitations & Model Boundaries

- **Cash-only `Today` metric:** Tracks after-tax cash disposable purchasing power; excludes the consumption value of in-kind public services (healthcare, childcare, education, transit) and values additional leisure hours at zero.
- **Stylized shortages & price ceilings:** Price-control shortage exponents and drift constants are stylized for institutional clarity rather than econometrically estimated and do not credit incumbent gains from lower statutory prices.
- **Geographic housing proxy:** `phi_geo` is derived from shipped `world.json` hex terrain/water/wetland/developed shares (and schematic AK/HI hex masks), not exact Saiz (2010) GIS undevelopable-land rasters.
- **Separate migration ledgers & read-only AK/HI:** State migration (`49 + AK_HI`) and metro migration (`524 CBSAs + rural`) balance independently to zero; AK/HI remain read-only in Federalism with no FAF5 trade-exposure data.
- **Deterministic adaptive expectations:** The engine is deterministic with adaptive inflation expectations and no stochastic shocks, forward rational-expectations solvers, or general-equilibrium global capital flows.
- **OAT sensitivity vs. joint uncertainty:** The 28-endpoint Model Book sweep varies one parameter at a time; joint interaction tails are probed separately by `STRESS_BUNDLES`, not a Bayesian posterior.

---

## 8. Replication Commands

Run from repository root (`d:\git\usaciv`, Node `>= 22.7`, zero npm dependencies):

```powershell
# Full JS unit, golden, sensitivity, benchmark, scenario & AK/HI test suite
node --test tests/js/*.test.js web/dev/trailer/mp4.test.js

# Data contracts & pipeline integrity checks
py -m pipeline check
```
