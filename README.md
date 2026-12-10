# GRIDEYE

**AI-Driven Security Risk Intelligence for European Grid Infrastructure.**  
Built for the **Elia Group — Security Risk Intelligence Challenge** at the UltraHack Grid Infrastructure AI Hackathon (Brussels, 9–11 December 2026).

GRIDEYE enhances situational awareness for large-scale transmission infrastructure across **Elia (Belgium)** and **50Hertz (north-east Germany)** by gathering and analyzing global multilingual news, regulatory/court filings, weather and hazard feeds, EU equipment tenders, and open grid telemetry — linking emerging risks to **grid assets**, **construction projects**, and **future infrastructure planning**, and quantifying physical and financial impact deterministically to strengthen risk assessments and grid investment decisions.

> **Provenance & scope.** Every record carries an explicit `data_origin` (`live`, `public_reference`, `model`, `user`, `synthetic`). GRIDEYE is an analytical risk-assessment and investment decision-support platform — never a replacement for operational SCADA, emergency dispatch, or grid-control systems.

---

## Core Capabilities

| Capability | Description |
|---|---|
| **1. Daily Threat Brief** | Multilingual (`EN`, `NL`, `FR`, `DE`) executive briefing with bottom line, status (*Stay alert / Calm*), evidence labels (*confirmed / reported / unconfirmed*), distance to Elia HQ (Brussels) and 50Hertz HQ (Berlin), and linked sources. |
| **2. Event & Hazard Alerting** | Likelihood & severity routing across physical, cyber/hybrid, permitting, opposition, and weather/grid hazards (icing, storms, wildfire, heat, cascade), with time-sensitive channel selection (call, WhatsApp, email, in-app) — **sandboxed by default** (`NOTIFY_MODE=sandbox`). |
| **3. Case Tracking & Demonstration Agenda** | Security case timelines with automatic event attachment, severity & indicators, plus a 7-day forecast of public protests and assemblies near Brussels and Berlin offices with relevance scoring (institutional/public-registry data only; zero personal data). |
| **4. Project Risk Radar & Corridor Siting** | Tracks Elia Group's flagship projects (**Princess Elisabeth Island**, **Ventilus / Gezelle**, **Boucle du Hainaut**, **Nautilus**, **TritonLink**, **SuedOstLink**) with multilingual 8-category risk taxonomy, permit ladder (`inquiry` → `granted` → `appeal` → `suspended` → `annulled`), 0–100 weighted signal index, threats near substations, and corridor siting screens. |
| **5. Grid Scenario & Physics Engine (`apps/engine` & `apps/sim`)** | Stateless baseline-vs-risk DC load flow on real 220–380 kV BE+DE/CWE topology, N-1 contingency screening, 3,000 MW FCR inverter-trip check, Belgian VoLL valuation, and PyPSA zonal market confirmation. |
| **6. Deterministic Financial & Economic Risk Analysis (`apps/engine`)** | Two complementary deterministic engines (zero LLM arithmetic, zero invented probabilities):<br>• **Fast screening (`delay-v1`, `delay-cost-v1`):** signal-to-delay ranges, CAPEX equipment-shock breakdown, Baseline vs. Unmitigated vs. Mitigated BCR, explicit-weight exposure.<br>• **Multi-perspective valuation (`finance-v4`, `impact-v1`, `financing-v1`, `risk-v1`):** forward-looking vs. full-project DCF, CAPEX budget variance, VoLL/system impact without double-counting PyPSA penalties, deferred societal benefits, debt/interest exposure, and break-even mitigation probabilities. See [docs/FINANCIAL_ANALYSIS.md](docs/FINANCIAL_ANALYSIS.md). |
| **7. 15 Verified EU Historical Reference Scenarios** | Real European TSO precedents (Estlink 2 anchor drag, Cannes substation arson, Brandenburg pylon sabotage, Denmark 22-operator cyberattack, Enercon KA-SAT, 2025 Iberian blackout, 2021/2006 EU grid splits, 2021–2026 weather shocks, HVDC permitting & CAPEX squeezes) mapped directly to Elia & 50Hertz analogues. See [docs/SCENARIOS.md](docs/SCENARIOS.md). |

---

## Repository Layout

This repository unifies the **containerized monorepo** (`compose.yaml`, project `grideye`) with the **integrated GridEye application stack** (`docker-compose.yml`, project `grideye-old`, see [docs/BRANCHES.md](docs/BRANCHES.md)):

```text
grideye/
├─ apps/
│  ├─ web/             Next.js 16 map-first UI (MapLibre, 60-30-10 palette, events, chat widget)
│  ├─ worker/          Node + BullMQ ingestion, enrichment, embeddings, clustering, scoring & alerts (:3001)
│  ├─ engine/          Python 3.12 + FastAPI stateless simulation, delay & financial risk engine (:8000)
│  ├─ api/             FastAPI + SQLAlchemy + Alembic GridEye app API (threat brief, alerts, hazards, radar, 23 AI tools)
│  ├─ grideye-web/     Next.js 16 event-to-report workflow UI (/event-alerts, hazards, /risk, /scenarios, global map)
│  └─ sim/             PyPSA 1.4 + HiGHS zonal market simulator (Docker worker + GitHub Actions)
├─ packages/
│  ├─ db/              Drizzle ORM schema, migrations & reference seeds (Postgres 18 + PostGIS + pgvector)
│  ├─ shared/          Shared Zod schemas, DTOs, risk taxonomy, countries & TSOs
│  ├─ ai/              Claude structured-output client, versioned prompts & token budgets
│  └─ engine-client/   (planned) TypeScript client generated from apps/engine/openapi.json
├─ data/
│  ├─ reference/       Curated open datasets with explicit licences (see data/reference/LICENCES.md):
│  │                   BE+DE PyPSA-OSM topology, GeoNames CWE gazetteer, WRI plants, Elia stations &
│  │                   unavailabilities, Berlin assemblies, Meteoalarm BE/DE, JAO Core congestion,
│  │                   ENTSOG Fluxys gas, 857 EU TED 2026 equipment tenders, 5-yr EUR grid commodities,
│  │                   9 empirical 2021–2025 extreme-weather grid events & pinned ECB/Eurostat/VoLL data
│  └─ scripts/         Reproducible public data downloaders & offline financial validators
├─ docker/             Custom Postgres (PostGIS + pgvector) & local Ollama embeddings images
├─ docs/               Architecture, tasks, scenarios, financial analysis & reference docs
├─ compose.yaml        Main containerized monorepo stack (project: grideye)
└─ docker-compose.yml  Integrated GridEye app stack (project: grideye-old)
```

---

## Quick Start

### 1. Full Containerized Stack (Recommended — Docker Compose v2.24+)

```bash
cp .env.example .env    # set POSTGRES_PASSWORD, ENGINE_RO_PASSWORD, ADMIN_TOKEN (optional: ANTHROPIC_API_KEY)
docker compose --profile web up --build -d
```

In development, start the stack without the web container (`docker compose up --build -d`) and run the web on the host with `pnpm --filter web dev`: each change shows at once, with no image build.

| Service | Host Port (default) | Purpose |
|---|---:|---|
| `web` | `http://127.0.0.1:3000` | Map-first GRIDEYE web UI & read API |
| `worker` | `http://127.0.0.1:3001` | BullMQ queues, schedules & Bull Board (`/admin/queues`) |
| `engine` | `http://127.0.0.1:8000` | Stateless Python simulation, delay & financial API (`/docs`) |
| `postgres` | `127.0.0.1:5432` | Postgres 18 + PostGIS + pgvector |
| `redis` | `127.0.0.1:6379` | BullMQ queues, schedules & rate limits |
| `embeddings` | `127.0.0.1:11435` | Local Ollama (`voyage-4-nano`, zero external data leakage) |

To also run the integrated GridEye app stack alongside it without port conflicts:

```bash
docker compose -f docker-compose.yml -p grideye-old up --build -d
# Web: http://127.0.0.1:3100 · API: http://127.0.0.1:8100 · DB: 127.0.0.1:5433
```

### 2. Local Development Without Docker

Requirements: **Python 3.12+** (`uv`), **Node 20+** (`pnpm@12.18.0`), and a reachable PostgreSQL instance for DB-backed routes (`apps/engine` is 100% stateless and needs no database).  
*Windows note:* Clone to a local NTFS drive (e.g. `D:\grideye-local`) rather than a synced cloud drive (`Google Drive` / `OneDrive`) before running `pnpm install` or `npm ci`.

```bash
# 1. Stateless Python simulation & financial engine (http://127.0.0.1:8000/docs)
cd apps/engine
uv sync --no-dev
uv run uvicorn engine.main:app --host 127.0.0.1 --port 8000

# 2. Web UI (http://127.0.0.1:3000)
cd ../..
cp .env.example .env
pnpm install
pnpm --filter web dev
```

### 3. Checks & Validation

```bash
# Monorepo TypeScript apps & packages
pnpm lint && pnpm typecheck && pnpm test

# Python simulation & financial engine
cd apps/engine && uv run ruff check && uv run mypy . && uv run pytest && uv run python scripts/export_openapi.py --check

# Financial reference dataset offline validation
python data/scripts/validate_financial_reference.py

# Integrated GridEye app stack
cd apps/api && .venv/bin/ruff check app tests && .venv/bin/pytest -q && .venv/bin/alembic check
cd apps/grideye-web && npm run lint && npm run typecheck && npm run build
```

---

## Documentation Map

| Document | Purpose |
|---|---|
| [CLAUDE.md](CLAUDE.md) | Agreed architecture, pipeline stages, governance & engineering rules |
| [docs/TASKS.md](docs/TASKS.md) & [docs/HACKRALLY.md](docs/HACKRALLY.md) | Live workstreams, task ownership & HackRally board sync rules |
| [docs/SCENARIOS.md](docs/SCENARIOS.md) | 15 verified EU historical security/grid scenarios, causes, mitigations & Elia/50Hertz analogues |
| [docs/FINANCIAL_ANALYSIS.md](docs/FINANCIAL_ANALYSIS.md) | Multi-perspective financial & economic risk analysis (`finance-v4`, `impact-v1`, `financing-v1`, `risk-v1`) |
| [data/reference/LICENCES.md](data/reference/LICENCES.md) & [data/reference/financial/MANIFEST.md](data/reference/financial/MANIFEST.md) | Dataset licences, provenance & pinned financial benchmarks |
| [docs/BRANCHES.md](docs/BRANCHES.md) | Integrated GridEye app (`apps/api`, `apps/grideye-web`, `apps/sim`) branch map |
| [docs/CONCEPT_AND_ALIGNMENT.md](docs/CONCEPT_AND_ALIGNMENT.md) | Vision, capabilities, team handoff matrix & dataset architecture |
| [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DATA_MODEL.md](docs/DATA_MODEL.md), [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md), [docs/GLOBAL_MAP.md](docs/GLOBAL_MAP.md), [docs/PROGRESS.md](docs/PROGRESS.md) | Reference specifications, data model, demo scripts & detailed engineering log |

---

## Safety, Governance & Data Handling Rules

- **No LLM arithmetic or invented probabilities:** All NPV, IRR, CAPEX overrun, VoLL, debt/interest, BCR, and power-flow numbers come exclusively from deterministic, versioned Python engines. Probabilities/weights must be explicit user inputs or documented empirical frequencies.
- **Evidence discipline:** Syndicated copies (`MinHash`) and social posts (`scoring-v2`) never corroborate events; unverified items are explicitly labelled. Legal stages (`draft_proposal` ≠ `consultation` ≠ `adopted` ≠ `in_force`) stay distinct from project permit stages.
- **Prompt & privacy safety:** External text is treated as untrusted data (`<untrusted_data>`), local embeddings (`voyage-4-nano` via Ollama with `OLLAMA_NO_CLOUD=true`) keep article text on-host, and social/assembly monitoring stores site/community signals only — **zero personal usernames or protester identities**.
- **Sandboxed notifications:** External alert channels (email, SMS, WhatsApp, voice call) stay simulated unless `NOTIFY_MODE=live` is explicitly configured.

---

## Team

- **Antonis** — Architecture, coordination, checkpoints, integration & demo alignment
- **Apostolos** — Frontend, map-first UI/UX, end-to-end workflows & demo video
- **Muhammad** — AI & intelligence engineering, public data pipelines, risk/delay & scenario modeling
- **Narmin** — Economic & financial risk modeling (`finance-v4`, `impact-v1`, `financing-v1`, `risk-v1`), product filtering & pitch validation
