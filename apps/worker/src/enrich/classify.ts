// The classify job (CLAUDE.md §4 step 2.4, TASKS.md T2.2, T2.11): Claude classifies the events that wait,
// up to 10 in one request. Only the representative article of an event goes to Claude, and the copies
// take the classification of their event. Then the gate (`gate-v1`) decides if the event is shown, and
// the merge job joins the active events that tell the same story. With no API key this job never runs:
// the events stay candidates with their rule-based categories.
import { type Classification, type ClassifyInput, LlmError } from "@grideye/ai";
import { article, entity, event, eventArticle, eventEntity } from "@grideye/db";
import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { CLASSIFY, GATE } from "../config";
import type { AppContext } from "../context";
import type { Logger } from "../logger";
import { addJob } from "../queues";
import { requestClassification } from "./article";
import { decideGate } from "./gate";
import { requestMerge } from "./merge";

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

/**
 * The events that need Claude: not classified yet, or classified with an older prompt version. A merged
 * event has no articles, so it never waits.
 */
export function waitsForClassification(promptVersion: string) {
  return and(
    ne(event.status, "merged"),
    or(isNull(event.classifiedAt), sql`${event.classifyVersion} is distinct from ${promptVersion}`),
  );
}

async function loadWaiting(
  context: AppContext,
  promptVersion: string,
  limit: number,
): Promise<Waiting[]> {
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
    .where(waitsForClassification(promptVersion))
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
): Promise<"active" | "dismissed"> {
  const gate = decideGate(classification, context.env.EVENT_MIN_RELEVANCE);
  // The point from Claude (classify-v4), checked by `toClassification`. A new classification with no
  // point clears the old one: no rule gives a point.
  const point = classification.location;
  await context.db.transaction(async (tx) => {
    await tx
      .update(event)
      .set({
        // Claude reads only the representative article here. An event that the merge joined from two
        // or more events keeps the headline and the summary of the merge: they cover all its reports.
        headline: sql`case when ${event.mergeVersion} is null then ${classification.headline} else coalesce(${event.headline}, ${classification.headline}) end`,
        summary: sql`case when ${event.mergeVersion} is null then ${classification.summary} else coalesce(${event.summary}, ${classification.summary}) end`,
        kind: classification.kind,
        status: gate.status,
        statusReason: gate.reason,
        gateVersion: GATE.version,
        // A new rating: the merge step must compare the event with its neighbours again.
        mergeCheckedAt: null,
        categories: classification.categories,
        relevance: classification.relevance,
        relevanceReason: classification.relevanceReason,
        permitStage: classification.permitStage,
        legalStage: classification.legalStage,
        securityType: classification.securityType,
        // Keep the place of the rules when Claude gives none.
        placeName: sql`coalesce(${classification.placeName}, ${event.placeName})`,
        country: sql`coalesce(${classification.country}, ${event.country})`,
        location: point
          ? sql`ST_SetSRID(ST_MakePoint(${point.longitude}::float8, ${point.latitude}::float8), 4326)`
          : null,
        locationPrecision: point?.precision ?? "unknown",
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
  return gate.status;
}

export async function runClassifyJob(context: AppContext, log: Logger) {
  const { classifier, redis, db } = context;
  if (!classifier) return { status: "off", reason: "no ANTHROPIC_API_KEY" };

  // A burst of article jobs changes the events: wait until it is done.
  const backlog = await context.queues.enrich.getWaitingCount();
  if (backlog > CLASSIFY.maxArticleBacklog) {
    await addJob(
      context.queues,
      "enrich",
      { kind: "classify" },
      {
        delay: CLASSIFY.postponeMs,
        deduplication: { id: "classify-postponed", ttl: CLASSIFY.postponeMs },
      },
    );
    log.info({ backlog }, "classify job waits for the article jobs");
    return { status: "postponed", backlog };
  }

  // One classify job at a time, also with more worker copies: two jobs would send the same events.
  const lockValue = `${process.pid}-${Date.now()}`;
  if ((await redis.set(LOCK_KEY, lockValue, "PX", LOCK_MS, "NX")) !== "OK") {
    return { status: "busy" };
  }

  let classified = 0;
  let activated = 0;
  let refused = 0;
  let failed = 0;
  let requests = 0;
  let fromCache = 0;
  let stop: "budget" | "error" | null = null;
  try {
    const waiting = await loadWaiting(
      context,
      classifier.promptVersion,
      CLASSIFY.batchSize * CLASSIFY.maxBatchesPerJob,
    );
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
          const status = await applyClassification(
            context,
            eventId,
            result.classification,
            classifier.promptVersion,
          );
          classified += 1;
          if (status === "active") activated += 1;
          if (result.fromCache) fromCache += 1;
        } else if (result.status === "refused") {
          // The model declined this text. The event stays a candidate with its rule-based categories,
          // and no job asks again for this prompt version. It is not dismissed: a declined text can be
          // about an attack, so a person must still be able to find it.
          await db
            .update(event)
            .set({
              status: "candidate",
              statusReason: "classification_declined",
              classifiedAt: sql`now()`,
              classifyVersion: classifier.promptVersion,
              updatedAt: sql`now()`,
            })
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
      .where(waitsForClassification(classifier.promptVersion));
    const remaining = left?.count ?? 0;
    // Go on only after progress: an event that always fails must not start an endless loop.
    if (remaining > 0 && !stop && classified + refused > 0) await requestClassification(context);
    // New active events: join the ones that tell the same story.
    if (activated > 0) await requestMerge(context);
    log.info(
      { classified, activated, refused, failed, fromCache, requests, remaining, stop },
      "classify job done",
    );
    return {
      status: "done",
      classified,
      activated,
      refused,
      failed,
      fromCache,
      requests,
      remaining,
      stop,
    };
  } finally {
    // Release the lock only when it is still ours.
    if ((await redis.get(LOCK_KEY)) === lockValue) await redis.del(LOCK_KEY);
  }
}
