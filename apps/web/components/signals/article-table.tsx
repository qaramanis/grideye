"use client";

// The table of the fetched items (the page /monitoring/signals): every article that a source gave, before
// the pipeline filters it, newest first. TanStack Query owns the data in the browser: the first page
// comes from the server render, the other pages from GET /api/articles. No data fetch in `useEffect`
// (CLAUDE.md §10). The table shows only the title, the link and the outlet of an item (CLAUDE.md §8).
import {
  ARTICLE_PAGE_SIZES,
  type ArticleListItem,
  type ArticleStage,
  GDELT_ATTRIBUTION,
} from "@grideye/shared";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CircleAlert,
} from "lucide-react";
import { useRef, useState } from "react";
import { DataOriginBadge } from "@/components/data-origin-badge";
import { SourceTierTag } from "@/components/source-tier";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { formatCount, formatUtcDate, formatUtcTime } from "@/lib/format";
import { ARTICLE_FIRST_PAGE, type ArticlePage, articleQueries } from "@/lib/queries/articles";
import { cn } from "@/lib/utils";
import { ArticleTableSkeleton } from "./article-table-skeleton";

/** The rules of the pre-filter (`prefilter-v2`, apps/worker/src/enrich/prefilter.ts), in words. */
const PREFILTER_RULES: Record<string, { passed: boolean; label: string }> = {
  tracked_name: { passed: true, label: "names a tracked project or a TSO" },
  grid_incident: { passed: true, label: "reports a grid incident" },
  official_source: { passed: true, label: "official source with a signal" },
  category_and_grid: { passed: true, label: "risk word and grid word" },
  anchor_similarity: { passed: true, label: "close to a risk topic" },
  no_grid_context: { passed: false, label: "no grid or energy word" },
  no_risk_signal: { passed: false, label: "no risk word" },
  no_signal: { passed: false, label: "no signal" },
};

const STAGES: Record<ArticleStage, string> = {
  pending: "Waits for the pre-filter",
  skipped: "Skipped",
  embedded: "Passed",
  clustered: "Passed",
  classified: "Passed",
  failed: "The enrich step failed",
};

/** What the pipeline did with the item: the result of the pre-filter, and its rule. */
function PipelineCell({ item }: { item: ArticleListItem }) {
  const rule = item.prefilterRule ? PREFILTER_RULES[item.prefilterRule] : undefined;
  const skipped = item.stage === "skipped";
  return (
    <>
      <span
        className={cn(
          skipped ? "text-muted-foreground" : "text-foreground",
          item.stage === "failed" && "text-critical",
        )}
      >
        {STAGES[item.stage]}
      </span>
      {rule ? (
        <span className="block text-xs text-muted-foreground">{rule.label}</span>
      ) : item.prefilterRule ? (
        <span className="block font-mono text-xs text-muted-foreground">{item.prefilterRule}</span>
      ) : null}
    </>
  );
}

function PageSizeSelect({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <label className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
      Rows per page
      <span className="relative">
        <select
          className="h-7 cursor-pointer appearance-none rounded-lg border border-input bg-card pr-7 pl-2.5 text-[0.8125rem] text-foreground-soft tabular-nums outline-none transition-[border-color,box-shadow] duration-150 ease-out hover:border-input-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring-soft"
          value={value}
          onChange={(change) => onChange(Number(change.target.value))}
        >
          {ARTICLE_PAGE_SIZES.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
      </span>
    </label>
  );
}

export function ArticleTable() {
  const queryClient = useQueryClient();
  const [position, setPosition] = useState<ArticlePage>(ARTICLE_FIRST_PAGE);
  const topRef = useRef<HTMLDivElement>(null);
  const query = useQuery({
    ...articleQueries.page(position),
    // The rows of the last page stay in the table while the new page loads.
    placeholderData: keepPreviousData,
  });

  if (query.isPending) return <ArticleTableSkeleton />;

  if (query.isError && !query.data) {
    return (
      <Alert variant="destructive" className="mt-6">
        <CircleAlert aria-hidden="true" />
        <AlertTitle>The fetched items did not load.</AlertTitle>
        <AlertDescription>
          <p>
            The web app got no answer from the database. Make sure that the stack runs, then try
            again.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {query.isFetching ? "Trying…" : "Try again"}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  const { items, total, sources, live } = query.data;
  const lastPage = Math.max(1, Math.ceil(total / position.pageSize));
  // A page after the end (the total got smaller) shows the last page.
  const page = Math.min(position.page, lastPage);
  const first = total === 0 ? 0 : (page - 1) * position.pageSize + 1;
  const last = Math.min(page * position.pageSize, total);
  const showsGdelt = items.some((item) => item.sourceKind === "gdelt");

  const goTo = (target: number) => {
    setPosition({ ...position, page: Math.min(Math.max(1, target), lastPage) });
    // After a click at the bottom of a long page, the new page starts at the top of the table.
    const top = topRef.current;
    if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: "start" });
  };
  // The next page loads when the pointer or the focus comes to its button, so that the click shows it
  // at once.
  const prefetch = (target: number) => {
    if (target < 1 || target > lastPage) return;
    void queryClient.prefetchQuery(articleQueries.page({ ...position, page: target }));
  };

  if (total === 0) {
    return (
      <div className="mt-6 rounded-xl border bg-card px-5 py-8 sm:px-6">
        <p className="font-semibold tracking-[-0.01em]">No items yet.</p>
        <p className="mt-1 max-w-[60ch] text-sm leading-relaxed text-pretty text-muted-foreground">
          No source gave an item. Start the sources in the worker (POST /admin/ingest/run-all), then
          load this page again.
        </p>
      </div>
    );
  }

  return (
    <div ref={topRef} className="scroll-mt-14">
      <p className="mt-2 text-base leading-normal text-foreground-soft">
        {formatCount(total)} items from {formatCount(sources)}{" "}
        {sources === 1 ? "source" : "sources"}, as the sources gave them, before the pipeline
        filters them.{live === total ? " All items are live data." : null}
      </p>

      {query.isError ? (
        <Alert className="mt-6">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>The page did not load.</AlertTitle>
          <AlertDescription>The table shows the last page that loaded.</AlertDescription>
        </Alert>
      ) : null}

      <div className="mt-6 overflow-hidden rounded-xl border bg-card">
        <div className="overflow-x-auto">
          <table
            className={cn(
              "w-full min-w-[56rem] text-left text-sm transition-opacity duration-200 ease-out",
              query.isPlaceholderData && "opacity-60",
            )}
            aria-busy={query.isPlaceholderData}
          >
            <caption className="sr-only">
              Fetched items, page {page} of {lastPage}, newest first
            </caption>
            <thead className="border-b bg-secondary text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="w-32 px-4 py-2.5 font-medium">
                  Published
                </th>
                <th scope="col" className="min-w-72 px-4 py-2.5 font-medium">
                  Title
                </th>
                <th scope="col" className="w-56 px-4 py-2.5 font-medium">
                  Source
                </th>
                <th scope="col" className="w-20 px-4 py-2.5 font-medium">
                  Language
                </th>
                <th scope="col" className="w-52 px-4 py-2.5 font-medium">
                  Pre-filter
                </th>
                <th scope="col" className="w-32 px-4 py-2.5 font-medium">
                  Fetched
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((item) => (
                <tr key={item.id} className="align-top transition-colors hover:bg-muted">
                  <td className="px-4 py-2.5 whitespace-nowrap tabular-nums">
                    {item.publishedAt ? (
                      <>
                        {formatUtcDate(item.publishedAt)}
                        <span className="block text-xs text-muted-foreground">
                          {formatUtcTime(item.publishedAt)}
                        </span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">No date</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-pretty text-foreground underline-offset-[3px] hover:text-primary hover:underline"
                    >
                      {item.title}
                    </a>
                    {item.dataOrigin !== "live" ? (
                      <DataOriginBadge origin={item.dataOrigin} className="ml-2 align-middle" />
                    ) : null}
                    {item.outlet ? (
                      <span className="block text-xs text-muted-foreground">{item.outlet}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="flex items-start gap-1.5">
                      <SourceTierTag tier={item.sourceTier} className="mt-0.5 shrink-0" />
                      <span className="text-foreground-soft">{item.sourceName}</span>
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-foreground-soft uppercase">
                    {item.language ?? "—"}
                  </td>
                  <td className="px-4 py-2.5">
                    <PipelineCell item={item} />
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-foreground-soft">
                    {formatUtcDate(item.fetchedAt)}
                    <span className="block text-xs text-muted-foreground">
                      {formatUtcTime(item.fetchedAt)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <nav
          aria-label="Pages of the table"
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-4 py-2.5"
        >
          <PageSizeSelect
            value={position.pageSize}
            onChange={(pageSize) => setPosition({ page: 1, pageSize })}
          />
          <div className="flex items-center gap-3">
            <p className="text-[0.8125rem] text-muted-foreground tabular-nums" aria-live="polite">
              {formatCount(first)}–{formatCount(last)} of {formatCount(total)}
            </p>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="First page"
                disabled={page === 1}
                onClick={() => goTo(1)}
              >
                <ChevronsLeft aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="Previous page"
                disabled={page === 1}
                onPointerEnter={() => prefetch(page - 1)}
                onFocus={() => prefetch(page - 1)}
                onClick={() => goTo(page - 1)}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
              <span className="px-2 text-[0.8125rem] text-foreground-soft tabular-nums">
                Page {formatCount(page)} of {formatCount(lastPage)}
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="Next page"
                disabled={page === lastPage}
                onPointerEnter={() => prefetch(page + 1)}
                onFocus={() => prefetch(page + 1)}
                onClick={() => goTo(page + 1)}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="Last page"
                disabled={page === lastPage}
                onPointerEnter={() => prefetch(lastPage)}
                onFocus={() => prefetch(lastPage)}
                onClick={() => goTo(lastPage)}
              >
                <ChevronsRight aria-hidden="true" />
              </Button>
            </div>
          </div>
        </nav>
      </div>

      <p className="mt-4 max-w-[72ch] text-xs leading-relaxed text-pretty text-muted-foreground">
        The table shows the title, the link and the outlet of each item. The text of the articles
        stays internal. The pre-filter is the first step of the pipeline: it uses rules, not Claude,
        and only the items that pass go on to the events.
        {showsGdelt ? (
          <>
            {" "}
            {GDELT_ATTRIBUTION.text}{" "}
            <a
              href={GDELT_ATTRIBUTION.url}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-primary-border underline-offset-[3px] transition-colors duration-150 hover:text-foreground hover:decoration-foreground"
            >
              gdeltproject.org
            </a>
          </>
        ) : null}
      </p>
    </div>
  );
}
