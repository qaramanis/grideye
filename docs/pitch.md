# GRIDEYE — Pitch Guide & Complete Evaluation Parameter Specification

> **Event:** Elia Group Challenge 2 — *Security Risk Intelligence*, UltraHack Grid Infrastructure AI Hackathon (Brussels, 9–11 Dec 2026)  
> **Scope:** Elia (Belgium), 50Hertz (North-East Germany), and Connected Central European Transmission Grids  
> **Repository State Verified Against:** `develop` (`engine-0.6.0`, `grid-layers-v2`, `taxonomy-v1`, `sop-v1`, `zonal-pypsa-v1`, `weather-drive-v1`, `wx-forecast-v1`, `delay-v1`, `delay-cost-v1`)

---

## 1. Executive Pitch Positioning

**One-Sentence Pitch:**
> **GRIDEYE** turns fragmented multilingual news, public records, ensemble weather forecasts, and open European grid data into verified, SOP-routed, and euro-quantified decisions across **Elia (Belgium)**, **50Hertz (Germany)**, and **9 connected European grids** — with **zero LLM arithmetic**, **zero invented probabilities**, and full source provenance on every input.

### Why GRIDEYE Stands Out
1. **End-to-End Decision Loop (Not Just News Alerts):** Most monitoring tools stop at a red badge or generic LLM summary. GRIDEYE links verified external signals spatially to transmission lines, substations, HVDC interconnectors, and CAPEX projects, runs real power-flow and live PyPSA zonal market physics, computes deterministic schedule delay (`P10/P50/P90`) and financial exposure (`NPV`, `IRR`, exact discounted-PV `BCR`), matches the **44-rule SOP rulebook**, and exports a **2-page Elia-branded PDF incident/scenario report**.
2. **Elia Group + Connected Europe Scope:** Covers Elia's Belgian grid (`380/220 kV`, `150/70 kV`, DSOs), highlights **50Hertz Transmission (Elia Group DE)** (`217` lines, `124` substations, control-area boundary), and places all **9 connected European neighbours** (`NL, FR, LU, DE, DK, PL, CZ, AT, CH` + `21` named HVDC interconnectors) in a lighter, non-distracting visual hierarchy.
3. **Regulated-TSO Epistemic Rigor:** Built for scrutiny by **CREG**, **BNetzA**, executive committees, and critical-infrastructure CISOs:
   - Syndicated copies and social posts **never corroborate** an event.
   - Permit stages stay strictly separate from regulatory/legal stages.
   - Direct project CAPEX, electricity system costs, and socioeconomic VoLL (`€16,033/MWh`) are strictly separated with zero double-counting.
   - Human operators stay in the loop; GRIDEYE complements rather than replaces operational control systems.

---

## 2. Master Evaluation Parameter Summary

Every incoming signal from external sources passes through **6 deterministic evaluation layers** comprising **100+ explicitly typed parameters, enums, rules, and physical/financial inputs**:

| Evaluation Layer | Primary Module(s) | Key Parameter & Rule Count | Purpose |
|---|---|---:|---|
| **1. Sources, Adapters & Provenance** | `packages/shared/src/sources.ts`, `packages/db/src/seeds/sources.ts`, `data/reference/` | **28** seeded sources · **11** ingestion/provenance parameters · **29** reference calibration files | Controlled, licence-compliant, rate-limited collection across 4 languages (`EN/NL/FR/DE`) |
| **2. Filtering, Dedupe & Evidence Scoring** | `packages/shared/src/enums.ts`, `taxonomy.ts`, `taxonomy-patterns.ts`, `apps/worker/src/enrich/` | **11** weighted risk categories · **6** event kinds · **4** action levels · **4** evidence states · **6** permit + **4** legal stages · **5** spatial radii | Eliminates >90% noise before LLM; prevents rumor/syndication false positives |
| **3. Connected Infrastructure Exposure** | `apps/web/scripts/build-grid-layers.mjs`, `apps/web/public/grid/`, PostGIS | **2,015** EU lines (**217** 50Hertz) · **1,300** substations (**124** 50Hertz) · **21** HVDC links · **560** plants · **148** TYNDP projects | Maps asset, corridor, HQ distance, and cross-border TSO exposure |
| **4. SOP Rulebook & Escalation** | `apps/engine/src/engine/report/sop.py`, `data/sop_rules.json` (`sop-v1`) | **5** routing inputs → **44** SOP rules across **13** threat domains → **4** escalation levels (**19** fields/rule) | Turns verified threat context into structured Watch/Prepare/Act/Emergency actions & 2-page PDFs |
| **5. Grid Physics, Weather & Market** | `apps/engine/src/engine/grid/`, `apps/api/app/risk/weather_forecast.py` (`engine-0.6.0`) | **8** ensemble weather hazards (**3** NWP models, **5** countries) · **5** critical outage outputs · **9** PyPSA zonal case inputs + hourly weather | Quantifies N-1 overloads, frequency nadir/RoCoF, unserved MWh range, TSO redispatch & hourly prices |
| **6. Schedule Delay & Financial Impact** | `apps/engine/src/engine/delay.py`, `finance.py`, `financial_analysis/` | **7** delay inputs (`2,000`-run Monte Carlo) · **18** scenario finance inputs · **42** unified `ProjectInputs` across **9** valuation endpoints · **9** provenance fields/input | Translates physical/permit/supply shocks into auditable `€M` CAPEX, NPV, IRR, BCR & VoLL |

---

## 3. Detailed Parameter Specification (Layer by Layer)

### Layer 1 — Data Sources, Adapters & Provenance (`28` Seeded Sources · `11` Core Parameters)

#### 1.1 Seeded Public Sources (`packages/db/src/seeds/sources.ts`)
- **Official TSOs & Grid Operators (4):** Elia press releases, Elia Group press releases, 50Hertz news, Amprion press releases.
- **Energy Regulators & Institutions (7):** CREG (Belgium federal), VREG (Flanders), CWaPE (Wallonia), BRUGEL (Brussels), ACER news, European Commission DG Energy (news & publications).
- **Open Grid, Market, Procurement & Public-Order Data (7):** Elia Open Data (`ods001`, `ods026`, `ods121`, `ods134`, `ods203`), ENTSO-E Transparency Platform, EU TED v3 (`857` HV cable/transformer/switchgear notices), `netzausbau.de` (BBPlG/EnLAG German grid projects), Berlin Police registered assemblies, Meteoalarm Belgium, Meteoalarm Germany.
- **News & Energy Trade Press (8):** The Brussels Times (news sitemap), VRT NWS, rbb24, POLITICO Europe, Clean Energy Wire, pv magazine, Energy-Storage.news, offshoreWIND.biz *(disabled where HTTP 429/terms restrict access)*.
- **Non-Corroborating Social Chatter (2):** Reddit (`social: true`, community-level only, no personal usernames), X (`social: true`, kept off without valid API credentials).

#### 1.2 Reference Calibration & Open Datasets (`29` Files in `data/reference/`, all documented in `LICENCES.md`)
- **Topology & Fleet:** `pypsa_osm_be_de_buses/lines/links/transformers/converters.csv`, `wri_power_plants_cwe.csv`, `elia_grid_stations_ods121.json`, `elia_grid_unavailabilities_ods203.json`, `geonames_cwe_gazetteer.csv`.
- **Market, Congestion & Gas:** `be_day_ahead_asof_2026-12-09.csv`, `elia_congestion_asof_2026-12-09.csv`, `jao_core_maxNetPos_2026-11-07_2026-12-06.csv`, `entsog_fluxys_be_physical_flow_2026-09-01_2026-12-06.csv`, `market_observations_de_gb_fr_nl_2026-11-24_2026-12-13.csv`, `entsoe_outages_de_fr_nl_2026-12-10.csv`.
- **Macro, Commodities & Procurement:** `ted_grid_equipment_notices_2026.csv` (`857` notices), `commodities_eur_panel_5y.csv`, `grid_commodities_summary.csv`, `ecb_macro_asof_2026-12-09.csv`, `eurostat_economic_asof_2026-12-09.csv`, `financial/benchmarks.csv`, `financial/mock_project_assumptions.json`.
- **Historical Weather & Public Assemblies:** `historical_weather_grid_events_summary.csv` (`9` real 2021–2025 European grid-impact weather events + 7-year ERA5 return rates), `meteoalarm_be_de_snapshot.json`, `berlin_assemblies_snapshot.json`.

#### 1.3 Source Registry & Ingestion Parameters (`11` fields)
| Parameter | Values / Type | Role |
|---|---|---|
| `kind` | `api`, `rss`, `sitemap`, `html`, `gdelt` (`5`) | Ingestion protocol classification |
| `adapter` | `rss`, `gdelt`, `gdelt_gkg`, `html_listing`, `news_sitemap`, `none` (`6`) | Parser implementation |
| `reliabilityTier` | `1` (official/TSO/regulator), `2` (established media/trade press), `3` (aggregator/unknown) | Drives corroboration & reclassification |
| `social` | `boolean` | Hard rule: `true` means source can **never** corroborate an event |
| `language` | `en`, `nl`, `fr`, `de` (`4`) | Multilingual pre-filter & Daily Brief localization |
| `data_origin` | `live`, `reference`, `model`, `synthetic` (`4`) | Explicit UI & API provenance badge on every record |
| `licence` / `robots_txt` | Text + compliance flag | Legal compliance & TDM audit trail |
| `rateLimitGroup` & `minGapMs` | String + integer ms | Shared polite per-host BullMQ rate limiter |
| `lookbackHours` & `maxItems` | `1–2160 h`, `1–500` items | Bounded ingestion windows |
| `content_hash` & `expires_at` | SHA-256 + timestamp | Idempotent deduplication & raw-text retention limit |

---

### Layer 2 — Pre-Filtering, Deduplication, Classification & Evidence Scoring

Every ingested article passes through a strict 7-stage `enrich` pipeline before creating or updating an `event`:

1. **Rule Pre-Filter (`prefilter.ts`, zero LLM tokens):** Requires an energy/grid keyword, grid incident term, tracked project/site alias, or official energy source across `499` lines of multilingual `EN/NL/FR/DE` regex patterns (`taxonomy-patterns.ts`). Non-energy items are marked `skipped` with reason.
2. **Local Embeddings (`ollama/voyage-4-nano`, zero token cost):** Generates `1024`-dimensional vector stored in PostgreSQL `pgvector` (`HNSW` index).
3. **MinHash Syndication Check & HNSW Time-Window Clustering:** Marks wire/syndicated copies so copied articles count as **1** source; clusters near-duplicates without $O(n^2)$ all-pairs comparison.
4. **Structured LLM Classification (Claude API, prompt-versioned & cached in `llm_result`):** Runs only once per representative event (or when a Tier-1 source joins). Extracts structured JSON fields — **never performs arithmetic or invents probabilities**.
5. **Relevance Gate (`gate-v1`):** Keeps an event `active` only if it concerns the electricity system, is not `background`, and meets `EVENT_MIN_RELEVANCE` (default `2`).
6. **Story Merge (`merge-v1`):** Distinguishes *"same story"* from *"same topic"* among HNSW neighbours, merging articles into a single canonical event (`merged_into_id`).
7. **Evidence Recalculation (`evidence-v1`):** Computes verification status strictly from non-syndicated, non-social independent sources.

#### 2.1 Weighted Risk Taxonomy (`taxonomy-v1` — `11` Categories)
| # | Category Key | Weight (`1–5`) | Definition |
|---:|---|---:|---|
| 1 | `sabotage_physical` | **5** | Sabotage, arson, explosives, vandalism, intrusion, or metal theft at grid sites |
| 2 | `permit_legal` | **4** | Permit decisions, appeals, suspensions, or annulments by councils and courts |
| 3 | `cyber_hybrid` | **4** | Drones over sites, espionage, subsea cable damage, GPS jamming, hybrid/cyber threats |
| 4 | `environment` | **3** | Protected species/habitats, Natura 2000, archaeology, nitrogen rules stopping works |
| 5 | `weather_climate` | **3** | Storms, floods, heat, lightning, icing, and wildfire damaging assets or halting works |
| 6 | `contractor_supply` | **3** | Contractor insolvency, strikes, HV equipment shortages, or late deliveries |
| 7 | `cost_schedule` | **3** | Reported CAPEX overruns, schedule slips, or postponements |
| 8 | `geopolitics_trade` | **3** | Sanctions, tariffs, export controls, or conflicts impacting materials/routes |
| 9 | `regulation_policy` | **3** | Laws, regulator decisions, or energy policy altering project scope, timing, or cost |
| 10 | `protest_public_order` | **3** | Demonstrations, blockades, and assemblies near Elia Group sites or grid assets |
| 11 | `opposition` | **2** | Petitions, local resident groups, or municipal objections |

#### 2.2 Discrete Classification & Status Enums
- **Event Status (`4`):** `candidate`, `active`, `dismissed`, `merged`.
- **Event Kind (`6`):** `incident`, `threat`, `decision`, `project_update`, `market_supply`, `background`.
- **Action / Relevance Level (`4`):** `3` (*Act now*), `2` (*Prepare*), `1` (*Context*), `0` (*Not energy*).
- **Status / Gate Reasons (`7`):** `act_now`, `prepare`, `not_energy`, `background`, `low_significance`, `classification_declined`, `same_story`.
- **Evidence Status (`4`):** `confirmed`, `corroborated`, `unverified`, `disputed`.
- **Permit Stages (`6`, construction/project permitting):** `annulled`, `suspended`, `appeal_filed`, `appeal_rejected`, `permit_granted`, `public_inquiry`.
- **Legal Stages (`4`, kept separate from permits):** `draft_proposal`, `consultation`, `adopted`, `in_force`.
- **Spatial Precision Radii (`5`, `event-radius-v1`):** `street` (`2 km`), `exact` (`3 km`), `city` (`10 km`), `region` (`40 km`), `country` (`120 km`).

---

### Layer 3 — Connected European & 50Hertz Infrastructure Exposure (`grid-layers-v2`)

Spatial matching uses **PostGIS** (name/alias match, straight-line distance to **Elia HQ Brussels** and **50Hertz HQ Berlin**, corridor buffer, and project dependency channels) overlaid on the static European grid topology (`apps/web/public/grid/*.geojson`, built from PyPSA-Eur OSM `ODbL`, `powerplantmatching`, and Elia ODS data):

| Layer / Scope | Asset Counts | Visual & Operator Treatment |
|---|---:|---|
| **Elia Belgium (Core TSO)** | Full `380/220 kV`, `150/70 kV` sub-TSO, `<50 kV` DSOs (`Fluvius/ORES/RESA/Sibelga`), Belgian substations & plants | Primary blue/teal layers + full asset inspector |
| **50Hertz Transmission (Elia Group DE)** | **217** HV lines · **124** substations · 7-state control area (`Berlin, Brandenburg, MV, Saxony, Saxony-Anhalt, Thuringia, Hamburg`) | Highlighted in Elia orange (`#ea580c`/`#f97316`) + subtle zone outline |
| **Elia Group HVDC Interconnectors** | **3** flagship links: `Nemo Link (BE–GB)`, `ALEGrO (BE–DE)`, `Kontek (50Hertz DE–DK)` | Prominent dashed violet (`#6d28d9`, opacity `0.88`) |
| **Connected Partner EU Grids** | **1,798** lines (`220–380 kV`) · **1,176** substations · **18** partner HVDC links (`BritNed`, `NorNed`, `COBRAcable`, `NordLink`, `Viking Link`, `Baltic Cable`, `SwePol`, `Skagerrak`, `Konti-Skan`, `Great Belt`, `IFA`, `IFA2`, `ElecLink`, `INELFE`, `SACOI`) | Intentionally lighter & non-distracting (`opacity 0.18–0.32`) with real TSO labels (`TenneT NL`, `RTE`, `Creos`, `Energinet`, `PSE`, `ČEPS`, `APG`, `Swissgrid`, `DE TSO`) |
| **European Fleet & Planned Projects** | **560** power plants (8 fuel types) · **148** TYNDP transmission projects | Fuel-coded markers + close-up dashed project corridors |

---

### Layer 4 — SOP Rulebook, Escalation & Automated PDF Reporting (`sop-v1`, `incident-report-v1`, `scenario-report-v1`)

Built from `GridEye_SOP_Rulebook.xlsx` into structured JSON (`apps/engine/src/engine/report/data/sop_rules.json`):
- **5 Input Routing Dimensions:** `threat_type`, `time_bands` (time-to-event horizon), `likelihood_band`, `ics` / `severity_raw`, and `validation` (evidence status).
- **4 Escalation Levels:** `Watch` (monitor/noise) → `Prepare` (map/readiness) → `Act` (alert pop-up/mitigation) → `Emergency` (immediate escalation).
- **44 Structured SOP Rules across 13 Threat Domains:**
  - Extreme weather (`6`), Sabotage / arson (`5`), Copper / metal theft (`4`), Protests / blockades / legal (`4`), Drones (`4`), State / hybrid incl. subsea (`4`), Insider (`3`), Terrorism (`3`), Accidents / dig-ins / equipment failure (`3`), Cascading events (`3`), Supply chain (`2`), Space weather (`2`), Cyber — explicitly marked out of hackathon scope (`1`).
- **19 Structured Fields per SOP Rule:** `id`, `threat_type`, `situation`, `time_raw`, `time_bands`, `likelihood_raw`, `likelihood_band`, `severity_raw`, `ics`, `validation_raw`, `validation`, `level`, `who`, `immediate_actions`, `physical_measures`, `grid_actions`, `steps`, `stand_down`, `source`.
- **Automated Deliverables:** 2-page Elia-branded PDF report (`Montserrat`, affected nearby critical substations via `affected-v1`, matched SOP actions, escalation level, and full source citations) with Preview & Download on every alert and scenario.

---

### Layer 5 — Grid Physics, Ensemble Weather & Live PyPSA Zonal Simulation (`engine-0.6.0`)

#### 5.1 Daily Extreme-Weather Ensemble Forecast (`wx-forecast-v1`)
- **8 Hazards Tracked:** Windstorms, line icing, severe cold, extreme heat, wildfire weather, heavy wet snow, extreme rainfall, river floods.
- **3 Ensemble NWP Sources:** `ECMWF ENS`, `DWD ICON-EPS`, and `GloFAS` (river discharge).
- **5 Countries:** `BE`, `NL`, `DE` (incl. 50Hertz), `FR`, `DK`.
- **Disagreement Filter:** Ensembles that disagree are routed to noise; hazards exceeding SOP thresholds surface automatically on the map or trigger pop-up alerts.

#### 5.2 Outage & Load-Flow Physics (`dcflow-gridkit-v3`, `redispatch-v2`, `engine-0.6.0`)
- **5 Critical Engine Outputs:**
  1. **Frequency Dynamics (15-min swing equation):** RoCoF, frequency nadir, quasi-steady frequency after `3,000 MW` FCR reference incident, and aFRR recovery.
  2. **Unserved Load Range (`MWh`):** Lower and upper bounds with vs. without `150/70 kV` backfeed recovery (within `30 km` radius).
  3. **Redispatch by TSO:** Least-cost market dispatch followed by thermal-rating redispatch broken down by TSO area.
  4. **N-1 Watch Lines:** Lines above `70%` loading / new thermal overloads passing materiality filter (`≥105%`, `+5 percentage points`, `+10 MW`), with winter thermal ratings for cold cases.
  5. **Interconnector & Plant Outages:** Direct outage modelling by name (e.g., `Nemo Link`, `ALEGrO`, `BritNed`, `NorNed`, `NordLink`, `Kontek`, or named power plants) on the 2026 retired-nuclear fleet.
- **Measured-Hour Validation:** Validated on 8 days of measured European border flows — **0** lines left overloaded after redispatch, **80%** border-flow direction match, and median German redispatch of `1.1–3.8 GW` (aligning with BNetzA's `~3.4 GW` 2025 average).

#### 5.3 Live Weather-Driven PyPSA Zonal Model (`zonal-pypsa-v1` + `weather-drive-v1`)
- Solves live **PyPSA** unit-commitment dispatch (`HiGHS` solver) across **5 bidding zones** (`BE, DE, NL, FR, GB`).
- **9 Case Input Parameters (`ZonalCaseInput`):** `availability_factors`, `co2_eur_t`, `conditions`, `demand_factor`, `extra_loads`, `gas_price_factor`, `generation_trip`, `interconnectors_out`, `plants_out`.
- **Hourly Weather Drive (`weather-drive-v1`):** Live Open-Meteo hourly `temperature` (drives load), `wind speed` (drives wind output), and `solar irradiance` (drives PV output) across `BE, DE, NL, FR`, producing hour-by-hour baseline vs. risk wholesale prices.

---

### Layer 6 — Deterministic Schedule Delay & Financial Valuation Engine (`42` Unified Inputs)

All calculations run in strictly typed, unit-tested Python (`FastAPI` + `Pydantic v2` + `mypy --strict`, `0%` LLM arithmetic):

#### 6.1 Schedule Delay Screening (`POST /v1/delay/estimate` — `7` Input Parameters)
- `project_key`, `project_kind` (`onshore_overhead`, `underground_cable`, `offshore_hub`, `substation`, `interconnector`), `permit_stage` (`6` stages), `permit_evidence_status` (`4` states), `risk_categories` (subset of `11` categories), `monte_carlo_samples` (default `2,000`), `monte_carlo_seed` (default `42`).
- **Outputs:** Deterministic base/stressed/severe schedule slip + fixed-seed triangular Monte Carlo `p10_months`, `p50_months`, `p90_months`, `mean_months`, and written driver rationales tagged `illustrative_screening_default`.

#### 6.2 Scenario Financial Comparison (`POST /v1/finance/compare` — `18` Input Parameters)
- **Project Baseline (8):** `project_kind`, `capex_m_eur`, `equipment_share_pct`, `construction_years`, `lifetime_years`, `discount_rate_pct`, `annual_revenue_m_eur`, `opex_m_eur_per_year`, `revenue_escalation_pct`.
- **Risk Shock (3):** `delay_months`, `delay_cost_m_eur_per_month`, `equipment_price_shock_pct`, `disruption_cost_m_eur`.
- **Mitigation & Portfolio Weights (6):** `mitigation_cost_m_eur`, `mitigation_delay_reduction_pct`, `mitigation_equip_reduction_pct`, `weight_origin`, `weighted_cases` (`6` fields per case; API enforces $\sum w_i = 1.0$ with HTTP 422 rejection otherwise).
- **Outputs:** Side-by-side **Baseline vs. Unmitigated vs. Mitigated** CAPEX waterfall, `NPV`, bisection `IRR`, payback years, exact discounted present-value mitigation cost (`pv_mitigation_cost_m_eur`), exact `BCR` (guaranteed $\text{BCR} > 1.0 \iff \text{net NPV gain} > 0$), sensitivity tornado, and explicit-weight expected exposure $\sum w_i \cdot \Delta\text{NPV}_i$.

#### 6.3 Full Modular Financial Analysis Suite (`/v1/financial-analysis/*` — `42` `ProjectInputs` across `9` Endpoints)
| Endpoint | Inputs | What It Evaluates |
|---|---:|---|
| `/v1/financial-analysis/capex` | 4 | Approved vs. actual, remaining, and incremental CAPEX overrun |
| `/v1/financial-analysis/deferred-benefits` | 5 | Present value of delayed commissioning benefits |
| `/v1/financial-analysis/funding` | 2 | Debt vs. equity financing split of additional expenditure |
| `/v1/financial-analysis/interest-exposure` | 10 | Fixed/floating debt & new borrowing rate shock exposure |
| `/v1/financial-analysis/mitigation` | 5 | Unmitigated vs. residual loss and mitigation ROI |
| `/v1/financial-analysis/risk-exposure` | 2 | Multi-scenario weighted loss aggregation |
| `/v1/financial-analysis/system-impact` | 4 | System dispatch cost delta + socioeconomic VoLL (**€16,033/MWh**, Belgium EU 2022/639), strictly separated from company CAPEX |
| `/v1/financial-analysis/valuation` | 23 | Full project financial/economic perspective NPV & escalation valuation |
| `/v1/financial-analysis/cost-of-disruption` | 8 | Integrated disruption valuation with sensitivity options |

Every input parameter carries a **9-field `InputProvenance` record**: `name`, `value`, `unit`, `origin`, `source`, `source_url`, `observation_period`, `retrieved_at`, `limitation`.

---

## 4. Six Reusable Risk Scenario Domains

Aligned with Challenge 2 (*Grid Assets*, *Construction Projects*, *Future Infrastructure Planning*) and mentor feedback (explicitly keeping cyber threat modelling out of primary scope):

1. **Physical Sabotage & Direct Security (`sabotage_physical`):** Cannes/Nice HV arson (2025), Brandenburg pylon attack in 50Hertz area (2024) → proximity alert, `dcflow-gridkit-v3` backfeed N-1, Belgian VoLL & 2-page SOP PDF.
2. **Indirect & Maritime Hybrid Threats (`hybrid / third-party`):** Estlink 2 HVDC anchor drag (`650 MW`, `~€50–60M` repair), adjacent facility alerts → `Nemo Link`, `ALEGrO`, `Kontek`, `Princess Elisabeth Island`, `Nautilus`, `TritonLink` → live PyPSA market shock & repair/mitigation BCR.
3. **Demonstrations, Protests & Local Opposition (`opposition / protest_public_order`):** Berlin/Dresden/Brussels registered assemblies & corridor objections → 7-day demonstration agenda near Elia HQ & 50Hertz HQ + pre-FID siting risk.
4. **Permitting, Legal Appeals & Environment (`permit_legal / environment`):** SuedLink / SuedOstLink (50Hertz) multi-year court & Natura 2000 holds → `Ventilus (Gezelle)`, `Boucle du Hainaut`, `SuedOstLink` → 6-stage permit ladder → Monte Carlo `P10/P50/P90` delay & CAPEX.
5. **Supply-Chain Bottlenecks & CAPEX Shocks (`contractor_supply / cost_schedule`):** Competing EU utility capacity lockups verified in **857 real 2026 EU TED HV tenders** → `+15–30%` HVDC cable/transformer escalation vs. upfront mitigation BCR.
6. **Extreme Weather & Cross-Border Grid Cascades (`weather_climate / grid_incident`):** 2021 Meuse floods (`61.4 mm/24 h`), Storms Eunice/Poly/Ciarán (`127 km/h`), 2022–2025 Dunkelflaute (BE wind `0.8–1.2 MW`, DE-LU `€936/MWh`) & EU grid splits → 7-year empirical ERA5 base rates + live `wx-forecast-v1` ensembles + weather-driven PyPSA & N-1 cascade screening.
- **Cross-Cutting Verification Stress Test:** Conflicting, syndicated, and unverified social rumors are automatically isolated across all 6 domains before escalation.

---

## 5. Three-Minute Pitch Flow (180 Seconds)

| Segment | Time | Focus |
|---|---|---|
| **Slide 1 — Hook & Problem** | `0:00–0:20` (20 s) | Grid projects don't slip overnight; fragmented 4-language signals, 1–2 day manual triage, rumor fatigue, no link to assets or € decisions. |
| **Slide 2 — Solution & Architecture** | `0:20–0:40` (20 s) | 4-step loop: Ingest/Filter → Verify + 44-rule SOP + Connected EU/50Hertz Map → Live Grid Physics & PyPSA → Deterministic € Delay/BCR & 2-Page Elia PDF. |
| **Slide 3 — Recorded Demo Video** | `0:40–2:00` (80 s) | Full dashboard intro (`BE`, `Elia + 50Hz`, `Europe`) + **1 complete end-to-end scenario** (signal → verification & SOP → grid/PyPSA simulation → `P10/P50/P90` & BCR → Elia PDF & cited Q&A). |
| **Slide 4 — € Value & TSO Governance** | `2:00–2:20` (20 s) | Narmin's deterministic economics (`P10/P50/P90`, PV BCR, `€16,033/MWh` VoLL separated from CAPEX) + Muhammad's CISO/CREG trust pillars (zero LLM math, anti-rumor evidence gate, licence/provenance discipline, self-hosted Docker). |
| **Slide 5 — All 6 Reusable Scenarios** | `2:20–2:40` (20 s) | Show how one reusable engine scales across all 6 documented European risk domains + conflicting-intelligence isolation. |
| **Slide 6 — Full Tech Stack & Closing** | `2:40–3:00` (20 s) | Complete 7-container open stack (`Next.js 16`, `MapLibre`, `BullMQ/Redis`, `Postgres 18/PostGIS/pgvector`, `Ollama`, `Claude`, `FastAPI/PyPSA/HiGHS`) + pilot-ready closing line. |

---

## 6. Jury Q&A Bank (Short, Honest, Regulator-Ready Answers)

- **"Do you use LLMs to calculate risk probabilities or euro costs?"**  
  *No.* LLMs only classify, summarize, and assist with cited Q&A. Every schedule slip (`P10/P50/P90`), `NPV`, `IRR`, `BCR`, power flow, frequency nadir, and PyPSA dispatch runs in deterministic, strictly typed Python engines (`mypy --strict`, unit-tested). Expected exposure uses only explicit caller-supplied weights summing to `1.0` or documented 7-year empirical weather frequencies.
- **"How do you prevent false alarms from social media or repeated news articles?"**  
  Two hard code rules: MinHash detects syndicated copies so 10 reprints count as `1` source, and social channels carry `social: true` so they can **never** move an event to `confirmed` or `corroborated`. Actions are evidence-gated and human-approved.
- **"Why did you include 50Hertz and connected European grids?"**  
  Because Elia Group operates both **Elia (Belgium)** and **50Hertz (North-East Germany)**, and European grids are electrically coupled. Cross-border outages, subsea HVDC cuts (`Nemo Link`, `ALEGrO`, `Kontek`), and competing EU TSO equipment tenders directly impact Elia — so we highlight Elia + 50Hertz clearly while rendering partner EU grids lighter in the background.
- **"Can this be deployed securely inside a critical-infrastructure TSO?"**  
  Yes. It is a 100% self-hosted 7-container Docker stack with local embeddings (`voyage-4-nano`), sandboxed alerting by default, strict Dev/Test/Prod separation, explicit `data_origin` and licence tracking, zero paywall scraping, and zero connection to live SCADA/OT control systems.
- **"What are the current modelling limitations?"**  
  We state them explicitly in the UI and reports: steady-state DC load flow screens thermal overloads and swing-equation frequency response, while full dynamic EMT/RMS stability (voltage collapse or inter-area oscillations) remains the domain of dedicated operational engineering studies; SOP rules are clearly tagged `draft: starting assumptions` pending Elia/50Hertz approval; and project screening defaults are labelled `illustrative_screening_default` until calibrated with internal Elia CAPEX figures.
