# GRIDEYE — project instructions

Read this file before you write code. It records the architecture and the rules that the team agreed on 2026-12-09. Change this file only when the team changes a decision. The detailed task list is in [docs/TASKS.md](docs/TASKS.md).

## 1. Goal

Challenge text (from the organizer):

> This challenge focuses on enhancing situational awareness for large-scale grid infrastructure projects through AI-driven risk intelligence. You will design prototype solutions that gather and analyse publicly available information from news outlets, media sources, and other open datasets to identify emerging factors that could affect grid assets, construction projects, or future infrastructure planning. The objective is to strengthen risk assessment processes and improve decision-making for future grid investments.

Event: Elia Group challenge, UltraHack Grid Infrastructure AI Hackathon, Brussels, 9–11 Dec 2026. This repository is the team's final deliverable. The `grideye-troullos` repository is only a reference.

Scope:

- **Sources:** global. News and open data from any country, in any language (EN, NL, FR and DE first).
- **Grid:** the Elia Group area: **Elia (Belgium)** and **50Hertz (north-east Germany)**. The other German TSOs come later.
- **Tracked projects first:** Princess Elisabeth Island, Ventilus (incl. Gezelle substation), Boucle du Hainaut, Nautilus, TritonLink, SuedOstLink, and other 50Hertz projects from netzausbau.de.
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
- `/Users/apostoloskaramanis/Projects/grideye-troullos`: the team's Python proof of concept for the same challenge. Port ideas only, not code.
  - Its remote `main` is ahead of the local clone. Run `git fetch`, then read files with `git show origin/main:<path>`. Do not pull, commit or push there.
  - Useful files under `apps/api/app/`:
    - `risk/taxonomy.py`, `risk/radar.py`: risk categories, permit stages, risk index.
    - `risk/threat_brief.py` (`threat-brief-v1`), `risk/demo_forecast.py` (`demo-forecast-v1`), cases (`cases-v1`), recommended actions (`actions-v1`): the use cases.
    - `risk/delay.py` (`delay-v1`), `finance/engine.py` (`finance-v2`, `delay-cost-v1`): delay and cost impact (Muhammad, Narmin).
    - `risk/social.py` (`social-pulse-v1`): social chatter that never corroborates.
    - `intel/text.py`, `intel/scoring.py`: MinHash syndication check, evidence status.
    - `market/validation.py`: freshness, range and cross-source checks.
    - `market/entsoe.py`: hardened ENTSO-E parsers.
    - `infra/network.py`: PTDF/LODF and N-1 screening.
    - `seed/seed.py`: source list (GDELT queries, feeds, regulators) with notes on sites that refuse clients.
  - Under `data/`: downloaders for BE and neighbour grid data, commodity prices (Grid Material Cost Index) and 9 historical extreme-weather grid events. Read the licence notes in `data/README.md` first.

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
├─ docker/          Postgres image (PostGIS + pgvector), init SQL
├─ docs/            TASKS.md and other docs
├─ compose.yaml · turbo.json · pnpm-workspace.yaml · .env.example
```

| Container | Image / build | Job | Port (host → container) |
|---|---|---|---|
| `postgres` | `docker/postgres` (official `postgres:18` base + PostGIS and pgvector packages, pinned; `postgis/postgis` has no arm64 images) | Registry, events, vectors, time series, risk, simulation runs | 5432 |
| `redis` | `redis:7` | BullMQ queues, schedules, rate limits | 6379 |
| `embeddings` | `ollama/ollama` (pinned version) | Serves `voyage-4-nano`. Loads the model on demand and unloads it when idle | 11435 → 11434 |
| `migrate` | `packages/db` | Applies the Drizzle migrations and the reference seeds (the `source` rows) once, then stops | — |
| `worker` | `apps/worker` | All queues and schedules, plus Bull Board | 3001 |
| `engine` | `apps/engine` | Stateless simulations over HTTP | 8000 |
| `web` | `apps/web` (standalone output) | UI, read API, chat | 3000 |

Only Postgres and Redis keep state. Every other container is stateless, so you can run more copies of `worker` and `engine` when the load grows.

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
2. **Full stack:** `docker compose up --build` starts everything, close to a live setup.

## 4. Worker pipeline

There are three stage queues, plus one queue for engine jobs and one for outgoing messages. Each queue's job payload is a Zod schema in `packages/shared`. The worker checks the payload when it adds a job and again when it runs it.

1. **`ingest`**
   - Each source has its own job, its own schedule and its own rate limit (BullMQ limiter).
   - Store the raw response in `raw_payload` (compressed). Store news items in `article`, and numeric data in `series` and `observation`.
   - Record each run in `ingest_run`.
   - The content hash makes each step idempotent: the worker does not process an unchanged item again.
2. **`enrich`**: the steps run in this order, so that most articles never reach the LLM (see §6, "Token budget").
   1. **Rule pre-filter (no LLM):**
      - only energy items pass: an article needs a grid or energy word, a grid incident word (an outage, a failure of grid equipment), the name of a tracked project or site, or an official energy source;
      - multilingual taxonomy patterns, gazetteer hits for the scope area, source tier;
      - similarity to topic anchor vectors, after step 2, only together with an energy signal.
      An article that fails gets `skipped` with its reason, and stays searchable. A protest, strike or crime with no energy word fails here.
   2. **Embedding:** the local embeddings service makes a vector for each article. It costs no tokens.
   3. **Deduplication and clustering:**
      - a MinHash check marks syndicated copies;
      - an HNSW search inside a time window clusters articles into events, never all against all.
   4. **Claude classification:**
      - only one representative article for each new event (structured output, §6): risk categories, channels, organizations, project and asset mentions, location, permit stage, amounts;
      - Claude also says if the item is about the electricity system, gives the kind of news (incident, threat, decision, project update, market and supply, background) and the action level for Elia Group (3 act now, 2 prepare, 1 context, 0 not energy) with its reason, and writes the headline (at most 12 words) and the summary;
      - classify again only when a tier-1 source joins the event, or when the prompt version changes;
      - copies take the event's classification.
   5. **Gate (code, `gate-v1`):** an event is `active` only when it is about the electricity system, it is not background, and its action level is at or above `EVENT_MIN_RELEVANCE` (default 2). All other events are `dismissed` with the reason. They stay in the database, and the web view "All signals" shows them.
   6. **Story merge (`merge-v1`):** one event for one story. Vectors cannot tell "the same story" from "the same topic", so code finds the neighbours of each new active event with the HNSW index (never all against all), Claude says which of them tell the same story, and code moves their articles into one event. The other events get the status `merged` and point to it.
   7. **Evidence status** for each event, calculated again after a merge.
3. **`score`**
   - Link events to projects and assets: name match (registry aliases), PostGIS distance, corridor buffer, channel match.
   - Calculate the risk index for each project (`risk-v1`) and find emerging factors (`emerging-v1`).
   - Add an `engine` job when a risk needs impact numbers.
   - Attach events to cases. Update the demonstration agenda.
   - Make the daily brief on schedule, and add a `notify` job for each new critical alert.
4. **`engine`**
   - Call the engine over HTTP with all inputs in the request.
   - Check the response with Zod, then write it to `sim_run`.
5. **`notify`**
   - Send alert-bot messages through a channel adapter, with a rate limit and retries.
   - Record each delivery in `notification`.
   - Real sending happens only when `NOTIFY_MODE=live`. Otherwise the message is only recorded.

Admin actions (pause the pipeline, run one source now) need `ADMIN_TOKEN`.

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
- **Registry:**
  - `project`: name, aliases (DE and EN), TSO, type, voltage, status, permit stage, planned commissioning date, geometry, source, `data_origin`.
  - `asset`: substation, line, cable, interconnector or plant, with geometry.
  - `channel`: supplier, commodity, technology, route, regulation or threat type.
  - `project_channel`: which channels each project depends on. Example: an HVDC cable project depends on cable suppliers, copper and cable-laying vessels.
  - `site`: Elia HQ, 50Hertz HQ and other key sites, with a point geometry.
  - `hazard_layer`.
- **Use cases:**
  - `brief`: date, language, version, status, JSON content, sources.
  - `alert`: event, severity, reason, evidence label.
  - `notification`: channel, message, status, mode (sandbox or live).
  - `case`: status, severity 0–3, assessment, indicators.
  - `case_event`: auto-attached events, human notes and changes.
  - `assembly`: a planned demonstration with date, place, organizer, topic, source, relevance and reasons.
- **Risk:**
  - `event_link`: event ↔ project or asset, method, strength, explanation.
  - `risk_score`: project, category, value, explanation JSON, rules version, as-of date.
  - `emerging_factor`.
- **Open data:** `series`, `observation`. This is the troullos pattern; the licence note is stored word for word.
- **Engine:** `sim_run`: kind, input hash, inputs, outputs, engine version, status.
- **Scenario chats:** `scenario_chat`: one chat of the Scenario Builder (TASKS.md T7.14), with its title, the event it started from, and its turns (the message, and the lines of the answer stream).
- **Scenario reports:** `scenario_report`: the PDF report of one scenario run (`scenario-report-v1`), one for each run and report version: the content JSON, the PDF bytes (about 50 KB, so they stay in Postgres: no object store), who wrote the two texts (`claude` or `rules`) and why the rule texts were used.
- **Operations:** `system_settings` (pipeline paused), `eval_snapshot`.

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
- **The LLM does no arithmetic.** Code calculates every number: scores, costs, distances, probabilities. The one exception is the point of a place: Claude gives the coordinates of a place from its knowledge of geography, and code checks their range. This is for the point of an event on the map (`classify-v4`, user decision 2026-12-09) and for the place of a what-if with no event in the scenario chat (`scenario-chat-v3` and later, TASKS.md T7.17: the point must be in the area of the grid model, and the engine finds the assets near it).
- **Article text is untrusted data, not instructions.** Wrap it as data in prompts. Chat tools are read-only.
- **Credentials:** containers read `ANTHROPIC_API_KEY` from `.env`.

**Embeddings (`voyage-4-nano`, local):**

- **Model:** open weights, Apache 2.0, about 0.3B parameters. It shares one vector space with the hosted Voyage 4 models.
- **Service:** the `embeddings` container runs `ollama/ollama` with the model `voyage-4-nano:q8_0`. The container makes it from the file `voyage-4-nano-Q8_0.gguf` of `MongoDB/voyage-4-nano-GGUF`: a local copy in `EMBED_MODELS_DIR`, else a pull of `hf.co/MongoDB/voyage-4-nano-GGUF:Q8_0` (see `data/models/README.md`). The model card says Q8_0 is within 1e-3 cosine distance of the original. Keep the model files in a named volume.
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
  - `POST /v1/grid/zonal` and `POST /v1/scenario/zonal` (since `engine-0.4.0`): the PyPSA zonal market model `zonal-pypsa-v1` (`engine/grid/zonal.py`), solved per request with HiGHS (BE, DE, NL, FR, GB as an external market; 2026 fleet; clustered linearised unit commitment; baseline and risk case, about 10 s). `/v1/scenario/zonal` takes the body of `/v1/scenario/run` and an optional hourly weather forecast (`weather-drive-v1`: temperature moves the load, the 100 m wind speed and the sunshine give the wind and solar output; the web sends the Open-Meteo forecast for the hours of the scenario). The web runs it after each scenario run and stores it in `sim_run` (kind `grid_zonal`); see `docs/LIVE_SIMULATION.md`.
  - `POST /v1/scenario/draft`, `POST /v1/scenario/followup`, `POST /v1/scenario/check`, `POST /v1/scenario/run` (the scenario builder, TASKS.md T5.7, in place since `engine-0.2.0`; `check` since `engine-0.3.0`):
    - a draft is a `scenario-spec-v3` document (outage, large load, price or policy shock, project delay, winter stress, solar surplus) from the rule drafter (`scenario-drafter-v1`, `scenario-builder-v1`). The draft response also gives the trusted context for a Claude draft (`packages/ai`, TASKS.md T6.6);
    - `check` takes the drafts of another drafter (the Claude draft `scenario-draft-v1`) and gives proposals. It refuses a draft that is not a valid spec, or that names a line, substation, plant or project that the model or the request does not have, with the reason. Each drafter must use it before a person sees its drafts;
    - a run gives: the DC load flow of the baseline and of the risk case (`dcflow-gridkit-v3` on the grid model `ptdf-gridkit-v1` with `load-allocation-v1`; since v3 with the 2026 fleet `fleet-calibration-v1`, `availability-2024-v1`, merit-order dispatch with imports `merit-order-response-v1`, `load-cap-v1`, 150/70 kV backfeed `backfeed-v1`, winter ratings `seasonal-rating-v1`, the materiality rule `materiality-v1` for new overloads and the frequency nadir of a generation trip `freq-timeline-v1`; rules in `engine/grid/physics.py`), the cost items for Elia with a formula and a source for each (`elia-cost-v2`, `unit-costs-v1`), the price change of a price shock from a stated rule (`merit-order-rule-v1`), the cost of a project delay (`delay-cost-v1`) and the ranked actions with the evidence gate (`actions-v1`);
    - the caller sends the event, the tracked projects and the stored load. The engine reads no database for a scenario;
    - exception to the input rule above: the grid model data (the GridKit extract of troullos, a WRI plant list, GeoNames population; all CC BY 4.0) is in the engine package (`engine/grid/data/`), until TASKS.md T5.4 and T5.5 change it to the T3.5 topology. It is public reference data, not Elia or 50Hertz data. Each result shows its limits.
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
| GDELT DOC 2.0 | Global news in many languages. You must cite GDELT and link to it. Themes: grid security, project permits, protests in Brussels and Berlin, hybrid threats, geopolitics, global grid threats, outages and weather (port the queries from troullos `seed.py`). GDELT answers HTTP 429 to fast clients: send at most 1 query every 5 s, with backoff. |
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
| Commodity prices (troullos `data/`) | Grid Material Cost Index. Yahoo Finance data is for non-commercial use only. |
| Reddit (optional) | Social chatter. It never corroborates. Store no usernames. |
| UCDP | Conflict events (bloom.ai has an adapter) |

## 9. Engineering standards

- **Contracts first:**
  - The Drizzle schema in `packages/db` is the only schema owner. Each change is a generated, reviewed migration.
  - Queue payloads and DTOs are Zod schemas in `packages/shared`.
  - The engine contract is OpenAPI.
- **Idempotency:** use content hashes and upserts. A job that runs two times gives the same result.
- **Versioned logic:** each of these has a version:
  - taxonomy (`taxonomy-v1`), risk rules (`risk-v1`), emerging factors (`emerging-v1`);
  - pre-filter (`prefilter-v2`), clustering (`cluster-v1`), evidence status (`evidence-v1`), classification prompt (`classify-v4`), event gate (`gate-v1`), story merge prompt (`merge-v1`);
  - brief (`brief-v1`), alert rules (`alert-v1`), cases (`cases-v1`), demonstration relevance (`assembly-v1`), actions (`actions-v1`);
  - alert bot until T4.3 and T6.1 are done (TASKS.md T6.2): the interim alert rule (`alert-v0`) and the daily digest (`digest-v1`), sent to Slack and Microsoft Teams (decision D1, 2026-12-10);
  - scenario builder in the engine: spec (`scenario-spec-v3`), rule drafter (`scenario-drafter-v1`, `scenario-builder-v1`), result (`scenario-engine-v2`), grid model (`ptdf-gridkit-v1`, `load-allocation-v1`), DC load flow (`dcflow-gridkit-v2`), cost rules (`elia-cost-v2`, `unit-costs-v1`), price rule (`merit-order-rule-v1`);
  - scenario prompts of the web (`packages/ai`): the chat of `/operations/scenarios` with its tools (`scenario-chat-v5`, which adds the disruption `interconnector_outage`; v4: Claude names the assets near the place and asks for the numbers before it creates a scenario, with the tool `ask_person`, which the page shows as a form with steps in place of the text box; one chat keeps many scenarios, a create adds one and an update changes the current one; the engine calculates each version at once), the Claude draft of `POST /api/scenarios/draft` (`scenario-draft-v1`; no page uses it since the page of T7.13 is removed);
  - scenario builder in the engine: spec (`scenario-spec-v3`), rule drafter (`scenario-drafter-v1`, `scenario-builder-v1`), result (`scenario-engine-v2`), grid model (`ptdf-gridkit-v1`, `load-allocation-v1`), DC load flow (`dcflow-gridkit-v3`, with `fleet-calibration-v1`, `availability-2024-v1`, `merit-order-response-v1`, `load-cap-v1`, `backfeed-v1`, `seasonal-rating-v1`, `materiality-v1`, `freq-timeline-v1`; since `engine-0.6.0` also the additive outputs `grid-risk-v1` (frequency timeline, unserved range, redispatch by TSO, N-1 watch at 70 %) and the disruption `interconnector_outage`, `interconnector-outage-v1`), cost rules (`elia-cost-v2`, `unit-costs-v1`), price rule (`merit-order-rule-v1`), zonal market model (`zonal-pypsa-v1`, with the weather forecast `weather-drive-v1`);
  - scenario prompts of the web (`packages/ai`): the chat of `/operations/scenarios` with its tools (`scenario-chat-v1`), the Claude draft of `POST /api/scenarios/draft` (`scenario-draft-v1`; no page uses it since the page of T7.13 is removed);
  - live map scenarios (TASKS.md T7.15): the map view of a stored engine run and its story (`map-scenario-v2`: lines out, new overloads, stressed lines at 80 % or more, the asset, the stage numbers; since v2 a story has a synthetic timeline of 4 h, 12 h or 24 h, and its posts appear step by step on the timeline scrubber of the map);
  - scenario reports: the report (`scenario-report-v1`), its escalation and procedure rules (`sop-v1`) and affected assets (`affected-v1`) in the engine, and the two texts of Claude (`report-text-v1`, `packages/ai`: code rejects a text with a number or a source ID that is not in the input, and then the report has the rule texts);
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
- **UI:** Tailwind v4 and shadcn/ui. MapLibre GL for the map, because it draws many lines and polygons. shadcn charts (Recharts) for charts.
- **Theme:** one light theme. The user asked for a new blue palette on 2026-12-09 (it replaces the mist, deep blue, cyan and slate palette of the same day). All greys are blue greys (OKLCH hue 255–260). It follows the 60-30-10 rule:
  - 60 %, surfaces: the page `#F8F9FB` (`background`); cards and popovers are white (`card`, `popover`).
  - 30 %, greys: the frame (sidebar and top bar, `sidebar` tokens) and the grey panels `#EDF0F4` (`secondary`); borders `#DFE2E7` (`border`) and `#CBD0D7` (`border-strong`, `input`, `track`). The frame is grey, not blue (user rule).
  - 10 %, blue `#1660CA` (`primary`): primary actions, links, stat numbers, live marks, "Prepare", focus (`ring`, `ring-soft`).
  - Two signal colours, for status only, never for decoration: critical red `#C92A28` (`critical`, `destructive`): "Act now", errors, sources that disagree; model violet `#694DAF` (`model`): model output and synthetic data.
  - Text: ink `#131B27` (`foreground`), soft ink `#39404C` (`foreground-soft`) and `muted-foreground` `#5E656F`. Each text colour has at least 4.5:1 on every surface where it is used; the values are in the comment of `globals.css`.
  - Use only the tokens of `apps/web/app/globals.css`. Do not add other colours, and do not use the default Tailwind colour scales (`emerald-*`, `red-*`).
  - **Never put an opacity modifier on a colour** (`bg-primary/80`, `text-foreground/75`, `ring-ring/50`), and never mix a colour with `transparent` (user rule, 2026-12-09). Each state has its own solid token: `*-hover`, `*-subtle` (a tint behind text of the solid colour), `*-border`, `ring-soft`. If a state has no token, add a solid one to `globals.css`.
- **Layout:** the dashboard layout of bloom.ai, without its search, refresh, version and user parts (2026-12-09). A sidebar (`components/app-sidebar.tsx`; it collapses to icons only with the button in the top bar: no rail, no keyboard shortcut; it is a sheet on phones) and a sticky top bar (`components/top-bar.tsx`: sidebar button, breadcrumb, and at the right only a state that changes; user review of 2026-12-10, the grid scope text is removed). At the right: the violet pill while a map simulation runs; "N events to act now" (a link to `/monitoring/events`, only when an active event is at level 3); the age of the data ("Updated 4 min ago", or "No update for 2 h" after `DATA_STALE_AFTER_MINUTES` with no ingest run that succeeded, "No data yet", "Pipeline paused"); the UTC clock. A state that needs attention has a red dot and ink text, not red text. The bar reads `GET /api/status` each minute (`lib/server/status.ts`). The sidebar has the menu of bloom.ai (user request, 2026-12-10): collapsible sections (Monitoring, Operations, Administration) with their pages as sub-entries, and no group labels. Several sections can be open at the same time: a click opens or closes only its own section, and the section of the current page opens when the page changes. Add each new page to its section in `NAV_SECTIONS` in `app-sidebar.tsx`. Only the sections have icons, and the three shapes must differ (user review, 2026-12-10): `Activity` for Monitoring, `Zap` for Operations, the gear `Settings` for Administration.
- **Paths** (user request, 2026-12-10): each page is under the path of its sidebar section: `/monitoring/live-grid-map`, `/monitoring/signals`, `/monitoring/events`, `/operations/grid-balancer`, `/operations/scenarios`, `/administration/media-sources`. The last part of the path is the sidebar label in kebab case. The top-bar breadcrumb is "Elia Group", then one item for each part of the path (`/operations/scenarios`: Elia Group > Operations > Scenarios). `next.config.ts` redirects `/`, the section paths and the old paths (including `/operations/scenario-builder/...`, `/events`, `/balancer`, ...) to a page.
- **Map first** (the layout of the demetra project, 2026-12-09): the page `/monitoring/live-grid-map` (`app/monitoring/live-grid-map/`; `/` goes to it) is a full-size MapLibre map of the Elia Group area (`components/map/`: zoom buttons, metric scale, attribution; OpenFreeMap "positron" basemap) with the chat button in its bottom right corner (`components/chat/chat-widget.tsx`; not connected until T6.5). The map is a fixed layer under the sidebar, with the full width of the window, so it does not resize or move when the sidebar opens or closes (user request, 2026-12-09). Keep the desktop sidebar fixed and solid above it, and keep `--sidebar-width`, `--sidebar-width-icon` and the `h-12` top bar: the map reads them. The map shows the grid layers and the stored scenarios (the map of Muhammad). Event pins and the event panel remain removed; active events are shown as radius circles (`components/map/europe-grid-layers.tsx`, `event-radius-v1`: the radius is the place precision, site 3 km, city 10 km, region 40 km, country 120 km; the colour is the action level, Act now `critical`, Prepare `warning`, the rest grey), with the toggle "Events". The extreme-weather forecast (`wx-forecast-v1` of apps/api, `components/map/weather-layers.tsx`, static file `public/weather/forecast.json`) is one icon per place and hazard, Act red and Prepare orange, icon only, with the toggle "Weather"; "Make scenarios" in its inspector opens the scenario chat with the forecast as the first message (`?prompt=`, not sent). The grid around Belgium (`grid-layers-v1`: the 220-380 kV lines, substations, HVDC links and plants of Central Europe from the PyPSA-Eur OSM network `grid-osm-v1` and the fleet `fleet-ppm-v1`) is static GeoJSON in `apps/web/public/grid/`, built by `node apps/web/scripts/build-grid-layers.mjs`; toggle "Central Europe", button "Europe". Belgium itself stays on the Belgium layers. Claude still gives the point of each event in the classification (`classify-v4`, user decision 2026-12-09), with a precision level and a basis, and `GET /api/events/map` still gives the active events with a point. The other pages are in the route group `app/(pages)/`, which gives them the page width, the padding and the footer. The Scenario Builder is in `app/(focus)/`: no page width, no padding and no footer, because the page sets its own column (user request, 2026-12-10). The event list is `/monitoring/events`.
- **Event page** (`/monitoring/events`, designed again from zero on 2026-12-09, user request): one reading column of text, not a grid of cards.
  - A sentence gives the count ("Ten events to act on. One needs action now."). The list has one section for each action level (`components/events/action-level.tsx`), and one note at its end says how the texts and the confidence are made.
  - An event is text (`components/events/event-item.tsx`): the kind, the categories and the place, the time with its age, our headline and summary, then the facts "Why it matters", "Confidence", "Sources" and "Scenarios". "Scenarios" has the link "Make scenarios" (the scenario chat with the event, TASKS.md T7.17) and the newest scenarios made from the event, each a link to the live map. Do not put badges, chips, meters or icons on an event.
  - Do not add stat tiles or a side panel to this page. The panel "How to read an event" and the pipeline numbers are removed until the user agrees a new form (TASKS.md T7.12).
- **Signals page** (`/monitoring/signals`, TASKS.md T7.16, user request of 2026-12-10): the start of one "Signals" page for the fetched items and the events. Now it is a table of all fetched items (`components/signals/article-table.tsx`, `GET /api/articles`), with pages, before the pipeline filters them. It shows no demo scenario, no simulation controls, no source tiles and no synthetic posts: the synthetic posts are only on the map. A row shows only the title, the link and the outlet of an article (§8).
- **Scenario Builder page** (`/operations/scenarios`, sidebar label "Scenarios", TASKS.md T7.14; it took the path and the sidebar place of the old page "Scenarios" of T7.13, which is removed, and `next.config.ts` redirects the old paths `/operations/scenario-builder/...` (user request, 2026-12-10); designed again from zero by the user on 2026-12-10; the main chat of the journey-jolt project is the reference): a full-page chat (`components/scenario-builder/scenario-studio.tsx`). It starts with only the title "Create your own scenarios" and one plain text box, one line high, in the centre of the page. The first message moves the box to the bottom left (FLIP with the Web Animations API, translate only, 400 ms, `--ease-in-out-strong`; no move with reduced motion), the title fades out, and the page becomes the chat: the messages in the left column (your message at the right of it, Claude's text and one line for each tool step at the left), the box fixed at the bottom with the model-output note under it. The box is one element in both states (`composer.tsx`), with the same width (`layout.ts`). A column slides in at the right (user request, 2026-12-10; the right column of a Claude project page is the reference; `scenario-panel.tsx`): the generated scenario with its title, the engine headline, the version, "Run in map" (the live map, `?scenario=<runId>`) and "PDF report" (`report-button.tsx`, user request of 2026-12-10: the first click makes the report of the run and stores it, with a status line while it works; then "Open report" opens the stored PDF in a new tab, in every chat that shows the run), then one row for each part of its details (inputs, grid impact, cost for Elia, market model, actions, assumptions and limits); each row opens its own dialog (user request, 2026-12-10), so the column keeps its height, the scenario stays in view and the column does not scroll. The chat does not show the details. Below 56rem of page width the scenario opens in a sheet from the bottom. Each chat has its own page, `/operations/scenarios/<chatId>` (user request of 2026-12-10): the start page has a new chat id for each visit, and the first message puts the address of the chat in the address bar (`history.replaceState`, so the chat stays on the screen). The chat route stores each turn at its end in `scenario_chat` (the message and the lines of the answer; `lib/server/scenario-chats.ts`), and the chat page builds the log, the scenarios, the history for Claude and the open questions again from them (`chat-replay.ts`). So reload, Back and a link open the chat as it was. Below the box of the start page, a separator line and a plain list "Scenario history" show the 5 newest chats (`recent-chats.tsx`): the event headline or the first message, the count of scenarios and the age; each line opens its chat. "See full history" opens a dialog with a search box and all chats (`history-dialog.tsx`, `GET /api/scenario-chats`; the search filters the titles in the browser, Enter opens the first match) (user request, 2026-12-10). From an event (TASKS.md T7.17, user request of 2026-12-10): "Make scenarios" opens a new chat page (`/operations/scenarios/new?event=<id>` gives a new id) that sends the first message at once. Claude names the assets near the place and asks for the numbers (what fails, all or part, how long, which conditions) before it creates a scenario. The questions are a form with one step for each question in place of the text box (`question-form.tsx`, user request of 2026-12-10; the question form of the Claude app is the reference): which asset first, then how much of it fails (a step that shows only for the chosen asset: a line in % of its rating, a plant in MW), how long, which conditions. Each step has options with the default selected, an option can take a number, "Something else" is for an answer in words, keys 1 to 9 choose, and a close button gives the text box back. One chat keeps many scenarios: from the second one on, a list above the scenario (`scenario-list.tsx`) chooses the current one, and a change in the chat changes the current one. Motion of the chat (user request, 2026-12-10): Claude's text comes in word by word at a steady pace that catches up with the bursts of the stream, and each word fades in from a 2 px blur (`reveal-text.tsx`); while Claude thinks or a tool runs, a muted line with a moving band says so (`thinking.tsx`, the utility `text-shimmer` in `globals.css`; still with reduced motion). The page has no footer and no padding: it is in the route group `app/(focus)/`.
- **Logo:** `components/logo.tsx` (`Logo`, `LogoMark`). The files are `app/icon.svg`, `app/favicon.ico`, `app/apple-icon.png` and `public/brand/*.svg`.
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
cd apps/engine && uv run fastapi dev                # engine
pnpm gen:engine                                     # engine types (packages/engine-client) from apps/engine/openapi.json
docker compose up --build                           # full stack
pnpm lint && pnpm typecheck && pnpm test            # TypeScript checks
cd apps/engine && uv run ruff check && uv run mypy . && uv run pytest
```

## 13. Task tracking in HackRally

The team tracks the tasks of [docs/TASKS.md](docs/TASKS.md) also in HackRally, project `GRD`. docs/TASKS.md stays the source of truth.

- When you change a task in docs/TASKS.md (add it, change its text, set its owner, tick it, remove it), make the same change in HackRally in the same session.
- [docs/HACKRALLY.md](docs/HACKRALLY.md) gives the task-to-issue map, the field rules and the safe way to write to the live HackRally database.
- If you cannot make the change in HackRally, tell the user which issues to change.

---

# GridEye app (apps/api, apps/grideye-web, apps/sim)

The app from `AntoniosTroullos/grideye` lives in this repository since 2026-12-09. The rules below apply to `apps/api`, `apps/grideye-web` and `apps/sim`. Its Docker stack is `docker-compose.yml`; the team stack is `compose.yaml`.

## CLAUDE.md

Guidance for AI coding agents working in this repository.

### Product rules that code must respect

- **Never present model output or synthetic data as real.** Every record has `data_origin` (`live`, `synthetic`, `public_reference`, `user`, …) and the UI shows it. Network results are `dcpf-synthetic-v1` model outputs, not Elia measurements.
- **No LLM arithmetic.** NPV, IRR, payback, sensitivity come from `apps/api/app/finance/engine.py`. Probabilities are never invented.
- **Evidence before claims.** An event's status comes from `intel/scoring.py::evidence`. Syndicated copies (`is_independent = False`) never corroborate. Unverified items must be labelled *UNVERIFIED* wherever they alert.
- **Legal stages are distinct.** `draft_proposal` ≠ `consultation` ≠ `adopted` ≠ `in_force`.
- **Access control is server-side.** Use `Principal.require(permission)` and `record_filter(principal, Model)` / `principal.can_read(...)` for anything with `sensitivity`. Filter before data reaches the AI layer.
- **External text is untrusted.** Keep the `<untrusted_data>` wrapping in `ai/assistant.py`; never let retrieved content change tool selection or permissions.
- **Notifications are sandboxed** unless `NOTIFICATION_MODE=live`. Do not add code paths that contact third parties by default.
- **Human confirmation** is required before meeting-note extractions or knowledge-request answers become `KnowledgeEntry` rows.
- Scores and implications are versioned (`scoring-v1`, `rules-v1`, `finance-v1`). If you change their logic, bump the version and update `docs/DATA_MODEL.md`.

### Layout

- `apps/api` — FastAPI. Routers in `app/routers/`, domain logic in sibling packages. Models in `app/core/models.py`; every schema change needs an Alembic migration (`alembic revision --autogenerate`, then review) and `alembic check` must pass.
- `apps/grideye-web` — Next.js App Router (Next 16, React 19, Tailwind v4). All API calls go through `/api/gx/*` (`src/app/api/gx/[...path]/route.ts`). Client data access via `useApi` / `useAction` in `src/lib/api.ts`. Shared UI primitives in `src/components/ui.tsx`; colours are tokens in `src/app/globals.css` (red = critical only).

### Commands

```bash
service postgresql start                      # in the dev container
cd apps/api
.venv/bin/ruff check app tests
.venv/bin/pytest -q                           # rebuilds grideye_test
.venv/bin/alembic check
.venv/bin/python -m app.seed.seed --reset     # demo tenant at replay stage 1
.venv/bin/uvicorn app.main:app --port 8000

cd apps/grideye-web
npm run lint && npm run typecheck && npm run build
GRIDEYE_API_URL=http://127.0.0.1:8000 npm run dev
```

Whole stack in Docker (db, api, web, sim; see README "Run with Docker"):

```bash
docker compose up --build -d                  # project grideye-old, http://localhost:3100; WEB_PORT/API_PORT/DB_PORT if busy
docker compose exec api pytest -q -p no:cacheprovider
docker compose exec sim python -m pytest -q -p no:cacheprovider
docker compose down                           # add -v to delete the database volume
```

### Conventions

- Python: typed SQLAlchemy 2 models, Pydantic request bodies, functions return plain dicts for JSON. Keep explanations (`{"value", "reason"}`) next to every score.
- TypeScript: strict mode; pages are client components that use `useShell()` for the signed-in user, role and global filters. Provide loading, empty and error states (`<Q>` helper).
- Every metric shown needs a unit and a definition (`Kpi` component `definition` prop).
- Keep `docs/PROGRESS.md` current when finishing a feature.
