// The Claude client with a fake SDK client: the request shape and the handling of each stop reason
// (CLAUDE.md §6, TASKS.md T2.1). No network and no tokens.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createClaudeClient } from "../src/index";

const schema = z.object({ items: z.array(z.object({ id: z.string() })) });

const USAGE = {
  input_tokens: 120,
  output_tokens: 30,
  cache_read_input_tokens: 900,
  cache_creation_input_tokens: 0,
};

function fakeSdk(message: Record<string, unknown>) {
  const requests: Array<Record<string, unknown>> = [];
  const client = {
    beta: {
      messages: {
        create: async (body: Record<string, unknown>) => {
          requests.push(body);
          return { model: "claude-sonnet-5-5", usage: USAGE, stop_details: null, ...message };
        },
      },
    },
  } as unknown as Anthropic;
  return { claude: createClaudeClient({ apiKey: "test-key", client }), requests };
}

const request = {
  model: "claude-sonnet-5-5",
  effort: "low" as const,
  maxTokens: 1000,
  system: "Fixed system prompt.",
  user: "<items>[]</items>",
  schema,
};

describe("claude client", () => {
  it("sends effort, structured output, the cache breakpoint and the fallback, and no thinking or temperature", async () => {
    const { claude, requests } = fakeSdk({
      stop_reason: "end_turn",
      content: [{ type: "text", text: '{"items":[{"id":"a1"}]}' }],
    });
    const result = await claude.structured(request);
    expect(result).toMatchObject({ status: "ok", output: { items: [{ id: "a1" }] } });
    expect(result.usage).toEqual({
      inputTokens: 120,
      outputTokens: 30,
      cacheReadTokens: 900,
      cacheWriteTokens: 0,
    });
    const [body] = requests;
    expect(body?.model).toBe("claude-sonnet-5-5");
    expect(body?.max_tokens).toBe(1000);
    expect(body?.output_config).toMatchObject({ effort: "low", format: { type: "json_schema" } });
    expect(body?.fallbacks).toBe("default");
    expect(body?.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(body?.system).toEqual([
      { type: "text", text: "Fixed system prompt.", cache_control: { type: "ephemeral" } },
    ]);
    for (const key of ["thinking", "temperature", "tool_choice", "budget_tokens"]) {
      expect(body).not.toHaveProperty(key);
    }
  });

  it("reads the stop reason before the content", async () => {
    const refused = fakeSdk({
      stop_reason: "refusal",
      stop_details: { category: "cyber" },
      content: [{ type: "text", text: '{"items":[' }],
    });
    expect(await refused.claude.structured(request)).toMatchObject({
      status: "refused",
      category: "cyber",
    });

    const cut = fakeSdk({
      stop_reason: "max_tokens",
      content: [{ type: "text", text: '{"items":[' }],
    });
    const truncated = await cut.claude.structured(request);
    expect(truncated.status).toBe("truncated");
    // The tokens of a failed request count for the budget.
    expect(truncated.usage.inputTokens).toBe(120);
  });

  it("reports an output that does not match the schema", async () => {
    const wrong = fakeSdk({
      stop_reason: "end_turn",
      content: [{ type: "text", text: '{"items":"x"}' }],
    });
    expect((await wrong.claude.structured(request)).status).toBe("invalid");
    const empty = fakeSdk({ stop_reason: "end_turn", content: [] });
    expect(await empty.claude.structured(request)).toMatchObject({
      status: "invalid",
      detail: "no text",
    });
  });
});
