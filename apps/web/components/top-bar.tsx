"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, Suspense, useState } from "react";
import { Logo } from "@/components/logo";
import type { SimStage } from "@/components/map/attack-simulation";
import { useSimulation } from "@/components/map/simulation-context";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { UtcClock } from "@/components/utc-clock";

/** One part of the path as a label: `scenario-builder` becomes "Scenario Builder". */
function segmentLabel(segment: string): string {
  return segment
    .split("-")
    .filter((word) => word !== "")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The label of an id in the path, by the part before it: `/operations/scenario-builder/<id>` is a chat. */
const ID_LABELS: Record<string, string> = { "scenario-builder": "Chat" };

/** The label of part `index` of the path: an id gets the label of its page, not the id itself. */
function itemLabel(segments: string[], index: number): string {
  const segment = segments[index] ?? "";
  if (UUID.test(segment)) return ID_LABELS[segments[index - 1] ?? ""] ?? "Details";
  return segmentLabel(segment);
}

/** The index of the first item that is not the same in the two paths. */
function firstChange(before: string[], after: string[]): number {
  let index = 0;
  while (index < before.length && index < after.length && before[index] === after[index]) index++;
  return index;
}

// After a page change, the items that changed come in: a fade and a 4 px rise, 200 ms, with the strong
// ease-out of globals.css. Each later item starts 40 ms after the item before it. The items that did not
// change do not move. With reduced motion, only the fade stays. `starting:` is CSS `@starting-style`:
// it applies only to an element that React puts in the page, so a changed item gets a new key.
const CRUMB_ENTER =
  "transition-[opacity,translate] duration-200 ease-out-strong starting:opacity-0 motion-safe:starting:translate-y-1 motion-reduce:transition-opacity";
const CRUMB_STAGGER_MS = 40;

// The bar is one line. In a narrow bar (below 42rem), "Elia Group" and its chevron go first; after
// that, each item cuts its text with an ellipsis.
const ROOT_NARROW = "hidden @2xl/top-bar:block";

/** "Elia Group", then one item for each part of the path: `/operations/scenarios` gives
 *  Elia Group > Operations > Scenarios. The last item is the current page. */
function TopBarBreadcrumb() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter((s) => s !== "");
  // The path of the last render, and the first item that changed with it (`null` before the first
  // page change, so that nothing moves when the app opens). React: "storing information from
  // previous renders", so no effect is necessary.
  const [shown, setShown] = useState<{ segments: string[]; enterFrom: number | null }>({
    segments,
    enterFrom: null,
  });
  if (shown.segments.join("/") !== segments.join("/")) {
    // Index 0 is "Elia Group", so segment n is item n + 1.
    setShown({ segments, enterFrom: firstChange(shown.segments, segments) + 1 });
  }
  const enterFrom = shown.enterFrom;
  const items = ["Elia Group", ...segments.map((_, index) => itemLabel(segments, index))];

  return (
    <nav aria-label="Breadcrumb" className="hidden min-w-0 md:block">
      <ol className="flex items-center gap-1.5 text-xs whitespace-nowrap">
        {items.map((label, index) => {
          const last = index === items.length - 1;
          const enters = enterFrom !== null && index >= enterFrom;
          return (
            <Fragment key={index}>
              {index > 0 ? (
                <li aria-hidden="true" className={`shrink-0 ${index === 1 ? ROOT_NARROW : ""}`}>
                  <ChevronRight className="size-3.5 text-sidebar-muted-foreground" />
                </li>
              ) : null}
              {/* The key is the path up to this item: a changed item, or an item after it, is a new
                  element and comes in; the chevrons and the items before it stay. */}
              <li
                key={segments.slice(0, index).join("/")}
                aria-current={last && index > 0 ? "page" : undefined}
                style={
                  enters
                    ? { transitionDelay: `${(index - enterFrom) * CRUMB_STAGGER_MS}ms` }
                    : undefined
                }
                className={`min-w-0 truncate ${
                  last && index > 0
                    ? "font-semibold text-foreground"
                    : "font-medium text-sidebar-muted-foreground"
                } ${index === 0 && !last ? ROOT_NARROW : ""} ${enters ? CRUMB_ENTER : ""}`}
              >
                {label}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}

const STAGE_LABEL: Record<Exclude<SimStage, 0>, string> = {
  1: "Watch",
  2: "Alert",
  3: "Act now",
  4: "Action set",
};

/** The simulation that runs on the map (TASKS.md T7.15). A stage is model output, not a state of the
 *  grid: the pill has the violet of model output and starts with "Simulation" (CLAUDE.md §10, §11).
 *  With no simulation there is no pill, because GRIDEYE does not measure the state of the grid. The dot
 *  does not move, so the frame stays still while the map tells the story. */
function SimulationStatus() {
  const { simStage, scenario } = useSimulation();
  if (simStage === 0) return null;
  // The scenario can still load while a stage is on.
  const name = scenario?.shortTitle ?? "Scenario";

  return (
    <span className="inline-flex max-w-80 min-w-0 items-center gap-1.5 rounded-full border border-model-border bg-model-subtle px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-model">
      <span
        aria-hidden="true"
        className={`size-1.5 shrink-0 rounded-full ${simStage === 3 ? "bg-critical" : "bg-model"}`}
      />
      <span className="truncate">
        Simulation
        <span className="hidden @3xl/top-bar:inline"> · {name}</span> · {STAGE_LABEL[simStage]}
      </span>
    </span>
  );
}

// The items of the bar come and go with the width of the bar, not of the window: the bar is a size
// container (`@container/top-bar`), so the open or closed sidebar counts. The breadcrumb cuts its text
// last. Widths: the scenario name and the date from 48rem, the grid scope from 64rem.
export function TopBar() {
  return (
    <header className="@container/top-bar sticky top-0 z-30 flex h-12 shrink-0 items-center gap-3 border-b border-sidebar-border bg-sidebar px-4 text-sidebar-foreground">
      <Link
        href="/monitoring/live-grid-map"
        className="rounded-md px-1 text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring md:hidden"
      >
        <Logo />
      </Link>

      <SidebarTrigger className="ml-auto text-foreground-soft hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-expanded:bg-sidebar-accent focus-visible:border-transparent focus-visible:ring-2 focus-visible:ring-sidebar-ring md:ml-0" />

      <span className="hidden h-4 w-px shrink-0 bg-sidebar-border md:block" />

      <Suspense fallback={null}>
        <TopBarBreadcrumb />
      </Suspense>

      <div className="ml-auto hidden min-w-0 items-center gap-6 md:flex">
        <SimulationStatus />
        <span className="hidden shrink-0 text-xs whitespace-nowrap text-sidebar-muted-foreground @5xl/top-bar:inline">
          <span className="sr-only">Grid scope: </span>Elia BE · 50Hertz DE
        </span>
        <UtcClock
          className="shrink-0 text-sidebar-muted-foreground"
          dayClassName="hidden @3xl/top-bar:inline"
        />
      </div>
    </header>
  );
}
