// The merge job (`merge-v1`, CLAUDE.md §4 step 2.6): one event for one story.
// The clustering joins articles by their vectors, and vectors cannot tell "the same story" from "the
// same topic". So two or three events can tell one story, for example in two languages. This job takes
// the active events that wait for the check, finds their neighbours with the HNSW index (never all
// against all), and asks Claude which of them tell the same story. Code then moves the articles to one
// event and calculates its evidence again. With no API key this job never runs.
import { LlmError, type MergeInput, type MergeStory } from "@grideye/ai";
import { event, eventArticle, eventEntity } from "@grideye/db";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { MERGE } from "../config";
import type { AppContext } from "../context";
import type { Logger } from "../logger";
import { addJob } from "../queues";
import { requestAlertScan } from "../score/alerts";
import { lockClustering, markSyndicatedCopies, refreshEvent } from "./cluster";

const LOCK_KEY = "lock:merge";
const LOCK_MS = 10 * 60_000;
/** The largest request of the merge prompt (MERGE_MAX_ITEMS in packages/ai). */
const MAX_ITEMS = 24;

/** Adds the merge job. Calls inside the debounce window add no second job. */
export async function requestMerge(context: AppContext): Promise<void> {
  if (!context.merger) return;
  await addJob(
    context.queues,
    "enrich",
    { kind: "merge" },
    { delay: MERGE.debounceMs, deduplication: { id: "merge", ttl: MERGE.debounceMs } },
  );
}

const columns = {
  id: event.id,
  title: event.title,
  headline: event.headline,
  summary: event.summary,
  kind: event.kind,
  placeName: event.placeName,
  country: event.country,
  relevance: event.relevance,
  categories: event.categories,
  sourceCount: event.sourceCount,
  firstSeenAt: event.firstSeenAt,
  lastSeenAt: event.lastSeenAt,
  createdAt: event.createdAt,
  embeddingModel: event.embeddingModel,
  classification: event.classification,
};
type ActiveEvent = Awaited<ReturnType<typeof loadSeeds>>[number];

async function loadSeeds(context: AppContext) {
  return context.db
    .select(columns)
    .from(event)
    .where(
      and(eq(event.status, "active"), isNull(event.mergeCheckedAt), isNotNull(event.embedding)),
    )
    .orderBy(desc(event.lastSeenAt), event.id)
    .limit(MERGE.seedsPerRequest);
}

/** The active events that are close to one event in the vector index, inside the time window. */
async function loadNeighbours(context: AppContext, seed: ActiveEvent) {
  const windowMs = MERGE.windowHours * 3600_000;
  const distance = sql<number>`${event.embedding} <=> (select s.embedding from ${event} s where s.id = ${seed.id})`;
  const rows = await context.db
    .select({ ...columns, distance })
    .from(event)
    .where(
      and(
        eq(event.status, "active"),
        ne(event.id, seed.id),
        isNotNull(event.embedding),
        seed.embeddingModel === null ? sql`true` : eq(event.embeddingModel, seed.embeddingModel),
        gte(event.lastSeenAt, new Date(seed.firstSeenAt.getTime() - windowMs)),
        lte(event.firstSeenAt, new Date(seed.lastSeenAt.getTime() + windowMs)),
      ),
    )
    .orderBy(distance)
    .limit(MERGE.candidates);
  return rows
    .map(({ distance: value, ...row }) => ({ row, similarity: 1 - Number(value) }))
    .filter((item) => item.similarity >= MERGE.candidateThreshold);
}

/**
 * Organizations and projects from the stored classification. The JSON is read with care: it is old
 * data. `otherProjects` is the name of `projects` before classify-v5.
 */
function namesOf(classification: unknown): string[] {
  if (typeof classification !== "object" || classification === null) return [];
  const record = classification as Record<string, unknown>;
  const names: string[] = [];
  for (const key of ["projects", "otherProjects", "organizations"]) {
    const value = record[key];
    if (Array.isArray(value)) {
      names.push(...value.filter((item): item is string => typeof item === "string"));
    }
  }
  return [...new Set(names)].slice(0, 8);
}

const toInput = (row: ActiveEvent): MergeInput => ({
  id: row.id,
  headline: row.headline ?? row.title,
  summary: row.summary,
  kind: row.kind,
  place: row.placeName,
  country: row.country,
  firstSeen: row.firstSeenAt.toISOString().slice(0, 10),
  names: namesOf(row.classification),
});

/**
 * The event that keeps the story: the highest relevance, then the most independent sources, then the
 * oldest row. The ID of the oldest row is the one that other records most probably point to.
 */
export function pickSurvivor<
  T extends { id: string; relevance: number | null; sourceCount: number; createdAt: Date },
>(rows: readonly T[]): T | undefined {
  return [...rows].sort(
    (a, b) =>
      (b.relevance ?? 0) - (a.relevance ?? 0) ||
      b.sourceCount - a.sourceCount ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.id.localeCompare(b.id),
  )[0];
}

/**
 * Joins the events of one story: the articles move to the surviving event, the other events get the
 * status `merged` and point to it, and the evidence of the survivor is calculated again. An event that
 * is no longer active is left out, so a second run of the same story changes nothing.
 */
async function applyStory(
  context: AppContext,
  story: MergeStory,
  version: string,
): Promise<{ survivorId: string; merged: number } | null> {
  return context.db.transaction(async (tx) => {
    await lockClustering(tx);
    const rows = await tx
      .select({
        id: event.id,
        relevance: event.relevance,
        categories: event.categories,
        sourceCount: event.sourceCount,
        firstSeenAt: event.firstSeenAt,
        lastSeenAt: event.lastSeenAt,
        createdAt: event.createdAt,
      })
      .from(event)
      .where(and(inArray(event.id, story.ids), eq(event.status, "active")))
      .for("update");
    if (rows.length < 2) return null;
    // Code checks the time window again: Claude can put two events of the request together that were
    // not neighbours.
    const windowMs = MERGE.windowHours * 3600_000;
    const latestStart = Math.max(...rows.map((row) => row.firstSeenAt.getTime()));
    const earliestEnd = Math.min(...rows.map((row) => row.lastSeenAt.getTime()));
    if (latestStart - earliestEnd > windowMs) return null;

    const survivor = pickSurvivor(rows);
    if (!survivor) return null;
    const otherIds = rows.filter((row) => row.id !== survivor.id).map((row) => row.id);

    await tx
      .update(eventArticle)
      .set({ eventId: survivor.id, isRepresentative: false })
      .where(inArray(eventArticle.eventId, otherIds));
    const entities = await tx
      .select({ entityId: eventEntity.entityId, role: eventEntity.role })
      .from(eventEntity)
      .where(inArray(eventEntity.eventId, otherIds));
    if (entities.length > 0) {
      await tx
        .insert(eventEntity)
        .values(entities.map((item) => ({ eventId: survivor.id, ...item })))
        .onConflictDoNothing();
    }
    await tx.delete(eventEntity).where(inArray(eventEntity.eventId, otherIds));

    // The merged rows stay: a record of another table that points to one of them (an alert, a case
    // entry) can follow `merged_into_id`. They have no vector, so no search returns them.
    await tx
      .update(event)
      .set({
        status: "merged",
        statusReason: "same_story",
        mergedIntoId: survivor.id,
        mergeCheckedAt: sql`now()`,
        mergeVersion: version,
        embedding: null,
        articleCount: 0,
        sourceCount: 0,
        updatedAt: sql`now()`,
      })
      .where(inArray(event.id, otherIds));

    // Code sets the numbers: the highest relevance of the story, and all its categories.
    const relevance = Math.max(...rows.map((row) => row.relevance ?? 0));
    const categories = [...new Set(rows.flatMap((row) => row.categories))].sort();
    await tx
      .update(event)
      .set({
        headline: story.headline,
        summary: story.summary,
        relevance,
        statusReason: relevance >= 3 ? "act_now" : "prepare",
        categories,
        mergeCheckedAt: sql`now()`,
        mergeVersion: version,
        updatedAt: sql`now()`,
      })
      .where(eq(event.id, survivor.id));
    // Two events of one story can hold copies of the same agency text: a copy never corroborates.
    await markSyndicatedCopies(tx, survivor.id);
    await refreshEvent(tx, survivor.id);
    return { survivorId: survivor.id, merged: otherIds.length };
  });
}

export async function runMergeJob(context: AppContext, log: Logger) {
  const { merger, redis, db } = context;
  if (!merger) return { status: "off", reason: "no ANTHROPIC_API_KEY" };

  // One merge job at a time, also with more worker copies.
  const lockValue = `${process.pid}-${Date.now()}`;
  if ((await redis.set(LOCK_KEY, lockValue, "PX", LOCK_MS, "NX")) !== "OK") {
    return { status: "busy" };
  }

  let checked = 0;
  let stories = 0;
  let merged = 0;
  let requests = 0;
  let failed = 0;
  let stop: "budget" | "error" | null = null;
  try {
    for (let round = 0; round < MERGE.maxRequestsPerJob && !stop; round += 1) {
      const seeds = await loadSeeds(context);
      if (seeds.length === 0) break;

      const set = new Map<string, ActiveEvent>(seeds.map((seed) => [seed.id, seed]));
      const neighbours: Array<{ row: ActiveEvent; similarity: number }> = [];
      for (const seed of seeds) neighbours.push(...(await loadNeighbours(context, seed)));
      // The closest neighbours first, until the request is full.
      neighbours.sort((a, b) => b.similarity - a.similarity);
      for (const { row } of neighbours) {
        if (set.size >= MAX_ITEMS) break;
        if (!set.has(row.id)) set.set(row.id, row);
      }

      // With no neighbour at all there is nothing to ask.
      if (neighbours.length > 0) {
        let outcome;
        try {
          outcome = await merger.findStories([...set.values()].map(toInput));
        } catch (error) {
          if (!(error instanceof LlmError)) throw error;
          log.error({ kind: error.kind, retriable: error.retriable }, `merge: ${error.message}`);
          stop = "error";
          // A retriable error (rate limit, overload, network) fails the job, and BullMQ tries it again.
          if (error.retriable) throw error;
          break;
        }
        if (outcome.status === "budget") {
          stop = "budget";
          break;
        }
        if (outcome.status === "failed") {
          // The events stay apart. They are marked below, so the same request is not made again.
          failed += 1;
          log.warn({ reason: outcome.reason }, "merge: no valid answer, the events stay apart");
        } else {
          if (!outcome.fromCache) requests += 1;
          for (const story of outcome.stories) {
            const result = await applyStory(context, story, merger.promptVersion);
            if (!result) continue;
            stories += 1;
            merged += result.merged;
            log.info(
              { eventId: result.survivorId, merged: result.merged, headline: story.headline },
              "events of one story joined",
            );
          }
        }
      }

      await db
        .update(event)
        .set({ mergeCheckedAt: sql`now()` })
        .where(
          and(
            inArray(
              event.id,
              seeds.map((seed) => seed.id),
            ),
            eq(event.status, "active"),
            isNull(event.mergeCheckedAt),
          ),
        );
      checked += seeds.length;
    }

    if (stop === "budget") {
      log.warn(
        "the daily token budget of the merge task is used: the merge waits for the next day",
      );
    }
    const [left] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(event)
      .where(and(eq(event.status, "active"), isNull(event.mergeCheckedAt)));
    const remaining = left?.count ?? 0;
    // Go on only after progress.
    if (remaining > 0 && !stop && checked > 0) await requestMerge(context);
    // The checked events can now alert (alert-v1 waits for the merge check).
    if (checked > 0) await requestAlertScan(context);
    log.info({ checked, stories, merged, requests, failed, remaining, stop }, "merge job done");
    return { status: "done", checked, stories, merged, requests, failed, remaining, stop };
  } finally {
    // Release the lock only when it is still ours.
    if ((await redis.get(LOCK_KEY)) === lockValue) await redis.del(LOCK_KEY);
  }
}
