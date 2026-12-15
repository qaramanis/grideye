"use client";

// The scenario panel with one data set of fixtures.ts, for the worst-case check of its six dialogs. The
// panel reads the market model from the query cache, so this view has its own query client: it puts the
// fixture in the cache and never asks the API. The switch at the bottom is test chrome, not product UI.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { ScenarioPanel } from "@/components/scenario-builder/scenario-panel";
import { scenarioQueries } from "@/lib/queries/scenarios";
import { cn } from "@/lib/utils";
import { FIXTURES, type FixtureName } from "./fixtures";

const NAMES: { name: FixtureName; label: string }[] = [
  { name: "demo", label: "Demo data" },
  { name: "worst", label: "Worst case" },
  { name: "empty", label: "Empty" },
  { name: "one", label: "One" },
];

function Panel({ name }: { name: FixtureName }) {
  const [client] = useState(() => {
    const fixture = FIXTURES[name]();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY, retry: false } },
    });
    queryClient.setQueryData(
      scenarioQueries.zonal(fixture.scenario.answer.runId).queryKey,
      fixture.zonal,
    );
    return { queryClient, fixture };
  });
  return (
    <QueryClientProvider client={client.queryClient}>
      <ScenarioPanel
        scenario={client.fixture.scenario}
        number={client.fixture.number}
        calculating={null}
        working={false}
      />
    </QueryClientProvider>
  );
}

export function FixtureView({ name }: { name: FixtureName }) {
  return (
    <div className="flex flex-1 justify-end px-4 py-6 pb-24 @container">
      {/* The width of the panel column of the Scenario Builder (layout.ts: 21rem). */}
      <div className="w-full max-w-[21rem]">
        <Panel key={name} name={name} />
      </div>
      <nav
        aria-label="Test data"
        className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 gap-0.5 rounded-full border bg-secondary p-0.5 font-sans text-xs"
      >
        {NAMES.map((item) => (
          <Link
            key={item.name}
            href={`?data=${item.name}`}
            replace
            scroll={false}
            className={cn(
              "rounded-full px-3 py-1",
              item.name === name ? "bg-card text-foreground shadow-xs" : "text-muted-foreground",
            )}
          >
            {item.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
