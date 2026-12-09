// Home: the plain list of events (TASKS.md T7.1, T7.2). No login and no personal view in v1.
import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { connection } from "next/server";
import { Suspense } from "react";
import { EventList } from "@/components/events/event-list";
import { EventListSkeleton } from "@/components/events/event-list-skeleton";
import { EVENT_PAGE_SIZE, eventQueries } from "@/lib/queries/events";
import { listEvents } from "@/lib/server/events";

export default function HomePage() {
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Events</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
          News and official publications from public sources, grouped into events. The newest event
          is first. Each event shows its evidence status and its sources. GRIDEYE shows the title,
          the link and the outlet of an article, not its text.
        </p>
      </header>
      {/* The shell above is static. The list reads the database for each request and streams in. */}
      <Suspense fallback={<EventListSkeleton />}>
        <EventsSection />
      </Suspense>
    </div>
  );
}

async function EventsSection() {
  // The list is live data: render it for each request, not at build time.
  await connection();
  const queryClient = new QueryClient();
  // The same key as the client component, with a direct database read. A failed read leaves the cache
  // empty: the client component then asks the API and shows the error state.
  await queryClient.prefetchInfiniteQuery({
    ...eventQueries.list(),
    queryFn: () => listEvents({ limit: EVENT_PAGE_SIZE }),
  });
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <EventList />
    </HydrationBoundary>
  );
}
