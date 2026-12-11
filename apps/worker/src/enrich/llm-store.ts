// The LLM cache `llm_result` and the token counter `llm_usage` in Postgres (CLAUDE.md §6).
// It implements the `LlmStore` interface of packages/ai.
import type { LlmStore } from "@grideye/ai";
import { type Db, llmResult, llmUsage } from "@grideye/db";
import { and, eq, inArray, sql } from "drizzle-orm";

/** The day of the counter, in UTC: YYYY-MM-DD. */
const utcDay = (now: Date = new Date()) => now.toISOString().slice(0, 10);

export function createLlmStore(db: Db): LlmStore {
  return {
    async getCached(key, inputHashes) {
      const found = new Map<string, unknown>();
      if (inputHashes.length === 0) return found;
      const rows = await db
        .select({ inputHash: llmResult.inputHash, output: llmResult.output })
        .from(llmResult)
        .where(
          and(
            eq(llmResult.task, key.task),
            eq(llmResult.promptVersion, key.promptVersion),
            eq(llmResult.model, key.model),
            inArray(llmResult.inputHash, [...inputHashes]),
          ),
        );
      for (const row of rows) found.set(row.inputHash, row.output);
      return found;
    },

    async putCached(entries) {
      if (entries.length === 0) return;
      await db
        .insert(llmResult)
        .values(
          entries.map((entry) => ({
            inputHash: entry.inputHash,
            task: entry.task,
            promptVersion: entry.promptVersion,
            model: entry.model,
            output: entry.output,
            stopReason: entry.stopReason,
            inputTokens: entry.usage.inputTokens,
            outputTokens: entry.usage.outputTokens,
            cacheReadTokens: entry.usage.cacheReadTokens,
            cacheWriteTokens: entry.usage.cacheWriteTokens,
          })),
        )
        .onConflictDoNothing();
    },

    async addUsage(task, model, usage) {
      await db
        .insert(llmUsage)
        .values({
          day: utcDay(),
          task,
          model,
          requests: 1,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cacheReadTokens: usage.cacheReadTokens,
          cacheWriteTokens: usage.cacheWriteTokens,
        })
        .onConflictDoUpdate({
          target: [llmUsage.day, llmUsage.task, llmUsage.model],
          set: {
            requests: sql`${llmUsage.requests} + 1`,
            inputTokens: sql`${llmUsage.inputTokens} + excluded.input_tokens`,
            outputTokens: sql`${llmUsage.outputTokens} + excluded.output_tokens`,
            cacheReadTokens: sql`${llmUsage.cacheReadTokens} + excluded.cache_read_tokens`,
            cacheWriteTokens: sql`${llmUsage.cacheWriteTokens} + excluded.cache_write_tokens`,
          },
        });
    },

    async tokensUsedToday(task) {
      const [row] = await db
        .select({
          total: sql<string>`coalesce(sum(${llmUsage.inputTokens} + ${llmUsage.outputTokens} + ${llmUsage.cacheReadTokens} + ${llmUsage.cacheWriteTokens}), 0)`,
        })
        .from(llmUsage)
        .where(and(eq(llmUsage.day, utcDay()), eq(llmUsage.task, task)));
      return Number(row?.total ?? 0);
    },
  };
}
