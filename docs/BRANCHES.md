# Branches for the GridEye app

The GridEye app from `AntoniosTroullos/grideye` comes in as a stack of branches. Each branch starts from the one above it, so you can review one feature at a time. Review and merge them in this order.

| # | Branch | Starts from | What it adds |
|---|---|---|---|
| 1 | `feature/grideye-app` | `develop` | The whole GridEye app with its history: `apps/api` (FastAPI), `apps/grideye-web` (Next.js), `apps/sim` (PyPSA), data, Docker stack, GitHub workflows. Includes the daily threat brief, alert bot, case tracking, demonstration forecast, 7-day risk forecast and the global map. |
| 2 | `feature/event-alerts` | 1 | Event alerts: likelihood per event, routing by threshold, worst-case grid impact, cost per event and a report per team. Page `/event-alerts`. |
| 3 | `feature/workflow-focus` | 2 | Focuses the web app on the event-to-report workflow. Home becomes the workflow page, and 12 pages outside it are removed. The API is unchanged. |
| 4 | `feature/hazards` | 3 | Weather and grid hazards as events (icing table, storm, wildfire, heat, cascade), alert channel by severity and time left (call, WhatsApp, email), and an alert pop-up. |
| - | `migrate/grideye-troullos` | 4 | Integration branch: all of the above together. Never merged into `main` directly. |

## Features merged into `develop` after the move

Each feature has its own branch, cut from `develop` and merged into `develop` with a pull request. `main` is never touched.

| Branch | PR | What it adds | Where to look |
|---|---|---|---|
| `feature/grid-model-v2` | [#7](https://github.com/qaramanis/grideye/pull/7) | The grid model behind every outage scenario. The PyPSA-Eur OSM network replaces GridKit: full BE, NL, LU, DE, a reduced ring of neighbours and 21 HVDC links. The powerplantmatching plant list replaces WRI 2021. A least-cost redispatch optimiser (market dispatch, then redispatch within line ratings) runs on observed hours. Tenders and cyber items never become outages. Climate blockades and drone overflights make a plant or substation unavailable. | `apps/api/app/risk/redispatch.py`, `apps/api/scripts/build_grid_osm.py`, `apps/api/scripts/build_fleet.py`, `.github/workflows/grid-model.yml`, `apps/sim` (unit commitment) |
| `feature/outage-physics` | [#8](https://github.com/qaramanis/grideye/pull/8) | Physics on each outage result. Load cut off is given as a range, with and without back-feed from the 150/70 kV grid. The quasi-steady frequency after FCR is checked against the 3,000 MW reference incident. Lines above 70% of rating give an N-1 proxy. Adds interconnector trips (Nemo, BritNed, NorNed, NordLink, ALEGrO and others) and plant outages by name. Event alert reports use the optimiser for cost. A new workflow validates the model against 8 days of measured border flows. | `apps/api/app/risk/redispatch.py` (`physics`), `apps/api/app/risk/event_alerts.py`, `.github/workflows/grid-validation.yml`, `apps/api/app/infra/data/grid_validation_live.json` |
| `feature/grid-model-io` | see the PR | The contract for a time simulation. It adds the frequency over 15 minutes after a sudden loss (swing equation with FCR and aFRR: RoCoF, nadir, recovery) and an export of the full scenario state per hour (`POST /v1/risk/scenario/export`). The inputs, outputs and maths are in `docs/GRID_MODEL_IO.md`. | `apps/api/app/risk/dynamics.py`, `apps/api/app/risk/redispatch.py` (`export`), `docs/GRID_MODEL_IO.md` |
| `feature/incident-report-pdf` | see the PR | A 2-page incident report PDF for every event alert and scenario result, in the team template design, with Preview PDF and Download PDF in the app. The SOP rulebook (44 rules) becomes data: the API computes the escalation level (Watch, Prepare, Act, Emergency) and picks the SOP rule from threat type, time to event, likelihood, severity and validation. | `docs/INCIDENT_REPORTS.md`, `apps/api/app/reports/`, `apps/api/app/routers/reports.py`, `apps/grideye-web/src/components/incident-report.tsx` |
| `feature/incident-report-affected-assets` | see the PR | Incident report: an Affected assets section (`affected-v1`: how a fire, cyber attack, sabotage or weather threat spreads, with the nearby critical substations and their load in short bullets) and the Elia report look (Montserrat, orange section titles, dash bullets, slate table headers, thin grey lines; no tinted boxes, chips or SYNTHETIC tag). Reports stay on 2 pages. | `apps/api/app/reports/incident.py`, `apps/api/app/reports/pdf.py`, `apps/api/app/reports/fonts/`, `docs/INCIDENT_REPORTS.md` |
| `feature/reporting-workflow` | see the PR | A step-by-step guide to the reporting workflow: how the simulation output, the actions and the SOP rulebook become the incident report. The code is already in develop (PRs #12, #13, #15-#17); this branch adds only the guide. | `docs/REPORTING_WORKFLOW.md` |
| `feature/engine-grid-model-v2` | [#14](https://github.com/qaramanis/grideye/pull/14) | Deeper physics in the team engine (`apps/engine`), with the same output fields and the same GridKit IDs, so the map stories and the web keep working. The load flow becomes `dcflow-gridkit-v3`: the 2026 plant fleet (Doel 1-3, Tihange 1-2 and German nuclear closed), 2023-2024 capacity factors, merit-order dispatch with imports from neighbours, a load cap per substation, backfeed of cut-off load through the 150/70 kV network within 30 km, winter ratings for winter cases, a materiality rule for new overloads (105 %, +5 points, +10 MW) and the frequency nadir and RoCoF of a generation trip. | `apps/engine/src/engine/grid/physics.py`, `apps/engine/src/engine/grid/dcflow.py`, `apps/engine/src/engine/grid/plants.py` |
| `feature/live-simulation` | [#19](https://github.com/qaramanis/grideye/pull/19) | The real PyPSA model runs when someone makes a scenario. The engine solves a PyPSA zonal market model (`zonal-pypsa-v1`: BE, DE, NL, FR, GB; unit commitment; HiGHS) per request at `POST /v1/scenario/zonal` and `POST /v1/grid/zonal`. The team app starts it after each scenario run, stores it in `sim_run` (kind `grid_zonal`) and shows it in the scenario panel as "Market model (PyPSA)". The GridEye app dispatches its PyPSA workflow on `qaramanis/grideye`. The workflow schedules now cover 10-11 Dec. | `docs/LIVE_SIMULATION.md`, `apps/engine/src/engine/grid/zonal.py`, `apps/web/lib/server/scenarios.ts`, `apps/web/components/scenario-builder/scenario-panel.tsx` |
| `feature/weather-forecast-model` | [#20](https://github.com/qaramanis/grideye/pull/20) | The weather forecast drives the model over time. Before each PyPSA zonal run, the web fetches the hourly Open-Meteo forecast for BE, DE, NL and FR for the scenario's hours. The model then runs over those hours (`weather-drive-v1`): temperature moves the load, the wind speed gives the wind output and the sunshine gives the solar output. The scenario panel shows the hour-by-hour timeline (temperature, wind, solar, baseline and risk price). | `apps/engine/src/engine/grid/zonal.py`, `apps/web/lib/server/weather.ts`, `apps/web/components/scenario-builder/scenario-panel.tsx`, `docs/LIVE_SIMULATION.md` |
| `feature/dispatch-on-develop` | [#21](https://github.com/qaramanis/grideye/pull/21) | A queued PyPSA scenario run starts the `risk-requests.yml` workflow on `develop`, not `main` (`GITHUB_DISPATCH_REF` default). The workflow also runs once on a push to `develop` that changes it, so GitHub registers it for dispatch on `develop` and the queue is emptied. Needs `GITHUB_DISPATCH_TOKEN` on the `grideye-api` Vercel project. | `.github/workflows/risk-requests.yml`, `apps/api/app/core/settings.py`, `docs/LIVE_SIMULATION.md` |
| `feature/local-sim-runner` | [#22](https://github.com/qaramanis/grideye/pull/22) | Local Docker runs need no GitHub: in `docker-compose.yml` the API sets `SIM_LOCAL_WORKER=true` and tells the user that the `sim` container picks a queued PyPSA run up within a minute. Docs explain both local stacks. | `apps/api/app/routers/risk.py`, `docker-compose.yml`, `docs/LIVE_SIMULATION.md` |
| `feature/docker-sim-handoff` | [#23](https://github.com/qaramanis/grideye/pull/23) | Handoff for the local team stack (`compose.yaml`): rebuild the engine for PyPSA and HiGHS, check `/v1/scenario/zonal`, see the result in the scenario panel. | `docs/LIVE_SIMULATION.md` |

Try it with `POST /v1/risk/scenario/redispatch` and `{"disruption": "interconnector_outage", "interconnector": "Nemo", "duration_hours": 6}`, or with `substation_outage` / `bus_id`, `plant_outage` / `plant_name`, `line_outage` / `line_id`. The live check is at `GET /v1/risk/grid-model/validation`. Versions and formulas are in `docs/DATA_MODEL.md` (`grid-osm-v1`, `fleet-ppm-v1`, `redispatch-v2`, `backfeed-v1`, `elia-cost-v3`, `event-cost-v2`).

Last check on measured hours (2026-12-03 to 2026-12-10, 6 hours):
- No line is over its rating after redispatch.
- The modelled border flows have the measured direction 80% of the time.
- Germany needs 1.1 GW of redispatch in the median hour and 3.8 GW in the windiest one. Bundesnetzagentur's figure for 2025 is about 3.4 GW on average.
- The Belgian borders are the weakest fit: a mean error of 560 to 760 MW.

## Where things are

- `apps/api`: Python 3.12, FastAPI, SQLAlchemy, Alembic. Tests: `cd apps/api && .venv/bin/pytest -q`.
- `apps/grideye-web`: Next.js 16 with npm (not part of the pnpm workspace). `npm ci && npm run typecheck && npm run build`.
- `apps/sim`: PyPSA market model, run by `.github/workflows/simulate.yml`.
- `docker-compose.yml`: the GridEye stack (db, api, web, sim). `compose.yaml` is the team stack.
- The team's own code (`apps/web`, `apps/worker`, `packages/*`) is unchanged, apart from version names. `apps/engine` has the physics of `feature/engine-grid-model-v2`; its API and output fields are unchanged.

## Deploy settings that do not move with the code

- GitHub Actions secrets: `GRIDEYE_DATABASE_URL`, `ANTHROPIC_API_KEY` (optional). Scheduled workflows only run on the default branch.
- Vercel projects `grideye-web` and `grideye-api`: reconnect them to this repository with Root Directory `apps/grideye-web` and `apps/api`. Their environment variables stay on Vercel.
