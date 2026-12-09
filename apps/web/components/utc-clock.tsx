"use client";

// The UTC clock of the top bar (the bloom.ai pattern). It shows the minute, in the same format as the
// event times. useSyncExternalStore reads the clock: the server render has no time, so the server
// render and the browser render agree, and the clock renders again only when the minute changes.
import { cn } from "cn";
import { useSyncExternalStore } from "react";
import { formatUtc } from "@/lib/format";

function subscribe(onTick: () => void) {
  const id = window.setInterval(onTick, 1000);
  return () => window.clearInterval(id);
}

function currentMinute(): number {
  return Math.floor(Date.now() / 60_000);
}

export function UtcClock({ className }: { className?: string }) {
  const minute = useSyncExternalStore(subscribe, currentMinute, () => null);
  if (minute === null) return null;

  const iso = new Date(minute * 60_000).toISOString();
  return (
    <time
      dateTime={iso}
      className={cn(
        "font-mono text-xs tracking-wide text-muted-foreground tabular-nums",
        className,
      )}
    >
      <span className="sr-only">Current time: </span>
      {formatUtc(iso)}
    </time>
  );
}
