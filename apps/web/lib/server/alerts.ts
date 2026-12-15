// Read model of the Emergency alerts (user request, 2026-12-11): the toast of the live map
// (components/map/emergency-toasts.tsx) asks for them every few seconds. The worker makes the alerts with
// the rule `alert-v1` (apps/worker/src/score/alerts.ts); this module only reads them.
import "server-only";
import { alert, event } from "@grideye/db";
import { type EmergencyAlertsResponse, emergencyAlertsResponseSchema } from "@grideye/shared";
import { and, desc, eq, gte } from "drizzle-orm";
import { getDb } from "./db";

/** The rules version whose level 3 is Emergency (alert-v1: 0 Watch, 1 Prepare, 2 Act, 3 Emergency). */
const RULES_VERSION = "alert-v1";
const EMERGENCY = 3;
/** Only the alerts of this window: the map is a live view. */
const WINDOW_HOURS = 24;
const MAX_ITEMS = 10;

/** The newest Emergency alerts of active news events, newest first. */
export async function listEmergencyAlerts(): Promise<EmergencyAlertsResponse> {
  const since = new Date(Date.now() - WINDOW_HOURS * 3_600_000);
  const rows = await getDb()
    .select({
      alertId: alert.id,
      createdAt: alert.createdAt,
      eventId: event.id,
      headline: event.headline,
      title: event.title,
      placeName: event.placeName,
      country: event.country,
      dataOrigin: event.dataOrigin,
    })
    .from(alert)
    .innerJoin(event, eq(event.id, alert.eventId))
    .where(
      and(
        eq(alert.rulesVersion, RULES_VERSION),
        eq(alert.severity, EMERGENCY),
        gte(alert.createdAt, since),
        eq(event.status, "active"),
      ),
    )
    .orderBy(desc(alert.createdAt))
    .limit(MAX_ITEMS);

  return emergencyAlertsResponseSchema.parse({
    items: rows.map((row) => ({
      alertId: row.alertId,
      createdAt: row.createdAt.toISOString(),
      eventId: row.eventId,
      // The headline is our own text. Before the classification only the article title exists.
      headline: row.headline ?? row.title,
      placeName: row.placeName,
      country: row.country,
      dataOrigin: row.dataOrigin,
    })),
  } satisfies EmergencyAlertsResponse);
}
