// Reads the fields of events that the alert bot shows (compose.ts), with the link of the representative
// article. The link, the outlet and the title are the only article fields that leave GRIDEYE (CLAUDE.md §8).
import { article, type Db, event } from "@grideye/db";
import { eq, inArray } from "drizzle-orm";
import type { EventFacts } from "./compose";

/** The facts of the events, in the order of `ids`. An id with no event is not in the result. */
export async function loadEventFacts(db: Db, ids: string[]): Promise<EventFacts[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      eventId: event.id,
      headline: event.headline,
      title: event.title,
      summary: event.summary,
      kind: event.kind,
      categories: event.categories,
      placeName: event.placeName,
      country: event.country,
      relevance: event.relevance,
      evidenceStatus: event.evidenceStatus,
      confidence: event.confidence,
      sourceCount: event.sourceCount,
      lastSeenAt: event.lastSeenAt,
      classifyVersion: event.classifyVersion,
      url: article.url,
      outlet: article.outlet,
    })
    .from(event)
    .leftJoin(article, eq(article.id, event.representativeArticleId))
    .where(inArray(event.id, ids));

  const byId = new Map<string, EventFacts>(
    rows.map((row) => [
      row.eventId,
      {
        eventId: row.eventId,
        // The headline is our own text. Before the classification only the article title exists.
        headline: row.headline ?? row.title,
        summary: row.summary,
        kind: row.kind,
        categories: row.categories,
        placeName: row.placeName,
        country: row.country,
        relevance: row.relevance ?? 0,
        evidenceStatus: row.evidenceStatus,
        confidence: row.confidence,
        sourceCount: row.sourceCount,
        lastSeenAt: row.lastSeenAt.toISOString(),
        // With no outlet, the message shows the host of the link, as the event page does. The name of
        // the feed can be wrong: a DG Energy feed item can link to eib.org.
        source: row.url ? { url: row.url, outlet: row.outlet } : null,
        classifyVersion: row.classifyVersion,
      },
    ]),
  );
  return ids.map((id) => byId.get(id)).filter((facts): facts is EventFacts => facts !== undefined);
}
