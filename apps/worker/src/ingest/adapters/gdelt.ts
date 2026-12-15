// GDELT DOC 2.0 (CLAUDE.md §8, TASKS.md T1.4). One source row is one query. GDELT gives headlines, not
// article text, so the lead is empty. Each article keeps its own domain as the outlet: independent
// outlets count separately, and the MinHash check still finds syndicated copies.
// Every page that shows these items must cite the GDELT Project and link to it.
import { GDELT_LANGUAGES, type SourceConfig } from "@grideye/shared";
import { z } from "zod";
import { stripHtml, truncate } from "../../text";
import type { Adapter, RawItem } from "./types";

type GdeltConfig = Extract<SourceConfig, { adapter: "gdelt" }>;

const gdeltResponseSchema = z.object({
  articles: z
    .array(
      z.object({
        url: z.string().optional(),
        title: z.string().optional(),
        seendate: z.string().optional(),
        domain: z.string().optional(),
        language: z.string().optional(),
        sourcecountry: z.string().optional(),
      }),
    )
    .optional(),
});

/** `20261209T101500Z` as a date, or null. */
export function parseGdeltDate(seen: string | undefined): Date | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(seen ?? "");
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Reads a GDELT `artlist` answer. Articles in a language outside EN, NL, FR and DE are left out.
 * Throws when the answer is not JSON: GDELT answers a bad query with a plain text.
 */
export function parseGdeltArticles(body: string): RawItem[] {
  let json: unknown;
  try {
    // An answer with no articles is `{}`.
    json = body.trim() === "" ? {} : JSON.parse(body);
  } catch {
    throw new Error(`GDELT did not answer with JSON: ${body.slice(0, 160).replace(/\s+/g, " ")}`);
  }
  const parsed = gdeltResponseSchema.parse(json);
  const items: RawItem[] = [];
  for (const article of parsed.articles ?? []) {
    const title = truncate(stripHtml(article.title), 500);
    const language = GDELT_LANGUAGES[(article.language ?? "").toLowerCase()];
    if (!article.url || !title || !language) continue;
    items.push({
      url: article.url,
      title,
      lead: null,
      publishedAt: parseGdeltDate(article.seendate),
      language,
      outlet: article.domain?.toLowerCase() ?? null,
    });
  }
  return items;
}

/** The request URL of one query: newest first, JSON, inside the lookback window. */
export function buildGdeltUrl(
  endpoint: string,
  query: string,
  lookbackHours: number,
  maxItems: number,
): string {
  const url = new URL(endpoint);
  url.searchParams.set("query", query);
  url.searchParams.set("mode", "artlist");
  url.searchParams.set("format", "json");
  url.searchParams.set("sort", "datedesc");
  url.searchParams.set("maxrecords", String(Math.min(250, Math.max(1, maxItems))));
  // GDELT reads minutes, hours (`h`), days (`d`), weeks and months. Hours are exact for our window.
  url.searchParams.set("timespan", `${Math.max(1, Math.round(lookbackHours))}h`);
  return url.toString();
}

export const gdeltAdapter: Adapter<GdeltConfig> = async (context) => {
  const url = buildGdeltUrl(
    context.source.url,
    context.config.query,
    context.lookbackHours,
    context.maxItems,
  );
  // No retry inside the helper: the runner keeps the 5-second rule and decides when the job runs again.
  const result = await context.fetch(url, { accept: "application/json", retries: 0 });
  const items = parseGdeltArticles(result.body.toString("utf8"));
  return {
    payloads: [
      {
        url: result.url,
        status: result.status,
        contentType: result.contentType,
        body: result.body,
      },
    ],
    items,
    notModified: false,
  };
};
