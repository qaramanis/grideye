// Clustering of articles into events `cluster-v1` (CLAUDE.md §4 step 2.3, TASKS.md T2.6, T2.7).
// It runs before Claude, so it uses no LLM field. Candidates come from the HNSW index on the event
// centroids inside a time window: an article is never compared with all events.
import { article, type Db, event, eventArticle, source } from "@grideye/db";
import { mostSpecificPlace, PLACES, type RiskCategory, type SourceConfig } from "@grideye/shared";
import { and, asc, cosineDistance, eq, gte, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import { CLUSTER, EVIDENCE } from "../config";
import { publisherKey, syndicationSimilarity } from "../text";
import { assessEvidence, type EvidenceDoc, titlePolarity } from "./evidence";
import type { PrefilterSignals } from "./prefilter";

/** A fixed key for `pg_advisory_xact_lock`: one clustering step at a time, also with many workers. */
const CLUSTER_LOCK_KEY = 4_711_001;

/**
 * Takes the clustering lock until the transaction ends. Every step that moves an article between
 * events takes it: the clustering, the removal of an article and the story merge.
 */
export async function lockClustering(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${CLUSTER_LOCK_KEY})`);
}

export type JoinReason =
  "strong_similarity" | "syndicated_copy" | "shared_project" | "shared_place";

export interface JoinCandidate {
  eventId: string;
  /** Cosine similarity of the article to the event centroid. */
  similarity: number;
  /** The article is a MinHash copy of an article of the event. */
  isCopy: boolean;
  /** The article and the event name the same tracked project. */
  sharesProject: boolean;
  /** The article and the event name the same city, region or sea. A country alone does not count. */
  sharesPlace: boolean;
}

/**
 * The event that an article joins, or null for a new event. The best candidate by similarity wins.
 * A candidate qualifies at `strongThreshold` on the similarity alone, and at `joinThreshold` with one
 * more signal: a MinHash copy, a shared project or a shared place.
 */
export function decideJoin(
  candidates: readonly JoinCandidate[],
  thresholds: { joinThreshold: number; strongThreshold: number } = CLUSTER,
): { eventId: string; similarity: number; reason: JoinReason } | null {
  const ordered = [...candidates].sort((a, b) => b.similarity - a.similarity);
  for (const candidate of ordered) {
    if (candidate.similarity < thresholds.joinThreshold) break;
    let reason: JoinReason | null = null;
    if (candidate.isCopy) reason = "syndicated_copy";
    else if (candidate.similarity >= thresholds.strongThreshold) reason = "strong_similarity";
    else if (candidate.sharesProject) reason = "shared_project";
    else if (candidate.sharesPlace) reason = "shared_place";
    if (reason) return { eventId: candidate.eventId, similarity: candidate.similarity, reason };
  }
  return null;
}

/** Keys of the places that count for a join: cities, regions and seas. */
export function joinPlaceKeys(signals: Pick<PrefilterSignals, "places"> | null): Set<string> {
  return new Set(
    (signals?.places ?? []).filter((hit) => hit.kind !== "country").map((hit) => hit.key),
  );
}

const intersects = (a: Set<string>, b: Set<string>) => [...a].some((value) => b.has(value));

export interface ClusterInput {
  articleId: string;
  title: string;
  lead: string | null;
  url: string;
  /** Publication time, or the fetch time when the source gives no date. */
  seenAt: Date;
  sourceTier: number;
  vector: number[];
  modelTag: string;
  signals: PrefilterSignals;
}

export interface ClusterResult {
  eventId: string;
  created: boolean;
  /** Why the article joined its event. Null for a new event. */
  joinReason: JoinReason | null;
  similarity: number | null;
  isSyndicatedCopy: boolean;
  /** true: the event needs a Claude classification (a new event, or a first tier-1 source joined it). */
  needsClassification: boolean;
}

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

interface Member {
  articleId: string;
  title: string;
  lead: string | null;
  url: string;
  seenAt: Date;
  tier: number;
  isSocial: boolean;
  isSyndicatedCopy: boolean;
  signals: PrefilterSignals | null;
}

async function loadMembers(tx: Tx, eventIds: string[]): Promise<Map<string, Member[]>> {
  const byEvent = new Map<string, Member[]>();
  if (eventIds.length === 0) return byEvent;
  const rows = await tx
    .select({
      eventId: eventArticle.eventId,
      articleId: article.id,
      title: article.title,
      lead: article.body,
      url: article.url,
      publishedAt: article.publishedAt,
      fetchedAt: article.fetchedAt,
      signals: article.signals,
      isSyndicatedCopy: eventArticle.isSyndicatedCopy,
      tier: source.tier,
      config: source.config,
    })
    .from(eventArticle)
    .innerJoin(article, eq(article.id, eventArticle.articleId))
    .innerJoin(source, eq(source.id, article.sourceId))
    .where(inArray(eventArticle.eventId, eventIds))
    .orderBy(asc(article.publishedAt), asc(article.fetchedAt));
  for (const row of rows) {
    const members = byEvent.get(row.eventId) ?? [];
    members.push({
      articleId: row.articleId,
      title: row.title,
      lead: row.lead,
      url: row.url,
      seenAt: row.publishedAt ?? row.fetchedAt,
      tier: row.tier,
      isSocial: (row.config as SourceConfig).social === true,
      isSyndicatedCopy: row.isSyndicatedCopy,
      signals: (row.signals as PrefilterSignals | null) ?? null,
    });
    byEvent.set(row.eventId, members);
  }
  return byEvent;
}

/** The earliest article of the event that this article copies, or null. */
function findCopiedMember(
  input: Pick<ClusterInput, "title" | "lead" | "articleId">,
  members: readonly Member[],
): Member | null {
  for (const member of members) {
    if (member.articleId === input.articleId) continue;
    const similarity = syndicationSimilarity(
      { title: input.title, lead: input.lead },
      { title: member.title, lead: member.lead },
    );
    if (similarity >= EVIDENCE.syndicationThreshold) return member;
  }
  return null;
}

/**
 * Calculates the fields of an event again from its articles: the representative article (the best tier,
 * then the earliest), the evidence status, the counts, the times, the centroid (the mean vector,
 * normalized), and, until Claude classifies the event, the rule-based categories and the place.
 */
export async function refreshEvent(tx: Tx, eventId: string): Promise<void> {
  const members = (await loadMembers(tx, [eventId])).get(eventId) ?? [];
  if (members.length === 0) return;
  const [current] = await tx
    .select({ classifyVersion: event.classifyVersion })
    .from(event)
    .where(eq(event.id, eventId))
    .limit(1);

  const originals = members.filter((member) => !member.isSyndicatedCopy && !member.isSocial);
  const pool = originals.length > 0 ? originals : members;
  const representative = [...pool].sort(
    (a, b) => a.tier - b.tier || a.seenAt.getTime() - b.seenAt.getTime(),
  )[0];
  if (!representative) return;

  const docs: EvidenceDoc[] = members.map((member) => ({
    publisher: publisherKey(member.url),
    tier: member.tier,
    isSyndicatedCopy: member.isSyndicatedCopy,
    isSocial: member.isSocial,
    polarity: titlePolarity(member.title),
  }));
  const evidence = assessEvidence(docs);
  const times = members.map((member) => member.seenAt.getTime());

  const ruleFields: Partial<typeof event.$inferInsert> = {};
  if (!current?.classifyVersion) {
    const categories = new Set<RiskCategory>();
    const placeCounts = new Map<string, number>();
    for (const member of members) {
      for (const key of Object.keys(member.signals?.categories ?? {})) {
        categories.add(key as RiskCategory);
      }
      for (const hit of member.signals?.places ?? []) {
        placeCounts.set(hit.key, (placeCounts.get(hit.key) ?? 0) + 1);
      }
    }
    // The most specific place; among equal ones, the place that most articles name.
    const places = PLACES.filter((entry) => placeCounts.has(entry.key)).sort(
      (a, b) => (placeCounts.get(b.key) ?? 0) - (placeCounts.get(a.key) ?? 0),
    );
    const best = mostSpecificPlace(places);
    ruleFields.categories = [...categories].sort();
    ruleFields.placeName = best?.name ?? null;
    ruleFields.country = best?.country ?? null;
  }

  await tx
    .update(event)
    .set({
      title: representative.title,
      representativeArticleId: representative.articleId,
      evidenceStatus: evidence.status,
      confidence: evidence.confidence,
      evidenceExplanation: evidence.explanation,
      evidenceVersion: EVIDENCE.version,
      sourceCount: evidence.sourceCount,
      articleCount: members.length,
      firstSeenAt: new Date(Math.min(...times)),
      lastSeenAt: new Date(Math.max(...times)),
      embedding: sql`(
        select l2_normalize(avg(a.embedding))
        from ${eventArticle} ea
        join ${article} a on a.id = ea.article_id
        where ea.event_id = ${eventId} and a.embedding is not null
      )`,
      updatedAt: sql`now()`,
      ...ruleFields,
    })
    .where(eq(event.id, eventId));
  await tx
    .update(eventArticle)
    .set({ isRepresentative: sql`${eventArticle.articleId} = ${representative.articleId}` })
    .where(eq(eventArticle.eventId, eventId));
}

/**
 * Checks the syndication flags of an event again, after a merge put the articles of two events
 * together. The earliest article of a group of copies is the original. A flag that is set stays set.
 */
export async function markSyndicatedCopies(tx: Tx, eventId: string): Promise<number> {
  const members = (await loadMembers(tx, [eventId])).get(eventId) ?? [];
  const earlier: Member[] = [];
  let marked = 0;
  // The members are in time order.
  for (const member of members) {
    if (!member.isSyndicatedCopy) {
      const original = findCopiedMember(
        member,
        earlier.filter((item) => !item.isSyndicatedCopy),
      );
      if (original) {
        await tx
          .update(eventArticle)
          .set({ isSyndicatedCopy: true })
          .where(eq(eventArticle.articleId, member.articleId));
        await tx
          .update(article)
          .set({ syndicatedFromId: original.articleId })
          .where(eq(article.id, member.articleId));
        member.isSyndicatedCopy = true;
        marked += 1;
      }
    }
    earlier.push(member);
  }
  return marked;
}

/**
 * Takes an article out of its event, when a new version of the rules skips the article. An event with
 * no article left is deleted. Returns the event that changed, or null when the article had no event.
 */
export async function detachArticle(
  db: Db,
  articleId: string,
): Promise<{ eventId: string; eventDeleted: boolean } | null> {
  return db.transaction(async (tx) => {
    await lockClustering(tx);
    const [removed] = await tx
      .delete(eventArticle)
      .where(eq(eventArticle.articleId, articleId))
      .returning({ eventId: eventArticle.eventId });
    if (!removed) return null;
    const [left] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(eventArticle)
      .where(eq(eventArticle.eventId, removed.eventId));
    if ((left?.count ?? 0) === 0) {
      await tx.delete(event).where(eq(event.id, removed.eventId));
      return { eventId: removed.eventId, eventDeleted: true };
    }
    await refreshEvent(tx, removed.eventId);
    return { eventId: removed.eventId, eventDeleted: false };
  });
}

/** Puts one article in an event: an existing one that the join rule accepts, or a new one. */
export async function clusterArticle(db: Db, input: ClusterInput): Promise<ClusterResult> {
  return db.transaction(async (tx) => {
    await lockClustering(tx);
    // Keep the recall of the HNSW search when the time filter removes rows (pgvector 0.8+).
    await tx.execute(sql`set local hnsw.iterative_scan = relaxed_order`);

    // A changed article that already has an event stays in it.
    const [existing] = await tx
      .select({ eventId: eventArticle.eventId, isSyndicatedCopy: eventArticle.isSyndicatedCopy })
      .from(eventArticle)
      .where(eq(eventArticle.articleId, input.articleId))
      .limit(1);
    if (existing) {
      await refreshEvent(tx, existing.eventId);
      return {
        eventId: existing.eventId,
        created: false,
        joinReason: null,
        similarity: null,
        isSyndicatedCopy: existing.isSyndicatedCopy,
        needsClassification: false,
      };
    }

    const windowMs = CLUSTER.windowHours * 3600_000;
    const distance = cosineDistance(event.embedding, input.vector);
    const nearest = await tx
      .select({ eventId: event.id, distance, classifiedAt: event.classifiedAt })
      .from(event)
      .where(
        and(
          eq(event.embeddingModel, input.modelTag),
          // A merged event has no articles: its story is in the event that it points to. A dismissed
          // event stays a target, so that one more article of it starts no new event and no Claude call.
          ne(event.status, "merged"),
          isNotNull(event.embedding),
          gte(event.lastSeenAt, new Date(input.seenAt.getTime() - windowMs)),
          lte(event.firstSeenAt, new Date(input.seenAt.getTime() + windowMs)),
        ),
      )
      .orderBy(distance)
      .limit(CLUSTER.candidates);

    const close = nearest
      .map((row) => ({ ...row, similarity: 1 - Number(row.distance) }))
      .filter((row) => row.similarity >= CLUSTER.joinThreshold);
    const membersByEvent = await loadMembers(
      tx,
      close.map((row) => row.eventId),
    );
    const articlePlaces = joinPlaceKeys(input.signals);
    const articleProjects = new Set(input.signals.projects);

    const candidates: JoinCandidate[] = close.map((row) => {
      const members = membersByEvent.get(row.eventId) ?? [];
      const eventPlaces = new Set(members.flatMap((member) => [...joinPlaceKeys(member.signals)]));
      const eventProjects = new Set(members.flatMap((member) => member.signals?.projects ?? []));
      return {
        eventId: row.eventId,
        similarity: row.similarity,
        isCopy: findCopiedMember(input, members) !== null,
        sharesProject: intersects(articleProjects, eventProjects),
        sharesPlace: intersects(articlePlaces, eventPlaces),
      };
    });
    const join = decideJoin(candidates);

    if (join) {
      const members = membersByEvent.get(join.eventId) ?? [];
      const copied = findCopiedMember(input, members);
      const hadOfficial = members.some(
        (member) => member.tier === 1 && !member.isSyndicatedCopy && !member.isSocial,
      );
      await tx.insert(eventArticle).values({
        eventId: join.eventId,
        articleId: input.articleId,
        isSyndicatedCopy: copied !== null,
        similarity: join.similarity,
      });
      if (copied) {
        await tx
          .update(article)
          .set({ syndicatedFromId: copied.articleId })
          .where(eq(article.id, input.articleId));
      }
      // Classify again only when a first tier-1 source joins the event (CLAUDE.md §4 step 2.4).
      const officialJoined = input.sourceTier === 1 && copied === null && !hadOfficial;
      if (officialJoined) {
        await tx.update(event).set({ classifiedAt: null }).where(eq(event.id, join.eventId));
      }
      await refreshEvent(tx, join.eventId);
      return {
        eventId: join.eventId,
        created: false,
        joinReason: join.reason,
        similarity: join.similarity,
        isSyndicatedCopy: copied !== null,
        needsClassification: officialJoined,
      };
    }

    const [created] = await tx
      .insert(event)
      .values({
        title: input.title,
        firstSeenAt: input.seenAt,
        lastSeenAt: input.seenAt,
        embedding: input.vector,
        embeddingModel: input.modelTag,
        representativeArticleId: input.articleId,
        dataOrigin: "live",
      })
      .returning({ id: event.id });
    if (!created) throw new Error("could not create the event");
    await tx.insert(eventArticle).values({
      eventId: created.id,
      articleId: input.articleId,
      isRepresentative: true,
      similarity: 1,
    });
    await refreshEvent(tx, created.id);
    return {
      eventId: created.id,
      created: true,
      joinReason: null,
      similarity: null,
      isSyndicatedCopy: false,
      needsClassification: true,
    };
  });
}
