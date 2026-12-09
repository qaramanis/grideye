// The pins of the map: the events at the same point share one pin, so that no pin hides another one.
// Many reports give only a town or a country, and the seat of an authority (Brussels for the European
// Commission) holds many events.
import type { EventPoint, MapEvent } from "@grideye/shared";
import { actionGroupOf } from "@/components/events/action-level";

export interface PinGroup {
  /** The point, rounded to 3 decimals (about 100 m). */
  key: string;
  latitude: number;
  longitude: number;
  /** The events at this point, in the order of the event list: "Act now" first, then the newest. */
  events: MapEvent[];
  /** The highest action level of the events: it gives the colour of the pin. */
  level: "act_now" | "prepare";
  /** true: each point is the centre of a region or a country, not a place or a site. */
  approximate: boolean;
}

const APPROXIMATE: ReadonlySet<EventPoint["precision"]> = new Set(["region", "country"]);

export function groupByPoint(events: readonly MapEvent[]): PinGroup[] {
  const groups = new Map<string, PinGroup>();
  for (const item of events) {
    const { latitude, longitude, precision } = item.point;
    const key = `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
    const actNow = actionGroupOf(item.status, item.relevance) === "act_now";
    const group = groups.get(key);
    if (group) {
      group.events.push(item);
      if (actNow) group.level = "act_now";
      if (!APPROXIMATE.has(precision)) group.approximate = false;
    } else {
      groups.set(key, {
        key,
        latitude,
        longitude,
        events: [item],
        level: actNow ? "act_now" : "prepare",
        approximate: APPROXIMATE.has(precision),
      });
    }
  }
  // The pins of "Act now" come last in the page, so they are drawn above the others.
  return [...groups.values()].sort(
    (a, b) => Number(a.level === "act_now") - Number(b.level === "act_now"),
  );
}

/** What the point of an event stands for, for the panel and the label of the pin. */
export function describePoint(point: EventPoint): string {
  if (point.basis === "actor_seat") {
    return "The reports give no place: the pin is at the seat of the authority or company that acted.";
  }
  switch (point.precision) {
    case "exact":
      return "The pin is on the site that the reports name.";
    case "street":
      return "The pin is on the street that the reports name.";
    case "city":
      return "The reports name the town: the pin is at its centre.";
    case "region":
      return "The reports name only the region: the pin is at its centre.";
    case "country":
      return "The reports name only the country: the pin is at its centre.";
  }
}
