// The interim alert rule `alert-v0` (TASKS.md T6.2), until the rules `alert-v1` of T4.3 exist: an active
// event with the action level 3 ("act now") makes one alert, and the alert adds one `notify` job.
// The unique key (event, rules version) of `alert` makes the scan idempotent: a second scan, or a second
// worker, makes no second alert.
import { alert, event } from "@grideye/db";
import { and, eq, gte, isNotNull, lte, notExists, or, type SQL } from "drizzle-orm";
import { ALERT } from "../config";
import type { AppContext } from "../context";
import type { Logger } from "../logger";
import { addJob } from "../queues";

/** Adds the alert scan. Calls inside a few seconds add no second job. */
export async function requestAlertScan(context: AppContext): Promise<void> {
  await addJob(
    context.queues,
    "score",
    { kind: "alerts" },
    { deduplication: { id: "alerts", ttl: 5_000 } },
  );
}

export async function runAlertScan(context: AppContext, log: Logger) {
  const { db, queues } = context;
  const now = Date.now();
  // Wait for the merge check, so that two events of one story do not alert two times. With no merge
  // step (no API key), or after the wait, the event alerts without it.
  const mergeDone: SQL | undefined = context.merger
    ? or(
        isNotNull(event.mergeCheckedAt),
        lte(event.classifiedAt, new Date(now - ALERT.mergeWaitMinutes * 60_000)),
      )
    : undefined;

  const candidates = await db
    .select({
      id: event.id,
      relevance: event.relevance,
      relevanceReason: event.relevanceReason,
      evidenceStatus: event.evidenceStatus,
    })
    .from(event)
    .where(
      and(
        eq(event.status, "active"),
        gte(event.relevance, ALERT.minRelevance),
        gte(event.lastSeenAt, new Date(now - ALERT.windowHours * 3600_000)),
        mergeDone,
        notExists(
          db
            .select({ id: alert.id })
            .from(alert)
            .where(and(eq(alert.eventId, event.id), eq(alert.rulesVersion, ALERT.version))),
        ),
      ),
    );

  let created = 0;
  for (const row of candidates) {
    const relevance = row.relevance ?? ALERT.minRelevance;
    const [inserted] = await db
      .insert(alert)
      .values({
        eventId: row.id,
        severity: relevance,
        reason: `Action level ${relevance} (act now) from the classification.${row.relevanceReason ? ` ${row.relevanceReason}` : ""}`,
        evidenceStatus: row.evidenceStatus,
        rulesVersion: ALERT.version,
      })
      .onConflictDoNothing()
      .returning({ id: alert.id });
    if (!inserted) continue;
    created += 1;
    // One notify job for each alert, also when this scan runs again.
    await addJob(
      queues,
      "notify",
      { kind: "alert", alertId: inserted.id },
      { jobId: `alert-${inserted.id}` },
    );
    log.info({ eventId: row.id, alertId: inserted.id, evidence: row.evidenceStatus }, "alert made");
  }
  return { status: "done", rules: ALERT.version, candidates: candidates.length, created };
}
