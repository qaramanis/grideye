// The Scenario Builder (TASKS.md T7.14): it starts with a text box and the saved scenarios (user request,
// 2026-12-10). A message opens a chat with Claude that drafts what-if scenarios on the grid with the
// engine rules, and an engine result next to it, as in the scenario builder of the troullos app. Each result is model output: the page says so one time, and each result has the label.
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ScenarioStudio } from "@/components/scenario-builder/scenario-studio";
import { Skeleton } from "@/components/ui/skeleton";
import { scenarioChatEnabled } from "@/lib/server/scenario-chat";

export const metadata: Metadata = { title: "Scenario Builder" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function ScenarioBuilderPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div>
      <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.022em]">
        Scenario Builder
      </h1>
      <p className="mt-2 max-w-[72ch] text-base leading-normal text-pretty text-foreground-soft">
        Describe a what-if in plain words, or open a saved scenario. Claude drafts the scenario and
        chooses its inputs; the engine calculates the load flow, the cost for Elia and the actions.
        Each result is model output for screening, not a forecast and not a measurement.
      </p>
      {/* The title is static. The chat reads the address (`?event=<id>`) and the server settings. */}
      <Suspense fallback={<StudioSkeleton />}>
        <Studio searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Studio({ searchParams }: { searchParams: SearchParams }) {
  // The key is a setting of the running server, not of the build.
  await connection();
  const value = (await searchParams).event;
  const eventId = typeof value === "string" && UUID.test(value) ? value : null;
  return <ScenarioStudio enabled={scenarioChatEnabled()} initialEventId={eventId} />;
}

function StudioSkeleton() {
  return (
    <div className="mt-8 max-w-3xl" aria-busy="true">
      <span className="sr-only">The scenario builder loads.</span>
      <Skeleton className="h-[8.5rem] w-full rounded-xl" />
      <Skeleton className="mx-auto my-10 h-3 w-8" />
      <Skeleton className="h-5 w-40" />
      <Skeleton className="mt-4 h-48 w-full rounded-xl" />
    </div>
  );
}
