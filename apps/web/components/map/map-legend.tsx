"use client";

// The legend of the event pins, in the top right corner of the map. It also holds the states of the
// pin data (loading, empty, error), and it says how many active events have no point: the map does
// not show them, and the event list does.
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { plural } from "@/lib/format";
import { cn } from "@/lib/utils";

function Key({ className, children }: { className: string; children: string }) {
  return (
    <li className="flex items-center gap-2">
      <span aria-hidden="true" className={cn("size-3 shrink-0 rounded-full", className)} />
      {children}
    </li>
  );
}

export function MapLegend({
  status,
  placed,
  unplaced,
  onRetry,
}: {
  status: "pending" | "error" | "success";
  /** Active events with a pin. */
  placed: number;
  /** Active events with no point. */
  unplaced: number;
  onRetry: () => void;
}) {
  const eventList = (
    <Link
      href="/events"
      className="underline decoration-primary-border underline-offset-[3px] transition-colors duration-150 hover:text-primary hover:decoration-primary"
    >
      event list
    </Link>
  );

  let line;
  if (status === "pending") line = <>The events load.</>;
  else if (status === "error") {
    line = (
      <>
        The events are not available now.{" "}
        <Button variant="link" size="xs" className="h-auto px-0" onClick={onRetry}>
          Try again
        </Button>
      </>
    );
  } else if (placed === 0 && unplaced === 0) line = <>No event to act on now.</>;
  else {
    line = (
      <>
        <span className="font-semibold">{plural(placed, "event", "events")}</span> on the map
        {unplaced > 0 ? (
          <span className="text-muted-foreground">
            {" "}
            · {plural(unplaced, "has", "have")} no place, see the {eventList}
          </span>
        ) : null}
      </>
    );
  }

  return (
    <aside
      aria-label="Event pins"
      className="absolute top-3 right-3 z-10 w-68 rounded-xl border bg-card px-3.5 py-3 text-[0.8125rem] leading-5 text-card-foreground shadow-sm max-md:w-auto max-md:max-w-[calc(100%-1.5rem)]"
    >
      <p aria-live="polite" className="text-pretty">
        {line}
      </p>
      {/* One row for the colour (the action level), one row for the fill (the precision). */}
      <ul className="mt-2 grid grid-cols-[auto_auto] justify-start gap-x-4 gap-y-1 text-xs leading-5 text-foreground-soft">
        <Key className="border-2 border-card bg-critical">Act now</Key>
        <Key className="border-2 border-card bg-primary">Prepare</Key>
        <Key className="border-2 border-card bg-foreground-soft">Place or site</Key>
        <Key className="border-[3px] border-foreground-soft bg-card">Region or country</Key>
      </ul>
      <p className="mt-2 text-xs leading-4 text-pretty text-muted-foreground max-md:hidden">
        Claude sets each point from the place names in the reports. A number is the count of events
        at one point.
      </p>
    </aside>
  );
}
