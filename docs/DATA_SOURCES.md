# GRIDEYE — Grid Infrastructure, DSO & Data Sources

This document explains **where every grid layer, cable, substation, power plant, wind farm, and DSO footprint on the Belgium dashboard comes from**, how each dataset was fetched or streamed, its license, and the clear boundary between **real public infrastructure data** and **simulated crisis scenarios**.

---

## 1. High-Voltage Transmission Grid (`380 kV`, `220 kV`, and HVDC Interconnectors)

- **Source:** GridKit extract of the **ENTSO-E Interactive Transmission System Map** (March 2022), via PyPSA-Eur
- **License:** CC BY 4.0 (© ENTSO-E / PyPSA-Eur contributors)
- **Bundled file:** `apps/engine/src/engine/grid/data/grid.json`
- **Served via:** `apps/web/app/api/grid/belgium/route.ts` (static JSON import — zero external runtime dependency)
- **What is extracted for Belgium (`country === "BE"`):**
  - **78 real AC transmission lines:** `52 × 380 kV` and `26 × 220 kV` (including `3` real `uc: true` under-construction corridors). Corrected 2026-12-10: the `2` "planned-maintenance" lines `#14839` and `#3714` were picked by hand and are active again; Elia's unavailability data (`ods203`) has no record for them. Since 2026-12-10 the real unavailabilities of `ods203` are on the map, in the layer "Outages" (the row "Outages" of the table in section 6). The operator of a line is `Elia`, or `Elia / RTE`, `Elia / TenneT`, `Elia / Sotel / Creos` when its other end is in France, the Netherlands or Luxembourg (by the country of its bus). The route gives ALEGrO `320 kV` DC and Nemo Link `400 kV` DC (the values of `ods203`).
  - **2 real HVDC subsea/underground interconnectors:**
    - **Nemo Link HVDC** (`#12727`, `92.7 km`, Herdersbrug BE ↔ Richborough GB, `1,000 MW`)
    - **ALEGrO HVDC** (`#14801`, `50.2 km`, Angleur/Lixhe BE ↔ Weisweiler DE, `1,000 MW`)
  - **59 real Belgian high-voltage buses:** `52` substations, `3` phase-shifting transformers, `3` offshore wind connection nodes, and `1` HVDC converter station (excluding `10` line-joint vertices).
- **Why this backbone is kept separate from OSM tiles:** Having stable numeric line IDs (e.g., `#5384` Drogenbos–Brussels SW, `#14011` Brussels W–SW, `#12727` Nemo Link, `#4639/#14278` Doel–Antwerp) allows our crisis simulations on the live map to highlight **exact real Belgian corridors** as stressed, tripped, overloaded, isolated, or rerouted in green.

---

## 2. Official Elia Substations & Interconnections (`ods121`)

- **Source:** **Elia Open Data Portal** — Dataset `ods121` (*Referential of the Belgian high-voltage substations and interconnections with their geographic location*)
- **Endpoint fetched:**
  ```
  https://opendata.elia.be/api/explore/v2.1/catalog/datasets/ods121/exports/json
  ```
- **License:** Elia Open Data Terms of Use (public TSO transparency dataset)
- **Stored file:** `apps/web/data/elia-substations-ods121.json` (**38 official Elia substations & border interconnections** with `assetid`, `assetname`, `assettype`, and WGS-84 `geo_point_2d` coordinates)
- **How it is merged:** In `apps/web/app/api/grid/belgium/route.ts`, `ods121` stations are deduplicated against GridKit Belgian buses (~2 km proximity filter) and merged into the `substations` GeoJSON feature collection with `source: "Elia Open Data ods121"`. Corrected 2026-12-10: `ods121` marks `11` rows "Fake point". `7` of them are points of a line of Elia's grid drawing (the id is a line code such as `COURC-GRAMM`, the place is a round number): they are not stations and are not on the map. The `4` others have the name of a real station (Verbrande Brug, Rodenhuize, Lint, Drogenbos) and stay. `ods121` has no voltage: each of its `27` rows "Stations" has `380 kV` records in `ods203`. The `7` stations outside Belgium have the operator of their country (RTE, TenneT, Amprion, National Grid), not Elia.

---

## 3. Sub-Transmission (`150 kV`, `70 kV`), DSO Distribution Cables (`<50 kV`), Wind Turbines & Solar Arrays

- **Source:** **OpenStreetMap** live power infrastructure rendered via **OpenInfraMap Mapbox Vector Tiles (MVT)**
- **Tile endpoint streamed directly by MapLibre GL (CORS `*`, `maxzoom: 17`):**
  ```
  https://openinframap.org/map/power/{z}/{x}/{y}.pbf
  ```
- **License:** ODbL 1.0 (© OpenStreetMap contributors / OpenInfraMap)
- **Why live vector tiles instead of Overpass bulk downloads:** Public Overpass API mirrors frequently throttle or return `502/504` on country-wide Belgian power queries, whereas OpenInfraMap serves pre-built, up-to-date OSM power vector tiles directly to the browser at 60 fps (`106 KB` per zoom-10 Brussels tile containing `443` power lines, `739` substations, and `984` individual wind/solar generators).
- **Exact vector `source-layer` mappings in `apps/web/components/map/belgium-grid-layers.tsx`:**

| Map Layer ID | MVT `source-layer` | Filter / Voltage Scope | Visual Style |
|---|---|---|---|
| `oim-sub-150` | `power_line` | `110 <= voltage < 200` (Elia `150 kV` sub-transmission, active) | Solid teal (`#0d9488`, zoom 6+) |
| `oim-sub-70` | `power_line` | `50 <= voltage < 110` (Elia / regional `70 kV` feeders, active) | Solid blue (`#0284c7`, zoom 7+) |
| `oim-dso-dist` | `power_line` | `voltage < 50` (Belgian DSO `36 / 15 / 11 kV` distribution cables, active) | Solid emerald (`#10b981`, zoom 9+) |
| `oim-inactive` | `power_line` | `construction == true` or `disused == true` | Dashed grey (`#7b8491`, zoom 7+) |
| `oim-wind-turbines` | `power_generator` | `source == "wind"` (individual Belgian onshore & offshore windmills) | Cyan dots (`#06b6d4`, zoom 7+) |
| `oim-solar-farms` | `power_generator` | `source == "solar"` (photovoltaic parks & arrays) | Amber dots (`#eab308`, zoom 8+) |
| `oim-substations` | `power_substation_point` | All TSO + DSO substations (`transmission` & `distribution`) | Crisp white/slate nodes (zoom 9+) |

- **Interactive inspection:** Every vector layer above is wired into MapLibre `interactiveLayerIds` (`apps/web/components/map/map-view.tsx`) so clicking any real `150 kV` line, `70 kV` feeder, DSO `<50 kV` cable, windmill, solar array, or substation reads its real OSM tags (`name`, `ref`, `operator`, `voltage`, `output`, `construction`, `disused`) into the bottom-left Asset Inspector card.

---

## 4. Belgian DSO Service Territories (`Fluvius`, `Sibelga`, `ORES`, `RESA`, `AIEG`)

- **Purpose:** Give TSO operators and executives immediate geographic context on which Distribution System Operator sits downstream of each Elia substation.
- **How locations & territories are represented:**
  - **Regional service polygons & badges** (`dsoZones` in `apps/web/app/api/grid/belgium/route.ts`): Simplified regional boundary polygons covering Belgium's 5 major electricity DSOs — **Fluvius** (Flanders, `36/15/10/0.4 kV`, ~3.6M connections), **Sibelga** (Brussels-Capital, `36/11/0.4 kV`, ~720k connections), **ORES** (Wallonia, `15/11/0.4 kV`, ~1.35M connections), **RESA** (Liège Province, `15/6.3/0.4 kV`, ~450k connections), and **AIEG** (Andenne/Huy, `15/0.4 kV`, ~28k connections).
  - **Actual DSO cables & distribution substations inside those territories:** Streamed live from OpenStreetMap via `oim-dso-dist` (`voltage < 50 kV`) and `oim-substations` (above).
  - **Additional open DSO API verified during research:** Fluvius Open Data (`https://opendata.fluvius.be/api/explore/v2.1/catalog/datasets`) exposes public municipal datasets for decentralized production (`1_20-lijst-van-decentrale-productie-installaties-gekoppeld-aan-het-distributiene`), DSO battery storage (`1_22-energieopslagsystemen-gekoppeld-op-distributienet`), and DSO operator per municipality (`1_23-dnb-per-gemeente-en-per-sector`), ready for future backend ingestion.

---

## 5. Belgian Power Plants, Nuclear Reactors, Offshore Wind & Grid BESS

- **Base registry:** JRC / Open Power System Data (OPSD) bundled in `apps/engine/src/engine/grid/data/power_plants.json` (`27` Belgian units: Doel, Tihange, Coo pumped-storage hydro, Plate Taille, Drogenbos TGV, Herdersbrug, Amercoeur, T-Power Beringen, Marcinelle, Ringvaart, Saint-Ghislain, Zelzate, Rodenhuize, Awirs, Kristal Solar, Northwind, Thorntonbank C-Power, Belwind, Estinnes Wind, etc.).
- **2026 Belgian Fleet Reconciliation (`SUPPLEMENTAL_BE_PLANTS_2026` in `apps/web/app/api/grid/belgium/route.ts`):**
  - Because the base JRC extract dates to 2022, we reconciled it with verified public Belgian asset coordinates & capacities:
    - **Active Belgian North Sea Offshore Wind Farms added:** **SeaMade** (`487 MW`), **Norther** (`370 MW`), **Rentel** (`309 MW`), **Northwester 2** (`219 MW`), **Nobelwind** (`165 MW`), plus **Princess Elisabeth Energy Island** (`3.5 GW` HVDC hub, marked `under_construction`).
    - **Nuclear 2025/2026 status updated:** **Doel 4** (`1,039 MW`) and **Tihange 3** (`1,038 MW`) marked `active` (10-year extension to 2035); **Tihange 1N** and **Langerlo 1** (retired coal) marked `decommissioning` (visually muted grey).
    - **New CRM CCGT & Grid-Scale BESS added:** **Flémalle CCGT** (`875 MW`, active), **Ruien BESS** (`25 MW / 100 MWh`, active), and **Bastogne BESS** (EStor-Lux, `10 MW / 20 MWh`, active). Corrected 2026-12-10: the Vilvoorde CCGT is removed (its permit was refused and it was not built), and the Bastogne battery had the wrong size (`50 MW / 200 MWh`).

---

## 6. Provenance Boundary: Real Data vs. Simulated Scenarios

Per `CLAUDE.md` provenance rules, **real infrastructure** and **simulated events** are strictly separated and labelled:

| Layer / Feature | Data Origin | UI Label |
|---|---|---|
| Elia `380 / 220 kV` lines, HVDC links, GridKit & `ods121` substations | **Real public reference data** (ENTSO-E / Elia Open Data) | Real asset metadata & source shown on click |
| `150 / 70 kV` lines, DSO `<50 kV` cables, windmills, solar arrays, OSM substations | **Real public crowdsourced geospatial data** (OSM / OpenInfraMap) | `OpenStreetMap / OpenInfraMap` shown on click |
| Belgian Value of Lost Load (VoLL `€16,033 / MWh`) | **Official EU regulatory reference** (Commission Decision (EU) 2022/639) | Used for hourly VoLL exposure calculations |
| Scenarios of the live map (the stored engine runs of the Scenario Builder): line loading %, new overloads, load cut off, cost for Elia, ranked actions | **Model output** of the engine, on real Belgian line IDs | Tagged as model output in the scenario panel of the map. The 3 crisis simulations with their synthetic posts (Drogenbos, Nemo Link, winter icing at Doel) are removed (user request, 2026-12-10) |
| Outages (the layer "Outages": rings and dashed lines) | **Real public reference data**, two snapshots: ENTSO-E Transparency Platform for DE, FR and NL (10 Dec 2026), and Elia Open Data `ods203` for the Belgian `380 / 220 kV` lines, tie lines and phase-shifting transformers (9 Dec 2026; `data/reference/elia_grid_unavailabilities_ods203.json`, 1,778 notices). The place of an outage comes from the names (`outage-match-v2`), so 32 of the 87 Belgian grid elements have no place | The panel of an outage and the tooltip of the legend row name the source and say "snapshot of ..., not live" |
| Media Sources console (`/administration/media-sources`) | **Removed** (user request, 2026-12-10): its connectors, post counts and threat list were typed in the code | The real sources are the rows of the table `source` |
