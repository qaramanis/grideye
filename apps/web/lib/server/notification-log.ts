// Read model of the log of the alert bot (the page /administration/logs, user request of 2026-12-11):
// one item for each `notification` row, newest first. The kind and the subject of a row come from its
// alert (with its event or weather forecast item) or its digest. An alert row can be gone (the link is
// then null): the first line of the stored message, which code writes (apps/worker/src/notify/compose.ts),
// then gives the kind. The server component and GET /api/notifications use the same function.
import "server-only";
import { alert, brief, event, notification, weatherItem } from "@grideye/db";
import {
  NOTIFICATION_LOG_PAGE_SIZE,
  type NotificationKind,
  type NotificationLogQuery,
  type NotificationLogResponse,
  notificationLogResponseSchema,
} from "@grideye/shared";
import { desc, eq, sql } from "drizzle-orm";
import { formatPlace, formatUtcDate, formatUtcDay } from "@/lib/format";
import { getDb } from "./db";

const iso = (value: Date | string): string => new Date(value).toISOString();

/** The kind from the first line of the message, for a row with no alert and no digest. */
function kindFromHeading(heading: string): NotificationKind {
  if (heading.startsWith("GRIDEYE weather alert")) return "weather_alert";
  if (heading.startsWith("GRIDEYE alert")) return "event_alert";
  if (heading.startsWith("GRIDEYE daily digest")) return "digest";
  if (heading.startsWith("GRIDEYE test message")) return "test";
  return "other";
}

export async function listNotificationLog(
  query: NotificationLogQuery,
): Promise<NotificationLogResponse> {
  const db = getDb();
  const pageSize = NOTIFICATION_LOG_PAGE_SIZE;
  const [rows, [totals]] = await Promise.all([
    db
      .select({
        id: notification.id,
        createdAt: notification.createdAt,
        channel: notification.channel,
        status: notification.status,
        error: notification.error,
        heading: sql<string>`split_part(${notification.message}, E'\n', 1)`,
        level: sql<string | null>`${alert.explanation}->>'level'`,
        eventId: alert.eventId,
        eventHeadline: sql<string | null>`coalesce(${event.headline}, ${event.title})`,
        eventOrigin: event.dataOrigin,
        weatherItemId: alert.weatherItemId,
        weatherLabel: weatherItem.label,
        weatherPlace: weatherItem.place,
        weatherCountry: weatherItem.country,
        weatherDay: weatherItem.day,
        briefId: notification.briefId,
        briefDate: brief.date,
      })
      .from(notification)
      .leftJoin(alert, eq(alert.id, notification.alertId))
      .leftJoin(event, eq(event.id, alert.eventId))
      .leftJoin(weatherItem, eq(weatherItem.id, alert.weatherItemId))
      .leftJoin(brief, eq(brief.id, notification.briefId))
      .orderBy(desc(notification.createdAt), desc(notification.id))
      .limit(pageSize)
      .offset((query.page - 1) * pageSize),
    db.select({ total: sql<number>`count(*)::int` }).from(notification),
  ]);

  return notificationLogResponseSchema.parse({
    items: rows.map((row) => {
      const kind: NotificationKind = row.eventId
        ? "event_alert"
        : row.weatherItemId
          ? "weather_alert"
          : row.briefId
            ? "digest"
            : kindFromHeading(row.heading);
      let subject: string | null = null;
      if (row.eventId) subject = row.eventHeadline;
      else if (row.weatherItemId && row.weatherLabel) {
        // `Line icing, Aalborg, Denmark, 13 Dec`
        const place = formatPlace(row.weatherPlace, row.weatherCountry);
        const day = row.weatherDay ? formatUtcDay(`${row.weatherDay}T12:00:00Z`) : null;
        subject = [row.weatherLabel, place, day].filter(Boolean).join(", ");
      } else if (row.briefDate)
        subject = `Digest of ${formatUtcDate(`${row.briefDate}T12:00:00Z`)}`;
      return {
        id: row.id,
        createdAt: iso(row.createdAt),
        channel: row.channel,
        kind,
        level: row.level,
        subject,
        subjectOrigin: row.eventId ? (row.eventOrigin ?? null) : null,
        status: row.status,
        error: row.error,
      };
    }),
    page: query.page,
    pageSize,
    total: totals?.total ?? 0,
  } satisfies NotificationLogResponse);
}
