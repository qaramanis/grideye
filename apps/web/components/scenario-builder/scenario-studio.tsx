"use client";

// The Scenario Builder page (TASKS.md T7.14). It starts with a text box and the saved scenarios
// (`scenario-start.tsx`, user request 2026-12-10). A message or an opened scenario changes the page to a
// chat with Claude at the left and the result at the right, as in the scenario builder of the troullos
// app. "New scenario" goes back to the start. Claude (`scenario-chat-v1`) drafts with the engine
// rules, chooses or changes a spec, and the engine calculates it. A draft also has a button that
// calculates it at once, without Claude. Every number is model output of the engine.
//
// TanStack Query owns the data: a message and a direct calculation are mutations, the stored runs are
// queries. The answer of a message streams into the log. No data fetch in `useEffect` (CLAUDE.md §10).
import type { Proposal } from "@grideye/engine-client";
import type { ScenarioChatMessage } from "@grideye/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, CircleAlert, Square } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { ScenarioResult } from "@/components/scenarios/scenario-result";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatUtc } from "@/lib/format";
import { eventQueries } from "@/lib/queries/events";
import { queryKeys } from "@/lib/queries/keys";
import { sendScenarioChat } from "@/lib/queries/scenario-chat";
import {
  ScenarioApiError,
  type ScenarioRunAnswer,
  scenarioApi,
  scenarioQueries,
} from "@/lib/queries/scenarios";
import { cn } from "@/lib/utils";
import { applyChatEvent, type ChatLogItem, type ChatTurn, newTurn } from "./chat-state";
import { ChatTurnView, RunLine } from "./chat-turn";
import { ScenarioStart } from "./scenario-start";

const TEXT_BUTTON =
  "cursor-pointer rounded-sm text-left underline decoration-border-strong underline-offset-[3px] outline-none transition-colors duration-150 hover:text-foreground hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring-soft";

const FIELD =
  "w-full rounded-lg border border-input bg-card text-sm text-foreground outline-none transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted-foreground hover:border-input-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring-soft disabled:cursor-not-allowed disabled:bg-muted";

const messageOf = (error: unknown) =>
  error instanceof ScenarioApiError ? error.message : "The scenario builder gave no answer.";

interface EventOption {
  id: string;
  heading: string;
}

// ─── Result column ──────────────────────────────────────────────────────────────────────────────

function ResultColumn({
  selectedRunId,
  onOpen,
}: {
  selectedRunId: string | null;
  onOpen: (runId: string) => void;
}) {
  const run = useQuery({
    ...scenarioQueries.run(selectedRunId ?? ""),
    enabled: selectedRunId !== null,
  });
  const runs = useQuery(scenarioQueries.runs());
  const listId = useId();

  // A new result gets the focus, so that the page scrolls to it on a phone and a screen reader reads it.
  const focusResult = useCallback((node: HTMLHeadingElement | null) => {
    if (node && window.matchMedia("(max-width: 1279px)").matches) node.focus();
  }, []);

  return (
    <div className="min-w-0 space-y-8">
      <section aria-label="Result">
        {selectedRunId === null ? (
          <div className="rounded-xl border bg-card px-5 py-6 sm:px-6">
            <p className="font-semibold tracking-[-0.01em]">No result yet.</p>
            <p className="mt-1 max-w-[60ch] text-sm leading-relaxed text-pretty text-muted-foreground">
              Ask for a scenario in the chat, or open an earlier one. The result shows the cost for
              Elia, the overloaded lines, the unserved energy and the price change, each with its
              unit and its definition, then the actions and the limits of the model.
            </p>
          </div>
        ) : run.data ? (
          <ScenarioResult key={selectedRunId} run={run.data} headingRef={focusResult} />
        ) : run.isError ? (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>The result did not load.</AlertTitle>
            <AlertDescription>
              <p>{messageOf(run.error)}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={run.isFetching}
                onClick={() => void run.refetch()}
              >
                {run.isFetching ? "Trying…" : "Try again"}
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

      <section aria-labelledby={listId}>
        <h2 id={listId} className="text-sm font-semibold tracking-[-0.006em]">
          Earlier scenarios
        </h2>
        {runs.isPending ? (
          <div className="mt-2.5" aria-busy="true">
            <span className="sr-only">The earlier scenarios load.</span>
            <Skeleton className="h-24 w-full rounded-xl" />
          </div>
        ) : runs.isError ? (
          <p className="mt-2 text-[0.8125rem] leading-5 text-muted-foreground">
            The earlier scenarios did not load.{" "}
            <button type="button" className={TEXT_BUTTON} onClick={() => void runs.refetch()}>
              Try again
            </button>
          </p>
        ) : runs.data.items.length === 0 ? (
          <p className="mt-2 text-[0.8125rem] leading-5 text-muted-foreground">
            No scenario is calculated yet.
          </p>
        ) : (
          <ul className="mt-2.5 divide-y overflow-hidden rounded-xl border bg-card">
            {runs.data.items.map((item) => (
              <li key={item.runId}>
                <button
                  type="button"
                  aria-current={item.runId === selectedRunId ? "true" : undefined}
                  className="block w-full cursor-pointer px-5 py-3 text-left outline-none transition-colors duration-150 hover:bg-muted focus-visible:bg-muted aria-[current]:bg-secondary sm:px-6"
                  onClick={() => onOpen(item.runId)}
                >
                  <span className="block text-sm leading-6 font-medium text-pretty">
                    {item.title}
                  </span>
                  <span className="block text-[0.8125rem] leading-5 text-muted-foreground">
                    {item.typeLabel}
                    <span aria-hidden="true"> · </span>
                    {formatUtc(item.finishedAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ─── The page ───────────────────────────────────────────────────────────────────────────────────

interface SendInput {
  key: string;
  message: string;
  eventId: string | undefined;
  history: ScenarioChatMessage[];
  calculatedRunIds: string[];
}

export function ScenarioStudio({
  enabled,
  initialEventId,
}: {
  /** False: the server has no ANTHROPIC_API_KEY. */
  enabled: boolean;
  initialEventId: string | null;
}) {
  const queryClient = useQueryClient();
  const inputId = useId();
  const [log, setLog] = useState<ChatLogItem[]>([]);
  const [history, setHistory] = useState<ScenarioChatMessage[]>([]);
  /** Runs that the person calculated with a button since the last message: Claude hears of them. */
  const [pageRunIds, setPageRunIds] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [eventId, setEventId] = useState(initialEventId ?? "");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const keyRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const nextKey = () => {
    keyRef.current += 1;
    return `item-${keyRef.current}`;
  };

  const updateTurn = useCallback((key: string, change: (turn: ChatTurn) => ChatTurn) => {
    setLog((items) =>
      items.map((item) => (item.kind === "turn" && item.key === key ? change(item) : item)),
    );
  }, []);

  /** A run is a stored result: the same cache entry as a run that opens from the list. */
  const showRun = useCallback(
    (run: ScenarioRunAnswer) => {
      queryClient.setQueryData(queryKeys.scenarios.run(run.runId), run);
      setSelectedRunId(run.runId);
      void queryClient.invalidateQueries({ queryKey: queryKeys.scenarios.runs() });
    },
    [queryClient],
  );

  const send = useMutation({
    mutationFn: async (input: SendInput) => {
      const controller = new AbortController();
      abortRef.current = controller;
      await sendScenarioChat(
        {
          message: input.message,
          eventId: input.eventId,
          history: input.history,
          calculatedRunIds: input.calculatedRunIds,
        },
        (event) => {
          if (event.type === "run") showRun(event.answer as ScenarioRunAnswer);
          if (event.type === "done") setHistory((items) => [...items, ...event.messages]);
          updateTurn(input.key, (turn) => applyChatEvent(turn, event));
        },
        controller.signal,
      );
    },
    onError: (error, input) => {
      const stopped = error instanceof DOMException && error.name === "AbortError";
      updateTurn(input.key, (turn) =>
        stopped
          ? { ...turn, state: "stopped" }
          : { ...turn, state: "error", error: messageOf(error) },
      );
    },
    onSettled: (_data, _error, input) => {
      abortRef.current = null;
      // A stream that ended with no `done` and no `error` line is not a full answer.
      updateTurn(input.key, (turn) =>
        turn.state === "streaming"
          ? { ...turn, state: "error", error: "The answer stopped. Try again." }
          : turn,
      );
    },
  });

  const calculate = useMutation({
    mutationFn: (proposal: Proposal) => scenarioApi.run(proposal.spec),
    onSuccess: (run) => {
      showRun(run);
      setPageRunIds((ids) => [...ids, run.runId]);
      setLog((items) => [...items, { kind: "page-run", key: nextKey(), run }]);
    },
  });

  const busy = send.isPending;

  // The events to act on, for "start from an event". The same query key as the page /events.
  const events = useInfiniteQuery(eventQueries.list());
  const eventOptions: EventOption[] = (events.data?.pages.flatMap((page) => page.items) ?? []).map(
    (item) => ({ id: item.id, heading: item.headline ?? item.title }),
  );
  const eventHeading = (id: string) =>
    eventOptions.find((item) => item.id === id)?.heading ?? "the selected event";

  function submit(message: string) {
    const clean = message.trim();
    if (!clean || busy || !enabled) return;
    const key = nextKey();
    const startEvent = eventId || undefined;
    setLog((items) => [
      ...items,
      newTurn(key, clean, startEvent ? eventHeading(startEvent) : null),
    ]);
    setText("");
    setEventId("");
    const runIds = pageRunIds;
    setPageRunIds([]);
    send.mutate({ key, message: clean, eventId: startEvent, history, calculatedRunIds: runIds });
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    submit(text);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit(text);
    }
  }

  /** Back to the start: the text box and the saved scenarios. */
  function restart() {
    abortRef.current?.abort();
    setLog([]);
    setHistory([]);
    setPageRunIds([]);
    setText("");
    setEventId("");
    setSelectedRunId(null);
  }

  /** A saved scenario from the start: it shows at the right, and Claude hears of it with the next message. */
  function openSaved(runId: string) {
    setSelectedRunId(runId);
    setPageRunIds((ids) => (ids.includes(runId) ? ids : [...ids, runId]));
  }

  // The chat opens after an action of the person, so its text box gets the focus.
  const focusOnMount = useCallback((node: HTMLTextAreaElement | null) => {
    node?.focus();
  }, []);

  // Keep the newest line of the log in view while the answer streams, unless the person scrolled up.
  const logRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  useEffect(() => {
    const node = logRef.current;
    if (node && pinnedRef.current) node.scrollTop = node.scrollHeight;
  }, [log]);

  const draftActions = {
    onCalculate: (proposal: Proposal) => calculate.mutate(proposal),
    calculating: calculate.isPending ? (calculate.variables?.spec_hash ?? null) : null,
    disabled: calculate.isPending,
  };

  if (log.length === 0 && selectedRunId === null) {
    return (
      <ScenarioStart
        enabled={enabled}
        eventHeading={eventId ? eventHeading(eventId) : null}
        onClearEvent={() => setEventId("")}
        onStart={submit}
        onOpenRun={openSaved}
      />
    );
  }

  return (
    <div className="mt-6 grid items-start gap-6 xl:grid-cols-[minmax(0,27rem)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
      <section
        aria-label="Scenario chat"
        className="flex h-[min(44rem,calc(100dvh-6rem))] min-h-[30rem] flex-col overflow-hidden rounded-xl border bg-card xl:sticky xl:top-[4.5rem] xl:h-[calc(100dvh-14.5rem)]"
      >
        <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
          <h2 className="text-sm font-semibold tracking-[-0.006em]">Chat</h2>
          <button
            type="button"
            className={cn(TEXT_BUTTON, "text-[0.8125rem] text-foreground-soft")}
            onClick={restart}
          >
            New scenario
          </button>
        </div>

        <div
          ref={logRef}
          role="log"
          aria-busy={busy}
          onScroll={(scroll) => {
            const node = scroll.currentTarget;
            pinnedRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
          }}
          className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4"
        >
          {!enabled ? (
            <div className="space-y-1 text-sm leading-6 text-pretty">
              <p className="font-semibold">The chat is off.</p>
              <p className="text-muted-foreground">
                The server has no ANTHROPIC_API_KEY. The page Scenarios drafts and calculates
                without Claude.
              </p>
            </div>
          ) : log.length === 0 ? (
            <div className="space-y-2 text-sm leading-6 text-pretty">
              <p>The saved scenario shows at the right.</p>
              <p className="text-foreground-soft">
                Ask a follow-up, such as “what if it lasts two weeks?” or “in a cold spell”. Claude
                changes the inputs, and the engine calculates the new case.
              </p>
            </div>
          ) : (
            log.map((item) =>
              item.kind === "turn" ? (
                <ChatTurnView
                  key={item.key}
                  turn={item}
                  selectedRunId={selectedRunId}
                  onOpenRun={showRun}
                  drafts={draftActions}
                />
              ) : (
                <RunLine
                  key={item.key}
                  run={item.run}
                  who="person"
                  selected={item.run.runId === selectedRunId}
                  onOpen={() => showRun(item.run)}
                />
              ),
            )
          )}
          {calculate.isError ? (
            <p role="alert" className="text-[0.8125rem] leading-5 text-destructive">
              The draft was not calculated: {messageOf(calculate.error)}
            </p>
          ) : null}
        </div>

        <form className="border-t px-4 py-3" onSubmit={onSubmit} aria-label="Message">
          <div className="flex items-end gap-2">
            <label htmlFor={inputId} className="sr-only">
              Your message
            </label>
            <textarea
              ref={focusOnMount}
              id={inputId}
              rows={2}
              maxLength={2000}
              disabled={!enabled}
              placeholder="Ask a follow-up, for example: what if it lasts two weeks?"
              className={cn(FIELD, "block min-h-[3.25rem] resize-none px-3 py-2 leading-6")}
              value={text}
              onChange={(change) => setText(change.target.value)}
              onKeyDown={onKeyDown}
            />
            {busy ? (
              <Button
                type="button"
                variant="outline"
                size="icon-lg"
                aria-label="Stop the answer"
                title="Stop the answer"
                onClick={() => abortRef.current?.abort()}
              >
                <Square aria-hidden="true" />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon-lg"
                aria-label="Send"
                title="Send"
                disabled={!enabled || !text.trim()}
              >
                <ArrowUp aria-hidden="true" />
              </Button>
            )}
          </div>
          <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
            Claude chooses the inputs. The engine calculates every number.
          </p>
        </form>
      </section>

      <ResultColumn selectedRunId={selectedRunId} onOpen={setSelectedRunId} />
    </div>
  );
}
