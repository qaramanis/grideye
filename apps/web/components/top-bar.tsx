"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, Suspense, useState } from "react";
import { Logo } from "@/components/logo";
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
  const items = ["Elia Group", ...segments.map(segmentLabel)];

  return (
    <nav aria-label="Breadcrumb" className="hidden md:block">
      <ol className="flex items-center gap-1.5 text-xs">
        {items.map((label, index) => {
          const last = index === items.length - 1;
          const enters = enterFrom !== null && index >= enterFrom;
          return (
            <Fragment key={index}>
              {index > 0 ? (
                <li aria-hidden="true">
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
                className={`${
                  last && index > 0
                    ? "font-semibold text-foreground"
                    : "font-medium text-sidebar-muted-foreground"
                } ${enters ? CRUMB_ENTER : ""}`}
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

function LiveStatusPill() {
  const { simStage, scenario } = useSimulation();
  // The scenario can still load while a stage is on (TASKS.md T7.15).
  const name = scenario?.shortTitle ?? "Scenario";

  const config =
    simStage === 3
      ? {
          dot: "bg-critical",
          pill: "border-critical-border bg-critical-subtle text-critical",
          label: `${name} · Act Now`,
          pulse: true,
        }
      : simStage === 2
        ? {
            dot: "bg-warning",
            pill: "border-warning-border bg-warning-subtle text-warning",
            label: `${name} · Alert`,
            pulse: true,
          }
        : simStage === 1
          ? {
              dot: "bg-primary",
              pill: "border-primary-border bg-primary-subtle text-primary",
              label: `${name} · Watch`,
              pulse: false,
            }
          : simStage === 4
            ? {
                dot: "bg-balanced",
                pill: "border-balanced-border bg-balanced-subtle text-balanced",
                label: `${name} · Action set`,
                pulse: false,
              }
            : {
                dot: "bg-balanced",
                pill: "border-balanced-border bg-balanced-subtle text-balanced",
                label: "Operational",
                pulse: false,
              };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${config.pill}`}
    >
      <span className="relative flex size-2">
        {config.pulse ? (
          <span className={`absolute inset-0 rounded-full animate-ping ${config.dot}`} />
        ) : null}
        <span className={`relative size-2 rounded-full ${config.dot}`} />
      </span>
      {config.label}
    </span>
  );
}

const SCOPE_CHIP =
  "rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-foreground-soft";

export function TopBar() {
  return (
    <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-3 border-b border-sidebar-border bg-sidebar px-4 text-sidebar-foreground">
      <Link
        href="/monitoring/live-grid-map"
        className="rounded-md px-1 text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring md:hidden"
      >
        <Logo />
      </Link>

      <SidebarTrigger className="ml-auto text-foreground-soft hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-expanded:bg-sidebar-accent focus-visible:border-transparent focus-visible:ring-2 focus-visible:ring-sidebar-ring md:ml-0" />

      <span className="hidden h-4 w-px bg-sidebar-border md:block" />

      <Suspense fallback={null}>
        <TopBarBreadcrumb />
      </Suspense>

      <div className="ml-auto hidden items-center gap-2.5 md:flex">
        <LiveStatusPill />
        <span className="h-4 w-px bg-sidebar-border" />
        <span title="Elia: Belgian transmission system operator" className={SCOPE_CHIP}>
          Elia · BE
        </span>
        <span title="50Hertz: North-East Germany TSO" className={SCOPE_CHIP}>
          50Hertz · DE
        </span>
        <span className="h-4 w-px bg-sidebar-border" />
        <UtcClock className="font-mono text-[11px] tabular-nums text-sidebar-muted-foreground" />
      </div>
    </header>
  );
}
