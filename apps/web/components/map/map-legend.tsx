"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { BelgiumGridData } from "./belgium-grid-layers";

function Key({ className, children }: { className: string; children: string }) {
  return (
    <li className="flex items-center gap-2">
      <span aria-hidden="true" className={cn("size-3 shrink-0 rounded-full", className)} />
      {children}
    </li>
  );
}

function LineKey({ style, children }: { style: "active380" | "active220" | "hvdc" | "inactive" | "reroute"; children: string }) {
  const cls =
    style === "active380"
      ? "h-[3px] w-5 rounded bg-primary"
      : style === "active220"
        ? "h-[2px] w-5 rounded bg-ring"
        : style === "hvdc"
          ? "h-0 w-5 border-t-2 border-dashed border-model"
          : style === "reroute"
            ? "h-[3px] w-5 rounded bg-balanced"
            : "h-0 w-5 border-t-2 border-dashed border-muted-foreground";
  return (
    <li className="flex items-center gap-2">
      <span aria-hidden="true" className={cn("shrink-0", cls)} />
      {children}
    </li>
  );
}

export function MapLegend({
  status,
  placed,
  unplaced,
  onRetry,
  gridSummary,
}: {
  status: "pending" | "error" | "success";
  placed: number;
  unplaced: number;
  onRetry: () => void;
  gridSummary?: BelgiumGridData["summary"];
}) {
  const eventList = (
    <Link
      href="/events"
      className="underline decoration-primary-border underline-offset-[3px] transition-colors duration-150 hover:text-primary hover:decoration-primary"
    >
      event list
    </Link>
  );

  let line;
  if (status === "pending") line = <>Live DB events loading…</>;
  else if (status === "error") {
    line = (
      <>
        Live DB feed offline (run Simulation to test).{" "}
        <Button variant="link" size="xs" className="h-auto px-0" onClick={onRetry}>
          Retry
        </Button>
      </>
    );
  } else if (placed === 0 && unplaced === 0) line = <>No live DB events right now.</>;
  else {
    line = (
      <>
        <span className="font-semibold">{plural(placed, "event", "events")}</span> on the map
        {unplaced > 0 ? (
          <span className="text-muted-foreground">
            {" "}
            · {plural(unplaced, "has", "have")} no place, see {eventList}
          </span>
        ) : null}
      </>
    );
  }

  return (
    <aside
      aria-label="Elia Belgium grid and event legend"
      className="absolute top-3 right-3 z-10 w-72 rounded-xl border bg-card px-3.5 py-3 text-[0.8125rem] leading-5 text-card-foreground shadow-sm max-md:w-auto max-md:max-w-[calc(100%-1.5rem)]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">Elia Belgium Infrastructure</span>
        {gridSummary ? (
          <span className="font-mono text-[11px] text-primary">
            {gridSummary.active_lines} active · {gridSummary.inactive_lines} inactive
          </span>
        ) : null}
      </div>
      <ul className="mt-2 space-y-1 text-xs leading-4 text-foreground-soft">
        <LineKey style="active380">Active 380 kV backbone</LineKey>
        <LineKey style="active220">Active 220 kV lines</LineKey>
        <LineKey style="hvdc">HVDC interconnectors (Nemo / ALEGrO)</LineKey>
        <LineKey style="inactive">Inactive / maintenance / under construction</LineKey>
      </ul>

      <div className="mt-2.5 border-t border-border pt-2">
        <p aria-live="polite" className="text-xs text-pretty text-muted-foreground">
          {line}
        </p>
        <ul className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-xs leading-4 text-foreground-soft">
          <Key className="border-2 border-card bg-primary">Unverified / Watch</Key>
          <Key className="border-2 border-card bg-warning">Escalating (Orange)</Key>
          <Key className="border-2 border-card bg-critical">Intervene (Red)</Key>
          <Key className="border-2 border-card bg-balanced">Balanced Reroute</Key>
        </ul>
      </div>
    </aside>
  );
}
