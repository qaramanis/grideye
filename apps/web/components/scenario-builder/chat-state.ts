// The state of the scenario chat in the browser (TASKS.md T7.14): what the log shows. Pure functions, so
// that each line of the answer stream changes the state in one known way.
import type { ScenarioChatEvent, ScenarioChatStatus } from "@grideye/shared";
import type { ScenarioDraftAnswer, ScenarioRunAnswer } from "@/lib/queries/scenarios";

/** One tool call of Claude, with what it gave the page. */
export interface ChatStep {
  id: string;
  label: string;
  state: "running" | "ok" | "failed";
  drafts?: ScenarioDraftAnswer;
  run?: ScenarioRunAnswer;
}

/** One request to Claude: the text that it wrote, its short notes, then its tool calls. */
export interface ChatRound {
  text: string;
  note: string;
  steps: ChatStep[];
}

/** One message of the person and the answer to it. */
export interface ChatTurn {
  kind: "turn";
  key: string;
  message: string;
  /** The headline of the event that the person selected to start from. */
  eventHeading: string | null;
  rounds: ChatRound[];
  state: "streaming" | "ended" | "error" | "stopped";
  /** How the turn ended, from the server. */
  status: ScenarioChatStatus | null;
  error: string | null;
}

/** A run that the person calculated with a button on the page, outside the chat. */
export interface PageRun {
  kind: "page-run";
  key: string;
  run: ScenarioRunAnswer;
}

export type ChatLogItem = ChatTurn | PageRun;

export function newTurn(key: string, message: string, eventHeading: string | null): ChatTurn {
  return {
    kind: "turn",
    key,
    message,
    eventHeading,
    rounds: [],
    state: "streaming",
    status: null,
    error: null,
  };
}

const EMPTY_ROUND: ChatRound = { text: "", note: "", steps: [] };

/** The turn with its last round changed. A text before the first `round` event opens a round. */
function withLastRound(turn: ChatTurn, change: (round: ChatRound) => ChatRound): ChatTurn {
  const rounds = turn.rounds.length > 0 ? turn.rounds : [EMPTY_ROUND];
  const last = rounds.at(-1) ?? EMPTY_ROUND;
  return { ...turn, rounds: [...rounds.slice(0, -1), change(last)] };
}

/** The turn with one step changed, in whichever round it is. */
function withStep(turn: ChatTurn, id: string, change: (step: ChatStep) => ChatStep): ChatTurn {
  return {
    ...turn,
    rounds: turn.rounds.map((round) =>
      round.steps.some((step) => step.id === id)
        ? { ...round, steps: round.steps.map((step) => (step.id === id ? change(step) : step)) }
        : round,
    ),
  };
}

/** The turn after one line of the answer stream. `done` and `error` end the turn. */
export function applyChatEvent(turn: ChatTurn, event: ScenarioChatEvent): ChatTurn {
  switch (event.type) {
    case "round":
      return { ...turn, rounds: [...turn.rounds, EMPTY_ROUND] };
    case "text":
      return withLastRound(turn, (round) => ({ ...round, text: round.text + event.text }));
    case "note":
      return withLastRound(turn, (round) => ({ ...round, note: round.note + event.text }));
    case "withdraw":
      return withLastRound(turn, (round) => ({ ...round, text: "", note: "" }));
    case "tool":
      if (event.phase === "start") {
        return withLastRound(turn, (round) => ({
          ...round,
          steps: [...round.steps, { id: event.id, label: event.label, state: "running" }],
        }));
      }
      return withStep(turn, event.id, (step) => ({
        ...step,
        state: event.ok === false ? "failed" : "ok",
      }));
    case "drafts":
      return withStep(turn, event.id, (step) => ({
        ...step,
        drafts: event.answer as ScenarioDraftAnswer,
      }));
    case "run":
      return withStep(turn, event.id, (step) => ({
        ...step,
        run: event.answer as ScenarioRunAnswer,
      }));
    case "done":
      return { ...turn, state: "ended", status: event.status };
    case "error":
      return { ...turn, state: "error", error: event.message };
  }
}

/** What the person reads when a turn ended without a full answer. Null: a normal answer. */
export function endNote(turn: ChatTurn): string | null {
  if (turn.state === "stopped") return "You stopped this answer.";
  if (turn.state === "error") return turn.error;
  switch (turn.status) {
    case "refused":
      return "Claude declined this request. Write it in other words, or start a new conversation.";
    case "truncated":
      return "The answer was too long and stopped. Ask for a shorter answer.";
    case "rounds":
      return "Claude needed more steps than one answer allows. Ask again to continue.";
    case "budget":
      return "The chat used its token budget for today. It works again after midnight UTC.";
    default:
      return null;
  }
}
