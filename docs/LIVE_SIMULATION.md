# Live simulation: what runs when someone asks for a scenario

There are three simulation paths. Each result is model output, never a measurement.

## 1. Team app (`apps/web` + `apps/engine`): runs live, in the request

| Step | Where | Time |
|---|---|---|
| Scenario run: DC load flow `dcflow-gridkit-v3`, costs, actions | `POST /v1/scenario/run` (engine) | under 1 s |
| PyPSA zonal market model `zonal-pypsa-v1` for the same scenario | `POST /v1/scenario/zonal` (engine) | about 10 s; 15 s on the first call (PyPSA import) |

- The web calls `/v1/scenario/run` and answers at once. Then it starts `/v1/scenario/zonal` with the same body in the background (`runZonalForRun` in `apps/web/lib/server/scenarios.ts`). It stores the result in `sim_run` with the kind `grid_zonal` and `inputs.scenarioRunId`.
- The scenario panel of `/operations/scenario-builder` has the section "Market model (PyPSA)". It asks `GET /api/scenarios/runs/<id>/zonal` every 3 s until the model is solved. `POST` on the same path solves it again, for example for runs made before this change.
- The zonal model: BE, DE, NL and FR, with GB as an external market at 85 EUR/MWh. It uses the engine's 2026 plant fleet, clustered unit commitment (linear relaxation, as `apps/sim`), the interconnectors (Nemo, ALEGrO, BritNed, IFA and the AC borders), and a typical load shape scaled to the live load. HiGHS solves a baseline and a risk case. The outputs are the price of each zone for each hour, the flow of each link for each hour, unserved energy, CO2 and the change in system cost.
- How each scenario type maps to the zonal model:
  - plant outage, and the plants at a lost substation: the plants are out;
  - generation trip: lost generation for the duration;
  - large load: extra demand;
  - winter stress: plants out, a demand factor and a wind factor;
  - solar surplus: a solar factor and a demand factor;
  - price shock: CO2 price and gas price factor;
  - line outage and project delay: no market effect. The answer then has `result: null` and a note.
- `POST /v1/grid/zonal` takes the zonal inputs directly, including `interconnectors_out` (Nemo and the others).
- **Deploy:** none beyond the engine container. PyPSA and HiGHS are in `apps/engine/uv.lock`, so the Docker image includes them. The engine is a long-running container, not a serverless function: it needs about 1 GB of RAM for a solve.

## 2. GridEye app (`apps/api` + `apps/grideye-web`): redispatch live, PyPSA week in GitHub Actions

- `POST /v1/risk/scenario/redispatch` runs live in the API: the OSM network with a HiGHS least-cost redispatch (`redispatch-v2`) on observed hours.
- `POST /v1/risk/scenario/pypsa` queues a week-long PyPSA run (`sim_requests`). With `GITHUB_DISPATCH_TOKEN` set, the API starts `risk-requests.yml` at once (repository `GITHUB_REPO`, branch `GITHUB_DISPATCH_REF`, default `main`). Without the token, the 15-minute schedule picks the request up (10 and 11 Dec 2026). A run takes 3 to 8 minutes, and the app reads the result at `/v1/risk/scenario/pypsa/<id>`.
- Nightly: `simulate.yml` (05:30 UTC) and `scenario-library.yml` (01:30 UTC, plus 12:00 UTC on 10 Dec) solve the library that the surrogate model learns from.

## 3. What GitHub needs

- **Workflows run only from the default branch (`main`).** Until `develop` is merged into `main`, `main` has no workflow files. GitHub then cannot start any of them, neither on schedule nor on dispatch. Merge `develop` into `main` (team decision, 10 Dec), or make `develop` the default branch.
- Repository secrets: `GRIDEYE_DATABASE_URL` (Neon) and `ANTHROPIC_API_KEY`.
- On the API host (grideye-api): `GITHUB_DISPATCH_TOKEN`, a fine-grained token with "Actions: write" on `qaramanis/grideye`. `GITHUB_REPO` now defaults to `qaramanis/grideye`.
