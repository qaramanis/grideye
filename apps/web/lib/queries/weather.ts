// Query options of the weather forecast of the map (wx-forecast-v1, built by apps/api, docs/WEATHER_FORECAST.md).
// The forecast is a static file, public/weather/forecast.json, copied from the latest forecast run by
// apps/api/scripts/export_web_weather.py. Days before today are dropped here.
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { queryKeys } from "./keys";

export const WEATHER_KINDS = [
  "storm",
  "icing",
  "cold",
  "heat",
  "wildfire",
  "snow",
  "rain",
  "river_flood",
] as const;

const weatherItemSchema = z.object({
  id: z.string(),
  kind: z.enum(WEATHER_KINDS),
  label: z.string(),
  place: z.string(),
  country: z.string(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  day: z.string(),
  /** Share of ensemble members over the threshold, in % (mean of the ensembles). */
  pct: z.number(),
  severePct: z.number().nullable().optional(),
  ics: z.number().nullable().optional(),
  unit: z.string().nullable().optional(),
  models: z.record(z.string(), z.object({ pct: z.number(), members: z.number() })),
  agree: z.boolean().nullable().optional(),
  validation: z.string().nullable().optional(),
  /** popup: Act or Emergency; map: Prepare; noise: Watch or disputed (rules heatmap part B). */
  show: z.enum(["popup", "map", "noise"]),
  noiseReason: z.string().nullable().optional(),
  sop: z.object({
    level: z.string().nullable().optional(),
    ruleId: z.string().nullable().optional(),
    rule: z.string().nullable().optional(),
    firstActions: z.array(z.string()),
  }),
});

const weatherForecastSchema = z.object({
  version: z.string().nullable(),
  generatedAt: z.string().nullable(),
  dataOrigin: z.literal("model"),
  sources: z.array(z.string()),
  items: z.array(weatherItemSchema),
});

export type WeatherItem = z.infer<typeof weatherItemSchema>;
export type WeatherKind = WeatherItem["kind"];
export type WeatherForecast = z.infer<typeof weatherForecastSchema>;

async function fetchWeather(signal: AbortSignal): Promise<WeatherForecast> {
  const response = await fetch("/weather/forecast.json", { signal });
  if (!response.ok) throw new Error(`The weather forecast answered HTTP ${response.status}.`);
  const data = weatherForecastSchema.parse(await response.json());
  const today = new Date().toISOString().slice(0, 10);
  return { ...data, items: data.items.filter((item) => item.day >= today) };
}

export const weatherQueries = {
  /** The forecast items for the map. A run comes twice a day, so it asks again each 30 minutes. */
  map: () =>
    queryOptions({
      queryKey: queryKeys.weather.map(),
      queryFn: ({ signal }) => fetchWeather(signal),
      staleTime: 10 * 60_000,
      refetchInterval: 30 * 60_000,
    }),
};
