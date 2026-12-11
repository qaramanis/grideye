// Read model of the event list (TASKS.md T7.2). The server component and GET /api/events use the same
// function, and the answer is checked with the Zod DTO. Article text never leaves this module: an item
// has only the title, the link, the outlet and our own summary (CLAUDE.md §8).
import "server-only";
import { event } from "@grideye/db";
import {
  type EventListItem,
  type EventListQuery,
  type EventListResponse,
  type EventScenario,
  type EventSource,
  EVENT_KINDS,
  eventKindSchema,
  eventListResponseSchema,
  eventPointSchema,
  eventStatusReasonSchema,
  type MapEventsResponse,
  mapEventsResponseSchema,
  riskCategorySchema,
  SCENARIO_RUN_KIND,
} from "@grideye/shared";
import { and, asc, desc, eq, gte, inArray, isNotNull, ne, type SQL, sql } from "drizzle-orm";
import { getDb } from "./db";

const SOURCES_PER_EVENT = 5;
/** The newest scenarios of an event that its item shows (TASKS.md T7.17). */
const SCENARIOS_PER_EVENT = 3;
// `<relevance>|<last seen, with microseconds>|<event id>`. The relevance of an event with no rating is -1.
const CURSOR_PATTERN =
  /^(-1|[0-3])\|(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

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

interface ScenarioRow extends Record<string, unknown> {
  event_id: string;
  run_id: string;
  title: string | null;
  finished_at: Date | string;
  total: number;
}

interface TotalsRow extends Record<string, unknown> {
  active: number;
  dismissed: number;
  candidate: number;
  merged: number;
  articles: number;
  skipped: number;
  sources: number;
  unclassified: number;
  last_ingest: Date | string | null;
}

/**
 * The list is in this order: the events that need action first (relevance 3, then 2), and inside one
 * level the newest first. An event with no rating comes last.
 */
const rank = sql<number>`coalesce(${event.relevance}, -1)`;

export async function listEvents(
  query: Omit<EventListQuery, "view"> & Partial<Pick<EventListQuery, "view">>,
): Promise<EventListResponse> {
  const db = getDb();
  const view = query.view ?? "important";

  // The gate (`gate-v1`): the default list holds only the active events. A merged event has no
  // articles (its story is in another event), so no view shows it.
  const inView = view === "important" ? eq(event.status, "active") : ne(event.status, "merged");
  const filters: SQL[] = [inView];
  if (query.cursor) {
    const cursor = CURSOR_PATTERN.exec(query.cursor);
    if (!cursor) throw new InvalidCursorError("the cursor is not valid");
    filters.push(
      sql`(${rank}, ${event.lastSeenAt}, ${event.id}) < (${Number(cursor[1])}::int, ${cursor[2]}::timestamptz, ${cursor[3]}::uuid)`,
    );
  }
  if (query.evidence) filters.push(eq(event.evidenceStatus, query.evidence));
  if (query.minConfidence !== undefined) {
    // The column is a 4-byte float: 0.6 is stored as 0.60000002. The small margin keeps a value that is
    // equal to the limit.
    filters.push(gte(event.confidence, query.minConfidence / 100 - 1e-4));
  }
  if (query.category) filters.push(sql`${event.categories} @> array[${query.category}]::text[]`);
  if (query.kind) filters.push(eq(event.kind, query.kind));
  if (query.country) filters.push(eq(event.country, query.country));

  // The values of the filters: the kinds and the countries of the events of the view, with no other
  // filter, so that a filter never offers a value with no event.
  const optionsQuery = Promise.all([
    db
      .selectDistinct({ kind: event.kind })
      .from(event)
      .where(and(inView, isNotNull(event.kind))),
    db
      .selectDistinct({ country: event.country })
      .from(event)
      .where(and(inView, isNotNull(event.country)))
      .orderBy(asc(event.country)),
  ]);

  // One row more than the page: it shows that a next page exists.
  const rows = await db
    .select({
      id: event.id,
      title: event.title,
      headline: event.headline,
      summary: event.summary,
      kind: event.kind,
      status: event.status,
      statusReason: event.statusReason,
      rank,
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
    .where(and(...filters))
    .orderBy(desc(rank), desc(event.lastSeenAt), desc(event.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > query.limit && last ? `${last.rank}|${last.cursorTime}|${last.id}` : null;

  const sourcesByEvent = new Map<string, EventSource[]>();
  const scenariosByEvent = new Map<string, { items: EventScenario[]; total: number }>();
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

    // The scenarios that people made from these events in the scenario chat: stored engine runs that
    // name the event (`sim_run.inputs.grideye.event.id`). The newest first.
    const eventIds = sql.join(
      page.map((row) => sql`${row.id}`),
      sql`, `,
    );
    const scenarioRows = await db.execute<ScenarioRow>(sql`
      select event_id, run_id, title, finished_at, total
      from (
        select r.inputs->'grideye'->'event'->>'id' as event_id, r.id as run_id,
               r.outputs->>'title' as title, coalesce(r.finished_at, r.created_at) as finished_at,
               row_number() over (
                 partition by r.inputs->'grideye'->'event'->>'id'
                 order by coalesce(r.finished_at, r.created_at) desc, r.id
               ) as position,
               (count(*) over (partition by r.inputs->'grideye'->'event'->>'id'))::int as total
        from sim_run r
        where r.kind = ${SCENARIO_RUN_KIND} and r.status = 'succeeded'
          and r.inputs->'grideye'->'event'->>'id' in (${eventIds})
      ) ranked
      where position <= ${SCENARIOS_PER_EVENT}
      order by event_id, position
    `);
    for (const row of scenarioRows) {
      const entry = scenariosByEvent.get(row.event_id) ?? { items: [], total: Number(row.total) };
      entry.items.push({
        runId: row.run_id,
        title: row.title ?? "Scenario",
        finishedAt: iso(row.finished_at),
      });
      scenariosByEvent.set(row.event_id, entry);
    }
  }

  const [totals] = await db.execute<TotalsRow>(sql`
    select
      (select count(*)::int from event where status = 'active') as active,
      (select count(*)::int from event where status = 'dismissed') as dismissed,
      (select count(*)::int from event where status = 'candidate') as candidate,
      (select count(*)::int from event where status = 'merged') as merged,
      (select count(*)::int from article) as articles,
      (select count(*)::int from article where enrich_status = 'skipped') as skipped,
      (select count(*)::int from source where enabled) as sources,
      (select count(*)::int from event where classified_at is null and status <> 'merged') as unclassified,
      (select max(finished_at) from ingest_run where status = 'succeeded') as last_ingest
  `);

  const active = totals?.active ?? 0;
  const items: EventListItem[] = page.map((row) => ({
    id: row.id,
    title: row.title,
    headline: row.headline,
    summary: row.summary,
    // A key that this version does not have is left out, as for the categories below.
    kind: eventKindSchema.safeParse(row.kind).data ?? null,
    status: row.status,
    statusReason: eventStatusReasonSchema.safeParse(row.statusReason).data ?? null,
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
    scenarios: scenariosByEvent.get(row.id)?.items ?? [],
    scenarioCount: scenariosByEvent.get(row.id)?.total ?? 0,
  }));

  const [kindRows, countryRows] = await optionsQuery;
  const kinds = new Set(kindRows.map((row) => row.kind));

  return eventListResponseSchema.parse({
    items,
    nextCursor,
    options: {
      kinds: EVENT_KINDS.filter((kind) => kinds.has(kind)),
      countries: countryRows.flatMap(({ country }) => (country ? [country] : [])),
    },
    totals: {
      events:
        view === "important"
          ? active
          : active + (totals?.dismissed ?? 0) + (totals?.candidate ?? 0),
      activeEvents: active,
      dismissedEvents: totals?.dismissed ?? 0,
      candidateEvents: totals?.candidate ?? 0,
      mergedEvents: totals?.merged ?? 0,
      articles: totals?.articles ?? 0,
      skippedArticles: totals?.skipped ?? 0,
      sources: totals?.sources ?? 0,
      unclassifiedEvents: totals?.unclassified ?? 0,
      lastIngestAt: totals?.last_ingest ? iso(totals.last_ingest) : null,
    },
  } satisfies EventListResponse);
}

/** The map shows at most this number of events. */
const MAP_MAX_EVENTS = 300;

/**
 * The active events with a point, for the pins of the map (TASKS.md T7.8). Each item is the item of the
 * event list (the same headline, summary, confidence and sources) plus its point. The point comes from
 * the Claude classification (classify-v4); `event.location` holds it, and the classification JSON holds
 * its name and its basis.
 */
export async function listMapEvents(): Promise<MapEventsResponse> {
  const events: EventListItem[] = [];
  let cursor: string | undefined;
  do {
    const page = await listEvents({ view: "important", limit: 100, cursor });
    events.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor && events.length < MAP_MAX_EVENTS);

  const ids = events.slice(0, MAP_MAX_EVENTS).map((item) => item.id);
  const points =
    ids.length === 0
      ? []
      : await getDb()
          .select({
            id: event.id,
            // A point gives itself; a later shape (a line, an area) gives its centre.
            latitude: sql<number>`ST_Y(ST_Centroid(${event.location}))`,
            longitude: sql<number>`ST_X(ST_Centroid(${event.location}))`,
            precision: event.locationPrecision,
            name: sql<string | null>`${event.classification}->'location'->>'name'`,
            basis: sql<string | null>`${event.classification}->'location'->>'basis'`,
          })
          .from(event)
          .where(and(inArray(event.id, ids), isNotNull(event.location)));

  const pointById = new Map(points.map((point) => [point.id, point]));
  const items = events.slice(0, MAP_MAX_EVENTS).flatMap((item) => {
    const point = pointById.get(item.id);
    // `unknown` is the value of an event with no point: it has no pin.
    if (!point || point.precision === "unknown") return [];
    return [
      {
        ...item,
        point: {
          latitude: Number(point.latitude),
          longitude: Number(point.longitude),
          precision: point.precision,
          name: point.name,
          basis: eventPointSchema.shape.basis.catch(null).parse(point.basis),
        },
      },
    ];
  });

  return mapEventsResponseSchema.parse({
    items,
    unplacedEvents: events.length - items.length,
  } satisfies MapEventsResponse);
}
