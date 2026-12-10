// Queue names and job payload schemas (CLAUDE.md §4). The worker checks each payload when it adds a
// job and again when it runs it. Each payload has a `kind`. `ping` is a no-op job for the pipeline
// smoke test and health checks: it carries no data and changes nothing.
import { z } from "zod";
import { languageSchema } from "./enums";

export const QUEUE_NAMES = ["ingest", "enrich", "score", "engine", "notify"] as const;
export const queueNameSchema = z.enum(QUEUE_NAMES);
export type QueueName = z.infer<typeof queueNameSchema>;

const pingJob = z.object({
  kind: z.literal("ping"),
  /** Free text that the log shows, for example who sent the ping. */
  note: z.string().max(200).optional(),
});

const id = z.uuid();

/** ingest: fetch one source. Each source has its own job, schedule and rate limit. */
export const ingestJobSchema = z.discriminatedUnion("kind", [
  pingJob,
  z.object({
    kind: z.literal("source"),
    sourceId: id,
    trigger: z.enum(["schedule", "manual"]),
    /**
     * A backfill: larger limits for this run only. `files` applies to the GDELT file sources (one file
     * is 15 minutes of news).
     */
    backfill: z
      .object({
        files: z.number().int().min(1).max(96).optional(),
        maxItems: z.number().int().min(1).max(500).optional(),
      })
      .optional(),
  }),
  /** Deletes raw payloads and article text that are older than RAW_RETENTION_DAYS. */
  z.object({ kind: z.literal("retention") }),
  /** The extreme-weather forecast `wx-forecast-v1` from the Open-Meteo ensembles (docs/WEATHER_FORECAST.md). */
  z.object({ kind: z.literal("weather"), trigger: z.enum(["schedule", "startup", "manual"]) }),
]);
export type IngestJob = z.infer<typeof ingestJobSchema>;

/** enrich: pre-filter, embedding, clustering, classification and evidence for one article. */
export const enrichJobSchema = z.discriminatedUnion("kind", [
  pingJob,
  z.object({
    kind: z.literal("article"),
    articleId: id,
    /** Content hash at the time the job was added. A newer hash makes this job a no-op. */
    contentHash: z.string().min(1),
  }),
  /** Claude classification of the events that wait for it: up to 10 events in one request. */
  z.object({ kind: z.literal("classify") }),
  /** `merge-v1`: join the active events that tell the same story into one event. */
  z.object({ kind: z.literal("merge") }),
]);
export type EnrichJob = z.infer<typeof enrichJobSchema>;

/** score: links, risk index, emerging factors, cases and agenda after an event changes. */
export const scoreJobSchema = z.discriminatedUnion("kind", [
  pingJob,
  z.object({ kind: z.literal("event"), eventId: id }),
  z.object({ kind: z.literal("brief"), date: z.iso.date(), language: languageSchema }),
  /** `alert-v0`: make an alert for each new "act now" event (interim rule until `alert-v1`, T4.3). */
  z.object({ kind: z.literal("alerts") }),
  /** `digest-v1`: the daily digest of the active events (interim report until `brief-v1`, T6.1). */
  z.object({ kind: z.literal("digest") }),
]);
export type ScoreJob = z.infer<typeof scoreJobSchema>;

/** engine: one engine call with all its inputs; the result goes to sim_run. */
export const ENGINE_JOB_KINDS = [
  "delay_estimate",
  "finance_compare",
  "grid_screen",
  "grid_zonal",
] as const;
export const engineJobSchema = z.discriminatedUnion("kind", [
  pingJob,
  z.object({
    kind: z.enum(ENGINE_JOB_KINDS),
    projectId: id.optional(),
    /** The full request body for the engine endpoint. The engine's OpenAPI contract checks it. */
    inputs: z.record(z.string(), z.unknown()),
  }),
]);
export type EngineJob = z.infer<typeof engineJobSchema>;

/** notify: send one alert-bot message through a channel adapter. */
export const notifyJobSchema = z.discriminatedUnion("kind", [
  pingJob,
  z.object({ kind: z.literal("alert"), alertId: id }),
  z.object({ kind: z.literal("brief"), briefId: id }),
  /** A test message from the admin action, to check the channel. */
  z.object({ kind: z.literal("test"), note: z.string().max(200).optional() }),
]);
export type NotifyJob = z.infer<typeof notifyJobSchema>;

export const jobSchemas = {
  ingest: ingestJobSchema,
  enrich: enrichJobSchema,
  score: scoreJobSchema,
  engine: engineJobSchema,
  notify: notifyJobSchema,
} as const satisfies Record<QueueName, z.ZodType>;

export type JobPayload<Q extends QueueName> = z.infer<(typeof jobSchemas)[Q]>;
