// The daily digest `digest-v1` (TASKS.md T6.2), an interim report until the brief `brief-v1` of T6.1
// exists. Code builds it from the active events of the last 24 hours, with no LLM call: the headlines and
// summaries are the stored ones. It is stored in `brief` (one row for each day and version), and a
// `notify` job sends it. "Make now" on the same day writes the row again and sends it again.
import { brief, event } from "@grideye/db";
import { and, desc, eq, gte, ne, sql } from "drizzle-orm";
import { DIGEST } from "../config";
import type { AppContext } from "../context";
import type { Logger } from "../logger";
import { type DigestContent, digestContentSchema } from "../notify/compose";
import { loadEventFacts } from "../notify/facts";
import { addJob } from "../queues";

const DATE_IN_ZONE = new Intl.DateTimeFormat("en-CA", {
  timeZone: DIGEST.timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** `YYYY-MM-DD` of a time in Europe/Brussels. */
export function dateInZone(time: Date): string {
  return DATE_IN_ZONE.format(time);
}

export async function runDigest(context: AppContext, log: Logger) {
  const { db, queues } = context;
  const windowEnd = new Date();
  const windowStart = new Date(windowEnd.getTime() - DIGEST.windowHours * 3600_000);

  // The active events are the events to act on (gate-v1): the most urgent first, then the newest.
  const rows = await db
    .select({ id: event.id, relevance: event.relevance })
    .from(event)
    // A staged demo event (synthetic, `pnpm demo:emergency`) is never in the daily report.
    .where(
      and(
        eq(event.status, "active"),
        gte(event.lastSeenAt, windowStart),
        ne(event.dataOrigin, "synthetic"),
      ),
    )
    .orderBy(desc(event.relevance), desc(event.lastSeenAt), event.id);
  const actNow = rows.filter((row) => (row.relevance ?? 0) >= 3).length;
  const items = await loadEventFacts(
    db,
    rows.slice(0, DIGEST.maxItems).map((row) => row.id),
  );

  const content: DigestContent = digestContentSchema.parse({
    version: DIGEST.version,
    date: dateInZone(windowEnd),
    windowHours: DIGEST.windowHours,
    windowEnd: windowEnd.toISOString(),
    status: actNow > 0 ? "stay_alert" : "calm",
    total: rows.length,
    actNow,
    items,
  });
  const sources = items
    .filter((item) => item.source)
    .map((item) => ({ eventId: item.eventId, url: item.source?.url, outlet: item.source?.outlet }));

  const [row] = await db
    .insert(brief)
    .values({
      date: content.date,
      language: "en",
      version: DIGEST.version,
      status: "ready",
      content,
      sources,
    })
    .onConflictDoUpdate({
      target: [brief.date, brief.language, brief.version],
      set: { status: "ready", content, sources, updatedAt: sql`now()` },
    })
    .returning({ id: brief.id, updatedAt: brief.updatedAt });
  if (!row) throw new Error("the digest row was not written");

  // The job id holds the version of the row: the same row is sent once, a new version once more.
  await addJob(
    queues,
    "notify",
    { kind: "brief", briefId: row.id },
    { jobId: `brief-${row.id}-${row.updatedAt.getTime()}` },
  );
  log.info({ briefId: row.id, date: content.date, total: content.total, actNow }, "digest made");
  return { status: "done", briefId: row.id, date: content.date, total: content.total, actNow };
}
