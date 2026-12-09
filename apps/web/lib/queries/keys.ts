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
        { category: filters.category ?? null, evidence: filters.evidence ?? null },
      ] as const,
  },
} as const;
