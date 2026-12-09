// Query options of the event list. The server component and the client component use the same key; the
// server replaces `queryFn` with a direct database read (Next.js guide "TanStack Query").
// This module has no server-only and no client-only import.
import {
  type EventListResponse,
  eventListResponseSchema,
  type EvidenceStatus,
  type RiskCategory,
} from "@grideye/shared";
import { infiniteQueryOptions } from "@tanstack/react-query";
import { queryKeys } from "./keys";

export interface EventFilters {
  category?: RiskCategory;
  evidence?: EvidenceStatus;
}

export const EVENT_PAGE_SIZE = 30;

async function fetchEvents(
  filters: EventFilters,
  cursor: string | null,
  signal: AbortSignal,
): Promise<EventListResponse> {
  const params = new URLSearchParams({ limit: String(EVENT_PAGE_SIZE) });
  if (cursor) params.set("cursor", cursor);
  if (filters.category) params.set("category", filters.category);
  if (filters.evidence) params.set("evidence", filters.evidence);
  const response = await fetch(`/api/events?${params.toString()}`, { signal });
  if (!response.ok) throw new Error(`The event list answered HTTP ${response.status}.`);
  return eventListResponseSchema.parse(await response.json());
}

export const eventQueries = {
  list: (filters: EventFilters = {}) =>
    infiniteQueryOptions({
      queryKey: queryKeys.events.list(filters),
      queryFn: ({ pageParam, signal }) => fetchEvents(filters, pageParam, signal),
      initialPageParam: null as string | null,
      getNextPageParam: (lastPage) => lastPage.nextCursor,
      // The data from the server render stays fresh for this time, so the browser does not ask again
      // immediately.
      staleTime: 30_000,
    }),
};
