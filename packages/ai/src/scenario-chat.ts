// The scenario chat with Claude (`scenario-chat-v1`, TASKS.md T7.14): one turn of a conversation with
// tool use. Claude calls the read-only tools of the caller (find events, draft with the engine rules,
// calculate in the engine) until it answers. The text streams to the caller while Claude writes it.
//
// - The conversation is append-only: the system prompt and the tools never change, and the history
//   comes back unchanged with its thinking blocks (preserved thinking). A block that fails the check
//   anyway is dropped (`prefix_mismatch_behavior: "drop_block"`), not answered with HTTP 400.
// - Each request has the effort and the server-side fallback of CLAUDE.md §6, and no `temperature`,
//   `budget_tokens` or disabled thinking. The stop reason is read before the content.
// - Claude calculates nothing: the tools give every number (CLAUDE.md §6).
// - A client tool (`ask_person`) is answered by the person, not by the server: the turn stops at its call
//   with the status `asked`, and the next turn starts with its result (`scenario-chat-v4`).
import Anthropic from "@anthropic-ai/sdk";
import { type LlmEffort, toLlmError, toUsage } from "./claude";
import { SCENARIO_CHAT_SYSTEM_PROMPT, SCENARIO_CHAT_TOOLS } from "./prompts/scenario-chat";
import { addUsage, type LlmTokenUsage, ZERO_USAGE } from "./store";

/** A declined request runs again on the model that Anthropic recommends for that category. */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** Lets a request drop a thinking block that fails the conversation check, in place of HTTP 400. */
const BINDING_BETA = "thinking-binding-controls-2026-08-01";
/** Returns the short notes that Claude writes between tool calls as thinking text. */
const UPDATES_BETA = "thinking-display-updates-2026-08-18";

export type ChatMessage = Anthropic.Beta.BetaMessageParam;
/** One content block of a message that goes to the API. */
export type ChatContentBlock = Anthropic.Beta.BetaContentBlockParam;

/** What a tool gives back to Claude. */
export interface ChatToolResult {
  /** The text for Claude: JSON in most cases. */
  content: string;
  isError?: boolean;
}

/** What the caller gets while a turn runs, in order. */
export type ChatTurnEvent =
  /** A piece of Claude's answer. */
  | { type: "text"; text: string }
  /** A piece of a short note that Claude writes between two tool calls. */
  | { type: "note"; text: string }
  /** The text and the notes since the last `round` event are not valid (a refusal or a cut output). */
  | { type: "withdraw" }
  /** A new request to the model starts. */
  | { type: "round"; index: number };

export interface ChatTurnOptions {
  client: Anthropic;
  model: string;
  effort: LlmEffort;
  /** The conversation before this turn, as earlier turns returned it. */
  history: readonly ChatMessage[];
  /**
   * The new message of the person, with any trusted note of the caller. After `asked`, the content
   * blocks of the reply: the result of the client tool first.
   */
  user: string | ChatContentBlock[];
  /** Runs one tool call. Its errors become an error result for Claude. */
  runTool: (name: string, input: unknown, id: string) => Promise<ChatToolResult>;
  /** The tools that the person answers (`ask_person`). The page gets the call, not the server. */
  clientTools?: ReadonlySet<string>;
  /**
   * Gives a client tool call to the page. Null: the page has it, and the turn stops with `asked`. A
   * result: the call is not valid, and the result goes back to Claude as an error.
   */
  askClient?: (name: string, input: unknown, id: string) => Promise<ChatToolResult | null>;
  emit: (event: ChatTurnEvent) => void;
  /** The usage of each request, for the daily token counter. */
  onUsage?: (usage: LlmTokenUsage, model: string) => Promise<void>;
  /** Checked before each request after the first: false stops the turn (the daily token budget). */
  mayContinue?: () => Promise<boolean>;
  maxRounds?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export type ChatTurnStatus =
  /** Claude answered. */
  | "done"
  /** Claude called a client tool: the next turn starts with the reply of the person. */
  | "asked"
  /** A safety classifier declined the request, also on the fallback model. */
  | "refused"
  /** The output reached `max_tokens`. */
  | "truncated"
  /** Claude still wanted to call tools after `maxRounds` requests. */
  | "rounds"
  /** `mayContinue` said no. */
  | "budget";

export interface ChatTurnResult {
  status: ChatTurnStatus;
  /** The messages of this turn. The caller appends them to the history, unchanged. */
  messages: ChatMessage[];
  usage: LlmTokenUsage;
  /** The model that wrote the last answer (a fallback model after a refusal). */
  servedBy: string | null;
}

/**
 * The content of an assistant message as it must go back in the next request. After a fallback in the
 * middle of an output, the thinking and tool-use blocks before the last `fallback` block stay out; the
 * `fallback` block itself stays where it is.
 */
export function echoContent(
  content: readonly Anthropic.Beta.BetaContentBlock[],
): Anthropic.Beta.BetaContentBlockParam[] {
  const boundary = content.findLastIndex((block) => block.type === "fallback");
  if (boundary < 0) return [...content];
  const omitted = new Set(["thinking", "redacted_thinking", "tool_use"]);
  return content.filter((block, index) => index >= boundary || !omitted.has(block.type));
}

/** The SDK client of the chat. The SDK tries a retriable error again two times. */
export function createChatClient(apiKey: string): Anthropic {
  return new Anthropic({ apiKey, maxRetries: 2 });
}

/** The caller stopped the request (the browser closed the connection). */
export function isAbortError(error: unknown): boolean {
  return error instanceof Anthropic.APIUserAbortError;
}

/** One turn: requests to Claude and tool calls until Claude answers, or a limit stops the turn. */
export async function runChatTurn(options: ChatTurnOptions): Promise<ChatTurnResult> {
  const maxRounds = options.maxRounds ?? 6;
  const turn: ChatMessage[] = [{ role: "user", content: options.user }];
  let usage = ZERO_USAGE;
  let servedBy: string | null = null;

  for (let index = 0; index < maxRounds; index += 1) {
    if (index > 0 && options.mayContinue && !(await options.mayContinue())) {
      return { status: "budget", messages: turn, usage, servedBy };
    }
    options.emit({ type: "round", index });

    let message: Anthropic.Beta.BetaMessage;
    try {
      const stream = options.client.beta.messages.stream(
        {
          model: options.model,
          max_tokens: options.maxTokens ?? 8000,
          // The tools come first in the prompt, then the system prompt: one breakpoint after the
          // system prompt caches the two. The top-level breakpoint caches the conversation.
          system: [
            {
              type: "text",
              text: SCENARIO_CHAT_SYSTEM_PROMPT,
              cache_control: { type: "ephemeral" },
            },
          ],
          tools: SCENARIO_CHAT_TOOLS,
          messages: [...options.history, ...turn],
          cache_control: { type: "ephemeral" },
          output_config: { effort: options.effort },
          thinking: {
            type: "adaptive",
            display: "updates",
            block_binding: { prefix_mismatch_behavior: "drop_block" },
          },
          betas: [FALLBACK_BETA, BINDING_BETA, UPDATES_BETA],
          fallbacks: "default",
        },
        { signal: options.signal },
      );
      stream.on("text", (text) => options.emit({ type: "text", text }));
      stream.on("thinking", (text) => {
        if (text) options.emit({ type: "note", text });
      });
      message = await stream.finalMessage();
    } catch (error) {
      if (error instanceof Anthropic.APIUserAbortError) throw error;
      throw toLlmError(error);
    }

    const requestUsage = toUsage(message.usage);
    usage = addUsage(usage, requestUsage);
    servedBy = message.model;
    await options.onUsage?.(requestUsage, message.model);

    // Always the stop reason first, then the content.
    if (message.stop_reason === "refusal") {
      // A refusal in the middle of the output keeps a part: it is not an answer.
      options.emit({ type: "withdraw" });
      return { status: "refused", messages: turn, usage, servedBy };
    }
    if (message.stop_reason === "max_tokens") {
      // A tool call that was cut is not run. The text stays, so that the history stays valid.
      const text = message.content.filter((block) => block.type === "text");
      if (text.length > 0) turn.push({ role: "assistant", content: text });
      return { status: "truncated", messages: turn, usage, servedBy };
    }

    turn.push({ role: "assistant", content: echoContent(message.content) });
    if (message.stop_reason === "pause_turn") continue;

    const calls = message.content.filter(
      (block): block is Anthropic.Beta.BetaToolUseBlock => block.type === "tool_use",
    );
    if (message.stop_reason !== "tool_use" || calls.length === 0) {
      return { status: "done", messages: turn, usage, servedBy };
    }

    // A client tool alone in its message: the page asks the person, and the turn stops. Its result is
    // the first block of the next user message (the reply).
    const [only] = calls;
    if (calls.length === 1 && only && options.clientTools?.has(only.name) && options.askClient) {
      const refused = await options.askClient(only.name, only.input, only.id);
      if (refused === null) return { status: "asked", messages: turn, usage, servedBy };
      turn.push({
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: only.id, content: refused.content, is_error: true },
        ],
      });
      continue;
    }

    // All results of one assistant message go back in one user message.
    const results = await Promise.all(
      calls.map(async (call): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
        let result: ChatToolResult;
        try {
          // A client tool next to other tools cannot wait for the person: Claude calls it again alone.
          result = options.clientTools?.has(call.name)
            ? {
                content: `Call ${call.name} alone, as the only tool call of a message, after the other tools.`,
                isError: true,
              }
            : await options.runTool(call.name, call.input, call.id);
        } catch (error) {
          result = {
            content: `The tool failed: ${error instanceof Error ? error.message : String(error)}`,
            isError: true,
          };
        }
        return {
          type: "tool_result",
          tool_use_id: call.id,
          content: result.content,
          ...(result.isError ? { is_error: true } : {}),
        };
      }),
    );
    turn.push({ role: "user", content: results });
  }
  return { status: "rounds", messages: turn, usage, servedBy };
}
