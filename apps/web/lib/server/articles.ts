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
import { countDistinct, desc, eq, sql } from "drizzle-orm";
import { getDb } from "./db";

const iso = (value: Date | string): string => new Date(value).toISOString();

/**
 * One page of the items, newest first: by the publication time, else by the fetch time. Offset pages,
 * so that a person can go to any page number.
 */
export async function listArticles(query: ArticleListQuery): Promise<ArticleListResponse> {
  const db = getDb();
  const newest = sql`coalesce(${article.publishedAt}, ${article.fetchedAt})`;

  const [rows, [totals]] = await Promise.all([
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
      .orderBy(desc(newest), desc(article.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db
      .select({
        total: sql<number>`count(*)::int`,
        sources: countDistinct(article.sourceId),
        live: sql<number>`(count(*) filter (where ${article.dataOrigin} = 'live'))::int`,
      })
      .from(article),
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
    sources: Number(totals?.sources ?? 0),
    live: totals?.live ?? 0,
  } satisfies ArticleListResponse);
}
