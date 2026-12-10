// The token counter `llm_usage` for the Claude calls of the web app (CLAUDE.md §6, "Hard limit"). The
// same rows and the same counting as the worker (apps/worker/src/enrich/llm-store.ts): all tokens of
// one task and one model for one UTC day.
import "server-only";
import type { LlmTokenUsage } from "@grideye/ai";
import { llmUsage } from "@grideye/db";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "./db";

/** The day of the counter, in UTC: YYYY-MM-DD. */
const utcDay = (now: Date = new Date()) => now.toISOString().slice(0, 10);

/** Adds one request to today's counter of a task and model. */
export async function addLlmUsage(task: string, model: string, usage: LlmTokenUsage) {
  await getDb()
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
}

/** All tokens that a task used today (UTC), for all models. */
export async function llmTokensUsedToday(task: string): Promise<number> {
  const [row] = await getDb()
    .select({
      total: sql<string>`coalesce(sum(${llmUsage.inputTokens} + ${llmUsage.outputTokens} + ${llmUsage.cacheReadTokens} + ${llmUsage.cacheWriteTokens}), 0)`,
    })
    .from(llmUsage)
    .where(and(eq(llmUsage.day, utcDay()), eq(llmUsage.task, task)));
  return Number(row?.total ?? 0);
}
