"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { Logo } from "@/components/logo";
import { useSimulation } from "@/components/map/simulation-context";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { UtcClock } from "@/components/utc-clock";

const PAGE_LABELS: Record<string, { section: string; title: string }> = {
  "/": { section: "Monitoring", title: "Live Grid Map" },
  "/signals": { section: "Monitoring", title: "Signal Stream" },
  "/balancer": { section: "Operations", title: "Grid Balancer" },
  "/sources": { section: "Administration", title: "Media Sources" },
  "/events": { section: "Monitoring", title: "Events" },
};

function TopBarBreadcrumb() {
  const pathname = usePathname();
  const meta = PAGE_LABELS[pathname] ?? { section: "Workspace", title: "Overview" };

  return (
    <div className="hidden items-center gap-1.5 text-xs md:flex">
      <span className="font-medium text-muted-foreground">Elia Group</span>
      <ChevronRight className="size-3.5 text-muted-foreground" />
      <span className="font-medium text-muted-foreground">{meta.section}</span>
      <ChevronRight className="size-3.5 text-muted-foreground" />
      <span className="font-semibold text-foreground">{meta.title}</span>
    </div>
  );
}

function LiveStatusPill() {
  const { simStage, scenario } = useSimulation();

  const config =
    simStage === 3
      ? {
          dot: "bg-critical",
          pill: "border-critical-border bg-critical-subtle text-critical",
          label: `${scenario.shortTitle} · Act Now`,
          pulse: true,
        }
      : simStage === 2
        ? {
            dot: "bg-warning",
            pill: "border-warning-border bg-warning-subtle text-warning",
            label: `${scenario.shortTitle} · Alert`,
            pulse: true,
          }
        : simStage === 1
          ? {
              dot: "bg-primary",
              pill: "border-primary-border bg-primary-subtle text-primary",
              label: `${scenario.shortTitle} · Watch`,
              pulse: false,
            }
          : simStage === 4
            ? {
                dot: "bg-balanced",
                pill: "border-balanced-border bg-balanced-subtle text-balanced",
                label: `${scenario.shortTitle} · Balanced`,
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
        href="/"
        className="rounded-md px-1 text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring md:hidden"
      >
        <Logo />
      </Link>

      <SidebarTrigger className="ml-auto text-foreground-soft hover:bg-muted hover:text-foreground focus-visible:border-transparent focus-visible:ring-2 focus-visible:ring-sidebar-ring md:ml-0" />

      <span className="hidden h-4 w-px bg-border md:block" />

      <Suspense fallback={null}>
        <TopBarBreadcrumb />
      </Suspense>

      <div className="ml-auto hidden items-center gap-2.5 md:flex">
        <LiveStatusPill />
        <span className="h-4 w-px bg-border" />
        <span title="Elia: Belgian transmission system operator" className={SCOPE_CHIP}>
          Elia · BE
        </span>
        <span title="50Hertz: North-East Germany TSO" className={SCOPE_CHIP}>
          50Hertz · DE
        </span>
        <span className="h-4 w-px bg-border" />
        <UtcClock className="font-mono text-[11px] tabular-nums text-muted-foreground" />
      </div>
    </header>
  );
}
