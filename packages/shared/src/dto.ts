// Read DTOs of the web API (CLAUDE.md §9, TASKS.md T7.2). The route handler checks each response with
// these schemas, and the client components use the inferred types.
import { z } from "zod";
import { dataOriginSchema, evidenceStatusSchema, permitStageSchema } from "./enums";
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
  /** Our own summary in English, at most 40 words. Null until Claude classifies the event. */
  summary: z.string().nullable(),
  evidenceStatus: evidenceStatusSchema,
  /** 0–1, from code rules. Not a probability of the event. */
  confidence: z.number().min(0).max(1).nullable(),
  categories: z.array(riskCategorySchema),
  /** "rules": from the keyword patterns of the pre-filter. "llm": from Claude (`classifyVersion`). */
  categoriesOrigin: z.enum(["rules", "llm"]),
  classifyVersion: z.string().nullable(),
  /** 0–3 relevance to Elia Group. Null until Claude classifies the event. */
  relevance: z.number().int().min(0).max(3).nullable(),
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
  /** `lastSeenAt` of the last item of the page before, with its id: `<iso>|<uuid>`. */
  cursor: z.string().min(1).optional(),
  category: riskCategorySchema.optional(),
  evidence: evidenceStatusSchema.optional(),
});
export type EventListQuery = z.infer<typeof eventListQuerySchema>;

export const eventListResponseSchema = z.object({
  items: z.array(eventListItemSchema),
  /** Null: no more pages. */
  nextCursor: z.string().nullable(),
  /** Totals for the header of the list. */
  totals: z.object({
    events: z.number().int().min(0),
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
