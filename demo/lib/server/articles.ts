// Read model of the fetched items (the page /monitoring/signals), on the demo snapshot: every article
// that a source gave, before the pipeline filters it. The snapshot (`articles.json`) holds all items,
// newest first; the filters and the pages run in memory. Article text is not in the snapshot: an item
// has only the title, the link and the outlet (CLAUDE.md §8).
import "server-only";
import {
  type ArticleListItem,
  type ArticleListQuery,
  type ArticleListResponse,
  articleListResponseSchema,
} from "@grideye/shared";
import { requireSnapshotJson } from "./snapshot";

interface ArticlesSnapshot {
  items: ArticleListItem[];
  all: number;
  live: number;
  options: ArticleListResponse["options"];
}

/** The enrich stages after the pre-filter: the item passed it. */
const PASSED_STAGES: readonly string[] = ["embedded", "clustered", "classified"];

/** One page of the items that match the filters, newest first. Offset pages, as in apps/web. */
export async function listArticles(query: ArticleListQuery): Promise<ArticleListResponse> {
  const snapshot = await requireSnapshotJson<ArticlesSnapshot>("articles.json");
  // An item names its source; the filter gives the id of the source.
  const sourceName = query.sourceId
    ? (snapshot.options.sources.find((source) => source.id === query.sourceId)?.name ?? null)
    : undefined;

  const matches = snapshot.items.filter(
    (item) =>
      (query.result !== "passed" || PASSED_STAGES.includes(item.stage)) &&
      (query.result !== "skipped" || item.stage === "skipped") &&
      (!query.rule || item.prefilterRule === query.rule) &&
      (!query.language || item.language === query.language) &&
      (sourceName === undefined || item.sourceName === sourceName) &&
      (!query.tier || item.sourceTier === query.tier),
  );
  const start = (query.page - 1) * query.pageSize;

  return articleListResponseSchema.parse({
    items: matches.slice(start, start + query.pageSize),
    page: query.page,
    pageSize: query.pageSize,
    total: matches.length,
    all: snapshot.all,
    live: snapshot.live,
    options: snapshot.options,
  } satisfies ArticleListResponse);
}
