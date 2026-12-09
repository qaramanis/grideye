import type { SourceAdapter, SourceConfig } from "@grideye/shared";
import { gdeltAdapter } from "./gdelt";
import { gdeltGkgAdapter } from "./gdelt-gkg";
import { htmlListingAdapter } from "./html-listing";
import { newsSitemapAdapter } from "./news-sitemap";
import { rssAdapter } from "./rss";
import type { Adapter } from "./types";

export * from "./types";

/** The adapter of each `source.config.adapter` value. `none` has no adapter: the source never runs. */
const ADAPTERS: Record<Exclude<SourceAdapter, "none">, Adapter<never>> = {
  rss: rssAdapter,
  gdelt: gdeltAdapter,
  gdelt_gkg: gdeltGkgAdapter,
  html_listing: htmlListingAdapter,
  news_sitemap: newsSitemapAdapter,
};

export function adapterFor(config: SourceConfig): Adapter | null {
  if (config.adapter === "none") return null;
  return ADAPTERS[config.adapter] as Adapter;
}
