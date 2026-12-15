// Adapter settings of a source (the `source.config` column, CLAUDE.md §5, §8).
// The `source` row holds the registry facts (URL, licence, terms, robots.txt decision, tier). This
// object says which adapter reads the source and what the adapter needs.
import { z } from "zod";
import { languageSchema } from "./enums";

export const SOURCE_ADAPTERS = [
  "rss",
  "gdelt",
  "gdelt_gkg",
  "html_listing",
  "news_sitemap",
  "none",
] as const;
export const sourceAdapterSchema = z.enum(SOURCE_ADAPTERS);
export type SourceAdapter = z.infer<typeof sourceAdapterSchema>;

const common = {
  /** Sources with the same group share one request slot: no two requests closer than `minGapMs`. */
  rateLimitGroup: z.string().min(1).optional(),
  minGapMs: z.number().int().min(0).optional(),
  /** A social source never corroborates an event (CLAUDE.md §11). */
  social: z.boolean().optional(),
  /**
   * Replaces INGEST_LOOKBACK_HOURS for this source. Official sources publish a few items each week, so
   * they use a longer window than the daily news.
   */
  lookbackHours: z
    .number()
    .int()
    .min(1)
    .max(24 * 90)
    .optional(),
  /** Replaces INGEST_MAX_ITEMS_PER_SOURCE for this source. */
  maxItems: z.number().int().min(1).max(500).optional(),
};

export const sourceConfigSchema = z.discriminatedUnion("adapter", [
  /** An RSS, Atom or RDF feed. `source.url` is the feed URL. */
  z.object({
    adapter: z.literal("rss"),
    /** Name of the publisher that the UI shows. */
    outlet: z.string().min(1),
    /** Used when the feed does not give a language. */
    language: languageSchema.optional(),
    ...common,
  }),
  /** One GDELT DOC 2.0 query. `source.url` is the API endpoint. The outlet is the domain of each article. */
  z.object({
    adapter: z.literal("gdelt"),
    query: z.string().min(3),
    ...common,
  }),
  /**
   * The GDELT 2.0 Global Knowledge Graph files: one file for each 15 minutes, with the URL, the title,
   * the themes and the places of each article that GDELT saw. `source.url` is the address of the list
   * with the newest files. The adapter keeps only the rows with a grid signal. This path has no request
   * limit, and GDELT asks high-traffic users to use its files and not the DOC API.
   */
  z.object({
    adapter: z.literal("gdelt_gkg"),
    /** `english`: articles in English. `translation`: articles in the other languages. */
    feed: z.enum(["english", "translation"]),
    /** The number of 15-minute files that one run reads, the newest first. */
    files: z.number().int().min(1).max(96).default(8),
    ...common,
  }),
  /** A newsroom page with no feed: the adapter reads the headline links of the page. */
  z.object({
    adapter: z.literal("html_listing"),
    outlet: z.string().min(1),
    language: languageSchema.optional(),
    /** A regular expression that the path of an item link must match. Default: the built-in rule. */
    linkPattern: z.string().min(1).optional(),
    /**
     * CSS selectors for a page with a known structure. With `itemSelector`, each match is one item, and
     * the other selectors are read inside it. With no `itemSelector`, the adapter uses its general rule.
     */
    itemSelector: z.string().min(1).optional(),
    /** Default: the first link of the item. */
    linkSelector: z.string().min(1).optional(),
    /** Default: the text of the link. */
    titleSelector: z.string().min(1).optional(),
    /** A `time[datetime]` element, or an element whose text holds the date. */
    dateSelector: z.string().min(1).optional(),
    leadSelector: z.string().min(1).optional(),
    ...common,
  }),
  /**
   * A news sitemap (sitemaps.org with the Google News extension): URL, title, date and language of
   * each recent article. It gives no article text.
   */
  z.object({
    adapter: z.literal("news_sitemap"),
    outlet: z.string().min(1),
    language: languageSchema.optional(),
    ...common,
  }),
  /** No adapter: a recorded gap, or a source whose adapter does not exist yet. It never runs. */
  z.object({
    adapter: z.literal("none"),
    /** The adapter that a later task adds, for example `ted` or `entsoe`. */
    planned: z.string().min(1).optional(),
    ...common,
  }),
]);
export type SourceConfig = z.infer<typeof sourceConfigSchema>;

/** Languages that the pipeline keeps (CLAUDE.md §1). GDELT gives the language as an English name. */
export const GDELT_LANGUAGES: Record<string, z.infer<typeof languageSchema>> = {
  english: "en",
  dutch: "nl",
  french: "fr",
  german: "de",
};

/** Every page that shows GDELT items must show this text with a link (CLAUDE.md §8). */
export const GDELT_ATTRIBUTION = {
  text: "Some items come from the GDELT Project.",
  url: "https://www.gdeltproject.org/",
} as const;
