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
  TSOS,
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
export const tso = pgEnum("tso", TSOS);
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
export const assetKind = pgEnum("asset_kind", [
  "substation",
  "line",
  "cable",
  "interconnector",
  "plant",
]);
export const channelKind = pgEnum("channel_kind", [
  "supplier",
  "commodity",
  "technology",
  "route",
  "regulation",
  "threat_type",
]);
export const siteKind = pgEnum("site_kind", [
  "headquarters",
  "substation",
  "control_centre",
  "other",
]);
export const briefStatus = pgEnum("brief_status", ["draft", "ready", "failed"]);
export const notificationStatus = pgEnum("notification_status", [
  "pending",
  "recorded",
  "sent",
  "failed",
]);
export const caseStatus = pgEnum("case_status", ["open", "monitoring", "closed"]);
export const caseEventKind = pgEnum("case_event_kind", [
  "auto_event",
  "note",
  "status_change",
  "severity_change",
  "assessment_change",
]);
export const linkMethod = pgEnum("link_method", ["name_match", "distance", "corridor", "channel"]);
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

// ─── Registry ───────────────────────────────────────────────────────────────────────────────────

export const project = pgTable(
  "project",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull().unique(),
    name: text("name").notNull(),
    /** Other names in DE, EN, NL and FR, for the name match. */
    aliases: text("aliases")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    tso: tso("tso").notNull(),
    /** For example hvdc_cable, ac_line, substation, offshore_hub, interconnector. */
    type: text("type").notNull(),
    voltageKv: integer("voltage_kv"),
    status: text("status"),
    permitStage: permitStage("permit_stage"),
    plannedCommissioning: date("planned_commissioning"),
    geometry: geometry("geometry", { type: "Geometry" }),
    sourceUrl: text("source_url"),
    dataOrigin: dataOrigin("data_origin").notNull().default("reference"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [
    index("project_geometry_gist_idx").using("gist", t.geometry),
    index("project_aliases_idx").using("gin", t.aliases),
  ],
);

export const asset = pgTable(
  "asset",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull().unique(),
    projectId: uuid("project_id").references(() => project.id, { onDelete: "set null" }),
    kind: assetKind("kind").notNull(),
    name: text("name").notNull(),
    aliases: text("aliases")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    tso: tso("tso"),
    voltageKv: integer("voltage_kv"),
    geometry: geometry("geometry", { type: "Geometry" }),
    sourceUrl: text("source_url"),
    dataOrigin: dataOrigin("data_origin").notNull().default("reference"),
    ...timestamps,
  },
  (t) => [
    index("asset_project_idx").on(t.projectId),
    index("asset_geometry_gist_idx").using("gist", t.geometry),
    index("asset_aliases_idx").using("gin", t.aliases),
  ],
);

export const channel = pgTable("channel", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  kind: channelKind("kind").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  ...timestamps,
});

export const projectChannel = pgTable(
  "project_channel",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => channel.id, { onDelete: "cascade" }),
    /** 0–1: how much the project depends on the channel. */
    weight: real("weight").notNull().default(1),
    note: text("note"),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.channelId] }),
    check("project_channel_weight_check", sql`${t.weight} between 0 and 1`),
  ],
);

export const site = pgTable(
  "site",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull().unique(),
    name: text("name").notNull(),
    kind: siteKind("kind").notNull(),
    tso: tso("tso"),
    address: text("address"),
    location: geometry("location", { type: "Point" }).notNull(),
    sourceUrl: text("source_url"),
    dataOrigin: dataOrigin("data_origin").notNull().default("reference"),
    ...timestamps,
  },
  (t) => [index("site_location_gist_idx").using("gist", t.location)],
);

export const hazardLayer = pgTable(
  "hazard_layer",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull(),
    /** flood, fire, ... */
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    geometry: geometry("geometry", { type: "Geometry" }).notNull(),
    properties: jsonb("properties").notNull().default({}),
    licence: text("licence").notNull(),
    sourceUrl: text("source_url"),
    validFrom: timestamp("valid_from", { withTimezone: true }),
    validTo: timestamp("valid_to", { withTimezone: true }),
    dataOrigin: dataOrigin("data_origin").notNull().default("reference"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("hazard_layer_key_idx").on(t.key),
    index("hazard_layer_geometry_gist_idx").using("gist", t.geometry),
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

export const alert = pgTable(
  "alert",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    severity: smallint("severity").notNull(),
    reason: text("reason").notNull(),
    evidenceStatus: evidenceStatus("evidence_status").notNull(),
    /** alert-v1 */
    rulesVersion: text("rules_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("alert_severity_check", sql`${t.severity} between 0 and 3`),
    unique("alert_event_rules_uq").on(t.eventId, t.rulesVersion),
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

/** A security case. Named `security_case`, because `case` is an SQL keyword. */
export const securityCase = pgTable(
  "security_case",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    status: caseStatus("status").notNull().default("open"),
    severity: smallint("severity").notNull(),
    assessment: text("assessment"),
    indicators: jsonb("indicators").notNull().default([]),
    /** cases-v1 */
    rulesVersion: text("rules_version").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    check("security_case_severity_check", sql`${t.severity} between 0 and 3`),
    index("security_case_status_idx").on(t.status),
  ],
);

export const caseEvent = pgTable(
  "case_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => securityCase.id, { onDelete: "cascade" }),
    kind: caseEventKind("kind").notNull(),
    eventId: uuid("event_id").references(() => event.id, { onDelete: "set null" }),
    note: text("note"),
    fromValue: text("from_value"),
    toValue: text("to_value"),
    /** Free text in v1 (no user accounts). */
    author: text("author"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("case_event_case_created_idx").on(t.caseId, t.createdAt)],
);

export const assembly = pgTable(
  "assembly",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => source.id, { onDelete: "cascade" }),
    /** The ID or a stable hash of the row in the source. */
    externalId: text("external_id").notNull(),
    date: date("date").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    city: text("city"),
    place: text("place"),
    location: geometry("location", { type: "Point" }),
    organizer: text("organizer"),
    topic: text("topic"),
    expectedParticipants: integer("expected_participants"),
    sourceUrl: text("source_url"),
    /** assembly-v1 relevance and its reasons. */
    relevance: real("relevance"),
    relevanceReasons: jsonb("relevance_reasons").notNull().default([]),
    rulesVersion: text("rules_version"),
    dataOrigin: dataOrigin("data_origin").notNull().default("live"),
    ...timestamps,
  },
  (t) => [
    unique("assembly_source_external_uq").on(t.sourceId, t.externalId),
    index("assembly_date_idx").on(t.date),
    index("assembly_location_gist_idx").using("gist", t.location),
  ],
);

// ─── Risk ───────────────────────────────────────────────────────────────────────────────────────

export const eventLink = pgTable(
  "event_link",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => event.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => project.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id").references(() => asset.id, { onDelete: "cascade" }),
    siteId: uuid("site_id").references(() => site.id, { onDelete: "cascade" }),
    method: linkMethod("method").notNull(),
    /** 0–1 */
    strength: real("strength").notNull(),
    distanceM: doublePrecision("distance_m"),
    explanation: jsonb("explanation").notNull(),
    /** risk-v1 */
    rulesVersion: text("rules_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "event_link_one_target_check",
      sql`num_nonnulls(${t.projectId}, ${t.assetId}, ${t.siteId}) = 1`,
    ),
    check("event_link_strength_check", sql`${t.strength} between 0 and 1`),
    unique("event_link_uq")
      .on(t.eventId, t.projectId, t.assetId, t.siteId, t.method, t.rulesVersion)
      .nullsNotDistinct(),
    index("event_link_project_idx").on(t.projectId),
    index("event_link_asset_idx").on(t.assetId),
    index("event_link_site_idx").on(t.siteId),
  ],
);

export const riskScore = pgTable(
  "risk_score",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    /** A taxonomy-v1 key, or `overall`. */
    category: text("category").notNull(),
    /** A weighted signal score, not a probability (CLAUDE.md §11). */
    value: real("value").notNull(),
    explanation: jsonb("explanation").notNull(),
    rulesVersion: text("rules_version").notNull(),
    asOf: date("as_of").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("risk_score_uq").on(t.projectId, t.category, t.rulesVersion, t.asOf)],
);

export const emergingFactor = pgTable(
  "emerging_factor",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    description: text("description"),
    categories: text("categories")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    eventIds: uuid("event_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    eventCount: integer("event_count").notNull(),
    /** Growth of the cluster in its window, from code rules. */
    growth: real("growth"),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    windowEnd: timestamp("window_end", { withTimezone: true }).notNull(),
    explanation: jsonb("explanation").notNull(),
    /** emerging-v1 */
    rulesVersion: text("rules_version").notNull(),
    detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("emerging_factor_detected_idx").on(t.detectedAt)],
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
 * ENTSO-E outages of generation units and grid elements (TASKS.md T3.9). The first rows are a snapshot
 * of the GridEye app of troullos (`grid_outages`, DE, FR and NL, 2026-12-10): the seed owns them
 * (`seeds/grid-outages.ts`), with `data_origin` reference. ENTSO-E gives no coordinates, so `location`
 * comes from the names (`outage-match-v1`): a plant of the map's plant layer, or the line between two
 * Elia stations. `location_match` says how, or why there is no place.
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
    /** The place on the map (`outage-match-v1`): a point or a line. Null: no match. */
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
    projectId: uuid("project_id").references(() => project.id, { onDelete: "set null" }),
    inputHash: text("input_hash").notNull(),
    inputs: jsonb("inputs").notNull(),
    outputs: jsonb("outputs"),
    engineVersion: text("engine_version").notNull(),
    status: simStatus("status").notNull().default("queued"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    unique("sim_run_kind_input_engine_uq").on(t.kind, t.inputHash, t.engineVersion),
    index("sim_run_project_idx").on(t.projectId),
  ],
);

/**
 * The story of a demo scenario of the live map (TASKS.md T7.15): the made-up posts and stage names that
 * play around one engine scenario. The posts are synthetic (`data_origin`), never real data. The engine
 * calculates the grid of the story from `spec`, and `sim_run_id` points to that run. The seed command
 * owns the rows (`seeds/scenario-stories.ts`): change a story there.
 */
export const scenarioStory = pgTable("scenario_story", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Stable key, for example `drogenbos_attack`. */
  key: text("key").notNull().unique(),
  /** Order in the scenario list of the map. */
  position: integer("position").notNull().default(0),
  title: text("title").notNull(),
  shortTitle: text("short_title").notNull(),
  category: text("category").notNull(),
  /** The `scenario-spec-v3` document that the engine runs for this story. */
  spec: jsonb("spec").notNull(),
  /** Stage names, the timeline, the asset and its area, and the synthetic posts (`mapStoryContentSchema`). */
  content: jsonb("content").notNull(),
  dataOrigin: dataOrigin("data_origin").notNull().default("synthetic"),
  /** Where the story comes from. */
  source: text("source").notNull(),
  /** The engine run of `spec`. Null until the web app runs it (again after a change of `spec`). */
  simRunId: uuid("sim_run_id").references(() => simRun.id, { onDelete: "set null" }),
  ...timestamps,
});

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

export const evalSnapshot = pgTable("eval_snapshot", {
  id: uuid("id").primaryKey().defaultRandom(),
  suite: text("suite").notNull(),
  version: text("version").notNull(),
  metrics: jsonb("metrics").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
