// Enrich handler for one article (CLAUDE.md §4 step 2): rule pre-filter, embedding, anchor check,
// clustering into an event, syndication check and evidence status. No LLM call. It adds a debounced
// `classify` job when an event needs Claude.
import { article, event, source } from "@grideye/db";
import { eq, inArray, or, sql } from "drizzle-orm";
import { CLASSIFY, PREFILTER } from "../config";
import type { AppContext } from "../context";
import { addJob, type StageHandler } from "../queues";
import { createAnchorProvider } from "./anchors";
import { clusterArticle, detachArticle } from "./cluster";
import { applyAnchor, closestAnchor, evaluateRules, prefilterText } from "./prefilter";

type ArticlePayload = Extract<Parameters<StageHandler<"enrich">>[0], { kind: "article" }>;

/** Adds the classify job. Calls inside the debounce window add no second job. */
export async function requestClassification(context: AppContext): Promise<void> {
  if (!context.classifier) return;
  await addJob(
    context.queues,
    "enrich",
    { kind: "classify" },
    {
      delay: CLASSIFY.debounceMs,
      deduplication: { id: "classify", ttl: CLASSIFY.debounceMs },
    },
  );
}

export function createEnrichArticleHandler(context: AppContext) {
  const { db, embeddings } = context;
  const anchors = createAnchorProvider(embeddings);

  return async (payload: ArticlePayload, { log }: Parameters<StageHandler<"enrich">>[1]) => {
    const [row] = await db
      .select({
        id: article.id,
        title: article.title,
        lead: article.body,
        url: article.url,
        contentHash: article.contentHash,
        publishedAt: article.publishedAt,
        fetchedAt: article.fetchedAt,
        enrichStatus: article.enrichStatus,
        prefilterVersion: article.prefilterVersion,
        embeddingModel: article.embeddingModel,
        sourceTier: source.tier,
        sourceKey: source.key,
      })
      .from(article)
      .innerJoin(source, eq(source.id, article.sourceId))
      .where(eq(article.id, payload.articleId))
      .limit(1);
    if (!row) return { status: "gone" };
    const articleLog = log.child({ articleId: row.id, source: row.sourceKey });
    // A newer version of the article has its own job.
    if (row.contentHash !== payload.contentHash) return { status: "stale" };
    // The same version with the same rules and the same model: the work is done (idempotent).
    const done = ["skipped", "clustered", "classified"].includes(row.enrichStatus);
    if (
      done &&
      row.prefilterVersion === PREFILTER.version &&
      row.embeddingModel === embeddings.modelTag
    ) {
      return { status: "unchanged" };
    }

    const rules = evaluateRules({ title: row.title, lead: row.lead, sourceTier: row.sourceTier });
    const vector = await embeddings.embedOne(prefilterText(row.title, row.lead), "document");
    const signals = applyAnchor(rules, closestAnchor(vector, await anchors()));

    const common = {
      embedding: vector,
      embeddingModel: embeddings.modelTag,
      signals,
      prefilterVersion: PREFILTER.version,
      updatedAt: new Date(),
    };
    if (!signals.passed) {
      await db
        .update(article)
        .set({ ...common, enrichStatus: "skipped", skipReason: signals.rule })
        .where(eq(article.id, row.id));
      // A new version of the rules can skip an article that is in an event: take it out. An event with
      // no article left is deleted.
      const detached = await detachArticle(db, row.id);
      articleLog.debug({ rule: signals.rule, detached }, "article skipped by the pre-filter");
      return { status: "skipped", reason: signals.rule, detached };
    }
    await db
      .update(article)
      .set({ ...common, enrichStatus: "embedded", skipReason: null })
      .where(eq(article.id, row.id));

    const result = await clusterArticle(db, {
      articleId: row.id,
      title: row.title,
      lead: row.lead,
      url: row.url,
      seenAt: row.publishedAt ?? row.fetchedAt,
      sourceTier: row.sourceTier,
      vector,
      modelTag: embeddings.modelTag,
      signals,
    });
    // An article that joins a classified event takes the classification of the event.
    await db
      .update(article)
      .set({
        enrichStatus: sql`case when exists (
          select 1 from ${event} e where e.id = ${result.eventId} and e.classified_at is not null
        ) then 'classified'::enrich_status else 'clustered'::enrich_status end`,
        updatedAt: new Date(),
      })
      .where(eq(article.id, row.id));
    if (result.needsClassification) await requestClassification(context);

    articleLog.info(
      {
        eventId: result.eventId,
        created: result.created,
        joinReason: result.joinReason,
        similarity: result.similarity,
        copy: result.isSyndicatedCopy,
        rule: signals.rule,
      },
      result.created ? "article made a new event" : "article joined an event",
    );
    return { status: "clustered", ...result };
  };
}

/**
 * Adds an enrich job for each article that waits: its status is `pending`, `embedded` or `failed`, or
 * an older version of the pre-filter rules made its result. For a recovery after the embeddings service
 * was down, and after a new version of the rules.
 */
export async function enqueuePendingArticles(context: AppContext, limit = 5000): Promise<number> {
  const rows = await context.db
    .select({ id: article.id, contentHash: article.contentHash })
    .from(article)
    .where(
      or(
        inArray(article.enrichStatus, ["pending", "embedded", "failed"]),
        sql`${article.prefilterVersion} is distinct from ${PREFILTER.version}`,
      ),
    )
    .limit(limit);
  for (const row of rows) {
    await addJob(context.queues, "enrich", {
      kind: "article",
      articleId: row.id,
      contentHash: row.contentHash,
    });
  }
  return rows.length;
}
