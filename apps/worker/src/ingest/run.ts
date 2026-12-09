// Runs one source (CLAUDE.md §4 step 1, TASKS.md T1.2, T1.3, T1.13): rate-limit slot, robots.txt check,
// fetch, raw archive, article upsert and the enrich jobs. Each run has an `ingest_run` row.
// The content hash makes the run idempotent: an unchanged payload adds no raw row, and an unchanged
// article adds no enrich job.
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { article, ingestRun, rawPayload, source } from "@grideye/db";
import { sourceConfigSchema } from "@grideye/shared";
import { DelayedError, UnrecoverableError } from "bullmq";
import { eq, sql } from "drizzle-orm";
import { GDELT } from "../config";
import type { AppContext } from "../context";
import type { StageHandler } from "../queues";
import { addJob } from "../queues";
import { canonicalUrl, contentHash, sha256Hex } from "../text";
import { adapterFor, type RawItem } from "./adapters";
import { FetchError, type HttpCacheEntry, politeFetch } from "./http";
import { penalize, releaseSlot, reserveSlot } from "./rate-limit";
import { checkRobots, type KeyValueCache } from "./robots";

const gzipAsync = promisify(gzip);

/** At most this number of items with no date from one run: a newsroom page can list very old items. */
const MAX_UNDATED_ITEMS = 5;

export interface PreparedItem extends RawItem {
  canonicalUrl: string;
  contentHash: string;
}

/**
 * Picks the items of one run: a valid URL and a title, one item for each canonical URL, inside the
 * lookback window, and the newest `maxItems`.
 */
export function prepareItems(
  items: readonly RawItem[],
  options: { now: Date; lookbackHours: number; maxItems: number },
): { kept: PreparedItem[]; tooOld: number } {
  const oldest = options.now.getTime() - options.lookbackHours * 3600_000;
  const byUrl = new Map<string, PreparedItem>();
  let tooOld = 0;
  let undated = 0;
  for (const item of items) {
    const canonical = canonicalUrl(item.url);
    if (!canonical || item.title.trim() === "" || byUrl.has(canonical)) continue;
    if (item.publishedAt) {
      if (item.publishedAt.getTime() < oldest) {
        tooOld += 1;
        continue;
      }
    } else {
      undated += 1;
      if (undated > MAX_UNDATED_ITEMS) continue;
    }
    byUrl.set(canonical, {
      ...item,
      canonicalUrl: canonical,
      contentHash: contentHash(item.title, item.lead),
    });
  }
  const kept = [...byUrl.values()]
    .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0))
    .slice(0, options.maxItems);
  return { kept, tooOld };
}

export function redisCache(redis: AppContext["redis"]): KeyValueCache {
  return {
    get: (key) => redis.get(key),
    set: async (key, value, ttlSeconds) => {
      await redis.set(key, value, "EX", ttlSeconds);
    },
  };
}

/** An error text for `ingest_run.error`: short, and with no URL query (a query can hold a token). */
function describeError(error: unknown): string {
  if (error instanceof FetchError) return `${error.kind}: ${error.message}`;
  if (error instanceof Error) return error.message.replace(/\?[^\s]*/g, "").slice(0, 500);
  return "unknown error";
}

export function createIngestSourceHandler(context: AppContext): StageHandler<"ingest"> {
  const { db, env, redis, queues } = context;

  return async (payload, { job, token, log }) => {
    if (payload.kind !== "source")
      throw new UnrecoverableError(`not a source job: ${payload.kind}`);

    const [row] = await db.select().from(source).where(eq(source.id, payload.sourceId)).limit(1);
    if (!row) throw new UnrecoverableError("unknown source");
    const sourceLog = log.child({ source: row.key });
    const stored = sourceConfigSchema.parse(row.config);
    // A backfill run uses larger limits. The stored config does not change.
    const config =
      payload.backfill === undefined
        ? stored
        : sourceConfigSchema.parse({
            ...stored,
            ...(payload.backfill.maxItems === undefined
              ? {}
              : { maxItems: payload.backfill.maxItems }),
            ...(stored.adapter === "gdelt_gkg" && payload.backfill.files !== undefined
              ? { files: payload.backfill.files }
              : {}),
          });
    const adapter = adapterFor(config);

    // A source whose terms nobody checked stays off (CLAUDE.md §8), also for a manual run.
    if (!row.enabled || !adapter) {
      sourceLog.warn({ enabled: row.enabled, adapter: config.adapter }, "source is off: no run");
      return { status: "skipped", reason: "source is off" };
    }

    const group = config.rateLimitGroup;
    if (group) {
      const waitMs = await reserveSlot(redis, group);
      if (waitMs > 0) {
        // Not a failure and not a try: the job comes back when the slot is free.
        await job.moveToDelayed(Date.now() + waitMs + Math.floor(Math.random() * 500), token);
        throw new DelayedError();
      }
    }

    const [run] = await db
      .insert(ingestRun)
      .values({ sourceId: row.id, jobId: job.id ?? null, status: "running" })
      .returning({ id: ingestRun.id });
    if (!run) throw new Error("could not record the ingest run");
    // true: the source refused the request, and the group already has its pause.
    let penalized = false;
    let accepted = false;
    const finish = (values: Partial<typeof ingestRun.$inferInsert>) =>
      db
        .update(ingestRun)
        .set({ finishedAt: new Date(), ...values })
        .where(eq(ingestRun.id, run.id));

    try {
      if (row.robotsDecision !== "not_applicable") {
        const robots = await checkRobots(row.url, {
          userAgent: env.INGEST_USER_AGENT,
          cache: redisCache(redis),
        });
        if (!robots.allowed) {
          await finish({ status: "failed", error: `robots: ${robots.reason}` });
          sourceLog.warn({ reason: robots.reason }, "robots.txt refuses the source");
          return { status: "failed", reason: robots.reason };
        }
      }

      const cacheKey = `httpcache:${row.id}`;
      const storedCache = await redis.get(cacheKey);
      const conditional = storedCache ? (JSON.parse(storedCache) as HttpCacheEntry) : null;
      let newCache: HttpCacheEntry | null = null;
      let httpStatus: number | null = null;

      const lookbackHours = config.lookbackHours ?? env.INGEST_LOOKBACK_HOURS;
      const maxItems = config.maxItems ?? env.INGEST_MAX_ITEMS_PER_SOURCE;
      const result = await adapter({
        source: { id: row.id, key: row.key, name: row.name, url: row.url },
        config,
        lookbackHours,
        maxItems,
        fetch: async (url, options) => {
          const isMainUrl = url === row.url;
          const fetched = await politeFetch(url, {
            userAgent: env.INGEST_USER_AGENT,
            conditional: isMainUrl ? conditional : null,
            ...options,
          });
          httpStatus = fetched.status;
          if (isMainUrl) newCache = fetched.cache;
          return fetched;
        },
      });

      accepted = true;
      if (result.notModified) {
        await finish({ status: "succeeded", httpStatus: 304 });
        sourceLog.info("source did not change (HTTP 304)");
        return { status: "succeeded", notModified: true };
      }

      // Raw archive. The same bytes from the same source add no new row.
      const expiresAt = new Date(Date.now() + env.RAW_RETENTION_DAYS * 24 * 3600_000);
      let newPayloads = 0;
      for (const fetched of result.payloads) {
        const stored = await db
          .insert(rawPayload)
          .values({
            sourceId: row.id,
            ingestRunId: run.id,
            // No query string: a request URL can hold a token.
            url: fetched.url.split("?")[0] ?? fetched.url,
            contentHash: sha256Hex(fetched.body),
            contentType: fetched.contentType,
            body: await gzipAsync(fetched.body),
            expiresAt,
          })
          .onConflictDoNothing({ target: [rawPayload.sourceId, rawPayload.contentHash] })
          .returning({ id: rawPayload.id });
        newPayloads += stored.length;
      }

      const { kept, tooOld } = prepareItems(result.items, {
        now: new Date(),
        lookbackHours,
        maxItems,
      });

      let itemsNew = 0;
      let itemsChanged = 0;
      for (const item of kept) {
        // The update runs only when the content changed, so an unchanged article keeps its enrich status
        // (a known fault of bloom.ai: its upsert set `processed = false` each time).
        // An article that two sources give belongs to the first one. A source with a better tier takes
        // it over: the feed of an outlet gives more text than GDELT.
        const upserted = await db
          .insert(article)
          .values({
            sourceId: row.id,
            canonicalUrl: item.canonicalUrl,
            url: item.url,
            outlet: item.outlet,
            contentHash: item.contentHash,
            language: item.language,
            title: item.title,
            body: item.lead,
            publishedAt: item.publishedAt,
            dataOrigin: "live",
          })
          .onConflictDoUpdate({
            target: article.canonicalUrl,
            set: {
              sourceId: sql`excluded.source_id`,
              url: sql`excluded.url`,
              outlet: sql`excluded.outlet`,
              contentHash: sql`excluded.content_hash`,
              language: sql`excluded.language`,
              title: sql`excluded.title`,
              body: sql`excluded.body`,
              publishedAt: sql`coalesce(excluded.published_at, ${article.publishedAt})`,
              fetchedAt: sql`now()`,
              enrichStatus: "pending",
              skipReason: null,
              updatedAt: sql`now()`,
            },
            setWhere: sql`(${article.sourceId} = excluded.source_id and ${article.contentHash} <> excluded.content_hash)
              or (select s.tier from ${source} s where s.id = ${article.sourceId}) > ${row.tier}`,
          })
          .returning({ id: article.id, inserted: sql<boolean>`(xmax = 0)` });
        const saved = upserted[0];
        if (!saved) continue;
        if (saved.inserted) itemsNew += 1;
        else itemsChanged += 1;
        await addJob(
          queues,
          "enrich",
          { kind: "article", articleId: saved.id, contentHash: item.contentHash },
          // One job for each version of an article.
          { jobId: `article-${saved.id}-${item.contentHash.slice(0, 16)}` },
        );
      }

      await finish({
        status: "succeeded",
        httpStatus,
        itemsFound: result.items.length,
        itemsNew,
        itemsChanged,
      });
      if (newCache) await redis.set(cacheKey, JSON.stringify(newCache), "EX", 7 * 24 * 3600);
      sourceLog.info(
        {
          found: result.items.length,
          kept: kept.length,
          tooOld,
          itemsNew,
          itemsChanged,
          newPayloads,
        },
        "source run done",
      );
      return { status: "succeeded", itemsFound: result.items.length, itemsNew, itemsChanged };
    } catch (error) {
      const status = error instanceof FetchError ? (error.status ?? null) : null;
      await finish({ status: "failed", httpStatus: status, error: describeError(error) });
      // This line has the source key. The queue logs the error again with its stack.
      sourceLog.warn({ error: describeError(error), httpStatus: status }, "source run failed");
      if (error instanceof FetchError) {
        if (error.kind === "rate_limited" && group) {
          const pauseMs = await penalize(
            redis,
            group,
            Math.max(error.retryAfterMs ?? 0, GDELT.coolDownMs),
          );
          penalized = true;
          sourceLog.warn(
            { group, pauseMs },
            "the source refused the request (HTTP 429): the group waits",
          );
        }
        // The site refuses us, or the page is gone: another try gives the same answer. Never work
        // around HTTP 401 or 403 (CLAUDE.md §8).
        if (status !== null && [401, 403, 404, 410].includes(status)) {
          throw new UnrecoverableError(`${row.key}: HTTP ${status}`);
        }
      }
      throw error;
    } finally {
      // The gap to the next request of the group starts when this request ends.
      if (group && !penalized) await releaseSlot(redis, group, config.minGapMs ?? 0, accepted);
    }
  };
}
