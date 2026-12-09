// The classify job (CLAUDE.md §4 step 2.4, TASKS.md T2.2, T2.11): Claude classifies the events that wait,
// up to 10 in one request. Only the representative article of an event goes to Claude, and the copies
// take the classification of their event. With no API key this job never runs: the events keep their
// rule-based categories.
import { type Classification, type ClassifyInput, LlmError } from "@grideye/ai";
import { article, entity, event, eventArticle, eventEntity } from "@grideye/db";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { CLASSIFY } from "../config";
import type { AppContext } from "../context";
import type { Logger } from "../logger";
import { requestClassification } from "./article";

const LOCK_KEY = "lock:classify";
const LOCK_MS = 10 * 60_000;

const normalizeName = (name: string) =>
  name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

interface Waiting {
  eventId: string;
  title: string;
  lead: string | null;
  outlet: string | null;
  publishedAt: Date | null;
}

async function loadWaiting(context: AppContext, limit: number): Promise<Waiting[]> {
  // The events with the most independent sources first, then the newest.
  return context.db
    .select({
      eventId: event.id,
      title: article.title,
      lead: article.body,
      outlet: article.outlet,
      publishedAt: article.publishedAt,
    })
    .from(event)
    .innerJoin(article, eq(article.id, event.representativeArticleId))
    .where(isNull(event.classifiedAt))
    .orderBy(desc(event.sourceCount), desc(event.lastSeenAt))
    .limit(limit);
}

async function saveEntities(
  tx: Parameters<Parameters<AppContext["db"]["transaction"]>[0]>[0],
  eventId: string,
  classification: Classification,
): Promise<void> {
  const wanted = [
    ...classification.organizations.map((name) => ({
      kind: "organization",
      name,
      role: "mentioned",
    })),
    ...classification.trackedProjects.map((name) => ({ kind: "project", name, role: "tracked" })),
    ...classification.otherProjects.map((name) => ({ kind: "project", name, role: "mentioned" })),
  ].filter((item) => normalizeName(item.name) !== "");
  await tx.delete(eventEntity).where(eq(eventEntity.eventId, eventId));
  for (const item of wanted) {
    const normalizedName = normalizeName(item.name);
    const [row] = await tx
      .insert(entity)
      .values({ kind: item.kind, name: item.name, normalizedName })
      .onConflictDoUpdate({
        target: [entity.kind, entity.normalizedName],
        // A no-op update, so that `returning` gives the row that exists.
        set: { normalizedName },
      })
      .returning({ id: entity.id });
    if (!row) continue;
    await tx
      .insert(eventEntity)
      .values({ eventId, entityId: row.id, role: item.role })
      .onConflictDoNothing();
  }
}

async function applyClassification(
  context: AppContext,
  eventId: string,
  classification: Classification,
  promptVersion: string,
): Promise<void> {
  await context.db.transaction(async (tx) => {
    await tx
      .update(event)
      .set({
        summary: classification.summary,
        categories: classification.categories,
        relevance: classification.relevance,
        relevanceReason: classification.relevanceReason,
        permitStage: classification.permitStage,
        legalStage: classification.legalStage,
        securityType: classification.securityType,
        // Keep the place of the rules when Claude gives none.
        placeName: sql`coalesce(${classification.placeName}, ${event.placeName})`,
        country: sql`coalesce(${classification.country}, ${event.country})`,
        classification,
        classifiedAt: sql`now()`,
        classifyVersion: promptVersion,
        updatedAt: sql`now()`,
      })
      .where(eq(event.id, eventId));
    await saveEntities(tx, eventId, classification);
    // The articles of the event, also the copies, take its classification.
    await tx
      .update(article)
      .set({ enrichStatus: "classified", updatedAt: sql`now()` })
      .where(
        and(
          eq(article.enrichStatus, "clustered"),
          inArray(
            article.id,
            tx
              .select({ id: eventArticle.articleId })
              .from(eventArticle)
              .where(eq(eventArticle.eventId, eventId)),
          ),
        ),
      );
  });
}

export async function runClassifyJob(context: AppContext, log: Logger) {
  const { classifier, redis, db } = context;
  if (!classifier) return { status: "off", reason: "no ANTHROPIC_API_KEY" };

  // One classify job at a time, also with more worker copies: two jobs would send the same events.
  const lockValue = `${process.pid}-${Date.now()}`;
  if ((await redis.set(LOCK_KEY, lockValue, "PX", LOCK_MS, "NX")) !== "OK") {
    return { status: "busy" };
  }

  let classified = 0;
  let refused = 0;
  let failed = 0;
  let requests = 0;
  let fromCache = 0;
  let stop: "budget" | "error" | null = null;
  try {
    const waiting = await loadWaiting(context, CLASSIFY.batchSize * CLASSIFY.maxBatchesPerJob);
    for (let start = 0; start < waiting.length && !stop; start += CLASSIFY.batchSize) {
      const batch = waiting.slice(start, start + CLASSIFY.batchSize);
      const inputs: ClassifyInput[] = batch.map((item) => ({
        id: item.eventId,
        title: item.title,
        lead: item.lead,
        outlet: item.outlet,
        published: item.publishedAt?.toISOString().slice(0, 10) ?? null,
      }));
      let outcome;
      try {
        outcome = await classifier.classify(inputs);
      } catch (error) {
        if (!(error instanceof LlmError)) throw error;
        // No key value and no request text in the log: only the kind and the message of the SDK error.
        log.error(
          { kind: error.kind, retriable: error.retriable },
          `classification: ${error.message}`,
        );
        stop = "error";
        // A retriable error (rate limit, overload, network) fails the job, and BullMQ tries it again.
        if (error.retriable) throw error;
        break;
      }
      requests += outcome.requests;
      for (const [eventId, result] of outcome.results) {
        if (result.status === "classified") {
          await applyClassification(
            context,
            eventId,
            result.classification,
            classifier.promptVersion,
          );
          classified += 1;
          if (result.fromCache) fromCache += 1;
        } else if (result.status === "refused") {
          // The model declined this text. The event keeps its rule-based categories, and no job asks again.
          await db
            .update(event)
            .set({ classifiedAt: sql`now()`, updatedAt: sql`now()` })
            .where(eq(event.id, eventId));
          refused += 1;
          log.warn({ eventId, category: result.category }, "classification declined by the model");
        } else if (result.status === "failed") {
          failed += 1;
          log.warn({ eventId, reason: result.reason }, "classification gave no valid result");
        }
      }
      if (outcome.budgetExhausted) stop = "budget";
    }

    if (stop === "budget") {
      log.warn(
        "the daily token budget of the classify task is used: classification waits for the next day",
      );
    }
    const [left] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(event)
      .where(isNull(event.classifiedAt));
    const remaining = left?.count ?? 0;
    // Go on only after progress: an event that always fails must not start an endless loop.
    if (remaining > 0 && !stop && classified + refused > 0) await requestClassification(context);
    log.info(
      { classified, refused, failed, fromCache, requests, remaining, stop },
      "classify job done",
    );
    return { status: "done", classified, refused, failed, fromCache, requests, remaining, stop };
  } finally {
    // Release the lock only when it is still ours.
    if ((await redis.get(LOCK_KEY)) === lockValue) await redis.del(LOCK_KEY);
  }
}
