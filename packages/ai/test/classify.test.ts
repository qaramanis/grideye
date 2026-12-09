// The classifier with a fake Claude client and a store in memory: no network, no tokens.
import { describe, expect, it } from "vitest";
import {
  type ClassifiedItemOutput,
  type ClassifyInput,
  type ClaudeClient,
  createClassifier,
  type LlmCacheEntry,
  type LlmStore,
  type LlmTokenUsage,
  type StructuredResult,
  toClassification,
  totalTokens,
} from "../src/index";

const USAGE: LlmTokenUsage = {
  inputTokens: 900,
  outputTokens: 100,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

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
      for (const entry of entries)
        if (!cache.has(entry.inputHash)) cache.set(entry.inputHash, entry.output);
    },
    async addUsage(_task, _model, usage) {
      used += totalTokens(usage);
    },
    async tokensUsedToday() {
      return used;
    },
  };
  return { store, cache, used: () => used };
}

const item = (id: string, overrides: Partial<ClassifiedItemOutput> = {}): ClassifiedItemOutput => ({
  id,
  language: "en",
  energy_specific: true,
  kind: "incident",
  headline: "Storm damages a transmission line near Ghent",
  relevance: "medium",
  relevance_reason: "A storm damaged a transmission line in the scope area.",
  categories: ["weather_climate"],
  organizations: ["Elia"],
  tracked_projects: [],
  other_projects: [],
  place_name: "Ghent",
  country: "be",
  location: {
    name: "Ghent",
    latitude: 51.0543,
    longitude: 3.7174,
    precision: "city",
    basis: "event_place",
  },
  permit_stage: null,
  legal_stage: null,
  security_type: null,
  demonstration: null,
  amounts: [],
  summary: "A storm damaged a transmission line near Ghent.",
  ...overrides,
});

/** A fake Claude. `answer` gets the prompt IDs of the request (a1, a2, …). */
function fakeClaude(
  answer: (ids: string[]) => StructuredResult<{ items: ClassifiedItemOutput[] }>,
) {
  const requests: string[][] = [];
  const claude: ClaudeClient = {
    async structured(request) {
      const ids = [...request.user.matchAll(/"id": "(a\d+)"/g)].map((match) => match[1] as string);
      requests.push(ids);
      return answer(ids) as never;
    },
  };
  return { claude, requests };
}

const ok = (
  items: ClassifiedItemOutput[],
): StructuredResult<{ items: ClassifiedItemOutput[] }> => ({
  status: "ok",
  output: { items },
  usage: USAGE,
  stopReason: "end_turn",
  servedBy: "claude-sonnet-5-5",
});

const input = (id: string, title: string): ClassifyInput => ({
  id,
  title,
  lead: null,
  outlet: "Example",
  published: "2026-12-09",
});

const classifier = (claude: ClaudeClient, store: LlmStore, dailyTokenBudget = 1_000_000) =>
  createClassifier({ claude, store, model: "claude-sonnet-5-5", effort: "low", dailyTokenBudget });

describe("classifier", () => {
  it("classifies many items in one request and never pays twice for the same input", async () => {
    const { store, used } = memoryStore();
    const { claude, requests } = fakeClaude((ids) => ok(ids.map((id) => item(id))));
    const client = classifier(claude, store);

    const first = await client.classify([
      input("e1", "Storm hits Ghent"),
      input("e2", "Flood in Liège"),
    ]);
    expect(requests).toEqual([["a1", "a2"]]);
    expect(first.requests).toBe(1);
    expect(first.results.get("e1")).toMatchObject({ status: "classified", fromCache: false });
    expect(used()).toBe(1000);

    const second = await client.classify([
      input("e1", "Storm hits Ghent"),
      input("e3", "New item"),
    ]);
    // Only the new item goes to the model.
    expect(requests[1]).toEqual(["a1"]);
    expect(second.results.get("e1")).toMatchObject({ status: "classified", fromCache: true });
    expect(second.results.get("e3")).toMatchObject({ status: "classified", fromCache: false });
  });

  it("makes no request when the daily token budget is used", async () => {
    const { store } = memoryStore();
    await store.addUsage("classify", "claude-sonnet-5-5", USAGE);
    const { claude, requests } = fakeClaude((ids) => ok(ids.map((id) => item(id))));
    const result = await classifier(claude, store, 1000).classify([
      input("e1", "Storm hits Ghent"),
    ]);
    expect(requests).toHaveLength(0);
    expect(result.budgetExhausted).toBe(true);
    expect(result.results.get("e1")).toEqual({ status: "budget" });
  });

  it("rejects an ID that was not in the input and reports the missing item", async () => {
    const { store } = memoryStore();
    const { claude } = fakeClaude(() => ok([item("a1"), item("a9"), item("a1")]));
    const result = await classifier(claude, store).classify([
      input("e1", "Storm hits Ghent"),
      input("e2", "Flood in Liège"),
    ]);
    expect(result.results.get("e1")?.status).toBe("classified");
    expect(result.results.get("e2")).toEqual({ status: "failed", reason: "missing in the output" });
    expect(result.results.size).toBe(2);
  });

  it("tries the items of a declined group one at a time and remembers a refusal", async () => {
    const { store } = memoryStore();
    const { claude, requests } = fakeClaude((ids) =>
      ids.length > 1 || requests.length === 2
        ? { status: "refused", category: "cyber", usage: USAGE, stopReason: "refusal" }
        : ok(ids.map((id) => item(id))),
    );
    const client = classifier(claude, store);
    const result = await client.classify([input("e1", "Item one"), input("e2", "Item two")]);
    // One request for the group, then one for each item.
    expect(requests).toHaveLength(3);
    expect(result.results.get("e1")).toMatchObject({ status: "refused", category: "cyber" });
    expect(result.results.get("e2")?.status).toBe("classified");

    const again = await client.classify([input("e1", "Item one")]);
    expect(requests).toHaveLength(3);
    expect(again.results.get("e1")).toMatchObject({ status: "refused", fromCache: true });
  });

  it("refuses more than 10 items in one call", async () => {
    const { store } = memoryStore();
    const { claude } = fakeClaude((ids) => ok(ids.map((id) => item(id))));
    const many = Array.from({ length: 11 }, (_, index) => input(`e${index}`, `Item ${index}`));
    await expect(classifier(claude, store).classify(many)).rejects.toThrow(/at most 10/);
  });
});

describe("toClassification", () => {
  it("sets the numbers in code and cleans the values of the model", () => {
    const result = toClassification(
      item("a1", {
        relevance: "high",
        country: " be ",
        organizations: ["Elia", " Elia ", "", "50Hertz"],
        categories: ["weather_climate", "weather_climate", "permit_legal"],
        summary: Array.from({ length: 60 }, (_, index) => `word${index}`).join(" "),
        amounts: [{ value: 3.5, unit: " EUR bn ", what: " budget " }],
      }),
    );
    expect(result.relevance).toBe(3);
    expect(result.country).toBe("BE");
    expect(result.organizations).toEqual(["Elia", "50Hertz"]);
    expect(result.categories).toEqual(["permit_legal", "weather_climate"]);
    expect(result.summary.split(/\s+/).length).toBeLessThanOrEqual(40);
    expect(result.amounts).toEqual([{ value: 3.5, unit: "EUR bn", what: "budget" }]);
    expect(toClassification(item("a1", { country: "Belgium" })).country).toBeNull();
  });

  it("keeps a valid point of the event, rounded to 5 decimals", () => {
    const result = toClassification(
      item("a1", {
        location: {
          name: " Gezelle substation ",
          latitude: 51.27712345,
          longitude: 3.20001119,
          precision: "exact",
          basis: "event_place",
        },
      }),
    );
    expect(result.location).toEqual({
      name: "Gezelle substation",
      latitude: 51.27712,
      longitude: 3.20001,
      precision: "exact",
      basis: "event_place",
    });
    expect(toClassification(item("a1", { location: null })).location).toBeNull();
  });

  it("drops a point that is out of range, at (0, 0) or with no name", () => {
    const ghent = item("a1").location;
    if (!ghent) throw new Error("the fixture has a location");
    const check = (changes: Partial<typeof ghent>) =>
      toClassification(item("a1", { location: { ...ghent, ...changes } })).location;
    expect(check({ latitude: 91 })).toBeNull();
    expect(check({ longitude: -180.5 })).toBeNull();
    expect(check({ latitude: Number.NaN })).toBeNull();
    expect(check({ latitude: 0, longitude: 0 })).toBeNull();
    expect(check({ name: "  " })).toBeNull();
    // The seat of the actor is a valid point: the basis says what it stands for.
    expect(check({ name: "Brussels", basis: "actor_seat" })?.basis).toBe("actor_seat");
  });
});
