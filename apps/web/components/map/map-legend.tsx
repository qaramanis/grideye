"use client";

import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BelgiumGridData } from "./belgium-grid-layers";

/** Compact visual legend for Belgium's full real infrastructure (TSO, 70–150 kV, DSO, Plants, Wind/Solar). */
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
  return (
    <div
      role="region"
      aria-label="Belgium grid legend"
      className="absolute bottom-3 left-[calc(var(--map-cover)+0.75rem)] z-10 w-[248px] transition-[left] duration-200 ease-drawer rounded-lg border border-border-strong bg-card px-3.5 py-3 text-xs text-card-foreground shadow-sm max-sm:hidden"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] font-bold tracking-wider uppercase text-foreground">
          Belgium Grid Key
        </span>
        {gridSummary ? (
          <span className="rounded bg-primary-subtle px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-primary">
            {gridSummary.dso_operators} DSOs
          </span>
        ) : null}
      </div>

      {/* Transmission & DSO Lines */}
      <div className="mt-2 space-y-1 text-[10.5px] text-foreground-soft">
        <div className="flex items-center gap-2">
          <span className="inline-block h-1 w-5 rounded-full bg-[#1660ca]" />
          <span>Elia TSO 380 / 220 kV</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-5 border-t-2 border-dashed border-[#694daf]" />
          <span>HVDC (Nemo / ALEGrO)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-5 rounded-full bg-[#0d9488]" />
          <span>Sub-TSO 150 / 70 kV (OSM)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-5 rounded-full bg-[#10b981]" />
          <span>DSO &lt;50 kV (Fluvius/ORES/Sibelga)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-5 border-t-2 border-dashed border-[#7b8491]" />
          <span>Inactive / Maint. / Under Const.</span>
        </div>
      </div>

      {/* Generation & Assets Visual Indicators */}
      <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 border-t border-border pt-2 text-[10px] text-foreground-soft">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-[#6d28d9]" />
          Nuclear ({gridSummary ? `${(gridSummary.nuclear_active_mw / 1000).toFixed(1)}GW` : "2.1GW"})
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-[#0284c7]" />
          Offshore ({gridSummary ? `${(gridSummary.offshore_wind_mw / 1000).toFixed(1)}GW` : "2.3GW"})
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-[#06b6d4]" />
          Windmills (OSM)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-[#1d4ed8]" />
          Hydro Storage
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-[#c2410c]" />
          Gas CCGT
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-[#eab308]" />
          Solar PV (OSM)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-[#15803d]" />
          Grid BESS
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full border border-foreground bg-card" />
          Substations
        </span>
      </div>

      <div className="mt-2 border-t border-border pt-1.5 font-mono text-[9.5px] text-muted-foreground">
        Click any plant, turbine, line or DSO to inspect.
        {status === "error" ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={onRetry}
            className="mt-1 h-5 gap-1 px-1 text-[9.5px] text-muted-foreground"
          >
            <RefreshCw className="size-2.5" />
            Retry DB events
          </Button>
        ) : placed > 0 ? (
          <span className="ml-1">
            ({placed} events{unplaced > 0 ? ` · ${unplaced} unplaced` : ""})
          </span>
        ) : null}
      </div>
    </div>
  );
}
