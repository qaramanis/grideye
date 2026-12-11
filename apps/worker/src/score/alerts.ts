// The alert scan of the rule `alert-v1` (TASKS.md T4.3, score/escalation.ts): each active event and each
// item of the newest weather forecast gets its level from part B of the rules heatmap. Prepare, Act and
// Emergency make one alert, and the alert adds one `notify` job for the channels of its cell. An item
// alerts again only when its level goes up. The unique keys (subject, rules version, level) of `alert`
// make the scan idempotent: a second scan, or a second worker, makes no second alert.
import { alert, event, weatherItem, weatherRun } from "@grideye/db";
import { and, desc, eq, gte, inArray, isNotNull, lte, max, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { ALERT, WEATHER } from "../config";
import type { AppContext } from "../context";
import type { Logger } from "../logger";
import { addJob } from "../queues";
import {
  type AlertExplanation,
  escalateEvent,
  escalateWeather,
  levelIndex,
  makesAlert,
} from "./escalation";

/** Adds the alert scan. Calls inside a few seconds add no second job. */
export async function requestAlertScan(context: AppContext): Promise<void> {
  await addJob(
    context.queues,
    "score",
    { kind: "alerts" },
    { deduplication: { id: "alerts", ttl: 5_000 } },
  );
}

/** The fields of `event.classification` that the rule reads. A field that does not parse is empty. */
const classificationFields = z.object({
  organizations: z.array(z.string()).catch([]),
  demonstration: z
    .object({ date: z.string().nullable().catch(null) })
    .nullable()
    .catch(null),
});

/** The fields of `weather_item.sop` that the rule reads. */
const weatherSop = z.object({
  level: z.string(),
  channel: z.string(),
  who: z.string().nullable(),
});

function reasonText(x: AlertExplanation): string {
  return (
    `${x.level} by the rules heatmap part B: likelihood ${x.likelihood.band} (${x.likelihood.reason}), ` +
    `ICS ${x.ics.value} (${x.ics.reason}), ${x.validation.value.replaceAll("_", " ")} ` +
    `(${x.validation.reason}), ${x.time.band} (${x.time.reason}).`
  );
}

interface NewAlert {
  eventId: string | null;
  weatherKey: string | null;
  weatherItemId: string | null;
  evidenceStatus: (typeof alert.$inferInsert)["evidenceStatus"];
  explanation: AlertExplanation;
}

/** Inserts the alert and adds its notify job. False: another scan made the same alert. */
async function makeAlert(context: AppContext, log: Logger, row: NewAlert): Promise<boolean> {
  const [inserted] = await context.db
    .insert(alert)
    .values({
      eventId: row.eventId,
      weatherKey: row.weatherKey,
      weatherItemId: row.weatherItemId,
      severity: levelIndex(row.explanation.level),
      reason: reasonText(row.explanation),
      evidenceStatus: row.evidenceStatus,
      explanation: row.explanation,
      rulesVersion: ALERT.version,
    })
    .onConflictDoNothing()
    .returning({ id: alert.id });
  if (!inserted) return false;
  // One notify job for each alert, also when this scan runs again.
  await addJob(
    context.queues,
    "notify",
    { kind: "alert", alertId: inserted.id },
    { jobId: `alert-${inserted.id}` },
  );
  log.info(
    {
      alertId: inserted.id,
      eventId: row.eventId,
      weatherKey: row.weatherKey,
      level: row.explanation.level,
      channel: row.explanation.channel,
    },
    "alert made",
  );
  return true;
}

async function scanEvents(context: AppContext, log: Logger, now: Date) {
  const { db } = context;
  // Wait for the merge check, so that two events of one story do not alert two times. With no merge
  // step (no API key), or after the wait, the event alerts without it.
  const mergeDone: SQL | undefined = context.merger
    ? or(
        isNotNull(event.mergeCheckedAt),
        lte(event.classifiedAt, new Date(now.getTime() - ALERT.mergeWaitMinutes * 60_000)),
      )
    : undefined;

  const rows = await db
    .select({
      id: event.id,
      relevance: event.relevance,
      evidenceStatus: event.evidenceStatus,
      securityType: event.securityType,
      categories: event.categories,
      permitStage: event.permitStage,
      classification: event.classification,
      precision: event.locationPrecision,
      lon: sql<number | null>`ST_X(ST_PointOnSurface(${event.location}))`,
      lat: sql<number | null>`ST_Y(ST_PointOnSurface(${event.location}))`,
    })
    .from(event)
    .where(
      and(
        eq(event.status, "active"),
        isNotNull(event.relevance),
        gte(event.lastSeenAt, new Date(now.getTime() - ALERT.windowHours * 3600_000)),
        mergeDone,
      ),
    );
  if (rows.length === 0) return { candidates: 0, created: 0 };

  const reached = new Map(
    (
      await db
        .select({ eventId: alert.eventId, severity: max(alert.severity) })
        .from(alert)
        .where(
          and(
            eq(alert.rulesVersion, ALERT.version),
            inArray(
              alert.eventId,
              rows.map((row) => row.id),
            ),
          ),
        )
        .groupBy(alert.eventId)
    ).map((row) => [row.eventId, row.severity ?? -1]),
  );

  let created = 0;
  for (const row of rows) {
    const fields = classificationFields.safeParse(row.classification ?? {});
    const explanation = escalateEvent(
      {
        relevance: row.relevance ?? 0,
        evidenceStatus: row.evidenceStatus,
        securityType: row.securityType,
        categories: row.categories,
        permitStage: row.permitStage,
        organizations: fields.success ? fields.data.organizations : [],
        demonstrationDate: fields.success ? (fields.data.demonstration?.date ?? null) : null,
        point: row.lon !== null && row.lat !== null ? { lon: row.lon, lat: row.lat } : null,
        precision: row.precision,
      },
      now,
    );
    if (!makesAlert(explanation.level)) continue;
    if (levelIndex(explanation.level) <= (reached.get(row.id) ?? -1)) continue;
    const made = await makeAlert(context, log, {
      eventId: row.id,
      weatherKey: null,
      weatherItemId: null,
      evidenceStatus: row.evidenceStatus,
      explanation,
    });
    if (made) created += 1;
  }
  return { candidates: rows.length, created };
}

async function scanWeather(context: AppContext, log: Logger, now: Date) {
  const { db } = context;
  const [run] = await db
    .select({ id: weatherRun.id })
    .from(weatherRun)
    .where(and(eq(weatherRun.status, "succeeded"), eq(weatherRun.version, WEATHER.version)))
    .orderBy(desc(weatherRun.startedAt))
    .limit(1);
  if (!run) return { candidates: 0, created: 0 };

  // Pop-up (Act, Emergency) and map (Prepare) items. A noise item is Watch, or the ensembles disagree.
  const today = now.toISOString().slice(0, 10);
  const items = await db
    .select({
      id: weatherItem.id,
      key: weatherItem.key,
      pct: weatherItem.pct,
      ics: weatherItem.ics,
      validation: weatherItem.validation,
      hoursToEvent: weatherItem.hoursToEvent,
      rule: weatherItem.rule,
      sop: weatherItem.sop,
    })
    .from(weatherItem)
    .where(
      and(
        eq(weatherItem.runId, run.id),
        inArray(weatherItem.show, ["popup", "map"]),
        gte(weatherItem.day, today),
      ),
    );
  if (items.length === 0) return { candidates: 0, created: 0 };

  const reached = new Map(
    (
      await db
        .select({ key: alert.weatherKey, severity: max(alert.severity) })
        .from(alert)
        .where(
          and(
            eq(alert.rulesVersion, ALERT.version),
            inArray(
              alert.weatherKey,
              items.map((item) => item.key),
            ),
          ),
        )
        .groupBy(alert.weatherKey)
    ).map((row) => [row.key, row.severity ?? -1]),
  );

  let created = 0;
  for (const item of items) {
    const sop = weatherSop.safeParse(item.sop);
    if (!sop.success) continue;
    const explanation = escalateWeather({
      pct: item.pct,
      ics: item.ics,
      validation: item.validation,
      hoursToEvent: item.hoursToEvent,
      rule: item.rule,
      level: sop.data.level,
      channel: sop.data.channel,
      who: sop.data.who,
    });
    if (!explanation || !makesAlert(explanation.level)) continue;
    if (levelIndex(explanation.level) <= (reached.get(item.key) ?? -1)) continue;
    const made = await makeAlert(context, log, {
      eventId: null,
      weatherKey: item.key,
      weatherItemId: item.id,
      evidenceStatus: null,
      explanation,
    });
    if (made) created += 1;
  }
  return { candidates: items.length, created };
}

export async function runAlertScan(context: AppContext, log: Logger) {
  const now = new Date();
  const events = await scanEvents(context, log, now);
  const weather = await scanWeather(context, log, now);
  return { status: "done", rules: ALERT.version, events, weather };
}
