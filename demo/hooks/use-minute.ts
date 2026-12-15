"use client";

import { SNAPSHOT_TIME_MS } from "@/lib/demo/snapshot-info";

const SNAPSHOT_MINUTE = Math.floor(SNAPSHOT_TIME_MS / 60_000);

/**
 * The demo clock (demo/README.md): the minute of the snapshot, in minutes since 1970. It does not move,
 * so every age in the views ("4 h ago") is the age at the time of the snapshot, and the data never looks
 * older or newer than it was. The same value on the server and in the browser.
 */
export function useMinute(): number | null {
  return SNAPSHOT_MINUTE;
}
