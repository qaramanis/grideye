// Fetch helper of the ingest stage (CLAUDE.md §8, TASKS.md T1.2): a time limit, retries with backoff and
// jitter, `Retry-After`, a clear User-Agent, and conditional requests (ETag / If-Modified-Since).
// It never tries to get past HTTP 401, 403 or bot protection: these answers fail at once.
import { FETCH } from "../config";

export type FetchFailure = "network" | "timeout" | "http" | "rate_limited" | "too_large" | "robots";

export class FetchError extends Error {
  override readonly name = "FetchError";
  readonly kind: FetchFailure;
  readonly status: number | undefined;
  /** From `Retry-After`, when the server gave one. */
  readonly retryAfterMs: number | undefined;

  constructor(
    kind: FetchFailure,
    message: string,
    options: { status?: number; retryAfterMs?: number; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.kind = kind;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export interface HttpCacheEntry {
  etag?: string;
  lastModified?: string;
}

export interface FetchOptions {
  userAgent: string;
  accept?: string;
  method?: "GET" | "POST";
  body?: string;
  contentType?: string;
  /** Validators of the last answer. The server answers HTTP 304 when the content did not change. */
  conditional?: HttpCacheEntry | null;
  timeoutMs?: number;
  retries?: number;
  backoffMs?: number;
  maxRetryAfterMs?: number;
  maxBodyBytes?: number;
  /** For tests. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export interface FetchResult {
  status: number;
  /** The URL after redirects. */
  url: string;
  /** true: HTTP 304. `body` is empty. */
  notModified: boolean;
  body: Buffer;
  contentType: string | null;
  /** Validators for the next request, when the server gave them. */
  cache: HttpCacheEntry | null;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `Retry-After` as milliseconds: the header holds seconds or an HTTP date. */
export function parseRetryAfter(
  header: string | null,
  now: number = Date.now(),
): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

async function readBody(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new FetchError("too_large", `The body is larger than ${maxBytes} bytes.`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > maxBytes) {
    throw new FetchError("too_large", `The body is larger than ${maxBytes} bytes.`);
  }
  return buffer;
}

/**
 * Fetches one URL. Throws a FetchError when the last try fails. An HTTP 304 is a success with
 * `notModified: true`.
 */
export async function politeFetch(url: string, options: FetchOptions): Promise<FetchResult> {
  const fetchFn = options.fetch ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const timeoutMs = options.timeoutMs ?? FETCH.timeoutMs;
  const retries = options.retries ?? FETCH.retries;
  const backoffMs = options.backoffMs ?? FETCH.backoffMs;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? FETCH.maxRetryAfterMs;
  const maxBodyBytes = options.maxBodyBytes ?? FETCH.maxBodyBytes;

  const headers: Record<string, string> = {
    "user-agent": options.userAgent,
    accept: options.accept ?? "*/*",
  };
  if (options.contentType) headers["content-type"] = options.contentType;
  if (options.conditional?.etag) headers["if-none-match"] = options.conditional.etag;
  if (options.conditional?.lastModified) {
    headers["if-modified-since"] = options.conditional.lastModified;
  }

  let lastError: FetchError | undefined;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0) {
      // Exponential backoff with full jitter; a `Retry-After` from the server is the lower limit.
      const backoff = backoffMs * 2 ** (attempt - 1) * (0.5 + random() / 2);
      await sleep(Math.max(backoff, lastError?.retryAfterMs ?? 0));
    }
    let response: Response;
    try {
      response = await fetchFn(url, {
        method: options.method ?? "GET",
        headers,
        body: options.body,
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      lastError = new FetchError(
        timedOut ? "timeout" : "network",
        timedOut ? `No answer in ${timeoutMs} ms.` : "The request failed.",
        { cause: error },
      );
      continue;
    }

    if (response.status === 304) {
      return {
        status: 304,
        url: response.url || url,
        notModified: true,
        body: Buffer.alloc(0),
        contentType: null,
        cache: options.conditional ?? null,
      };
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
      lastError = new FetchError(
        response.status === 429 ? "rate_limited" : "http",
        `HTTP ${response.status}`,
        { status: response.status, retryAfterMs },
      );
      const waitsTooLong = retryAfterMs !== undefined && retryAfterMs > maxRetryAfterMs;
      if (!isRetryableStatus(response.status) || waitsTooLong) throw lastError;
      continue;
    }

    const body = await readBody(response, maxBodyBytes);
    const etag = response.headers.get("etag") ?? undefined;
    const lastModified = response.headers.get("last-modified") ?? undefined;
    return {
      status: response.status,
      url: response.url || url,
      notModified: false,
      body,
      contentType: response.headers.get("content-type"),
      cache: etag || lastModified ? { etag, lastModified } : null,
    };
  }
  throw lastError ?? new FetchError("network", "The request failed.");
}
