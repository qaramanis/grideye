"use client";

import type { BelgiumGridData } from "./belgium-grid-layers";
import type { WeatherKind } from "@/lib/queries/weather";
import { EUROPE_FUEL_COLORS, EUROPE_FUEL_LABELS, EVENT_LEVEL_COLORS } from "./europe-grid-layers";
import { WEATHER_ICONS, WEATHER_LABELS } from "./weather-layers";

/** Compact visual legend for Belgium's full real infrastructure (TSO, 70–150 kV, DSO, Plants, Wind/Solar). */
export function MapLegend({
  gridSummary,
  weatherKinds = [],
}: {
  gridSummary?: BelgiumGridData["summary"];
  /** The forecast hazards on the map now. */
  weatherKinds?: WeatherKind[];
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

      {/* 50Hertz & Connected Central Europe (grid-osm-v1, fleet-ppm-v1) */}
      <div className="mt-2 border-t border-border pt-2">
        <div className="font-mono text-[9.5px] font-bold tracking-wider uppercase text-foreground">
          50Hertz &amp; Connected Europe
        </div>
        <div className="mt-1 space-y-1 text-[10.5px] text-foreground-soft">
          <div className="flex items-center gap-2">
            <span className="inline-block h-1 w-5 rounded-full bg-[#ea580c]" />
            <span>50Hertz (Elia Group DE) 380 / 220 kV</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-0.5 w-5 rounded-full bg-[#1660ca]/60" />
            <span>380 kV</span>
            <span className="ml-2 inline-block h-px w-5 rounded-full bg-[#3d7bd9]/60" />
            <span>220 kV (NL/FR/DE/LU/DK/PL/CZ/AT/CH)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-0.5 w-5 border-t-2 border-dashed border-[#694daf]" />
            <span>21 HVDC interconnectors</span>
          </div>
        </div>
        <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] text-foreground-soft">
          {Object.entries(EUROPE_FUEL_COLORS).map(([fuel, color]) => (
            <span key={fuel} className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
              {EUROPE_FUEL_LABELS[fuel]}
            </span>
          ))}
        </div>
      </div>

      {/* Events: radius = how precise the place is, colour = action level */}
      <div className="mt-2 border-t border-border pt-2">
        <div className="font-mono text-[9.5px] font-bold tracking-wider uppercase text-foreground">
          Events
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-foreground-soft">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full border-2" style={{ borderColor: EVENT_LEVEL_COLORS.act_now }} />
            Act now
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full border-2" style={{ borderColor: EVENT_LEVEL_COLORS.prepare }} />
            Prepare
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full border-2" style={{ borderColor: EVENT_LEVEL_COLORS.other }} />
            Context
          </span>
        </div>
        <div className="mt-0.5 text-[9.5px] text-muted-foreground">
          Circle = place precision: site 3 km, city 10 km, region 40 km, country 120 km. Level is not a
          probability.
        </div>
      </div>

      {/* Weather forecast (wx-forecast-v1): icon = hazard, colour = level of the rules heatmap */}
      {weatherKinds.length > 0 ? (
        <div className="mt-2 border-t border-border pt-2">
          <div className="font-mono text-[9.5px] font-bold tracking-wider uppercase text-foreground">
            Weather forecast
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-foreground-soft">
            {weatherKinds.map((kind) => {
              const Icon = WEATHER_ICONS[kind];
              return (
                <span key={kind} className="inline-flex items-center gap-1.5">
                  <Icon className="size-3 text-foreground-soft" />
                  {WEATHER_LABELS[kind]}
                </span>
              );
            })}
          </div>
          <div className="mt-0.5 text-[9.5px] text-muted-foreground">
            Red Act, orange Prepare. % = share of ensemble members (ECMWF, ICON), a model output.
          </div>
        </div>
      ) : null}

      <div className="mt-2 border-t border-border pt-1.5 font-mono text-[9.5px] text-muted-foreground">
        Click any plant, turbine, line or DSO to inspect.
      </div>
    </div>
  );
}
