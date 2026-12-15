// What the browser knows about the snapshot of the demo (demo/README.md): the time when it was taken and
// the stored chat that "Make scenarios" opens for an event or a weather forecast item. The export script
// writes `snapshot/manifest.json`; it holds no other data, so it can be in the browser bundle.
import manifest from "@/snapshot/manifest.json";

/** The time of the snapshot. The demo clock stays at this time: every age is relative to it. */
export const SNAPSHOT_TAKEN_AT: string = manifest.takenAt;
export const SNAPSHOT_TIME_MS = Date.parse(manifest.takenAt);

const eventChats: Record<string, string> = manifest.eventChats;
const weatherChats: Record<string, string> = manifest.weatherChats;

/** The page of a stored chat. */
export function chatHref(chatId: string): string {
  return `/operations/scenarios/${chatId}`;
}

/** The stored chat that "Make scenarios" opens for an event, or null when the snapshot has none. */
export function eventChatId(eventId: string): string | null {
  return eventChats[eventId] ?? null;
}

/** The stored chat that "Make scenarios" opens for a weather forecast item, or null. */
export function weatherChatId(itemId: string): string | null {
  return weatherChats[itemId] ?? null;
}

/** The text of a control that needs a part of GRIDEYE that the demo does not have. */
export const NOT_IN_DEMO = "Not available in demo";
