// The storage that the LLM tasks need (CLAUDE.md §6): the result cache `llm_result` and the token
// counter `llm_usage`. This package has no database code. The worker gives an implementation.
export interface LlmCacheKey {
  inputHash: string;
  task: string;
  promptVersion: string;
  model: string;
}

export interface LlmTokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface LlmCacheEntry extends LlmCacheKey {
  output: unknown;
  stopReason: string | null;
  usage: LlmTokenUsage;
}

export interface LlmStore {
  /** Cached outputs for these input hashes, by input hash. */
  getCached(
    key: Omit<LlmCacheKey, "inputHash">,
    inputHashes: readonly string[],
  ): Promise<Map<string, unknown>>;
  /** Stores results. A second write of the same key changes nothing. */
  putCached(entries: readonly LlmCacheEntry[]): Promise<void>;
  /** Adds one request to today's counter of a task and model. */
  addUsage(task: string, model: string, usage: LlmTokenUsage): Promise<void>;
  /** All tokens that a task used today (UTC), for all models. */
  tokensUsedToday(task: string): Promise<number>;
}

export const ZERO_USAGE: LlmTokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

export function addUsage(a: LlmTokenUsage, b: LlmTokenUsage): LlmTokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

/** The number that the daily token budget counts: every token that a request used. */
export function totalTokens(usage: LlmTokenUsage): number {
  return usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
}
