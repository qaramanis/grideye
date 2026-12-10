// The scenario builder (TASKS.md T7.13): a what-if on the grid, drafted from a request or from an event
// and calculated by the engine. One reading column, as on the page /events (user decision, 2026-12-09).
// Each result is model output: the page says so one time, and each result has the label.
import type { Metadata } from "next";
import { Suspense } from "react";
import { ScenarioBuilder } from "@/components/scenarios/scenario-builder";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Scenarios" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function ScenariosPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="mx-auto w-full max-w-3xl">
      <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.022em]">Scenarios</h1>
      <p className="mt-2 max-w-[68ch] text-base leading-normal text-pretty text-foreground-soft">
        Describe a what-if, or start from an event. GRIDEYE drafts the scenario, and the engine
        calculates its effect on the grid and its cost for Elia. Each result is model output, not a
        forecast.
      </p>
      {/* The title is static. The form reads the address (`?event=<id>`), so it streams in. */}
      <Suspense fallback={<BuilderSkeleton />}>
        <Builder searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Builder({ searchParams }: { searchParams: SearchParams }) {
  const value = (await searchParams).event;
  const eventId = typeof value === "string" && UUID.test(value) ? value : null;
  return <ScenarioBuilder initialEventId={eventId} />;
}

function BuilderSkeleton() {
  return (
    <div className="mt-6 rounded-xl border bg-card px-5 py-5 sm:px-6" aria-busy="true">
      <span className="sr-only">The scenario form loads.</span>
      <Skeleton className="h-4 w-20" />
      <Skeleton className="mt-2 h-20 w-full rounded-lg" />
      <Skeleton className="mt-4 h-4 w-40" />
      <Skeleton className="mt-2 h-9 w-full rounded-lg" />
      <Skeleton className="mt-5 h-8 w-36 rounded-lg" />
    </div>
  );
}
