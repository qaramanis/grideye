// Read DTOs of the web API (CLAUDE.md §9, TASKS.md T7.2). The route handler checks each response with
// these schemas, and the client components use the inferred types.
import { z } from "zod";
import {
  dataOriginSchema,
  eventKindSchema,
  eventStatusReasonSchema,
  eventStatusSchema,
  evidenceStatusSchema,
  permitStageSchema,
} from "./enums";
import { riskCategorySchema } from "./taxonomy";

/** One article of an event. The UI shows only the title, the link and the outlet (CLAUDE.md §8). */
export const eventSourceSchema = z.object({
  articleId: z.uuid(),
  title: z.string(),
  url: z.url(),
  outlet: z.string().nullable(),
  language: z.string().nullable(),
  publishedAt: z.iso.datetime({ offset: true }).nullable(),
  /** 1 official, 2 established media and trade press, 3 aggregator or unknown. */
  sourceTier: z.number().int().min(1).max(3),
  /** Name of the `source` row that gave the article, for example "GDELT: grid security". */
  sourceName: z.string(),
  /** true: the article came through GDELT. The page must then show the GDELT attribution. */
  viaGdelt: z.boolean(),
  /** A syndicated copy never corroborates (CLAUDE.md §11). */
  isSyndicatedCopy: z.boolean(),
  isRepresentative: z.boolean(),
});
export type EventSource = z.infer<typeof eventSourceSchema>;

export const eventListItemSchema = z.object({
  id: z.uuid(),
  /** Title of the representative article, in its own language. */
  title: z.string(),
  /**
   * Our own headline in English, at most 12 words: what happened. Null until Claude rates the event.
   * The page shows it in place of the article title.
   */
  headline: z.string().nullable(),
  /** Our own summary in English, at most 40 words. Null until Claude classifies the event. */
  summary: z.string().nullable(),
  kind: eventKindSchema.nullable(),
  /** `gate-v1`: only `active` events are in the default list. */
  status: eventStatusSchema,
  statusReason: eventStatusReasonSchema.nullable(),
  evidenceStatus: evidenceStatusSchema,
  /** 0–1, from code rules. Not a probability of the event. */
  confidence: z.number().min(0).max(1).nullable(),
  categories: z.array(riskCategorySchema),
  /** "rules": from the keyword patterns of the pre-filter. "llm": from Claude (`classifyVersion`). */
  categoriesOrigin: z.enum(["rules", "llm"]),
  classifyVersion: z.string().nullable(),
  /**
   * Must Elia Group act on the event? 3 act now, 2 prepare, 1 context, 0 not about the electricity
   * system. From Claude (the label) and code (the number). Null until Claude rates the event.
   */
  relevance: z.number().int().min(0).max(3).nullable(),
  /** One sentence from Claude: what the event means for Elia Group, or why it needs no action. */
  relevanceReason: z.string().nullable(),
  permitStage: permitStageSchema.nullable(),
  placeName: z.string().nullable(),
  /** ISO 3166-1 alpha-2. */
  country: z.string().nullable(),
  firstSeenAt: z.iso.datetime({ offset: true }),
  lastSeenAt: z.iso.datetime({ offset: true }),
  articleCount: z.number().int().min(0),
  /** Independent publishers: syndicated copies and social posts do not count. */
  sourceCount: z.number().int().min(0),
  dataOrigin: dataOriginSchema,
  /** The newest articles of the event, the representative one first. At most 5. */
  sources: z.array(eventSourceSchema),
});
export type EventListItem = z.infer<typeof eventListItemSchema>;

/** Query of GET /api/events. */
export const eventListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** The position of the last item of the page before: `<relevance>|<lastSeenAt>|<uuid>`. */
  cursor: z.string().min(1).optional(),
  category: riskCategorySchema.optional(),
  evidence: evidenceStatusSchema.optional(),
  /** Percent, 0 to 100: only the events with this confidence or more (`event.confidence` × 100). */
  minConfidence: z.coerce.number().int().min(0).max(100).optional(),
  /**
   * important: only the active events (the default). all: also the candidates and the dismissed
   * events, so that a person can check what the gate removed. Merged events are never in the list.
   */
  view: z.enum(["important", "all"]).default("important"),
});
export type EventListQuery = z.infer<typeof eventListQuerySchema>;

export const eventListResponseSchema = z.object({
  items: z.array(eventListItemSchema),
  /** Null: no more pages. */
  nextCursor: z.string().nullable(),
  /** Totals for the header of the list. */
  totals: z.object({
    /** Events of the view, before the category, evidence and confidence filters. */
    events: z.number().int().min(0),
    /** The funnel: how many article clusters have each status. */
    activeEvents: z.number().int().min(0),
    dismissedEvents: z.number().int().min(0),
    candidateEvents: z.number().int().min(0),
    mergedEvents: z.number().int().min(0),
    articles: z.number().int().min(0),
    /** Articles that the pre-filter skipped. */
    skippedArticles: z.number().int().min(0),
    sources: z.number().int().min(0),
    /** Events that wait for the Claude classification. */
    unclassifiedEvents: z.number().int().min(0),
    lastIngestAt: z.iso.datetime({ offset: true }).nullable(),
  }),
});
export type EventListResponse = z.infer<typeof eventListResponseSchema>;

/**
 * The point of an event on the map (classify-v4). Claude gives it from the place names of the reports, and
 * code checks the range. The precision and the basis say what the point stands for, so that the map does
 * not show a centre as a known site (TASKS.md T7.8: an honest precision display).
 */
export const eventPointSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  /** exact: a named site. city, region, country: the centre of that area. */
  precision: z.enum(["exact", "street", "city", "region", "country"]),
  /** The place of the point, in English. */
  name: z.string().nullable(),
  /**
   * event_place: where the event happens. actor_seat: the reports give no place, so the point is the seat
   * of the authority, court or company that acted. Null: the point has no basis (an older version).
   */
  basis: z.enum(["event_place", "actor_seat"]).nullable(),
});
export type EventPoint = z.infer<typeof eventPointSchema>;

/** An active event with its point: one pin on the map. */
export const mapEventSchema = eventListItemSchema.extend({ point: eventPointSchema });
export type MapEvent = z.infer<typeof mapEventSchema>;

/** Answer of GET /api/events/map. */
export const mapEventsResponseSchema = z.object({
  /** The active events that have a point, in the order of the event list. */
  items: z.array(mapEventSchema),
  /** Active events with no point: the map cannot show them, and it says how many there are. */
  unplacedEvents: z.number().int().min(0),
});
export type MapEventsResponse = z.infer<typeof mapEventsResponseSchema>;
