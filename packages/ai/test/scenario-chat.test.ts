// The scenario chat loop (`scenario-chat-v3`, TASKS.md T7.14) with a fake SDK stream: the request shape,
// the tool loop and each stop reason. No network and no tokens.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import {
  applyScenarioChanges,
  type ChatTurnEvent,
  echoContent,
  runChatTurn,
  SCENARIO_CHAT_PROMPT_VERSION,
  SCENARIO_CHAT_TOOLS,
  updateScenarioInputSchema,
} from "../src/index";

const USAGE = {
  input_tokens: 100,
  output_tokens: 20,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
};

type Block = Record<string, unknown> & { type: string };

interface FakeReply {
  stop_reason: string;
  content: Block[];
  model?: string;
}

/** A fake SDK client. Each request takes the next reply; the text of the reply streams first. */
function fakeSdk(replies: FakeReply[]) {
  const requests: Array<Record<string, unknown>> = [];
  const client = {
    beta: {
      messages: {
        stream: (body: Record<string, unknown>) => {
          // A copy: the loop appends to its arrays after the request.
          requests.push(structuredClone(body));
          const reply = replies[requests.length - 1];
          if (!reply) throw new Error("No more fake replies.");
          const handlers: Record<string, Array<(text: string) => void>> = {};
          const stream = {
            on(event: string, handler: (text: string) => void) {
              (handlers[event] ??= []).push(handler);
              return stream;
            },
            async finalMessage() {
              for (const block of reply.content) {
                if (block.type === "text") {
                  for (const handler of handlers.text ?? []) handler(String(block.text));
                }
              }
              return {
                model: reply.model ?? "claude-sonnet-5-5",
                usage: USAGE,
                stop_reason: reply.stop_reason,
                content: reply.content,
              };
            },
          };
          return stream;
        },
      },
    },
  } as unknown as Anthropic;
  return { client, requests };
}

function turn(client: Anthropic, extra: Partial<Parameters<typeof runChatTurn>[0]> = {}) {
  const events: ChatTurnEvent[] = [];
  const calls: Array<{ name: string; input: unknown; id: string }> = [];
  const usages: number[] = [];
  const promise = runChatTurn({
    client,
    model: "claude-sonnet-5-5",
    effort: "medium",
    history: [],
    user: "Zeebrugge out for 3 days",
    runTool: async (name, input, id) => {
      calls.push({ name, input, id });
      return { content: '{"ok":true}' };
    },
    emit: (event) => events.push(event),
    onUsage: async (usage) => {
      usages.push(usage.inputTokens);
    },
    ...extra,
  });
  return { promise, events, calls, usages };
}

const toolUse = (id: string, name: string, input: unknown): Block => ({
  type: "tool_use",
  id,
  name,
  input,
});

describe("scenario chat turn", () => {
  it("sends effort, adaptive thinking, the betas, the fallback and the cache breakpoints, and no temperature", async () => {
    const { client, requests } = fakeSdk([
      { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] },
    ]);
    const { promise } = turn(client);
    await promise;
    const [body] = requests;
    expect(body?.model).toBe("claude-sonnet-5-5");
    expect(body?.output_config).toEqual({ effort: "medium" });
    expect(body?.thinking).toEqual({
      type: "adaptive",
      display: "updates",
      block_binding: { prefix_mismatch_behavior: "drop_block" },
    });
    expect(body?.fallbacks).toBe("default");
    expect(body?.betas).toContain("server-side-fallback-2026-07-01");
    expect(body?.cache_control).toEqual({ type: "ephemeral" });
    expect(body?.system).toMatchObject([{ type: "text", cache_control: { type: "ephemeral" } }]);
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("tool_choice");
    expect(JSON.stringify(body)).not.toContain("budget_tokens");
  });

  it("runs the tool calls, sends the results back in one user message and returns the turn", async () => {
    const { client, requests } = fakeSdk([
      {
        stop_reason: "tool_use",
        content: [
          { type: "text", text: "I draft it." },
          toolUse("t1", "draft_scenarios", { request: "Zeebrugge" }),
          toolUse("t2", "find_events", { query: "Zeebrugge" }),
        ],
      },
      {
        stop_reason: "end_turn",
        content: [{ type: "text", text: "The engine found no overload." }],
      },
    ]);
    const { promise, events, calls, usages } = turn(client);
    const result = await promise;

    expect(result.status).toBe("done");
    expect(calls.map((call) => call.id)).toEqual(["t1", "t2"]);
    expect(result.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
    expect(result.messages[2]?.content).toEqual([
      { type: "tool_result", tool_use_id: "t1", content: '{"ok":true}' },
      { type: "tool_result", tool_use_id: "t2", content: '{"ok":true}' },
    ]);
    // The second request has the first assistant message and the results, after the user message.
    expect((requests[1]?.messages as unknown[]).length).toBe(3);
    expect(events).toEqual([
      { type: "round", index: 0 },
      { type: "text", text: "I draft it." },
      { type: "round", index: 1 },
      { type: "text", text: "The engine found no overload." },
    ]);
    expect(usages).toEqual([100, 100]);
    expect(result.usage.inputTokens).toBe(200);
  });

  it("gives a failed tool to Claude as an error result", async () => {
    const { client } = fakeSdk([
      { stop_reason: "tool_use", content: [toolUse("t1", "create_scenario", { spec: {} })] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "The spec was not valid." }] },
    ]);
    const { promise } = turn(client, {
      runTool: async () => {
        throw new Error("engine down");
      },
    });
    const result = await promise;
    expect(result.messages[2]?.content).toEqual([
      {
        type: "tool_result",
        tool_use_id: "t1",
        content: "The tool failed: engine down",
        is_error: true,
      },
    ]);
  });

  it("withdraws the text of a refusal and keeps the refused output out of the history", async () => {
    const { client } = fakeSdk([
      { stop_reason: "refusal", content: [{ type: "text", text: "Part of" }] },
    ]);
    const { promise, events } = turn(client);
    const result = await promise;
    expect(result.status).toBe("refused");
    expect(events.at(-1)).toEqual({ type: "withdraw" });
    expect(result.messages).toEqual([{ role: "user", content: "Zeebrugge out for 3 days" }]);
  });

  it("keeps only the text of a cut output and runs no cut tool call", async () => {
    const { client } = fakeSdk([
      {
        stop_reason: "max_tokens",
        content: [{ type: "text", text: "Long" }, toolUse("t1", "find_events", {})],
      },
    ]);
    const { promise, calls } = turn(client);
    const result = await promise;
    expect(result.status).toBe("truncated");
    expect(calls).toEqual([]);
    expect(result.messages[1]).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "Long" }],
    });
  });

  it("stops after the round limit and when the budget says no", async () => {
    const looping = (): FakeReply => ({
      stop_reason: "tool_use",
      content: [toolUse(`t${Math.random()}`, "find_events", { query: "x" })],
    });
    const rounds = turn(fakeSdk([looping(), looping()]).client, { maxRounds: 2 });
    expect((await rounds.promise).status).toBe("rounds");

    const budget = turn(fakeSdk([looping(), looping()]).client, { mayContinue: async () => false });
    const result = await budget.promise;
    expect(result.status).toBe("budget");
    expect(result.messages.map((message) => message.role)).toEqual(["user", "assistant", "user"]);
  });
});

describe("echoContent", () => {
  it("leaves out the thinking and the tool calls before the last fallback block", () => {
    const content = [
      { type: "thinking", thinking: "a", signature: "s" },
      { type: "tool_use", id: "t0", name: "find_events", input: {} },
      { type: "text", text: "kept" },
      { type: "fallback" },
      { type: "thinking", thinking: "b", signature: "s2" },
      { type: "tool_use", id: "t1", name: "find_events", input: {} },
    ] as unknown as Anthropic.Beta.BetaContentBlock[];
    expect(echoContent(content).map((block) => block.type)).toEqual([
      "text",
      "fallback",
      "thinking",
      "tool_use",
    ]);
  });

  it("keeps all blocks when there is no fallback", () => {
    const content = [
      { type: "thinking", thinking: "", signature: "s" },
      { type: "text", text: "a" },
    ] as unknown as Anthropic.Beta.BetaContentBlock[];
    expect(echoContent(content)).toEqual(content);
  });
});

describe("the tools of scenario-chat-v3", () => {
  it("has the five tools in a fixed order", () => {
    expect(SCENARIO_CHAT_PROMPT_VERSION).toBe("scenario-chat-v3");
    expect(SCENARIO_CHAT_TOOLS.map((tool) => tool.name)).toEqual([
      "find_events",
      "draft_scenarios",
      "create_scenario",
      "update_scenario",
      "get_scenario_details",
    ]);
  });

  it("takes only the changed fields for an update, and no type", () => {
    const parsed = updateScenarioInputSchema.parse({
      changes: { duration_hours: 336, why: { duration_hours: "follow-up: two weeks" }, type: "x" },
    });
    expect(parsed.changes).toEqual({
      duration_hours: 336,
      why: { duration_hours: "follow-up: two weeks" },
    });
    expect(updateScenarioInputSchema.safeParse({ changes: { title: "" } }).success).toBe(false);
  });

  it("applies an update to the current spec: why and params merge, a list replaces", () => {
    const spec = {
      type: "large_load",
      title: "Three data centres",
      duration_hours: 24,
      conditions: "normal",
      event_id: null,
      why: { title: "request" },
      params: { sites: [{ name: "A" }, { name: "B" }, { name: "C" }], site_mw: 300 },
    };
    const next = applyScenarioChanges(spec, {
      title: "Two data centres in a cold spell",
      conditions: "winter_peak",
      why: { conditions: "follow-up: cold spell" },
      params: { sites: [{ name: "A" }, { name: "B" }] },
    });
    expect(next).toEqual({
      ...spec,
      title: "Two data centres in a cold spell",
      conditions: "winter_peak",
      why: { title: "request", conditions: "follow-up: cold spell" },
      params: { sites: [{ name: "A" }, { name: "B" }], site_mw: 300 },
    });
    expect(spec.params.sites).toHaveLength(3);
  });
});
