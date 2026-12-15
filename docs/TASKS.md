# GRIDEYE — detailed task list

The architecture and the rules are in [../CLAUDE.md](../CLAUDE.md). Read it before you take a task.

## How to use this list

**Priority:**
- **P0:** the demo fails without it.
- **P1:** the demo is much better with it.
- **P2:** stretch work. Do it only after all P0 tasks pass their gates.

**Claim and finish a task:**
1. Write your name in the task's `Owner` field.
2. All work goes on the `develop` branch. Do not make task branches, and never work on `main`.
3. Only the core technical member (qaramanis) commits. Leave your changes uncommitted on `develop`, and tell qaramanis which tasks they belong to. qaramanis puts the task ID at the start of each commit message, for example `T1.4: add GDELT adapter`.
4. Tick the task when its "Done when" check passes.

**Dependencies:** a task starts only when the tasks in its `Needs` field are done. A task with no `Needs` field can start at any time.

**Deadlines:**
- code complete: Thursday 2026-12-10, night (team feature freeze 17:00);
- deck and video: Friday 2026-12-11, before 09:00.

## Gates (the order of the build)

| Gate | Done when | Target |
|---|---|---|
| **G1: Skeleton** | `docker compose up --build` starts all containers, migrations run, and every `/health` answers | Thu morning |
| **G2: Data flows** | At least 5 sources write articles, and the enrich stage makes events with evidence labels | Thu midday |
| **G3: Use cases** | The brief, the alert bot (sandbox), cases and the demonstration agenda each work end to end one time | Thu afternoon |
| **G4: Impact** | A project page shows its risk index, delay range and the Baseline / Unmitigated / Mitigated comparison | Thu evening |
| **G5: Demo freeze** | A data snapshot loads in replay mode and the demo script runs from start to end without live feeds | Thu night |

What can run in parallel after G1: WS1, WS3, WS5 and WS7. WS7 works with fixtures until real data comes in. WS2 starts when WS1 gives the first articles. WS4 and WS6 start when WS2 and WS3 give events and the registry.

## Open decisions (each has a default; change it before the work starts)

| # | Decision | Default |
|---|---|---|
| D1 | Alert bot channel: Telegram, Slack, Microsoft Teams or email | **Decided 2026-12-10: Slack** (incoming webhook), and **Microsoft Teams** as a second channel (Workflows webhook). The Slack phone app shows the push notification, so the jury can see a phone get the message |
| D2 | Brief languages | EN, NL, FR, DE |
| D3 | Brief schedule | 07:00 Europe/Brussels, plus "make now" |
| D4 | VoLL for Germany | Leave it out until an official source is found. Belgium uses €16,033/MWh (EU 2022/639). |
| D5 | Tracked projects, and the tables that no code uses | **Decided 2026-12-10 (user): removed.** No stored article named a tracked project, and no page and no table used the list. The list, the project feed of the scenario requests and the 13 tables that no code filled or read are removed (migration `0011_drop_unused_tables`): `project`, `asset`, `site`, `channel`, `project_channel`, `hazard_layer`, `security_case`, `case_event`, `assembly`, `event_link`, `risk_score`, `emerging_factor`, `eval_snapshot`. T3.2 and T3.3 are removed. A task that needs one of these tables or the tracked projects (T1.7, T2.9, T3.1, T3.4–T3.6, T4.1–T4.4, T4.6, T4.7, T6.3, T6.4, T7.5–T7.7, T8.5, T10.2–T10.4, T10.15) starts with a new decision and a new migration |

---

## WS0 — Foundation (blocks all; one person, quickly)

- [x] **T0.1** (P0) **Monorepo base.** Owner: qaramanis (Claude)
  - pnpm workspace (`apps/*`, `packages/*`), `turbo.json` (dev, build, lint, typecheck, test).
  - `tsconfig.base.json` (strict), ESLint flat config, Prettier, `.editorconfig`.
  - `.gitignore` (`.env`, `data/raw`, snapshots larger than 5 MB).
  - Done when: `pnpm install && pnpm lint && pnpm typecheck` passes on the empty apps.
- [x] **T0.2** (P0) **Move Next.js into `apps/web`.** Owner: qaramanis (Claude) · Needs: T0.1
  - Read `node_modules/next/dist/docs/` first.
  - Keep `next` 16.5.1, `react` 19.3.1 and the current `next.config.ts` options. Add `output: "standalone"` if the docs confirm it.
  - Remove the root `AGENTS.md`. Add `apps/web/CLAUDE.md` with `@AGENTS.md`.
  - Done when: `pnpm --filter web dev` shows a page.
- [x] **T0.3** (P0) **Postgres image.** Owner: qaramanis (Claude)
  - `docker/postgres/Dockerfile`: pinned official `postgres:18.7-trixie` base image plus the pinned PostGIS and `pgvector` packages (PGDG) for the same Postgres version. `postgis/postgis` has no arm64 images.
  - Init SQL: extensions `postgis`, `vector` and `pg_trgm` (fuzzy name match); role `engine_ro` (read only).
  - Done when: `SELECT postgis_version(), extversion FROM pg_extension WHERE extname='vector'` answers.
- [x] **T0.4** (P0) **`compose.yaml`.** Owner: qaramanis (Claude) · Needs: T0.3
  - Services: `postgres`, `redis`, `embeddings`, `migrate`, `worker`, `engine`, `web`. The Node images use `node:24` LTS, because its corepack installs pnpm (the `node:26` image has no corepack).
  - Health checks, and `depends_on` with `service_healthy` / `service_completed_successfully`.
  - Named volumes: `pgdata`, `redisdata`, `ollama-models`.
  - Host ports on `127.0.0.1` from env (`WEB_PORT` 3000, `WORKER_PORT` 3001, `ENGINE_PORT` 8000, `DB_PORT` 5432, `REDIS_PORT` 6379, `EMBED_PORT` 11435).
  - Done when: gate G1.
- [x] **T0.5** (P0) **Embeddings container.** Owner: qaramanis (Claude) · Needs: T0.4
  - Pinned `ollama/ollama` image.
  - Ollama model name `voyage-4-nano:q8_0`. When it is missing, the entrypoint starts the server and makes the model from `voyage-4-nano-Q8_0.gguf`: the local file in `EMBED_MODELS_DIR` (SHA-256 checked), else the file that it pulls from `hf.co/MongoDB/voyage-4-nano-GGUF:Q8_0`. See `data/models/README.md`.
  - `num_ctx` = `num_batch` = 8192 (`EMBED_NUM_CTX`), about 1.5 GB when loaded. The Hugging Face default, 32768, needs about 6 GB.
  - `OLLAMA_KEEP_ALIVE=5m`.
  - Done when: `POST /api/embed` with `dimensions: 1024` returns a vector, and `ollama ps` shows the model as unloaded after 5 idle minutes.
- [x] **T0.6** (P0) **`packages/db`.** Owner: qaramanis (Claude) · Needs: T0.3
  - Drizzle config and client (`postgres` driver).
  - Schema v1 with all tables in CLAUDE.md §5. The table `case` is `security_case`, because `case` is an SQL keyword.
  - PostGIS geometry columns (`customType`), GIST indexes and the HNSW indexes are in the schema, so `drizzle-kit generate` makes them. Custom SQL migrations: extensions (`0000`) and the schema `engine_v1` with the `engine_ro` grants (`0002`).
  - `migrate` script; seed command skeleton.
  - Done when: the `migrate` container applies the migrations to an empty database and stops with code 0.
- [ ] **T0.7** (P0) **`packages/shared`.** Owner: qaramanis (Claude) · Needs: T0.1 · Done: env, job payloads, enums, `taxonomy-v1` (weights of the 3 new categories are initial values), tests. Open: Elia Group sites.
  - Env schemas (Zod) for each app.
  - Job payload schemas for `ingest`, `enrich`, `score`, `engine` and `notify`.
  - Enums: `data_origin`, evidence status, permit stages, severity 0–3.
  - `taxonomy-v1`: start from troullos `risk/taxonomy.py` (8 categories). Add `geopolitics_trade`, `regulation_policy`, `protest_public_order`.
  - Elia Group sites: take the addresses from the official sites, and check the coordinates on a map.
  - Done when: other packages import it, and its unit tests pass.
- [x] **T0.8** (P0) **Worker skeleton.** Owner: qaramanis (Claude) · Needs: T0.6, T0.7 · Smoke test: `POST /admin/ping` (ADMIN_TOKEN) sends a `ping` job through all 5 queues.
  - BullMQ queues `ingest`, `enrich`, `score`, `engine`, `notify`.
  - Bull Board on `WORKER_PORT`, behind `ADMIN_TOKEN`.
  - `/health`, Pino logs with job ID, graceful shutdown.
  - Done when: a test job goes through each queue and the log shows it.
- [x] **T0.9** (P0) **Engine skeleton.** Owner: qaramanis (Claude) · Host checks need `uv` (`brew install uv`).
  - `uv` project, FastAPI app, pydantic-settings, JSON logs, `/health`.
  - Dockerfile (Python 3.12 slim + uv); ruff, mypy and pytest config.
  - `scripts/export_openapi.py`.
  - Done when: `uv run pytest` passes and the container answers `/health`.
- [ ] **T0.10** (P1) **`packages/engine-client`.** Owner: qaramanis (Claude) · Needs: T0.9 · Progress: the package exists; `pnpm gen:engine` writes `src/schema.d.ts` from `apps/engine/openapi.json` (openapi-typescript 7.13.0 through `pnpm dlx`), and `pnpm --filter @grideye/engine-client check` fails when the file is old. The web app (scenario builder) uses the types. Open: the worker does not import them yet, and CI does not run `check` yet.
  - Generate types from `openapi.json` with `openapi-typescript`, through the script `pnpm gen:engine`.
  - Done when: the worker imports the types, and a changed endpoint makes `pnpm gen:engine` show a diff.
- [ ] **T0.11** (P0) **Env and docs.** Owner: _ · Needs: T0.4
  - `.env.example` with every variable and a comment for each.
  - `README.md` quick start.
  - Done when: a new clone starts with only `.env.example` copied and the keys added.
- [ ] **T0.12** (P1) **CI.** Owner: _ · Needs: T0.1, T0.9, T0.10
  - GitHub Actions: pnpm lint, typecheck and test; uv ruff, mypy and pytest; generated-client check; `docker compose build`.
  - Done when: a push to the current branch shows green checks.

## WS1 — Sources and ingestion (`apps/worker`, queue `ingest`)

- [x] **T1.1** (P0) **Source registry seed.** Owner: qaramanis (Claude) · Needs: T0.6 · Done: 41 rows (`pnpm db:seed`, and the `migrate` container): 22 on, 19 off with a reason. Amprion is on: its press page is plain HTML. Open: a person decides on POLITICO Europe, pv magazine, Energy-Storage.news, 50Hertz, netzausbau.de, Meteoalarm, Elia Open Data, ENTSO-E and Reddit.
  - One row for each source: kind, URL, licence, terms URL, robots.txt decision, tier, interval, enabled.
  - Port the list from troullos `seed/seed.py` (`git show origin/main:apps/api/app/seed/seed.py`).
  - Record the Elia and Elia Group newsrooms (HTTP 403) and Amprion (needs JavaScript) as gaps.
  - Done when: `/admin/sources` (T7.9) or a SQL query lists all sources with their terms status.
- [ ] **T1.2** (P0) **Fetch helper.** Owner: qaramanis (Claude) · Needs: T0.8 · Done: all bullets; the rate limit is one Redis request slot for each group, not the BullMQ limiter. Unit tests: retry, 429, 304, robots.txt refusal. Open: a test for an unchanged payload (needs a database).
  - Timeout; retry with backoff and jitter; obey `Retry-After`.
  - A clear User-Agent with no personal data.
  - robots.txt check with a cache.
  - ETag / If-Modified-Since.
  - A BullMQ limiter for each source.
  - Write `raw_payload` (gzip, `expires_at` for article text) and the content hash.
  - Done when: unit tests cover retry, 429, robots.txt refusal and an unchanged payload (no new row).
- [ ] **T1.3** (P0) **RSS/Atom adapter.** Owner: qaramanis (Claude) · Needs: T1.2 · Done: the adapter (feedsmith reads RSS, Atom and RDF), canonical URLs, the upsert and the enrich job. Open: the Brussels Times has no feed (it uses the news sitemap adapter), and no enabled source is an Atom feed.
  - Use a real feed parser that reads both formats.
  - Make each URL canonical (remove tracking parameters).
  - Upsert into `article` by canonical URL. A changed content hash adds a new `enrich` job; an unchanged hash does nothing.
  - Done when: the Brussels Times (RSS) and one Atom feed give articles.
- [ ] **T1.4** (P0) **GDELT DOC 2.0 adapter.** Owner: qaramanis (Claude) · Needs: T1.2 · Done: the adapter, the 11 queries, one shared request slot with longer pauses after each HTTP 429. A second path, the GDELT file adapter (`gdelt_gkg`, GKG files), gave 784 articles on 2026-12-09. Open: the DOC API answered HTTP 429 to each request from the event network on 2026-12-09, so no query gave articles.
  - Port the troullos queries: grid security, project permits, protests in Brussels and Berlin, direct action, hybrid threats, geopolitics, global grid threats, outages and weather.
  - Languages EN, NL, FR, DE. At most 1 query every 5 s; backoff on HTTP 429.
  - Done when: each query runs and gives articles, and a 429 does not stop the other sources.
- [ ] **T1.5** (P0) **Press and trade feeds.** Owner: qaramanis (Claude) · Needs: T1.3 · Done: The Brussels Times (news sitemap) and Clean Energy Wire give articles. Gaps: VRT NWS and rbb24 (text-and-data-mining reservation), offshoreWIND.biz (bot challenge). Open: POLITICO Europe, pv magazine and Energy-Storage.news are off until a person decides on their terms.
  - The Brussels Times, POLITICO Europe, VRT NWS, rbb24, Energy-Storage.news, pv magazine, offshoreWIND.biz, Clean Energy Wire.
  - Done when: all 8 feeds give articles, or are recorded as gaps with a reason.
- [ ] **T1.6** (P0) **Regulators and TSOs.** Owner: qaramanis (Claude) · Needs: T1.3 · Done: ACER, EU DG Energy (news and publications), CWaPE, CREG, Brugel and Amprion give items. Gap: VREG (time-out). Open: 50Hertz is off until a person decides (its imprint and its robots.txt do not agree).
  - RSS: ACER, EU DG Energy (news and publications), CWaPE.
  - Plain HTTP page adapter (port the idea of the troullos press-page adapter; robots.txt aware): CREG, VREG, Brugel, 50Hertz.
  - Done when: each one gives items, or is recorded as a gap.
- [ ] **T1.7** (P0) **Berlin assembly list.** Owner: _ · Needs: T1.2
  - Source: the berlin.de Versammlungsbehörde page (URL in troullos `risk/demo_forecast.py`). Use its JSON export, with the HTML table as the fallback.
  - Check the terms and robots.txt first. Every 6 h.
  - Write to `assembly` with date, place, topic, organizer and source.
  - Done when: the next 7 days of Berlin assemblies are in the table.
- [ ] **T1.8** (P1) **ENTSO-E outages.** Owner: _ · Needs: T1.2
  - A80/A77 (generation) and A78 (transmission) for BE and DE-LU. Needs `ENTSOE_API_TOKEN`.
  - Port the troullos parser rules: zip, acknowledgements, revisions, query splitting.
  - Done when: current outages are in `observation` / `event`, with the MW value.
- [ ] **T1.9** (P1) **TED tenders.** Owner: _ · Needs: T1.2
  - CPV codes for cables, transformers and switchgear; buyers in BE and DE; the last 21 days.
  - Done when: tenders appear as supply-chain articles.
- [ ] **T1.10** (P1) **Meteoalarm CAP.** Owner: _ · Needs: T1.2
  - Weather warnings for BE and DE.
  - Done when: active warnings are stored with their polygons or regions.
- [ ] **T1.11** (P2) **Grid context.** Owner: _ · Needs: T1.2
  - Elia Open Data (load, wind, solar) and JAO Core into `series` / `observation`.
- [ ] **T1.12** (P2) **Reddit.** Owner: _ · Needs: T1.2
  - Needs credentials. Social items never corroborate. Store no usernames.
- [x] **T1.13** (P0) **Schedules and admin.** Owner: qaramanis (Claude) · Needs: T1.2 · Check: with the pipeline paused, "run now" started no run; after the resume the run succeeded. Schedules start only with `INGEST_SCHEDULES_ENABLED=true`. "Run now" also takes a backfill body (`files`, `maxItems`).
  - A BullMQ schedule for each enabled source.
  - Admin endpoints: run a source now, pause and resume the pipeline (`ADMIN_TOKEN`).
  - `ingest_run` rows.
  - Done when: a paused pipeline starts no jobs, and "run now" starts one.
- [ ] **T1.14** (P1) **Parser tests.** Owner: qaramanis (Claude) · Needs: T1.3–T1.7 · Done: recorded payloads and tests for the RSS, HTML listing, news sitemap and GDELT file adapters. Open: the GDELT DOC sample is hand-made (the API gave no answer to record); the Berlin assembly adapter (T1.7).
  - Record one real payload for each adapter in `apps/worker/test/fixtures/`. Write a test for each.

## WS2 — AI enrichment (`packages/ai`, queue `enrich`)

Order of the steps for each article: pre-filter (T2.0), embedding (T2.4), clustering (T2.6), then Claude for each new event (T2.2), the gate (T2.12) and the story merge (T2.13). This order saves tokens (CLAUDE.md §6, "Token budget").

An event is one energy story that Elia Group must act on or prepare for (CLAUDE.md §11). The list shows only the events that pass the gate.

- [ ] **T2.0** (P0) **Rule pre-filter `prefilter-v3`.** Owner: qaramanis (Claude) · Needs: T0.7, T2.3 · Done: rules, anchors, skip reasons, config. v2 (2026-12-09): only energy items pass. On 2026-12-09 it skipped 610 of 879 articles (69%); the GDELT file adapter selects rows before this step. v3 (2026-12-10): the names of the tracked projects are removed (D5); no stored article named one, so the stored results keep their values with the version v3 (migration 0011). Open: the hand check of 30 skipped articles (T10.6), and the anchor threshold (0.43) with the eval set.
  - No LLM. It checks:
    - multilingual taxonomy patterns (port the troullos `risk/taxonomy.py` regexes);
    - gazetteer hits in BE, DE and the neighbours;
    - the names Elia and 50Hertz (until v2 also the names of 7 tracked projects);
    - source tier.
  - v2: only energy items pass. An article needs a grid or energy word, a grid incident word (an outage, a failure of grid equipment), the name of Elia or 50Hertz, or an official energy source. A security word with a place in Belgium or Germany is not enough: a protest with no energy link is skipped.
  - After embedding: similarity to topic anchor vectors (one short text for each category), only together with a grid word or an official source.
  - Store `skipped` with its reason. The thresholds are in config, with a version.
  - Done when: on one day of real articles, at least 70% are skipped, and a hand check of 30 skipped articles finds no relevant one.
- [x] **T2.1** (P0) **Claude client.** Owner: qaramanis (Claude) · Needs: T0.7 · Check: on 2026-12-09 the live API answered 68 requests with no refusal and no error, and a second run with the same input read the cache. It calls `client.beta.messages.create` with `betaZodOutputFormat`, not `messages.parse`: server-side fallbacks are only in the beta API, and `parse` loses the usage of a cut output.
  - `@anthropic-ai/sdk` only. Model ID and effort for each task come from config (default `claude-sonnet-5-5`; `low` for classification, `medium` for synthesis).
  - Structured output: `client.messages.parse` with `zodOutputFormat`.
  - Check `stop_reason` (refusal, max_tokens) and `parsed_output === null`.
  - Server-side fallbacks where the call type supports them.
  - `cache_control` on the fixed system prompt; typed SDK errors; usage log.
  - `llm_result` cache keyed by input hash, task, prompt version and model.
  - Done when: a second call with the same input reads the cache, and the tests mock the SDK.
- [ ] **T2.2** (P0) **Classification `classify-v5`.** Owner: qaramanis (Claude) · Needs: T2.1, T2.6 · Done: the prompt, the schema, the job (up to 10 events in one request) and unit tests. On 2026-12-09 the live API rated 192 topics in EN, NL, FR and DE with no error. v2: Claude also gives the energy flag, the kind of news, the action level and the headline. v3: the level and its reason must agree. v4: Claude also gives the point of the event for the map (T2.3); the v4 run on 2026-12-09 rated 192 topics with about 180,000 tokens. v5 (2026-12-10): the list of tracked projects is removed from the prompt (D5), and one field `projects` has the names of the grid projects of the item; the instructions for the other fields are the same, so the stored v4 results are kept as v5 (migration 0011) and no topic was rated again. Open: channels and asset mentions.
  - One call for each new event: send its representative article (the best tier, then the earliest).
  - Classify again only when a tier-1 source joins the event, or when the prompt version changes.
  - Input: the title and the lead, at most 1,500 characters. Up to 10 events in one request.
  - Output: enums and IDs, a summary of at most 40 words, and a low `max_tokens`.
  - Zod schema with these fields:
    - language;
    - energy flag: true only when the main subject is the electricity system;
    - kind of news: incident, threat, decision, project update, market and supply, or background;
    - headline in English, at most 12 words: what happened, as a statement of fact;
    - action level for Elia Group (3 act now, 2 prepare, 1 context, 0 not energy) and its reason;
    - risk categories (`taxonomy-v1`) and channels;
    - organizations;
    - names of the grid projects of the item (no list of tracked projects since v5); asset and site mentions;
    - place names, country, permit stage;
    - security type;
    - **demonstration announcement** (date, place, organizer, topic) when there is one;
    - amounts (MW, €, dates);
    - a 1–2 sentence summary in English, in our own words.
  - Article text goes in as untrusted data.
  - Done when: 20 sample articles in 4 languages classify without errors.
- [ ] **T2.3** (P0) **Geocoding.** Owner: qaramanis (Claude) · Needs: T0.6 · Done: Claude gives the point in the classification (`classify-v4`): latitude and longitude, a precision level and a basis; code checks the range and drops (0, 0); the worker writes `event.location` and `event.location_precision`. On 2026-12-09 all 10 active events got a point. Open: a check of the points against a gazetteer or the country borders; Claude gave the wrong basis for 1 of the 10 active events.
  - User decision (2026-12-09): Claude gives the coordinates of the place, so that each event can have a pin on the map (as in bloom.ai). This replaces the rule "the LLM gives only place names, never coordinates".
  - Precision: exact (a named site), city, region or country. Basis: the place of the event, or the seat of the authority or company that acted when the reports give no place (Brussels for the European Commission).
  - An offline gazetteer from GeoNames (CC BY 4.0) for BE, DE and neighbours can later check the points.
  - Done when: the place names in the sample articles resolve, with the correct precision.
- [x] **T2.4** (P0) **Embeddings client.** Owner: qaramanis (Claude, session task-revision) · Needs: T0.5 · Check: `pnpm --filter @grideye/ai test:integration` (needs `postgres` and `embeddings`). Open: the enrich step that calls it (T2.6).
  - `POST /api/embed` with role prompts (query / document), `dimensions: 1024`, batches of 32, L2 normalization.
  - Normalize each input text to Unicode NFC (`text.normalize("NFC")`) before the call. llama.cpp does not do it, and NFD text gives different vectors (model card).
  - The model name comes from `EMBED_MODEL` (`voyage-4-nano:q8_0`).
  - `embedding_model = "voyage-4-nano:q8_0@1024"`.
  - Done when: the vectors are stored, and the similarity of 2 near-duplicate articles is higher than that of 2 unrelated ones.
- [ ] **T2.5** (P1) **Embedding reference check.** Owner: _ · Needs: T2.4
  - A script compares 5 local vectors with vectors from the model-card code (sentence-transformers). Record the cosine distances.
- [x] **T2.6** (P0) **Clustering into events.** Owner: qaramanis (Claude) · Needs: T2.0, T2.4 · Check: on 2026-12-09, 18 articles of one storm from 5 independent publishers made 1 event, and EN and NL articles joined one event. Open: the thresholds (0.72 and 0.86) are initial values; check them with the duplicate pairs of T10.7.
  - It runs before Claude, so it uses no LLM fields.
  - Candidates come from the HNSW search inside a 72-hour window.
  - Join an event when the cosine similarity passes its threshold, and the article is a MinHash copy or shares a gazetteer place. The thresholds are in config, with a version (`cluster-v2`, 2026-12-10: the signal "the same tracked project" is removed with the project list, D5).
  - The event centroid is the mean vector, normalized.
  - Done when: copies of one story from 3 outlets make 1 event.
- [ ] **T2.7** (P0) **Syndication and evidence.** Owner: qaramanis (Claude) · Needs: T2.6 · Done: MinHash copies and `evidence-v1`, with a unit test for each status. Open: the brief labels (with T6.1).
  - MinHash ≥ 0.55 marks a copy (port troullos `intel/text.py`).
  - Evidence status:
    - confirmed: a tier-1 official source;
    - corroborated: 2 or more independent publishers;
    - unverified;
    - disputed: claims that conflict.
  - Brief labels: confirmed / reported / unconfirmed.
  - Copies and social posts never corroborate.
  - Done when: unit tests cover each status.
- [ ] **T2.8** (P1) **Event synthesis `synthesize-v1`.** Owner: _ · Needs: T2.6
  - Claude writes the event title and summary from its articles, with structured output and source IDs.
  - Run it only when the article set of the event changes.
- [ ] **T2.9** (P1) **Eval suite.** Owner: _ · Needs: T2.2
  - Port `bloom.ai/lib/eval`. 40 labelled articles (EN, NL, FR, DE) for relevance and categories; 20 duplicate pairs.
  - `pnpm eval`; results in `eval_snapshot`.
- [ ] **T2.10** (P2) **Batch mode for backfills.** Owner: _ · Needs: T2.1
  - Batch API for more than 200 articles. No `fallbacks` in a batch.
- [ ] **T2.11** (P0) **Token budget guard.** Owner: qaramanis (Claude) · Needs: T2.1 · Done: `llm_usage`, the check before each call, a test with a tiny budget, the values in `GET /admin/status` of the worker. The merge task has its own budget (`LLM_DAILY_TOKEN_BUDGET_MERGE`). On 2026-12-09 the classify task used 456,671 tokens (3 prompt versions) and the merge task 15,793. Open: a test that the waiting jobs run after the reset, and the admin page (T7.9).
  - `llm_usage` counts the tokens for each day, task and model (from `response.usage`, cached tokens included).
  - Before each call, check `LLM_DAILY_TOKEN_BUDGET_<TASK>`. When the budget is used up, the job waits until the next day and logs a warning.
  - The admin page shows the use and the budget of each task.
  - Done when: a test with a tiny budget stops the calls, and the waiting jobs run after the reset.
- [x] **T2.12** (P0) **Event gate `gate-v1`.** Owner: qaramanis (Claude) · Needs: T2.2 · Check: on 2026-12-09, of 196 topics the gate kept 10 active events and dismissed 182 (91 low value, 61 background, 30 not energy).
  - Code decides from the Claude classification if an event is shown. No LLM call.
  - An event is `active` only when it is about the electricity system, it is not background, and its action level is at or above `EVENT_MIN_RELEVANCE` (default 2).
  - All other events are `dismissed` with the reason: not energy, background or low value. They stay in the database.
  - An event that Claude declined to rate stays a `candidate`, so that a person can find it.
  - The web list shows the active events. The view "All signals" also shows the dismissed events and the candidates.
  - Done when: unit tests cover each decision, and the default list holds only active events.
- [x] **T2.13** (P0) **Story merge `merge-v1`.** Owner: qaramanis (Claude) · Needs: T2.12 · Check: on 2026-12-09 the merge joined 7 topics into 3 events: the German energy package (3 topics, EN and DE), the EU energy security regulation (2) and the EIB loan for SuedLink (2, with dates 9 days apart).
  - One event for one story. Vectors cannot tell "the same story" from "the same topic": on 2026-12-09, pairs of one story had a cosine similarity from 0.74 to 0.86, and pairs of two stories reached 0.82.
  - Code finds the neighbours of each new active event with the HNSW index, inside a 14-day window (never all against all).
  - Claude says which events tell the same story, and writes one headline and one summary for the story (structured output, own daily token budget, own cache entry for each set of events).
  - Code accepts only IDs of the request, and each event in one story at most. It moves the articles to one event, marks the syndicated copies again and calculates the evidence again.
  - The other events get the status `merged` and point to the event that holds their articles.
  - Done when: two reports of one decision in two languages make 1 event, and two outages in two towns stay 2 events.

## WS3 — Registry and geo data (`packages/db`, `data/reference`)

- [ ] **T3.1** (P0) **Sites.** Owner: _ · Needs: T0.6
  - Elia HQ (Brussels), 50Hertz HQ (Berlin) and key public substations (Gezelle first).
  - Use public addresses only. Each site has a source.
- [x] **T3.2** (P0) **Tracked projects (removed).** Owner: qaramanis (Claude) · Done: removed (user decision of 2026-12-10, D5). The task was never started: the `project` table was empty. The list of 7 names in `packages/shared` (it let an article pass the pre-filter, and Claude returned its keys) is removed with the table, because no stored article named one of them and no page used a hit.
- [x] **T3.3** (P1) **50Hertz projects from netzausbau.de (removed).** Owner: qaramanis (Claude) · Done: removed with T3.2 (user decision of 2026-12-10, D5). The task was never started.
- [ ] **T3.4** (P0) **Channels.** Owner: _ · Needs: T0.6
  - `channel` rows: suppliers (public names of cable and transformer makers), commodities (copper, aluminium, steel, gas), technologies (HVDC, offshore, GIS), routes (North Sea, Baltic Sea), regulations (EU and national), threat types (sabotage, drones, cyber, protests).
  - `project_channel` for each tracked project.
  - Done when: each tracked project has at least 4 channels.
- [ ] **T3.5** (P1) **Grid topology.** Owner: _ · Needs: T0.6
  - PyPSA-Eur OpenStreetMap grid (Zenodo, ODbL) cut to BE and DE: lines and substations into `asset`.
  - Also the engine's network input.
- [ ] **T3.6** (P2) **Hazard layers.** Owner: _ · Needs: T0.6
  - EFAS flood and EFFIS fire into PostGIS, through a one-time script.
- [x] **T3.7** (P2) **Calibration data from troullos `data/`.** Owner: Muhammad · Done: `data/reference/` (weather summary, 5y EUR commodities panel & summary, EU TED 2026 tenders, JAO Core maxNetPos, ENTSOG Fluxys gas) + `data/scripts/` reproducible downloaders.
  - Grid Material Cost Index (commodities) and the 9 historical extreme-weather grid events.
  - Read the licence notes. Label Yahoo Finance data as non-commercial.
- [x] **T3.8** (P0) **Licence notes.** Owner: Muhammad · Done: `data/reference/LICENCES.md` covers every committed calibration file with source, licence, commercial-use notice, and attribution text.
  - `data/reference/LICENCES.md`: one line for each file, with its source, licence and attribution text.
- [ ] **T3.9** (P1) **Market snapshot and outages (ENTSO-E, Elia) [outage-match-v2, outage-layer-v2].** Owner: qaramanis (Claude) · Needs: T0.6 · Done: the files in `data/reference/`, migration 0008 (`grid_outage`), the seed steps "market snapshot" and "grid outages", `GET /api/outages/map` and the layer "Outages" of the live map; the Belgian unavailabilities of Elia Open Data (`ods203`) in the seed step "grid outages" and on the map; tests of the CSV reader, the place rule and the Elia reader, and browser tests on 2026-12-10. Open: the ENTSO-E terms (T1.8); a live feed that replaces the snapshot (T1.8 writes to `grid_outage`); a place for the active outages with no match (about 30 on 10 Dec: small plants and the 2 DE lines); the Belgian plant outages (ENTSO-E, T1.8); a place for the Elia grid elements with no match (32 of 87: the offshore cables, the lines to railway stations and to stations in France and Luxembourg that the Elia station list `ods121` does not have, lines whose station has another name form there (CHAMPION, RIMIERE, MERCA) and Nemo Link); the user agrees the form.
  - Source: the database of the reference app (GridEye of troullos on Neon), read-only, on 2026-12-10 (user request). Only DE, GB, FR and NL.
  - Belgian outages (user request, 2026-12-10: "real line outages on the map"): the file `data/reference/elia_grid_unavailabilities_ods203.json` of Elia Open Data (dataset `ods203`, CC BY 4.0, fetched on 2026-12-09) with the unavailabilities of the 380 and 220 kV lines, tie lines and phase-shifting transformers from 2015 to 2027. The file has one row for each version of a notice: the seed keeps the newest version (`parseEliaUnavailabilities`, `packages/shared/src/outages.ts`), 1,778 notices from 2,064 rows, into `grid_outage` with the source `elia-ods203`. Elia gives no MW. On 10 Dec the map shows 3 of them: the lines GRAMME - LIXHE 380.11 and ACHENE (B) - LONNY (FR) 380.19, and the transformer PST 1 - ZANDVLIET. Before this, 2 Belgian lines were "inactive for maintenance" from a list of IDs typed in the code: that list is removed.
  - Market data: 103 series of Energy-Charts, Elexon BMRS and Open-Meteo (load, day-ahead price, generation by fuel, cross-border flows, storage, weather), 89,373 points from 24 Nov to 13 Dec 2026, into `series` / `observation` with `data_origin` reference. No page shows them. The scenario run reads only the newest load of DE, FR and NL, and only while it is at most 24 h old (`grid-load-v1`, 2026-12-10); the other 100 series have no reader.
  - Outages: 984 ENTSO-E notices of DE, FR and NL (A80 and A77 generation, A78 transmission; planned and forced; 486 cancelled) into the new table `grid_outage`.
  - Place (`outage-match-v2`, `packages/shared/src/outages.ts`): ENTSO-E and Elia give no coordinates. A generation unit goes to a plant of the map's plant layer of the same country and fuel family that shares a name word (generic words and directions do not count; the same unit number wins). A line goes between the two Elia stations (`ods121`) that its text names; since v2 a line with only one known station has no place (a point at one end is not a line), and a transformer goes to its station.
  - Map (`outage-layer-v2`): the outages that are not cancelled and cover the time now, one item for each plant, line or station: a ring (dark and thick: forced; grey and thin: planned; size = unavailable MW) or a dashed line, the legend row "Outages" with its switch, and a panel on click. Since v2: a line across a border has a notice from each of its two operators (Elia and, through ENTSO-E, RTE): it is one item, and the notice of Elia counts; a transformer is a ring around the hollow dot of its station; the panel of a grid element has the rows Circuit or Transformer, Reason and Until, and no MW. The panel names the sources of its item ("Elia Open Data · snapshot of 9 Dec 2026, not live"), the tooltip of the legend row names both sources, and it says how many outages have no place (the legend has no text under a row, user request of 2026-12-10).

## WS4 — Risk scoring and signals (queue `score`)

- [ ] **T4.1** (P0) **Links.** Owner: _ · Needs: T2.6, T3.1, T3.2, T3.4
  - From an event to a project, asset or site, by four methods:
    - mention: alias exact match, or `pg_trgm` similarity;
    - distance: `ST_DWithin` on `geography`, in km;
    - corridor: inside the buffer of the project geometry;
    - channel match.
  - Store the strength and the explanation of each link.
  - Done when: a test event that names Ventilus links to Ventilus with the method `mention`.
- [ ] **T4.2** (P0) **Risk index `risk-v1`.** Owner: _ · Needs: T4.1
  - Port troullos `risk/radar.py`: category weight × evidence weight × recency (half-life 60 days), plus a standing term for the permit stage. Index = 100 × (1 − exp(−sum / 8)).
  - Store the explanation JSON. The UI must say that the index is not a probability.
  - Done when: each tracked project has a `risk_score` with reasons.
- [ ] **T4.3** (P0) **Alert rules `alert-v1`.** Owner: qaramanis (Claude) · Needs: — · Done: MVP of 2026-12-10 (user request, with the rules heatmap of `docs/rules/`): the rule for the active events and the weather forecast items, routing by the channel of the cell, the email channel, migration `0012_alert_heatmap`, the Elia Group substation list, unit tests, a dry run on the live data (6 events and 8 weather items Prepare or Act by email, 1 weather item Act by message). Open: a scan test on a database (a test event makes exactly one alert for each level); the rest of part A (terrorism, insider threat, P0 of the grid incidents, the open points of `docs/rules/RULES_HEATMAP.md`); a call channel; the page `/alerts` (T7.4).
  - The rule: part B of the rules heatmap (`GridEye_Rules_Heatmap.xlsx`, the 96 cells that the weather forecast already reads) gives the level (Watch, Prepare, Act, Emergency) and the channel from likelihood, ICS 0–3, validation and time to the event (`apps/worker/src/score/escalation.ts`).
  - A weather forecast item has the four inputs and its level from `wx-forecast-v1`. Its alert key is the item key, the same in each run.
  - A news event gets them from its stored fields, by code:
    - likelihood band from the action level (3: ≥ 70, 2: 40–69, 1 and 0: < 40); one band lower when the sources disagree (the −20 modifier). The confidence of `evidence-v1` is not the likelihood: it says if the story is true, and that is the validation.
    - ICS from part A by type: a security incident starts at 2, and is 3 when it names Elia or 50Hertz or is within 50 km of an Elia Group substation; a blockade 2, and 3 within 5 km (a street or exact place only); a protest 1, and 2 within 25 km; permit news 1, 2 when annulled or suspended, 3 when also within 50 km; geopolitics 1; other energy news from the action level (3: 2, 2: 1, else 0). Unconfirmed news is capped at 2.
    - validation from the evidence status (confirmed or corroborated: confirmed or reported).
    - time from the date of an announced demonstration, else 0 h (the news is about now).
    - The distance counts only for a place of city precision or better. The sites are the 185 Elia and 50Hertz substations of 220–380 kV in `grid-osm-v1` (`apps/worker/src/score/sites-data.ts`, `node apps/worker/scripts/build-sites.mjs`).
  - Prepare, Act and Emergency make one alert for each level that an item reaches; Watch goes only into the daily digest. The unique keys (event or weather key, rules version, level) make the scan idempotent.
  - Each alert adds a `notify` job for the channels of its cell: "email" to the email channel, "message" to Slack and Teams. A "call" has no channel: the message asks the reader to call. A "police call" is never automatic: the message says that the crisis cell decides (CLAUDE.md §11).
  - Unverified events carry the label **UNVERIFIED**. Each message has the level, the four inputs with their reasons, who acts (SOP rulebook), and the note that the thresholds are team placeholders, not calibrated.
  - Done when: the rules have unit tests, and a test event makes exactly one alert.
- [ ] **T4.4** (P1) **Emerging factors `emerging-v1`.** Owner: _ · Needs: T4.1
  - Count and weight in the last 7 days compared with a 60-day baseline, for each category, channel and region.
  - Store the growth and the events behind it.
- [ ] **T4.5** (P1) **Recommended actions `actions-v1`.** Owner: _ · Needs: T4.3
  - Port the idea of troullos `actions-v1`: up to 3 actions, each with the owning Elia team, a horizon and the numbers that triggered it.
  - Evidence gate: when an event is unverified, action 1 is "verify first", and the other actions read "prepare, do not execute".
- [ ] **T4.6** (P1) **Engine triggers.** Owner: _ · Needs: T4.2, T5.1
  - When a project's risk index changes by more than X, add an `engine` job for its delay and finance impact.
- [ ] **T4.7** (P2) **Social pulse.** Owner: _ · Needs: T1.12
  - Port troullos `social-pulse-v1`: unverified chatter velocity for each project. It never changes the risk index.

## WS5 — Engine (`apps/engine`)

- [x] **T5.1** (P0) **Delay `delay-v1`.** Owner: Muhammad · Needs: T0.9 · Check: `uv run ruff check && uv run mypy . && uv run pytest` (all 6 permit stages + 11 taxonomy-v1 categories + `openapi.json` current).
  - Port troullos `risk/delay.py`: permit stage and risk categories give base, stressed and severe months, and an equipment price shock. Each driver has a written reason.
  - Defaults carry the label `illustrative_screening_default`.
  - Endpoint `POST /v1/delay/estimate`.
  - Done when: the pytest cases cover each permit stage.
- [x] **T5.2** (P0) **Finance `delay-cost-v1`.** Owner: Muhammad · Needs: T5.1 · Check: `uv run pytest` matches hand-calculated NPV/IRR, exact discounted BCR, negative shock preservation, calm-case isolation, and HTTP 422 on invalid weight sums.
  - Port troullos `finance/engine.py` (`finance-v2`):
    - CAPEX breakdown;
    - Baseline vs Unmitigated vs Mitigated, with NPV and an exact BCR;
    - expected exposure Σ wᵢ × ΔNPVᵢ, using only weights from the user. Reject weights whose sum is not 1.
  - Endpoint `POST /v1/finance/compare`. Coordinate with Narmin's model (`T5.2a`, `docs/FINANCIAL_ANALYSIS.md`).
  - Done when: the pytest cases match a hand-calculated example.
- [x] **T5.2a** (P1) **Extended financial & economic risk analysis (`finance-v4`, `impact-v1`, `financing-v1`, `risk-v1`).** Owner: Narmin · Branch: `feat/financial-analysis` · Guide: [docs/FINANCIAL_ANALYSIS.md](FINANCIAL_ANALYSIS.md).
  - Separate stateless module `engine.financial_analysis` kept independent from `delay-cost-v1` so teams can iterate and integrate cleanly:
    - `POST /v1/financial-analysis/valuation` (`full_project` and `forward_looking` DCF, budget variance, exact fractional timing, sensitivity) and `/capex`;
    - `POST /v1/financial-analysis/system-impact` (PyPSA penalty removal + external VoLL without double-counting, ready for T5.4) and `/deferred-benefits`;
    - `POST /v1/financial-analysis/funding` and `/interest-exposure`;
    - `POST /v1/financial-analysis/risk-exposure` and `/mitigation`;
    - in-memory ECB/Eurostat macro adapter with `macro_overrides` support (no local disk state).
  - Done when: `ruff`, `pytest`, and `openapi.json --check` pass cleanly on `apps/engine`.
- [x] **T5.3** (P1) **Monte Carlo layer.** Owner: Muhammad · Needs: T5.1 · Check: deterministic fixed-seed triangular Monte Carlo (`p10_months`, `p50_months`, `p90_months`, `mean_months`) on `POST /v1/delay/estimate`.
  - Stage durations as distributions, each with its source. It gives P10, P50 and P90 delay. Fixed seed, so the result can be repeated.
- [ ] **T5.4** (P1) **Grid screening.** Owner: _ · Needs: T3.5
  - DC load flow and N-1 on the BE+DE topology (port the idea of troullos `infra/network.py`).
  - Unserved energy × VoLL, where a VoLL has a source (D4).
  - Endpoint `POST /v1/grid/screen`.
- [ ] **T5.5** (P1) **Views and read-only access.** Owner: _ · Needs: T0.6
  - `engine_v1.*` views for the project, registry and topology inputs. The engine reads only these views.
- [ ] **T5.6** (P2) **Zonal model.** Owner: _ · Needs: T5.4
  - PyPSA zonal model for system cost (`POST /v1/grid/zonal`).
- [x] **T5.7** (P1) **Scenario builder (engine).** Owner: qaramanis (Claude) · Needs: T5.2 · Done: `engine.grid` and `engine.scenario` with three endpoints (engine-0.2.0), and `POST /v1/scenario/check` (engine-0.3.0): it refuses a draft that is not a valid spec or that names a line, substation, plant or project that the model does not have. engine-0.10.0 (user decision, 2026-12-10): the upper limit of the output of each plant is its nominal power (`dcflow-gridkit-v4`, `fleet-calibration-v2`, `merit-order-response-v2`), the wind output is 0 below 3 m/s and above 25 m/s, and the solar output is the clear-sky output of the hour × (1 − 0.75 × C³) with the cloud cover C (`weather-drive-v2`, `weather-flow-v2`); the numbers of the load flow changed with it. ruff, mypy and pytest pass (170 tests). For the same inputs, the load flow, the costs, the actions and the rule drafts give the same numbers as the troullos code. Open: a person checks the cost values (T10.8); the grid model is the GridKit extract of troullos, inside the engine package, until T5.4 and T5.5 change it to the T3.5 topology.
  - Port the troullos scenario builder (`scenarios/`, `risk/builder.py`, `risk/simulate.py`, `infra/network.py`, `infra/load_allocation.py`): draft what-if scenarios from an event or from a plain-language request, then calculate them.
  - Grid model `ptdf-gridkit-v1` with `load-allocation-v1` (GridKit extract, WRI plants, GeoNames population; all CC BY 4.0) and DC load flow `dcflow-gridkit-v2`: baseline against risk case, newly overloaded lines, unserved energy × VoLL with its source.
  - `scenario-spec-v3`: outage, large load, price or policy shock, project delay, winter stress, solar surplus. Rule drafter `scenario-drafter-v1` with `scenario-builder-v1`, cost rules `elia-cost-v2` with `unit-costs-v1`, actions `actions-v1`, result `scenario-engine-v2`.
  - Stateless: the caller sends the event, the tracked projects and the stored load. A project delay gets its cost from `delay-cost-v1`.
  - Endpoints `POST /v1/scenario/draft`, `POST /v1/scenario/followup` and `POST /v1/scenario/run`.
  - Not ported: the PyPSA zonal confirmation (T5.6), the nightly scenario library, the surrogate model, accounts and sharing, the Natura 2000 check.
  - T5.4 can use `engine.grid` for its DC load flow. T4.5 can get the `actions-v1` rules from `engine.scenario.actions`.

## WS6 — Use cases (worker logic + web API)

- [ ] **T6.1** (P0) **Daily threat brief `brief-v1`.** Owner: _ · Needs: T2.7, T4.1
  - Window: 24 or 48 h. Items: events with relevance ≥ 2.
  - Sections: physical security and sabotage; protests and public order; cyber and hybrid; geopolitics and supply chain; weather and hazards.
  - Status (Stay alert / Calm) comes from a rule, not from the LLM.
  - For each item: what happened, what it means, what to do (Claude, structured output, validated source IDs), the evidence label, the distance from Elia HQ and 50Hertz HQ, and the sources.
  - Languages from D2. A plain-text version for the alert bot.
  - Runs on the D3 schedule, and on demand.
  - Done when: a brief for today shows in the web app in EN and NL, and each item links to its sources.
- [ ] **T6.2** (P0) **Alert bot.** Owner: qaramanis (Claude) · Needs: T4.3, T0.8 · Done: the Slack, Teams and email adapters, the `notify` and `score` handlers, the rules `alert-v1` (T4.3) in place of the interim rule `alert-v0`, routing of each alert to the channels of its heatmap cell, the daily digest `digest-v1`, unit tests; in live mode the Slack channel got the test message and the digest (2026-12-10). Open: a live test of the Teams channel (needs `TEAMS_WEBHOOK_URL`) and of the email channel (needs `SMTP_URL`, `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO`); a call or SMS channel (needs a provider); the brief `brief-v1` (T6.1) in place of the digest.
  - `notify` queue: channel adapters (D1) behind an interface, a rate limit (1 message each 1.1 s), retries and one `notification` row for each channel. A channel is on when its settings are set:
    - Slack: incoming webhook, `SLACK_WEBHOOK_URL`;
    - Microsoft Teams: Workflows webhook (template "Send webhook alerts to a channel"), `TEAMS_WEBHOOK_URL`, one Adaptive Card under the 28 KB limit. The Office 365 Connector webhooks of Teams were retired in May 2026.
    - Email (2026-12-10, for `alert-v1`): SMTP with nodemailer, `SMTP_URL` (with the user and the password), `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO` (separated by commas); one plain-text email for each message.
  - An alert goes only to the kinds of channel of its heatmap cell ("email": email; "message": Slack and Teams). In live mode a kind with no channel set gets a `notification` row `failed` with the reason, and the other channels still get the message. The digest and the test message go to every channel.
  - A retry skips the channels that already got the message.
  - The message holds the level with its four inputs, the **UNVERIFIED** label when needed, one line on what happened, the nearest Elia Group substation when the rule used it, and a link into the app (`APP_PUBLIC_URL`).
  - It also sends the daily brief (plain text).
  - Until T6.1 is done, an interim report makes the daily message from the active events, with no LLM call:
    - `digest-v1`: the active events of the last 24 h, at 07:00 Europe/Brussels (D3), stored in `brief`.
    - The interim rule `alert-v0` (an alert for each "act now" event) is replaced by `alert-v1` (T4.3). An event alerts after the merge check (or 30 minutes).
  - Admin actions (`ADMIN_TOKEN`): `POST /admin/notify/test`, `POST /admin/digest/run` ("make now"), `POST /admin/alerts/run`.
  - `NOTIFY_MODE=sandbox` by default.
  - Done when: in sandbox mode the message is recorded, and in live mode a test phone or channel gets it.
- [ ] **T6.3** (P0) **Case tracking `cases-v1`.** Owner: _ · Needs: T2.6
  - `case` / `case_event`: status (open, monitoring, closed), severity 0–3, assessment, indicators (keywords, entities, places, projects).
  - Auto-attach new events that match the indicators (keyword or vector similarity), with the reason.
  - Human notes and changes in the timeline.
  - Starter watch cases: Ventilus, Boucle du Hainaut, attacks on grid assets in Germany, drones near Belgian energy sites.
  - "Open case" from a brief item or an alert.
  - Done when: a new matching event appears in the case timeline without manual work.
- [ ] **T6.4** (P0) **Demonstration agenda `assembly-v1`.** Owner: _ · Needs: T1.7, T2.2
  - Berlin rows come from the police list. Brussels rows come from demonstration announcements that `classify-v1` finds in news (date, place, organizer, topic).
  - Relevance 0–3 with reasons: distance from the site, topic (energy, climate, grid), expected size.
  - A 7-day forecast for each day.
  - Done when: the agenda shows the next 7 days for Brussels and Berlin, each item with its reasons and source.
- [ ] **T6.5** (P1) **Chat with citations.** Owner: _ · Needs: T2.6, T2.1
  - Retrieval: hybrid vector and full-text search over events and articles. Send the results as `search_result` or `document` blocks with `citations: { enabled: true }`.
  - Tools are read-only.
  - Done when: each answer shows citations that open the source.
- [ ] **T6.6** (P1) **Scenario builder: our data and Claude drafts.** Owner: qaramanis (Claude) · Needs: T5.7, T0.10 · Progress: `apps/web/lib/server/scenarios.ts` builds the engine request from the stored event, the stored load and the weather forecast (the tracked projects are removed, D5), calls the engine directly (decision of 2026-12-09: a run takes less than a second) and stores each run in `sim_run`. The Claude draft `scenario-draft-v1` works: tested live on a text and on four stored events, each draft checked by `POST /v1/scenario/check`, with the LLM cache and the daily token budget (`LLM_DAILY_TOKEN_BUDGET_SCENARIO_DRAFT`). Open: no stored load yet (T1.11); the follow-up uses the rules only; no eval set for the prompt yet.
  - Build the engine request from our data: the event (headline, summary, kind, categories, evidence status, point with its precision) and the latest stored load of each country (`observation`). Until 2026-12-10 also the tracked projects (removed, D5).
  - Call `POST /v1/scenario/draft`, `/followup` and `/run`. Check each response with the `packages/engine-client` types. Store each run in `sim_run`.
  - Claude draft (prompt `scenario-draft-v1` in `packages/ai`, structured output): Claude chooses the scenario type and the inputs from the trusted context of the draft response (nearest substation, lines, plants, hosting capacity, projects, rule drafts). Code makes the specs, and the engine checks each one (`POST /v1/scenario/check`). With no valid draft, use the rule drafts. Claude calculates nothing; an input with no number in the texts has the source "assumption: …".
  - The web calls the engine directly for an interactive run (`ENGINE_URL` of the web). `draftScenarios` stays rules-only for the scenario chat (T7.14); the page uses `draftScenariosWithClaude`.
  - Done when: a draft that starts from a stored event gives a result with our event and our load in its inputs.

## WS7 — Web (`apps/web`)

- [ ] **T7.1** (P0) **App shell.** Owner: qaramanis (Claude) · Needs: T0.2 · Done: shadcn/ui, TanStack Query provider, query-key factory, `data_origin` badge (only on a record that is not live data), and the event list (loading, empty and error states). The event page `/events` is one reading column (designed again from zero on 2026-12-09, user request): a sentence with the count of the events to act on, one section for each action level (Act now, Prepare; in "All signals" also No action and Not rated), and each event as text: the kind, the categories and the place, the time with its age, our headline and summary, then the facts "Why it matters", "Confidence" (the percentage with its reason) and "Sources". On 2026-12-09 the percentage replaced the four evidence badges and the LIVE tag (user decision); code calculates it (`evidence-v1`). The list has the views "To act on" and "All signals", a confidence filter and a category filter. The panel "How to read an event" and the pipeline funnel are removed (user decision of 2026-12-09, see T7.12). Designed again on 2026-12-10 (user request): the column at the left (`max-w-4xl`); the filters kind of news and country; each event with one left edge, "Why it matters:" as a paragraph, and a strip of three facts in equal columns (confidence, sources, scenarios), where the count of runs opens the newest scenarios; browser test on 2026-12-10. Open: the theme switch, and the navigation entries of the later pages.
  - Navigation, shadcn/ui, theme, TanStack Query provider, query-key factory, `data_origin` badge.
  - A loading state, an empty state and an error state on each view.
- [ ] **T7.2** (P0) **Read API.** Owner: qaramanis (Claude) · Needs: T0.6 · Done: `GET /api/events` (cursor, the filters `category`, `evidence`, `minConfidence`, `kind` and `country`, the `view` parameter, the values of the filters in `options`, Zod DTO) and the server read for the event page. The list is in the order of the action level, then the time. Open: the endpoints of the later pages.
  - Route handlers or server components that read through `packages/db`. Each response has a Zod DTO.
  - Admin actions need `ADMIN_TOKEN`.
- [ ] **T7.3** (P0) **`/brief`.** Owner: _ · Needs: T6.1
  - Bottom line, status, sections, items with evidence labels and distances, language switch, "copy as text", "open case".
- [ ] **T7.4** (P0) **`/alerts`.** Owner: _ · Needs: T4.3
  - List with severity, UNVERIFIED label, delivery status, link to the event.
- [ ] **T7.5** (P0) **`/cases` and `/cases/[id]`.** Owner: _ · Needs: T6.3
  - List, timeline, assessment and indicators edit, add note, change status.
- [ ] **T7.6** (P0) **`/demonstrations`.** Owner: _ · Needs: T6.4
  - A 7-day strip, an agenda list, a map with the sites, and the relevance reasons.
- [ ] **T7.7** (P0) **`/risk` and `/projects/[id]`.** Owner: _ · Needs: T4.2, T5.2
  - Portfolio ranking, the risk index with "not a probability", the signals with their sources.
  - Delay range, and the Baseline / Unmitigated / Mitigated table with the weight inputs.
  - Recommended actions.
- [ ] **T7.8** (P1) **Map (home page `/`).** Owner: qaramanis (Claude) · Needs: T3.1, T3.2 · Done: the map is the home page (OpenFreeMap positron, zoom buttons, scale, chat button). The event pins and the event panel are removed (user decision, 2026-12-10); `GET /api/events/map` stays. The map style `map-style-v3` and the event marks `event-radius-v2` (user requests, 2026-12-10); a browser test of the three views, the clicks, a switch and a scenario simulation on 2026-12-10. Open: the user agrees the new style and the event marks; sites, projects, assets, assemblies, hazard layers.
  - MapLibre GL: sites, projects, assets, events (with an honest precision display), assemblies, hazard layers.
  - Style (`map-style-v3`, `components/map/palette.ts`, CLAUDE.md §10): blue is the Elia Group grid, grey is every other operator, the voltage is the width of a line, all colours are solid, and red and orange are only the action levels. No icons: a hollow dot is a substation, a square is a plant, a ring is an outage, a dot is an event, a diamond is a forecast item. The legend is also the layer control (all layers are on at the start, but not the plants), and a click on a mark opens a text panel next to it.
  - Contrast (v3, user request of 2026-12-10): a mark is the strongest thing on the light basemap. It is dark or has a dark edge of its own hue (6:1 or more on the land, 4:1 or more on the water) and a white halo. The place names of the basemap are grey, its city dots are removed, and a name moves away from a mark.
  - Elia Group lines (`grid-layers-v3`): the grid data has no operator. A line is blue when one of its ends is in Belgium or in the 50Hertz control area. The area now has the state borders of Natural Earth, in place of a hand-drawn outline that made 11 lines of the TenneT area blue.
  - Events (`event-radius-v2`): a dot; a ring around it when the place is a region or a country; the area of the place precision only for the event under the pointer or in the panel.
  - Removed from the map: the DSO zones, the lines under 50 kV, the wind turbine and solar dots, the 50Hertz zone polygon, the plant and weather icons, the fuel colours, the row of toggle chips, and the roads of the basemap below zoom 9.
- [ ] **T7.9** (P1) **`/admin`.** Owner: _ · Needs: T1.13, T2.11
  - Sources with their terms status, the last runs, pause and resume, run now, a link to Bull Board.
  - Token use and budget for each task. The skip rate of the pre-filter.
- [ ] **T7.10** (P1) **`/events/[id]` and `/chat`.** Owner: _ · Needs: T2.7, T6.5
  - Sources, copies, evidence, links and impact; chat with citations.
- [ ] **T7.11** (P2) **Mobile layout.** Owner: _
- [ ] **T7.12** (P2) **Event page: reading help and pipeline summary.** Owner: _ · Needs: T7.1
  - On 2026-12-09 the user removed the panel "How to read an event" and the pipeline numbers from `/events`. They come back later in a different form and layout. Agree the form with the user first: not a side panel, and not a row of stat tiles.
  - Reading help, the content: the action levels (Act now, Prepare, No action) and how they are made (Claude gives the level and its reason, code decides what the list shows, the level is not a probability); the confidence rule `evidence-v1` (the best source gives the start value: 75% official, 50% established media, 30% other; each more independent publisher adds 10 points, to a maximum of 20; a copy and a social post add nothing; sources that disagree take off 25 points; it is not a probability). The texts are in `ACTION_GROUPS` (`components/events/action-level.tsx`), `CONFIDENCE_DEFINITION` (`components/confidence.tsx`) and `SOURCE_TIER` (`components/source-tier.tsx`).
  - Pipeline summary, the content: the events to act on and the number of topics, the dismissed topics, the topics joined into events, the articles read and the articles skipped by the rules, the enabled sources, the topics not rated, the last ingest (UTC). Each number has a unit and a definition. The data is in `totals` of `GET /api/events`. The admin page (T7.9) is a possible place.
- [x] **T7.13** (P1) **`/scenarios` (removed).** Owner: qaramanis (Claude) · Needs: T6.6 · Done: the page and its sidebar item are removed (user request, 2026-12-10); the Scenario Builder (T7.14 step 5) took its path `/operations/scenarios` and its place in the sidebar. Before that: the page was in the sidebar, in one reading column (the layout that the user accepted on 2026-12-09): request box, "start from an event", drafts as text with the source of each input, the result as text, earlier runs. It says who wrote the drafts (Claude or the engine rules) and why the rules were used. Three flows passed in a browser on 2026-12-09; the texts about the drafter are not checked in a browser yet.
  - The scenario builder page: a request box and "start from an event"; the drafts, each with its inputs and the reason of each input; the result with its headline, the outputs (unit, definition, engine), the cost items (formula, source), the actions, the limits and the assumptions.
  - All results are model output: say so one time on the page (`data_origin: model`).
  - Agree the form with the user first: text first, no stat tiles, no badges. The chat layout of troullos does not fit the GRIDEYE pages.
- [ ] **T7.14** (P1) **`/operations/scenarios`: scenario chat with Claude.** Owner: qaramanis (Claude) · Needs: T6.6 · Done: the page, the chat route and the tools; live test on 2026-12-10 (a request, a follow-up and a browser run); step 1 of the new design (the full-page chat), browser test on 2026-12-10; step 2 (the generated scenario at the right, `scenario-chat-v2`), live and browser test on 2026-12-10; step 3 (the reveal of the text and the loading lines), replay and live browser test on 2026-12-10; step 4 (a page for each chat, stored in `scenario_chat`), live browser test on 2026-12-10; step 5 (the page takes the path of T7.13), browser test on 2026-12-10; step 6 (each part of the details in its own dialog), browser test on 2026-12-10. Open: the user agrees the form; a story (synthetic posts) for a chat scenario on the map; how to start again.
  - The scenario builder of troullos on a page of its own (user request, 2026-12-10). The page `/scenarios` (T7.13) stayed until step 5 removed it. Its first layout (the chat at the left, the result at the right, the earlier scenarios below the result) is removed: the page is designed again from zero, step by step (user request, 2026-12-10; the main chat of journey-jolt is the reference).
  - Claude (`scenario-chat-v4` since T7.17, `packages/ai`; v1 had `calculate_scenario` and drafts with buttons; v2 created the scenario at once, with no question; v3 asked the questions as text) runs the chat with six tools (the sixth, `ask_person`, is in T7.17): `find_events` (the active events), `draft_scenarios` (the rule drafter of the engine; the drafts are for Claude only), `create_scenario` (the engine checks the spec, calculates it at once and stores the run in `sim_run`: version 1 of a new scenario), `update_scenario` (only the changed fields; the server applies them to the current spec with `applyScenarioChanges`, and the engine checks and calculates it again at once: the next version) and `get_scenario_details` (cost items, actions, grid facts, assumptions and limits of the current version, for a question). The engine calculates every number: Claude does no arithmetic and copies the numbers of the tool results.
  - `POST /api/scenario-chat` streams JSON lines (text, tool steps with the tool name, each new version of the scenario with its input rows from the engine check, end status). The browser keeps the history and the id and version of the generated scenario, and sends them back with each message (`currentRunId`, `currentVersion`); the server reads the spec from `sim_run`. With the field `chat` (the chat id and the message as the log shows it), the route copies the lines of the answer and stores the turn in `scenario_chat` at its end, also when the stream stops (Stop, or the page closed).
  - Settings: `LLM_MODEL_SCENARIO`, `LLM_EFFORT_SCENARIO`. The chat has no daily token budget (user decision, 2026-12-10; `LLM_DAILY_TOKEN_BUDGET_SCENARIO` is removed): `llm_usage` still counts its tokens under the task `scenario-chat`, and the spend limit of the Anthropic Console is its only limit. With no `ANTHROPIC_API_KEY` the page says that the chat is off.
  - Step 1, the full-page chat (user request, 2026-12-10; `components/scenario-builder/scenario-studio.tsx`, `composer.tsx`): the page starts with only the title "Create your own scenarios" and one plain text box, one line high, in the centre. The first message moves the box to the bottom and the page becomes a chat: the messages in one column, the box fixed at the bottom with the model-output note. A calculated run shows in the chat as its title and the headline of the engine result, labelled model output; there is no result view yet. The page has no footer and no padding (route group `app/(focus)/`). `?event=` still works (a note below the box). The saved-scenario list with its search is removed (the search of `GET /api/scenarios/runs?q=&limit=` stays in the API), and so is "New scenario". The page of T7.13 did not change.
  - Step 2, the generated scenario (user request, 2026-12-10; the right column of a Claude project page is the reference; `scenario-panel.tsx`, `layout.ts`): the first message moves the box to the bottom left (FLIP, translate only: the chat column has the same width at the start and in the chat), and a column slides in at the right (300 ms, `--ease-out-strong`, 100 ms after the box starts). At its top, the generated scenario: title, the headline of the engine, the version, and "Run in map" (`/monitoring/live-grid-map?scenario=<runId>`, the pipeline of T7.15; off while a version calculates, and for a result with no load flow and no sites). Below it, the details in sections that open: inputs (with sources), grid impact, cost for Elia (cost items with formula and source, delay cost), actions, assumptions and limits. The chat shows no details: Claude's text and one line for each tool step. A new version fades in the card and the values of the sections; an open section stays open. Below 56rem of page width there is one column, and the scenario opens in a sheet from the bottom. A run from the chat has no story, so the map shows it with no posts.
  - Step 3, motion of the chat (user request, 2026-12-10; `reveal-text.tsx`, `thinking.tsx`, the utility `text-shimmer` in `globals.css`): Claude's text comes in word by word. The API sends the text in bursts, so the reveal runs at a steady pace (40 words/s) and catches up with a burst (a burst of 80 words takes about 0.5 s); each new word fades in from a 2 px blur (300 ms). An incomplete last word waits for its end, or 300 ms. While Claude thinks, a muted "Thinking…" line with a moving band shows below the answer, out of the flow (no jump of the text): at once before the first word and after a finished tool call, and after 700 ms when the text stops (Claude writes a tool call). A running tool call shows its label with the same band, and its finished line fades in. The panel uses the same line ("Claude drafts the scenario", "Calculating version N"). The Send and Stop icons fade in when they change. With reduced motion the text comes as it arrives, the words only fade, and the band is still.
  - Step 4, a page for each chat (user request, 2026-12-10; `[chatId]/page.tsx`, `new/page.tsx`, `chat-replay.ts`, `lib/server/scenario-chats.ts`, table `scenario_chat`, migration `0006`): each chat has the address `/operations/scenarios/<chatId>` (`/operations/scenario-builder/<chatId>` until step 5). The start page has a new id for each visit; the first message puts the address of the chat in the address bar with `history.replaceState`, so the box move and the stream go on. The chat route stores each turn at its end (the message and the lines of the answer, with the pieces of text joined); the chat page builds the log, the scenarios with their numbers, the history for Claude and the open questions again with the same pure functions as the live stream, so the next message can answer the questions. A turn that stopped shows "You stopped this answer". "Make scenarios" on an event goes to `new/?event=<id>`, which redirects to a new chat id; that page has the first message in the log at once and sends it (one time). Back and Forward keep the state of the chat (Next.js Activity); the sidebar link opens a new chat; the breadcrumb shows "Chat" for the id. Below the box of the start page, a separator line and the plain list "Scenario history" (`recent-chats.tsx`, user request of 2026-12-10): the 5 newest chats, each with the event headline or the first message, "From an event", the count of created scenarios and the age (from the browser clock, `useMinute`); a line opens its chat. The list is in the space below the box, so the box keeps its place. "See full history" (user request, 2026-12-10) opens a dialog (`history-dialog.tsx`, `components/ui/dialog.tsx` on Base UI) with a search box and all chats (`GET /api/scenario-chats`, at most 300, read when the dialog opens); the search filters the titles in the browser (every word must be in the title), Enter opens the first match, and the dialog shows loading, empty, no-match and error states. Browser test on 2026-12-10: the address after the first message, reload, Back with and without a reload, a second turn, the sidebar link, "Make scenarios" two times (two chats), the question form after a reload and an answer to it in words (no HTTP 400), and a stopped turn.
  - Step 5, the page takes the place of T7.13 (user request, 2026-12-10): the page `/operations/scenarios` of T7.13 and its sidebar item are removed, with `components/scenarios/scenario-builder.tsx` and the parts of the result view that only it used (`ScenarioResult`; the panel keeps `Fact`, `CostItems` and `Actions`). The Scenario Builder moves from `/operations/scenario-builder` to `/operations/scenarios` (`app/(focus)/operations/scenarios/`: the start page, `<chatId>` and `new/`). The sidebar has one item "Scenarios" in Operations, the tab title is "Scenarios", and the breadcrumb is Elia Group > Operations > Scenarios (> Chat). `next.config.ts` redirects `/scenario-builder` and `/operations/scenario-builder/...` to the new path, so an old chat link opens its chat. With no `ANTHROPIC_API_KEY` no page calculates a scenario now (the old page used the rule drafts): `POST /api/scenarios/draft`, `/followup`, `/run` and `GET /api/scenarios/runs` stay, but no page uses them. Browser test on 2026-12-10 (the chat route blocked, so nothing went to Claude): the page, the sidebar, the breadcrumb, the three redirects, an old chat link, "Make scenarios" and the old `new/` link, the address after the first message, the history list and the dialog.
  - Step 6, a dialog for each part of the details (user request, 2026-12-10; `scenario-panel.tsx`): the sections that opened in the column (step 2) are rows that each open their own dialog: inputs, grid impact, cost for Elia, market model (a wider dialog, for its table), actions, assumptions and limits. The dialog shows the name of the part, the scenario (number, title, version) and the note that the numbers are model output. So the column keeps its height, the scenario card stays in view and the column does not scroll: it scrolls only in a window below about 670 px (one scenario) or 770 px (three scenarios), so that no row is out of reach. Below 56rem the rows are in the sheet, and a row opens its dialog over the sheet. The rows are 40 px high (48 px before). An open dialog stays open when a new version comes, and shows the new version.
  - Delete (user request, 2026-12-10; `delete-chat-button.tsx`, `DELETE /api/scenario-chats/<id>`, `deleteScenarioChat` in `lib/server/scenario-chats.ts`): the button "Delete scenario" is at the bottom of the right column, in its full width, level with the box of the chat (below 56rem at the bottom of the scenario sheet); it has no fill and red text, with a tint only on hover (user request, 2026-12-10). It opens a dialog that says what goes away, and only "Delete" in the dialog deletes: the chat, and the engine runs that only this chat has (each version of a scenario is a run of `sim_run`), with their market model runs (kind `grid_zonal`) and their PDF reports (cascade). A run that another chat also shows stays, because two chats that make the same scenario share one stored run. Then the page goes to the start page, and the history, the scenario picker of the map and the line "Scenarios" of an event show the runs no more. The button is off while Claude answers. The call is safe to run two times. Browser test on 2026-12-10 with two test chats (one with shared runs, one with a run of its own).
- [ ] **T7.15** (P1) **Live map: scenarios from the database.** Owner: qaramanis (Claude) · Needs: T7.13, T7.14 · Done: the scenario picker, the engine numbers on the map, and the link "Run in map" on each result; browser test on 2026-12-10. The three demo stories with their synthetic posts and their timeline are removed (user request, 2026-12-10): the map plays only stored engine runs, and the picker lists only the runs that the map can draw; browser test on 2026-12-10. The simulation designed again from zero as a playback with chapters (`map-scenario-v4`, user request of 2026-12-10), with the engine endpoint `POST /v1/scenario/flows` (`flow-field-v1`, `engine-0.9.0`); engine tests (157 passed) and browser test on 2026-12-10 (generation trip with frequency and market model, substation outage, line in the 50Hertz area, large load, price shock; keyboard, drag, phone width). Open: the user agrees the form; a test runner for `apps/web` (the view model `scenario-model.ts` has no unit test).
  - `map-scenario-v4` (user request, 2026-12-10: "an animated simulation on the map which is useful for a security risk analyst at Elia Group"). Decisions of the user: the engine gets a new endpoint for the flow of every line; the hours of the market model are the last step before the result; the actions are a list, with no button to choose one. The simulation is a playback on one clock (`playback.ts`) with chapters in the order of the real time scales (`scenario-model.ts`): before (the base case), event (the asset fails), first 15 minutes (the frequency curve `freq-timeline-v1`, only when the run has one), new flows (the risk case of the load flow), the hours of the scenario (the zonal market model, only when it is stored), result. A person can pause, go back, drag the playhead and change the speed (Space, the arrow keys, Home and End).
  - The map (`scenario-layers.tsx`) draws the grid model of the engine (`GET /api/grid/model`, the GridKit extract, each line with the Elia Group rule of the map) with the flow field of the run (`GET /api/map/scenarios/<runId>/flows`: the first request asks the engine and stores the answer in `sim_run`, kind `scenario_flows`). So a scenario in the 50Hertz area now shows its lines: before, the map styled only the Belgian lines. The lines of the story have white dashes that move in the direction of the flow; the state of a line (out, above its rating, to watch, reduced rating) comes from the engine; a substation out of service, a substation cut off and a plant that changes output have their marks; the market chapter has one violet link for each border with the price of each zone. A click on a line, a substation or a plant of the simulation opens its panel with the baseline and the risk case.
  - The timeline (`scenario-timeline.tsx`) says what the map shows in one or two sentences that code writes from the engine numbers. The panel (`scenario-panel.tsx`, in place of `intervention-drawer.tsx`) gives the facts of the chapter as rows, the frequency curve and the hourly price (`scenario-charts.tsx`, plain SVG with a cursor at the playhead), and in the last chapter the stored result, the ranked actions and the PDF report. The stages SIGNALS, ESCALATION and ACTION and the button "Set action" are removed: they had no data, and the engine does not calculate the grid after an action.
  - A run of an older engine: the flow field is calculated with the engine of today from the stored request, so a count can differ from the stored run (the physics of the load flow changed in `engine-0.6.0` and `engine-0.8.0`). The panel says which engine made the lines, and the result chapter shows the stored run with a note. Without a flow field (the engine is down, a type with no load flow) the map draws the lines of the stored run only.
  - The three demo scenarios of the map (Drogenbos attack, Nemo Link subsea, winter icing at Doel; the map demo of Muhammad) are removed (user request, 2026-12-10): the table `scenario_story` (migration `0010_drop_scenario_story`, which also deletes their three engine runs), the seed `packages/db/src/seeds/scenario-stories.ts` and `.json` (182 synthetic posts), the story schemas of `packages/shared`, the layer of posts on the map, the timeline scrubber (`simulation-timeline.tsx`) and the posts in the scenario panel. A run is the only thing that the map plays, and the place of a run comes from the engine result.
  - The engine gives every number on the map (user decision, 2026-12-10): the lines out, the new overloads, the stressed lines (80 % or more in the risk case), the load cut off, the cost for Elia and the ranked actions (`actions-v1`). The hand-written numbers are gone: the frequency, the VoLL per hour, the options A/B/C and their values after the action, the SCADA posts and the line loadings of the Grid Balancer. The engine does not calculate the grid after an action, so the simulation has no stage for a chosen action (`map-scenario-v4`).
  - The picker (`components/map/scenario-picker.tsx`, with the searchable combobox of demetra in `components/ui/combobox.tsx`) lists the newest engine runs that the map can draw: a run with no load flow and no sites (a price shock, a project delay) is not in the list (user request, 2026-12-10). The newest run is the default. Routes: `GET /api/map/scenarios`, `GET /api/map/scenarios/<runId>`. `/monitoring/live-grid-map?scenario=<runId>` opens and plays a run. The map view of a run is `map-scenario-v4` (`components/map/scenario-model.ts`, see the bullets above; `attack-simulation.ts` of v3 is removed).
  - The Grid Balancer page (`/operations/grid-balancer`) is removed (user request, 2026-12-10), with `components/balancer/`, its sidebar item and its sidebar mark (91% / ACT / SAFE). `/operations`, `/balancer` and `/operations/grid-balancer` go to the live map now. Its numbers stay in the data of a map scenario (`load_flow` of the run and its flow field, `components/map/scenario-model.ts`), and the simulation panel of the map shows them: the lines above their rating and the lines to watch with their loading (% of the rating), the load cut off, the cost for Elia and the ranked actions. The user can want the peak line loading on another page later (not decided). The table of all Elia lines with their engine loading is gone; the Scenario Builder shows the largest changes of line loading of a run.
- [ ] **T7.16** (P1) **`/monitoring/signals`: one Signals page.** Owner: qaramanis (Claude) · Needs: T7.1, T7.2 · Done: step 1 (user request, 2026-12-10): the demo scenarios, the simulation controls, the source tiles and the synthetic posts are removed from the page, and the page is a table of all fetched items; browser test on 2026-12-10. The rows designed again and a filter bar above the table (user request, 2026-12-10); browser test on 2026-12-10. Open: step 2, the events page goes into this page (the user decides the form).
  - The table shows each article that a source gave, before the pipeline filters it, newest first (publication time, else fetch time), with one row for each UTC day: the time, the title with its link (with the outlet and the language below it), the result of the pre-filter with its rule, the source with its tier, and the fetch time. Each cell has one main line and at most one small line below it. Only the title, the link and the outlet: the article text stays internal (CLAUDE.md §8).
  - Filters above the table and outside it (user request, 2026-12-10): a switch for the result of the pre-filter (all items, passed, skipped), and selects for the rule, the language, the tier and the source (`GET /api/articles?result=&rule=&language=&tier=&sourceId=`). The filters add up. A filter that the next choice makes impossible is removed (a pass rule after "Skipped", a source of another tier). The sentence above gives the count that matches.
  - Pages of 25, 50 or 100 rows, with first, previous, next and last page. The server render gives the first page; the browser asks `GET /api/articles?page=&pageSize=` for the others (Zod DTO `articleListResponseSchema`), keeps the last page on screen while the next one loads, and loads the next page when the pointer comes to its button.
- [ ] **T7.17** (P1) **From an event to many scenarios.** Owner: qaramanis (Claude) · Needs: T7.2, T7.14 · Done: the flow of the user (2026-12-10; the flow chart is the whiteboard "GRIDEYE: event to scenarios user flow"); live test on 2026-12-10 (API and browser: a question first, then two scenarios of one event, a change of the first one, the protest example of the user); the questions as a form with steps (`scenario-chat-v4`, user request of 2026-12-10: the asset first, then how much of it), API and browser test on 2026-12-10. Open: the user agrees the form; a plant at part of its output in % (the engine has no input for it: a plant derate, `scenario-spec-v4`, needs the engine owner); where the merged Signals page (T7.16 step 2) puts the line "Scenarios".
  - Each event has the fact "Scenarios": the link "Make scenarios" (`/operations/scenarios/new?event=<id>`: a new chat page that sends the first message at once, T7.14 step 4) and the three newest scenarios made from the event (stored runs that name it), each a link to the live map. `GET /api/events` gives `scenarios` and `scenarioCount` for each event.
  - `scenario-chat-v3`: after `draft_scenarios`, Claude names the assets near the place that could be hit (from the engine context only, never "it was hit") and asks for the numbers, each with its default: what fails (all of it, or a part: a line rating in %, the MW that a plant loses), for how long, in which conditions. It creates a scenario only after the answer, or when the message already gives the numbers or asks for the defaults. A typed what-if at a place with no event ("a protest happens in Brussels"): Claude gives the place with its coordinates (CLAUDE.md §6), code checks that the point is in the area of the grid model, and the engine finds the assets near it. A part of one plant is a generation trip of the MW that the person gives, in the country of the plant: the engine takes the MW off the whole country.
  - `scenario-chat-v4` (user request, 2026-12-10): Claude asks with the tool `ask_person`, not in its text. The server checks the questions (Zod `scenarioQuestionsSchema`), sends them to the page (a `questions` line of the stream) and ends the turn with the status `asked`; the page shows them as a form with steps in place of the text box (`question-form.tsx`, the question form of the Claude app is the reference), and the next message carries the answers (`reply`), which the server checks and gives to Claude as the result of the call. The steps: which asset (the assets near the place from the engine context, with an intro above the form), how much of it fails (a step with `showIf`, only for the chosen asset: a line in % of its rating lost, a plant in MW that the person types; a substation has none), how long, which conditions. Each step has the default selected, "Something else" for an answer in words, and keys 1 to 9. The close button gives the text box back for an answer in words.
  - One chat keeps many scenarios: `create_scenario` adds one, `update_scenario` changes the current one. From the second scenario on, a list above the panel chooses the current one (`scenario-list.tsx`), and the server tells Claude which one is current (a `<current_scenario>` tag in the user message).

- [ ] **T7.18** (P1) **PDF report of a scenario [scenario-report-v1].** Owner: qaramanis (Claude) · Needs: T7.14 · Done: the report endpoint of the engine (`POST /v1/report/scenario`, `engine-0.5.0`, port of the incident report of the reference app: `sop-v1`, `affected-v1`, fpdf2), the table `scenario_report` (migration 0007), the texts of Claude (`report-text-v1`, numbers and source IDs checked by code), the routes and the button "PDF report" / "Open report" in the scenario column; engine tests, vitest, live test (one run with an event, one without) and browser test on 2026-12-10. Open: the user agrees the form; the language of the report (EN only).
  - User request of 2026-12-10: a report like the sample alert PDF for each scenario, made once, stored, and available in each chat that shows the run. The mixed generator: the engine builds every section and number and draws the PDF; Claude writes only the two texts of "State and situation". The PDF stays in Postgres (no bucket: about 50 KB each). See `docs/SCENARIO_REPORTS.md`.

## WS8 — Demo and quality

- [ ] **T8.1** (P0) **Snapshot and replay.** Owner: _ · Needs: G3
  - `pnpm demo:snapshot` exports a good database state into `data/snapshots/`. `pnpm demo:load` loads it.
  - `REPLAY_MODE=true` stops all live fetches.
  - Done when: gate G5.
- [ ] **T8.2** (P0) **Demo script.** Owner: _ · Needs: G3
  - The order: brief → alert on a phone → open case → demonstration agenda → project risk → impact in € → recommended action.
  - Record the timing of each step.
- [ ] **T8.3** (P0) **README.** Owner: _
  - Quick start, architecture picture, sources and licences, limits.
- [ ] **T8.4** (P1) **Eval report.** Owner: _ · Needs: T2.9
  - The classification and dedupe scores in the README and the deck.
- [ ] **T8.5** (P2) **Backtest.** Owner: _ · Needs: T4.2
  - Use known delays with public dates (for example SuedOstLink): did the risk index rise before each delay was announced?
- [ ] **T8.6** (P0) **Deck and video input.** Owner: _ · Needs: T8.2
  - Screenshots, a short architecture slide, and the numbers with their sources.

## WS9 — Live demo POC (after the hackathon, P2)

No backups and no new domain. Use one EU server (4 vCPU, 8 GB RAM; for example Hetzner CX33 or OVHcloud VPS-2) and a subdomain of a site that you control.

- [ ] **T9.1** (P2) **Production override.** Owner: _
  - `compose.prod.yaml`: images from GHCR, `restart: unless-stopped`.
  - Only the proxy exposes ports (80, 443). No dev ports.
- [ ] **T9.2** (P2) **Subdomain and HTTPS.** Owner: _
  - A DNS `A` record from the subdomain to the server IP.
  - Caddy in front of `web`, with an automatic Let's Encrypt certificate.
- [ ] **T9.3** (P2) **Access control.** Owner: _
  - Basic authentication at Caddy, or a simple login.
  - Protect `/admin` and Bull Board too.
- [ ] **T9.4** (P2) **Image delivery.** Owner: _
  - GitHub Actions builds the images and pushes them to GHCR.
  - The server runs `docker compose pull && docker compose up -d`.
- [ ] **T9.5** (P2) **Spend limits.** Owner: _
  - Daily token budgets (T2.11) set for the live server.
  - A monthly spend limit in the Anthropic Console.
- [ ] **T9.6** (P2) **Licence check.** Owner: _
  - Replace or label the non-commercial sources.
  - Show the GDELT and ODbL attributions.

## WS10 — Non-technical tasks (research, language, test, pitch)

These tasks need no code and no git. A person with a web browser and a spreadsheet can do them. Most of them have no `Needs` field, so they can start now.

How to work on these tasks:

1. Write your name in the task's `Owner` field, or ask a developer to do it.
2. Put the result in a shared spreadsheet. Use one tab for each task, and use the task ID as the tab name (for example `T10.1`).
3. The `For` field gives the technical tasks that use the result. When the tab is ready, tell the owners of these tasks. They import the tab and tick this task.

Rules for each row:

- Use public sources only. Put a source link on each row.
- Add no personal data: no names of people, no private addresses, no usernames.
- Write each value as the source gives it, with its unit and year. If you are not sure, write "unsure" and a note. Do not guess.
- Never put a token or a password in the spreadsheet, in a chat or in git. Give it directly to the developer.

- [ ] **T10.1** (P0) **Source check.** Owner: _ · For: T1.1, T1.5–T1.7, T3.3 · Target: Wed night
  - For each source in CLAUDE.md §8, in T1.5–T1.7, and for netzausbau.de: find the feed or API, the licence and the terms.
  - Open `<site>/robots.txt` in the browser, and write if it permits or blocks the pages that we need. A developer can help with this column.
  - Columns: name, kind (rss, api, html, gdelt), home URL, feed or API URL, licence, terms URL, robots.txt decision (allowed, blocked, no file), tier (1 official, 2 established media and trade press, 3 other), decision (enable, or gap with a reason), date of the check.
  - Our rule: a source whose terms nobody checked stays `enabled = false`. Gate G2 needs at least 5 sources that work.
  - Done when: each source has a decision.
- [ ] **T10.2** (P0) **Sites.** Owner: _ · For: T3.1, T0.7 · Target: Wed night
  - Elia HQ (Brussels), 50Hertz HQ (Berlin), the Gezelle substation and other key public substations.
  - Take each address from the official site. Find the coordinates on a map, and make sure that the point is on the correct building.
  - Columns: name, kind (HQ, substation), address, latitude, longitude, source URL, map link.
  - Done when: each site has coordinates and a source.
- [ ] **T10.3** (P0) **Project facts.** Owner: _ · For: T3.2, T3.3 · Target: Wed night
  - First the 6 tracked projects: Princess Elisabeth Island, Ventilus, Boucle du Hainaut, Nautilus, TritonLink, SuedOstLink. Then the 50Hertz projects on netzausbau.de, after T10.1 checks its terms.
  - A developer can give you the troullos project data as a start.
  - Columns: name, aliases (EN, NL, FR, DE and short names), TSO, type (line, cable, interconnector, substation, island), voltage (kV), status, permit stage, legal stage, planned commissioning date, end points or corridor (place names), precision note, source URL.
  - Write the permit stage and the legal stage in separate columns, in the words of the source. A draft is not a consultation, and an adopted law is not yet in force.
  - Done when: each of the 6 projects has a value and a source in each column.
- [ ] **T10.4** (P0) **Channels.** Owner: _ · For: T3.4 · Target: Thu morning
  - What each project depends on: suppliers (public names of cable and transformer makers), commodities (copper, aluminium, steel, gas), technologies (HVDC, offshore, GIS), routes (North Sea, Baltic Sea), regulations (EU and national), threat types (sabotage, drones, cyber, protests).
  - Columns: kind, name, why it is important, projects that depend on it, source URL.
  - Done when: each tracked project has at least 4 channels.
- [ ] **T10.5** (P0) **Keyword lists and case indicators.** Owner: _ · For: T2.0, T6.3 · Target: Thu morning
  - Keywords: for each risk category of `taxonomy-v1` (a developer gives you the list), 10 to 20 words or short phrases in each of EN, NL, FR and DE. Example for arson: "arson", "brandstichting", "incendie criminel", "Brandanschlag".
  - Columns: category, language, keyword, an example headline with its link.
  - Anchor texts: one short text (1 or 2 sentences, in English) that describes each category.
  - Case indicators for the 4 starter cases (Ventilus, Boucle du Hainaut, attacks on grid assets in Germany, drones near Belgian energy sites): keywords, organizations, places and projects.
  - Done when: each category has keywords in the 4 languages and an anchor text, and each starter case has indicators.
- [ ] **T10.6** (P0) **Sample and check sets.** Owner: _ · For: T2.0, T2.2 · Target: Thu morning
  - Sample set: 20 recent real articles, 5 in each of EN, NL, FR and DE, about the grid, energy projects, protests or security in BE or DE. T2.2 uses them for its "Done when" check.
  - Columns: link, title, outlet, language, date, relevance to Elia Group (0 = not relevant, 3 = directly about an Elia Group project, site or asset), reason.
  - Check set (when T2.0 runs): a developer gives you 30 skipped articles. Mark each one that is relevant to Elia Group, with a reason.
  - Done when: the sample set has 20 rows, and each row of the check set has a mark.
- [ ] **T10.7** (P1) **Labelled articles for the eval suite.** Owner: _ · For: T2.9, T8.4 · Target: Thu midday
  - 40 articles, 10 in each language. Include articles that are not relevant, so that the test is fair.
  - Columns: link, title, outlet, language, relevance (0–3), risk categories, reason.
  - 20 duplicate pairs: 2 links for each pair, and "same story" yes or no. Include pairs that look alike but tell different stories.
  - If there is time, a second person labels 10 of the articles again. Write down where the two people do not agree.
  - Done when: all 40 articles and 20 pairs have labels.
- [ ] **T10.8** (P1) **Values with sources.** Owner: _ · For: D4, T5.1–T5.4 · Target: Thu midday
  - Work with Narmin and Muhammad. Find:
    - the VoLL (value of lost load) for Germany from an official source (D4);
    - the budget (CAPEX) of each tracked project;
    - the first planned date and the current planned date of each tracked project;
    - typical durations of the permit stages in BE and DE.
  - Columns: value, unit, year, what it measures, source URL, page or quote.
  - Done when: each value has a source, or a note that says that no public source was found.
- [ ] **T10.9** (P1) **Recommended-action templates.** Owner: _ · For: T4.5 · Target: Thu midday
  - For each risk category and alert type: the owning Elia team (public team or department names only), the time horizon (hours, days or weeks) and the action text.
  - Write two texts for each action: one for a verified event and one for an unverified event. For an unverified event, action 1 is "verify first", and the other actions read "prepare, do not execute".
  - Columns: risk category, alert type, owning team, horizon, action (verified), action (unverified), source of the team name.
  - Done when: each risk category has at least one action.
- [ ] **T10.10** (P0) **Alert bot account and demo phone.** Owner: _ · For: T6.2 · Needs: D1 · Target: Thu midday · Done: the Slack webhook is in the `.env` of the demo machine, and Slack accepted a test message (2026-12-10). Open: the demo phone.
  - For Slack (D1): make a Slack app in a workspace that the team controls, turn on Incoming Webhooks, and add a webhook for the demo channel.
  - For Microsoft Teams (second channel): in the demo channel, select More options (...) > Workflows > "Send webhook alerts to a channel", save, and copy the webhook link.
  - Give the webhook URLs directly to the owner of T6.2. Never put them in the spreadsheet, in a chat or in git.
  - Prepare the demo phone: the Slack app, notifications on for all messages of the demo channel, sound on, the channel starred.
  - Done when: the demo phone gets a test message from the bot.
- [ ] **T10.11** (P1) **Translation review.** Owner: _ · For: T6.1, T7.3 · Needs: T6.1 · Target: Thu afternoon
  - A native or fluent speaker reads one real brief and the UI labels in NL, FR and DE.
  - Columns: language, page, current text, correct text, reason.
  - Done when: one person checked each language one time.
- [ ] **T10.12** (P1) **UI texts.** Owner: _ · For: T4.2, T7.1, T7.3–T7.7 · Target: Thu afternoon
  - A short definition and a unit for each metric: risk index, delay range (P10, P50, P90), NPV, BCR, distance, relevance.
  - The risk-index note: "a weighted signal score, not a probability".
  - The meaning of each evidence status (confirmed, corroborated, unverified, disputed) and of each brief label (confirmed, reported, unconfirmed).
  - The meaning of each `data_origin` label (live, reference, model, synthetic).
  - The disclaimer: GRIDEYE does not replace operational grid-control or emergency systems.
  - The texts for the empty states, for example "No alerts in the last 24 hours".
  - Done when: each metric and each label in the app has a text.
- [ ] **T10.13** (P0) **Licence notes.** Owner: _ · For: T3.8, T8.3, T9.6 · Target: Thu afternoon
  - Start from the T10.1 tab.
  - Columns: source or data file, licence, attribution text, commercial use (yes, no or unclear), link to the licence.
  - Done when: each source and each file in `data/reference/` has a row.
- [ ] **T10.14** (P1) **User test.** Owner: _ · For: WS7 · Needs: G3 · Target: Thu afternoon
  - Use the app as a security analyst does. Open each page and use each button.
  - Check: the loading, empty and error states; the **UNVERIFIED** labels; the `data_origin` labels; that the source links open; that each number has a unit.
  - Columns: page, steps, what you expected, what happened, screenshot, severity (blocks the demo, looks bad, small).
  - Done when: one person tested each page one time, and the developers have the bug list.
- [ ] **T10.15** (P2) **Backtest timeline.** Owner: _ · For: T8.5
  - For each tracked project with a known delay (SuedOstLink first): the first planned date, the new date, the date of the announcement, and the source.
  - Also the earlier news that showed signs of the delay: date, outlet, link.
  - Done when: at least 2 projects have a full timeline.
- [ ] **T10.16** (P0) **Demo script and rehearsal.** Owner: _ · For: T8.2 · Target: Thu night
  - Write the story now, in the T8.2 order: brief → alert on a phone → open case → demonstration agenda → project risk → impact in € → recommended action.
  - For each step: what the presenter says (2 or 3 sentences), what the screen shows, and the target time.
  - After G3: rehearse 2 times with the app. Record the real time of each step.
  - Done when: one rehearsal runs from start to end inside the time limit of the event.
- [ ] **T10.17** (P0) **Deck, video and jury questions.** Owner: _ · For: T8.6 · Target: Fri 09:00
  - Deck outline: the problem, the 4 use cases, how it works (one architecture slide), impact in €, sources and limits, the team.
  - Video: a storyboard and the voice-over text, from the demo script (T10.16).
  - Screenshots after G4.
  - Jury questions: a list of likely questions with short answers, for example about sources and licences, accuracy, cost, privacy, and which data is real and which is model output.
  - Done when: the team submits the deck and the video before Friday 09:00.
