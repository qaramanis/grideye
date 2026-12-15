// GRIDEYE schema v1 (CLAUDE.md §5). This file is the only schema owner: change it, then run
// `pnpm --filter @grideye/db generate` and review the new migration.
// Geometries are PostGIS in SRID 4326. Vectors are voyage-4-nano at 1024 dimensions; each vector
// column has an `embedding_model` column next to it (never mix two models in one column).
import {
  DATA_ORIGINS,
  EMBEDDING_DIMENSIONS,
  EVENT_STATUSES,
  EVIDENCE_STATUSES,
  LANGUAGES,
  LEGAL_STAGES,
  NOTIFY_MODES,
  PERMIT_STAGES,
  SOURCE_KINDS,
  type SourceConfig,
} from "@grideye/shared";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { bytea, geometry, timestamps } from "./columns";

// ─── Enums ──────────────────────────────────────────────────────────────────────────────────────

export const dataOrigin = pgEnum("data_origin", DATA_ORIGINS);
export const evidenceStatus = pgEnum("evidence_status", EVIDENCE_STATUSES);
export const eventStatus = pgEnum("event_status", EVENT_STATUSES);
export const permitStage = pgEnum("permit_stage", PERMIT_STAGES);
export const legalStage = pgEnum("legal_stage", LEGAL_STAGES);
export const sourceKind = pgEnum("source_kind", SOURCE_KINDS);
export const notifyMode = pgEnum("notify_mode", NOTIFY_MODES);
export const language = pgEnum("language", LANGUAGES);
export const robotsDecision = pgEnum("robots_decision", [
  "allowed",
  "disallowed",
  "not_applicable",
  "unchecked",
]);
export const runStatus = pgEnum("run_status", ["running", "succeeded", "failed", "skipped"]);
export const enrichStatus = pgEnum("enrich_status", [
  "pending",
  "skipped",
  "embedded",
  "clustered",
  "classified",
  "failed",
]);
export const locationPrecision = pgEnum("location_precision", [
  "exact",
  "street",
  "city",
  "region",
  "country",
  "unknown",
]);
export const briefStatus = pgEnum("brief_status", ["draft", "ready", "failed"]);
export const notificationStatus = pgEnum("notification_status", [
  "pending",
  "recorded",
  "sent",
  "failed",
]);
export const simStatus = pgEnum("sim_status", ["queued", "running", "succeeded", "failed"]);

// ─── Sources ────────────────────────────────────────────────────────────────────────────────────

export const source = pgTable(
  "source",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Stable slug, for example `gdelt-protests-brussels`. */
    key: text("key").notNull().unique(),
    name: text("name").notNull(),
    kind: sourceKind("kind").notNull(),
    url: text("url").notNull(),
    licence: text("licence"),
    termsUrl: text("terms_url"),
    /** When a person checked the terms. A source with no check stays disabled (CLAUDE.md §8). */
    termsCheckedAt: timestamp("terms_checked_at", { withTimezone: true }),
    robotsDecision: robotsDecision("robots_decision").notNull().default("unchecked"),
    /** 1 official, 2 established media and trade press, 3 aggregator or unknown. */
    tier: smallint("tier").notNull(),
    intervalSeconds: integer("interval_seconds").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    /** Why the source is a gap (HTTP 403, needs JavaScript, paywall). Null when it is not a gap. */
    gapReason: text("gap_reason"),
    notes: text("notes"),
    /** Which adapter reads the source, and its settings (`sourceConfigSchema` in packages/shared). */
    config: jsonb("config").$type<SourceConfig>().notNull().default({ adapter: "none" }),
    ...timestamps,
  },
  (t) => [
    check("source_tier_check", sql`${t.tier} between 1 and 3`),
    check("source_interval_check", sql`${t.intervalSeconds} > 0`),
  ],
);

export const ingestRun = pgTable(
  "ingest_run",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => source.id, { onDelete: "cascade" }),
    jobId: text("job_id"),
    status: runStatus("status").notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    httpStatus: smallint("http_status"),
    itemsFound: integer("items_found").notNull().default(0),
    itemsNew: integer("items_new").notNull().default(0),
    itemsChanged: integer("items_changed").notNull().default(0),
    error: text("error"),
  },
  (t) => [index("ingest_run_source_started_idx").on(t.sourceId, t.startedAt)],
);

export const rawPayload = pgTable(
  "raw_payload",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => source.id, { onDelete: "cascade" }),
    ingestRunId: uuid("ingest_run_id").references(() => ingestRun.id, { onDelete: "set null" }),
    url: text("url").notNull(),
    contentHash: text("content_hash").notNull(),
    contentType: text("content_type"),
    /** gzip-compressed response body. */
    body: bytea("body").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    /** Article text has a retention limit (RAW_RETENTION_DAYS). Null: no limit (open data). */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (t) => [
    unique("raw_payload_source_hash_uq").on(t.sourceId, t.contentHash),
    index("raw_payload_expires_idx").on(t.expiresAt),
  ],
);

// ─── News ───────────────────────────────────────────────────────────────────────────────────────

export const article = pgTable(
  "article",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => source.id, { onDelete: "cascade" }),
    canonicalUrl: text("canonical_url").notNull().unique(),
    url: text("url").notNull(),
    outlet: text("outlet"),
    contentHash: text("content_hash").notNull(),
    language: text("language"),
    title: text("title").notNull(),
    /** Our own summary. The UI shows only the title, the link, the outlet and this summary. */
    summary: text("summary"),
    /** Full text: internal, for analysis only. Deleted after RAW_RETENTION_DAYS (CLAUDE.md §8). */
    body: text("body"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    enrichStatus: enrichStatus("enrich_status").notNull().default("pending"),
    skipReason: text("skip_reason"),
    /**
     * What the rule pre-filter found: categories with the matched words, grid words, tracked names,
     * places, anchor similarity and the rule that decided. The reason of a pass or a skip.
     */
    signals: jsonb("signals"),
    /** prefilter-v1 */
    prefilterVersion: text("prefilter_version"),
    /** Set when the MinHash check finds that this article is a syndicated copy of another. */
    syndicatedFromId: uuid("syndicated_from_id"),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    embeddingModel: text("embedding_model"),
    dataOrigin: dataOrigin("data_origin").notNull().default("live"),
    ...timestamps,
  },
  (t) => [
    index("article_published_idx").on(t.publishedAt),
    index("article_enrich_status_idx").on(t.enrichStatus),
    index("article_content_hash_idx").on(t.contentHash),
    index("article_embedding_hnsw_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
  ],
);

export const llmResult = pgTable(
  "llm_result",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    inputHash: text("input_hash").notNull(),
    task: text("task").notNull(),
    promptVersion: text("prompt_version").notNull(),
    model: text("model").notNull(),
    output: jsonb("output").notNull(),
    stopReason: text("stop_reason"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("llm_result_cache_key_uq").on(t.inputHash, t.task, t.promptVersion, t.model)],
);

export const llmUsage = pgTable(
  "llm_usage",
  {
    day: date("day").notNull(),
    task: text("task").notNull(),
    model: text("model").notNull(),
    requests: integer("requests").notNull().default(0),
    inputTokens: bigint("input_tokens", { mode: "number" }).notNull().default(0),
    outputTokens: bigint("output_tokens", { mode: "number" }).notNull().default(0),
    cacheReadTokens: bigint("cache_read_tokens", { mode: "number" }).notNull().default(0),
    cacheWriteTokens: bigint("cache_write_tokens", { mode: "number" }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.task, t.model] })],
);

export const event = pgTable(
  "event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Title of the representative article, in its own language. */
    title: text("title").notNull(),
    /** Our own headline in English, at most 12 words, from Claude (classify-v2, merge-v1). */
    headline: text("headline"),
    /** At most 40 words (CLAUDE.md §6). */
    summary: text("summary"),
    /** Life cycle (gate-v1, merge-v1): candidate, active, dismissed or merged. */
    status: eventStatus("status").notNull().default("candidate"),
    /** Why the event has its status: a key of EVENT_STATUS_REASONS. */
    statusReason: text("status_reason"),
    /** gate-v1 */
    gateVersion: text("gate_version"),
    /** EVENT_KINDS key, from Claude. */
    kind: text("kind"),
    /** Set on a `merged` event: the event that now holds its articles. */
    mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => event.id, {
      onDelete: "set null",
    }),
    /** When the merge step compared this event with its neighbours. Null: it waits. */
    mergeCheckedAt: timestamp("merge_checked_at", { withTimezone: true }),
    /** merge-v1, when a merge changed this event. */
    mergeVersion: text("merge_version"),
    evidenceStatus: evidenceStatus("evidence_status").notNull().default("unverified"),
    /** 0–1, from code rules (the LLM does no arithmetic). */
    confidence: real("confidence"),
    /** Why the event has its evidence status and confidence: publishers, best tier, copies that do not count. */
    evidenceExplanation: jsonb("evidence_explanation"),
    /** evidence-v1 */
    evidenceVersion: text("evidence_version"),
    /** taxonomy-v1 keys. */
    categories: text("categories")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** channel keys. */
    channels: text("channels")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** 0–3 relevance to Elia Group, with its reason. */
    relevance: smallint("relevance"),
    relevanceReason: text("relevance_reason"),
    permitStage: permitStage("permit_stage"),
    legalStage: legalStage("legal_stage"),
    securityType: text("security_type"),
    placeName: text("place_name"),
    /** ISO 3166-1 alpha-2. */
    country: text("country"),
    location: geometry("location", { type: "Geometry" }),
    locationPrecision: locationPrecision("location_precision").notNull().default("unknown"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
    articleCount: integer("article_count").notNull().default(0),
    /** Independent sources only: syndicated copies and social posts do not count. */
    sourceCount: integer("source_count").notNull().default(0),
    representativeArticleId: uuid("representative_article_id").references(() => article.id, {
      onDelete: "set null",
    }),
    classifiedAt: timestamp("classified_at", { withTimezone: true }),
    classifyVersion: text("classify_version"),
    /**
     * The full Claude classification after the checks of the code (`classificationSchema` in packages/ai):
     * organizations, project mentions, demonstration announcement and quoted amounts. Null: not classified.
     */
    classification: jsonb("classification"),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    embeddingModel: text("embedding_model"),
    dataOrigin: dataOrigin("data_origin").notNull().default("live"),
    ...timestamps,
  },
  (t) => [
    check("event_relevance_check", sql`${t.relevance} between 0 and 3`),
    check("event_confidence_check", sql`${t.confidence} between 0 and 1`),
    index("event_last_seen_idx").on(t.lastSeenAt),
    index("event_status_idx").on(t.status, t.lastSeenAt),
    index("event_categories_idx").using("gin", t.categories),
    index("event_location_gist_idx").using("gist", t.location),
    index("event_embedding_hnsw_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
  ],
);

export const eventArticle = pgTable(
  "event_article",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    articleId: uuid("article_id")
      .notNull()
      .references(() => article.id, { onDelete: "cascade" }),
    isRepresentative: boolean("is_representative").notNull().default(false),
    /** A syndicated copy never corroborates (CLAUDE.md §11). */
    isSyndicatedCopy: boolean("is_syndicated_copy").notNull().default(false),
    /** cosine similarity to the event when the article joined it. */
    similarity: real("similarity"),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.articleId] }),
    // An article belongs to one event.
    unique("event_article_article_uq").on(t.articleId),
  ],
);

export const entity = pgTable(
  "entity",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** organization, place, project, asset or other. */
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("entity_kind_name_uq").on(t.kind, t.normalizedName)],
);

export const eventEntity = pgTable(
  "event_entity",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entity.id, { onDelete: "cascade" }),
    role: text("role"),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.entityId] }),
    index("event_entity_entity_idx").on(t.entityId),
  ],
);

// ─── Use cases ──────────────────────────────────────────────────────────────────────────────────

export const brief = pgTable(
  "brief",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    date: date("date").notNull(),
    language: language("language").notNull(),
    /** brief-v1 */
    version: text("version").notNull(),
    status: briefStatus("status").notNull().default("draft"),
    content: jsonb("content").notNull(),
    sources: jsonb("sources").notNull().default([]),
    ...timestamps,
  },
  (t) => [unique("brief_date_language_version_uq").on(t.date, t.language, t.version)],
);

/**
 * One alert of the alert bot. Its subject is a news event or a weather forecast item, never both.
 * `alert-v1` (rules heatmap part B): one row for each subject, rules version and level, so a subject
 * alerts again only when its level goes up.
 */
export const alert = pgTable(
  "alert",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The news event, or null for a weather forecast item. */
    eventId: uuid("event_id").references(() => event.id, { onDelete: "cascade" }),
    /** The key of the weather forecast item (`wx-<kind>-<point>-<YYYYMMDD>`): the same in each run. */
    weatherKey: text("weather_key"),
    /** The weather forecast item of the run that made the alert. */
    weatherItemId: uuid("weather_item_id").references((): AnyPgColumn => weatherItem.id, {
      onDelete: "set null",
    }),
    /** alert-v1: the level, 0 Watch, 1 Prepare, 2 Act, 3 Emergency. alert-v0: the action level. */
    severity: smallint("severity").notNull(),
    reason: text("reason").notNull(),
    /** The evidence status of the event. Null for a weather forecast item. */
    evidenceStatus: evidenceStatus("evidence_status"),
    /** alert-v1: the level, the channel, the route and the four inputs with their reasons. */
    explanation: jsonb("explanation"),
    /** alert-v1 */
    rulesVersion: text("rules_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("alert_severity_check", sql`${t.severity} between 0 and 3`),
    check("alert_subject_check", sql`(${t.eventId} is null) <> (${t.weatherKey} is null)`),
    unique("alert_event_rules_level_uq").on(t.eventId, t.rulesVersion, t.severity),
    unique("alert_weather_rules_level_uq").on(t.weatherKey, t.rulesVersion, t.severity),
  ],
);

export const notification = pgTable(
  "notification",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    alertId: uuid("alert_id").references(() => alert.id, { onDelete: "set null" }),
    briefId: uuid("brief_id").references(() => brief.id, { onDelete: "set null" }),
    channel: text("channel").notNull(),
    message: text("message").notNull(),
    mode: notifyMode("mode").notNull(),
    status: notificationStatus("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("notification_created_idx").on(t.createdAt)],
);

// ─── Open data ──────────────────────────────────────────────────────────────────────────────────

export const series = pgTable("series", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  unit: text("unit").notNull(),
  frequency: text("frequency"),
  description: text("description"),
  sourceId: uuid("source_id").references(() => source.id, { onDelete: "set null" }),
  /** The licence note of the data owner, word for word. */
  licenceNote: text("licence_note").notNull(),
  dataOrigin: dataOrigin("data_origin").notNull().default("live"),
  ...timestamps,
});

export const observation = pgTable(
  "observation",
  {
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    ts: timestamp("ts", { withTimezone: true }).notNull(),
    value: doublePrecision("value").notNull(),
    quality: text("quality"),
    rawPayloadId: uuid("raw_payload_id").references(() => rawPayload.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.seriesId, t.ts] })],
);

/**
 * Outages of generation units and grid elements (TASKS.md T3.9). The first rows are two snapshots: the
 * ENTSO-E outages of the GridEye app of troullos (`grid_outages`, DE, FR and NL, 2026-12-10), and the
 * unavailabilities of the Belgian grid elements of Elia Open Data (ods203, 2026-12-09). The seed owns
 * them (`seeds/grid-outages.ts`), with `data_origin` reference. The sources give no coordinates, so
 * `location` comes from the names (`outage-match-v2`): a plant of the map's plant layer, the line
 * between two Elia stations, or the station of a transformer. `location_match` says how, or why there
 * is no place.
 */
export const gridOutage = pgTable(
  "grid_outage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The ENTSO-E document mRID and its time series (`<mRID>:<n>`). */
    key: text("key").notNull().unique(),
    revision: integer("revision").notNull(),
    /** generation or transmission. */
    kind: text("kind").notNull(),
    documentType: text("document_type"),
    /** active or cancelled. */
    status: text("status").notNull(),
    /** planned or forced. */
    outageType: text("outage_type").notNull(),
    /** The bidding zone as an ISO country code (DE, FR, NL), and the other zone of a line. */
    zone: text("zone").notNull(),
    zoneTo: text("zone_to"),
    assetName: text("asset_name").notNull(),
    assetEic: text("asset_eic"),
    psrType: text("psr_type"),
    /** The fuel group of troullos (coal, gas, nuclear, storage_discharge, link, ...). */
    fuel: text("fuel"),
    /** The place text of ENTSO-E: a region, or the two ends of a line. */
    locationText: text("location_text"),
    nominalMw: doublePrecision("nominal_mw"),
    /** The lowest available MW of all periods of the notice. */
    minAvailableMw: doublePrecision("min_available_mw"),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    /** The available MW of each period: `[{ start, end, available_mw }]`. */
    periods: jsonb("periods").notNull(),
    reasonCode: text("reason_code"),
    reasonText: text("reason_text"),
    /** The place on the map (`outage-match-v2`): a point or a line. Null: no match. */
    location: geometry("location", { type: "Geometry" }),
    /** `{ method, matched, rule }`, or `{ method: "none", reason, rule }`. */
    locationMatch: jsonb("location_match").notNull(),
    source: text("source").notNull(),
    /** When the source last changed the row: the age of the data. */
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    /** The licence note of the data owner, word for word. */
    licenceNote: text("licence_note").notNull(),
    dataOrigin: dataOrigin("data_origin").notNull().default("live"),
    ...timestamps,
  },
  (t) => [
    index("grid_outage_window_idx").on(t.startAt, t.endAt),
    index("grid_outage_location_gist_idx").using("gist", t.location),
  ],
);

// ─── Engine ─────────────────────────────────────────────────────────────────────────────────────

export const simRun = pgTable(
  "sim_run",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** delay_estimate, finance_compare, grid_screen, grid_zonal or scenario_run. */
    kind: text("kind").notNull(),
    inputHash: text("input_hash").notNull(),
    inputs: jsonb("inputs").notNull(),
    outputs: jsonb("outputs"),
    engineVersion: text("engine_version").notNull(),
    status: simStatus("status").notNull().default("queued"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [unique("sim_run_kind_input_engine_uq").on(t.kind, t.inputHash, t.engineVersion)],
);

/**
 * One chat of the Scenario Builder (TASKS.md T7.14): the page `/operations/scenarios/<id>`. The
 * chat route adds one item to `turns` at the end of each answer: the message of the person and the
 * event lines of the answer stream (`storedChatTurnSchema` in `@grideye/shared`). The page builds the
 * log, the scenarios and the history for Claude again from these lines. The engine runs of the chat are
 * rows of `sim_run`; a `scenario` line carries a copy of its run. No user accounts in v1.
 */
export const scenarioChat = pgTable(
  "scenario_chat",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The first message, cut to 200 characters. */
    title: text("title").notNull(),
    /** The event that the chat started from ("Make scenarios" on the event). */
    eventId: uuid("event_id").references(() => event.id, { onDelete: "set null" }),
    turns: jsonb("turns")
      .notNull()
      .default(sql`'[]'::jsonb`),
    ...timestamps,
  },
  (t) => [index("scenario_chat_event_idx").on(t.eventId)],
);

/**
 * The PDF report of one scenario run (`scenario-report-v1`, engine `POST /v1/report/scenario`). The
 * engine builds the content and draws the PDF; Claude writes only the two texts of "State and
 * situation" (`report-text-v1`), or the rule texts are used. One report for each run and report
 * version: every chat that shows the run shows the same report. The PDF is about 50 KB, so it stays
 * in Postgres (CLAUDE.md §3: only Postgres and Redis keep state).
 */
export const scenarioReport = pgTable(
  "scenario_report",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    simRunId: uuid("sim_run_id")
      .notNull()
      .references(() => simRun.id, { onDelete: "cascade" }),
    /** `scenario-report-v1`. */
    reportVersion: text("report_version").notNull(),
    /** The ID printed on the report: GE-<year>-S<4 digits>. */
    reportId: text("report_id").notNull(),
    filename: text("filename").notNull(),
    /** The report content that the engine drew the PDF from. */
    content: jsonb("content").notNull(),
    /** Who wrote the texts of "State and situation": `claude` or `rules`. */
    textsBy: text("texts_by").notNull(),
    /** The prompt version and the model of Claude's texts; null for the rule texts. */
    textPromptVersion: text("text_prompt_version"),
    textModel: text("text_model"),
    /** Why the rule texts were used (no API key, budget, a number not in the facts, ...). */
    textFallbackReason: text("text_fallback_reason"),
    pdf: bytea("pdf").notNull(),
    byteSize: integer("byte_size").notNull(),
    pages: integer("pages").notNull(),
    engineVersion: text("engine_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("scenario_report_run_version_uq").on(t.simRunId, t.reportVersion)],
);

// ─── Weather forecast ───────────────────────────────────────────────────────────────────────────

/**
 * One run of the extreme-weather forecast (`wx-forecast-v1`, docs/WEATHER_FORECAST.md). The worker job
 * `weather` gets the Open-Meteo ensembles, and code calculates the items (`weather_item`). The map reads
 * the newest run that succeeded. `river_levels` keeps the 2-year and 5-year flood of each river point
 * (from the 1991-2020 record), so that the next run does not get 30 years of history again.
 */
export const weatherRun = pgTable(
  "weather_run",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    version: text("version").notNull(),
    status: runStatus("status").notNull().default("running"),
    /** schedule, startup or manual. */
    trigger: text("trigger").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** Which ensembles and river points gave data. */
    coverage: jsonb("coverage"),
    /** `{ <river point>: { q2, q5, years, meanFlow } }` in m³/s. */
    riverLevels: jsonb("river_levels"),
    /** Items for each `show` value: `{ popup, map, noise, total }`. */
    counts: jsonb("counts"),
    /** Parts that failed while the run still succeeded (one ensemble, the flood API). */
    warnings: jsonb("warnings")
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Why the run failed. */
    error: text("error"),
    /** The data sources with their licence notes, word for word. */
    sources: jsonb("sources").notNull(),
    dataOrigin: dataOrigin("data_origin").notNull().default("model"),
  },
  (t) => [index("weather_run_status_started_idx").on(t.status, t.startedAt)],
);

/**
 * One item of a forecast run: the worst day of the next days for one place and hazard. `pct` is the
 * share of ensemble members over the threshold (a forecast probability, not a damage probability).
 * `show`, `hours_to_event` and `sop` are the rules heatmap and the SOP rulebook at the time of the run.
 */
export const weatherItem = pgTable(
  "weather_item",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => weatherRun.id, { onDelete: "cascade" }),
    /** `wx-<kind>-<point>-<YYYYMMDD>`. */
    key: text("key").notNull(),
    kind: text("kind").notNull(),
    label: text("label").notNull(),
    /** The key of the weather or river point. */
    point: text("point").notNull(),
    place: text("place").notNull(),
    country: text("country").notNull(),
    location: geometry("location", { type: "Point" }).notNull(),
    day: date("day").notNull(),
    pct: smallint("pct").notNull(),
    severePct: smallint("severe_pct").notNull(),
    ics: smallint("ics").notNull(),
    unit: text("unit").notNull(),
    /** The threshold rule in words. */
    rule: text("rule").notNull(),
    /** For each ensemble: members, members over, pct, severe pct, median, extreme, p10, p90. */
    models: jsonb("models").notNull(),
    agree: boolean("agree").notNull(),
    persistent: boolean("persistent").notNull(),
    /** reported, unconfirmed or disputed. */
    validation: text("validation").notNull(),
    /** The days over the threshold (at or above 20 %). */
    daysOver: jsonb("days_over").notNull(),
    hoursToEvent: real("hours_to_event").notNull(),
    /** popup, map or noise. */
    show: text("show").notNull(),
    noiseReason: text("noise_reason"),
    /** `{ version, level, steps, threatType, ruleId, rule, fit, who, channel, levelSource, firstActions }`. */
    sop: jsonb("sop").notNull(),
    dataOrigin: dataOrigin("data_origin").notNull().default("model"),
  },
  (t) => [unique("weather_item_run_key_uq").on(t.runId, t.key)],
);

// ─── Operations ─────────────────────────────────────────────────────────────────────────────────

/** Key-value settings, for example `pipeline_paused`. */
export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
