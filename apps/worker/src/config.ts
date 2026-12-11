// Versions and thresholds of the rule logic in the worker (CLAUDE.md §9). When you change a value or a
// rule, increase the version of its block. Each stored result carries the version that made it.

/** Rule pre-filter (TASKS.md T2.0). */
export const PREFILTER = {
  /**
   * v2 (2026-12-09): only energy items pass. A security word with a place in Belgium or Germany no
   * longer passes alone (rule `security_in_scope` is gone), a grid incident word passes alone (rule
   * `grid_incident`), and the anchor rule needs a grid word or an official source.
   * v3 (2026-12-10): the names of the 7 tracked projects no longer pass an article (user decision: the
   * project list is removed). The rule `tracked_name` now means Elia or 50Hertz. No stored article
   * named a project, so migration 0011 gives the stored results the version v3.
   */
  version: "prefilter-v3",
  /**
   * An article that fails the rules still passes when its cosine similarity to a category anchor is at
   * least this value, and it has an energy signal (a grid word, or a tier-1 source).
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
  /** v2 (2026-12-10): the join signal "the same tracked project" is removed with the project list. */
  version: "cluster-v2",
  /** An article joins only an event that was last seen inside this window. */
  windowHours: 72,
  /** Events that the HNSW search returns for one article. */
  candidates: 8,
  /**
   * Join when the cosine similarity to the event centroid is at least this value, and the article is a
   * MinHash copy of an article of the event, or shares a place (city, region or sea).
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

/**
 * The gate after the classification: which events the product shows. An event is `active` when Claude
 * says that it is about the electricity system, that it is not background, and that Elia Group must
 * act on it or prepare for it (relevance at or above EVENT_MIN_RELEVANCE). All other events are
 * `dismissed`: they stay in the database with the reason.
 */
export const GATE = { version: "gate-v1" } as const;

/** Merge of the active events that tell the same story (the prompt version is in packages/ai). */
export const MERGE = {
  /**
   * Two events can be the same story only when their times are at most this far apart. An official
   * notice and its press reports can be more than a week apart (the EIB loan for SuedLink: 30 November
   * and 9 December 2026), so the window is longer than the clustering window.
   */
  windowHours: 14 * 24,
  /** Neighbours that the HNSW search returns for one event. */
  candidates: 5,
  /**
   * A neighbour is a candidate at or above this cosine similarity of the event centroids. On the events
   * of 2026-12-09, pairs of one story were between 0.74 and 0.86, and pairs of two stories reached 0.82:
   * the vector cannot decide. So this value is low, and Claude decides.
   */
  candidateThreshold: 0.62,
  /** Events that wait for the check, in one Claude request (their neighbours come on top). */
  seedsPerRequest: 10,
  /** Requests that one merge job makes before it gives the queue back. */
  maxRequestsPerJob: 6,
  /** Wait after a classify job, so that one merge job sees all new events. */
  debounceMs: 5_000,
} as const;

/** Claude classification (TASKS.md T2.2). The prompt version is in packages/ai. */
export const CLASSIFY = {
  /** Events in one Claude request (CLAUDE.md §6, "Token budget"). */
  batchSize: 10,
  /** Requests that one classify job makes before it gives the queue back. */
  maxBatchesPerJob: 6,
  /** Wait after the first new event, so that more events go into the same request. */
  debounceMs: 10_000,
  /**
   * With more article jobs than this in the queue (a backfill, or a run after a new version of the
   * rules), the classify job waits: the events still change, and a request for an event that the rules
   * then remove is wasted.
   */
  maxArticleBacklog: 20,
  postponeMs: 15_000,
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

/**
 * The alert rule `alert-v1` (TASKS.md T4.3, score/escalation.ts, docs/rules/RULES_HEATMAP.md): part B of
 * the rules heatmap gives the level and the channel of each active event and each weather forecast item.
 * Prepare, Act and Emergency make an alert; Watch goes only into the daily digest. The alert table has
 * one row for each item, rules version and level, so an item alerts once for each level that it reaches.
 */
export const ALERT = {
  version: "alert-v1",
  /** Part A: an incident within this distance of an Elia Group substation is ICS 3 (km). */
  siteKm: 50,
  /** Part A: a protest within this distance of a 220-380 kV substation is ICS 2 (km). */
  protestKm: 25,
  /** Part A: a blockade within this distance of a 220-380 kV substation is ICS 3 (km). */
  blockadeKm: 5,
  /** Only events seen inside this window alert: a new rules version must not alert on old news. */
  windowHours: 48,
  /**
   * An event alerts after the merge step checked it, so that two events of one story do not alert two
   * times. After this time it alerts also with no merge check (no merge budget left, or a merge failure).
   */
  mergeWaitMinutes: 30,
  /** The scan also runs on this interval, for the events of the wait above. */
  scanEveryMs: 10 * 60_000,
} as const;

/**
 * The daily digest (TASKS.md T6.2), an interim report until the brief `brief-v1` of T6.1 is built.
 * Code builds it from the active events: no LLM call. It is stored in `brief` with this version.
 */
export const DIGEST = {
  version: "digest-v1",
  /** Events last seen inside this window go into the digest. */
  windowHours: 24,
  maxItems: 15,
  /** Decision D3: 07:00 Europe/Brussels. */
  cron: "0 7 * * *",
  timeZone: "Europe/Brussels",
} as const;

/**
 * The alert bot (CLAUDE.md §4 `notify`). One job sends to every channel. Slack accepts about one message
 * each second for a webhook, and Teams throttles more than four requests in a second.
 */
export const NOTIFY = {
  minGapMs: 1_100,
  timeoutMs: 10_000,
} as const;

/**
 * The extreme-weather forecast (docs/WEATHER_FORECAST.md). Code calculates every probability from the
 * ensemble members: no LLM call. Ported from the old app (apps/api/app/risk/weather_forecast.py) on
 * 2026-12-10, with the same thresholds and rules.
 */
export const WEATHER = {
  version: "wx-forecast-v1",
  /** 05:15 and 17:15 UTC: after the 00 and 12 UTC ensemble runs are published. */
  cron: "15 5,17 * * *",
  timeZone: "UTC",
  /** At start-up a run is added when the newest run that succeeded is older than this. */
  startupMaxAgeHours: 12,
  /** Forecast days of the weather ensembles, and of the river ensemble. */
  days: 7,
  floodDays: 10,
  /** Below this share of members a hazard is not a signal. */
  minPct: 20,
  /** Each ensemble at or above this share: the models agree. */
  agreePct: 20,
  /** One ensemble below this while the mean passes `minPct`: the ensembles disagree (noise). */
  disputePct: 5,
  /** Points in one request of the ensemble API, and the pause between two requests (Open-Meteo limits). */
  chunk: 10,
  pauseMs: 12_000,
  floodPauseMs: 3_000,
  timeoutMs: 120_000,
  tries: 5,
} as const;
