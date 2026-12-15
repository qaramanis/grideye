// Retention (CLAUDE.md §8): article text is internal and has a time limit. This job deletes raw payloads
// after `expires_at`, and the internal text of articles that are older than RAW_RETENTION_DAYS. The
// title, the link, the outlet and our own summary stay.
import { article, type Db, rawPayload } from "@grideye/db";
import { and, isNotNull, lt, sql } from "drizzle-orm";

export async function runRetention(
  db: Db,
  retentionDays: number,
  now: Date = new Date(),
): Promise<{ rawPayloadsDeleted: number; articleTextsCleared: number }> {
  const deleted = await db
    .delete(rawPayload)
    .where(and(isNotNull(rawPayload.expiresAt), lt(rawPayload.expiresAt, now)))
    .returning({ id: rawPayload.id });
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 3600_000);
  const cleared = await db
    .update(article)
    .set({ body: null, updatedAt: sql`now()` })
    .where(and(isNotNull(article.body), lt(article.fetchedAt, cutoff)))
    .returning({ id: article.id });
  return { rawPayloadsDeleted: deleted.length, articleTextsCleared: cleared.length };
}
