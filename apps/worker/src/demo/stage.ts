// The staged emergency of the demo (user request, 2026-12-11). `pnpm demo:emergency` asks the worker
// (POST /admin/demo/emergency) to add one synthetic news event whose stored fields give Emergency under
// the real rule `alert-v1`: action level 3, confirmed, and arson at a city point about 2 km from an Elia
// 380 kV substation (part A: ICS 3). The real alert scan then makes the alert, the real notify step
// sends it to the chat channels (Slack), and the live map shows a toast (emergency-toasts.tsx).
// The event is `data_origin` synthetic and its headline starts with "Demo:", so that no view shows it as
// real (CLAUDE.md §11). It has no articles, no confidence and no embedding: the merge step and the
// clustering never use it. `pnpm demo:clear` (DELETE /admin/demo/events) deletes the staged events; their
// alerts go with them, and the notification rows stay as the record of what was sent.
import { event } from "@grideye/db";
import { eq, sql } from "drizzle-orm";
import type { AppContext } from "../context";
import type { Logger } from "../logger";
import { requestAlertScan } from "../score/alerts";
import type { EventInput } from "../score/escalation";

/** Drogenbos, about 2 km from the 380 kV substation "near Brussels (6 km)" of sites-data.ts. */
const PLACE = { name: "Drogenbos", country: "BE", lon: 4.3167, lat: 50.7867 } as const;

/** The stored fields that the rule `alert-v1` reads (test/demo.test.ts checks that they give Emergency). */
export const STAGED_EMERGENCY_INPUT = {
  relevance: 3,
  evidenceStatus: "confirmed",
  securityType: "arson",
  categories: ["sabotage_physical"],
  permitStage: null,
  organizations: [],
  demonstrationDate: null,
  point: { lon: PLACE.lon, lat: PLACE.lat },
  precision: "city",
} as const satisfies EventInput;

/** Our own texts of the staged event: the headline has at most 12 words, the summary at most 40. */
const TEXT = {
  headline: "Demo: arson attack damages 380 kV pylon near Brussels",
  summary:
    "A fire set at the foot of a 380 kV pylon in Drogenbos took two circuits out of service. " +
    "Police suspect arson and secure the site.",
  relevanceReason:
    "A deliberate attack on a 380 kV line next to an Elia substation: security and the control " +
    "centre act now.",
};

/** Adds one staged event and asks for the alert scan. Each call adds a new event. */
export async function stageEmergencyEvent(context: AppContext, log: Logger) {
  const input = STAGED_EMERGENCY_INPUT;
  const now = new Date();
  const [row] = await context.db
    .insert(event)
    .values({
      title: TEXT.headline,
      headline: TEXT.headline,
      summary: TEXT.summary,
      status: "active",
      statusReason: "act_now",
      kind: "incident",
      // No merge step for a staged event, so the alert scan takes it at once.
      mergeCheckedAt: now,
      evidenceStatus: input.evidenceStatus,
      categories: [...input.categories],
      relevance: input.relevance,
      relevanceReason: TEXT.relevanceReason,
      securityType: input.securityType,
      placeName: PLACE.name,
      country: PLACE.country,
      location: sql`ST_SetSRID(ST_MakePoint(${PLACE.lon}::float8, ${PLACE.lat}::float8), 4326)`,
      locationPrecision: input.precision,
      firstSeenAt: now,
      lastSeenAt: now,
      classifiedAt: now,
      // The map reads the name and the basis of the point from here (lib/server/events.ts).
      classification: {
        location: { name: `${PLACE.name}, Belgium`, basis: "event_place" },
        organizations: [],
      },
      dataOrigin: "synthetic",
    })
    .returning({ id: event.id });
  if (!row) throw new Error("the staged event was not stored");
  await requestAlertScan(context);
  log.warn({ eventId: row.id, dataOrigin: "synthetic" }, "staged demo event added");
  return { eventId: row.id, headline: TEXT.headline };
}

/** Deletes all staged events. Their alerts go with them (`alert.event_id` cascades). */
export async function clearStagedEvents(context: AppContext, log: Logger) {
  const deleted = await context.db
    .delete(event)
    .where(eq(event.dataOrigin, "synthetic"))
    .returning({ id: event.id });
  log.info({ events: deleted.length }, "staged demo events deleted");
  return { deleted: deleted.length };
}
