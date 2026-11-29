# USACiv Economic Strategy Simulator — Plan & Roadmap

> **Status:** Architecture & v0.1 Specification (Frozen for Wave 0–3 Implementation)  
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
   The `nordic_model` preset (corporate tax <= U.S., open trade, independent central bank, VAT-funded transfers, mixed public utilities) must NOT collapse like a command economy. It must deliver **higher bottom-quintile purchasing power (`Today_Q1`)**, **zero shortages (`S = 0`)**, and **near-baseline `GDP per Hour` (`>= 98%` of Status Quo)**, with its lower total GDP visibly explained by fewer **Hours Worked** rather than technological decay.
3. **Balanced 8-Channel Mechanics (Both Sides Can Win or Lose):**  
   Every policy lever carries genuine trade-offs via three balanced channels:
   - **Short-Run Demand & "Sugar High"**: Expansionary fiscal/monetary stimulus boosts GDP and `Today` in Years 1–3 when slack exists, before inflation and debt crowding-out create the hangover. Sudden deep austerity causes a realistic Year 1–2 contraction.
   - **Productive Public Capital & Basic R&D (Barro Interior Optimum)**: Cutting `public_invest` to the bone (`2.0%` GDP) erodes public capital stock and frontier TFP growth, so ultra-austere Free Market variants underperform balanced infrastructure maintenance.
   - **Quintile Purchasing Power + Productivity/Hours Split**: Expose `Today_med`, `Today_Q1` (Bottom 20%), `GDP per Hour`, and `Hours Worked` separately rather than collapsing living standards into aggregate GDP alone.
4. **Same-Year Counterfactual (No Baseline-Growth Flattery):**  
   `run()` always simulates the **Status Quo 2025 path** alongside the **Active Policy path**. Headline HUD metrics, Share Card deltas, and the default Prosperity map lens compare **Active Policy vs. Status Quo in the same year `t`** (`Pol_t / SQ_t - 1`), never against 2025.
5. **Honest Provenance Tags & Read-Only Model Book:**  
   Every model constant lives in a single frozen registry (`web/js/sim/params.js`, `PARAMS_V1`) read by both `engine.js` and the in-app Model Book. Parameters carry `"basis": "cited"` **only** when verifiable against a specific paper and table/section; all structural functional-form calibrations carry `"basis": "calibrated"`.
6. **100% Deterministic Replay (No Random Crisis RNG in v0.1):**  
   Random events break reproducibility and invite accusations of "putting a thumb on the scale." Every trajectory is a deterministic function of `(baseline, schedule, PARAMS_V1)`.

### 1.3 Attribution, Licensing & Brand Separation
- **MIT License (`LICENSE`)**: Retain `Copyright (c) 2026 Andrej Karpathy` verbatim; add our copyright line underneath when releasing.
- **Data Attribution (`README.md:218-222`)**: Retain federal public-domain notices and the required **ASARB / ARDA** attribution for the 2020 U.S. Religion Census faith lenses.
- **Brand Separation (`web/js/ext/econSim/brand.js`)**: Never print `karpathy.ai/usaciv`, *"atlas of the real economy"*, or bare agency credits on simulated Share Cards—doing so would misattribute simulation outputs to Andrej Karpathy or Census/BEA. All simulator branding (`productName`, `tagline`, `siteUrl`, `credit`, `disclaimer: "SIMULATION — not a forecast"`, `modelVersion`) is centralized in `web/js/ext/econSim/brand.js` (and updated in `web/index.html` canonical/OG tags prior to public launch). Explore mode keeps Karpathy's original map intact and credits him in About/Almanac.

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
  - **Today & Tomorrow** shown side by side (explicitly cutting `min(lived, left)` composite hiding value judgments).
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

### 3.2 The 9-Control Civ IV Interface & 6 Preset Loadouts (`web/js/sim/presets.js`)

#### Three Mutually Exclusive Civic Columns
1. **`ownership`** (State Ownership & Property Rights; effective $\theta_{\text{SOE},t}$ adjusts toward target with 1.0 yr half-life, while expropriation risk $\pi_{\text{exprop}}$ prices into private investment immediately):
   - `"private"` (**Private Enterprise**): $\theta_{\text{SOE}}^* = 0.02$, $\pi_{\text{exprop}} = 0.000$.
   - `"mixed"` (**Mixed / Public Utilities**): $\theta_{\text{SOE}}^* = 0.08$, $\pi_{\text{exprop}} = 0.002$.
   - `"state_led"` (**State-Led Industry** — energy, banking, healthcare, rail): $\theta_{\text{SOE}}^* = 0.40$, $\pi_{\text{exprop}} = 0.022$.
   - `"command"` (**Command Economy** — comprehensive state monopoly): $\theta_{\text{SOE}}^* = 0.88$, $\pi_{\text{exprop}} = 0.095$.
2. **`prices`** (Price Formation & Administrative Controls):
   - `"market"` (**Market Prices**): cap bite $\chi_{\text{pc}} = 0.00$, controlled basket share $\beta_{\text{ctrl}} = 0.00$.
   - `"targeted_caps"` (**Targeted Caps** — rent, fuel, staple food/drugs): $\chi_{\text{pc}} = 0.35$, $\beta_{\text{ctrl}} = 0.35$.
   - `"general_controls"` (**General Price Controls** — economy-wide ceilings): $\chi_{\text{pc}} = 0.75$, $\beta_{\text{ctrl}} = 0.85$.
3. **`money`** (Central Bank Independence & Deficit Monetization):
   - `"independent_fed"` (**Independent Fed**): anchor weight $\iota_{\text{Fed}} = 1.00$, Taylor $(\phi_\pi, \phi_y) = (1.50, 0.50)$, monetized deficit share $\mu_{\text{mon}} = 0.00$, rate bias $0.0\text{ pp}$.
   - `"accommodating_fed"` (**Accommodating Fed**): $\iota_{\text{Fed}} = 0.45$, $(\phi_\pi, \phi_y) = (0.85, 0.75)$, $\mu_{\text{mon}} = 0.25$ (on deficits $> 4\%$ GDP), rate bias $-1.0\text{ pp}$.
   - `"treasury_directed"` (**Treasury-Directed**): $\iota_{\text{Fed}} = 0.00$, $(\phi_\pi, \phi_y) = (0.15, 0.50)$, $\mu_{\text{mon}} = 0.75$ (on deficits $> 3\%$ GDP), rate bias $-2.0\text{ pp}$.

#### Six Sliders (Combined Federal + State/Local Effective Rates) & Six Presets
The **fiscal deficit** is a live endogenous readout, never a player slider.

| Control (`key`) | Range (Step) | `status_quo` | `free_market` | `nordic_model` | `tariff_wall` | `state_socialism` | `command_economy` |
|---|---|---|---|---|---|---|---|
| **`ownership`** | 4 civics | `private` | `private` | `mixed` | `private` | `state_led` | `command` |
| **`prices`** | 3 civics | `market` | `market` | `market` | `market` | `targeted_caps` | `general_controls` |
| **`money`** | 3 civics | `independent_fed` | `independent_fed` | `independent_fed` | `accommodating_fed` | `accommodating_fed` | `treasury_directed` |
| **`labor_tax`** | `0.10–0.60` (`0.01`) | `0.28` | `0.21` | `0.40` | `0.28` | `0.44` | `0.52` |
| **`corp_tax`** | `0.05–0.55` (`0.01`) | `0.25` | `0.15` | **`0.21`** | `0.25` | `0.45` | `0.55` |
| **`consumption_tax`** | `0.00–0.30` (`0.01`) | `0.05` | `0.05` | **`0.24`** | `0.05` | `0.08` | `0.10` |
| **`transfers`** | `0.06–0.24` (`0.005`) | `0.130` | `0.105` | **`0.200`** | `0.135` | `0.210` | `0.225` |
| **`public_invest`** | `0.02–0.12` (`0.005`) | `0.055` | `0.055` | **`0.075`** | `0.060` | `0.070` | `0.080` |
| **`tariff_rate`** | `0.00–0.60` (`0.01`) | `0.03` | `0.00` | **`0.01`** | `0.45` | `0.20` | `0.50` |

### 3.3 Exact Output & Zero-Residual 8-Channel Growth-Accounting Identity
National Real GDP is defined in exact hat form as $Y_t = Y_0 \cdot \hat{Y}_t^{\text{pot}} \cdot \exp(\text{gap}_t)$, where potential output hat is:

$$\hat{Y}_t^{\text{pot}} = \hat{A}_{\text{tech},t} \cdot \hat{\Omega}_{\text{own},t} \cdot \hat{\Omega}_{\text{price},t} \cdot \hat{\Omega}_{\text{trade},t} \cdot \hat{K}_{p,t}^{\alpha} \cdot \hat{K}_{g,t}^{\alpha_g} \cdot \left(\hat{h}_t \hat{L}_t^{\text{pot}}\right)^{1-\alpha}$$

Taking natural logs yields an **exact, zero-residual 8-bar decomposition** both per turn ($\Delta \ln Y_t = \ln Y_t - \ln Y_{t-1}$) and versus Status Quo in Year $t$:

$$\ln\frac{Y_t^{\text{Pol}}}{Y_t^{\text{SQ}}} \equiv \underbrace{\Delta_{\text{SQ}}\ln\hat{A}_{\text{tech}}}_{\text{tech}} + \underbrace{\Delta_{\text{SQ}}\ln\hat{\Omega}_{\text{own}}}_{\text{ownership}} + \underbrace{\Delta_{\text{SQ}}\ln\hat{\Omega}_{\text{price}}}_{\text{prices}} + \underbrace{\Delta_{\text{SQ}}\ln\hat{\Omega}_{\text{trade}}}_{\text{trade}} + \underbrace{\alpha\Delta_{\text{SQ}}\ln\hat{K}_p}_{\text{privateCap}} + \underbrace{\alpha_g\Delta_{\text{SQ}}\ln\hat{K}_g}_{\text{publicCap}} + \underbrace{(1-\alpha)\Delta_{\text{SQ}}\ln(\hat{h}\hat{L}^{\text{pot}})}_{\text{labor}} + \underbrace{\Delta_{\text{SQ}}\text{gap}_t}_{\text{demand}}$$

Each of the 20 BEA sectors $i \in \{1..20\}$ computes a raw sectoral hat $\tilde{Y}_{i,t}$ reflecting its capital share $\alpha_i$, SOE exposure $w_i$, imported intermediate input share $\mu_{M,i}^{\text{int}}$, export retaliation weight $\beta_i^{\text{retal}}$, price-cap weight, and cyclicality $\beta_i^{\text{cyc}}$, and is normalized to preserve exact aggregate additivity:

$$Y_{i,t} = \tilde{Y}_{i,t} \cdot \frac{Y_t}{\sum_{j=1}^{20} \tilde{Y}_{j,t}}, \qquad \hat{Y}_{i,t} = \frac{Y_{i,t}}{Y_{\text{US},i,0}}$$

### 3.4 The Eight Structural Mechanisms (`web/js/sim/mechanisms.js`, $\Delta t = 0.25\text{ yr}$)

1. **Short-Run Aggregate Demand & "Sugar High" ($\text{gap}_t$):**
   - Fiscal impulse change: $\Delta f_t = 0.90\Delta s_{\text{pub\_inv},t} + 0.75\Delta s_{\text{transfers},t} - 0.55\Delta(R_{L,t}/P_t Y_t) - 0.60\Delta(R_{C,t}/P_t Y_t)$.
   - Monetary real-rate stimulus: $\Delta m_{\text{ease},t} = -0.50\left((i_{\text{pol},t} - \pi_t^e) - r_0^*\right)$.
   - State-dependent multiplier $\Psi_{\text{slack}}(g) = \frac{1.40}{1 + \exp(28 g)}$ (~1.2× in slack, ~0.70 at neutral, fading near full employment $g > +0.025$ into inflation), mean-reverting at $\lambda_{\text{gap}} = 0.55/\text{yr}$:
     $$\text{gap}_{t+\Delta t} = \text{clamp}\!\left((1 - 0.55\Delta t)\text{gap}_t + \Psi_{\text{slack}}(\text{gap}_t)\Delta f_t + \Delta t\,\Delta m_{\text{ease},t},\; -0.15,\; +0.04\right)$$
2. **Productive Public Capital ($\hat{K}_{g,t}$) & Basic R&D ($\hat{A}_{\text{tech},t}$):**
   - Public capital stock ($\delta_g = 0.045/\text{yr}$, output elasticity $\alpha_g = 0.08$, congestion exponent $0.85$):
     $$\hat{K}_{g,t+\Delta t} = (1 - \delta_g\Delta t)\hat{K}_{g,t} + \delta_g\Delta t\left(\frac{s_{\text{pub\_inv},t}\hat{Y}_t}{s_{\text{pub\_inv},0}}\right)^{0.85}$$
   - Frontier TFP growth ($g_{A,0} = 0.011/\text{yr}$):
     $$g_{A,t} = g_{A,0}\left(\frac{1-\theta_{\text{SOE},t}}{1-\theta_{\text{SOE},0}}\right)^{0.70}\left(\frac{1-\tau_{\text{corp},t}}{1-\tau_{\text{corp},0}}\right)^{0.30} + 0.0025\ln\!\left(\frac{\max(0.01, s_{\text{pub\_inv},t})}{s_{\text{pub\_inv},0}}\right)$$
3. **Labor Supply, Hours vs. Productivity & Quintile Purchasing Power (`Today`):**
   - Effective labor keep-share: $1 - \tau_{L,t}^{\text{eff}} = \frac{1 - \tau_{L,t} - 0.35\max(0, s_{\text{tr},t} - s_{\text{tr},0})}{1 + \tau_{C,t}}$.
   - Extensive LFP ($\varepsilon_{\text{ext}} = 0.13$) and intensive hours ($\varepsilon_{\text{int}} = 0.20$, minus queuing loss $0.12 S_t$):
     $$\hat{L}_t^{\text{pot}} = \hat{N}_t\left(\frac{1-\tau_{L,t}^{\text{eff}}}{1-\tau_{L,0}^{\text{eff}}}\right)^{0.13}, \qquad \hat{h}_t = \left(\frac{1-\tau_{L,t}^{\text{eff}}}{1-\tau_{L,0}^{\text{eff}}}\right)^{0.20}(1 - 0.12 S_t)$$
   - Always report **`GDP per Hour`** $= Y_t / (L_t h_t)$ separately from **`Hours per Worker`** $= h_t$.
   - Quintile real purchasing power ($q \in \{\text{Q1}..\text{Q5}\}$):
     $$W_{\text{paper},q,t} = \frac{\omega_{y,q} W_{\text{agg},t}(1 - m_{\tau,q}\tau_{L,t}) + \omega_{\text{tr},q}\text{Transfers}_t}{P_t \cdot \frac{1+\tau_{C,t}}{1+\tau_{C,0}} \cdot \hat{P}_{M,t}^{\gamma_{M,q}}}, \qquad \text{Today}_{q,t} = W_{\text{paper},q,t}(1 - 0.60 S_t)$$
     where Q1 receives 32% of transfers and faces higher tradable-goods exposure ($\gamma_{M,\text{Q1}} = 1.50\,\bar{s}_{M,\text{cons}}$).
4. **Ownership / SOE Misallocation ($\hat{\Omega}_{\text{own},t}$) & Soft-Budget Drain:**
   - $\Omega_{\text{own}}(\theta) = 1 - 0.15\theta - 0.28\theta^2$, normalized by $\Omega_{\text{own}}(\theta_0)$; soft-budget fiscal subsidy $s_{\text{SOE}}(\theta) = 0.025\theta + 0.055\theta^2$ (share of GDP).
5. **Price Controls, Repressed Inflation & Shortages ($\hat{\Omega}_{\text{price},t}, S_t$):**
   - Official inflation $\pi_t^{\text{off}} = (1 - \chi_{\text{pc}}\beta_{\text{ctrl}})\pi_t^{\text{mkt}}$.
   - Repressed price gap $d_t = \text{clamp}(d_{t-\Delta t}(1 - 0.15\Delta t) + \Delta t(\pi_t^{\text{mkt}} - \pi_t^{\text{off}}) + 0.12\chi_{\text{pc}}\beta_{\text{ctrl}},\, 0,\, 0.55)$ (decays smoothly to `0` under `prices === "market"`).
   - Supply distortion $\hat{\Omega}_{\text{price},t} = (1 - d_t)^{0.55}$; **Shortage Index** $S_t = \beta_{\text{ctrl}}(1 - (1 - d_t)^{0.90})$. When $S_t > 0.01$, UI prints **Paper Purchasing Power** alongside shortage-adjusted **`Today`**.
6. **Private Capital ($\hat{K}_{p,t}$), Fiscal Laffer Curves & Debt Crowding Out:**
   - Taxable-base ETI revenues: $R_{L,t}$ (`ETI = 0.25`), $R_{K,t}$ (`ETI = 0.85`), $R_{C,t}$ (`ETI = 0.10`), plus customs $R_{\tau,t} = \tau_{m,t} P_t M_t$.
   - Public debt $b_t = D_t / (P_t Y_t)$ rolls average coupon at `0.22/yr`; real 10-year yield $r_{\text{real},t} = r_0^* + 0.030(b_t - b_0) + 0.07\max(0, b_t - 1.30)^2$.
   - User cost $u_{K,t} = \frac{r_{\text{real},t} + \delta_K + \pi_{\text{exprop}}}{1 - 0.75\tau_{\text{corp},t}}$; private investment $\hat{I}_{p,t} = \hat{Y}_t\frac{1-\theta_{\text{SOE},t}}{1-\theta_{\text{SOE},0}}(u_{K,0}/u_{K,t})^{0.85}$, plus state investment replacement $0.55\theta_{\text{SOE},t}\hat{Y}_t$.
7. **Monetary Policy & Inflation ($\pi_t^{\text{mkt}}, \pi_t^e$):**
   - Taylor policy rate: $i_{\text{pol},t} = \max(0,\, r_0^* + \pi_t^{\text{mkt}} + \phi_\pi(\pi_t^{\text{mkt}} - \pi^*) + \phi_y\text{gap}_t + \text{bias}_{\text{money}})$.
   - Adaptive/anchored expectations: $\dot{\pi}_t^e = 0.60\iota_{\text{Fed}}(\pi^* - \pi_t^e) + (0.75(1 - \iota_{\text{Fed}}) + 0.30\,\mathbb{I}[\pi_t^{\text{mkt}} > 0.06])(\pi_t^{\text{mkt}} - \pi_t^e)$.
   - Market inflation: $\pi_t^{\text{mkt}} = \pi_t^e + 0.28\text{gap}_t + 3.0\,\mu_{\text{mon},t}\max(0, \text{def}_t - \bar{d}_{\text{mon}}) + \Delta\pi_{\text{tariff},t}$.
8. **RoW Tariff & Trade Boundary ($\hat{\Omega}_{\text{trade},t}, \hat{M}_t, \hat{X}_t$):**
   - Duty pass-through `0.92` minus RER appreciation offset `0.30`: $\hat{P}_{M,t} = \left(\frac{1+\tau_{m,t}}{1+\tau_{m,0}}\right)^{0.92 - 0.30}$.
   - Import demand $\hat{M}_t = \hat{Y}_t \hat{P}_{M,t}^{-\sigma_{M,t}}$ with $\sigma_{M,t}$ ramping `1.5 -> 3.0` over 8 quarters; export demand under tit-for-tat retaliation ($\tau_{x,t} = 0.85(\tau_{m,t} - \tau_{m,0})$): $\hat{X}_{i,t} = [(1 + \beta_i^{\text{retal}}\tau_{x,t})e_{\text{RER},t}]^{-3.0}$.
   - Net trade/input efficiency $\hat{\Omega}_{\text{trade},t}$ combines immediate imported-intermediate cost drag ($-\bar{\mu}_M^{\text{int}}\ln\hat{P}_{M,t}$), export retaliation drag, and gradual 3-year time-to-build domestic import substitution (surfaced in the HUD pipeline queue as *"Onshoring: N turns"*).

### 3.5 Side-by-Side `Today` & `Tomorrow` Metrics (No `min()` Composite)
- **`Today`** (vs. Status Quo Year $t$): Shortage-adjusted real median household purchasing power (`Today_med`), accompanied by `Bottom 20% (Today_Q1)`, `Paper Income`, `GDP per Hour`, and `Hours Worked`.
- **`Tomorrow`** (vs. Status Quo Year $t$): Potential per-capita output discounted for fiscal debt overhang, unanchored inflation expectations, and repressed price imbalances:
  $$\text{Tomorrow}_t = \frac{Y_t^{\text{pot}} / N_t}{Y_0 / N_0} \cdot \exp\!\left(-0.30\max(0, b_t - 1.00) - 0.60\max(0, b_t - 1.45)^2\right) \cdot \frac{1}{1 + 1.2\max(0, \pi_t^e - 0.02) + 1.0\,d_t}$$

### 3.6 Shift-Share Regional Incidence (`web/js/sim/regional.js`)
Every state $s \in \{1..49\}$ (`states.json`, plus exact off-map residual `AK_HI = nation - sum49(states)`) and all 524 CBSAs (`cities.json`) already ship complete, non-null 20-sector `gdp_by_industry` ($Y_{r,i,0}$). Regional output projects via Bartik shift-share plus a **mean-zero regional trade-exposure tilt** $\tilde{\xi}_{r,i,t}$ calibrated from verified domestic-destination/origin FAF5 `(import + export) / GDP` in `trade.json` (`pipeline/sources/faf5.py:178-183` confirmed imports use `dms_dest` and exports use `dms_orig`, NOT port of entry):

$$Y_{r,i,t} = Y_{r,i,0} \cdot \hat{Y}_{i,t}\,(1 + \tilde{\xi}_{r,i,t}), \qquad Y_{r,t} = \sum_{i=1}^{20} Y_{r,i,t}, \qquad \sum_{s \cup \text{AK\_HI}} Y_{s,i,0}\tilde{\xi}_{s,i,t} \equiv 0$$

By linearity, $\sum_{s=1}^{49} Y_{s,t} + Y_{\text{AK\_HI},t} \equiv Y_{\text{US},t}$ to machine precision (`< 1e-12`). Per-hex lens arrays (`4,807` US cells out of `10,530`) project in `< 1 ms` via precomputed `Int16Array` cell→metro and cell→state lookup tables (metros take their CBSA incidence; non-metro US hexes take their state incidence; non-US cells remain `null`).

### 3.7 `PARAMS_V1` Provenance Registry (`web/js/sim/params.js`)
Every entry is frozen (`Object.freeze`) as `{ value, range, basis, unit, label, cite }`.

- **`basis: "cited"` (9 parameters, each tied to a published table/section):**
  1. `eti_labor = 0.25` (`[0.12, 0.40]`) — Saez, Slemrod & Giertz (2012), *JEL* 50(1), Sec. 5.
  2. `labor_ext_elas = 0.13` & `labor_int_elas = 0.20` (combined `0.33`, `[0.20, 0.50]`) — Chetty (2012), *Econometrica* 80(3), Table I.
  3. `inv_usercost_elas = 0.85` (`[0.50, 1.20]`) — Hassett & Hubbard (2002), *Handbook of Public Econ* Vol. 3; Zwick & Mahon (2017), *AER*.
  4. `debt_yield_slope = 0.030` (`[0.02, 0.045]`) — Laubach (2009), *RESTAT* 91(4), Table 2 (`3–4 bps/pp`).
  5. `tariff_passthrough = 0.92` (`[0.80, 1.00]`) — Amiti, Redding & Weinstein (2019), *JEP* 33(4); Fajgelbaum et al. (2020), *QJE* 135(1).
  6. `armington_sigma = 3.0` (`[2.0, 4.5]`) — Feenstra et al. (2018), *RESTAT* 100(1).
  7. `fiscal_mult_neutral = 0.70` / `fiscal_mult_slack = 1.35` — Ramey (2019), *JEP* 33(2); Auerbach & Gorodnichenko (2012), *AEJ:Policy*.
  8. `pub_cap_elas = 0.08` (`[0.05, 0.12]`) — Bom & Ligthart (2014), *J. Econ. Surveys* 28(5).
  9. `taylor_pi = 1.5`, `taylor_y = 0.5` — Taylor (1993), *Carnegie-Rochester Conference Series*.
- **`basis: "calibrated"` (11 structural/accounting parameters):**
  - National-account pins: `alpha_k = 0.34`, `depr_k = 0.065`, `depr_kg = 0.045`, `tfp_base = 0.011`, `debt_roll = 0.22` (BEA NIPA & CBO 2025).
  - Structural calibrations (explicitly labeled as calibrated functional forms, not direct regressions): `soe_linear = 0.15`, `soe_quad = 0.28` (motivated by Megginson & Netter 2001; Hsieh & Klenow 2009), `soe_bailout = [0.025, 0.055]` (Kornai et al. 2003), `price_cap_elas = [0.55, 0.35]`, `shortage_weight = 0.60` (Weitzman 1991), `rer_offset = 0.30`, `retal_ratio = 0.85`, `innov_tax_elas = 0.30`, `rd_spillover = 0.0025`, `eti_corp = 0.85`, `eti_cons = 0.10`.

### 3.8 Self-Contained `web/data/macro_baseline.json` (v0.1, ~5 KB)
Because `data/raw/` and `data/interim/` are not shipped locally, v0.1 ships a self-contained, sourced `web/data/macro_baseline.json` validated by `pipeline/build/macro.py` + `tests/test_macro.py`:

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
      "tfp_growth_yr": 0.011,
      "pop_growth_yr": 0.0055,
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
Tests assert structural properties, accounting identities, signs, interior optima, and qualitative orderings—never circular pre-baked percentage targets:
1. **Turn-0 Identity & Null Safety:** Turn 0 reproduces shipped `nation`, `states` (49 + `AK_HI`), and `cities` (524, including the 4 micros with `employed: null` / null yields) within `< 1e-12`; `null` lens cells stay `null`.
2. **Spatial & Waterfall Conservation:** For all turns `1..20`, `|sum49(states.gdp) + akHi.gdp - nation.gdp| / nation.gdp < 1e-12`, and the 8 waterfall log-bars sum to `ln(Y_pol / Y_sq)` within `< 1e-12`.
3. **Status Quo CBO Tracking:** Over 10 years, `status_quo` real GDP grows `1.6%–2.2%/yr`, inflation remains `1.8%–2.5%`, shortages `=== 0`, and Debt/GDP tracks into `114%–124%`.
4. **Two-Sided Balance Assertions:**
   - *Sugar High then Hangover*: `treasury_directed` + `+4%` `transfers` lifts real GDP and `Today` above Status Quo in Years 1–2, then pushes `Today` & `Tomorrow` below Status Quo and inflation `> 8%` by Years 7–10.
   - *Barro Public-Capital Interiority*: Cutting `public_invest` to `2.0%` yields lower Year-15 `Tomorrow` and lower `GDP/hr` than `5.5%`.
   - *Nordic Litmus*: At Year 10, `nordic_model` satisfies `Today_Q1 > SQ.Today_Q1`, `shortage === 0`, `GDP_per_hour >= 0.98 * SQ.GDP_per_hour`, and `hours < SQ.hours`.
5. **Laffer Interiority & Qualitative Orderings:** Tax/tariff revenue peaks strictly inside `(0, max)` for `labor_tax`, `corp_tax`, and `tariff_rate`; Year-10 orderings satisfy `shortage(command) > shortage(state_socialism) > shortage(status_quo) === 0`, `GDP_per_hour(free_market) > GDP_per_hour(state_socialism) > GDP_per_hour(command)`, and under `tariff_wall` export-heavy farm states and import-input manufacturing metros underperform `status_quo`.
6. **Codec Round-Trip, Fuzzing & Performance:** `#sim=` codec round-trips presets + mid-run schedules within `1e-9`; 200 seeded corner-case 20-turn schedules produce zero `NaN`/`Infinity`/negative stocks and execute in `< 5 ms` per 20-turn run in Node 26.

---

## 4. Civ IV / Civ V UX, Map Feedback & X Shareability

### 4.1 Simulation Map Lenses (`web/js/ext/econSim/lenses.js`)
Three runtime lenses (each emitted as a new object `{ id, rev, values, ... }` per turn so `app.setLens()` triggers cleanly without mutating `lenses.json` or polluting `localStorage` `recentLenses`):

1. **`sim-prosperity` (Default Active Sim Lens):**  
   Regional Real GDP delta vs. Status Quo in Year `t` (`format: "signed_pct"`). Diverging brick → parchment → teal ramp (`#7a1f2b`, `#c2463d`, `#e8a07a`, `#efe6d2`, `#8fcbb8`, `#2e9c8a`, `#0f5e57`), **fixed symmetric domain `[-0.30, +0.30]`** across all turns and scenarios so screenshots of different regimes are directly comparable with `0%` anchored on neutral parchment.
2. **`sim-shortage` (Shortage Heat Lens):**  
   Regional Shortage Index (`format: "pct"`, sequential dark slate → amber → crimson, fixed domain `[0, 0.50]`). Visually lights up rationing severity under `targeted_caps` and `general_controls`.
3. **`sim-trade-exposure` (Merchandise Trade Exposure Lens):**  
   FAF5 Zone `(import + export) / GDP` (`format: "pct"`, sequential gold/teal ramp). Works at Turn 0 as an Explore-mode teaser. Legend `note` states: *"Merchandise freight only (FAF5 domestic destination/origin); excludes services exports; major wholesale gateways are slightly elevated."*

### 4.2 Map Entities, Banners & Overlays
- **City Banners (`render/banners.js` via `state.simView`):** Display projected `population`, `growth` chevron (vs. SQ or YoY), and zoomed-in (`Rpx > 24`) projected yields. Baseline `state.cities` array order and `city.population < minPop` visibility cutoff stay untouched so banners never flicker or jump across turns.
- **Shortage Pips Overlay (`ext/econSim/overlays.js`):** Registered via `app.registerOverlay({ id: "sim-shortage-pips", z: 95, space: "screen", snapshot: true, draw })`. Strictly `z < 100` so `main.js:731` captures it into off-screen Share Cards, and independent of `state.cityBadges` (owned by City View).
- **FAF5 Domestic Trade Arcs (`ext/layers/`):** Left unmodified in v0.1 because `trade.json` arcs represent domestic interstate freight only (scaling international port glyphs by import volume is planned for v0.2).

### 4.3 Coexisting Simulation HUD & Civics Modal (Never a Mode, Never a Dock)
Because `app/api.js` enforces one exclusive mode (`city` vs. `advisor`) and Advisors/City View own the `"left"` and `"right"` docks, **EconSim runs as a persistent session, never a mode and never a dock**:
- **Top-Bar Trigger:** `app.ui.addTopButton({ id: "btn-sim", label: "Simulate", ... })` launches or toggles the simulation session. `#turn` (`Turn 2025 · ACS 2025 1-year`) updates to `Turn 2035 · <Preset>` while active and restores verbatim on exit.
- **Simulation HUD Strip (`ext/econSim/hud.js`):** Fixed horizontal strip below `#topbar` inset by CSS `--dock-left` and `--dock-right` (matching `#lens-area` in `web/css/style.css:285`), allowing players to inspect City View or Advisors *while* running a simulation. Contains:
  - **Turn Controls:** Preset/Civics button, `Step +1 yr`, `Play 10 yrs` autoplay (paced by measured `renderStatic()` completion rather than a continuous rAF loop, preserving the idle-map contract), `Reset`, Turn scrubber (`2025..2045`), and quick lens switcher (`Prosperity | Shortages | Trade`).
  - **Headline Strip with Sparklines:** `GDP vs SQ`, `Today` (median, with `Paper` shown alongside when `S > 1%`), `Bottom 20%`, `Tomorrow`, `Inflation`, `Debt/GDP`, `Shortages` — each with an inline SVG sparkline plus a dotted Status Quo baseline ghost. Also displays `GDP/hr` vs. `Hours` tooltip/sub-row.
  - **Pipeline Queue Row:** Surfaces delayed effects in transit (e.g., *"Onshoring: 3 turns"*, *"SOE transition: 2 turns"*, *"Inflation pass-through: arriving"*).
  - **3-Line Turn Report & 8-Bar Waterfall Drawer (`waterfall.js`):** Auto-generated 3-line summary of the largest channel drivers this turn + expandable exact 8-bar growth-accounting waterfall (`ln(Y_pol / Y_sq)`).
- **Civics & Model Book Modal (`ext/econSim/civics.js`):** Centered Civ IV–style modal (patterned on `#pedia`; its `keydown` Esc handler calls `e.preventDefault()` so `main.js:1101` does not dismiss underlying views). Tab 1: **Civics & Fiscal/Trade Sliders** (3 Civic columns, 6 Sliders, live Deficit readout, 6 Preset buttons, explicit scope/definition banner). Tab 2: **Model Book** (read-only equations, `PARAMS_V1` table with `cited`/`calibrated` badges, and primary literature citations).

### 4.4 Viral X Share Loop (`shareCard.js` & `codec.js`)
- **Off-Screen 1600×900 Share Card:** Reuses `web/js/app/share.js:composeImage` via `app.registerShareDecorator` to display:
  - Active preset/custom regime name & simulated year (`2035`);
  - 5 headline deltas vs. Status Quo (`GDP`, `Today`, `Bottom 20%`, `Tomorrow`, `Inflation` or `Shortages`);
  - Fixed lens ramp + selected city/state delta;
  - Prominent **`SIMULATION — not a forecast`** label, `PARAMS_V1` tag, and `brand.js` URL.
- **Deterministic Replay URL (`#sim=`):**
  - Compact codec: `#sim=1-nordic` (preset at default year), `#sim=1-nordic-t10`, or `#sim=1-c-<base36 packed levers>-t10_t4-<diff>` for custom mid-run policy shifts.
  - Registered with `{ history: false }` so stepping turns uses `history.replaceState` instead of stacking Back-button entries.
  - Cold-boot preservation via `api.js` unclaimed-key retention guarantees shared `#sim=` links survive boot and replay identically (within cross-engine floating-point tolerance).

---

## 5. Software Architecture & Frozen Module Contracts

### 5.1 Directory & Module Layout

```text
web/js/sim/                     # Pure ES modules, DOM-free, zero external imports
  params.js                     # PARAMS_V1 frozen registry ({value, range, basis, unit, label, cite})
  presets.js                    # 3 Civic tables, 6 Sliders, 6 Preset definitions
  baseline.js                   # Normalizes nation/states/cities/trade/macro_baseline → TypedArray BaselineData
  mechanisms.js                 # 8 pure mechanism functions (quarterly step building blocks)
  engine.js                     # stepQuarter(), run(baseline, schedule, opts) → Trajectory
  regional.js                   # Shift-share + FAF5 mean-zero trade tilt → states, cities, hex arrays
  codec.js                      # Deterministic #sim= encode/decode (presets + mid-run diffs)
  book.js                       # Structured Model Book sections rendered from PARAMS_V1

web/js/ext/econSim/             # UI & map extension (lazy-loaded on click or #sim= presence)
  index.js                      # Thin install(app): top button + #sim= hash key + lazy loader
  brand.js                      # Single source of truth for product name, tagline, URL, disclaimer
  session.js                    # Simulation state machine, autoplay scheduler, simView publisher
  projection.js                 # Builds app.state.simView adapter from Trajectory[turn]
  lenses.js                     # Builds rev-tagged Prosperity, Shortage, Trade Exposure lenses
  overlays.js                   # Shortage pips overlay (z=95, snapshot: true)
  hud.js                        # Fixed sim strip (sparklines, pipeline queue, turn report, controls)
  civics.js                     # Civ IV Civics modal + read-only Model Book tab
  waterfall.js                  # 8-bar exact growth-accounting SVG/HTML waterfall
  shareCard.js                  # Registers share decorator for 1600×900 simulation cards

web/css/econsim.css             # Injected lazily like advisors.css (advisors/index.js:44-51)
web/data/macro_baseline.json    # Self-contained v0.1 fiscal/quintile/20-sector baseline (~5 KB)
pipeline/build/macro.py         # Validator/check(web_dir) for macro_baseline.json against nation.json
tests/test_macro.py             # Python unittest validating macro_baseline.json contract & sector keys
tests/js/                       # Plain-ESM Node >= 22.7 test suite (run via `node --test tests/js/*.test.js`)
  sim.test.js                   # Turn-0 identity, conservation, CBO tracking, balance, Laffer, fuzzing
  regional.test.js              # State+AK_HI conservation, 524 CBSAs null-safety, hex projection
  codec.test.js                 # Deterministic #sim= round-trip + replay tolerance
```

### 5.2 Core Hooks (Verified Line-Level Diff Budget: ~55 LOC across 7 Files)

Baseline `app.data.{nation,states,cities,counties,lenses,trade}` is **never mutated**, and `state.cities` is **never cloned or re-sorted** (baseline city objects are identity keys in `world.js:97`, `main.js:66`, `banners.js:605`, and `advisors/core/data.js:209`). Instead, the session publishes `app.state.simView` (`null` when sim is off).

| File | Exact Lines | Minimal Core Change | Trap Solved |
|---|---|---|---|
| `web/js/app/api.js` | `:68-197` (`createHashState`) | Preserve unclaimed non-core hash keys through `write()`/`format()` (captured on init & `applyCurrent`, dropped on `register`); add optional `history: true` flag to `register(key, {get, set, history})` excluding `history: false` keys from `sig()` (`:94`) & `hashSig()` (`:95-99`). | Prevents `main.js:1259`'s 350 ms write from erasing `#sim=` before extensions load; prevents 1 history entry per turn. |
| `web/js/main.js` | `:120`, `:775-792`, `:1177` | `:120` cache key uses `${state.lens ? `${state.lens.id}@${state.lens.rev ?? 0}` : "terrain"}`; `:1177` `invalidate()` also calls `rebuildMinimap()`; `:775-792` add `app.registerShareDecorator(fn)` transforming `{ info, fileName }`. | Static map & minimap refresh under stable `lens.id` + incrementing `rev` (without leaking `@rev` into `#lens=`); sim share cards. |
| `web/js/render/banners.js` | `:128-169`, `:613` | `measure(ctx, city, yields, nation, L, simView)` reads `population`, `growth`, `yields` through `simView?.city?.(city)` and checks `m.rev === rev` at `:133` (automatically invalidating sprite LRU at `:516`). Keep `:606` (`city.population < minPop`) on baseline order. | Eliminates stale banner sprites without mutating or re-sorting `state.cities`. |
| `web/js/ext/cityView/bannerFocus.js` | `:47` | Forward `simView: app.state.simView` in synthetic `st` passed to `drawBanners`. | Prevents City View `focusRect()` from thrashing `banners.js` `metrics`/sprite cache on every frame when open during sim. |
| `web/js/ui/lenses.js` | `:20,:24`, `:184,:220` | Key `histCache` by `${lens.id}@${lens.rev ?? 0}` & `cat:${l.id}@${l.rev ?? 0}` (evict when `size > 64`); add `"signed_pct"` format case (and use `Math.abs(v)` in `:20,:24` so negative values format symmetrically as `+4.2%` / `−12.3%`). | Prevents frozen legend histograms across turns and asymmetric negative `%` formatting. |
| `web/js/app/share.js` | `:61-185` (`composeImage`) | Support optional overrides on `info`: `{ title, subtitle, credit, site, badge, stats }`, defaulting to current Explore strings. | Clean brand separation and 5-stat sim strip on 1600×900 PNGs. |
| `web/js/ext/index.js` | `:6` (`MODULES`) | Append `"./econSim/index.js"`. | Registers thin lazy-loading EconSim entry point. |

**Explicitly Untouched in v0.1:** `ui/topbar.js` (never re-call `renderTopbar` — it stacks `ResizeObserver`s), `ui/yieldReport.js` (stays on baseline; `#yields` reports remain baseline Explorer), `ext/advisors/core/data.js` (baseline memos stay valid; Advisors display a "2025 baseline" chip), `ext/cityView/index.js`, `ui/pedia.js`, and `render/art/city.js`.

**Explore-Mode Zero-Regression Guarantee:** When the simulation is closed, `app.state.simView === null` and `lens.rev` is `undefined` (`0`). Every core hook takes its original branch; neither `macro_baseline.json` nor `web/js/sim/*` is fetched until the user clicks **Simulate** or opens a `#sim=` link.

### 5.3 Frozen Module Contracts (Wave 1 / Wave 2 Interface Boundary)

All parallel workers in Waves 1 and 2 build strictly against these contracts:

```js
/**
 * @typedef {"private"|"mixed"|"state_led"|"command"} OwnershipCivic
 * @typedef {"market"|"targeted_caps"|"general_controls"} PricesCivic
 * @typedef {"independent_fed"|"accommodating_fed"|"treasury_directed"} MoneyCivic
 *
 * @typedef {Object} PolicyPackage
 * @property {OwnershipCivic} ownership
 * @property {PricesCivic} prices
 * @property {MoneyCivic} money
 * @property {number} labor_tax        // 0.10 .. 0.60
 * @property {number} corp_tax         // 0.05 .. 0.55
 * @property {number} consumption_tax  // 0.00 .. 0.30
 * @property {number} transfers        // 0.06 .. 0.24 (share of GDP)
 * @property {number} public_invest    // 0.02 .. 0.12 (share of GDP)
 * @property {number} tariff_rate      // 0.00 .. 0.60
 *
 * // Schedule maps turn index (0 = initial policy applied for Turn 0->1, k = policy change starting Turn k->k+1)
 * @typedef {Array<{ turn: number, policy: PolicyPackage }>} PolicySchedule
 *
 * @typedef {Object} ParamSpec
 * @property {number} value
 * @property {[number, number]} range
 * @property {"cited"|"calibrated"} basis
 * @property {string} unit
 * @property {string} label
 * @property {string} cite
 *
 * // Exact 8-channel log-decomposition: sum(values) === ln(Y_pol / Y_sq) within < 1e-12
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
 * @typedef {Object} PipelineItem
 * @property {string} id          // e.g. "onshoring", "soe_transition", "inflation_passthrough"
 * @property {string} label       // e.g. "Domestic onshoring"
 * @property {number} turnsLeft   // 0 = arriving now, >0 = turns remaining
 * @property {"positive"|"negative"|"mixed"} tone
 *
 * @typedef {Object} NationalTurnState
 * @property {number} turn                 // 0 .. horizon
 * @property {number} year                 // 2025 + turn
 * @property {number} gdp                  // real GDP (2025 USD)
 * @property {number} gdpPot               // real potential GDP (2025 USD)
 * @property {number} population
 * @property {number} employed
 * @property {number} unemployment         // 0..1
 * @property {number} hoursHat             // h_t / h_0
 * @property {number} gdpPerHourHat        // (Y_t / (L_t*h_t)) / base
 * @property {number} todayMed             // shortage-adjusted real median purchasing power index (1.0 at t=0)
 * @property {number} todayQ1              // shortage-adjusted bottom-quintile purchasing power index (1.0 at t=0)
 * @property {number} paperMed             // unadjusted paper median purchasing power index
 * @property {number} tomorrow             // forward prosperity index (1.0 at t=0)
 * @property {number} inflationMkt         // true market inflation rate (fraction)
 * @property {number} inflationOff         // official reported CPI inflation (fraction)
 * @property {number} inflationExp         // expected inflation (fraction)
 * @property {number} policyRate           // nominal central bank rate
 * @property {number} realRate10y          // real 10-year Treasury yield
 * @property {number} debtGdp              // public debt / nominal GDP
 * @property {number} deficitGdp           // fiscal deficit / nominal GDP (>0 = deficit)
 * @property {number} revenuesGdp
 * @property {number} outlaysGdp
 * @property {number} shortage             // S_t in [0, 1]
 * @property {number} repressedGap         // d_t in [0, 0.55]
 * @property {number} outputGap            // gap_t in [-0.15, +0.04]
 * @property {number} thetaSoe             // effective SOE share
 * @property {number} kpHat                // private capital hat
 * @property {number} kgHat                // public capital hat
 * @property {number} importsHat           // real imports hat
 * @property {number} exportsHat           // real exports hat
 * @property {Float64Array} sectorHats     // length 20, ordered by SECTOR_KEYS
 * @property {Float64Array} sectorGdp      // length 20, sums identically to gdp
 * @property {Float64Array} quintileToday  // length 5 (Q1..Q5)
 * @property {WaterfallChannels} waterfallVsSq  // exact log-diff vs Status Quo in same year
 * @property {WaterfallChannels} waterfallStep  // exact log-diff vs Turn t-1
 * @property {PipelineItem[]} pipeline
 * @property {string[]} drivers            // top 3 plain-language turn report lines
 *
 * @typedef {Object} Trajectory
 * @property {string} modelVersion         // "PARAMS_V1"
 * @property {string} presetId             // preset key or "custom"
 * @property {PolicySchedule} schedule
 * @property {number} horizon              // e.g. 10 or 20
 * @property {NationalTurnState[]} turns   // length horizon + 1 (active policy)
 * @property {NationalTurnState[]} sqTurns // length horizon + 1 (same-year Status Quo counterfactual)
 *
 * // Main entry point (web/js/sim/engine.js):
 * // run(baseline, schedule, { horizon = 10, presetId = "custom", params = PARAMS_V1 } = {}) → Trajectory
 *
 * // Published on app.state.simView while simulation is active (null when closed):
 * @typedef {Object} SimView
 * @property {number} rev                  // monotonic integer > 0, increments every turn/policy update
 * @property {number} turn                 // current displayed turn (0..horizon)
 * @property {number} year                 // 2025 + turn
 * @property {string} presetId
 * @property {PolicyPackage} policy
 * @property {NationalTurnState} nation
 * @property {NationalTurnState} sqNation
 * @property {(city: object) => ({ population: number, growth: number, gdp: number, gdpVsSq: number, shortage: number, yields: object } | null)} city
 * @property {(stateIdx: number) => ({ population: number, gdp: number, gdpVsSq: number, shortage: number } | null)} state
 * @property {(metric: "prosperity"|"shortage"|"trade_exposure") => (Array<number|null>)} cells // length world.grid.size (10530)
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

| Phase | Codename | Scope & Headline Deliverables |
|---|---|---|
| **v0.1 (MVP)** | *"One Nation, Six Regimes"* | Dynamic 20-sector national engine (8 balanced channels) + shift-share regional incidence + FAF5 trade tilt; 9 Civ IV controls + 6 presets; `Today`/`Tomorrow` + `Bottom 20%` + `GDP/hr` vs `Hours`; exact 8-bar waterfall + pipeline queue + 3-line turn report; 3 lenses (`Prosperity`, `Shortage`, `Trade Exposure`); banner projection + shortage pips overlay (`z=95`); read-only Model Book; upgraded 1600×900 Share Card + deterministic `#sim=` replay URL + Play 10 Years autoplay; full `node --test` + Python `macro_baseline` test suites. |
| **v0.2** | *"Depth & Polish"* | Domestic interstate/inter-metro migration; tweakable Model Book elasticity dials (flagged `"Custom Rules"` on share cards); per-turn Advisor one-liners (reusing `advisors/index.js` emblems/roles) + sim columns in Explorer (`data.js:addFields`); City View simulated projection; Shapley run-level policy attribution; scaled port glyphs by import volume; Labour Civic column; swipe-divider A/B map compare; Playwright browser E2E CI. |
| **v0.5** | *"Scenario Lab & Federalism"* | State-by-state policy packages (California vs. Texas vs. Florida experiments + interstate capital/labor migration); Housing & Land Civic column (with calibrated supply elasticity proxy); deterministic threshold crisis events (bond-market revolt, rationing queues); seeded external shocks (oil shock, pandemic, productivity boom); Alaska & Hawaii hex insets (ported cleanly in `geo.py`/`world.py`). |
| **v1.0** | *"Flagship Launch"* | Economist-reviewed parameter sign-off; custom landing page + static OG preview cards per preset for X links; curated scenario gallery; mobile/phone responsive HUD polish. |

**Explicit v0.1 Non-Goals:** Inter-state migration, wealth tax / top surtax, Labour & Housing civic columns, state-level federalism, random events, split-screen compare, Advisors/City View simulated projections, Alaska/Hawaii map insets, mobile phone HUD polish, Playwright/npm.

### 6.2 v0.1 Wave Execution Plan (Clean File Ownership)

| Wave | Mode | Workstreams & Owned Files | Gate to Advance |
|---|---|---|---|
| **Wave 0** | Serial (1 worker) | Apply the ~55 LOC core hooks across `api.js`, `main.js`, `banners.js`, `bannerFocus.js`, `lenses.js`, `share.js`, `ext/index.js` (stubbed/guarded so missing `econSim` is harmless). Confirm Explore mode zero regressions. | Existing `mp4.test.js` + `pipeline check` green; cold-load `#sim=test` preserved in browser; Explore mode byte-identical behavior with `simView = null`. |
| **Wave 1** | Parallel (3 workers) | **W1-Data:** `web/data/macro_baseline.json`, `pipeline/build/macro.py`, `tests/test_macro.py`.<br>**W1-Engine:** `web/js/sim/{params,presets,baseline,mechanisms,engine,codec,book}.js` + `tests/js/{sim,codec}.test.js`.<br>**W1-UI Shell:** `web/js/ext/econSim/{index,brand,session,hud,civics,waterfall}.js` + `web/css/econsim.css` wired against a mock `Trajectory`. | `py -m pipeline check` (0 FAIL), `py -m unittest tests/test_macro.py` green, `node --test tests/js/*.test.js` 100% green including all CBO, balance, Laffer, and `< 5 ms` perf assertions. |
| **Wave 2** | Parallel (3 workers) | **W2-Regional:** `web/js/sim/regional.js`, `web/js/ext/econSim/{projection,lenses}.js`, `tests/js/regional.test.js`.<br>**W2-Overlays & Integration:** `web/js/ext/econSim/overlays.js`, wire real `engine.js` + `regional.js` into `session.js`/`hud.js`/`civics.js`.<br>**W2-Share & Replay:** `web/js/ext/econSim/shareCard.js`, wire `#sim=` cold-load replay + autoplay pacing. | All unit/integration tests green; live browser smoke of all 6 presets, 3 lenses, City View/Advisors coexistence, `#sim=` cold-reload replay, and 1600×900 PNG download. |
| **Wave 3** | Verification & Polish | Calibration sanity pass; Model Book copy polish; **2 independent adversarial reviews** (Left-leaning macro skeptic checking Nordic/Demand/Public-Cap fairness + Trade economist checking FAF5/Tariff pass-through); `app.stats()` render timing benchmark; final branding pass in `brand.js` & `web/index.html`. | Zero blockers from red-team reviewers; static render & autoplay timing verified; clean `git diff v0.0-karpathy-baseline` audit. |

---

## 7. Open Decisions & Pre-Launch Checklist

1. **Product Name & Hosting URL (`web/js/ext/econSim/brand.js` + `web/index.html`):**  
   Choose final simulator title, short tagline, and hosting URL before sharing any PNGs or links on X so `karpathy.ai/usaciv` and *"atlas of the real economy"* never appear on simulation outputs. (v0.1 ships placeholder config isolated in `brand.js`.)
2. **Primary Literature Verification & External Economist Sign-Off (Pre-X Launch):**  
   Verify every `"basis": "cited"` entry in `PARAMS_V1` directly against its published table/page and budget one independent economist review prior to public X announcement.
3. **Optional Upstream Windows Test Fix (User-Gated):**  
   `pipeline/__main__.py:131` (`>=` vs `>` mtime check causing `tests/test_builders.py:test_staleness` to fail on Windows NTFS) and `uv.lock` regeneration from earlier `uv run` can be addressed in a dedicated housekeeping commit if the user approves touching baseline pipeline files.
