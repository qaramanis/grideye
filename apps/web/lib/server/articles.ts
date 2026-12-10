// Read model of the fetched items (the page /monitoring/signals): every article that a source gave,
// before the pipeline filters it. The server component and GET /api/articles use the same function, and
// the answer is checked with the Zod DTO. Article text never leaves this module: an item has only the
// title, the link and the outlet (CLAUDE.md §8).
import "server-only";
import { article, source } from "@grideye/db";
import {
  type ArticleListQuery,
  type ArticleListResponse,
  articleListResponseSchema,
} from "@grideye/shared";
import { and, asc, desc, eq, inArray, isNotNull, type SQL, sql } from "drizzle-orm";
import { getDb } from "./db";

const iso = (value: Date | string): string => new Date(value).toISOString();

/** The enrich stages after the pre-filter: the item passed it. */
const PASSED_STAGES = ["embedded", "clustered", "classified"] as const;

/** The conditions of the filters of the query. The caller joins `source` (for the tier). */
function filterConditions(query: ArticleListQuery): SQL[] {
  const conditions: SQL[] = [];
  if (query.result === "passed") conditions.push(inArray(article.enrichStatus, [...PASSED_STAGES]));
  if (query.result === "skipped") conditions.push(eq(article.enrichStatus, "skipped"));
  if (query.rule) conditions.push(sql`${article.signals}->>'rule' = ${query.rule}`);
  if (query.language) conditions.push(eq(article.language, query.language));
  if (query.sourceId) conditions.push(eq(article.sourceId, query.sourceId));
  if (query.tier) conditions.push(eq(source.tier, query.tier));
  return conditions;
}

/**
 * One page of the items that match the filters, newest first: by the publication time, else by the
 * fetch time. Offset pages, so that a person can go to any page number. The answer also gives the
 * values of the filters (the sources and the languages that gave an item).
 */
export async function listArticles(query: ArticleListQuery): Promise<ArticleListResponse> {
  const db = getDb();
  const newest = sql`coalesce(${article.publishedAt}, ${article.fetchedAt})`;
  const where = and(...filterConditions(query));

  const [rows, [totals], sources, languages] = await Promise.all([
    db
      .select({
        id: article.id,
        title: article.title,
        url: article.url,
        outlet: article.outlet,
        language: article.language,
        publishedAt: article.publishedAt,
        fetchedAt: article.fetchedAt,
        sourceName: source.name,
        sourceKind: source.kind,
        sourceTier: source.tier,
        stage: article.enrichStatus,
        prefilterRule: sql<string | null>`${article.signals}->>'rule'`,
        dataOrigin: article.dataOrigin,
      })
      .from(article)
      .innerJoin(source, eq(source.id, article.sourceId))
      .where(where)
      .orderBy(desc(newest), desc(article.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    // One pass for the count of the matches and the counts of all items.
    db
      .select({
        total: where
          ? sql<number>`(count(*) filter (where ${where}))::int`
          : sql<number>`count(*)::int`,
        all: sql<number>`count(*)::int`,
        live: sql<number>`(count(*) filter (where ${article.dataOrigin} = 'live'))::int`,
      })
      .from(article)
      .innerJoin(source, eq(source.id, article.sourceId)),
    db
      .select({ id: source.id, name: source.name, tier: source.tier })
      .from(source)
      .where(sql`exists (select 1 from ${article} where ${article.sourceId} = ${source.id})`)
      .orderBy(asc(source.tier), asc(source.name)),
    db
      .selectDistinct({ language: article.language })
      .from(article)
      .where(isNotNull(article.language))
      .orderBy(asc(article.language)),
  ]);

  return articleListResponseSchema.parse({
    items: rows.map((row) => ({
      ...row,
      publishedAt: row.publishedAt ? iso(row.publishedAt) : null,
      fetchedAt: iso(row.fetchedAt),
    })),
    page: query.page,
    pageSize: query.pageSize,
    total: totals?.total ?? 0,
    all: totals?.all ?? 0,
    live: totals?.live ?? 0,
    options: {
      sources,
      languages: languages.flatMap(({ language }) => (language ? [language] : [])),
    },
  } satisfies ArticleListResponse);
}
