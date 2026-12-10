"use client";

// One turn of the scenario chat (TASKS.md T7.14): the message of the person, then the answer of Claude
// as text, with the drafts and the results of its tool calls in the order in which they came. Text
// first, as on the page /events: no badges, no chips, no stat tiles (user decision, 2026-12-09).
import type { Proposal } from "@grideye/engine-client";
import { formatParam, inputsSentence } from "@/components/scenarios/scenario-text";
import { Button } from "@/components/ui/button";
import type { ScenarioDraftAnswer, ScenarioRunAnswer } from "@/lib/queries/scenarios";
import { cn } from "@/lib/utils";
import { type ChatRound, type ChatStep, type ChatTurn, endNote } from "./chat-state";

const TEXT_BUTTON =
  "cursor-pointer rounded-sm text-left underline decoration-border-strong underline-offset-[3px] outline-none transition-colors duration-150 hover:text-foreground hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring-soft";

/** Claude's text in paragraphs. It is plain text: the prompt asks for no markup. */
function Paragraphs({ text }: { text: string }) {
  const parts = text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
  return (
    <div className="space-y-2">
      {parts.map((part, index) => (
        <p key={index} className="text-sm leading-6 whitespace-pre-line text-pretty">
          {part}
        </p>
      ))}
    </div>
  );
}

export interface DraftActions {
  /** Calculates a draft in the engine, without Claude. */
  onCalculate: (proposal: Proposal) => void;
  /** The spec hash of the draft that the engine calculates now. */
  calculating: string | null;
  disabled: boolean;
}

function Drafts({ answer, actions }: { answer: ScenarioDraftAnswer; actions: DraftActions }) {
  const { proposals, note } = answer.draft;
  if (proposals.length === 0) {
    return <p className="text-[0.8125rem] leading-5 text-muted-foreground">{note}</p>;
  }
  return (
    <div>
      <ul className="divide-y overflow-hidden rounded-lg border bg-background">
        {proposals.map((proposal) => (
          <li key={proposal.spec_hash} className="px-3.5 py-3">
            <p className="text-xs leading-5 text-muted-foreground">{proposal.type_label}</p>
            <p className="text-sm leading-5 font-medium text-pretty">{proposal.title}</p>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={actions.disabled}
                onClick={() => actions.onCalculate(proposal)}
              >
                {actions.calculating === proposal.spec_hash ? "Calculating…" : "Calculate"}
              </Button>
              <details className="group text-xs">
                <summary className={cn(TEXT_BUTTON, "w-fit text-foreground-soft select-none")}>
                  Inputs
                </summary>
                <dl className="mt-1.5 space-y-0.5 leading-5">
                  {proposal.params.map((row, index) => (
                    <div key={`${row.key}-${index}`}>
                      <dt className="inline text-muted-foreground">{row.label}: </dt>
                      <dd className="inline text-foreground">
                        {formatParam(row)}
                        <span className="text-muted-foreground"> ({row.source})</span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs leading-5 text-pretty text-muted-foreground">
        Drafts of the engine rules. {inputsSentence(answer.inputs)}
      </p>
    </div>
  );
}

/** A calculated scenario in the log. It opens the result in the result column. */
export function RunLine({
  run,
  selected,
  onOpen,
  who,
}: {
  run: ScenarioRunAnswer;
  selected: boolean;
  onOpen: () => void;
  who: "claude" | "person";
}) {
  const { result } = run;
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={onOpen}
      className="block w-full cursor-pointer rounded-lg border bg-background px-3.5 py-3 text-left outline-none transition-colors duration-150 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring-soft aria-[current]:border-primary-border aria-[current]:bg-primary-subtle"
    >
      <span className="block text-xs leading-5 text-muted-foreground">
        {who === "person" ? "You calculated" : "Calculated"}
        <span aria-hidden="true"> · </span>
        {result.type_label}
      </span>
      <span className="block text-sm leading-5 font-medium text-pretty">{result.title}</span>
      <span className="mt-1 block text-xs leading-5 text-primary">
        {selected ? "Shown in the result" : "Open the result"}
      </span>
    </button>
  );
}

function Step({
  step,
  selectedRunId,
  onOpenRun,
  drafts,
}: {
  step: ChatStep;
  selectedRunId: string | null;
  onOpenRun: (run: ScenarioRunAnswer) => void;
  drafts: DraftActions;
}) {
  if (step.state === "running") {
    return (
      <p className="text-[0.8125rem] leading-5 text-muted-foreground motion-safe:animate-pulse">
        {step.label}…
      </p>
    );
  }
  if (step.state === "failed") {
    return (
      <p className="text-[0.8125rem] leading-5 text-muted-foreground">
        {step.label}: this step did not work.
      </p>
    );
  }
  if (step.drafts) return <Drafts answer={step.drafts} actions={drafts} />;
  if (step.run) {
    const { run } = step;
    return (
      <RunLine
        run={run}
        who="claude"
        selected={run.runId === selectedRunId}
        onOpen={() => onOpenRun(run)}
      />
    );
  }
  return null;
}

function Round({
  round,
  streaming,
  selectedRunId,
  onOpenRun,
  drafts,
}: {
  round: ChatRound;
  streaming: boolean;
  selectedRunId: string | null;
  onOpenRun: (run: ScenarioRunAnswer) => void;
  drafts: DraftActions;
}) {
  return (
    <div className="space-y-2.5">
      {round.note.trim() ? (
        <p className="text-[0.8125rem] leading-5 text-pretty text-muted-foreground">
          {round.note.trim()}
        </p>
      ) : null}
      {round.text.trim() ? <Paragraphs text={round.text} /> : null}
      {round.steps.map((step) => (
        <Step
          key={step.id}
          step={step}
          selectedRunId={selectedRunId}
          onOpenRun={onOpenRun}
          drafts={drafts}
        />
      ))}
      {streaming && !round.text && !round.note && round.steps.length === 0 ? (
        <p className="text-[0.8125rem] leading-5 text-muted-foreground motion-safe:animate-pulse">
          Claude is thinking…
        </p>
      ) : null}
    </div>
  );
}

export function ChatTurnView({
  turn,
  selectedRunId,
  onOpenRun,
  drafts,
}: {
  turn: ChatTurn;
  selectedRunId: string | null;
  onOpenRun: (run: ScenarioRunAnswer) => void;
  drafts: DraftActions;
}) {
  const note = endNote(turn);
  const streaming = turn.state === "streaming";
  const rounds = turn.rounds.length > 0 ? turn.rounds : streaming ? [null] : [];
  return (
    <div className="space-y-3">
      <div className="ml-auto w-fit max-w-[88%] rounded-lg bg-secondary px-3.5 py-2">
        <p className="text-sm leading-6 whitespace-pre-line text-pretty">{turn.message}</p>
        {turn.eventHeading ? (
          <p className="text-xs leading-5 text-muted-foreground">
            From the event: {turn.eventHeading}
          </p>
        ) : null}
      </div>
      <div className="space-y-3">
        {rounds.map((round, index) => (
          <Round
            key={index}
            round={round ?? { text: "", note: "", steps: [] }}
            streaming={streaming && index === rounds.length - 1}
            selectedRunId={selectedRunId}
            onOpenRun={onOpenRun}
            drafts={drafts}
          />
        ))}
        {note ? (
          <p
            role={turn.state === "error" ? "alert" : undefined}
            className={cn(
              "text-[0.8125rem] leading-5",
              turn.state === "error" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {note}
          </p>
        ) : null}
      </div>
    </div>
  );
}
