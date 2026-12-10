"use client";

// The extreme-weather forecast on the map (wx-forecast-v1, docs/WEATHER_FORECAST.md): one icon for each
// place, hazard and day that the rules heatmap part B puts on the map (Prepare) or in a pop-up (Act or
// Emergency). Noise (Watch, or ensembles that disagree) is not drawn. Icon only, like the plant markers:
// the place, the day and the probability are in the tooltip and the inspector. The probability is the
// share of ensemble members over the threshold, a model output, not an observation.
import {
  CloudRainWind,
  CloudSnow,
  Flame,
  type LucideIcon,
  Snowflake,
  ThermometerSnowflake,
  ThermometerSun,
  WavesHorizontal,
  Wind,
} from "lucide-react";
import { Marker } from "react-map-gl/maplibre";
import type { WeatherItem, WeatherKind } from "@/lib/queries/weather";
import type { InspectedAsset } from "./belgium-grid-layers";

export const WEATHER_ICONS: Record<WeatherKind, LucideIcon> = {
  storm: Wind,
  icing: Snowflake,
  cold: ThermometerSnowflake,
  heat: ThermometerSun,
  wildfire: Flame,
  snow: CloudSnow,
  rain: CloudRainWind,
  river_flood: WavesHorizontal,
};

export const WEATHER_LABELS: Record<WeatherKind, string> = {
  storm: "Storm",
  icing: "Line icing",
  cold: "Cold",
  heat: "Heat",
  wildfire: "Wildfire",
  snow: "Snow",
  rain: "Heavy rain",
  river_flood: "River flood",
};

/** The colours of the event radius circles: Act now red, Prepare orange. */
export const WEATHER_SHOW_CLASS = {
  popup: "border-critical-border text-critical hover:border-critical",
  map: "border-warning-border text-warning hover:border-warning",
} as const;

export function shortDay(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** The first message of the scenario chat for a forecast item (the box is filled, not sent). */
export function weatherPrompt(item: WeatherItem): string {
  return (
    `Weather forecast: ${item.label.toLowerCase()} at ${item.place} (${item.country}) on ${shortDay(item.day)}, ` +
    `${item.pct} % of the ensemble members (${Object.keys(item.models).join(", ")}). ` +
    `Place ${item.lat.toFixed(2)}° N, ${item.lon.toFixed(2)}° E. ` +
    `Build a scenario of the grid impact of this hazard on the lines and substations near it.`
  );
}

export function inspectWeather(item: WeatherItem): InspectedAsset {
  const models = Object.entries(item.models)
    .map(([name, m]) => `${name.split(" ")[0]} ${m.pct} %`)
    .join(" · ");
  return {
    name: `${WEATHER_LABELS[item.kind]} · ${item.place}`,
    kind: `Forecast · ${item.sop.level ?? (item.show === "popup" ? "Act" : "Prepare")}`,
    operator: `${shortDay(item.day)} · ${item.country}`,
    metric: `${item.pct} % of members`,
    status: item.sop.ruleId ?? "MODEL",
    source: `${models} · model`,
    labels: { metric: "Probability", operator: "Day" },
    action: {
      label: "Make scenarios",
      href: `/operations/scenarios/new?prompt=${encodeURIComponent(weatherPrompt(item))}`,
    },
  };
}

export function WeatherLayers({
  items,
  visible,
  onInspect,
}: {
  items: WeatherItem[];
  visible: boolean;
  onInspect: (asset: InspectedAsset) => void;
}) {
  if (!visible) return null;
  // One icon for each place and hazard: the highest level first, then the highest probability.
  const seen = new Set<string>();
  const shown = items
    .filter((item): item is WeatherItem & { show: "popup" | "map" } => item.show !== "noise")
    .sort((a, b) => (a.show === b.show ? b.pct - a.pct : a.show === "popup" ? -1 : 1))
    .filter((item) => {
      const key = `${item.kind}:${item.lat}:${item.lon}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  return (
    <>
      {shown.map((item) => {
        const Icon = WEATHER_ICONS[item.kind];
        const text = `${WEATHER_LABELS[item.kind]} · ${item.place} · ${shortDay(item.day)} · ${item.pct} %`;
        return (
          <Marker key={item.id} longitude={item.lon} latitude={item.lat} anchor="center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onInspect(inspectWeather(item));
              }}
              title={text}
              aria-label={text}
              className={`cursor-pointer rounded-full border bg-card p-1 shadow-xs ${WEATHER_SHOW_CLASS[item.show]}`}
            >
              <Icon className="size-3" />
            </button>
          </Marker>
        );
      })}
    </>
  );
}
