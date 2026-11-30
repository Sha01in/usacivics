# USACiv Economic Strategy Simulator — Plan & Roadmap

> **Status:** Architecture & v0.1 Specification (Signed Off with Fixes — Forms, Signs & Contracts Frozen for Wave 0–3; `calibrated` parameter values tunable within `range` with logged diff in Wave 1/3; `cited` values and test thresholds fixed)  
> **Base Release:** Andrej Karpathy's `usaciv` (`v0.0-karpathy-baseline`, commit `537b898`, MIT-licensed code)  
> **Target Runtime:** Zero-build browser ES modules + Canvas 2D (`web/`), Python >= 3.11 stdlib pipeline (`pipeline/`), Node >= 22.7 plain-ESM `node --test` (no `package.json`, no npm)

---

## 1. Product Vision, Mission & Credibility Guardrails

### 1.1 Product Vision & Origin
`usaciv` renders the real United States—49 mapped states (CONUS + DC), 524 metropolitan/micropolitan areas, 3,109 counties, 10,530 hexes (4,807 US land cells), and 31 public federal datasets—as a 4X strategy map. Today it is a static visualizer ("not a game").

Our goal is to evolve it into an **empirically grounded, Civ IV–inspired U.S. economic strategy simulator** built for an American audience and high-signal social sharing on X. Combining 4X strategy game craft (Civ IV civics, clear spatial feedback on real U.S. metros, immediate cause-and-effect legibility) with transparent mainstream empirical macroeconomics, players choose national economic institutions and fiscal/trade policies, advance 10–20 yearly turns from the 2025 real-data baseline, watch prosperity, shortages, and regional winners/losers unfold across the map, inspect every equation in an in-app Model Book, and share deterministic replay links and visual result cards.

### 1.2 Educational Mission & Credibility Guardrails
A central educational goal is to show accurately how heavy socialist and command-economy institutions (state ownership of enterprise, administrative price controls, and fiscally dominated monetary policy) erode economic prosperity—while also letting players test international tariff regimes via a clean Rest-of-World (RoW) boundary without simulating foreign countries.

To withstand scrutiny from real economists and skeptics across the political spectrum on X, **v0.1 enforces six non-negotiable credibility guardrails**:

1. **Explicit On-Screen Definition of Scope & Terms:**  
   The Civics screen displays a single clear banner:
   > *"National Policy Package — what if the entire U.S. adopted these combined federal, state & local effective rates and institutions? 'Socialism' here denotes state ownership of enterprise + administrative price controls, distinct from tax-and-transfer social democracy."*
2. **The Nordic Litmus Test (Anti-"Rigged" Standard):**  
   The `nordic_model` preset (corporate tax <= U.S., open trade, independent central bank, VAT-funded transfers, mixed public utilities) must NOT collapse like a command economy. It must deliver **higher bottom-quintile purchasing power (`Today_Q1`)**, **zero shortages (`S = 0`)**, and **near-baseline `GDP per Hour` (`>= 98%` of Status Quo)**, with its lower total GDP visibly explained by fewer **Total Hours Worked** rather than technological decay.
3. **Balanced 8-Channel Mechanics (Both Sides Can Win or Lose):**  
   Every policy lever carries genuine trade-offs via three balanced channels:
   - **Short-Run Demand & "Sugar High"**: Expansionary fiscal/monetary stimulus boosts GDP and `Today` in Years 1–2 when slack exists, before inflation and debt crowding-out create the Year 5–10 hangover. Sudden deep austerity causes a realistic Year 1–2 contraction.
   - **Productive Public Capital & Basic R&D (Barro Interior Optimum)**: Cutting `public_invest` to the bone (`2.0%` GDP) erodes public capital intensity and frontier TFP growth, so ultra-austere Free Market variants underperform balanced infrastructure maintenance on both `GDP/hr` and `Tomorrow`.
   - **Quintile Purchasing Power + Productivity/Hours Split**: Expose `Today_med`, `Today_Q1` (Bottom 20%), `GDP per Hour`, and `Total Hours Worked` separately rather than collapsing living standards into aggregate GDP alone.
4. **Same-Year Counterfactual (No Baseline-Growth Flattery):**  
   `run()` always simulates the **Status Quo 2025 path** alongside the **Active Policy path**. Headline HUD metrics, Share Card deltas, and the default Prosperity map lens compare **Active Policy vs. Status Quo in the same year `t`** (`Pol_t / SQ_t - 1`), never against 2025.
5. **Honest Provenance Tags & Read-Only Model Book:**  
   Every single scalar model constant (including civic tables, Phillips slopes, monetization rates, and Tomorrow weights) lives in a single registry (`web/js/sim/params.js`, `PARAMS_V1`) read by both `engine.js`/`mechanisms.js` (enforcing zero unregistered magic literals beyond `0, 1, 2, dt`) and the in-app Model Book. Parameters carry `"basis": "cited"` **only** when verifiable against a specific published paper and table/section; all structural functional-form calibrations carry `"basis": "calibrated"`. Any `"cited"` parameter not verified against its primary source by the Wave 3 gate is automatically downgraded to `"calibrated"`.
6. **100% Deterministic Replay (No Random Crisis RNG in v0.1):**  
   Random events break reproducibility and invite accusations of "putting a thumb on the scale." Every trajectory is a deterministic function of `(baseline, schedule, PARAMS_V1)`.

### 1.3 Attribution, Licensing & Brand Separation (Fail-Closed)
- **MIT License (`LICENSE`)**: Retain `Copyright (c) 2026 Andrej Karpathy` verbatim; add our copyright line underneath when releasing.
- **Data Attribution (`README.md:218-222`)**: Retain federal public-domain notices and the required **ASARB / ARDA** attribution for the 2020 U.S. Religion Census faith lenses.
- **Fail-Closed Brand Separation (`web/js/ext/econSim/brand.js` + `share.js`):** Never print `karpathy.ai/usaciv`, *"atlas of the real economy"*, or bare agency credits on simulated Share Cards—doing so would misattribute simulation outputs to Andrej Karpathy or Census/BEA. All simulator branding (`productName`, `tagline`, `siteUrl`, `credit`, `disclaimer: "SIMULATION — not a forecast"`, `modelVersion`) is centralized in `web/js/ext/econSim/brand.js`. If `state.simView` is non-null and no share decorator claims the render (`info.simClaimed !== true`) or a decorator throws, `share.js` **fails closed** (refuses to emit a Karpathy-branded PNG). Explore mode keeps Karpathy's original map and share card byte-for-byte intact and credits him in About/Almanac.

---

## 2. Fork & Ecosystem Evaluation Verdict

A survey of the ~80+ community repos spun up from Karpathy's official `usaciv-source.zip` (no official Karpathy GitHub repo exists; `usaciv-source.zip` is MIT code-only) confirmed that **zero forks implement a rigorous U.S. macroeconomic, fiscal, monetary, or trade simulation**.

### 2.1 Community Ecosystem Summary

| Project / Repo | License | Stack | Key Delta vs. Original | Verdict |
|---|---|---|---|---|
| **Local `d:\git\usaciv`** (`usaciv-source.zip`) | MIT (code) | Vanilla ES + Canvas 2D + Python stdlib | Pristine release: 49 states, 524 CBSAs, 3,109 counties, 15 JSON files (5.62 MB) | **Adopt as Foundation** (`v0.0-karpathy-baseline`) |
| **`poro/usaciv`** | MIT | Vanilla ES + CF Worker (D1/DO) | 14 puzzle/rail modes, 191 `node --test` tests, `#hash` retention fix | **Reimplement `#hash` idea only**; reject puzzle/worker bloat |
| **`dennisatrinkle-cmd/civusa`** | MIT | Vanilla ES + GH Pages | `ext/presidency/` pure `model.js` + `node --test`, `"basis"` tags, toy uncalibrated effects | **Adopt pattern (`sim/` + `node --test` + `basis` tags)**; reject toy math |
| **`jerrywalton/usaciv`** | MIT | Vanilla ES + Python stdlib | Alaska & Hawaii insets strictly in `geo.py`/`world.py` (`main.js` untouched) | **Defer to v0.5** (requires full raw pipeline rebuild) |
| **`aajaluwa/grid-project`** | MIT | Vanilla ES + Python + Playwright | EIA-930 energy/grid overlays, `#voice=story` toggle, Playwright CI | **Defer Playwright to v0.2**; cut voice toggle |
| **`kenshin-ai-101/UsaCIV`** | **None** | TS + React 19 + Vite + WebGL2 | WebGL2 rewrite, 27 lenses, Showdown panel | **Disqualified** (no license; discards zero-build stack) |
| **`monkeymoves/walessim`** | MIT | Vanilla ES (Wales) | **"Model Book"** transparent equations + **"Lived vs. Left"** dual score | **Adopt Model Book (read-only v0.1, dials v0.2) + Today/Tomorrow split** |
| **`earthciv` / `Europe-Civilization` / `frciv`** | MIT | Vanilla ES | Share landing pages, lazy lenses, hover provenance | **Defer to v0.5/v1.0** |

### 2.2 Explicit Keep / Cut / Defer Decisions
- **KEEP & Reimplement Cleanly (no copied fork code):**
  - Unclaimed hash-key retention in `web/js/app/api.js` (generalized from `layers=` `pending()`, not a 15s timer) + `history: false` option so stepping turns uses `replaceState`.
  - Pure DOM-free simulation core (`web/js/sim/`) tested with `node --test`.
  - `"basis": "cited" | "calibrated"` provenance tags on every parameter in `PARAMS_V1`.
  - Read-only **Model Book** in v0.1 (tweakable dials deferred to v0.2).
  - **Today & Tomorrow** shown side by side (explicitly cutting `min(lived, left)` composite, and exposing `Tomorrow`'s three sub-factors transparently).
- **CUT:**
  - `poro` `pendingRun` fast-click patch (verified unnecessary: `main.js:1001,1016` already clears `pendingTap` cleanly, and HUD controls are DOM, not canvas).
  - `grid-project` Analyst/Story voice toggle (doubles copy & test surface; use one crisp voice: Civ nouns + plain-economics subtitles).
  - Random crisis events in v0.1.
- **DEFER:**
  - Playwright browser CI (`v0.2` — avoids introducing npm/node_modules during v0.1).
  - Alaska & Hawaii hex insets (`v0.5` — v0.1 tracks AK/HI as an exact off-map accounting residual `AK_HI`, consistent with `ui/yieldReport.js:113-127`).

---

## 3. Reconciled v0.1 Economic Model Specification

### 3.1 Model Scope, Cadence & Honest Naming
- **Official Classification (Code, Docs & UI Copy):** **Dynamic 20-Sector U.S. Macroeconomic Model with Shift-Share Regional Incidence (Exact Hat Form, $\hat{X}_t \equiv X_t / X_0$)**.  
  *(Not "Caliendo–Parro": `trade.json` ships zone totals, top-5 partners, and 40 domestic arcs rather than a full bilateral regional I-O matrix, and `counties.json` has no GDP column. Calling it shift-share incidence over a dynamic 20-sector national core is 100% faithful to the shipped data.)*
- **Cadence:** **1 Turn = 1 Year** (`2025 -> 2035` default 10-turn game; extendable to `2045` / 20 turns), solved internally in **4 deterministic quarterly sub-steps ($\Delta t = 0.25\text{ yr}$)** per turn.
- **Same-Year Counterfactual:** Every `run()` computes both the **Status Quo 2025 trajectory** $S^{\text{SQ}}_t$ and the **Active Policy trajectory** $S^{\text{Pol}}_t$ over the same horizon, reporting headline deltas as $X_t^{\text{Pol}} / X_t^{\text{SQ}} - 1$.

### 3.2 The 9-Control Civ IV Interface & 6 Preset Loadouts (`web/js/sim/params.js`)

#### Three Mutually Exclusive Civic Columns (All Coefficients Registered in `PARAMS_V1`)
1. **`ownership`** (State Ownership & Property Rights; effective $\theta_{\text{SOE},t}$ adjusts toward target with half-life `soe_halflife_yr = 1.0 yr`, while expropriation risk $\pi_{\text{exprop}}$ prices into private investment immediately):
   - `"private"` (**Private Enterprise**): $\theta_{\text{SOE}}^* = 0.02$, $\pi_{\text{exprop}} = 0.000$.
   - `"mixed"` (**Mixed / Public Utilities**): $\theta_{\text{SOE}}^* = 0.08$, $\pi_{\text{exprop}} = 0.002$.
   - `"state_led"` (**State-Led Industry** — energy, banking, healthcare, rail): $\theta_{\text{SOE}}^* = 0.40$, $\pi_{\text{exprop}} = 0.022$.
   - `"command"` (**Command Economy** — comprehensive state monopoly): $\theta_{\text{SOE}}^* = 0.88$, $\pi_{\text{exprop}} = 0.095$.
2. **`prices`** (Price Formation & Administrative Controls):
   - `"market"` (**Market Prices**): cap bite $\chi_{\text{pc}} = 0.00$, controlled basket share $\beta_{\text{ctrl}} = 0.00$.
   - `"targeted_caps"` (**Targeted Caps** — rent, fuel, staple food/drugs): $\chi_{\text{pc}} = 0.35$, $\beta_{\text{ctrl}} = 0.35$.
   - `"general_controls"` (**General Price Controls** — economy-wide ceilings): $\chi_{\text{pc}} = 0.75$, $\beta_{\text{ctrl}} = 0.85$.
3. **`money`** (Central Bank Independence & Deficit Monetization — standard Taylor total-response $\Phi_\pi$):
   - `"independent_fed"` (**Independent Fed**): anchor weight $\iota_{\text{Fed}} = 1.00$, Taylor $(\Phi_\pi, \phi_y) = (1.50, 0.50)$, monetized excess deficit share $\mu_{\text{mon}} = 0.00$, threshold $\bar{d}_{\text{mon}} = 0.04$, rate bias $0.00$.
   - `"accommodating_fed"` (**Accommodating Fed**): $\iota_{\text{Fed}} = 0.45$, $(\Phi_\pi, \phi_y) = (0.85, 0.75)$, $\mu_{\text{mon}} = 0.25$ (on deficits $> 4\%$ GDP), rate bias $-0.01$.
   - `"treasury_directed"` (**Treasury-Directed**): $\iota_{\text{Fed}} = 0.00$, $(\Phi_\pi, \phi_y) = (0.20, 0.50)$, $\mu_{\text{mon}} = 0.75$ (on deficits $> 3\%$ GDP), rate bias $-0.02$.

#### Six Sliders (Combined Federal + State/Local Effective Rates) & Six Presets (`PRESET_CODES`)
The **fiscal deficit** is a live endogenous readout, never a player slider. Notice `tariff_wall` uses `independent_fed` to cleanly isolate tariff channels without monetary confounding, and `free_market` / `nordic_model` pair tax changes with realistic fiscal restraint.

| Control (`key`) | Range (Step) | `status_quo` (`sq`) | `free_market` (`fm`) | `nordic_model` (`nd`) | `tariff_wall` (`tw`) | `state_socialism` (`ss`) | `command_economy` (`cm`) |
|---|---|---|---|---|---|---|---|
| **`ownership`** | 4 civics | `private` | `private` | `mixed` | `private` | `state_led` | `command` |
| **`prices`** | 3 civics | `market` | `market` | `market` | `market` | `targeted_caps` | `general_controls` |
| **`money`** | 3 civics | `independent_fed` | `independent_fed` | `independent_fed` | **`independent_fed`** | `accommodating_fed` | `treasury_directed` |
| **`labor_tax`** | `0.10–0.60` (`0.01`) | `0.28` | **`0.23`** | **`0.38`** | `0.28` | `0.44` | `0.52` |
| **`corp_tax`** | `0.05–0.55` (`0.01`) | `0.25` | `0.15` | **`0.21`** | `0.25` | `0.45` | `0.55` |
| **`consumption_tax`** | `0.00–0.30` (`0.01`) | `0.05` | `0.05` | **`0.22`** | `0.05` | `0.08` | `0.10` |
| **`transfers`** | `0.06–0.24` (`0.005`) | `0.130` | **`0.100`** | **`0.205`** | `0.135` | `0.210` | `0.225` |
| **`public_invest`** | `0.02–0.12` (`0.005`) | `0.055` | `0.055` | **`0.075`** | `0.060` | `0.070` | `0.080` |
| **`tariff_rate`** | `0.00–0.60` (`0.01`) | `0.03` | `0.00` | **`0.01`** | `0.45` | `0.20` | `0.50` |

### 3.3 Exact Output, Sub-Step Ordering & Zero-Residual 8-Channel Waterfall
National Real GDP is defined in exact hat form as $Y_t = Y_0 \cdot \hat{Y}_t^{\text{pot}} \cdot \exp(\text{gap}_t)$, where potential output hat is:

$$\hat{Y}_t^{\text{pot}} = \hat{A}_{\text{tech},t} \cdot \hat{\Omega}_{\text{own},t} \cdot \hat{\Omega}_{\text{price},t} \cdot \hat{\Omega}_{\text{trade},t} \cdot \hat{K}_{p,t}^{\alpha} \cdot \hat{K}_{g,t}^{\alpha_g} \cdot \left(\hat{h}_t \hat{L}_t^{\text{pot}}\right)^{1-\alpha}$$

**Mandatory Sub-Step Evaluation Order (for `< 1e-12` Waterfall Identity):** At each quarterly sub-step (`q = 1..4` per annual turn), `engine.js` updates all end-of-quarter stocks and states (`N_hat`, `theta_SOE`, `A_hat`, `Kp_hat`, `Kg_hat`, `d_t`, `S_t`, `pi_mkt`, `pi_off`, `pi_e`, `m_overhang`, `f_bar`, `gap_t`, `h_hat`, `L_pot_hat`, `Omega_own`, `Omega_price`, `Omega_trade`, fiscal accounts, and debt `D_t`) **first**, and evaluates `Y_pot_hat`, `Y_hat`, `sectorYHat`, `sectorEmpHats`, and `waterfallVsSq`/`waterfallStep` **from those exact end-of-quarter values**. Taking natural logs therefore gives an exact zero-residual identity (`< 1e-12`):

$$\ln\frac{Y_t^{\text{Pol}}}{Y_t^{\text{SQ}}} \equiv \underbrace{\Delta_{\text{SQ}}\ln\hat{A}_{\text{tech}}}_{\text{tech}} + \underbrace{\Delta_{\text{SQ}}\ln\hat{\Omega}_{\text{own}}}_{\text{ownership}} + \underbrace{\Delta_{\text{SQ}}\ln\hat{\Omega}_{\text{price}}}_{\text{prices}} + \underbrace{\Delta_{\text{SQ}}\ln\hat{\Omega}_{\text{trade}}}_{\text{trade}} + \underbrace{\alpha\Delta_{\text{SQ}}\ln\hat{K}_p}_{\text{privateCap}} + \underbrace{\alpha_g\Delta_{\text{SQ}}\ln\hat{K}_g}_{\text{publicCap}} + \underbrace{(1-\alpha)\Delta_{\text{SQ}}\ln(\hat{h}\hat{L}^{\text{pot}})}_{\text{labor}} + \underbrace{\Delta_{\text{SQ}}\text{gap}_t}_{\text{demand}}$$

### 3.4 The Eight Structural Mechanisms (`web/js/sim/mechanisms.js`, $\Delta t = 0.25\text{ yr}$)
Every constant below is loaded by key from `PARAMS_V1` (`web/js/sim/params.js`) — zero unregistered numeric literals in `mechanisms.js` or `engine.js`.

1. **Short-Run Aggregate Demand & "Sugar High" ($\text{gap}_t$):**
   - Fiscal demand stance $f_t = w_{\text{fi}}\,s_{\text{pub\_inv},t} + w_{\text{ftr}}\,s_{\text{transfers},t} - w_{\text{fL}}(R_{L,t}/P_t Y_t) - w_{\text{fK}}(R_{K,t}/P_t Y_t)$ (`0.90, 0.75, 0.55, 0.60`), measured against an adapting baseline reference $\bar{f}_{t+\Delta t} = \bar{f}_t + \Delta t\,\lambda_{\bar{f}}(f_t - \bar{f}_t)$ (`fiscal_ref_adapt = 0.45`), giving impulse $\Delta f_t = f_t - \bar{f}_t$.
   - Monetary real-rate stimulus: $\Delta m_{\text{ease},t} = -\kappa_m\left((i_{\text{pol},t} - \pi_t^e) - r_0^*\right)$ (`mon_gap_sens = 0.50`).
   - State-dependent multiplier $\Psi_{\text{slack}}(g) = \frac{M_{\text{slack}}}{1 + \exp(k_{\text{slack}}\,g)}$ (`fiscal_mult_slack = 1.40`, `fiscal_mult_slope = 28`, so $\Psi(0) = 0.70$ at neutral, `~1.2×` in slack, fading near full employment into inflation), mean-reverting at $\lambda_{\text{gap}} = 0.55/\text{yr}$:
     $$\text{gap}_{t+\Delta t} = \text{clamp}\!\left((1 - \lambda_{\text{gap}}\Delta t)\text{gap}_t + \Delta t\,\Psi_{\text{slack}}(\text{gap}_t)\Delta f_t + \Delta t\,\Delta m_{\text{ease},t},\; g_{\min},\; g_{\max}\right)$$
     (`gap_min = -0.15`, `gap_max = +0.04`).
2. **Productive Public Capital Intensity ($\hat{K}_{g,t}$) & Basic R&D ($\hat{A}_{\text{tech},t}$):**
   - Public capital intensity relative to baseline trend ($\hat{K}_{g,t} \equiv 1.000$ on Status Quo, $\delta_g = 0.045/\text{yr}$, $\alpha_g = 0.09$, congestion concavity `0.85`):
     $$\hat{K}_{g,t+\Delta t} = (1 - \delta_g\Delta t)\hat{K}_{g,t} + \delta_g\Delta t\left(\frac{s_{\text{pub\_inv},t}}{s_{\text{pub\_inv},0}}\right)^{0.85}$$
   - Frontier TFP growth ($g_{A,0} = 0.0095/\text{yr}$, CBO 2025–2035 nonfarm MFP baseline; `rd_spillover = 0.0045`):
     $$g_{A,t} = g_{A,0}\left(\frac{1-\theta_{\text{SOE},t}}{1-\theta_{\text{SOE},0}}\right)^{0.70}\left(\frac{1-\tau_{\text{corp},t}}{1-\tau_{\text{corp},0}}\right)^{0.30} + \kappa_{\text{rd}}\ln\!\left(\frac{\max(0.01, s_{\text{pub\_inv},t})}{s_{\text{pub\_inv},0}}\right)$$
     $$\hat{A}_{\text{tech},t+\Delta t} = \hat{A}_{\text{tech},t}\,\exp(g_{A,t}\Delta t)$$
3. **Labor Supply, Okun Unemployment, Hours vs. Productivity & Quintile `Today`:**
   - Effective labor keep-share: $1 - \tau_{L,t}^{\text{eff}} = \frac{1 - \tau_{L,t} - \kappa_{\text{tr}}\max(0, s_{\text{tr},t} - s_{\text{tr},0})}{1 + \tau_{C,t}}$ (`transfer_work_drag = 0.35`).
   - Extensive LFP (`labor_ext_elas = 0.13`, `calibrated` split) and intensive hours (`labor_int_elas = 0.20`, `calibrated` split of Chetty `0.33`, minus queuing loss `queue_hours_drag = 0.12`):
     $$\hat{L}_t^{\text{pot}} = \hat{N}_t\left(\frac{1-\tau_{L,t}^{\text{eff}}}{1-\tau_{L,0}^{\text{eff}}}\right)^{0.13}, \qquad \hat{h}_t = \left(\frac{1-\tau_{L,t}^{\text{eff}}}{1-\tau_{L,0}^{\text{eff}}}\right)^{0.20}(1 - 0.12 S_t)$$
   - **Okun Unemployment & Employment (`employed`, `unemployment`):**
     $$u_t = \text{clamp}\!\left(u_0 - \beta_{\text{okun}}\,\text{gap}_t + \kappa_{u,\text{pc}} S_t,\; 0.025,\; 0.25\right), \qquad \hat{L}_t^{\text{emp}} = \hat{L}_t^{\text{pot}}\,\frac{1 - u_t}{1 - u_0}$$
     (`okun_beta = 0.45`, `pc_unemp_drag = 0.08`).
   - **Exact Productivity × Hours Decomposition:**
     $$\text{totalHoursHat}_t \equiv \hat{L}_t^{\text{emp}}\,\hat{h}_t, \qquad \text{gdpPerHourHat}_t \equiv \frac{\hat{Y}_t}{\text{totalHoursHat}_t}$$
     Guarantees $\hat{Y}_t \equiv \text{gdpPerHourHat}_t \times \text{totalHoursHat}_t$ to machine precision.
   - **Quintile Real Purchasing Power (`Today_q`, `Paper_med`):**  
     High inflation erodes real take-home purchasing power via registered wage-lag/shoe-leather factor $1 / (1 + \kappa_{\pi,w}\max(0, \pi_t^{\text{mkt}} - 0.03))$ (`infl_wage_drag = 0.35`), so monetized stimulus produces a genuine Year 5–10 hangover in `Today` as well as `Tomorrow`:
     $$W_{\text{paper},q,t} = \frac{\omega_{y,q} W_{\text{agg},t}(1 - m_{\tau,q}\tau_{L,t}) + \omega_{\text{tr},q}\text{Transfers}_t}{P_t \cdot \frac{1+\tau_{C,t}}{1+\tau_{C,0}} \cdot \hat{P}_{M,t}^{\gamma_{M,q}} \cdot \left(1 + \kappa_{\pi,w}\max(0, \pi_t^{\text{mkt}} - 0.03)\right)}, \qquad \text{Today}_{q,t} = W_{\text{paper},q,t}(1 - \kappa_{S}\,S_t)$$
     normalized by each quintile's $t=0$ value (`Today_med = Today_Q3`, `Today_Q1 = Today_Q1`, `shortage_welfare_wt = 0.60`).
4. **Ownership / SOE Misallocation ($\hat{\Omega}_{\text{own},t}$) & Soft-Budget Drain:**
   - $\Omega_{\text{own}}(\theta) = 1 - c_{\text{soe},1}\theta - c_{\text{soe},2}\theta^2$ (`0.15, 0.28`), normalized by $\Omega_{\text{own}}(\theta_0)$; soft-budget Treasury subsidy $s_{\text{SOE}}(\theta) = b_{\text{soe},1}\theta + b_{\text{soe},2}\theta^2$ (`0.025, 0.055`, share of GDP).
5. **Price Controls, Repressed Inflation, Inflation TFP Drag & Shortages ($\hat{\Omega}_{\text{price},t}, S_t$):**
   - Official inflation $\pi_t^{\text{off}} = (1 - \chi_{\text{pc}}\beta_{\text{ctrl}})\pi_t^{\text{mkt}}$.
   - Repressed price gap (all terms properly multiplied by $\Delta t$, decaying fast when controls are lifted):
     $$d_{t+\Delta t} = \text{clamp}\!\left(d_t(1 - \delta_{d}\,\Delta t) + \Delta t\left[(\pi_t^{\text{mkt}} - \pi_t^{\text{off}}) + \kappa_{\text{pc}}\chi_{\text{pc}}\beta_{\text{ctrl}}\right],\; 0,\; 0.55\right)$$
     where $\delta_d = 0.20$ when $\chi_{\text{pc}} > 0$ else $0.80$, $\kappa_{\text{pc}} = 0.10$.
   - Supply & price-signal distortion (properly scaled by controlled basket $\beta_{\text{ctrl}}$ plus high-inflation price-dispersion TFP drag `infl_tfp_drag = 0.18` above `0.03`):
     $$\hat{\Omega}_{\text{price},t} = \frac{(1 - \beta_{\text{ctrl}}\,d_t)^{0.55}}{1 + \kappa_{\pi,A}\max(0, \pi_t^{\text{mkt}} - 0.03)}, \qquad S_t = \beta_{\text{ctrl}}\left(1 - (1 - d_t)^{0.90}\right)$$
6. **Solow Balanced-Growth Private Capital ($\hat{K}_{p,t}$), Fiscal Accounts & Debt Crowding Out:**
   - Balanced-growth trend rate: $g_{\text{bgp}} = \frac{g_{A,0}}{1 - \alpha_k} + n_0 \approx 0.0196/\text{yr}$ (`n_0 = 0.0052`).
   - Taxable revenues (using explicit `tax_bases_pct_gdp` from `macro_baseline.json`, **no double-counting** of labor supply elasticity inside `R_L` — avoidance/shifting `eti_labor_avoid = 0.12` applies on top of endogenous hours/LFP so total labor ETI $\approx 0.25$–$0.33$):
     - $R_{L,t}/(P_t Y_t) = B_{L,0}\,\tau_{L,t}\left(\frac{1-\tau_{L,t}}{1-\tau_{L,0}}\right)^{0.12}$ (scaled by labor-share factor $\hat{h}\hat{L}^{\text{emp}}/\hat{Y}$),
     - $R_{K,t}/(P_t Y_t) = B_{K,0}\,\tau_{\text{corp},t}\left(\frac{1-\tau_{\text{corp},t}}{1-\tau_{\text{corp},0}}\right)^{0.85}$,
     - $R_{C,t}/(P_t Y_t) = B_{C,0}\,\tau_{C,t}\left(\frac{1+\tau_{C,0}}{1+\tau_{C,t}}\right)^{0.10}$,
     - $R_{\tau,t}/(P_t Y_t) = B_{M,0}\,\tau_{m,t}\,\hat{M}_t / \hat{Y}_t$, plus `other_fixed_rev`.
   - Primary outlays = `transfers + public_invest + other_fixed_gov_spending + s_SOE(theta) - s_SOE(theta_0)`. Debt rolls coupon at `debt_roll = 0.22/yr`.
   - Real 10-year yield with **hyperinflation debt-repudiation floor**:
     $$b_{\text{crowd}} = \begin{cases} \max(-0.20,\; b_t - b_0) & \text{if } \pi_t^e < 0.035 \\ \max(0,\; b_t - b_0) & \text{otherwise} \end{cases}, \qquad r_{\text{real},t} = r_0^* + 0.030\,b_{\text{crowd}} + 0.07\max(0, b_t - 1.30)^2$$
   - User cost with Feldstein (1999) inflation risk (`infl_usercost_risk = 0.15`):
     $$u_{K,t} = \frac{r_{\text{real},t} + \delta_K + \pi_{\text{exprop}} + 0.15\max(0, \pi_t^{\text{mkt}} - 0.03)}{1 - 0.75\tau_{\text{corp},t}}$$
   - Solow balanced-growth private capital law (normalized by $\text{norm}_0 = (1-\theta_0) + 0.70\theta_0$ so $\hat{I}_{p,0} \equiv 1$ at $t=0$):
     $$\hat{K}_{p,t+\Delta t} = (1 - \delta_K\Delta t)\hat{K}_{p,t} + (\delta_K + g_{\text{bgp}})\Delta t \cdot \hat{Y}_t \cdot \frac{(1 - \theta_{\text{SOE},t})(u_{K,0}/u_{K,t})^{0.85} + 0.70\theta_{\text{SOE},t}}{\text{norm}_0}$$
7. **Monetary Policy (Standard Taylor Total Response) & Inflation ($\pi_t^{\text{mkt}}, \pi_t^e$):**
   - Standard Taylor (1993) total-response rule ($\Phi_\pi$ already includes the `1.0` Fisher term):
     $$i_{\text{pol},t} = \max\!\left(0,\; r_0^* + \pi^* + \Phi_\pi(\pi_t^{\text{mkt}} - \pi^*) + \phi_y\,\text{gap}_t + \text{bias}_{\text{money}}\right)$$
   - Smoothed monetization overhang EMA (`mon_ema_rate = 0.65`, `mon_infl_coeff = 1.80`):
     $$m_{\text{mon},t} = \mu_{\text{mon}}\max(0, \text{def}_t - \bar{d}_{\text{mon}}), \qquad m_{\text{over},t+\Delta t} = m_{\text{over},t} + \Delta t\cdot 0.65(m_{\text{mon},t} - m_{\text{over},t})$$
   - Inflation expectations: $\pi^e_{t+\Delta t} = \pi^e_t + \Delta t\left[0.60\iota_{\text{Fed}}(\pi^* - \pi_t^e) + (0.75(1-\iota_{\text{Fed}}) + 0.30\,\mathbb{I}[\pi_t^{\text{mkt}} > 0.06])(\pi_t^{\text{mkt}} - \pi_t^e)\right]$.
   - Market inflation: $\pi_t^{\text{mkt}} = \text{clamp}(\pi_t^e + 0.28\,\text{gap}_t + 1.80\,m_{\text{over},t} + \Delta\pi_{\text{tariff},t},\; -0.05,\; 1.50)$.
8. **RoW Tariff & Trade Boundary ($\hat{\Omega}_{\text{trade},t}, \hat{M}_t, \hat{X}_t$) — RER on Exports Only:**
   - Import border-to-domestic pass-through stays strictly at cited `tariff_passthrough = 0.92` (Amiti et al. 2019; Fajgelbaum et al. 2020):
     $$\hat{P}_{M,t} = \left(\frac{1 + \tau_{m,t}}{1 + \tau_{m,0}}\right)^{0.92}$$
   - Real exchange rate appreciation hits **exports** (`rer_offset = 0.30`): $e_{\text{RER},t} = \left(\frac{1+\tau_{m,t}}{1+\tau_{m,0}}\right)^{0.30}$.
   - Import demand: $\hat{M}_t = \hat{Y}_t\,\hat{P}_{M,t}^{-\sigma_{M,t}}$ where $\sigma_{M,t}$ ramps smoothly from `1.5` to `armington_sigma = 3.0` over 8 quarters. (Tariff customs revenue $R_{\tau} \propto \tau_m (1+\tau_m)^{-0.92\times 3.0}$ naturally peaks inside the realistic corridor around $\tau_m \approx 0.57$!)
   - Export demand under tit-for-tat retaliation ($\tau_{x,t} = 0.85\max(0, \tau_{m,t} - \tau_{m,0})$): $\hat{X}_{i,t} = \left[(1 + \beta_i^{\text{retal}}\tau_{x,t})\,e_{\text{RER},t}\right]^{-3.0}$.
   - Sector trade efficiency $\hat{\Omega}_{\text{trade},i,t}$ combines immediate imported-intermediate cost drag $-\mu_{M,i}^{\text{int}}\ln\hat{P}_{M,t}$, export-retaliation volume loss, and gradual 3-year time-to-build domestic import substitution (tracked in `pipeline` as *"Domestic onshoring: N turns"*). Aggregate $\hat{\Omega}_{\text{trade},t} = \prod_i \hat{\Omega}_{\text{trade},i,t}^{s_{Y,i,0}}$.

### 3.5 Side-by-Side `Today` & `Tomorrow` Readouts (With Decomposed `tomorrowParts`)
- **`Today`** (vs. Status Quo Year $t$): `todayMed` (shortage- and inflation-adjusted real median purchasing power), accompanied by `todayQ1` (Bottom 20%), `paperMed`, `gdpPerHourHat`, and `totalHoursHat`.
- **`Tomorrow`** (vs. Status Quo Year $t$): Exposed both as product `tomorrow` and as its three explicit factors `tomorrowParts`:
  - `potentialOutput` $= (\hat{Y}_t^{\text{pot}} / \hat{N}_t)$,
  - `debtFactor` $= \exp(-0.30\max(0, b_t - 1.00) - 0.60\max(0, b_t - 1.45)^2)$,
  - `stabilityFactor` $= 1 / (1 + 1.20\max(0, \pi_t^e - 0.02) + 1.00\,d_t)$,
  - `tomorrow = potentialOutput * debtFactor * stabilityFactor`.

### 3.6 Explicit Sectoral Hats, Employment Hats & Shift-Share Regional Incidence (`regional.js`)
1. **Sectoral Output Hats (`sectorHats[20]`):**
   $$\tilde{Y}_{i,t} = \hat{A}_{\text{tech},t}\cdot\hat{\Omega}_{\text{own},t}^{w_{\text{SOE},i}}\cdot\hat{\Omega}_{\text{price},t}^{w_{\text{pc},i}}\cdot\hat{\Omega}_{\text{trade},i,t}\cdot\hat{K}_{p,t}^{\alpha_i}\cdot\hat{K}_{g,t}^{\alpha_g}\cdot\left(\hat{h}_t\hat{L}_t^{\text{pot}}\right)^{1-\alpha_i}\cdot\exp(\beta_{\text{cyc},i}\,\text{gap}_t)$$
   Normalized identically to national GDP: $Y_{i,t} = Y_{i,0}\tilde{Y}_{i,t}\cdot\frac{Y_t}{\sum_j Y_{j,0}\tilde{Y}_{j,t}}$, $\hat{Y}_{i,t} = Y_{i,t}/Y_{i,0}$.
2. **Sectoral Employment Hats (`sectorEmpHats[20]`):**
   $$\tilde{L}_{i,t} = \frac{\hat{Y}_{i,t}}{\hat{Y}_t}, \qquad \hat{L}_{i,t}^{\text{emp}} = \hat{L}_t^{\text{emp}}\cdot\frac{\tilde{L}_{i,t}}{\sum_{j=1}^{20} s_{L,j,0}\,\tilde{L}_{j,t}}$$
   (Used to project ACS worker-count city yields `food, production, science, culture` while `gold` scales with projected BEA GDP.)
3. **FAF5 Regional Trade-Exposure Tilt (`\tilde{\xi}_{r,i,t}`):**  
   Verified against `pipeline/sources/faf5.py:178-183` and `web/data/trade.json`: FAF5 zone `import` uses `dms_dest` (domestic destination) and `export` uses `dms_orig` (domestic origin), NOT port of entry (e.g., Laredo = `$3.5B` vs. Detroit = `$93.6B`, Chicago = `$172.1B`).
   - Zone denominator: `zoneGdp_z = sum(city.gdp for city in z.cities)` (for zones with no mapped CBSA, sum of state rest-of-state GDP share = `state.gdp - sum(state CBSA gdps)`, floored at `0.1 * state.gdp`).
   - Zone merchandise trade openness: `tradeOpen_z = clamp((z.totals_musd.import + z.totals_musd.export) * 1e6 / zoneGdp_z, 0, 2.0)`.
   - Each CBSA inherits its FAF5 zone's `tradeOpen`; each state takes the GDP-weighted mean of its zones; `AK_HI` takes the national mean.
   - Raw tilt: $\xi_{r,i,t} = \gamma_{\text{tilt}}\cdot(\text{tradeOpen}_r - \overline{\text{tradeOpen}})\cdot\ln\hat{\Omega}_{\text{trade},i,t}$ (`regional_trade_tilt = 0.50`), centered per sector across the 49 states + `AK_HI` with weights $Y_{s,i,0}$ so $\sum_{s \cup \text{AK\_HI}} Y_{s,i,0}\tilde{\xi}_{s,i,t} \equiv 0$.
   - Regional GDP: $Y_{r,i,t} = Y_{r,i,0}\cdot\hat{Y}_{i,t}(1 + \tilde{\xi}_{r,i,t})$, $Y_{r,t} = \sum_{i=1}^{20} Y_{r,i,t}$ ($\sum_{s=1}^{49} Y_{s,t} + Y_{\text{AK\_HI},t} \equiv Y_{\text{US},t}$ within `< 1e-12`).
4. **Regional Shortage Intensity (`S_{r,t}`):**
   $$S_{r,t} = \text{clamp}\!\left(S_t \cdot \frac{\sum_{i=1}^{20} s_{r,i,0}\,w_{\text{pc},i}}{\bar{w}_{\text{pc}}},\; 0,\; 1\right)$$
   so agriculture-, energy-, real-estate-, and retail-heavy regions exhibit hotter shortage heat than professional-services hubs under price controls.
5. **Hex Grid Projection (`4,807` US cells):** Precomputed `Int16Array` cell→CBSA and cell→state index tables map regional values to the `10,530`-cell grid in `< 1 ms` (non-US cells remain `null`).

### 3.7 Complete Scalar-Only `PARAMS_V1` Registry (`web/js/sim/params.js`)
All parameters are strictly scalar numbers (`{ value, range, basis, unit, label, group, cite }`) exported and deeply frozen in `web/js/sim/params.js` in Wave 0. Zero array-valued parameters; zero unregistered magic constants in `mechanisms.js`/`engine.js`.
- **Cited (`basis: "cited"` — 9 literature anchors verified in Wave 3 gate, auto-downgrade if unverified):** `eti_labor_total (0.25)`, `labor_supply_total (0.33)`, `inv_usercost_elas (0.85)`, `debt_yield_slope (0.030)`, `tariff_passthrough (0.92)`, `armington_sigma (3.0)`, `fiscal_mult_neutral (0.70)`, `pub_cap_elas (0.09)`, `taylor_pi_indep (1.50)`, `taylor_y_indep (0.50)`.
- **Calibrated (`basis: "calibrated"`):** Every remaining structural, civic-table, dynamic-lag, Phillips/monetization, SOE, price-control, Okun, quintile, and Tomorrow constant (full complete list committed in `web/js/sim/params.js`).
- **Tunable Scope:** Forms, signs, and contracts are frozen; `calibrated` values may be refined within their declared `range` during Wave 1/3 with a logged diff; `cited` values and test thresholds are fixed.

### 3.8 Self-Contained `web/data/macro_baseline.json` (Committed in Wave 0)
Shipped at `web/data/macro_baseline.json` (~5 KB, zero raw pipeline downloads required). Units convention: `gdp_usd` is in **USD**, while `*_musd` fields (`goods_imports_musd`, `goods_exports_musd`, `services_imports_musd`, `services_exports_musd`) are in **million USD (`* 1e6 = USD`)** matching `trade.json`. Includes `tax_bases_pct_gdp` reconciling the 6 combined rate sliders to CBO FY2025 federal receipts/outlays and 2025–2035 Debt/GDP (`119.8%` at Year 10):

```json
{
  "version": 1,
  "vintage": {
    "fiscal": "CBO, The Budget and Economic Outlook: 2025 to 2035 (Jan 2025) & BEA NIPA Government Current Receipts/Expenditures (2024)",
    "distribution": "CBO, The Distribution of Household Income (2024) & Census ACS HINC-05",
    "sectors": "BEA Industry Economic Accounts: Use & Import Matrices (2024 Summary)"
  },
  "sources": ["cbo_outlook_2025", "cbo_distribution_2024", "bea_io_2024"],
  "baseline_2025": {
    "gdp_usd": 29298013000000.0,
    "combined_rates": {
      "labor_tax": 0.28,
      "corp_tax": 0.25,
      "consumption_tax": 0.05,
      "transfers": 0.13,
      "public_invest": 0.055,
      "tariff_rate": 0.03
    },
    "tax_bases_pct_gdp": {
      "labor_base": 0.54,
      "corp_base": 0.11,
      "consumption_base": 0.42,
      "goods_import_base": 0.107,
      "other_fixed_rev": 0.0661,
      "other_fixed_gov_spending": 0.1035
    },
    "federal_accounts_pct_gdp": {
      "receipts_total": 0.171,
      "indiv_and_payroll": 0.147,
      "corporate": 0.016,
      "customs_tariffs": 0.003,
      "other_excise_fed": 0.005,
      "outlays_primary": 0.2005,
      "net_interest": 0.0325,
      "deficit_total": 0.062,
      "debt_held_by_public": 0.998
    },
    "state_local_net_balance_pct_gdp": -0.003,
    "macro": {
      "avg_debt_coupon": 0.0326,
      "real_neutral_rate": 0.021,
      "inflation_target": 0.02,
      "initial_inflation": 0.022,
      "tfp_growth_yr": 0.0095,
      "pop_growth_yr": 0.0052,
      "pop_growth_taper_yr": 0.0001,
      "goods_imports_musd": 3134841.1,
      "goods_exports_musd": 2045950.5,
      "services_imports_musd": 815000.0,
      "services_exports_musd": 1120000.0,
      "pce_import_share": 0.075
    }
  },
  "quintiles": {
    "labels": ["Bottom 20%", "Second 20%", "Middle 20%", "Fourth 20%", "Top 20%"],
    "market_income_shares": [0.022, 0.075, 0.135, 0.218, 0.550],
    "transfer_shares": [0.320, 0.250, 0.190, 0.140, 0.100],
    "labor_tax_rel_mult": [0.32, 0.68, 0.92, 1.08, 1.28],
    "tradable_spend_rel_mult": [1.50, 1.22, 1.00, 0.88, 0.72]
  },
  "sector_columns": [
    "alpha_k", "import_input_share", "import_comp_share", "export_share",
    "retal_weight", "soe_weight", "price_cap_weight", "demand_cyc_beta"
  ],
  "sectors": {
    "agriculture":    [0.44, 0.074, 0.18, 0.22, 1.45, 1.15, 1.40, 0.60],
    "mining":         [0.58, 0.065, 0.16, 0.17, 0.90, 2.00, 1.50, 1.10],
    "utilities":      [0.60, 0.045, 0.01, 0.01, 0.10, 2.20, 1.60, 0.45],
    "construction":   [0.26, 0.082, 0.00, 0.00, 0.00, 0.70, 1.45, 1.65],
    "manufacturing":  [0.42, 0.145, 0.31, 0.19, 1.15, 1.35, 0.90, 1.35],
    "wholesale":      [0.34, 0.035, 0.04, 0.07, 0.50, 0.90, 0.80, 1.10],
    "retail":         [0.30, 0.030, 0.08, 0.01, 0.10, 0.80, 1.30, 1.15],
    "transportation": [0.35, 0.058, 0.03, 0.08, 0.80, 1.60, 0.95, 1.15],
    "information":    [0.46, 0.042, 0.06, 0.09, 0.65, 1.25, 0.50, 1.05],
    "finance":        [0.40, 0.018, 0.02, 0.06, 0.50, 1.85, 0.70, 1.00],
    "real_estate":    [0.65, 0.015, 0.00, 0.00, 0.00, 1.10, 1.75, 0.85],
    "professional":   [0.24, 0.025, 0.03, 0.07, 0.55, 0.65, 0.40, 1.05],
    "management":     [0.28, 0.020, 0.01, 0.04, 0.30, 0.95, 0.35, 1.00],
    "admin":          [0.24, 0.022, 0.01, 0.02, 0.20, 0.55, 0.40, 1.10],
    "education":      [0.20, 0.018, 0.01, 0.03, 0.40, 1.40, 0.85, 0.50],
    "health":         [0.22, 0.038, 0.01, 0.00, 0.00, 1.80, 1.35, 0.55],
    "arts":           [0.28, 0.022, 0.02, 0.05, 0.60, 0.50, 0.45, 1.30],
    "accommodation":  [0.25, 0.028, 0.01, 0.05, 0.60, 0.45, 0.90, 1.35],
    "other":          [0.24, 0.025, 0.01, 0.01, 0.10, 0.40, 0.50, 0.95],
    "government":     [0.20, 0.020, 0.00, 0.00, 0.00, 1.00, 0.00, 0.30]
  }
}
```

### 3.9 Non-Circular Automated Verification Invariants (`tests/js/*.test.js`)

**Wave 1 (`tests/js/sim.test.js`, `tests/js/codec.test.js` — National Core & Codec):**
1. **Zero Magic Numbers & Parameter Registry Audit:** Static AST/regex check verifying `mechanisms.js` and `engine.js` contain no unregistered numeric literals outside `{0, 1, 2, 0.25, 1e-12}` and all `PARAMS_V1` entries are scalar with valid `range`, `basis`, `cite`.
2. **Turn-0 Identity & Exact Accounting Identities:** Turn 0 matches `nation.json` within `< 1e-12`; for all turns `1..20`, `|sum(sectorGdp) - gdp| / gdp < 1e-12`, `|gdpHat - gdpPerHourHat * totalHoursHat| < 1e-12`, `|tomorrow - potentialOutput * debtFactor * stabilityFactor| < 1e-12`, and `|sum(waterfallVsSq) - ln(Y_pol / Y_sq)| < 1e-12`.
3. **Status Quo CBO Tracking:** Over 10 years, `status_quo` real GDP CAGR is in `[1.6%, 2.2%]`, inflation in `[1.8%, 2.5%]`, shortages `=== 0`, `Kg_hat === 1.0`, and Debt/GDP in `[114%, 124%]`.
4. **Two-Sided Balance Assertions:**
   - *Sugar High then Hangover*: `treasury_directed` + `+4%` `transfers` lifts real `GDP` and `Today` above Status Quo in Years 1–2, then pushes `Today` & `Tomorrow` below Status Quo and inflation `> 8%` by Years 7–10.
   - *Barro Public-Capital Interiority*: Cutting `public_invest` to `2.0%` yields lower Year-15 `Tomorrow` and lower `GDP/hr` than `5.5%`.
   - *Nordic Litmus*: At Year 10, `nordic_model` satisfies `Today_Q1 > SQ.Today_Q1`, `shortage === 0`, `GDP_per_hour >= 0.98 * SQ.GDP_per_hour`, and `totalHoursHat < SQ.totalHoursHat`.
5. **Unclamped Laffer Concavity & Qualitative Orderings:** Unclamped revenue functions for `labor_tax`, `corp_tax`, and `tariff_rate` are concave with interior peaks inside empirical literature corridors (`labor_tax ∈ [0.50, 0.78]`, `corp_tax ∈ [0.35, 0.65]`, `tariff_rate ∈ [0.35, 0.75]`). Year-10 qualitative orderings: `shortage(cm) > shortage(ss) > shortage(sq) === 0`; `gdpPerHourHat(fm) > gdpPerHourHat(ss) > gdpPerHourHat(cm)`.
6. **Codec & Fuzzing:** `#sim=` codec round-trips all presets + custom schedules with integer slider steps and mid-run `~` diffs identically; 200 seeded corner-case 20-turn runs produce zero `NaN`/`Infinity`/negative stocks in `< 5 ms` per run on Node 26.

**Wave 2 (`tests/js/regional.test.js` — Regional & Hex Incidence):**
1. **Exact State + `AK_HI` Conservation & Null Safety:** Every turn `1..20`, `|sum49(states.gdp) + akHi.gdp - nation.gdp| / nation.gdp < 1e-12`; all 524 CBSAs project cleanly without mutating `cities.json` (preserving `null` yields on the 4 `employed: null` micros); non-US hex cells stay `null`.
2. **Regional Incidence Ordering:** Under `tariff_wall`, export-intensive Farm Belt states and import-input manufacturing metros lose relative to `status_quo`; under `state_socialism` / `command_economy`, regional shortage `S_r` is non-uniform (higher in agriculture/energy/real-estate/retail-heavy metros than professional-services hubs).

---

## 4. Civ IV / Civ V UX, Map Feedback & X Shareability

### 4.1 Simulation Map Lenses (`web/js/ext/econSim/lenses.js`)
Three **sim-session-only** runtime lenses (each emitted as a new object `{ id, rev, sourceLine, values, ... }` per turn; never registered in `lenses.json`, never written to `#lens=`, never polluting `recentLenses`, and always supplying `sourceLine` so legends never show `"ACS 2024 5-year"`):

1. **`sim-prosperity` (Default Active Sim Lens):**  
   Regional Real GDP delta vs. Status Quo in Year `t` (`format: "signed_pct"`). Diverging brick → parchment → teal ramp (`#7a1f2b`, `#c2463d`, `#e8a07a`, `#efe6d2`, `#8fcbb8`, `#2e9c8a`, `#0f5e57`). Provisional fixed domain `[-0.50, +0.20]` with parchment stop positioned at `0%` (final domain & ramp stops confirmed from Wave 1's 6-preset Year-1/5/10 summary table prior to Wave 2).
2. **`sim-shortage` (Shortage Heat Lens):**  
   Regional Shortage Index `S_r` (`format: "pct"`, sequential dark slate → amber → crimson, fixed domain `[0, 0.50]`).
3. **`sim-trade-exposure` (Merchandise Trade Exposure Lens — Sim Session Only):**  
   FAF5 Zone `(import + export) / zone GDP` (`format: "pct"`, sequential gold/teal ramp). Kept strictly inside the simulation session (preserves lazy loading and zero Explore-mode branding bleed). Legend `note`: *"Merchandise freight only (FAF5 domestic destination/origin); excludes services exports; major wholesale gateways are slightly elevated."*

### 4.2 Map Entities, Banners & Overlays
- **City Banners (`render/banners.js` via `state.simView`):** Display projected `population`, `growth` (`gdpVsSq`), and zoomed-in (`Rpx > 24`) projected `yields` (`gold` from projected BEA GDP; `food, production, science, culture` from ACS worker counts × `sectorEmpHats`). Baseline `state.cities` array order and `city.population < minPop` visibility cutoff stay untouched so banners never flicker across turns.
- **Shortage Pips Overlay (`ext/econSim/overlays.js`):** Registered via `app.registerOverlay({ id: "sim-shortage-pips", z: 95, space: "screen", snapshot: true, draw })`. Strictly `z < 100` so `main.js:731` captures it into off-screen Share Cards, and independent of `state.cityBadges` (owned by City View).
- **FAF5 Domestic Trade Arcs (`ext/layers/`):** Left unmodified in v0.1 because `trade.json` arcs represent domestic interstate freight only (scaling international port glyphs by import volume is planned for v0.2).

### 4.3 Coexisting Simulation HUD & Civics Modal (Never a Mode, Never a Dock)
Because `app/api.js` enforces one exclusive mode (`city` vs. `advisor`) and Advisors/City View own the `"left"` and `"right"` docks, **EconSim runs as a persistent session, never a mode and never a dock**:
- **Top-Bar Trigger:** `app.ui.addTopButton({ id: "btn-sim", label: "Simulate", ... })` launches or toggles the simulation session. `#turn` (`Turn 2025 · ACS 2025 1-year`) updates to `Turn 2035 · <Preset>` while active and restores verbatim on exit.
- **Thin Entry Point (`ext/econSim/index.js`):** Registers `#sim=` immediately on install; while the rest of `econSim/` is lazy-loading on a cold `#sim=...` URL, `get()` returns the captured pending raw hash string so intermediate hash writes never erase `#sim=`.
- **Simulation HUD Strip (`ext/econSim/hud.js`):** Fixed horizontal strip below `#topbar` inset by CSS `--dock-left` and `--dock-right` (matching `#lens-area` in `web/css/style.css:285`), allowing players to inspect City View or Advisors *while* running a simulation. Contains:
  - **Turn Controls:** Preset/Civics button, `Step +1 yr`, `Play 10 yrs` autoplay (paced after `renderStatic()` finishes, preserving the idle-map contract), `Reset`, Turn scrubber (`2025..2045`), and quick lens switcher (`Prosperity | Shortages | Trade`).
  - **Headline Strip with Sparklines:** `GDP vs SQ`, `Today` (median, with `Paper` shown alongside when `S > 1%`), `Bottom 20%`, `Tomorrow` (with hover breakdown of `tomorrowParts`), `Inflation`, `Debt/GDP`, `Shortages` — each with an inline SVG sparkline plus a dotted Status Quo baseline ghost, plus a `GDP/hr` vs. `Hours` indicator.
  - **Pipeline Queue Row:** Surfaces delayed effects in transit (e.g., *"Onshoring: 3 turns"*, *"SOE transition: 2 turns"*, *"Inflation pass-through: arriving"*).
  - **3-Line Turn Report & 8-Bar Waterfall Drawer (`waterfall.js`):** Auto-generated 3-line summary of the largest channel drivers this turn + expandable exact 8-bar growth-accounting waterfall (`ln(Y_pol / Y_sq)`).
- **Civics & Model Book Modal (`ext/econSim/civics.js`):** Centered Civ IV–style modal (patterned on `#pedia`; registers a **capture-phase** `keydown` Esc listener calling `e.preventDefault()` & `e.stopImmediatePropagation()` so `main.js:1101` never dismisses underlying views). Tab 1: **Civics & Fiscal/Trade Sliders** (3 Civic columns, 6 Sliders, live Deficit readout, 6 Preset buttons, explicit scope/definition banner). Tab 2: **Model Book** (read-only equations, complete `PARAMS_V1` table with `cited`/`calibrated` badges, and primary literature citations).

### 4.4 Viral X Share Loop (`shareCard.js` & `codec.js`)
- **Off-Screen 1600×900 Share Card (Fail-Closed):** Reuses `web/js/app/share.js:composeImage` via `app.registerShareDecorator` setting `info.simClaimed = true`, brand overrides from `brand.js`, and a custom `info.decorate(ctx, geom)` painter rendering:
  - Active preset/custom regime name & simulated year (`2035`);
  - 5 headline deltas vs. Status Quo (`GDP`, `Today`, `Bottom 20%`, `Tomorrow`, `Inflation`/`Shortages`);
  - Fixed lens ramp + selected city/state delta;
  - Prominent **`SIMULATION — not a forecast`** badge, `PARAMS_V1` tag, and `brand.js` URL.
- **Deterministic Replay URL (`#sim=`):**
  - Non-colliding grammar using `.` for fields, `~` for mid-run policy changes, short hyphen-free preset codes (`sq, fm, nd, tw, ss, cm`), and integer slider step indices (exact round-trip with zero float drift):
    - Preset run: `#sim=1.nd.10` (schema v1, `nordic_model`, turn 10, default lens) or `#sim=1.nd.10.sh` (with shortage lens).
    - Custom / mid-run schedule: `#sim=1.c.<packedIntSteps>.10.pr~4.<packedIntSteps>`.
  - Registered with `{ history: false }` so stepping turns uses `history.replaceState`.

---

## 5. Software Architecture & Frozen Module Contracts

### 5.1 Directory & Module Layout

```text
web/js/sim/                     # Pure ES modules, DOM-free, zero external imports
  types.js                      # SIM_VERSION, SECTOR_KEYS, frozen JSDoc typedefs, validators (Wave 0)
  params.js                     # PARAMS_V1 scalar registry + CIVICS, SLIDERS, PRESETS, PRESET_CODES (Wave 0)
  baseline.js                   # Normalizes nation/states/cities/trade/macro_baseline → TypedArray BaselineData
  mechanisms.js                 # 8 pure mechanism functions (zero magic literals)
  engine.js                     # stepQuarter(), run(baseline, schedule, opts) → Trajectory
  regional.js                   # Shift-share + FAF5 mean-zero trade tilt → states, cities, hex arrays
  codec.js                      # Deterministic #sim= encode/decode ('.' fields, '~' mid-run diffs)
  book.js                       # Structured Model Book sections rendered from PARAMS_V1

web/js/ext/econSim/             # UI & map extension (lazy-loaded on click or #sim= presence)
  index.js                      # Thin install(app): top button + #sim= pending-safe hash key + lazy loader
  brand.js                      # Single source of truth for product name, tagline, URL, disclaimer
  session.js                    # Simulation state machine, replay hydration, autoplay scheduler, simView publisher
  projection.js                 # Builds app.state.simView adapter from Trajectory[turn]
  lenses.js                     # Builds rev-tagged Prosperity, Shortage, Trade Exposure lenses (with sourceLine)
  overlays.js                   # Shortage pips overlay (z=95, snapshot: true)
  hud.js                        # Fixed sim strip (sparklines, pipeline queue, turn report, controls)
  civics.js                     # Civ IV Civics modal (capture-phase Esc) + read-only Model Book tab
  waterfall.js                  # 8-bar exact growth-accounting SVG/HTML waterfall
  shareCard.js                  # Registers fail-closed share decorator & info.decorate(ctx, geom) painter

web/css/econsim.css             # Injected lazily like advisors.css (advisors/index.js:44-51)
web/data/macro_baseline.json    # Self-contained v0.1 fiscal/quintile/20-sector baseline (~5 KB, Wave 0)
pipeline/build/macro.py         # Validator/check(web_dir) for macro_baseline.json against nation.json (Wave 1)
tests/test_macro.py             # Python unittest validating macro_baseline.json contract & sector keys (Wave 1)
tests/js/                       # Plain-ESM Node >= 22.7 test suite (run via `node --test tests/js/*.test.js`)
  core_hooks.test.js            # Wave 0: macro_baseline, PARAMS_V1, api.js hash, lenses.js signed_pct
  sim.test.js                   # Wave 1: zero-magic check, identities, CBO, balance, Laffer, fuzzing, perf
  codec.test.js                 # Wave 1: #sim= round-trip + mid-run diffs
  regional.test.js              # Wave 2: State+AK_HI conservation, 524 CBSAs null-safety, hex & trade tilt
```

### 5.2 Core Hooks (Verified Line-Level Diff Budget: ~80–110 LOC across 6 Core Files in Wave 0)

Baseline `app.data.{nation,states,cities,counties,lenses,trade}` is **never mutated**, and `state.cities` is **never cloned or re-sorted** (baseline city objects are identity keys in `world.js:97`, `main.js:66`, `banners.js:605`, and `advisors/core/data.js:209`). Instead, the session publishes `app.state.simView` (`null` when sim is off).

| File | Exact Lines | Minimal Core Change | Trap Solved |
|---|---|---|---|
| `web/js/app/api.js` | `:68-197` (`createHashState`) | Preserve unclaimed non-core hash keys through `write()`/`format()` (captured on init & `applyCurrent`, dropped on `register`); support `register(key, {get, set, history = true})` excluding `history: false` keys from `sig()` (`:94`) & `hashSig()` (`:95-99`). | Prevents `main.js:1259`'s 350 ms write from erasing `#sim=` before extensions load; prevents 1 history entry per turn. |
| `web/js/main.js` | `:120`, `:618-628`, `:775-792`, `:1177` | `:120` cache key uses `${state.lens ? `${state.lens.id}@${state.lens.rev ?? 0}` : "terrain"}`; `:618` omits lenses with `rev != null` from `#lens=` and `:626-628` preserves active rev-lenses on Back/Forward; `:1177` `invalidate()` calls `rebuildMinimap()`; `:775-792` adds `app.registerShareDecorator(fn)` with fail-closed `isSim` tagging. | Static cache & minimap refresh under stable `lens.id` + `rev`; prevents `#lens=sim-*` Back/Forward wipe; fail-closed share attribution. |
| `web/js/render/banners.js` | `:128-169`, `:613` | `measure(ctx, city, yields, nation, L, simView)` reads `population`, `growth`, `yields` through `simView?.city?.(city)` and checks `m.rev === rev` at `:133` (invalidating sprite LRU at `:516`). Keeps `:606` (`city.population < minPop`) on baseline order. | Eliminates stale banner sprites without mutating or re-sorting `state.cities`. |
| `web/js/ext/cityView/bannerFocus.js` | `:47` | Forward `simView: app.state.simView` in synthetic `st` passed to `drawBanners`. | Prevents City View `focusRect()` from thrashing `banners.js` `metrics`/sprite cache on every frame when open during sim. |
| `web/js/ui/lenses.js` | `:15-28`, `:184,:202,:220` | Key `histCache` by `${lens.id}@${lens.rev ?? 0}` & `cat:${l.id}@${l.rev ?? 0}` (evict when `size > 64`); honor `lens.sourceLine` override in `sourceLine()`; add `case "signed_pct":` ONLY in `formatLensValue` without altering existing `pct`/`float` cases. | Prevents frozen histograms, prevents `"ACS 2024 5-year"` legend leak on sim lenses, keeps Explore formatting 100% unchanged. |
| `web/js/app/share.js` | `:61-185` (`composeImage`) | Support optional `info.{title, subtitle, credit, site, badge, decorate(ctx, geom)}` with exact current Explore defaults; **fail closed** (throw/abort before drawing) if `info.isSim && !info.simClaimed`. | Guarantees simulated maps can never render a Karpathy-branded or Census-credited PNG; gives `shareCard.js` full 5-stat strip control. |

*(Note: `web/js/ext/index.js` is left untouched in Wave 0 so Explore boots with zero missing-module errors until Wave 1/2 lands `web/js/ext/econSim/index.js`.)*

**Explicitly Untouched in v0.1:** `ui/topbar.js` (never re-call `renderTopbar` — it stacks `ResizeObserver`s), `ui/yieldReport.js` (stays on baseline), `ext/advisors/core/data.js` (baseline memos stay valid; Advisors display a "2025 baseline" chip), `ext/cityView/index.js`, `ui/pedia.js`, and `render/art/city.js`.

**Explore-Mode Zero-Regression Guarantee:** When the simulation is closed, `app.state.simView === null` and `lens.rev` is `undefined` (`0`). Every core hook takes its exact original branch; neither `macro_baseline.json` nor `web/js/sim/*` is fetched until the user clicks **Simulate** or opens a `#sim=` link.

### 5.3 Frozen Module Contracts (Committed in `web/js/sim/types.js`)

All parallel workers in Waves 1 and 2 build strictly against `web/js/sim/types.js` and `web/js/sim/params.js`:

```js
/**
 * @typedef {"private"|"mixed"|"state_led"|"command"} OwnershipCivic
 * @typedef {"market"|"targeted_caps"|"general_controls"} PricesCivic
 * @typedef {"independent_fed"|"accommodating_fed"|"treasury_directed"} MoneyCivic
 * @typedef {"status_quo"|"free_market"|"nordic_model"|"tariff_wall"|"state_socialism"|"command_economy"} PresetId
 * @typedef {"sq"|"fm"|"nd"|"tw"|"ss"|"cm"} PresetCode
 * @typedef {"prosperity"|"shortage"|"trade_exposure"} SimLensMetric
 *
 * @typedef {Object} PolicyPackage
 * @property {OwnershipCivic} ownership
 * @property {PricesCivic} prices
 * @property {MoneyCivic} money
 * @property {number} labor_tax        // 0.10 .. 0.60 (step 0.01)
 * @property {number} corp_tax         // 0.05 .. 0.55 (step 0.01)
 * @property {number} consumption_tax  // 0.00 .. 0.30 (step 0.01)
 * @property {number} transfers        // 0.06 .. 0.24 (step 0.005)
 * @property {number} public_invest    // 0.02 .. 0.12 (step 0.005)
 * @property {number} tariff_rate      // 0.00 .. 0.60 (step 0.01)
 *
 * @typedef {Array<{ turn: number, policy: PolicyPackage }>} PolicySchedule
 *
 * @typedef {Object} ParamSpec
 * @property {number} value            // strictly scalar number (no arrays)
 * @property {[number, number]} range  // [min, max] containing value
 * @property {"cited"|"calibrated"|"assumption"} basis
 * @property {string} unit
 * @property {string} label
 * @property {string} group
 * @property {string} cite
 *
 * @typedef {Object} BaselineData
 * @property {number} year0                       // 2025
 * @property {number} gdp0                        // USD (nation.nation.gdp)
 * @property {number} pop0
 * @property {number} employed0
 * @property {number} unemp0
 * @property {Float64Array} sectorGdp0            // length 20, ordered by SECTOR_KEYS
 * @property {Float64Array} sectorGdpShares0      // length 20, sums to 1.0
 * @property {Float64Array} sectorJobShares0      // length 20, sums to 1.0
 * @property {Float64Array} sectorAlphaK          // length 20
 * @property {Float64Array} sectorImportInput     // length 20
 * @property {Float64Array} sectorImportComp      // length 20
 * @property {Float64Array} sectorExportShare     // length 20
 * @property {Float64Array} sectorRetalWeight     // length 20
 * @property {Float64Array} sectorSoeWeight       // length 20
 * @property {Float64Array} sectorPriceCapWeight  // length 20
 * @property {Float64Array} sectorCycBeta         // length 20
 * @property {object} macro                       // normalized baseline_2025 + tax_bases_pct_gdp + quintiles
 * @property {object} [regional]                  // optional precomputed state/city/cell TypedArrays (regional.js)
 *
 * @typedef {Object} WaterfallChannels
 * @property {number} tech        // Δln(A_tech)
 * @property {number} ownership   // Δln(Ω_own)
 * @property {number} prices      // Δln(Ω_price)
 * @property {number} trade       // Δln(Ω_trade)
 * @property {number} privateCap  // α * Δln(K_p)
 * @property {number} publicCap   // α_g * Δln(K_g)
 * @property {number} labor       // (1 - α) * Δln(h * L_pot)
 * @property {number} demand      // Δgap
 *
 * @typedef {Object} TomorrowParts
 * @property {number} potentialOutput   // (Y_pot_hat / N_hat)
 * @property {number} debtFactor        // exp(-w1*max(0, b-1) - w2*max(0, b-1.45)^2)
 * @property {number} stabilityFactor   // 1 / (1 + w3*max(0, pi_e-0.02) + w4*d_t)
 *
 * @typedef {Object} PipelineItem
 * @property {string} id
 * @property {string} label
 * @property {number} turnsLeft
 * @property {"positive"|"negative"|"mixed"} tone
 *
 * @typedef {Object} NationalTurnState
 * @property {number} turn
 * @property {number} year
 * @property {number} gdp
 * @property {number} gdpPot
 * @property {number} gdpHat
 * @property {number} population
 * @property {number} popHat
 * @property {number} employed
 * @property {number} unemployment
 * @property {number} hoursHat             // per-worker hours hat h_t / h_0
 * @property {number} totalHoursHat        // (employed / employed0) * hoursHat
 * @property {number} gdpPerHourHat        // gdpHat / totalHoursHat (exact product identity)
 * @property {number} todayMed             // shortage- & inflation-adjusted median real purchasing power (1.0 at t=0)
 * @property {number} todayQ1              // bottom-20% real purchasing power (1.0 at t=0)
 * @property {number} paperMed             // pre-shortage paper median real purchasing power
 * @property {number} tomorrow             // potentialOutput * debtFactor * stabilityFactor
 * @property {TomorrowParts} tomorrowParts
 * @property {number} inflationMkt
 * @property {number} inflationOff
 * @property {number} inflationExp
 * @property {number} policyRate
 * @property {number} realRate10y
 * @property {number} debtGdp
 * @property {number} deficitGdp
 * @property {number} revenuesGdp
 * @property {number} outlaysGdp
 * @property {number} shortage
 * @property {number} repressedGap
 * @property {number} outputGap
 * @property {number} thetaSoe
 * @property {number} kpHat
 * @property {number} kgHat
 * @property {number} importsHat
 * @property {number} exportsHat
 * @property {Float64Array} sectorHats     // length 20, real sector output hats Y_{i,t}/Y_{i,0}
 * @property {Float64Array} sectorGdp      // length 20, sums identically to gdp
 * @property {Float64Array} sectorEmpHats  // length 20, sector employment hats L_{i,t}/L_{i,0}
 * @property {Float64Array} quintileToday  // length 5 (Q1..Q5)
 * @property {WaterfallChannels} waterfallVsSq
 * @property {WaterfallChannels} waterfallStep
 * @property {PipelineItem[]} pipeline
 * @property {string[]} drivers
 *
 * @typedef {Object} Trajectory
 * @property {string} modelVersion         // "PARAMS_V1"
 * @property {string} presetId             // PresetId | "custom"
 * @property {PolicySchedule} schedule
 * @property {number} horizon
 * @property {NationalTurnState[]} turns
 * @property {NationalTurnState[]} sqTurns
 *
 * // Codec contract (web/js/sim/codec.js):
 * // encodeSimHash({ presetId, schedule, turn, lens? }) → string   (e.g. "1.nd.10" or "1.c.<steps>.10.pr~4.<steps>")
 * // decodeSimHash(raw) → { version, presetId, schedule, turn, lens } | null
 *
 * // Model Book contract (web/js/sim/book.js):
 * // buildModelBook(params = PARAMS_V1) → Array<{ id, title, summary, equations: string[], params: Array<{key} & ParamSpec> }>
 *
 * // Published on app.state.simView while simulation is active (null when closed):
 * @typedef {Object} SimView
 * @property {number} rev
 * @property {number} turn
 * @property {number} year
 * @property {string} presetId
 * @property {PolicyPackage} policy
 * @property {NationalTurnState} nation
 * @property {NationalTurnState} sqNation
 * @property {(city: object) => ({ population: number, growth: number, gdp: number, gdpVsSq: number, shortage: number, yields: object } | null)} city
 * @property {(stateIdx: number) => ({ population: number, gdp: number, gdpVsSq: number, shortage: number } | null)} state
 * @property {(metric: SimLensMetric) => (Array<number|null>)} cells
 */
```

### 5.4 Windows Toolchain & Testing Conventions
- **Node Tests (`node --test`):** Verified on Windows `node v26.12.1`—plain `.js` ESM imports run natively with zero warnings and **no `package.json`**. Never use `.mjs` inside `web/` (Windows Python `mimetypes` maps `.mjs` to `text/plain`, whereas `.js` maps to `application/javascript`).
- **Python Checks (`py -m pipeline check`, `py -m unittest discover -s tests`):**
  - Use `py -m ...` (or `uv run --frozen`) to avoid `uv run` mutating `uv.lock` or `pyenv-win`'s `python.bat` shim mangling multiline `-c` arguments.
  - Known upstream Windows NTFS quirk: `tests/test_builders.py:121` (`test_staleness`) fails on Windows because `pipeline/__main__.py:131` compares file mtimes with `>=` inside the same ~15.6 ms NTFS clock tick (all other 175 Python tests + `pipeline check` 51/51 pass). Keep all source files LF (`core.autocrlf = false`, `core.eol = lf`).

---

## 6. Multi-Phase Roadmap & Wave Execution Plan

### 6.1 Release Milestones

| Phase | Codename | Status | Scope & Headline Deliverables |
|---|---|---|---|
| **v0.1.0 (MVP)** | *"One Nation, Six Regimes"* | **SHIPPED** | Dynamic 20-sector national engine (8 balanced channels) + shift-share regional incidence + FAF5 trade tilt; 9 Civ IV controls + 6 presets; `Today`/`Tomorrow` (decomposed) + `Bottom 20%` + `GDP/hr` vs `Total Hours`; exact 8-bar waterfall + pipeline queue + 3-line turn report; 3 sim-only lenses (`Prosperity`, `Shortage`, `Trade Exposure`); banner projection + shortage pips overlay (`z=95`); read-only Model Book; fail-closed 1600×900 Share Card + deterministic `#sim=` replay URL + Play 10 Years autoplay; full `node --test` + Python `macro_baseline` test suites. |
| **v0.2.0** | *"Depth & Polish"* | **SHIPPED** | Domestic interstate/inter-metro migration; tweakable Model Book elasticity dials (flagged `"Custom Rules"` on share cards); per-turn Advisor one-liners (reusing `advisors/index.js` emblems/roles) + sim columns in Explorer (`data.js:addFields`); City View simulated projection; Shapley run-level policy attribution; scaled port glyphs by import volume; Labour Civic column; swipe-divider A/B map compare; headless Edge Playwright QA tooling. |
| **v0.5.0** | *"Scenario Lab & Federalism"* | **SHIPPED** | State-by-state policy packages (symmetric paired **Three-State Contrast / Mirror** & **Divergent Regions / Mirror** + 49 CONUS+DC state picker + interstate capital/labor migration); 5th **Housing & Land** Civic column (`By-Right Permitting`, `Status Quo Zoning`, `Restrictive Zoning`, `Rent Freeze & Allocation`); 5 deterministic hysteresis Stress Events + fixed-height HUD ticker + 4-mode `Events`/`State Movers` drawer; 4 deterministic External Shocks (`energy_shock`, `ai_boom`, `credit_crunch`, `supply_chain`); `Net Migration` lens + `z=52` violet state borders + banner-aware pills; off-map **AK & HI inset cards + popovers** (`$159.3B` BEA overseas federal residual disclosure); Uniform `*u` Split View + composed Share Cards; `sim3` codec (`MAX_FED_GROUPS = 8`) + `v1`/`v2` golden replay (`0.0` drift); `0` upstream core edits. |
| **v1.0.0** | *"Flagship Launch"* | **SHIPPED** | `PARAMS_V3` parameter lock (`0`-byte diff, `197` scalars: `3` cited / `139` calibrated / `55` assumption) + `docs/MODEL_VALIDATION.md` + sub-30 ms 14-dial OAT sensitivity (active vs. inert dial counts) & 2 adversarial stress bounds (`skeptical_left` / `skeptical_supply`) + 6 stylized in-sample empirical benchmarks (live-evaluated under custom `!rules`); 10 curated flagship scenarios in standalone `#econsim-gallery` modal (9 cards with paired `⇄ Mirror` toggle, live ▲/▼/◆ metrics + sparklines) + static `/s/<slug>/` X/OG permalink pages + 11 real Windows Edge 1200×630 crop-safe OG PNGs (`tools/capture_og_cards.js`, `tools/build_share_pages.js --check --require-origin`) + `/about.html` + inert `#share-pop` X-card link + nginx `/dev/ -> 404` & `absolute_redirect off`; conserved nested `{ AK, HI }` 20-sector/housing/migration sub-ledger (`< 1e-12`, `$159.3B` overseas residual excluded from civilian `w_pc`) + 24-hex Alaska & 7-hex Hawaii Canvas 2D schematic silhouettes + mobile inline host; compact phone/tablet responsive HUD (`<= 99px`, `>= 73%` live map share at `390×844` & `390×664`, `44px` coarse touch targets, `0px` modal overflow, handle-only Split View drag); `0` upstream core JS edits & exact `0.0` `v01`/`v02`/`v05` golden identity. |
| **v1.1.0** | *"USACivics on Cloudflare Edge"* | **READY FOR WORKERS PAID DEPLOY** | Rebrand to **`USACivics`** (`https://civics.playxtechnologies.com`, `Sha01in/usacivics`, `@Sha01in`, creator bio & prefilled GitHub/X critique links) + 11 pixel-fresh recaptured 1200×630 OG PNGs; isolated Cloudflare Edge `worker/` (`cf@1.0.0-rc.6` + `@cloudflare/vite-plugin`, zero Wrangler, zero npm in root/`web/`) + `34.8 KB` `0.0`-drift slim baseline; stateless linkifier-safe `/c/<token>` custom social-card links + 51-jurisdiction `resvg-wasm` dynamic 1200×630 PNG rendering (empirical `92 ms` warm `workerd` CPU -> gated on Workers Paid `$5/mo`); hybrid privacy-safe `POST /api/stats` (Workers Analytics Engine + optional server-side PostHog with `$process_person_profile: false, $geoip_disable: true`, GPC honored, `invocationLogs: false`, honest `/about` disclosure); Wave 3 triple-advisor red-team (Carbon + Fable 5.2 CLI + GPT-6.2-Astra) remediated (`0` core/`PARAMS_V3` edits, `0 CRLF`). |

**Explicit v0.1 Non-Goals:** Inter-state migration, wealth tax / top surtax, Labour & Housing civic columns, state-level federalism, random events, split-screen compare, Advisors/City View simulated projections, Alaska/Hawaii map insets, mobile phone HUD polish, Playwright/npm.

### 6.2 v0.1 Wave Execution Plan (Zero File-Ownership Collisions)

| Wave | Mode | Workstreams & Exclusive File Ownership | Gate to Advance |
|---|---|---|---|
| **Wave 0** | Serial (1 worker) | `docs/PLAN_AND_ROADMAP.md`, `web/data/macro_baseline.json`, `web/js/sim/{params,types}.js`, 6 core hook files (`api.js`, `main.js`, `banners.js`, `bannerFocus.js`, `lenses.js`, `share.js`), `tests/js/core_hooks.test.js`. *(Leaves `ext/index.js` untouched until Wave 1/2.)* | `node --test tests/js/core_hooks.test.js` + `mp4.test.js` green; `py -m pipeline check` 51 pass / 0 fail; Explore mode zero regression. |
| **Wave 1** | Parallel (3 workers) | **W1-Data:** `pipeline/build/macro.py`, `tests/test_macro.py` (validates Wave 0 `macro_baseline.json` against `nation.json`).<br>**W1-Engine:** `web/js/sim/{baseline,mechanisms,engine,codec,book}.js` + `tests/js/{sim,codec}.test.js`. *(Produces 6-preset Year-1/5/10 sign-off table for Prosperity lens ramp!)*<br>**W1-UI Shell:** `web/js/ext/econSim/{index,brand,hud,civics,waterfall}.js`, `web/css/econsim.css` (wired against a mock `Trajectory` + `session` stub contract). | `py -m pipeline check` (0 FAIL), `py -m unittest tests/test_macro.py` green, `node --test tests/js/{core_hooks,sim,codec}.test.js` 100% green including zero-magic-literal, CBO, balance, Laffer, and `< 5 ms` perf checks; human sign-off on 6-preset table & Prosperity domain. |
| **Wave 2** | Parallel (3 workers) | **W2-Regional:** `web/js/sim/regional.js`, `web/js/ext/econSim/{projection,lenses}.js`, `tests/js/regional.test.js`.<br>**W2-Integration:** `web/js/ext/econSim/{session,overlays}.js`, `web/js/ext/index.js`, wire real `engine.js` + `regional.js` + `#sim=` cold-load replay + autoplay pacing into `hud.js`/`civics.js`.<br>**W2-Share:** `web/js/ext/econSim/shareCard.js` ONLY (pure `registerShareDecorator` + `info.decorate(ctx, geom)` painter; zero edits to `session.js`). | All `tests/js/*.test.js` green (incl. `regional.test.js` exact conservation & trade-tilt ordering); live browser smoke of all 6 presets, 3 lenses, City View/Advisors coexistence, `#sim=` cold-reload replay, and fail-closed 1600×900 PNG download. |
| **Wave 3** | Verification & Polish | Calibration sanity pass; Model Book copy polish; **primary literature citation verification** (any unverified `"cited"` entry automatically downgraded to `"calibrated"`); **2 independent adversarial reviews** (Left-leaning macro skeptic checking Nordic/Demand/Public-Cap fairness + Trade economist checking FAF5/Tariff pass-through); `app.stats()` render timing benchmark; final branding pass in `brand.js` & `web/index.html`. | Zero blockers from red-team reviewers; all citations verified or downgraded; static render & autoplay timing verified; Explore before/after PNG regression check; clean `git diff v0.0-karpathy-baseline` audit. |

### 6.3 Wave 3 Calibration Diff Log (`PARAMS_V1`, Zero `cited` Edits)

Per the logged-diff calibration guardrail, all 14 refinements signed off after Wave 1 remain strictly inside existing `calibrated` parameter `range` bounds (zero `cited` parameters modified), accompanied by explicit registration of `debt_gdp_cap` and passing `pi_off` (official CPI) into `updateDebtRatio` (`engine.js:386`, `book.js:79`) so repressed black-market prices under administrative ceilings do not artificially erase official Treasury debt:

| Parameter (`PARAMS_V1`) | Basis | Before → After | Allowed Range | Rationale |
|---|---|---:|---|---|
| `soe_halflife_yr` | `calibrated` | `1.0 → 2.2` | `[0.5, 2.5]` | Realistic multi-year institutional transition (tames Command Y1 cliff `-27.4% → -21.7%`). |
| `soe_linear` | `calibrated` | `0.15 → 0.10` | `[0.05, 0.30]` | Prevents Y10 Command overshoot while preserving convex SOE misallocation. |
| `soe_quad` | `calibrated` | `0.28 → 0.18` | `[0.12, 0.45]` | Keeps Command Y10 contraction realistic (`-63.9%` vs. `-74.4%`). |
| `innov_soe_elas` | `calibrated` | `0.70 → 0.45` | `[0.35, 1.00]` | Prevents compounding TFP collapse from dominating Y10 Command output. |
| `mon_infl_coeff` | `calibrated` | `1.80 → 1.15` | `[1.00, 3.00]` | Eliminates 150% safety-cap peg under Command Economy (`73.6% < 150%`). |
| `fed_mon_treas` | `calibrated` | `0.75 → 0.55` | `[0.50, 0.95]` | Keeps monetization inflation smooth while preserving Sugar High → Hangover. |
| `exp_adapt_speed` | `calibrated` | `0.75 → 0.45` | `[0.40, 1.10]` | Smooths adaptive expectation unanchoring (`4.5% Y1 → 13.3% Y5 → 73.6% Y10`). |
| `exp_high_pi_accel` | `calibrated` | `0.30 → 0.15` | `[0.15, 0.60]` | Avoids explosive cap-peg above 6% inflation while keeping high-inflation instability. |
| `pc_chi_targeted` | `calibrated` | `0.35 → 0.48` | `[0.20, 0.55]` | Lifts State Socialism Y10 shortage from invisible `2.6%` to legible `8.1%`. |
| `pc_beta_targeted` | `calibrated` | `0.35 → 0.40` | `[0.20, 0.50]` | Matches rent + retail fuel + staple food/drugs (~40% CPI basket). |
| `pc_drift_kappa` | `calibrated` | `0.10 → 0.15` | `[0.04, 0.20]` | Captures persistent administrative ceiling misalignment under targeted caps. |
| `pc_decay_active` | `calibrated` | `0.20 → 0.14` | `[0.10, 0.35]` | Reflects stickier repressed price gaps while ceilings remain enforced. |
| `pc_shortage_elas` | `calibrated` | `0.90 → 1.05` | `[0.55, 1.30]` | Scales Command Economy shortages cleanly to `48.2%` (below `50%` lens cap). |
| `rd_spillover` | `calibrated` | `0.0045 → 0.0060` | `[0.001, 0.008]` | Ensures uncompensated `public_invest = 2.0%` cut lowers Y15 `Tomorrow` even in Free Market (`-0.7%`). |
| `debt_gdp_cap` *(new)* | `calibrated` | `5.0` (new) | `[3.0, 10.0]` | Replaces inline `2 + 2 * infl_max` bound in `mechanisms.js` (zero magic literals). |

**Fixed Asymmetric `sim-prosperity` Lens Domain & Ramp:** `domain: [-0.45, +0.15]` with 9 uniform stops (`#4a0e17` → `#efe6d2` at stop `6/8` = `t = 0.75` = exact `0.0%` neutral parchment and Legend Tick #4 → `#7fc4b5` at `+7.5%` → `#2c8c80` at `+15%`, balanced against the negative peach/coral ramp).

- **Wave 3 Red-Team Closeout (Carbon `#59`, `qa-browser` `#60`, Fable 5.2 `#63`):** Tightened `PARAMS_V1` `"cited"` provenance to the **3** exact published scalars (`taylor_pi_indep = 1.50`, `taylor_y_indep = 0.50`, `debt_yield_slope = 0.030`) with `0` dead keys (verified by guardrail test); isolated `tariff_wall` transfers/public-investment to exact Status Quo values; switched `NationalTurnState` headline inflation to 4-quarter average; added transparent `MODEL_DISCLOSURES` and dynamic parameter interpolation in the Model Book; sealed the **B1** stale-sim-lens leak (`main.js` fail-closed guard + persistent `app.on("lens")` cleanup + `isSim: true`); stripped all `karpathy.ai/usaciv` metadata/URLs (**B4**: `web/index.html`, `share.js` `SITE_URL = ""`, `brand.js` independent-fork disclaimer); added `ResizeObserver` height tracking and 3×2 docked HUD reflow for Advisor/City View coexistence (**UI-2/UI-3**), `−1 Yr` Back + inline Turn scrubber (**S11**), modal hotkey capture + accurate `Restart from 2025` vs `Compare` + synced Turn-0 deficit preview (**S5/S6/S7**), and non-truncating Share Card title/subline/credit (**UI-4/S9**).

**Verified 6-Preset Diagnostic Table (Active Policy vs. Same-Year Status Quo — Clean `tariff_wall` + 4-Quarter Avg Inflation):**

| Preset | Yr | GDP vs SQ | GDP/hr vs SQ | Hours vs SQ | Today Med vs SQ | Today Q1 vs SQ | Tomorrow vs SQ | Inflation | Debt/GDP | Shortage |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `status_quo` | Y1 | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 2.2% | 101.1% | 0.0% |
| `status_quo` | Y5 | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 2.0% | 108.0% | 0.0% |
| `status_quo` | Y10 | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 2.0% | 119.5% | 0.0% |
| `free_market` | Y1 | +1.9% | -0.3% | +2.2% | +0.3% | -15.3% | +2.2% | 2.0% | 100.2% | 0.0% |
| `free_market` | Y5 | +3.0% | +0.8% | +2.2% | +1.4% | -14.3% | +2.6% | 2.0% | 109.4% | 0.0% |
| `free_market` | Y10 | +4.0% | +1.7% | +2.2% | +2.4% | -13.5% | +2.6% | 2.0% | 124.2% | 0.0% |
| `nordic_model` | Y1 | -5.5% | +5.0% | -10.0% | -13.1% | +16.5% | -8.0% | 2.4% | 104.6% | 0.0% |
| `nordic_model` | Y5 | -6.2% | +4.8% | -10.5% | -13.8% | +15.6% | -5.5% | 2.2% | 103.7% | 0.0% |
| `nordic_model` | Y10 | -5.7% | +5.6% | -10.7% | -13.3% | +16.3% | -1.4% | 2.0% | 104.7% | 0.0% |
| `tariff_wall` | Y1 | -3.3% | -2.9% | -0.4% | -5.5% | -6.6% | -2.4% | 3.6% | 100.6% | 0.0% |
| `tariff_wall` | Y5 | -2.7% | -2.7% | 0.0% | -5.0% | -6.1% | -0.3% | 2.0% | 100.1% | 0.0% |
| `tariff_wall` | Y10 | -2.4% | -2.4% | 0.0% | -4.7% | -5.8% | +2.7% | 2.0% | 102.6% | 0.0% |
| `state_socialism` | Y1 | -9.9% | +0.3% | -10.2% | -12.1% | +24.2% | -16.1% | 3.2% | 109.6% | 1.4% |
| `state_socialism` | Y5 | -18.8% | -8.7% | -11.1% | -22.7% | +9.2% | -31.8% | 3.1% | 122.7% | 5.3% |
| `state_socialism` | Y10 | -25.5% | -15.6% | -11.8% | -30.5% | -1.8% | -41.5% | 4.1% | 137.7% | 8.1% |
| `command_economy` | Y1 | -21.7% | -5.6% | -17.0% | -33.4% | +2.7% | -36.5% | 4.7% | 124.0% | 10.6% |
| `command_economy` | Y5 | -52.1% | -38.3% | -22.3% | -69.3% | -52.6% | -80.6% | 11.5% | 193.8% | 45.5% |
| `command_economy` | Y10 | -63.9% | -53.5% | -22.5% | -81.2% | -71.1% | -87.4% | 66.6% | 178.7% | 48.2% |

### 6.4 `v0.2.0` ("Depth & Polish") Release Log (`PARAMS_V2`)

Shipped as a backward-compatible evolution over `v0.1.0` (`v01_golden.json` bitwise identity `maxAbsDiff = 0.0` for all 6 frozen v0.1 presets and `status_quo`/`free_market`/`tariff_wall` under default `PARAMS_V2`), verified across **92/92 Node ESM tests**, **51/51 `py -m pipeline check`**, **0 CRLF**, and live Docker headless Edge QA (**0 page/console/HTTP errors**):

- **4th Civic Column (`CIVICS.labour`) & `PARAMS_V2` Registry (`web/js/sim/{params,mechanisms,engine}.js`):** Added mutually exclusive `At-Will Market` (`flexible_market`), `Sectoral Bargaining` (`collective_bargaining`), and `Strict Job Protection` (`rigid_mandates`) transitioning with `labour_halflife_yr = 1.5`, driving structural NAIRU, reallocation TFP (`omegaLab` folded into exact 8-channel `< 1e-15` waterfall), and zero-sum pre-tax quintile wage compression + Q1 insider-outsider incidence (`142` scalar params, `0` dead keys, strictly `3` `"cited"` + `139` `"calibrated"`).
- **Zero-Sum Domestic Migration & City/State Micro Incidence (`web/js/sim/{baseline,regional}.js`, `web/js/ext/econSim/{projection,placeCard,mapCues}.js`, `web/js/ext/cityView/*`):** Cumulative Rosen–Roback interstate/inter-metro migration (`|sum49 + AK_HI| < 1e-10`, `|sum524 + rural| === 0`), Turn-0-exact micro projections (`gdp`, `population`, `employed`, `unemployment`, `median_income`, `median_rent`, `home_value`, `rent_burden`, `gdp_by_industry`) preserving null masking on the 4 null-employed micros and BEA withheld/negative agriculture cells, in-place `.es-place` Place Card (`panel:render` hook), scroll-preserving live City View overlay (`2025 BASELINE` medal eyebrow + simulated source footers), and zoomed-in footprint borders, distress hatch, migration chevrons, and collision-culled port callout pills (`±X% vs '25`).
- **Advisors Council Medallions & Explorer Sim Columns (`web/js/sim/council.js`, `web/js/ext/advisors/{core/data.js,views/explorer.js}`, `web/js/ext/econSim/hud.js`):** Full-row clickable Council one-liners using the 6 shipped advisor medallions (`economy`, `commerce`, `people`, `prosperity`, `knowledge`, `energy`) and live `syncSimFields` injection of 5 `lens: null` Explorer columns (`sim_gdp_vs_sq`, `sim_shortage`, `sim_net_mig`, `sim_unemp`, `sim_rent_vs_sq`) on States & Metros only (never Counties), removed cleanly on Exit.
- **10 Tweakable Model Book Dials & 3-Mode Waterfall / 4-Pillar Shapley Drawer (`web/js/sim/{shapley,book}.js`, `web/js/ext/econSim/{dials,civics,waterfall}.js`):** Interactive elasticity sliders with violet `Custom` / `Custom Rules (N)` badges, live `"cited" → "custom"` provenance downgrade (`3 → 2` when overriding `debt_yield_slope`), `#sim=2.…!rules` persistence (`parseRulesSig(formatRulesSig(...))` canonical snapping), and a 3-mode drawer (`By channel` `log pts` | `By policy pillar` exact 16-coalition Shapley `< 1e-12` residual across `GDP / Today (Med) / Tomorrow`, lazily skipped when hidden | `This year` YoY step).
- **Swipe-Divider Split View, `sim-growth` Lens, `sim2` Codec & Compare Share Card (`web/js/sim/codec.js`, `web/js/ext/econSim/{splitView,lenses,shareCard,brand,session}.js`):** Zero-jank canvas clip Split View (`#sim=2.cm.10.gr*fm`, draggable gold divider `15%–85%`, A/B plaques, HUD `B` sub-lines, A-vs-B legend subtitle, refused cleanly inside City View), 1600×900 fail-closed Split Share Card PNG + `isSim === false` Explore-lens baseline badge, and backward-compatible `#sim=1.…` legacy replay preserving `v1 link` across dial edits and Share Cards.
- **Wave 3 Red-Team Closeout (Carbon `#114`, Fable 5.2 CLI `#117` B1–B2 & S1–S14, `tooling-ops` `#113`):** Corrected `debt_yield_slope` citation to `Laubach (2009), JEEA 7(4), 858–885`; preserved `isV1Legacy` across `applyRules()` and Share Card badges; enforced strict `rulesSig` string validation in `createSimView`; added `labour_civic` + Command ceiling (`pc_gap_max`, `gap_max`) disclosures; added port pill collision culling + `±X% vs '25` labels; lifted dial `"Default"` label cleanly above tick line and tightened modal title to `"Model Book — Rules & Sources"`; fixed capture-phase modal key handling so Model Book keyboard scrolling works without panning the map.

**Verified v0.2 6-Preset Year 10 Summary (Active Policy vs. Same-Year Status Quo, `PARAMS_V2`):**

| Preset (v0.2 Year 10 vs SQ) | Labour Civic | GDP | GDP/hr | Today Med | Today Q1 | Tomorrow | Infl | Unemp | Debt/GDP | Shortage | Shapley |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `status_quo` | `flexible_market` | +0.0% | +0.0% | +0.0% | +0.0% | +0.0% | 2.0% | 4.9% | 119.5% | 0.0% | 0.34 ms |
| `free_market` | `flexible_market` | +4.0% | +1.7% | +2.4% | -13.5% | +2.6% | 2.0% | 4.9% | 124.2% | 0.0% | 4.63 ms |
| `nordic_model` | `collective_bargaining` | -7.0% | +4.7% | -12.5% | +19.9% | -3.3% | 2.0% | 5.4% | 106.3% | 0.0% | 5.95 ms |
| `tariff_wall` | `flexible_market` | -2.4% | -2.4% | -4.7% | -5.8% | +2.7% | 2.0% | 4.9% | 102.6% | 0.0% | 3.96 ms |
| `state_socialism` | `rigid_mandates` | -30.4% | -19.0% | -33.0% | -3.2% | -46.8% | 4.4% | 8.0% | 146.2% | 8.1% | 5.46 ms |
| `command_economy` | `rigid_mandates` | -66.6% | -55.8% | -82.6% | -72.6% | -89.2% | 75.1% | 9.4% | 183.7% | 48.2% | 7.10 ms |

### 6.5 `v0.5.0` ("Scenario Lab & Federalism") Release Log (`PARAMS_V3`)

Shipped with **`0` upstream core edits** vs. `v0.2.0` (`web/js/app/*`, `main.js`, `world.js`, `render/*`, `ui/*`, `web/index.html` all untouched), exact `0.0` bitwise backward identity against both `tests/js/v01_golden.json` and `tests/js/v02_golden.json`, **125/125 Node ESM tests pass**, **51 PASS / 1 WARN / 0 FAIL (`py -m pipeline check`)**, **0 CRLF**, and unanimous triple **`SHIP v0.5`** sign-off (Carbon `#191`, live headless Edge QA `#192`, and Fable 5.2 CLI `#193`):

- **`PARAMS_V3` Registry & 14 Model Book Dials (`web/js/sim/{params,book}.js`, `web/js/ext/econSim/dials.js`):** Expanded cleanly to **`197` deeply frozen scalars** (`3` `"cited"` — `taylor_pi_indep`, `taylor_y_indep`, `debt_yield_slope` `Laubach 2009, JEEA 7(4)` — `139` `"calibrated"`, and `55` `"assumption"` covering all v0.5 housing, federalism, shock, and event parameters; `0` dead keys; `REStud 86(1)` citations corrected; `197/197` Model Book coverage), exposing **`14` tweakable Model Book dials** (adding `hz` `housing_omega_byright`, `ft` `fed_cap_tax_elas`, `fp` `fed_cap_pub_offset`, `ai` `shock_ai_soe_elas`).
- **5th Civic Column (`CIVICS.housing`) (`web/js/sim/{params,mechanisms,engine}.js`, `web/js/ext/econSim/civics.js`):** Added mutually exclusive `By-Right Permitting` (`by_right`), `Status Quo Zoning` (`status_quo_zoning`), `Restrictive Zoning` (`restrictive_zoning`), and `Rent Freeze & Allocation` (`rent_freeze_alloc`), rendered in a clean 5-column Civics modal (`0px` horizontal clipping at `1440×900` and `1280×800`). Compounding `rent_freeze_alloc` with `command_economy` produces ~53% combined shortages and ~9.8% unemployment (explicitly disclosed in `MODEL_DISCLOSURES[0]`).
- **Symmetric State-by-State Federalism (`web/js/sim/{federalism,regional}.js`, `web/js/ext/econSim/{civics,placeCard,lenses,mapCues}.js`):** Added the 3rd `"States"` modal tab with 2 symmetric paired scenario groups (`Three-State Contrast (CA ↑ / TX·FL ↓)` + `Three-State Mirror (TX·FL ↑ / CA ↓)`, `Divergent Regions (7 ↑ / 8 ↓)` + `Divergent Regions Mirror (8 ↑ / 7 ↓)`, balanced `±3 pp` tax delta + 1-tier zoning reform), 49 CONUS+DC state picker (excluding off-map AK/HI), per-state inline `.es-place` Policy Expander, `Net Migration` amber/cobalt lens (`sim-migration`, `[-10%, +10%]`), `z=52` violet state borders + banner-aware state pills, and honest cross-state metro area-share disclosure (`State policy mix: NJ 55% · NY 45% (by mapped area)`) in Place Cards & City View. Verified Y10 symmetric pairs (`ca_tx_fl`: `CA −7.6% / −401k/yr / +6 bps`, `TX +7.7%`, `FL +8.4%` ↔ `ca_tx_fl_mirror`: `CA +8.2% / +341k/yr / 0 bps`, `TX −6.9%`, `FL −7.8%`; zero-sum migration `|Σ net_migration| < 1e-10`).
- **4 Deterministic External Shocks & 5 Hysteresis Stress Events (`web/js/sim/{shocks,events,council,shapley}.js`, `web/js/ext/econSim/{hud,waterfall}.js`, `web/css/econsim-lab.css`):** Added `1970s-Style Energy Shock` (`energy_shock`), `AI Productivity Boom` (`ai_boom`), `Credit Crunch` (`credit_crunch`), and `Supply-Chain Disruption` (`supply_chain`) — all tagged `"assumption"`, paired with same-shock counterfactuals (`Shock on baseline` + `(same shock)` tooltips) and exact `< 1e-12` Shapley attribution. Added 5 zero-RNG hysteresis Stress Events (`sovereign_bond_stress`, `unanchored_inflation`, `acute_rationing`, `housing_affordability_squeeze`, `state_fiscal_squeeze` on state-minus-national relative GDP), fixed-height 3-line HUD ticker (`0px` height jump), KPI card event badges (`UNANCHORED`, `BOND STRESS`, `ACUTE RATIONING`), and a compact 4-mode drawer (`By channel | By policy pillar | This year | Events`) + `Metros | States` movers toggle with zero-sum `Σ 49 states + AK/HI = 0` ledger footer clearing `#legend` cleanly at `1440×900`.
- **Off-Map Alaska & Hawaii Inset (`web/js/ext/econSim/akhiInset.js`, `web/data/macro_baseline.json`):** Mounted `#econsim-akhi-row` inside `#minimap-wrap` (`Array.from(wrap.children || [])` real-DOM safe) showing lens-colored `AK` & `HI` tiles and click-to-open popovers with joint off-map accounting and visible **`$159.3B` BEA overseas federal military/diplomatic residual** disclosure (`AK.pop + HI.pop === akHi.pop` exact).
- **Uniform Split View (`*u`), Composed Share Cards & `sim3` Codec (`web/js/sim/codec.js`, `web/js/ext/econSim/{splitView,shareCard,brand,session}.js`):** Added `Uniform (No Overrides)` B-side comparison (`*u`), composed national + federalism labels (`Command Economy + Three-State Contrast`), fail-closed 1600×900 Share Card plaques (`Scenario Lab`, `STATES WITH OWN POLICY: CA · TX · FL`, `AK+HI (off-map)`), RFC-3986 fragment-safe `sim3` codec (`MAX_FED_GROUPS = 8`, `turn <= 20`, strict v2 rule-code gating), toast-guarded invalid live hash handling, and lossless `v1` & `v2` legacy link replay (`v1 link` / `v2 link`, `(v0.2)` B-side, cleared cleanly when manually changing Split B).

### 6.6 `v1.0.0` ("Flagship Launch") Release Log (`PARAMS_V3` Locked)

Shipped with **`0` upstream core JS edits** vs. `v0.5.0` (`web/js/app/*`, `main.js`, `world.js`, `render/*`, `ui/*` untouched; `web/index.html` updated only within `<!-- BEGIN:OG_META -->..<!-- END:OG_META -->`), **`0`-byte diff** on `web/js/sim/params.js`, exact **`0.0` bitwise golden identity** against `v01_golden.json`, `v02_golden.json`, and `v05_golden.json`, **`165/165` Node ESM tests pass**, **`51 PASS / 1 WARN / 0 FAIL` (`py -m pipeline check`)**, **`0 CRLF`**, **`56/56` multi-viewport headless Edge QA pass (`0` console / `0` page / `0` HTTP errors)**, and unanimous triple **`SHIP v1.0`** sign-off (Carbon `#239`, multi-viewport Edge QA `#240`, Fable 5.2 CLI `#241`):

- **Sensitivity Suite, Adversarial Stress Bounds & Live Empirical Benchmarks (`web/js/sim/sensitivity.js`, `web/js/ext/econSim/{robustness,dials,civics,session}.js`, `docs/MODEL_VALIDATION.md`):** Sub-30 ms 14-dial OAT sensitivity sweep (`< 1e-12` exact parity with `engine.run()` across all 5 shock profiles), reporting honest active vs. inert dial counts (`sign holds 18/18 active (5 dials inert)` / `flips under: ...`), 14 inline dial tornado lines, two one-click adversarial stress chips (`Low-Distortion / High-Public Bound` `skeptical_left` and `High-Elasticity / Supply Bound` `skeptical_supply`) populating all 14 drafts with shareable `!rules` hashes, and 6 stylized in-sample empirical benchmark corridors (`6 of 6` under default `PARAMS_V3`, dynamically re-evaluated on `(baseline, rulesSig)` so custom rules expose real misses — e.g. `2 of 6` under `skeptical_supply` — with live `cited -> custom` provenance downgrade `3 -> 2`).
- **Curated Scenario Gallery (`web/js/sim/scenarios.js`, `web/js/ext/econSim/{scenarioGallery,session}.js`, `web/css/econsim-gallery.css`):** Standalone Civ IV/V `#econsim-gallery` modal surfacing 10 flagship scenarios across 4 categories (9 cards pairing `three-state-contrast` ↔ `three-state-mirror` behind an interactive `⇄ Mirror` toggle), live-computed ▲/▼ metrics + amber `◆` CPI-gap distortion warnings (`51.5 pp` hidden inflation on Command Economy, `0.6 pp` suppressed official CPI gap on Energy Shock) + SVG sparklines, capture-phase `Escape`/focus-trap/scroll-key discipline, and automatic modal close on live `hashchange`.
- **Static X/OG Permalinks, 11 Real-Rendered 1200×630 OG PNGs & `/about.html` (`tools/{capture_og_cards,build_share_pages}.js`, `web/js/ext/econSim/{ogCard,shareLinks,site,brand,shareCard}.js`, `web/dev/og.html`, `web/s/*/index.html`, `web/about.html`, `docker/nginx.conf`):** Deterministic headless Edge capture harness (`tools/capture_og_cards.js`) producing 11 real 1200×630 (`< 1 MB`, max `986.2 KB`) crop-safe PNGs with `SIMULATION — NOT A FORECAST` plaque headers, paired-mirror kickers, and `STATES & METROS: 50+DC · 524` root card; `tools/build_share_pages.js --check` (`12` files, `0` diffs) stamping `/s/<slug>/`, `web/about.html` (live `3 cited · 139 calibrated · 55 assumption`), and `web/index.html` OG tags; zero-core-edit `#share-pop` curated `Copy X card link /s/<slug>/` button swapping to a muted disclosure note on custom hashes; nginx hardening blocking `/dev/` (`404`), caching `/og/` (`public, max-age=604800`), and `absolute_redirect off` preserving host ports on trailing-slash redirects. `applySplitLensGuard()` preserves `sim-shortage` on `energy-shock-caps-vs-markets` (`Targeted Price Caps` vs. `Status Quo`).
- **Conserved Nested `{ AK, HI }` Sub-Ledger & Multi-Hex Schematic Silhouettes (`web/js/sim/{akhiGeo,baseline,regional,book}.js`, `web/js/ext/econSim/{akhiInset,shareCard}.js`, `web/css/econsim-place.css`):** Excludes `$159.3B` BEA overseas federal residual before computing civilian `w_pc`, models distinct AK (24 pointy-top odd-r hexes, `phi_geo = 0.4201`) and HI (7 ocean-ringed hexes, `phi_geo = 0.8399`) 20-sector/housing/migration trajectories inside the exact conserved outer `akHi` ledger (`maxConsErr = 3.02e-16 < 1e-12`), renders crisp Canvas 2D multi-hex tiles in `#minimap-wrap` (desktop), `#econsim-akhi-mobile-slot` (phone), and home-zoom Share Cards (distinct values on all 4 model lenses, `"–"` / `no FAF5` on Trade Exposure; zoomed-in Share Cards read `akHiSplit` directly).
- **Phone/Tablet Responsive HUD, Welcome Strip & Touch Accessibility (`web/css/econsim-mobile.css`, `web/js/ext/econSim/{index,hud,splitView}.js`):** Zero-fetch static `#econsim-welcome` strip (dismissible via `localStorage`, `0` `macro_baseline.json` requests on Explore); compact `<= 700px` HUD (`79px` fine / `99px` coarse `<= 108px`, delivering **`81.2% / 78.8%`** live map share at `390×844` and **`76.0% / 73.0%`** at `390×664` with `>= 44px` coarse touch targets); non-pushing `"⋯"` overlay (`--econsim-top` unchanged, wrapping provenance badges cleanly when expanded) hosting inline AK/HI popovers; compact phone Split View (hidden B `<select>`, `44×52px` handle-only swipe drag); and `100dvh` modals with `0px` horizontal overflow across Civics (wrapped footer actions), States, Model Book, and Scenario Gallery.
- **Public Domain Deployment Checklist (`SITE_ORIGIN`, enforced by `--require-origin`):**
  1. Set `SITE_ORIGIN` in `web/js/ext/econSim/site.js` to the canonical HTTPS origin (no trailing slash, e.g. `"https://usaciv.example.com"`).
  2. Re-capture all 11 1200×630 OG PNGs so baked card footers carry the live domain: `node tools/capture_og_cards.js`.
  3. Rebuild static `/s/<slug>/`, `web/about.html`, and `web/index.html` meta tags: `node tools/build_share_pages.js`.
  4. Verify zero drift & non-empty origin (`node tools/build_share_pages.js --check --require-origin`) and update the 2 localhost empty-origin test assertions (`tests/js/v10_sensitivity.test.js`, `tests/js/v10_launch.test.js`).

### 6.7 `v1.1.0` ("USACivics on Cloudflare Edge") Release Log (`PARAMS_V3` Locked)

Waves 1–3 complete and ready for live **`cf deploy`** once **Cloudflare Workers Paid ($5/mo)** is enabled (preserving **`0` upstream core JS edits**, **`0`-byte diff** on `web/js/sim/*` / `PARAMS_V3`, zero `package.json`/`node_modules` in repo root or `web/`, `174/174` JS tests + `13/13` Worker tests passing, `tools/build_share_pages.js --check --require-origin` exit `0`, and `0 CRLF`):

- **Product Rebrand, Canonical Origin, Creator Bio & Pixel-Fresh OG Recapture (`web/js/ext/econSim/{site,brand,ogCard,robustness,index}.js`, `tools/build_share_pages.js`, `web/og/*.png`, `web/about.html`, `web/index.html`, `web/s/*/index.html`, `README.md`):** Rebranded to **`USACivics`** with canonical `SITE_ORIGIN = "https://civics.playxtechnologies.com"`, `twitter:creator = @Sha01in`, creator bio (*"Built by a former Firaxis Civ IV & Civ V and Tesla Autopilot engineer."*), open-source repo `https://github.com/Sha01in/usacivics` + GitHub Discussions, and verbatim Andrej Karpathy MIT `usaciv` independent-fork attribution preserved across UI, `about.html`, and `README.md`. Added prefilled Model Book & `/about` critique links (`buildFeedbackIssueUrl`, `buildXReplyUrl` — always opening `x.com/intent/tweet` while capping only prose `<= 236` chars so 223+ char `#sim=` hashes are never truncated), `/about` parity across Cloudflare `auto-trailing-slash` and Docker nginx (`location = /about`), and recaptured all **11 `1200×630` OG PNGs** (`captureId = b64907eac2`, `< 1 MB`) with `USACivics` and `civics.playxtechnologies.com` baked into the card footers.
- **Isolated Cloudflare Edge Worker & Zero-Drift Slim Baseline (`worker/`, `tools/build_worker_baseline.js`, `docker/nginx.conf`, `.dockerignore`, `.gitignore`, `web/robots.txt`):** Scaffolded an isolated `worker/` workspace powered by **`cf@1.0.0-rc.6`** (`@cloudflare/config`) and **`@cloudflare/vite-plugin`** (zero Wrangler, zero npm in repo root or `web/`), with `workersDev: false`, `previewUrls: false`, `observability.logs.invocationLogs: false`, `Strict-Transport-Security` + `X-Frame-Options: DENY` headers, case-insensitive/percent-decoded `/dev` `404` blocks (Worker, nginx, `.dockerignore`, `.assetsignore`, `web/robots.txt`), and a `34.8 KB` `0.0`-drift slim regional baseline (`node tools/build_worker_baseline.js --check`).
- **Stateless `/c/<token>` Custom Social Cards & 51-Jurisdiction `resvg-wasm` Rendering (`web/js/ext/econSim/{cardToken,shareLinks,session}.js`, `worker/src/{cardRoute,cardSim,cardSvg,cardPng}.ts`):** Added a pure DOM-free linkifier-safe `h...` bijection codec (zero `.!~*_` punctuation; preserves unedited legacy `v1`/`v2` replay hashes across `#share-pop` flush) wired into `#share-pop` (`Copy X card link /c/…` on custom runs, `/s/<slug>/` on curated flagships). Worker serves `noindex, nofollow` `/c/<token>` HTML with relative `Location` redirects and lazily renders 51-jurisdiction `1200×630` PNG cards via `@resvg/resvg-wasm` (`2.86 MiB` raw / `~1.14 MiB` gzip total bundle; fail-closed `OG_RL_CALLER` 30/60s + `OG_RL_COLO` rate limits and post-await `MAX_CONCURRENT_RENDERS` guard). Empirical warm `workerd` CPU benchmark measured **`~92 ms`** per uncached PNG render (exceeding Workers Free `10 ms` CPU ceiling), establishing **Cloudflare Workers Paid ($5/mo)** as the explicit pre-deploy gate.
- **Hybrid Privacy-Safe Telemetry (`web/js/ext/econSim/telemetry.js`, `worker/src/stats.ts`):** Zero-cookie, zero-account, zero-client-SDK 4-milestone beacon (`sim_opened`, `policy_edited`, `share_copied`, `feedback_opened`) gated strictly on production `SITE_ORIGIN`, Global Privacy Control (`navigator.globalPrivacyControl` / `Sec-GPC: 1`), `referrerPolicy: "origin"` (omitting `mode: "same-origin"` so browsers never send `Origin: null`), turn/lens-invariant `buildPolicyFingerprint`, and `simView`-gated `feedback_opened`. Server validates origin + fail-closed `STATS_RL` before reading request bodies, drops the ephemeral in-memory `page_id` before writing anonymous aggregates to **Cloudflare Workers Analytics Engine**, and supports optional server-side **PostHog** forwarding (`$process_person_profile: false`, `$geoip_disable: true`, strict `POSTHOG_HOST` allowlist, zero IP/UA/header forwarding), disclosed transparently on strictly zero-JS `web/about.html`.
- **Wave 3 Triple-Advisor Red-Team Remediation (Carbon + Fable 5.2 CLI + GPT-6.2-Astra):** Resolved every blocker and should-fix across all three independent reviews: fixed browser `Origin: null` telemetry rejection (`B1`), disabled `invocationLogs` and replaced `"zero-backend"` copy with full Workers/Analytics Engine/PostHog/`/c/` disclosure (`B2`), documented the Workers Paid CPU gate (`B3`), fixed Federalism pure-SQ `migVsSq` `pp` deltas (`projSq` from `trajA.sqTurns`, `"Net Migration since 2025"`, untruncated subtitles & clean `"Custom Policy"` card), closed the `activeRenders` TOCTOU race and made `STATS_RL` / `OG_RL_*` strictly fail-closed, hardened `/dev` blocks + `.gitignore`/`.dockerignore`/`web/robots.txt`, prevented `buildXReplyUrl` from truncating long `#sim=` hashes, preserved legacy `v1`/`v2` replay hashes in `/c/` links, and fixed `policy_edited` / `feedback_opened` trigger semantics.

---

## 7. Open Decisions & Pre-Launch Checklist

1. **Product Name & Hosting URL (`web/js/ext/econSim/brand.js` + `web/index.html`):**  
   Choose final simulator title, short tagline, and hosting URL before sharing any PNGs or links on X so `karpathy.ai/usaciv` and *"atlas of the real economy"* never appear on simulation outputs. (v0.1 ships placeholder config isolated in `brand.js`.)
2. **External Economist Sign-Off (Pre-X Launch):**  
   After Wave 3's internal citation audit and adversarial reviews, budget one independent external macroeconomist review before public launch on X.
3. **Optional Upstream Windows Test Fix (User-Gated):**  
   `pipeline/__main__.py:131` (`>=` vs `>` mtime check causing `tests/test_builders.py:test_staleness` to fail on Windows NTFS) and `uv.lock` regeneration from earlier `uv run` can be addressed in a dedicated housekeeping commit if the user approves touching baseline pipeline files.
