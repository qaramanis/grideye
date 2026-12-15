// The contract between the ingest runner and the source adapters (CLAUDE.md §4, §8).
// An adapter fetches one source and returns the raw answers and the items in them. It does not write to
// the database: the runner stores the raw payloads, upserts the articles and adds the enrich jobs.
import type { SourceConfig } from "@grideye/shared";
import type { FetchOptions, FetchResult } from "../http";

/** One news item as the source gives it. */
export interface RawItem {
  url: string;
  title: string;
  /** The lead or description of the source, as plain text. Internal: the UI never shows it. */
  lead: string | null;
  publishedAt: Date | null;
  /** Two-letter language code, when the source gives one. */
  language: string | null;
  /** The publisher that the UI shows. */
  outlet: string | null;
}

export interface FetchedPayload {
  url: string;
  status: number;
  contentType: string | null;
  body: Buffer;
}

export interface AdapterResult {
  /** The raw answers, for the raw archive. Empty when the source answered "not modified". */
  payloads: FetchedPayload[];
  items: RawItem[];
  /** true: the source said that nothing changed since the last run (HTTP 304). */
  notModified: boolean;
}

export interface AdapterSource {
  id: string;
  key: string;
  name: string;
  url: string;
}

export interface AdapterContext<C extends SourceConfig = SourceConfig> {
  source: AdapterSource;
  config: C;
  /** Items older than this are of no use to the run. An adapter can ask the source for newer items only. */
  lookbackHours: number;
  maxItems: number;
  /**
   * Fetches a URL with the policy of the runner: User-Agent, retries, and the conditional request for
   * the feed URL of the source.
   */
  fetch: (url: string, options?: Partial<FetchOptions>) => Promise<FetchResult>;
}

export type Adapter<C extends SourceConfig = SourceConfig> = (
  context: AdapterContext<C>,
) => Promise<AdapterResult>;

/** A two-letter language code from a tag like `nl-BE` or `de_DE`, or null. */
export function normalizeLanguage(tag: string | null | undefined): string | null {
  if (!tag) return null;
  const match = /^[a-z]{2}(?=$|[-_])/i.exec(tag.trim());
  return match ? match[0].toLowerCase() : null;
}

/** A valid date, or null. Feeds give dates in many forms, and some give none. */
export function toDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = new Date(value.trim());
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
