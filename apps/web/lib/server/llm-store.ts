// The LLM cache `llm_result` and the token counter `llm_usage` for the structured Claude calls of the web
// app (CLAUDE.md §6). It implements the `LlmStore` interface of packages/ai, as
// apps/worker/src/enrich/llm-store.ts does for the worker. The counter is in ./llm-usage.
import "server-only";
import type { LlmStore } from "@grideye/ai";
import { llmResult } from "@grideye/db";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "./db";
import { addLlmUsage, llmTokensUsedToday } from "./llm-usage";

export const webLlmStore: LlmStore = {
  async getCached(key, inputHashes) {
    const found = new Map<string, unknown>();
    if (inputHashes.length === 0) return found;
    const rows = await getDb()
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
    await getDb()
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

  addUsage: addLlmUsage,
  tokensUsedToday: llmTokensUsedToday,
};
