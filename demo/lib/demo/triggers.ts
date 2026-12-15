// The triggers of the menu "Demo actions" (demo/README.md, "Live stage"). Each trigger adds one prepared
// item to the views in this browser: an event with its Emergency alert, or a weather forecast item. The
// items are synthetic (`data_origin` synthetic): we wrote them for the demo, and each view says so
// (CLAUDE.md §11). Each one has a stored chat with an engine run, a market model, a flow field and a PDF
// report that GRIDEYE calculated before the snapshot was taken, so "Make scenarios" goes on to real
// model output. The server keeps no state: the store is in the browser (stage.ts).
import type {
  EmergencyAlert,
  EventListItem,
  MapEventsResponse,
  WeatherMapItem,
} from "@grideye/shared";
import { SNAPSHOT_TAKEN_AT, SNAPSHOT_TIME_MS } from "./snapshot-info";

export type MapEventItem = MapEventsResponse["items"][number];

export const TRIGGER_IDS = ["arson", "storm", "alegro"] as const;
export type TriggerId = (typeof TRIGGER_IDS)[number];

interface TriggerBase {
  id: TriggerId;
  /** The line of the menu. */
  label: string;
  /** The line below it: what the trigger adds. */
  detail: string;
  /** The stored chat of the scenarios of this item. */
  chatId: string;
}

export interface EventTrigger extends TriggerBase {
  kind: "event";
  event: MapEventItem;
  /** The Emergency alert of `alert-v1`, for the toast of the map. Null: the level is lower. */
  alert: EmergencyAlert | null;
}

export interface WeatherTrigger extends TriggerBase {
  kind: "weather";
  item: WeatherMapItem;
}

export type Trigger = EventTrigger | WeatherTrigger;

/** The UTC day after the snapshot: the day of the storm forecast. */
const NEXT_DAY = new Date(SNAPSHOT_TIME_MS + 86_400_000).toISOString().slice(0, 10);

/** The fields of a synthetic event that are the same for each trigger. */
function syntheticEvent(
  fields: Pick<
    EventListItem,
    | "id"
    | "headline"
    | "summary"
    | "kind"
    | "evidenceStatus"
    | "categories"
    | "relevance"
    | "relevanceReason"
    | "placeName"
    | "country"
    | "scenarios"
  > & { point: MapEventItem["point"] },
): MapEventItem {
  return {
    title: fields.headline ?? "",
    status: "active",
    statusReason: fields.relevance === 3 ? "act_now" : "prepare",
    confidence: null,
    categoriesOrigin: "rules",
    classifyVersion: null,
    permitStage: null,
    firstSeenAt: SNAPSHOT_TAKEN_AT,
    lastSeenAt: SNAPSHOT_TAKEN_AT,
    articleCount: 0,
    sourceCount: 0,
    dataOrigin: "synthetic",
    sources: [],
    scenarioCount: fields.scenarios.length,
    ...fields,
  };
}

// The text of the arson event is the text of the staged event of apps/worker/src/demo/stage.ts.
const ARSON_EVENT_ID = "f71fe4bf-6f83-432e-80e5-8439121fb6cf";
const ALEGRO_EVENT_ID = "29f539df-c992-4032-95a0-b5dd04089dce";

export const TRIGGERS: Record<TriggerId, Trigger> = {
  arson: {
    id: "arson",
    kind: "event",
    label: "Emergency: arson at a 380 kV pylon",
    detail: "Drogenbos, near Brussels · event with an Emergency alert",
    chatId: "d265cc6f-5382-4e0b-9b31-d3f7b05f611f",
    event: syntheticEvent({
      id: ARSON_EVENT_ID,
      headline: "Demo: arson attack damages 380 kV pylon near Brussels",
      summary:
        "A fire set at the foot of a 380 kV pylon in Drogenbos took two circuits out of service. " +
        "Police suspect arson and secure the site.",
      kind: "incident",
      evidenceStatus: "confirmed",
      categories: ["sabotage_physical"],
      relevance: 3,
      relevanceReason:
        "A deliberate attack on a 380 kV line next to an Elia substation: security and the control " +
        "centre act now.",
      placeName: "Drogenbos",
      country: "BE",
      point: {
        latitude: 50.7867,
        longitude: 4.3167,
        precision: "city",
        name: "Drogenbos, Belgium",
        basis: "event_place",
      },
      scenarios: [
        {
          runId: "aec7610a-4277-4ace-befc-bba9d6b60749",
          title: "Line 5384 Drogenbos to Brussels is out for 24 hours",
          finishedAt: "2026-12-11T01:36:49.825Z",
        },
      ],
    }),
    alert: {
      alertId: "0589ebaa-f0bf-4923-b581-9842e3253a31",
      createdAt: SNAPSHOT_TAKEN_AT,
      eventId: ARSON_EVENT_ID,
      headline: "Demo: arson attack damages 380 kV pylon near Brussels",
      placeName: "Drogenbos",
      country: "BE",
      dataOrigin: "synthetic",
    },
  },
  storm: {
    id: "storm",
    kind: "weather",
    label: "Weather: storm gusts at the port of Antwerp",
    detail: "Forecast item at the level Act, for tomorrow",
    chatId: "eccfb9ff-38f7-4b97-b6b3-887d6cc50770",
    item: {
      id: "demo-wx-storm-BE-ANR",
      kind: "storm",
      label: "Storm gusts",
      place: "Antwerp (port)",
      country: "BE",
      lat: 51.3,
      lon: 4.3,
      day: NEXT_DAY,
      pct: 64,
      severePct: 28,
      ics: 2,
      unit: "m/s gust",
      models: {
        "DWD ICON-EPS": { pct: 58, members: 40 },
        "ECMWF IFS ENS": { pct: 69, members: 51 },
      },
      agree: true,
      validation: "unconfirmed",
      show: "popup",
      noiseReason: null,
      sop: {
        level: "Act",
        ruleId: "SOP-024",
        rule: "Storm with gusts >100 km/h",
        firstActions: ["Message + call", "Crews ready"],
      },
    },
  },
  alegro: {
    id: "alegro",
    kind: "event",
    label: "Outage: the ALEGrO link trips",
    detail: "Lixhe, Belgium–Germany HVDC link · event to act now",
    chatId: "b9540ab7-5c62-4849-b187-ed980566c543",
    event: syntheticEvent({
      id: ALEGRO_EVENT_ID,
      headline: "Demo: ALEGrO HVDC link between Belgium and Germany trips",
      summary:
        "The 1,000 MW ALEGrO link between Lixhe and Oberzier tripped after a converter fault. Elia " +
        "and Amprion investigate; the link stays out of service until further notice.",
      kind: "incident",
      evidenceStatus: "confirmed",
      categories: [],
      relevance: 3,
      relevanceReason:
        "A forced outage of the only direct link between Belgium and Germany changes the flows and " +
        "the imports of Belgium at once.",
      placeName: "Lixhe",
      country: "BE",
      point: {
        latitude: 50.7539,
        longitude: 5.6764,
        precision: "exact",
        name: "Lixhe converter station, Belgium",
        basis: "event_place",
      },
      scenarios: [
        {
          runId: "fc62679c-39e9-4f26-8941-b7df78fa431b",
          title: "ALEGrO is out for 48 hours in low wind and Belgium loses 1,000 MW of import",
          finishedAt: "2026-12-15T14:36:31.604Z",
        },
      ],
    }),
    alert: null,
  },
};

/** The stored chat of an item that a trigger adds, or null. */
export function triggerChatId(markId: string): string | null {
  for (const trigger of Object.values(TRIGGERS)) {
    const id = trigger.kind === "event" ? trigger.event.id : trigger.item.id;
    if (id === markId) return trigger.chatId;
  }
  return null;
}

/** The id of the mark that a trigger adds to the map: its event or its forecast item. */
export function triggerMarkId(trigger: Trigger): string {
  return trigger.kind === "event" ? trigger.event.id : trigger.item.id;
}

/** True for a forecast item that a trigger added: it is synthetic, not from Open-Meteo. */
export function isTriggerWeather(itemId: string): boolean {
  return Object.values(TRIGGERS).some(
    (trigger) => trigger.kind === "weather" && trigger.item.id === itemId,
  );
}
