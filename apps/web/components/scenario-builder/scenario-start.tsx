"use client";

// The start of the Scenario Builder (TASKS.md T7.14, user request 2026-12-10): on the page background, a
// text box that starts the chat with Claude, a line with "or", then the saved scenarios with a search.
// The search runs on the server (GET /api/scenarios/runs?q=), so it finds older runs too. TanStack Query
// owns the data. No data fetch in `useEffect` (CLAUDE.md §10): the one effect here only waits until the
// person stops typing.
import type { ScenarioRunSummary } from "@grideye/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowUp, Search } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { countWord, formatUtc } from "@/lib/format";
import { scenarioQueries } from "@/lib/queries/scenarios";
import { cn } from "@/lib/utils";

/** At most this many saved scenarios show at one time. A search finds the older ones. */
const LIST_LIMIT = 50;
/** The search starts when the person stops typing for this time. */
const SEARCH_WAIT_MS = 250;

const TEXT_BUTTON =
  "cursor-pointer rounded-sm text-left underline decoration-border-strong underline-offset-[3px] outline-none transition-colors duration-150 hover:text-foreground hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring-soft";

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The value, after it did not change for `ms` milliseconds. */
function useSettledValue<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** The engine headline starts with the title ("<title>: <result>"). The list shows the title once. */
function resultText(item: ScenarioRunSummary): string {
  const prefix = `${item.title}: `;
  const rest = item.headline.startsWith(prefix)
    ? item.headline.slice(prefix.length)
    : item.headline;
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : "";
}

// ─── New scenario ───────────────────────────────────────────────────────────────────────────────

function Composer({
  enabled,
  eventHeading,
  onClearEvent,
  onStart,
}: {
  enabled: boolean;
  eventHeading: string | null;
  onClearEvent: () => void;
  onStart: (message: string) => void;
}) {
  const inputId = useId();
  const hintId = useId();
  const [text, setText] = useState("");
  const ready = enabled && text.trim().length > 0;

  function start(event?: FormEvent) {
    event?.preventDefault();
    if (ready) onStart(text);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      start();
    }
  }

  return (
    <form onSubmit={start} aria-label="New scenario">
      <label htmlFor={inputId} className="sr-only">
        Describe a what-if on the grid
      </label>
      <div
        className={cn(
          "rounded-xl border border-input bg-card transition-[border-color,box-shadow] duration-150 ease-out",
          enabled
            ? "hover:border-input-hover focus-within:border-ring focus-within:ring-3 focus-within:ring-ring-soft"
            : "bg-muted",
        )}
      >
        <textarea
          id={inputId}
          rows={3}
          maxLength={2000}
          disabled={!enabled}
          aria-describedby={hintId}
          placeholder="What if… For example: Zeebrugge substation out of service for 3 days with low wind"
          className="block max-h-64 min-h-[5.75rem] w-full resize-none bg-transparent px-4 pt-3.5 text-base leading-6 text-foreground outline-none [field-sizing:content] placeholder:text-muted-foreground disabled:cursor-not-allowed"
          value={text}
          onChange={(change) => setText(change.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="flex items-end justify-between gap-4 px-4 pt-1 pb-3">
          <p id={hintId} className="text-xs leading-5 text-pretty text-muted-foreground">
            {enabled
              ? "Opens a chat: Claude drafts the scenario and chooses its inputs, the engine calculates every number. Enter sends, Shift+Enter adds a line."
              : "The chat is off: the server has no ANTHROPIC_API_KEY. You can still open a saved scenario."}
          </p>
          <Button type="submit" size="icon-lg" aria-label="Start the chat" disabled={!ready}>
            <ArrowUp aria-hidden="true" />
          </Button>
        </div>
      </div>
      {eventHeading ? (
        <p className="mt-2 text-[0.8125rem] leading-5 text-pretty text-foreground-soft">
          The chat starts from the event “{cut(eventHeading, 110)}”.{" "}
          <button type="button" className={TEXT_BUTTON} onClick={onClearEvent}>
            Start without it
          </button>
        </p>
      ) : null}
    </form>
  );
}

// ─── Saved scenarios ────────────────────────────────────────────────────────────────────────────

function SavedScenarios({ onOpen }: { onOpen: (runId: string) => void }) {
  const headingId = useId();
  const searchId = useId();
  const [search, setSearch] = useState("");
  const q = useSettledValue(search.trim(), SEARCH_WAIT_MS);
  const runs = useQuery(scenarioQueries.search(q, LIST_LIMIT));
  const items = runs.data?.items ?? [];
  // While the person types, or while a new search loads, the list of the last search stays.
  const searching = search.trim() !== q || runs.isPlaceholderData;

  let summary: string | null = null;
  if (runs.data && !searching) {
    const count = items.length;
    summary = q
      ? count === 0
        ? `No saved scenario matches “${q}”.`
        : `${capital(countWord(count))} ${count === 1 ? "scenario matches" : "scenarios match"} “${q}”, the newest first.`
      : count === 0
        ? null
        : `${capital(countWord(count))} saved ${count === 1 ? "scenario" : "scenarios"}, the newest first.`;
    if (summary && runs.data.hasMore) {
      summary += ` Only the newest ${LIST_LIMIT} show: search to find older ones.`;
    }
  }

  return (
    <section aria-labelledby={headingId}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 id={headingId} className="text-base font-semibold tracking-[-0.01em]">
          Saved scenarios
        </h2>
        <div className="relative w-full sm:w-72">
          <label htmlFor={searchId} className="sr-only">
            Search the saved scenarios
          </label>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id={searchId}
            type="search"
            maxLength={200}
            autoComplete="off"
            placeholder="Search title, kind, result or event"
            className="h-9 bg-card pl-8"
            value={search}
            onChange={(change) => setSearch(change.target.value)}
          />
        </div>
      </div>

      <p
        aria-live="polite"
        className="mt-2 min-h-5 text-[0.8125rem] leading-5 text-muted-foreground"
      >
        {searching && runs.data ? "Searching…" : summary}
        {q && runs.data && !searching ? (
          <>
            {" "}
            <button type="button" className={TEXT_BUTTON} onClick={() => setSearch("")}>
              Clear the search
            </button>
          </>
        ) : null}
      </p>

      {runs.isPending ? (
        <div className="mt-2 divide-y overflow-hidden rounded-xl border bg-card" aria-busy="true">
          <span className="sr-only">The saved scenarios load.</span>
          {[0, 1, 2].map((row) => (
            <div key={row} className="px-5 py-3.5 sm:px-6">
              <Skeleton className="h-4 w-3/5" />
              <Skeleton className="mt-2 h-4 w-4/5" />
              <Skeleton className="mt-2 h-3 w-2/5" />
            </div>
          ))}
        </div>
      ) : runs.isError && !runs.data ? (
        <p role="alert" className="mt-2 text-sm leading-6 text-foreground-soft">
          The saved scenarios did not load.{" "}
          <button
            type="button"
            className={TEXT_BUTTON}
            disabled={runs.isFetching}
            onClick={() => void runs.refetch()}
          >
            {runs.isFetching ? "Trying…" : "Try again"}
          </button>
        </p>
      ) : items.length === 0 ? (
        q ? null : (
          <div className="mt-2 rounded-xl border bg-card px-5 py-6 sm:px-6">
            <p className="font-semibold tracking-[-0.01em]">No scenario is saved yet.</p>
            <p className="mt-1 max-w-[60ch] text-sm leading-relaxed text-pretty text-muted-foreground">
              Describe a what-if above. Each scenario that the engine calculates is saved here, with
              its result.
            </p>
          </div>
        )
      ) : (
        <ul
          aria-busy={searching}
          className="mt-2 divide-y overflow-hidden rounded-xl border bg-card"
        >
          {items.map((item) => {
            const result = resultText(item);
            return (
              <li key={item.runId}>
                <button
                  type="button"
                  className="block w-full cursor-pointer px-5 py-3.5 text-left outline-none transition-colors duration-150 hover:bg-muted focus-visible:bg-muted sm:px-6"
                  onClick={() => onOpen(item.runId)}
                >
                  <span className="block text-sm leading-6 font-medium text-pretty">
                    {item.title}
                  </span>
                  {result ? (
                    <span className="block text-sm leading-6 text-pretty text-foreground-soft">
                      {result}
                    </span>
                  ) : null}
                  <span className="mt-0.5 block text-[0.8125rem] leading-5 text-pretty text-muted-foreground">
                    {item.typeLabel ? (
                      <>
                        {item.typeLabel}
                        <span aria-hidden="true"> · </span>
                      </>
                    ) : null}
                    {item.eventHeading ? (
                      <>
                        from the event “{cut(item.eventHeading, 90)}”
                        <span aria-hidden="true"> · </span>
                      </>
                    ) : null}
                    <time dateTime={item.finishedAt}>{formatUtc(item.finishedAt)}</time>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {runs.isError && runs.data ? (
        <p role="alert" className="mt-2 text-[0.8125rem] leading-5 text-muted-foreground">
          The search did not answer. The list shows the last result.
        </p>
      ) : null}
    </section>
  );
}

// ─── The start ──────────────────────────────────────────────────────────────────────────────────

export function ScenarioStart({
  enabled,
  eventHeading,
  onClearEvent,
  onStart,
  onOpenRun,
}: {
  /** False: the server has no ANTHROPIC_API_KEY. The saved scenarios still open. */
  enabled: boolean;
  /** The event of the address (`?event=<id>`), if any. */
  eventHeading: string | null;
  onClearEvent: () => void;
  onStart: (message: string) => void;
  onOpenRun: (runId: string) => void;
}) {
  return (
    <div className="mt-8 max-w-3xl">
      <Composer
        enabled={enabled}
        eventHeading={eventHeading}
        onClearEvent={onClearEvent}
        onStart={onStart}
      />
      <div aria-hidden="true" className="my-10 flex items-center gap-4">
        <span className="h-px flex-1 bg-border" />
        <span className="text-xs leading-none font-medium tracking-[0.08em] text-muted-foreground">
          OR
        </span>
        <span className="h-px flex-1 bg-border" />
      </div>
      <SavedScenarios onOpen={onOpenRun} />
    </div>
  );
}
