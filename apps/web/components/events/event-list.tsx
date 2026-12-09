"use client";

// The plain event list of the home page (TASKS.md T7.1, T7.2). TanStack Query owns the data in the
// browser: the first page comes from the server render, the next pages and the refresh come from
// GET /api/events. No data fetch in `useEffect` (CLAUDE.md §10).
import {
  EVIDENCE_STATUSES,
  type EvidenceStatus,
  GDELT_ATTRIBUTION,
  RISK_CATEGORIES,
  RISK_CATEGORY_KEYS,
  type RiskCategory,
} from "@grideye/shared";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { EVIDENCE } from "@/components/evidence-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { formatCount, formatUtc, plural } from "@/lib/format";
import { type EventFilters, eventQueries } from "@/lib/queries/events";
import { cn } from "@/lib/utils";
import { EventCard } from "./event-card";
import { EventListSkeleton } from "./event-list-skeleton";

const REFRESH_MS = 60_000;
const SELECT_CLASS =
  "h-8 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function Filters({
  filters,
  onChange,
}: {
  filters: EventFilters;
  onChange: (filters: EventFilters) => void;
}) {
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      aria-label="Filters"
      onSubmit={(submit) => submit.preventDefault()}
    >
      <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
        Evidence
        <select
          className={SELECT_CLASS}
          value={filters.evidence ?? ""}
          onChange={(change) =>
            onChange({
              ...filters,
              evidence: (change.target.value || undefined) as EvidenceStatus | undefined,
            })
          }
        >
          <option value="">All</option>
          {EVIDENCE_STATUSES.map((status) => (
            <option key={status} value={status}>
              {EVIDENCE[status].label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
        Risk category
        <select
          className={SELECT_CLASS}
          value={filters.category ?? ""}
          onChange={(change) =>
            onChange({
              ...filters,
              category: (change.target.value || undefined) as RiskCategory | undefined,
            })
          }
        >
          <option value="">All</option>
          {RISK_CATEGORY_KEYS.map((key) => (
            <option key={key} value={key}>
              {RISK_CATEGORIES[key].label}
            </option>
          ))}
        </select>
      </label>
      {filters.evidence || filters.category ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange({})}>
          Clear filters
        </Button>
      ) : null}
    </form>
  );
}

export function EventList() {
  const [filters, setFilters] = useState<EventFilters>({});
  const query = useInfiniteQuery({
    ...eventQueries.list(filters),
    // The list of the last filter stays on the page while the new one loads.
    placeholderData: (previous) => previous,
    refetchInterval: REFRESH_MS,
  });

  const hasFilter = Boolean(filters.evidence || filters.category);
  const totals = query.data?.pages[0]?.totals;
  const events = query.data?.pages.flatMap((page) => page.items) ?? [];
  const showsGdelt = events.some((event) => event.sources.some((source) => source.viaGdelt));

  return (
    <div className="space-y-4">
      <Filters filters={filters} onChange={setFilters} />

      {query.isPending ? (
        <EventListSkeleton />
      ) : query.isError && !query.data ? (
        <Alert variant="destructive">
          <AlertTitle>The events did not load.</AlertTitle>
          <AlertDescription>
            <p>
              The web app got no answer from the database. Make sure that the stack runs, then try
              again.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-2"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {query.isFetching ? "Trying…" : "Try again"}
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <>
          {totals ? (
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">
                {plural(totals.events, "event", "events")}
              </span>{" "}
              from {plural(totals.articles, "article", "articles")} ·{" "}
              <span title="The rule pre-filter (no LLM) skips articles with no grid risk signal. They stay searchable.">
                {formatCount(totals.skippedArticles)} skipped by the rule filter
              </span>{" "}
              · {plural(totals.sources, "source", "sources")} on
              {totals.lastIngestAt ? ` · last ingest ${formatUtc(totals.lastIngestAt)}` : null}
            </p>
          ) : null}

          {totals && totals.unclassifiedEvents > 0 ? (
            <p className="text-xs text-muted-foreground">
              {plural(totals.unclassifiedEvents, "event waits", "events wait")} for the Claude
              classification. Until then, the categories come from keyword rules and an event has no
              summary.
            </p>
          ) : null}

          {query.isError ? (
            <Alert>
              <AlertTitle>The refresh failed.</AlertTitle>
              <AlertDescription>The list shows the last data that loaded.</AlertDescription>
            </Alert>
          ) : null}

          {events.length === 0 ? (
            <div className="rounded-xl border border-dashed p-8 text-center">
              <p className="font-medium">
                {hasFilter ? "No event matches these filters." : "No events yet."}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {hasFilter
                  ? "Clear the filters to see all events."
                  : "The pipeline has not made an event. Start the sources in the worker (POST /admin/ingest/run-all), then wait for this page to refresh."}
              </p>
            </div>
          ) : (
            <ul
              className={cn(
                "space-y-4 transition-opacity",
                query.isPlaceholderData && "opacity-60",
              )}
              aria-busy={query.isPlaceholderData}
            >
              {events.map((event) => (
                <li key={event.id}>
                  <EventCard event={event} />
                </li>
              ))}
            </ul>
          )}

          {query.hasNextPage ? (
            <div className="flex justify-center">
              <Button
                type="button"
                variant="outline"
                disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                {query.isFetchingNextPage ? "Loading…" : "Load more events"}
              </Button>
            </div>
          ) : null}

          {showsGdelt ? (
            <p className="text-xs text-muted-foreground">
              {GDELT_ATTRIBUTION.text}{" "}
              <a
                href={GDELT_ATTRIBUTION.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 hover:text-foreground"
              >
                gdeltproject.org
              </a>
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
