// The central query-key factory (CLAUDE.md §10, the bloom.ai pattern). Every TanStack Query key of the
// app comes from here, so that one place knows what to invalidate.
import type { EventFilters } from "./events";

export const queryKeys = {
  events: {
    all: ["events"] as const,
    lists: () => [...queryKeys.events.all, "list"] as const,
    list: (filters: EventFilters) =>
      [
        ...queryKeys.events.lists(),
        {
          category: filters.category ?? null,
          minConfidence: filters.minConfidence ?? null,
          view: filters.view ?? "important",
        },
      ] as const,
    /** The active events with a point, for the pins of the map. */
    map: () => [...queryKeys.events.all, "map"] as const,
  },
  scenarios: {
    all: ["scenarios"] as const,
    /** The list of the stored scenario runs. */
    runs: () => [...queryKeys.scenarios.all, "runs"] as const,
    /** One stored run with its result. A stored run does not change. */
    run: (runId: string) => [...queryKeys.scenarios.all, "run", runId] as const,
    /** The scenario picker of the live map. It is under `runs`, so a new run refreshes it too. */
    mapList: () => [...queryKeys.scenarios.runs(), "map"] as const,
    /** The saved runs that match a search text (the start of the Scenario Builder). Under `runs`. */
    search: (q: string, limit: number) =>
      [...queryKeys.scenarios.runs(), "search", { q, limit }] as const,
    /** One run for the live map, with its story. */
    map: (runId: string) => [...queryKeys.scenarios.all, "map", runId] as const,
  },
} as const;
