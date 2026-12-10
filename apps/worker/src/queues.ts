// BullMQ queues and workers (CLAUDE.md §4). The worker checks each payload with its Zod schema when it
// adds a job and again when it runs it.
import { jobSchemas, type JobPayload, QUEUE_NAMES, type QueueName } from "@grideye/shared";
import {
  DelayedError,
  type Job,
  type JobsOptions,
  Queue,
  UnrecoverableError,
  Worker,
} from "bullmq";
import { NOTIFY } from "./config";
import type { Logger } from "./logger";
import { nextQueue } from "./pipeline";

export type Queues = Record<QueueName, Queue>;

/** Jobs that run at the same time in one worker process. */
const CONCURRENCY: Record<QueueName, number> = {
  // Different sources are different hosts. The rate-limit slots keep each host slow.
  ingest: 4,
  // One article at a time: the clustering of two articles of one story must not run together.
  enrich: 1,
  score: 1,
  engine: 1,
  notify: 1,
};

/** Jobs that one worker process starts in a time window. Slack takes about one message each second. */
const LIMITER: Partial<Record<QueueName, { max: number; duration: number }>> = {
  notify: { max: 1, duration: NOTIFY.minGapMs },
};

const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: "exponential", delay: 15_000 },
  // Keep Redis small. Postgres holds the results (ingest_run, article, event).
  removeOnComplete: { age: 3600, count: 2000 },
  removeOnFail: { age: 7 * 24 * 3600, count: 5000 },
};

export function createQueues(redisUrl: string): Queues {
  const entries = QUEUE_NAMES.map((name) => [
    name,
    new Queue(name, { connection: { url: redisUrl }, defaultJobOptions: DEFAULT_JOB_OPTIONS }),
  ]);
  return Object.fromEntries(entries) as Queues;
}

/** Adds a job after it checks the payload. A bad payload throws and adds nothing. */
export async function addJob<Q extends QueueName>(
  queues: Queues,
  queue: Q,
  payload: JobPayload<Q>,
  options: JobsOptions = {},
) {
  const data = jobSchemas[queue].parse(payload);
  return queues[queue].add(data.kind, data, options);
}

/**
 * A stage handler. It gets a payload that passed its schema, and never a `ping`.
 * `token` is the lock token of the job: a handler needs it to move its job to a later time.
 */
export type StageHandler<Q extends QueueName> = (
  payload: Exclude<JobPayload<Q>, { kind: "ping" }>,
  meta: { job: Job; token: string | undefined; log: Logger },
) => Promise<unknown>;

export type StageHandlers = { [Q in QueueName]?: StageHandler<Q> };

export function createWorkers(
  redisUrl: string,
  queues: Queues,
  handlers: StageHandlers,
  logger: Logger,
): Worker[] {
  return QUEUE_NAMES.map(
    (queue) =>
      new Worker(
        queue,
        (job: Job, token?: string) => runJob(queue, job, token, queues, handlers, logger),
        {
          connection: { url: redisUrl },
          concurrency: CONCURRENCY[queue],
          ...(LIMITER[queue] ? { limiter: LIMITER[queue] } : {}),
        },
      ),
  );
}

async function runJob<Q extends QueueName>(
  queue: Q,
  job: Job,
  token: string | undefined,
  queues: Queues,
  handlers: StageHandlers,
  logger: Logger,
) {
  const parsed = jobSchemas[queue].safeParse(job.data);
  const sourceId = typeof job.data?.sourceId === "string" ? job.data.sourceId : undefined;
  const log = logger.child({ queue, jobId: job.id, sourceId });
  if (!parsed.success) {
    log.error({ issues: parsed.error.issues }, "invalid job payload");
    // A bad payload stays bad: do not retry it.
    throw new UnrecoverableError("invalid job payload");
  }
  const payload = parsed.data as JobPayload<Q>;
  log.debug({ kind: payload.kind }, "job started");

  if (payload.kind === "ping") {
    const next = nextQueue(queue);
    if (next) {
      const child = await addJob(queues, next, { kind: "ping", note: payload.note });
      log.info({ nextQueue: next, nextJobId: child.id }, "ping passed on");
    } else {
      log.info({ note: payload.note }, "ping went through all queues");
    }
    return { ok: true };
  }

  const handler = handlers[queue] as StageHandler<Q> | undefined;
  if (!handler) {
    // The handlers of the other stages come with their tasks (WS4, WS5, WS6).
    log.warn({ kind: payload.kind }, "no handler for this stage yet");
    throw new UnrecoverableError(`no handler for ${queue}/${payload.kind}`);
  }
  try {
    return await handler(payload as Exclude<JobPayload<Q>, { kind: "ping" }>, { job, token, log });
  } catch (error) {
    // DelayedError is not a failure: the handler moved its job to a later time (a rate-limit slot).
    if (!(error instanceof DelayedError)) log.error({ err: error }, "job handler failed");
    throw error;
  }
}
