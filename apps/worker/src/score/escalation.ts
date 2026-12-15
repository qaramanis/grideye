// The alert rule `alert-v1` (docs/rules/RULES_HEATMAP.md, user request of 2026-12-10). Part B of the
// rules heatmap (GridEye_Rules_Heatmap.xlsx) gives the level and the channel of an item from four inputs:
// likelihood, severity (ICS 0-3), validation and time to the event. Code makes the inputs and reads the
// cell: no LLM call, and no number from Claude.
//  - A weather forecast item has the four inputs and its level already (wx-forecast-v1).
//  - A news event gets them here, from its stored fields. Part A of the heatmap is reduced to the fields
//    that the classification gives (security type, categories, permit stage, organizations, the date of
//    an announced demonstration) and to the distance from an Elia Group substation.
// Routing: Watch makes no alert (the daily digest has it). Prepare, Act and Emergency make one alert for
// the channels of the cell: "email" to the email channel, "message" to Slack and Teams. A "call" has no
// call channel yet. A "police call" is never automatic: GRIDEYE does not replace emergency systems.
import type { EvidenceStatus } from "@grideye/shared";
import { z } from "zod";
import { ALERT } from "../config";
import {
  heatmapCell,
  LIKELIHOOD_BANDS,
  type LikelihoodBand,
  likelihoodBand,
  TIME_LABEL,
  timeBand,
  validationColumn,
} from "../weather/rules";
import { HEATMAP_ORIGIN, SOP_WHO } from "../weather/sop-data";
import { SITES, SITES_ORIGIN } from "./sites-data";

export const LEVELS = ["Watch", "Prepare", "Act", "Emergency"] as const;
export type Level = (typeof LEVELS)[number];

export const levelIndex = (level: string): number => LEVELS.indexOf(level as Level);

// ─── Stored explanation ─────────────────────────────────────────────────────────────────────────

const reasoned = <T extends z.ZodType>(value: T) => z.object({ value, reason: z.string() });

/** `alert.explanation` of an `alert-v1` alert: the level, the route and the four inputs with reasons. */
export const alertExplanationSchema = z.object({
  version: z.literal(ALERT.version),
  level: z.enum(LEVELS),
  /** The channel words of the cell, for example "message + call". */
  channel: z.string(),
  route: z.object({
    email: z.boolean(),
    chat: z.boolean(),
    /** The cell asks for a phone call. No call channel exists yet. */
    call: z.boolean(),
    /** The cell asks for a police call. GRIDEYE never makes it. */
    police: z.boolean(),
  }),
  likelihood: z.object({
    band: z.enum(LIKELIHOOD_BANDS),
    /** A percentage when the input has one (the weather ensembles); null for a news event. */
    pct: z.number().nullable(),
    reason: z.string(),
  }),
  ics: reasoned(z.number().int().min(0).max(3)).extend({ threat: z.string() }),
  validation: reasoned(z.enum(["confirmed_or_reported", "unconfirmed"])),
  time: z.object({ hours: z.number().min(0), band: z.string(), reason: z.string() }),
  /** The nearest Elia Group substation, when the place of the event is precise enough. */
  site: z.object({ name: z.string(), tso: z.string(), kv: z.number(), km: z.number() }).nullable(),
  /** Who acts at this level (SOP rulebook sop-v1, escalation matrix). */
  who: z.string().nullable(),
  source: z.string(),
});
export type AlertExplanation = z.infer<typeof alertExplanationSchema>;

/** Watch is for the dashboard and the daily digest: it makes no alert. */
export const makesAlert = (level: Level) => level !== "Watch";

/** The channels that the channel words of a cell ask for. */
export function routeOf(channel: string): AlertExplanation["route"] {
  return {
    email: channel.includes("email"),
    chat: channel.includes("message"),
    call: /(^|\+\s*)call\b/.test(channel),
    police: channel.includes("police"),
  };
}

// ─── Sites ──────────────────────────────────────────────────────────────────────────────────────

export interface NearestSite {
  name: string;
  tso: string;
  kv: number;
  km: number;
}

const EARTH_KM = 6371.0088;
const rad = (deg: number) => (deg * Math.PI) / 180;

export function distanceKm(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The nearest Elia Group substation (220-380 kV, sites-data.ts), with the distance in km (1 decimal). */
export function nearestSite(lon: number, lat: number): NearestSite | null {
  let best: NearestSite | null = null;
  for (const [name, tso, kv, siteLon, siteLat] of SITES) {
    const km = distanceKm(lon, lat, siteLon, siteLat);
    if (!best || km < best.km) best = { name, tso, kv, km };
  }
  return best ? { ...best, km: Math.round(best.km * 10) / 10 } : null;
}

/** A distance counts only for a place of this precision: a region or a country has no useful point. */
const NEAR_PRECISIONS = new Set(["exact", "street", "city"]);
/** The 5 km rule needs a point inside a few kilometres: a city point can be 10 km off. */
const CLOSE_PRECISIONS = new Set(["exact", "street"]);

// ─── News event ─────────────────────────────────────────────────────────────────────────────────

export interface EventInput {
  /** The action level of the classification, 0-3. */
  relevance: number;
  evidenceStatus: EvidenceStatus;
  securityType: string | null;
  categories: readonly string[];
  permitStage: string | null;
  /** Organizations that the classification names. */
  organizations: readonly string[];
  /** The date of an announced demonstration, as the classification gives it. */
  demonstrationDate: string | null;
  point: { lon: number; lat: number } | null;
  precision: string;
}

/** Likelihood band from the action level (part C: >= 70 Act, 40-69 Prepare, < 40 Watch). */
const ACTION_BAND: Record<number, LikelihoodBand> = {
  3: ">= 70",
  2: "40-69",
  1: "< 40",
  0: "< 40",
};
const ACTION_WORDS: Record<number, string> = {
  3: "act now",
  2: "prepare",
  1: "context",
  0: "not energy",
};

const NAMES_ELIA_GROUP = /\b(elia|50\s?hertz)\b/i;

const SECURITY_THREAT: Record<string, string> = {
  sabotage: "Sabotage / arson",
  arson: "Sabotage / arson",
  vandalism: "Sabotage / arson",
  intrusion: "Sabotage / arson",
  threat: "Sabotage / arson",
  other: "Sabotage / arson",
  theft: "Copper / metal theft",
  drone: "Drones",
  espionage: "State / hybrid",
  subsea_cable_damage: "State / hybrid",
  cyber_attack: "Cyber",
};

const PROTEST_CATEGORIES = new Set(["protest_public_order", "opposition"]);

/** The types of part A whose rule reads the distance to a site: their alert shows the nearest site. */
const SITE_THREATS = new Set([
  ...Object.values(SECURITY_THREAT),
  "Protests / blockades",
  "Permits, appeals, court rulings",
]);

/** ICS 0-3 from part A, reduced to the stored fields of the event. */
function newsIcs(
  input: EventInput,
  site: NearestSite | null,
): { value: number; threat: string; reason: string } {
  const km = site?.km ?? null;
  const within = (limit: number, close = false) =>
    km !== null && km <= limit && (close ? CLOSE_PRECISIONS : NEAR_PRECISIONS).has(input.precision);
  const siteWords = (limit: number) => `${km} km from an Elia Group substation (<= ${limit} km)`;

  const security = input.securityType;
  if (security && security !== "blockade") {
    const threat = SECURITY_THREAT[security] ?? "Sabotage / arson";
    if (input.organizations.some((name) => NAMES_ELIA_GROUP.test(name))) {
      return {
        value: 3,
        threat,
        reason: `${security.replaceAll("_", " ")}, names Elia or 50Hertz`,
      };
    }
    if (within(ALERT.siteKm)) {
      return {
        value: 3,
        threat,
        reason: `${security.replaceAll("_", " ")}, ${siteWords(ALERT.siteKm)}`,
      };
    }
    return { value: 2, threat, reason: `${security.replaceAll("_", " ")}: start level` };
  }

  if (security === "blockade" || input.categories.some((key) => PROTEST_CATEGORIES.has(key))) {
    const threat = "Protests / blockades";
    if (security === "blockade") {
      if (within(ALERT.blockadeKm, true)) {
        return { value: 3, threat, reason: `blockade, ${siteWords(ALERT.blockadeKm)}` };
      }
      return { value: 2, threat, reason: "blockade with an energy target" };
    }
    if (within(ALERT.protestKm)) {
      return { value: 2, threat, reason: `protest, ${siteWords(ALERT.protestKm)}` };
    }
    return { value: 1, threat, reason: "protest on an energy topic, not near a substation" };
  }

  if (input.categories.includes("permit_legal") || input.permitStage) {
    const threat = "Permits, appeals, court rulings";
    const halted = input.permitStage === "annulled" || input.permitStage === "suspended";
    if (halted && within(ALERT.siteKm)) {
      return {
        value: 3,
        threat,
        reason: `permit ${input.permitStage}, ${siteWords(ALERT.siteKm)}`,
      };
    }
    if (halted) return { value: 2, threat, reason: `permit ${input.permitStage}` };
    return { value: 1, threat, reason: "project or permit news: start level" };
  }

  if (input.categories.includes("geopolitics_trade")) {
    return { value: 1, threat: "Geopolitics", reason: "geopolitics: fixed at 1" };
  }

  // Grid incidents, supply chain and the other energy news: the priority of part A (P3-P0) comes from
  // the action level. P0 needs a severity that the classification does not give.
  const value = input.relevance >= 3 ? 2 : input.relevance === 2 ? 1 : 0;
  return {
    value,
    threat: "Grid incidents, supply and other energy news",
    reason: `action level ${input.relevance} (${ACTION_WORDS[input.relevance] ?? "?"}) gives priority P${3 - value}`,
  };
}

/** Hours to the start of an announced demonstration day, else 0: the news is about now. */
function newsTime(date: string | null, now: Date): { hours: number; reason: string } {
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const start = Date.parse(`${date}T00:00:00Z`);
    if (Number.isFinite(start) && start > now.getTime()) {
      return {
        hours: Math.round(((start - now.getTime()) / 3_600_000) * 10) / 10,
        reason: `demonstration announced for ${date}`,
      };
    }
  }
  return { hours: 0, reason: "seen now, with no later date in the news" };
}

/** The `alert-v1` level of a news event, with its four inputs and its route. */
export function escalateEvent(input: EventInput, now: Date): AlertExplanation {
  let band = ACTION_BAND[input.relevance] ?? "< 40";
  let likelihoodReason = `action level ${input.relevance} (${ACTION_WORDS[input.relevance] ?? "?"}) of the classification`;
  if (input.evidenceStatus === "disputed" && band !== "< 40") {
    band = band === ">= 70" ? "40-69" : "< 40";
    likelihoodReason += "; one band lower: the sources disagree (-20)";
  }

  const confirmed = input.evidenceStatus === "confirmed" || input.evidenceStatus === "corroborated";
  const validation = confirmed ? "confirmed" : "unconfirmed";
  const site =
    input.point && NEAR_PRECISIONS.has(input.precision)
      ? nearestSite(input.point.lon, input.point.lat)
      : null;
  const ics = newsIcs(input, site);
  if (!confirmed && ics.value > 2) {
    ics.value = 2;
    ics.reason += "; capped at 2: not confirmed";
  }
  const time = newsTime(input.demonstrationDate, now);
  const cell = heatmapCell(band, ics.value, validation, time.hours);
  const level = cell.level as Level;
  return {
    version: ALERT.version,
    level,
    channel: cell.channel,
    route: routeOf(cell.channel),
    likelihood: { band, pct: null, reason: likelihoodReason },
    ics,
    validation: {
      value: cell.validation,
      reason: `evidence status ${input.evidenceStatus} (evidence-v1)`,
    },
    time: { hours: time.hours, band: TIME_LABEL[cell.band], reason: time.reason },
    site: site && site.km <= ALERT.siteKm && SITE_THREATS.has(ics.threat) ? site : null,
    who: SOP_WHO[level] ?? null,
    source: `${HEATMAP_ORIGIN}, part B; sites ${SITES_ORIGIN}`,
  };
}

// ─── Weather forecast item ──────────────────────────────────────────────────────────────────────

export interface WeatherInput {
  pct: number;
  ics: number;
  validation: string;
  hoursToEvent: number;
  rule: string;
  /** The level and the channel that wx-forecast-v1 stored (the same part B). */
  level: string;
  channel: string;
  who: string | null;
}

/** The `alert-v1` explanation of a weather item: its stored level, with the inputs as they are. */
export function escalateWeather(input: WeatherInput): AlertExplanation | null {
  if (levelIndex(input.level) < 0) return null;
  const level = input.level as Level;
  const band = timeBand(input.hoursToEvent);
  return {
    version: ALERT.version,
    level,
    channel: input.channel,
    route: routeOf(input.channel),
    likelihood: {
      band: likelihoodBand(input.pct),
      pct: input.pct,
      reason: "share of the ensemble members over the threshold (wx-forecast-v1)",
    },
    ics: {
      value: Math.min(3, Math.max(0, input.ics)),
      threat: "Extreme weather",
      reason: input.rule,
    },
    validation: {
      value: validationColumn(input.validation),
      reason: `forecast validation ${input.validation}`,
    },
    time: {
      hours: input.hoursToEvent,
      band: TIME_LABEL[band],
      reason: "hours to the start of the forecast day",
    },
    site: null,
    who: input.who,
    source: `${HEATMAP_ORIGIN}, part B (stored by wx-forecast-v1)`,
  };
}
