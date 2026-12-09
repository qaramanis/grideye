// Integration check for TASKS.md T2.4 ("Done when"). It needs the running `embeddings` and `postgres`
// containers (docker compose up -d postgres embeddings) and the migrations (pnpm db:migrate).
// Run: pnpm --filter @grideye/ai test:integration
// It writes test rows in one transaction and rolls the transaction back, so no row stays.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { article, createDb, source } from "@grideye/db";
import { asc, cosineDistance, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type EmbeddingsClient,
  cosineSimilarity,
  createEmbeddingsClientFromEnv,
} from "../../src/index";

const enabled = process.env.INTEGRATION === "1";

// The host-side DATABASE_URL and EMBED_URL are in the repository .env file.
const envFile = resolve(import.meta.dirname, "../../../../.env");
if (enabled && !process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

// Test texts written for this check (not real news). A and B tell the same story in different
// words, NL is a Dutch version of A, and C is an unrelated story.
const TEXTS = {
  a: "Protesters blocked the access road to the construction site of a high-voltage substation in West Flanders on Saturday, police said.",
  b: "On Saturday, demonstrators blocked the road to the building site of a new high-voltage substation in West Flanders, according to the police.",
  nl: "Betogers blokkeerden zaterdag de toegangsweg naar de bouwplaats van een hoogspanningsstation in West-Vlaanderen, meldt de politie.",
  c: "The city council approved next year's budget for public libraries and swimming pools after a long debate.",
} as const;

describe.skipIf(!enabled)("T2.4 embeddings client against the real services", () => {
  let client: EmbeddingsClient;
  let vectors: Record<keyof typeof TEXTS, number[]>;

  beforeAll(async () => {
    client = createEmbeddingsClientFromEnv();
    const keys = Object.keys(TEXTS) as (keyof typeof TEXTS)[];
    const result = await client.embed(
      keys.map((key) => TEXTS[key]),
      "document",
    );
    vectors = Object.fromEntries(keys.map((key, i) => [key, result[i]])) as typeof vectors;
  }, 120_000);

  it("gives unit-length vectors with 1024 dimensions", () => {
    for (const vector of Object.values(vectors)) {
      expect(vector).toHaveLength(1024);
      expect(Math.hypot(...vector)).toBeCloseTo(1, 6);
    }
    expect(client.modelTag).toBe("voyage-4-nano:q8_0@1024");
  });

  it("puts near-duplicate articles closer together than unrelated ones (EN and NL)", () => {
    const nearDuplicate = cosineSimilarity(vectors.a, vectors.b);
    const translation = cosineSimilarity(vectors.a, vectors.nl);
    const unrelated = cosineSimilarity(vectors.a, vectors.c);
    console.info({ nearDuplicate, translation, unrelated });

    expect(nearDuplicate).toBeGreaterThan(unrelated);
    expect(translation).toBeGreaterThan(unrelated);
  });

  it("gives the same vector for NFC and NFD forms of a text", async () => {
    const nfc = "Manifestation devant le poste électrique de Liège";
    const [fromNfc, fromNfd] = await client.embed([nfc, nfc.normalize("NFD")], "document");
    expect(cosineSimilarity(fromNfc!, fromNfd!)).toBeCloseTo(1, 6);
  });

  it("finds the matching document for a query", async () => {
    const query = await client.embedOne("road blockade at a substation construction site", "query");
    expect(cosineSimilarity(query, vectors.a)).toBeGreaterThan(cosineSimilarity(query, vectors.c));
  });

  describe("storage in article.embedding", () => {
    const database = enabled ? createDb(process.env.DATABASE_URL ?? "", { max: 1 }) : undefined;
    const rollback = new Error("roll back the test rows");

    afterAll(async () => {
      await database?.close();
    });

    it("stores the vectors with their model tag, and pgvector ranks them by cosine distance", async () => {
      if (!database) throw new Error("No database client.");
      let ranking: { title: string; embeddingModel: string | null; distance: number }[] = [];

      await database.db
        .transaction(async (tx) => {
          const [testSource] = await tx
            .insert(source)
            .values({
              key: `t2-4-integration-${crypto.randomUUID()}`,
              name: "T2.4 integration test",
              kind: "rss",
              url: "https://example.invalid/feed",
              tier: 3,
              intervalSeconds: 3600,
            })
            .returning({ id: source.id });

          const rows = await tx
            .insert(article)
            .values(
              (["b", "nl", "c"] as const).map((key) => ({
                sourceId: testSource!.id,
                canonicalUrl: `https://example.invalid/${key}/${crypto.randomUUID()}`,
                url: `https://example.invalid/${key}`,
                contentHash: key,
                title: key,
                embedding: vectors[key],
                embeddingModel: client.modelTag,
                dataOrigin: "synthetic" as const,
              })),
            )
            .returning({ id: article.id });

          const distance = cosineDistance(article.embedding, vectors.a).mapWith(Number);
          ranking = await tx
            .select({ title: article.title, embeddingModel: article.embeddingModel, distance })
            .from(article)
            .where(
              inArray(
                article.id,
                rows.map((row) => row.id),
              ),
            )
            .orderBy(asc(distance));

          throw rollback;
        })
        .catch((error: unknown) => {
          if (error !== rollback) throw error;
        });

      console.info(ranking);
      expect(ranking).toHaveLength(3);
      // The unrelated article is the farthest from article A.
      expect(ranking[2]?.title).toBe("c");
      expect(ranking.every((row) => row.embeddingModel === "voyage-4-nano:q8_0@1024")).toBe(true);
    });
  });
});
