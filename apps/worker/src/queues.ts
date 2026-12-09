// BullMQ queues and workers (CLAUDE.md §4). The worker checks each payload with its Zod schema when it
// adds a job and again when it runs it.
import { jobSchemas, type JobPayload, QUEUE_NAMES, type QueueName } from "@grideye/shared";
import { type Job, Queue, UnrecoverableError, Worker } from "bullmq";
import type { Logger } from "./logger";
import { nextQueue } from "./pipeline";

export type Queues = Record<QueueName, Queue>;

export function createQueues(redisUrl: string): Queues {
  const entries = QUEUE_NAMES.map((name) => [
    name,
    new Queue(name, { connection: { url: redisUrl } }),
  ]);
  return Object.fromEntries(entries) as Queues;
}

/** Adds a job after it checks the payload. A bad payload throws and adds nothing. */
export async function addJob<Q extends QueueName>(
  queues: Queues,
  queue: Q,
  payload: JobPayload<Q>,
) {
  const data = jobSchemas[queue].parse(payload);
  return queues[queue].add(data.kind, data);
}

export function createWorkers(redisUrl: string, queues: Queues, logger: Logger): Worker[] {
  return QUEUE_NAMES.map(
    (queue) =>
      new Worker(queue, (job: Job) => runJob(queue, job, queues, logger), {
        connection: { url: redisUrl },
        concurrency: 1,
      }),
  );
}

async function runJob(queue: QueueName, job: Job, queues: Queues, logger: Logger) {
  const parsed = jobSchemas[queue].safeParse(job.data);
  const sourceId = typeof job.data?.sourceId === "string" ? job.data.sourceId : undefined;
  const log = logger.child({ queue, jobId: job.id, sourceId });
  if (!parsed.success) {
    log.error({ issues: parsed.error.issues }, "invalid job payload");
    // A bad payload stays bad: do not retry it.
    throw new UnrecoverableError("invalid job payload");
  }
  const payload = parsed.data;
  log.info({ kind: payload.kind }, "job started");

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

  // The stage handlers come with their tasks (WS1, WS2, WS4, WS6).
  log.warn({ kind: payload.kind }, "no handler for this job kind yet");
  throw new UnrecoverableError(`no handler for ${queue}/${payload.kind}`);
}
