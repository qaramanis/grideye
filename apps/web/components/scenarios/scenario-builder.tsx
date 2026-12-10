"use client";

// The scenario builder (TASKS.md T7.13): one reading column, as on the page /events. A person writes a
// what-if or selects an event, the engine drafts scenarios (inputs only), and one click calculates a
// draft. The result is text below the drafts. TanStack Query owns the data: a draft, a follow-up and a
// run are mutations, the stored runs are queries. No data fetch in `useEffect` (CLAUDE.md §10).
import type { ParamRow, Proposal } from "@grideye/engine-client";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, CircleAlert } from "lucide-react";
import { type FormEvent, useCallback, useId, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { countWord, formatUtc } from "@/lib/format";
import { eventQueries } from "@/lib/queries/events";
import { queryKeys } from "@/lib/queries/keys";
import {
  ScenarioApiError,
  type ScenarioDraftAnswer,
  scenarioApi,
  scenarioQueries,
} from "@/lib/queries/scenarios";
import { cn } from "@/lib/utils";
import { Fact, ScenarioResult } from "./scenario-result";
import { formatParam, inputsSentence } from "./scenario-text";

const EXAMPLES = [
  "Zeebrugge substation out for 3 days with low wind",
  "5 new data centres in Belgium, 200 MW each",
  "CO2 price rises to 130 EUR/t",
  "Cold spell and low wind while Doel 4 is offline",
];

const FIELD =
  "w-full rounded-lg border border-input bg-card text-sm text-foreground outline-none transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted-foreground hover:border-input-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring-soft";

const TEXT_BUTTON =
  "cursor-pointer rounded-sm text-left underline decoration-border-strong underline-offset-[3px] outline-none transition-colors duration-150 hover:text-foreground hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring-soft";

const messageOf = (error: unknown) =>
  error instanceof ScenarioApiError ? error.message : "The scenario builder gave no answer.";

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/**
 * The inputs of a draft as rows of text. The engine gives one row for each site of a new load; the page
 * shows the sites as one row, so that a draft stays short.
 */
function draftRows(
  params: ParamRow[],
): { key: string; label: string; value: string; source: string }[] {
  const sites = params.filter((row) => row.key === "site");
  const rows = params
    .filter((row) => row.key !== "site")
    .map((row) => ({
      key: row.key,
      label: row.label,
      value: formatParam(row),
      source: row.source,
    }));
  const [firstSite] = sites;
  if (!firstSite) return rows;
  const first = formatParam(firstSite);
  const sameSize = sites.every((site) => site.value === firstSite.value);
  const names = sites.map((site) => site.label.replace(/^Site /, ""));
  const value = sameSize
    ? `${sites.length === 1 ? "one site" : `${countWord(sites.length)} sites`} of ${first}${sites.length > 1 ? " each" : ""}: ${names.join(", ")}`
    : sites.map((site, index) => `${names[index]}: ${formatParam(site)}`).join(", ");
  const sources = [...new Set(sites.map((site) => site.source))].join("; ");
  // The sites come before the last rows of the engine (the load factor), where the engine has them.
  const at = params.findIndex((row) => row.key === "site");
  const before = params.slice(0, at).filter((row) => row.key !== "site").length;
  rows.splice(before, 0, { key: "sites", label: "Sites", value, source: sources });
  return rows;
}

interface Drafted {
  answer: ScenarioDraftAnswer;
  /** The drafts of the answer. A follow-up replaces one of them. */
  proposals: Proposal[];
}

function Draft({
  proposal,
  running,
  disabled,
  onRun,
  onChange,
}: {
  proposal: Proposal;
  running: boolean;
  disabled: boolean;
  onRun: () => void;
  onChange: (proposal: Proposal) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState("");
  const followUp = useMutation({
    mutationFn: scenarioApi.followUp,
    onSuccess: (changed) => {
      onChange(changed);
      setMessage("");
      setEditing(false);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (message.trim().length < 2) return;
    followUp.mutate({ spec: proposal.spec, message: message.trim() });
  }

  return (
    <article className="px-5 py-5 sm:px-6">
      <p className="text-[0.8125rem] leading-5 text-muted-foreground">{proposal.type_label}</p>
      <h3 className="mt-1 text-[1.0625rem] leading-[1.3] font-semibold tracking-[-0.012em] text-balance">
        {proposal.title}
      </h3>
      <dl className="mt-3 space-y-1.5">
        {draftRows(proposal.params).map((row) => (
          <Fact key={row.key} label={row.label}>
            {row.value}
            <span className="text-muted-foreground"> ({row.source})</span>
          </Fact>
        ))}
      </dl>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="button" size="sm" disabled={disabled} onClick={onRun}>
          {running ? "Calculating…" : "Calculate"}
        </Button>
        <button
          type="button"
          aria-expanded={editing}
          className={cn(TEXT_BUTTON, "text-[0.8125rem] text-foreground-soft")}
          onClick={() => setEditing((open) => !open)}
        >
          Change this draft
        </button>
      </div>
      {editing ? (
        <form className="mt-3" onSubmit={submit}>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="The change to this draft"
              placeholder="For example: for 2 weeks, or: make it 5 data centres"
              className="h-8 min-w-0 flex-1 bg-card sm:max-w-md"
              value={message}
              maxLength={2000}
              onChange={(change) => setMessage(change.target.value)}
            />
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={followUp.isPending || message.trim().length < 2}
            >
              {followUp.isPending ? "Changing…" : "Apply"}
            </Button>
          </div>
          {followUp.isError ? (
            <p role="alert" className="mt-2 text-[0.8125rem] leading-5 text-destructive">
              {messageOf(followUp.error)}
            </p>
          ) : null}
        </form>
      ) : null}
    </article>
  );
}

function Runs({ openRunId, onOpen }: { openRunId: string | null; onOpen: (id: string) => void }) {
  const runs = useQuery(scenarioQueries.runs());
  const headingId = useId();

  if (runs.isPending) {
    return (
      <div className="mt-10" aria-busy="true">
        <span className="sr-only">The earlier scenarios load.</span>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="mt-3 h-24 w-full rounded-xl" />
      </div>
    );
  }
  if (runs.isError) {
    return (
      <p className="mt-10 text-[0.8125rem] leading-5 text-muted-foreground">
        The earlier scenarios did not load.{" "}
        <button type="button" className={TEXT_BUTTON} onClick={() => void runs.refetch()}>
          Try again
        </button>
      </p>
    );
  }
  if (runs.data.items.length === 0) return null;

  return (
    <section className="mt-10" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-sm font-semibold tracking-[-0.006em]">
        Earlier scenarios
      </h2>
      <ul className="mt-2.5 divide-y overflow-hidden rounded-xl border bg-card">
        {runs.data.items.map((run) => (
          <li key={run.runId}>
            <button
              type="button"
              aria-current={run.runId === openRunId ? "true" : undefined}
              className="block w-full cursor-pointer px-5 py-3 text-left outline-none transition-colors duration-150 hover:bg-muted focus-visible:bg-muted aria-[current]:bg-secondary sm:px-6"
              onClick={() => onOpen(run.runId)}
            >
              <span className="block text-sm leading-6 font-medium text-pretty">{run.title}</span>
              <span className="block text-[0.8125rem] leading-5 text-muted-foreground">
                {run.typeLabel}
                <span aria-hidden="true"> · </span>
                {formatUtc(run.finishedAt)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ScenarioBuilder({ initialEventId }: { initialEventId: string | null }) {
  const queryClient = useQueryClient();
  const requestId = useId();
  const eventSelectId = useId();
  const draftsId = useId();
  const [text, setText] = useState("");
  const [eventId, setEventId] = useState(initialEventId ?? "");
  const [drafted, setDrafted] = useState<Drafted | null>(null);
  const [openRunId, setOpenRunId] = useState<string | null>(null);

  // The events to act on, for "start from an event". The same key as the page /events.
  const events = useInfiniteQuery(eventQueries.list());
  const eventOptions = events.data?.pages.flatMap((page) => page.items) ?? [];
  const knowsSelected = !eventId || eventOptions.some((item) => item.id === eventId);

  const draft = useMutation({
    mutationFn: scenarioApi.draft,
    onSuccess: (answer) => {
      setDrafted({ answer, proposals: answer.draft.proposals });
      setOpenRunId(null);
    },
  });

  const run = useMutation({
    mutationFn: (proposal: Proposal) => scenarioApi.run(proposal.spec),
    onSuccess: (answer) => {
      // The result is a stored run: the same cache entry as a run that opens from the list.
      queryClient.setQueryData(queryKeys.scenarios.run(answer.runId), answer);
      setOpenRunId(answer.runId);
      void queryClient.invalidateQueries({ queryKey: queryKeys.scenarios.runs() });
    },
  });

  const openRun = useQuery({
    ...scenarioQueries.run(openRunId ?? ""),
    enabled: openRunId !== null,
  });

  // A new result gets the focus, so that the page scrolls to it and a screen reader announces it. The
  // result has the run id as its key, so this runs one time for each result.
  const focusResult = useCallback((node: HTMLHeadingElement | null) => {
    node?.focus();
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    const request = text.trim();
    if (!request && !eventId) return;
    draft.mutate({ text: request || undefined, eventId: eventId || undefined });
  }

  const proposals = drafted?.proposals ?? [];

  return (
    <div>
      <form
        className="mt-6 rounded-xl border bg-card px-5 py-5 sm:px-6"
        aria-label="Scenario request"
        onSubmit={submit}
      >
        <label htmlFor={requestId} className="text-sm font-medium">
          What if…
        </label>
        <textarea
          id={requestId}
          rows={3}
          maxLength={2000}
          placeholder="Describe the scenario in plain words. Name an asset, a place, a load, a price or a tracked project."
          className={cn(FIELD, "mt-1.5 block resize-y px-3 py-2 leading-6")}
          value={text}
          onChange={(change) => setText(change.target.value)}
        />
        <p className="mt-2 text-[0.8125rem] leading-6 text-muted-foreground">
          Examples:{" "}
          {EXAMPLES.map((example, index) => (
            <span key={example}>
              {index > 0 ? <span aria-hidden="true"> · </span> : null}
              <button type="button" className={TEXT_BUTTON} onClick={() => setText(example)}>
                {example}
              </button>
            </span>
          ))}
        </p>

        <label htmlFor={eventSelectId} className="mt-4 block text-sm font-medium">
          Start from an event <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <div className="relative mt-1.5">
          <select
            id={eventSelectId}
            className={cn(FIELD, "h-9 cursor-pointer appearance-none truncate pr-8 pl-3")}
            value={eventId}
            onChange={(change) => setEventId(change.target.value)}
          >
            <option value="">No event</option>
            {knowsSelected ? null : <option value={eventId}>The selected event</option>}
            {eventOptions.map((item) => (
              <option key={item.id} value={item.id}>
                {cut(item.headline ?? item.title, 110)}
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
        </div>
        {events.isError ? (
          <p className="mt-1.5 text-[0.8125rem] leading-5 text-muted-foreground">
            The events did not load. You can write a request without an event.
          </p>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" disabled={draft.isPending || (!text.trim() && !eventId)}>
            {draft.isPending ? "Drafting…" : "Draft scenarios"}
          </Button>
          <p className="text-[0.8125rem] leading-5 text-muted-foreground">
            A draft holds inputs only. You calculate it in the next step.
          </p>
        </div>
      </form>

      {draft.isError ? (
        <Alert variant="destructive" className="mt-6">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>The drafts did not load.</AlertTitle>
          <AlertDescription>{messageOf(draft.error)}</AlertDescription>
        </Alert>
      ) : null}

      {drafted ? (
        <section className="mt-8" aria-labelledby={draftsId}>
          <h2 id={draftsId} className="text-sm font-semibold tracking-[-0.006em]">
            Drafts
          </h2>
          {proposals.length === 0 ? (
            <div className="mt-2.5 rounded-xl border bg-card px-5 py-6 sm:px-6">
              <p className="font-semibold tracking-[-0.01em]">No draft for this request.</p>
              <p className="mt-1 max-w-[60ch] text-sm leading-relaxed text-pretty text-muted-foreground">
                {drafted.answer.draft.note}
              </p>
            </div>
          ) : (
            <>
              <p className="mt-1 max-w-[68ch] text-sm leading-6 text-pretty text-foreground-soft">
                {countWord(proposals.length).replace(/^./, (letter) => letter.toUpperCase())}{" "}
                {proposals.length === 1 ? "draft" : "drafts"}{" "}
                {drafted.answer.drafter.by === "claude"
                  ? "by Claude, checked by the engine against its grid model"
                  : "from the rules of the engine"}
                . Check the inputs, then calculate one.
              </p>
              {drafted.answer.drafter.by === "claude" && drafted.answer.draft.note ? (
                <p className="mt-1 max-w-[68ch] text-sm leading-6 text-pretty text-muted-foreground">
                  {drafted.answer.draft.note}
                </p>
              ) : null}
              {drafted.answer.drafter.note ? (
                <p className="mt-1 max-w-[68ch] text-sm leading-6 text-pretty text-muted-foreground">
                  {drafted.answer.drafter.note}
                </p>
              ) : null}
              <ul
                className={cn(
                  "mt-3 divide-y overflow-hidden rounded-xl border bg-card transition-opacity duration-200 ease-out",
                  draft.isPending && "opacity-60",
                )}
                aria-busy={draft.isPending}
              >
                {proposals.map((proposal, index) => (
                  <li key={proposal.spec_hash}>
                    <Draft
                      proposal={proposal}
                      running={run.isPending && run.variables?.spec_hash === proposal.spec_hash}
                      disabled={run.isPending}
                      onRun={() => run.mutate(proposal)}
                      onChange={(changed) =>
                        setDrafted({
                          answer: drafted.answer,
                          proposals: proposals.map((item, at) => (at === index ? changed : item)),
                        })
                      }
                    />
                  </li>
                ))}
              </ul>
              <p className="mt-2.5 max-w-[72ch] text-xs leading-relaxed text-pretty text-muted-foreground">
                {inputsSentence(drafted.answer.inputs)}
              </p>
            </>
          )}
        </section>
      ) : null}

      {run.isError ? (
        <Alert variant="destructive" className="mt-6">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>The scenario was not calculated.</AlertTitle>
          <AlertDescription>{messageOf(run.error)}</AlertDescription>
        </Alert>
      ) : null}

      {openRunId ? (
        <section className="mt-8" aria-label="Result">
          {openRun.data ? (
            <ScenarioResult key={openRunId} run={openRun.data} headingRef={focusResult} />
          ) : openRun.isError ? (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertTitle>The result did not load.</AlertTitle>
              <AlertDescription>
                <p>{messageOf(openRun.error)}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={openRun.isFetching}
                  onClick={() => void openRun.refetch()}
                >
                  {openRun.isFetching ? "Trying…" : "Try again"}
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <div className="rounded-xl border bg-card px-5 py-6 sm:px-6" aria-busy="true">
              <span className="sr-only">The result loads.</span>
              <Skeleton className="h-4 w-48" />
              <Skeleton className="mt-3 h-6 w-3/5" />
              <Skeleton className="mt-3 h-4 w-full max-w-[60ch]" />
              <Skeleton className="mt-2 h-4 w-2/5" />
            </div>
          )}
        </section>
      ) : null}

      <Runs openRunId={openRunId} onOpen={setOpenRunId} />
    </div>
  );
}
