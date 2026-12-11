// The texts of the alert bot (TASKS.md T6.2). Code builds every line from stored fields: the headline
// and the summary are our own text from the classification, the confidence comes from `evidence-v1`,
// the level and its inputs from the alert rule `alert-v1`, and a weather item from `wx-forecast-v1`.
// Nothing here calls Claude, and nothing here calculates a new number.
import {
  dataOriginSchema,
  EVENT_KIND_LABELS,
  type EventKind,
  type EvidenceStatus,
  evidenceStatusSchema,
  RISK_CATEGORIES,
  type RiskCategory,
} from "@grideye/shared";
import { z } from "zod";
import { DIGEST, WEATHER } from "../config";
import type { AlertExplanation, Level } from "../score/escalation";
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
  /** `synthetic`: a staged demo event (`pnpm demo:emergency`). A stored digest before this field is live. */
  dataOrigin: dataOriginSchema.default("live"),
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

/** What a level asks for (RULES_HEATMAP.md, the level table). */
const LEVEL_TEXT: Record<Level, string> = {
  Watch: "dashboard only",
  Prepare: "the owners check and prepare",
  Act: "the owners act now",
  Emergency: "inform the crisis cell now",
};

const RULE_NOTE =
  "rules heatmap part B (GridEye_Rules_Heatmap.xlsx; its thresholds are team placeholders, not calibrated)";

/** The four inputs and the level, in one line. */
function ruleLine(x: AlertExplanation): string {
  const pct = x.likelihood.pct === null ? "" : ` (${x.likelihood.pct}%)`;
  const validation = x.validation.value === "unconfirmed" ? "unconfirmed" : "confirmed or reported";
  return (
    `Rule: likelihood ${x.likelihood.band}${pct}, ICS ${x.ics.value} (${x.ics.threat}: ${x.ics.reason}), ` +
    `${validation}, ${x.time.band}: ${x.level}.`
  );
}

/** Who acts, and the parts of the channel that GRIDEYE does not do itself. */
function actionText(x: AlertExplanation): string {
  const parts = [`${x.level}: ${LEVEL_TEXT[x.level]}.`];
  if (x.who) parts.push(`Who: ${x.who}.`);
  if (x.route.call) {
    parts.push(
      "The rule asks for a phone call to the owners: GRIDEYE has no call channel, so call them.",
    );
  }
  if (x.route.police) {
    parts.push(
      "A police call (101 or 112) is a decision of the crisis cell: GRIDEYE makes no call.",
    );
  }
  return parts.join(" ");
}

/** The message of one alert of a news event (`alert-v1`). */
export function eventAlertMessage(
  facts: EventFacts,
  x: AlertExplanation,
  appUrl: string,
): ChannelMessage {
  const item = eventItem(facts, false);
  const lines = [...item.lines, ruleLine(x)];
  if (x.site) {
    lines.push(
      `Nearest Elia Group substation: ${x.site.name} (${x.site.kv} kV), ${x.site.km} km from the place of the event.`,
    );
  }
  const label = evidenceLabel(facts.evidenceStatus);
  // A staged demo event is synthetic data, so the message says so first (CLAUDE.md §11). The rule and
  // the route are the real ones; the event, its text and its evidence are not.
  if (facts.dataOrigin === "synthetic") {
    return {
      heading: `GRIDEYE alert: ${x.level} (staged demo event, synthetic data)`,
      intro: `Staged demo event: this is not a real incident. ${actionText(x)}`,
      items: [{ ...item, lines }],
      links: appLinks(appUrl),
      footer:
        `Rule ${x.version}: ${RULE_NOTE}. The command pnpm demo:emergency wrote this event, its text and ` +
        "its evidence status. GRIDEYE does not replace grid-control or emergency systems.",
    };
  }
  return {
    heading: `GRIDEYE alert: ${x.level}${facts.evidenceStatus === "unverified" ? " (unverified)" : ""}`,
    intro: `${actionText(x)} ${label ?? "The sources support this event."}`,
    items: [{ ...item, lines }],
    links: appLinks(appUrl),
    footer: footer(`Rule ${x.version}: ${RULE_NOTE}`, [facts.classifyVersion]),
  };
}

/** The fields of one weather forecast item that a message shows. */
export interface WeatherFacts {
  label: string;
  place: string;
  country: string;
  day: string;
  pct: number;
  rule: string;
  sopRuleId: string | null;
  sopRule: string | null;
  firstActions: string[];
}

const DAY_SHORT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "long",
  day: "numeric",
  month: "short",
});

/** The message of one alert of a weather forecast item (`alert-v1`). */
export function weatherAlertMessage(
  item: WeatherFacts,
  x: AlertExplanation,
  appUrl: string,
): ChannelMessage {
  const lines = [
    `${DAY_SHORT.format(new Date(`${item.day}T12:00:00Z`))}: ${item.pct}% of the ensemble members are over the threshold (${item.rule}).`,
    ruleLine(x),
  ];
  if (item.sopRuleId && item.sopRule) lines.push(`${item.sopRuleId}: ${item.sopRule}`);
  if (item.firstActions.length > 0) lines.push(`First actions: ${item.firstActions.join("; ")}`);
  const map = safeUrl(new URL("/monitoring/live-grid-map", appUrl).href);
  return {
    heading: `GRIDEYE weather alert: ${x.level}`,
    intro: `${actionText(x)} This is a forecast: model output, not a measurement.`,
    items: [
      {
        title: `${item.label}: ${formatPlace(item.place, item.country)}`,
        lines,
        links: map ? [{ label: "Open the live map", url: map }] : [],
      },
    ],
    links: [],
    footer:
      `Rule ${x.version}: ${RULE_NOTE}. Forecast ${WEATHER.version} from the Open-Meteo ensembles. ` +
      "GRIDEYE does not replace grid-control or emergency systems.",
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
