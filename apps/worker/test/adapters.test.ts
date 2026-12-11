// Parser tests with recorded raw payloads (CLAUDE.md §9). The fixtures are parts of real answers of
// 2026-12-09. The GDELT DOC sample is hand-made: the API refused the network that day (HTTP 429).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGdeltUrl, parseGdeltArticles, parseGdeltDate } from "../src/ingest/adapters/gdelt";
import {
  gkgFileUrls,
  keepReason,
  parseGkg,
  parseGkgDate,
  parseLastUpdate,
  unzipFirstEntry,
} from "../src/ingest/adapters/gdelt-gkg";
import { parseListingPage } from "../src/ingest/adapters/html-listing";
import { parseNewsSitemap } from "../src/ingest/adapters/news-sitemap";
import { parseFeedItems, parseLooseDate, repairLink } from "../src/ingest/adapters/rss";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const text = (name: string) => fixture(name).toString("utf8");

describe("rss adapter", () => {
  it("reads the ACER feed: an encoded link and a date that is not RFC 822", () => {
    const items = parseFeedItems(text("acer-news.xml"), {
      outlet: "ACER",
      language: "en",
      baseUrl: "https://www.acer.europa.eu/rss.xml",
    });
    expect(items).toHaveLength(2);
    const [first] = items;
    expect(first?.url).toBe(
      "https://www.acer.europa.eu/news/acer-consult-amendments-electricity-day-ahead-capacity-calculation-methodology-central-europe",
    );
    expect(first?.title).toMatch(/^ACER to consult on amendments/);
    expect(first?.publishedAt?.toISOString()).toBe("2026-12-08T13:29:12.000Z");
    expect(first?.outlet).toBe("ACER");
    expect(first?.language).toBe("en");
    expect(first?.lead).toMatch(/Transmission system operators/);
  });

  it("reads a normal RSS feed (CWaPE) and gives the lead as plain text", () => {
    const items = parseFeedItems(text("cwape-news.xml"), { outlet: "CWaPE", language: "fr" });
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.url).toMatch(/^https:\/\/www\.cwape\.be\//);
      expect(item.title.length).toBeGreaterThan(5);
      expect(item.publishedAt).toBeInstanceOf(Date);
      expect(item.lead ?? "").not.toMatch(/<[a-z]/i);
    }
  });

  it("repairs a link and reads the loose date forms", () => {
    expect(repairLink("https://example.org/a", undefined)).toBe("https://example.org/a");
    expect(
      repairLink("%3Ca%20href%3D%22/news/x%22%3EX%3C/a%3E", "https://www.acer.europa.eu/rss.xml"),
    ).toBe("https://www.acer.europa.eu/news/x");
    expect(parseLooseDate("Tue, 12/08/2026 - 14:29")?.toISOString()).toBe(
      "2026-12-08T14:29:00.000Z",
    );
    expect(parseLooseDate("not a date")).toBeNull();
  });
});

describe("html listing adapter", () => {
  it("reads a page with a known structure (CREG)", () => {
    const items = parseListingPage(
      text("creg-publications.html"),
      "https://www.creg.be/en/publications",
      {
        outlet: "CREG",
        language: "en",
        itemSelector: "article.node--publication",
        linkSelector: "a.link-wrapper",
        titleSelector: "div.teaser-title h3",
        dateSelector: "div.field--name-field-publication-date time",
        leadSelector: "div.field--body",
        maxItems: 40,
      },
    );
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.url).toMatch(/^https:\/\/www\.creg\.be\//);
      expect(item.title.length).toBeGreaterThan(5);
      expect(item.publishedAt).toBeInstanceOf(Date);
      expect(item.outlet).toBe("CREG");
    }
  });
});

describe("news sitemap adapter", () => {
  it("reads the URL, the title, the date and the language", () => {
    const items = parseNewsSitemap(text("brusselstimes-news-sitemap.xml"), {
      outlet: "The Brussels Times",
      language: null,
    });
    expect(items).toHaveLength(3);
    expect(items[0]?.url).toMatch(/^https:\/\/www\.brusselstimes\.com\//);
    expect(items[0]?.title).toBe(
      "Mandatory mobility budget will not take effect at the start of 2027",
    );
    expect(items[0]?.publishedAt?.toISOString()).toBe("2026-12-09T10:22:16.000Z");
    expect(items[0]?.language).toBe("en");
    expect(items[0]?.lead).toBeNull();
  });
});

describe("gdelt DOC adapter", () => {
  it("keeps EN, NL, FR and DE articles and reads the date", () => {
    const items = parseGdeltArticles(text("gdelt-doc-sample.json"));
    expect(items.map((item) => item.language)).toEqual(["en", "de"]);
    expect(items[0]?.outlet).toBe("example.org");
    expect(items[0]?.publishedAt?.toISOString()).toBe("2026-12-09T10:15:00.000Z");
    expect(items[0]?.lead).toBeNull();
  });

  it("reads an empty answer and refuses an answer that is not JSON", () => {
    expect(parseGdeltArticles("{}")).toEqual([]);
    expect(parseGdeltArticles("")).toEqual([]);
    expect(() => parseGdeltArticles("Please limit requests to one every 5 seconds")).toThrow(
      /did not answer with JSON/,
    );
    expect(parseGdeltDate("2026-12-09")).toBeNull();
  });

  it("builds the request with the lookback window", () => {
    const url = new URL(
      buildGdeltUrl("https://api.gdeltproject.org/api/v2/doc/doc", "substation", 24, 400),
    );
    expect(url.searchParams.get("timespan")).toBe("24h");
    expect(url.searchParams.get("maxrecords")).toBe("250");
    expect(url.searchParams.get("format")).toBe("json");
  });
});

describe("gdelt file adapter", () => {
  it("finds the newest file and the files before it", () => {
    const newest = parseLastUpdate(text("gdelt-lastupdate.txt"));
    expect(newest?.toISOString()).toBe("2026-12-09T17:15:00.000Z");
    expect(
      gkgFileUrls(
        "https://data.gdeltproject.org/gdeltv2/lastupdate.txt",
        newest as Date,
        "english",
        2,
      ),
    ).toEqual([
      "https://data.gdeltproject.org/gdeltv2/20261209171500.gkg.csv.zip",
      "https://data.gdeltproject.org/gdeltv2/20261209170000.gkg.csv.zip",
    ]);
    expect(
      gkgFileUrls(
        "https://data.gdeltproject.org/gdeltv2/lastupdate-translation.txt",
        new Date("2026-12-09T00:00:00Z"),
        "translation",
        2,
      )[1],
    ).toBe("https://data.gdeltproject.org/gdeltv2/20261208234500.translation.gkg.csv.zip");
    expect(parseLastUpdate("no file here")).toBeNull();
    expect(parseGkgDate("20261340000000")).toBeNull();
  });

  it("opens the zip archive and keeps only the rows with a grid signal", () => {
    const csv = unzipFirstEntry(fixture("gdelt-gkg-sample.csv.zip")).toString("utf8");
    const parsed = parseGkg(csv, "english");
    expect(parsed.rows).toBe(6);
    const titles = parsed.items.map((item) => item.title);
    expect(titles).toContain("Russia Hits 2 Power Substations Supplying Ukraine Military Industry");
    expect(titles).toContain("Deadly storm rocks Paraguay, massive blackouts in the capital");
    // A company press release and an astronomy article have no grid signal.
    expect(titles.some((title) => /Permanent Corp|exomoons/.test(title))).toBe(false);
    expect(parsed.keptRows).toHaveLength(parsed.items.length);
    const storm = parsed.items.find((item) => item.title.startsWith("Deadly storm"));
    expect(storm?.outlet).toBe("hot96.com");
    expect(storm?.language).toBe("en");
    expect(storm?.publishedAt?.toISOString()).toBe("2026-12-09T17:15:00.000Z");
    expect(storm?.lead).toBeNull();
  });

  it("keeps only NL, FR and DE rows of the translated feed", () => {
    const columns = Array.from({ length: 27 }, () => "");
    columns[1] = "20261209160000";
    columns[2] = "1";
    columns[3] = "example.de";
    columns[4] = "https://example.de/stromausfall";
    columns[26] = "<PAGE_TITLE>Sturm: Stromausfall in Berlin</PAGE_TITLE>";
    const german = [...columns];
    german[25] = "srclc:deu;eng:Moses 2.1.1";
    const spanish = [...columns];
    spanish[4] = "https://example.es/apagon";
    spanish[25] = "srclc:spa;eng:Moses 2.1.1";
    const parsed = parseGkg(`${german.join("\t")}\n${spanish.join("\t")}\n`, "translation");
    expect(parsed.items.map((item) => item.language)).toEqual(["de"]);
  });

  it("refuses data that is not a zip archive", () => {
    expect(() => unzipFirstEntry(Buffer.from("this is not a zip archive at all"))).toThrow(
      /not a zip archive/,
    );
  });

  it("gives the reason why a row stays", () => {
    const none = new Set<string>();
    expect(keepReason("Storm cuts power to thousands of homes", none)).toBe("title_signal");
    expect(keepReason("New substation opens next year", none)).toBe("grid_word");
    // A risk category word in the title, and the grid signal only in the GDELT themes.
    expect(keepReason("Storm damage stops the works", new Set(["WB_510_POWER_TRANSMISSION"]))).toBe(
      "grid_theme",
    );
    expect(keepReason("Storm damage stops the works", none)).toBeNull();
    expect(
      keepReason("Football results of the weekend", new Set(["ECON_ELECTRICALGRID"])),
    ).toBeNull();
    // A security theme with no energy word is not enough (prefilter-v2).
    expect(
      keepReason("Farmers protest brings Brussels to a standstill", new Set(["PROTEST"])),
    ).toBeNull();
  });
});
