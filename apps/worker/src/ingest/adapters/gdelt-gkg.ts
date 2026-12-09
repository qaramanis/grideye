// GDELT 2.0 Global Knowledge Graph files (CLAUDE.md §8, TASKS.md T1.4). GDELT publishes one file for
// each 15 minutes: one row for each article, with its URL, its page title, its themes and its places.
// GDELT gives headlines, not article text, so the lead is empty.
//
// Why this path exists: the DOC API answers HTTP 429 to a network with many clients, and its answer asks
// such users to read the files. The files have no request limit.
//
// One file has 1,500 to 5,000 rows. The adapter keeps only the rows with a grid signal, and the raw
// archive gets only those rows. Each article keeps its own domain as the outlet. Every page that shows
// these items must cite the GDELT Project and link to it.
import { inflateRawSync } from "node:zlib";
import type { SourceConfig } from "@grideye/shared";
import { evaluateRules } from "../../enrich/prefilter";
import { FetchError } from "../http";
import { stripHtml, truncate } from "../../text";
import type { Adapter, FetchedPayload, RawItem } from "./types";

type GkgConfig = Extract<SourceConfig, { adapter: "gdelt_gkg" }>;

const FILE_STEP_MS = 15 * 60_000;
const MAX_ZIP_BYTES = 48 * 1024 * 1024;
const MAX_CSV_BYTES = 256 * 1024 * 1024;
const FILE_TIMEOUT_MS = 60_000;
/** The run stops when this number of files in a row is missing. The translated files come late. */
const MAX_MISSING_FILES = 12;

// GKG 2.1 columns (the GDELT "GKG 2.1 codebook"). The file has 27 columns and no header row.
const COLUMN = {
  date: 1,
  collection: 2,
  sourceName: 3,
  document: 4,
  themes: 7,
  locations: 9,
  translation: 25,
  extras: 26,
} as const;
const COLUMN_COUNT = 27;
/** `SourceCollectionIdentifier` 1: a web page. Its document identifier is the URL. */
const WEB_COLLECTION = "1";

/** GKG themes for the electricity system. */
const GRID_THEMES: ReadonlySet<string> = new Set([
  "ECON_ELECTRICALGRID",
  "ECON_ELECTRICALGENERATION",
  "POWER_OUTAGE",
  "MANMADE_DISASTER_POWER_OUTAGE",
  "MANMADE_DISASTER_POWER_OUTAGES",
  "MANMADE_DISASTER_POWER_BLACKOUT",
  "MANMADE_DISASTER_WITHOUT_POWER",
  "MANMADE_DISASTER_WITHOUT_ELECTRICITY",
  "WB_508_POWER_SYSTEMS",
  "WB_510_POWER_TRANSMISSION",
  "WB_2429_SMART_GRIDS",
  "ENV_WINDPOWER",
]);
/** GKG themes for the security use cases. They count only with a place in the core scope area. */
const SECURITY_THEMES: ReadonlySet<string> = new Set([
  "PROTEST",
  "STRIKE",
  "CYBER_ATTACK",
  "SABOTAGE",
  "TERROR",
]);
/** FIPS 10-4 country codes of the core scope area (GDELT does not use ISO codes): Belgium, Germany. */
const CORE_SCOPE_FIPS: ReadonlySet<string> = new Set(["BE", "GM"]);
/** ISO 639-3 codes of the translated feed that the pipeline keeps (CLAUDE.md §1). */
const TRANSLATED_LANGUAGES: Record<string, string> = { nld: "nl", fra: "fr", deu: "de" };

/** `20261209171500` as a date, or null. */
export function parseGkgDate(value: string | undefined): Date | null {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value ?? "");
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function gkgStamp(date: Date): string {
  return date.toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

/** The time of the newest GKG file in a `lastupdate.txt` list, or null. */
export function parseLastUpdate(body: string): Date | null {
  const match = /\/(\d{14})\.(?:translation\.)?gkg\.csv\.zip/.exec(body);
  return match ? parseGkgDate(match[1]) : null;
}

/** The addresses of `count` files, the newest first. They are next to the list file, on the same host. */
export function gkgFileUrls(
  listUrl: string,
  newest: Date,
  feed: GkgConfig["feed"],
  count: number,
): string[] {
  const suffix = feed === "translation" ? ".translation.gkg.csv.zip" : ".gkg.csv.zip";
  const urls: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const stamp = gkgStamp(new Date(newest.getTime() - index * FILE_STEP_MS));
    urls.push(new URL(`${stamp}${suffix}`, listUrl).toString());
  }
  return urls;
}

/**
 * The first file of a zip archive. Node has no zip reader, and a GKG archive holds one file, so the
 * function reads the central directory and inflates that one entry.
 */
export function unzipFirstEntry(zip: Buffer, maxBytes: number = MAX_CSV_BYTES): Buffer {
  const END_SIGNATURE = 0x06054b50;
  const CENTRAL_SIGNATURE = 0x02014b50;
  const LOCAL_SIGNATURE = 0x04034b50;
  // The end record is 22 bytes plus a comment of at most 65,535 bytes.
  const lowest = Math.max(0, zip.length - 22 - 0xffff);
  let end = -1;
  for (let offset = zip.length - 22; offset >= lowest; offset -= 1) {
    if (zip.readUInt32LE(offset) === END_SIGNATURE) {
      end = offset;
      break;
    }
  }
  if (end < 0) throw new Error("not a zip archive: no end record");
  const central = zip.readUInt32LE(end + 16);
  if (central + 46 > zip.length || zip.readUInt32LE(central) !== CENTRAL_SIGNATURE) {
    throw new Error("not a zip archive: no central directory");
  }
  const method = zip.readUInt16LE(central + 10);
  const compressedSize = zip.readUInt32LE(central + 20);
  const size = zip.readUInt32LE(central + 24);
  const local = zip.readUInt32LE(central + 42);
  if (size > maxBytes) throw new Error(`the zip entry is too large: ${size} bytes`);
  if (local + 30 > zip.length || zip.readUInt32LE(local) !== LOCAL_SIGNATURE) {
    throw new Error("not a zip archive: no local file header");
  }
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const data = zip.subarray(start, start + compressedSize);
  if (method === 0) return Buffer.from(data);
  if (method !== 8) throw new Error(`zip compression method ${method} is not supported`);
  return inflateRawSync(data, { maxOutputLength: maxBytes });
}

/** The page title in the `Extras` column, as plain text. */
function pageTitle(extras: string): string {
  const match = /<PAGE_TITLE>([\s\S]*?)<\/PAGE_TITLE>/.exec(extras);
  return match?.[1] ? truncate(stripHtml(match[1]), 500) : "";
}

/** The FIPS country codes in the `Locations` column: `type#name#country#adm1#lat#long#id;…`. */
function countryCodes(locations: string): Set<string> {
  const codes = new Set<string>();
  for (const location of locations.split(";")) {
    const code = location.split("#")[2];
    if (code) codes.add(code);
  }
  return codes;
}

/** Why a row was kept. */
export type GkgKeepReason = "title_signal" | "grid_word" | "grid_theme" | "security_in_scope";

/**
 * The first test, before an article row exists. A row stays when:
 * - its title passes the pre-filter rules, or
 * - its title has a grid or energy word, or
 * - its title has a risk category word and GDELT gave it a grid theme, or
 * - its title has a risk category word, and GDELT gave it a security theme and a place in Belgium or
 *   Germany.
 * The enrich stage then makes the real decision (prefilter-v1, with the anchor vectors).
 */
export function keepReason(
  title: string,
  themes: ReadonlySet<string>,
  countries: ReadonlySet<string>,
): GkgKeepReason | null {
  const signals = evaluateRules({ title, lead: null, sourceTier: 3 });
  if (signals.passed) return "title_signal";
  if (signals.gridTerms.length > 0) return "grid_word";
  if (Object.keys(signals.categories).length === 0) return null;
  if ([...themes].some((theme) => GRID_THEMES.has(theme))) return "grid_theme";
  const inScope = [...countries].some((code) => CORE_SCOPE_FIPS.has(code));
  if (inScope && [...themes].some((theme) => SECURITY_THEMES.has(theme)))
    return "security_in_scope";
  return null;
}

export interface GkgParseResult {
  items: RawItem[];
  /** The kept rows, as they are in the file. They go to the raw archive. */
  keptRows: string[];
  rows: number;
}

/** Reads one GKG file and keeps the rows with a grid signal. */
export function parseGkg(csv: string, feed: GkgConfig["feed"]): GkgParseResult {
  const items: RawItem[] = [];
  const keptRows: string[] = [];
  let rows = 0;
  for (const line of csv.split("\n")) {
    if (line === "") continue;
    rows += 1;
    const columns = line.split("\t");
    if (columns.length < COLUMN_COUNT || columns[COLUMN.collection] !== WEB_COLLECTION) continue;
    const url = columns[COLUMN.document] ?? "";
    if (!/^https?:\/\//i.test(url)) continue;

    let language = "en";
    if (feed === "translation") {
      const source = /srclc:([a-z]{3})/.exec(columns[COLUMN.translation] ?? "")?.[1];
      const kept = source ? TRANSLATED_LANGUAGES[source] : undefined;
      if (!kept) continue;
      language = kept;
    }

    const title = pageTitle(columns[COLUMN.extras] ?? "");
    if (!title) continue;
    const themes = new Set((columns[COLUMN.themes] ?? "").split(";").filter(Boolean));
    const reason = keepReason(title, themes, countryCodes(columns[COLUMN.locations] ?? ""));
    if (!reason) continue;

    items.push({
      url,
      title,
      lead: null,
      // The time when GDELT saw the article. GDELT gives no publication time.
      publishedAt: parseGkgDate(columns[COLUMN.date]),
      language,
      outlet: columns[COLUMN.sourceName]?.toLowerCase() || null,
    });
    keptRows.push(line);
  }
  return { items, keptRows, rows };
}

export const gdeltGkgAdapter: Adapter<GkgConfig> = async (context) => {
  // The list is a small plain text. No conditional request: a backfill reads older files also when the
  // list did not change.
  const list = await context.fetch(context.source.url, { conditional: null });
  const newest = parseLastUpdate(list.body.toString("utf8"));
  if (!newest) throw new Error("the GDELT file list names no GKG file");

  const oldest = Date.now() - context.lookbackHours * 3600_000;
  const urls = gkgFileUrls(context.source.url, newest, context.config.feed, context.config.files);
  const payloads: FetchedPayload[] = [];
  const items: RawItem[] = [];
  let missing = 0;
  for (const url of urls) {
    if (items.length >= context.maxItems || missing >= MAX_MISSING_FILES) break;
    const stamp = parseGkgDate(/\/(\d{14})\./.exec(url)?.[1]);
    if (stamp && stamp.getTime() < oldest) break;
    let zip: Buffer;
    try {
      const fetched = await context.fetch(url, {
        accept: "application/zip",
        maxBodyBytes: MAX_ZIP_BYTES,
        timeoutMs: FILE_TIMEOUT_MS,
        conditional: null,
      });
      zip = fetched.body;
    } catch (error) {
      // GDELT publishes a translated file some time after it names it in the list.
      if (error instanceof FetchError && error.status === 404) {
        missing += 1;
        continue;
      }
      throw error;
    }
    const parsed = parseGkg(unzipFirstEntry(zip).toString("utf8"), context.config.feed);
    items.push(...parsed.items);
    if (parsed.keptRows.length > 0) {
      payloads.push({
        url,
        status: 200,
        contentType: "text/tab-separated-values; charset=utf-8",
        body: Buffer.from(parsed.keptRows.join("\n"), "utf8"),
      });
    }
  }
  return { payloads, items, notModified: false };
};
