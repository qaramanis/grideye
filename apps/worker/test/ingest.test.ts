import { describe, expect, it } from "vitest";
import type { RawItem } from "../src/ingest/adapters/types";
import { coolDownMs } from "../src/ingest/rate-limit";
import { prepareItems } from "../src/ingest/run";

const now = new Date("2026-12-09T12:00:00Z");
const item = (url: string, hoursAgo: number | null, title = "A title"): RawItem => ({
  url,
  title,
  lead: null,
  publishedAt: hoursAgo === null ? null : new Date(now.getTime() - hoursAgo * 3600_000),
  language: "en",
  outlet: "Example",
});

describe("prepareItems", () => {
  it("keeps one item for each canonical URL, inside the window, the newest first", () => {
    const { kept, tooOld } = prepareItems(
      [
        item("https://example.org/a?utm_source=x", 5),
        item("https://www.example.org/a/", 4),
        item("https://example.org/b", 1),
        item("https://example.org/old", 30),
        item("https://example.org/no-title", 1, "  "),
        item("ftp://example.org/c", 1),
      ],
      { now, lookbackHours: 24, maxItems: 10 },
    );
    expect(kept.map((entry) => entry.canonicalUrl)).toEqual([
      "https://example.org/b",
      "https://example.org/a",
    ]);
    expect(tooOld).toBe(1);
    expect(kept[0]?.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("stores at most `maxItems` and only a few items with no date", () => {
    const dated = Array.from({ length: 8 }, (_, index) =>
      item(`https://example.org/d${index}`, index),
    );
    expect(prepareItems(dated, { now, lookbackHours: 24, maxItems: 3 }).kept).toHaveLength(3);
    const undated = Array.from({ length: 20 }, (_, index) =>
      item(`https://example.org/u${index}`, null),
    );
    const kept = prepareItems(undated, { now, lookbackHours: 24, maxItems: 100 }).kept;
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(20);
  });
});

describe("rate limit", () => {
  it("makes the pause two times longer for each refusal in a row, up to 15 minutes", () => {
    expect(coolDownMs(60_000, 1)).toBe(60_000);
    expect(coolDownMs(60_000, 2)).toBe(120_000);
    expect(coolDownMs(60_000, 3)).toBe(240_000);
    expect(coolDownMs(60_000, 10)).toBe(15 * 60_000);
  });
});
