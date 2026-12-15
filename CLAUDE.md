# GRIDEYE — project instructions

Read this file before you write code. It records the architecture and the rules that the team agreed on 2026-12-09. Change this file only when the team changes a decision. The detailed task list is in [docs/TASKS.md](docs/TASKS.md).

## 1. Goal

Challenge text (from the organizer):

> This challenge focuses on enhancing situational awareness for large-scale grid infrastructure projects through AI-driven risk intelligence. You will design prototype solutions that gather and analyse publicly available information from news outlets, media sources, and other open datasets to identify emerging factors that could affect grid assets, construction projects, or future infrastructure planning. The objective is to strengthen risk assessment processes and improve decision-making for future grid investments.

Event: Elia Group challenge, UltraHack Grid Infrastructure AI Hackathon, Brussels, 9–11 Dec 2026. This repository is the team's final deliverable: the whole app, and the product of the pitch.

Scope:

- **Sources:** global. News and open data from any country, in any language (EN, NL, FR and DE first).
- **Grid:** the Elia Group area: **Elia (Belgium)** and **50Hertz (north-east Germany)**. The other German TSOs come later.
- **Sites:** Elia HQ (Brussels) and 50Hertz HQ (Berlin), plus key substations.
- **Deadlines:**
  - code complete: Thursday 2026-12-10, night (the team plan has a feature freeze at Thu 17:00);
  - deck and video submitted: Friday 2026-12-11, before 09:00.

The product gives these outputs. Items 1 to 4 are the four use cases in the team's jury brief.

1. **Daily threat brief:**
   - a bottom line, and a status (Stay alert / Calm);
   - sections, and for each item: what happened, what it means, what to do;
   - an evidence label for each item (confirmed / reported / unconfirmed), its distance from Elia HQ and 50Hertz HQ, and its sources;
   - languages EN, NL, FR and DE.
2. **Alert bot:** sends a message for each critical event to a messaging channel, and the brief once a day. Sandbox mode is the default.
3. **Case tracking:** security cases with status, severity, assessment, indicators and a timeline. New events attach to a case automatically, and people add notes and changes.
4. **Demonstration agenda:** a 7-day forecast of protests and assemblies near Elia HQ and 50Hertz HQ. Each one has a relevance score with its reasons.
5. **Project risk radar:** for each project and asset: risk categories, evidence status, sources, and a risk index with its reason and rules version. It also shows emerging factors (new or fast-growing event clusters).
6. **Exposure:** links from events and hazards to projects, assets and sites (name match, distance, corridor, channel).
7. **Impact in €:**
   - delay range and cost of delay;
   - Baseline vs Unmitigated vs Mitigated (NPV, BCR);
   - system cost second.
   This is the "market value" output.
8. **Decision support:** recommended actions (owning team, horizon, evidence gate) and a chat with citations.

State of 2026-12-10 (user decision): the tracked projects are removed from the product. The list of 7 project names (in the pre-filter, in the classification prompt and in the scenario requests) is removed from the code, because no stored article named one of them and no page and no table used a hit. The 13 tables that no code filled or read are removed from the database (migration `0011_drop_unused_tables`, §5). So outputs 3, 4, 5 and 6 have no code and no tables now. An output that comes back starts with a new decision and a new migration.

Out of scope: price forecasts for traders, per-user personalization, user accounts in v1, headless-browser scraping, and organizational memory (meeting notes, knowledge requests).

## 2. Reference projects (read only, never edit)

- `/Users/apostoloskaramanis/Projects/bloom.ai`: the pipeline pattern (ingest → classify → embed → synthesize → dedupe), Drizzle + pgvector, TanStack Query, eval suite (`lib/eval`).
  - Skip all personalization: user vectors, onboarding, engagement, bookmarks, votes, notifications.
  - Do not copy `lib/agents/ai-client.ts`. It sends `budget_tokens`, which current Claude models reject with HTTP 400.
  - Do not copy `data_dump.sql`. It contains personal data.
  - Do not repeat these known faults:
    - an upsert sets `processed=false`, so the LLM classifies the same item again;
    - JSON is read from LLM text with a regex;
    - the rate-limit counter is in a local file;
    - each browser tab starts the pipeline;
    - deduplication compares every event with every other event;
    - Atom feeds give no items.
- The team's Python proof of concept (`grideye-troullos`) is not a reference since 2026-12-10 (user decision): this repository is the whole product, and the local clone of that repository is removed. Do not read it, and do not plan work from it. A version name or a comment in this repository that says "troullos" or "the old app" gives only the origin of a rule: the rule as it is in this repository is the truth.
  - A copy of it (`apps/api`, `apps/grideye-web`, `apps/sim`, `docker-compose.yml` and 8 GitHub workflows) was in this repository from 2026-12-09. It is removed (user decision, 2026-12-10), and so are its rules, which were the last part of this file. The two files that the map build reads (`grid-osm-v1`, `fleet-ppm-v1`) are now `data/reference/topology/grid_osm_v1.json` and `fleet_ppm_v1.json`; the scripts that made them (`apps/api/scripts/build_grid_osm.py`, `build_fleet.py`) are only in the git history of this repository (commit `d7aa97b`, the last one with the copy).

## 3. Architecture

A containerized monorepo. Everything runs locally in Docker. Each app has its own Dockerfile, so any container host can run it later.

```
grideye/
├─ apps/
│  ├─ web/          Next.js 16: risk radar, map, project pages, event feed, chat
│  ├─ worker/       Node + BullMQ: sources, pipeline, risk scoring, schedules, Bull Board
│  └─ engine/       Python + FastAPI: delay simulation, grid screening, scenario builder, zonal model
├─ packages/
│  ├─ db/           Drizzle schema, migrations, versioned SQL views for the engine
│  ├─ shared/       Zod schemas (job payloads, DTOs), risk taxonomy, channels, countries, TSOs
│  ├─ ai/           Claude client, embeddings client, prompts (each prompt has a version)
│  └─ engine-client/ TypeScript types generated from the engine's OpenAPI schema
├─ data/
│  ├─ reference/    project and asset seeds, grid topology, hazard layers (each with its licence)
│  └─ snapshots/    frozen data for the demo replay
├─ demo/            the demo for a public website: the pages of apps/web on a snapshot, no backend (demo/README.md)
├─ docker/          Postgres image (PostGIS + pgvector), init SQL
├─ docs/            TASKS.md and other docs
├─ compose.yaml · turbo.json · pnpm-workspace.yaml · .env.example
```

| Container | Image / build | Job | Port (host → container) |
|---|---|---|---|
| `postgres` | `docker/postgres` (official `postgres:18` base + PostGIS and pgvector packages, pinned; `postgis/postgis` has no arm64 images) | Registry, events, vectors, time series, risk, simulation runs | 5432 |
| `redis` | `redis:7` | BullMQ queues, schedules, rate limits | 6379 |
| `embeddings` | `docker/embeddings`: `ollama/ollama` (pinned version) without its GPU libraries (target `cpu`, about 0.3 GB; `EMBED_TARGET=gpu` keeps the upstream image of about 6 GB) | Serves `voyage-4-nano`. Loads the model on demand and unloads it when idle | 11435 → 11434 |
| `migrate` | `packages/db` | Applies the Drizzle migrations and the reference seeds (the `source` rows) once, then stops | — |
| `worker` | `apps/worker` | All queues and schedules, plus Bull Board | 3001 |
| `engine` | `apps/engine` | Stateless simulations over HTTP | 8000 |
| `web` | `apps/web` (standalone output) | UI, read API, chat | 3000 |

Only Postgres and Redis keep state. Every other container is stateless, so you can run more copies of `worker` and `engine` when the load grows.

Docker storage (user request, 2026-12-10; the Docker disk of the team's Macs is 74 GB and it was full): a large layer must change only when its inputs change. The engine image keeps the locked Python packages (about 1.2 GB) in one layer that changes only when a package changes, and the engine code in a small layer of its own (`apps/engine/Dockerfile`), so a new engine version or a code change adds a few MB, not about 3 GB. The embeddings image has no GPU libraries (see the table). Keep this order when you change a Dockerfile.

The `web` container calls the engine directly (`ENGINE_URL`) for the scenario builder, because a scenario run is interactive and takes less than a second (decision of 2026-12-09, TASKS.md T6.6). The web stores each run in `sim_run`. All other engine work goes through the `engine` queue (§4).

Each host port binds to `127.0.0.1` and comes from an environment variable (`WEB_PORT`, `WORKER_PORT`, `ENGINE_PORT`, `DB_PORT`, `REDIS_PORT`, `EMBED_PORT`). Ports 3000 and 5432 are often busy on the team's machines.

Data flow:

```
sources ─► ingest ─► raw archive + article / series ─► enrich (Claude, embeddings, clusters, evidence) ─► event
                                                                                                        │
registry (projects, assets, channels, hazards) ─────────────────────────► score (links, risk index, emerging factors)
                                                                                                        │
                                                         engine (delay, grid screening, zonal) ◄────────┤
                                                                                                        ▼
                                                                          web: radar, map, project page, brief, chat
```

Two ways to run it:

1. **Daily development:** run `postgres`, `redis` and `embeddings` in Docker. Run `web` and `worker` with `pnpm dev` (Turborepo), and `engine` with `uv run`.
   - The `web` container is in the Compose profile `web` (user decision, 2026-12-10): `docker compose up` does not start it. Run the web on the host with `pnpm --filter web dev` (port 3000): it shows each change at once, with no image build. It reads the root `.env`, which points to the host ports of the containers.
2. **Full stack:** `docker compose --profile web up --build` starts everything, close to a live setup.

The demo (`demo/`, workspace package `@grideye/demo`, user decision 2026-12-15) is a third way to see the app: a copy of `apps/web` for a public website (Vercel), with no database, worker, engine, Redis or embeddings service. Its server code reads the files of `demo/snapshot/`, which `pnpm --filter @grideye/demo snapshot` writes from a running stack. Run it with `cd demo && pnpm dev` (port 3100). Its rules are in `demo/CLAUDE.md` and `demo/README.md`. The root `pnpm dev` does not start it.

## 4. Worker pipeline

There are three stage queues, plus one queue for engine jobs and one for outgoing messages. Each queue's job payload is a Zod schema in `packages/shared`. The worker checks the payload when it adds a job and again when it runs it.

1. **`ingest`**
   - Each source has its own job, its own schedule and its own rate limit (BullMQ limiter).
   - Store the raw response in `raw_payload` (compressed). Store news items in `article`, and numeric data in `series` and `observation`.
   - Record each run in `ingest_run`.
   - The content hash makes each step idempotent: the worker does not process an unchanged item again.
2. **`enrich`**: the steps run in this order, so that most articles never reach the LLM (see §6, "Token budget").
   1. **Rule pre-filter (no LLM):**
      - only energy items pass: an article needs a grid or energy word, a grid incident word (an outage, a failure of grid equipment), the name of Elia or 50Hertz, or an official energy source;
      - multilingual taxonomy patterns, gazetteer hits for the scope area, source tier;
      - similarity to topic anchor vectors, after step 2, only together with an energy signal.
      An article that fails gets `skipped` with its reason, and stays searchable. A protest, strike or crime with no energy word fails here.
   2. **Embedding:** the local embeddings service makes a vector for each article. It costs no tokens.
   3. **Deduplication and clustering:**
      - a MinHash check marks syndicated copies;
      - an HNSW search inside a time window clusters articles into events, never all against all.
   4. **Claude classification:**
      - only one representative article for each new event (structured output, §6): risk categories, channels, organizations, the names of the grid projects of the item, location, permit stage, amounts;
      - Claude also says if the item is about the electricity system, gives the kind of news (incident, threat, decision, project update, market and supply, background) and the action level for Elia Group (3 act now, 2 prepare, 1 context, 0 not energy) with its reason, and writes the headline (at most 12 words) and the summary;
      - classify again only when a tier-1 source joins the event, or when the prompt version changes;
      - copies take the event's classification.
   5. **Gate (code, `gate-v1`):** an event is `active` only when it is about the electricity system, it is not background, and its action level is at or above `EVENT_MIN_RELEVANCE` (default 2). All other events are `dismissed` with the reason. They stay in the database, and the web view "All signals" shows them.
   6. **Story merge (`merge-v1`):** one event for one story. Vectors cannot tell "the same story" from "the same topic", so code finds the neighbours of each new active event with the HNSW index (never all against all), Claude says which of them tell the same story, and code moves their articles into one event. The other events get the status `merged` and point to it.
   7. **Evidence status** for each event, calculated again after a merge.
3. **`score`**
   - Rate each active event and each weather forecast item with the alert rule `alert-v1` (user request, 2026-12-10; `score/escalation.ts`, `docs/rules/RULES_HEATMAP.md`): part B of the rules heatmap gives the level (Watch, Prepare, Act, Emergency) and the channel from four inputs: likelihood, ICS 0–3, validation and time to the event. A weather item has them from `wx-forecast-v1`. For a news event code makes them from stored fields: the likelihood band from the action level (3: ≥ 70, 2: 40–69, else < 40; one band lower when the sources disagree), the ICS from part A by type (security type, categories, permit stage, a name of Elia or 50Hertz, the distance to an Elia Group 220–380 kV substation of `grid-osm-v1` for a place of city precision or better), the validation from the evidence status (unconfirmed is capped at ICS 2), and the time from the date of an announced demonstration, else now. The confidence of `evidence-v1` is not the likelihood. Prepare, Act and Emergency make an alert (once for each level that the item reaches) and add a `notify` job; Watch goes only into the daily digest.
   - Make the daily digest on schedule (`digest-v1`). The daily brief (`brief-v1`) comes with TASKS.md T6.1.
   - Removed on 2026-12-10 (user decision, §1), because they had no code and their tables were empty: the links from events to projects, assets and sites, the risk index, the emerging factors, the engine jobs for impact numbers, the cases and the demonstration agenda.
4. **`engine`**
   - Call the engine over HTTP with all inputs in the request.
   - Check the response with Zod, then write it to `sim_run`.
5. **`notify`**
   - Send alert-bot messages through a channel adapter (Slack, Teams, email), with a rate limit and retries. An alert goes only to the channels of its heatmap cell: "email" to the email channel (SMTP), "message" to Slack and Teams. A "call" has no channel yet, and the message says so. A "police call" is never automatic: the message says that the crisis cell decides (§11). The digest goes to every channel. A channel that is off on the Settings page (§10) gets no message and no `notification` row: the worker reads the switches (`system_settings.notify_channels`) for each message, so a change needs no restart.
   - Record each delivery in `notification`.
   - Real sending happens only when `NOTIFY_MODE=live`. Otherwise the message is only recorded.

Admin actions (pause the pipeline, run one source now) need `ADMIN_TOKEN`.

Staged demo Emergency (user request, 2026-12-11; `apps/worker/src/demo/stage.ts`): `pnpm demo:emergency` (`POST /admin/demo/emergency`, `scripts/demo-emergency.mjs`) adds one news event with `data_origin` synthetic and a headline that starts with "Demo:" (arson near an Elia 380 kV substation, action level 3, confirmed). The real rule `alert-v1` rates it Emergency, the real notify step sends it (its message says that it is synthetic), and the live map shows its toast (§10). It has no articles, no confidence and no embedding, and the digest leaves it out. `pnpm demo:clear` (`DELETE /admin/demo/events`) deletes all synthetic events with their alerts.

## 5. Data model (initial plan; change it only with migrations)

- **Sources:**
  - `source`: name, kind (api, rss, sitemap, html, gdelt), URL, licence, terms URL, robots.txt decision, reliability tier (1 official, 2 established media and trade press, 3 aggregator or unknown), interval, enabled.
  - `ingest_run`.
  - `raw_payload`: has `expires_at`, because article text has a retention limit.
- **News:**
  - `article`: canonical URL, content hash, language, title, summary, internal text.
  - `llm_result`: the LLM cache. Unique key is input hash + task + prompt version + model.
  - `llm_usage`: input, output and cached tokens for each day, task and model. The token budget reads it.
  - `event`: status (candidate, active, dismissed, merged) with its reason, headline and summary (our own text), kind, action level (`relevance` 0–3) with its reason, evidence status, confidence, categories, channels, geometry with a precision level, first and last seen, `merged_into_id`, `embedding vector(1024)`, `embedding_model`.
  - `event_article`, `entity`, `event_entity`.
- **Use cases:**
  - `brief`: date, language, version, status, JSON content, sources.
  - `alert`: a news event or a weather forecast item (its key), the level (`severity` 0 Watch to 3 Emergency in `alert-v1`), reason, evidence label, and the explanation JSON (level, channel, route and the four inputs with their reasons). One row for each subject, rules version and level (migration `0012_alert_heatmap`).
  - `notification`: channel, message, status, mode (sandbox or live).
- **Open data:** `series`, `observation`. The licence note is stored word for word.
- **Outages:** `grid_outage`: outages of generation units and grid elements (key, status, planned or forced, MW, start and end, periods, source), with the place on the map from the names (`outage-match-v2`) and the licence note (TASKS.md T3.9). Two sources, both `data_origin` reference: the ENTSO-E snapshot of DE, FR and NL (`entsoe-outages`), and the unavailabilities of the Belgian lines, tie lines and phase-shifting transformers of Elia Open Data (`elia-ods203`).
- **Engine:** `sim_run`: kind, input hash, inputs, outputs, engine version, status.
- **Scenario chats:** `scenario_chat`: one chat of the Scenario Builder (TASKS.md T7.14), with its title, the event it started from, and its turns (the message, and the lines of the answer stream).
- **Scenario reports:** `scenario_report`: the PDF report of one scenario run (`scenario-report-v1`), one for each run and report version: the content JSON, the PDF bytes (about 50 KB, so they stay in Postgres: no object store), who wrote the two texts (`claude` or `rules`) and why the rule texts were used.
- **Weather forecast:** `weather_run` (one run of `wx-forecast-v1`: status, warnings, coverage, the river return levels) and `weather_item` (one place and hazard: probability, ICS, validation, SOP level, pop-up / map / noise, point geometry). The worker writes them; the map reads the newest run that succeeded.
- **Operations:** `system_settings` (pipeline paused; `notify_channels`, the on/off switch of each alert-bot channel as one JSON object: a channel with no value is on).
- **Removed on 2026-12-10** (user decision, migration `0011_drop_unused_tables`): the 13 tables that no code filled or read, all empty: `project`, `asset`, `site`, `channel`, `project_channel`, `hazard_layer`, `security_case`, `case_event`, `assembly`, `event_link`, `risk_score`, `emerging_factor` and `eval_snapshot`, with the enums that only they used and the column `sim_run.project_id`. Add a table only together with the code that fills and reads it.

Use PostGIS geometries in SRID 4326. Use the `geography` cast for distances in metres. Check the Drizzle docs for PostGIS and pgvector column types, and use `customType` where Drizzle has no built-in type.

## 6. AI rules

**Claude (LLM):**

- Use only the official `@anthropic-ai/sdk`. There is no multi-provider client.
- **Model:** `claude-sonnet-5-5` for classification, synthesis and chat. This is the team's price/quality choice. Keep the model ID for each task in config, so that you can change it without a code change.
- **Effort:** set `output_config.effort` on every call: `low` for classification, `medium` for synthesis and chat. On Sonnet 5.5 the default is `high`. Do not send `thinking: {type: "disabled"}`, `budget_tokens` or `temperature`: they return HTTP 400.
- **Classification and extraction:**
  - Use structured output with Zod: `client.messages.parse({ ..., output_config: { format: zodOutputFormat(Schema) } })`, with `zodOutputFormat` from `@anthropic-ai/sdk/helpers/zod`.
  - Read `response.parsed_output`. It is `null` when parsing failed, so handle that case.
  - Do not use forced `tool_choice`: it returns HTTP 400 on this model.
- **Chat:** use Claude citations. Send the retrieved events and articles as `search_result` or `document` content blocks with `citations: { enabled: true }`. Read the Citations docs before you write this code.
  - Citations and structured output cannot be in the same request.
  - When you send chat history back to the API, keep cited text only in `assistant` messages. A `user` text block with citations returns HTTP 400.
- **Brief and alert texts:** code builds the structure (sections, items, sources) from the database. Claude writes only the short text fields, with structured output. The input gives each source an ID. Claude returns the IDs it used, and code rejects an ID that was not in the input.
- **Prompt caching:** put the fixed system prompt and the taxonomy first, then set `cache_control`. Nothing that changes (dates, IDs) goes before the cache breakpoint.
- **Batch API** (50% price) for backfills. A batch request cannot use `fallbacks`.
- **Refusals:** always check `stop_reason` before you read the content. On live calls, use server-side fallbacks (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`) where the SDK call type supports them.
- **LLM cache:** store each result in `llm_result`, keyed by input hash, task, prompt version and model. Never pay twice for the same input.
- **Token budget (event handling):**
  - **Fewer calls:** the rule pre-filter and the deduplication run before the LLM. That means one Claude call for each new event, not for each article.
  - **Short input:** send the title and the lead, at most 1,500 characters. Send more text only in a second pass, for high-relevance items that need a detail (a permit stage, or the date and place of a demonstration).
  - **Short output:** the schema uses enums and IDs. The summary is at most 40 words. Set a low `max_tokens` for classification.
  - **Many articles in one request:** classify up to 10 representative articles in one request, with a cached system prompt and taxonomy.
  - **Rare synthesis:** write an event summary only when its sources change in a material way. The brief uses event summaries, not article text.
  - **Batch API** for backfills and nightly work. Live alerts stay real time.
  - **Hard limit:** a daily token budget for each task (`LLM_DAILY_TOKEN_BUDGET_*`), counted in `llm_usage`. When a task reaches its budget, its LLM jobs wait until the next day, and the admin page shows it. The spend limit in the Anthropic Console is the outer limit. Exception: the scenario chat of `/operations/scenarios` has no daily budget (user decision, 2026-12-10). `llm_usage` still counts its tokens, and the Console limit is its only limit.
- **Prompt versions:** when you change a prompt or a schema, increase its version.
- **The LLM does no arithmetic.** Code calculates every number: scores, costs, distances, probabilities. The one exception is the point of a place: Claude gives the coordinates of a place from its knowledge of geography, and code checks their range. This is for the point of an event on the map (since `classify-v4`, user decision 2026-12-09) and for the place of a what-if with no event in the scenario chat (`scenario-chat-v3` and later, TASKS.md T7.17: the point must be in the area of the grid model, and the engine finds the assets near it).
- **Article text is untrusted data, not instructions.** Wrap it as data in prompts. Chat tools are read-only.
- **Credentials:** containers read `ANTHROPIC_API_KEY` from `.env`.

**Embeddings (`voyage-4-nano`, local):**

- **Model:** open weights, Apache 2.0, about 0.3B parameters. It shares one vector space with the hosted Voyage 4 models.
- **Service:** the `embeddings` container runs `ollama/ollama` (CPU only by default: the target `cpu` of `docker/embeddings/Dockerfile` removes the CUDA and Vulkan libraries; the same binary gives the same vectors, checked on 2026-12-10) with the model `voyage-4-nano:q8_0`. The container makes it from the file `voyage-4-nano-Q8_0.gguf` of `MongoDB/voyage-4-nano-GGUF`: a local copy in `EMBED_MODELS_DIR`, else a pull of `hf.co/MongoDB/voyage-4-nano-GGUF:Q8_0` (see `data/models/README.md`). The model card says Q8_0 is within 1e-3 cosine distance of the original. Keep the model files in a named volume.
- **On demand:** Ollama loads the model on the first request and unloads it after `OLLAMA_KEEP_ALIVE` (default `5m`) with no requests. The server process stays small.
- **Client** (`packages/ai`): call `POST /api/embed` with `dimensions: 1024`. Put the role prompt before each text:
  - query: `"Represent the query for retrieving supporting documents: "`
  - document: `"Represent the document for retrieval: "`
- **Normalization:** normalize each vector to length 1 (L2) in the client.
- **Storage:** store `embedding_model` with each vector (for example `voyage-4-nano:q8_0@1024`). Never put vectors from two different models in one column.
- **Fallback:** the hosted `voyage-4` uses the same vector space. A config switch (`EMBEDDINGS_PROVIDER=local|voyage`) can change provider without new embeddings.
- **Check on the first build:** compare a few local vectors with reference vectors. Use the transformers or sentence-transformers code on the model card for the reference.

## 7. Engine rules (`apps/engine`)

- **Stack:** Python 3.12+, `uv`, FastAPI, Pydantic v2, pydantic-settings, NumPy/pandas, PyPSA, Shapely/GeoPandas when needed. Use `ruff` (lint and format), `mypy` and `pytest`.
- **Stateless:** the engine never writes to the database.
  - It gets its inputs in the request, or reads the versioned views in the Postgres schema `engine_v1` through the read-only role `engine_ro`.
  - It never reads the Drizzle tables directly. If a view must change, add `engine_v2`.
- **Contract:** the Pydantic models are the contract. Export `openapi.json`, then generate the TypeScript types in `packages/engine-client` (openapi-typescript). CI fails if the generated files are old.
- **Every response contains** `engine_version`, `assumptions` (each value with its source) and `data_origin: "model"`.
- **Planned endpoints:**
  - `POST /v1/delay/estimate`:
    - `delay-v1` rules: permit stage and risk categories give base, stressed and severe months, and an equipment price shock;
    - a Monte Carlo layer gives P10, P50 and P90.
  - `POST /v1/finance/compare`:
    - `delay-cost-v1`: Baseline vs Unmitigated vs Mitigated, with a CAPEX breakdown, NPV and an exact BCR;
    - expected exposure Σ wᵢ × ΔNPVᵢ, using only weights from the user. Reject weights that do not add up to 1.
  - `POST /v1/financial-analysis/*` (separate financial & economic risk module; see `docs/FINANCIAL_ANALYSIS.md`):
    - `valuation` (`finance-v4`: `full_project` / `forward_looking` DCF, budget variance, fractional timing, sensitivity), `capex`, `system-impact` & `deferred-benefits` (`impact-v1`), `funding` & `interest-exposure` (`financing-v1`), `risk-exposure` & `mitigation` (`risk-v1`).
  - `POST /v1/grid/screen`: DC load flow and N-1 on the BE and DE grid, for an asset outage or a project delay. Unserved energy × VoLL, with the source of the VoLL value.
  - `POST /v1/grid/zonal` and `POST /v1/scenario/zonal` (since `engine-0.4.0`): the PyPSA zonal market model `zonal-pypsa-v1` (`engine/grid/zonal.py`), solved per request with HiGHS (BE, DE, NL, FR, GB as an external market; 2026 fleet; clustered linearised unit commitment; baseline and risk case, about 10 s). `/v1/scenario/zonal` takes the body of `/v1/scenario/run` and an optional hourly weather forecast (`weather-drive-v2`, user decision 2026-12-10: temperature moves the load; the 100 m wind speed gives the wind output, which is 0 below the cut-in speed of 3 m/s and 0 above the shutdown speed of 25 m/s; the cloud cover gives the solar output, the clear-sky output of the hour × (1 − 0.75 × C³) with the cloud cover C from 0 to 1, where the clear-sky output comes from the position of the sun at the point of the zone; a forecast with no cloud cover keeps the rule of v1, the shortwave radiation; the web sends the Open-Meteo forecast for the hours of the scenario, with the cloud cover and the point of each zone). The web runs it after each scenario run and stores it in `sim_run` (kind `grid_zonal`); see `docs/LIVE_SIMULATION.md`.
  - `POST /v1/scenario/draft`, `POST /v1/scenario/followup`, `POST /v1/scenario/check`, `POST /v1/scenario/run` (the scenario builder, TASKS.md T5.7, in place since `engine-0.2.0`; `check` since `engine-0.3.0`):
    - a draft is a `scenario-spec-v3` document (outage, large load, price or policy shock, project delay, winter stress, solar surplus) from the rule drafter (`scenario-drafter-v1`, `scenario-builder-v1`). The draft response also gives the trusted context for a Claude draft (`packages/ai`, TASKS.md T6.6);
    - `check` takes the drafts of another drafter (the Claude draft `scenario-draft-v1`) and gives proposals. It refuses a draft that is not a valid spec, or that names a line, substation, plant or project that the model or the request does not have, with the reason. Each drafter must use it before a person sees its drafts;
    - a run gives: the DC load flow of the baseline and of the risk case (`dcflow-gridkit-v4` on the grid model `ptdf-gridkit-v1` with `load-allocation-v1`; since v3 with the 2026 fleet, `availability-2024-v1`, merit-order dispatch with imports, `load-cap-v1`, 150/70 kV backfeed `backfeed-v1`, winter ratings `seasonal-rating-v1`, the materiality rule `materiality-v1` for new overloads and the frequency nadir of a generation trip `freq-timeline-v1`; rules in `engine/grid/physics.py`; since v4 (`engine-0.10.0`, user decision 2026-12-10) the upper limit of the output of each plant is its nominal power: `fleet-calibration-v2` never puts a plant of the list above its nominal power, and the part of the 2026 fleet that the list does not name is one entry for each country and fuel, with no place, spread over the load substations of the country by the load shares; `merit-order-response-v2` has no 90 % limit and no output above the limit, and load that no unit can supply is reported as `shortage_mw`, with no cost; the market model keeps its fleet value of 90 % for the dispatchable blocks; since `engine-0.8.0` an outage or a large load with the conditions `normal` takes the wind, the sun and the temperature effect on the load from the weather forecast of its hours, as their mean over those hours, `weather-flow-v2` in `engine/grid/weather_flow.py`, with the rules of `weather-drive-v2`; another condition is the what-if and keeps the table, user request 2026-12-10), the cost items for Elia with a formula and a source for each, over the duration of the spec (`elia-cost-v3`, `unit-costs-v1`), the price change of a price or policy shock from the zonal market model `zonal-pypsa-v1`, solved in the run over each hour of the duration up to 168 h (since `engine-0.7.0`, `scenario-engine-v3`; the response holds the solve as `market`, and the web stores it as the market model of the run; the rule of thumb `merit-order-rule-v1` is removed, user decision 2026-12-10: the input of the person is the truth), the cost of a project delay (`delay-cost-v1`) and the ranked actions with the evidence gate (`actions-v2`);
    - the caller sends the event and the stored load. The engine reads no database for a scenario. The web sends no project list since 2026-12-10 (user decision, §1), so the engine refuses a project delay from the web; the type, the request field `projects` and `delay_finance` are still in the engine, because the cost-of-disruption endpoint of the financial module reads them;
    - exception to the input rule above: the grid model data (the GridKit extract of troullos, a WRI plant list, GeoNames population; all CC BY 4.0) is in the engine package (`engine/grid/data/`), until TASKS.md T5.4 and T5.5 change it to the T3.5 topology. It is public reference data, not Elia or 50Hertz data. Each result shows its limits.
  - `POST /v1/scenario/flows` (since `engine-0.9.0`; `flow-field-v2` since `engine-0.10.0`; `engine/grid/flow_field.py`, `engine/scenario/flows.py`): the flow of every line of the grid model for the body of `/v1/scenario/run`, for the simulation on the live map (TASKS.md T7.15). It gives the baseline and the risk case as columns (id and the two buses of each line, MW, loading in %, and the state: `out`, `overload` by `materiality-v1`, `watch` at 70 % by `grid-risk-v1`, `derated`), the cut-off substations with their backfeed, the plants that change output (each with its nominal power; `listed: false` is a part of the fleet that the plant list does not name: it has no place and no mark on the map), the dispatch by country and the lost link. The web asks for it when a run plays on the map and stores the answer in `sim_run` (kind `scenario_flows`). `/v1/scenario/run` and the stored runs do not change. A scenario type with no load flow gives HTTP 422. The id of a line is not unique in the grid file: a line is its id and its two buses.
  - `POST /v1/report/scenario` (since `engine-0.5.0`): the PDF report of a stored scenario run (`scenario-report-v1`, with the escalation and procedure rules `sop-v1` and the affected assets `affected-v1`; `engine/report/`, fpdf2). The caller sends the stored run response, its event with up to 4 sources and the two texts of "State and situation". With `render_pdf: false` the answer has only the content, the facts for a text writer and the rule texts; with the texts it also has the PDF (base64, 2 A4 pages). Every number, level, map point and source row comes from code. See `docs/SCENARIO_REPORTS.md`.
  - `GET /health`.
- **Defaults:** default budgets and costs are not Elia data. Label them `illustrative_screening_default`, as troullos `delay-v1` does.
- **Hazard rasters** (flood, fire) are converted once by a script into PostGIS layers. The engine does not sample rasters per request.

## 8. Sourcing rules

Use this order. Do not use a headless browser.

1. Official APIs and open-data portals with a stated licence.
2. GDELT for global news. Licensed news APIs are possible later.
3. RSS/Atom feeds and news sitemaps from outlets, regulators and TSOs. Use a real feed parser that reads both RSS and Atom.
4. Plain HTTP fetch of pages that permit it. Obey robots.txt, limit the rate, and send a clear User-Agent with no personal data.

Further rules:

- If a source needs JavaScript and has no feed or API, record it as a gap. Never get past HTTP 403, bot protection or a paywall.
- Every source has a row in `source` with its licence, terms and robots.txt decision. A source whose terms nobody has checked stays `enabled = false`.
- **Article text:** keep the full text internal, for analysis only, and delete it after `RAW_RETENTION_DAYS`. Show only the title, the link, the outlet and our own summary. This follows EU DSM Directive Art. 4 (text and data mining unless the owner opts out in a machine-readable form). It is not legal advice.
- **Do not use ACLED.** Its licence limits AI/LLM use.

Initial sources. Check the terms of each one before you enable it.

| Source | What it gives |
|---|---|
| GDELT DOC 2.0 | Global news in many languages. You must cite GDELT and link to it. Themes: grid security, project permits, protests in Brussels and Berlin, hybrid threats, geopolitics, global grid threats, outages and weather (the queries are in the source seed, `packages/db/src/seeds/sources.ts`). GDELT answers HTTP 429 to fast clients: send at most 1 query every 5 s, with backoff. |
| GDELT 2.0 GKG files (`data.gdeltproject.org/gdeltv2`) | The second GDELT path, with no request limit: one file for each 15 minutes, with the URL, the page title, the themes and the places of each article. The adapter keeps only the rows with a grid signal (EN, NL, FR, DE). Use it when the DOC API answers HTTP 429 (it did on the event network on 2026-12-09). The same citation rule applies. |
| Press RSS | The Brussels Times, POLITICO Europe, VRT NWS, rbb24; trade press (Energy-Storage.news, pv magazine, offshoreWIND.biz, Clean Energy Wire) |
| Regulators and TSOs | CREG, VREG, CWaPE (RSS), Brugel, 50Hertz newsroom, EU DG Energy and ACER (RSS). The Elia and Elia Group newsrooms refuse clients (HTTP 403): record them as gaps. |
| Berlin police assembly list (berlin.de, Versammlungsbehörde) | Official list of registered demonstrations in Berlin |
| netzausbau.de (Bundesnetzagentur) | Status of the BBPlG/EnLAG projects (50Hertz projects first) |
| ENTSO-E Transparency Platform API (`ENTSOE_API_TOKEN`) | Generation and transmission outages for BE and DE |
| ENTSO-E TYNDP 2026 project portfolio | European transmission and storage projects |
| PyPSA-Eur OpenStreetMap grid (Zenodo, ODbL) | Grid topology, 220–750 kV |
| TED tender API | Tenders for cables, transformers and switchgear (supply-chain signals) |
| Meteoalarm, Copernicus EFAS/EFFIS, Open-Meteo | Weather warnings, floods, fires, weather (Open-Meteo free tier is non-commercial) |
| Elia Open Data, JAO Publication Tool (Core) | Grid context: load, wind, solar, congestion |
| Commodity prices (`data/reference`) | Grid Material Cost Index. Yahoo Finance data is for non-commercial use only. |
| Reddit (optional) | Social chatter. It never corroborates. Store no usernames. |
| UCDP | Conflict events (bloom.ai has an adapter) |

## 9. Engineering standards

- **Contracts first:**
  - The Drizzle schema in `packages/db` is the only schema owner. Each change is a generated, reviewed migration.
  - Queue payloads and DTOs are Zod schemas in `packages/shared`.
  - The engine contract is OpenAPI.
- **Idempotency:** use content hashes and upserts. A job that runs two times gives the same result.
- **Versioned logic:** each of these has a version:
  - taxonomy (`taxonomy-v1`);
  - pre-filter (`prefilter-v3`: no list of tracked projects, and the name rule is the name of Elia or 50Hertz), clustering (`cluster-v2`: no join on a shared project), evidence status (`evidence-v1`), classification prompt (`classify-v5`: one list `projects` with the names of the grid projects of the item, in place of `tracked_projects` and `other_projects`; the other instructions are those of v4, so migration 0011 keeps the stored v4 results as v5 and the worker does not rate the events again), event gate (`gate-v1`), story merge prompt (`merge-v1`);
  - brief (`brief-v1`), actions (`actions-v1`);
  - alert rules (`alert-v1`, TASKS.md T4.3, user request of 2026-12-10: the rules heatmap part B for events and weather items, with the inputs of a news event from part A and the Elia Group substations of `apps/worker/src/score/sites-data.ts`, built by `node apps/worker/scripts/build-sites.mjs`; it replaces the interim rule `alert-v0`, an alert for each "act now" event);
  - alert bot until T6.1 is done (TASKS.md T6.2): the daily digest (`digest-v1`), sent to Slack, Microsoft Teams (decision D1, 2026-12-10) and email;
  - scenario prompts of the web (`packages/ai`): the chat of `/operations/scenarios` with its tools (`scenario-chat-v10`: a title says only what fails, how much and for how long, with no tags in parentheses, user request 2026-12-11; v9: no project delay scenario and no tracked projects, user decision 2026-12-10; v8: Claude never asks for the conditions, because the weather forecast of the run drives the market model and (since `engine-0.8.0`, now `weather-flow-v2`) the DC load flow; it sets them itself: normal, a condition that the person names, or the condition of the hazard of a weather forecast item, user request 2026-12-10; v7: the engine gives the price change of a price shock from the market model; v6 can start from a stored weather forecast item: the tool `find_weather_forecasts` and `weather_id` of `draft_scenarios`, user request 2026-12-10; v5 adds the disruption `interconnector_outage`; v4: Claude names the assets near the place and asks for the numbers before it creates a scenario, with the tool `ask_person`, which the page shows as a form with steps in place of the text box; one chat keeps many scenarios, a create adds one and an update changes the current one; the engine calculates each version at once), the Claude draft of `POST /api/scenarios/draft` (`scenario-draft-v1`; no page uses it since the page of T7.13 is removed);
  - scenario builder in the engine: spec (`scenario-spec-v3`), rule drafter (`scenario-drafter-v1`, `scenario-builder-v1`), result (`scenario-engine-v3`), grid model (`ptdf-gridkit-v1`, `load-allocation-v1`), DC load flow (`dcflow-gridkit-v4`, with `fleet-calibration-v2`, `availability-2024-v1`, `merit-order-response-v2`, `load-cap-v1`, `backfeed-v1`, `seasonal-rating-v1`, `materiality-v1`, `freq-timeline-v1`; since `engine-0.6.0` also the additive outputs `grid-risk-v1` (frequency timeline, unserved range, redispatch by TSO, N-1 watch at 70 %) and the disruption `interconnector_outage`, `interconnector-outage-v1`; since `engine-0.8.0` the weather forecast of the hours with the conditions `normal`, now `weather-flow-v2`; since `engine-0.10.0` the upper limit of the output of each plant is its nominal power, user decision 2026-12-10), cost rules (`elia-cost-v3`, `unit-costs-v1`), actions (`actions-v2`), zonal market model (`zonal-pypsa-v1`, with the weather forecast `weather-drive-v2`: wind limits at 3 and 25 m/s, solar output from the cloud cover; since `engine-0.7.0` it also gives the price change of a price or policy shock, in place of `merit-order-rule-v1`), the flow of every line for the live map (`flow-field-v2`, since `engine-0.10.0`; v1 since `engine-0.9.0`);
  - outages (TASKS.md T3.9): the place of an outage from the names (`outage-match-v2`: a plant of the map's plant layer of the same country and fuel family, the line between two Elia stations, or the station of a transformer; v2, with the Elia data of 2026-12-10: a line needs both of its stations) and the map layer (`outage-layer-v2`: the outages that are not cancelled and cover the time now, one item for each plant, line or station; v2: a line with a notice from each of its two operators is one item and the notice of Elia counts, a transformer is an item at its station, and each item names its sources);
  - live map style (TASKS.md T7.8, user request of 2026-12-10): the colours, line widths, marks and layer order of all map layers (`map-style-v3`, `components/map/palette.ts`, rules in §10; v3 gives each mark a high contrast against the light basemap), and the events on the map (`event-radius-v2`: a dot; a ring around the dot when the place is a region or a country; the area of the place precision only for the event under the pointer or in the panel);
  - live map scenarios (TASKS.md T7.15): the simulation of a stored engine run on the map (`map-scenario-v4`, `components/map/scenario-model.ts`, user request of 2026-12-10: designed again from zero. A playback with chapters on one clock: before, event, the first 15 minutes (the frequency curve, when the engine gives one), new flows, the hours of the market model (when it is stored), result. The map draws the grid model of the engine with the flow of every line (`flow-field-v1`); the states of the lines come from the engine, and the web rule "stressed at 80 %" is removed. The display rules of the web: a line is in the story when the engine marks it or when its flow changes by 30 MW or more and by 12 % or more of the largest change, at most 60 lines; the new state goes out from the asset by distance, which is a display order and not a time model. The stages SIGNALS, ESCALATION and ACTION are removed: they had no data. v3 removed the three demo stories, with their synthetic posts, their timeline and the table `scenario_story`, so the map plays only stored engine runs, and the scenario picker lists only the runs that the map can draw);
  - scenario reports: the report (`scenario-report-v1`), its escalation and procedure rules (`sop-v1`) and affected assets (`affected-v1`) in the engine, and the two texts of Claude (`report-text-v1`, `packages/ai`: code rejects a text with a number or a source ID that is not in the input, and then the report has the rule texts);
  - extreme-weather forecast in the worker (`wx-forecast-v1`, docs/WEATHER_FORECAST.md), with the rules heatmap part B and the SOP rulebook (`sop-v1`);
  - stored load in the scenario run (`grid-load-v1`, `apps/web/lib/server/scenarios.ts`): the newest `observation` of `<cc>.load` at or before now, at most 24 h old, as `grid.live_load_mw` (now DE, FR and NL of the market snapshot, `data_origin` reference; no BE load until T1.11);
  - prompts and engine models.
  - Each score stores its explanation JSON next to its value.
  - When you change the logic, increase the version and update this file.
- **Configuration:** use environment variables only. Validate them at start-up with Zod (TypeScript) or pydantic-settings (Python). Keep `.env.example` current. Never put secrets in code or logs.
- **Logs:** Pino JSON in TypeScript, JSON logging in Python. Every log line of a job carries its job ID and source.
- **No state on the local file system** in any service.
- **Tests:**
  - Vitest for TypeScript, pytest for Python.
  - Parser tests use recorded raw payloads.
  - The LLM stages have an eval suite, ported from `bloom.ai/lib/eval`.
  - Add a backtest on known delays with public dates (for example SuedOstLink).
- **Quality gates:**
  - TypeScript `strict`, with ESLint and Prettier.
  - Python ruff and mypy.
  - GitHub Actions runs lint, typecheck, test, the generated-client check and the image builds.
- **Package manager:** `pnpm` only (never `npm`). Python uses `uv`.
- **Commits:** small and focused. Do not commit `.env` or data dumps.

## 10. Web rules (`apps/web`)

- **Next.js 16** has breaking changes. Before you write Next.js code, read the guide in `node_modules/next/dist/docs/`.
  - `next dev` writes `apps/web/AGENTS.md`. Do not edit that file.
  - `apps/web/CLAUDE.md` imports it with `@AGENTS.md`.
- **Data fetching:**
  - Server components read through `packages/db`.
  - Client components use TanStack Query with a central query-key factory (the bloom.ai pattern).
  - **Never fetch data in `useEffect`.**
- **UI:** Tailwind v4 and shadcn/ui. MapLibre GL for the map, because it draws many lines and polygons. shadcn charts (Recharts) for charts. Each button and each clickable row shows the pointer cursor (user request, 2026-12-10): Tailwind v4 gives a button the default cursor, so `components/ui/button.tsx` adds `cursor-pointer`, and a clickable element that is not a `Button` adds it itself.
- **Theme:** one light theme. The user asked for a new blue palette on 2026-12-09 (it replaces the mist, deep blue, cyan and slate palette of the same day). All greys are blue greys (OKLCH hue 255–260). It follows the 60-30-10 rule:
  - 60 %, surfaces: the page `#F8F9FB` (`background`); cards and popovers are white (`card`, `popover`).
  - 30 %, greys: the frame (sidebar and top bar, `sidebar` tokens) and the grey panels `#EDF0F4` (`secondary`); borders `#DFE2E7` (`border`) and `#CBD0D7` (`border-strong`, `input`, `track`). The frame is grey, not blue (user rule).
  - 10 %, blue `#1660CA` (`primary`): primary actions, links, stat numbers, live marks, "Prepare", focus (`ring`, `ring-soft`).
  - Two signal colours, for status only, never for decoration: critical red `#C92A28` (`critical`, `destructive`): "Act now", errors, sources that disagree; model violet `#694DAF` (`model`): model output and synthetic data.
  - Text: ink `#131B27` (`foreground`), soft ink `#39404C` (`foreground-soft`) and `muted-foreground` `#5E656F`. Each text colour has at least 4.5:1 on every surface where it is used; the values are in the comment of `globals.css`.
  - Use only the tokens of `apps/web/app/globals.css`. Do not add other colours, and do not use the default Tailwind colour scales (`emerald-*`, `red-*`).
  - **Never put an opacity modifier on a colour** (`bg-primary/80`, `text-foreground/75`, `ring-ring/50`), and never mix a colour with `transparent` (user rule, 2026-12-09). Each state has its own solid token: `*-hover`, `*-subtle` (a tint behind text of the solid colour), `*-border`, `ring-soft`. If a state has no token, add a solid one to `globals.css`.
- **Layout:** the dashboard layout of bloom.ai, without its search, refresh, version and user parts (2026-12-09). A sidebar (`components/app-sidebar.tsx`; it collapses to icons only with the button in the top bar: no rail, no keyboard shortcut; it is a sheet on phones) and a sticky top bar (`components/top-bar.tsx`: sidebar button, breadcrumb, and at the right only a state that changes; user review of 2026-12-10, the grid scope text is removed). At the right: "N events to act now" (a link to `/monitoring/events`, only when an active event is at level 3); the age of the data ("Updated 4 min ago", or "No update for 2 h" after `DATA_STALE_AFTER_MINUTES` with no ingest run that succeeded, "No data yet", "Pipeline paused"); the UTC clock. A state that needs attention has a red dot and ink text, not red text. The bar reads `GET /api/status` each minute (`lib/server/status.ts`). The bar shows no simulation state (user request of 2026-12-15: the violet pill with the scenario and the chapter is removed; the map shows the simulation). The sidebar has the menu of bloom.ai (user request, 2026-12-10): collapsible sections (Monitoring, Operations, Administration) with their pages as sub-entries, and no group labels. The section Administration has two pages. Settings (`/administration/settings`, user request of 2026-12-11): its one block is "Notifications" (user request of 2026-12-11): one row for each alert-bot channel (Slack, Microsoft Teams, Email) with a plain on/off switch (`components/settings/notification-channels.tsx`, `components/ui/switch.tsx`; `GET` and `PATCH /api/settings/notifications`, `lib/server/notify-settings.ts`; the list of channels is `NOTIFY_CHANNELS` in `packages/shared`). It does not show if the worker has a webhook or SMTP for a channel, or if `NOTIFY_MODE` is `sandbox`. Logs (`/administration/logs`, user request of 2026-12-11): a table with pages of every `notification` row, newest first (`components/logs/notification-log-table.tsx`, `GET /api/notifications`, `lib/server/notification-log.ts`): the time (UTC, with seconds), the channel, the notification (its kind from its alert, event, weather forecast item or digest: event alert, weather alert, daily digest, test message; the alert level; the event headline, or the place and the hazard, below it; a synthetic event shows its label) and the status (Sent; Failed with the stored reason; Recorded, which is sandbox mode and not sent). The web only reads the rows: the worker writes them. The Media Sources page is removed (user request of 2026-12-10: all of its content was typed in the code). Several sections can be open at the same time: a click opens or closes only its own section, and the section of the current page opens when the page changes. Add each new page to its section in `NAV_SECTIONS` in `app-sidebar.tsx`. Only the sections have icons, and the three shapes must differ (user review, 2026-12-10): `Activity` for Monitoring, `Zap` for Operations, the gear `Settings` for Administration.
- **Paths** (user request, 2026-12-10): each page is under the path of its sidebar section: `/monitoring/live-grid-map`, `/monitoring/signals`, `/monitoring/events`, `/operations/scenarios`, `/administration/settings`, `/administration/logs`. The last part of the path is the sidebar label in kebab case. The top-bar breadcrumb is "Elia Group", then one item for each part of the path (`/operations/scenarios`: Elia Group > Operations > Scenarios). `next.config.ts` redirects `/`, the section paths and the old paths (including `/operations/scenario-builder/...`, `/events`, `/balancer`, ...) to a page (`/administration` goes to the Settings page, and `/administration/media-sources` to the live map). The Grid Balancer page (`/operations/grid-balancer`) is removed (user request, 2026-12-10): its paths go to the live map, whose scenario panel shows the numbers of a scenario (TASKS.md T7.15).
- **Map first** (the layout of the demetra project, 2026-12-09): the page `/monitoring/live-grid-map` (`app/monitoring/live-grid-map/`; `/` goes to it) is a full-size MapLibre map of the Elia Group area (`components/map/`: zoom buttons, metric scale, attribution; OpenFreeMap "positron" basemap) with the chat button in its bottom right corner (`components/chat/chat-widget.tsx`; not connected until T6.5). The map is a fixed layer under the sidebar, with the full width of the window, so it does not resize or move when the sidebar opens or closes (user request, 2026-12-09). Keep the desktop sidebar fixed and solid above it, and keep `--sidebar-width`, `--sidebar-width-icon` and the `h-12` top bar: the map reads them. The map shows the grid, the signals (events, weather forecast, outages) and the stored scenarios. Its style is `map-style-v3` (user requests of 2026-12-10: a map that is clear and easy to understand, with no icons and with fewer lines and dots, and marks with a high contrast against the light basemap; the rules are in `components/map/palette.ts`, and the colours are the `--map-*` tokens of `globals.css`):
  - **Hue has one meaning each.** Blue is the Elia Group grid: Elia, 50Hertz, the lines across the Belgian border and the HVDC links Nemo Link, ALEGrO and Kontek. The grid data (OpenStreetMap) has no operator, so the area is the rule: a line is blue when one of its ends is in Belgium or in the control area of 50Hertz (7 German states, with the state borders of Natural Earth, `scripts/fifty-hertz-area.json`). So a line to a neighbour operator is also blue. Grey is every other operator. Ink is a plant or an outage. Red and orange are only the action levels (Act now, Prepare) of an event, a forecast item or a scenario result. Do not give a layer a colour of its own, and do not colour by fuel or by voltage.
  - **Lines:** the voltage is the width of a line. A dashed line is an HVDC link or a planned line. Every colour is solid (no opacity). The 150 kV and 70 kV lines of Belgium are a light blue (OpenInfraMap tiles, drawn only inside Belgium, `belgium-area.ts`).
  - **Marks, no icons:** a hollow dot is a substation; a square is a plant (three sizes by MW, the small ones only close up, hollow when it is not in operation; `map-symbols.tsx`); a ring around a square is an outage of a plant, and a ring around a hollow dot is an outage of a transformer in a station; a dot is an event; a diamond is a forecast item.
  - **Contrast (v3):** a mark is the strongest thing on the map. The basemap is light (land `#f2f3f0`, water `#c2c8ca`), so a mark is dark or has a dark edge of its own hue: 6:1 or more on the land and 4:1 or more on the water, with a white halo around it. A line has 3:1 or more on the land. The values are in the comment of the `--map-*` tokens. A plant is ink, and a plant or a substation of another operator is dark grey (`--map-partner-mark`), darker than the grey lines. Red and orange alone are too weak on the land, so an event dot and a forecast diamond always have their dark edge (`--map-act-edge`, `--map-prepare-edge`). A mark is smaller when the map is far out.
  - **Order:** `layer-order.tsx` gives each layer its slot, so data that arrives late does not cover a mark. The lines are below the place names of the basemap. The basemap is quiet: its roads show only from zoom 9, so that a grey line is a grid line; its place names are grey and not black; its city dots are removed, because they look like marks. A place name moves away from a plant, an event or a forecast item, or it hides, so a mark does not cover a part of a name.
  - **Legend and layers:** the legend in the bottom left corner (`map-legend.tsx`) is also the layer control. A row with a switch is a layer: Belgium 150 and 70 kV, Other operators, Planned lines, Substations, Plants, Events, Weather forecast, Outages. All are on at the start, but not the plants (user request, 2026-12-10). The Elia Group lines have no switch. A row has no text under it (user request, 2026-12-10): what its marks mean and where its data comes from is the tooltip of the row, and the panel of a mark gives its source. The bar in the top left corner has only the scenario picker, "Simulate" and the three views (Belgium, Elia Group, Europe).
  - **Panel:** a click on a mark opens the panel next to the legend (`AssetInspectorCard`): what it is, its name, its facts as rows, and the source. Plain text, no badges.
  - **Emergency toast** (user request, 2026-12-11; `components/map/emergency-toasts.tsx`, `GET /api/alerts/emergency`): the map asks for the newest Emergency alerts (`alert-v1` severity 3) of active events every 5 s. The alerts that exist when the map opens are known; each later one slides in as a toast in the top right (Sonner, headless `toast.custom`; one `Toaster` in the root layout, `components/ui/sonner.tsx`): a red dot, "Emergency", the time in UTC, the headline, the place, and "Show on map" (it ends a simulation, turns the events layer on, flies to the event and opens its panel; a jump with reduced motion). The toast stays until a person closes it. A synthetic event says so in the toast and in a "Data" row of its panel.
  - **Simulation** (`map-scenario-v4`, TASKS.md T7.15, user request of 2026-12-10; `scenario-model.ts`, `scenario-layers.tsx`, `scenario-timeline.tsx`, `scenario-panel.tsx`, `scenario-charts.tsx`, `playback.ts`): "Simulate" plays the chosen engine run as a playback with chapters. Every mark and every number is a function of the time of one clock, so a person can pause, go back and drag the playhead. While it plays, the signals, the legend and the chat hide, and the map draws the grid model of the engine (`GET /api/grid/model`) in place of its 220-380 kV layers, because the engine calculates on that grid: quiet lines (light blue for Elia Group, grey for the others), and the lines of the story strong, with white dashes that move in the direction of the power flow (base case, then risk case). The colours keep their meaning: blue is a line in its limits, orange a line to watch (above 70 %, or with a reduced rating), red a line above its rating, and a red dashed line is out of service. A red dot is a substation out of service, an orange hollow dot a substation that is cut off, an ink square a plant (hollow: out of service). In the market chapter one violet link for each border of the zonal market model shows the flow of the hour, with the price of each zone; violet is model output that is not a part of the grid. The timeline at the bottom has the sentence of the chapter (written by code from the engine numbers), play and pause, one segment for each chapter, the speed and "Show the area". The panel at the right has the head ("Model output, not a measurement" in the model violet, then the title of the scenario; no type label and no engine version in it, user request of 2026-12-11: the title says what fails), the facts of the chapter as rows (a row with a mark is the legend of that mark), the frequency curve and the hourly price as small SVG charts with a cursor at the playhead, and in the last chapter the stored result with the ranked actions (owning team, horizon, euros at stake, evidence gate) and the PDF report. There is no stage for a chosen action: the engine does not calculate the grid after an action. The footer of the panel gives the method and the engine version; when the flow field comes from a newer engine than the stored run, it gives both versions, and the result chapter shows the stored run. Without a flow field (the engine is down, or the type has no load flow) the map draws only the lines of the stored run and says why. The camera goes to the view of each chapter until a person moves the map. Reduced motion: no camera flight, no moving dashes, no ring at the event.
  - **Removed, do not add again without the user:** the DSO zones and their markers, the lines under 50 kV, the wind turbine and solar dots, the 50Hertz zone polygon, the plant icons and fuel colours, the weather icons, the row of toggle chips.

  Events (`components/map/europe-grid-layers.tsx`, `event-radius-v2`): each active event with a point is a dot in the colour of its action level. Event pins of the old form and the event side panel remain removed. The point comes from Claude with a place precision, so the map must not show a centre as a known site: an event whose place is a region or a country has a ring around its dot, and the event under the pointer or in the panel shows its area on the ground (site 3 km, city 10 km, region 40 km, country 120 km). The panel of an event has our headline and summary, the place with its precision, the confidence, and the links "Make scenarios" and "Event list". The extreme-weather forecast (`wx-forecast-v1`, docs/WEATHER_FORECAST.md: the worker job `weather` makes it at 05:15 and 17:15 UTC from the Open-Meteo ensembles and stores it in `weather_run` and `weather_item`; `GET /api/weather/forecast`, `components/map/weather-layers.tsx`; no GitHub Action and no static file since 2026-12-10, user decision) is one diamond per place and hazard, Act red and Prepare orange. The tooltip of the legend row names the hazards, and a diamond has a label only when the map has more than one hazard; "Make scenarios" in its panel opens the scenario chat with the forecast as the first message (`?prompt=`, not sent). The outages (`outage-layer-v2`, `components/map/outage-layers.tsx`, `GET /api/outages/map`, TASKS.md T3.9) are a ring around each plant with units out, a dashed line between the two stations of a line that is out, and a ring around the station of a transformer that is out (dark and thick: forced; grey and thin: planned; the ring grows with the unavailable MW, the ring of a plant under 300 MW shows from zoom 7, and each ring has a small square or a hollow dot of its own for the zooms where the plant or substation layer hides its mark). The stored outages are two snapshots (`data_origin` reference): ENTSO-E for DE, FR and NL (10 Dec 2026), and Elia Open Data ods203 for the Belgian 380 and 220 kV lines, tie lines and phase-shifting transformers (9 Dec 2026; real data, user request of 2026-12-10). The panel of an outage names its sources with their dates, the tooltip of the legend row names both, and the tooltip gives the count of outages with no place. Elia gives no MW for a grid element, so its panel gives the reason in place of the MW. The Belgian plant outages are not on the map yet (T1.8). The grid around Belgium (`grid-layers-v3`: the 220-380 kV lines, substations, HVDC links and plants of Central Europe from the PyPSA-Eur OSM network `grid-osm-v1` and the fleet `fleet-ppm-v1`) is static GeoJSON in `apps/web/public/grid/`, built by `node apps/web/scripts/build-grid-layers.mjs`. Belgium itself stays on the Belgium layers, but all HVDC links come from this GeoJSON. Claude still gives the point of each event in the classification (since `classify-v4`, user decision 2026-12-09), with a precision level and a basis, and `GET /api/events/map` still gives the active events with a point. The other pages are in the route group `app/(pages)/`, which gives them the page width and the padding (the demo footer is removed, user request of 2026-12-11). The Scenario Builder is in `app/(focus)/`: no page width and no padding, because the page sets its own column (user request, 2026-12-10). The event list is `/monitoring/events`.
- **Event page** (`/monitoring/events`, designed again from zero on 2026-12-09, user request): one reading column of text, not a grid of cards.
  - A sentence gives the count ("Ten events to act on. One needs action now."). The list has one section for each action level (`components/events/action-level.tsx`), and one note at its end says how the texts and the confidence are made.
  - The column is at the left, as the other pages, with the width `max-w-4xl` (user request of 2026-12-10, the design of the Signals page again). A filter bar is above the list (the controls of `components/filter-controls.tsx`): the view switch, then selects for the kind of news, the country (the kinds and the countries that the events of the view have, `options` of `GET /api/events`), the category and the confidence.
  - An event is text (`components/events/event-item.tsx`) with one left edge: the kind, the categories and the place, the time with its age, our headline and summary, then a paragraph with a lead-in label ("Why it matters:", or "Not listed:" and "Assessment:" in "All signals"), then a strip of three facts in equal columns, the same for every event: "Confidence" (the percentage, its reason below), "Sources" (the outlets, the count of the other articles below) and "Scenarios" (the link "Make scenarios", the scenario chat with the event, TASKS.md T7.17; below it the count of runs, which opens the newest scenarios made from the event below the strip, each a link to the live map, with the note that they are model output). Do not put badges, chips, meters or icons on an event.
  - Do not add stat tiles or a side panel to this page. The panel "How to read an event" and the pipeline numbers are removed until the user agrees a new form (TASKS.md T7.12).
- **Signals page** (`/monitoring/signals`, TASKS.md T7.16, user request of 2026-12-10): the start of one "Signals" page for the fetched items and the events. Now it is a table of all fetched items (`components/signals/article-table.tsx`, `GET /api/articles`), with pages, before the pipeline filters them: one row for each UTC day, then rows of time, title (outlet and language below it), result of the pre-filter with its rule, source with its tier and fetch time. A filter bar is above the table, outside it (`article-filters.tsx`, the controls of `components/filter-controls.tsx`, which the event list also uses): a switch for the result (all, passed, skipped) and selects for the rule, the language, the tier and the source (user request, 2026-12-10). It shows no demo scenario, no simulation controls, no source tiles and no synthetic posts (the demo stories and their posts are removed from the app, user request of 2026-12-10). A row shows only the title, the link and the outlet of an article (§8).
- **Scenario Builder page** (`/operations/scenarios`, sidebar label "Scenarios", TASKS.md T7.14; it took the path and the sidebar place of the old page "Scenarios" of T7.13, which is removed, and `next.config.ts` redirects the old paths `/operations/scenario-builder/...` (user request, 2026-12-10); designed again from zero by the user on 2026-12-10; the main chat of the journey-jolt project is the reference): a full-page chat (`components/scenario-builder/scenario-studio.tsx`). It starts with only the title "Create your own scenarios" and one plain text box, one line high, in the centre of the page. The first message moves the box to the bottom left (FLIP with the Web Animations API, translate only, 400 ms, `--ease-in-out-strong`; no move with reduced motion), the title fades out, and the page becomes the chat: the messages in the left column (your message at the right of it, Claude's text and one line for each tool step at the left), the box fixed at the bottom with the model-output note under it. The box is one element in both states (`composer.tsx`), with the same width (`layout.ts`). A column slides in at the right (user request, 2026-12-10; the right column of a Claude project page is the reference; `scenario-panel.tsx`): the generated scenario with its title, the engine headline, the version, "Run in map" (the live map, `?scenario=<runId>`) and "PDF report" (`report-button.tsx`, user request of 2026-12-10: the first click makes the report of the run and stores it, with the label "Writing…" while it works; then "Open report" opens the stored PDF in a new tab, in every chat that shows the run, with no text under it; the box keeps one width and only the label changes, with a 200 ms fade from a 2 px blur), then one row for each part of its details (inputs, grid impact, cost for Elia, market model, actions, assumptions and limits); each row opens its own dialog (user request, 2026-12-10), so the column keeps its height, the scenario stays in view and the column does not scroll. The chat does not show the details. Below 56rem of page width the scenario opens in a sheet from the bottom. Each chat has its own page, `/operations/scenarios/<chatId>` (user request of 2026-12-10): the start page has a new chat id for each visit, and the first message puts the address of the chat in the address bar (`history.replaceState`, so the chat stays on the screen). The chat route stores each turn at its end in `scenario_chat` (the message and the lines of the answer; `lib/server/scenario-chats.ts`), and the chat page builds the log, the scenarios, the history for Claude and the open questions again from them (`chat-replay.ts`). So reload, Back and a link open the chat as it was. Below the box of the start page, a separator line and a plain list "Scenario history" show the 5 newest chats (`recent-chats.tsx`): the event headline or the first message, the count of scenarios and the age; each line opens its chat. "See full history" opens a dialog with a search box and all chats (`history-dialog.tsx`, `GET /api/scenario-chats`; the search filters the titles in the browser, Enter opens the first match) (user request, 2026-12-10). From an event (TASKS.md T7.17, user request of 2026-12-10): "Make scenarios" opens a new chat page (`/operations/scenarios/new?event=<id>` gives a new id) that sends the first message at once. Claude names the assets near the place and asks for the numbers (what fails, all or part, how long, which conditions) before it creates a scenario. The questions are a form with one step for each question in place of the text box (`question-form.tsx`, user request of 2026-12-10; the question form of the Claude app is the reference): which asset first, then how much of it fails (a step that shows only for the chosen asset: a line in % of its rating, a plant in MW), how long. There is no step for the conditions: the weather forecast gives them (`scenario-chat-v8`, user request 2026-12-10). Each step has options with the default selected, an option can take a number, "Something else" is for an answer in words, keys 1 to 9 choose, and a close button gives the text box back. One chat keeps many scenarios: from the second one on, a list above the scenario (`scenario-list.tsx`) chooses the current one, and a change in the chat changes the current one. At the bottom of the right column, in its full width (below 56rem at the bottom of the sheet), the button "Delete scenario" (`delete-chat-button.tsx`, user requests of 2026-12-10: no fill, red text; a tint only on hover) opens a dialog that says what goes away; "Delete" in the dialog deletes the chat with the engine runs that only this chat has (their market model runs and PDF reports too; `DELETE /api/scenario-chats/<id>`, `deleteScenarioChat`), and the page goes to the start page. Motion of the chat (user request, 2026-12-10): Claude's text comes in word by word at a steady pace that catches up with the bursts of the stream, and each word fades in from a 2 px blur (`reveal-text.tsx`); while Claude thinks or a tool runs, a muted line with a moving band says so (`thinking.tsx`, the utility `text-shimmer` in `globals.css`; still with reduced motion). The page has no footer and no padding: it is in the route group `app/(focus)/`.
- **Logo** (user request, 2026-12-10): the eye logo that the user supplied, as a square SVG copy: `public/brand/grideye-logo.svg` (512 × 512, transparent outside the eye, white sclera). `components/logo.tsx` (`Logo`, `LogoMark`) shows that file. The same drawing is in `app/icon.svg`, `app/favicon.ico` (16, 32 and 48 px), `app/apple-icon.png` (180 px on white) and the scenario report PDF (`apps/engine/src/engine/report/assets/grideye-logo.svg`). The logo keeps its own colours (blue gradients), not the theme tokens. When the logo changes, change all of these files.
- **Labels:**
  - A record that is not live data shows its `data_origin` (`reference`, `model`, `synthetic`). A view that holds only live data says so one time, and does not put a label on each record.
  - Each metric shows a unit and a definition.
  - An event shows its confidence as a percentage, with the reason in words next to it (official source, independent publishers, one publisher only, sources disagree). Code calculates the percentage from the sources (`evidence-v1`). Claude does not set it. It is not a probability, and the view says so.
  - User decision of 2026-12-09: on the event, the percentage replaces the four evidence badges, and the LIVE tag is removed. The evidence statuses stay in the database (§11).
- **States:** each view has a loading state, an empty state and an error state.

## 11. Product rules (do not break)

- An event is one energy story that Elia Group must act on or prepare for. A person must be able to decide from the headline and the summary, with no need to read the articles. General news, background and energy news with no consequence for Elia Group are not events. A protest with no energy link is not an event: it belongs to the demonstration agenda.
- Never show model output or synthetic data as real data.
- Evidence comes before claims:
  - A syndicated copy never corroborates.
  - A social post never corroborates.
  - The evidence statuses are confirmed, corroborated, unverified and disputed.
- Permit and legal stages stay separate. Example: a draft is not a consultation, and an adopted law is not yet in force.
- A risk index is a weighted signal score, not a probability. Say so where it is shown.
- GRIDEYE does not replace operational grid-control or emergency systems.

## 12. Commands (planned: the skeleton task creates them)

```bash
pnpm install
docker compose up -d postgres redis embeddings      # infrastructure (set WEB_PORT, DB_PORT, ... if a port is busy)
pnpm db:migrate                                     # Drizzle migrations
pnpm db:seed                                        # reference seeds (the `source` rows); idempotent
pnpm dev                                            # web + worker (Turborepo)
pnpm --filter web dev                               # web only, when the other services run in Docker (docker compose up -d)
cd apps/engine && uv run fastapi dev                # engine
pnpm gen:engine                                     # engine types (packages/engine-client) from apps/engine/openapi.json
pnpm demo:emergency                                 # stage one synthetic Emergency event (Slack + map toast); needs the worker
pnpm demo:clear                                     # delete all staged demo events and their alerts
docker compose --profile web up --build             # full stack (the web container is in the profile `web`)
pnpm lint && pnpm typecheck && pnpm test            # TypeScript checks
cd apps/engine && uv run ruff check && uv run mypy . && uv run pytest
```
