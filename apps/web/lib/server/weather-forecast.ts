// Read model of the extreme-weather forecast on the live map (wx-forecast-v1, docs/WEATHER_FORECAST.md).
// The worker job `weather` stores a run twice a day in `weather_run` and `weather_item`. This gives the
// items of the newest run that succeeded, without the days before today (UTC). The items are model
// output: a forecast probability that the weather reaches a threshold, not a probability of damage.
import "server-only";
import { weatherItem, weatherRun } from "@grideye/db";
import {
  WEATHER_FORECAST_VERSION,
  WEATHER_STALE_HOURS,
  type WeatherMapItem,
  type WeatherMapResponse,
  weatherKindSchema,
  weatherSopSchema,
} from "@grideye/shared";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./db";

const SHOWS = ["popup", "map", "noise"] as const;

const modelsSchema = z.record(
  z.string(),
  z.object({ pct: z.number(), members: z.number() }).loose(),
);

const runSourcesSchema = z.array(z.object({ name: z.string() }).loose());

const storedSopSchema = z
  .object({
    level: z.string().nullable().optional(),
    ruleId: z.string().nullable().optional(),
    rule: z.string().nullable().optional(),
    firstActions: z.array(z.string()).default([]),
  })
  .loose();

export async function getWeatherForecast(now: Date = new Date()): Promise<WeatherMapResponse> {
  const db = getDb();
  const [run] = await db
    .select({ id: weatherRun.id, startedAt: weatherRun.startedAt, sources: weatherRun.sources })
    .from(weatherRun)
    .where(
      and(eq(weatherRun.status, "succeeded"), eq(weatherRun.version, WEATHER_FORECAST_VERSION)),
    )
    .orderBy(desc(weatherRun.startedAt))
    .limit(1);
  if (!run) {
    return {
      version: WEATHER_FORECAST_VERSION,
      generatedAt: null,
      status: "not_run",
      dataOrigin: "model",
      sources: [],
      items: [],
    };
  }

  const today = now.toISOString().slice(0, 10);
  const rows = await db
    .select({
      key: weatherItem.key,
      kind: weatherItem.kind,
      label: weatherItem.label,
      place: weatherItem.place,
      country: weatherItem.country,
      lat: sql<number>`ST_Y(${weatherItem.location})`,
      lon: sql<number>`ST_X(${weatherItem.location})`,
      day: weatherItem.day,
      pct: weatherItem.pct,
      severePct: weatherItem.severePct,
      ics: weatherItem.ics,
      unit: weatherItem.unit,
      models: weatherItem.models,
      agree: weatherItem.agree,
      validation: weatherItem.validation,
      show: weatherItem.show,
      noiseReason: weatherItem.noiseReason,
      sop: weatherItem.sop,
    })
    .from(weatherItem)
    .where(and(eq(weatherItem.runId, run.id), gte(weatherItem.day, today)))
    .orderBy(asc(weatherItem.day), desc(weatherItem.pct));

  const items: WeatherMapItem[] = rows.flatMap((row) => {
    const kind = weatherKindSchema.safeParse(row.kind);
    const show = SHOWS.find((value) => value === row.show);
    const models = modelsSchema.safeParse(row.models);
    const sop = storedSopSchema.safeParse(row.sop);
    // A row that does not match the contract is not drawn (the run wrote it with an older shape).
    if (!kind.success || !show || !models.success || !sop.success) return [];
    return [
      {
        id: row.key,
        kind: kind.data,
        label: row.label,
        place: row.place,
        country: row.country,
        lat: Number(row.lat),
        lon: Number(row.lon),
        day: row.day,
        pct: row.pct,
        severePct: row.severePct,
        ics: row.ics,
        unit: row.unit,
        models: Object.fromEntries(
          Object.entries(models.data).map(([name, m]) => [
            name,
            { pct: m.pct, members: m.members },
          ]),
        ),
        agree: row.agree,
        validation: row.validation,
        show,
        noiseReason: row.noiseReason,
        sop: weatherSopSchema.parse({
          level: sop.data.level ?? null,
          ruleId: sop.data.ruleId ?? null,
          rule: sop.data.rule ?? null,
          firstActions: sop.data.firstActions,
        }),
      },
    ];
  });

  const ageHours = (now.getTime() - run.startedAt.getTime()) / 3_600_000;
  const sources = runSourcesSchema.safeParse(run.sources);
  return {
    version: WEATHER_FORECAST_VERSION,
    generatedAt: run.startedAt.toISOString(),
    status: ageHours > WEATHER_STALE_HOURS ? "stale" : "ok",
    dataOrigin: "model",
    sources: sources.success ? sources.data.map((s) => s.name) : [],
    items,
  };
}
