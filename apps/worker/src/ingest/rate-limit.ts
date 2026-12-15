// Request slots for sources that share a rate limit (CLAUDE.md §4, §8). GDELT permits one request every
// 5 seconds for all queries together. A job that finds the slot taken moves itself to a later time, so
// the other sources go on (TASKS.md T1.4: an HTTP 429 does not stop the other sources).
//
// The requests of one group run one after the other: a slot stays taken while its request is in
// flight, and the gap starts when the request ends. A slow answer must not put two requests in flight.
import type { Redis } from "ioredis";

/** A slot is free again after this time when its job did not release it (a crash). */
const IN_FLIGHT_GUARD_MS = 45_000;
/** Refusals in a row are counted for this time. */
const STRIKE_WINDOW_SECONDS = 30 * 60;
const MAX_COOL_DOWN_MS = 15 * 60_000;

// KEYS[1]: the time (ms) when the next request of the group can start. Returns 0 when the caller got
// the slot, else the milliseconds to wait.
const RESERVE_SCRIPT = `
local nextAt = tonumber(redis.call('GET', KEYS[1]) or '0')
local now = tonumber(ARGV[1])
local guard = tonumber(ARGV[2])
if nextAt <= now then
  redis.call('SET', KEYS[1], now + guard, 'PX', guard * 2)
  return 0
end
return nextAt - now
`;

const slotKey = (group: string) => `ratelimit:${group}:next`;
const strikeKey = (group: string) => `ratelimit:${group}:strikes`;

/** Takes the request slot of a group. Returns 0, or the milliseconds until the slot can be free. */
export async function reserveSlot(
  redis: Redis,
  group: string,
  now: number = Date.now(),
): Promise<number> {
  const wait = await redis.eval(
    RESERVE_SCRIPT,
    1,
    slotKey(group),
    String(now),
    String(IN_FLIGHT_GUARD_MS),
  );
  return Number(wait);
}

/**
 * Gives the slot back when a request ended: the next one starts after the gap.
 * `accepted`: the source answered the request, so the count of refusals in a row starts again.
 */
export async function releaseSlot(
  redis: Redis,
  group: string,
  minGapMs: number,
  accepted: boolean,
  now: number = Date.now(),
): Promise<void> {
  await redis.set(slotKey(group), String(now + minGapMs), "PX", Math.max(minGapMs * 2, 1000));
  if (accepted) await redis.del(strikeKey(group));
}

/** The pause after refusal number `strikes` in a row: the base time, then two times longer each time. */
export function coolDownMs(baseMs: number, strikes: number): number {
  return Math.min(MAX_COOL_DOWN_MS, baseMs * 2 ** Math.max(0, strikes - 1));
}

/**
 * Closes a group after the source refused a request (HTTP 429). Each refusal in a row makes the pause
 * longer. Returns the pause in milliseconds.
 */
export async function penalize(
  redis: Redis,
  group: string,
  baseMs: number,
  now: number = Date.now(),
): Promise<number> {
  const strikes = await redis.incr(strikeKey(group));
  await redis.expire(strikeKey(group), STRIKE_WINDOW_SECONDS);
  const pause = coolDownMs(baseMs, strikes);
  await redis.set(slotKey(group), String(now + pause), "PX", pause * 2);
  return pause;
}
