"use client";

// The event list of the page /events (TASKS.md T7.1, T7.2). TanStack Query owns the data in the
// browser: the first page comes from the server render, the next pages and the refresh come from
// GET /api/events. No data fetch in `useEffect` (CLAUDE.md §10).
// The page is one column of text. A sentence says how many events need action, the list has one
// section for each action level, and one note at the end says how the texts and the numbers are made.
import {
  type EventListItem,
  GDELT_ATTRIBUTION,
  RISK_CATEGORIES,
  RISK_CATEGORY_KEYS,
  type RiskCategory,
} from "@grideye/shared";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronDown, CircleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { countWord, formatCount } from "@/lib/format";
import { EVENT_PAGE_SIZE, type EventFilters, eventQueries } from "@/lib/queries/events";
import { cn } from "@/lib/utils";
import {
  ACTION_GROUP_ORDER,
  ACTION_GROUPS,
  type ActionGroupKey,
  actionGroupOf,
} from "./action-level";
import { EventItem } from "./event-item";
import { EventListSkeleton } from "./event-list-skeleton";

const REFRESH_MS = 60_000;
// New events fade in one after the other. The delay stops after a few events, so that a long page does
// not wait for its last event.
const STAGGER_MS = 30;
const STAGGER_MAX_STEPS = 6;

type EventView = NonNullable<EventFilters["view"]>;

const VIEWS: { value: EventView; label: string; definition: string }[] = [
  {
    value: "important",
    label: "To act on",
    definition: "Only the energy events that Elia Group must act on or prepare for.",
  },
  {
    value: "all",
    label: "All signals",
    definition:
      "Also the topics that the gate dismissed and the topics that Claude did not rate yet. Use it to check what the gate removed.",
  },
];

function ViewSwitch({
  value,
  onChange,
}: {
  value: EventView;
  onChange: (value: EventView) => void;
}) {
  return (
    // Native radio buttons: the arrow keys move between them, and a screen reader names the group.
    <div
      role="radiogroup"
      aria-label="View"
      className="inline-flex shrink-0 items-center rounded-lg bg-secondary p-0.5"
    >
      {VIEWS.map((option) => (
        <label
          key={option.value}
          title={option.definition}
          className="flex h-7 cursor-pointer items-center rounded-md px-3 text-[0.8125rem] font-medium whitespace-nowrap text-muted-foreground transition-[color,background-color,box-shadow,scale] duration-150 ease-out select-none hover:text-foreground active:scale-[0.97] has-checked:bg-card has-checked:text-foreground has-checked:shadow-xs has-focus-visible:ring-3 has-focus-visible:ring-ring-soft"
        >
          <input
            type="radio"
            name="view"
            className="sr-only"
            checked={value === option.value}
            onChange={() => onChange(option.value)}
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}

/** A native select that looks like a quiet button. It has a blue tint when a filter is set. */
function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="relative min-w-0 flex-1 sm:w-[11.75rem] sm:flex-none">
      <select
        aria-label={label}
        data-active={value ? "" : undefined}
        className="h-8 w-full cursor-pointer appearance-none truncate rounded-lg border border-input bg-card pr-7 pl-2.5 text-[0.8125rem] text-foreground-soft outline-none transition-[border-color,box-shadow,background-color] duration-150 ease-out hover:border-input-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring-soft data-active:border-primary-border data-active:bg-primary-subtle data-active:text-foreground"
        value={value}
        onChange={(change) => onChange(change.target.value)}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  );
}

function Toolbar({
  filters,
  onChange,
}: {
  filters: EventFilters;
  onChange: (filters: EventFilters) => void;
}) {
  return (
    <form
      className="flex flex-wrap items-center gap-x-2 gap-y-2.5"
      aria-label="View and filters"
      onSubmit={(submit) => submit.preventDefault()}
    >
      <ViewSwitch
        value={filters.view ?? "important"}
        onChange={(view) => onChange({ ...filters, view })}
      />
      {/* On a phone the two filters are one row below the view switch. */}
      <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
        <FilterSelect
          label="Confidence"
          value={filters.minConfidence ? String(filters.minConfidence) : ""}
          onChange={(value) =>
            onChange({ ...filters, minConfidence: value ? Number(value) : undefined })
          }
        >
          <option value="">Any confidence</option>
          <option value="50">Confidence 50%+</option>
          <option value="75">Confidence 75%+</option>
        </FilterSelect>
        <FilterSelect
          label="Risk category"
          value={filters.category ?? ""}
          onChange={(value) =>
            onChange({ ...filters, category: (value || undefined) as RiskCategory | undefined })
          }
        >
          <option value="">All categories</option>
          {RISK_CATEGORY_KEYS.map((key) => (
            <option key={key} value={key}>
              {RISK_CATEGORIES[key].label}
            </option>
          ))}
        </FilterSelect>
        {filters.minConfidence || filters.category ? (
          // The view is not a filter: it stays.
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="order-first shrink-0 max-sm:order-last"
            onClick={() => onChange({ view: filters.view })}
          >
            Clear
          </Button>
        ) : null}
      </div>
    </form>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The events of the list in their action groups, in the order of the page. */
function groupByAction(
  events: EventListItem[],
): { key: ActionGroupKey; events: EventListItem[] }[] {
  const byKey = new Map<ActionGroupKey, EventListItem[]>();
  for (const event of events) {
    const key = actionGroupOf(event.status, event.relevance);
    const group = byKey.get(key);
    if (group) group.push(event);
    else byKey.set(key, [event]);
  }
  return ACTION_GROUP_ORDER.flatMap((key) => {
    const group = byKey.get(key);
    return group ? [{ key, events: group }] : [];
  });
}

export function EventList() {
  const [filters, setFilters] = useState<EventFilters>({});
  const query = useInfiniteQuery({
    ...eventQueries.list(filters),
    // The list of the last filter stays on the page while the new one loads.
    placeholderData: (previous) => previous,
    refetchInterval: REFRESH_MS,
  });

  const view = filters.view ?? "important";
  const hasFilter = Boolean(filters.minConfidence || filters.category);
  const totals = query.data?.pages[0]?.totals;
  const events = query.data?.pages.flatMap((page) => page.items) ?? [];
  const groups = groupByAction(events);
  const more = Boolean(query.hasNextPage);
  // The list is in the order of the level. With more pages to load, a group can get more events only
  // when its lowest level is not above the level of the last loaded event.
  const lastLevel = events.at(-1)?.relevance ?? -1;
  // The default view is empty, but the pipeline has topics that the gate dismissed or that wait.
  const hasOtherTopics =
    view === "important" && (totals?.dismissedEvents ?? 0) + (totals?.candidateEvents ?? 0) > 0;
  const showsGdelt = events.some((event) => event.sources.some((source) => source.viaGdelt));

  if (query.isPending) return <EventListSkeleton />;

  if (query.isError && !query.data) {
    return (
      <div className="mt-6 space-y-6">
        <Toolbar filters={filters} onChange={setFilters} />
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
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
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {query.isFetching ? "Trying…" : "Try again"}
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  // One sentence in place of a row of numbers: how many events need action.
  let lead: string | null = null;
  if (totals && events.length > 0) {
    const active = totals.activeEvents;
    if (hasFilter) {
      const one = events.length === 1 && !more;
      lead = `${capital(countWord(events.length))}${more ? " or more" : ""} of ${countWord(totals.events)} ${view === "all" ? "signals" : "events"} ${one ? "matches" : "match"} the filters.`;
    } else if (view === "all") {
      lead = `${capital(countWord(totals.events))} signals. ${capital(countWord(active))} of them ${active === 1 ? "is an event" : "are events"} to act on.`;
    } else {
      const now = events.filter(
        (event) => actionGroupOf(event.status, event.relevance) === "act_now",
      ).length;
      lead = `${capital(countWord(active))} ${active === 1 ? "event" : "events"} to act on.`;
      if (!more && now > 0)
        lead += ` ${capital(countWord(now))} ${now === 1 ? "needs" : "need"} action now.`;
    }
  }

  return (
    <div>
      {lead ? <p className="mt-2 text-base leading-normal text-foreground-soft">{lead}</p> : null}

      <div className="mt-6 space-y-6">
        <Toolbar filters={filters} onChange={setFilters} />

        {query.isError ? (
          <Alert>
            <CircleAlert aria-hidden="true" />
            <AlertTitle>The refresh failed.</AlertTitle>
            <AlertDescription>The list shows the last data that loaded.</AlertDescription>
          </Alert>
        ) : null}

        {events.length === 0 ? (
          <div className="rounded-xl border bg-card px-5 py-8 sm:px-6">
            <p className="font-semibold tracking-[-0.01em]">
              {hasFilter
                ? "No event matches these filters."
                : hasOtherTopics
                  ? "No event needs action now."
                  : "No events yet."}
            </p>
            <p className="mt-1 max-w-[60ch] text-sm leading-relaxed text-pretty text-muted-foreground">
              {hasFilter
                ? "Clear the filters to see all events."
                : hasOtherTopics
                  ? "The pipeline found topics, but none is an energy event that Elia Group must act on, or Claude did not rate them yet."
                  : "The pipeline has not made an event. Start the sources in the worker (POST /admin/ingest/run-all), then wait for this page to refresh."}
            </p>
            {hasFilter || hasOtherTopics ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-4"
                onClick={() => setFilters(hasFilter ? { view: filters.view } : { view: "all" })}
              >
                {hasFilter ? "Clear filters" : "Show all signals"}
              </Button>
            ) : null}
          </div>
        ) : (
          <div
            className={cn(
              "space-y-7 transition-opacity duration-200 ease-out",
              query.isPlaceholderData && "opacity-60",
            )}
            aria-busy={query.isPlaceholderData}
          >
            {groups.map((group) => {
              const item = ACTION_GROUPS[group.key];
              const id = `events-${group.key}`;
              const open = more && item.minLevel <= lastLevel;
              return (
                <section key={group.key} aria-labelledby={id}>
                  {/* The header stays under the top bar (3rem) while its events scroll. */}
                  <header className="sticky top-12 z-10 flex items-baseline gap-2 bg-background py-2.5">
                    <span
                      aria-hidden="true"
                      className={cn("size-2 shrink-0 self-center rounded-full", item.dotClassName)}
                    />
                    <h2
                      id={id}
                      title={item.definition}
                      className="text-sm font-semibold tracking-[-0.006em]"
                    >
                      {item.label}
                    </h2>
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {formatCount(group.events.length)}
                      {open ? "+" : null}
                      <span className="sr-only">
                        {group.events.length === 1 ? " event" : " events"}
                        {open ? " loaded, more to load" : null}
                      </span>
                    </span>
                    <p className="ml-auto hidden text-[0.8125rem] text-muted-foreground sm:block">
                      {item.hint}
                    </p>
                  </header>
                  <ul
                    className={cn(
                      "divide-y overflow-hidden rounded-xl border bg-card",
                      group.key === "act_now" && "border-critical-border",
                    )}
                  >
                    {group.events.map((event, index) => (
                      <li
                        key={event.id}
                        // An event fades in when it first appears: on the first load, on a new filter, on
                        // the next page, and when a new event arrives with the refresh. No movement with
                        // reduced motion.
                        className="transition-[opacity,translate] duration-250 ease-out-strong starting:opacity-0 motion-safe:starting:translate-y-1"
                        style={{
                          transitionDelay: `${Math.min(index % EVENT_PAGE_SIZE, STAGGER_MAX_STEPS) * STAGGER_MS}ms`,
                        }}
                      >
                        <EventItem event={event} />
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}

        {query.hasNextPage ? (
          <div className="flex justify-center">
            <Button
              type="button"
              variant="outline"
              disabled={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              {query.isFetchingNextPage ? "Loading…" : "Load more"}
            </Button>
          </div>
        ) : null}

        {events.length > 0 ? (
          // What a person must know about the texts and the numbers, said one time for the list.
          <p className="max-w-[72ch] text-xs leading-relaxed text-pretty text-muted-foreground">
            GRIDEYE writes each headline and summary with Claude, from the sources of the event. The
            confidence shows how well the sources support the event. Code calculates it from the
            sources, and it is not a probability.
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
        ) : null}
      </div>
    </div>
  );
}
