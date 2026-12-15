// Rules of the extreme-weather forecast (wx-forecast-v1, docs/WEATHER_FORECAST.md), ported from the old
// app (apps/api/app/risk/weather_forecast.py, hazards.py and reports/sop.py) with the same values:
//  - the thresholds of each hazard (event level and severe level, ENTSO-E ICS),
//  - the hourly icing and fire-weather rules of `grid-hazards-v1`,
//  - the level from part B of the rules heatmap, and the SOP rule that fits best (`sop-v1`).
import type { WeatherKind, WeatherShow } from "@grideye/shared";
import { HEATMAP_CELLS, HEATMAP_ORIGIN, SOP_VERSION, SOP_WEATHER_RULES, SOP_WHO } from "./sop-data";

// ─── Rounding ───────────────────────────────────────────────────────────────────────────────────

/** Python's `round()`: a tie goes to the even number (2.5 -> 2, 3.5 -> 4). The old app used it. */
export function roundHalfEven(value: number, digits = 0): number {
  const scale = 10 ** digits;
  const x = value * scale;
  const floor = Math.floor(x);
  const diff = x - floor;
  const eps = 1e-9;
  let rounded: number;
  if (Math.abs(diff - 0.5) < eps) rounded = floor % 2 === 0 ? floor : floor + 1;
  else rounded = Math.round(x);
  return rounded / scale;
}

// ─── Hazards and thresholds ─────────────────────────────────────────────────────────────────────

export const LABEL: Record<WeatherKind, string> = {
  storm: "Storm gusts",
  icing: "Line icing",
  cold: "Severe cold",
  heat: "Heat",
  wildfire: "Wildfire weather",
  snow: "Heavy wet snow",
  rain: "Extreme rain (flash flood)",
  river_flood: "River flood",
};

export interface HazardRule {
  /** The event level, the severe level and the ICS of the event level. */
  event: number;
  severe: number;
  ics: number;
  unit: string;
  text: string;
}

export const RULES: Record<WeatherKind, HazardRule> = {
  storm: {
    event: 25,
    severe: 30,
    ics: 2,
    unit: "m/s gust",
    text: "daily max gust >= 25 m/s (90 km/h, ICS 2); severe >= 30 m/s (108 km/h, ICS 3)",
  },
  icing: {
    event: 2,
    severe: 2,
    ics: 2,
    unit: "h of icing chance >= 50 %",
    text: ">= 2 h with grid-hazards-v1 icing chance >= 50 % (ICS 2); severe: >= 2 h at >= 70 % (ICS 3)",
  },
  cold: {
    event: -10,
    severe: -15,
    ics: 1,
    unit: "°C min",
    text: "daily min <= -10 °C (ICS 1); severe <= -15 °C (ICS 2)",
  },
  heat: {
    event: 32,
    severe: 35,
    ics: 1,
    unit: "°C max",
    text: "daily max >= 32 °C (ICS 1); severe >= 35 °C (ICS 2)",
  },
  wildfire: {
    event: 25,
    severe: 45,
    ics: 1,
    unit: "% fire-weather rule",
    text: "grid-hazards-v1 fire-weather rule met: T >= 28, RH <= 30, wind >= 6 (ICS 1); severe: rule >= 45 % (ICS 2)",
  },
  snow: {
    event: 10,
    severe: 20,
    ics: 1,
    unit: "cm snow/day",
    text: "daily snowfall >= 10 cm (ICS 1); severe >= 20 cm (ICS 2)",
  },
  rain: {
    event: 40,
    severe: 60,
    ics: 1,
    unit: "mm/day",
    text: "daily precipitation >= 40 mm (ICS 1); severe >= 60 mm (ICS 2)",
  },
  river_flood: {
    event: 2,
    severe: 5,
    ics: 1,
    unit: "year return period",
    text: "discharge >= 2-year flood, the median annual max 1991-2020 (ICS 1); severe >= 5-year flood (ICS 2; ICS 3 when >= 50 % of members)",
  },
};

/** The weather hazards that the ensembles give (the river flood comes from GloFAS). */
export const ENSEMBLE_KINDS = [
  "storm",
  "icing",
  "cold",
  "heat",
  "wildfire",
  "snow",
  "rain",
] as const;
export type EnsembleKind = (typeof ENSEMBLE_KINDS)[number];

/** True when the value reaches the threshold. For cold, a lower value is worse. */
export function over(kind: WeatherKind, value: number, limit: number): boolean {
  return kind === "cold" ? value <= limit : value >= limit;
}

/** ICS of the event level, one higher when at least 30 % of members reach the severe level. */
export function icsFor(kind: WeatherKind, severePct: number): number {
  if (kind === "river_flood" && severePct >= 50) return 3;
  return Math.min(3, RULES[kind].ics + (severePct >= 30 ? 1 : 0));
}

// grid-hazards-v1 (apps/api/app/risk/hazards.py): the icing chance of one forecast hour.
const ICING_TEMP: readonly (readonly [number, number])[] = [
  [-1, 10],
  [-3, 30],
  [-5, 50],
  [-99, 35],
];
const ICING_RH: readonly (readonly [number, number])[] = [
  [95, 1.5],
  [85, 1.2],
  [75, 0.8],
];
const ICING_WIND: readonly (readonly [number, number])[] = [
  [10, 1.3],
  [5, 1.1],
  [0, 1.0],
];

/** Icing chance in % of one hour, or null when the rule is off (above 0 °C, or RH below 75 %). */
export function icingPct(temp: number, rh: number, wind: number, precip: number): number | null {
  if (temp > 0 || rh < 75) return null;
  const base = ICING_TEMP.find(([limit]) => temp > limit || limit === -99)?.[1] ?? 35;
  const humidity = ICING_RH.find(([limit]) => rh >= limit)?.[1] ?? 0.8;
  const windFactor = ICING_WIND.find(([limit]) => wind >= limit)?.[1] ?? 1.0;
  const add = precip > 0 ? 15 : 0;
  return Math.min(95, roundHalfEven(base * humidity * windFactor + add));
}

/** Fire-weather rule of one hour (T >= 28 °C, RH <= 30 %, wind >= 6 m/s), in %, or null. */
export function wildfirePct(temp: number, rh: number, wind: number): number | null {
  if (temp >= 28 && rh <= 30 && wind >= 6) {
    return 25 + (temp >= 33 ? 15 : 0) + (rh <= 20 ? 15 : 0) + (wind >= 10 ? 10 : 0);
  }
  return null;
}

// ─── Level: rules heatmap part B ────────────────────────────────────────────────────────────────

type TimeBand = "<24h" | "1-3d" | "3-7d" | ">7d";
export const TIME_LABEL: Record<TimeBand, string> = {
  "<24h": "under 24 h",
  "1-3d": "1-3 days",
  "3-7d": "3-7 days",
  ">7d": "over 7 days",
};
const BAND_ORDER: Record<TimeBand, number> = { "<24h": 0, "1-3d": 1, "3-7d": 2, ">7d": 3 };

/** Rulebook bands: under 24 h (incl. ongoing), 1-3 days, 3-7 days, over 7 days. */
export function timeBand(hours: number): TimeBand {
  if (hours < 24) return "<24h";
  if (hours < 72) return "1-3d";
  if (hours < 168) return "3-7d";
  return ">7d";
}

const HEATMAP = new Map(
  HEATMAP_CELLS.map(([likelihood, ics, validation, time, level, channel]) => [
    `${likelihood}|${ics}|${validation}|${time}`,
    { level, channel },
  ]),
);

export interface SopStep {
  rule: string;
  effect: string;
  level: string;
}

export const LIKELIHOOD_BANDS = ["< 40", "40-69", ">= 70"] as const;
export type LikelihoodBand = (typeof LIKELIHOOD_BANDS)[number];

export const likelihoodBand = (pct: number): LikelihoodBand =>
  pct < 40 ? "< 40" : pct < 70 ? "40-69" : ">= 70";

/** The validation column of part B: confirmed or reported, else unconfirmed. */
export const validationColumn = (validation: string) =>
  validation === "confirmed" || validation === "reported"
    ? ("confirmed_or_reported" as const)
    : ("unconfirmed" as const);

/**
 * One cell of part B of the rules heatmap: the level and the channel for a likelihood band, an ICS,
 * a validation and the hours to the event. The weather forecast and the alert rule `alert-v1` read it.
 */
export function heatmapCell(
  likelihood: LikelihoodBand,
  ics: number,
  validation: string,
  hours: number,
) {
  const val = validationColumn(validation);
  const band = timeBand(hours);
  const cell = HEATMAP.get(`${likelihood}|${Math.min(3, Math.max(0, ics))}|${val}|${band}`);
  if (!cell)
    throw new Error(`rules heatmap has no cell for ${likelihood}, ICS ${ics}, ${val}, ${band}`);
  return { level: cell.level, channel: cell.channel, validation: val, band };
}

/** Level and channel from likelihood x ICS x validation x time (GridEye_Rules_Heatmap.xlsx, part B). */
export function heatmapLevel(pct: number, ics: number, validation: string, hours: number) {
  const likelihood = likelihoodBand(pct);
  const { level, channel, validation: val, band } = heatmapCell(likelihood, ics, validation, hours);
  const cell = { level, channel };
  const steps: SopStep[] = [
    {
      rule: `Rules heatmap B: likelihood ${pct} (${likelihood}), ICS ${ics}, ${val.replaceAll("_", " ")}, ${TIME_LABEL[band]}`,
      effect: cell.level,
      level: cell.level,
    },
  ];
  return {
    level: cell.level,
    channel: cell.channel,
    source: `${HEATMAP_ORIGIN}, part B`,
    steps,
  };
}

// ─── SOP rule that fits best (sop-v1 `match`) ───────────────────────────────────────────────────

/** The rule written for each weather hazard. Cold has none. */
const HAZARD_RULE: Partial<Record<WeatherKind, string>> = {
  icing: "SOP-023",
  snow: "SOP-023",
  storm: "SOP-024",
  river_flood: "SOP-025",
  rain: "SOP-025",
  heat: "SOP-026",
  wildfire: "SOP-027",
};

/** Words in the alert that point to one rule (situation column of the rulebook): the weather rules only. */
const RULE_HINTS: Record<string, readonly string[]> = {
  "SOP-023": ["icing", "freezing"],
  "SOP-024": ["storm", "gust"],
  "SOP-025": ["flood"],
  "SOP-026": ["heat"],
  "SOP-027": ["wildfire", "fire"],
  "SOP-042": ["seasonal", "outlook"],
};

const LEVELS = ["Watch", "Prepare", "Act", "Emergency"] as const;
type SopRule = (typeof SOP_WEATHER_RULES)[number];

interface MatchInput {
  hours: number;
  likelihood: number;
  ics: number;
  validation: string;
  level: string;
  text: string;
  prefer: string | undefined;
}

/**
 * The SOP rule of the threat type "Extreme weather" that fits the item best: time band, likelihood
 * band, severity, validation, level and situation words, plus 10 points for the rule written for the
 * hazard. If two rules tie, the higher level wins (rulebook Read me).
 */
export function matchRule(input: MatchInput): { rule: SopRule; fit: "exact" | "closest" } | null {
  const band = timeBand(input.hours);
  const low = ` ${input.text.toLowerCase()} `;
  let best: { score: number; levelIndex: number; rule: SopRule; exact: boolean } | null = null;
  for (const rule of SOP_WEATHER_RULES) {
    let score = 0;
    const timeDistance = Math.min(
      ...rule.time_bands.map((b) => Math.abs(BAND_ORDER[band] - BAND_ORDER[b as TimeBand])),
    );
    score += timeDistance === 0 ? 3 : timeDistance === 1 ? 1 : 0;
    const [lo, hi] = rule.likelihood_band;
    const likelihoodOk = lo <= input.likelihood && input.likelihood <= hi;
    score += likelihoodOk ? 2 : 0;
    const icsDistance = Math.min(...rule.ics.map((x) => Math.abs(input.ics - x)));
    score += icsDistance === 0 ? 2 : icsDistance === 1 ? 1 : 0;
    const validationOk = (rule.validation as readonly string[]).includes(
      input.validation.toLowerCase(),
    );
    score += validationOk ? 1 : 0;
    score += rule.level === input.level ? 2 : 0;
    const hint = (RULE_HINTS[rule.id] ?? []).find((word) => low.includes(word));
    score += hint ? 4 : 0;
    score += input.prefer && rule.id === input.prefer ? 10 : 0;
    const levelIndex = LEVELS.indexOf(rule.level);
    const exact = timeDistance === 0 && likelihoodOk && icsDistance === 0 && validationOk;
    if (!best || score > best.score || (score === best.score && levelIndex > best.levelIndex)) {
      best = { score, levelIndex, rule, exact };
    }
  }
  return best ? { rule: best.rule, fit: best.exact ? "exact" : "closest" } : null;
}

/** Whitespace made single, and the first letter in capitals. */
function clean(text: string): string {
  const s = text.replace(/\s+/g, " ").trim();
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

// ─── Classification of one item ─────────────────────────────────────────────────────────────────

export interface ItemSop {
  version: string;
  level: string;
  steps: SopStep[];
  threatType: string;
  ruleId: string | null;
  rule: string | null;
  fit: "exact" | "closest" | null;
  who: string | null;
  channel: string;
  levelSource: string;
  firstActions: string[];
}

export interface Classification {
  hoursToEvent: number;
  sop: ItemSop;
  show: WeatherShow;
  noiseReason: string | null;
}

/**
 * The rules heatmap part B gives the level (pop-up, map or noise); the SOP rulebook gives the rule that
 * fits and its first actions. An item where the ensembles disagree is noise, whatever its level.
 */
export function classify(
  item: {
    kind: WeatherKind;
    label: string;
    day: string;
    pct: number;
    ics: number;
    validation: string;
  },
  now: Date,
): Classification {
  const dayStart = Date.parse(`${item.day}T00:00:00Z`);
  const hours = Math.max(0, (dayStart - now.getTime()) / 3_600_000);
  const text = `${item.label} ${item.kind.replaceAll("_", " ")}`;
  const disputed = item.validation === "disputed";
  const esc = heatmapLevel(item.pct, item.ics, disputed ? "unconfirmed" : item.validation, hours);
  const match = matchRule({
    hours,
    likelihood: item.pct,
    ics: item.ics,
    validation: item.validation,
    level: esc.level,
    text,
    prefer: HAZARD_RULE[item.kind],
  });
  let show: WeatherShow =
    esc.level === "Act" || esc.level === "Emergency"
      ? "popup"
      : esc.level === "Prepare"
        ? "map"
        : "noise";
  let why = esc.steps.map((step) => `${step.rule}: ${step.effect}`).join("; ");
  if (disputed) {
    // Consistency gate before the SOP: one ensemble sees it, the other does not.
    show = "noise";
    why = "the ensembles disagree (one is below 5 %)";
  }
  return {
    hoursToEvent: roundHalfEven(hours, 1),
    sop: {
      version: SOP_VERSION,
      level: esc.level,
      steps: esc.steps,
      threatType: "Extreme weather",
      ruleId: match?.rule.id ?? null,
      rule: match?.rule.situation ?? null,
      fit: match?.fit ?? null,
      who: SOP_WHO[esc.level] ?? null,
      channel: esc.channel,
      levelSource: esc.source,
      firstActions: (match?.rule.immediate_actions ?? []).slice(0, 3).map(clean),
    },
    show,
    noiseReason:
      show !== "noise" ? null : disputed ? `Inconsistent: ${why}` : `SOP level Watch (${why})`,
  };
}
