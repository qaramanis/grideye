// Read model of the event list (TASKS.md T7.2), on the demo snapshot. The server component and
// GET /api/events use the same function, as in apps/web. The snapshot (`events.json`) holds every event
// of the view "all" (no merged event) in the order of the list: the events that need action first
// (relevance 3, then 2), and inside one level the newest first. The filters run in memory. Article text
// is not in the snapshot: an item has only the title, the link, the outlet and our own summary (§8).
import "server-only";
import {
  type EventListItem,
  type EventListQuery,
  type EventListResponse,
  EVENT_KINDS,
  eventListResponseSchema,
  type MapEventsResponse,
  mapEventsResponseSchema,
} from "@grideye/shared";
import { requireSnapshotJson } from "./snapshot";

/** The query has a cursor that this API did not make. */
export class InvalidCursorError extends Error {
  override readonly name = "InvalidCursorError";
}

interface EventsSnapshot {
  items: EventListItem[];
  /** The totals of the view "important" when the snapshot was taken. */
  totals: EventListResponse["totals"];
}

export function readEventsSnapshot(): Promise<EventsSnapshot> {
  return requireSnapshotJson<EventsSnapshot>("events.json");
}

/** The cursor is the id of the last item of the page before. */
export async function listEvents(
  query: Omit<EventListQuery, "view"> & Partial<Pick<EventListQuery, "view">>,
): Promise<EventListResponse> {
  const snapshot = await readEventsSnapshot();
  const view = query.view ?? "important";

  // The gate (`gate-v1`): the default list holds only the active events.
  const inView = snapshot.items.filter((item) => view === "all" || item.status === "active");
  const matches = inView.filter(
    (item) =>
      (!query.evidence || item.evidenceStatus === query.evidence) &&
      // The column is a 4-byte float: 0.6 is stored as 0.60000002. The small margin keeps a value that
      // is equal to the limit (the rule of apps/web).
      (query.minConfidence === undefined ||
        (item.confidence !== null && item.confidence >= query.minConfidence / 100 - 1e-4)) &&
      (!query.category || item.categories.includes(query.category)) &&
      (!query.kind || item.kind === query.kind) &&
      (!query.country || item.country === query.country),
  );

  let start = 0;
  if (query.cursor) {
    const index = matches.findIndex((item) => item.id === query.cursor);
    if (index < 0) throw new InvalidCursorError("the cursor is not valid");
    start = index + 1;
  }
  const page = matches.slice(start, start + query.limit);
  const last = page.at(-1);
  const nextCursor = start + query.limit < matches.length && last ? last.id : null;

  // The values of the filters: the kinds and the countries of the events of the view, with no other
  // filter, so that a filter never offers a value with no event.
  const kinds = new Set(inView.map((item) => item.kind));
  const countries = [...new Set(inView.flatMap((item) => (item.country ? [item.country] : [])))];
  const { totals } = snapshot;

  return eventListResponseSchema.parse({
    items: page,
    nextCursor,
    options: {
      kinds: EVENT_KINDS.filter((kind) => kinds.has(kind)),
      countries: countries.sort(),
    },
    totals: {
      ...totals,
      events:
        view === "important"
          ? totals.activeEvents
          : totals.activeEvents + totals.dismissedEvents + totals.candidateEvents,
    },
  } satisfies EventListResponse);
}

/** The active events with a point, for the dots of the map (TASKS.md T7.8). */
export async function listMapEvents(): Promise<MapEventsResponse> {
  return mapEventsResponseSchema.parse(
    await requireSnapshotJson<MapEventsResponse>("events-map.json"),
  );
}
