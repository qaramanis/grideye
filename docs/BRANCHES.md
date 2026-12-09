# Branches for the GridEye app

The GridEye app from `AntoniosTroullos/grideye` comes in as a stack of branches. Each branch starts from the one above it, so you can review one feature at a time. Review and merge them in this order.

| # | Branch | Starts from | What it adds |
|---|---|---|---|
| 1 | `feature/grideye-app` | `develop` | The whole GridEye app with its history: `apps/api` (FastAPI), `apps/grideye-web` (Next.js), `apps/sim` (PyPSA), data, Docker stack, GitHub workflows. Includes the daily threat brief, alert bot, case tracking, demonstration forecast, 7-day risk forecast and the global map. |
| 2 | `feature/event-alerts` | 1 | Event alerts: likelihood per event, routing by threshold, worst-case grid impact, cost per event and a report per team. Page `/event-alerts`. |
| 3 | `feature/workflow-focus` | 2 | Focuses the web app on the event-to-report workflow. Home becomes the workflow page, and 12 pages outside it are removed. The API is unchanged. |
| 4 | `feature/hazards` | 3 | Weather and grid hazards as events (icing table, storm, wildfire, heat, cascade), alert channel by severity and time left (call, WhatsApp, email), and an alert pop-up. |
| - | `migrate/grideye-troullos` | 4 | Integration branch: all of the above together. Never merged into `main` directly. |

## Where things are

- `apps/api`: Python 3.12, FastAPI, SQLAlchemy, Alembic. Tests: `cd apps/api && .venv/bin/pytest -q`.
- `apps/grideye-web`: Next.js 16 with npm (not part of the pnpm workspace). `npm ci && npm run typecheck && npm run build`.
- `apps/sim`: PyPSA market model, run by `.github/workflows/simulate.yml`.
- `docker-compose.yml`: the GridEye stack (db, api, web, sim). `compose.yaml` is the team stack.
- The team's own code (`apps/web`, `apps/engine`, `apps/worker`, `packages/*`) is unchanged.

## Deploy settings that do not move with the code

- GitHub Actions secrets: `GRIDEYE_DATABASE_URL`, `ANTHROPIC_API_KEY` (optional). Scheduled workflows only run on the default branch.
- Vercel projects `grideye-web` and `grideye-api`: reconnect them to this repository with Root Directory `apps/grideye-web` and `apps/api`. Their environment variables stay on Vercel.
