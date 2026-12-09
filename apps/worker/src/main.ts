// Worker entry point (CLAUDE.md §4): all queues, Bull Board, /health and graceful shutdown.
import { createDb } from "@grideye/db";
import { parseEnv, workerEnvSchema } from "@grideye/shared";
import { createHttpApp } from "./http";
import { createLogger } from "./logger";
import { createQueues, createWorkers } from "./queues";

const env = parseEnv(workerEnvSchema);
const logger = createLogger(env.LOG_LEVEL);

const { ping: pingDb, close: closeDb } = createDb(env.DATABASE_URL, { max: 5 });
const queues = createQueues(env.REDIS_URL);
const workers = createWorkers(env.REDIS_URL, queues, logger);

for (const worker of workers) {
  worker.on("completed", (job) =>
    logger.info({ queue: worker.name, jobId: job.id }, "job completed"),
  );
  worker.on("failed", (job, error) =>
    logger.error({ queue: worker.name, jobId: job?.id, err: error }, "job failed"),
  );
  worker.on("error", (error) => logger.error({ queue: worker.name, err: error }, "worker error"));
}

const app = createHttpApp({
  adminToken: env.ADMIN_TOKEN,
  queues,
  logger,
  health: {
    db: pingDb,
    redis: async () => {
      await queues.ingest.getJobCounts("waiting");
    },
  },
});

const server = app.listen(env.WORKER_PORT, () => {
  logger.info({ port: env.WORKER_PORT, notifyMode: env.NOTIFY_MODE }, "worker started");
});

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "shutting down");
  server.close();
  // Workers finish their current job first.
  await Promise.allSettled(workers.map((worker) => worker.close()));
  await Promise.allSettled(Object.values(queues).map((queue) => queue.close()));
  await closeDb();
  logger.info("stopped");
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
