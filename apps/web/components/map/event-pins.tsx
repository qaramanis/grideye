"use client";

// The event pins of the map (TASKS.md T7.8), as in the map of the bloom.ai project: one round pin for
// each point. The pins are DOM markers, so they use the colour tokens of globals.css and they are
// buttons that a keyboard can reach.
// - Colour: the action level, as in the event list (critical is "Act now", blue is "Prepare").
// - Fill: a solid pin is a named place or site. A ring is only the centre of a region or a country,
//   so the map does not show a centre as a known site (an honest precision display).
// - A number: the events at this point.
import { Marker } from "react-map-gl/maplibre";
import { ACTION_GROUPS } from "@/components/events/action-level";
import { formatPlace } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PinGroup } from "./event-groups";

const COLOURS = {
  act_now: { solid: "bg-critical text-critical-foreground", ring: "border-critical text-critical" },
  prepare: { solid: "bg-primary text-primary-foreground", ring: "border-primary text-primary" },
} as const;

/** The text of the pin for a screen reader: the action level, the headline or the count, and the place. */
function pinLabel(group: PinGroup): string {
  const [first] = group.events;
  const point = first?.point;
  const place = point
    ? point.basis === "actor_seat"
      ? `${point.name ?? "the seat of the actor"} (seat of the actor)`
      : formatPlace(point.name, first.country)
    : "";
  if (group.events.length === 1 && first) {
    return `${ACTION_GROUPS[group.level].label}: ${first.headline ?? first.title}. ${place}`;
  }
  return `${group.events.length} events, ${ACTION_GROUPS[group.level].label} the highest. ${place}`;
}

export function EventPins({
  groups,
  selectedKey,
  onSelect,
}: {
  groups: readonly PinGroup[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  return groups.map((group) => {
    const selected = group.key === selectedKey;
    const count = group.events.length;
    const colour = COLOURS[group.level];
    return (
      <Marker
        key={group.key}
        longitude={group.longitude}
        latitude={group.latitude}
        anchor="center"
        // The selected pin is above all others.
        style={{ zIndex: selected ? 2 : group.level === "act_now" ? 1 : 0 }}
        onClick={(event) => {
          // The click is on the pin, not on the map: the map does not close the panel.
          event.originalEvent.stopPropagation();
          onSelect(group.key);
        }}
      >
        <button
          type="button"
          data-pin={group.key}
          aria-label={pinLabel(group)}
          aria-pressed={selected}
          className={cn(
            "relative grid cursor-pointer place-items-center rounded-full border-2 border-card text-[0.6875rem] leading-none font-semibold tabular-nums transition-transform duration-150 ease-out-strong outline-none hover:scale-115 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
            // A larger area for a finger than the pin that the eye sees.
            "before:absolute before:-inset-2 before:rounded-full before:content-['']",
            count > 1 ? "size-6" : "size-4",
            group.approximate ? cn("border-[3px] bg-card", colour.ring) : colour.solid,
            selected && "scale-125 ring-2 ring-foreground hover:scale-125",
          )}
        >
          {count > 1 ? count : null}
        </button>
      </Marker>
    );
  });
}
