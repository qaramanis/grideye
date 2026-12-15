// RSS, Atom and RDF feeds (TASKS.md T1.3). feedsmith reads all three formats, so an Atom feed gives items
// too (a known fault of the bloom.ai reader).
import { parseFeed } from "feedsmith";
import type { SourceConfig } from "@grideye/shared";
import { stripHtml, truncate } from "../../text";
import { type Adapter, normalizeLanguage, type RawItem, toDate } from "./types";

type RssConfig = Extract<SourceConfig, { adapter: "rss" }>;

/** Characters of the feed text that the pipeline keeps as the lead. */
const MAX_LEAD_LENGTH = 2000;

export interface FeedDefaults {
  outlet: string;
  language: string | null;
  /** The feed URL. A relative item link is read against it. */
  baseUrl?: string;
}

/**
 * Some Drupal feeds put the HTML of a link into <link>, URL-encoded (the ACER feed does).
 * This returns the `href` of that link as an absolute URL, or the input when it is a normal URL.
 */
export function repairLink(link: string, baseUrl: string | undefined): string {
  let value = link.trim();
  if (/%3Ca%20href/i.test(value)) {
    try {
      const href = /<a\s[^>]*href="([^"]+)"/i.exec(decodeURIComponent(value))?.[1];
      if (href) value = href;
    } catch {
      return "";
    }
  }
  if (!baseUrl) return value;
  try {
    return new URL(value, baseUrl).toString();
  } catch {
    return "";
  }
}

/**
 * Dates that `Date` does not read: an ISO date in a `datetime` attribute, and the Drupal form
 * `12/08/2026 - 14:29` (month first, no time zone: read as UTC).
 */
export function parseLooseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const iso = /datetime="([^"]+)"/i.exec(value)?.[1];
  if (iso) {
    const date = toDate(iso);
    if (date) return date;
  }
  const match = /(\d{2})\/(\d{2})\/(\d{4}) - (\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [month, day, year, hour, minute] = match.slice(1).map(Number);
  if (!month || !day || !year || month > 12 || day > 31) return null;
  return new Date(Date.UTC(year, month - 1, day, hour ?? 0, minute ?? 0));
}

const clean = (value: string | null | undefined, max: number): string | null => {
  const text = truncate(stripHtml(value), max);
  return text.length > 0 ? text : null;
};

/** Reads the items of a feed. Throws when the text is not a feed. Items with no title or link are left out. */
export function parseFeedItems(xml: string, defaults: FeedDefaults): RawItem[] {
  const parsed = parseFeed(xml);
  const items: RawItem[] = [];
  const push = (item: Omit<RawItem, "outlet" | "language"> & { language: string | null }) => {
    if (!item.url || !item.title) return;
    items.push({ ...item, outlet: defaults.outlet, language: item.language ?? defaults.language });
  };

  if (parsed.format === "rss") {
    const feedLanguage = normalizeLanguage(parsed.feed.language ?? parsed.feed.dc?.languages?.[0]);
    for (const item of parsed.feed.items ?? []) {
      // A guid is the link only when the feed says that it is a permalink.
      const link = item.link ?? (item.guid?.isPermaLink ? item.guid.value : undefined);
      push({
        url: repairLink(link ?? "", defaults.baseUrl),
        title: clean(item.title, 500) ?? "",
        lead: clean(item.description ?? item.content?.encoded, MAX_LEAD_LENGTH),
        publishedAt:
          toDate(item.pubDate) ??
          toDate(item.dc?.dates?.[0]) ??
          parseLooseDate(item.dc?.creators?.[0]) ??
          parseLooseDate(item.pubDate),
        language: normalizeLanguage(item.dc?.languages?.[0]) ?? feedLanguage,
      });
    }
  } else if (parsed.format === "atom") {
    const feedLanguage = normalizeLanguage(parsed.feed.xml?.lang);
    for (const entry of parsed.feed.entries ?? []) {
      const links = entry.links ?? [];
      const link =
        links.find((candidate) => candidate.rel === "alternate" && candidate.href) ??
        links.find((candidate) => !candidate.rel && candidate.href) ??
        links.find((candidate) => candidate.href);
      push({
        url: (link?.href ?? "").trim(),
        title: clean(entry.title?.value, 500) ?? "",
        lead: clean(entry.summary?.value ?? entry.content?.value, MAX_LEAD_LENGTH),
        publishedAt: toDate(entry.published) ?? toDate(entry.updated),
        language: normalizeLanguage(entry.xml?.lang) ?? feedLanguage,
      });
    }
  } else if (parsed.format === "rdf") {
    const feedLanguage = normalizeLanguage(parsed.feed.dc?.languages?.[0]);
    for (const item of parsed.feed.items ?? []) {
      push({
        url: (item.link ?? "").trim(),
        title: clean(item.title, 500) ?? "",
        lead: clean(item.description, MAX_LEAD_LENGTH),
        publishedAt: toDate(item.dc?.dates?.[0]),
        language: normalizeLanguage(item.dc?.languages?.[0]) ?? feedLanguage,
      });
    }
  } else {
    const feedLanguage = normalizeLanguage(parsed.feed.language);
    for (const item of parsed.feed.items ?? []) {
      push({
        url: (item.url ?? "").trim(),
        title: clean(item.title, 500) ?? "",
        lead: clean(item.summary ?? item.content_html ?? item.content_text, MAX_LEAD_LENGTH),
        publishedAt: toDate(item.date_published) ?? toDate(item.date_modified),
        language: normalizeLanguage(item.language) ?? feedLanguage,
      });
    }
  }
  return items;
}

export const rssAdapter: Adapter<RssConfig> = async (context) => {
  const result = await context.fetch(context.source.url, {
    accept:
      "application/rss+xml, application/atom+xml, application/rdf+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5",
  });
  if (result.notModified) return { payloads: [], items: [], notModified: true };
  const items = parseFeedItems(result.body.toString("utf8"), {
    outlet: context.config.outlet,
    language: context.config.language ?? null,
    baseUrl: result.url,
  });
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
