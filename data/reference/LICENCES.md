# Reference & Calibration Data Licences (`T3.8`)

Every file committed under `data/reference/` is listed below with its upstream source, licence terms, commercial-use status, and required attribution text. Bulk raw downloads produced by `data/scripts/` stay local in gitignored `data/raw/`.

| File | Source | Licence / Terms | Commercial Use | Attribution |
|---|---|---|---|---|
| `historical_weather_grid_events_summary.csv` | Open-Meteo ERA5 Historical Archive + Energy-Charts (Fraunhofer ISE / ENTSO-E) | Open-Meteo Free Tier: CC BY 4.0 (**non-commercial hackathon prototype only**); Energy-Charts / Bundesnetzagentur SMARD: CC BY 4.0 | **Non-commercial** (swap Open-Meteo tier before commercial use) | "Weather data by Open-Meteo.com (ERA5, CC BY 4.0); power-market prices and generation via Energy-Charts (Fraunhofer ISE / ENTSO-E Transparency Platform)." |
| `grid_commodities_summary.csv` | Yahoo Finance public historical quotes + ECB/market FX | Yahoo Finance Terms of Service (**non-commercial research / hackathon prototype only**) | **Non-commercial** (replace with licensed feed before commercial use) | "Commodity series derived from Yahoo Finance historical quotes for non-commercial hackathon calibration only." |
| `commodities_eur_panel_5y.csv` | Yahoo Finance public historical quotes (converted to EUR; Grid Material Cost Index) | Yahoo Finance Terms of Service (**non-commercial research / hackathon prototype only**) | **Non-commercial** (replace with licensed feed before commercial use) | "5-year EUR commodity panel derived from Yahoo Finance historical quotes for non-commercial hackathon calibration only." |
| `ted_grid_equipment_notices_2026.csv` | EU Tenders Electronic Daily (TED) Search API v3 (CPV 31321000, 31170000, 31214000, 45231400; BEL, DEU, NLD, FRA) | Commission Decision 2011/833/EU (open reuse with attribution) | Permitted with attribution | "Source: Tenders Electronic Daily (TED), Publications Office of the European Union." |
| `jao_core_maxNetPos_2026-11-07_2026-12-06.csv` | JAO Core Flow-Based Publication Tool (`publicationtool.jao.eu`) | Public operational market transparency data (Core CCR TSOs) | Check JAO terms before commercial redistribution | "Source: Joint Allocation Office (JAO) Core Flow-Based Publication Tool." |
| `entsog_fluxys_be_physical_flow_2026-09-01_2026-12-06.csv` | ENTSOG Transparency Platform (`transparency.entsog.eu`, Fluxys Belgium `BE-TSO-0001`) | ENTSOG Transparency Platform public data terms | Permitted with attribution (check ENTSOG terms) | "Source: ENTSOG Transparency Platform (Fluxys Belgium operational data)." |

The [financial reference manifest](financial/MANIFEST.md) records the source, licence and attribution for each curated snapshot and benchmark in `data/reference/financial/`. Its [dataset-specific review](financial/MANIFEST.md#dataset-specific-redistribution-and-attribution) documents the verified terms and redistribution credits for Elia `ods074`, the five published ACER medians, and the Belgian day-ahead price series credited to Bundesnetzagentur | SMARD.de via Fraunhofer ISE Energy-Charts.

## Reproducible Bulk Downloaders (`data/scripts/`)

Run from `data/scripts/` to regenerate full local raw datasets into gitignored `data/raw/`:

- `download_belgium_neighbors_grid_data.py` — Elia Open Data (`Elia Open Data Licence`), RTE ODRÉ (`Licence Ouverte v2.0`), SMARD (`CC BY 4.0`), Energy-Charts (`CC BY 4.0`), NESO (`NESO Open Data Licence`), Elexon BMRS, JAO Core, ENTSOG, Open-Meteo (`CC BY 4.0`, non-commercial), EU TED v3.
- `download_historical_weather_grid_impacts.py` — 7-year daily ERA5 baseline (2020–2026, 6 CWE hubs) + hourly weather & CWE prices/generation for 9 documented extreme-weather grid events.
- `download_grid_commodities_data.py` — 5-year daily commodity futures & EUR Grid Material Cost Index (**non-commercial only**).
