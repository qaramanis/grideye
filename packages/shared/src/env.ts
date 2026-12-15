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
  /**
   * true: the extreme-weather forecast (wx-forecast-v1) runs at 05:15 and 17:15 UTC, and at start-up
   * when the newest run is old. It uses no LLM tokens: only the free Open-Meteo API.
   */
  WEATHER_SCHEDULE_ENABLED: z.stringbool().default(true),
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

/** An optional URL. An empty value in .env means "not set". */
const optionalUrl = (options: Parameters<typeof z.url>[0]) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.url(options).optional(),
  );

/** An empty text is unset. */
const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

/**
 * The alert bot (CLAUDE.md §4 `notify`, TASKS.md T6.2). The channels are Slack (decision D1, 2026-12-10),
 * Microsoft Teams and email (alert-v1: the rules heatmap sends most alerts by email); each one is on when
 * its settings are set. In `sandbox` mode the worker only records each message. It contacts a channel
 * only in `live` mode.
 */
export const notifyEnvSchema = z.object({
  NOTIFY_MODE: notifyModeSchema.default("sandbox"),
  /**
   * A Slack incoming webhook (a secret: it lets anyone post to the channel). Only a
   * `https://hooks.slack.com/...` address is accepted.
   */
  SLACK_WEBHOOK_URL: optionalUrl({ protocol: /^https$/, hostname: /^hooks\.slack\.com$/ }),
  /**
   * A Teams Workflows webhook (template "Send webhook alerts to a channel"; a secret too). Only a Power
   * Automate address is accepted: `*.environment.api.powerplatform.com`, or the older `*.logic.azure.com`.
   */
  TEAMS_WEBHOOK_URL: optionalUrl({
    protocol: /^https$/,
    hostname: /\.(environment\.api\.powerplatform\.com|logic\.azure\.com)$/,
  }),
  /**
   * The SMTP server of the email channel, with the user and the password (a secret):
   * `smtps://user:password@smtp.example.com:465`, or `smtp://...:587` (STARTTLS).
   */
  SMTP_URL: optionalUrl({ protocol: /^smtps?$/ }),
  /** The sender address of the alert emails. */
  ALERT_EMAIL_FROM: z.preprocess(blankToUndefined, z.email().optional()),
  /** The receivers of the alert emails, separated by commas. */
  ALERT_EMAIL_TO: z.preprocess(
    (value) =>
      typeof value === "string"
        ? value.trim() === ""
          ? undefined
          : value
              .split(",")
              .map((part) => part.trim())
              .filter(Boolean)
        : value,
    z.array(z.email()).min(1).optional(),
  ),
  /** Base URL of the web app, for the links in the messages. */
  APP_PUBLIC_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:3000"),
});

/** apps/worker */
export const workerEnvSchema = baseEnvSchema
  .extend(databaseEnvSchema.shape)
  .extend(redisEnvSchema.shape)
  .extend(embeddingsEnvSchema.shape)
  .extend(ingestEnvSchema.shape)
  .extend(llmEnvSchema.shape)
  .extend(notifyEnvSchema.shape)
  .extend({
    WORKER_PORT: port.default(3001),
    /** Protects Bull Board and the admin actions. At least 16 characters. */
    ADMIN_TOKEN: z.string().min(16),
    /** Base URL of the engine (apps/engine). */
    ENGINE_URL: z.url().default("http://127.0.0.1:8000"),
  })
  .superRefine((env, ctx) => {
    if (env.SMTP_URL && (!env.ALERT_EMAIL_FROM || !env.ALERT_EMAIL_TO)) {
      ctx.addIssue({
        code: "custom",
        path: ["SMTP_URL"],
        message: "SMTP_URL needs ALERT_EMAIL_FROM and ALERT_EMAIL_TO",
      });
    }
    if (
      env.NOTIFY_MODE === "live" &&
      !env.SLACK_WEBHOOK_URL &&
      !env.TEAMS_WEBHOOK_URL &&
      !env.SMTP_URL
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["NOTIFY_MODE"],
        message: "NOTIFY_MODE=live needs SLACK_WEBHOOK_URL, TEAMS_WEBHOOK_URL or SMTP_URL",
      });
    }
  });
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

/**
 * The scenario chat of apps/web (TASKS.md T7.14): Claude with the scenario builder as its tools. With no
 * key, the page /operations/scenarios says that the chat is off.
 */
export const scenarioChatEnvSchema = z.object({
  ANTHROPIC_API_KEY: optionalSecret,
  LLM_MODEL_SCENARIO: z.string().min(1).default("claude-sonnet-5-5"),
  LLM_EFFORT_SCENARIO: z.enum(["low", "medium", "high"]).default("medium"),
  // The chat has no daily token budget (user decision, 2026-12-10). `llm_usage` still counts its tokens.
  /**
   * The Claude draft of `POST /api/scenarios/draft` (`scenario-draft-v1`, TASKS.md T6.6): one structured
   * call for each new event or request, with the model LLM_MODEL_SCENARIO. With no key, or with the
   * budget used, the API gives the rule drafts of the engine.
   */
  LLM_EFFORT_SCENARIO_DRAFT: z.enum(["low", "medium", "high"]).default("low"),
  /** All tokens of the scenario draft for one UTC day. 0 stops the Claude draft. */
  LLM_DAILY_TOKEN_BUDGET_SCENARIO_DRAFT: z.coerce.number().int().min(0).default(200_000),
  /**
   * The two texts of the scenario report (`report-text-v1`, `POST /api/scenarios/runs/<id>/report`):
   * one structured call for each new report, with the model LLM_MODEL_SCENARIO. With no key, with the
   * budget used, or with a number that is not in the facts of the engine, the report has the rule texts.
   */
  LLM_EFFORT_REPORT: z.enum(["low", "medium", "high"]).default("medium"),
  /** All tokens of the report texts for one UTC day. 0 stops the Claude texts. */
  LLM_DAILY_TOKEN_BUDGET_REPORT: z.coerce.number().int().min(0).default(200_000),
});

/** apps/web (server side) */
export const webEnvSchema = baseEnvSchema
  .extend(databaseEnvSchema.shape)
  .extend(scenarioChatEnvSchema.shape)
  .extend({
    /** Base URL of the engine (apps/engine). The scenario builder calls it (TASKS.md T6.6). */
    ENGINE_URL: z.url().default("http://127.0.0.1:8000"),
    /**
     * Minutes with no ingest run that succeeded, after which the top bar says that the data is old
     * (in place of "Updated … ago"). An empty event list then does not mean "calm".
     */
    DATA_STALE_AFTER_MINUTES: z.coerce.number().int().min(1).default(60),
  });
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
