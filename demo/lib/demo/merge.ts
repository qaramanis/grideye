// The items of the fired demo triggers (triggers.ts) in the views: each view adds them to the snapshot
// data when it renders. A trigger item goes first: it is the newest item, and an event of a trigger is at
// the level "act now".
import type {
  EmergencyAlert,
  EventListItem,
  WeatherMapItem,
} from "@grideye/shared";
import type { EventFilters } from "@/lib/queries/events";
import { type MapEventItem, TRIGGERS, type Trigger, triggerMarkId } from "./triggers";

export function triggerMapEvents(fired: readonly Trigger[]): MapEventItem[] {
  return fired.flatMap((trigger) => (trigger.kind === "event" ? [trigger.event] : []));
}

/** The events of the map, with the events of the fired triggers first. */
export function withTriggerMapEvents(
  items: readonly MapEventItem[],
  fired: readonly Trigger[],
): MapEventItem[] {
  const added = triggerMapEvents(fired).reverse();
  return added.length === 0 ? [...items] : [...added, ...items];
}

/** The weather forecast items of the map, with the items of the fired triggers first. */
export function withTriggerWeather(
  items: readonly WeatherMapItem[],
  fired: readonly Trigger[],
): WeatherMapItem[] {
  const added = fired.flatMap((trigger) => (trigger.kind === "weather" ? [trigger.item] : []));
  return added.length === 0 ? [...items] : [...added.reverse(), ...items];
}

/** The Emergency alerts, with the alerts of the fired triggers first (the newest first). */
export function withTriggerAlerts(
  items: readonly EmergencyAlert[],
  fired: readonly Trigger[],
): EmergencyAlert[] {
  const added = fired.flatMap((trigger) =>
    trigger.kind === "event" && trigger.alert ? [trigger.alert] : [],
  );
  return [...added.reverse(), ...items];
}

/**
 * The events of the fired triggers that the event list shows with these filters. They are active, so
 * both views show them. The map point is not a part of a list item.
 */
export function triggerListEvents(
  fired: readonly Trigger[],
  filters: EventFilters,
): EventListItem[] {
  return triggerMapEvents(fired)
    .reverse()
    .filter(
      (event) =>
        (!filters.category || event.categories.includes(filters.category)) &&
        (!filters.kind || event.kind === filters.kind) &&
        (!filters.country || event.country === filters.country) &&
        // A trigger event has no confidence: a confidence filter leaves it out.
        !filters.minConfidence,
    )
    .map((event) => {
      // The list item has no point: the map has it.
      const item: Partial<MapEventItem> = { ...event };
      delete item.point;
      return item as EventListItem;
    });
}

/** The events of the fired triggers at the level "act now", for the top bar. */
export function triggerActNowCount(fired: readonly Trigger[]): number {
  return triggerMapEvents(fired).filter((event) => event.relevance === 3).length;
}

/** True when the mark (an event or a weather forecast item) belongs to a trigger that is off. */
export function isTriggerMarkOff(markId: string, fired: readonly Trigger[]): boolean {
  const trigger = Object.values(TRIGGERS).find((t) => triggerMarkId(t) === markId);
  return trigger !== undefined && !fired.some((t) => t.id === trigger.id);
}
