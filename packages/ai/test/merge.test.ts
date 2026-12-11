// The story merge with a fake Claude client: the checks of the code on the answer, the cache and the
// budget (CLAUDE.md §6). No network and no tokens.
import { describe, expect, it } from "vitest";
import {
  type ClaudeClient,
  createMerger,
  type LlmCacheEntry,
  type LlmStore,
  type MergeInput,
  type MergeOutput,
  toStories,
  totalTokens,
} from "../src/index";

const USAGE = { inputTokens: 400, outputTokens: 80, cacheReadTokens: 0, cacheWriteTokens: 0 };

function memoryStore() {
  const cache = new Map<string, unknown>();
  let used = 0;
  const store: LlmStore = {
    async getCached(_key, inputHashes) {
      const hits = new Map<string, unknown>();
      for (const hash of inputHashes) if (cache.has(hash)) hits.set(hash, cache.get(hash));
      return hits;
    },
    async putCached(entries: readonly LlmCacheEntry[]) {
      for (const entry of entries) cache.set(entry.inputHash, entry.output);
    },
    async addUsage(_task, _model, usage) {
      used += totalTokens(usage);
    },
    async tokensUsedToday() {
      return used;
    },
  };
  return { store, used: () => used };
}

function fakeClaude(output: MergeOutput | "refused") {
  const users: string[] = [];
  const claude: ClaudeClient = {
    async structured(request) {
      users.push(request.user);
      if (output === "refused") {
        return { status: "refused", category: null, usage: USAGE, stopReason: "refusal" };
      }
      return {
        status: "ok",
        output: output as never,
        usage: USAGE,
        stopReason: "end_turn",
        servedBy: request.model,
      };
    },
  };
  return { claude, users };
}

const input = (id: string, headline: string): MergeInput => ({
  id,
  headline,
  summary: `${headline}.`,
  kind: "decision",
  place: null,
  country: "DE",
  firstSeen: "2026-12-09",
  names: ["SuedLink"],
});
// The request holds the events in the order of their IDs: e1 is "ev-a", e2 is "ev-b", e3 is "ev-c".
const inputs = [
  input("ev-c", "Power cut in Aurich"),
  input("ev-a", "EIB lends EUR 1 billion for SuedLink"),
  input("ev-b", "SuedLink gets an EIB loan"),
];
const options = (claude: ClaudeClient, store: LlmStore, dailyTokenBudget = 100_000) => ({
  claude,
  store,
  model: "claude-sonnet-5-5",
  effort: "medium" as const,
  dailyTokenBudget,
});

describe("merge-v1", () => {
  it("returns the stories with the caller IDs, and sends the events as data", async () => {
    const { claude, users } = fakeClaude({
      stories: [
        {
          ids: ["e1", "e2"],
          headline: '"EIB lends EUR 1 billion for the SuedLink power line."',
          summary: "The EIB lends up to EUR 1 billion for SuedLink.",
        },
      ],
    });
    const { store } = memoryStore();
    const result = await createMerger(options(claude, store)).findStories(inputs);
    expect(result).toMatchObject({
      status: "ok",
      fromCache: false,
      stories: [
        { ids: ["ev-a", "ev-b"], headline: "EIB lends EUR 1 billion for the SuedLink power line" },
      ],
    });
    expect(users[0]).toContain("<events>");
    // Claude sees the short IDs, not the database IDs.
    expect(users[0]).not.toContain("ev-a");
  });

  it("rejects an ID that was not in the request, and a story with one event", () => {
    const byPromptId = new Map([
      ["e1", "ev-a"],
      ["e2", "ev-b"],
      ["e3", "ev-c"],
    ]);
    const stories = toStories(
      {
        stories: [
          { ids: ["e1", "e9"], headline: "Not a story", summary: "One valid event only." },
          { ids: ["e2", "e3", "e3"], headline: "A story", summary: "Two valid events." },
          // An event can be in one story only: e2 is used.
          { ids: ["e2", "e1"], headline: "A second story", summary: "The event e2 is used." },
        ],
      },
      byPromptId,
    );
    expect(stories).toEqual([
      { ids: ["ev-b", "ev-c"], headline: "A story", summary: "Two valid events." },
    ]);
  });

  it("does not pay two times for the same set of events", async () => {
    const { claude, users } = fakeClaude({ stories: [] });
    const { store, used } = memoryStore();
    const merger = createMerger(options(claude, store));
    await merger.findStories(inputs);
    const again = await merger.findStories([...inputs].reverse());
    expect(again).toMatchObject({ status: "ok", fromCache: true });
    expect(users).toHaveLength(1);
    expect(used()).toBe(480);
  });

  it("makes no request when the daily budget is used, and keeps the events apart after a refusal", async () => {
    const empty = fakeClaude({ stories: [] });
    const spent = await createMerger(options(empty.claude, memoryStore().store, 0)).findStories(
      inputs,
    );
    expect(spent.status).toBe("budget");
    expect(empty.users).toHaveLength(0);

    const refused = fakeClaude("refused");
    const { store, used } = memoryStore();
    const result = await createMerger(options(refused.claude, store)).findStories(inputs);
    expect(result).toMatchObject({ status: "failed", reason: "refused" });
    // The tokens of a failed request count for the budget.
    expect(used()).toBe(480);
  });

  it("needs two events", async () => {
    const { claude, users } = fakeClaude({ stories: [] });
    const result = await createMerger(options(claude, memoryStore().store)).findStories([
      input("ev-a", "One event"),
    ]);
    expect(result).toMatchObject({ status: "ok", stories: [] });
    expect(users).toHaveLength(0);
  });
});
