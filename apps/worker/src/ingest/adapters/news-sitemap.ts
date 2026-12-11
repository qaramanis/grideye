// News sitemaps (CLAUDE.md §8 step 3): the sitemaps.org format with the Google News extension. A site
// makes this file for news crawlers and lists it in robots.txt. Each entry gives the URL, the title, the
// date and the language of a recent article, and no article text.
import type { SourceConfig } from "@grideye/shared";
import { parse as parseHtml } from "node-html-parser";
import { stripHtml } from "../../text";
import { type Adapter, normalizeLanguage, type RawItem, toDate } from "./types";

type NewsSitemapConfig = Extract<SourceConfig, { adapter: "news_sitemap" }>;

/** The text of a `<![CDATA[...]]>` block, or the input. */
const unwrapCdata = (value: string) =>
  value.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1").trim();

export function parseNewsSitemap(
  xml: string,
  defaults: { outlet: string; language: string | null },
): RawItem[] {
  const root = parseHtml(xml);
  const entries = root.querySelectorAll("url");
  if (entries.length === 0 && !/<urlset[\s>]/i.test(xml)) {
    throw new Error("The answer is not a sitemap.");
  }
  const items: RawItem[] = [];
  for (const entry of entries) {
    // Tag names with a namespace prefix (`news:title`): compare the names, not a CSS selector.
    const fields = new Map<string, string>();
    for (const node of entry.querySelectorAll("*")) {
      const name = node.rawTagName.toLowerCase();
      if (!fields.has(name)) fields.set(name, unwrapCdata(node.innerHTML));
    }
    const url = fields.get("loc") ?? "";
    const title = stripHtml(fields.get("news:title") ?? "");
    if (!/^https?:\/\//.test(url) || title === "") continue;
    items.push({
      url,
      title: title.slice(0, 500),
      lead: null,
      publishedAt: toDate(fields.get("news:publication_date")) ?? toDate(fields.get("lastmod")),
      language: normalizeLanguage(fields.get("news:language")) ?? defaults.language,
      outlet: defaults.outlet,
    });
  }
  return items;
}

export const newsSitemapAdapter: Adapter<NewsSitemapConfig> = async (context) => {
  const result = await context.fetch(context.source.url, {
    accept: "application/xml, text/xml;q=0.9, */*;q=0.5",
  });
  if (result.notModified) return { payloads: [], items: [], notModified: true };
  const items = parseNewsSitemap(result.body.toString("utf8"), {
    outlet: context.config.outlet,
    language: context.config.language ?? null,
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
