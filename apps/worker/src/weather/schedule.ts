// Schedule of the extreme-weather forecast (wx-forecast-v1): 05:15 and 17:15 UTC, after the 00 and 12
// UTC ensemble runs are published. At start-up it also adds one run when the newest run that succeeded
// is older than WEATHER.startupMaxAgeHours (or there is none), so that the map has a forecast soon after
// `docker compose up`. Safe to call at each start-up.
import { WEATHER } from "../config";
import type { AppContext } from "../context";
import { addJob } from "../queues";
import { newestRunAgeHours } from "./index";

const WEATHER_SCHEDULER = "weather-forecast";
/**
 * One start-up job for each UTC hour: two start-ups in the same hour add only one job. A failed job
 * (BullMQ keeps it 7 days) blocks only its own hour.
 */
const startupJobId = (now: Date) =>
  `weather-startup-${now.toISOString().slice(0, 13).replace(/\D/g, "")}`;

export async function syncWeatherSchedule(context: AppContext): Promise<void> {
  const { queues, logger, env } = context;
  if (!env.WEATHER_SCHEDULE_ENABLED) {
    await queues.ingest.removeJobScheduler(WEATHER_SCHEDULER);
    logger.info("weather schedule off (WEATHER_SCHEDULE_ENABLED=false)");
    return;
  }
  await queues.ingest.upsertJobScheduler(
    WEATHER_SCHEDULER,
    { pattern: WEATHER.cron, tz: WEATHER.timeZone },
    { name: "weather", data: { kind: "weather", trigger: "schedule" } },
  );
  const age = await newestRunAgeHours(context);
  const catchUp = age === null || age > WEATHER.startupMaxAgeHours;
  if (catchUp) {
    await addJob(
      queues,
      "ingest",
      { kind: "weather", trigger: "startup" },
      { jobId: startupJobId(new Date()) },
    );
  }
  logger.info(
    {
      weather: `${WEATHER.cron} ${WEATHER.timeZone}`,
      newestRunAgeHours: age === null ? null : Math.round(age * 10) / 10,
      startupRun: catchUp,
    },
    "weather schedule synced",
  );
}
