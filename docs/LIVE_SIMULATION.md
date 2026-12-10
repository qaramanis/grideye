# Live simulation: what runs when someone asks for a scenario

There are three simulation paths. Each result is model output, never a measurement.

## 1. Team app (`apps/web` + `apps/engine`): runs live, in the request

| Step | Where | Time |
|---|---|---|
| Scenario run: DC load flow `dcflow-gridkit-v3`, costs, actions | `POST /v1/scenario/run` (engine) | under 1 s |
| PyPSA zonal market model `zonal-pypsa-v1` for the same scenario | `POST /v1/scenario/zonal` (engine) | about 10 s; 15 s on the first call (PyPSA import) |

- The web calls `/v1/scenario/run` and answers at once. Then it starts `/v1/scenario/zonal` with the same body in the background (`runZonalForRun` in `apps/web/lib/server/scenarios.ts`). It stores the result in `sim_run` with the kind `grid_zonal` and `inputs.scenarioRunId`.
- The scenario panel of `/operations/scenarios` (the Scenario Builder) has the section "Market model (PyPSA)". It asks `GET /api/scenarios/runs/<id>/zonal` every 3 s until the model is solved. `POST` on the same path solves it again, for example for runs made before this change.
- The zonal model: BE, DE, NL and FR, with GB as an external market at 85 EUR/MWh. It uses the engine's 2026 plant fleet, clustered unit commitment (linear relaxation, as `apps/sim`), the interconnectors (Nemo, ALEGrO, BritNed, IFA and the AC borders), and a typical load shape scaled to the live load. HiGHS solves a baseline and a risk case. The outputs are the price of each zone for each hour, the flow of each link for each hour, unserved energy, CO2 and the change in system cost.
- How each scenario type maps to the zonal model:
  - plant outage, and the plants at a lost substation: the plants are out;
  - generation trip: lost generation for the duration;
  - large load: extra demand;
  - winter stress: plants out, a demand factor and a wind factor;
  - solar surplus: a solar factor and a demand factor;
  - price shock: CO2 price and gas price factor;
  - line outage and project delay: no market effect. The answer then has `result: null` and a note.
- **Weather forecast on the timeline (`weather-drive-v1`).** Before each scenario run, the web fetches the hourly Open-Meteo forecast for one point in each zone (`apps/web/lib/server/weather.ts`), for the hours of the scenario (each hour of its duration, 1 to 168; since `engine-0.7.0` a scenario is no longer stretched to 24 h), starting at the current UTC hour. It sends the forecast as `weather` to `/v1/scenario/run` (a price or policy shock solves the market model inside the run, and the web stores that solve) and to `/v1/scenario/zonal` (each other type), and the model then runs over those real hours:
  - temperature moves the load: BE 133, DE 667, NL 190 and FR 2,400 MW for each °C colder. The reference is the mean of the forecast when a live load is set, else 11 °C;
  - the 100 m wind speed gives the wind output (a generic power curve);
  - the sunshine (shortwave radiation) gives the solar output;
  - the scenario factors (for example wind ×0.2 in a winter stress) apply on top of the forecast.
  The answer has `hourly_time` and, for each zone, the hourly load, wind, solar, unserved load and price. The panel shows Belgium every 3 hours (every 6 hours past two days). Without a forecast (for example when Open-Meteo is down), the model uses typical shapes and says so. Open-Meteo's free tier is for non-commercial use.
- `POST /v1/grid/zonal` takes the zonal inputs directly, including `interconnectors_out` (Nemo and the others).
- **Deploy:** none beyond the engine container. PyPSA and HiGHS are in `apps/engine/uv.lock`, so the Docker image includes them. The engine is a long-running container, not a serverless function: it needs about 1 GB of RAM for a solve.

## 2. GridEye app (`apps/api` + `apps/grideye-web`): redispatch live, PyPSA week in GitHub Actions

- `POST /v1/risk/scenario/redispatch` runs live in the API: the OSM network with a HiGHS least-cost redispatch (`redispatch-v2`) on observed hours.
- `POST /v1/risk/scenario/pypsa` queues a week-long PyPSA run (`sim_requests`). With `GITHUB_DISPATCH_TOKEN` set, the API starts `risk-requests.yml` at once (repository `GITHUB_REPO`, branch `GITHUB_DISPATCH_REF`, default `develop`; the workflow registers itself with a push run on develop, because main has no workflow files). Without the token, the 15-minute schedule picks the request up (10 and 11 Dec 2026). A run takes 3 to 8 minutes, and the app reads the result at `/v1/risk/scenario/pypsa/<id>`.

**Local Docker stacks need no GitHub, Vercel or Neon.** In `docker-compose.yml` (project `grideye-old`) the `sim` container polls `sim_requests` every 30 s (`SIM_POLL_SECONDS`) and runs the same PyPSA job against the local database; the API sets `SIM_LOCAL_WORKER=true` and never dispatches. A run there skips the install step of the Actions run, so it takes only the solve time (a few minutes for a week, not measured here). In `compose.yaml` (the team stack) the web calls the `engine` container (`ENGINE_URL=http://engine:8000`) and the zonal model answers in about 10 s.
- Nightly: `simulate.yml` (05:30 UTC) and `scenario-library.yml` (01:30 UTC, plus 12:00 UTC on 10 Dec) solve the library that the surrogate model learns from.

## 3. What GitHub needs

- **Schedules run only from the default branch (`main`),** and `main` has no workflow files until `develop` is merged into it (team decision, 10 Dec). Dispatch works on `develop` already: `risk-requests.yml` is registered (PR 21), and the API dispatches on `GITHUB_DISPATCH_REF=develop`.
- Repository secrets: `GRIDEYE_DATABASE_URL` (Neon) and `ANTHROPIC_API_KEY`.
- On the API host (grideye-api): `GITHUB_DISPATCH_TOKEN`, a fine-grained token with "Actions: write" on `qaramanis/grideye`. `GITHUB_REPO` now defaults to `qaramanis/grideye`.

## 4. Handoff for Apostolos: run it in the local Docker stack (`compose.yaml`)

The team stack needs no GitHub token, Vercel or Neon for simulations: the PyPSA model runs inside the `engine` container, in the request.

1. Pull `develop` and rebuild the engine, because its image must now include PyPSA and HiGHS (from `apps/engine/uv.lock`, `engine-0.4.0`):
   `docker compose up --build -d postgres redis migrate engine web` (add `worker` and `embeddings` as usual).
2. Nothing new in `.env`. `compose.yaml` already sets `ENGINE_URL=http://engine:8000` for `web`. Give Docker at least 2 GB of RAM: a solve uses about 1 GB.
3. Check the engine: `curl -s localhost:${ENGINE_PORT:-8000}/health` gives `engine-0.4.0`. A direct test:
   `curl -s -X POST localhost:8000/v1/scenario/zonal -H 'content-type: application/json' -d '{"spec":{"type":"outage","title":"Doel 4 trips","params":{"disruption":"plant_outage","plant_name":"DOEL 4"}},"grid":{"live_load_mw":{"BE":9500}}}'`
   answers in about 10 s (15 s on the first call) with `result.model_version = "zonal-pypsa-v1"`.
4. In the app: run a scenario in `/operations/scenario-builder`. The load flow answers at once. The section "Market model (PyPSA)" of the panel fills about 10 s later. The result is in `sim_run` (`kind = 'grid_zonal'`).
5. The weather timeline needs outbound HTTPS from the `web` container to `api.open-meteo.com`. Without it, the model runs on typical shapes and the panel says so.

If something fails: `docker compose logs engine` (a solve error or out of memory), and `docker compose logs web` (`ENGINE_URL`, or the 60 s time limit of the zonal call).

The older GridEye stack (`docker-compose.yml`, project `grideye-old`) also runs alone: its `sim` container takes queued week-long PyPSA runs every 30 s from the local database (see section 2).
