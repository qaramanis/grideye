// The Scenario Builder (TASKS.md T7.14), designed again from zero on 2026-12-10 (user request). It starts
// with the title "Create your own scenarios" and one text box in the centre of the page; the first message
// moves the box to the bottom left and the page becomes a chat with Claude (`scenario-chat-v2`), with the
// generated scenario in a column at the right. Claude creates and changes the scenario, and the engine
// calculates each version at once. The page says one time that each result is model output. It is in the
// route group `(focus)`: no padding and no footer.
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { STUDIO_CHAT_COLUMN, STUDIO_ROOT, STUDIO_ROW } from "@/components/scenario-builder/layout";
import { ScenarioStudio } from "@/components/scenario-builder/scenario-studio";
import { Skeleton } from "@/components/ui/skeleton";
import { scenarioChatEnabled } from "@/lib/server/scenario-chat";

export const metadata: Metadata = { title: "Scenario Builder" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function ScenarioBuilderPage({ searchParams }: { searchParams: SearchParams }) {
  // The chat reads the address (`?event=<id>`) and the server settings.
  return (
    <Suspense fallback={<StudioSkeleton />}>
      <Studio searchParams={searchParams} />
    </Suspense>
  );
}

async function Studio({ searchParams }: { searchParams: SearchParams }) {
  // The key is a setting of the running server, not of the build.
  await connection();
  const value = (await searchParams).event;
  const eventId = typeof value === "string" && UUID.test(value) ? value : null;
  return <ScenarioStudio enabled={scenarioChatEnabled()} initialEventId={eventId} />;
}

/** The start of `scenario-studio.tsx` (title and box in the same places), while the page loads. */
function StudioSkeleton() {
  return (
    <div className={STUDIO_ROOT} aria-busy="true">
      <span className="sr-only">The scenario builder loads.</span>
      <div className={STUDIO_ROW}>
        <div className={STUDIO_CHAT_COLUMN}>
          <div aria-hidden="true" className="flex-1" />
          <div className="relative">
            <h1 className="absolute inset-x-0 bottom-full mb-6 text-center text-[1.75rem] leading-tight font-semibold tracking-[-0.022em] text-balance">
              Create your own scenarios
            </h1>
            <Skeleton className="h-[3.125rem] w-full rounded-xl" />
          </div>
          <div aria-hidden="true" className="flex-[1.2]" />
        </div>
      </div>
    </div>
  );
}
