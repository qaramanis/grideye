// Requests to Open-Meteo for the extreme-weather forecast (wx-forecast-v1): the ensemble API (ECMWF IFS
// ENS, DWD ICON-EPS), the forecast API for the multi-model fallback, and the flood API (GloFAS v4).
// Open-Meteo answers HTTP 429 to fast clients, so the requests are small, with pauses and backoff, as
// in the old app (apps/api/app/risk/weather_forecast.py). Its free tier is for non-commercial use.
import { setTimeout as sleep } from "node:timers/promises";
import { WEATHER } from "../config";
import type { Logger } from "../logger";
import { HOURLY, type OpenMeteoBlock } from "./forecast";
import type { WeatherPoint } from "./points";

const ENSEMBLE_URL = "https://ensemble-api.open-meteo.com/v1/ensemble";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const FLOOD_URL = "https://flood-api.open-meteo.com/v1/flood";

/** Deterministic models of the fallback: one run of each model is one member (steps of 1/7). */
const MULTI_MODELS = [
  "ecmwf_ifs025",
  "icon_seamless",
  "gfs_seamless",
  "meteofrance_seamless",
  "knmi_seamless",
  "dmi_seamless",
  "ukmo_seamless",
] as const;

export interface FetchContext {
  userAgent: string;
  log: Logger;
}

/** GET with retries: a network error or HTTP 429/5xx waits longer each time. Other errors throw. */
async function getJson(url: string, params: Record<string, string>, ctx: FetchContext) {
  const full = `${url}?${new URLSearchParams(params).toString()}`;
  let lastStatus = 0;
  for (let attempt = 0; attempt < WEATHER.tries; attempt++) {
    let response: Response;
    try {
      response = await fetch(full, {
        headers: { "User-Agent": ctx.userAgent, Accept: "application/json" },
        signal: AbortSignal.timeout(WEATHER.timeoutMs),
      });
    } catch (error) {
      if (attempt === WEATHER.tries - 1) throw error;
      ctx.log.warn({ url, attempt, err: error }, "open-meteo request failed, retry");
      await sleep(15_000 * (attempt + 1));
      continue;
    }
    if (response.status === 429 || response.status >= 500) {
      lastStatus = response.status;
      ctx.log.warn({ url, attempt, status: response.status }, "open-meteo busy, retry");
      await response.body?.cancel();
      await sleep(Math.min(90_000, 20_000 * (attempt + 1)));
      continue;
    }
    if (!response.ok) {
      const text = (await response.text()).slice(0, 200);
      throw new Error(`${url} answered HTTP ${response.status}: ${text}`);
    }
    return (await response.json()) as unknown;
  }
  throw new Error(`${url} kept answering HTTP ${lastStatus}`);
}

/** One block for each point: the API gives a list for many points and an object for one. */
function asBlocks(json: unknown): OpenMeteoBlock[] {
  return (Array.isArray(json) ? json : [json]) as OpenMeteoBlock[];
}

function pointParams(part: readonly WeatherPoint[]) {
  return {
    latitude: part.map((p) => String(p.lat)).join(","),
    longitude: part.map((p) => String(p.lon)).join(","),
    hourly: HOURLY.join(","),
    forecast_days: String(WEATHER.days),
    wind_speed_unit: "ms",
    timezone: "UTC",
  };
}

/** Hourly ensemble of one model for every point. One block for each point, in the order of `points`. */
export async function fetchEnsemble(
  model: string,
  points: readonly WeatherPoint[],
  ctx: FetchContext,
): Promise<OpenMeteoBlock[]> {
  const out: OpenMeteoBlock[] = [];
  for (let i = 0; i < points.length; i += WEATHER.chunk) {
    const part = points.slice(i, i + WEATHER.chunk);
    out.push(
      ...asBlocks(await getJson(ENSEMBLE_URL, { ...pointParams(part), models: model }, ctx)),
    );
    if (i + WEATHER.chunk < points.length) await sleep(WEATHER.pauseMs);
  }
  if (out.length !== points.length) {
    throw new Error(`${model}: ${out.length} blocks for ${points.length} points`);
  }
  return out;
}

/**
 * Fallback when the ensemble API cannot be reached: the deterministic run of each model in
 * MULTI_MODELS is one member (`<var>` for the first model, `<var>_memberKK` for model KK).
 */
export async function fetchMultiModel(
  points: readonly WeatherPoint[],
  ctx: FetchContext,
): Promise<{ blocks: OpenMeteoBlock[]; used: string[] }> {
  const merged: { hourly: Record<string, (number | null)[] | string[]> }[] = points.map(() => ({
    hourly: {},
  }));
  const used: string[] = [];
  const chunk = 20;
  for (const [k, model] of MULTI_MODELS.entries()) {
    let blocks: OpenMeteoBlock[] = [];
    try {
      for (let i = 0; i < points.length; i += chunk) {
        const part = points.slice(i, i + chunk);
        blocks.push(
          ...asBlocks(await getJson(FORECAST_URL, { ...pointParams(part), models: model }, ctx)),
        );
        await sleep(5_000);
      }
    } catch (error) {
      ctx.log.warn({ model, err: error }, "multi-model fallback: one model failed");
      blocks = [];
      continue;
    }
    used.push(model);
    const suffix = k === 0 ? "" : `_member${String(k).padStart(2, "0")}`;
    merged.forEach((m, idx) => {
      const h = blocks[idx]?.hourly ?? {};
      if (!m.hourly.time && h.time) m.hourly.time = h.time as string[];
      const length = (m.hourly.time ?? []).length;
      for (const v of HOURLY) {
        const column = h[v];
        if (Array.isArray(column) && column.length === length) {
          m.hourly[`${v}${suffix}`] = column as (number | null)[];
        }
      }
    });
  }
  if (used.length === 0) throw new Error("no model of the multi-model fallback answered");
  return { blocks: merged, used };
}

/** GloFAS ensemble discharge of the next days at one river point. */
export async function fetchFloodForecast(point: WeatherPoint, ctx: FetchContext) {
  const json = await getJson(
    FLOOD_URL,
    {
      latitude: String(point.lat),
      longitude: String(point.lon),
      daily: "river_discharge",
      ensemble: "true",
      forecast_days: String(WEATHER.floodDays),
    },
    ctx,
  );
  await sleep(WEATHER.floodPauseMs);
  return json as OpenMeteoBlock;
}

/** The 1991-2020 daily discharge record at one river point (for its return levels). */
export async function fetchFloodHistory(point: WeatherPoint, ctx: FetchContext) {
  const json = await getJson(
    FLOOD_URL,
    {
      latitude: String(point.lat),
      longitude: String(point.lon),
      daily: "river_discharge",
      start_date: "1991-01-01",
      end_date: "2020-12-31",
    },
    ctx,
  );
  await sleep(WEATHER.floodPauseMs);
  return json as OpenMeteoBlock;
}
