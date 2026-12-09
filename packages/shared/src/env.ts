// Environment schemas (CLAUDE.md §9): each app validates its environment at start-up.
// Keep .env.example in step with these schemas.
import { z } from "zod";
import { notifyModeSchema } from "./enums";

const port = z.coerce.number().int().min(1).max(65535);

/** An optional secret. An empty value in .env means "not set". The value never goes into an error text. */
const optionalSecret = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional(),
);

export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
});

export const databaseEnvSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

export const redisEnvSchema = z.object({
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
});

export const embeddingsEnvSchema = z.object({
  /** Base URL of the Ollama embeddings service. */
  EMBED_URL: z.url().default("http://127.0.0.1:11435"),
  EMBED_MODEL: z.string().min(1).default("voyage-4-nano:q8_0"),
});

/** Ingestion limits (CLAUDE.md §4, §8). The defaults give a small demo set: about one day of news. */
export const ingestEnvSchema = z.object({
  /** Sent with every request to a source. Clear, and with no personal data (CLAUDE.md §8). */
  INGEST_USER_AGENT: z
    .string()
    .min(8)
    .default("grid-risk-research-bot/0.1 (research prototype; respects robots.txt)"),
  /** Items older than this are not stored. */
  INGEST_LOOKBACK_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(24),
  /** The newest items of one source run that are stored. A source can set its own value in its config. */
  INGEST_MAX_ITEMS_PER_SOURCE: z.coerce.number().int().min(1).max(250).default(40),
  /** true: each enabled source runs on its interval. false: sources run only on "run now". */
  INGEST_SCHEDULES_ENABLED: z.stringbool().default(false),
  /** Article text and raw payloads are deleted after this time (CLAUDE.md §8). */
  RAW_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
});

/** Claude (CLAUDE.md §6). With no key, events keep their rule-based categories and get no summary. */
export const llmEnvSchema = z.object({
  ANTHROPIC_API_KEY: optionalSecret,
  LLM_MODEL_CLASSIFY: z.string().min(1).default("claude-sonnet-5-5"),
  LLM_EFFORT_CLASSIFY: z.enum(["low", "medium", "high"]).default("low"),
  /** All tokens (input, output, cache write, cache read) for one UTC day. 0 stops all classification calls. */
  LLM_DAILY_TOKEN_BUDGET_CLASSIFY: z.coerce.number().int().min(0).default(1_000_000),
  /** The merge step (`merge-v1`): Claude says which events tell the same story. */
  LLM_MODEL_MERGE: z.string().min(1).default("claude-sonnet-5-5"),
  LLM_EFFORT_MERGE: z.enum(["low", "medium", "high"]).default("medium"),
  LLM_DAILY_TOKEN_BUDGET_MERGE: z.coerce.number().int().min(0).default(300_000),
  /**
   * `gate-v1`: an event is shown only when Claude rates it at this level or higher
   * (0 none, 1 context, 2 prepare, 3 act now).
   */
  EVENT_MIN_RELEVANCE: z.coerce.number().int().min(1).max(3).default(2),
});

/** apps/worker */
export const workerEnvSchema = baseEnvSchema
  .extend(databaseEnvSchema.shape)
  .extend(redisEnvSchema.shape)
  .extend(embeddingsEnvSchema.shape)
  .extend(ingestEnvSchema.shape)
  .extend(llmEnvSchema.shape)
  .extend({
    WORKER_PORT: port.default(3001),
    /** Protects Bull Board and the admin actions. At least 16 characters. */
    ADMIN_TOKEN: z.string().min(16),
    /** Base URL of the engine (apps/engine). */
    ENGINE_URL: z.url().default("http://127.0.0.1:8000"),
    NOTIFY_MODE: notifyModeSchema.default("sandbox"),
  });
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

/** apps/web (server side) */
export const webEnvSchema = baseEnvSchema.extend(databaseEnvSchema.shape);
export type WebEnv = z.infer<typeof webEnvSchema>;

/** packages/db migrate script and the `migrate` container */
export const migrateEnvSchema = baseEnvSchema.extend(databaseEnvSchema.shape);
export type MigrateEnv = z.infer<typeof migrateEnvSchema>;

/**
 * Parses an environment with a schema. On failure it throws an error that names the variables and
 * the problems, but never their values (no secrets in logs).
 */
export function parseEnv<S extends z.ZodType>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<S> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment: ${problems}`);
  }
  return result.data;
}
