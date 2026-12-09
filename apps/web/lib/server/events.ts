// Read model of the event list (TASKS.md T7.2). The server component and GET /api/events use the same
// function, and the answer is checked with the Zod DTO. Article text never leaves this module: an item
// has only the title, the link, the outlet and our own summary (CLAUDE.md §8).
import "server-only";
import { event } from "@grideye/db";
import {
  type EventListItem,
  type EventListQuery,
  type EventListResponse,
  type EventSource,
  eventListResponseSchema,
  riskCategorySchema,
} from "@grideye/shared";
import { and, desc, eq, type SQL, sql } from "drizzle-orm";
import { getDb } from "./db";

const SOURCES_PER_EVENT = 5;
const CURSOR_PATTERN =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** The query has a cursor that this API did not make. */
export class InvalidCursorError extends Error {
  override readonly name = "InvalidCursorError";
}

const iso = (value: Date | string): string => new Date(value).toISOString();

interface SourceRow extends Record<string, unknown> {
  event_id: string;
  article_id: string;
  title: string;
  url: string;
  outlet: string | null;
  language: string | null;
  published_at: Date | string | null;
  tier: number;
  source_name: string;
  kind: string;
  is_syndicated_copy: boolean;
  is_representative: boolean;
}

interface TotalsRow extends Record<string, unknown> {
  events: number;
  articles: number;
  skipped: number;
  sources: number;
  unclassified: number;
  last_ingest: Date | string | null;
}

export async function listEvents(query: EventListQuery): Promise<EventListResponse> {
  const db = getDb();

  const filters: SQL[] = [];
  if (query.cursor) {
    const cursor = CURSOR_PATTERN.exec(query.cursor);
    if (!cursor) throw new InvalidCursorError("the cursor is not valid");
    filters.push(
      sql`(${event.lastSeenAt}, ${event.id}) < (${cursor[1]}::timestamptz, ${cursor[2]}::uuid)`,
    );
  }
  if (query.evidence) filters.push(eq(event.evidenceStatus, query.evidence));
  if (query.category) filters.push(sql`${event.categories} @> array[${query.category}]::text[]`);

  // One row more than the page: it shows that a next page exists.
  const rows = await db
    .select({
      id: event.id,
      title: event.title,
      summary: event.summary,
      evidenceStatus: event.evidenceStatus,
      confidence: event.confidence,
      categories: event.categories,
      classifyVersion: event.classifyVersion,
      relevance: event.relevance,
      relevanceReason: event.relevanceReason,
      permitStage: event.permitStage,
      placeName: event.placeName,
      country: event.country,
      firstSeenAt: event.firstSeenAt,
      lastSeenAt: event.lastSeenAt,
      articleCount: event.articleCount,
      sourceCount: event.sourceCount,
      dataOrigin: event.dataOrigin,
      // The full microseconds of the database: a JavaScript date would lose three digits.
      cursorTime: sql<string>`to_char(${event.lastSeenAt} at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    })
    .from(event)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(event.lastSeenAt), desc(event.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  const nextCursor = rows.length > query.limit && last ? `${last.cursorTime}|${last.id}` : null;

  const sourcesByEvent = new Map<string, EventSource[]>();
  if (page.length > 0) {
    const ids = sql.join(
      page.map((row) => sql`${row.id}::uuid`),
      sql`, `,
    );
    // The representative article first, then the newest ones.
    const sourceRows = await db.execute<SourceRow>(sql`
      select *
      from (
        select ea.event_id, a.id as article_id, a.title, a.url, a.outlet, a.language, a.published_at,
               s.tier, s.name as source_name, s.kind, ea.is_syndicated_copy, ea.is_representative,
               row_number() over (
                 partition by ea.event_id
                 order by ea.is_representative desc, ea.is_syndicated_copy asc,
                          a.published_at desc nulls last, a.id
               ) as position
        from event_article ea
        join article a on a.id = ea.article_id
        join source s on s.id = a.source_id
        where ea.event_id in (${ids})
      ) ranked
      where position <= ${SOURCES_PER_EVENT}
      order by event_id, position
    `);
    for (const row of sourceRows) {
      const list = sourcesByEvent.get(row.event_id) ?? [];
      list.push({
        articleId: row.article_id,
        title: row.title,
        url: row.url,
        outlet: row.outlet,
        language: row.language,
        publishedAt: row.published_at ? iso(row.published_at) : null,
        sourceTier: Number(row.tier),
        sourceName: row.source_name,
        viaGdelt: row.kind === "gdelt",
        isSyndicatedCopy: row.is_syndicated_copy,
        isRepresentative: row.is_representative,
      });
      sourcesByEvent.set(row.event_id, list);
    }
  }

  const [totals] = await db.execute<TotalsRow>(sql`
    select
      (select count(*)::int from event) as events,
      (select count(*)::int from article) as articles,
      (select count(*)::int from article where enrich_status = 'skipped') as skipped,
      (select count(*)::int from source where enabled) as sources,
      (select count(*)::int from event where classified_at is null) as unclassified,
      (select max(finished_at) from ingest_run where status = 'succeeded') as last_ingest
  `);

  const items: EventListItem[] = page.map((row) => ({
    id: row.id,
    title: row.title,
    summary: row.summary,
    evidenceStatus: row.evidenceStatus,
    confidence: row.confidence,
    // A key that the taxonomy does not have (an older taxonomy version) is left out.
    categories: row.categories.flatMap((key) => {
      const parsed = riskCategorySchema.safeParse(key);
      return parsed.success ? [parsed.data] : [];
    }),
    categoriesOrigin: row.classifyVersion ? "llm" : "rules",
    classifyVersion: row.classifyVersion,
    relevance: row.relevance,
    relevanceReason: row.relevanceReason,
    permitStage: row.permitStage,
    placeName: row.placeName,
    country: row.country,
    firstSeenAt: iso(row.firstSeenAt),
    lastSeenAt: iso(row.lastSeenAt),
    articleCount: row.articleCount,
    sourceCount: row.sourceCount,
    dataOrigin: row.dataOrigin,
    sources: sourcesByEvent.get(row.id) ?? [],
  }));

  return eventListResponseSchema.parse({
    items,
    nextCursor,
    totals: {
      events: totals?.events ?? 0,
      articles: totals?.articles ?? 0,
      skippedArticles: totals?.skipped ?? 0,
      sources: totals?.sources ?? 0,
      unclassifiedEvents: totals?.unclassified ?? 0,
      lastIngestAt: totals?.last_ingest ? iso(totals.last_ingest) : null,
    },
  } satisfies EventListResponse);
}
