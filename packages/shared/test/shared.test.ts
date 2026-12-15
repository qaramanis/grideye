import { describe, expect, it } from "vitest";
import {
  QUEUE_NAMES,
  RISK_CATEGORIES,
  RISK_CATEGORY_KEYS,
  enrichJobSchema,
  jobSchemas,
  parseEnv,
  scenarioQuestionsSchema,
  scoreJobSchema,
  visibleQuestions,
  workerEnvSchema,
} from "../src/index";

describe("taxonomy-v1", () => {
  it("has the 8 troullos categories and the 3 new ones", () => {
    expect(RISK_CATEGORY_KEYS).toHaveLength(11);
    expect(Object.keys(RISK_CATEGORIES).sort()).toEqual([...RISK_CATEGORY_KEYS].sort());
    const origins = Object.values(RISK_CATEGORIES).map((c) => c.origin);
    expect(origins.filter((o) => o === "troullos")).toHaveLength(8);
  });
});

describe("job payloads", () => {
  it("has a schema for each queue, and each queue accepts a ping", () => {
    for (const name of QUEUE_NAMES) {
      expect(jobSchemas[name].safeParse({ kind: "ping" }).success).toBe(true);
    }
  });

  it("rejects an enrich job without a valid article id", () => {
    expect(
      enrichJobSchema.safeParse({ kind: "article", articleId: "42", contentHash: "x" }).success,
    ).toBe(false);
    expect(
      enrichJobSchema.safeParse({
        kind: "article",
        articleId: "0b9f3a8e-6f1d-4c2a-9a51-3e1f0c2d7b44",
        contentHash: "sha256:abc",
      }).success,
    ).toBe(true);
  });

  it("checks the brief date and language", () => {
    expect(
      scoreJobSchema.safeParse({ kind: "brief", date: "2026-12-10", language: "nl" }).success,
    ).toBe(true);
    expect(
      scoreJobSchema.safeParse({ kind: "brief", date: "10/12/2026", language: "nl" }).success,
    ).toBe(false);
    expect(
      scoreJobSchema.safeParse({ kind: "brief", date: "2026-12-10", language: "es" }).success,
    ).toBe(false);
  });
});

describe("parseEnv", () => {
  const valid = {
    DATABASE_URL: "postgres://grideye:secret@127.0.0.1:5432/grideye",
    REDIS_URL: "redis://127.0.0.1:6379",
    ADMIN_TOKEN: "0123456789abcdef",
  };

  it("applies the defaults", () => {
    const env = parseEnv(workerEnvSchema, valid);
    expect(env.WORKER_PORT).toBe(3001);
    expect(env.NOTIFY_MODE).toBe("sandbox");
    expect(env.EMBED_MODEL).toBe("voyage-4-nano:q8_0");
  });

  it("names the bad variables but never shows their values", () => {
    const secret = "short-secret";
    expect(() =>
      parseEnv(workerEnvSchema, { ...valid, ADMIN_TOKEN: secret, DATABASE_URL: "mysql://x" }),
    ).toThrow(/ADMIN_TOKEN.*DATABASE_URL|DATABASE_URL.*ADMIN_TOKEN/);
    try {
      parseEnv(workerEnvSchema, { ...valid, ADMIN_TOKEN: secret });
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }
  });
});

describe("the questions of the scenario chat (scenario-chat-v4)", () => {
  const questions = scenarioQuestionsSchema.parse([
    {
      id: "asset",
      header: "Which asset",
      question: "Which asset fails?",
      options: [{ label: "Line 3073" }, { label: "Substation near Dresden" }, { label: "HKW" }],
      default: 0,
    },
    {
      id: "severity_line",
      header: "How much",
      question: "How much of line 3073 fails?",
      options: [
        { label: "Fully out" },
        {
          label: "Part of its rating lost",
          input: { unit: "% of the rating lost", min: 1, max: 99 },
        },
      ],
      default: 0,
      showIf: { questionId: "asset", options: [0] },
    },
    {
      id: "severity_plant",
      header: "How much",
      question: "How much of the plant fails?",
      options: [
        { label: "Fully out" },
        { label: "Part of its output lost", input: { unit: "MW" } },
      ],
      default: 0,
      showIf: { questionId: "asset", options: [2] },
    },
    {
      id: "duration",
      header: "How long",
      question: "For how long?",
      options: [{ label: "24 hours" }, { label: "48 hours" }],
      default: 0,
    },
  ]);
  const ids = (chosen: Record<string, number | null>) =>
    visibleQuestions(questions, (id) => chosen[id]).map((question) => question.id);

  it("shows the how-much step of the chosen asset only", () => {
    expect(ids({ asset: 0 })).toEqual(["asset", "severity_line", "duration"]);
    expect(ids({ asset: 1 })).toEqual(["asset", "duration"]);
    expect(ids({ asset: 2 })).toEqual(["asset", "severity_plant", "duration"]);
    expect(ids({ asset: null })).toEqual(["asset", "duration"]);
  });

  it("refuses a showIf that names a later question or an option that does not exist", () => {
    const [asset, line] = questions;
    expect(scenarioQuestionsSchema.safeParse([line, asset]).success).toBe(false);
    expect(
      scenarioQuestionsSchema.safeParse([
        asset,
        { ...line, showIf: { questionId: "asset", options: [5] } },
      ]).success,
    ).toBe(false);
  });
});
