// Reads the fields of events that the alert bot shows (compose.ts), with the link of the representative
// article. The link, the outlet and the title are the only article fields that leave GRIDEYE (CLAUDE.md §8).
import { article, type Db, event, weatherItem } from "@grideye/db";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { EventFacts, WeatherFacts } from "./compose";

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
      dataOrigin: event.dataOrigin,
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
        dataOrigin: row.dataOrigin,
      },
    ]),
  );
  return ids.map((id) => byId.get(id)).filter((facts): facts is EventFacts => facts !== undefined);
}

const sopFields = z.object({
  ruleId: z.string().nullable().catch(null),
  rule: z.string().nullable().catch(null),
  firstActions: z.array(z.string()).catch([]),
});

/** The facts of one weather forecast item, or null when its run is gone. */
export async function loadWeatherFacts(db: Db, id: string): Promise<WeatherFacts | null> {
  const [row] = await db
    .select({
      label: weatherItem.label,
      place: weatherItem.place,
      country: weatherItem.country,
      day: weatherItem.day,
      pct: weatherItem.pct,
      rule: weatherItem.rule,
      sop: weatherItem.sop,
    })
    .from(weatherItem)
    .where(eq(weatherItem.id, id))
    .limit(1);
  if (!row) return null;
  const sop = sopFields.safeParse(row.sop);
  return {
    label: row.label,
    place: row.place,
    country: row.country,
    day: row.day,
    pct: row.pct,
    rule: row.rule,
    sopRuleId: sop.success ? sop.data.ruleId : null,
    sopRule: sop.success ? sop.data.rule : null,
    firstActions: sop.success ? sop.data.firstActions.slice(0, 3) : [],
  };
}
