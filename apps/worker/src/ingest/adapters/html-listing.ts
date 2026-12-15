// Newsroom pages with no feed (CLAUDE.md §8 step 4, TASKS.md T1.6): the adapter reads the headline links
// of one listing page. Plain HTTP only. The runner checks robots.txt before it calls this adapter.
// The idea is ported from the troullos press-page adapter.
import type { SourceConfig } from "@grideye/shared";
import { parse as parseHtml } from "node-html-parser";
import { stripHtml } from "../../text";
import type { Adapter, RawItem } from "./types";

type HtmlListingConfig = Extract<SourceConfig, { adapter: "html_listing" }>;

/** Path words that mark an item page of a newsroom (EN, NL, FR, DE). */
const ITEM_PATH_WORDS = [
  "press",
  "news",
  "pers",
  "presse",
  "media",
  "nieuws",
  "actualite",
  "publication",
  "publicatie",
];

const MONTHS: Record<string, number> = {
  january: 1,
  jan: 1,
  januari: 1,
  janvier: 1,
  januar: 1,
  february: 2,
  feb: 2,
  februari: 2,
  février: 2,
  fevrier: 2,
  februar: 2,
  march: 3,
  mar: 3,
  maart: 3,
  mars: 3,
  märz: 3,
  maerz: 3,
  april: 4,
  apr: 4,
  avril: 4,
  may: 5,
  mei: 5,
  mai: 5,
  june: 6,
  jun: 6,
  juni: 6,
  juin: 6,
  july: 7,
  jul: 7,
  juli: 7,
  juillet: 7,
  august: 8,
  aug: 8,
  augustus: 8,
  août: 8,
  aout: 8,
  september: 9,
  sep: 9,
  sept: 9,
  septembre: 9,
  october: 10,
  oct: 10,
  oktober: 10,
  okt: 10,
  octobre: 10,
  november: 11,
  nov: 11,
  novembre: 11,
  december: 12,
  dec: 12,
  décembre: 12,
  decembre: 12,
  dezember: 12,
  dez: 12,
};
const MONTH_NAMES = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join("|");
const TEXT_DATE = new RegExp(`(\\d{1,2})\\.?\\s+(${MONTH_NAMES})\\.?\\s+(20\\d{2})`, "iu");
const NUMERIC_DATES: ReadonlyArray<[RegExp, (m: RegExpExecArray) => [number, number, number]]> = [
  [/(20\d{2})(\d{2})(\d{2})[_-]/, (m) => [Number(m[1]), Number(m[2]), Number(m[3])]],
  [/(\d{1,2})[./](\d{1,2})[./](20\d{2})/, (m) => [Number(m[3]), Number(m[2]), Number(m[1])]],
  [/(20\d{2})-(\d{2})-(\d{2})/, (m) => [Number(m[1]), Number(m[2]), Number(m[3])]],
];

function validDate(year: number, month: number, day: number): Date | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 ? date : null;
}

/** The first date in the texts (a URL, a headline, the text near it), or null. Day precision, UTC. */
export function guessDate(...texts: string[]): Date | null {
  for (const text of texts) {
    for (const [pattern, parts] of NUMERIC_DATES) {
      const match = pattern.exec(text);
      if (match) {
        const date = validDate(...parts(match));
        if (date) return date;
      }
    }
    const match = TEXT_DATE.exec(text);
    if (match) {
      const month = MONTHS[(match[2] ?? "").toLowerCase()];
      const date = month ? validDate(Number(match[3]), month, Number(match[1])) : null;
      if (date) return date;
    }
  }
  return null;
}

export interface ListingOptions {
  outlet: string;
  language: string | null;
  /** A regular expression source that the path of an item link must match. */
  linkPattern?: string;
  /** CSS selectors of a page with a known structure (see `sourceConfigSchema`). */
  itemSelector?: string;
  linkSelector?: string;
  titleSelector?: string;
  dateSelector?: string;
  leadSelector?: string;
  maxItems: number;
}

/** Characters of the listing text that the pipeline keeps as the lead. */
const MAX_LEAD_LENGTH = 2000;

/** Items of a page with a known structure: each match of `itemSelector` is one item. */
function parseStructuredListing(html: string, pageUrl: string, options: ListingOptions): RawItem[] {
  const root = parseHtml(html);
  const items: RawItem[] = [];
  const seen = new Set<string>();
  for (const node of root.querySelectorAll(options.itemSelector ?? "")) {
    const anchor = node.querySelector(options.linkSelector ?? "a[href]");
    let href: string;
    try {
      const url = new URL(anchor?.getAttribute("href") ?? "", pageUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      url.hash = "";
      href = url.toString();
    } catch {
      continue;
    }
    const titleNode = options.titleSelector ? node.querySelector(options.titleSelector) : anchor;
    const title = stripHtml(titleNode?.text ?? "");
    // An item with no headline in the plain HTML is of no use: leave it out.
    if (!anchor || title.length < 8 || seen.has(href)) continue;
    seen.add(href);

    const dateNode = options.dateSelector ? node.querySelector(options.dateSelector) : null;
    const dateText = dateNode?.getAttribute("datetime") ?? stripHtml(dateNode?.text ?? "");
    const parsedDate = dateText ? new Date(dateText) : null;
    const publishedAt =
      parsedDate && !Number.isNaN(parsedDate.getTime()) && /^\d{4}-\d{2}-\d{2}/.test(dateText)
        ? parsedDate
        : guessDate(dateText);
    const lead = options.leadSelector
      ? stripHtml(node.querySelector(options.leadSelector)?.text ?? "").slice(0, MAX_LEAD_LENGTH)
      : "";
    items.push({
      url: href,
      title: title.slice(0, 500),
      lead: lead.length > 0 ? lead : null,
      publishedAt,
      language: options.language,
      outlet: options.outlet,
    });
    if (items.length >= options.maxItems) break;
  }
  return items;
}

/**
 * Headline links of a listing page: links on the same site, deeper than the listing or on a newsroom
 * path, with a text of headline length. The date comes from the URL or from the text near the link.
 */
export function parseListingPage(
  html: string,
  pageUrl: string,
  options: ListingOptions,
): RawItem[] {
  if (options.itemSelector) return parseStructuredListing(html, pageUrl, options);
  const root = parseHtml(html);
  const base = new URL(pageUrl);
  const baseHost = base.hostname.replace(/^www\./, "");
  const listingPath = base.pathname.replace(/\/+$/, "").toLowerCase();
  const linkPattern = options.linkPattern ? new RegExp(options.linkPattern, "iu") : null;

  const items: RawItem[] = [];
  const seen = new Set<string>();
  for (const anchor of root.querySelectorAll("a[href]")) {
    let url: URL;
    try {
      url = new URL(anchor.getAttribute("href") ?? "", pageUrl);
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    if (url.hostname.replace(/^www\./, "") !== baseHost) continue;
    url.hash = "";
    const href = url.toString();
    const path = url.pathname.toLowerCase();
    const title = stripHtml(anchor.text);
    if (seen.has(href) || title.length < 25 || title.length > 220) continue;

    const isListingItself =
      path.replace(/\/+$/, "") === listingPath || /[/?](page|p)[=/]\d/.test(href);
    const underListing = listingPath.length > 0 && path.startsWith(`${listingPath}/`);
    const matches = linkPattern
      ? linkPattern.test(path)
      : underListing ||
        ITEM_PATH_WORDS.some((word) => path.includes(word)) ||
        path.endsWith(".pdf");
    if (isListingItself || !matches) continue;

    seen.add(href);
    // The text near the link: its container often holds the date of the item.
    const around = stripHtml(anchor.parentNode?.parentNode?.text ?? anchor.parentNode?.text ?? "");
    items.push({
      url: href,
      title,
      lead: null,
      publishedAt: guessDate(href, title, around.slice(0, 400)),
      language: options.language,
      outlet: options.outlet,
    });
    if (items.length >= options.maxItems) break;
  }
  return items;
}

export const htmlListingAdapter: Adapter<HtmlListingConfig> = async (context) => {
  const result = await context.fetch(context.source.url, {
    accept: "text/html, application/xhtml+xml;q=0.9, */*;q=0.5",
  });
  if (result.notModified) return { payloads: [], items: [], notModified: true };
  const items = parseListingPage(result.body.toString("utf8"), result.url, {
    outlet: context.config.outlet,
    language: context.config.language ?? null,
    linkPattern: context.config.linkPattern,
    itemSelector: context.config.itemSelector,
    linkSelector: context.config.linkSelector,
    titleSelector: context.config.titleSelector,
    dateSelector: context.config.dateSelector,
    leadSelector: context.config.leadSelector,
    maxItems: context.maxItems,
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
