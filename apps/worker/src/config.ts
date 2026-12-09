// Versions and thresholds of the rule logic in the worker (CLAUDE.md §9). When you change a value or a
// rule, increase the version of its block. Each stored result carries the version that made it.

/** Rule pre-filter (TASKS.md T2.0). */
export const PREFILTER = {
  version: "prefilter-v1",
  /**
   * An article that fails the rules still passes when its cosine similarity to a category anchor is at
   * least this value, and it has one more signal (a grid word, a core place or a category word).
   * An initial value from 65 real articles of 2026-12-09 (voyage-4-nano): general news was below 0.34,
   * and grid items were between 0.40 and 0.56. A title with no lead gives a lower value. Check it again
   * with the eval set (TASKS.md T2.9).
   */
  anchorThreshold: 0.43,
  /** Characters of title + lead that the rules and the embedding read. */
  maxTextLength: 1500,
} as const;

/** Clustering of articles into events (TASKS.md T2.6). */
export const CLUSTER = {
  version: "cluster-v1",
  /** An article joins only an event that was last seen inside this window. */
  windowHours: 72,
  /** Events that the HNSW search returns for one article. */
  candidates: 8,
  /**
   * Join when the cosine similarity to the event centroid is at least this value, and the article is a
   * MinHash copy of an article of the event, or shares a place (city, region or sea) or a tracked project.
   */
  joinThreshold: 0.72,
  /** Join on the similarity alone at or above this value. */
  strongThreshold: 0.86,
} as const;

/** Syndication check and evidence status (TASKS.md T2.7). */
export const EVIDENCE = {
  version: "evidence-v1",
  /** MinHash similarity at or above this value marks a syndicated copy (troullos `intel/text.py`). */
  syndicationThreshold: 0.55,
  /** Base confidence for the best tier among the independent sources of an event. */
  tierConfidence: { 1: 0.75, 2: 0.5, 3: 0.3 } as Record<number, number>,
  /** Added for each independent publisher after the first one, up to the maximum. */
  corroborationStep: 0.1,
  corroborationMax: 0.2,
  disputedPenalty: 0.25,
} as const;

/** Claude classification (TASKS.md T2.2). The prompt version is in packages/ai. */
export const CLASSIFY = {
  /** Events in one Claude request (CLAUDE.md §6, "Token budget"). */
  batchSize: 10,
  /** Requests that one classify job makes before it gives the queue back. */
  maxBatchesPerJob: 6,
  /** Wait after the first new event, so that more events go into the same request. */
  debounceMs: 10_000,
} as const;

/** HTTP behaviour of the ingest stage (TASKS.md T1.2). */
export const FETCH = {
  timeoutMs: 20_000,
  /** Tries after the first one, for network errors, HTTP 5xx and HTTP 429. */
  retries: 2,
  backoffMs: 1_500,
  /** The fetch helper waits for a `Retry-After` up to this time. A longer one fails the job, which BullMQ retries later. */
  maxRetryAfterMs: 20_000,
  maxBodyBytes: 8 * 1024 * 1024,
  robotsCacheSeconds: 24 * 3600,
} as const;

/** GDELT asks for at most one request every 5 seconds (CLAUDE.md §8). */
export const GDELT = {
  rateLimitGroup: "gdelt",
  minGapMs: 6_000,
  /** After an HTTP 429, no GDELT request starts for this time. */
  coolDownMs: 60_000,
} as const;
