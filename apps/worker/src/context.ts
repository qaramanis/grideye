// What every stage handler gets (CLAUDE.md §4). The worker makes it once at start-up.
import type { ClassifyClient, EmbeddingsClient, MergeClient } from "@grideye/ai";
import type { Db } from "@grideye/db";
import type { WorkerEnv } from "@grideye/shared";
import type { Redis } from "ioredis";
import type { Logger } from "./logger";
import type { ChannelAdapter } from "./notify/message";
import type { Queues } from "./queues";

export interface AppContext {
  env: WorkerEnv;
  db: Db;
  /** For the robots.txt cache, the HTTP validators, the rate-limit slots and the locks. */
  redis: Redis;
  queues: Queues;
  logger: Logger;
  embeddings: EmbeddingsClient;
  /** Null when ANTHROPIC_API_KEY is not set: events then stay candidates with their rule-based categories. */
  classifier: ClassifyClient | null;
  /** Null when ANTHROPIC_API_KEY is not set: no story merge. */
  merger: MergeClient | null;
  /** The alert-bot channels (Slack, Teams, email): one for each channel that is set. Empty: messages are only recorded. */
  notifiers: ChannelAdapter[];
}
