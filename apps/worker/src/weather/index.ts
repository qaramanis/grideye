// The `weather` job of the ingest queue: one run of the extreme-weather forecast (wx-forecast-v1,
// docs/WEATHER_FORECAST.md). It gets the Open-Meteo ensembles, calculates the items with code, and
// stores the run in `weather_run` and its items in `weather_item`. The map reads the newest run that
// succeeded (GET /api/weather/forecast). A failed run stays in the table with its error.
import { weatherItem, weatherRun } from "@grideye/db";
import { and, desc, eq, sql } from "drizzle-orm";
import { WEATHER } from "../config";
import type { AppContext } from "../context";
import type { Logger } from "../logger";
import { requestAlertScan } from "../score/alerts";
import {
  buildForecast,
  MODEL_LABEL,
  MODELS,
  type OpenMeteoBlock,
  type RiverInput,
  type RiverLevels,
  returnLevels,
  SOURCES,
} from "./forecast";
import {
  type FetchContext,
  fetchEnsemble,
  fetchFloodForecast,
  fetchFloodHistory,
  fetchMultiModel,
} from "./fetch";
import { POINTS, RIVERS } from "./points";

export type WeatherTrigger = "schedule" | "startup" | "manual";

const message = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 300);

/** The newest run that succeeded: its items (for the persistence check) and its river levels. */
async function loadPrevious(context: AppContext) {
  const [run] = await context.db
    .select({ id: weatherRun.id, riverLevels: weatherRun.riverLevels })
    .from(weatherRun)
    .where(eq(weatherRun.status, "succeeded"))
    .orderBy(desc(weatherRun.startedAt))
    .limit(1);
  const previous = new Map<string, number>();
  if (!run) return { previous, riverLevels: {} as Record<string, RiverLevels> };
  const rows = await context.db
    .select({
      point: weatherItem.point,
      kind: weatherItem.kind,
      day: weatherItem.day,
      pct: weatherItem.pct,
    })
    .from(weatherItem)
    .where(eq(weatherItem.runId, run.id));
  for (const row of rows) previous.set(`${row.point}|${row.kind}|${row.day}`, row.pct);
  return {
    previous,
    riverLevels: (run.riverLevels ?? {}) as Record<string, RiverLevels>,
  };
}

/** The GloFAS forecast of each river point, with its return levels (stored, or from the record). */
async function fetchRivers(
  stored: Record<string, RiverLevels>,
  ctx: FetchContext,
): Promise<{ rivers: RiverInput[]; levels: Record<string, RiverLevels> }> {
  const rivers: RiverInput[] = [];
  const levels: Record<string, RiverLevels> = {};
  for (const river of RIVERS) {
    let level: RiverLevels | null = stored[river.key] ?? null;
    if (!level) level = returnLevels(await fetchFloodHistory(river, ctx));
    if (level) levels[river.key] = level;
    rivers.push({ forecast: await fetchFloodForecast(river, ctx), levels: level });
  }
  return { rivers, levels };
}

/** One run at a time, also with more worker copies: parallel runs only get HTTP 429 from Open-Meteo. */
const LOCK_KEY = "lock:weather";
/**
 * The lock is short, and the run renews it each minute: when the worker stops during a run (a restart),
 * the lock goes away after LOCK_MS and the next run can start.
 */
const LOCK_MS = 3 * 60_000;
const LOCK_RENEW_MS = 60_000;

export async function runWeatherForecast(
  context: AppContext,
  trigger: WeatherTrigger,
  log: Logger,
) {
  const { redis, db } = context;
  const lockValue = `${process.pid}-${Date.now()}`;
  if ((await redis.set(LOCK_KEY, lockValue, "PX", LOCK_MS, "NX")) !== "OK") {
    log.info({ trigger }, "weather forecast: another run is busy, this job does nothing");
    return { status: "busy" as const };
  }
  const renew = setInterval(() => {
    void (async () => {
      if ((await redis.get(LOCK_KEY)) === lockValue) await redis.pexpire(LOCK_KEY, LOCK_MS);
    })().catch((error: unknown) => log.warn({ err: error }, "weather forecast: lock not renewed"));
  }, LOCK_RENEW_MS);
  try {
    // With the lock held, no other run is active: a row that is still `running` lost its worker
    // (a restart during the run).
    await db
      .update(weatherRun)
      .set({ status: "failed", finishedAt: new Date(), error: "interrupted: the worker stopped" })
      .where(eq(weatherRun.status, "running"));
    return await runUnlocked(context, trigger, log);
  } finally {
    clearInterval(renew);
    // Release the lock only when it is still ours.
    if ((await redis.get(LOCK_KEY)) === lockValue) await redis.del(LOCK_KEY);
  }
}

async function runUnlocked(context: AppContext, trigger: WeatherTrigger, log: Logger) {
  const { db } = context;
  const now = new Date();
  const [run] = await db
    .insert(weatherRun)
    .values({ version: WEATHER.version, trigger, sources: SOURCES })
    .returning({ id: weatherRun.id });
  const runId = run!.id;
  const ctx: FetchContext = { userAgent: context.env.INGEST_USER_AGENT, log };
  const warnings: string[] = [];
  try {
    const { previous, riverLevels } = await loadPrevious(context);

    const ensembles: Record<string, OpenMeteoBlock[]> = {};
    for (const [model, label] of Object.entries(MODELS)) {
      try {
        ensembles[model] = await fetchEnsemble(model, POINTS, ctx);
      } catch (error) {
        // One ensemble may fail: the other still gives probabilities.
        warnings.push(`${label}: ${message(error)}`);
      }
    }
    if (Object.keys(ensembles).length === 0) {
      try {
        const fallback = await fetchMultiModel(POINTS, ctx);
        ensembles.multimodel = fallback.blocks;
        warnings.push(
          `Ensemble API unreachable: ${MODEL_LABEL.multimodel} with ${fallback.used.join(", ")}`,
        );
      } catch (error) {
        warnings.push(`Multi-model fallback: ${message(error)}`);
      }
    }

    let rivers: RiverInput[] | null = null;
    let levels: Record<string, RiverLevels> = riverLevels;
    try {
      const fetched = await fetchRivers(riverLevels, ctx);
      rivers = fetched.rivers;
      levels = fetched.levels;
    } catch (error) {
      warnings.push(`GloFAS: ${message(error)}`);
    }

    if (Object.keys(ensembles).length === 0 && rivers === null) {
      throw new Error(`no forecast data: ${warnings.join("; ")}`);
    }

    const result = buildForecast({ ensembles, rivers, previous, now });
    await db.transaction(async (tx) => {
      if (result.items.length > 0) {
        await tx.insert(weatherItem).values(
          result.items.map((item) => ({
            runId,
            key: item.key,
            kind: item.kind,
            label: item.label,
            point: item.point,
            place: item.place,
            country: item.country,
            location: sql`ST_SetSRID(ST_MakePoint(${item.lon}, ${item.lat}), 4326)`,
            day: item.day,
            pct: item.pct,
            severePct: item.severePct,
            ics: item.ics,
            unit: item.unit,
            rule: item.rule,
            models: item.models,
            agree: item.agree,
            persistent: item.persistent,
            validation: item.validation,
            daysOver: item.daysOver,
            hoursToEvent: item.hoursToEvent,
            show: item.show,
            noiseReason: item.noiseReason,
            sop: item.sop,
          })),
        );
      }
      await tx
        .update(weatherRun)
        .set({
          status: "succeeded",
          finishedAt: new Date(),
          coverage: result.coverage,
          riverLevels: levels,
          counts: result.counts,
          warnings,
        })
        .where(eq(weatherRun.id, runId));
    });
    const summary = {
      status: "stored" as const,
      runId,
      counts: result.counts,
      coverage: result.coverage,
      warnings,
    };
    log.info(summary, "weather forecast stored");
    // The new items can alert now (alert-v1), not only at the next scan of the schedule.
    await requestAlertScan(context);
    return summary;
  } catch (error) {
    await db
      .update(weatherRun)
      .set({ status: "failed", finishedAt: new Date(), warnings, error: message(error) })
      .where(eq(weatherRun.id, runId));
    throw error;
  }
}

/** Hours since the newest run that succeeded, or null when there is none. */
export async function newestRunAgeHours(context: AppContext): Promise<number | null> {
  const [row] = await context.db
    .select({ startedAt: weatherRun.startedAt })
    .from(weatherRun)
    .where(and(eq(weatherRun.status, "succeeded"), eq(weatherRun.version, WEATHER.version)))
    .orderBy(desc(weatherRun.startedAt))
    .limit(1);
  return row ? (Date.now() - row.startedAt.getTime()) / 3_600_000 : null;
}
