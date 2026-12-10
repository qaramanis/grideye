// The texts of the alert bot (TASKS.md T6.2). Code builds every line from stored fields: the headline
// and the summary are our own text from the classification, the confidence comes from `evidence-v1`.
// Nothing here calls Claude, and nothing here calculates a new number.
import {
  EVENT_KIND_LABELS,
  type EventKind,
  type EvidenceStatus,
  evidenceStatusSchema,
  RISK_CATEGORIES,
  type RiskCategory,
} from "@grideye/shared";
import { z } from "zod";
import { ALERT, DIGEST } from "../config";
import { type ChannelMessage, type MessageItem, type MessageLink, safeUrl } from "./message";

/** The fields of one event that a message shows. JSON-safe: the digest stores it in `brief.content`. */
export const eventFactsSchema = z.object({
  eventId: z.uuid(),
  headline: z.string(),
  summary: z.string().nullable(),
  kind: z.string().nullable(),
  categories: z.array(z.string()),
  placeName: z.string().nullable(),
  country: z.string().nullable(),
  /** The action level, 0–3. */
  relevance: z.number().int().min(0).max(3),
  evidenceStatus: evidenceStatusSchema,
  /** 0–1 from evidence-v1, or null when it is not calculated yet. */
  confidence: z.number().min(0).max(1).nullable(),
  sourceCount: z.number().int().min(0),
  lastSeenAt: z.iso.datetime({ offset: true }),
  source: z.object({ url: z.string(), outlet: z.string().nullable() }).nullable(),
  classifyVersion: z.string().nullable(),
});
export type EventFacts = z.infer<typeof eventFactsSchema>;

/** `brief.content` of a digest (`digest-v1`). */
export const digestContentSchema = z.object({
  version: z.literal(DIGEST.version),
  date: z.iso.date(),
  windowHours: z.number().int().positive(),
  windowEnd: z.iso.datetime({ offset: true }),
  /** A code rule: "stay_alert" when at least one event needs action now. */
  status: z.enum(["stay_alert", "calm"]),
  /** Active events in the window. The items are the first of them, most urgent first. */
  total: z.number().int().min(0),
  actNow: z.number().int().min(0),
  items: z.array(eventFactsSchema),
});
export type DigestContent = z.infer<typeof digestContentSchema>;

const REGION = new Intl.DisplayNames(["en"], { type: "region" });
const TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const DAY = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** Same rule as `formatPlace` in apps/web/lib/format.ts. */
export function formatPlace(placeName: string | null, country: string | null): string {
  let countryName = country;
  try {
    if (country) countryName = REGION.of(country) ?? country;
  } catch {
    // Not a region code: show it as it is.
  }
  if (!placeName) return countryName ?? "";
  if (!countryName || placeName.toLowerCase() === countryName.toLowerCase()) return placeName;
  return `${placeName}, ${countryName}`;
}

/** Same words as the confidence of the event page (apps/web/components/confidence.tsx). */
function confidenceReason(evidenceStatus: EvidenceStatus, sourceCount: number): string {
  const publishers = `${sourceCount} independent ${sourceCount === 1 ? "publisher" : "publishers"}`;
  switch (evidenceStatus) {
    case "confirmed":
      return sourceCount > 1 ? `official source, ${publishers}` : "official source";
    case "corroborated":
      return publishers;
    case "disputed":
      return `sources disagree, ${publishers}`;
    default:
      return sourceCount === 0 ? "no independent publisher" : "one publisher only";
  }
}

/** The evidence label that must be on a message (CLAUDE.md §11), or null. */
export function evidenceLabel(evidenceStatus: EvidenceStatus): string | null {
  if (evidenceStatus === "unverified") return "UNVERIFIED: check it before you act.";
  if (evidenceStatus === "disputed") return "DISPUTED: the sources disagree.";
  return null;
}

export const ACTION_LABELS: Record<number, string> = {
  3: "Act now",
  2: "Prepare",
  1: "Context",
  0: "Not energy",
};

function labelsLine(facts: EventFacts): string {
  const kind =
    facts.kind && facts.kind in EVENT_KIND_LABELS
      ? EVENT_KIND_LABELS[facts.kind as EventKind]
      : null;
  const categories = facts.categories
    .filter((key): key is RiskCategory => key in RISK_CATEGORIES)
    .map((key) => RISK_CATEGORIES[key].label);
  const place = formatPlace(facts.placeName, facts.country);
  return [kind, categories.join(", "), place, `seen ${TIME.format(new Date(facts.lastSeenAt))} UTC`]
    .filter(Boolean)
    .join(" · ");
}

function confidenceLine(facts: EventFacts): string {
  const reason = confidenceReason(facts.evidenceStatus, facts.sourceCount);
  if (facts.confidence === null) return `Confidence: not calculated yet (${reason}).`;
  return `Confidence: ${Math.round(facts.confidence * 100)}% (${reason}).`;
}

function sourceLink(facts: EventFacts): MessageLink[] {
  const url = safeUrl(facts.source?.url);
  if (!url) return [];
  let label = facts.source?.outlet ?? null;
  if (!label) {
    try {
      label = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      label = "Source";
    }
  }
  return [{ label: `Source: ${label}`, url }];
}

function eventItem(facts: EventFacts, withActionLevel: boolean): MessageItem {
  const lines = [labelsLine(facts)];
  if (facts.summary) lines.push(facts.summary);
  const label = evidenceLabel(facts.evidenceStatus);
  lines.push(label ? `${label} ${confidenceLine(facts)}` : confidenceLine(facts));
  const title = withActionLevel
    ? `${ACTION_LABELS[facts.relevance] ?? "Prepare"}: ${facts.headline}`
    : facts.headline;
  return { title, lines, links: sourceLink(facts) };
}

/** The links into the web app. The event page has no address for one event yet. */
function appLinks(appUrl: string): MessageLink[] {
  const url = safeUrl(new URL("/monitoring/events", appUrl).href);
  return url ? [{ label: "Open the events in GRIDEYE", url }] : [];
}

function footer(rules: string, classifyVersions: Array<string | null>): string {
  const versions = [...new Set(classifyVersions.filter((value): value is string => !!value))];
  const writer = versions.length > 0 ? `Claude (${versions.join(", ")})` : "Claude";
  return (
    `${rules}. Headlines and summaries: ${writer}. Confidence: code rule evidence-v1, from the ` +
    "sources; it is not a probability. GRIDEYE does not replace grid-control or emergency systems."
  );
}

/** The message of one alert (`alert-v0`). */
export function alertMessage(
  facts: EventFacts,
  alert: { severity: number },
  appUrl: string,
): ChannelMessage {
  const action = ACTION_LABELS[facts.relevance] ?? "Prepare";
  const label = evidenceLabel(facts.evidenceStatus);
  return {
    heading: `GRIDEYE alert: ${action.toLowerCase()}${facts.evidenceStatus === "unverified" ? " (unverified)" : ""}`,
    intro: `Severity ${alert.severity} of 3. ${label ?? "The sources support this event."}`,
    items: [eventItem(facts, false)],
    links: appLinks(appUrl),
    footer: footer(`Rule ${ALERT.version}`, [facts.classifyVersion]),
  };
}

const NUMBER_WORDS = [
  "No",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
];
const countWord = (count: number) => NUMBER_WORDS[count] ?? String(count);

/** The first sentences of the digest, as on the event page: "Ten events to act on. One needs action now." */
export function digestIntro(content: DigestContent): string {
  const events = `${countWord(content.total)} ${content.total === 1 ? "event" : "events"}`;
  const window = `in the last ${content.windowHours} hours`;
  if (content.total === 0) return `Calm. No event to act on ${window}.`;
  const first = `${events} to act on ${window}.`;
  const actNow =
    content.actNow === 0
      ? "None needs action now."
      : `${countWord(content.actNow)} ${content.actNow === 1 ? "needs" : "need"} action now.`;
  const shown =
    content.items.length < content.total
      ? ` The ${content.items.length} most urgent are below.`
      : "";
  return `${content.status === "stay_alert" ? "Stay alert" : "Calm"}. ${first} ${actNow}${shown}`;
}

/** The message of a daily digest (`digest-v1`). */
export function digestMessage(content: DigestContent, appUrl: string): ChannelMessage {
  return {
    heading: `GRIDEYE daily digest, ${DAY.format(new Date(`${content.date}T12:00:00Z`))}`,
    intro: digestIntro(content),
    items: content.items.map((facts) => eventItem(facts, true)),
    links: appLinks(appUrl),
    footer: footer(
      `Rule ${content.version}, events last seen up to ${TIME.format(new Date(content.windowEnd))} UTC`,
      content.items.map((item) => item.classifyVersion),
    ),
  };
}

/** The message of the admin test. */
export function testMessage(note: string | undefined, appUrl: string): ChannelMessage {
  return {
    heading: "GRIDEYE test message",
    intro: note
      ? `The alert bot works. Note: ${note}`
      : "The alert bot works. This channel gets the alerts and the daily digest.",
    items: [],
    links: appLinks(appUrl),
    footer: "Sent from the admin action of the worker.",
  };
}
