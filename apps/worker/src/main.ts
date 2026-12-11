// Worker entry point (CLAUDE.md §4): all queues, the stage handlers, schedules, Bull Board, /health and
// graceful shutdown.
import {
  createClassifier,
  createClaudeClient,
  createEmbeddingsClient,
  createMerger,
} from "@grideye/ai";
import { createDb } from "@grideye/db";
import { parseEnv, workerEnvSchema } from "@grideye/shared";
import { Redis } from "ioredis";
import type { AppContext } from "./context";
import { createEnrichHandler } from "./enrich";
import { createLlmStore } from "./enrich/llm-store";
import { createHttpApp } from "./http";
import { createIngestHandler } from "./ingest";
import { syncSchedules } from "./ingest/schedule";
import { applyPipelinePaused, isPipelinePaused } from "./ingest/settings";
import { createLogger } from "./logger";
import { createNotifyHandler } from "./notify";
import { createEmailAdapter } from "./notify/email";
import { createSlackAdapter } from "./notify/slack";
import { createTeamsAdapter } from "./notify/teams";
import { createQueues, createWorkers } from "./queues";
import { createScoreHandler } from "./score";
import { syncNotifySchedules } from "./score/schedule";
import { syncWeatherSchedule } from "./weather/schedule";

const env = parseEnv(workerEnvSchema);
const logger = createLogger(env.LOG_LEVEL);

const { db, ping: pingDb, close: closeDb } = createDb(env.DATABASE_URL, { max: 8 });
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
redis.on("error", (error) => logger.error({ err: error }, "redis error"));
const queues = createQueues(env.REDIS_URL);

// One Claude client and one store for all LLM tasks. With no key, no LLM task runs.
const claude = env.ANTHROPIC_API_KEY ? createClaudeClient({ apiKey: env.ANTHROPIC_API_KEY }) : null;
const llmStore = createLlmStore(db);

const context: AppContext = {
  env,
  db,
  redis,
  queues,
  logger,
  embeddings: createEmbeddingsClient({ url: env.EMBED_URL, model: env.EMBED_MODEL }),
  // With no key the pipeline still runs: events stay candidates with their rule-based categories.
  classifier: claude
    ? createClassifier({
        claude,
        store: llmStore,
        model: env.LLM_MODEL_CLASSIFY,
        effort: env.LLM_EFFORT_CLASSIFY,
        dailyTokenBudget: env.LLM_DAILY_TOKEN_BUDGET_CLASSIFY,
      })
    : null,
  merger: claude
    ? createMerger({
        claude,
        store: llmStore,
        model: env.LLM_MODEL_MERGE,
        effort: env.LLM_EFFORT_MERGE,
        dailyTokenBudget: env.LLM_DAILY_TOKEN_BUDGET_MERGE,
      })
    : null,
  // The alert bot: one channel for each webhook that is set. It sends only with NOTIFY_MODE=live.
  notifiers: [
    ...(env.SLACK_WEBHOOK_URL ? [createSlackAdapter({ webhookUrl: env.SLACK_WEBHOOK_URL })] : []),
    ...(env.TEAMS_WEBHOOK_URL ? [createTeamsAdapter({ webhookUrl: env.TEAMS_WEBHOOK_URL })] : []),
    ...(env.SMTP_URL && env.ALERT_EMAIL_FROM && env.ALERT_EMAIL_TO
      ? [
          createEmailAdapter({
            url: env.SMTP_URL,
            from: env.ALERT_EMAIL_FROM,
            to: env.ALERT_EMAIL_TO,
          }),
        ]
      : []),
  ],
};

const workers = createWorkers(
  env.REDIS_URL,
  queues,
  {
    ingest: createIngestHandler(context),
    enrich: createEnrichHandler(context),
    score: createScoreHandler(context),
    notify: createNotifyHandler(context),
  },
  logger,
);

for (const worker of workers) {
  worker.on("completed", (job) =>
    logger.debug({ queue: worker.name, jobId: job.id }, "job completed"),
  );
  worker.on("failed", (job, error) =>
    logger.error({ queue: worker.name, jobId: job?.id, err: error }, "job failed"),
  );
  worker.on("error", (error) => logger.error({ queue: worker.name, err: error }, "worker error"));
}

const app = createHttpApp(context, {
  db: pingDb,
  redis: async () => {
    await redis.ping();
  },
});

const server = app.listen(env.WORKER_PORT, () => {
  logger.info(
    {
      port: env.WORKER_PORT,
      notifyMode: env.NOTIFY_MODE,
      notifyChannels: context.notifiers.map((notifier) => notifier.channel),
      schedules: env.INGEST_SCHEDULES_ENABLED,
      classifier: context.classifier ? context.classifier.model : "off (no ANTHROPIC_API_KEY)",
    },
    "worker started",
  );
});

// Make the queues and the schedules match the database. A failure here must not stop /health.
void (async () => {
  try {
    await applyPipelinePaused(queues, await isPipelinePaused(db));
    await syncSchedules(db, queues, { enabled: env.INGEST_SCHEDULES_ENABLED, logger });
    await syncNotifySchedules(queues, logger);
    await syncWeatherSchedule(context);
  } catch (error) {
    logger.error({ err: error }, "could not sync the pipeline state at start-up");
  }
})();

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "shutting down");
  server.close();
  // Workers finish their current job first.
  await Promise.allSettled(workers.map((worker) => worker.close()));
  await Promise.allSettled(Object.values(queues).map((queue) => queue.close()));
  redis.disconnect();
  await closeDb();
  logger.info("stopped");
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
