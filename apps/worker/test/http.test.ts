// The fetch helper and the robots.txt check with a fake `fetch`: no network (TASKS.md T1.2).
import { describe, expect, it } from "vitest";
import { FetchError, parseRetryAfter, politeFetch } from "../src/ingest/http";
import { checkRobots, type KeyValueCache } from "../src/ingest/robots";

const USER_AGENT = "test-bot/1.0";

/** A fake `fetch` that gives the answers in order and records the requests. */
function fakeFetch(answers: Array<Response | Error>) {
  const requests: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchFn: typeof fetch = async (input, init) => {
    requests.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string> });
    const answer = answers.shift();
    if (!answer) throw new Error("no more answers");
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { fetchFn, requests };
}

const noWait = { sleep: async () => undefined, random: () => 0.5 };

function memoryCache(): KeyValueCache & { keys: () => string[] } {
  const map = new Map<string, string>();
  return {
    get: async (key) => map.get(key) ?? null,
    set: async (key, value) => void map.set(key, value),
    keys: () => [...map.keys()],
  };
}

describe("politeFetch", () => {
  it("sends the User-Agent and tries again after a network error and an HTTP 503", async () => {
    const { fetchFn, requests } = fakeFetch([
      new TypeError("fetch failed"),
      new Response("busy", { status: 503 }),
      new Response("ok", { status: 200, headers: { etag: '"v1"', "content-type": "text/plain" } }),
    ]);
    const result = await politeFetch("https://example.org/feed", {
      userAgent: USER_AGENT,
      fetch: fetchFn,
      ...noWait,
    });
    expect(requests).toHaveLength(3);
    expect(requests[0]?.headers["user-agent"]).toBe(USER_AGENT);
    expect(result.body.toString()).toBe("ok");
    expect(result.cache).toEqual({ etag: '"v1"', lastModified: undefined });
  });

  it("reports HTTP 429 as a rate limit, with the Retry-After time", async () => {
    const { fetchFn, requests } = fakeFetch([
      new Response("slow down", { status: 429, headers: { "retry-after": "120" } }),
    ]);
    const error = await politeFetch("https://example.org/api", {
      userAgent: USER_AGENT,
      fetch: fetchFn,
      ...noWait,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FetchError);
    expect(error).toMatchObject({ kind: "rate_limited", status: 429, retryAfterMs: 120_000 });
    // The wait is longer than the helper accepts: no second request.
    expect(requests).toHaveLength(1);
  });

  it("makes no second request when the caller sets no retries", async () => {
    const { fetchFn, requests } = fakeFetch([new Response("", { status: 429 })]);
    await expect(
      politeFetch("https://example.org/api", { userAgent: USER_AGENT, fetch: fetchFn, retries: 0 }),
    ).rejects.toMatchObject({ kind: "rate_limited" });
    expect(requests).toHaveLength(1);
  });

  it("does not try again after HTTP 403 or 404", async () => {
    for (const status of [403, 404]) {
      const { fetchFn, requests } = fakeFetch([new Response("", { status })]);
      await expect(
        politeFetch("https://example.org/x", { userAgent: USER_AGENT, fetch: fetchFn, ...noWait }),
      ).rejects.toMatchObject({ kind: "http", status });
      expect(requests).toHaveLength(1);
    }
  });

  it("sends the validators of the last answer and reads HTTP 304", async () => {
    const { fetchFn, requests } = fakeFetch([new Response(null, { status: 304 })]);
    const result = await politeFetch("https://example.org/feed", {
      userAgent: USER_AGENT,
      fetch: fetchFn,
      conditional: { etag: '"v1"', lastModified: "Wed, 09 Dec 2026 10:00:00 GMT" },
    });
    expect(requests[0]?.headers["if-none-match"]).toBe('"v1"');
    expect(requests[0]?.headers["if-modified-since"]).toBe("Wed, 09 Dec 2026 10:00:00 GMT");
    expect(result.notModified).toBe(true);
    expect(result.body).toHaveLength(0);
  });

  it("refuses a body that is larger than the limit", async () => {
    const { fetchFn } = fakeFetch([new Response("x".repeat(2000), { status: 200 })]);
    await expect(
      politeFetch("https://example.org/big", {
        userAgent: USER_AGENT,
        fetch: fetchFn,
        maxBodyBytes: 1000,
        retries: 0,
      }),
    ).rejects.toMatchObject({ kind: "too_large" });
  });

  it("reads Retry-After as seconds or as a date", () => {
    expect(parseRetryAfter("5")).toBe(5000);
    expect(parseRetryAfter(null)).toBeUndefined();
    const now = Date.parse("2026-12-09T10:00:00Z");
    expect(parseRetryAfter("Wed, 09 Dec 2026 10:00:30 GMT", now)).toBe(30_000);
  });
});

describe("robots.txt check", () => {
  const robots = (body: string) => new Response(body, { status: 200 });

  it("refuses a path that robots.txt disallows, and reads the file one time", async () => {
    const cache = memoryCache();
    const { fetchFn, requests } = fakeFetch([
      robots("User-agent: *\nDisallow: /private/\nCrawl-delay: 10\n"),
    ]);
    const options = { userAgent: USER_AGENT, cache, fetch: fetchFn };
    const refused = await checkRobots("https://example.org/private/feed.xml", options);
    expect(refused.allowed).toBe(false);
    const allowed = await checkRobots("https://example.org/news/feed.xml", options);
    expect(allowed.allowed).toBe(true);
    expect(allowed.crawlDelaySeconds).toBe(10);
    expect(requests.map((request) => request.url)).toEqual(["https://example.org/robots.txt"]);
    expect(cache.keys()).toEqual(["robots:https://example.org"]);
  });

  it("permits a site with no robots.txt and refuses a site whose file cannot be read", async () => {
    const missing = fakeFetch([new Response("", { status: 404 })]);
    expect(
      (
        await checkRobots("https://a.example/feed", {
          userAgent: USER_AGENT,
          cache: memoryCache(),
          fetch: missing.fetchFn,
        })
      ).allowed,
    ).toBe(true);
    // A bot wall (HTTP 403) on robots.txt is a refusal of clients: it is in the 4xx range, so the
    // file counts as missing. A server error gives no rules: the source does not run.
    const broken = fakeFetch([
      new Response("", { status: 500 }),
      new Response("", { status: 500 }),
    ]);
    expect(
      (
        await checkRobots("https://b.example/feed", {
          userAgent: USER_AGENT,
          cache: memoryCache(),
          fetch: broken.fetchFn,
        })
      ).allowed,
    ).toBe(false);
  });
});
