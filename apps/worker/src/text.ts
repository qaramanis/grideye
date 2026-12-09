// Text helpers for the pipeline: clean text, canonical URLs, content hashes and the MinHash check for
// syndicated copies (ported from troullos `intel/text.py`). All functions are pure.
import { createHash } from "node:crypto";
import { parse as parseHtml } from "node-html-parser";

const WHITESPACE = /\s+/g;
const WORD = /[\p{L}\p{N}€$£%.]+/gu;

/** Query parameters that only track the reader. They are not part of the address of an article. */
const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "utm_name",
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "ref",
  "cmpid",
  "xtor",
  "at_medium",
  "at_campaign",
]);

/** Plain text of an HTML fragment: no tags, no scripts, entities decoded, single spaces. */
export function stripHtml(input: string | null | undefined): string {
  if (!input) return "";
  // Text with no markup and no entity needs no parser.
  if (!/[<&]/.test(input)) return input.replace(WHITESPACE, " ").trim();
  const root = parseHtml(input, {
    blockTextElements: { script: false, style: false, noscript: false },
  });
  for (const node of root.querySelectorAll("script, style, noscript")) node.remove();
  return root.text.replace(WHITESPACE, " ").trim();
}

/** Cuts a text at a word end, at most `maxLength` characters. */
export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd();
}

/**
 * The address of an article without the parts that change from link to link: lower-case scheme and
 * host, no `www.`, no fragment, no tracking parameters, sorted query, no end slash.
 * Returns null when the text is not an http(s) URL.
 */
export function canonicalUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const params = [...url.searchParams.entries()]
    .filter(([key]) => !TRACKING_PARAMS.has(key.toLowerCase()))
    .sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  const query = new URLSearchParams(params).toString();
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const port = url.port ? `:${url.port}` : "";
  const path = url.pathname.replace(/\/+$/, "") || "/";
  return `${url.protocol}//${host}${port}${path}${query ? `?${query}` : ""}`;
}

/** The publisher of an article for the evidence rules: the host of its URL without `www.`. */
export function publisherKey(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return url.toLowerCase();
  }
}

function words(text: string): string[] {
  return text.toLowerCase().normalize("NFC").match(WORD) ?? [];
}

/** SHA-256 of the words of a title and its text. Markup and spacing changes do not change it. */
export function contentHash(title: string, body: string | null | undefined): string {
  return createHash("sha256")
    .update(words(`${title} ${body ?? ""}`).join(" "))
    .digest("hex");
}

/** SHA-256 of raw bytes or a string, as hex. */
export function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

// ─── MinHash ────────────────────────────────────────────────────────────────────────────────────

export const MINHASH_PERMUTATIONS = 64;
const MERSENNE = (1n << 61n) - 1n;
const PERMUTATIONS: ReadonlyArray<readonly [bigint, bigint]> = Array.from(
  { length: MINHASH_PERMUTATIONS },
  (_, index) => {
    const n = BigInt(index + 1);
    return [
      ((n * 0x9e3779b97f4a7c15n + 1n) % MERSENNE) | 1n,
      (n * 0xbf58476d1ce4e5b9n + 7n) % MERSENNE,
    ];
  },
);

function shingles(text: string, size: number): bigint[] {
  const tokens = words(text);
  while (tokens.length < size) tokens.push("");
  const out = new Set<bigint>();
  for (let start = 0; start + size <= tokens.length; start += 1) {
    const digest = createHash("sha1")
      .update(tokens.slice(start, start + size).join(" "))
      .digest();
    out.add(digest.readBigUInt64BE(0));
  }
  return [...out];
}

/** MinHash signature of a text: 64 values. Two texts with many equal word groups have many equal values. */
export function minhash(text: string, shingleSize = 3): bigint[] {
  const set = shingles(text, shingleSize);
  return PERMUTATIONS.map(([a, b]) => {
    let min = MERSENNE;
    for (const value of set) {
      const hashed = (a * value + b) % MERSENNE;
      if (hashed < min) min = hashed;
    }
    return min;
  });
}

/** Share of equal positions of two signatures (0–1): an estimate of the Jaccard similarity. */
export function minhashSimilarity(a: readonly bigint[], b: readonly bigint[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let equal = 0;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] === b[index]) equal += 1;
  }
  return equal / a.length;
}

export interface SyndicationText {
  title: string;
  /** The lead of the article, when the source gives one. GDELT gives titles only. */
  lead: string | null;
}

/** A lead shorter than this says too little: the check then uses the titles only. */
const MIN_LEAD_LENGTH = 80;

/**
 * MinHash similarity of two articles for the syndication check. It compares title + lead when both
 * articles have a lead, and the titles when one of them has none.
 */
export function syndicationSimilarity(a: SyndicationText, b: SyndicationText): number {
  const bothHaveLead =
    (a.lead?.length ?? 0) >= MIN_LEAD_LENGTH && (b.lead?.length ?? 0) >= MIN_LEAD_LENGTH;
  const textOf = (item: SyndicationText) =>
    bothHaveLead ? `${item.title} ${(item.lead ?? "").slice(0, 400)}` : item.title;
  return minhashSimilarity(minhash(textOf(a)), minhash(textOf(b)));
}
