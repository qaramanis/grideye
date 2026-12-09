// Schedules of the ingest stage (CLAUDE.md §4, TASKS.md T1.13): one BullMQ job scheduler for each enabled
// source, and "run now". With INGEST_SCHEDULES_ENABLED=false no source runs by itself: the demo set
// stays small, and no request or token is used when nobody looks.
import { type Db, source } from "@grideye/db";
import { sourceConfigSchema } from "@grideye/shared";
import { asc, eq } from "drizzle-orm";
import type { Logger } from "../logger";
import { addJob, type Queues } from "../queues";

const SOURCE_SCHEDULER_PREFIX = "source-";
const RETENTION_SCHEDULER = "retention-daily";

function canRun(row: typeof source.$inferSelect): boolean {
  const config = sourceConfigSchema.safeParse(row.config);
  return row.enabled && config.success && config.data.adapter !== "none";
}

/** Makes the job schedulers match the `source` table. Safe to call at each start-up. */
export async function syncSchedules(
  db: Db,
  queues: Queues,
  options: { enabled: boolean; logger: Logger },
): Promise<{ scheduled: number; removed: number }> {
  const rows = await db.select().from(source);
  const wanted = new Map<string, typeof source.$inferSelect>();
  if (options.enabled) {
    for (const row of rows) {
      if (canRun(row)) wanted.set(SOURCE_SCHEDULER_PREFIX + row.key, row);
    }
  }

  let removed = 0;
  for (const scheduler of await queues.ingest.getJobSchedulers(0, -1)) {
    const id = scheduler.key;
    if (id.startsWith(SOURCE_SCHEDULER_PREFIX) && !wanted.has(id)) {
      await queues.ingest.removeJobScheduler(id);
      removed += 1;
    }
  }
  for (const [id, row] of wanted) {
    await queues.ingest.upsertJobScheduler(
      id,
      { every: row.intervalSeconds * 1000 },
      { name: "source", data: { kind: "source", sourceId: row.id, trigger: "schedule" } },
    );
  }
  // The retention job makes no request to a source. It always runs, once a day.
  await queues.ingest.upsertJobScheduler(
    RETENTION_SCHEDULER,
    { every: 24 * 3600_000 },
    { name: "retention", data: { kind: "retention" } },
  );
  options.logger.info(
    { schedulesEnabled: options.enabled, scheduled: wanted.size, removed },
    "ingest schedules synced",
  );
  return { scheduled: wanted.size, removed };
}

/** Adds one run of a source now. Returns null when the source does not exist or is off. */
export async function runSourceNow(
  db: Db,
  queues: Queues,
  key: string,
  backfill?: { files?: number; maxItems?: number },
) {
  const [row] = await db.select().from(source).where(eq(source.key, key)).limit(1);
  if (!row || !canRun(row)) return null;
  const job = await addJob(queues, "ingest", {
    kind: "source",
    sourceId: row.id,
    trigger: "manual",
    ...(backfill ? { backfill } : {}),
  });
  return { key: row.key, jobId: job.id };
}

/** Adds one run of every source that is on. */
export async function runAllSourcesNow(db: Db, queues: Queues) {
  const rows = await db.select().from(source).orderBy(asc(source.tier), asc(source.key));
  const started: Array<{ key: string; jobId: string | undefined }> = [];
  for (const row of rows) {
    if (!canRun(row)) continue;
    const job = await addJob(queues, "ingest", {
      kind: "source",
      sourceId: row.id,
      trigger: "manual",
    });
    started.push({ key: row.key, jobId: job.id });
  }
  return started;
}
