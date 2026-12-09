// robots.txt check with a cache (CLAUDE.md §8, TASKS.md T1.2). The rules follow RFC 9309:
// no file (HTTP 4xx) permits all paths, and a server error (HTTP 5xx) or no answer permits none.
import robotsParser from "robots-parser";
import { FETCH } from "../config";
import { FetchError, politeFetch } from "./http";

/** Key-value store with a time limit. The worker uses Redis; the tests use a Map. */
export interface KeyValueCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

export interface RobotsDecision {
  allowed: boolean;
  /** Seconds between two requests that the site asks for, when it gives a value. */
  crawlDelaySeconds: number | null;
  reason: string;
}

type CachedRobots =
  { state: "rules"; body: string } | { state: "allow_all" } | { state: "deny_all" };

/** The product token of a User-Agent: the text before the first `/` or space. */
export function productToken(userAgent: string): string {
  return userAgent.split(/[/\s]/, 1)[0] ?? userAgent;
}

export function decideFromRobotsTxt(
  robotsUrl: string,
  body: string,
  targetUrl: string,
  userAgent: string,
): RobotsDecision {
  const robots = robotsParser(robotsUrl, body);
  const token = productToken(userAgent);
  // `undefined`: the URL is not on the host of this robots.txt, so the file says nothing about it.
  const allowed = robots.isAllowed(targetUrl, token) ?? true;
  const delay = robots.getCrawlDelay(token);
  return {
    allowed,
    crawlDelaySeconds: typeof delay === "number" && Number.isFinite(delay) ? delay : null,
    reason: allowed ? "robots.txt permits the path" : "robots.txt disallows the path",
  };
}

export async function checkRobots(
  targetUrl: string,
  options: { userAgent: string; cache: KeyValueCache; fetch?: typeof fetch },
): Promise<RobotsDecision> {
  const origin = new URL(targetUrl).origin;
  const robotsUrl = `${origin}/robots.txt`;
  const cacheKey = `robots:${origin}`;

  let cached: CachedRobots | null = null;
  const stored = await options.cache.get(cacheKey);
  if (stored) cached = JSON.parse(stored) as CachedRobots;

  if (!cached) {
    try {
      const result = await politeFetch(robotsUrl, {
        userAgent: options.userAgent,
        accept: "text/plain, */*;q=0.5",
        retries: 1,
        maxBodyBytes: 512 * 1024,
        fetch: options.fetch,
      });
      cached = { state: "rules", body: result.body.toString("utf8") };
    } catch (error) {
      const status = error instanceof FetchError ? error.status : undefined;
      cached =
        status !== undefined && status >= 400 && status < 500
          ? { state: "allow_all" }
          : { state: "deny_all" };
    }
    // A failed fetch is tried again sooner than a good answer.
    const ttl = cached.state === "deny_all" ? 15 * 60 : FETCH.robotsCacheSeconds;
    await options.cache.set(cacheKey, JSON.stringify(cached), ttl);
  }

  if (cached.state === "allow_all") {
    return { allowed: true, crawlDelaySeconds: null, reason: "the site has no robots.txt" };
  }
  if (cached.state === "deny_all") {
    return { allowed: false, crawlDelaySeconds: null, reason: "robots.txt could not be read" };
  }
  return decideFromRobotsTxt(robotsUrl, cached.body, targetUrl, options.userAgent);
}
